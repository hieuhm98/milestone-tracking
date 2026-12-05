# ARIMA, GARCH & Volatility

## 1. Why this matters for a quant developer

The risk team wants every strategy sized so that it runs at about 10% annualised volatility. That means every morning, before the open, a job must answer one question for every instrument: **how volatile will this be tomorrow?** If the job uses a one-year average, it will still be sizing positions for a calm market two weeks into a crash. If it reacts to every tick, positions will churn and costs will eat the strategy.

Forecasting the *mean* of returns is hard — topic 18 showed returns are close to white noise. Forecasting their *volatility* is much more achievable, because volatility **clusters**: calm days follow calm days and wild days follow wild days. This topic covers both halves:

- the **mean**: AR, MA, ARMA and **ARIMA** models, how to fit and forecast them with `statsmodels`, and how to choose the order with information criteria;
- the **variance**: historical and realised volatility, annualisation, **EWMA** (RiskMetrics) and **GARCH(1,1)** with the `arch` library, and how implied volatility differs from realised.

All data is simulated with known parameters so you can check whether the models recover the truth. Nothing here is investment advice.

---

## 2. Autoregressive models: AR(1) by hand

An **AR(1)** (autoregressive of order 1) model says today's value is a constant plus a fraction of yesterday's value plus a shock:

```text
x_t = c + φ·x_{t−1} + ε_t          stationary if |φ| < 1
long-run mean  μ = c / (1 − φ)
forecast       E[x_{t+1} | x_t] = c + φ·x_t
gap to mean    shrinks by a factor φ each step
half-life      ln(0.5) / ln(φ)
```

By hand with `c = 0.5`, `φ = 0.6`, starting from `x = 3`:

```text
μ   = 0.5 / 0.4 = 1.25
h=1 : 0.5 + 0.6 × 3     = 2.30     gap 1.05
h=2 : 0.5 + 0.6 × 2.30  = 1.88     gap 0.63   (= 0.6 × 1.05)
h=3 : 0.5 + 0.6 × 1.88  = 1.628    gap 0.378
```

The forecast decays geometrically toward the long-run mean. This is exactly the "mean reversion" a pairs trader hopes to see in a spread (topic 29); the half-life tells you how long a trade typically lasts.

```python
import numpy as np

c, phi = 0.5, 0.6                      # x_t = c + phi * x_{t-1} + eps_t
mean = c / (1 - phi)
x = 3.0
print(f"long-run mean = {mean:.4f}, half-life = {np.log(0.5) / np.log(phi):.2f} steps")
for h in range(1, 6):
    x = c + phi * x                    # forecast: E[eps] = 0
    print(f"h={h}: forecast = {x:.4f}  gap to mean = {x - mean:.4f}")
```

```text
long-run mean = 1.2500, half-life = 1.36 steps
h=1: forecast = 2.3000  gap to mean = 1.0500
h=2: forecast = 1.8800  gap to mean = 0.6300
h=3: forecast = 1.6280  gap to mean = 0.3780
h=4: forecast = 1.4768  gap to mean = 0.2268
h=5: forecast = 1.3861  gap to mean = 0.1361
```

An **AR(p)** model uses `p` lags: `x_t = c + φ1·x_{t−1} + … + φp·x_{t−p} + ε_t`. Its PACF cuts off after lag `p` (topic 18).

---

## 3. Moving-average and ARMA models

An **MA(q)** (moving-average) model — not the same thing as a moving-average *smoother* — writes today's value as a combination of recent *shocks*:

```text
MA(1):      x_t = μ + ε_t + θ·ε_{t−1}
ARMA(1,1):  x_t = c + φ·x_{t−1} + ε_t + θ·ε_{t−1}
```

An MA(1) has memory of exactly one shock, so its forecast beyond one step is just the mean `μ`, and its ACF cuts off after lag 1. Where do MA terms come from in markets? A classic source is **bid–ask bounce**: observed trade prices jump between bid and ask, which makes tick returns look like an MA(1) with negative `θ`. Over-differencing (topic 18) also creates an MA(1) with `θ = −1`.

**ARMA(p, q)** combines both: compact models for series that have both kinds of memory. Rules of thumb for the orders come from the ACF/PACF table in topic 18, but in practice you compare a few candidates with information criteria (section 5).

