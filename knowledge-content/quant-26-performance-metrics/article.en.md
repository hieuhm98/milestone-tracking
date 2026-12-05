# Performance Metrics: PnL, Sharpe, Drawdown

## 1. Why performance metrics matter for a quant developer

Monday morning, the portfolio manager asks: "What is the Sharpe of the BTC basis strategy since launch?" Three people answer. The researcher says 2.4 (from the backtest notebook). The risk system says 1.6. Your dashboard says 1.9. Nobody is lying: the researcher annualised with 252 days on a 24/7 market and ignored fees, the risk system used weekly returns and a risk-free rate, and your dashboard included the paper-trading period.

A quant developer usually owns the code that turns fills and prices into **PnL**, PnL into **returns**, and returns into the metrics that decide whether a strategy gets more capital or gets shut down. That code must be correct, consistent and documented, because the numbers are compared across strategies, desks and years.

By the end of this topic you can compute PnL from fills, annualise correctly (252 vs 365), compute Sharpe, Sortino, drawdown, Calmar, hit rate, profit factor and turnover in pandas, and explain why a Sharpe from one or two years of data is very uncertain.

> **Not investment advice.** All strategies here are simulated. A good backtest metric is not a promise of future returns.

---

## 2. PnL: realised, unrealised, mark-to-market, fees

**PnL** (profit and loss) is money made or lost. It has two parts:

- **Realised PnL**: locked in by closing (part of) a position.
- **Unrealised PnL**: the gain or loss on the position you still hold, valued at the current **mark price**. Revaluing open positions at the current price is called **mark-to-market** (MTM).

Total PnL = realised + unrealised − fees (− funding, borrow and other carry costs, when they apply).

Worked example by hand. You trade a contract:

| Fill | Side | Qty | Price |
|---|---|---|---|
| 1 | buy | 2 | 100 |
| 2 | buy | 1 | 106 |
| 3 | sell | 2 | 110 |

The mark price is now 104 and every fill pays 10 bps of notional. With the **average-cost** method, the average cost after two buys is (2 × 100 + 106) / 3 = 102. Selling 2 at 110 realises 2 × (110 − 102) = 16. The remaining 1 unit is marked at 104: unrealised = 1 × (104 − 102) = 2. Fees = 0.001 × (200 + 106 + 220) = 0.526.

```python
# Average-cost PnL from a list of fills, with fees and a mark-to-market price
fills = [            # (side, qty, price)
    ("buy", 2, 100.0),
    ("buy", 1, 106.0),
    ("sell", 2, 110.0),
]
fee_rate = 0.001     # 10 bps of notional per fill
mark = 104.0         # current mark price

pos, avg_cost, realised, fees = 0, 0.0, 0.0, 0.0
for side, qty, px in fills:
    fees += qty * px * fee_rate
    if side == "buy":
        avg_cost = (avg_cost * pos + px * qty) / (pos + qty)
        pos += qty
    else:
        realised += qty * (px - avg_cost)
        pos -= qty

unrealised = pos * (mark - avg_cost)
print(f"position {pos} @ avg cost {avg_cost:.2f}")
print(f"realised   {realised:7.3f}")
print(f"unrealised {unrealised:7.3f}")
print(f"fees       {-fees:7.3f}")
print(f"total PnL  {realised + unrealised - fees:7.3f}")
```

```text
position 1 @ avg cost 102.00
realised    16.000
unrealised   2.000
fees        -0.526
total PnL   17.474
```

This simple loop only handles a long position that is reduced, never flipped short; a production PnL engine handles flips, shorts and multiple instruments. Note also that with **FIFO** (first in, first out), the sale closes the two units bought at 100: realised = 20 and unrealised = 1 × (104 − 106) = −2. The split changes, the **total is the same** (18 before fees). Accounting and tax care about the split; strategy performance cares about the total.

> **Common misconception:** "We only count realised PnL, so we don't need prices for open positions." A strategy that never closes its losers would then look profitable forever. Performance is always measured on **total, marked-to-market** PnL.

---

## 3. Returns: simple, log and compounding

PnL in dollars is hard to compare across strategies of different size, so we convert it to **returns** on capital:

`r_t = PnL_t / capital_(t−1)`   or, from an equity curve, `r_t = equity_t / equity_(t−1) − 1`

