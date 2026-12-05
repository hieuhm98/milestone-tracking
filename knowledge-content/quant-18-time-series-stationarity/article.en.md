# Time Series & Stationarity

## 1. Why this matters for a quant developer

A researcher sends you a notebook: "BTC and ETH prices have an R² of 0.9 over two years, so I'll hedge ETH with BTC using the regression slope." Another notebook computes a z-score of the *price* of SPY against its all-time mean and shorts when the z-score is above 2. A third uses a 20-bar moving average with `center=True` and shows a beautiful equity curve.

All three are broken for the same family of reasons: they treat a **non-stationary** series as if its statistics were stable, or they peek at the future while smoothing it. As the engineer who builds the research tooling and feature pipelines, you are often the one who catches this — and the one who writes the library functions everyone else calls.

This topic covers prices vs returns, simple vs log returns, **stationarity**, white noise and random walks, **spurious regression**, **autocorrelation** (ACF/PACF), the **ADF** test, differencing, moving averages as smoothers vs signals, and seasonality. It prepares for ARIMA/GARCH (topic 19) and cointegration (topic 29). All data is simulated; nothing here is a trading recommendation.

---

## 2. Prices vs returns: simple and log returns

A price series is a level: 100, 110, 99, 102. Most models work on **returns**, the relative change between observations.

```text
simple return   R_t = P_t / P_{t-1} − 1
log return      r_t = ln(P_t / P_{t-1}) = ln(P_t) − ln(P_{t-1})
```

By hand, for 100 → 110 → 99:

```text
simple: 110/100 − 1 = +10%     99/110 − 1 = −10%
log:    ln(1.1) = +0.09531     ln(0.9) = −0.10536
```

Two simple returns of +10% and −10% do **not** cancel: you end at 99, a 1% loss. Log returns show that directly: `0.09531 − 0.10536 = −0.01005 = ln(0.99)`.

| Property | Simple return | Log return |
|---|---|---|
| Combine over **time** | Multiply: `(1+R1)(1+R2) − 1` | **Add**: `r1 + r2` |
| Combine across **assets** in a portfolio | **Weighted sum** `Σ w_i R_i` | Not exact |
| Lower bound | −100% | −∞ (fine for models) |
| Small moves | ≈ log return | ≈ simple return |

Rule of thumb: log returns for time aggregation and statistical models, simple returns for portfolio PnL.

```python
import numpy as np
import pandas as pd

prices = pd.Series([100.0, 110.0, 99.0, 102.0])
simple = prices.pct_change()
log_ret = np.log(prices).diff()
print(pd.DataFrame({"price": prices, "simple": simple.round(5), "log": log_ret.round(5)}))
print("product of (1 + simple) - 1 :", round((1 + simple.dropna()).prod() - 1, 5))
print("sum of log returns          :", round(log_ret.sum(), 5))
print("log(last / first)           :", round(np.log(prices.iloc[-1] / prices.iloc[0]), 5))
```

```text
   price  simple      log
0  100.0     NaN      NaN
1  110.0  0.1000  0.09531
2   99.0 -0.1000 -0.10536
3  102.0  0.0303  0.02985
product of (1 + simple) - 1 : 0.02
sum of log returns          : 0.0198
log(last / first)           : 0.0198
```

The first return is `NaN` — there is no previous price. Drop it explicitly; do not fill it with 0, which invents a flat day.

---

## 3. What stationarity means and why it matters

A series is **(weakly) stationary** when its basic statistics do not depend on *when* you look:

1. constant mean `E[x_t] = μ`;
2. constant variance `Var(x_t) = σ²`;
3. autocovariance depends only on the lag: `Cov(x_t, x_{t−k})` is the same for every `t`.

**Strict stationarity** asks for the whole distribution to be time-invariant; in practice "stationary" means the weak version.

Why it matters: every statistic you estimate from history — a mean, a volatility, a correlation, a regression slope — is only useful for the future if the process that generated it is stable. If the mean drifts, "the average over the last two years" is not an estimate of anything.

| Series | Stationary? | Why |
|---|---|---|
| Stock or BTC price | No | Wanders without a fixed mean; variance grows with time |
| Daily log returns | Approximately | Mean near zero, but volatility clusters (topic 19) |
| Spread of a cointegrated pair | Hopefully | That is the whole point of pairs trading (topic 29) |
| Trading volume | Often not | Trends, regime shifts and strong intraday seasonality |

Returns are "stationary enough" for many models, but their variance changes over time (calm and stormy regimes). Keep that caveat in mind.