| Model | Memory | Forecast far ahead | ACF | PACF |
|---|---|---|---|---|
| AR(1) | Of past *values*, decaying | Decays to mean geometrically | Decays | Cuts off at 1 |
| MA(1) | Of one past *shock* | Mean after 1 step | Cuts off at 1 | Decays |
| ARMA(1,1) | Both | Decays to mean | Decays | Decays |

---

## 4. ARIMA: fitting and forecasting with statsmodels

**ARIMA(p, d, q)** = difference the series `d` times, then fit an ARMA(p, q). The "I" stands for **integrated**. Prices are I(1), so an ARIMA(p, 1, q) on log prices is an ARMA(p, q) on log returns.

Let us simulate an ARMA(1,1) with `φ = 0.6` and `θ = 0.3`, fit it, and see if the parameters come back.

```python
import numpy as np
from statsmodels.tsa.arima.model import ARIMA

rng = np.random.default_rng(42)
n = 1000
eps = rng.normal(0, 1, n)
x = np.zeros(n)
for t in range(1, n):                  # ARMA(1,1): x_t = 0.6 x_{t-1} + eps_t + 0.3 eps_{t-1}
    x[t] = 0.6 * x[t - 1] + eps[t] + 0.3 * eps[t - 1]

res = ARIMA(x, order=(1, 0, 1)).fit()
print(res.params.round(3))             # const, ar.L1, ma.L1, sigma2

fc = res.get_forecast(steps=3)
print("forecast:", fc.predicted_mean.round(3))
print("95% interval:\n", fc.conf_int(alpha=0.05).round(3))
print("last value:", round(x[-1], 3))
print("std errors:", np.round(res.bse, 3))
```

```text
[-0.094  0.587  0.401  0.968]
forecast: [1.193 0.663 0.351]
95% interval:
 [[-0.735  3.122]
 [-2.048  3.373]
 [-2.582  3.283]]
last value: 1.522
std errors: [0.106 0.032 0.035 0.042]
```

Reading the output:

- `ar.L1 = 0.587` is close to the true 0.6. `ma.L1 = 0.401` is further from 0.3 than its standard error suggests; AR and MA estimates are correlated with each other and a single sample of 1000 points can drift. `sigma2 = 0.968` estimates the shock variance (true 1).
- The forecast starts at 1.193 and decays toward the mean (about 0). The **95% interval widens** with the horizon and quickly approaches the unconditional spread of the series. For returns this is the honest message: beyond a step or two, the mean forecast carries almost no information.

> **Common misconception:** "ARIMA forecasts prices." An ARIMA on log prices with `d = 1` forecasts the *returns* as an ARMA, then adds them up. If returns are white noise, the price forecast is simply today's price — with an interval that widens like `sqrt(h)`.

---

## 5. Choosing the order: AIC, BIC and residual checks

More parameters always fit the sample better, so you need a penalty. Two standard **information criteria**, where `k` is the number of parameters, `n` the number of observations and `L` the maximised likelihood:

```text
AIC = 2k − 2·ln(L)
BIC = k·ln(n) − 2·ln(L)          lower is better for both
```

BIC's penalty `ln(n)` is larger than AIC's `2` once `n > 7`, so BIC prefers smaller models. A hand example with the two best fits from the run below (`n = 1000`, `ln(1000) = 6.908`): model A, ARMA(1,1), has `ln L = −1403.17` with 4 parameters; model B, ARMA(2,2), has `ln L = −1400.31` with 6:

```text
AIC_A = 8 − 2(−1403.17)  = 2814.3        AIC_B = 12 − 2(−1400.31)  = 2812.6   → AIC picks B
BIC_A = 27.63 + 2806.34  = 2834.0        BIC_B = 41.45 + 2800.62  = 2842.1   → BIC picks A
```

After choosing, check that the **residuals look like white noise** with Ljung–Box (topic 18). If they still have autocorrelation, the model missed structure.

