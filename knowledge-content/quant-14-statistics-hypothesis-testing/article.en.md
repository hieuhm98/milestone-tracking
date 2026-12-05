# Statistics & Hypothesis Testing – Skill or Luck?

## 1. Why this matters for a quant developer

A researcher drops a backtest on your desk: one year, mean daily return +0.08%, Sharpe ratio about 1. "Can we put it in production?" Before anyone discusses infrastructure, there is a statistical question: **is this edge real, or would random noise produce a result this good fairly often?**

The same question appears everywhere a quant developer works:

- A **parameter sweep** on your distributed backtester (topic 36) tried 400 combinations. The best one looks brilliant. Is it?
- A new execution algo saved 0.3 bp per order over 2 weeks. Real improvement or noise?
- The correlation between BTC and ETH was 0.9 last month. Can the risk model rely on it?

This topic gives you the tools: **expected value**, **variance**, **covariance** and **correlation**, **Bayes' theorem**, **standard error** and **confidence intervals**, **hypothesis tests** and **p-values**, the trap of **multiple testing**, and the **bootstrap**. Everything is computed by hand on small numbers first, then in Python.

> **Not investment advice.** A statistically significant backtest is still not a promise of future profits. Markets change, and costs and capacity (topics 25 and 35) can erase a real edge.

---

## 2. Expected value, variance and standard deviation

The **expected value** `E[X]` is the probability-weighted average outcome: what you earn *per trade on average* if you could repeat it forever.

```text
E[X]   = sum of p_i · x_i
Var(X) = E[(X - E[X])²] = sum of p_i · (x_i - E[X])²
Std(X) = sqrt(Var(X))
```

### Worked example by hand

A trading rule wins `+1R` with probability 0.55 and loses `-1R` with probability 0.45 (R = the amount risked per trade).

- `E[X] = 0.55 × 1 + 0.45 × (-1) = 0.10R` per trade.
- `Var(X) = 0.55 × (1 - 0.1)² + 0.45 × (-1 - 0.1)² = 0.55 × 0.81 + 0.45 × 1.21 = 0.4455 + 0.5445 = 0.99`.
- `Std(X) = sqrt(0.99) = 0.995R`.

The edge (0.1R) is ten times smaller than the noise (about 1R) of a single trade. Over 100 independent trades the mean adds up (`100 × 0.1 = 10R`) but the std grows only with the square root (`sqrt(100) × 0.995 = 9.95R`). So after 100 trades you are still losing money about one time in seven.

```python
import numpy as np

# A trade: 55% chance of +1R, 45% chance of -1R (R = amount risked)
outcomes = np.array([1.0, -1.0])
probs = np.array([0.55, 0.45])

ev = np.sum(probs * outcomes)
var = np.sum(probs * (outcomes - ev) ** 2)
print(f"EV = {ev:.2f} R   variance = {var:.4f}   std = {np.sqrt(var):.4f} R")

# Check by simulation: 100,000 trades
rng = np.random.default_rng(42)
trades = rng.choice(outcomes, p=probs, size=100_000)
print(f"simulated mean = {trades.mean():.4f}   std = {trades.std():.4f}")

# After 100 trades: mean 10 R, std sqrt(100) * 0.995 = 9.95 R
pnl_100 = rng.choice(outcomes, p=probs, size=(50_000, 100)).sum(axis=1)
print(f"100-trade PnL: mean {pnl_100.mean():.2f} R, std {pnl_100.std():.2f} R, "
      f"P(loss) = {(pnl_100 < 0).mean():.3f}")
```

```text
EV = 0.10 R   variance = 0.9900   std = 0.9950 R
simulated mean = 0.0970   std = 0.9953
100-trade PnL: mean 10.06 R, std 9.94 R, P(loss) = 0.134
```

Two rules to remember:

| Rule | Formula | Trading meaning |
|---|---|---|
| Means add | `E[X + Y] = E[X] + E[Y]` | Expected PnL of a book = sum of expected PnLs |
| Variances add only if independent | `Var(X + Y) = Var(X) + Var(Y) + 2·Cov(X, Y)` | Risk of a book depends on how positions move together |

> **Interview angle:** "Would you take a bet that pays +100 with probability 0.5 and -90 otherwise?" The EV is +5, but say what else matters: the size of the bet relative to your capital, and how many times you can repeat it. That leads to Kelly sizing (topic 27).

---

## 3. Covariance and correlation — and why correlation is unstable

**Covariance** measures whether two variables move together:

```text
Cov(X, Y) = average of (x - mean_x) · (y - mean_y)      (divide by n - 1 for a sample)
Corr(X, Y) = Cov(X, Y) / (Std(X) · Std(Y))               always between -1 and +1
```

Correlation is covariance with the units removed: +1 means perfectly linear together, -1 perfectly opposite, 0 no *linear* relationship.

### Worked example by hand

Four days of returns (%): `x = [1, -1, 2, 0]`, `y = [2, -1, 3, 0]`.

1. Means: `x̄ = 0.5`, `ȳ = 1`.
2. Deviations: x → `[0.5, -1.5, 1.5, -0.5]`, y → `[1, -2, 2, -1]`.
3. Products: `0.5, 3, 3, 0.5`, sum = 7. Sample covariance `= 7 / 3 = 2.333`.
4. Variances: `(0.25 + 2.25 + 2.25 + 0.25)/3 = 1.667` and `(1 + 4 + 4 + 1)/3 = 3.333`.
5. Correlation `= 2.333 / sqrt(1.667 × 3.333) = 2.333 / 2.357 = 0.990`.

```python
import numpy as np

# Four days of returns (%) for two assets
x = np.array([1.0, -1.0, 2.0, 0.0])
y = np.array([2.0, -1.0, 3.0, 0.0])

cov = np.cov(x, y, ddof=1)[0, 1]
corr = np.corrcoef(x, y)[0, 1]
print(f"cov = {cov:.4f}   corr = {corr:.4f}")
```

```text
cov = 2.3333   corr = 0.9899
```

### Correlation is not a constant

Risk models love a single correlation number. Markets do not cooperate: correlations tend to **rise in sell-offs**, exactly when diversification is needed most. Here two calm years with true correlation 0.3 are followed by a three-month crisis with correlation 0.8 and triple the volatility:

```python
import numpy as np
import pandas as pd

rng = np.random.default_rng(42)

def correlated(n, rho, vol):
    # Two return series with true correlation rho and daily volatility vol
    z1 = rng.standard_normal(n)
    z2 = rho * z1 + np.sqrt(1 - rho**2) * rng.standard_normal(n)
    return np.column_stack([z1, z2]) * vol

calm = correlated(500, rho=0.3, vol=0.01)      # two calm years
crisis = correlated(60, rho=0.8, vol=0.03)     # a three-month sell-off
df = pd.DataFrame(np.vstack([calm, crisis]), columns=["A", "B"])

print(f"calm-period corr   : {df.iloc[:500].corr().iloc[0, 1]:.2f}")
print(f"crisis-period corr : {df.iloc[500:].corr().iloc[0, 1]:.2f}")
print(f"full-sample corr   : {df.corr().iloc[0, 1]:.2f}")

rolling = df["A"].rolling(60).corr(df["B"])
print(f"60-day rolling corr in calm years: min {rolling.iloc[:500].min():.2f}, "
      f"max {rolling.iloc[:500].max():.2f}")
```

```text
calm-period corr   : 0.28
crisis-period corr : 0.80
full-sample corr   : 0.52
```

```text
60-day rolling corr in calm years: min 0.08, max 0.47
```

Three lessons:

- The **full-sample** number (0.52) describes neither regime. The 60 crisis days dominate because their moves are three times bigger.
- Even with a *constant* true correlation of 0.3, a 60-day window wanders between 0.08 and 0.47 just from **sampling noise**.
- Correlation only captures *linear* co-movement. Exercise 7 shows two variables that are completely dependent yet have zero correlation.

> **Common misconception:** "Correlation 0.9 between the two legs means the pair trade is safe." High correlation of returns says nothing about whether the *prices* stay together over time. That is cointegration (topic 29).

---

## 4. Conditional probability and Bayes' theorem

**Conditional probability** `P(A | B)` is the probability of A *given that* B happened: `P(A | B) = P(A and B) / P(B)`.

**Bayes' theorem** flips the condition:

```text
P(A | B) = P(B | A) · P(A) / P(B)
P(B)     = P(B | A) · P(A) + P(B | not A) · P(not A)
```

### Trading example: the crash alarm

Your team builds a crash alarm. On historical data:

- 2% of days are crash days (the **prior**, `P(crash) = 0.02`).
- The alarm fires on 90% of crash days (`P(alarm | crash) = 0.90`).
- It also fires on 10% of calm days (`P(alarm | calm) = 0.10`).

The alarm just fired. What is the probability that today is a crash day?

By hand, imagine 10,000 days:

| | Alarm | No alarm | Total |
|---|---|---|---|
| Crash | 180 | 20 | 200 |
| Calm | 980 | 8,820 | 9,800 |
| Total | 1,160 | 8,840 | 10,000 |

`P(crash | alarm) = 180 / 1,160 = 0.155`. Only about **15.5%**, not 90%. Crash days are rare, so false alarms from the huge number of calm days outnumber the true alarms more than five to one.

```python
import numpy as np

# Bayes: P(crash | alarm) = P(alarm | crash) * P(crash) / P(alarm)
p_crash = 0.02            # prior: 2% of days are crash days
p_alarm_crash = 0.90      # the alarm fires on 90% of crash days
p_alarm_calm = 0.10       # ...and on 10% of calm days (false alarms)

p_alarm = p_alarm_crash * p_crash + p_alarm_calm * (1 - p_crash)
posterior = p_alarm_crash * p_crash / p_alarm
print(f"P(alarm)         = {p_alarm:.4f}")
print(f"P(crash | alarm) = {posterior:.4f}")

# Check by simulating one million days
rng = np.random.default_rng(42)
crash = rng.random(1_000_000) < p_crash
alarm = np.where(crash, rng.random(crash.size) < p_alarm_crash,
                        rng.random(crash.size) < p_alarm_calm)
print(f"simulated        = {crash[alarm].mean():.4f}")
```

```text
P(alarm)         = 0.1160
P(crash | alarm) = 0.1552
simulated        = 0.1543
```

Confusing `P(alarm | crash)` with `P(crash | alarm)` is called the **base-rate fallacy**. It matters for every alert you build: a kill-switch trigger (topic 38) with a high false-alarm rate on a rare event will mostly fire on false alarms.

> **Interview angle:** Bayes questions are interview classics (disease tests, biased coins, "which of two dice was rolled"). Draw the 10,000-case table; it is faster and less error-prone than the formula.

---

## 5. Samples, estimates and the standard error

In trading you never see the **population** (all possible future days); you see a **sample** (the days you recorded). Every statistic you compute — mean return, volatility, Sharpe ratio, correlation — is an **estimate** with its own noise.

| Concept | Population (unknown) | Sample (computed) |
|---|---|---|
| Mean | `μ` | `x̄ = sum(x) / n` |
| Variance | `σ²` | `s² = sum((x - x̄)²) / (n - 1)` |

