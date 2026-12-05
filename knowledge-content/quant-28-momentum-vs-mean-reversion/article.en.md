# Momentum vs Mean Reversion

## 1. Why this matters for a quant developer

Two researchers look at the same BTC price history. One says "BTC trends: buy breakouts". The other says "BTC overshoots: fade the big moves". Both have backtests that make money. Both can be right, at different horizons, in different periods, after different costs, and both can be fooling themselves.

**Momentum** (what goes up keeps going up, for a while) and **mean reversion** (what moves too far comes back) are the two basic families of trading strategies. Almost every systematic strategy is a refined version of one, the other, or a mix. As a quant developer you will implement both many times: vectorized for research, event-driven for production, with costs, without look-ahead, on data the researcher did not choose by accident.

This topic covers both families and why they might work, tools to measure a series' character (the **variance ratio** and the **Hurst exponent**), and a vectorized implementation of each on simulated data, ending in a table where each one wins and loses.

> **Not investment advice.** All data is simulated, built on purpose to have (or lack) each property. Real markets switch between behaviours and a backtest is not a promise.

---

## 2. Two families of strategies

**Momentum** bets that recent winners keep winning and recent losers keep losing. **Mean reversion** bets that prices stretched away from some "normal" level come back.

There are two flavours of momentum:

- **Time-series momentum** (also called **trend following**): look at each asset on its own. If *its* past return is positive, be long; if negative, be short. Example: long BTC while its 20-day average is above its 100-day average.
- **Cross-sectional momentum**: compare assets with each other. Rank a universe (say, 50 stocks) by past return, buy the top, short the bottom. You can be long a stock that fell, as long as it fell less than the others.

Mean reversion has the same split: a single asset reverting to its own average (z-score, Bollinger Bands, RSI), or a relative version such as pairs trading (topic 29).

Which one shows up depends a lot on the **horizon**. Classic findings in academic finance (described here in broad strokes):

| Horizon | Typical behaviour in the research | Reference |
|---|---|---|
| Intraday to about 1 month | Short-term **reversal** in single stocks | Jegadeesh (1990), Lehmann (1990) |
| About 3 to 12 months | Cross-sectional **momentum** in stocks | Jegadeesh & Titman (1993) |
| 1 to 12 months, many futures markets | Time-series **momentum** | Moskowitz, Ooi & Pedersen (2012) |
| 3 to 5 years | Long-term **reversal** | De Bondt & Thaler (1985) |

These effects are averages over many assets and decades. They vary by market and period, have weakened after publication in some cases, and say nothing about the next month for one asset.

---

## 3. Why they might work, and how they fail

There are two broad kinds of explanation for any persistent effect: **behavioural** (people make predictable mistakes) and **risk-based** (the profit is payment for bearing a risk others avoid).

| | Momentum | Mean reversion |
|---|---|---|
| Behavioural story | **Under-reaction**: news is absorbed slowly; then **herding** and trend-chasing extend moves | **Over-reaction**: panics and euphoria push prices too far; liquidity demand creates temporary dislocations |
| Risk / structural story | Exposure to crash risk; slow-moving capital; hedging flows (e.g. funds rebalancing after a move) | You are a **liquidity provider**: you buy when others must sell and get paid for it |
| How it fails | **Momentum crashes**: sharp reversals after a long trend, often when a falling market rebounds (Daniel & Moskowitz, "Momentum Crashes", 2016, discuss 2009 as an example) | **Regime change**: the "temporary" move is permanent (a default, a delisting, a new trend); losses keep growing while you add |

Two practical consequences:

- **The shapes of the PnL differ.** Trend following tends to lose small amounts often and win big occasionally (positive skew). Mean reversion tends to win small amounts often and lose big occasionally (negative skew, topic 26). The hit rates in your backtest will show it.
- **They often hedge each other.** When a market trends, mean reversion loses and momentum wins; in a choppy range, the reverse. Many funds run both.

---

## 4. Measuring a series' character: autocorrelation and the variance ratio

Before choosing a family, measure how the price series behaves. The idea: under a **random walk**, today's return tells you nothing about tomorrow's, so returns are uncorrelated and variance grows exactly in proportion to time.

