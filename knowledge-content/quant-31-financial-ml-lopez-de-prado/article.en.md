# Financial Machine Learning – Ideas from López de Prado

## 1. Why this matters for a quant developer

A researcher shows you a gradient-boosting model that predicts the next 20-bar direction of an ETF with 68% cross-validated accuracy. Two months after it goes live, its hit rate is a coin flip. Nobody changed the code. What went wrong is almost certainly in the *pipeline*: how bars were built, how labels were defined, how folds were split and how many variants were tried before this one.

Marcos López de Prado's *Advances in Financial Machine Learning* (Wiley, 2018) catalogues exactly those pipeline mistakes and the tools to fix them. Most fixes are **engineering** — a bar builder, a labeller, a CV splitter, a trial log — so they land on the quant developer's desk. Each idea below comes with a small demo on simulated data; the code is written for this course, not copied from the book.

> **Not investment advice.** These are statistics and engineering exercises on simulated data. A backtest is not a promise, and trading real money needs risk limits.

## 2. Why financial data breaks standard ML

Textbook ML assumes samples are **IID** (independent and identically distributed), there is plenty of data and the signal is strong. Markets violate all three.

| Textbook assumption | Financial reality | Consequence |
|---|---|---|
| Independent samples | Labels from overlapping future windows share returns | CV leaks; far fewer effective samples |
| Identically distributed | Regimes change (volatility, liquidity, policy) | A model fit on one regime fails in the next |
| Strong signal | Signal-to-noise is tiny; much of what you fit is noise | Easy to overfit, hard to detect |
| Experiments are free | Every backtest is another draw from one history | The best of many trials looks great by luck |

Each tool below targets one of these rows.

## 3. Alternative bars: sampling by activity

**Time bars** (one bar per minute or day) treat a quiet lunchtime minute and the minute after a central-bank announcement as equals, so their returns mix calm and wild periods and show **fat tails**. The alternative is to sample when *activity* reaches a threshold:

| Bar type | A new bar closes when… | Notes |
|---|---|---|
| **Tick bars** | N trades have happened | Sensitive to order splitting |
| **Volume bars** | N units have traded | Ignores price level |
| **Dollar bars** | N dollars of value have traded | Robust to price changes and splits |
| Imbalance / run bars | Order-flow imbalance exceeds an expectation | Advanced |

Let's test the claim on simulated trades where activity comes in hour-long busy regimes, and every trade moves the price a little:

```python
import numpy as np
import pandas as pd
from scipy import stats

rng = np.random.default_rng(42)

# 20 days x 390 minutes of simulated trades. Activity comes in regimes that last
# about an hour: busy minutes have 20x more trades, and every trade moves the price.
minutes = 20 * 390
busy = np.zeros(minutes, dtype=bool)
for m in range(1, minutes):
    switch = rng.random() < (1 / 60 if busy[m - 1] else 1 / 240)
    busy[m] = busy[m - 1] != switch
n_trades = rng.poisson(np.where(busy, 200, 10))          # trades per minute
n = n_trades.sum()
minute = np.repeat(np.arange(minutes), n_trades)
price = 100 * np.exp(np.cumsum(rng.normal(0, 0.0004, n)))  # each trade moves price
qty = rng.integers(1, 50, n)
df = pd.DataFrame({"minute": minute, "price": price, "dollar": price * qty})
print(f"trades: {n:,}  busy minutes: {busy.mean():.0%}")

# Time bars: last price every 15 minutes
time_close = df.groupby(df["minute"] // 15)["price"].last()

# Dollar bars: close a bar whenever cumulative traded value crosses a threshold
threshold = df["dollar"].sum() / len(time_close)          # same bar count on average
bar_id = (df["dollar"].cumsum() // threshold).astype(int)
dollar_close = df.groupby(bar_id)["price"].last()

for name, close in [("time bars", time_close), ("dollar bars", dollar_close)]:
    r = np.log(close).diff().dropna()
    print(f"{name:<12} n={len(r):4d}  excess kurtosis={stats.kurtosis(r):5.2f}  "
          f"Jarque-Bera={stats.jarque_bera(r).statistic:8.1f}")
```

```text
trades: 443,250  busy minutes: 25%
time bars    n= 519  excess kurtosis= 5.48  Jarque-Bera=   650.0
dollar bars  n= 519  excess kurtosis= 0.28  Jarque-Bera=     1.8
```

