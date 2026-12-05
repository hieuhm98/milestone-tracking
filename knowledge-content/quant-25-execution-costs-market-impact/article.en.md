# Execution Costs & Market Impact

## 1. Why execution costs matter for a quant developer

A researcher hands you a daily strategy with a backtested Sharpe ratio of 1.3 over ten years. Live, after three months, the PnL is flat to slightly negative. Nothing is "broken": the signal still works. What the backtest ignored was the **cost of trading**: the fee on every fill, the spread you cross with every market order, and the way the price moves against you while you buy.

This is a common way a good-looking strategy dies. In section 11 you will see a simulated strategy whose annual return falls from 30% to 5% when each unit of turnover costs 10 basis points, and turns negative at 20.

As a quant developer you own the pieces that make costs real:

- the **fill model** in the backtester (what price does a simulated order get?),
- the **transaction cost model** that research uses to decide whether a signal is worth trading,
- the **execution algorithms** that slice a big order into small child orders,
- the **post-trade analysis (TCA)** that measures what fills actually cost.

> **Not investment advice.** Every number here is either illustrative or from simulated data. Real costs depend on the venue, the instrument, your fee tier and the market that day; measure them on your own fills.

---

## 2. The anatomy of one trade's cost

Follow a single buy order from idea to fill:

```text
 time --->
 signal fires        order reaches       child orders         order done
 (decision price)    market (arrival)    fill (avg fill)      (final price)
      |                    |                   |                    |
   50.00   --delay-->   50.05  --trading-->  50.12   ...unfilled... 50.40
      \____ delay cost ___/\__ spread + impact _/\__ opportunity cost __/
                                 + fees on every fill
```

Each gap has a name:

| Cost | What causes it | Visible in advance? |
|---|---|---|
| **Fees / commissions** | The exchange or broker charges per fill | Yes, exactly |
| **Spread cost** | You buy at the ask and sell at the bid, not at the mid | Yes, from the quote |
| **Slippage** | Your fill is worse than the price you expected (walking the book, latency) | Partly |
| **Market impact** | Your own buying pushes the price up | Only estimated |
| **Delay cost** | The price moved between the decision and the order reaching the market | No |
| **Opportunity cost** | Part of the order never filled and the price ran away | No |

Two habits help. Measure costs in **basis points** (bps): 1 bp = 0.01% of notional, comparable across an $8 stock and a $60,000 Bitcoin. And always say **relative to what**: arrival mid, decision price and day VWAP give different numbers for the same fill.

---

## 3. Fees, maker vs taker, and rebates

Most modern venues use a **maker–taker** fee model:

- A **maker** adds liquidity: a limit order that rests in the book and is filled later by someone else.
- A **taker** removes liquidity: a market order, or a limit order that crosses the spread and fills immediately.

Takers usually pay more. Makers pay less, nothing, or receive a **rebate** (a negative fee) because the venue wants resting liquidity. Fees usually depend on a **tier** set by your 30-day volume. Schedules change: read the venue's current fee page and keep the tier in config, not in code.

By hand: you buy 2,000 shares of a $50 stock: notional $100,000. Suppose (illustrative numbers) the taker fee is 3 bps and the maker rebate is 1 bp.

- Taker fee: 100,000 × 3 / 10,000 = $30.
- Maker rebate: 100,000 × (−1) / 10,000 = −$10, money you receive.
- Half-spread (bid 49.98, ask 50.02, section 4): 0.02 × 2,000 = $40 = 4 bps.

A **round trip** (open and later close a position) as a taker pays the half-spread and the fee twice: 2 × (4 + 3) = 14 bps. A strategy whose average gross profit per round trip is 10 bps loses money even though its signal is "right" more often than not.

> **Common misconception:** "Being a maker is free money because I get a rebate." A resting order fills exactly when someone wants to trade against you, often because the price is about to move through your level. This **adverse selection** can cost far more than the rebate (topic 30).

---

## 4. Spread cost: paying to cross

The **bid–ask spread** is the gap between the best price someone will buy at (bid) and the best price someone will sell at (ask). The **mid** is their average. If the fair value is the mid, then:

- a market buy pays the ask: cost = ask − mid = **half the spread**,
- a market sell receives the bid: cost = mid − bid = again half the spread.

In bps: half-spread bps = (spread / 2) / mid × 10,000. For the stock above, bid 49.98 and ask 50.02: spread $0.04, half-spread $0.02, which is 4 bps of the $50 mid.

| Instrument (illustrative) | Price | Spread | Half-spread |
|---|---|---|---|
| Large-cap US stock | $400 | $0.01 | 0.125 bps |
| Mid-cap stock | $50 | $0.04 | 4 bps |
| Small-cap stock | $8 | $0.03 | 18.75 bps |
| BTC perpetual on a big venue | $60,000 | $0.10 | about 0.008 bps |

The spread is not constant: it widens at the open, around news and in a crash. A backtest that charges the average spread under-charges exactly the moments when breakout strategies tend to trade.

> **Try it yourself:** take an order-book snapshot simulator (topic 24) and compute the half-spread in bps every second for an hour. Plot its distribution. Is the mean close to the median?

---

## 5. Slippage: walking the book

The quote only tells you the price for the size shown at the top of the book. If your order is bigger than the best level, the rest fills at worse levels: you **walk the book**. The difference between the price you expected (often the mid or the best quote) and your average fill price is called **slippage**.

Here is the ask side of a mid-cap stock, with the best ask at the bottom. The best bid is 49.98, so the mid is 50.00.

```text
  ASK price   size
  50.12      3,000
  50.08      2,000
  50.05      1,200
  50.03        800
  50.02        500   <- best ask
  ------------------
  49.98        ...   <- best bid
```

Buying 2,000 shares by hand: 500 at 50.02 + 800 at 50.03 + 700 at 50.05 = 25,010 + 40,024 + 35,035 = $100,069, so the average is 50.0345. Against a mid of 50.00 that is 6.9 bps, of which 4.0 bps is half-spread and 2.9 bps is depth.

```python
import numpy as np

# Ask side of the book: (price, size), best first
asks = np.array([
    [50.02,  500],
    [50.03,  800],
    [50.05, 1200],
    [50.08, 2000],
    [50.12, 3000],
])
best_bid = 49.98
mid = (best_bid + asks[0, 0]) / 2

def market_buy(asks, qty):
    """Walk the ask side; return (avg_price, filled, levels_used)."""
    remaining, cost, used = qty, 0.0, 0
    for price, size in asks:
        take = min(remaining, size)
        cost += take * price
        remaining -= take
        used += 1
        if remaining == 0:
            break
    filled = qty - remaining
    return cost / filled, filled, used

for qty in [300, 2_000, 5_000]:
    avg, filled, used = market_buy(asks, qty)
    cost_bps = (avg - mid) / mid * 1e4
    print(f"buy {qty:>5}: avg {avg:.4f}  levels {used}  "
          f"cost vs mid {cost_bps:5.1f} bps  (half-spread 4.0)")
```

```text
buy   300: avg 50.0200  levels 1  cost vs mid   4.0 bps  (half-spread 4.0)
buy  2000: avg 50.0345  levels 3  cost vs mid   6.9 bps  (half-spread 4.0)
buy  5000: avg 50.0628  levels 5  cost vs mid  12.6 bps  (half-spread 4.0)
```

Cost per share grows with size. This static calculation is the **best case**: the book you see is already milliseconds old, others react to your first fills, and orders get cancelled. **Latency** adds slippage too: the 50.02 quote may be gone when your order arrives.

> **Interview angle:** "Write a function that returns the average fill price of a market order against an order book, and handle the case where the book is not deep enough." Return the filled quantity too, and decide explicitly whether the remainder is cancelled (IOC) or rests.

---

## 6. Market impact: temporary vs permanent

**Market impact** is the price move caused by your own trading. When you buy a lot, you consume liquidity at the ask, and other participants see the buying pressure and raise their quotes. Impact has two parts:

- **Temporary impact**: the extra price you pay because you demanded liquidity fast. Once you stop, liquidity refills and this part fades.
- **Permanent impact**: the part that stays, because your trades carried information (or were read as carrying it) and the market's view of fair value moved.