- **Lag-1 autocorrelation of returns**: positive hints at momentum, negative at mean reversion. At daily frequency it is usually tiny and noisy.
- **Variance ratio** (Lo & MacKinlay, 1988): compare the variance of q-day returns with q times the variance of 1-day returns:

`VR(q) = Var(r_q) / (q × Var(r_1))`

`VR = 1` for a random walk. `VR > 1` means moves add up (trending): q-day moves are bigger than independent steps would give. `VR < 1` means moves cancel (mean reverting).

By hand: daily returns have std 1%, so q × Var(r_1) over 5 days = 5 × 1 = 5 (in %²). If the observed 5-day returns have std 2%, their variance is 4 and VR(5) = 4 / 5 = **0.8**: weekly moves are smaller than a random walk would produce, a hint of mean reversion.

The code simulates three log-price series of 2,520 days (ten years): a pure **random walk**, a **trending** series whose drift wanders slowly, and a **mean-reverting** Ornstein–Uhlenbeck series (each day it closes 5% of the gap to its mean, a half-life of ln 2 / 0.05 ≈ 14 days). It then measures all three (the Hurst column is explained in the next section).

```python
import numpy as np
import pandas as pd

def make_series(n=2520, seed=42):
    """Three simulated log-price series: random walk, trending, mean-reverting."""
    rng = np.random.default_rng(seed)
    eps = rng.normal(0, 0.01, (3, n))
    # 1) random walk: independent daily returns
    rw = np.cumsum(eps[0])
    # 2) trending: the drift itself wanders slowly (persistent AR(1) drift)
    mu = np.zeros(n)
    shocks = rng.normal(0, 0.0003, n)
    for t in range(1, n):
        mu[t] = 0.99 * mu[t - 1] + shocks[t]
    trend = np.cumsum(mu + eps[1])
    # 3) mean-reverting: Ornstein-Uhlenbeck around 0 (theta = 0.05 per day)
    mr = np.zeros(n)
    for t in range(1, n):
        mr[t] = mr[t - 1] - 0.05 * mr[t - 1] + eps[2, t]
    idx = pd.bdate_range("2015-01-01", periods=n)
    return pd.DataFrame({"random_walk": rw, "trending": trend, "mean_rev": mr}, index=idx)

def variance_ratio(logp, q):
    """VR(q) = Var(q-day returns) / (q * Var(1-day returns)); 1 for a random walk."""
    r1 = logp.diff().dropna()
    rq = logp.diff(q).dropna()
    return rq.var() / (q * r1.var())

def hurst(logp, lags=range(2, 100)):
    """Hurst exponent from how the std of lagged differences grows: std ~ lag^H."""
    tau = [np.std(logp.values[lag:] - logp.values[:-lag]) for lag in lags]
    return np.polyfit(np.log(list(lags)), np.log(tau), 1)[0]

px = make_series()
print("series        ac1(ret)  VR(5)  VR(20)  Hurst")
for col in px:
    s = px[col]
    ac1 = s.diff().autocorr()
    print(f"{col:12s}  {ac1:8.3f}  {variance_ratio(s, 5):5.2f}  "
          f"{variance_ratio(s, 20):6.2f}  {hurst(s):5.2f}")
```

```text
series        ac1(ret)  VR(5)  VR(20)  Hurst
random_walk      0.047   1.08    1.05   0.49
trending         0.058   1.19    1.94   0.74
mean_rev        -0.027   0.89    0.63   0.24
```

The diagnostics line up with how the data was built: VR(20) is 1.05 for the random walk, 1.94 for the trending series and 0.63 for the mean-reverting one. Notice that the **lag-1 autocorrelation barely helps**: 0.047 for the random walk (pure noise) is close to 0.058 for the trending series. Trends show up at longer horizons, which is why VR(20) separates them so much better than VR(5).