Two kinds of return:

| | Simple return | Log return |
|---|---|---|
| Formula | `P_t / P_(t−1) − 1` | `ln(P_t / P_(t−1))` |
| Over time | **compound**: `(1+r1)(1+r2)… − 1` | **add up**: `l1 + l2 + …` |
| Across assets in a portfolio | add up, weighted | do not add up |

Hand example: +10% then −10% is not zero. 1.10 × 0.90 = 0.99, a loss of 1%.

```python
import numpy as np

r = np.array([0.10, -0.10])                  # +10% then -10%
print("arithmetic mean   :", r.mean())
print("compounded total  :", round(np.prod(1 + r) - 1, 4))
log_r = np.log1p(r)
print("sum of log returns:", round(log_r.sum(), 4),
      "-> total", round(np.expm1(log_r.sum()), 4))

# Volatility drag: same average daily return, different volatility
rng = np.random.default_rng(42)
z = rng.standard_normal(252 * 10)
z = (z - z.mean()) / z.std()                  # exact mean 0, std 1
for vol in [0.01, 0.02, 0.03]:
    daily = 0.0005 + vol * z
    growth = np.prod(1 + daily) ** (252 / len(daily)) - 1
    print(f"daily vol {vol:.0%}: mean*252 = {daily.mean() * 252:5.1%}, "
          f"compound growth/yr = {growth:5.1%}")
```

```text
arithmetic mean   : 0.0
compounded total  : -0.01
sum of log returns: -0.0101 -> total -0.01
daily vol 1%: mean*252 = 12.6%, compound growth/yr = 12.0%
daily vol 2%: mean*252 = 12.6%, compound growth/yr =  7.8%
daily vol 3%: mean*252 = 12.6%, compound growth/yr =  1.2%
```

The second part shows **volatility drag**: three return streams with the same average daily return grow at very different rates. Compound growth is roughly `mean − σ²/2` per period, so the arithmetic mean overstates what an investor actually earns, and the gap widens with volatility. That is why reports show both the annualised mean (used inside Sharpe) and **CAGR** (compound annual growth rate, what the money actually did).

---

## 4. Annualisation: pick the right number of periods

Metrics are quoted per year so that strategies with different data frequencies can be compared. If returns are independent from period to period:

- annual mean ≈ periodic mean × N
- annual volatility ≈ periodic std × sqrt(N)
- annual Sharpe ≈ periodic Sharpe × sqrt(N)

where N is the number of periods **in a year of that market**:

| Data | N | Note |
|---|---|---|
| Daily, equities/futures | 252 | Trading days, not calendar days |
| Daily, crypto | 365 | Trades every day, weekends included |
| Weekly | 52 | |
| Monthly | 12 | |
| Hourly, crypto | 24 × 365 = 8,760 | |
| Hourly, US equities regular session | about 6.5 × 252 ≈ 1,638 | Depends on how you treat the open/close bars |

The variance grows with time (`σ²·N`), so the volatility grows with `sqrt(N)`. Example: daily std 1% → annual vol ≈ 1% × sqrt(252) ≈ 15.9%.

> **Common misconception:** "Annualising is just multiplying by 252." The mean scales with N, the volatility with sqrt(N). Multiply a daily Sharpe by 252 instead of sqrt(252) and you inflate it almost 16 times.

The `sqrt(N)` rule assumes returns are not autocorrelated. If they are (stale prices, smoothing, slow trend), daily-based annualisation gives the wrong answer, as section 12 shows.

---

## 5. The Sharpe ratio

The **Sharpe ratio** measures return per unit of total risk:

`Sharpe = mean(r − r_f) / std(r − r_f) × sqrt(N)`

where `r_f` is the risk-free rate per period. For self-financed long/short or futures strategies people often set `r_f` to 0; for a fully funded long-only fund, subtract a T-bill or similar rate. Always state which.

By hand, five daily returns: 1%, −0.5%, 0.5%, 2%, −1%.

- Mean = (1 − 0.5 + 0.5 + 2 − 1) / 5 = 0.4%
- Deviations from the mean: 0.6, −0.9, 0.1, 1.6, −1.4; squares sum to 5.7
- Sample variance = 5.7 / 4 = 1.425, std = 1.194%
- Daily Sharpe = 0.4 / 1.194 = 0.335; annualised = 0.335 × sqrt(252) = 5.32

