# NumPy and Vectorization: Fast Numeric Python for Market Data

## 1. Why this matters: the backtest that took all night

A researcher has one year of BTC-USDT trades: about 300 million rows. Their notebook loops over every trade in Python to compute returns, a rolling volatility and a signal. One run takes most of a night, so they test two ideas per day instead of fifty.

You rewrite the same logic with **NumPy** arrays: no Python loop over rows, just whole-array operations. The run drops from hours to minutes. Nothing about the research changed; only the way the computer is asked to do it.

First lesson of quant development: **speed of research is an edge** — testing an idea in 30 seconds beats waiting overnight. And pandas, Polars, scikit-learn and statsmodels all share NumPy's idea: compact typed arrays, loops in compiled code.

---

## 2. Why Python loops are slow

Consider `returns = [p[i] / p[i-1] - 1 for i in range(1, n)]`. For **each** element, CPython has to:

1. fetch `p[i]` — a pointer to a separate **Python float object** somewhere on the heap;
2. check its type at runtime (**dynamic typing**: it could be an int, a float, a string…);
3. look up how `/` works for these two types, call it, and **allocate a new float object** for the result;
4. do the same for `- 1`, then append to a list (another pointer).

The division itself takes about a nanosecond; the type checks, dispatch, allocation and reference counting around it cost tens of nanoseconds — per element.

```text
Python list of floats                    NumPy float64 array
+-----+-----+-----+-----+                +---------------------------------+
| ptr | ptr | ptr | ptr |                | 100.0 | 100.5 |  99.8 | 101.2   |
+--|--+--|--+--|--+--|--+                +---------------------------------+
   v     v     v     v                     8 bytes each, side by side,
 [obj] [obj] [obj] [obj]   <- each a       one dtype for the whole array
 24-byte object scattered on the heap
```

A NumPy array stores raw 8-byte numbers **contiguously** with **one** type. `p[1:] / p[:-1]` checks types once, then runs a compiled C loop over the buffer — cache-friendly (topic 7) and able to use **SIMD** instructions that process several numbers at once (topic 8).

One laptop run (Apple M1 Pro), computing simple returns for one million prices:

```python
import timeit
import numpy as np

rng = np.random.default_rng(42)
n = 1_000_000
prices = 100 * np.exp(np.cumsum(rng.normal(0, 0.001, n)))
price_list = prices.tolist()

def returns_loop(p):
    out = []
    for i in range(1, len(p)):
        out.append(p[i] / p[i - 1] - 1)
    return out

def returns_numpy(p):
    return p[1:] / p[:-1] - 1

t_loop = min(timeit.repeat(lambda: returns_loop(price_list), number=1, repeat=5))
t_np = min(timeit.repeat(lambda: returns_numpy(prices), number=1, repeat=5))
print(f"python loop: {t_loop * 1000:8.1f} ms")
print(f"numpy:       {t_np * 1000:8.1f} ms")
print(f"speed-up:    {t_loop / t_np:8.0f}x")
print(np.allclose(returns_loop(price_list), returns_numpy(prices)))
```

```text
python loop:    140.5 ms
numpy:            0.4 ms
speed-up:         330x
True
```

Your numbers will differ by machine, but the order of magnitude — tens to hundreds of times — is typical.

> **Common misconception:** "NumPy is fast because it uses multiple cores." Most element-wise NumPy operations run on **one** core. The speed comes from removing per-element interpreter overhead and from compact memory. (Some linear algebra, like `@` on big matrices, does use multi-threaded BLAS libraries.)

---

## 3. The ndarray in memory: dtype, shape, strides

An `ndarray` is a small header plus a pointer to one block of memory. The header says how to read that block:

| Attribute | Meaning | Example for 4 prices |
|---|---|---|
| `dtype` | Type of every element | `float64` |
| `itemsize` | Bytes per element | `8` |
| `shape` | Size along each axis | `(4,)` |
| `strides` | Bytes to jump to reach the next element along each axis | `(8,)` |
| `nbytes` | Total data size | `32` |