How big a deviation is significant? For overlapping q-day returns and independent data, the standard error of VR(q) is about `sqrt(2(2q − 1)(q − 1) / (3qT))`. With q = 20 and T = 2,520 that is 0.099, so VR = 1.94 is about 9.5 standard errors above 1, 0.63 is 3.7 below, and the random walk's 1.05 is only 0.5 above: not significant, as it should be. (Lo and MacKinlay also give a version robust to changing volatility, which you should prefer on real data.)

---

## 5. The Hurst exponent

The **Hurst exponent** `H` (named after the hydrologist H. E. Hurst, who studied Nile floods) describes how the typical size of a move grows with the time horizon:

`std(price change over lag τ) ∝ τ^H`

| H | Meaning | Moves over time |
|---|---|---|
| 0.5 | Random walk | Grow like sqrt(τ) |
| > 0.5 | Persistent, trending | Grow faster than sqrt(τ) |
| < 0.5 | Anti-persistent, mean-reverting | Grow slower than sqrt(τ) |

By hand: if 1-day changes have std 1% and 100-day changes have std 10%, then 100^H = 10 → H = log(10) / log(100) = **0.5**. If 100-day changes only had std 5%: H = log(5) / log(100) ≈ **0.35**, mean reverting.

The `hurst` function above does exactly this for lags 2 to 99: it computes the std of lagged differences and fits a line in log–log space; the slope is H. Results: 0.49 (random walk), 0.74 (trending), 0.24 (mean-reverting).

Use H with care:

- It is **noisy** on realistic sample sizes and depends on the lag range you fit. Exercise 7 shows that pure random walks of five years give H anywhere from about 0.38 to 0.56.
- Different estimators (rescaled range R/S, the variance method above, detrended fluctuation analysis) give different values on the same data.
- A series can trend at one horizon and revert at another; one number hides that.

> **Common misconception:** "H = 0.55 on BTC proves it trends, so trend following will make money." A value that close to 0.5 is within the noise of the estimator, and even a real effect can be too small to survive costs.

---

## 6. Trend following: moving-average crossover and breakout

Two classic time-series momentum rules:

- **Moving-average crossover**: long when a fast moving average (20 days) is above a slow one (100 days), short otherwise. The averages smooth noise; the crossover is the signal.
- **Breakout** (a **Donchian channel**, after Richard Donchian): go long when the price makes a new 50-day high, short at a new 50-day low, otherwise keep the current position.

The backtest function is the heart of every vectorized test, and it contains the two rules that prevent the most common bugs:

1. **Shift the position by one day.** A signal computed from today's close can only earn *tomorrow's* return.
2. **Charge costs on turnover**, the absolute change in position (topic 25). Here 2 bps per unit.

This code continues the script from section 4 (it reuses `px`, `np` and `pd`); sections 7 and 8 continue it further.

The channel in `breakout` also uses `.shift(1)`: today's price is compared with the high of the *previous* 50 days. Without it, today's price can never exceed a maximum that includes itself.

```python
def backtest(logp, pos, cost_bps=2.0):
    """Daily strategy returns: yesterday's position times today's return, minus costs."""
    ret = np.expm1(logp.diff())
    held = pos.shift(1).fillna(0.0)                # decided at today's close, earns tomorrow
    turnover = held.diff().abs().fillna(held.abs())
    return (held * ret - turnover * cost_bps / 1e4).dropna()

def sharpe(x):
    return x.mean() / x.std() * np.sqrt(252)

def ma_crossover(logp, fast=20, slow=100):
    """+1 when the fast moving average is above the slow one, else -1."""
    p = np.exp(logp)
    return np.sign(p.rolling(fast).mean() - p.rolling(slow).mean())

def breakout(logp, n=50):
    """Donchian breakout: long at a new n-day high, short at a new n-day low, else hold."""
    hi = logp.rolling(n).max().shift(1)            # channel from PAST days only
    lo = logp.rolling(n).min().shift(1)
    sig = pd.Series(np.where(logp > hi, 1.0, np.where(logp < lo, -1.0, np.nan)),
                    index=logp.index)
    return sig.ffill().fillna(0.0)

def report(name, rule):
    row = [sharpe(backtest(px[c], rule(px[c]))) for c in px.columns]
    print(f"{name:12s}" + "".join(f"{v:13.2f}" for v in row))

print("Sharpe, net " + "".join(f"{c:>13s}" for c in px.columns))
report("MA 20/100", ma_crossover)
report("breakout 50", breakout)
```