---

## 4. White noise and the random walk

**White noise** `ε_t`: independent (or at least uncorrelated) draws with mean 0 and constant variance `σ²`. It is the simplest stationary series and the building block of everything else.

A **random walk** adds up white noise:

```text
P_t = P_{t−1} + ε_t      so      P_t = P_0 + ε_1 + ε_2 + … + ε_t
```

Because the shocks add up and never decay, the variance grows linearly with time:

```text
Var(P_t − P_0) = t · σ²        sd = σ · sqrt(t)
σ = 1:  t = 100 → sd = 10      t = 400 → sd = 20
```

That `sqrt(t)` is the same rule you use to scale volatility: daily vol 1% → about `1% × sqrt(252) ≈ 15.9%` per year. A random walk *with drift* adds a constant each step: `P_t = P_{t−1} + c + ε_t`. Log prices are often modelled this way.

```python
import numpy as np

rng = np.random.default_rng(42)
n_paths, n_steps = 10_000, 400
eps = rng.normal(0.0, 1.0, size=(n_paths, n_steps))   # white noise, sigma = 1
walk = eps.cumsum(axis=1)                              # random walk: P_t = P_{t-1} + eps_t

for t in [25, 100, 400]:
    print(f"t={t:>3}  var(white noise)={eps[:, t - 1].var():.2f}  "
          f"var(random walk)={walk[:, t - 1].var():7.1f}  sd={walk[:, t - 1].std():5.2f}")
```

```text
t= 25  var(white noise)=1.01  var(random walk)=   24.7  sd= 4.97
t=100  var(white noise)=0.99  var(random walk)=  101.4  sd=10.07
t=400  var(white noise)=1.02  var(random walk)=  397.4  sd=19.94
```

The white noise has variance ≈ 1 at every time; the random walk's variance tracks `t`. A random walk is the textbook **non-stationary** series, and it is the reason "price z-scored against its long-run mean" is meaningless: there is no long-run mean.

> **Common misconception:** "This price has fallen a lot, so it is due to revert to its average." For a random walk the best forecast of tomorrow's price is today's price. Past drops say nothing about future direction.

---

## 5. Spurious regression: the trap of regressing levels

Regress one random walk on another *independent* random walk and ordinary least squares (topic 16) will very often report a "significant" slope and a decent R². Granger and Newbold described this in 1974. The usual t-test assumes stationary residuals; with two trending series the residuals are themselves a random walk and the standard errors are far too small.

```python
import numpy as np
import statsmodels.api as sm

rng = np.random.default_rng(42)
n, trials = 500, 1000
hits_levels, hits_diffs, r2_levels = 0, 0, []

for _ in range(trials):
    x = rng.normal(size=n).cumsum()          # two INDEPENDENT random walks
    y = rng.normal(size=n).cumsum()
    fit = sm.OLS(y, sm.add_constant(x)).fit()
    r2_levels.append(fit.rsquared)
    hits_levels += fit.pvalues[1] < 0.05
    fit_d = sm.OLS(np.diff(y), sm.add_constant(np.diff(x))).fit()
    hits_diffs += fit_d.pvalues[1] < 0.05

print(f"levels:      'significant' slope in {hits_levels / trials:.1%} of trials, "
      f"median R^2 = {np.median(r2_levels):.2f}")
print(f"differences: 'significant' slope in {hits_diffs / trials:.1%} of trials")
```

```text
levels:      'significant' slope in 90.6% of trials, median R^2 = 0.18
differences: 'significant' slope in 4.9% of trials
```

The two series have **nothing** to do with each other, yet the level regression is "significant at 5%" in 90.6% of trials. On differences (returns) the false-positive rate is 4.9% — what a 5% test should give.

So the BTC/ETH notebook's R² of 0.9 proves very little on its own. Either work with returns, or test properly whether the two levels share a stationary combination — **cointegration**, topic 29.

> **Interview angle:** "Two price series have a correlation of 0.95. Can you trade the spread?" Correlation of levels is not evidence of a stable relationship. Ask whether the spread is stationary (cointegration test), how it behaved out of sample, and what the correlation of *returns* is.

---

## 6. Autocorrelation: how a series relates to its own past

**Autocorrelation at lag k** is the correlation between `x_t` and `x_{t−k}`:

```text
ρ_k = Σ_t (x_t − x̄)(x_{t−k} − x̄) / Σ_t (x_t − x̄)²
```

By hand for `x = [2, 4, 3, 5, 6]`: the mean is 4, deviations `d = [−2, 0, −1, 1, 2]`.

