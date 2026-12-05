# Probability & Distributions – Fat Tails in Market Returns

## 1. Why this matters for a quant developer

It is 3 a.m. and BTC-perp has just dropped 10% in a day. The risk dashboard you built says the daily volatility is 2%, so the move is a "5-sigma event". Under a **normal distribution** that should happen roughly once in several thousand years. Yet everyone on the desk has seen moves like this several times.

The maths was not wrong. The **model** was: real returns are not normal. They have **fat tails**: extreme days happen far more often than the bell curve predicts.

As a quant developer you will meet distributions everywhere:

- **Risk systems** turn "volatility 2%" into "how bad can tomorrow be?" (VaR, topic 27). The answer depends on the distribution you assume.
- **Simulators** draw random returns (Monte Carlo, topic 20). Wrong distribution, too-gentle stress tests.
- **Statistics code** (t-tests, topic 14) has distribution assumptions baked in.
- **Interviews** almost always include probability puzzles.

> **Not investment advice.** Everything here is statistics and engineering practice. No distribution, however well fitted, tells you what the market will do tomorrow.

---

## 2. Random variables, PMF, PDF and CDF

A **random variable** is a number decided by a random outcome: a die face, tomorrow's SPY return, the number of fills in the next minute.

- A **discrete** random variable takes countable values (die faces, number of trades).
- A **continuous** random variable can take any value in a range (a return of -0.0137...).

Three functions describe them:

| Function | For | Meaning |
|---|---|---|
| **PMF** (probability mass function) | discrete | `P(X = x)`, the probability of each exact value |
| **PDF** (probability density function) | continuous | density `f(x)`; probability = area under the curve |
| **CDF** (cumulative distribution function) | both | `F(x) = P(X <= x)`, rises from 0 to 1 |

For a continuous variable, `P(X = exactly 0.01)` is 0. Only ranges have probability: `P(a < X <= b) = F(b) - F(a)`. A PDF value can be larger than 1 (it is a density, not a probability); the total area is always 1.

### Worked example by hand: the sum of two dice

There are 6 × 6 = 36 equally likely outcomes. The sum 7 can be made 6 ways (1+6, 2+5, 3+4, 4+3, 5+2, 6+1), so `P(sum = 7) = 6/36 = 0.1667`. The sum 2 needs (1,1): `1/36 = 0.0278`.

The CDF adds the PMF up: `P(sum <= 4) = (1 + 2 + 3)/36 = 6/36 = 0.1667`.

```python
import numpy as np

# PMF of the sum of two fair dice, built by counting all 36 outcomes
faces = np.arange(1, 7)
sums = (faces[:, None] + faces[None, :]).ravel()
values, counts = np.unique(sums, return_counts=True)
pmf = counts / 36
cdf = np.cumsum(pmf)

print("counts:", dict(zip(values.tolist(), counts.tolist())))
print("P(sum = 7)  =", round(pmf[values == 7][0], 4))
print("P(sum <= 4) =", round(cdf[values == 4][0], 4))
print("P(sum > 9)  =", round(1 - cdf[values == 9][0], 4))
```

```text
counts: {2: 1, 3: 2, 4: 3, 5: 4, 6: 5, 7: 6, 8: 5, 9: 4, 10: 3, 11: 2, 12: 1}
P(sum = 7)  = 0.1667
P(sum <= 4) = 0.1667
P(sum > 9)  = 0.1667
```

`P(X > x) = 1 - F(x)` is the **survival function** (`sf` in SciPy, more accurate than `1 - cdf` for tiny tails). The inverse CDF is the **quantile function** (`ppf`): "which return is worse than 99% of days?", the core of parametric VaR.

---

## 3. The normal distribution

The **normal** (Gaussian) distribution `N(μ, σ²)` is the bell curve, described by two numbers: the mean `μ` (centre) and the standard deviation `σ` (width). The **standard normal** `Z` has `μ = 0`, `σ = 1`.

Any normal value can be turned into a **z-score**: `z = (x - μ) / σ`, "how many standard deviations from the mean". This is the "sigma" in "a 5-sigma move".

