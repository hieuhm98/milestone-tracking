# Risk Management: VaR, Expected Shortfall & Kelly

## 1. Why risk management is a quant developer's job

It is 3 a.m. and Bitcoin drops 12% in forty minutes. Your firm runs six strategies that "have nothing to do with each other": a BTC trend follower, an ETH basis trade, an altcoin mean-reversion book, and three equity strategies that are flat overnight. By 3:40 all three crypto books are losing at once, the exchange raises margin requirements, and the question on the call is simple: **how much can we lose from here, and what do we cut first?**

The answers come from code: the position and exposure service, the VaR engine, the pre-trade limits, and the sizing logic inside each strategy. A quant developer builds and runs that code. Researchers decide *what* to trade; risk management decides *how much*, and *when to stop*.

This topic covers exposure and limits, **Value at Risk** and **Expected Shortfall**, stress tests, position sizing, the **Kelly criterion**, and what stop-losses really cost.

> **Not investment advice.** Everything here is simulated and simplified. Real-money trading needs hard risk limits, tested kill switches and people who can say no.

---

## 2. Exposure, leverage and position limits

Start with the simplest numbers, computed from positions and current prices:

- **Exposure** of a position = its market value (notional), signed: long positive, short negative.
- **Gross exposure** = sum of absolute exposures. **Net exposure** = sum of signed exposures.
- **Gross leverage** = gross exposure / equity. **Net leverage** = net exposure / equity.

Worked example. Equity is $1M:

| Position | Exposure |
|---|---|
| Long tech stock | +$800k |
| Long QQQ | +$500k |
| Short SPY | −$600k |
| Long BTC perp | +$200k |

Gross = 0.8 + 0.5 + 0.6 + 0.2 = **$2.1M** → gross leverage 2.1×. Net = 0.8 + 0.5 − 0.6 + 0.2 = **$0.9M** → net leverage 0.9×. The book looks "mostly hedged", but the short SPY hedges a tech-heavy long book only partly, and the BTC position is not hedged at all.

Typical limits a risk module enforces, both **pre-trade** (reject the order) and **post-trade** (alert, reduce):

| Limit | Example | Protects against |
|---|---|---|
| Max position per instrument | $500k or 5% of ADV | Concentration, illiquid exits |
| Max gross leverage | 3× | Total size of the book |
| Max net exposure | ±50% of equity | Directional market moves |
| Sector / asset-class caps | crypto ≤ 25% of gross | Hidden common factors |
| Max order size and price collar | ≤ $100k, within 2% of mid | Fat-finger and runaway algos |
| Daily loss limit | −2% of equity → stop trading | A bad day turning into a disaster |

Limits are cheap and robust, the first line of defence, but they do not say how much a portfolio might lose. That is VaR's job.

---

## 3. Value at Risk: the idea

**Value at Risk (VaR)** answers: "What loss will we not exceed with X% confidence over horizon H?"

> 1-day 99% VaR = $1M means: on 99 days out of 100 (in the model), the daily loss should be smaller than $1M. On the remaining 1 day in 100, it can be larger, by an amount VaR does not tell you.

Three choices define a VaR number: the **confidence level** (95%, 99%), the **horizon** (1 day, 10 days) and the **method** (historical, parametric, Monte Carlo). Change any of them and the number changes, so a VaR report always states all three.

```text
 frequency of daily PnL
        |            ****
        |          ********
        |        ************
        |      ****************
        |  ..********************
        |..  |                     *****....
        +----+-----------------+-------------> PnL
           -VaR(99%)           0
        <-1%->
        worst 1% of days: VaR says where it starts, not how bad it gets
```

VaR is good for one comparable number across desks and for setting and monitoring risk budgets. It is not a worst case; section 7 adds Expected Shortfall to look inside the tail.

---

## 4. Historical VaR

**Historical VaR** takes the actual past returns (say, the last 1,000 days), applies them to *today's* positions, and reads the loss at the chosen quantile. No distribution is assumed: fat tails and skew in the history are kept.

The code below creates four years of fat-tailed daily returns for a $10M portfolio (Student-t with 3 degrees of freedom, scaled to 1.2% daily std) and compares historical and parametric VaR. Expected Shortfall (ES) is computed too; section 7 explains it.