```text
numerator (lag 1) = (0)(−2) + (−1)(0) + (1)(−1) + (2)(1) = 0 + 0 − 1 + 2 = 1
denominator       = 4 + 0 + 1 + 1 + 4 = 10
ρ_1 = 1 / 10 = 0.1
```

```python
import numpy as np
from statsmodels.tsa.stattools import acf

x = np.array([2.0, 4.0, 3.0, 5.0, 6.0])
d = x - x.mean()
r1 = (d[1:] * d[:-1]).sum() / (d * d).sum()
print("mean =", x.mean(), " deviations =", d)
print("lag-1 autocorrelation by hand :", round(r1, 4))
print("statsmodels acf               :", np.round(acf(x, nlags=1), 4))
```

```text
mean = 4.0  deviations = [-2.  0. -1.  1.  2.]
lag-1 autocorrelation by hand : 0.1
statsmodels acf               : [1.  0.1]
```

`acf` always returns lag 0 (which is 1) first. The **ACF** (autocorrelation function) is the list `ρ_1, ρ_2, …`, usually drawn as a bar chart.

What the ACF tells a quant:

- **Returns with ρ_1 > 0**: momentum at that horizon; **ρ_1 < 0**: short-term reversal. For liquid assets at daily frequency, return autocorrelations are usually tiny.
- **Bid–ask bounce**: trade prices alternate between bid and ask, which creates *negative* lag-1 autocorrelation in tick returns even with no real signal.
- **Squared or absolute returns** are strongly autocorrelated: that is volatility clustering, the subject of topic 19.

For white noise of length `n`, each sample autocorrelation is roughly normal with standard deviation `1/sqrt(n)`, so the usual **95% band is ±1.96/sqrt(n)**. With 2000 observations that is ±0.044. Bars outside the band are worth a look — but with 40 lags you expect about two to poke out by luck.

The **Ljung–Box test** checks many lags at once. Its null hypothesis: "no autocorrelation up to lag m". A small p-value says the series is not white noise.

---

## 7. PACF and reading ACF/PACF patterns

The **PACF** (partial autocorrelation function) at lag k is the correlation between `x_t` and `x_{t−k}` *after removing the effect of the lags in between*. If `x_t` depends only on `x_{t−1}`, then `x_{t−2}` has no extra information once `x_{t−1}` is known, so the PACF at lag 2 is about zero even though the ACF at lag 2 is not.

Two processes to compare (both used in topic 19):

```text
AR(1):  x_t = 0.6·x_{t−1} + ε_t       ACF decays 0.6, 0.36, 0.216, …   PACF cuts off after lag 1
MA(1):  x_t = ε_t + 0.6·ε_{t−1}       ACF cuts off after lag 1         PACF decays (alternating sign)
```

```python
import numpy as np
from statsmodels.tsa.stattools import acf, pacf
from statsmodels.stats.diagnostic import acorr_ljungbox

rng = np.random.default_rng(42)
n = 2000
eps = rng.normal(size=n)

ar1 = np.zeros(n)                       # AR(1): x_t = 0.6 x_{t-1} + eps_t
for t in range(1, n):
    ar1[t] = 0.6 * ar1[t - 1] + eps[t]

ma1 = eps.copy()                        # MA(1): x_t = eps_t + 0.6 eps_{t-1}
ma1[1:] += 0.6 * eps[:-1]

print(f"95% band for white noise: +/-{1.96 / np.sqrt(n):.3f}")
for name, s in [("white", eps), ("AR(1)", ar1), ("MA(1)", ma1)]:
    print(f"{name:<6} ACF  lags1-4: {np.round(acf(s, nlags=4)[1:], 3)}")
    print(f"{name:<6} PACF lags1-4: {np.round(pacf(s, nlags=4)[1:], 3)}")

lb = acorr_ljungbox(eps, lags=[10])
print("Ljung-Box white noise p-value:", round(float(lb["lb_pvalue"].iloc[0]), 3))
lb = acorr_ljungbox(ar1, lags=[10])
print(f"Ljung-Box AR(1)       p-value: {float(lb['lb_pvalue'].iloc[0]):.1e}")
```

