# Regression, Ridge & Lasso – Betas, Hedge Ratios and Overfitting

## 1. Why this matters for a quant developer

A portfolio manager holds $1M of a tech stock and wants to remove its market risk. How much SPY should the desk short? The answer is the stock's **beta**, and beta is a **regression** coefficient. The same tool gives the **hedge ratio** of a pairs trade (topic 29), a fund's **factor exposures**, and the first baseline model for any return prediction.

Regression is also where quant research most often fools itself: unrelated price series with R² = 0.79, models that shine in sample and fail out of sample, and cross-validation that makes noise look like skill. This topic covers ordinary least squares (**OLS**) by hand and in code, betas and factor models, **R²** and residuals, what breaks on financial data, **overfitting**, the two standard regularisers **Ridge** and **Lasso**, and **cross-validation** done safely for time series.

> **Not investment advice.** The models here are statistics exercises on simulated data. A fitted regression describes the past sample; it does not guarantee the relationship will hold tomorrow.

---

## 2. Simple linear regression (OLS) by hand

Simple linear regression fits a straight line through points `(x, y)`:

```text
y = α + β·x + ε
```

`β` (slope) is the **beta**, `α` (intercept) the **alpha**, and `ε` the **residual** the line does not explain.

**Ordinary least squares** chooses α and β to minimise the sum of squared residuals. The solution has a closed form:

```text
β = Cov(x, y) / Var(x) = Sxy / Sxx      where Sxy = Σ(x - x̄)(y - ȳ), Sxx = Σ(x - x̄)²
α = ȳ - β·x̄
```

### Worked example by hand

Five days of returns (%): market `x = [-2, -1, 0, 1, 2]`, stock `y = [-3, -1, 1, 1, 4]`.

1. Means: `x̄ = 0`, `ȳ = 2/5 = 0.4`.
2. `Sxy = (-2)(-3.4) + (-1)(-1.4) + 0 + (1)(0.6) + (2)(3.6) = 6.8 + 1.4 + 0.6 + 7.2 = 16`.
3. `Sxx = 4 + 1 + 0 + 1 + 4 = 10`.
4. `β = 16 / 10 = 1.6`, `α = 0.4 - 1.6 × 0 = 0.4`.

The stock moves 1.6% for every 1% the market moves.

```python
import numpy as np

# Five days of returns (%): market x, stock y
x = np.array([-2.0, -1.0, 0.0, 1.0, 2.0])
y = np.array([-3.0, -1.0, 1.0, 1.0, 4.0])

beta = np.cov(x, y, ddof=1)[0, 1] / np.var(x, ddof=1)
alpha = y.mean() - beta * x.mean()
print(f"beta = {beta:.3f}   alpha = {alpha:.3f}")

fitted = alpha + beta * x
resid = y - fitted
print("fitted   :", fitted)
print("residuals:", resid)

r2 = 1 - np.sum(resid**2) / np.sum((y - y.mean())**2)
print(f"R^2 = {r2:.4f}")

# The same with np.polyfit (degree 1 returns [slope, intercept])
print("polyfit:", np.round(np.polyfit(x, y, 1), 3))
```

```text
beta = 1.600   alpha = 0.400
fitted   : [-2.8 -1.2  0.4  2.   3.6]
residuals: [-0.2  0.2  0.6 -1.   0.4]
R^2 = 0.9412
polyfit: [1.6 0.4]
```

The residuals sum to zero — OLS with an intercept always does that. R² is explained in section 5.

---

## 3. Beta and hedge ratios in practice

Real beta estimation uses hundreds of days, and you want **standard errors** and **confidence intervals** with the estimate (topic 14). `statsmodels` gives the full table:

```python
import numpy as np
import statsmodels.api as sm

rng = np.random.default_rng(42)
n = 500                                         # two years of daily returns

spy = rng.normal(0.0004, 0.010, n)
stock = 0.0002 + 1.3 * spy + rng.normal(0, 0.012, n)   # true beta 1.3

X = sm.add_constant(spy)                        # adds the intercept column
model = sm.OLS(stock, X).fit()

print(f"alpha = {model.params[0]:.5f}  (t = {model.tvalues[0]:.2f})")
print(f"beta  = {model.params[1]:.3f}    (SE = {model.bse[1]:.3f}, t = {model.tvalues[1]:.1f})")
print(f"R^2   = {model.rsquared:.3f}")
lo, hi = model.conf_int()[1]
print(f"95% CI for beta: [{lo:.3f}, {hi:.3f}]")

# Hedge: for $1,000,000 of the stock, short beta * $1,000,000 of SPY
notional = 1_000_000
print(f"hedge: short ${model.params[1] * notional:,.0f} of SPY")
```

```text
alpha = -0.00033  (t = -0.61)
beta  = 1.289    (SE = 0.057, t = 22.6)
R^2   = 0.506
95% CI for beta: [1.177, 1.401]
hedge: short $1,288,843 of SPY
```

**Beta is precise** (t = 22.6, about ±0.11). **Alpha is not** (t = -0.61): the true alpha was +0.02% a day, yet the estimate is negative — means are much harder to estimate than slopes (topic 14). **R² = 0.51**: the market explains half the daily variance; the rest is stock-specific risk the SPY hedge cannot remove.

The **hedge ratio** is the beta: short about $1.29M of SPY per $1M of stock. For a pairs trade (topic 29) you regress one leg's *price* on the other's to get the ratio — but only after checking the two are cointegrated, for reasons section 6 makes clear.

> **Interview angle:** "How do you hedge a stock's market exposure?" Regress its returns on index returns, short `beta × notional` of the index, and mention that beta drifts over time, so it is re-estimated on a rolling window and the hedge rebalanced.

---

## 4. Multiple regression and factor models

With several explanatory variables the model becomes a matrix equation:

```text
y = X·b + ε          X has shape (n, k+1): a column of 1s plus k factors
b = (XᵀX)⁻¹ Xᵀy      the "normal equations"
```

`XᵀX` is (up to scaling) the factors' covariance matrix, so near-duplicate factors make it ill-conditioned (topic 15).

A **factor model** explains a fund or stock's returns with a few common factor returns: market, size (small minus big), value, momentum and so on. Each coefficient is an **exposure** (factor beta); the intercept is the return the factors do not explain.

```python
import numpy as np
np.set_printoptions(suppress=True)

rng = np.random.default_rng(42)
n = 750                                             # three years of daily data

# Three factor return series: market, size (small minus big), value
F = rng.normal(0, [0.010, 0.005, 0.005], size=(n, 3))
true_b = np.array([1.1, 0.4, -0.3])
y = 0.0001 + F @ true_b + rng.normal(0, 0.008, n)   # a fund's daily returns

X = np.column_stack([np.ones(n), F])                # intercept + 3 factors

# Normal equations (for teaching) vs least squares (for production)
b_normal = np.linalg.solve(X.T @ X, X.T @ y)
b_lstsq, *_ = np.linalg.lstsq(X, y, rcond=None)

print("true      :", np.r_[0.0001, true_b])
print("normal eq :", np.round(b_normal, 4))
print("lstsq     :", np.round(b_lstsq, 4))
```

```text
true      : [ 0.0001  1.1     0.4    -0.3   ]
normal eq : [ 0.0005  1.1204  0.399  -0.2685]
lstsq     : [ 0.0005  1.1204  0.399  -0.2685]
```

The three factor betas are recovered well; the intercept again is not (0.0005 vs 0.0001). In production use `np.linalg.lstsq` or `statsmodels` (QR/SVD-based, numerically safer) rather than forming `XᵀX` explicitly.

---

## 5. R² and residuals

**R²** (coefficient of determination) is the share of y's variance the model explains:

```text
R² = 1 - SS_res / SS_tot      SS_res = Σ(y - ŷ)²,  SS_tot = Σ(y - ȳ)²
```

From section 2: `SS_res = 0.04 + 0.04 + 0.36 + 1.00 + 0.16 = 1.6`, `SS_tot = 11.56 + 1.96 + 0.36 + 0.36 + 12.96 = 27.2`, so `R² = 1 - 1.6/27.2 = 0.941`. For simple regression, `R² = Corr(x, y)²`.