```python
import warnings
import numpy as np
from statsmodels.tsa.arima.model import ARIMA
from statsmodels.stats.diagnostic import acorr_ljungbox

warnings.filterwarnings("ignore")
rng = np.random.default_rng(42)
n = 1000
eps = rng.normal(0, 1, n)
x = np.zeros(n)
for t in range(1, n):
    x[t] = 0.6 * x[t - 1] + eps[t] + 0.3 * eps[t - 1]

print("order       AIC      BIC   Ljung-Box p (resid, 10 lags)")
for order in [(1, 0, 0), (0, 0, 1), (1, 0, 1), (2, 0, 2)]:
    r = ARIMA(x, order=order).fit()
    lb_p = acorr_ljungbox(r.resid, lags=[10])["lb_pvalue"].iloc[0]
    print(f"{str(order):<10} {r.aic:8.1f} {r.bic:8.1f}   {lb_p:.3f}")

price_like = x.cumsum()                       # integrate once: now it needs d = 1
r = ARIMA(price_like, order=(1, 1, 1)).fit()
print("ARIMA(1,1,1) on the integrated series:", np.round(r.params[:2], 3))
```

```text
order       AIC      BIC   Ljung-Box p (resid, 10 lags)
(1, 0, 0)    2906.3   2921.0   0.000
(0, 0, 1)    3037.2   3051.9   0.000
(1, 0, 1)    2814.3   2834.0   0.980
(2, 0, 2)    2812.6   2842.1   0.986
ARIMA(1,1,1) on the integrated series: [0.59  0.399]
```

- AR(1) alone and MA(1) alone leave autocorrelation in the residuals (Ljung–Box p = 0.000): rejected.
- AIC marginally prefers ARMA(2,2) (2812.6 vs 2814.3); BIC clearly prefers the true ARMA(1,1). With a difference this small, take the simpler model — extra parameters are extra chances to overfit.
- Integrating the series and fitting with `d = 1` recovers the same ARMA coefficients.

---

## 6. Volatility clustering: the pattern that *is* forecastable

Real return series show a set of **stylised facts**: returns have little autocorrelation, but their **magnitudes** do; distributions have fat tails (topic 13); and big moves come in clusters. Below, returns are simulated from a GARCH process (section 9) so that we know the truth.

```python
import numpy as np
from statsmodels.tsa.stattools import acf

rng = np.random.default_rng(42)
n = 3000
omega, alpha, beta = 0.02, 0.08, 0.90       # returns in PERCENT; long-run var = 0.02 / 0.02 = 1.0
r = np.zeros(n)
var = np.full(n, omega / (1 - alpha - beta))
for t in range(1, n):
    var[t] = omega + alpha * r[t - 1] ** 2 + beta * var[t - 1]
    r[t] = np.sqrt(var[t]) * rng.standard_normal()

print("ACF of returns   lags 1-5:", np.round(acf(r, nlags=5)[1:], 3))
print("ACF of returns^2 lags 1-5:", np.round(acf(r**2, nlags=5)[1:], 3))
print(f"daily vol: min {np.sqrt(var).min():.2f}%  max {np.sqrt(var).max():.2f}%  sample sd {r.std():.2f}%")
np.save("garch_returns.npy", r)             # reused in sections 10 and 13
```

```text
ACF of returns   lags 1-5: [ 0.035 -0.004  0.006  0.04   0.001]
ACF of returns^2 lags 1-5: [0.091 0.133 0.107 0.135 0.095]
daily vol: min 0.53%  max 1.83%  sample sd 0.99%
```

With 3000 points the white-noise band is ±0.036. Returns sit inside it — no usable mean signal. Squared returns are well outside it at every lag — strong, persistent dependence in *size*. The daily volatility itself ranged from 0.53% to 1.83%: a single "1% vol" number hides a factor of more than three.

```text
 |return|
   ^      calm             storm               calm again
   |  . . .  . .     ! ! !! ! !!!  ! !     . .  . . .  .
   +-----------------------------------------------------> time
          volatility is persistent: today's size predicts tomorrow's size
```

---

## 7. Measuring volatility: historical, realised, annualised

### Historical (close-to-close) volatility

The sample standard deviation of daily returns over a window. By hand for daily log returns `1%, −2%, 0.5%, 1.5%, −1%` (mean exactly 0):

```text
sum of squares = 1 + 4 + 0.25 + 2.25 + 1 = 8.5
sample variance = 8.5 / (5 − 1) = 2.125      daily sd = sqrt(2.125) = 1.458%
```

### Annualising

Volatility scales with the square root of time (topic 18, random walk): `σ_annual = σ_period × sqrt(periods per year)`.

