# Statistical Arbitrage & Cointegration – Pairs Trading

## 1. Why this matters for a quant developer

A researcher on your desk walks over with a chart: two beverage stocks whose prices have moved together for five years. "When the gap gets wide, we sell the expensive one and buy the cheap one. Can you build it?" Two weeks later the pair is live, and on day three one of the companies announces an acquisition. The gap does not close. It keeps widening, and the strategy keeps adding to the losing trade because "the z-score is even better now".

That story is the whole topic in miniature. **Statistical arbitrage** (stat arb) is the family of strategies that bet on a *statistical* relationship between prices returning to normal, not on a risk-free price difference. The classic member is **pairs trading**. As the quant developer you write the scanner that tests thousands of pairs without fooling itself, compute hedge ratios and z-scores with no look-ahead, backtest with realistic costs, and add the guard rails (stops, lockouts, re-tests) that keep a broken pair from eating the book.

> **Not investment advice.** Everything here runs on simulated data and is taught as an engineering and statistics exercise. A backtest is not a promise, and trading real money needs risk limits.

## 2. The idea: trade the spread, not the direction

A pairs trade is **long** one asset and **short** another, sized so a move of the whole market roughly cancels. You bet not on direction but on the *difference* between two related prices — the **spread** — returning to its usual level.

Good candidates share an economic driver:

| Pair type | Example | Why they might move together |
|---|---|---|
| Same-sector stocks | Two large soft-drink makers | Same customers, costs and regulation |
| ETF vs ETF | SPY vs QQQ-style index funds | Overlapping holdings |
| Futures calendar | Front month vs next month | Same underlying, cost of carry |
| Crypto | BTC spot vs BTC perpetual | Funding mechanism pulls them together |

Stat arb in the wider sense scales this up: hundreds of pairs or baskets at once, or residuals from a factor model (topic 15). Pairs are the building block.

## 3. Correlation vs cointegration

This is the most common confusion in the topic, so let's settle it with a picture first.

- **Correlation** of returns says: *on the same day*, they tend to move in the same direction. It says nothing about where the two prices are after a year.
- **Cointegration** says: each price wanders like a random walk, but a particular **linear combination** of them stays stationary — it keeps coming back to a mean.

The classic analogy: a drunk walking a dog on a leash. Each path is random, but the leash bounds the distance between them — that distance is the stationary spread.

Let's see both cases on simulated data. Stock `Y` is built from stock `X` plus a mean-reverting spread; `A` and `B` are two unrelated random walks.

```python
import numpy as np
import pandas as pd
from statsmodels.tsa.stattools import coint

rng = np.random.default_rng(42)
n = 1000                                  # trading days

# Stock X: log price is a random walk (non-stationary)
log_x = np.log(100) + np.cumsum(rng.normal(0, 0.01, n))

# Spread: an OU / AR(1) process that keeps pulling back to 0
phi = 0.95                                # daily persistence
spread = np.zeros(n)
for t in range(1, n):
    spread[t] = phi * spread[t - 1] + rng.normal(0, 0.01)

# Stock Y = 0.2 + 1.5 * log X + stationary spread  -> cointegrated with X
log_y = 0.2 + 1.5 * log_x + spread

# Two independent random walks for comparison
log_a = np.log(50) + np.cumsum(rng.normal(0, 0.01, n))
log_b = np.log(80) + np.cumsum(rng.normal(0, 0.01, n))

px = pd.DataFrame({"X": np.exp(log_x), "Y": np.exp(log_y),
                   "A": np.exp(log_a), "B": np.exp(log_b)})
px.to_csv("prices.csv", index=False)
lp = np.log(px)
r = lp.diff().dropna()

print("corr of daily returns  X,Y:", round(r["X"].corr(r["Y"]), 3))
print("corr of daily returns  A,B:", round(r["A"].corr(r["B"]), 3))
print("corr of price levels   A,B:", round(px["A"].corr(px["B"]), 3))

for a, b in [("Y", "X"), ("B", "A")]:
    t_stat, p_value, crit = coint(lp[a], lp[b])
    print(f"Engle-Granger {a}~{b}: t={t_stat:.2f}  p={p_value:.4f}  5% crit={crit[1]:.2f}")
```