```text
95% band for white noise: +/-0.044
white  ACF  lags1-4: [ 0.037  0.005 -0.009  0.008]
white  PACF lags1-4: [ 0.037  0.004 -0.009  0.009]
AR(1)  ACF  lags1-4: [0.621 0.372 0.217 0.128]
AR(1)  PACF lags1-4: [ 0.622 -0.023 -0.009  0.004]
MA(1)  ACF  lags1-4: [ 0.465  0.017 -0.003  0.008]
MA(1)  PACF lags1-4: [ 0.465 -0.254  0.143 -0.071]
Ljung-Box white noise p-value: 0.411
Ljung-Box AR(1)       p-value: 1.4e-249
```

Check against theory: the AR(1) ACF should be `0.6, 0.36, 0.216, 0.13` — the sample gives `0.621, 0.372, 0.217, 0.128`. The MA(1) lag-1 ACF should be `θ / (1 + θ²) = 0.6 / 1.36 = 0.441`; the sample gives 0.465, within noise. Ljung–Box does not reject for white noise (p = 0.411) and rejects overwhelmingly for AR(1).

| Pattern | ACF | PACF | Suggests |
|---|---|---|---|
| White noise | All inside band | All inside band | Nothing to model in the mean |
| AR(p) | Decays gradually | Cuts off after lag p | Autoregressive model |
| MA(q) | Cuts off after lag q | Decays gradually | Moving-average model |
| Random walk (levels) | Very slow, near-linear decay from ~1 | Big spike at lag 1 | Difference first |

---

## 8. Testing for a unit root: the ADF test

A random walk is said to have a **unit root**: in `x_t = φ·x_{t−1} + ε_t`, the coefficient `φ = 1`. With `|φ| < 1` the series is stationary and shocks fade; with `φ = 1` shocks are permanent.

The **Augmented Dickey–Fuller (ADF)** test rewrites the model as

```text
Δx_t = α + γ·x_{t−1} + (lagged Δx terms) + ε_t        with γ = φ − 1
H0: γ = 0  (unit root, non-stationary)     H1: γ < 0  (stationary)
```

The "augmented" part adds lagged differences to soak up autocorrelation; `autolag="AIC"` picks how many. The test statistic is compared with special Dickey–Fuller critical values (not the usual t-table). **More negative = more evidence of stationarity.**

The **KPSS** test flips the hypotheses: its null is "stationary". Using both is a good cross-check.

| ADF result | KPSS result | Reading |
|---|---|---|
| Reject unit root (p < 0.05) | Do not reject stationarity | Stationary |
| Do not reject | Reject stationarity | Unit root — difference it |
| Reject | Reject | Ambiguous: near unit root, breaks, or changing variance |
| Do not reject | Do not reject | Too little data to tell |

```python
import warnings
import numpy as np
from statsmodels.tsa.stattools import adfuller, kpss

warnings.filterwarnings("ignore")        # kpss warns when its p-value hits the table edge
rng = np.random.default_rng(42)
n = 1000

log_price = np.log(100) + rng.normal(0.0003, 0.01, size=n).cumsum()   # random walk with drift
returns = np.diff(log_price)
slow_ar = np.zeros(250)                   # stationary but slow: x_t = 0.95 x_{t-1} + eps_t
for t in range(1, 250):
    slow_ar[t] = 0.95 * slow_ar[t - 1] + rng.normal()

for name, s in [("log price", log_price), ("log returns", returns), ("AR(0.95), n=250", slow_ar)]:
    stat, pvalue, usedlag, nobs, crit, _ = adfuller(s, autolag="AIC")
    k_stat, k_p, _, _ = kpss(s, regression="c", nlags="auto")
    print(f"{name:<16} ADF stat={stat:6.2f} p={pvalue:.3f} (5% crit {crit['5%']:.2f}) | KPSS p={k_p:.3f}")
```

```text
log price        ADF stat= -2.84 p=0.053 (5% crit -2.86) | KPSS p=0.010
log returns      ADF stat=-28.91 p=0.000 (5% crit -2.86) | KPSS p=0.100
AR(0.95), n=250  ADF stat= -3.59 p=0.006 (5% crit -2.87) | KPSS p=0.023
```

Reading it honestly:

- **Log price**: ADF p = 0.053 — not rejected, but close. A single random walk can look borderline by chance. KPSS rejects stationarity (p = 0.010). Together: treat it as a unit root.
- **Log returns**: ADF is hugely negative and KPSS does not reject (statsmodels caps the KPSS p-value at 0.10 and warns, so "0.100" means "0.10 or more"). Stationary.
- **AR(0.95)**: truly stationary, ADF agrees, but KPSS rejects. With `φ = 0.95` a shock's half-life is `ln(0.5) / ln(0.95) ≈ 13.5` steps, and 250 points is not much data. This is the ambiguous row of the table.