```text
Sharpe, net   random_walk     trending     mean_rev
MA 20/100           -0.10         1.91        -1.14
breakout 50          0.25         2.32        -1.36
```

Both trend rules earn a Sharpe of about 2 on the trending series, lose clearly on the mean-reverting one, and hover around zero on the random walk (0.25 and −0.10 are within noise for ten years of data). The simulated trending series is deliberately strong; real trend-following Sharpe ratios are usually far lower.

> **Try it yourself:** change `fast`/`slow` to 10/50 and 50/200 and look at the trending column. Does the Sharpe stay roughly stable? A rule that only works with one exact parameter pair is probably overfitted (topic 35).

---

## 7. Mean reversion: z-score and Bollinger Bands

The mean-reversion counterpart: measure how far the price is from its recent average, in units of its recent volatility. That is the **z-score**:

`z_t = (price_t − mean of last n) / std of last n`

**Bollinger Bands** are the same idea drawn on a chart: bands at the moving average ± 2 standard deviations. A z-score above +2 is a close above the upper band.

Rule: short when z > +1 (stretched up), long when z < −1 (stretched down), flat in between. By hand: the 20-day average is 100, the 20-day std is 2, today's price is 103 → z = (103 − 100) / 2 = **1.5** → short.

```python
def zscore_revert(logp, n=20, entry=1.0):
    """Fade stretched moves: short when z > entry, long when z < -entry, else flat."""
    z = (logp - logp.rolling(n).mean()) / logp.rolling(n).std()
    return pd.Series(np.where(z > entry, -1.0, np.where(z < -entry, 1.0, 0.0)),
                     index=logp.index)

report("z-score 20", zscore_revert)
```

```text
z-score 20          -0.47        -2.18         1.06
```

The mirror image of section 6: a Sharpe of about 1 on the mean-reverting series, a heavy loss on the trending one (−2.18: it keeps shorting a market that keeps rising), and noise on the random walk.

Practical details that matter in real implementations:

- **Exit rule**: this rule goes flat as soon as |z| < 1. Others hold until z crosses 0, or use a time stop.
- **Lookback**: a 20-day window should roughly match the half-life of the reversion (about 14 days here). Topic 29 estimates the half-life properly.
- **No stop on a loser** is the classic way mean reversion blows up: a "stretched" price may be a new regime.

---

## 8. RSI as a mean-reversion signal

The **Relative Strength Index (RSI)**, introduced by J. Welles Wilder in 1978, is one of the most widely quoted technical indicators. It compares the size of recent up-moves with recent down-moves on a 0–100 scale:

`RS = average gain / average loss`, `RSI = 100 − 100 / (1 + RS)`

By hand with a simple average over six price changes: +1, −0.5, +0.8, +0.2, −0.3, +0.6. Gains sum to 2.6, losses to 0.8 (both averaged over the same 6 periods, so the ratio is unchanged): RS = 2.6 / 0.8 = 3.25, RSI = 100 − 100 / 4.25 ≈ **76.5**. The classic reading: above 70 "overbought", below 30 "oversold". Wilder's version smooths the averages exponentially with α = 1/n, which is what the code does.

```python
def rsi(price, n=14):
    """Wilder's RSI: 100 - 100 / (1 + avg_gain / avg_loss), smoothed with alpha = 1/n."""
    d = price.diff()
    gain = d.clip(lower=0).ewm(alpha=1 / n, adjust=False).mean()
    loss = (-d).clip(lower=0).ewm(alpha=1 / n, adjust=False).mean()
    return 100 - 100 / (1 + gain / loss)

def rsi_revert(logp):
    r = rsi(np.exp(logp))
    return pd.Series(np.where(r < 30, 1.0, np.where(r > 70, -1.0, 0.0)), index=logp.index)

report("RSI 30/70", rsi_revert)
print("days in market:", {c: f"{(rsi_revert(px[c]) != 0).mean():.0%}" for c in px.columns})
```

