# Numba, Cython and Profiling: Making Python Fast Where It Matters

## 1. Why this matters: the backtest that cannot be vectorized

Your researcher wants a **trailing stop**: enter long on a signal, track the highest price since entry, exit when the price falls 1% below that peak. On a year of one-second data (about 31 million rows) and 200 stop levels, the pure-Python loop runs for hours. NumPy (topic 2) gets stuck: being in a position at step *i* depends on the peak since **your own entry**, which depends on when **you last exited**. Each step depends on the state left by the previous one: **path dependence**, which whole-array operations cannot express cleanly.

The toolbox for that moment: **profile first**; compile the plain loop with **Numba** (often 100x+ faster) or **Cython**; know when to leave Python for **C++ or Rust**, and how the **GIL** limits threads.

All timings are one laptop run (Apple M1 Pro, 8 cores) with Python 3.9, NumPy 2.0 and Numba 0.60; your numbers will differ, the ratios usually less so.

---

## 2. Profile first: cProfile and timeit

Developers are bad at guessing where time goes. **`timeit`** answers "how long does this one thing take?" (minimum of several repeats, topic 2); **`cProfile`** answers "where does the time go in the whole pipeline?" by recording every function call.

Our pipeline builds prices and an entry signal, runs the trailing stop and computes PnL. The strategy, in `strategy.py`:

```python
import numpy as np


def trailing_stop_positions(price, entry_signal, trail):
    """1 while long, 0 while flat. Exit when price falls `trail` below the peak since entry."""
    n = len(price)
    pos = np.zeros(n, dtype=np.int8)
    in_pos = False
    peak = 0.0

    for i in range(n):
        if in_pos:
            peak = max(peak, price[i])

            if price[i] <= peak * (1.0 - trail):
                in_pos = False
        elif entry_signal[i]:
            in_pos = True
            peak = price[i]

        pos[i] = 1 if in_pos else 0

    return pos
```

Now profile the whole pipeline with one million prices:

```python
import cProfile
import io
import pstats
import numpy as np
from strategy import trailing_stop_positions


def make_data(n):
    rng = np.random.default_rng(42)
    price = 100 * np.exp(np.cumsum(rng.normal(0, 0.001, n)))
    fast = np.convolve(price, np.ones(20) / 20, mode="same")
    entry = price > fast

    return price, entry


def pnl(price, pos):
    ret = np.diff(price) / price[:-1]

    return float((pos[:-1] * ret).sum())


def pipeline(n=1_000_000):
    price, entry = make_data(n)
    pos = trailing_stop_positions(price, entry, trail=0.01)

    return pnl(price, pos)


prof = cProfile.Profile()
prof.enable()
pipeline()
prof.disable()

buf = io.StringIO()
pstats.Stats(prof, stream=buf).strip_dirs().sort_stats("cumulative").print_stats(4)
lines = [ln for ln in buf.getvalue().splitlines() if ln.strip()]
print("\n".join(lines))
```

```text
         959365 function calls (959190 primitive calls) in 0.494 seconds
   Ordered by: cumulative time
   List reduced from 249 to 4 due to restriction <4>
   ncalls  tottime  percall  cumtime  percall filename:lineno(function)
        1    0.000    0.000    0.494    0.494 b_profile.py:23(pipeline)
        1    0.342    0.342    0.447    0.447 strategy.py:4(trailing_stop_positions)
   954334    0.105    0.000    0.105    0.000 {built-in method builtins.max}
        1    0.011    0.011    0.044    0.044 b_profile.py:8(make_data)
```

How to read it:

- **`tottime`**: time spent inside the function itself. **`cumtime`**: including everything it calls.
- The trailing stop takes 0.447 s of 0.494 s (about 90%). Data generation and PnL, the vectorized parts, are noise. Optimise the loop, nothing else.
- `builtins.max` was called 954,334 times; each Python call costs interpreter overhead.
- cProfile adds overhead per call, so trust the **ranking** more than the absolute numbers.

From the command line: `python -m cProfile -s cumtime my_backtest.py` (or `-o prof.out` and view it in **snakeviz**).

> **Common misconception:** "Rewrite everything in C++ to make it fast." Usually 90% of the time sits in 1–2 functions. Fix those, keep the rest in readable Python.

---

## 3. Line-level and sampling profilers

cProfile stops at function level. Inside one big function you want more:

- **line_profiler** (`pip install line_profiler`): decorate the function with `@profile`, run `kernprof -l -v script.py`, and get every line with hit count, time and % of the function. High overhead, but it answers "which line is slow?".
- **py-spy**: a **sampling** profiler that inspects a running process from outside, many times per second, with no code changes and low overhead: `py-spy top --pid 12345`, or `py-spy record -o profile.svg -- python run.py` for a flame graph. Good for live jobs.
- **Manual timers**: `time.perf_counter()` around pipeline stages. Crude, but they belong in production logs anyway.

> **Interview angle:** "This job got 3x slower after a release. What do you do?" — Reproduce on fixed data, profile old and new versions, compare the top of the cumtime list, then drill into the function that changed with a line profiler. Do not start by guessing.

---

## 4. A path-dependent loop: the trailing stop by hand

Check the logic on seven prices with a 5% trail before trusting any speed-up:

| i | price | entry signal | state after the step |
|---|---|---|---|
| 0 | 100 | yes | enter, peak 100 |
| 1 | 104 | | peak 104, stop 98.8, hold |
| 2 | 110 | | peak 110, stop 104.5, hold |
| 3 | 107 | | 107 > 104.5, hold |
| 4 | 104 | | 104 ≤ 104.5, **exit** |
| 5 | 103 | yes | enter again, peak 103 |
| 6 | 108 | | peak 108, hold |

Expected positions: `1 1 1 1 0 1 1`. The code agrees:

```python
import numpy as np
from strategy import trailing_stop_positions

price = np.array([100.0, 104.0, 110.0, 107.0, 104.0, 103.0, 108.0])
entry = np.array([True, False, False, False, False, True, False])
print(trailing_stop_positions(price, entry, trail=0.05))
```

```text
[1 1 1 1 0 1 1]
```

The stop at step 4 depends on the peak since the entry at step 0, and the re-entry at step 5 happens only because of the exit at step 4. You could use `np.maximum.accumulate` segment by segment, but each segment's start depends on the previous one's end. Stop-loss/take-profit pairs, position limits and order-book replay share this shape. A **compiled loop** is the clean answer.

---

## 5. Numba @njit: compile the loop you already wrote

**Numba** is a just-in-time (JIT) compiler. On the first call it infers a type for every variable from the argument types and generates machine code through **LLVM** (the backend behind clang). Later calls with the same types run that machine code directly. `@njit` means **nopython mode**: the whole function must compile without the interpreter, or Numba raises an error instead of quietly running slow code.

```python
import time
import timeit
import numpy as np
from numba import njit
from strategy import trailing_stop_positions

trailing_stop_nb = njit(trailing_stop_positions)   # same source, compiled

rng = np.random.default_rng(42)
n = 1_000_000
price = 100 * np.exp(np.cumsum(rng.normal(0, 0.001, n)))
entry = price > np.convolve(price, np.ones(20) / 20, mode="same")

t0 = time.perf_counter()
pos_nb = trailing_stop_nb(price, entry, 0.01)       # first call: compile + run
t_first = time.perf_counter() - t0

t_py = min(timeit.repeat(lambda: trailing_stop_positions(price, entry, 0.01), number=1, repeat=3))
t_nb = min(timeit.repeat(lambda: trailing_stop_nb(price, entry, 0.01), number=1, repeat=5))
pos_py = trailing_stop_positions(price, entry, 0.01)

print("same result:", np.array_equal(pos_py, pos_nb))
print(f"python loop      : {t_py * 1e3:8.1f} ms")
print(f"numba first call : {t_first * 1e3:8.1f} ms  (includes compilation)")
print(f"numba warm call  : {t_nb * 1e3:8.1f} ms")
print(f"speed-up (warm)  : {t_py / t_nb:8.0f}x")
print("signatures:", trailing_stop_nb.signatures)
```

```text
same result: True
python loop      :    396.1 ms
numba first call :    538.8 ms  (includes compilation)
numba warm call  :      2.0 ms
speed-up (warm)  :      202x
signatures: [(Array(float64, 1, 'C', False, aligned=True), Array(bool, 1, 'C', False, aligned=True), float64)]
```

- Same code, **~200x faster** once compiled: about 2 ns per step.
- The **first call costs about half a second** of compilation; `cache=True` stores the machine code on disk so later program runs skip it.
- Numba compiled one **signature** (float64 array, bool array, float64); other argument types trigger another compilation.