```python
import numpy as np
from scipy import stats

rng = np.random.default_rng(42)
value = 10_000_000                                   # $10M portfolio
daily_vol = 0.012
# 4 years of fat-tailed daily returns (Student-t, 3 dof, scaled to 1.2% std)
r = daily_vol * rng.standard_t(3, 1000) / np.sqrt(3)
pnl = value * r

for conf in [0.95, 0.99]:
    q = np.quantile(pnl, 1 - conf)                   # loss threshold (negative)
    hist_var = -q
    es = -pnl[pnl <= q].mean()                       # average loss beyond VaR
    z = stats.norm.ppf(conf)
    param_var = z * pnl.std()
    print(f"{conf:.0%}  historical VaR ${hist_var:9,.0f}  ES ${es:9,.0f}  "
          f"parametric VaR ${param_var:9,.0f}  (z = {z:.3f})")
print(f"worst day in sample: ${-pnl.min():,.0f}")
```

```text
95%  historical VaR $  182,778  ES $  288,051  parametric VaR $  192,148  (z = 1.645)
99%  historical VaR $  341,193  ES $  463,588  parametric VaR $  271,759  (z = 2.326)
worst day in sample: $633,344
```

At 95% the two methods agree well. At 99% the normal-based parametric VaR is about 20% too low, because the real (here: simulated fat-tailed) distribution has more extreme days than a normal one. And the worst day in the sample is almost twice the 99% VaR.

Weaknesses of historical VaR:

- It only knows its window: four calm years contain no crash, so VaR is low exactly before one.
- With 1,000 days, the 99% quantile rests on about 10 observations; it jumps when an old bad day leaves the window.
- Every instrument needs history; new listings have none.

---

## 5. Parametric (variance–covariance) VaR

**Parametric VaR** assumes returns are normal with a known covariance matrix. Then:

`VaR = z × σ_portfolio`, with `σ_portfolio = sqrt(xᵀ Σ x)`

where `x` is the vector of dollar positions, `Σ` the covariance of daily returns, and `z` the normal quantile: **1.645** at 95%, **2.326** at 99%.

Single position by hand: $5M with 2% daily vol at 95%: VaR = 1.645 × 0.02 × 5,000,000 = **$164,500**.

Two positions: $6M in asset A (1.5% daily vol) and $4M in asset B (2.5%), correlation 0.3.

`σ² = 6² × 0.015² + 4² × 0.025² + 2 × 6 × 4 × 0.3 × 0.015 × 0.025` (in $M²) = 0.0081 + 0.0100 + 0.0054 = 0.0235, so σ = $0.1533M.

```python
import numpy as np
from scipy import stats

pos = np.array([6_000_000, 4_000_000])          # $ in asset A and asset B
vol = np.array([0.015, 0.025])                  # daily volatilities
corr = np.array([[1.0, 0.3],
                 [0.3, 1.0]])
cov = np.outer(vol, vol) * corr                  # covariance of daily returns

sigma_p = np.sqrt(pos @ cov @ pos)              # $ std of daily portfolio PnL
z = stats.norm.ppf(0.99)
print(f"portfolio daily std   ${sigma_p:,.0f}")
print(f"99% 1-day VaR         ${z * sigma_p:,.0f}")
print(f"sum of single VaRs    ${z * (pos * vol).sum():,.0f}  (no diversification)")
print(f"99% 10-day VaR (sqrt) ${z * sigma_p * np.sqrt(10):,.0f}")

# Monte Carlo: normal vs fat-tailed (multivariate t, 4 dof) with the same covariance
rng = np.random.default_rng(42)
n = 200_000
L = np.linalg.cholesky(cov)
z_norm = rng.standard_normal((n, 2)) @ L.T
w = np.sqrt(rng.chisquare(4, n) / 4)[:, None]    # common scale -> joint fat tails
z_t = (rng.standard_normal((n, 2)) @ L.T) / w * np.sqrt(2 / 4)   # t(4) var = 2
for name, sims in [("MC normal", z_norm), ("MC t(4)", z_t)]:
    pnl = sims @ pos
    var = -np.quantile(pnl, 0.01)
    es = -pnl[pnl <= -var].mean()
    print(f"{name:9s}  99% VaR ${var:,.0f}  ES ${es:,.0f}")
```

```text
portfolio daily std   $153,297
99% 1-day VaR         $356,622
sum of single VaRs    $442,006  (no diversification)
99% 10-day VaR (sqrt) $1,127,739
MC normal  99% VaR $355,035  ES $406,751
MC t(4)    99% VaR $404,617  ES $561,966
```