```text
 price
   |                 *  *            <- peak while you buy
   |              *        *
   |           *              * * * * * *   <- level after: permanent impact
   |        *                               ^
   |     *                                  | temporary part decays
   | * *                                    | after you stop
   +----------------------------------------------> time
     start buying        stop buying
```

Why this matters to an engineer:

- Impact is **invisible in historical data**: the backtest replays prices that existed *without* your orders, so it needs an impact model.
- Impact makes **capacity** finite: 20 bps per trade at $1M per order may become nothing at $50M.
- Impact carries information: market makers move quotes against flow they think is informed. Kyle's 1985 model formalises this; its price-per-order-flow coefficient is called **Kyle's lambda**.

---

## 7. The square-root law (a rule of thumb)

Many empirical studies across equities, futures and other markets find that the average impact of a large order (a **metaorder**, executed as many child orders) grows roughly with the **square root** of its size relative to daily volume:

`impact ≈ Y × σ_daily × sqrt(Q / ADV)`

- `σ_daily` is the instrument's daily volatility (as a fraction, e.g. 0.02 for 2%),
- `Q` is the order size and `ADV` the average daily volume, in the same units,
- `Y` is a dimensionless constant of order 1, which you estimate from your own fills.

Small example by hand: a stock with 2% daily volatility. Buying 1% of ADV gives sqrt(0.01) = 0.1, so impact ≈ 1 × 0.02 × 0.1 = 0.002 = **20 bps**. Buying 4% of ADV doubles the square root (0.2), so impact ≈ 40 bps: four times the size, twice the cost per share.

```python
import numpy as np

sigma_daily = 0.02      # 2% daily volatility
adv = 1_000_000         # average daily volume, shares
price = 50.0
Y = 1.0                 # dimensionless constant, order of 1 in studies

print(" Q/ADV   shares   impact_bps   impact_$")
for frac in [0.001, 0.01, 0.05, 0.10, 0.25]:
    q = frac * adv
    impact = Y * sigma_daily * np.sqrt(q / adv)      # fraction of price
    dollars = impact * price * q
    print(f"{frac:6.1%} {q:8,.0f} {impact * 1e4:11.1f} {dollars:11,.0f}")
```

```text
 Q/ADV   shares   impact_bps   impact_$
  0.1%    1,000         6.3          32
  1.0%   10,000        20.0       1,000
  5.0%   50,000        44.7      11,180
 10.0%  100,000        63.2      31,623
 25.0%  250,000       100.0     125,000
```

Read the last column: impact per share grows like `sqrt(Q)`, so **total dollar impact grows like `Q^1.5`**. Ten times the size costs about 31.6 times the dollars. That convexity is why large funds split orders over hours or days and why strategy capacity is limited.

Use the law with care:

- It describes the **average** over many metaorders; one order's impact is very noisy.
- It says little about tiny orders (the spread dominates) or about dumping 50% of ADV in one second.
- `Y`, and even the exponent, differ by market and period: fit them on your own fills.

> **Common misconception:** "Impact depends only on total size, so slicing does not matter." The law describes a metaorder spread over time. Dump the same size in one second and you walk the book far deeper; speed matters (section 10).

---

## 8. Implementation shortfall: one number for the whole trade

How do you measure the total cost of an order decided at one price, filled in pieces later, and maybe never finished? André Perold's 1988 paper "The Implementation Shortfall: Paper versus Reality" gave the standard answer. Compare your real portfolio with a **paper portfolio** that traded the full size, instantly, at the **decision price** and with no costs. The difference is the **implementation shortfall (IS)**.

For a buy order it splits into parts that each point to a different fix:

| Component | Formula (buy) | Who fixes it |
|---|---|---|
| Delay | filled × (arrival − decision) | Faster pipeline, less latency |
| Trading (spread + impact) | filled × (avg fill − arrival) | Execution algorithm |
| Fees | sum of commissions | Venue choice, fee tier |
| Opportunity | unfilled × (final − decision) | Less passive, better completion |

For a sell, flip the signs (a lower price is the cost).