Numba handles loops, scalar maths, NumPy arrays and most NumPy functions, tuples, typed lists/dicts and `@jitclass`. It does not handle pandas objects, arbitrary Python objects or most of the standard library.

> **Try it yourself:** Call `trailing_stop_nb(price.astype(np.float32), entry, 0.01)` and print `trailing_stop_nb.signatures` again: a second signature appears, and that call paid for a second compilation.

---

## 6. Numba pitfalls you will hit

```python
import numpy as np
import pandas as pd
from numba import njit
from numba.core.errors import TypingError


@njit(cache=True)
def total(x):
    s = 0.0

    for v in x:
        s += v

    return s


prices = pd.Series([100.0, 101.0, 102.0])

try:
    total(prices)
except TypingError as e:
    print("Series ->", type(e).__name__ + ":", str(e).splitlines()[0][:60])

print("to_numpy ->", total(prices.to_numpy()))

try:
    total(np.array(["BTC", 1.0], dtype=object))
except TypingError as e:
    print("object array ->", type(e).__name__)

total(np.array([1, 2, 3]))                         # int64 array: second compile
print("compiled versions:", len(total.signatures))
```

```text
Series -> TypingError: Failed in nopython mode pipeline (step: nopython frontend)
to_numpy -> 303.0
object array -> TypingError
compiled versions: 2
```