A Sharpe of 5.32 from five days means nothing (section 12 shows how wide the uncertainty is), but the arithmetic is the same at any length.

Rough reading of annual Sharpe for a strategy after costs, as practitioners tend to talk about it: below 0.5 is weak, around 1 is decent, 2 or more is strong and should make you check for bugs and look-ahead first. These are conventions, not laws; a high-frequency market maker and a monthly-rebalanced factor portfolio live on very different scales.

What Sharpe does **not** tell you:

- It treats upside and downside volatility the same.
- It ignores the **shape** of the distribution: a strategy with rare large losses can show a fine Sharpe until the loss arrives.
- It says nothing about **drawdowns** or how long you would be under water.

> **Interview angle:** "Two strategies have the same Sharpe of 1.5. One makes 30% a year with 20% vol, the other 3% with 2% vol. Which is better?" With leverage you can scale the second one, so Sharpe is the fairer comparison, *if* leverage is available and costs, capacity and tail risk are similar. Mention those conditions.

---

## 6. The Sortino ratio: penalise only the downside

The **Sortino ratio** replaces the standard deviation with the **downside deviation**, which only counts returns below a target (usually 0):

`downside_dev = sqrt( mean( min(r − target, 0)² ) )`
`Sortino = mean(r − target) / downside_dev × sqrt(N)`

For the five returns above with target 0: the shortfalls are 0, −0.5, 0, 0, −1. Squares: 0.25 + 1 = 1.25; divided by all 5 observations = 0.25; square root = 0.5%. Daily Sortino = 0.4 / 0.5 = 0.8, annualised 12.7.

```python
import numpy as np
import pandas as pd

r = pd.Series([0.01, -0.005, 0.005, 0.02, -0.01])
sr_d = r.mean() / r.std()                      # pandas std uses ddof=1
down = np.sqrt((np.minimum(r, 0) ** 2).mean())
print(f"mean {r.mean():.4f}  std {r.std():.5f}  daily Sharpe {sr_d:.3f}  "
      f"annualised {sr_d * np.sqrt(252):.2f}")
print(f"downside dev {down:.4f}  daily Sortino {r.mean() / down:.2f}  "
      f"annualised {r.mean() / down * np.sqrt(252):.1f}")
```

```text
mean 0.0040  std 0.01194  daily Sharpe 0.335  annualised 5.32
downside dev 0.0050  daily Sortino 0.80  annualised 12.7
```

A common bug is computing the downside deviation as `r[r < 0].std()`: that divides by the number of losing days only and measures the spread of the losses around *their own* mean, not their distance below zero. Libraries differ here too, so when you compare a Sortino with another system, check its exact formula.

---

## 7. Drawdown: how deep and how long

A **drawdown** is the fall of the equity curve from its previous peak:

`drawdown_t = equity_t / max(equity_0..t) − 1`

- **Max drawdown** (MDD) is the most negative drawdown in the period.
- **Drawdown duration** is how long the equity stays below a previous peak (time **under water**); the recovery time is part of it.

By hand, equity: 100, 110, 99, 105, 120, 90, 95.

```text
equity   100   110    99   105   120    90    95
peak     100   110   110   110   120   120   120
dd        0%    0%  -10%  -4.5%   0%  -25%  -20.8%
```

Max drawdown is −25% (from 120 to 90). Note that to recover a 25% loss you need a +33% gain (1 / 0.75 − 1): losses and recoveries are not symmetric.

In pandas this is two lines: `peak = equity.cummax()` and `dd = equity / peak - 1`. Duration needs a little more work: mark the days where `dd < 0`, group consecutive runs and take the longest one (see the `perf_metrics` function in section 11).

Drawdown is the metric that people *feel*. Investors and risk managers set limits on it ("cut risk in half at −10%, stop at −20%"), and a long duration is often what gets a strategy switched off, even when the Sharpe is fine.

> **Try it yourself:** simulate 1,000 paths of three years of daily returns with a true annual Sharpe of 1.0 and look at the distribution of max drawdowns. How often is it worse than −20% at 15% annual vol?

---

## 8. CAGR and the Calmar ratio

**CAGR** (compound annual growth rate) is the constant yearly rate that turns the starting equity into the ending one:

`CAGR = (equity_end / equity_start)^(1 / years) − 1`

Example: 100 grows to 133.8 in 3 years → 1.338^(1/3) − 1 ≈ 10.2% a year.

The **Calmar ratio** compares growth with pain:

`Calmar = CAGR / |max drawdown|`

The original definition by Terry Young uses a 36-month window; many tools compute it over the whole backtest. Same name, different numbers: state the window. A Calmar of 0.5 means the worst drawdown was twice the typical annual gain, which tells an investor "expect to give back two years of profit at some point".

Max drawdown has one statistical weakness: it is a single worst event, and it **grows with the length of the sample** (more time, more chances for a bad run). Compare Calmar ratios only over equal-length periods.

---

## 9. Trade-level statistics: hit rate, profit factor, expectancy

Metrics on the return series answer "how good is the stream of PnL". Metrics on individual **trades** (entry to exit) answer "how does the strategy make money":

- **Hit rate** (win rate): fraction of trades with positive PnL.
- **Average win / average loss**, and their ratio (the **payoff ratio**).
- **Profit factor** = gross profit / gross loss (sum of winners / absolute sum of losers). Above 1 means profitable before anything else.
- **Expectancy** = average PnL per trade = hit rate × avg win − (1 − hit rate) × avg loss.

Ten trades: +120, −80, +45, −60, +200, −30, −90, +60, +15, −50.

```python
import pandas as pd

trades = pd.Series([120, -80, 45, -60, 200, -30, -90, 60, 15, -50])
wins, losses = trades[trades > 0], trades[trades < 0]
print(f"hit rate {len(wins) / len(trades):.0%}  avg win {wins.mean():.0f}  "
      f"avg loss {losses.mean():.0f}  profit factor {wins.sum() / -losses.sum():.2f}  "
      f"expectancy {trades.mean():.0f}")
```

```text
hit rate 50%  avg win 88  avg loss -62  profit factor 1.42  expectancy 13
```

By hand: wins sum to 440, losses to 310; 440 / 310 = 1.42; expectancy = (440 − 310) / 10 = 13.

Hit rate alone is meaningless. Trend-following strategies often win on fewer than half of their trades but make money because their average win is much bigger than their average loss; mean-reversion strategies often win on most trades but can be hurt badly by a few big losers. Always read hit rate together with the payoff ratio.

---

## 10. Turnover, holding period and capacity

**Turnover** measures how much you trade relative to capital. Two conventions exist, so always say which:

- **Two-sided**: `sum(|trade notional|) / capital` (buys and sells both counted).
- **One-sided**: half of that, roughly "what fraction of the book was replaced".

Example: on $10M of capital the strategy trades $4M of notional per day (buys + sells). Two-sided daily turnover = 0.4; one-sided = 0.2, so the average **holding period** is about 1 / 0.2 = 5 days.

Turnover turns cost per trade into cost per year. With 5 bps of cost per side (topic 25): 0.4 × 5 bps × 252 = 504 bps, a **5% annual cost drag**. A strategy with a 6% gross return is then barely profitable.

**Capacity** is the amount of capital the strategy can run before costs (mostly market impact) eat the edge. Higher turnover and thinner markets mean lower capacity. Report it as a curve (net Sharpe at $1M, $10M, $100M) from a size-aware cost model, not as one number.

---

## 11. All metrics from a return series in pandas

Here is a compact function that computes everything above from a series of **net** periodic returns. The data are three years of simulated daily returns with fat tails (Student-t) and a true annual Sharpe of about 1.27 (mean 0.08% and std 1% per day).