Worked example: decide to buy 10,000 shares at 50.00. The order reaches the market when the mid is 50.05. You fill 8,000 at an average of 50.12, cancel the rest, and the price ends at 50.40. Commission is $0.005 per share. Delay = 8,000 × 0.05, trading = 8,000 × 0.07, fees = 8,000 × 0.005, opportunity = 2,000 × 0.40:

| Component | Dollars | bps of $500,000 paper notional |
|---|---|---|
| Delay | $400 | 8.0 |
| Trading (spread + impact) | $560 | 11.2 |
| Fees | $40 | 0.8 |
| Opportunity | $800 | 16.0 |
| **Total** | **$1,800** | **36.0** |

Check it from the other side: the paper portfolio gains 10,000 × 0.40 = $4,000. The real one gains 8,000 × (50.40 − 50.12) − 40 = $2,200. The difference is $1,800. The biggest single cost here is **not finishing**: an execution that looks cheap because it was passive can be the most expensive once opportunity cost is counted.

> **Interview angle:** "Our TCA report says VWAP slippage is near zero, but the PM says execution is bad. How can both be true?" A VWAP benchmark moves with your own impact and ignores delay and unfilled shares; implementation shortfall against the decision price captures both.

---

## 9. Execution algorithms: TWAP, VWAP, POV

A **parent order** ("buy 13,000 shares today") is sliced into many **child orders** by an execution algorithm. Three classic schedules:

| Algorithm | Rule | Good for | Weakness |
|---|---|---|---|
| **TWAP** (time-weighted) | Equal size every time slice | Simple; no reliable volume profile | Trades as much when quiet as when busy; easy to detect |
| **VWAP** (volume-weighted) | Follow the expected intraday volume curve | A VWAP benchmark; less impact when quiet | Relies on a forecast profile |
| **POV** (percent of volume) | Trade a fixed share, e.g. 10%, of the volume that actually prints | Staying a small part of the market | Unknown finish time; may not finish |

US equity volume is typically U-shaped: heavy at the open, quiet at midday, heaviest into the close. The code below builds all three schedules for 13,000 shares over 13 half-hour bins, using a made-up U-shaped profile and simulated real volume.

```python
import numpy as np

parent = 13_000                       # shares to buy over the day
bins = 13                             # 13 half-hour bins, 09:30-16:00

# TWAP: equal slices in time
twap = np.full(bins, parent / bins)

# VWAP: follow a typical U-shaped intraday volume profile
profile = np.array([12, 9, 7, 6, 5, 5, 5, 5, 6, 7, 8, 10, 15], dtype=float)
profile /= profile.sum()
vwap = parent * profile

# POV: trade 10% of whatever volume actually prints in each bin
rng = np.random.default_rng(42)
market_vol = 200_000 * profile * rng.lognormal(0.0, 0.3, bins)
pov = 0.10 * market_vol
pov_cum = np.cumsum(pov)
pov = np.where(pov_cum <= parent, pov,
               np.clip(parent - (pov_cum - pov), 0, None))   # stop at parent

for name, sched in [("TWAP", twap), ("VWAP", vwap), ("POV ", pov)]:
    print(name, sched.round().astype(int), int(sched.sum()))
```

```text
TWAP [1000 1000 1000 1000 1000 1000 1000 1000 1000 1000 1000 1000 1000] 13000
VWAP [1560 1170  910  780  650  650  650  650  780  910 1040 1300 1950] 13000
POV  [2630 1318 1753 1591  557  677 1039  909 1194 1084  248    0    0] 13000
```

POV follows real volume (bin 5 was quieter than forecast) and finished early because the day was busy. Real algorithms also randomise slice sizes and times so others cannot spot the pattern, choose between passive and aggressive child orders, and route across venues.

---

## 10. The urgency trade-off: impact vs risk

Trading slowly lowers impact, but while you wait the price wanders: **timing risk**. Almgren and Chriss (2000) framed execution as minimising expected cost plus a risk-aversion weight times its variance, giving an **efficient frontier** of schedules from "dump now" to "spread over the whole day".