In finance R² varies enormously: a stock regressed on its index can explain a large share of daily variance, while a model forecasting tomorrow's return may reach well under 1% out of sample and still be useful to a high-turnover strategy.

**Out-of-sample R²** — computed on data not used to fit — is the honest number. It can be **negative**: the model predicts worse than simply using the mean.

**Adjusted R²** penalises extra regressors, but it is a weak guard (section 7). Also look at the **residuals**: clusters of large ones over time mean changing volatility, and the biggest ones are often data errors or corporate actions.

---

## 6. Assumptions and what breaks on financial data

OLS estimates are trustworthy (unbiased, with correct standard errors) under assumptions that market data routinely violates:

| Assumption | What markets do | Fix |
|---|---|---|
| Constant residual variance (**homoskedasticity**) | Volatility clusters: SEs wrong | Robust (HC) or HAC SEs |
| Uncorrelated residuals | Overlapping returns: t inflated | HAC (Newey–West) SEs |
| **Stationarity** | Prices trend, betas drift: spurious fits | Regress returns; rolling windows |
| No extreme outliers | Fat tails, bad ticks dominate | Clean data, winsorise |
| No collinearity | Near-duplicate factors: unstable betas | Drop/merge factors, Ridge |

### Spurious regression: two unrelated prices

```python
import numpy as np
import statsmodels.api as sm

rng = np.random.default_rng(42)
n = 1000

# Two INDEPENDENT random-walk price series (no relationship at all)
p1 = 100 + np.cumsum(rng.normal(0, 1, n))
p2 = 50 + np.cumsum(rng.normal(0, 1, n))

levels = sm.OLS(p2, sm.add_constant(p1)).fit()
print(f"prices : beta = {levels.params[1]:+.3f}  t = {levels.tvalues[1]:+.1f}  R^2 = {levels.rsquared:.3f}")

r1, r2 = np.diff(p1), np.diff(p2)               # changes (returns-like)
changes = sm.OLS(r2, sm.add_constant(r1)).fit()
print(f"changes: beta = {changes.params[1]:+.3f}  t = {changes.tvalues[1]:+.1f}  R^2 = {changes.rsquared:.3f}")
```

```text
prices : beta = +1.870  t = +61.0  R^2 = 0.789
changes: beta = -0.008  t = -0.2  R^2 = 0.000
```

Two independent random walks show `t = 61` and `R² = 0.79` in levels, because any two wandering series look related over a finite window; their changes correctly show nothing. This is **spurious regression** (described by Granger and Newbold in 1974). The legitimate exception, **cointegration**, is tested for explicitly (topic 29).

### Overlapping returns: why HAC matters

```python
import numpy as np
import statsmodels.api as sm

rng = np.random.default_rng(42)
n = 1000

# Daily returns with NO relationship, but we regress OVERLAPPING 20-day sums
x_daily = rng.normal(0, 0.01, n + 20)
y_daily = rng.normal(0, 0.01, n + 20)
x20 = np.convolve(x_daily, np.ones(20), "valid")[:n]   # rolling 20-day sums
y20 = np.convolve(y_daily, np.ones(20), "valid")[:n]

X = sm.add_constant(x20)
naive = sm.OLS(y20, X).fit()
hac = sm.OLS(y20, X).fit(cov_type="HAC", cov_kwds={"maxlags": 20})

print(f"beta = {naive.params[1]:+.3f}")
print(f"naive SE = {naive.bse[1]:.3f}   t = {naive.tvalues[1]:+.2f}")
print(f"HAC   SE = {hac.bse[1]:.3f}   t = {hac.tvalues[1]:+.2f}")
```

```text
beta = +0.083
naive SE = 0.033   t = +2.52
HAC   SE = 0.098   t = +0.85
```

Unrelated data, yet the naive t-stat of 2.52 says "significant". Consecutive 20-day windows share 19 days, so the residuals are strongly autocorrelated; the HAC standard error is three times larger and the effect disappears.

---

## 7. Overfitting

**Overfitting** means the model learns the noise in the training sample instead of the signal. Each extra parameter gives OLS more freedom to bend towards noise, so in-sample R² can only go up. What matters is out-of-sample performance.