For a 2-D array of **3 days × 4 assets** stored in the default **C order** (row-major: one full row, then the next), moving one column right is 8 bytes; moving one row down is 4 × 8 = 32 bytes.

```text
memory:  [d0a0 d0a1 d0a2 d0a3 | d1a0 d1a1 d1a2 d1a3 | d2a0 d2a1 d2a2 d2a3]
          <-- row 0 (32 B) -->  <-- row 1 -------->   <-- row 2 -------->
strides = (32, 8): +32 bytes = next day, +8 bytes = next asset
```

```python
import sys
import numpy as np

prices = np.array([100.0, 100.5, 99.8, 101.2], dtype=np.float64)
print(prices.dtype, prices.itemsize, prices.nbytes, prices.strides)

# 3 days x 4 assets, row-major (C order)
m = np.arange(12, dtype=np.float64).reshape(3, 4)
print(m.shape, m.strides, m.flags["C_CONTIGUOUS"])
col = m[:, 1]          # one asset across all days
print(col.strides, col.flags["C_CONTIGUOUS"])
print(m.T.strides, m.T.flags["C_CONTIGUOUS"], m.T.flags["F_CONTIGUOUS"])

as_list = [100.0, 100.5, 99.8, 101.2]
print(sys.getsizeof(as_list[0]), "bytes per Python float object")
```

```text
float64 8 32 (8,)
(3, 4) (32, 8) True
(32,) False
(8, 32) False True
24 bytes per Python float object
```

Notice:

- `m[:, 1]` (one asset over time) has stride 32: its elements are **not** adjacent. With long rows, each element needs a new cache line. If you mostly process one asset at a time, store **assets × days** or use **F order** (column-major).
- `m.T` copies nothing: NumPy swaps the strides.
- A Python float is a 24-byte object plus an 8-byte list pointer — 4× a float64 element.

> **Interview angle:** "What are strides?" — the bytes to step to move one position along each axis. They make transposes and slices **views** without copying, and explain why row-wise and column-wise loops differ in speed.

---

## 4. Vectorization and ufuncs

**Vectorization** means expressing a computation as operations on whole arrays instead of a loop over elements. NumPy's building blocks:

| Kind | Examples |
|---|---|
| **ufunc** (universal function): element-wise, compiled | `np.log`, `np.exp`, `+`, `*`, `np.maximum` |
| Reduction: collapse an axis | `sum`, `mean`, `std`, `max`, `argmax` |
| Accumulation: running totals | `np.cumsum`, `np.cumprod`, `np.maximum.accumulate` |
| Shifts and differences | `np.diff`, `x[1:]`, `x[:-1]` |
| Selection without `if` | boolean masks, `np.where`, `np.clip` |

Two habits make vectorized code correct:

- **Think in whole columns.** "Return at t = price at t / price at t−1 − 1" becomes `p[1:] / p[:-1] - 1`: the array of "today" divided by the array of "yesterday".
- **Use `axis` deliberately.** For a `days × assets` matrix, `r.mean(axis=0)` averages over days (one number per asset); `r.mean(axis=1)` averages over assets (one number per day).

Also handy: `np.maximum.accumulate(p)` (running maximum, for drawdowns) and `np.log1p(x)` (accurate `log(1 + x)` for tiny `x`).

---

## 5. Broadcasting: combining arrays of different shapes

**Broadcasting** is how NumPy combines arrays with different shapes without copying data. The rule, applied from the **last** axis backwards:

> Two dimensions are compatible if they are equal, or one of them is 1. A missing dimension counts as 1.

| Left shape | Right shape | Result | Why |
|---|---|---|---|
| `(3, 4)` | `(4,)` | `(3, 4)` | `(4,)` is treated as `(1, 4)` and stretched over 3 rows |
| `(3, 4)` | `(3, 1)` | `(3, 4)` | The size-1 column is stretched over 4 columns |
| `(3, 4)` | `(3,)` | error | Last axes 4 vs 3 do not match |