The rule everyone memorises:

| Range | Probability inside | Outside (both tails) |
|---|---|---|
| ±1σ | 68.27% | about 1 day in 3 |
| ±2σ | 95.45% | about 1 day in 22 |
| ±3σ | 99.73% | about 1 day in 370 |

### Worked example by hand

A stock has daily returns with mean 0 and volatility 2%. How likely is a -5% day if returns were normal?

- `z = (-0.05 - 0) / 0.02 = -2.5`
- From a z-table, `P(Z <= -2.5) ≈ 0.0062`
- Over 252 trading days: `252 × 0.0062 ≈ 1.56` such days per year.

```python
from scipy.stats import norm

# Daily return model: mean 0, volatility 2% per day
mu, sigma = 0.0, 0.02

x = -0.05                       # a -5% day
z = (x - mu) / sigma
print(f"z-score of a -5% day : {z:.2f}")
print(f"P(return <= -5%)     : {norm.cdf(x, loc=mu, scale=sigma):.5f}")
print(f"expected per 252 days: {252 * norm.cdf(z):.2f}")

# The 68-95-99.7 rule
for k in (1, 2, 3):
    print(f"P(|Z| < {k}) = {norm.cdf(k) - norm.cdf(-k):.4f}")

# The other direction: the 1% worst day (a quantile, via the inverse CDF)
print(f"1% quantile of daily return: {norm.ppf(0.01, loc=mu, scale=sigma):.4%}")
```

```text
z-score of a -5% day : -2.50
P(return <= -5%)     : 0.00621
expected per 252 days: 1.56
P(|Z| < 1) = 0.6827
P(|Z| < 2) = 0.9545
P(|Z| < 3) = 0.9973
1% quantile of daily return: -4.6527%
```

The 1% quantile `-4.65%` is `-2.326 × 2%`: parametric VaR is just "normal quantile × volatility".

### Why the normal is everywhere anyway

It has two parameters, sums of normals are normal, and the central limit theorem (section 9) pushes averages towards it. Good for **averages** such as a strategy's mean return; poor for **single-day returns in the tails**.

> **Common misconception:** "Volatility 2% means the price will not move more than 2%." Volatility is one standard deviation. Under a normal model, about one day in three moves more than 1σ, and with real fat tails a 5σ day is not rare at all.

---

## 4. The log-normal distribution and prices

Prices cannot go below zero, but a normal distribution allows any negative number. The standard fix: model the **log return** `r = ln(P1 / P0)` as normal. Then

```text
P1 = P0 × exp(r),   r ~ N(μ, σ²)
```

and `P1` follows a **log-normal** distribution: always positive, skewed to the right (a long tail of big winners, losses capped at -100%). This is the assumption behind geometric Brownian motion and Black–Scholes (topics 20 and 22).

Two facts that trip people up:

| Quantity | Formula | Example: P0 = 100, μ = 0, σ = 0.20 |
|---|---|---|
| Median of P1 | `P0 × exp(μ)` | 100.00 |
| Mean of P1 | `P0 × exp(μ + σ²/2)` | `100 × exp(0.02)` = 102.02 |

The mean is above the median because the right tail is longer. Half of the paths end below 100, yet the average price is 102.

### Log returns add, simple returns do not

If a price goes +10% then -10%, the simple returns sum to 0, but you have lost money: `1.10 × 0.90 = 0.99`, a -1% total. Log returns add correctly: `ln(1.10) + ln(0.90) = 0.0953 - 0.1054 = -0.0101`, and `exp(-0.0101) - 1 = -1%`.