Here one weak real feature is joined by more and more pure-noise features; the model is fitted on 250 days and tested on the next 250:

```python
import numpy as np

rng = np.random.default_rng(42)
n_train, n_test, max_noise = 250, 250, 200

signal = rng.normal(0, 1, n_train + n_test)                 # one real feature
noise = rng.normal(0, 1, (n_train + n_test, max_noise))     # useless features
y = 0.1 * signal + rng.normal(0, 1, n_train + n_test)       # weak true effect

def r2(y_true, y_pred):
    return 1 - np.sum((y_true - y_pred) ** 2) / np.sum((y_true - y_true.mean()) ** 2)

print("noise features   in-sample R^2   out-of-sample R^2")
for k in (0, 10, 50, 100, 200):
    X = np.column_stack([np.ones(n_train + n_test), signal, noise[:, :k]])
    b, *_ = np.linalg.lstsq(X[:n_train], y[:n_train], rcond=None)
    print(f"{k:14d}   {r2(y[:n_train], X[:n_train] @ b):13.3f}   "
          f"{r2(y[n_train:], X[n_train:] @ b):17.3f}")
```

```text
noise features   in-sample R^2   out-of-sample R^2
             0           0.001               0.006
            10           0.109              -0.128
            50           0.276              -0.374
           100           0.544              -0.776
           200           0.841              -3.565
```

With 200 noise features and 250 observations, in-sample R² is **0.84** — a "great model" — and out-of-sample R² is **-3.6**, far worse than predicting the average. The weak real signal is invisible either way.

Fixes: fewer, better-motivated features, **regularisation** (sections 8–9) and honest validation (section 10).

---

## 8. Ridge regression (L2)

**Ridge** adds a penalty on the size of the coefficients:

```text
minimise  Σ(y - Xb)² + λ·Σ b_j²          solution  b = (XᵀX + λI)⁻¹ Xᵀy
```

`λ` (lambda) controls the strength: `λ = 0` is plain OLS; a large λ pushes every coefficient towards zero. Adding `λI` also lifts the small eigenvalues of `XᵀX`, which fixes the ill-conditioning from topic 15. Ridge trades a little **bias** for a large reduction in **variance**.

### Worked example by hand

Single centred feature: `b_ridge = Sxy / (Sxx + λ)`. With the section 2 data (`Sxy = 16`, `Sxx = 10`):

- `λ = 0`: `16/10 = 1.6` (OLS)
- `λ = 10`: `16/20 = 0.8`
- `λ = 40`: `16/50 = 0.32`

The coefficient shrinks smoothly but never reaches exactly zero.

Ridge needs **standardised features** (same scale), otherwise the penalty hits features unevenly, and the intercept should not be penalised (centre X and y first). Here 50 standardised features, 3 of which truly matter:

```python
import numpy as np

rng = np.random.default_rng(42)
n_train, n_test, k = 250, 250, 50

X = rng.normal(0, 1, (n_train + n_test, k))     # 50 standardised features
true_b = np.zeros(k)
true_b[:3] = 0.3                                # only the first 3 matter
y = X @ true_b + rng.normal(0, 1, n_train + n_test)

def ridge(X, y, lam):
    # Centre so the intercept is not penalised, then solve (X'X + lam I) b = X'y
    xm, ym = X.mean(axis=0), y.mean()
    Xc, yc = X - xm, y - ym
    b = np.linalg.solve(Xc.T @ Xc + lam * np.eye(X.shape[1]), Xc.T @ yc)
    return b, ym - xm @ b

def r2(y_true, y_pred):
    return 1 - np.sum((y_true - y_pred) ** 2) / np.sum((y_true - y_true.mean()) ** 2)

Xtr, ytr, Xte, yte = X[:n_train], y[:n_train], X[n_train:], y[n_train:]
print("   lambda   in-sample R^2   out-of-sample R^2   sum |b|")
for lam in (0, 10, 100, 300, 1000, 10000):
    b, a = ridge(Xtr, ytr, lam)
    print(f"{lam:9d}   {r2(ytr, a + Xtr @ b):13.3f}   {r2(yte, a + Xte @ b):17.3f}"
          f"   {np.abs(b).sum():7.3f}")
```