In the first block, diversification (correlation 0.3) cuts VaR from $442k (sum of the two) to $357k. The **square-root-of-time rule** scales 1-day VaR to 10 days by sqrt(10) ≈ 3.16, assuming independent returns and constant positions: an approximation.

Parametric VaR is fast (one matrix product) and splits neatly into per-position contributions, but it assumes normality and handles options badly, since their PnL is not linear.

---

## 6. Monte Carlo VaR

**Monte Carlo VaR** simulates many possible next-day scenarios from a model, re-prices the portfolio in each and reads the quantile of the simulated PnL. It is the most flexible method: any distribution, any correlation structure, and full re-pricing of non-linear instruments such as options.

The second block of the code above is a Monte Carlo VaR for the same two-asset portfolio:

- With **normal** scenarios (correlated through the Cholesky factor `L` of the covariance, so `L @ Lᵀ = Σ`), it reproduces the parametric answer: $355k vs $357k.
- With a **multivariate Student-t** with 4 degrees of freedom and the *same* covariance, the 99% VaR rises to $405k and the ES to $562k. Dividing both assets by one common random scale `w` makes them crash together, which is closer to how markets behave.

Its traps: it is only as good as the model (garbage in, very precise garbage out); it needs many paths for a stable tail (the 1% tail of 200,000 paths has 2,000 points, of 1,000 paths only 10); and full re-pricing of a large options book is expensive, a classic job for distributed compute (topic 36).

| Method | Assumes | Speed | Fat tails | Options |
|---|---|---|---|---|
| Historical | The past window repeats | Fast | Yes, if they are in the window | Yes, with re-pricing |
| Parametric | Normal returns, linear positions | Fastest | No | Poorly |
| Monte Carlo | Your simulation model | Slowest | If the model has them | Yes |

---

## 7. Expected Shortfall (CVaR)

**Expected Shortfall (ES)**, also called **CVaR** (conditional VaR), is the **average loss on the days worse than VaR**:

`ES_99% = mean(loss | loss ≥ VaR_99%)`

In the historical example, 99% VaR was $341k but ES was $464k: once you are in the bad 1%, the average loss is a third larger than the threshold.

Why risk managers and regulators prefer ES:

- It looks **inside the tail**, so a strategy that sells crash insurance cannot hide its rare huge loss behind a small VaR.
- It is **subadditive**: the ES of two books combined is never more than the sum of their ES. VaR can break this, so merging two books can *raise* VaR, which punishes diversification.

The classic counter-example (exercise 7 works it through): two independent bonds, each with a 4% chance of losing $100. Each has a 95% VaR of $0, because the loss probability is below 5%. Together, the chance of at least one default is 7.84%, so the portfolio's 95% VaR is $100 > $0 + $0.

The Basel Committee's market-risk framework for banks (the Fundamental Review of the Trading Book, FRTB) moved from 99% VaR to **97.5% Expected Shortfall** for its internal-model approach, partly for these reasons. Check the current rules for your jurisdiction if you work on regulatory capital.

> **Common misconception:** "VaR is the most we can lose." VaR is where the bad tail *starts*. On the worst days the loss can be several times larger, as the worst day in section 4 ($633k vs a $341k VaR) shows.

---

## 8. Stress tests and correlation in a crash

VaR is built from "normal" history and a covariance matrix. Crashes break both: volatility jumps and **correlations rise towards 1**, so the diversification your VaR relied on disappears when you need it most.

For an equal-weight portfolio of `n` assets, each with vol `σ` and pairwise correlation `ρ`, the portfolio vol is `σ × sqrt(ρ + (1 − ρ) / n)`.

```python
import numpy as np

def port_vol(vol, rho, n):
    """Daily vol of an equal-weight portfolio of n assets with equal vol and correlation."""
    return vol * np.sqrt(rho + (1 - rho) / n)

n = 10
calm = port_vol(0.01, 0.2, n)
crisis = port_vol(0.03, 0.8, n)
print(f"calm   (vol 1%, corr 0.2): portfolio vol {calm:.3%}")
print(f"crisis (vol 3%, corr 0.8): portfolio vol {crisis:.3%}  -> x{crisis / calm:.1f}")

# Check by simulation: VaR estimated in calm times vs losses in a crisis
rng = np.random.default_rng(42)
def simulate(vol, rho, days):
    cov = vol ** 2 * (rho * np.ones((n, n)) + (1 - rho) * np.eye(n))
    return rng.multivariate_normal(np.zeros(n), cov, days).mean(axis=1)

calm_r = simulate(0.01, 0.2, 750)
crisis_r = simulate(0.03, 0.8, 20)
var99 = -np.quantile(calm_r, 0.01)
print(f"99% VaR from calm history: {var99:.2%} of portfolio")
print(f"crisis days worse than that VaR: {(crisis_r < -var99).sum()} of 20")
```