```text
RSI 30/70            0.23        -2.08         0.49
days in market: {'random_walk': '11%', 'trending': '32%', 'mean_rev': '4%'}
```

RSI behaves like a cruder z-score here: it makes money on the mean-reverting series (0.49), loses heavily on the trending one, and is noise on the random walk. Note the last line: with 14-day RSI and 30/70 thresholds the strategy is in the market only **4%** of days on the mean-reverting series, so its Sharpe rests on few trades. Always report how often a rule is active.

The lesson is not "RSI works" or "RSI doesn't". An indicator is just a transformation of past prices. Whether it earns money depends on the series' behaviour at the horizon the indicator looks at.

---

## 9. Cross-sectional momentum

Cross-sectional momentum ranks assets against each other. The textbook version on stocks is **12-1 momentum**: rank by the return over the past 12 months **skipping the most recent month**, buy the top group, short the bottom group, rebalance monthly. Skipping the last month avoids the short-term reversal effect from section 2 (and bid–ask bounce in the latest prices).

The simulation below builds 50 assets whose expected returns drift slowly and independently, plus a common market factor that moves them all. Every 21 days it goes long the top 10 and short the bottom 10 by 12-1 return, with weights of ±10%.

```python
import numpy as np
import pandas as pd

rng = np.random.default_rng(42)
n_days, n_assets = 2520, 50
# Each asset's expected return drifts slowly (persistent), plus a common market factor
mu = np.zeros((n_days, n_assets))
for t in range(1, n_days):
    mu[t] = 0.995 * mu[t - 1] + rng.normal(0, 0.00004, n_assets)
market = rng.normal(0.0003, 0.01, (n_days, 1))
rets = pd.DataFrame(mu + market + rng.normal(0, 0.015, (n_days, n_assets)))

# 12-1 momentum: return over the past 252 days, skipping the most recent 21
lookback = (1 + rets).rolling(231).apply(np.prod, raw=True).shift(21) - 1
rebal = np.arange(252, n_days, 21)                      # rebalance every ~month
weights = pd.DataFrame(np.nan, index=rets.index, columns=rets.columns)
for t in rebal:
    rank = lookback.iloc[t].rank()
    w = np.where(rank > n_assets - 10, 0.1, np.where(rank <= 10, -0.1, 0.0))
    weights.iloc[t] = w                                 # long top 10, short bottom 10
weights = weights.ffill().fillna(0.0)
strat = (weights.shift(1) * rets).sum(axis=1).iloc[253:]   # decided at t, earned from t+1

print(f"long-short momentum: ann return {strat.mean() * 252:.1%}, "
      f"vol {strat.std() * np.sqrt(252):.1%}, Sharpe {strat.mean() / strat.std() * np.sqrt(252):.2f}")
print(f"correlation with the market factor: {np.corrcoef(strat, market[253:, 0])[0, 1]:.2f}")
```

```text
long-short momentum: ann return 5.0%, vol 10.8%, Sharpe 0.46
correlation with the market factor: -0.01
```

Three things to notice:

- The long-short book is **market-neutral by construction**: correlation with the market factor is −0.01. Cross-sectional momentum earns from *differences* between assets, not from the market's direction.
- The edge is **modest** (Sharpe 0.46 before costs), which is closer to reality than the strong single-asset trends above, and monthly rebalancing of 20 names has real turnover.
- The `.shift(21)` on the lookback and the `weights.shift(1)` on the PnL are the two look-ahead guards. Remove either and the backtest silently improves.

Real implementations add a lot: a universe without survivorship bias (topic 35), sector or beta neutrality, volatility scaling of each leg, and borrow costs on the shorts.

---

## 10. Regime dependence

Collecting the Sharpe ratios from sections 6–8 (all net of 2 bps per unit of turnover):

| Rule | Random walk | Trending | Mean-reverting |
|---|---|---|---|
| MA crossover 20/100 | −0.10 | **1.91** | −1.14 |
| Breakout 50 | 0.25 | **2.32** | −1.36 |
| Z-score 20, entry 1 | −0.47 | −2.18 | **1.06** |
| RSI 14, 30/70 | 0.23 | −2.08 | **0.49** |