```text
corr of daily returns  X,Y: 0.817
corr of daily returns  A,B: 0.039
corr of price levels   A,B: 0.537
Engle-Granger Y~X: t=-5.53  p=0.0000  5% crit=-3.34
Engle-Granger B~A: t=-1.16  p=0.8686  5% crit=-3.34
```

Look at line three: two *independent* random walks show a price-level correlation of 0.54 — the **spurious correlation** of trending series. The Engle–Granger test (section 5) correctly says `A` and `B` are not tied together (p ≈ 0.87).

The reverse also happens: high return correlation with **no** cointegration. Build `Z` as `X` plus its own small random walk:

```python
rng = np.random.default_rng(7)
log_z = lp["X"] + np.cumsum(rng.normal(0, 0.004, len(lp)))
print("corr returns X,Z:", round(lp["X"].diff().corr(log_z.diff()), 3),
      " EG p (Z~X):", round(coint(log_z, lp["X"])[1], 3))
```

```text
corr returns X,Z: 0.934  EG p (Z~X): 0.334
```

Returns are 0.93 correlated, yet the gap drifts without limit — a pairs trade on `X`/`Z` waits for a reversion that never has to come.

| | Correlation (of returns) | Cointegration (of prices) |
|---|---|---|
| Question it answers | Do they move together today? | Does the gap come back over time? |
| Works on | Stationary returns | Non-stationary price levels |
| Needed for pairs trading? | Helpful, not sufficient | This is the property you trade |

> **Common misconception:** "A correlation of 0.95 means a great pair." Correlation of returns can be high while the spread drifts away for good, and correlation of price levels can be high for two series that have nothing to do with each other.

## 4. What cointegration means, precisely

Recall from topic 18: a series is **I(1)** ("integrated of order one") if it is non-stationary but its first difference is stationary. Log prices are roughly I(1); log returns are roughly I(0).

Two I(1) series `y` and `x` are **cointegrated** if there is a number `β` such that

```text
spread_t = y_t − β · x_t        is I(0), i.e. stationary
```

The vector `(1, −β)` is the **cointegrating vector**. In words: individually they wander, but the right weighted difference does not.