```text
calm   (vol 1%, corr 0.2): portfolio vol 0.529%
crisis (vol 3%, corr 0.8): portfolio vol 2.717%  -> x5.1
99% VaR from calm history: 1.13% of portfolio
crisis days worse than that VaR: 5 of 20
```

Volatility tripled, but portfolio risk went up **5.1 times**, because correlation rose too. A "1-in-100-day" VaR was broken on 5 of 20 crisis days.

That is why VaR is always paired with **stress tests**: "what is our PnL if…" scenarios applied to today's positions:

| Scenario type | Example |
|---|---|
| Historical replay | Re-run a past crash day or week on today's book |
| Hypothetical shock | BTC −25%, ETH −35%, alts −50%, funding spikes, in one hour |
| Factor shock | Equities −10% with all pairwise correlations set to 0.9 |
| Liquidity shock | Spreads ×5 and half of book depth gone while you unwind |
| Operational | Main exchange unreachable for 30 minutes with open positions |

Stress results do not come with a probability. They answer "can we survive this?", and the response is a limit: "no scenario may lose more than 15% of equity".

---

## 9. Position sizing: fixed fractional and volatility targeting

A good signal with bad sizing still blows up. Two simple, widely used methods:

### Fixed fractional (risk per trade)

Risk a fixed fraction of equity on each trade, measured from entry to the stop-loss:

`shares = (equity × risk_fraction) / (entry − stop)`

Equity $100k, risk 1% per trade = $1,000. Entry $50, stop $47.50 (5% below): risk per share $2.50 → **400 shares**, a $20,000 position. If the stop is hit cleanly you lose $1,000. Note "cleanly": gaps can make the loss larger (section 11).

### Volatility targeting

Scale the position so the strategy runs at a constant target volatility:

`weight_t = target_vol / estimated_vol_(t−1)`

A 40%-vol asset with a 10% target gets a weight of 0.25. The estimate must use **only past data** (the `shift(1)` below) and the weight is capped to limit leverage.

```python
import numpy as np
import pandas as pd

rng = np.random.default_rng(42)
# Asset whose daily vol switches between calm (1%) and stormy (3%) regimes
vol = np.repeat([0.01, 0.03, 0.01, 0.03], 250)
r = pd.Series(rng.normal(0.0003, vol))

target = 0.10                                         # 10% annual vol target
est = r.ewm(span=20).std().shift(1) * np.sqrt(252)    # yesterday's estimate only
weight = (target / est).clip(upper=2.0)               # cap leverage at 2x
scaled = weight * r

regime = pd.Series(np.repeat(["calm", "storm", "calm", "storm"], 250))
out = pd.DataFrame({"unscaled": r, "vol_targeted": scaled, "regime": regime}).iloc[40:]
print((out.groupby("regime")[["unscaled", "vol_targeted"]].std() * np.sqrt(252)).round(3))
print(f"average weight: calm {weight[regime == 'calm'].mean():.2f}, "
      f"storm {weight[regime == 'storm'].mean():.2f}")
```

```text
        unscaled  vol_targeted
regime                        
calm       0.159         0.103
storm      0.472         0.111
average weight: calm 0.66, storm 0.23
```

Unscaled, realised vol swings from 16% to 47%. Vol-targeted, it stays near 10–11% in both regimes: the average weight drops from 0.66 in calm periods to 0.23 in storms, automatically. The EWMA needs a few weeks to adapt after each regime change, so risk briefly overshoots; that lag is the price of using only past data.

---

## 10. The Kelly criterion

Fixed fractional and vol targeting say *how* to scale, not *how big* is optimal. The **Kelly criterion** answers: what fraction of wealth to bet to **maximise long-run growth** of wealth (the expected log of wealth).

### Derivation for a simple bet

You win `b` per $1 risked with probability `p`, and lose the $1 with probability `q = 1 − p`. Betting fraction `f` of wealth, each bet multiplies wealth by `(1 + b·f)` or `(1 − f)`. The expected log growth per bet is:

`g(f) = p × ln(1 + b·f) + q × ln(1 − f)`

Set the derivative to zero:

`p·b / (1 + b·f) − q / (1 − f) = 0`  →  `p·b·(1 − f) = q·(1 + b·f)`  →  **`f* = p − q / b`**

Example: a coin that wins 60% of the time at even odds (`b = 1`): f* = 0.6 − 0.4 = **0.20**, bet 20% of wealth each time.

```python
import numpy as np

p, b = 0.6, 1.0                       # win probability, net odds (win b per 1 risked)
q = 1 - p
f_star = p - q / b                    # Kelly fraction
print(f"Kelly fraction f* = {f_star:.2f}")

def growth(f):
    """Expected log growth per bet when betting fraction f of wealth."""
    return p * np.log(1 + b * f) + q * np.log(1 - f)

for f in [0.05, 0.10, 0.20, 0.30, 0.40]:
    print(f"f = {f:.2f}: growth per bet {growth(f):+.4f}  "
          f"({growth(f) / growth(f_star):5.0%} of Kelly)")

# Simulate 1,000 gamblers making 500 bets each
rng = np.random.default_rng(42)
wins = rng.random((1000, 500)) < p
for f in [0.10, 0.20, 0.40]:
    mult = np.where(wins, 1 + b * f, 1 - f)
    wealth = mult.cumprod(axis=1)
    final = wealth[:, -1]
    hit_half = (wealth.min(axis=1) <= 0.5).mean()
    print(f"f = {f:.2f}: median final x{np.median(final):10,.1f}   "
          f"paths that fell to half: {hit_half:5.1%}")
```

```text
Kelly fraction f* = 0.20
f = 0.05: growth per bet +0.0088  (  43% of Kelly)
f = 0.10: growth per bet +0.0150  (  75% of Kelly)
f = 0.20: growth per bet +0.0201  ( 100% of Kelly)
f = 0.30: growth per bet +0.0147  (  73% of Kelly)
f = 0.40: growth per bet -0.0024  ( -12% of Kelly)
f = 0.10: median final x   2,256.6   paths that fell to half: 11.2%
f = 0.20: median final x  35,355.9   paths that fell to half: 46.7%
f = 0.40: median final x       0.7   paths that fell to half: 93.6%
```

Two lessons:

1. **Over-betting is worse than under-betting.** At twice Kelly (0.40) growth is *negative*: the median gambler loses on a positive-edge bet.
2. **Half-Kelly keeps 75% of the growth** (0.0150 vs 0.0201) while the share of paths that ever halve drops from 47% to 11%.

### Continuous version for a strategy

For a strategy with annual excess return `μ` and volatility `σ` (roughly normal returns), the Kelly leverage is `f* = μ / σ²`, and the growth rate at leverage `f` is about `f·μ − f²σ²/2`. With μ = 8% and σ = 20%: f* = 0.08 / 0.04 = **2.0** (2× leverage), growth 0.16 − 0.08 = 8% a year; at half-Kelly (1×): 0.08 − 0.02 = 6%, again 75%.

In practice `μ` is estimated with large error (topic 26: a Sharpe from three years of data is very uncertain), and over-estimating it pushes you into the over-betting zone. That is the main reason practitioners use **half-Kelly or less**, plus hard leverage caps.

> **Interview angle:** "You can bet on a coin that lands heads 60% of the time at even odds, 100 times. How much do you bet each time?" Derive f* = p − q = 20%, explain log-growth, then say you would bet less (e.g. 10%) because of estimation error and drawdown tolerance.

---

## 11. Stop-losses and what they cost

A **stop-loss** closes a position when its loss reaches a threshold. It feels like pure protection. The simulation below tests it on trades with **no edge** (driftless, fat-tailed daily returns, 20-day holds), with and without a −5% stop that exits at the close of the day the threshold is crossed:

```python
import numpy as np

rng = np.random.default_rng(42)
n_trades, hold = 100_000, 20
# Driftless daily returns with fat tails (2% daily vol): no edge either way
r = 0.02 * rng.standard_t(4, (n_trades, hold)) / np.sqrt(2)
path = np.cumprod(1 + r, axis=1) - 1                  # trade return after each day

no_stop = path[:, -1]
stop = -0.05
hit = path <= stop
first = np.where(hit.any(axis=1), hit.argmax(axis=1), hold - 1)
with_stop = path[np.arange(n_trades), first]          # exit at that day's close
cost = 0.001 * hit.any(axis=1)                        # 10 bps extra to exit on a stop

for name, x in [("no stop", no_stop), ("stop -5%", with_stop),
                ("stop -5% + cost", with_stop - cost)]:
    print(f"{name:16s} mean {x.mean():+.4f}  std {x.std():.4f}  "
          f"1% worst {np.quantile(x, 0.01):+.3f}  worst {x.min():+.3f}")
print(f"stopped out: {hit.any(axis=1).mean():.1%} of trades")
```

```text
no stop          mean +0.0002  std 0.0893  1% worst -0.200  worst -0.845
stop -5%         mean +0.0001  std 0.0786  1% worst -0.115  worst -0.844
stop -5% + cost  mean -0.0004  std 0.0790  1% worst -0.116  worst -0.845
stopped out: 46.5% of trades
```

What this shows:

- **A stop does not create edge.** On a driftless series the mean stays near zero; after the extra exit cost it is slightly negative.
- **It reshapes the distribution**: the 1% worst trade improves from −20% to −11.5%, and the std falls.
- **It is not a guarantee**: losses far beyond −5% still happen because the price **gaps** through the stop between checks (the worst trade is −84% with or without the stop, a single extreme day). Weekend gaps, exchange outages and thin books do this in real life.
- **It trades a lot**: 46.5% of trades were stopped out, paying costs and often exiting just before the price recovered.

On mean-reverting series stops tend to hurt (you sell the bottom of a move that would revert); on trending ones they can help. Decide with a backtest that includes costs and gaps. Portfolio-level controls (vol targeting, daily loss limits, a kill switch) are often a better home for "stop" logic.

---

## 12. Putting it together, and pitfalls

A daily risk report for a small multi-strategy book:

```text
 RISK REPORT  2026-12-04  (equity $10.0M)
 exposure   gross $21.4M (2.14x)   net $3.1M (0.31x)   crypto 18% of gross
 VaR 99% 1d historical $356k   parametric $331k   ES 97.5% $498k
 stress     BTC -25% in 1h: -$1.42M   equities -10% corr 0.9: -$0.88M
 limits     2 soft breaches (ETH basis gross, alt book concentration)
 sizing     vol target 10%; current realised 30d vol 12.4% -> scale 0.81
```

(Illustrative layout, not code output.)

Pitfalls to avoid:

- **VaR as a ceiling**: show ES and stress losses too.
- **Calm-window VaR**: quiet history, low VaR.
- **Static correlations**: diversification disappears in a crash.
- **Ignoring liquidity**: VaR assumes you can exit at today's prices; 30% of ADV cannot.
- **Sign bugs** in the VaR quantile (exercise 5) and mixed loss/PnL conventions.
- **Full Kelly on estimated edges**; **stops without costs or gaps**.

---

## 13. Practice exercises

### Exercise 1 — Gross and net leverage

Equity $2M. Positions: long $3M of equity-index futures notional, short $1M of a tech-index future, long $0.5M BTC. Compute gross and net leverage.

**Answer:** Gross = 3 + 1 + 0.5 = $4.5M → **2.25×**. Net = 3 − 1 + 0.5 = $2.5M → **1.25×**. Futures notional counts fully even though the margin posted is small.

### Exercise 2 — Parametric VaR by hand

A $5M position has 2% daily vol. Compute the 1-day 95% VaR and scale it to 10 days.

**Answer:** 1.645 × 0.02 × 5,000,000 = **$164,500**. 10-day ≈ 164,500 × sqrt(10) ≈ **$520,195**, assuming independent days and an unchanged position.

### Exercise 3 — Historical VaR and ES from a small sample

Twenty daily PnLs (in $k): 12, −5, 8, −50, 3, 15, −20, 7, −38, 4, 9, −12, 6, −3, 20, −15, 2, 11, −8, 5. Using the convention "90% VaR = second-worst loss" (`np.quantile(pnl, 0.10, method="lower")`) and "ES = average of the two worst", compute both.

**Answer:** Sorted worst values: −50, −38, −20, −15. VaR 90% = **$38k**; ES = (50 + 38) / 2 = **$44k**. The quantile call returns −38, matching the convention. With only 20 points, one extra bad day would change both numbers a lot.