| Market / bar | Periods per year | Factor |
|---|---|---|
| Equities, daily | ~252 trading days | `sqrt(252) ≈ 15.87` |
| Crypto, daily (24/7) | 365 | `sqrt(365) ≈ 19.10` |
| Crypto, hourly | 8760 | `sqrt(8760) ≈ 93.6` |

```python
import numpy as np

r = np.array([1.0, -2.0, 0.5, 1.5, -1.0])          # daily log returns in percent
sd = r.std(ddof=1)
print(f"daily sd = {sd:.4f}%   annualised (x sqrt 252) = {sd * np.sqrt(252):.2f}%   "
      f"(x sqrt 365, crypto) = {sd * np.sqrt(365):.2f}%")
```

```text
daily sd = 1.4577%   annualised (x sqrt 252) = 23.14%   (x sqrt 365, crypto) = 27.85%
```

The `sqrt(time)` rule assumes returns are uncorrelated. With autocorrelation (for example a smoothed or stale price) it understates or overstates the true long-horizon risk. Also, `np.std` defaults to `ddof=0`; pandas `.std()` defaults to `ddof=1`. Pick one convention for the whole codebase.

### Realised volatility from intraday data

One daily return is a very noisy measurement of that day's volatility. **Realised volatility** sums squared intraday returns — many small measurements instead of one:

```text
RV_day = sqrt( Σ r_i² )     over, e.g., 78 five-minute returns in a 6.5-hour session
```

```python
import numpy as np

rng = np.random.default_rng(42)
days, bars = 250, 78                                # 78 five-minute bars in a 6.5-hour session
true_daily_vol = 1.2                                # percent
intraday = rng.normal(0, true_daily_vol / np.sqrt(bars), size=(days, bars))

daily_ret = intraday.sum(axis=1)                    # close-to-close return of each day
rv = np.sqrt((intraday ** 2).sum(axis=1))           # realised vol of each day

print(f"|close-to-close return| as a daily vol estimate: mean {np.abs(daily_ret).mean():.3f}, "
      f"sd {np.abs(daily_ret).std():.3f}")
print(f"realised vol from 5-min returns               : mean {rv.mean():.3f}, sd {rv.std():.3f}")
```

```text
|close-to-close return| as a daily vol estimate: mean 1.052, sd 0.749
realised vol from 5-min returns               : mean 1.202, sd 0.089
```

With true daily vol 1.2%, the absolute daily return is both biased (its expectation is `σ·sqrt(2/π) ≈ 0.80σ` for normal returns) and wildly noisy; realised vol is centred on 1.2 with a spread about eight times smaller. In real data, going to very fine sampling adds **microstructure noise** (bid–ask bounce), which is why 5-minute bars are a common compromise.

---

## 8. EWMA volatility (RiskMetrics)

A rolling window gives every day inside the window equal weight and then drops it abruptly — a big day causes one jump when it enters and another when it leaves 60 days later. The **EWMA** (exponentially weighted moving average) variance fixes this:

```text
σ²_t = λ·σ²_{t−1} + (1 − λ)·r²_{t−1}
```

J.P. Morgan's RiskMetrics methodology (1990s) popularised `λ = 0.94` for daily data. By hand: yesterday's variance `1.0` (%², i.e. 1% vol) and yesterday's return `3%`:

```text
σ² = 0.94 × 1.0 + 0.06 × 9 = 0.94 + 0.54 = 1.48      vol = sqrt(1.48) = 1.217%
```

One 3% day lifts the vol estimate from 1.00% to 1.22% immediately, and the effect then fades by a factor 0.94 per day. EWMA needs no fitting and only one number of state — easy to run in a streaming system. Its weakness: it has no long-run level, so its forecast for *every* future horizon equals today's estimate.

```python
import numpy as np

lam = 0.94
var_prev, r_prev = 1.0, 3.0                          # percent^2 and percent
var_new = lam * var_prev + (1 - lam) * r_prev ** 2
print(f"EWMA: var {var_prev} -> {var_new:.4f}, vol 1.00% -> {np.sqrt(var_new):.4f}%")

omega, alpha, beta = 0.02, 0.08, 0.90
g_new = omega + alpha * r_prev ** 2 + beta * var_prev
v_long = omega / (1 - alpha - beta)
print(f"GARCH: var -> {g_new:.4f}, vol -> {np.sqrt(g_new):.4f}%, long-run vol {np.sqrt(v_long):.2f}%")
for h in [1, 10, 50, 250]:
    v_h = v_long + (alpha + beta) ** (h - 1) * (g_new - v_long)
    print(f"  h={h:>3}: expected var {v_h:.4f}  vol {np.sqrt(v_h):.4f}%")
print(f"half-life of a vol shock = {np.log(0.5) / np.log(alpha + beta):.1f} days")
```