```python
import numpy as np
import pandas as pd

def perf_metrics(r: pd.Series, periods: int = 252, rf: float = 0.0) -> dict:
    """Performance metrics from a series of periodic simple returns (net of fees)."""
    ex = r - rf / periods                                  # excess return per period
    equity = (1 + r).cumprod()
    years = len(r) / periods
    cagr = equity.iloc[-1] ** (1 / years) - 1
    vol = r.std() * np.sqrt(periods)
    sharpe = ex.mean() / ex.std() * np.sqrt(periods)
    downside = np.sqrt((np.minimum(ex, 0) ** 2).mean()) * np.sqrt(periods)
    sortino = ex.mean() * periods / downside
    peak = equity.cummax()
    dd = equity / peak - 1
    max_dd = dd.min()
    underwater = dd < 0                                    # longest run below a peak
    runs = underwater.groupby((~underwater).cumsum()).sum()
    gains, losses = r[r > 0].sum(), -r[r < 0].sum()
    return {
        "total_return": equity.iloc[-1] - 1,
        "cagr": cagr,
        "ann_vol": vol,
        "sharpe": sharpe,
        "sortino": sortino,
        "max_drawdown": max_dd,
        "max_dd_days": int(runs.max()),
        "calmar": cagr / abs(max_dd),
        "hit_rate": (r > 0).mean(),
        "profit_factor": gains / losses,
    }

rng = np.random.default_rng(42)
days = pd.bdate_range("2023-01-02", periods=756)          # ~3 years of weekdays
r = pd.Series(0.0008 + 0.01 * rng.standard_t(4, len(days)) / np.sqrt(2), index=days)

for k, v in perf_metrics(r).items():
    print(f"{k:14s} {v:8.3f}")
```

```text
total_return      0.338
cagr              0.102
ann_vol           0.166
sharpe            0.666
sortino           0.952
max_drawdown     -0.213
max_dd_days     130.000
calmar            0.477
hit_rate          0.538
profit_factor     1.128
```

Notes:

- The simulation's *true* Sharpe is about 1.27, yet three years of data measured **0.67**. Same code, same strategy, different luck. Section 12 quantifies this.
- `max_dd_days` counts trading days under water: 130 days, about half a year.
- Hit rate and profit factor here are computed on **daily returns**, not trades. Both conventions exist; label them.
- `t(4) / sqrt(2)` gives unit variance (a Student-t with 4 degrees of freedom has variance 2), so the daily std is 1% with fatter tails than a normal.

In production, one such function should feed both the dashboard and the research report, with its conventions (N, `r_f`, Sortino target, daily or trade-level hit rate) in the docstring.

---

## 12. Pitfalls: how metrics get inflated

```python
import numpy as np
import pandas as pd

rng = np.random.default_rng(42)

# 1) Crypto trades every day: 365 periods, not 252
r = pd.Series(rng.normal(0.002, 0.03, 365 * 3))           # 3 years of daily crypto returns
sr = r.mean() / r.std()
print(f"crypto Sharpe with sqrt(252): {sr * np.sqrt(252):.2f}  "
      f"with sqrt(365): {sr * np.sqrt(365):.2f}")

# 2) Stale, smoothed marks (e.g. an illiquid asset priced as a 3-day average)
true = pd.Series(rng.normal(0.0004, 0.01, 2520))
smooth = true.rolling(3).mean().dropna()                  # reported returns
for name, x in [("true", true), ("smoothed", smooth)]:
    d = x.mean() / x.std() * np.sqrt(252)
    m = x.groupby(np.arange(len(x)) // 21).sum()          # ~monthly sums
    mo = m.mean() / m.std() * np.sqrt(12)
    print(f"{name:8s} Sharpe from daily: {d:5.2f}   from monthly: {mo:5.2f}   "
          f"lag-1 autocorr: {x.autocorr():5.2f}")

# 3) How noisy is a Sharpe ratio? Lo (2002) approximation for iid returns
for years, sr_ann in [(1, 1.0), (3, 1.0), (10, 1.0)]:
    T = 252 * years
    sr_d = sr_ann / np.sqrt(252)
    se_ann = np.sqrt((1 + 0.5 * sr_d ** 2) / T) * np.sqrt(252)
    print(f"{years:2d} years, Sharpe {sr_ann}: standard error {se_ann:.2f} "
          f"-> 95% CI {sr_ann - 1.96 * se_ann:5.2f} to {sr_ann + 1.96 * se_ann:4.2f}")
```

```text
crypto Sharpe with sqrt(252): 0.65  with sqrt(365): 0.78
true     Sharpe from daily:  0.47   from monthly:  0.45   lag-1 autocorr:  0.02
smoothed Sharpe from daily:  0.81   from monthly:  0.46   lag-1 autocorr:  0.67
 1 years, Sharpe 1.0: standard error 1.00 -> 95% CI -0.96 to 2.96
 3 years, Sharpe 1.0: standard error 0.58 -> 95% CI -0.13 to 2.13
10 years, Sharpe 1.0: standard error 0.32 -> 95% CI  0.38 to 1.62
```