### Exercise 4 — Kelly fractions

Compute Kelly for: (a) p = 0.55, b = 1; (b) p = 0.40, b = 2; (c) a strategy with μ = 5% and σ = 25% a year.

**Answer:** (a) 0.55 − 0.45 = **0.10**. (b) 0.40 − 0.60 / 2 = **0.10**: a 40% win rate is fine when wins pay double. (c) 0.05 / 0.0625 = **0.8**, i.e. 80% of equity, no leverage; half-Kelly would be 40%.

### Exercise 5 — Find the bug

```python
var_99 = np.quantile(pnl, 0.99)
```

On the PnL series from section 4 this prints about $306,959, which looks plausible. What is wrong?

**Answer:** It takes the 99th percentile of PnL, the **best** 1% of days (a gain), not the worst. Correct: `var_99 = -np.quantile(pnl, 0.01)`, which gives **$341,193**. The buggy number happens to be similar in size, so nobody notices; with skewed returns it can be far off. A unit test with a known distribution (e.g. normal, where 99% VaR = 2.326σ) catches this.

### Exercise 6 — Fixed fractional sizing

Equity $250k, risk 0.5% per trade, entry $80, stop $76. How many shares, and what notional?

**Answer:** Risk budget = 250,000 × 0.005 = $1,250. Risk per share = $4. Shares = 1,250 / 4 = 312.5 → **312 shares** (round down), notional 312 × 80 = **$24,960**.

### Exercise 7 — Interview: VaR is not subadditive

Two independent bonds each lose $100 with probability 4% (otherwise 0). Compute the 95% VaR of each bond and of the pair. What does this show?

**Answer:** Each bond: P(loss) = 4% < 5%, so 95% VaR = **$0**. The pair: P(at least one default) = 1 − 0.96² = **7.84%** > 5%, so the 95% VaR is **$100**. VaR(A + B) = 100 > VaR(A) + VaR(B) = 0: VaR is not subadditive, so it can penalise diversification. Expected Shortfall does not have this flaw, one reason regulators moved to it.

---

## 14. Summary

- **Limits** on position, gross/net exposure, leverage, order size and daily loss are the first line of defence, enforced pre- and post-trade.
- **VaR** = loss not exceeded with X% confidence over horizon H; always state confidence, horizon and method.
- **Historical** VaR keeps real tails but only knows its window; **parametric** is fast but assumes normality; **Monte Carlo** is flexible and only as good as its model.
- **Expected Shortfall** averages the tail beyond VaR and is subadditive; Basel's FRTB uses ES at 97.5%.
- In a crash, **vol and correlations rise together**; pair VaR with **stress tests**.
- **Fixed fractional** sizing caps loss per trade; **volatility targeting** keeps risk steady across regimes.
- **Kelly** `f* = p − q/b` (or `μ/σ²`) maximises long-run growth; over-betting is worse than under-betting; **half-Kelly** keeps 75% of the growth with far smaller drawdowns.
- **Stop-losses** reshape outcomes but create no edge, cost trading fees and can be gapped through.

### Key terms

| Term | Plain meaning |
|---|---|
| Gross / net exposure | Sum of absolute / signed position values |
| Leverage | Exposure divided by equity |
| Value at Risk (VaR) | Loss threshold not exceeded with a given confidence over a horizon |
| Historical VaR | VaR read from past returns applied to today's positions |
| Parametric VaR | VaR from a normal model: z × portfolio std |
| Monte Carlo VaR | VaR from simulated scenarios |
| Expected Shortfall (CVaR) | Average loss on days worse than VaR |
| Subadditivity | Risk of a combined book ≤ sum of the parts' risks |
| Stress test | PnL under a chosen extreme scenario |
| Volatility targeting | Scaling positions to keep a constant risk level |
| Kelly criterion | Bet fraction that maximises long-run growth |
| Half-Kelly | Betting half the Kelly fraction for a smoother ride |
| Gap risk | Price jumping past a stop without trading in between |

### Further reading

- Philippe Jorion, *Value at Risk: The New Benchmark for Managing Financial Risk*.
- Edward O. Thorp, "The Kelly Criterion in Blackjack, Sports Betting, and the Stock Market".
- Ernest Chan, *Quantitative Trading* — the chapter on money and risk management (Kelly formula).

Next: **topic 28 — Momentum vs mean reversion**, the two basic families of trading strategies that these risk tools will be sizing.