Same number of bars, very different shapes: the 15-minute bars have excess kurtosis 5.5 (normal = 0) because a busy quarter-hour holds 20× more price-moving trades than a quiet one. Dollar bars each hold about the same amount of trading, so their returns are close to normal.

> **Common misconception:** "Dollar bars make the data normal." They make it *closer* to IID by sampling at a more even pace of information. Real data still jumps, and the threshold (often set for a target number of bars per day) matters.

## 4. Labelling: fixed horizon vs the triple barrier

To train a classifier you need labels. The usual shortcut is the **fixed-horizon** label `y = sign(return over the next h bars)`. It ignores the **path** (a trade stopped out at −5% before recovering to +1% gets +1) and, with a fixed dead zone, ignores **volatility** (1% is huge on a quiet day, nothing on a wild one).

The **triple-barrier method** labels each event by which of three barriers the price touches first:

```text
 upper: entry · (1 + pt · σ)  ─────────────────────────  touched first -> +1
 entry *~~/\~~/\/\~~~>                                  |
 lower: entry · (1 − sl · σ)  ─────────────────────────  touched first -> −1
                                     vertical: t0 + h bars ┘ touched first -> 0
```

Upper = profit-take (`pt · σ`), lower = stop-loss (`sl · σ`), vertical = maximum holding time (label 0 here; the book also discusses using the return's sign). Barriers scale with current volatility σ, and the label matches how a real trade with a stop and a take-profit would end.

### By hand

Prices 100, 101, 99.5, 102.5 … with σ = 1% and `pt = sl = 2`: the barriers for an entry at 100 are 102 and 98. Bar 1 is +1%, bar 2 is −0.5%, bar 3 is +2.5% ≥ +2% → the upper barrier is hit first: **label +1, t1 = bar 3**.

## 5. The triple barrier in code

```python
import numpy as np
import pandas as pd


def triple_barrier(close, events, vol, pt=2.0, sl=2.0, horizon=10):
    """For each event time t0: upper barrier close*(1+pt*vol), lower close*(1-sl*vol),
    vertical barrier `horizon` bars later. Returns end time t1, return and label."""
    out = []
    px = close.to_numpy()
    for t0 in events:
        i0 = close.index.get_loc(t0)
        i_end = min(i0 + horizon, len(px) - 1)
        path = px[i0:i_end + 1] / px[i0] - 1                 # returns from t0
        up, dn = pt * vol[t0], -sl * vol[t0]
        hit_up = np.argmax(path >= up) if (path >= up).any() else None
        hit_dn = np.argmax(path <= dn) if (path <= dn).any() else None
        first = min(h for h in (hit_up, hit_dn, i_end - i0) if h is not None)
        if first == hit_up:
            label = 1
        elif first == hit_dn:
            label = -1
        else:
            label = 0                                        # vertical barrier
        out.append((t0, close.index[i0 + first], path[first], label))
    return pd.DataFrame(out, columns=["t0", "t1", "ret", "label"]).set_index("t0")


if __name__ == "__main__":
    close = pd.Series([100, 101, 99.5, 102.5, 103, 101, 98, 97, 99, 100.5])
    vol = pd.Series(0.01, index=close.index)                 # 1% per-bar volatility
    print(triple_barrier(close, events=[0, 4], vol=vol, horizon=4))
```

```text
    t1       ret  label
t0                     
0    3  0.025000      1
4    6 -0.048544     -1
```

The second event, entered at 103, shows why path matters: bar 5 is at −1.94%, just inside the 2% stop; bar 6 crashes through it to −4.85%. The label is −1 with end time `t1 = 6`. That **end time** is as important as the label — sections 7 and 8 use it.

Engineering notes: σ must use **data up to t0 only** (e.g. an EWM std of past returns); events are usually filtered (a CUSUM filter in the book, or "every 5th bar"); and in production the labeller is a batch job writing `(t0, t1, ret, label)` to Parquet — one table that feeds training, sample weights and CV splits.

## 6. Meta-labelling

Often you already have a **primary model** that decides the *side* (long or short): a moving-average crossover, a researcher's rule, a fundamental view. **Meta-labelling** trains a *second* model that answers a narrower question: **"will this particular bet from the primary model pay off?"** Its output — a probability — is used to skip bad bets or to size good ones.


The secondary model does not learn direction (hard); it learns *when the primary model works* (easier), raising **precision** at the cost of fewer trades. Below, a trend-following primary model only works in a calm regime, and volatility is the feature that reveals the regime. Save the function from section 5 as `tb.py`, then:

```python
import numpy as np
import pandas as pd
import statsmodels.api as sm
from tb import triple_barrier

rng = np.random.default_rng(42)
n = 4000
# Two regimes that last ~100 bars: calm (trend-following works) and wild (pure noise)
wild = np.zeros(n, dtype=bool)
for t in range(1, n):
    wild[t] = wild[t - 1] != (rng.random() < 0.01)
r, drift = np.zeros(n), 0.0
for t in range(1, n):
    drift = 0.97 * drift + rng.normal(0, 0.0008)          # a slowly changing trend
    if wild[t]:
        r[t] = rng.normal(0, 0.015)                       # wild regime: noise only
    else:
        r[t] = drift + rng.normal(0, 0.005)               # calm regime: trend shows
close = pd.Series(100 * np.exp(np.cumsum(r)))
vol = close.pct_change().ewm(span=50).std()

# Primary model: trade in the direction of the last 5-bar move, every 5th bar
events = close.index[60:-10:5]
side = np.sign(close.diff(5))[events]
bars = triple_barrier(close, events, vol, pt=2, sl=2, horizon=10)
pnl = side * bars["ret"]                                  # return of following the side
meta = (pnl > 0).astype(int)                              # 1 = the primary bet paid off

# Secondary model: P(primary is right | current volatility), fit on the first half
feat = np.log(vol[events])
half = len(events) // 2
X = sm.add_constant(feat)
logit = sm.Logit(meta.iloc[:half], X.iloc[:half]).fit(disp=0)
p = logit.predict(X.iloc[half:])
take = p > 0.5

test_pnl, test_meta = pnl.iloc[half:], meta.iloc[half:]
print(f"test bets: {len(test_pnl)}")
print(f"primary only   : hit rate {test_meta.mean():.1%}  mean ret/bet {test_pnl.mean():+.4f}")
print(f"primary + meta : hit rate {test_meta[take].mean():.1%}  mean ret/bet "
      f"{test_pnl[take].mean():+.4f}  bets taken {take.sum()}")
```

```text
test bets: 393
primary only   : hit rate 56.7%  mean ret/bet +0.0020
primary + meta : hit rate 68.3%  mean ret/bet +0.0060  bets taken 142
```

Out of sample, the secondary model keeps 142 of 393 bets, lifting the hit rate from 56.7% to 68.3% and tripling the average return per bet. It was fit on the first half only — fitting on all events would leak.

> **Interview angle:** "What is meta-labelling and why would you use it?" A primary model sets the side; a secondary classifier predicts whether each primary bet will hit its profit-taking barrier; its probability filters or sizes positions. It lets you separate direction from bet sizing, and lets a simple, interpretable primary rule benefit from ML without letting ML choose the direction.

## 7. Overlapping labels and sample uniqueness

A label built from the next 20 bars at time t shares 19 of those bars with the label at t+1. The samples are **not independent**: a model trained on both is seeing the same information twice, and a test sample whose label window overlaps a training sample's window is not a fair test.

López de Prado measures this with **concurrency** and **uniqueness**:

- **Concurrency** `c_t` = how many labels are "alive" (their `[t0, t1]` window covers bar t).
- A label's **uniqueness** at bar t is `1 / c_t`; its **average uniqueness** is the mean over its life.

```python
import numpy as np

# Three labels on bars 0..5, each with a start t0 and an end t1 (inclusive)
t0 = np.array([0, 1, 4])
t1 = np.array([2, 3, 5])
n_bars = 6

concurrency = np.zeros(n_bars)
for a, b in zip(t0, t1):
    concurrency[a:b + 1] += 1                 # how many labels are "alive" at each bar
print("concurrency per bar:", concurrency)

for i, (a, b) in enumerate(zip(t0, t1), 1):
    u = (1 / concurrency[a:b + 1]).mean()     # average uniqueness over the label's life
    print(f"label {i}: bars {a}-{b}  average uniqueness = {u:.3f}")
```

```text
concurrency per bar: [1. 2. 2. 1. 1. 1.]
label 1: bars 0-2  average uniqueness = 0.667
label 2: bars 1-3  average uniqueness = 0.667
label 3: bars 4-5  average uniqueness = 1.000
```

Labels 1 and 2 share bars 1–2, so each is only two-thirds "its own"; label 3 overlaps nothing. Uses: **sample weights** (so 20 overlapping samples don't count as 20 independent pieces of evidence), a rough **effective sample size** (the sum of uniqueness), and the **sequential bootstrap** for bagging, which favours draws that overlap least with those already drawn.

## 8. Purged and embargoed k-fold cross-validation

Plain k-fold **shuffles** samples into folds. With overlapping labels, a test sample's neighbours — which share most of its future returns — end up in the training set, and any model that can recognise "neighbours" scores well without having learned anything real.

The fix has two parts:

- **Purging**: remove from the training set every sample whose label window `[t0, t1]` overlaps any test label window.
- **Embargo**: also drop a few samples *right after* the test block, because features such as moving averages carry test-period information into the next bars.

```text
 time ──────────────────────────────────────────────────────────────>
 [ train ............ ][purge][====== test fold ======][purge][embargo][ train ...... ]
```

The demo below makes the leak visible. The features are two slowly drifting random series with **no** predictive power; the label is the sign of the next 20 returns; the model is a 1-nearest-neighbour classifier, which recognises "nearby" samples perfectly.

```python
import numpy as np

rng = np.random.default_rng(42)
n, h = 2000, 20                                   # samples, label horizon in bars

# Features: two slowly drifting series with NO predictive power
x = np.cumsum(rng.normal(0, 1, (n + h, 2)), axis=0)[:n]
# Label: sign of the NEXT h returns -> labels of neighbouring samples overlap
r = rng.normal(0, 1, n + h)
y = np.sign(np.array([r[i + 1:i + 1 + h].sum() for i in range(n)]))


def one_nn_accuracy(train, test):
    d = ((x[test, None, :] - x[None, train, :]) ** 2).sum(axis=2)
    pred = y[train][d.argmin(axis=1)]             # label of the nearest training point
    return (pred == y[test]).mean()


def cv(kind, k=5, embargo=20):
    idx = np.arange(n)
    if kind == "shuffled":
        folds = np.array_split(rng.permutation(idx), k)
    else:
        folds = np.array_split(idx, k)            # contiguous blocks in time
    scores = []
    for test in folds:
        train = np.setdiff1d(idx, test)
        if kind == "purged":
            a, b = test.min(), test.max()
            # purge: drop training labels whose window [j, j+h] overlaps [a, b+h]
            overlap = (train + h >= a) & (train <= b + h)
            # embargo: also drop the next `embargo` samples after the test block
            after = (train > b + h) & (train <= b + h + embargo)
            train = train[~overlap & ~after]
        scores.append(one_nn_accuracy(train, test))
    return np.mean(scores)


for kind in ["shuffled", "contiguous", "purged"]:
    print(f"{kind:<11} k-fold accuracy: {cv(kind):.1%}")
```

```text
shuffled    k-fold accuracy: 68.5%
contiguous  k-fold accuracy: 50.6%
purged      k-fold accuracy: 46.8%
```

The truth is 50%: nothing is predictable. Shuffled k-fold reports **68.5%** — pure leakage from overlapping labels plus autocorrelated features. Contiguous folds already remove most of it; purging and embargo remove the rest. The purged result lands below 50% by chance: with 20-bar overlapping labels, 2,000 test predictions contain only about 100 independent outcomes, so ±5% noise is normal — section 7's point again.

> **Try it yourself:** set `h = 1` (labels no longer overlap) and rerun. On one run the three scores became 47.6%, 50.8% and 51.3% — the shuffled "skill" disappears, proving it came from overlap, not from the features.

The book extends this to **combinatorial purged CV (CPCV)**: test on every combination of k of N time groups and stitch the pieces into many backtest paths — a distribution of performance rather than one number.

> **Common misconception:** "Using `TimeSeriesSplit` solves leakage." Walk-forward splits fix ordering, but if labels look 20 bars ahead, the last 20 training samples still overlap the first test labels. You still need to purge (and usually embargo) at every boundary.

## 9. Feature importance: MDI, MDA, SFI

Before trusting a model, ask which features it actually uses. The book contrasts three methods:

| Method | How it works | Strengths | Weaknesses |
|---|---|---|---|
| **MDI** (mean decrease impurity) | Trees: impurity reduction from splits on each feature, in-sample | Fast, free with random forests | In-sample; can't tell signal from fitted noise |
| **MDA** (mean decrease accuracy) | Score out of sample, then **permute** one feature and measure the drop | Any model and metric, out of sample | Slow; correlated features hide each other |
| **SFI** (single feature importance) | Out-of-sample score of a model on each feature alone | No substitution effects | Misses interactions |

Two rules: use **purged CV** inside MDA/SFI, or the importances inherit section 8's leak; and beware **substitution effects** — if two features carry the same information, permuting one barely hurts, so both look unimportant (cluster or orthogonalise correlated features first). The philosophy: use importance to find *why* something works, then backtest the explanation — not the other way round.

## 10. Fractional differentiation

Price levels are non-stationary; integer differencing into returns (`d = 1`) makes them stationary but throws away **memory** of where the level is.

**Fractional differentiation** applies `(1 − B)^d` with a non-integer `d` between 0 and 1 (B is the backshift operator, `B·x_t = x_{t−1}`). Expanding it gives weights:

```text
w_0 = 1,    w_k = −w_{k−1} · (d − k + 1) / k
y_t = Σ_k w_k · x_{t−k}
d = 0.5: 1, −0.5, −0.125, −0.0625, −0.0391, …   (slowly decaying: long memory)
d = 1:   1, −1, 0, 0, …                        (plain first difference)
```

The **fixed-width window (FFD)** variant drops weights below a threshold so every output uses the same number of past values. Goal: the **smallest d** that passes a stationarity test, keeping the most memory.

```python
import numpy as np
from statsmodels.tsa.stattools import adfuller


def ffd_weights(d, threshold=1e-4):
    """Weights of (1 - B)^d, cut off once they become smaller than `threshold`."""
    w = [1.0]
    k = 1
    while True:
        w_k = -w[-1] * (d - k + 1) / k
        if abs(w_k) < threshold:
            break
        w.append(w_k)
        k += 1
    return np.array(w)


def frac_diff(x, d, threshold=1e-4):
    w = ffd_weights(d, threshold)
    # y_t = sum_k w_k * x_{t-k}, using a fixed window of len(w) past values
    return np.convolve(x, w, mode="valid"), len(w)


print("first weights for d=0.5:", np.round(ffd_weights(0.5)[:5], 4))

# A log-price with a slowly mean-reverting component on top of a random walk
rng = np.random.default_rng(42)
n = 3000
rw = np.cumsum(rng.normal(0, 0.01, n))
ou = np.zeros(n)
for t in range(1, n):
    ou[t] = 0.995 * ou[t - 1] + rng.normal(0, 0.01)
log_p = np.log(100) + rw + ou

for d in [0.0, 0.2, 0.4, 0.6, 0.8, 1.0]:
    y, width = frac_diff(log_p, d)
    corr = np.corrcoef(y, log_p[width - 1:])[0, 1]
    p = adfuller(y, maxlag=1, autolag=None)[1]
    print(f"d={d:.1f}  window={width:4d}  ADF p={p:.3f}  corr with log price={corr:.3f}")
```

```text
first weights for d=0.5: [ 1.     -0.5    -0.125  -0.0625 -0.0391]
d=0.0  window=   1  ADF p=0.576  corr with log price=1.000
d=0.2  window= 497  ADF p=0.014  corr with log price=0.946
d=0.4  window= 282  ADF p=0.000  corr with log price=0.787
d=0.6  window= 140  ADF p=0.000  corr with log price=0.511
d=0.8  window=  64  ADF p=0.000  corr with log price=0.229
d=1.0  window=   2  ADF p=0.000  corr with log price=0.009
```

Here `d = 0.2` already passes ADF at 5% with 0.95 correlation to the log price, while `d = 1` (returns) keeps essentially none. Small d needs a long window (497 values), so you lose the first bars; and ADF is a yardstick, not proof — check stability across periods.

## 11. Backtest overfitting and the deflated Sharpe ratio

Every variant you try is another draw from the same history; report only the best and you report the **maximum of many noisy numbers**, biased upward. This is **backtest overfitting**.

The **deflated Sharpe ratio** (Bailey & López de Prado, 2014) corrects for it in two steps:

1. Estimate the Sharpe ratio you would expect from the **best of N skill-less trials**, given the variance of Sharpe ratios across those trials:

```text
SR_0 = sqrt(V[SR_n]) · ( (1 − γ_e) · Φ⁻¹(1 − 1/N) + γ_e · Φ⁻¹(1 − 1/(N·e)) )
γ_e ≈ 0.5772 (Euler–Mascheroni constant),  Φ⁻¹ = inverse standard normal CDF
```

2. Compute the **probabilistic Sharpe ratio** of your best strategy against `SR_0` instead of against 0. It accounts for sample length T, skewness γ₃ and kurtosis γ₄ of returns (SR here is per period, not annualised):

```text
PSR(SR*) = Φ( (SR − SR*) · sqrt(T − 1) / sqrt(1 − γ₃·SR + (γ₄ − 1)/4 · SR²) )
DSR = PSR(SR_0)
```

```python
import numpy as np
from scipy import stats

rng = np.random.default_rng(42)
n_trials, T = 100, 1000                       # 100 strategy variants, 1000 daily returns
# Every variant is pure noise: true Sharpe = 0
rets = rng.normal(0, 0.01, (n_trials, T))
sr = rets.mean(axis=1) / rets.std(axis=1, ddof=1)        # per-day Sharpe ratios
best = sr.argmax()
sr_best = sr[best]
print(f"best of {n_trials}: daily SR={sr_best:.4f}  annualised={sr_best * np.sqrt(252):.2f}")

# Expected maximum Sharpe among N trials with zero true skill (Bailey & Lopez de Prado)
euler = 0.5772156649
sr_var = sr.var(ddof=1)
sr0 = np.sqrt(sr_var) * ((1 - euler) * stats.norm.ppf(1 - 1 / n_trials)
                         + euler * stats.norm.ppf(1 - 1 / (n_trials * np.e)))
print(f"expected max SR from luck alone: daily={sr0:.4f}  annualised={sr0 * np.sqrt(252):.2f}")


def psr(sr_hat, sr_ref, T, skew, kurt):
    """Probabilistic Sharpe ratio: P(true SR > sr_ref) given T observations."""
    z = (sr_hat - sr_ref) * np.sqrt(T - 1) / np.sqrt(
        1 - skew * sr_hat + (kurt - 1) / 4 * sr_hat**2)
    return stats.norm.cdf(z)


x = rets[best]
skew, kurt = stats.skew(x), stats.kurtosis(x, fisher=False)   # kurt = 3 for normal
print(f"PSR vs 0 (ignores the 100 trials): {psr(sr_best, 0.0, T, skew, kurt):.3f}")
print(f"Deflated SR (benchmark = expected max): {psr(sr_best, sr0, T, skew, kurt):.3f}")
```

```text
best of 100: daily SR=0.1014  annualised=1.61
expected max SR from luck alone: daily=0.0862  annualised=1.37
PSR vs 0 (ignores the 100 trials): 0.999
Deflated SR (benchmark = expected max): 0.683
```

All 100 variants are noise, yet the best shows an annualised Sharpe of 1.61 — 99.9% "significant" against zero. Against the expected best of 100 lucky trials (1.37), the deflated Sharpe ratio is 0.68, well below the usual 0.95 bar. The engineering lesson: **log every trial** (config, data range, result) so N is known, not forgotten.

> **Interview angle:** "Your colleague tried 200 parameter combinations and the best has Sharpe 2. Do you trust it?" Ask how many trials, how correlated they were, the sample length and the return distribution; deflate the Sharpe for the number of trials; confirm on data that was never touched.

## 12. Practice exercises

### Exercise 1 — Triple barrier by hand

Entry at 50 with σ = 2% and `pt = sl = 1.5`, vertical barrier after 5 bars. The next closes are 50.4, 49.6, 48.9, 48.3, 49.0. What is the label, the end bar and the return?

**Answer:** barriers are 50 · 1.03 = 51.5 and 50 · 0.97 = 48.5. Returns: +0.8%, −0.8%, −2.2%, **−3.4%** (48.3 ≤ 48.5). Label **−1**, end at bar 4, return −3.4%. Running `triple_barrier` on this path prints `t1 = 4, ret = -0.034, label = -1`.

### Exercise 2 — Uniqueness by hand

Three labels on bars 0–5 span `[0, 3]`, `[2, 5]` and `[2, 3]`. Compute the concurrency per bar and each label's average uniqueness.

**Answer:** concurrency = `[1, 1, 3, 3, 1, 1]`. Label 1: (1 + 1 + ⅓ + ⅓) / 4 = **0.667**. Label 2: (⅓ + ⅓ + 1 + 1) / 4 = **0.667**. Label 3: (⅓ + ⅓) / 2 = **0.333** — it lives entirely inside the crowded bars, so it should get the lowest weight. The uniqueness code from section 7 confirms `[0.667, 0.667, 0.333]`.

### Exercise 3 — Which samples get purged?

2,000 samples, labels look `h = 20` bars ahead, embargo 20. The test fold is samples 400–599. Which training samples are removed?

**Answer:** purge every `j` with `j + 20 ≥ 400` and `j ≤ 599 + 20`, i.e. **380–399** (their labels reach into the test block) and **600–619** (their windows overlap the test labels' windows). Embargo then drops **620–639**. Training keeps 0–379 and 640–1999.

### Exercise 4 — FFD weights

Compute the first four weights for `d = 0.4`.

**Answer:** `w_0 = 1`, `w_1 = −1 · (0.4 − 0) / 1 = −0.4`, `w_2 = 0.4 · (0.4 − 1) / 2 = −0.12`, `w_3 = 0.12 · (0.4 − 2) / 3 = −0.064`. `ffd_weights(0.4)[:4]` prints `[1, -0.4, -0.12, -0.064]`.

### Exercise 5 — How good must the best trial be?

You tried N = 50 variants; the standard deviation of their daily Sharpe ratios is 0.03. What daily Sharpe would the best one reach by luck alone?

**Answer:** `SR_0 = 0.03 · (0.4228 · Φ⁻¹(0.98) + 0.5772 · Φ⁻¹(1 − 1/(50e)))`. Running the formula gives **0.068 per day ≈ 1.08 annualised** (× √252). A best variant with an annualised Sharpe of 1.1 is no better than luck.

### Exercise 6 — Spot the leak

```python
vol = close.pct_change().rolling(50, center=True).std()
bars = triple_barrier(close, events, vol)
```

**Answer:** `center=True` uses 25 bars *after* each point, so barrier widths (and any feature built from `vol`) know future volatility. Use a trailing window — `rolling(50).std()` or `ewm(span=50).std()` — and, if the value at t must be known before acting at t, `.shift(1)`.

## 13. Summary

- **Dollar (or volume) bars** sample by activity; their returns are closer to normal than time bars'.
- The **triple-barrier method** labels by the first of profit-take, stop-loss or time limit, with barriers scaled by volatility, and records each label's end time.
- **Meta-labelling** keeps the side from a primary model and learns *when* to bet, improving precision.
- **Uniqueness** quantifies label overlap; use it for sample weights and sequential bootstrap.
- **Purged and embargoed CV** removes training samples whose labels overlap the test set; shuffled k-fold can show 68% accuracy on pure noise.
- **MDA/SFI** with purged CV beat in-sample MDI.
- **Fractional differentiation** finds the smallest d that makes a series stationary while keeping memory.
- The **deflated Sharpe ratio** compares your best result with the best you would expect from N lucky trials — so log every trial.

### Key terms

| Term | Plain meaning |
|---|---|
| Dollar bars | Bars that close after a fixed amount of traded value |
| Triple-barrier method | Label by first touch of profit-take, stop-loss or time limit |
| Meta-labelling | A second model that predicts whether a primary model's bet will pay off |
| Concurrency | Number of labels whose windows cover a given bar |
| Average uniqueness | How much of a label's window it has to itself |
| Purging | Dropping training samples whose labels overlap the test labels |
| Embargo | Dropping training samples right after the test block |
| MDA | Permutation importance measured out of sample |
| Fractional differentiation | Differencing with non-integer d to keep memory |
| Deflated Sharpe ratio | Sharpe significance corrected for the number of trials and non-normality |

### Further reading

- Marcos López de Prado, *Advances in Financial Machine Learning* (Wiley, 2018).
- D. Bailey & M. López de Prado, "The Deflated Sharpe Ratio: Correcting for Selection Bias, Backtest Overfitting and Non-Normality", *Journal of Portfolio Management*, 2014.

Next: topic 32 starts Phase 5 — how market data actually gets into your system: ticks, order-book deltas, sequence numbers and a WebSocket collector on AWS.