```python
import numpy as np

rng = np.random.default_rng(42)

# One year of log returns: mu = 0, sigma = 20% per year, start at 100
P0, mu, sigma = 100.0, 0.0, 0.20
log_ret = rng.normal(mu, sigma, size=1_000_000)
P1 = P0 * np.exp(log_ret)       # log-normal prices: never below zero

print(f"min price      : {P1.min():.2f}")
print(f"median price   : {np.median(P1):.2f}   theory {P0 * np.exp(mu):.2f}")
print(f"mean price     : {P1.mean():.2f}   theory {P0 * np.exp(mu + sigma**2 / 2):.2f}")
print(f"P(price < 100) : {(P1 < 100).mean():.4f}")

# Log returns add across days; simple returns do not
daily = np.array([0.10, -0.10])             # +10% then -10% (simple)
print("sum of simple returns :", daily.sum())
print("true 2-day return     :", round(np.prod(1 + daily) - 1, 4))
log_daily = np.log1p(daily)
print("sum of log returns    :", round(log_daily.sum(), 4),
      "-> exp(sum) - 1 =", round(np.expm1(log_daily.sum()), 4))
```

```text
min price      : 37.32
median price   : 99.98   theory 100.00
mean price     : 102.02   theory 102.02
P(price < 100) : 0.5003
sum of simple returns : 0.0
true 2-day return     : -0.01
sum of log returns    : -0.0101 -> exp(sum) - 1 = -0.01
```

Prefer `np.log1p(x)` / `np.expm1(x)` to `np.log(1 + x)` / `np.exp(x) - 1`: they stay accurate for tiny tick-level returns.

> **Interview angle:** "A stock's log return is N(0, σ²). Is the expected price above, below or equal to today's?" Above: `E[P1] = P0 × exp(σ²/2)`, while the median is unchanged.

---

## 5. Moments: mean, variance, skewness and kurtosis

**Moments** summarise the shape of a distribution in a few numbers. With `m` the mean and `mk = average of (x - m)^k`:

| Moment | Formula | What it says about returns |
|---|---|---|
| Mean | `m` | typical drift (tiny and noisy for daily returns) |
| Variance | `m2` (std = `sqrt(m2)`) | size of typical moves, i.e. volatility |
| **Skewness** | `m3 / m2^1.5` | asymmetry: negative = long left tail (crashes) |
| **Kurtosis** | `m4 / m2^2` | tail weight: normal = 3 |
| **Excess kurtosis** | `m4 / m2^2 - 3` | 0 for normal; > 0 = **fat tails** (leptokurtic) |

### Worked example by hand: "picking up pennies"

A strategy that sells insurance-like options earns +1% on six days and loses -6% on the seventh. Returns: `[1, 1, 1, 1, 1, 1, -6]` (in %).

1. Mean: `(6 - 6) / 7 = 0`.
2. `m2 = (6 × 1² + 6²) / 7 = (6 + 36) / 7 = 6`.
3. `m3 = (6 × 1³ + (-6)³) / 7 = (6 - 216) / 7 = -30`.
4. `m4 = (6 × 1⁴ + 6⁴) / 7 = (6 + 1296) / 7 = 186`.
5. Skewness `= -30 / 6^1.5 = -30 / 14.70 = -2.04`.
6. Kurtosis `= 186 / 36 = 5.17`, excess kurtosis `= 2.17`.

Strongly negative skew plus fat tails: steady small gains, rare big losses. A Sharpe ratio alone hides this shape completely.

```python
import numpy as np
from scipy.stats import skew, kurtosis

# Six small wins, one big loss (in %): a "picking up pennies" profile
r = np.array([1, 1, 1, 1, 1, 1, -6], dtype=float)

m = r.mean()
m2 = np.mean((r - m) ** 2)      # population variance
m3 = np.mean((r - m) ** 3)
m4 = np.mean((r - m) ** 4)

print(f"mean={m:.3f}  m2={m2:.3f}  m3={m3:.3f}  m4={m4:.3f}")
print(f"skew (by hand)   = {m3 / m2**1.5:.4f}")
print(f"kurtosis (hand)  = {m4 / m2**2:.4f}")
print(f"scipy skew       = {skew(r):.4f}")
print(f"scipy kurtosis   = {kurtosis(r):.4f}   <- EXCESS kurtosis (Fisher)")
print(f"scipy fisher=False = {kurtosis(r, fisher=False):.4f}")
```