You can see the trade-off with a small Monte Carlo. Buy 50,000 shares (5% of ADV) of a $50 stock with 2% daily volatility. Model the temporary impact as linear in participation: a child order trading at 100% of market volume pays 50 bps above mid. The price is a random walk, one step per minute.

```python
import numpy as np

rng = np.random.default_rng(42)
S0, X = 50.0, 50_000                 # arrival price, shares to buy (5% of ADV)
adv, minutes = 1_000_000, 390
mkt_per_min = adv / minutes          # ~2,564 shares trade per minute
sigma_min = 0.02 / np.sqrt(minutes)  # 2% daily vol -> per-minute vol
c = 0.005                            # temporary impact: 50 bps at 100% participation
n_paths = 20_000

print("horizon  particip  mean_cost  std_cost  (bps vs arrival)")
for T in [5, 30, 120, 390]:
    part = (X / T) / mkt_per_min                       # our share of volume
    impact = c * part                                  # fraction of price
    # mid seen by each child order: S0, then a random walk, one step per minute
    steps = rng.normal(0.0, sigma_min * S0, size=(n_paths, T))
    mids = S0 + np.cumsum(steps, axis=1) - steps       # child k sees moves 1..k-1
    fills = mids * (1 + impact)
    cost_bps = (fills.mean(axis=1) - S0) / S0 * 1e4
    print(f"{T:5d}m  {part:8.2f}  {cost_bps.mean():9.1f}  {cost_bps.std():8.1f}")
```

```text
horizon  particip  mean_cost  std_cost  (bps vs arrival)
    5m      3.90      194.9      11.4
   30m      0.65       32.3      31.1
  120m      0.16        8.7      63.3
  390m      0.05        1.9     115.1
```

Going from 5 minutes to the whole day cuts the expected cost from about 195 bps to 2 bps, but the spread of outcomes grows tenfold. Which schedule is "best" depends on how much the desk dislikes risk, and on **alpha decay**: if the signal predicts a move in the next hour, waiting all day gives the move away, which looks like a drift against you that this zero-drift simulation does not include.

The model is deliberately crude (at a participation of 3.9 the linear formula is not believable); the shape of the trade-off is the lesson.

---

## 11. Putting costs into a backtest

The simplest useful model charges a cost in bps on every unit of **turnover**, the absolute change in position:

`net_return_t = position_t × return_t − |position_t − position_(t−1)| × cost_bps / 10,000`

A richer model makes the cost per trade depend on the trade, so that bigger orders in thinner names cost more:

`cost_bps(order) = fee_bps + half_spread_bps + Y × σ_daily × sqrt(shares / ADV) × 10,000`

With a fee of 1 bp and `Y = 1`, here is the same $500,000 buy in three illustrative stocks:

| Stock | Price | Spread | ADV (shares) | Daily vol | Order as % ADV | Fee + half-spread + impact |
|---|---|---|---|---|---|---|
| LARGE | $400 | $0.01 | 50,000,000 | 1.2% | 0.003% | 1 + 0.125 + 0.6 = **1.7 bps** |
| MID | $50 | $0.04 | 1,000,000 | 2.0% | 1.0% | 1 + 4 + 20 = **25.0 bps** |
| SMALL | $8 | $0.03 | 150,000 | 3.5% | 41.7% | 1 + 18.75 + 225.9 = **245.7 bps** |

The same order costs 1.7 bps in a large cap and nearly 2.5% in a small cap where it is 42% of a day's volume. A backtest with one flat cost number would treat these as identical.

Now the flat model on a simulated daily long/short strategy. The signal is deliberately built with some real predictive power so that there is a gross profit to lose:

```python
import numpy as np
import pandas as pd

rng = np.random.default_rng(42)
n = 2_520                                         # ten years of trading days
ret = rng.normal(0.0003, 0.015, n)                # asset daily returns
noise = rng.normal(0.0, 0.015, n)
forecast = 0.12 * ret + noise                     # weak, noisy signal of tomorrow
pos = np.sign(forecast)                           # +1 long / -1 short, decided before ret
df = pd.DataFrame({"ret": ret, "pos": pos})
df["turnover"] = df["pos"].diff().abs().fillna(df["pos"].abs())
df["gross"] = df["pos"] * df["ret"]

def sharpe(x):
    return x.mean() / x.std() * np.sqrt(252)

print(f"avg daily turnover: {df['turnover'].mean():.2f} (x notional)")
print("cost_bps  ann_return  sharpe")
for cost_bps in [0, 2, 5, 10, 20]:
    net = df["gross"] - df["turnover"] * cost_bps / 1e4
    print(f"{cost_bps:8d}  {net.mean() * 252:10.1%}  {sharpe(net):6.2f}")

breakeven = df["gross"].mean() / df["turnover"].mean() * 1e4
print(f"break-even cost: {breakeven:.1f} bps per unit of turnover")
```

```text
avg daily turnover: 1.00 (x notional)
cost_bps  ann_return  sharpe
       0       30.4%    1.27
       2       25.4%    1.06
       5       17.9%    0.75
      10        5.3%    0.22
      20      -19.8%   -0.82
break-even cost: 12.1 bps per unit of turnover
```

The **break-even cost** (gross return divided by turnover) is the single most useful number to report next to any backtest. If it is 12 bps and your realistic cost is 9, the strategy is fragile; if realistic cost is 1, you have room.

Make cost parameters **configurable**, run the backtest at 1×, 2× and 3× your estimate, and once live compare predicted cost with realised IS per order and refit.

---

## 12. Pitfalls that hide costs

- **Mid-price or signal-bar fills.** Filling at the mid, or at the close used to compute the signal, removes the spread; for a high-turnover strategy that alone can fake a profit. Buys fill at the ask, sells at the bid.
- **Assuming maker fills.** A backtest that "posts a limit order and gets filled whenever the price touches it" ignores queue position and adverse selection: you get filled on the trades that go against you and miss the ones that go your way.
- **One cost for all sizes and all names.** Costs grow with size relative to ADV; capacity is where the strategy's net return reaches zero.
- **Wrong fee tier.** Research quietly assumes the best VIP tier; the new account starts at the base tier.
- **Ignoring other costs.** Short borrow fees, funding payments on perpetuals (topic 23), futures roll costs and financing are all costs of *holding*, not trading, and they also belong in the backtest.
- **Sign errors.** Costs that become negative on sells, which the debugging exercise below shows.
- **Calm-market averages.** Spreads and impact jump in stress, exactly when risk management forces you to trade.

> **Common misconception:** "Costs are small, I'll add them later." Costs scale with turnover; for intraday strategies they are often larger than the gross edge. Put them in from the first backtest.

---

## 13. Practice exercises

### Exercise 1 — Is this trade worth it?

A stock trades at $40.00 with a two-cent spread (bid 39.99, ask 40.01). Your strategy expects a gross profit of 8 bps per round trip, entering and exiting with market orders. The taker fee is 2 bps each way. Is the strategy profitable?

**Answer:** No. Half-spread = 0.01 / 40 = 2.5 bps, paid on entry and exit: 5 bps. Fees: 2 × 2 = 4 bps. Total 9 bps > 8 bps of edge, so each round trip loses about 1 bp before any impact. It needs cheaper execution or a stronger signal.

### Exercise 2 — Walk the book

Using the order book from section 5 (mid 50.00), compute by hand the average fill price and the cost vs mid of a market buy for 4,000 shares. Check it with `market_buy`.

**Answer:** 500 × 50.02 + 800 × 50.03 + 1,200 × 50.05 + 1,500 × 50.08 = 25,010 + 40,024 + 60,060 + 75,120 = 200,214, so the average is 200,214 / 4,000 = 50.0535 across 4 levels. Cost vs mid = 0.0535 / 50 × 10,000 = 10.7 bps. `market_buy(asks, 4_000)` agrees: 50.0535, 4 levels, 10.7 bps.

### Exercise 3 — Implementation shortfall of a sell

You decide to sell 20,000 shares when the price is 100.00. The order reaches the market at 99.90, all 20,000 fill at an average of 99.70, and commission is $0.002 per share. Compute each IS component and the total in bps.

