# Backtest Pitfalls and Overfitting

## 1. Why most backtests lie

A new hire proudly shows a backtest: Sharpe 2.1, smooth equity curve, tested on two years of daily data. The rule is a moving-average crossover that "only trades on Mondays and Fridays". Six months live, it is flat to slightly negative. Nobody cheated. The backtest was simply the best of a few thousand tries on noise — and section 5 reproduces it exactly.

A backtest is an estimate built from one historical path. It is biased in predictable directions:

| Pitfall | What it does to results |
|---|---|
| **Look-ahead bias** | Uses information not yet available → inflated returns |
| **Survivorship bias** | Tests only on assets that survived → inflated returns |
| **Data snooping / overfitting** | Picks the luckiest of many variants → inflated Sharpe |
| **Ignored costs and unrealistic fills** | Drops fees, spread, impact → inflated returns, especially for high turnover |
| **Capacity** | Assumes any size trades at the same price → profits that vanish at scale |
| **Regime change** | Assumes the past regime continues → surprises live |

Almost every error points the same way: **upwards**. That asymmetry is why experienced quants treat every good backtest as guilty until proven innocent. This topic shows each pitfall with code, then the defences: out-of-sample tests, walk-forward analysis, parameter stability and a checklist. As always: a backtest is evidence, not a promise, and none of this is investment advice.

---

## 2. Look-ahead bias

**Look-ahead bias** means the simulated decision used information that did not exist yet at decision time. Topic 34 showed the obvious form (a missing `shift(1)`). The dangerous forms look innocent:

- **Full-sample statistics**: normalising by the mean and standard deviation of the whole dataset, which includes the future.
- **Centered windows**: `rolling(100, center=True)` averages 50 bars from the future.
- **Restated or late data**: using a company's earnings on the period-end date when they were published weeks later, or revised macro numbers instead of the first release. You need **point-in-time** data: what was known on each date.
- **Timestamps**: daily bars stamped at midnight but built from the close; a signal "at 00:00" that actually needs the 16:00 close of the same day.
- **Universe selection**: choosing today's top-100 coins by market cap and testing them since 2019.

A demo on pure noise. All three versions trade the **next** day, so each looks correct at first glance:

```python
import numpy as np, pandas as pd

rng = np.random.default_rng(42)
r = pd.Series(rng.normal(0, 0.01, 2_000))
price = 100 * np.exp(r.cumsum())

def sharpe(x):
    return np.sqrt(252) * x.mean() / x.std()

def mean_reversion(z):
    pos = -np.sign(z).fillna(0)                  # short above the mean, long below
    return pos.shift(1).fillna(0) * r           # traded the next day: looks innocent

z_full = (price - price.mean()) / price.std()                          # full-sample stats
z_roll = (price - price.rolling(100).mean()) / price.rolling(100).std()
z_centered = (price - price.rolling(100, center=True).mean()) / price.rolling(100, center=True).std()

print("full-sample z-score  :", round(sharpe(mean_reversion(z_full)), 2))
print("centered rolling z   :", round(sharpe(mean_reversion(z_centered)), 2))
print("trailing rolling z   :", round(sharpe(mean_reversion(z_roll)), 2))
```

```text
full-sample z-score  : 0.2
centered rolling z   : 2.08
trailing rolling z   : -0.32
```

The centered window turns noise into a Sharpe of 2.08: its "mean" already contains the next 50 prices, so being below it predicts a rise. The honest trailing version loses a little, as it should on noise. The full-sample leak is smaller here, but it varies with the path — you cannot rely on it being small.

**Defences:** compute every feature with trailing windows only; write features as functions of "data up to time t" (the event-driven design of topic 34 enforces it); store `available_at` timestamps for slow data such as fundamentals; and test the pipeline by **truncating** the data — features computed on data up to date D must not change when you append later data.

> **Try it yourself:** Compute `z_roll` on `price.iloc[:1000]` and on the full `price`, then compare the first 1,000 values. They are identical. Do the same for `z_centered` and the last 49 values differ (on one run) — the truncation test catches it.

---

## 3. Survivorship bias

**Survivorship bias** comes from testing only on assets that still exist today. Delisted stocks, bankrupt companies, dead coins and expired futures vanish from many free datasets, and they are exactly the ones that lost the most.

Simulate 500 stocks for 10 years; a stock that falls 80% is delisted and its holders get nothing:

```python
import numpy as np

rng = np.random.default_rng(42)
n_stocks, years = 500, 10
mu, sigma, dt = 0.05, 0.50, 1 / 252                       # annual drift, volatility; daily steps
steps = rng.normal((mu - 0.5 * sigma**2) * dt, sigma * np.sqrt(dt), size=(252 * years, n_stocks))
paths = np.exp(np.cumsum(steps, axis=0))                  # every stock starts at 1.0

dead = (paths < 0.20).any(axis=0)                         # fell 80%: delisted, holders get ~0
final = np.where(dead, 0.0, paths[-1])

def cagr(growth):
    return growth ** (1 / years) - 1

print(f"stocks delisted         : {dead.sum()} of {n_stocks}")
print(f"all stocks (true)       : {cagr(final.mean()):6.2%} a year")
print(f"survivors only (biased) : {cagr(final[~dead].mean()):6.2%} a year")
```

```text
stocks delisted         : 238 of 500
all stocks (true)       :  8.83% a year
survivors only (biased) : 16.10% a year
```

Same stocks, same strategy (equal-weight buy and hold), and the survivor-only dataset nearly doubles the annual return. Strategies that buy beaten-down assets are hit hardest: in a survivor-only universe, every loser you bought eventually recovered, because the ones that did not are missing.

Where it hides in practice:

- Index membership: backtesting "S&P 500 stocks" using **today's** members. You need the **point-in-time constituents**, including companies later removed.
- Crypto: testing on coins listed on an exchange today ignores the hundreds that were delisted.
- Funds and strategies: a database of hedge-fund returns that drops funds when they close.

**Defences:** buy or build datasets that include delisted instruments (with their final prices and delisting returns), store index membership by date, and treat "free data from today's API" as survivor-biased until proven otherwise.

---

## 4. Data snooping and overfitting

**Overfitting** means fitting the noise in your sample rather than a pattern that will repeat. **Data snooping** is how it usually happens in trading: you (or your team, or the whole industry) try many ideas on the same data and keep the one that looks best.

The trap is that it does not feel like cheating. Each step is reasonable:

1. Try a moving-average crossover. Sharpe 0.4.
2. Add a volatility filter. 0.7.
3. Only trade Monday–Thursday "because Fridays are noisy". 1.1.
4. Tune the two lookbacks. 1.6.
5. Exclude 2020 "because COVID was special". 2.1.

Each choice used the **same** history to judge itself. After enough choices, you have described the past, not discovered a rule. This is sometimes called the **garden of forking paths**: even if you only ran the final version once, the choices behind it were shaped by looking at the data.

Things that count as "trials", even if you never wrote them down:

- Every parameter value in a grid search.
- Every feature you added and removed.
- Every time period or asset you excluded after seeing results.
- Every idea a colleague already tested on the same data (the published literature is one giant data-snooping exercise).

Topic 14 covered the statistics (multiple testing, p-values); topic 31 the López de Prado tools (purged cross-validation, deflated Sharpe ratio). Here we look at what it does to a backtest.

---

## 5. Demo: brute-forcing parameters on random data

Build a price that is **pure noise** — by construction no strategy has an edge. Then search 3,689 variants of a long/short moving-average crossover with a "trade only on these weekdays" filter:

```python
import itertools, time
import numpy as np, pandas as pd

rng = np.random.default_rng(42)
n = 2_000                                          # ~8 years of daily bars
r = pd.Series(rng.normal(0, 0.01, n))              # log returns of pure noise: no edge exists
price = 100 * np.exp(r.cumsum())
weekday = np.arange(n) % 5                         # Mon=0 ... Fri=4

def strat_returns(fast, slow, days):
    sig = np.sign(price.rolling(fast).mean() - price.rolling(slow).mean()).fillna(0)
    sig = sig.where(np.isin(weekday, days), 0)     # "only trade on these weekdays"
    return sig.shift(1).fillna(0) * r              # decided yesterday, earns today

def sharpe(x):
    return np.sqrt(252) * x.mean() / x.std()

ins, oos = slice(200, 704), slice(704, None)     # 2 years in-sample after warm-up, ~5 years out
day_sets = [d for k in range(1, 6) for d in itertools.combinations(range(5), k)]

t0 = time.perf_counter()
rows = []
for fast in range(2, 51, 4):
    for slow in range(20, 201, 20):
        if fast >= slow:
            continue
        for days in day_sets:
            x = strat_returns(fast, slow, days)
            rows.append((fast, slow, days, sharpe(x[ins]), sharpe(x[oos])))
res = pd.DataFrame(rows, columns=["fast", "slow", "days", "sharpe_in", "sharpe_out"])
print(f"tried {len(res)} variants in {time.perf_counter() - t0:.0f} s")
print(res.nlargest(5, "sharpe_in").round(2).to_string(index=False))
print("best in-sample   :", round(res.sharpe_in.max(), 2))
print("its out-of-sample:", round(res.loc[res.sharpe_in.idxmax(), "sharpe_out"], 2))
print("median out-of-sample, top 50 :", round(res.nlargest(50, "sharpe_in").sharpe_out.median(), 2))
print("median out-of-sample, all    :", round(res.sharpe_out.median(), 2))
print("corr(in, out) over all variants:", round(res.sharpe_in.corr(res.sharpe_out), 2))
```