```text
mean=0.000  m2=6.000  m3=-30.000  m4=186.000
skew (by hand)   = -2.0412
kurtosis (hand)  = 5.1667
scipy skew       = -2.0412
scipy kurtosis   = 2.1667   <- EXCESS kurtosis (Fisher)
scipy fisher=False = 5.1667
```

`scipy.stats.kurtosis` returns **excess** kurtosis by default (`fisher=True`), while pandas `Series.kurt()` returns a bias-corrected excess kurtosis. Comparing one tool's output to "3" and another's to "0" is a classic bug.

> **Common misconception:** "High kurtosis means the distribution is peaked." The fourth power makes big deviations dominate: think "tail weight", not "pointiness".

---

## 6. Student-t and fat tails

The **Student-t** distribution has one extra parameter, the **degrees of freedom** `ν` (nu). Small `ν` means heavy tails; as `ν → ∞` it becomes the normal. It is the simplest workhorse for fat-tailed returns.

Key facts (for the standard t):

| ν | Variance `ν/(ν-2)` | Excess kurtosis `6/(ν-4)` |
|---|---|---|
| 3 | 3.000 | infinite (4th moment does not exist) |
| 5 | 1.667 | 6.00 |
| 10 | 1.250 | 1.00 |
| 30 | 1.071 | 0.23 |

The variance exists only for `ν > 2`, the kurtosis only for `ν > 4`; at `ν = 1` (the **Cauchy** distribution) not even the mean exists.

To compare fairly with a normal, rescale the t so its variance is 1: multiply draws by `sqrt((ν-2)/ν)`. Now the two distributions have the same volatility, and only the shape differs:

```python
import numpy as np
from scipy.stats import norm, t

# Two-sided probability of a k-sigma move: normal vs Student-t
# rescaled to the same variance (std = 1)
print(" k   normal     t(nu=5)    t(nu=3)")
for k in (2, 3, 4, 5, 6):
    row = [2 * norm.sf(k)]
    for nu in (5, 3):
        scale = np.sqrt((nu - 2) / nu)      # makes the t variance exactly 1
        row.append(2 * t.sf(k / scale, df=nu))
    print(f" {k}   " + "   ".join(f"{p:.2e}" for p in row))
```

```text
 k   normal     t(nu=5)    t(nu=3)
 2   4.55e-02   4.93e-02   4.05e-02
 3   2.70e-03   1.17e-02   1.38e-02
 4   6.33e-05   3.57e-03   6.17e-03
 5   5.73e-07   1.33e-03   3.24e-03
 6   1.97e-09   5.73e-04   1.90e-03
```

Read the 5σ row: normal says `5.7e-7` (once in about 7,000 years), the variance-matched t(3) says `3.2e-3` (about once a year): over 5,000 times more often. At 2σ, the t(3) is actually *less* likely than the normal: fat-tailed distributions put more mass in the centre and in the far tails, and less in the "shoulders".

---

## 7. Real returns vs the normal: simulate and compare tails

We cannot download real data here (no network calls), so we simulate ten years of "market-like" daily returns from a t(3) rescaled to 2% daily volatility, and compare with a normal of the same volatility. Empirical studies of equity and crypto returns typically find tail behaviour of this kind; the exact ν varies by asset and period.

```python
import numpy as np
from scipy.stats import norm, kurtosis, skew, jarque_bera

rng = np.random.default_rng(42)
n_days, vol, nu = 2520, 0.02, 3          # ~10 years of daily returns

# "Market-like" returns: Student-t(3) rescaled to 2% daily volatility
fat = rng.standard_t(nu, size=n_days) * vol * np.sqrt((nu - 2) / nu)
# What a normal model assumes: same volatility, thin tails
thin = rng.normal(0, vol, size=n_days)

for name, r in (("normal", thin), ("t(3)", fat)):
    s = r.std(ddof=1)
    z = (r - r.mean()) / s
    jb = jarque_bera(r)
    print(f"{name:7s} std={s:.4f} skew={skew(r):+.2f} "
          f"excess kurt={kurtosis(r):6.2f} worst={r.min():+.2%} "
          f"days |z|>4: {np.sum(np.abs(z) > 4):3d}  JB p={jb.pvalue:.3g}")

print(f"normal model expects {n_days * 2 * norm.sf(4):.2f} days beyond 4 sigma")

# Compare quantiles: empirical (fat) vs normal with the same std
s = fat.std(ddof=1)
print("\nquantile   empirical   normal")
for q in (0.001, 0.01, 0.05, 0.5, 0.95, 0.99, 0.999):
    print(f"{q:7.3f}   {np.quantile(fat, q):+.4f}    {norm.ppf(q, 0, s):+.4f}")
```