### Power: how often does ADF catch a stationary series?

Repeat the test 300 times per cell on AR(1) paths and count the share of rejections at 5%:

```python
import numpy as np
from statsmodels.tsa.stattools import adfuller

rng = np.random.default_rng(42)

def ar_path(phi, n):
    x = np.zeros(n)
    e = rng.normal(size=n)
    for t in range(1, n):
        x[t] = phi * x[t - 1] + e[t]
    return x

trials = 300
for phi in [1.0, 0.99, 0.95, 0.8]:
    row = []
    for n in [100, 250, 1000]:
        rejected = sum(adfuller(ar_path(phi, n), autolag="AIC")[1] < 0.05 for _ in range(trials))
        row.append(f"n={n:<5}{rejected / trials:6.1%}")
    print(f"phi={phi:<5}", "   ".join(row))
```

```text
phi=1.0   n=100    6.0%   n=250    5.0%   n=1000   6.0%
phi=0.99  n=100    7.7%   n=250    6.0%   n=1000  33.3%
phi=0.95  n=100   15.3%   n=250   53.0%   n=1000 100.0%
phi=0.8   n=100   82.0%   n=250   98.7%   n=1000 100.0%
```

- With `φ = 1` (a real unit root) ADF rejects about 5% of the time — the false-positive rate it is designed to have.
- With `φ = 0.95` and 100 observations it detects stationarity only 15% of the time. **Failing to reject is not proof of a unit root**; often it just means "not enough data".
- A slowly mean-reverting spread (`φ = 0.99`) is almost indistinguishable from a random walk even with 1000 points.

> **Common misconception:** "ADF p-value is 0.20, so the series is a random walk." ADF can only *reject* the unit root. A large p-value means "no evidence either way at this sample size".

---

## 9. Differencing and orders of integration

If a series has a unit root, take the **first difference** `Δx_t = x_t − x_{t−1}`. For log prices that is exactly the log return. A series that becomes stationary after one difference is **integrated of order 1**, written **I(1)**; a stationary series is I(0). Prices are typically I(1), returns I(0).

Other transformations:

- **Log first, then difference**: turns multiplicative growth into additive steps and stabilises variance.
- **Seasonal difference** `x_t − x_{t−s}`: removes a pattern that repeats every `s` steps (for example the same minute yesterday).
- **Fractional differencing** (topic 31): differences by a fraction `d` between 0 and 1, making a series stationary while keeping more memory than a full difference.

### Do not over-difference

Differencing an already stationary series adds structure that was not there. If `x_t` is white noise, then `Δx_t = ε_t − ε_{t−1}` is an MA(1) with lag-1 autocorrelation `−1/2` and **twice the variance**:

```text
Var(ε_t − ε_{t−1}) = σ² + σ² = 2σ²
Cov(Δx_t, Δx_{t−1}) = Cov(ε_t − ε_{t−1}, ε_{t−1} − ε_{t−2}) = −σ²
ρ_1 = −σ² / 2σ² = −0.5
```

```python
import numpy as np
from statsmodels.tsa.stattools import acf

rng = np.random.default_rng(42)
returns = rng.normal(0, 0.01, size=5000)        # already stationary, no autocorrelation
over = np.diff(returns)                         # differencing it AGAIN

print("ACF lag 1, returns            :", round(acf(returns, nlags=1)[1], 3))
print("ACF lag 1, differenced returns:", round(acf(over, nlags=1)[1], 3))
print("variance ratio diff/original  :", round(over.var() / returns.var(), 3))
```

```text
ACF lag 1, returns            : 0.027
ACF lag 1, differenced returns: -0.479
variance ratio diff/original  : 1.946
```

A strong negative lag-1 autocorrelation near −0.5 after differencing is the classic sign you differenced one time too many.

---

## 10. Moving averages: smoothers vs signals

Two moving averages you will implement constantly:

```text
SMA_n(t) = (x_t + x_{t−1} + … + x_{t−n+1}) / n
EMA(t)   = α·x_t + (1 − α)·EMA(t−1)          α = 2 / (span + 1)
```

The **SMA** (simple moving average) weights the last `n` points equally and forgets older ones abruptly. The **EMA** (exponential moving average) weights recent points more and decays smoothly; it needs only the previous EMA, so it is O(1) per update — ideal for streaming market data.

By hand, prices `10, 11, 12, 13, 20`, window/span 3, so `α = 2/4 = 0.5`:

```text
SMA3 at t=4: (12 + 13 + 20) / 3 = 15
EMA:  10 → 0.5·11 + 0.5·10 = 10.5 → 11.25 → 12.125 → 0.5·20 + 0.5·12.125 = 16.0625
```

```python
import pandas as pd

px = pd.Series([10.0, 11.0, 12.0, 13.0, 20.0])
out = pd.DataFrame({
    "price": px,
    "sma3": px.rolling(3).mean(),                       # trailing window: t-2, t-1, t
    "ema3": px.ewm(span=3, adjust=False).mean(),        # alpha = 2 / (3 + 1) = 0.5
    "centered3": px.rolling(3, center=True).mean(),     # uses t+1: LOOK-AHEAD
})
print(out.round(4))
```

```text
   price  sma3     ema3  centered3
0   10.0   NaN  10.0000        NaN
1   11.0   NaN  10.5000       11.0
2   12.0  11.0  11.2500       12.0
3   13.0  12.0  12.1250       15.0
4   20.0  15.0  16.0625        NaN
```

Look at row 3 of `centered3`: it is 15, because it already includes the jump to 20 that happens at row 4. A centered window is fine for *describing* history in a chart, and a disaster in a feature or signal: it is **look-ahead bias** (topic 35).

Two more details: `adjust=False` gives the recursive formula above; pandas' default `adjust=True` reweights early values so the first few EMA points differ. And every trailing average **lags** the data: an SMA of length `n` is centred about `(n − 1)/2` bars in the past.

### Smoother vs signal

- As a **smoother**, a moving average estimates the local level or trend, for example to detrend a series or to estimate a slowly changing mean for a z-score of a *stationary* spread.
- As a **signal**, the crossover of a fast and a slow moving average is a classic trend-following rule (topic 28). Smoothing a random walk does not make it predictable; the signal only works if the series actually trends.

---

## 11. Seasonality and intraday patterns

**Seasonality** is a pattern that repeats on a calendar: time of day, day of week, month, contract expiry. In market data the strongest one is intraday:

- Equity volume and volatility are typically **U-shaped** through the session: high after the open, quiet around lunch, high into the close and the closing auction.
- Crypto trades 24/7 but still has patterns around the European and US sessions, and around scheduled events such as funding payments on perpetual swaps (topic 23; the interval depends on the exchange and contract — check the contract spec).
- Macro releases (scheduled at fixed times) cause predictable volatility spikes.

Ignoring seasonality makes a volatility estimate or anomaly alert wrong at specific times of day: a "spike" at 09:31 may be perfectly normal.

The simulation below gives one-minute returns a U-shaped volatility profile and recovers it with `groupby` on time of day.

```python
import numpy as np
import pandas as pd

rng = np.random.default_rng(42)
days = pd.bdate_range("2026-03-02", periods=40)
minutes = pd.timedelta_range("09:30:00", "15:59:00", freq="1min")   # 390 one-minute bars
idx = pd.DatetimeIndex([d + m for d in days for m in minutes])

# U-shaped intraday volatility: high at the open and close, quiet at lunch
u = np.linspace(-1, 1, len(minutes))
vol_profile = 0.0004 * (1 + 2 * u**2)
ret = pd.Series(rng.normal(0, np.tile(vol_profile, len(days))), index=idx)

by_half_hour = ret.abs().groupby(ret.index.floor("30min").time).mean()
print((by_half_hour * 1e4).round(2).to_string())       # mean |return| in basis points

# remove the pattern: estimate the time-of-day profile on the FIRST 20 days only,
# then divide the LAST 20 days by it (no look-ahead)
train, test = ret[ret.index < days[20]], ret[ret.index >= days[20]]
profile = train.abs().groupby(train.index.time).mean()
scaled = test / profile.reindex(test.index.time).to_numpy()
check = scaled.abs().groupby(scaled.index.floor("30min").time).mean()
print("test days after scaling, by half hour: min", round(check.min(), 2), "max", round(check.max(), 2))
```

```text
09:30:00    8.43
10:00:00    6.89
10:30:00    5.54
11:00:00    4.74
11:30:00    3.80
12:00:00    3.24
12:30:00    3.13
13:00:00    3.43
13:30:00    3.79
14:00:00    4.67
14:30:00    5.72
15:00:00    7.20
15:30:00    8.65
test days after scaling, by half hour: min 0.99 max 1.08
```

The raw mean absolute return varies almost 3× between lunch and the close. After dividing by a profile estimated on *earlier* days, every half hour is close to 1. Real data also needs time zones handled carefully (exchange local time, daylight-saving shifts) and half-days excluded.