```text
tried 3689 variants in 2 s
 fast  slow         days  sharpe_in  sharpe_out
   26    60       (0, 4)       1.49        0.53
    2    20         (4,)       1.48        0.61
   26    60    (0, 3, 4)       1.48        0.51
   26    60 (0, 2, 3, 4)       1.33        0.74
   26    60         (4,)       1.31        0.57
best in-sample   : 1.49
its out-of-sample: 0.53
median out-of-sample, top 50 : 0.22
median out-of-sample, all    : 0.26
corr(in, out) over all variants: 0.08
```

How to read it:

- The winner "trades only on Mondays and Fridays" with a 26/60 crossover and an in-sample Sharpe of 1.49. It has a story ready-made for a slide deck. It is noise.
- Out of sample, the top 50 in-sample variants did **no better than the average variant** (0.22 vs 0.26). Ranking by in-sample Sharpe carried no information; the correlation between in- and out-of-sample Sharpe across all variants is 0.08.
- Why is the out-of-sample Sharpe positive at all? That 5-year stretch of this random path happened to trend, and every trend rule profited a little. Comparing with "all variants" removes that period's luck — always compare a selected strategy with the **unselected** population, not with zero.

> **Common misconception:** "An out-of-sample test protects me, so I can try as many variants as I like." Only if you look at the out-of-sample data **once**. Check it after every tweak and it quietly becomes in-sample data too.

---

## 6. How luck grows with the number of trials

How high can the best Sharpe be when **nothing works**? Simulate N strategies with zero true edge, each with two years of daily returns, and record the best one; repeat 200 times:

```python
import numpy as np

rng = np.random.default_rng(42)
T, trials = 504, 200                       # 2 years of daily returns, 200 repetitions
for N in (1, 10, 100, 1_000):
    best = []
    for _ in range(trials):
        x = rng.normal(0, 0.01, size=(T, N))          # N strategies with zero true edge
        sr = np.sqrt(252) * x.mean(axis=0) / x.std(axis=0, ddof=1)
        best.append(sr.max())
    approx = np.sqrt(252 / T) * np.sqrt(2 * np.log(N)) if N > 1 else 0.0
    print(f"N = {N:>5}: average best Sharpe {np.mean(best):4.2f}   rule of thumb {approx:4.2f}")
```

```text
N =     1: average best Sharpe -0.07   rule of thumb 0.00
N =    10: average best Sharpe 1.08   rule of thumb 1.52
N =   100: average best Sharpe 1.78   rule of thumb 2.15
N =  1000: average best Sharpe 2.34   rule of thumb 2.63
```

With 1,000 independent tries on two years of data, the best **worthless** strategy shows an annualised Sharpe around 2.3 on average. The reasoning behind the rule of thumb, step by step:

1. The annualised Sharpe estimated from `T` daily returns has a standard error of about `sqrt(252 / T)` when the true Sharpe is near 0. For two years, `sqrt(252/504) = 0.71`.
2. The maximum of `N` independent standard normal draws grows roughly like `sqrt(2·ln N)`: 2.15 for N = 10, 3.72 for N = 1,000.
3. Multiply: for N = 1,000, `0.71 × 3.72 ≈ 2.63`. It overstates for small N, but the shape is right: luck grows slowly but without limit as you try more.

Two practical consequences:

- **Count your trials** and report them with the result. "Sharpe 1.5, best of 3,689 variants on 2 years" is a very different claim from "Sharpe 1.5, the only thing we tried".
- **Longer data shrinks luck** like `1/sqrt(T)`: eight years instead of two halves the noise in the Sharpe estimate.

The **deflated Sharpe ratio** (López de Prado and Bailey, topic 31) turns this into a formal test that adjusts for the number of trials, the sample length and fat tails.

---

## 7. Costs, slippage and unrealistic fills

A strategy can have a **real** edge and still be useless after costs. Give returns a small genuine positive autocorrelation and trade yesterday's direction — a high-turnover rule:

```python
import numpy as np, pandas as pd

rng = np.random.default_rng(42)
n, phi = 2_000, 0.10                               # small real edge: returns slightly autocorrelated
e = rng.normal(0, 0.01, n)
r = np.zeros(n)
for t in range(1, n):
    r[t] = phi * r[t - 1] + e[t]
r = pd.Series(r)

pos = np.sign(r).shift(1).fillna(0)                # follow yesterday's direction
turnover = pos.diff().abs().fillna(0)              # 2.0 when flipping long <-> short
print(f"position changes per year: {turnover.gt(0).mean() * 252:.0f}")

for bps in (0, 2, 5, 10):
    net = pos * r - turnover * bps / 1e4
    print(f"cost {bps:>2} bps per unit traded: Sharpe {np.sqrt(252) * net.mean() / net.std():5.2f}")
```

```text
position changes per year: 114
cost  0 bps per unit traded: Sharpe  1.76
cost  2 bps per unit traded: Sharpe  1.47
cost  5 bps per unit traded: Sharpe  1.04
cost 10 bps per unit traded: Sharpe  0.33
```

The edge is real (we built it in), but at 10 bps per unit traded most of it is gone. The rule of thumb: **annual cost ≈ turnover × cost per unit traded**. 114 flips a year, each trading 2 units of capital, at 10 bps is about 23% of capital a year — against a gross return of roughly the same order.

Cost and fill mistakes to look for in any backtest:

- No fees, or the best VIP fee tier instead of the one you will have.
- Trading at mid or last price instead of crossing the spread.
- Limit orders that fill on touch (topic 34).
- No borrow cost for shorts, no funding payments on perpetuals (topic 23).
- Fills on bars where the instrument was halted or had no volume.

---

## 8. Capacity and market impact

**Capacity** is the amount of capital a strategy can run before its own trading eats the edge. A backtest that trades $10 million in a stock that trades $5 million a day is fiction.

Market impact grows with order size. A common rule of thumb (topic 25) is the **square-root law**: `impact ≈ Y · σ_daily · sqrt(Q / V)`, with `Q` your order size, `V` daily volume, `σ_daily` daily volatility and `Y` a constant of order 1.

Worked example, `Y = 1`, daily vol 2%, daily volume $50 million:

| Order size Q | Q / V | sqrt(Q / V) | Impact ≈ 0.02 × sqrt | In bps |
|---|---|---|---|---|
| $1 million | 0.02 | 0.141 | 0.00283 | **28 bps** |
| $5 million | 0.10 | 0.316 | 0.00632 | **63 bps** |

If the strategy's expected gain per trade is 30 bps, a $1 million trade already breaks even and a $5 million trade loses money: capacity is below $1 million per trade in this name. Signs that a backtest ignores capacity: it trades small caps or illiquid coins heavily, its PnL comes from a few illiquid days, or its position is a large fraction of daily volume.

---

## 9. Regime change

Markets change: volatility regimes, interest rates, market structure, participants, exchange rules. A backtest that only covers one regime tells you how the strategy behaves in that regime.

Real patterns, described generally:

- **Short-volatility strategies** earned steady returns for years, then lost most of their capital in days when volatility spiked (for example in February 2018, when some inverse-VIX products collapsed in a single session).
- **Pairs and stat-arb** relationships hold for years and then break when one company changes business, merges or faces a shock (topic 29).
- **Crypto funding and basis** trades behave differently in bull markets (high positive funding) and bear markets (low or negative funding).
- **Market structure changes**: decimalisation, new fee schedules, a new tick size or the arrival of faster competitors can remove an intraday edge overnight.

Defences:

- Test across **several regimes** (calm and volatile, rising and falling rates, bull and bear), and report results **per regime**, not only the total.
- Prefer strategies with an **economic reason** to work (a risk premium, a behavioural bias, a structural flow). A pattern with no story is more likely noise.
- Expect decay: once an edge is known, others trade it. Monitor live performance against the backtest and have kill criteria (topic 38).

---

## 10. In-sample, out-of-sample and walk-forward analysis

The basic defence is to **hold data back**:

- **In-sample (IS)** data is used to develop and tune.
- **Out-of-sample (OOS)** data is used once, at the end, to check.

A single split wastes data and depends on where you cut. **Walk-forward analysis** repeats the split through time, the way you would actually trade: fit on the past window, trade the next window untouched, roll forward.

```text
time ------------------------------------------------------------->
[ train 2y ][test 6m]
      [ train 2y ][test 6m]
            [ train 2y ][test 6m]
                  ...            OOS = all test windows stitched together
```

Run it on two series: pure noise, and returns with a small real edge. The strategy family is "follow the sign of the last L days", choosing L from a grid, with 2 bps costs:

```python
import numpy as np, pandas as pd

def make_returns(phi, n=2_000, seed=42):
    rng = np.random.default_rng(seed)
    e = rng.normal(0, 0.01, n)
    r = np.zeros(n)
    for t in range(1, n):
        r[t] = phi * r[t - 1] + e[t]
    return pd.Series(r)

def momentum(r, lookback, bps=2):
    pos = np.sign(r.rolling(lookback).sum()).shift(1).fillna(0)
    return pos * r - pos.diff().abs().fillna(0) * bps / 1e4

def sharpe(x):
    return np.sqrt(252) * x.mean() / x.std()

def walk_forward(r, grid, train=504, test=126):
    oos, chosen = [], []
    for start in range(train, len(r) - test + 1, test):
        fit = slice(start - train, start)                 # past 2 years only
        best = max(grid, key=lambda L: sharpe(momentum(r, L)[fit]))
        chosen.append(best)
        oos.append(momentum(r, best).iloc[start:start + test])   # next 6 months, untouched
    return pd.concat(oos), chosen

grid = [1, 2, 3, 5, 10, 20, 40, 60]
for name, phi in (("pure noise", 0.0), ("small real edge", 0.10)):
    r = make_returns(phi)
    oos, chosen = walk_forward(r, grid)
    best_full = max(sharpe(momentum(r, L)) for L in grid)
    print(f"{name:16s} best full-sample Sharpe {best_full:5.2f} | "
          f"walk-forward OOS Sharpe {sharpe(oos):5.2f} | lookbacks chosen {chosen}")
```

```text
pure noise       best full-sample Sharpe  0.55 | walk-forward OOS Sharpe  0.04 | lookbacks chosen [1, 1, 1, 1, 40, 1, 3, 3, 3, 5, 10]
small real edge  best full-sample Sharpe  1.47 | walk-forward OOS Sharpe  0.95 | lookbacks chosen [1, 1, 1, 1, 1, 1, 2, 2, 3, 3, 10]
```

On noise, the best full-sample Sharpe (0.55) collapses to 0.04 walk-forward. With a real edge, walk-forward keeps a solid 0.95 — lower than the full-sample 1.47, which is normal, because full-sample selection always flatters. The walk-forward number is the one to believe.

Practical rules:

- The **whole pipeline** goes inside the loop: feature selection, parameter tuning, even the choice of strategy family. Tuning anything on the full sample first leaks.
- Leave a **final holdout** (for example the last year) that nobody looks at until the very end.
- For ML models with overlapping labels, use **purged and embargoed** splits (topic 31); plain k-fold leaks on time series.

---

## 11. Parameter stability

A real effect usually works for a **range** of nearby parameters — a plateau. An overfit one works at a single sharp peak and fails next door. Compare the two halves of each series across lookbacks (reusing the functions above):

```python
noise, edge = make_returns(0.0), make_returns(0.10)
print("lookback  " + "  ".join(f"{L:>5}" for L in grid))
for name, r in (("noise", noise), ("edge", edge)):
    halves = [r.iloc[:1000], r.iloc[1000:]]
    for i, h in enumerate(halves, 1):
        print(f"{name:5s} H{i}  " + "  ".join(f"{sharpe(momentum(h, L)):5.2f}" for L in grid))
```