```text
   lambda   in-sample R^2   out-of-sample R^2   sum |b|
        0           0.409              -0.046     3.956
       10           0.408              -0.022     3.744
      100           0.369               0.063     2.608
      300           0.283               0.076     1.629
     1000           0.151               0.042     0.738
    10000           0.022              -0.007     0.095
```

In-sample R² falls as λ grows, while out-of-sample R² rises from -0.046 (OLS) to 0.076 at λ = 300, then falls once shrinkage kills the real signal too. That inverted U is why λ is **tuned** on validation data (section 10). In scikit-learn this is `Ridge(alpha=...)`.

---

## 9. Lasso regression (L1) and feature selection

**Lasso** penalises the absolute values instead:

```text
minimise  ½·Σ(y - Xb)² + λ·Σ |b_j|
```

The absolute value has a corner at zero, so Lasso sets many coefficients **exactly to zero**: it performs **feature selection**.

### Worked example by hand

For one centred feature the solution is **soft-thresholding**:

```text
b_lasso = sign(Sxy) · max(|Sxy| - λ, 0) / Sxx
```

With `Sxy = 16`, `Sxx = 10`: `λ = 10` gives `(16 - 10)/10 = 0.6`; `λ = 16` or more gives exactly `0`.

```python
import numpy as np

x = np.array([-2.0, -1.0, 0.0, 1.0, 2.0])      # the section 2 data
y = np.array([-3.0, -1.0, 1.0, 1.0, 4.0])
xc, yc = x - x.mean(), y - y.mean()
Sxy, Sxx = xc @ yc, xc @ xc
print(f"Sxy = {Sxy}, Sxx = {Sxx}")

for lam in (0, 10, 40):
    print(f"ridge lambda={lam:3d}: beta = {Sxy / (Sxx + lam):.3f}")

for lam in (0, 10, 16, 20):
    beta = np.sign(Sxy) * max(abs(Sxy) - lam, 0) / Sxx     # soft-thresholding
    print(f"lasso lambda={lam:3d}: beta = {beta:.3f}")
```

```text
Sxy = 16.0, Sxx = 10.0
ridge lambda=  0: beta = 1.600
ridge lambda= 10: beta = 0.800
ridge lambda= 40: beta = 0.320
lasso lambda=  0: beta = 1.600
lasso lambda= 10: beta = 0.600
lasso lambda= 16: beta = 0.000
lasso lambda= 20: beta = 0.000
```

With many features, Lasso is solved by **coordinate descent**: cycle through the features, soft-thresholding each against the residual of the others. On the same 50-feature data as the Ridge example:

```python
import numpy as np

rng = np.random.default_rng(42)
n_train, n_test, k = 250, 250, 50
X = rng.normal(0, 1, (n_train + n_test, k))     # same data as the Ridge example
true_b = np.zeros(k)
true_b[:3] = 0.3
y = X @ true_b + rng.normal(0, 1, n_train + n_test)

def soft(z, lam):
    return np.sign(z) * max(abs(z) - lam, 0.0)

def lasso(X, y, lam, n_iter=200):
    # Coordinate descent for 0.5 * ||y - a - X b||^2 + lam * sum|b|
    xm, ym = X.mean(axis=0), y.mean()
    Xc, yc = X - xm, y - ym
    b = np.zeros(X.shape[1])
    col_ss = (Xc ** 2).sum(axis=0)
    for _ in range(n_iter):
        for j in range(X.shape[1]):
            r_j = yc - Xc @ b + Xc[:, j] * b[j]          # residual without feature j
            b[j] = soft(Xc[:, j] @ r_j, lam) / col_ss[j]
    return b, ym - xm @ b

def r2(y_true, y_pred):
    return 1 - np.sum((y_true - y_pred) ** 2) / np.sum((y_true - y_true.mean()) ** 2)

Xtr, ytr, Xte, yte = X[:n_train], y[:n_train], X[n_train:], y[n_train:]
print("lambda  non-zero  out-of-sample R^2  selected features")
for lam in (5, 20, 40, 60, 100):
    b, a = lasso(Xtr, ytr, lam)
    nz = np.flatnonzero(b)
    shown = nz[:8].tolist() + (["..."] if len(nz) > 8 else [])
    print(f"{lam:6d}  {len(nz):8d}  {r2(yte, a + Xte @ b):17.3f}  {shown}")

# Lasso shrinks the survivors too: refit plain OLS on the selected features
b, a = lasso(Xtr, ytr, 60)
sel = np.flatnonzero(b)
Z = np.column_stack([np.ones(n_train + n_test), X[:, sel]])
coef, *_ = np.linalg.lstsq(Z[:n_train], ytr, rcond=None)
print(f"lasso coefs at lambda=60: {np.round(b[sel], 3)}")
print(f"OLS refit on {sel.tolist()}: coefs {np.round(coef[1:], 3)}, "
      f"out-of-sample R^2 = {r2(yte, Z[n_train:] @ coef):.3f}")
```