**Answer:** Delay = 20,000 × (100.00 − 99.90) = $2,000. Trading = 20,000 × (99.90 − 99.70) = $4,000. Fees = 20,000 × 0.002 = $40. Opportunity = 0 (everything filled). Total $6,040 on a paper notional of $2,000,000 = **30.2 bps**.

### Exercise 4 — Find the bug

A teammate adds costs to the backtest from section 11 like this:

```python
cost = 10 / 1e4
net = df["gross"] - df["pos"].diff().fillna(0) * cost
```

The annual return with 10 bps costs comes out at 30.4%, the same as with no costs. What is wrong?

**Answer:** `diff()` is signed: when the position goes from +1 to −1 the "cost" is −2 × cost, a payment *to* you. Buys and sells cancel and the total cost is about zero. Use the absolute value (and charge the first trade):

```python
fixed = df["gross"] - df["pos"].diff().abs().fillna(df["pos"].abs()) * cost
```

On the simulated data the buggy version reports 30.4% a year and the fixed version 5.3%.

### Exercise 5 — Choose the algorithm

Pick a style and say why: (a) a pension fund's 2%-of-ADV buy benchmarked to the day's VWAP; (b) a signal predicting a move in the next 10 minutes; (c) a fund that must never exceed 5% of volume in an illiquid small cap, no deadline.

**Answer:** (a) **VWAP**: low urgency and a VWAP benchmark. (b) **Aggressive, short horizon** (market or marketable limit orders): the alpha decays fast, so delay and opportunity cost outweigh impact. (c) **POV at 5%** or below: it caps participation directly and accepts an unknown finishing time.

### Exercise 6 — Interview: pick the horizon

Using the table from section 10, a trader minimises `mean_cost + 0.5 × std_cost`. Which horizon does she pick?

**Answer:** 5m: 194.9 + 5.7 = 200.6. 30m: 32.3 + 15.55 = 47.85. 120m: 8.7 + 31.65 = **40.35**. 390m: 1.9 + 57.55 = 59.45. She picks **120 minutes**. A more risk-averse trader (a bigger weight on std) shifts to a shorter horizon; a risk-neutral one picks the full day.

---

## 14. Summary

- Every trade pays **fees**, the **half-spread**, **slippage** and **market impact**; slow or unfinished orders add **delay** and **opportunity cost**. Measure in **bps** against a named benchmark.
- **Makers** pay less or earn rebates but face **adverse selection**; **takers** pay the spread and higher fees.
- Impact = **temporary** + **permanent**. The **square-root law** `impact ≈ Y·σ·sqrt(Q/ADV)`: per-share cost grows with sqrt(size), dollars with size^1.5.
- **Implementation shortfall** = paper portfolio at the decision price minus the real one, split into delay, trading, fees and opportunity.
- **TWAP**, **VWAP** and **POV** slice parent orders; urgency trades impact against timing risk (Almgren–Chriss).
- In a backtest, charge costs on **turnover** with the right sign and report the **break-even cost**.

### Key terms

| Term | Plain meaning |
|---|---|
| Basis point (bp) | 0.01% of notional |
| Maker / taker | Adds liquidity with a resting order / removes it by crossing |
| Rebate | A negative fee paid to makers by some venues |
| Half-spread | Distance from mid to the price you pay when crossing |
| Slippage | Average fill worse than the expected price |
| Market impact | Price move caused by your own trading |
| Square-root law | Impact grows with the square root of size relative to volume |
| Implementation shortfall | Paper portfolio at decision price minus real portfolio |
| TWAP / VWAP / POV | Slice evenly in time / along the volume curve / as a share of live volume |
| Turnover | Absolute change in position, the base for charging costs |
| Break-even cost | Cost per unit of turnover at which net return is zero |

### Further reading

- André Perold, "The Implementation Shortfall: Paper versus Reality" (1988).
- Robert Almgren and Neil Chriss, "Optimal execution of portfolio transactions" (2000).
- Ernest Chan, *Quantitative Trading* — the backtesting chapter, including transaction costs.

Next: **topic 26 — Performance metrics**, where you turn a net PnL series into Sharpe, Sortino, drawdown and the other numbers a risk manager asks for.