1. **pandas does not go in.** A Series is typed as `pyobject` and refused. Pass `series.to_numpy()` (time as `int64` nanoseconds); keep pandas outside the kernel.
2. **Object arrays fail**, too: turn symbols into integer codes (topic 3's `category`).
3. **Each new type signature compiles again** (`total` now has two). Normalise dtypes at the boundary.
4. **`fastmath=True`** lets LLVM reorder floating-point maths (for SIMD, topic 8): faster, but last bits can change and NaN checks may vanish. Avoid it where results must match a reference exactly.
5. **Debug in Python**: `NUMBA_DISABLE_JIT=1` runs the functions as plain Python for a debugger.

> **Common misconception:** "Numba speeds up any Python." It speeds up numeric loops on arrays. Wrapping pandas-heavy or dict-of-objects code in `@njit` just fails to compile. (Before Numba 0.59, plain `@jit` could silently fall back to slow "object mode"; since 0.59 it compiles in nopython mode like `@njit`.)

---

## 7. A stable rolling variance in Numba (Welford)

Topic 2 showed that the cumsum formula for rolling variance loses almost all precision on BTC-like prices (catastrophic cancellation). The stable fix is an **online** update that tracks the window **mean** and **M2** (sum of squared deviations from the mean) directly — Welford's method, extended to a sliding window:

- Window filling, add `x`: `d = x − mean`, `mean += d / n`, `M2 += d × (x − mean_new)`.
- Window full, replace `old` with `new`: `mean_new = mean + (new − old) / k`, `M2 += (new − old) × (new − mean_new + old − mean_old)`.
- Sample variance = `M2 / (k − 1)`.

Each step updates the state, so it is a natural Numba kernel:

```python
import numpy as np
from numba import njit
from numpy.lib.stride_tricks import sliding_window_view


@njit(cache=True)
def rolling_std_welford(x, k):
    n = len(x)
    out = np.full(n, np.nan)
    mean = 0.0
    m2 = 0.0                                   # sum of squared deviations

    for i in range(n):
        if i < k:                              # window still filling: add x[i]
            d = x[i] - mean
            mean += d / (i + 1)
            m2 += d * (x[i] - mean)
        else:                                  # full window: swap x[i-k] for x[i]
            old, new = x[i - k], x[i]
            old_mean = mean
            mean += (new - old) / k
            m2 += (new - old) * (new - mean + old - old_mean)

        if i >= k - 1:
            out[i] = np.sqrt(max(m2, 0.0) / (k - 1))

    return out


def rolling_std_cumsum(x, k):                  # topic 2's fast but fragile version
    c1 = np.cumsum(np.insert(x, 0, 0.0))
    c2 = np.cumsum(np.insert(x * x, 0, 0.0))
    s1 = c1[k:] - c1[:-k]
    s2 = c2[k:] - c2[:-k]

    return np.sqrt(np.maximum((s2 - s1 * s1 / k) / (k - 1), 0.0))


print(rolling_std_welford(np.array([1.0, 2.0, 3.0, 4.0, 10.0]), 3))

rng = np.random.default_rng(42)
n, k = 1_000_000, 20
btc = 60_000 + np.cumsum(rng.normal(0, 0.5, n))
exact = sliding_window_view(btc, k).std(axis=1, ddof=1)
welford = rolling_std_welford(btc, k)[k - 1:]
print(f"max error, cumsum : {np.abs(rolling_std_cumsum(btc, k) - exact).max():.3e}")
print(f"max error, welford: {np.abs(welford - exact).max():.3e}")
```

```text
[      nan       nan 1.        1.        3.7859389]
max error, cumsum : 4.855e-01
max error, welford: 5.339e-06
```

Check the small case by hand: window `[3, 4, 10]` has mean 17/3 ≈ 5.667, squared deviations 7.111 + 2.778 + 18.778 = 28.667, variance 14.333, std **3.786**. On a million points, cumsum is off by 0.49, Welford by 5e-6: one pass, O(1) per tick, exactly how you compute volatility **live** on a stream. Tiny errors still drift over very long streams, so production code recomputes from scratch now and then (say each session).

---

## 8. parallel=True and prange

Parameter sweeps are **embarrassingly parallel**: 64 stop levels are 64 independent backtests. With `@njit(parallel=True)`, a loop written with **`prange`** is split across threads:

```python
import timeit
import numpy as np
from numba import njit, prange, set_num_threads


@njit(cache=True)
def stop_pnl(price, entry, trail):
    in_pos = False
    peak = 0.0
    pnl = 0.0

    for i in range(1, len(price)):
        if in_pos:
            pnl += price[i] / price[i - 1] - 1.0
            peak = max(peak, price[i])

            if price[i] <= peak * (1.0 - trail):
                in_pos = False
        elif entry[i]:
            in_pos = True
            peak = price[i]

    return pnl


@njit(parallel=True, cache=True)
def sweep_parallel(price, entry, trails):
    out = np.empty(len(trails))

    for j in prange(len(trails)):              # iterations split across threads
        out[j] = stop_pnl(price, entry, trails[j])

    return out


rng = np.random.default_rng(42)
price = 100 * np.exp(np.cumsum(rng.normal(0, 0.001, 1_000_000)))
entry = price > np.convolve(price, np.ones(20) / 20, mode="same")
trails = np.linspace(0.002, 0.05, 64)

set_num_threads(1)
a = sweep_parallel(price, entry, trails)       # first call compiles
t_1 = min(timeit.repeat(lambda: sweep_parallel(price, entry, trails), number=1, repeat=5))
set_num_threads(8)
b = sweep_parallel(price, entry, trails)
t_8 = min(timeit.repeat(lambda: sweep_parallel(price, entry, trails), number=1, repeat=5))
print("same result:", np.array_equal(a, b))
print(f"1 thread : {t_1 * 1e3:6.1f} ms for {len(trails)} backtests")
print(f"8 threads: {t_8 * 1e3:6.1f} ms  ({t_1 / t_8:.1f}x)")
```

```text
same result: True
1 thread :  125.8 ms for 64 backtests
8 threads:   20.2 ms  (6.2x)
```

6.2x on 8 cores for one keyword (`set_num_threads` caps the threads, for example when several processes share a machine). Rules:

- **Parallelise the outer, independent loop** (parameters, symbols, days), never the path-dependent inner loop: step *i* of one backtest needs step *i − 1*.
- Each iteration must write **its own** output slot. Shared writes are a **data race**:

```python
import numpy as np
from numba import njit, prange


@njit(parallel=True)
def count_up_moves_racy(ret, counts):
    for i in prange(len(ret)):
        if ret[i] > 0:
            counts[0] += 1                     # many threads write one slot: data race


@njit(parallel=True)
def count_up_moves(ret):
    total = 0

    for i in prange(len(ret)):
        if ret[i] > 0:
            total += 1                         # scalar reduction: Numba makes it safe

    return total


ret = np.random.default_rng(42).normal(0, 1, 10_000_000)
counts = np.zeros(1, dtype=np.int64)
count_up_moves_racy(ret, counts)
print("exact  :", int((ret > 0).sum()))
print("racy   :", int(counts[0]))
print("reduce :", count_up_moves(ret))
```

```text
exact  : 5000542
racy   : 962973
reduce : 5000542
```

The racy version lost about 80% of the counts, a different wrong number each run: threads read `counts[0]`, add one and overwrite each other's updates. A **scalar reduction** like `total += 1` inside `prange` is recognised by Numba and combined safely; shared arrays are not.

---

## 9. Cython basics

**Cython** is a superset of Python that compiles to C. You add C types (`cdef`) and it generates a C extension module. Same trailing stop, written in a `.pyx` file:

```python
# cython: boundscheck=False, wraparound=False
import numpy as np


def trailing_stop_cy(const double[:] price, const unsigned char[:] entry, double trail):
    cdef Py_ssize_t i, n = price.shape[0]
    cdef double peak = 0.0
    cdef bint in_pos = False
    pos_arr = np.zeros(n, dtype=np.int8)
    cdef signed char[:] pos = pos_arr

    for i in range(n):
        if in_pos:
            if price[i] > peak:
                peak = price[i]

            if price[i] <= peak * (1.0 - trail):
                in_pos = False
        elif entry[i]:
            in_pos = True
            peak = price[i]

        pos[i] = 1 if in_pos else 0

    return pos_arr
```

- `cdef double peak` and `cdef Py_ssize_t i` are C variables: no Python objects in the loop.
- `const double[:] price` is a **typed memoryview**: direct access to the NumPy buffer. NumPy bools do not map to a memoryview type, so the caller passes `entry.view(np.uint8)` (same bytes, no copy).
- `boundscheck=False, wraparound=False` remove index checks. Faster, but an out-of-range index is now memory corruption rather than an `IndexError`. Turn them off only after testing.

Build it ahead of time with a three-line `setup.py` calling `cythonize("stop_cy.pyx", annotate=True)` and `python setup.py build_ext --inplace`, then import `trailing_stop_cy` like any module. Timed with `timeit` against the Numba version on the same million prices:

```text
same result: True
cython: 2.0 ms | numba: 2.0 ms
```

Same speed: both end up as native loops. `annotate=True` writes an HTML report that highlights each line still touching the Python interpreter; aim for a clean inner loop.

Numba vs Cython in practice:

| | Numba | Cython |
|---|---|---|
| Build | none (JIT, first-call cost) | ahead of time, a binary per platform |
| Language | Python subset + NumPy | Python + C types, calls C/C++ |
| Best for | research kernels | libraries, wrapping C/C++ |

Quant teams often default to Numba for research; pandas, scikit-learn and SciPy use Cython internally.

---

## 10. When to go to C++ (or Rust)

Numba and Cython make a **kernel** fast. Some code needs more than a kernel:

- **Live, latency-critical paths**: a market-data handler or order gateway must answer in microseconds with **predictable** latency; the interpreter, garbage collector and GIL add pauses you cannot control. These are written in C++ (topic 5) or Rust (topic 6) from the start.
- **Complex data structures in the hot loop**: an order book with price levels, queues and hash maps (topic 24). Numba's support for custom structures is limited; C++ gives full control over memory layout (topic 7).
- **Shared code between backtest and live**: write the core (book, fill simulator, signal) once in C++ and expose it to Python with **pybind11** (or **nanobind**); in Rust, **PyO3**. Research and production then run the same code, avoiding "backtest and live disagree" bugs.

The ladder: **vectorized NumPy/Polars → Numba → Cython or C++ extension → full C++/Rust service**. Climb only as far as the profile says; each step costs build complexity.

> **Interview angle:** "Python or C++ for this?" is a trick question. A good answer splits by path: research and orchestration in Python, hot kernels compiled (Numba/C++ extension), the latency-critical live path native — with the same core logic tested against both.

---

## 11. The GIL, threads and processes

CPython's **Global Interpreter Lock (GIL)** lets only one thread execute Python bytecode at a time. Threads still help for **I/O** (waiting on the network releases the GIL), but not for pure-Python CPU work. Code that runs outside the interpreter (NumPy's big operations, Numba with **`nogil=True`**, Cython `with nogil:` blocks) can release the GIL and run in parallel threads.