What the three blocks show:

1. **Wrong N.** The same crypto series gives 0.65 or 0.78 depending on 252 vs 365; the ratio is always sqrt(365/252) ≈ 1.20. Pick the N of the market and of the return frequency, and keep it in one place.
2. **Smoothed returns.** Reporting a 3-day average price (stale marks, illiquid assets, some fund NAVs) creates positive autocorrelation (0.67) and nearly doubles the daily-based Sharpe (0.47 → 0.81). Computing on monthly returns removes most of the effect. Check the lag-1 autocorrelation of any return series before trusting `sqrt(N)`.
3. **Short samples.** With one year of data, a measured Sharpe of 1.0 is statistically compatible with anything from about −1 to 3. Andrew Lo's 2002 paper "The Statistics of Sharpe Ratios" gives this approximation for independent returns; autocorrelation and fat tails make it worse.

And one more, the most dangerous: **negative skew hides in a good Sharpe**. A strategy that earns a little every day and sometimes loses 10% (like selling crash insurance):

```python
import numpy as np
import pandas as pd

rng = np.random.default_rng(42)
n = 252 * 5
# "Picking up pennies": small steady gain, rare large loss (like selling crash insurance)
crash = rng.random(n) < 0.003
r = pd.Series(np.where(crash, -0.10, 0.001) + rng.normal(0, 0.002, n))

equity = (1 + r).cumprod()
by_year = r.groupby(np.arange(n) // 252)
print("year  sharpe  worst_day")
for y, x in by_year:
    print(f"{y + 1:4d}  {x.mean() / x.std() * np.sqrt(252):6.2f}  {x.min():8.1%}")
print(f"all   {r.mean() / r.std() * np.sqrt(252):6.2f}  skew {r.skew():.1f}  "
      f"max DD {(equity / equity.cummax() - 1).min():.1%}")
```

```text
year  sharpe  worst_day
   1    7.86     -0.5%
   2    5.51     -0.4%
   3   -0.27    -10.1%
   4    1.49    -10.2%
   5    0.23     -9.8%
all     1.12  skew -13.6  max DD -19.1%
```

Two calm years show a Sharpe of 7.9 and 5.5. Report **skew**, **worst day** and **max drawdown** next to every Sharpe.

Other inflation sources to check: metrics **before fees** (topic 25), backtest and live periods mixed in one number, capital base that changes (returns on initial capital when the account has doubled), and metrics computed only over the "good" period chosen after the fact.

---

## 13. Practice exercises

### Exercise 1 — Realised vs unrealised

Buy 3 at 50, sell 1 at 55; the mark is now 48; each fill costs a $1 fee. Using average cost, compute realised, unrealised and total PnL.

**Answer:** Average cost 50. Realised = 1 × (55 − 50) = 5. Unrealised = 2 × (48 − 50) = −4. Fees = 2 fills × $1 = −2. Total = 5 − 4 − 2 = **−1**. A trader who reports only "realised +5" hides that the book is losing.

### Exercise 2 — Annualise a crypto strategy

Daily returns of a BTC strategy have a mean of 0.05% and a std of 0.8%. Compute the annualised mean, volatility and Sharpe (r_f = 0).

**Answer:** Crypto trades every day, so N = 365. Mean = 0.0005 × 365 = **18.25%**. Vol = 0.008 × sqrt(365) = **15.3%**. Sharpe = 0.0005 / 0.008 × sqrt(365) = **1.19**. With 252 by mistake you would report 0.99.

### Exercise 3 — Drawdown by hand

Equity: 100, 104, 101, 97, 103, 106, 99, 108. Find the max drawdown and the longest stretch under water (in periods).

**Answer:** Peaks: 100, 104, 104, 104, 104, 106, 106, 108. Drawdowns (%): 0, 0, −2.88, −6.73, −0.96, 0, −6.60, 0. Max drawdown **−6.73%** (104 → 97). Longest under water: periods 3–5, **3 periods**, before the new high at 106. Running `equity / equity.cummax() - 1` in pandas gives the same list.

### Exercise 4 — Find the bug

A dashboard computes the Sharpe from **monthly** returns like this:

```python
sharpe = monthly.mean() / monthly.std() * np.sqrt(252)
```