This table is the whole topic in one picture: **no rule is good or bad by itself; it is good or bad for a regime**. Real markets switch regimes, for example a crypto market that trends hard for months and then chops sideways for a year. Ways practitioners deal with it:

- Run **both families** and size them so that neither dominates (topic 27).
- Use **regime filters**: trend rules only when a rolling variance ratio or ADX-style trend-strength measure is high, mean reversion only when it is low. Every filter adds parameters, so test it out of sample.
- Match the **horizon**: a series can mean-revert intraday and trend over months. Measure VR at the horizon you trade.
- Expect **long flat or losing stretches**. A trend follower in a range-bound year is not broken; it is in the wrong regime.

> **Interview angle:** "Your mean-reversion strategy lost 15% this month while the asset rallied 40%. What do you check?" Is this a regime change (VR and Hurst on recent data)? Are position sizes growing as the loss grows (averaging down)? Is there a stop or time-out? Did costs or borrow change? Then decide whether to cut the size, not just whether "the model is wrong".

---

## 11. Pitfalls in momentum and mean-reversion backtests

- **Look-ahead**: forgetting `shift(1)` on positions or on channels. Exercise 4 shows a breakout backtest on a pure random walk jumping from a Sharpe of 0.25 to 0.71 because of it.
- **Costs**: mean reversion trades often (in and out around the mean); short-horizon reversal profits are often smaller than the spread. Trend following trades less but pays on every whipsaw.
- **Parameter mining**: trying 20 lookbacks × 10 thresholds on one series will find a good-looking combination by chance (topic 14's multiple testing, topic 35's overfitting).
- **Short in-market time**: a 30/70 RSI rule active on 4% of days has a Sharpe built on a few dozen trades.
- **Survivorship bias** in cross-sectional tests: a universe of today's index members excludes the losers that were delisted, and inflates both momentum and reversal results.
- **Close-to-close fills**: signals from the close executed at the same close assume you trade in the closing auction at that exact price.
- **Negative skew hidden by Sharpe**: mean reversion without stops can show a fine Sharpe until one regime change (topic 26).

---

## 12. Practice exercises

### Exercise 1 — Variance ratio by hand

Daily returns have std 1.2%. Non-overlapping 5-day returns have std 2.0%. Compute VR(5) and interpret it.

**Answer:** VR(5) = 2.0² / (5 × 1.2²) = 4 / 7.2 ≈ **0.56**. Weekly moves are much smaller than independent daily steps would give, so moves partly cancel: evidence of **mean reversion** at the weekly horizon (check significance before trading it).

### Exercise 2 — Hurst by hand

The std of 1-day price changes is 1% and the std of 64-day changes is 16%. Estimate H.

**Answer:** 64^H = 16 → H = log(16) / log(64) = 4/6 ≈ **0.67** > 0.5: persistent, trending behaviour (a random walk would give 8%, i.e. sqrt(64) × 1%).

### Exercise 3 — RSI by hand

Using the six changes from section 8 (+1, −0.5, +0.8, +0.2, −0.3, +0.6), compute the simple-average RSI and say what a 30/70 rule would do.

**Answer:** Gains 2.6, losses 0.8, RS = 3.25, RSI = 100 − 100 / 4.25 ≈ **76.5** > 70: "overbought", so the rule would go **short**. Whether that makes money depends on the series' regime.

### Exercise 4 — Find the look-ahead bug

A teammate's backtest uses `held = pos.fillna(0.0)` instead of `held = pos.shift(1).fillna(0.0)`. On the random-walk series, the breakout rule's Sharpe goes from 0.25 to 0.71. Why does a strategy on a pure random walk "improve"?

**Answer:** Without the shift, the position decided at today's close earns **today's** return. The breakout goes long exactly on days when the price closed at a new high, which are days with a positive return, so it "earns" a move that had already happened. On a random walk any real edge is zero; the 0.71 is pure look-ahead. Running both versions on the simulated data gives 0.71 (buggy) and 0.25 (correct).