```text
EWMA: var 1.0 -> 1.4800, vol 1.00% -> 1.2166%
GARCH: var -> 1.6400, vol -> 1.2806%, long-run vol 1.00%
  h=  1: expected var 1.6400  vol 1.2806%
  h= 10: expected var 1.5336  vol 1.2384%
  h= 50: expected var 1.2378  vol 1.1126%
  h=250: expected var 1.0042  vol 1.0021%
half-life of a vol shock = 34.3 days
```

The GARCH lines are explained in the next section; they are computed here so you can compare the two updates on the same inputs.

---

## 9. GARCH(1,1): intuition and forecasting

**GARCH(1,1)** (Generalised AutoRegressive Conditional Heteroskedasticity; Engle introduced ARCH in 1982 and Bollerslev generalised it in 1986) adds a constant to EWMA:

```text
r_t  = μ + σ_t·z_t              z_t ~ i.i.d. with mean 0, variance 1
σ²_t = ω + α·(r_{t−1} − μ)² + β·σ²_{t−1}
```

| Parameter | Meaning | Typical daily equity fit |
|---|---|---|
| `ω` | Floor that pulls variance toward a long-run level | Small, positive |
| `α` | Reaction to yesterday's shock | Roughly 0.05–0.15 |
| `β` | Persistence of yesterday's variance | Roughly 0.80–0.95 |
| `α + β` | **Persistence**; must be < 1 for a finite long-run variance | Often close to 1 |

Key formulas:

```text
long-run variance    V_L = ω / (1 − α − β)
h-step forecast      E[σ²_{t+h}] = V_L + (α + β)^(h−1) · (σ²_{t+1} − V_L)
half-life of a shock ln(0.5) / ln(α + β)
```

EWMA is the special case `ω = 0`, `α = 1 − λ`, `β = λ`, so `α + β = 1`: no mean reversion of volatility.

Hand example with `ω = 0.02`, `α = 0.08`, `β = 0.90` (returns in %): `V_L = 0.02 / 0.02 = 1.0`, so long-run daily vol 1%. After a 3% day with yesterday's variance 1.0:

```text
σ² = 0.02 + 0.08 × 9 + 0.90 × 1.0 = 0.02 + 0.72 + 0.90 = 1.64       vol 1.281%
10 days ahead: 1.0 + 0.98^9 × 0.64 = 1.0 + 0.8337 × 0.64 = 1.534    vol 1.238%
half-life:     ln(0.5) / ln(0.98) = 34.3 days
```

Look back at the output in section 8: the forecast decays from 1.28% toward 1.00% and is essentially back after 250 days. GARCH reacts more than EWMA here (α = 0.08 vs 0.06) and, unlike EWMA, knows where volatility tends to return.

> **Interview angle:** "Why is α + β close to 1 in most fits, and what happens if it equals 1?" Volatility shocks are very persistent in real data, so fitted persistence is often 0.97–0.99. At exactly 1 (IGARCH, like EWMA) the long-run variance is undefined and shocks never fade from the forecast.

---

## 10. Fitting GARCH with `arch`

The `arch` package (Kevin Sheppard) fits GARCH models by maximum likelihood. Fit the simulated series from section 6, whose true parameters we know:

```python
import numpy as np
from arch import arch_model

r = np.load("garch_returns.npy")                    # simulated with omega=0.02, alpha=0.08, beta=0.90

model = arch_model(r, mean="Constant", vol="GARCH", p=1, q=1, dist="normal")
res = model.fit(disp="off")
print(res.params.round(4))
a, b = res.params["alpha[1]"], res.params["beta[1]"]
print(f"persistence alpha+beta = {a + b:.4f}, long-run daily vol = {np.sqrt(res.params['omega'] / (1 - a - b)):.3f}%")

fc = res.forecast(horizon=5)
daily_vol = np.sqrt(fc.variance.values[-1])
print("next 5 days vol forecast (%):", daily_vol.round(3))
print(f"annualised 1-day-ahead vol: {daily_vol[0] * np.sqrt(252):.1f}%")
```