Four independent backtests in pure Python, then 200 in Numba:

```python
import time
import numpy as np
from concurrent.futures import ProcessPoolExecutor, ThreadPoolExecutor
from numba import njit
from strategy import trailing_stop_positions

trail_nb = njit(nogil=True, cache=True)(trailing_stop_positions)


def make(seed):
    p = 100 * np.exp(np.cumsum(np.random.default_rng(seed).normal(0, 0.001, 500_000)))

    return p, p > np.convolve(p, np.ones(20) / 20, mode="same")


def run_py(seed):
    return trailing_stop_positions(*make(seed), 0.01).sum()


def timed(label, fn):
    t0 = time.perf_counter()
    fn()
    print(f"{label:<28}{time.perf_counter() - t0:6.2f} s")


if __name__ == "__main__":
    seeds = [42, 43, 44, 45]
    timed("python, 1 thread", lambda: [run_py(s) for s in seeds])

    with ThreadPoolExecutor(4) as ex:
        timed("python, 4 threads", lambda: list(ex.map(run_py, seeds)))

    with ProcessPoolExecutor(4) as ex:
        list(ex.map(run_py, seeds))            # start the workers first
        timed("python, 4 processes", lambda: list(ex.map(run_py, seeds)))

    data = [make(s) for s in seeds * 50]       # 200 series for the fast version
    trail_nb(*data[0], 0.01)                   # compile before timing
    timed("numba nogil, 1 thread x200", lambda: [trail_nb(p, e, 0.01) for p, e in data])

    with ThreadPoolExecutor(4) as ex:
        timed("numba nogil, 4 threads x200", lambda: list(ex.map(lambda d: trail_nb(*d, 0.01), data)))
```