```text
lookback      1      2      3      5     10     20     40     60
noise H1   0.84  -0.00  -0.07  -0.16  -0.20  -0.18   0.19  -0.39
noise H2  -0.36   0.07   0.25   0.33   0.53   0.67   1.00   0.89
edge  H1   2.22   1.05   0.42   0.38   0.16   0.09   0.29  -0.17
edge  H2   0.75   1.07   1.20   0.78   0.87   0.77   1.27   1.13
```

- **Noise:** the first half's best lookback (1 day, Sharpe 0.84) is the second half's **worst** (−0.36). The ranking flips. That is what overfitting looks like.
- **Edge:** short lookbacks (1–3 days, where we planted the effect) are positive in **both** halves, and their neighbours are positive too. The second half also rewards long lookbacks — that half of the path happened to trend, a reminder that one good half proves little.

Habits that follow: look at the whole parameter surface (a heatmap for two parameters), prefer the centre of a plateau over the highest peak, and be suspicious when the best value sits alone at the edge of the grid.

---

## 12. The "too good to be true" checklist

Before anyone allocates money, walk the backtest through these questions:

| Check | Red flag |
|---|---|
| Sharpe ratio | Above ~2 for a daily strategy, or above ~3 anywhere outside market making/HFT |
| Equity curve | Almost no drawdowns, or a straight line |
| Trials | Nobody can say how many variants were tried |
| Look-ahead | Centered windows, full-sample normalisation, same-bar fills, no truncation test |
| Universe | Today's constituents or today's listed coins |
| Costs | No fees, mid-price fills, no borrow or funding costs, fill-on-touch limit orders |
| Capacity | Positions large relative to daily volume, PnL concentrated in illiquid names |
| Stability | A sharp, isolated optimum; results flip between halves |
| Out of sample | No walk-forward, or OOS data looked at many times |
| Regimes | Only one market regime covered; results not broken down by year |
| Economics | No explanation of who loses money to this strategy, and why |
| Concentration | Most PnL from a handful of days or trades |

> **Interview angle:** "A candidate's backtest shows Sharpe 4 on daily US equities. What do you check?" Walk the checklist out loud: look-ahead (truncation test), survivorship (point-in-time universe), number of trials and the expected best Sharpe under the null, costs and capacity, walk-forward results and parameter stability, then per-year and per-regime breakdowns. Interviewers want the scepticism, not a verdict.

---

## 13. Practice exercises

### Exercise 1 — Expected luck by hand

You tried 200 parameter combinations on 3 years (756 days) of daily data. Using the rule of thumb, roughly what best Sharpe would you expect from pure luck?

**Answer:** `sqrt(252/756) = 0.577`, `sqrt(2·ln 200) = sqrt(10.60) = 3.26`. Product ≈ **1.88**. A best-of-200 Sharpe of 1.9 is what noise produces; it is not evidence of an edge by itself.

### Exercise 2 — Find the look-ahead

```python
df["ma"] = df["close"].rolling(20, center=True).mean()
df["pos"] = np.where(df["close"] < df["ma"], 1, -1)
df["pnl"] = df["pos"].shift(1) * df["close"].pct_change()
```

The `shift(1)` is there. Where is the leak?

**Answer:** `center=True` makes the 20-bar average use the next 10 bars. The shift only delays the trade by one bar; the signal itself already knows the future. Use a trailing window (`center=False`, the default). In section 2 the same mistake turned noise into a Sharpe of 2.08.

### Exercise 3 — Survivorship in a universe

A researcher downloads the current S&P 500 member list and backtests a "buy the 50 worst performers of last year" strategy from 2010 to 2025. What is wrong, and how do you fix it?

**Answer:** The universe contains only companies that are members **today** — survivors, many of which recovered from bad years. Companies that kept falling were removed from the index or went bankrupt and are missing, so "buy the losers" looks much better than it was. Use point-in-time index membership for each date and include delisted stocks with their delisting returns.

### Exercise 4 — Costs by hand

A strategy earns 12% a year before costs. It trades 100 times its capital a year (one-way notional), and each unit traded costs 5 bps. What is the net return?

**Answer:** Cost ≈ 100 × 0.0005 = **5%** of capital a year. Net ≈ 12% − 5% = **7%**. Halving turnover to 50× would save 2.5% a year — often the cheapest "alpha" available.

### Exercise 5 — Capacity by hand