> **Try it yourself:** replace the profile with one estimated on all 40 days and apply it to the last 20. The numbers look slightly better — because you leaked the test period into the estimate.

---

## 12. A stationarity checklist for feature pipelines

Before a series becomes a model input or a signal, run through this list. It belongs in the shared research library, not in each notebook.

```text
raw series ──> log? ──> difference / ratio / spread ──> check ADF + KPSS ──> check ACF
     │                                                                          │
     └── never feed raw price levels to a model that assumes stationarity ──────┘
```

1. **Levels or changes?** Use returns, log returns, spreads, ratios or z-scores of stationary quantities — not raw prices.
2. **Test, don't assume:** ADF and KPSS together; remember the low power on short or slow series.
3. **Look at the ACF** of the transformed series and of its squares.
4. **Trailing windows only** for rolling statistics; shift signals by one bar before multiplying by returns.
5. **Remove known seasonality** using profiles estimated from past data.
6. **Watch for regime changes:** a series can be stationary within regimes and still shift between them (topic 35).

| Question from a researcher | What you check |
|---|---|
| "Can I z-score this?" | Is the series stationary? If not, z-score its changes or a cointegrated spread |
| "Why is my regression R² so high?" | Are both sides trending levels? Spurious regression |
| "Is this autocorrelation real?" | Is it outside ±1.96/sqrt(n)? Ljung–Box? Bid–ask bounce? |
| "Why did my feature stop working live?" | Look-ahead in the window, or the process changed |

---

## 13. Practice exercises

### Exercise 1 — Simple vs log returns by hand

Prices: 50 → 55 → 44. Compute both simple returns, both log returns, and the total return each way.

**Answer:** Simple: `55/50 − 1 = +10%`, `44/55 − 1 = −20%`; total `44/50 − 1 = −12%` (check: `1.1 × 0.8 − 1 = −0.12`). Log: `ln(1.1) = 0.09531`, `ln(0.8) = −0.22314`; sum `−0.12783 = ln(0.88)`. Running it with pandas prints `simple: [0.1, -0.2]`, `log: [0.09531, -0.22314]`, `total simple: -0.12  total log: -0.12783`.

### Exercise 2 — How far does a random walk wander?

A log price behaves like a random walk with daily volatility 2%. What is the standard deviation of the 25-day and the 100-day log return?

**Answer:** `sd = σ·sqrt(t)`: `2% × sqrt(25) = 10%` and `2% × sqrt(100) = 20%`. Four times the horizon, twice the spread — the same `sqrt(t)` seen in the 10,000-path simulation (sd 10.07 at t = 100, 19.94 at t = 400 with σ = 1).

### Exercise 3 — Lag-1 autocorrelation by hand

Compute `ρ_1` for `x = [1, 3, 2, 4]`.

**Answer:** Mean 2.5, deviations `[−1.5, 0.5, −0.5, 1.5]`. Numerator: `(0.5)(−1.5) + (−0.5)(0.5) + (1.5)(−0.5) = −0.75 − 0.25 − 0.75 = −1.75`. Denominator: `2.25 + 0.25 + 0.25 + 2.25 = 5`. `ρ_1 = −0.35`; `acf(np.array([1.0, 3.0, 2.0, 4.0]), nlags=1)[1]` prints `-0.35`.

### Exercise 4 — Interpret the tests

A spread series gives ADF statistic −1.2 (p = 0.67) and KPSS p = 0.01. What do you conclude, and what do you do next?

**Answer:** ADF cannot reject a unit root and KPSS rejects stationarity — both point to non-stationary. Do not trade mean reversion on this spread as it stands. Next: difference it (if you only need a stationary feature), or revisit the hedge ratio and test for cointegration properly (topic 29). Also check whether a structural break explains it.

### Exercise 5 — Debug a moving-average signal

```python
df["ma"] = df["close"].rolling(20, center=True).mean()
df["signal"] = (df["close"] > df["ma"]).astype(int)
df["pnl"] = df["signal"] * df["ret"]
```

Find the two bugs and show their effect on a random walk.

**Answer:** (1) `center=True` uses the next 10 bars to compute today's average. (2) The signal at bar `t` is multiplied by the return *of bar t*, which already happened while the signal was being formed; trade on the next bar with `signal.shift(1)`. On a simulated random walk (where no strategy can have an edge):