```text
python, 1 thread              0.81 s
python, 4 threads             0.76 s
python, 4 processes           0.21 s
numba nogil, 1 thread x200    0.29 s
numba nogil, 4 threads x200   0.06 s
```

- **4 threads, pure Python: no gain** (0.81 → 0.76 s). The GIL serialises the loops.
- **4 processes: 3.9x.** Each has its own interpreter and GIL. The cost: process start-up and **pickling** data between them, so send seeds or file paths, not gigabytes.
- **Numba with `nogil=True` in 4 threads: about 5x** (0.29 → 0.06 s), with no copying: the compiled function releases the GIL while it runs.

Python 3.13 added an experimental **free-threaded** build without the GIL; since **Python 3.14** (October 2025, PEP 779) it is officially supported but still an optional, separate build, and C extensions are still catching up: check every dependency before relying on it.

> **Common misconception:** "Python can't use multiple cores." Pure-Python threads can't for CPU work, but processes can, and so can threads running NumPy, Numba `nogil` or Cython `nogil` code.

---

## 12. Practice exercises

### Exercise 1 — Read a profile

In a cProfile report, `load_data` has `tottime` 0.1 s and `cumtime` 6.0 s; `parse_row` (called by `load_data`) has `ncalls` 2,000,000 and `tottime` 5.5 s. Where should you optimise?

**Answer:** In `parse_row`: `load_data` itself is cheap (tottime 0.1 s); its cumtime is the 2 million `parse_row` calls. Better still, stop calling Python per row: use a vectorized reader (`pd.read_csv`, Polars, Parquet from topic 3).

### Exercise 2 — Trailing stop by hand

Prices `50, 52, 55, 53, 52, 54`, entry signal only at step 0, trail 5%. Give the positions.

**Answer:** `1 1 1 1 0 0`. The peak 55 at step 2 sets the stop at 52.25; 53 holds, 52 exits; step 5 has no entry signal, so it stays flat.

### Exercise 3 — EWMA in Numba

An exponentially weighted moving average is `out[i] = α·x[i] + (1 − α)·out[i−1]`. Write it with `@njit`, compute it for `[10, 12, 11, 13]` with α = 0.5 and check it against pandas. Then write max drawdown as a one-pass Numba loop.

**Answer:** Both are running-state loops (pandas computes EWMA with a compiled loop too):

```python
import numpy as np
import pandas as pd
from numba import njit


@njit(cache=True)
def ewma(x, alpha):
    out = np.empty_like(x)
    out[0] = x[0]

    for i in range(1, len(x)):
        out[i] = alpha * x[i] + (1.0 - alpha) * out[i - 1]

    return out


@njit(cache=True)
def max_drawdown(equity):
    peak = equity[0]
    worst = 0.0

    for v in equity:
        peak = max(peak, v)
        worst = min(worst, v / peak - 1.0)

    return worst


x = np.array([10.0, 12.0, 11.0, 13.0])
print("ewma:", ewma(x, 0.5))
print("pandas agrees:", np.allclose(ewma(x, 0.5), pd.Series(x).ewm(alpha=0.5, adjust=False).mean()))
eq = np.array([100.0, 120.0, 90.0, 130.0, 104.0])
print("max drawdown:", max_drawdown(eq))
print("numpy check :", (eq / np.maximum.accumulate(eq) - 1).min())
```