```text
mu         -0.0208
omega       0.0177
alpha[1]    0.0685
beta[1]     0.9147
Name: params, dtype: float64
persistence alpha+beta = 0.9832, long-run daily vol = 1.025%
next 5 days vol forecast (%): [1.365 1.36  1.355 1.351 1.346]
annualised 1-day-ahead vol: 21.7%
```

The fit recovers persistence 0.983 vs the true 0.98 and long-run vol 1.025% vs 1%. Volatility is currently above its long-run level, so the forecast declines slowly over the five days.

Practical notes:

- **Scale your returns to percent.** `arch` optimises better when the numbers are around 1; with decimal returns (0.01) it emits a `DataScaleWarning` and the fit can stall (exercise 5).
- `dist="t"` uses Student-t shocks, which usually fit fat-tailed returns better; `vol="GARCH", o=1` adds an asymmetric term (GJR-GARCH) because, in equities, falls tend to raise volatility more than rises.
- **Refit on a rolling or expanding window** using only past data when you backtest. A model fitted on the whole history and then "forecast" inside it has seen the future.

### Which estimator tracks the truth?

Because the data is simulated, we can compare each estimator with the true conditional volatility:

```python
import numpy as np
import pandas as pd
from arch import arch_model

rng = np.random.default_rng(42)
n = 3000
omega, alpha, beta = 0.02, 0.08, 0.90
r = np.zeros(n)
true_var = np.full(n, omega / (1 - alpha - beta))
for t in range(1, n):
    true_var[t] = omega + alpha * r[t - 1] ** 2 + beta * true_var[t - 1]
    r[t] = np.sqrt(true_var[t]) * rng.standard_normal()

s = pd.Series(r)
hist = s.rolling(60).std().shift(1)                 # 60-day historical vol, known at the start of day t
ewma_var = (s ** 2).ewm(alpha=0.06, adjust=False).mean().shift(1)   # lambda = 0.94
ewma = np.sqrt(ewma_var)
garch = pd.Series(arch_model(r, vol="GARCH", p=1, q=1).fit(disp="off").conditional_volatility)

true_vol = pd.Series(np.sqrt(true_var))
for name, est in [("60-day historical", hist), ("EWMA 0.94", ewma), ("GARCH(1,1)", garch)]:
    err = (est - true_vol).abs()[100:].mean()
    print(f"{name:<18} mean abs error vs true vol: {err:.3f} percentage points")
```

```text
60-day historical  mean abs error vs true vol: 0.115 percentage points
EWMA 0.94          mean abs error vs true vol: 0.045 percentage points
GARCH(1,1)         mean abs error vs true vol: 0.015 percentage points
```

This comparison flatters GARCH: the data *is* a GARCH(1,1) and the model was fitted on the full sample. On real data the gap between EWMA and GARCH is usually much smaller, but the lesson holds — a 60-day equal-weight window lags badly after volatility changes.

---

## 11. Implied vs realised volatility

Everything so far measures or forecasts **realised volatility**: how much the price actually moved. **Implied volatility** is different: it is the volatility number that, plugged into an option-pricing model such as Black–Scholes (topic 22), reproduces an option's market price. It is the market's *price* of future volatility.

| | Realised volatility | Implied volatility |
|---|---|---|
| Source | Historical returns of the underlying | Option prices |
| Looks | Backward (or a model forecast) | Forward, over the option's life |
| Example | 20-day close-to-close vol of SPY | The VIX index (about 30-day implied vol of S&P 500 options) |
| Varies by strike? | No | Yes — the volatility smile/skew |

Two well-known empirical tendencies, stated carefully:

- For equity indices, implied volatility has **on average** been above the realised volatility that followed. The gap is called the **variance risk premium**: option sellers are paid for bearing crash risk. It is an average, not a rule — in sudden crashes realised vol overshoots implied.
- Implied volatility often rises *before* scheduled events (earnings, central-bank decisions) and drops right after them.

For a quant developer this means two separate data pipelines: one computes realised volatility from trades and quotes, the other derives implied volatility from option quotes (a root-finding problem per option, topic 22). Comparing them is a common signal input.