```python
import numpy as np
import pandas as pd

rng = np.random.default_rng(42)
close = pd.Series(100 * np.exp(rng.normal(0, 0.01, 5000).cumsum()))
df = pd.DataFrame({"close": close, "ret": close.pct_change()})

# buggy: centered window + same-bar return
ma_bad = df["close"].rolling(20, center=True).mean()
pnl_bad = ((df["close"] > ma_bad).astype(int) * df["ret"]).sum()

# fixed: trailing window, trade on the NEXT bar's return
ma = df["close"].rolling(20).mean()
signal = (df["close"] > ma).astype(int)
pnl_ok = (signal.shift(1) * df["ret"]).sum()

print(f"buggy total return (sum): {pnl_bad:.3f}")
print(f"fixed total return (sum): {pnl_ok:.3f}")
```

```text
buggy total return (sum): 7.466
fixed total return (sum): 0.002
```

The buggy version "earns" a sum of returns of 7.47 (747%) from pure noise; the fixed version earns essentially nothing, as it should.

### Exercise 6 — EMA update

An EMA with span 9 currently reads 100. The next price is 105. What is the new EMA?

**Answer:** `α = 2 / (9 + 1) = 0.2`, so `EMA = 0.2 × 105 + 0.8 × 100 = 101`. `pd.Series([100.0, 105.0]).ewm(span=9, adjust=False).mean().iloc[-1]` prints `101.0`.

### Exercise 7 — Interview: the 0.9 R² hedge

"I regressed ETH price on BTC price over two years and got R² = 0.9 and slope 0.05. Can I use 0.05 as my hedge ratio?"

**Answer:** Not on that evidence. Regressing two trending price levels produces spurious fits (90.6% false positives in the simulation). Estimate the hedge ratio on returns for a risk hedge, or run a cointegration test (Engle–Granger: regress levels, then ADF the residual with the proper critical values) if you want a mean-reverting spread. Validate out of sample and monitor the ratio over time.

### Exercise 8 — Design: a seasonality-aware volume alert

Ops wants an alert when one-minute volume is "unusually high". Design it so it does not fire every morning at the open.

**Answer:** Build a time-of-day profile: for each minute of the session, the median volume over the previous N days (trailing only, excluding half-days and holidays). Compute `ratio = volume / profile[minute]` and alert when the ratio exceeds a threshold for several consecutive minutes. Store profiles per symbol, refresh them nightly, handle exchange time zones and daylight-saving changes, and log the ratio so thresholds can be tuned.

---

## 14. Summary

- Model **returns**, not prices: log returns add over time, simple returns add across a portfolio.
- **Stationary** = constant mean, variance and lag structure. Prices are not; returns approximately are (but their volatility clusters).
- A **random walk** sums white noise; its variance grows like `t`, so it has no long-run mean to revert to.
- Regressing one trending level on another gives **spurious** significance; work with returns or test cointegration.
- **ACF/PACF** reveal autocorrelation structure; the ±1.96/sqrt(n) band and Ljung–Box test separate signal from noise.
- **ADF** (null: unit root) and **KPSS** (null: stationary) complement each other; ADF has low power on short or slowly reverting series.
- Difference once to remove a unit root; a lag-1 ACF near −0.5 means you over-differenced.
- Moving averages are smoothers or signals; use **trailing** windows and shift signals to avoid look-ahead. Remove seasonality with profiles estimated from the past.

### Key terms

| Term | Plain meaning |
|---|---|
| Log return | `ln(P_t / P_{t−1})`; adds up over time |
| Stationarity | Statistics (mean, variance, lag structure) do not change over time |
| White noise | Uncorrelated shocks with mean 0 and constant variance |
| Random walk | Running sum of white noise; variance grows with time |
| Unit root | `φ = 1` in `x_t = φx_{t−1} + ε_t`; shocks never fade |
| Spurious regression | A "significant" fit between unrelated trending series |
| ACF / PACF | Correlation with own lags; PACF removes the in-between lags |
| ADF test | Test with null "unit root"; very negative statistic → stationary |
| I(1) | Becomes stationary after one difference |
| EMA | Moving average with exponentially decaying weights, `α = 2/(span+1)` |

### Further reading

- Rob J Hyndman & George Athanasopoulos, *Forecasting: Principles and Practice* (free online) — stationarity, differencing, ACF.
- Ruey S. Tsay, *Analysis of Financial Time Series* — returns, unit roots and their financial use.
- The statsmodels documentation for `adfuller`, `kpss`, `acf` and `pacf`.

**Next:** topic 19 builds models on stationary series — ARIMA for the mean and GARCH for volatility.