```text
ewma: [10. 11. 11. 12.]
pandas agrees: True
max drawdown: -0.25
numpy check : -0.25
```

By hand: 10, then 0.5·12 + 0.5·10 = 11, then 0.5·11 + 0.5·11 = 11, then 0.5·13 + 0.5·11 = 12. `adjust=False` is the recursive form. Drawdown: peak 120 → 90 is −25%, the deepest, matching the vectorized check.

### Exercise 4 — Why is the first call slow?

A colleague times a Numba function once and reports it is "slower than Python". What happened and how should they measure?

**Answer:** The first call includes JIT compilation (about 0.5 s in section 5). Warm up once, then time repeated calls with `timeit`; `cache=True` avoids recompiling at each program start, and consistent dtypes avoid extra signatures.

### Exercise 5 — Find the race

```python
@njit(parallel=True)
def pnl_by_symbol(sym_id, pnl, out):
    for i in prange(len(pnl)):
        out[sym_id[i]] += pnl[i]
```

What is wrong and how do you fix it?

**Answer:** Iterations on different threads add to the same `out[s]`: a data race that loses updates at random. Parallelise over **symbols** instead (each iteration owns one `out[s]`), give each thread a private array and sum at the end, or simply run it serially — one pass is already fast.

### Exercise 6 — Threads or processes?

You must run 32 independent pure-Python simulations, each taking 30 s, on an 8-core machine. Threads or processes? What changes if the inner function is a Numba kernel with `nogil=True`?

**Answer:** Processes (`ProcessPoolExecutor`), roughly 8x faster; threads gain almost nothing under the GIL. Pass seeds or paths, not large data. With a `nogil` Numba kernel, threads work too and skip pickling.

### Exercise 7 — Choose the tool

For each, choose vectorized NumPy, Numba, or C++: (a) daily returns for 3,000 stocks; (b) a queue-position fill simulator replaying 2 billion order-book events in research; (c) an exchange gateway that must react within 10 microseconds.

**Answer:** (a) Vectorized NumPy/pandas: a plain array operation. (b) Numba or a C++ extension: path-dependent and huge, but research. (c) C++ or Rust: predictable microsecond latency rules out the interpreter.

---

## 13. Summary

- **Profile before optimising**: `timeit` for one statement, `cProfile` for the pipeline (tottime vs cumtime), `line_profiler` for lines, `py-spy` for live processes.
- **Path-dependent logic** (trailing stops, fills, order books) does not vectorize cleanly; write the loop and **compile it**.
- **Numba `@njit`**: nopython mode, NumPy arrays in, ~200x faster than the Python loop here; first call compiles (`cache=True`), each type signature compiles separately; no pandas inside.
- **Welford-style online updates** give a stable rolling variance in one pass: 5e-6 error vs 0.49 for cumsum.
- **`parallel=True` + `prange`** over independent work (6.2x on 8 cores); never share writable slots between iterations.
- **Cython**: C types and typed memoryviews, ahead-of-time build; same speed as Numba for this loop.
- **C++/Rust** for live latency-critical paths and complex structures, often exposed to Python via pybind11/PyO3.
- **GIL**: threads don't speed up pure-Python CPU work; processes do; `nogil` compiled code lets threads run in parallel.

### Key terms

| Term | Plain meaning |
|---|---|
| Profiler | A tool that measures where a program spends its time |
| tottime / cumtime | Time inside a function itself / including its callees |
| Path dependence | Each step depends on state left by earlier steps |
| JIT compilation | Compiling code at runtime, on first call, for the actual types |
| nopython mode | Numba compiles the whole function without the Python interpreter |
| prange | Numba's parallel range: loop iterations split across threads |
| Data race | Threads writing the same memory without coordination, losing updates |
| Typed memoryview | Cython's direct, typed view of an array buffer |
| GIL | The lock that lets one thread run Python bytecode at a time |

### Further reading

- The Numba documentation: "A ~5 minute guide to Numba" and "Automatic parallelization with @jit".
- Kurt Smith, *Cython: A Guide for Python Programmers* (O'Reilly).
- Micha Gorelick and Ian Ozsvald, *High Performance Python* (2nd ed.) — profiling, compilers and multiprocessing chapters.

**Next:** topic 5, *Modern C++ for low latency* — what changes when the whole system, not just a kernel, must be fast and predictable.