So you must **estimate β** (the hedge ratio), **test** that the spread is stationary, and measure how fast it returns — the **half-life**. Engle and Granger formalised this in 1987 (Granger's 2003 Nobel prize cites cointegration).

## 5. The Engle–Granger two-step test

The **Engle–Granger** method is the simplest test, and it is what `statsmodels.tsa.stattools.coint` runs.

```text
Step 1  Regress   log Y_t = α + β · log X_t + e_t        (OLS)
Step 2  Test the residual e_t for a unit root           (ADF-style test)
        H0: e_t has a unit root  -> NOT cointegrated
        Reject H0 (very negative statistic) -> cointegrated
```

The trap is in step 2. Because β was fitted to make the residual look as stationary as possible, ordinary ADF critical values are too lenient. Engle–Granger uses stricter critical values (from MacKinnon's tables). Let's do both steps by hand and compare.

```python
import numpy as np
import pandas as pd
import statsmodels.api as sm
from statsmodels.tsa.stattools import adfuller, coint

px = pd.read_csv("prices.csv")
lp = np.log(px)

# Step 1: OLS  log Y = alpha + beta * log X + residual
X = sm.add_constant(lp["X"])
ols = sm.OLS(lp["Y"], X).fit()
alpha, beta = ols.params
print(f"alpha={alpha:.4f}  beta={beta:.4f}  R2={ols.rsquared:.4f}")

# Step 2: unit-root test on the residual (the spread)
spread = lp["Y"] - alpha - beta * lp["X"]
adf_stat, adf_p, *_ = adfuller(spread, maxlag=1, autolag=None)
print(f"ADF on residual: stat={adf_stat:.2f}  naive ADF p={adf_p:.6f}")
t_stat, eg_p, crit = coint(lp["Y"], lp["X"], maxlag=1, autolag=None)
print(f"coint(): stat={t_stat:.2f}  EG p={eg_p:.6f}  crit 1/5/10% = {np.round(crit, 2)}")

# Half-life:  d(spread)_t = a + b * spread_{t-1} + e
ds = spread.diff().dropna()
lag = sm.add_constant(spread.shift(1).dropna())
b = sm.OLS(ds, lag).fit().params.iloc[1]
print(f"b={b:.4f}  half-life={-np.log(2) / b:.1f} days")
```

```text
alpha=-0.3759  beta=1.6254  R2=0.9767
ADF on residual: stat=-5.43  naive ADF p=0.000003
coint(): stat=-5.43  EG p=0.000025  crit 1/5/10% = [-3.91 -3.34 -3.05]
b=-0.0597  half-life=11.6 days
```

Same statistic (−5.43), but the Engle–Granger p-value is about 8× larger than the naive ADF one. Here both are tiny, so the conclusion holds. On a borderline pair (statistic around −3.0) the naive ADF table would say "stationary at 5%" (its 5% value is about −2.86) while the correct EG critical value of −3.34 says "not proven". Always use `coint()` or EG critical values for residuals.

Practical details:

- **Order matters.** Y-on-X and X-on-Y give different β and test results; many teams require both to pass, or use Johansen (section 10).
- **Log or raw prices?** Logs make β a ratio of percentage moves; raw prices make β "shares of X per share of Y". Be consistent between research and live.
- **The test needs data.** With 250 daily points and a slow spread it often fails to reject even for a truly cointegrated pair (low **power**).

> **Interview angle:** "You ran `adfuller` on the regression residual and got p = 0.03. Is the pair cointegrated at 5%?" The expected answer: not necessarily — residuals from a fitted regression need Engle–Granger (MacKinnon) critical values, which are stricter; rerun with `coint()`.

## 6. The hedge ratio

β tells you how much of X to hold against one unit of Y. In log terms, holding $1 of Y and $β of X short makes the position insensitive to the common driver.

### A small example by hand

Suppose `log Y` and `log X` over five days are:

| Day | log X | log Y |
|---|---|---|
| 1 | 4.60 | 7.10 |
| 2 | 4.62 | 7.13 |
| 3 | 4.61 | 7.12 |
| 4 | 4.64 | 7.16 |
| 5 | 4.63 | 7.14 |

Means: `x̄ = 4.62`, `ȳ = 7.13`. Deviations of x: −0.02, 0, −0.01, 0.02, 0.01. Deviations of y: −0.03, 0, −0.01, 0.03, 0.01.

```text
β = Σ(dx·dy) / Σ(dx²)
  = (0.0006 + 0 + 0.0001 + 0.0006 + 0.0001) / (0.0004 + 0 + 0.0001 + 0.0004 + 0.0001)
  = 0.0014 / 0.0010 = 1.4
α = ȳ − β·x̄ = 7.13 − 1.4 · 4.62 = 0.662
```

So for every $1,000 long in Y you short about $1,400 of X.

### β is an estimate, and it moves

The true β in our simulation is 1.5, but OLS returned **1.625** on 1,000 days and 1.562 on the first 500 (section 9): a persistent spread can correlate with X by chance in a finite sample. So:

- Re-estimate β on a **rolling window** and log every value — when β jumps, someone should look.
- Fitting β on the data you backtest on is look-ahead; fit on a **formation window**, trade the next one.
- Alternatives: **total least squares**, or a **Kalman filter** that lets β drift — Ernest Chan's *Algorithmic Trading* works through the Kalman approach for ETF pairs.

## 7. The spread, the z-score and the trading rule

Once you have α and β, the spread is a single stationary series. To make thresholds comparable across pairs you standardise it into a **z-score**:

```text
spread_t = log Y_t − α − β · log X_t
z_t      = (spread_t − mean) / std         mean and std from PAST data only
```

A classic rule set:

| Condition | Action | Meaning |
|---|---|---|
| `z > +2` and flat | **Short the spread**: sell Y, buy β·X | Y is rich relative to X |
| `z < −2` and flat | **Long the spread**: buy Y, sell β·X | Y is cheap relative to X |
| `|z| < 0.5` and in a position | Close both legs | Spread is back near normal |
| `|z| > 4` and in a position | Stop out, then lock out | The relationship may have broken |

### By hand

Formation-window statistics: α = 0.20, β = 1.5, mean spread 0, standard deviation 0.03. Today `log X = 4.70`, `log Y = 7.32`.

```text
spread = 7.32 − 0.20 − 1.5 · 4.70 = 7.32 − 0.20 − 7.05 = 0.07
z      = (0.07 − 0) / 0.03 = 2.33   -> above +2: short the spread
```

With $100,000 of gross budget split 1 : 1.5, you sell $40,000 of Y and buy $60,000 of X (40,000 · 1.5 = 60,000).

> **Try it yourself:** the next day `log X = 4.71` and `log Y = 7.29`. Compute the new z-score and decide whether to exit. (Spread = 7.29 − 0.20 − 7.065 = 0.025, z ≈ 0.83: still in the trade, because the exit is at |z| < 0.5.)

### The look-ahead trap

The most common pairs-backtest bug is computing `mean`, `std` and β over the **whole** sample and trading inside it — the z-score then "knows" the future. Fit on a formation window and trade the next one (section 9), or use rolling statistics shifted by one bar: `spread.rolling(60).mean().shift(1)`.

## 8. Half-life and the Ornstein–Uhlenbeck intuition

How fast does the spread come back? The standard model of a mean-reverting quantity is the **Ornstein–Uhlenbeck (OU) process**:

```text
dS = θ · (μ − S) dt + σ dW        μ = long-run mean, θ = speed of reversion, σ dW = shocks
half-life = ln(2) / θ              (the expected gap decays like e^(−θt))

Discrete version on daily data (an AR(1) regression):
ΔS_t = a + b · S_{t−1} + ε_t       b < 0 means mean reversion
half-life ≈ −ln(2) / b
```

### By hand

Our simulated spread uses `φ = 0.95`, so `b = φ − 1 = −0.05`.

```text
approximate half-life = 0.693 / 0.05      = 13.9 days
exact (discrete)      = −ln 2 / ln(0.95)  = 0.693 / 0.0513 = 13.5 days
```

Section 5 estimated `b = −0.0597` (11.6 days) — close, but noisy. Engineers use the half-life for:

| Use | Rule of thumb |
|---|---|
| Lookback for rolling mean/std | A few half-lives (e.g. 3–5×) |
| Time stop | Exit if still open after ~2–3 half-lives |
| Pair filter | Drop pairs whose half-life is longer than your holding horizon |

> **Common misconception:** "b = −0.05 closes 5% of the gap a day, so it is gone in 20 days." Reversion is geometric: 0.95²⁰ ≈ 0.36, so 36% of the gap is still expected after 20 days.

## 9. A complete backtest on simulated data

Now we put the pieces together: fit on the first 500 days, trade the next 500 with `entry = 2`, `exit = 0.5`, and charge 5 basis points per leg traded.

```python
import numpy as np
import pandas as pd
import statsmodels.api as sm

px = pd.read_csv("prices.csv")
lp = np.log(px)
form, trade = lp.iloc[:500], lp.iloc[500:]       # formation / trading split

# Fit hedge ratio and spread stats on the formation window ONLY
ols = sm.OLS(form["Y"], sm.add_constant(form["X"])).fit()
alpha, beta = ols.params
s_form = form["Y"] - alpha - beta * form["X"]
mu, sd = s_form.mean(), s_form.std()

spread = trade["Y"] - alpha - beta * trade["X"]
z = (spread - mu) / sd

# Position in the spread: +1 = long Y / short beta*X, -1 = the opposite
entry, exit_ = 2.0, 0.5
pos = np.zeros(len(z))
for t in range(1, len(z)):
    p = pos[t - 1]
    if p == 0:
        if z.iloc[t] > entry:
            p = -1
        elif z.iloc[t] < -entry:
            p = 1
    elif abs(z.iloc[t]) < exit_:
        p = 0
    pos[t] = p

# PnL: yesterday's position times today's spread change
d_spread = spread.diff().fillna(0).to_numpy()
gross = np.r_[0, pos[:-1]] * d_spread
cost_rate = 0.0005                                  # 5 bps per leg traded
turnover = np.abs(np.diff(np.r_[0, pos])) * (1 + abs(beta))
net = gross - turnover * cost_rate

def sharpe(x):
    return np.sqrt(252) * x.mean() / x.std()

print(f"beta={beta:.3f}  mu={mu:.4f}  sd={sd:.4f}")
print(f"round trips: {int((np.diff(np.r_[0, pos]) != 0).sum() / 2)}  "
      f"days in market: {(pos != 0).mean():.0%}")
print(f"gross PnL: {gross.sum():.4f}  costs: {(turnover * cost_rate).sum():.4f}  "
      f"net PnL: {net.sum():.4f}")
print(f"net Sharpe (annualised): {sharpe(net):.2f}")
```

```text
beta=1.562  mu=0.0000  sd=0.0297
round trips: 3  days in market: 23%
gross PnL: 0.1624  costs: 0.0077  net PnL: 0.1547
net Sharpe (annualised): 1.00
```

How to read it:

- PnL is in **log-return units per $1 of Y** (with $β of X against it): roughly +15% on Y notional over two simulated years.
- A Sharpe of 1.00 from **three** round trips is statistically almost nothing (topic 14); real desks run many pairs for breadth.
- Two details keep it honest: day t's PnL uses the position decided at the close of day t−1 (`pos[:-1]`), and costs are charged on **both** legs (`1 + |β|`) at every change.

## 10. Baskets and the Johansen test

Pairs are a special case. Sometimes three or more assets share fewer common trends than there are assets — for example three ETFs that all track variants of the same index. The **Johansen test** handles several series at once and answers: *how many* independent cointegrating vectors (the **cointegration rank**) exist?

For `n` series driven by `k` shared random-walk trends, there are `n − k` cointegrating vectors. The test runs a sequence of hypotheses "rank ≤ 0", "rank ≤ 1", … and stops at the first one it cannot reject.

```python
import numpy as np
from statsmodels.tsa.vector_ar.vecm import coint_johansen

rng = np.random.default_rng(42)
n = 1000
trend = np.cumsum(rng.normal(0, 0.01, n))        # one shared random walk


def ar1(phi=0.9, sd=0.01):
    s = np.zeros(n)
    for t in range(1, n):
        s[t] = phi * s[t - 1] + rng.normal(0, sd)
    return s


# Three stocks driven by ONE common trend -> 3 - 1 = 2 cointegrating vectors
data = np.column_stack([
    4.6 + 1.0 * trend + ar1(),
    4.0 + 0.8 * trend + ar1(),
    3.5 + 1.3 * trend + ar1(),
])
res = coint_johansen(data, det_order=0, k_ar_diff=1)
for r, (stat, cv) in enumerate(zip(res.lr1, res.cvt[:, 1])):
    verdict = "reject" if stat > cv else "cannot reject"
    print(f"H0: rank <= {r}: trace={stat:7.2f}  95% crit={cv:6.2f}  -> {verdict}")
w = res.evec[:, 0] / res.evec[0, 0]
print("first cointegrating vector (normalised):", np.round(w, 3))
```

```text
H0: rank <= 0: trace= 107.79  95% crit= 29.80  -> reject
H0: rank <= 1: trace=  42.85  95% crit= 15.49  -> reject
H0: rank <= 2: trace=   2.57  95% crit=  3.84  -> cannot reject
first cointegrating vector (normalised): [ 1.     3.033 -2.619]
```

The test finds rank 2, exactly `3 − 1`. Check the first vector by hand against the trend loadings (1.0, 0.8, 1.3): `1 + 3.033 · 0.8 − 2.619 · 1.3 = 1 + 2.426 − 3.405 ≈ 0.02` — the shared trend almost cancels, which is what makes the basket stationary.

Use Johansen for baskets (an ETF against its top holdings, related futures) or when the answer must not depend on which series is on the left. Its costs: sensitivity to the lag choice and `det_order`, and weights that can be awkward to trade (a tiny leg still pays a full spread).

## 11. What breaks pairs

### Regime change

Cointegration is a statement about the past. Mergers, a change in business mix, an index reclassification, a regulatory shock or a stablecoin de-peg can turn a stationary spread into a random walk overnight. Here is a simulated pair that mean-reverts for 500 days and then breaks:

```python
import numpy as np
from statsmodels.tsa.stattools import coint

rng = np.random.default_rng(42)
n = 1000
log_x = np.log(100) + np.cumsum(rng.normal(0, 0.01, n))
spread = np.zeros(n)
for t in range(1, n):
    # days 0-499: mean-reverting spread; from day 500 it becomes a random walk
    phi = 0.9 if t < 500 else 1.0
    spread[t] = phi * spread[t - 1] + rng.normal(0, 0.01)
log_y = 0.2 + 1.5 * log_x + spread

for start in range(0, 1000, 250):
    w = slice(start, start + 250)
    p = coint(log_y[w], log_x[w])[1]
    print(f"days {start:3d}-{start + 249:3d}: EG p-value = {p:.3f}")
```

```text
days   0-249: EG p-value = 0.000
days 250-499: EG p-value = 0.022
days 500-749: EG p-value = 0.143
days 750-999: EG p-value = 0.907
```

A model fitted on days 0–499 looks excellent; trading it on days 500–999 unprotected loses badly (exercise 5: about −0.79 in log units). So: re-test on a schedule and **suspend** failing pairs, use a z-score **stop-loss** with a **lockout**, add a half-life **time stop**, and watch corporate-action news for your names.

### Costs and the short leg

A round trip trades both legs twice: at 5 bps per leg and β = 1.5 that is `2 × (1 + 1.5) × 5 = 25 bps` of Y notional. Expected gain per trade is roughly `(entry z − exit z) × σ_spread`: ~450 bps on daily data with σ ≈ 3%, but only `1.5 × 20 = 30 bps` on minute data with σ ≈ 0.2% — barely above cost. The short leg also needs **borrow** (loan fees, recall risk) or, in crypto, pays/receives **funding** on a perpetual.

### Multiple testing

A 500-stock universe has `500 × 499 / 2 = 124,750` pairs. At 5% significance, **about 6,200 pass by luck alone** even if none is cointegrated. Defences: an economic reason for each pair, stricter thresholds or false-discovery-rate control, and out-of-sample confirmation (topics 14 and 35).

> **Common misconception:** "It passed at p = 0.01, so it will keep mean-reverting." The test describes the window you tested, not the next one.

## 12. Engineering a pairs pipeline

The production version:

```text
 adjusted closes (S3/Parquet) -> universe filter (liquidity, borrow, sector)
   -> pair scanner (EG both ways / Johansen, half-life, β stability; batch, topic 36)
   -> candidate list (versioned) -> signal engine (rolling β, shifted z, stop + lockout)
   -> risk (per-pair caps, sector, gross/net) -> execution (both legs, legging checks)
   -> monitoring (z, β drift, re-test p-values, PnL by pair)
```

Engineering details that bite:

| Problem | What goes wrong | Fix |
|---|---|---|
| Unadjusted prices | A 2-for-1 split looks like a 50% spread move | Use split/dividend-adjusted prices for research (topic 21) |
| Survivorship bias | Universe built from today's index members | Point-in-time constituents (topic 35) |
| **Legging risk** | One leg fills, the other doesn't — a naked position | Send both legs together, cap and hedge the unhedged residual fast |

> **Interview angle:** "Design a system that trades 200 pairs." Cover the scanner as a batch job, an event-driven signal engine shared with the backtest, per-symbol netting, legging risk, and monitoring that suspends a pair when its re-test fails.

## 13. Practice exercises

### Exercise 1 — Z-score by hand

Formation stats: α = 5.0, β = 1.5 (raw prices), spread mean 0, standard deviation 0.25. Today Y = 50.60, X = 30.00. Compute the spread and z-score and decide what to do with `entry = 2`.

**Answer:** spread = 50.60 − 5.0 − 1.5 · 30.00 = 50.60 − 50.00 = 0.60. z = 0.60 / 0.25 = 2.4 > 2, so **short the spread**: sell 1 unit of Y, buy 1.5 units of X (in shares, because β was fitted on raw prices).

### Exercise 2 — Half-life

A regression `ΔS_t = a + b·S_{t−1}` on an hourly spread gives `b = −0.10`. What is the half-life, approximately and exactly?

**Answer:** approximate = ln 2 / 0.10 = 0.693 / 0.10 ≈ **6.9 hours**. Exact = −ln 2 / ln(1 − 0.10) = 0.693 / 0.1054 ≈ **6.6 hours**. A time stop of 2–3 half-lives would be roughly 14–20 hours.

### Exercise 3 — Interpret a test

Over two years of daily data, `coint(log_y, log_x)` returns statistic −2.95 and p = 0.12. A colleague notes that `adfuller` on the residual gives p = 0.04 and wants to trade. What do you tell them?

**Answer:** the residual comes from a fitted regression, so the plain ADF p-value is too optimistic. The Engle–Granger p-value (0.12) is the right one: −2.95 is above the EG 5% critical value (about −3.34), so we **cannot reject "no cointegration"**. Gather more evidence (longer history, an economic reason, an out-of-sample check) or don't trade it.

### Exercise 4 — Spot the bug

```python
beta = sm.OLS(lp["Y"], sm.add_constant(lp["X"])).fit().params.iloc[1]
spread = lp["Y"] - beta * lp["X"]
z = (spread - spread.mean()) / spread.std()
signal = np.where(z > 2, -1, np.where(z < -2, 1, 0))
pnl = signal * spread.diff()
```

**Answer:** (1) β, mean and std use the **whole** sample — look-ahead; fit on a formation window or use shifted rolling stats. (2) Today's signal is multiplied by today's spread change; it must be yesterday's: `pd.Series(signal, index=spread.index).shift(1) * spread.diff()`. (3) No exit band (it goes flat as soon as |z| < 2) and no costs.

### Exercise 5 — Stop-loss on a broken pair

Take the regime-break simulation from section 11: fit on days 0–499, trade days 500–999. Compare no stop, a stop at |z| > 4, and a stop at |z| > 4 with a **lockout** (stay flat until |z| < 0.5). Predict the ranking before you run it.

```python
import statsmodels.api as sm

# continues the section 11 script: log_x and log_y are already defined
f = slice(0, 500)                       # fit where the pair still looks great
alpha, beta = sm.OLS(log_y[f], sm.add_constant(log_x[f])).fit().params
s_fit = log_y[f] - alpha - beta * log_x[f]
s = log_y[500:] - alpha - beta * log_x[500:]   # trade after the break
z = (s - s_fit.mean()) / s_fit.std()


def run(stop_z=np.inf, lockout=False):
    pos, locked = np.zeros(len(z)), False
    for t in range(1, len(z)):
        p = pos[t - 1]
        if locked and abs(z[t]) < 0.5:
            locked = False
        if p == 0 and not locked:
            p = -1 if z[t] > 2 else (1 if z[t] < -2 else 0)
        elif p != 0 and abs(z[t]) > stop_z:
            p, locked = 0, lockout
        elif p != 0 and abs(z[t]) < 0.5:
            p = 0
        pos[t] = p
    pnl = np.r_[0, pos[:-1]] * np.diff(np.r_[s[0], s])
    cost = np.abs(np.diff(np.r_[0, pos])) * (1 + beta) * 0.0005
    return (pnl - cost).sum()


print(f"no stop:                {run():+.4f}")
print(f"stop at |z|>4:          {run(4):+.4f}")
print(f"stop at |z|>4 + lockout: {run(4, lockout=True):+.4f}")
```

```text
no stop:                -0.7901
stop at |z|>4:          -1.2126
stop at |z|>4 + lockout: -0.0584
```

Why is the plain stop *worse* than no stop at all?

**Answer:** after stopping out at |z| > 4 the position is flat, and on the very next bar |z| is still above 2, so the rule **re-enters immediately** — stop, re-enter, stop again, paying costs and fresh losses every time. The lockout breaks that loop and the loss shrinks from −0.79 to −0.06 (log units per $1 of Y). A real system would also suspend the pair as soon as the scheduled re-test fails.

### Exercise 6 — Multiple testing (interview)

You scan 300 stocks for cointegrated pairs at the 5% level and find 2,300 "significant" pairs. Is that impressive?

**Answer:** 300 × 299 / 2 = **44,850** pairs; with no real cointegration you expect 0.05 × 44,850 ≈ **2,240** false positives. 2,300 is what luck alone produces — filter by economic link, tighten thresholds and confirm out of sample.

## 14. Summary

- **Pairs trading** bets that the spread between related assets returns to normal — market-neutral, not risk-free.
- **Correlation ≠ cointegration.** Returns can be highly correlated while the price gap drifts forever; price levels of unrelated random walks can look correlated.
- **Engle–Granger**: regress for β, test the residual with EG critical values (`coint`).
- **β** is a moving estimate; **z-scores** use past data only, and positions apply from the next bar.
- **Half-life** = ln 2 / θ (OU) ≈ −ln 2 / b from an AR(1) regression; it sets lookbacks and time stops.
- **Johansen** handles baskets and gives the number of cointegrating vectors.
- Pairs break: re-test, stop with lockout, time stops; count costs on both legs plus borrow/funding.

### Key terms

| Term | Plain meaning |
|---|---|
| Statistical arbitrage | Betting that a statistical price relationship reverts |
| Pairs trading | Long one asset, short a related one, trading their spread |
| Cointegration | Non-stationary series whose weighted difference is stationary |
| Hedge ratio (β) | How much of X to hold against one unit of Y |
| Spread | `log Y − α − β · log X`, the quantity you trade |
| Z-score | Spread distance from its mean in standard deviations |
| Engle–Granger test | Regression + unit-root test on the residual, with stricter critical values |
| Johansen test | Multi-series test giving the number of cointegrating vectors |
| Half-life | Time for the expected gap to shrink by half |
| Ornstein–Uhlenbeck process | Continuous-time model of a mean-reverting quantity |
| Legging risk | One leg filled, the other not — an unhedged position |

### Further reading

- Ernest Chan, *Algorithmic Trading: Winning Strategies and Their Rationale* — the mean-reversion chapters (cointegration, half-life, Kalman hedge ratios).
- The `statsmodels` documentation for `coint` and `coint_johansen`.

Next: topic 30 moves from trading spreads between two assets to *quoting* the spread on one asset — market making and the Avellaneda–Stoikov model.