> **Common misconception:** "Implied vol is 25% and realised is 18%, so options are overpriced — free money from selling them." The gap is partly compensation for tail risk. Short-volatility strategies tend to earn small amounts often and lose large amounts rarely; size them with that in mind.

---

## 12. Using volatility forecasts in practice

### Volatility targeting

The most common use: scale a position so its expected volatility matches a target.

```text
position size = capital × (target vol / forecast vol)
```

With a 10% annual target and a forecast of 20% annualised, run 0.5× the capital; if the forecast drops to 8%, run 1.25× — usually capped by a leverage limit. Using the GARCH forecast from section 10 (21.7% annualised), a 10% target gives `10 / 21.7 ≈ 0.46×`.

### Engineering checklist

```text
returns (%, clean) ──> rolling refit (past data only) ──> forecast σ_{t+1} ──> checks ──> sizing / risk limits
                              │ fit fails / persistence ≥ 1?                    │
                              └──────────> fall back to EWMA ───────────────────┘
```

- **Units**: percent vs decimal; daily vs annual; `sqrt(252)` vs `sqrt(365)` for 24/7 markets.
- **No look-ahead**: the forecast used at the open of day `t` must be built from data up to the close of day `t − 1`.
- **Refit cadence**: refit weekly or monthly on a rolling window; update the variance recursion daily with the stored parameters.
- **Guard rails**: reject fits with `α + β ≥ 1` or non-converged optimisers; cap the forecast's daily change; floor the forecast so that a quiet period does not trigger huge leverage.
- **Monitoring**: plot forecast vs subsequent realised vol; log every input and parameter set so a forecast can be reproduced.

---

## 13. Practice exercises

### Exercise 1 — AR(1) forecast by hand

`x_t = 1 + 0.8·x_{t−1} + ε_t`, current value 9. Find the long-run mean, the 1- and 2-step forecasts and the half-life.

**Answer:** Mean `1 / (1 − 0.8) = 5`. `h=1: 1 + 0.8 × 9 = 8.2`; `h=2: 1 + 0.8 × 8.2 = 7.56` (gap 4 → 3.2 → 2.56). Half-life `ln(0.5) / ln(0.8) = 3.11` steps (computed in Python: `3.1062837195053903`).

### Exercise 2 — Annualise three volatilities

Daily vol 0.9% on a stock; daily vol 4% on a crypto coin; hourly vol 0.5% on a crypto perp.

**Answer:** `0.9 × sqrt(252) = 14.29%`; `4 × sqrt(365) = 76.42%`; `0.5 × sqrt(8760) = 46.80%` (Python prints `14.287…`, `76.419…`, `46.797…`). Using `sqrt(252)` for a 24/7 market would understate its annual volatility by about 17%.

### Exercise 3 — EWMA update after a shock

`λ = 0.94`, yesterday's vol estimate 2% (variance 4 in %²), yesterday's return −5%. New vol?

**Answer:** `σ² = 0.94 × 4 + 0.06 × 25 = 3.76 + 1.50 = 5.26`, vol `= sqrt(5.26) = 2.293%`. The sign of the return does not matter; only its square does.

### Exercise 4 — GARCH long-run level and forecast

`ω = 0.05`, `α = 0.10`, `β = 0.85`, returns in %. Current next-day variance is 2.0. Compute the long-run vol, the half-life, and the expected variance 5 days ahead.

**Answer:** Persistence `0.95`; `V_L = 0.05 / 0.05 = 1.0` → long-run vol 1%. Half-life `ln(0.5) / ln(0.95) = 13.5` days. `E[σ²_{t+5}] = 1 + 0.95^4 × (2 − 1) = 1 + 0.8145 = 1.8145`, vol `1.347%`.

### Exercise 5 — Debug a GARCH fit

A colleague fits `arch_model(returns)` where `returns` are decimals (0.01 = 1%) and gets suspicious round parameters. Reproduce and fix.

**Answer:**

```python
import warnings
import numpy as np
from arch import arch_model

r_pct = np.load("garch_returns.npy")
r_dec = r_pct / 100                                 # the same returns as decimals (0.01 = 1%)

with warnings.catch_warnings(record=True) as caught:
    warnings.simplefilter("always")
    res_dec = arch_model(r_dec, vol="GARCH", p=1, q=1).fit(disp="off")
print("warnings:", [type(w.message).__name__ for w in caught])
print("decimal fit :", res_dec.params.round(6).to_dict())
res_pct = arch_model(r_pct, vol="GARCH", p=1, q=1).fit(disp="off")
print("percent fit :", res_pct.params.round(4).to_dict())
```