```text
lambda  non-zero  out-of-sample R^2  selected features
     5        39              0.058  [0, 1, 2, 4, 6, 8, 9, 10, '...']
    20        16              0.159  [0, 1, 2, 8, 15, 17, 19, 20, '...']
    40         4              0.123  [0, 1, 2, 8]
    60         3              0.040  [0, 1, 2]
   100         0             -0.016  []
lasso coefs at lambda=60: [0.085 0.004 0.042]
OLS refit on [0, 1, 2]: coefs [0.369 0.234 0.267], out-of-sample R^2 = 0.195
```

At λ = 60 Lasso keeps exactly the three true features but shrinks them hard (0.085, 0.004, 0.042 vs a true 0.3). Refitting OLS on them gives the best out-of-sample R² (0.195): Lasso to **select**, OLS or Ridge to **estimate** (a "relaxed Lasso"). Here λ was compared on the test set only to show the shape; in real work choose it on validation data.

| | Ridge (L2) | Lasso (L1) |
|---|---|---|
| Penalty | `λ·Σ b²` | `λ·Σ abs(b)` |
| Coefficients | Shrunk, never exactly 0 | Many exactly 0 |
| Correlated features | Shares weight among them | Tends to pick one, arbitrarily |
| Good when | Many small real effects, collinearity | A few real effects among many candidates |

**Elastic Net** mixes both penalties. scikit-learn provides `Ridge`, `Lasso` and `ElasticNet`; `statsmodels` offers `OLS(...).fit_regularized()`.

---

## 10. Cross-validation — and why plain k-fold leaks on time series

λ (and every other modelling choice) must be chosen on data the model did not train on. **k-fold cross-validation** splits the data into k folds, trains on k-1 and scores on the held-out fold, rotating through all k.

That is fine for independent observations, but a "next 20-day return" label on Monday shares 19 days with Tuesday's, and smoothed features barely change from day to day. Shuffling puts Monday in training and Tuesday in test: the model has effectively seen the answer.

The demo below has **no real relationship** between features and target:

```python
import numpy as np

rng = np.random.default_rng(42)
n, k, h = 1000, 10, 20

# Slow-moving features (e.g. smoothed indicators): AR(1) with phi = 0.98
X = np.zeros((n, k))
for t in range(1, n):
    X[t] = 0.98 * X[t - 1] + rng.normal(0, 1, k)

# Target: the NEXT 20 days of returns, overlapping, independent of X
daily = rng.normal(0, 0.01, n + h)
y = np.array([daily[t + 1:t + 1 + h].sum() for t in range(n)])

def fit_predict(Xtr, ytr, Xte):
    A = np.column_stack([np.ones(len(Xtr)), Xtr])
    b, *_ = np.linalg.lstsq(A, ytr, rcond=None)
    return np.column_stack([np.ones(len(Xte)), Xte]) @ b

def r2(y_true, y_pred):
    return 1 - np.sum((y_true - y_pred) ** 2) / np.sum((y_true - y_true.mean()) ** 2)

# 1) Plain k-fold on shuffled rows: neighbours of every test day sit in training
idx = rng.permutation(n)
folds = np.array_split(idx, 5)
pred = np.empty(n)
for f in folds:
    train = np.setdiff1d(idx, f)
    pred[f] = fit_predict(X[train], y[train], X[f])
print(f"shuffled 5-fold CV R^2 : {r2(y, pred):+.3f}")

# 2) Walk-forward: train on the past only, with a 20-day gap, test the next block
scores = []
for start in range(500, n, 100):
    train = np.arange(0, start - h)               # gap of h days avoids overlap
    test = np.arange(start, min(start + 100, n))
    scores.append(r2(y[test], fit_predict(X[train], y[train], X[test])))
print(f"walk-forward CV R^2    : {np.mean(scores):+.3f}")
```