### Exercise 5 — Tune the z-score entry

Change `entry` from 1.0 to 2.0 in `zscore_revert` and rerun on the mean-reverting series. What happens to the Sharpe and the time in the market?

**Answer:** With entry 1.0: Sharpe **1.06**, in the market **50%** of days. With entry 2.0: Sharpe **0.70**, in the market **10%** of days. Higher thresholds trade more extreme (and rarer) deviations; here the extra selectivity does not pay for the lost trades. Neither result should be picked by maximising in-sample Sharpe alone.

### Exercise 6 — Why "12-1"?

Explain why cross-sectional momentum on stocks usually skips the most recent month.

**Answer:** At horizons up to about a month, single stocks tend to **reverse** (section 2), partly from liquidity effects and bid–ask bounce. Including the last month mixes a reversal signal into a momentum signal and weakens it. Skipping it also gives a little time between signal and trade, which reduces sensitivity to the latest noisy prices.

### Exercise 7 — Interview: is H = 0.58 evidence of a trend?

A colleague computes H = 0.58 on five years (1,260 days) of daily BTC log prices and proposes a trend-following strategy. Using simulation, how unusual is 0.58 for a pure random walk?

**Answer:** Running the `hurst` function on 200 simulated random walks of 1,260 days (seeds 0–199) gives a mean of **0.48** and a 90% range of **0.38 to 0.56**. So 0.58 is only just outside what pure noise produces, one estimate from one sample. Before building anything: check the variance ratio with its standard error, test at the horizon you would trade, look at sub-periods, and run the trend rule with costs out of sample.

---

## 13. Summary

- **Momentum** bets on continuation, **mean reversion** on a return to normal. Time-series momentum looks at each asset alone; cross-sectional momentum ranks assets against each other.
- Which one appears depends on **horizon**: short-term reversal (up to ~1 month), momentum (~3–12 months), long-term reversal (3–5 years) in classic equity research.
- Explanations are **behavioural** (under- and over-reaction, herding) or **risk-based** (crash risk, liquidity provision). Momentum fails in **crashes**; mean reversion fails at **regime changes**.
- Measure a series with the **variance ratio** (1 for a random walk, >1 trending, <1 reverting) and the **Hurst exponent** (0.5, >0.5, <0.5); both are noisy.
- Trend rules (MA crossover, breakout) and reversion rules (z-score, Bollinger, RSI) are a few lines of pandas; the important lines are `shift(1)` and costs on turnover.
- Every rule is **regime-dependent**: in the simulation the best rule in each family earned a Sharpe of 1–2 in its own regime and lost heavily in the other.

### Key terms

| Term | Plain meaning |
|---|---|
| Time-series momentum | Long an asset after it rose, short after it fell |
| Cross-sectional momentum | Long the relative winners, short the relative losers |
| Trend following | Trading in the direction of an established move |
| Mean reversion | Betting that a stretched price returns towards its average |
| Variance ratio | Variance of q-day returns over q times 1-day variance |
| Hurst exponent | How fast moves grow with horizon; 0.5 is a random walk |
| Moving-average crossover | Signal from a fast average crossing a slow one |
| Breakout (Donchian channel) | Trading new n-day highs and lows |
| Z-score / Bollinger Bands | Distance from the moving average in standard deviations |
| RSI | Ratio of recent gains to losses on a 0–100 scale |
| Momentum crash | A sudden, sharp reversal that hits trend strategies |
| Regime | A period in which a market behaves in one consistent way |

### Further reading

- Ernest Chan, *Algorithmic Trading: Winning Strategies and Their Rationale* — the mean-reversion and momentum chapters.
- Narasimhan Jegadeesh and Sheridan Titman, "Returns to Buying Winners and Selling Losers" (1993).
- Tobias Moskowitz, Yao Hua Ooi and Lasse Heje Pedersen, "Time Series Momentum" (2012).

Next: **topic 29 — Statistical arbitrage and cointegration**, where mean reversion is applied to the *spread* between two related assets.