Here are three everyday uses on a small returns matrix (3 days × 4 assets, in percent): a portfolio return, demeaning each asset, and a **cross-sectional z-score** (how unusual each asset's return is compared with the other assets that day).

```python
import numpy as np

# 3 days x 4 assets of daily returns (in %, to keep numbers readable)
r = np.array([
    [ 1.0, -0.5,  2.0,  0.5],
    [-1.0,  0.5,  1.0,  1.5],
    [ 0.0,  1.0, -3.0,  2.0],
])
w = np.array([0.4, 0.3, 0.2, 0.1])          # portfolio weights, sum to 1

port = r @ w                                  # one number per day
print("portfolio % per day:", port)

asset_mean = r.mean(axis=0)                   # shape (4,)  -> per asset
print("per-asset mean:", asset_mean)
print("demeaned:\n", r - asset_mean)          # (3,4) - (4,) broadcasts over rows

day_mean = r.mean(axis=1, keepdims=True)      # shape (3,1) -> per day
day_std = r.std(axis=1, keepdims=True)
z = (r - day_mean) / day_std                  # cross-sectional z-score each day
print("z-scores:\n", z.round(2))

try:
    r - r.mean(axis=1)                        # shape (3,) vs (3,4): fails
except ValueError as e:
    print("ValueError:", e)
```

```text
portfolio % per day: [ 0.7  0.1 -0.1]
per-asset mean: [0.         0.33333333 0.         1.33333333]
demeaned:
 [[ 1.         -0.83333333  2.         -0.83333333]
 [-1.          0.16666667  1.          0.16666667]
 [ 0.          0.66666667 -3.          0.66666667]]
z-scores:
 [[ 0.28 -1.39  1.39 -0.28]
 [-1.6   0.    0.53  1.07]
 [ 0.    0.53 -1.6   1.07]]
ValueError: operands could not be broadcast together with shapes (3,4) (3,)
```

Check day 1 by hand: `0.4·1.0 + 0.3·(−0.5) + 0.2·2.0 + 0.1·0.5 = 0.4 − 0.15 + 0.4 + 0.05 = 0.7`. The `@` operator is a matrix product: each day's row dotted with the weights.

The failing line is the classic bug: `r.mean(axis=1)` has shape `(3,)`, and broadcasting lines it up with the **last** axis (4 assets), not the days. `keepdims=True` (or `[:, None]`) keeps it as a `(3, 1)` column.

> **Common misconception:** "If the code runs, the broadcast was right." With a square `(4, 4)` matrix, subtracting a `(4,)` vector of daily means *runs* — along the wrong axis. Use `keepdims=True`.

---

## 6. Boolean masks and np.where: conditions without loops

A comparison on an array returns a **boolean mask**, which you can use to select, count or combine. Here is a small tape of trades with a price, a size and the **aggressor side** (+1 if the buyer crossed the spread, −1 if the seller did).

```python
import numpy as np

price = np.array([100.0, 100.2, 100.1, 99.9, 100.4, 100.3])
size = np.array([  5,     120,     8,    300,    2,     50])
side = np.array([  1,     -1,      1,    -1,     1,     1])   # +1 buy, -1 sell (aggressor)

big = size >= 100                       # boolean mask
print(big)
print("big trades:", price[big], size[big])

vwap = (price * size).sum() / size.sum()
print(f"VWAP: {vwap:.4f}")

buy_volume = size[side == 1].sum()
sell_volume = size[side == -1].sum()
imbalance = (buy_volume - sell_volume) / (buy_volume + sell_volume)
print(f"buy {buy_volume}, sell {sell_volume}, imbalance {imbalance:.3f}")

z = np.array([-2.5, -0.8, 0.3, 1.7, 2.2])
signal = np.where(z > 2, -1, np.where(z < -2, 1, 0))   # fade extremes
print("signal:", signal)
print("clipped:", np.clip(z, -2, 2))
```

```text
[False  True False  True False False]
big trades: [100.2  99.9] [120 300]
VWAP: 100.0219
buy 65, sell 420, imbalance -0.732
signal: [ 1  0  0  0 -1]
clipped: [-2.  -0.8  0.3  1.7  2. ]
```

- **VWAP** (volume-weighted average price) = `Σ(price·size) / Σ size` = `48520.6 / 485 = 100.0219`.
- **Order-flow imbalance** = `(buy − sell) / (buy + sell)`, from −1 to +1; here sellers dominated.
- `np.where(cond, a, b)` is a vectorized `if/else`. Combine masks with `&`, `|`, `~` and **parentheses**: `(z > 1) & (size > 10)` — Python's `and`/`or` fail on arrays.

---

## 7. Returns: simple vs log, by hand and in code

Two ways to measure a price change from `p0` to `p1`:

- **Simple return**: `R = p1 / p0 − 1`.
- **Log return**: `r = ln(p1 / p0)`.

Take prices 100 → 110 → 99.

| Step | Simple | Log |
|---|---|---|
| 100 → 110 | `110/100 − 1 = +10%` | `ln(1.1) = +0.09531` |
| 110 → 99 | `99/110 − 1 = −10%` | `ln(0.9) = −0.10536` |
| Whole period | `(1.1 × 0.9) − 1 = −1%` | `0.09531 − 0.10536 = −0.01005` → `e^−0.01005 − 1 = −1%` |

Up 10%, down 10% is **not** break-even: you lost 1%. Adding the two simple returns gives 0, which is wrong. That is the key property:

- **Log returns add over time**: total log return = sum of log returns. Great for multi-period maths and many statistical models.
- **Simple returns add across assets**: portfolio return = Σ weightᵢ × Rᵢ for one period. Log returns do **not** aggregate across a portfolio that way.

```python
import numpy as np

p = np.array([100.0, 110.0, 99.0])

simple = p[1:] / p[:-1] - 1            # same as np.diff(p) / p[:-1]
log_r = np.diff(np.log(p))             # same as np.log(p[1:] / p[:-1])

print("simple:", simple)
print("log:   ", log_r.round(5))
print("total from simple:", np.prod(1 + simple) - 1)
print("total from log:   ", np.exp(log_r.sum()) - 1)
print("naive sum of simple:", simple.sum())

# Two assets, equal weights, one day: average SIMPLE returns, not log returns
r_a, r_b = 0.50, -0.50
print("portfolio simple:", 0.5 * r_a + 0.5 * r_b)
print("wrong (avg of logs):", np.exp(0.5 * np.log1p(r_a) + 0.5 * np.log1p(r_b)) - 1)
```

```text
simple: [ 0.1 -0.1]
log:    [ 0.09531 -0.10536]
total from simple: -0.009999999999999898
total from log:    -0.010000000000000564
naive sum of simple: 1.1102230246251565e-16
portfolio simple: 0.0
wrong (avg of logs): -0.1339745962155613
```

Notice two things. First, the tiny differences in the last digits (`...898`, `...564`, `1.1e-16` instead of 0) are floating-point rounding — section 10 explains why. Second, averaging log returns across two assets gives −13.4% for a portfolio that actually returned 0%: half the money gained 50% and half lost 50%.

> **Try it yourself:** Compute both returns for `p = [100, 100.5]`: 0.5% vs 0.4988%. For small moves they are nearly equal; the gap grows with the move size — which is why it matters for crypto.

---

## 8. Rolling statistics with the cumsum trick

Rolling means and volatilities are everywhere: moving-average signals, rolling volatility for position sizing, z-scores for mean reversion. A naive rolling mean recomputes the sum of `k` elements at each step: **O(n·k)** work. The **cumsum trick** does it in **O(n)**:

```text
c = cumsum([0, x0, x1, x2, x3, x4])  = [0, x0, x0+x1, x0+x1+x2, ...]
sum of window ending at i (size k)   = c[i+1] - c[i+1-k]
```

By hand, `x = [1, 2, 3, 4, 5]`, `k = 3`: `c = [0, 1, 3, 6, 10, 15]`, window sums `= [6−0, 10−1, 15−3] = [6, 9, 12]`, means `[2, 3, 4]`.

For a rolling standard deviation, keep a second cumsum of `x²` and use `var = (Σx² − (Σx)²/k) / (k − 1)`. This formula hides a trap. Look at a BTC-like price near 60,000 that moves by about 0.5 per step:

```python
import numpy as np
from numpy.lib.stride_tricks import sliding_window_view

def rolling_mean(x, k):
    c = np.cumsum(np.insert(x, 0, 0.0))
    return (c[k:] - c[:-k]) / k

def rolling_std_cumsum(x, k):
    c1 = np.cumsum(np.insert(x, 0, 0.0))
    c2 = np.cumsum(np.insert(x * x, 0, 0.0))
    s1 = c1[k:] - c1[:-k]
    s2 = c2[k:] - c2[:-k]
    var = (s2 - s1 * s1 / k) / (k - 1)        # sample variance
    return np.sqrt(np.maximum(var, 0.0))

x = np.array([1.0, 2.0, 3.0, 4.0, 5.0])
print("rolling mean k=3:", rolling_mean(x, 3))

rng = np.random.default_rng(42)
n, k = 1_000_000, 20
btc = 60_000 + np.cumsum(rng.normal(0, 0.5, n))   # BTC-like level, tiny moves

exact = sliding_window_view(btc, k).std(axis=1, ddof=1)
fast = rolling_std_cumsum(btc, k)
shifted = rolling_std_cumsum(btc - btc[0], k)     # remove the big level first
print(f"max error, cumsum on raw prices: {np.abs(fast - exact).max():.3e}")
print(f"max error, cumsum after shift:   {np.abs(shifted - exact).max():.3e}")
```

```text
rolling mean k=3: [2. 3. 4.]
max error, cumsum on raw prices: 4.855e-01
max error, cumsum after shift:   8.567e-06
```

The raw cumsum volatility is off by up to **0.49** on a value of about 1–2 — useless. The running sum of `x²` reaches `60,000² × 1,000,000 ≈ 3.6·10¹⁵`; float64 keeps ~16 significant digits, so subtracting two huge, nearly equal numbers wipes out the small difference you need: **catastrophic cancellation**. Subtracting a reference level first cuts the error to `~1e-5`.

Practical guidance:

- `sliding_window_view(x, k)` is a `(n−k+1, k)` **view** of all windows (no copy); reduce along `axis=1`. Exact, but O(n·k).
- `pandas.Series.rolling` uses numerically careful online updates — the safe default for rolling variance.
- Cumsum tricks are fine for means and counts; for variances, centre the data first or use a stable online update (topic 4 writes one in Numba).

---

## 9. Views vs copies: the bug that edits your raw data

Basic slicing (`a[2:]`, `a[::2]`, `a[:, 1]`), `reshape` of contiguous data and `.T` return **views**: new headers pointing at the **same** memory. Fancy indexing (integer lists) and boolean masks return **copies**.

```python
import numpy as np

prices = np.array([100.0, 101.0, 102.0, 103.0, 104.0])

last3 = prices[2:]          # basic slice -> VIEW
last3[0] = -1.0             # "clean" a bad tick... in the view
print(prices)               # the original changed too!
print(np.shares_memory(prices, last3))

prices = np.array([100.0, 101.0, 102.0, 103.0, 104.0])
picked = prices[[2, 3, 4]]  # fancy (integer-list) index -> COPY
picked[0] = -1.0
print(prices)
print(np.shares_memory(prices, picked))

masked = prices[prices > 101]   # boolean mask -> COPY
safe = prices[2:].copy()        # explicit copy when you plan to modify
print(np.shares_memory(prices, masked), np.shares_memory(prices, safe))

r = prices.reshape(5, 1)        # reshape of contiguous data -> usually a view
print(r.base is prices)
```

```text
[100. 101.  -1. 103. 104.]
True
[100. 101. 102. 103. 104.]
False
False False
True
```

In a quant codebase, a "cleaning" function that edits a slice in place silently corrupts the shared raw data, and the bug later looks like a strategy problem. Rules: treat received arrays as **read-only** (enforce with `raw.flags.writeable = False`), call `.copy()` before modifying a slice, and enjoy views for reading — slicing a 10 GB array is free.

> **Interview angle:** "Does `b = a[1:]` copy?" — No, it is a view; `b[0] = 5` changes `a[1]`. "Does `a[[1, 2]]`?" — Yes, fancy indexing copies. Mentioning `np.shares_memory` shows practical experience.

---

## 10. float64 and prices: precision pitfalls

Prices like 64.13 cannot be stored exactly in binary floating point, just as 1/3 cannot be written exactly in decimal. Usually the error is far below a cent. It becomes a bug when your code **compares**, **truncates** or **subtracts nearly equal** numbers.

```python
import numpy as np

print(0.1 + 0.2 == 0.3, 0.1 + 0.2)

tick = 0.01
bid = 64.13
print(bid / tick, int(bid / tick), round(bid / tick))   # int() truncates!

# Represent prices as integer ticks: exact comparison and arithmetic
bid_ticks = np.int64(round(bid / tick))
ask_ticks = bid_ticks + 3
print(bid_ticks, ask_ticks, ask_ticks - bid_ticks)

# Comparing float prices: use a tolerance far smaller than a tick
print(np.isclose(0.1 + 0.2, 0.3, rtol=0, atol=tick / 10))

# float32 has ~7 significant digits: a BTC price cannot hold its cents
btc32 = np.float32(67_123.45)
print(float(btc32), np.spacing(btc32))
print(np.finfo(np.float32).eps, np.finfo(np.float64).eps)

# Summing many small numbers: a naive loop drifts, np.sum uses pairwise summation
x = np.full(1_000_000, 0.1)
total_loop = 0.0
for v in x:
    total_loop += v
print(f"{total_loop:.10f}  {x.sum():.10f}")
```

```text
False 0.30000000000000004
6412.999999999999 6412 6413
6413 6416 3
True
67123.453125 0.0078125
1.1920929e-07 2.220446049250313e-16
100000.0000013329  99999.9999999998
```

| Pitfall | Fix |
|---|---|
| `==` on float prices (`0.1 + 0.2 == 0.3` is `False`) | Compare integer ticks, or a tolerance well below one tick |
| `int(64.13 / 0.01)` = 6412: an order one tick off | `round()` first, or store integer ticks from the start |
| `float32` stores 67,123.45 as 67,123.453125 (spacing ~0.008) | float64 for prices |
| Long running sums drift in a naive loop | `np.sum` (pairwise), `math.fsum`, integer units |
| Subtracting huge, close numbers (section 8) | Centre the data; stable algorithms |

Many exchanges and matching engines store prices as **integers** (ticks, or units of 1e-8 for crypto); your order book (topic 39) will too.

> **Common misconception:** "Use `Decimal` everywhere to be safe." `Decimal` is exact but far slower and not vectorizable. The usual split: integer ticks for order and book logic, float64 for analytics.

---

## 11. Benchmarking honestly with timeit

Speed claims without measurement are guesses. Use `timeit.repeat(..., number=1, repeat=5)` and take the **minimum** (other processes only make runs slower; `%timeit` in Jupyter does this). Benchmark at **realistic sizes**, check outputs match (`np.allclose`) first, and warm up anything with a first-call cost (JIT compilers in topic 4).

One laptop run (Apple M1 Pro), log returns with a list comprehension vs `np.diff(np.log(p))`:

```python
import math
import timeit
import numpy as np

rng = np.random.default_rng(42)

def log_returns_loop(p):
    return [math.log(p[i] / p[i - 1]) for i in range(1, len(p))]

def log_returns_np(p):
    return np.diff(np.log(p))

print(f"{'n':>10} {'loop ms':>10} {'numpy ms':>10} {'speed-up':>9}")
for n in [10, 1_000, 100_000, 10_000_000]:
    p = 100 * np.exp(np.cumsum(rng.normal(0, 0.001, n)))
    lst = p.tolist()
    reps = 5 if n >= 100_000 else 200
    t_loop = min(timeit.repeat(lambda: log_returns_loop(lst), number=1, repeat=reps if n < 10_000_000 else 2))
    t_np = min(timeit.repeat(lambda: log_returns_np(p), number=1, repeat=reps))
    print(f"{n:>10,} {t_loop*1000:>10.3f} {t_np*1000:>10.3f} {t_loop/t_np:>8.0f}x")
```

```text
         n    loop ms   numpy ms  speed-up
        10      0.002      0.002        1x
     1,000      0.174      0.006       27x
   100,000     18.041      0.394       46x
10,000,000   1884.226     39.566       48x
```

For 10 elements NumPy's fixed call overhead eats its advantage; from a thousand on it wins by tens of times. The speed-up (≈48×) is smaller than in section 2 (≈330×) because `log` is real work: the more computation per element, the less interpreter overhead matters.

Vectorization **cannot** handle **path-dependent** logic well — step `t` depends on a decision at step `t−1`: a trailing stop, a cooldown, an order book updated per message. That needs a compiled loop (Numba, Cython, C++): topic 4.

---

## 12. Practice exercises

### Exercise 1 — Returns by hand

Prices: 50 → 55 → 44. Compute both simple returns, both log returns (4 decimals) and the total return both ways.

**Answer:** Simple: `55/50 − 1 = +10%`, `44/55 − 1 = −20%`. Log: `ln(1.1) = 0.0953`, `ln(0.8) = −0.2231`. Total: `1.1 × 0.8 − 1 = −12%`; from logs `e^(0.0953 − 0.2231) − 1 = e^−0.1278 − 1 = −12%`. Code check: `np.prod(1 + simple) - 1` prints `-0.11999999999999988` and `np.exp(log_r.sum()) - 1` prints `-0.12`.

### Exercise 2 — Strides

`a = np.zeros((1000, 50))` (float64, C order). What are `a.strides`, `a[:, 3].strides`, and the strides of `a.astype(np.float32)`?

**Answer:** `(400, 8)` — a row is 50 × 8 bytes. `a[:, 3]` is `(400,)`: consecutive elements of a column are 400 bytes apart (a non-contiguous view). float32 halves everything: `(200, 4)`.

### Exercise 3 — Broadcasting shapes

`r` has shape `(252, 10)` (days × assets). Which work, and what do they do? (a) `r - r.mean(axis=0)`; (b) `r - r.mean(axis=1)`; (c) `r - r.mean(axis=1)[:, None]`.

**Answer:** (a) works: demeans each asset over time. (b) fails: `(252,)` lines up with the last axis (10). (c) works: `(252, 1)` demeans each day across assets (cross-sectional).

### Exercise 4 — Debug the cleaning function

```python
def clean(prices):
    p = prices[1:]
    p[p <= 0] = np.nan       # mark bad ticks
    return p
```

After calling `clean(raw)`, a teammate's backtest on `raw` suddenly contains NaNs. Why, and how do you fix it?

**Answer:** `prices[1:]` is a view, so the masked assignment writes NaN into `raw` itself. Fix: `p = prices[1:].copy()` — or better, never mutate inputs: `return np.where(prices[1:] <= 0, np.nan, prices[1:])`. Setting `raw.flags.writeable = False` would have turned the silent bug into an immediate error.

### Exercise 5 — Vectorized max drawdown

**Drawdown** at time t is how far the price is below its highest level so far: `p[t] / max(p[0..t]) − 1`. Compute the max drawdown of `[100, 120, 90, 110, 80, 130]` by hand and in NumPy without a loop.

**Answer:** Running max: `100, 120, 120, 120, 120, 130`. Drawdowns: `0, 0, −25%, −8.33%, −33.33%, 0`. Max drawdown −33.33%.

```python
p = np.array([100.0, 120.0, 90.0, 110.0, 80.0, 130.0])
running_max = np.maximum.accumulate(p)
dd = p / running_max - 1
print(running_max, dd.round(4), f"max drawdown = {dd.min():.2%}")
```

```text
[100. 120. 120. 120. 120. 130.] [ 0.      0.     -0.25   -0.0833 -0.3333  0.    ] max drawdown = -33.33%
```

### Exercise 6 — The recursive average

An **EWMA** (exponentially weighted moving average) is `y[t] = α·x[t] + (1 − α)·y[t−1]`. Compute it by hand for `x = [10, 12, 11, 13, 12]`, `α = 0.5`, `y[0] = x[0]`. Why is it awkward to vectorize with plain ufuncs, and how can you still avoid a Python loop?

**Answer:** `y = 10, 11, 11, 12, 12` (for example `y[1] = 0.5·12 + 0.5·10 = 11`). Each output depends on the previous **output**, so it is a recursion, not an element-wise formula. Options: `pandas.Series.ewm(alpha=0.5, adjust=False).mean()` (compiled), or treat it as a linear filter with `scipy.signal.lfilter([α], [1, −(1−α)], x, zi=[(1−α)·x[0]])`. Both print `[10. 11. 11. 12. 12.]`. For general recursions, use Numba (topic 4).

### Exercise 7 — Ticks

Convert `[64.13, 1.15, 0.29]` with a tick of 0.01 to integer ticks. What does `(px / 0.01).astype(np.int64)` give, and what is correct?

**Answer:** `astype(int64)` truncates toward zero: `[6412, 114, 28]` — every value one tick low, because `64.13/0.01 = 6412.999…`. Correct: `np.round(px / 0.01).astype(np.int64)` gives `[6413, 115, 29]`.

### Exercise 8 — Interview: why is NumPy fast?

Answer in a few sentences.

**Answer:** One dtype in a contiguous buffer instead of pointers to boxed objects; types are checked once, then a compiled C loop runs over the buffer with no per-element interpreter overhead. Contiguous memory is cache-friendly and many loops use SIMD. Strides make slices and transposes free views.

---

## 13. Summary

- Python loops pay interpreter overhead per element; NumPy runs compiled loops over contiguous typed memory — often **tens to hundreds of times faster**.
- An `ndarray` = `dtype` + `shape` + `strides` over one buffer; strides explain views, transposes and slow column access.
- **Vectorize** with ufuncs, reductions with an explicit `axis`, **broadcasting** (match from the last axis; use `keepdims`) and **boolean masks** / `np.where`.
- **Log returns add over time; simple returns add across assets.** +10% then −10% is −1%.
- The **cumsum trick** gives O(n) rolling sums, but a cumsum variance on raw prices suffers **catastrophic cancellation** — centre the data or use pandas/stable methods.
- Slices are **views**: mutate a slice and you mutate the source. Copy explicitly; make raw data read-only.
- Prices in float64 are approximate: never `==` or truncate them; use integer ticks for order logic; never use float32 for prices.
- Benchmark with `timeit` (minimum of repeats) at realistic sizes. Path-dependent logic needs a compiled loop (next topic).

### Key terms

| Term | Plain meaning |
|---|---|
| ndarray | NumPy's typed, contiguous n-dimensional array |
| Strides | Bytes to step to reach the next element along each axis |
| Vectorization | Replacing element loops with whole-array operations |
| Broadcasting | Combining different shapes by stretching size-1 axes |
| Boolean mask | Array of True/False used to select elements |
| View | A new array header sharing the same memory |
| Log return | `ln(p1/p0)`; adds over time |
| Catastrophic cancellation | Losing precision by subtracting two large, nearly equal numbers |
| Tick | The minimum price increment of an instrument |

### Further reading

- The NumPy user guide: "The N-dimensional array", "Broadcasting" and "Copies and views".
- Jake VanderPlas, *Python Data Science Handbook* — the NumPy chapters.
- "What Every Computer Scientist Should Know About Floating-Point Arithmetic" (David Goldberg) for the deep version of section 10.

**Next:** topic 3, *pandas, Polars and Arrow* — time-indexed data, resampling ticks to OHLCV bars, aligning quotes and trades with as-of joins, and columnar formats for millions of ticks.