```text
shuffled 5-fold CV R^2 : +0.161
walk-forward CV R^2    : -1.274
```

Shuffled k-fold reports R² = **+0.16** for features that are pure noise. Walk-forward validation, training only on the past, tells the truth: the model is useless (-1.27).

```text
walk-forward (expanding window) with a gap:

 fold 1: [==== train ====]  gap  [test]
 fold 2: [====== train ======]  gap  [test]
 fold 3: [======== train ========]  gap  [test]
         ------------------------------------------> time
```

Rules for time-series validation:

- **Never shuffle** across time: train on the past, test on the future (scikit-learn's `TimeSeriesSplit` is the basic version).
- **Leave a gap** at least as long as the label horizon (**purging**), plus an optional buffer after the test block (**embargo**). Topic 31 covers López de Prado's purged k-fold.
- Keep a **final holdout** touched exactly once, and fit preprocessing (scaling, feature selection) **inside** each training fold.

> **Interview angle:** "Cross-validated R² of 0.16 on daily data with 20-day forward labels — what do you check first?" How the folds were built. Shuffled k-fold with overlapping labels leaks; rerun walk-forward with a purge gap.

---

## 11. Common pitfalls

| Pitfall | Symptom | Fix |
|---|---|---|
| Regressing price levels | Huge t-stats, high R² between unrelated assets | Use returns; test cointegration explicitly (topic 29) |
| Naive SEs on overlapping or clustered data | "Significant" noise | HAC / robust SEs |
| Many features, little data | In-sample R² soars, out-of-sample negative | Fewer features, Ridge/Lasso, more data |
| Tuning λ on the test set | Optimistic final score | Nested / walk-forward validation, untouched holdout |
| Shuffled k-fold on time series | Leakage, fake skill | Walk-forward with purge gap and embargo |
| Static beta | Hedge drifts out of balance | Rolling or EWMA re-estimation |

---

## 12. Practice exercises

### Exercise 1 — OLS by hand

`x = [1, 2, 3, 4]`, `y = [2, 3, 5, 6]`. Compute β, α and R².

**Answer:** `x̄ = 2.5`, `ȳ = 4`. Deviations: x → `[-1.5, -0.5, 0.5, 1.5]`, y → `[-2, -1, 1, 2]`. `Sxy = 3 + 0.5 + 0.5 + 3 = 7`, `Sxx = 2.25 + 0.25 + 0.25 + 2.25 = 5`. `β = 1.4`, `α = 4 - 1.4 × 2.5 = 0.5`. Fitted values `[1.9, 3.3, 4.7, 6.1]`, residuals `[0.1, -0.3, 0.3, -0.1]`, `SS_res = 0.2`, `SS_tot = 10`, `R² = 0.98`. `np.polyfit(x, y, 1)` returns `[1.4, 0.5]`.

### Exercise 2 — Size a hedge

A stock has an estimated beta of 0.8 to SPY, with a 95% CI of [0.6, 1.0]. You hold $2M of it. How much SPY do you short, and how much market exposure might remain?

**Answer:** Short `0.8 × $2M = $1.6M` of SPY. If the true beta is anywhere in [0.6, 1.0], the true exposure is $1.2M–$2.0M, so the hedged book may still carry between -$0.4M and +$0.4M of market exposure. Beta uncertainty is hedge uncertainty.

### Exercise 3 — R² from a correlation

Daily returns of a stock and its sector ETF have correlation 0.3. What R² does a simple regression of one on the other give?

**Answer:** For simple regression `R² = ρ² = 0.09`: only 9% of the variance is explained. 100,000 simulated points with correlation 0.3 (`default_rng(42)`) give `0.0899`.

### Exercise 4 — Ridge by hand

With `Sxy = 16` and `Sxx = 10`, what is the Ridge coefficient for λ = 10 and λ = 40? For which λ is it exactly 0?

**Answer:** `16/(10 + 10) = 0.8` and `16/(10 + 40) = 0.32`. Ridge never reaches exactly 0 for any finite λ; it only approaches it.

### Exercise 5 — Lasso by hand

Same `Sxy` and `Sxx`, with the Lasso objective `½Σ(y - bx)² + λ|b|`. Compute b for λ = 10 and find the smallest λ that sets b to 0.

**Answer:** `(16 - 10)/10 = 0.6`. Soft-thresholding gives 0 once `λ >= |Sxy| = 16`. The run in section 9 prints `0.600` at λ = 10 and `0.000` at λ = 16.

### Exercise 6 — Debug a hedge-ratio script

A teammate estimates the BTC/ETH hedge ratio with:

```python
model = sm.OLS(eth_close, sm.add_constant(btc_close)).fit()
print(model.params[1], model.tvalues[1], model.rsquared)   # 0.061, 85.3, 0.88
```

They conclude the relationship is "extremely significant". What is wrong?

**Answer:** It regresses **price levels**. Trending prices give huge t-stats and R² even between unrelated series (section 6: t = 61, R² = 0.79 from two independent random walks). For a return hedge ratio, regress ETH returns on BTC returns. A price-level ratio is only meaningful if the residual spread is stationary (Engle–Granger cointegration test, topic 29).

### Exercise 7 — Design: validating a daily model

You build a Ridge model on daily features to predict 5-day forward returns, with 6 years of data. Describe the validation set-up.

**Answer:** Keep the last year as a final test, touched once. On the first 5 years, use walk-forward folds (train up to month m, test month m+1) with a **purge gap of at least 5 trading days** so no label overlaps, plus a small embargo. Standardise and choose λ inside each training window only. Report the mean and spread of out-of-sample R² and net Sharpe across folds. Never shuffle.

---

## 13. Summary

- OLS: `β = Cov(x, y)/Var(x)`; in matrix form `b = (XᵀX)⁻¹Xᵀy`, computed with `lstsq` or `statsmodels`.
- Beta is the market hedge ratio; factor models give several exposures. Slopes are estimated far more precisely than alpha.
- Out-of-sample R² is the honest number and can be negative.
- Regress returns, not prices; use HAC SEs with overlapping or autocorrelated data.
- **Ridge** (L2) shrinks all coefficients; **Lasso** (L1) zeroes many and selects features. Standardise and tune λ on validation data.
- Never shuffle time series in cross-validation: walk forward with a purge gap and embargo (topic 31).

### Key terms

| Term | Plain meaning |
|---|---|
| OLS | Line (or plane) minimising the sum of squared errors |
| Beta / hedge ratio | Units of y moved per unit of x; how much to hedge |
| Alpha | Intercept: return not explained by the factors |
| Factor model | Returns explained by a few common factor returns |
| R² | Share of variance explained by the model |
| Spurious regression | Fake relationship between trending series |
| Overfitting | Fitting noise; great in sample, poor out of sample |
| Ridge (L2) | Penalty on squared coefficients; shrinks them |
| Lasso (L1) | Penalty on absolute coefficients; sets many to zero |
| Walk-forward CV | Validation that trains only on the past and tests on the future |
| Purging / embargo | Gaps that stop overlapping labels leaking into tests |

### Further reading

- Gareth James, Daniela Witten, Trevor Hastie & Robert Tibshirani, *An Introduction to Statistical Learning* — regression, Ridge, Lasso and cross-validation with clear examples.
- Marcos López de Prado, *Advances in Financial Machine Learning* — purged and embargoed cross-validation for financial data (topic 31).

**Next:** topic 17 turns covariance matrices and estimates into portfolios with mean-variance optimisation, and shows why naive optimisers are unstable.