With `impact ≈ σ_daily · sqrt(Q/V)`, daily vol 2% and daily volume $50 million, what is the impact of a $5 million order? If the strategy expects 40 bps per trade, is $5 million viable?

**Answer:** `Q/V = 0.1`, `sqrt(0.1) = 0.316`, impact ≈ 0.02 × 0.316 = 0.0063 ≈ **63 bps**. That exceeds the 40 bps expected gain, so no: the trade loses money on average. At $1 million the impact is about 28 bps, leaving roughly 12 bps.

### Exercise 6 — Shorter training windows

Change `walk_forward` to train on 1 year (`train=252`) instead of 2. What happens on both series?

**Answer:**

```python
for name, phi in (("pure noise", 0.0), ("small real edge", 0.10)):
    oos, chosen = walk_forward(make_returns(phi), grid, train=252)
    print(f"{name:16s} 1-year training: walk-forward OOS Sharpe {sharpe(oos):5.2f}, chosen {chosen}")
```

```text
pure noise       1-year training: walk-forward OOS Sharpe -0.21, chosen [1, 1, 1, 3, 60, 10, 3, 2, 2, 3, 5, 5, 20]
small real edge  1-year training: walk-forward OOS Sharpe  0.74, chosen [1, 1, 1, 5, 60, 1, 3, 2, 2, 3, 5, 5, 60]
```

Both get worse (0.04 → −0.21 and 0.95 → 0.74). A shorter window gives noisier parameter choices — notice the jumps to 60 even on the series with a short-horizon edge. The window length is itself a parameter, and choosing it by looking at these numbers would be one more trial.

### Exercise 7 — Interview: Sharpe 4

"A backtest of a daily equity long/short strategy shows Sharpe 4.0 over 2015–2024 with a max drawdown of 3%. What do you ask?"

**Answer (outline):** How many variants were tried, and what is the expected best Sharpe under the null for that many trials and 10 years? Is the universe point-in-time, with delisted names? Are features trailing-only, and does a truncation test pass? What fill price (close of the signal day?), what costs, borrow fees and shorting constraints? What is the turnover and capacity relative to daily volume? What does walk-forward show, and is the optimum a plateau? Per-year results, and how much PnL comes from the top 10 days? Finally, what is the economic story — who is on the other side?

---

## 14. Summary

- Backtest errors are **asymmetric**: almost all of them make results look better.
- **Look-ahead** hides in centered windows, full-sample statistics, late data and universe selection; use trailing features, point-in-time data and a truncation test.
- **Survivorship**: in our simulation, dropping 238 delisted stocks raised the annual return from 8.83% to 16.10%. Use datasets with dead instruments and point-in-time membership.
- **Overfitting**: on pure noise, the best of 3,689 variants reached Sharpe 1.49 in-sample, and the top variants did no better than average out of sample. The best of 1,000 zero-edge strategies averages Sharpe ≈ 2.3 on two years. Count and report trials.
- **Costs and capacity** can erase a real edge: Sharpe 1.76 became 0.33 at 10 bps; the square-root law limits size.
- **Regimes change**: test across regimes, prefer economically motivated edges, expect decay.
- Defend with **walk-forward analysis**, a final holdout, **parameter plateaus**, and the "too good to be true" checklist.

### Key terms

| Term | Plain meaning |
|---|---|
| Look-ahead bias | Using information not available at decision time |
| Point-in-time data | Data as it was known on each historical date |
| Survivorship bias | Testing only on assets that still exist |
| Data snooping | Trying many ideas on the same data and keeping the best |
| Overfitting | Fitting noise in the sample instead of a repeatable pattern |
| In-sample / out-of-sample | Data used to build the strategy / data held back to test it |
| Walk-forward analysis | Repeated fit-on-past, test-on-next-window through time |
| Parameter stability | Results stay good for nearby parameter values |
| Capacity | Capital a strategy can run before impact eats the edge |
| Regime change | A shift in market behaviour that breaks past relationships |

### Further reading

- Marcos López de Prado, *Advances in Financial Machine Learning* — chapters on backtest overfitting and the deflated Sharpe ratio.
- Bailey, Borwein, López de Prado and Zhu, "Pseudo-Mathematics and Financial Charlatanism" (2014), on backtest overfitting.
- Ernest Chan, *Quantitative Trading* — the backtesting pitfalls chapter.

Next: **36 — Distributed backtesting**, where we run thousands of backtests in parallel — and must count every one of them.