```text
warnings: ['DataScaleWarning']
decimal fit : {'mu': -0.000212, 'omega': 2e-06, 'alpha[1]': 0.05, 'beta[1]': 0.93}
percent fit : {'mu': -0.0208, 'omega': 0.0177, 'alpha[1]': 0.0685, 'beta[1]': 0.9147}
```

The decimal fit returns round numbers (0.05, 0.93) that look like the optimiser barely moved from its starting point. Multiply returns by 100 (as `arch` itself suggests in the warning) and the fit recovers sensible parameters. Always log optimiser warnings in production jobs.

### Exercise 6 — Interview: implied above realised

"One-month implied vol on an index is 25%, the last month's realised was 18%. Is selling options free money?"

**Answer:** No. Implied vol prices *future* volatility plus a risk premium for crash risk; realised over the next month may well exceed 25%, especially around events. Selling options earns that premium on average but has large, rare losses. A proper analysis compares implied with the realised vol that *followed* over many periods, includes costs and hedging, and sizes for the tail.

### Exercise 7 — Design: the morning vol-forecast job

Design a job that produces next-day vol forecasts for 500 instruments before the open, for volatility targeting.

**Answer:** Inputs: cleaned daily (or 5-minute) returns in percent up to yesterday's close. Weekly: refit GARCH(1,1) with Student-t shocks per instrument on a rolling 3–5 year window; store parameters with a version. Daily: run the variance recursion with stored parameters to get `σ_{t+1}`; annualise with the right factor per market. Guards: if a fit failed or `α + β ≥ 1`, fall back to EWMA(0.94); floor and cap the forecast; flag day-over-day changes above a threshold. Output: a table of forecasts plus the implied position scale `target / forecast`, capped by leverage limits. Monitor forecast vs realised and alert on missing inputs. Parallelise per instrument (topic 36).

---

## 14. Summary

- **AR(p)** models depend on past values, **MA(q)** on past shocks; **ARMA** combines them and **ARIMA** differences first. Forecasts decay to the mean; intervals widen with horizon.
- Choose orders with **AIC/BIC** (BIC is stricter) and confirm the residuals pass Ljung–Box.
- Return *means* are barely forecastable; return *magnitudes* are, because of **volatility clustering**.
- Historical vol is a rolling standard deviation; annualise with `sqrt(252)` for equities, `sqrt(365)` for 24/7 crypto; **realised vol** from intraday returns is far less noisy than one daily return.
- **EWMA** (`λ = 0.94`) reacts smoothly with no fitting but has no long-run level; **GARCH(1,1)** adds `ω`, giving mean reversion toward `V_L = ω/(1 − α − β)` with a half-life `ln(0.5)/ln(α + β)`.
- Fit GARCH with `arch` on **percent** returns, refit using past data only, and guard against failed fits.
- **Implied vol** comes from option prices and is forward-looking; on average it has exceeded subsequent realised vol for equity indices (the variance risk premium), but not always.

### Key terms

| Term | Plain meaning |
|---|---|
| AR(p) | Today depends on the last p values |
| MA(q) | Today depends on the last q shocks |
| ARIMA(p,d,q) | Difference d times, then fit ARMA(p,q) |
| AIC / BIC | Fit-vs-complexity scores; lower is better |
| Volatility clustering | Large moves follow large moves, calm follows calm |
| Realised volatility | Volatility measured from (often intraday) returns |
| EWMA | Exponentially weighted variance, `σ² = λσ² + (1−λ)r²` |
| GARCH(1,1) | `σ² = ω + αr² + βσ²`; volatility that mean-reverts |
| Persistence | `α + β`; how slowly a vol shock fades |
| Implied volatility | The volatility implied by an option's market price |

### Further reading

- Ruey S. Tsay, *Analysis of Financial Time Series* — ARMA, GARCH and their financial applications.
- John C. Hull, *Options, Futures, and Other Derivatives* — chapters on volatility estimation (EWMA, GARCH) and implied volatility.
- The `arch` package documentation (Kevin Sheppard) — univariate volatility modelling.

**Next:** topic 20 turns from modelling the past to simulating many possible futures — Monte Carlo.