What is wrong, and by how much is the number off?

**Answer:** Monthly returns need `sqrt(12)`, not `sqrt(252)`. The result is inflated by sqrt(252 / 12) = sqrt(21) ≈ **4.6 times**: a real Sharpe of 0.8 would show as about 3.7. Keep N next to the data frequency (e.g. a `periods` argument with no default) so this cannot happen silently.

### Exercise 5 — High hit rate, losing strategy

A strategy wins 70% of its trades. The average win is $50, the average loss $150. Compute expectancy and profit factor. Is it profitable?

**Answer:** Expectancy = 0.7 × 50 − 0.3 × 150 = 35 − 45 = **−$10 per trade**. Profit factor = 35 / 45 = **0.78** (per 10 trades: 350 of wins vs 450 of losses). It loses money despite "winning most of the time", typical of mean-reversion without stop-losses.

### Exercise 6 — Rolling Sharpe

Add a 252-day rolling Sharpe to the series from section 11 and find its minimum and maximum.

**Answer:**

```python
roll = r.rolling(252).apply(lambda x: x.mean() / x.std() * np.sqrt(252), raw=True)
print(round(roll.min(), 2), round(roll.max(), 2))
```

On that series the rolling one-year Sharpe ranges from **−0.62 to 1.78**, for a strategy whose true Sharpe is about 1.27. One bad year is not proof the strategy is broken, and one good year is not proof it works.

### Exercise 7 — Interview: "Sharpe 3 over six months"

A candidate's strategy shows a Sharpe of 3.0 over 6 months of daily data. Estimate a 95% confidence interval and list three more questions you would ask.

**Answer:** T = 126 days; daily SR = 3 / sqrt(252) = 0.189; SE ≈ sqrt((1 + 0.5 × 0.189²) / 126) × sqrt(252) ≈ **1.43**, so the interval is about **0.2 to 5.8**. Questions: Is it net of fees and realistic fills? What are the skew, worst day and max drawdown (is it selling tail risk)? Was the period or parameter set chosen after looking at the results? Are the returns autocorrelated (stale prices)?

---

## 14. Summary

- **PnL** = realised + unrealised (marked-to-market) − fees − carry costs. Average cost and FIFO split it differently; the total is the same.
- **Returns** compound; log returns add over time. Volatility drag makes compound growth (**CAGR**) lower than the arithmetic mean.
- **Annualise** the mean with N and volatility and Sharpe with sqrt(N); N = 252 for daily equities, 365 for daily crypto.
- **Sharpe** = excess mean / std × sqrt(N); **Sortino** uses the downside deviation; both are noisy over short samples.
- **Max drawdown** and its **duration** measure the pain; **Calmar** = CAGR / |MDD| (state the window).
- **Hit rate** must be read with the **payoff ratio**; **profit factor** and **expectancy** summarise trades.
- **Turnover** turns per-trade cost into annual cost drag and limits **capacity**.
- Watch for wrong N, autocorrelation, short samples, negative skew and metrics before fees.

### Key terms

| Term | Plain meaning |
|---|---|
| Realised / unrealised PnL | Profit locked in by closing / profit on positions still open |
| Mark-to-market | Valuing open positions at the current price |
| CAGR | Constant yearly growth rate that matches start and end equity |
| Annualisation | Scaling mean by N and volatility by sqrt(N) |
| Sharpe ratio | Mean excess return per unit of volatility |
| Sortino ratio | Like Sharpe, but only downside volatility counts |
| Max drawdown | Largest fall from a peak of the equity curve |
| Drawdown duration | Time spent below a previous peak |
| Calmar ratio | CAGR divided by the absolute max drawdown |
| Hit rate / profit factor | Share of winning trades / gross wins over gross losses |
| Turnover | How much is traded relative to capital |
| Volatility drag | Compound growth lost because of volatility |

### Further reading

- William F. Sharpe, "The Sharpe Ratio" (Journal of Portfolio Management, 1994).
- Andrew W. Lo, "The Statistics of Sharpe Ratios" (Financial Analysts Journal, 2002).
- Ernest Chan, *Quantitative Trading* — the backtesting chapter's treatment of Sharpe ratio and drawdown.

Next: **topic 27 — Risk management, VaR and Kelly**, where these return series become position limits, risk budgets and position sizes.