The `n - 1` (**Bessel's correction**, `ddof=1`) fixes the fact that deviations from the *sample* mean are slightly too small. NumPy's `np.std` defaults to `ddof=0`; pandas `.std()` defaults to `ddof=1`. With 1,000 days the difference is tiny; with 20 trades it is not.

The key quantity is the **standard error** of the mean:

```text
SE = s / sqrt(n)
```

It is the standard deviation of the sample mean across many hypothetical samples (the CLT from topic 13). It shrinks only with the square root of n: **four times the data halves the error**.

### Worked example by hand

250 days of returns with sample std 1%: `SE = 1% / sqrt(250) = 1% / 15.81 = 0.063%` per day. If the true edge is 0.05% per day, the noise in the estimate is bigger than the edge itself. One year of daily data cannot pin down a daily mean return of this size.

---

## 6. Confidence intervals

A **95% confidence interval** is a range built by a procedure that captures the true value in 95% of repeated samples:

```text
CI = x̄ ± t_crit · SE        (t_crit ≈ 1.97 for n = 250; ≈ 1.96 for large n)
```

We use the **Student-t** critical value (topic 13) because the std is itself estimated; for large n it is almost the normal 1.96.

```python
import numpy as np
from scipy import stats

rng = np.random.default_rng(42)

# One year (250 days) of daily strategy returns: true mean 0.05%, vol 1%
r = rng.normal(0.0005, 0.01, size=250)

n = r.size
mean = r.mean()
sd = r.std(ddof=1)                 # sample std: divide by n - 1
se = sd / np.sqrt(n)               # standard error of the mean
t_crit = stats.t.ppf(0.975, df=n - 1)

print(f"mean = {mean:.4%}   sd = {sd:.4%}   se = {se:.4%}")
print(f"t critical (95%, df={n-1}) = {t_crit:.3f}")
print(f"95% CI for the mean: [{mean - t_crit * se:.4%}, {mean + t_crit * se:.4%}]")

# The same interval from scipy
lo, hi = stats.t.interval(0.95, df=n - 1, loc=mean, scale=se)
print(f"scipy interval     : [{lo:.4%}, {hi:.4%}]")
```

```text
mean = 0.0013%   sd = 0.9408%   se = 0.0595%
t critical (95%, df=249) = 1.970
95% CI for the mean: [-0.1158%, 0.1185%]
scipy interval     : [-0.1158%, 0.1185%]
```

The true mean was 0.05% per day (about 12.6% a year), yet this particular year's sample mean is almost exactly 0. The interval runs from about -0.12% to +0.12% per day: a range covering "lose 29% a year" to "make 30% a year". That is what one year of daily data honestly tells you.

> **Common misconception:** "There is a 95% probability that the true mean is in [-0.116%, 0.119%]." Strictly, the 95% describes the *procedure*: intervals built this way cover the true mean 95% of the time. For a specific computed interval, the true mean is either in it or not.

---

## 7. Hypothesis testing and p-values

A **hypothesis test** asks: *if there were no effect, how surprising would my data be?*

| Term | Meaning | Strategy example |
|---|---|---|
| **Null hypothesis** `H0` | The boring explanation | True mean return = 0 (no edge) |
| **Alternative** `H1` | What you hope to show | True mean return > 0 |
| **Test statistic** | A number measuring the evidence | `t = x̄ / SE` |
| **p-value** | P(data at least this extreme, *if H0 is true*) | 0.16 = noise alone gives this often |
| **Significance level** `α` | Threshold chosen in advance | 0.05 |
| **Type I error** | Rejecting a true H0 (false discovery) | Deploying a strategy with no edge |
| **Type II error** | Missing a real effect | Discarding a strategy that works |
| **Power** | P(detect the effect when it is real) | Grows with n and with the edge size |

The flow is always the same:

```text
choose H0, H1, alpha  ->  compute statistic  ->  p-value
      p < alpha : reject H0 ("statistically significant")
      p >= alpha: fail to reject H0 (NOT the same as "H0 is true")
```

What a p-value is **not**:

- It is **not** the probability that H0 is true.
- It is **not** the probability that the strategy will make money.
- A small p-value is **not** a large effect: with enough data a 0.001 bp edge is "significant" and still useless after costs.

> **Common misconception:** "p = 0.16, so there is an 84% chance the strategy works." The p-value is computed *assuming* no edge; it cannot be turned into a probability of an edge without a prior, which is the Bayes calculation of section 4.

---

## 8. The t-test on strategy returns

The **one-sample t-test** checks whether a mean differs from a value (here 0):

```text
t = x̄ / (s / sqrt(n))       with n - 1 degrees of freedom
```

### Worked example by hand

250 days, mean daily return 0.08%, std 1.2%.

- `SE = 1.2% / sqrt(250) = 1.2% / 15.81 = 0.0759%`
- `t = 0.08 / 0.0759 = 1.054`
- One-sided p-value (`H1`: mean > 0) from the t table with 249 df: about **0.146**. Not significant at 5%.

### The Sharpe ratio connection

Because `t = x̄ / s × sqrt(n)` and the daily Sharpe ratio is `x̄ / s`:

```text
t ≈ annualised Sharpe × sqrt(years of data)
```

So a strategy with a true annual Sharpe of 1 needs about **4 years** of daily data to reach `t ≈ 2`. A Sharpe of 0.5 needs `(2 / 0.5)² = 16` years. That is why one-year backtests prove almost nothing about modest strategies.

```python
import numpy as np
from scipy import stats

rng = np.random.default_rng(42)

# Four years of daily returns: true mean 0.06%/day, vol 1% (Sharpe ~0.95)
r = rng.normal(0.0006, 0.01, size=1000)

res = stats.ttest_1samp(r, popmean=0.0, alternative="greater")
t_manual = r.mean() / (r.std(ddof=1) / np.sqrt(r.size))
sharpe_ann = r.mean() / r.std(ddof=1) * np.sqrt(252)

print(f"t (manual) = {t_manual:.3f}   t (scipy) = {res.statistic:.3f}")
print(f"one-sided p-value = {res.pvalue:.4f}")
print(f"annualised Sharpe = {sharpe_ann:.2f}   years = {r.size / 252:.2f}")
print(f"Sharpe * sqrt(years) = {sharpe_ann * np.sqrt(r.size / 252):.3f}")
```

```text
t (manual) = 0.994   t (scipy) = 0.994
one-sided p-value = 0.1601
annualised Sharpe = 0.50   years = 3.97
Sharpe * sqrt(years) = 0.994
```

Read this carefully: the strategy **has a real edge** (true Sharpe about 0.95), yet this 4-year sample shows a Sharpe of only 0.50 and p = 0.16. This is a **Type II error**: the test lacks power. Noise cuts both ways — it creates fake winners *and* hides real ones.

### Assumptions to check

The t-test assumes roughly independent observations with a finite variance. Daily returns violate this in ways that matter:

- **Autocorrelation** (e.g. a strategy holding positions for days, or overlapping returns) makes the naive SE too small. Use Newey–West (HAC) standard errors, available in `statsmodels`.
- **Fat tails** slow down the CLT (topic 13); with hundreds of observations the t-test on the *mean* is usually still reasonable.
- **Non-stationarity**: a mean that changes over time has no single "true value" to test.

---

## 9. Multiple testing and data snooping

Here is the most expensive mistake in quantitative research. If you test **one** strategy with no edge at `α = 0.05`, you get a false positive 5% of the time. Test **100** independent ones:

```text
P(at least one p < 0.05) = 1 - 0.95^100 = 0.994
```

A "significant" strategy is practically guaranteed, even if every single one is noise. This is **data snooping** (or p-hacking): searching many variants and reporting the best one.

```python
import numpy as np
from scipy import stats

rng = np.random.default_rng(42)
n_strategies, n_days = 100, 250

# 100 strategies with ZERO true edge: pure noise, 1% daily vol
returns = rng.normal(0.0, 0.01, size=(n_strategies, n_days))

res = stats.ttest_1samp(returns, popmean=0.0, axis=1, alternative="greater")
sharpe = returns.mean(axis=1) / returns.std(axis=1, ddof=1) * np.sqrt(252)

best = np.argmax(sharpe)
print(f"strategies with p < 0.05 : {np.sum(res.pvalue < 0.05)}")
print(f"best strategy            : #{best}, Sharpe {sharpe[best]:.2f}, p = {res.pvalue[best]:.4f}")
print(f"Bonferroni threshold     : {0.05 / n_strategies}")
print(f"survive Bonferroni       : {np.sum(res.pvalue < 0.05 / n_strategies)}")
print(f"P(at least one p<0.05)   : {1 - 0.95 ** n_strategies:.3f}  (if independent)")
```

```text
strategies with p < 0.05 : 9
best strategy            : #79, Sharpe 3.31, p = 0.0006
Bonferroni threshold     : 0.0005
survive Bonferroni       : 0
P(at least one p<0.05)   : 0.994  (if independent)
```

Pure noise produced nine "significant" strategies and a best Sharpe of **3.31** with p = 0.0006. Show that one alone and it looks like a career-making discovery.

### Defences

| Defence | Idea | Cost |
|---|---|---|
| **Bonferroni** | Use `α / m` for m tests (here 0.0005) | Very strict; loses power |
| **Holm**, **Benjamini–Hochberg** | Step-down / false-discovery-rate control | Less strict; in `statsmodels.stats.multitest` |
| **Out-of-sample data** | Test the winner on data never touched during the search | Needs data you did not use (topic 35) |
| **Count your trials** | Log every variant tried; adjust for the count | Discipline, not code |
| **Deflated Sharpe ratio** | Adjust the best Sharpe for the number of trials and non-normality | Topic 31 |

Your infrastructure can help: a research platform that **records every backtest run** (parameters, data range, result) makes the number of trials visible instead of forgotten.

> **Interview angle:** "You tested 20 parameter sets and the best has p = 0.03. Is it significant?" No: with 20 tries, the chance of at least one p < 0.05 by luck is `1 - 0.95^20 = 64%`. Bonferroni would require p < 0.0025.

---

## 10. The bootstrap

Some statistics (Sharpe ratio, max drawdown, the median) have awkward formulas for their standard errors. The **bootstrap** sidesteps the maths: treat your sample as a stand-in for the population, **resample it with replacement** many times, and recompute the statistic each time. The spread of the results estimates the sampling uncertainty.

```text
original sample (n days)
   -> resample n days WITH replacement  -> statistic #1
   -> resample n days WITH replacement  -> statistic #2
   ...  (B = 10,000 times)
   -> 2.5% and 97.5% percentiles = 95% bootstrap interval
```

```python
import numpy as np

rng = np.random.default_rng(42)
r = rng.normal(0.0006, 0.01, size=1000)        # same 4 years as before

def sharpe(x):
    return x.mean() / x.std(ddof=1) * np.sqrt(252)

# Bootstrap: resample days WITH replacement, recompute the statistic
B = 10_000
idx = rng.integers(0, r.size, size=(B, r.size))
boot = np.array([sharpe(r[i]) for i in idx])

lo, hi = np.percentile(boot, [2.5, 97.5])
print(f"sample Sharpe          : {sharpe(r):.2f}")
print(f"bootstrap 95% interval : [{lo:.2f}, {hi:.2f}]")
print(f"share of resamples <= 0: {(boot <= 0).mean():.3f}")
```

```text
sample Sharpe          : 0.50
bootstrap 95% interval : [-0.50, 1.48]
share of resamples <= 0: 0.164
```

The Sharpe of 0.50 could plausibly be anything from about -0.5 to 1.5. The share of resamples at or below zero (0.164) is close to the t-test p-value (0.160): two routes, the same conclusion.

**Caveat:** resampling single days destroys any time structure (autocorrelation, volatility clustering). For time series use a **block bootstrap** — resample blocks of, say, 20 consecutive days — so that local patterns survive. Bootstrapping is also the basis of resampled PnL paths in Monte Carlo (topic 20).

> **Try it yourself:** Re-run with `size=250` instead of 1000 (one year). How wide does the Sharpe interval become?

---

## 11. Common pitfalls

| Pitfall | Why it misleads | Better practice |
|---|---|---|
| Testing many variants, reporting one | Guaranteed false discoveries | Log trials, correct for them, keep a clean holdout |
| "Not significant" read as "no edge" | Low power hides real effects | Report CIs; estimate how much data you need |
| Statistical vs economic significance | A tiny edge can be significant but unprofitable after costs | Test returns *net* of fees and slippage |
| Ignoring autocorrelation | Naive SE too small, t-stat inflated | HAC (Newey–West) SE, block bootstrap |
| Overlapping returns (e.g. 20-day returns every day) | Observations are not independent | Use non-overlapping data or HAC SE |
| Correlation as causation | Two series driven by a third factor | Think about mechanism; test out of sample |
| Using `ddof=0` on tiny samples | Underestimates variance | `ddof=1` for sample statistics |
| Choosing α after seeing the p-value | Turns the test into storytelling | Fix α and the test before looking |

---

## 12. Practice exercises

### Exercise 1 — Expected value of a market-making fill

A market maker earns the spread of +2 ticks on 60% of fills, but on 40% the price moves against it (adverse selection) for -3 ticks. Compute the expected value and std per fill.

**Answer:** `EV = 0.6 × 2 + 0.4 × (-3) = 1.2 - 1.2 = 0` ticks. `Var = 0.6 × 2² + 0.4 × 3² = 2.4 + 3.6 = 6`, `Std = sqrt(6) = 2.449` ticks. Running it in NumPy gives `EV = -2.2e-16` (zero up to floating-point rounding) and `std = 2.449`. All risk, no edge: the spread capture is exactly cancelled by adverse selection (topic 30).

### Exercise 2 — Bayes for backtests

Suppose 5% of the strategy ideas your team tests have a real edge. Your validation process passes 80% of real strategies (power) and 5% of fake ones (`α`). A strategy passes. What is the probability it is real?

**Answer:** `P(real | pass) = 0.05 × 0.8 / (0.05 × 0.8 + 0.95 × 0.05) = 0.04 / 0.0875 = 0.457`. Fewer than half of the strategies that pass are real, even with a "5% false-positive rate". Low priors make validation passes weak evidence.

### Exercise 3 — A t-statistic by hand

500 days, mean daily return 0.04%, std 0.8%. Compute the t-statistic and the one-sided p-value.

**Answer:** `SE = 0.8% / sqrt(500) = 0.8% / 22.36 = 0.0358%`. `t = 0.04 / 0.0358 = 1.118`. `stats.t.sf(1.118, 499)` gives `p = 0.132`. Not significant at 5%.

### Exercise 4 — How much data do you need?

A strategy's true annualised Sharpe is 0.5. Roughly how many years of daily data until you expect a t-statistic of 2?

**Answer:** `t ≈ Sharpe × sqrt(years)`, so `years = (2 / 0.5)² = 16`. For Sharpe 1 it would be 4 years, for Sharpe 2 just 1 year. Modest edges are statistically almost invisible in short histories.

### Exercise 5 — Debug the confidence interval

A teammate's report shows suspiciously narrow confidence intervals. The code:

```python
import numpy as np

rng = np.random.default_rng(42)
r = rng.normal(0.0005, 0.01, size=250)

se_bug = r.std() / r.size                      # the teammate's version
se_fix = r.std(ddof=1) / np.sqrt(r.size)       # standard error of the mean
print(f"buggy se = {se_bug:.6f}   correct se = {se_fix:.6f}   ratio = {se_fix / se_bug:.1f}")
```

```text
buggy se = 0.000038   correct se = 0.000595   ratio = 15.8
```

What is wrong?

**Answer:** The SE divides by `n` instead of `sqrt(n)`, which shrinks it by a factor of `sqrt(250) ≈ 15.8`. Every interval is 15.8 times too narrow and every t-statistic 15.8 times too big: noise would look highly significant. A smaller issue: `r.std()` uses `ddof=0`. Fix: `r.std(ddof=1) / np.sqrt(r.size)`.

### Exercise 6 — Multiple testing on a parameter grid

You test 20 moving-average windows on the same data at `α = 0.05`. If none has a real edge and the tests were independent, what is the chance at least one looks significant? What Bonferroni threshold should you use?

**Answer:** `1 - 0.95^20 = 0.642`, a 64% chance. Bonferroni: `0.05 / 20 = 0.0025`. In practice the 20 windows are highly correlated, so the true false-positive chance is lower than 64% but still far above 5%, and Bonferroni is conservative.

### Exercise 7 — Interview: zero correlation, full dependence

Let `Z` be standard normal and `Y = Z²`. Y is completely determined by Z. What is `Corr(Z, Y)`?

**Answer:** `Cov(Z, Z²) = E[Z³] - E[Z]·E[Z²] = 0 - 0 = 0`, because the normal is symmetric. So the correlation is 0 despite perfect dependence. With one million draws and `default_rng(42)`, `np.corrcoef` prints `-0.0006`. Correlation only measures *linear* relationships: a strategy whose PnL depends on the *size* of market moves (like a long straddle) can have zero correlation with the market and still be very exposed to it.

---

## 13. Summary

- **Expected value** is the average outcome per trade; **variance** and **std** measure the noise. Means add; variances add only with zero covariance.
- **Covariance** and **correlation** measure linear co-movement. Correlation is noisy in short windows, changes across regimes and misses non-linear dependence.
- **Bayes' theorem** turns `P(signal | event)` into `P(event | signal)`. With rare events, most alarms are false alarms (base-rate fallacy).
- The **standard error** `s / sqrt(n)` measures the noise in a sample mean. **Confidence intervals** are `estimate ± t_crit × SE`.
- A **p-value** is the probability of data this extreme *if H0 is true* — not the probability that H0 is true. `t ≈ Sharpe × sqrt(years)`.
- **Multiple testing** guarantees false discoveries; correct with Bonferroni/FDR, record every trial and keep untouched out-of-sample data.
- The **bootstrap** estimates uncertainty by resampling; use blocks for time series.

### Key terms

| Term | Plain meaning |
|---|---|
| Expected value | Probability-weighted average outcome |
| Covariance / correlation | How two variables move together (correlation scaled to -1..+1) |
| Bayes' theorem | Rule for updating a probability after seeing evidence |
| Base-rate fallacy | Ignoring how rare the event is when reading a signal |
| Standard error | Std of an estimate across hypothetical samples |
| Confidence interval | Range from a procedure that covers the true value 95% of the time |
| Null hypothesis | The "no effect" explanation a test tries to reject |
| p-value | Chance of data this extreme if the null is true |
| Type I / Type II error | False discovery / missed real effect |
| Power | Chance of detecting a real effect |
| Data snooping | Searching many variants until one looks significant |
| Bootstrap | Resampling the data to estimate uncertainty |

### Further reading

- David Freedman, Robert Pisani & Roger Purves, *Statistics* — the clearest explanation of what tests and intervals mean.
- Campbell Harvey, Yan Liu & Heqing Zhu, "…and the Cross-Section of Expected Returns" (2016) — multiple testing in finance research.
- Marcos López de Prado, *Advances in Financial Machine Learning* — backtest overfitting and the deflated Sharpe ratio (topic 31).

**Next:** topic 15 moves from single return series to whole portfolios with vectors, matrices, the covariance matrix and PCA.