```text
normal  std=0.0204 skew=+0.03 excess kurt=  0.02 worst=-7.06% days |z|>4:   0  JB p=0.798
t(3)    std=0.0185 skew=+0.20 excess kurt=  7.28 worst=-10.56% days |z|>4:  17  JB p=0

normal model expects 0.16 days beyond 4 sigma

quantile   empirical   normal
  0.001   -0.0949    -0.0573
  0.010   -0.0545    -0.0431
  0.050   -0.0293    -0.0305
  0.500   +0.0001    +0.0000
  0.950   +0.0263    +0.0305
  0.990   +0.0501    +0.0431
  0.999   +0.0956    +0.0573
```

What to read from this:

- **17 days beyond 4σ**, where a normal model expects 0.16. A normal-based risk system would call each one a once-in-a-lifetime event.
- At the **5% quantile** the two agree (-2.9% vs -3.1%); at the **0.1% quantile** the fat-tailed loss is two thirds bigger (-9.5% vs -5.7%). 95% risk can look fine while 99.9% risk is badly underestimated.
- The **Jarque–Bera** test (do skewness and kurtosis match a normal's?) gives p ≈ 0: normality rejected. P-values are topic 14.
- The sample excess kurtosis (7.28) is noisy: the true value for t(3) is infinite, and another seed gives a very different number. Treat kurtosis estimates as "big" or "small", not precise.

A **Q-Q plot** (empirical quantiles against normal quantiles) shows the same thing: a straight line for normal data, an S-bend for fat tails. The quantile table is a Q-Q plot in text form.

> **Try it yourself:** Change `nu` to 5 and to 30 and re-run. Watch the count of 4σ days and the 0.1% quantile shrink towards the normal values.

---

## 8. The law of large numbers

The **law of large numbers** (LLN) says: the average of many independent draws from the same distribution converges to the true mean, **if the true mean exists**.

It is why Monte Carlo works (topic 20), and why a small edge needs *many* trades before it shows up reliably.

```python
import numpy as np

rng = np.random.default_rng(42)
n = 1_000_000

dice = rng.integers(1, 7, size=n)               # true mean 3.5
cauchy = rng.standard_cauchy(size=n)            # has NO mean at all

run_dice = np.cumsum(dice) / np.arange(1, n + 1)
run_cauchy = np.cumsum(cauchy) / np.arange(1, n + 1)

print("     N    dice mean   cauchy mean")
for k in (10, 100, 1_000, 10_000, 100_000, 1_000_000):
    print(f"{k:8d}   {run_dice[k-1]:.4f}     {run_cauchy[k-1]:+.4f}")
```

```text
     N    dice mean   cauchy mean
      10   3.1000     -2.8689
     100   3.6400     -0.1793
    1000   3.4880     +2.8556
   10000   3.4752     +0.6317
  100000   3.4998     +6.8763
 1000000   3.4981     +2.4559
```

The dice average settles near 3.5. The Cauchy average never settles: every so often a single enormous draw drags it somewhere new. Real returns are not Cauchy, but the lesson carries over: **the fatter the tails, the more data you need** before averages are trustworthy, and one extreme day can move a sample mean a lot.

> **Common misconception (gambler's fallacy):** "After ten reds, black is due." The LLN does not *correct* past results; it *dilutes* them with many future ones.

---

## 9. The central limit theorem and its limits

The **central limit theorem** (CLT): if `X1, ..., Xn` are independent with the same distribution, mean `μ` and **finite variance** `σ²`, then their sum (or average) is approximately normal for large n:

```text
sum of n draws  ≈  N(n·μ, n·σ²)
mean of n draws ≈  N(μ, σ²/n)     ->  standard error = σ / sqrt(n)
```

So a strategy's *average* daily return over 500 days is close to normal even if each day is fat-tailed. Topic 14 builds t-tests on exactly this.

### How fast does it converge?

For independent identical draws, excess kurtosis shrinks like `κ / n`: the sum of n draws has `1/n` of the single-draw excess kurtosis. Check by hand for a t(6) (excess kurtosis `6/(6-4) = 3`): 5 days → `3/5 = 0.6`, 21 days → `3/21 = 0.14`.

```python
import numpy as np
from scipy.stats import kurtosis

rng = np.random.default_rng(42)

# Daily returns from Student-t(6): fat tails, excess kurtosis 6/(nu-4) = 3
daily = rng.standard_t(6, size=(400_000, 63))

print("horizon   sample excess kurt   theory 3/n")
for days in (1, 5, 21, 63):
    summed = daily[:, :days].sum(axis=1)
    print(f"{days:4d} d        {kurtosis(summed):5.2f}            {3 / days:5.2f}")
```

```text
horizon   sample excess kurt   theory 3/n
   1 d         2.77             3.00
   5 d         0.59             0.60
  21 d         0.14             0.14
  63 d         0.06             0.05
```

Even with 400,000 samples the one-day estimate (2.77) undershoots the true 3: tails are hard to estimate.

### Where the CLT lets you down

| Assumption | What real markets do | Consequence |
|---|---|---|
| Finite variance | Usually yes, but tails can be very heavy | Convergence can be slow; Cauchy-like data never converges |
| Independence | Volatility clusters: calm weeks and wild weeks (topic 19) | Monthly returns stay fatter-tailed than `κ/n` predicts |
| Same distribution | Regimes change (2020 crash, crypto cycles) | Old data describes a different market |

The practical rule: use the CLT for **averages** (mean returns, estimated Sharpe ratios), be very careful using it for **tails** (worst day, worst month, liquidation risk).

---

## 10. Classic interview probability puzzles

Quant interviews love short probability questions. The pattern: define the random variable, find a clean argument (symmetry, a geometric distribution, or a "first-step" equation), and then sanity-check by simulation.

### Puzzle 1 — Rolls until the first six

Each roll succeeds with `p = 1/6`. The number of rolls to the first success is **geometric**, with mean `1/p = 6`.

### Puzzle 2 — Tosses until two heads in a row (HH)

Use **first-step analysis**. Let `E0` = expected tosses from scratch, `E1` = expected tosses when the last toss was H.

```text
E0 = 1 + 0.5·E1 + 0.5·E0        (toss: H -> state 1, T -> back to start)
E1 = 1 + 0.5·0  + 0.5·E0        (toss: H -> done,    T -> back to start)
```

From the first line `E0 = 2 + E1`. Substitute into the second: `E1 = 1 + 0.5(2 + E1)`, so `0.5·E1 = 2`, `E1 = 4`, `E0 = 6`.

For **HT** the answer is only 4: once you have an H, a T finishes and another H keeps you in the same state, so you never fall back to the start. Same probability per toss pair, different waiting time: a favourite trick question.

### Puzzle 3 — Roll a die, with one optional re-roll

You roll a die and are paid the face value. You may re-roll once, but then you must keep the second roll. Best strategy and value?

A re-roll is worth `3.5` on average, so keep 4, 5 or 6 and re-roll 1, 2 or 3:

```text
Value = P(keep)·E[face | keep] + P(re-roll)·3.5
      = 0.5 × 5 + 0.5 × 3.5 = 4.25
```

```python
import numpy as np

rng = np.random.default_rng(42)
N = 200_000

# Puzzle 1: expected rolls until the first six
rolls = rng.geometric(1 / 6, size=N)
print(f"rolls until a six : {rolls.mean():.3f}   (theory 6)")

# Puzzle 2: expected coin tosses until two heads in a row (HH) vs HT
def tosses_until(pattern, rng):
    last, n = "", 0
    while True:
        last = (last + ("H" if rng.random() < 0.5 else "T"))[-2:]
        n += 1
        if last == pattern:
            return n

hh = np.mean([tosses_until("HH", rng) for _ in range(N)])
ht = np.mean([tosses_until("HT", rng) for _ in range(N)])
print(f"tosses until HH   : {hh:.3f}   (theory 6)")
print(f"tosses until HT   : {ht:.3f}   (theory 4)")

# Puzzle 3: roll a die, you may re-roll once; keep the first roll if >= 4
first = rng.integers(1, 7, size=N)
second = rng.integers(1, 7, size=N)
payout = np.where(first >= 4, first, second)
print(f"re-roll game value: {payout.mean():.3f}   (theory 4.25)")
```

```text
rolls until a six : 5.994   (theory 6)
tosses until HH   : 5.984   (theory 6)
tosses until HT   : 3.998   (theory 4)
re-roll game value: 4.246   (theory 4.25)
```

> **Interview angle:** The method matters more than the number. Define the states out loud, write the equations, and offer to verify with a short simulation.

---

## 11. Pitfalls when working with distributions in code

| Pitfall | Symptom | Fix |
|---|---|---|
| Mixing up kurtosis conventions | "Kurtosis is 2.5, so tails are thin" (it was excess kurtosis) | Know your tool: SciPy and pandas report **excess** kurtosis |
| `1 - cdf(x)` for tiny tails | Returns exactly 0 for extreme x | Use `sf(x)`, or `logsf` for very small values |
| Simple returns summed over time | Multi-day returns are wrong, especially for big moves | Sum log returns, or compound `prod(1 + r) - 1` |
| Normal model for tail risk | 99.9% loss heavily underestimated | Use fat-tailed models, historical or stress scenarios |
| `scale` parameter confusion | `t(df=3)` used as if its std were 1 (it is `sqrt(3)` ≈ 1.73) | Rescale by `sqrt((ν-2)/ν)` to match a target volatility |

---

## 12. Practice exercises

### Exercise 1 — A normal tail by hand

Daily returns are modelled as normal with mean 0 and volatility 1.5%. What is the probability of a day worse than -3%, and how many such days per 252-day year does the model expect?

**Answer:** `z = -0.03 / 0.015 = -2`. `P(Z <= -2) = 0.0228`, so about `252 × 0.0228 = 5.7` days per year. In SciPy: `norm.cdf(-0.03, 0, 0.015)` gives `0.022750`, and `252 * norm.cdf(-2)` gives `5.73`.

### Exercise 2 — Log-normal median and mean

A stock trades at 50. Its one-year log return is modelled as `N(0.05, 0.30²)`. Compute the median and the mean price in one year.

**Answer:** Median `= 50 × exp(0.05) = 52.56`. Mean `= 50 × exp(0.05 + 0.09/2) = 50 × exp(0.095) = 54.98`. Running `50*np.exp(0.05)` and `50*np.exp(0.05 + 0.3**2/2)` prints `52.5636` and `54.9829`. The gap comes from `σ²/2 = 0.045`: the higher the volatility, the further the mean sits above the median.

### Exercise 3 — Skewness and kurtosis by hand

Compute skewness and excess kurtosis of `[-1, -1, -1, 3]`.

**Answer:** Mean = 0. `m2 = (1 + 1 + 1 + 9)/4 = 3`, `m3 = (-1 - 1 - 1 + 27)/4 = 6`, `m4 = (1 + 1 + 1 + 81)/4 = 21`. Skewness `= 6 / 3^1.5 = 1.1547` (positive: one big win). Kurtosis `= 21/9 = 2.333`, excess `= -0.667`. SciPy prints `skew = 1.1547`, `kurtosis = -0.6667`, `kurtosis(fisher=False) = 2.3333`.

### Exercise 4 — Debug the tail check

A teammate's monitoring job flags assets with fat tails:

```python
from scipy.stats import kurtosis

def has_fat_tails(returns):
    return kurtosis(returns) > 3
```

It flags almost nothing, even assets with obvious crashes. Why?

**Answer:** `scipy.stats.kurtosis` returns **excess** kurtosis by default (normal = 0). The check `> 3` therefore requires *total* kurtosis above 6. The "pennies" series (excess 2.17) is missed. Fix: compare excess kurtosis with 0 plus a margin, or use `fisher=False` and compare with 3; better, also count 4σ days, since sample kurtosis is noisy.

### Exercise 5 — The Chevalier de Méré problem

Which is more likely: at least one six in 4 rolls of a die, or at least one double-six in 24 rolls of two dice?

**Answer:** Use the complement. `1 - (5/6)^4 = 1 - 0.4823 = 0.5177`. `1 - (35/36)^24 = 0.4914`. The first bet is better than even, the second slightly worse. The "at least one = 1 minus none" trick is the most useful move in interview probability.

### Exercise 6 — How rare is a -8% day?

An asset has 2% daily volatility. A risk report calls a -8% day "a 4-sigma event". How often should it happen under (a) a normal and (b) a t(3) rescaled to the same volatility?

**Answer:** One-sided probabilities: normal `norm.sf(4) = 3.17e-5`, once every 31,574 trading days, roughly once in 125 years. For t(3): `t.sf(4 / sqrt(1/3), 3) = 3.08e-3`, once every 324 days, about once every 1.3 years. Same volatility, nearly a 100× difference in frequency. Whoever picks the distribution is choosing the risk number.

### Exercise 7 — Interview: the maximum of two dice

You roll two dice and take the larger value. What is the expected value?

**Answer:** `P(max <= k) = (k/6)²`, so `P(max = k) = (k² - (k-1)²)/36 = (2k - 1)/36`: 1, 3, 5, 7, 9, 11 out of 36. Expected value `= (1·1 + 2·3 + 3·5 + 4·7 + 5·9 + 6·11)/36 = 161/36 = 4.472`. A one-million-roll simulation with `default_rng(42)` gives `4.4711`.

---

## 13. Summary

- **PMF**/**PDF** describe a random variable; the **CDF** gives `P(X <= x)`, and its inverse gives **quantiles** (the core of parametric VaR).
- The **normal** suits averages and noise, not tail risk.
- Normal **log returns** make prices **log-normal**: positive, mean above median by `exp(σ²/2)`. Log returns add; simple returns compound.
- **Skewness** = asymmetry, **kurtosis** = tail weight (normal 3, excess 0). Most libraries report excess kurtosis.
- **Student-t** with small ν: same volatility, extreme moves orders of magnitude more likely.
- **LLN**: averages converge if the mean exists. **CLT**: sums look normal if the variance is finite. Heavy tails, dependence and regime changes slow or break both.
- Puzzles: define states, use complements and first-step equations, verify with a seeded simulation.

### Key terms

| Term | Plain meaning |
|---|---|
| Random variable | A number decided by a random outcome |
| PMF / PDF | Probability of each value / density whose area is probability |
| CDF | Probability of being at or below x |
| Quantile | The value below which a given fraction of outcomes falls |
| z-score | Distance from the mean in standard deviations |
| Log-normal | Distribution of `exp(normal)`; standard model for prices |
| Skewness | Asymmetry; negative = long left tail |
| Excess kurtosis | Tail weight relative to the normal (normal = 0) |
| Fat tails | Extreme values far more common than the normal predicts |
| Student-t | Bell-shaped distribution with heavier tails controlled by ν |
| LLN | Averages converge to the true mean as n grows |
| CLT | Sums of many independent finite-variance draws look normal |

### Further reading

- Joseph Blitzstein & Jessica Hwang, *Introduction to Probability* — clear, with many puzzle-style exercises.
- Xinfeng Zhou, *A Practical Guide to Quantitative Finance Interviews* — the probability chapter is standard interview preparation.

**Next:** topic 14 turns these distributions into decisions: expected value, correlation, Bayes' theorem, and testing whether a strategy's returns are skill or luck.
