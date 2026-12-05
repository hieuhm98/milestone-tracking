# Market Making & the Avellaneda–Stoikov Model

## 1. Why this matters for a quant developer

It is 3 a.m. and your BTC-perpetual quoting bot keeps a bid and an ask around the mid-price, earning the gap whenever both sides trade. Then the market starts falling. Sellers keep hitting your bid, buyers stop lifting your ask, and in twenty minutes the bot is long 40 BTC that are worth less every second. The spread it earned all night is gone in one move.

A **market maker** is paid for providing liquidity, but earns in small pieces and loses in big ones. The quant developer builds the quoting engine that decides, many times a second, *where* to place the bid and ask and *how much* to lean them as inventory builds — plus the limits and kill switches around it.

The **Avellaneda–Stoikov** model (Marco Avellaneda and Sasha Stoikov, *High-frequency trading in a limit order book*, Quantitative Finance, 2008) is the standard starting point. It gives two short formulas: a **reservation price** that shifts with your inventory, and an **optimal spread** around it. In this topic you will derive the intuition, compute quotes by hand, reproduce the paper's simulation in Python and see what the model leaves out.

> **Not investment advice.** The simulations here are engineering and statistics exercises. A backtest is not a promise, and real-money market making needs hard risk limits.

## 2. What a market maker earns and risks

A market maker quotes both sides: a **bid** (price at which it will buy) and an **ask** (price at which it will sell). When an aggressive buyer lifts the ask and an aggressive seller hits the bid, the maker has bought low and sold high.

### A round trip by hand

Mid-price 100.00. You quote bid 99.30 / ask 100.70 (spread 1.40).

```text
10:00:01  a seller hits your bid  -> you buy 1 @ 99.30     inventory +1
10:00:04  a buyer lifts your ask  -> you sell 1 @ 100.70   inventory  0
          spread captured = 100.70 - 99.30 = 1.40
```

Now change the ending: after you buy at 99.30, nobody lifts your ask and the mid drops to 98.00. You are long 1 unit marked at 98.00: an unrealised loss of 1.30, almost a whole spread.

Three forces decide a maker's PnL:

| Force | What it is | Sign |
|---|---|---|
| **Spread capture** | Earning (ask − bid) on matched buys and sells | + |
| **Inventory risk** | Holding a position while the mid moves | ± (variance) |
| **Adverse selection** | Getting filled mostly by traders who know where the price is going next | − |

Adverse selection is the subtle one: if the seller hit your bid *because* they knew the price was about to fall, your fill is systematically bad.

There are also **fees and rebates**: many venues pay makers a rebate or charge a lower fee than takers (the exact tier depends on venue and volume — check the current fee schedule), so the fee line can be a profit or a cost.

## 3. Quoting both sides, and why naive quoting fails

The simplest bot quotes symmetrically around the mid:

```text
bid = mid − spread / 2
ask = mid + spread / 2
```

It ignores inventory. Fills are random, so inventory performs a random walk whose typical size grows like the square root of the number of fills; nothing pulls it back to zero — the 3 a.m. story.

The fix is to **skew** the quotes: when long, move *both* quotes down (the ask gets closer to the mid, so selling is easier; the bid moves away, so buying more is harder); when short, move both up.

```text
            flat (q = 0)          long (q > 0)            short (q < 0)
ask  ----   mid + h               closer to mid           further from mid
mid  ====   ===============       ===============         ===============
bid  ----   mid − h               further from mid        closer to mid
```

Skewing trades some spread income (you sell a bit cheaper) for lower inventory risk. Avellaneda–Stoikov tells you *how much* to skew, given your risk aversion, the volatility and how fast orders arrive.

## 4. The Avellaneda–Stoikov setup

The model makes three choices.

**1. The mid-price is a driftless random walk** (arithmetic Brownian motion):

```text
dS_t = σ dW_t
```

No drift, no autocorrelation: the maker has no view on direction. (The paper chooses this over geometric Brownian motion to keep the maths bounded; σ is therefore in **price units per square root of time**, not a percentage.)

**2. The maker maximises expected exponential (CARA) utility of final wealth** at a horizon T:

```text
maximise  E[ −exp( −γ · (X_T + q_T · S_T) ) ]
```

`X_T` is cash, `q_T` the inventory, `S_T` the final mid. `γ` is **risk aversion**: γ → 0 is a risk-neutral maker who only cares about expected profit; large γ is a maker who hates variance.

**3. Fills arrive as Poisson processes whose rate decays with distance from the mid:**

```text
λ(δ) = A · exp(−k · δ)
δ_b = s − bid      (distance of our bid below mid)
δ_a = ask − s      (distance of our ask above mid)
```

Quote closer to the mid and you get filled more often but earn less per fill. The paper motivates the exponential shape from empirical results on market-order sizes and price impact.

### Every symbol

| Symbol | Meaning | Units / typical role |
|---|---|---|
| `s` | Current mid-price | price |
| `q` | Current inventory (positive = long) | units of the asset |
| `t`, `T` | Current time and the end of the horizon | time; `T − t` = time left |
| `σ` | Volatility of the mid | price per √time |
| `γ` | Risk aversion | 1 / price; bigger = more cautious |
| `A` | Order-arrival intensity at the mid (δ = 0) | fills per unit time |
| `k` | How fast fill intensity decays with distance (often written κ) | 1 / price |
| `r` | Reservation (indifference) price | price |
| `δ_a + δ_b` | Total quoted spread | price |

## 5. The reservation price

Suppose the maker cannot trade any more and must hold `q` units until T. What single price would make it indifferent to buying or selling one more unit? The paper solves this "frozen inventory" problem and averages the indifference bid and ask to get the **reservation price**:

```text
r(s, q, t) = s − q · γ · σ² · (T − t)
```

Read it term by term:

- `s` — start from the mid.
- `q` — the shift is proportional to inventory. Long (q > 0) → r below the mid: you value the asset *less* because you already hold too much of it. Short → r above the mid.
- `γ` — a more risk-averse maker shifts more.
- `σ²` — more volatile asset → holding it is riskier → bigger shift.
- `(T − t)` — the more time left, the longer you would have to carry the inventory, so the bigger the shift. Near the end it shrinks to zero.

### By hand

Paper parameters: `s = 100`, `σ = 2`, `γ = 0.1`, `T = 1`. At `t = 0.5` with `q = +3`:

```text
γ · σ² · (T − t) = 0.1 · 4 · 0.5 = 0.2
r = 100 − 3 · 0.2 = 99.40
```

Each unit of long inventory lowers your private valuation by 0.20 at this point in the session.

> **Common misconception:** "The reservation price is a prediction that the market will fall." It is not. The mid is assumed driftless; r is lower only because *your* inventory makes the asset riskier *to you*.

## 6. The optimal spread

Next the maker chooses how far from r to quote. Solving the full control problem (a Hamilton–Jacobi–Bellman equation) is hard, so the paper uses an asymptotic expansion in q and a linear approximation of the order-arrival term. The result is a total spread

```text
δ_a + δ_b = γ · σ² · (T − t) + (2 / γ) · ln(1 + γ / k)
```

quoted symmetrically **around r** (not around s):

```text
bid = r − (δ_a + δ_b) / 2
ask = r + (δ_a + δ_b) / 2
```

Two parts:

| Term | What it pays for | Behaviour |
|---|---|---|
| `γ · σ² · (T − t)` | Inventory risk over the remaining horizon | Grows with risk aversion, volatility and time left; → 0 at T |
| `(2 / γ) · ln(1 + γ / k)` | The trade-off between fill rate and edge per fill | Depends only on γ and k; as γ → 0 it tends to `2 / k` |

Note what is missing: **q**. In this approximation the spread width does not depend on inventory; inventory only moves the *centre* of the quotes.

### By hand (t = 0, q = 0)

```text
inventory term   = 0.1 · 4 · 1             = 0.400
order-flow term  = (2 / 0.1) · ln(1 + 0.1 / 1.5)
                 = 20 · ln(1.0667) = 20 · 0.06454 = 1.291
total spread     = 1.691
bid = 100 − 0.8454 = 99.155      ask = 100 + 0.8454 = 100.845
```

Over the session `T − t` falls from 1 to 0, so the inventory term averages 0.2 and the average spread is about `0.2 + 1.291 = 1.49` — exactly the average spread the paper reports for γ = 0.1.

> **Interview angle:** "Why does a larger k give a tighter spread?" Large k means fill probability collapses quickly as you move away from the mid — the book is competitive and liquid — so quoting wide earns almost no fills. The order-flow term `(2/γ)·ln(1+γ/k)` shrinks as k grows.

## 7. Computing quotes in code

```python
import math


def as_quotes(s, q, t, T=1.0, sigma=2.0, gamma=0.1, k=1.5):
    tau = T - t
    r = s - q * gamma * sigma**2 * tau                       # reservation price
    spread = gamma * sigma**2 * tau + (2 / gamma) * math.log(1 + gamma / k)
    return r, spread, r - spread / 2, r + spread / 2


for q, t in [(0, 0.0), (3, 0.5), (-3, 0.5), (3, 0.99)]:
    r, spr, bid, ask = as_quotes(100.0, q, t)
    print(f"q={q:+d} t={t:.2f}: r={r:.3f} spread={spr:.3f} bid={bid:.3f} ask={ask:.3f}")
```

```text
q=+0 t=0.00: r=100.000 spread=1.691 bid=99.155 ask=100.845
q=+3 t=0.50: r=99.400 spread=1.491 bid=98.655 ask=100.145
q=-3 t=0.50: r=100.600 spread=1.491 bid=99.855 ask=101.345
q=+3 t=0.99: r=99.988 spread=1.295 bid=99.341 ask=100.635
```

What to notice:

- With `q = +3` at `t = 0.5`, the ask (100.145) is only 0.145 above the mid while the bid is 1.345 below it: the bot is eager to sell, reluctant to buy.
- `q = −3` is the mirror image.
- Near the end (`t = 0.99`), the same inventory barely moves the quotes, and the spread approaches its floor of 1.291.

> **Try it yourself:** call `as_quotes(100.0, 10, 0.0)`. Where is the ask? (r = 100 − 10 · 0.4 = 96.0, so ask = 96.845 — *below* the mid. The formula happily crosses the market; a real bot clips quotes so it never sends a sell below the best bid by accident.)

## 8. Simulating an AS market maker vs a symmetric quoter

The paper tests the strategy by simulation: `s = 100`, `T = 1`, `σ = 2`, `dt = 0.005`, `q₀ = 0`, `γ = 0.1`, `k = 1.5`, `A = 140`, 1,000 paths. At each step the maker posts quotes; with probability `λ(δ)·dt` each side is filled; the mid moves by `±σ√dt`. The benchmark "symmetric" strategy uses the AS strategy's *average* spread but centres it on the mid.

```python
import numpy as np

# Parameters from the simulation section of Avellaneda & Stoikov (2008)
s0, T, sigma, dt = 100.0, 1.0, 2.0, 0.005
gamma, k, A = 0.1, 1.5, 140.0
n_steps, n_paths = int(T / dt), 1000


def simulate(strategy, spread_sym=None, seed=42):
    rng = np.random.default_rng(seed)
    s = np.full(n_paths, s0)                 # mid-price per path
    q = np.zeros(n_paths)                    # inventory
    cash = np.zeros(n_paths)
    spreads = []
    for i in range(n_steps):
        tau = T - i * dt                     # time left, T - t
        if strategy == "inventory":
            r = s - q * gamma * sigma**2 * tau                    # reservation price
            spread = gamma * sigma**2 * tau + (2 / gamma) * np.log(1 + gamma / k)
            bid, ask = r - spread / 2, r + spread / 2
        else:                                                     # symmetric around mid
            spread = spread_sym
            bid, ask = s - spread / 2, s + spread / 2
        spreads.append(np.mean(ask - bid))
        delta_b, delta_a = s - bid, ask - s
        p_bid = np.clip(A * np.exp(-k * delta_b) * dt, 0, 1)    # P(our bid is hit)
        p_ask = np.clip(A * np.exp(-k * delta_a) * dt, 0, 1)    # P(our ask is lifted)
        hit_b = rng.random(n_paths) < p_bid
        hit_a = rng.random(n_paths) < p_ask
        q += hit_b.astype(float) - hit_a
        cash += np.where(hit_a, ask, 0.0) - np.where(hit_b, bid, 0.0)
        s += sigma * np.sqrt(dt) * np.where(rng.random(n_paths) < 0.5, 1, -1)
    pnl = cash + q * s                       # mark the final inventory at the mid
    return np.mean(spreads), pnl, q


avg_spread, pnl_inv, q_inv = simulate("inventory")
_, pnl_sym, q_sym = simulate("symmetric", spread_sym=avg_spread)
print(f"{'strategy':<10}{'avg spread':>11}{'mean PnL':>10}{'std PnL':>9}{'mean q_T':>10}{'std q_T':>9}")
for name, pnl, q in [("inventory", pnl_inv, q_inv), ("symmetric", pnl_sym, q_sym)]:
    print(f"{name:<10}{avg_spread:>11.2f}{pnl.mean():>10.1f}{pnl.std():>9.1f}"
          f"{q.mean():>10.2f}{q.std():>9.1f}")
```

```text
strategy   avg spread  mean PnL  std PnL  mean q_T  std q_T
inventory        1.49      64.9      6.5     -0.09      2.9
symmetric        1.49      68.2     13.8     -0.20      8.6
```

For comparison, the paper's own table for γ = 0.1 reports profit 65.0 (std 6.6) and final-inventory std 2.9 for the inventory strategy, against 68.4 (std 12.7) and 8.4 for the symmetric one. Our independent run lands very close.

The story in one line: **the AS quoter gives up about 5% of mean profit to cut PnL volatility roughly in half and keep inventory three times tighter.** The symmetric quoter earns slightly more because quoting around the mid gets more fills, but its inventory wanders.

Engineering notes: the simulator is **vectorised across paths** and loops over time only (about a tenth of a second on one laptop run); `np.clip(..., 0, 1)` matters because a strongly skewed quote can have a *negative* δ, making `A·exp(−kδ)·dt` exceed 1; and fills are drawn independently of the mid move — a big assumption that section 10 breaks.

## 9. Parameters: γ, σ, k and how to estimate them

### Risk aversion γ

Running the same simulator for three values of γ (each AS run followed by the symmetric quoter with the same average spread):

```text
case                         spread     mean     std max|q|   fills
AS gamma=0.01                  1.35     68.7     8.8     18     102
  symmetric, same spread       1.35     68.9    13.5     35     102
AS gamma=0.1                   1.49     65.0     6.4     10      97
  symmetric, same spread       1.49     68.3    13.4     33      91
AS gamma=1.0                   3.03     31.3     4.7      5      56
  symmetric, same spread       3.03     43.1    10.5     16      29
```

(This comes from the extended simulator in section 10; its extra random draws make the γ = 0.1 numbers differ slightly from section 8.)

- **γ → 0**: the two strategies converge (the paper notes they become identical in the limit); the spread tends to `2/k = 1.33`.
- **γ = 1**: a very cautious maker — tiny inventory (max 5), lowest variance, but much lower profit.
- The choice of γ is a business decision: how much mean PnL you trade for lower variance and smaller worst-case inventory.

### Volatility σ

Estimate from recent mid-price changes, in the **same units** as the model: if prices are in dollars and time is in hours, σ is dollars per √hour. Use a short rolling window or EWMA (topic 19) so the quotes widen when the market gets choppy.

### Order-flow parameters A and k

Estimate from your own fill history: how often were you filled when resting at distance δ? Since `log λ(δ) = log A − k·δ`, a straight-line fit of log fill rate against δ gives both.

```python
import numpy as np

rng = np.random.default_rng(42)
A_true, k_true = 140.0, 1.5
deltas = np.array([0.2, 0.4, 0.6, 0.8, 1.0, 1.2])   # quote distance from mid
obs_time = 50.0                                      # time units resting at each distance

# Count fills observed while resting at each distance (Poisson arrivals)
counts = rng.poisson(A_true * np.exp(-k_true * deltas) * obs_time)
rate = counts / obs_time
for d, c, lam in zip(deltas, counts, rate):
    print(f"delta={d:.1f}  fills={c:5d}  rate={lam:7.2f} per unit time")

# log(rate) = log(A) - k * delta  -> straight-line fit
slope, intercept = np.polyfit(deltas, np.log(rate), 1)
print(f"estimated k={-slope:.3f}  A={np.exp(intercept):.1f}")
```

```text
delta=0.2  fills= 5247  rate= 104.94 per unit time
delta=0.4  fills= 3918  rate=  78.36 per unit time
delta=0.6  fills= 2762  rate=  55.24 per unit time
delta=0.8  fills= 2145  rate=  42.90 per unit time
delta=1.0  fills= 1510  rate=  30.20 per unit time
delta=1.2  fills= 1144  rate=  22.88 per unit time
estimated k=1.533  A=142.6
```

Real data is messier: queue position, tick size and constantly moving quotes mean you must bucket fills by distance carefully.

> **Common misconception:** "γ = 0.1 is a universal good setting." γ has units of 1/price, so the right value for a $100 stock is meaningless for a $60,000 BTC contract. Teams often tune it indirectly, e.g. "one unit of inventory should skew quotes by X ticks".

## 10. What the model leaves out, and practical additions

### Adverse selection

AS assumes fills tell you nothing about the future mid. Let's break that: after 30% of fills, the mid jumps 0.5 *against* the maker (a sell into our bid is followed by a drop).

```python
import numpy as np

s0, T, sigma, dt = 100.0, 1.0, 2.0, 0.005
k, A = 1.5, 140.0
n_steps, n_paths = int(T / dt), 1000


def run(gamma, symmetric_spread=None, informed=0.0, jump=0.0,
        q_max=None, fee=0.0, seed=42):
    """Inventory (AS) quoter, or a symmetric quoter if symmetric_spread is set.
    informed: probability that a fill is followed by a mid jump of `jump` against us.
    fee: cost per fill in price units (negative = maker rebate)."""
    rng = np.random.default_rng(seed)
    s = np.full(n_paths, s0)
    q = np.zeros(n_paths)
    cash = np.zeros(n_paths)
    fills = np.zeros(n_paths)
    spreads = []
    for i in range(n_steps):
        tau = T - i * dt
        if symmetric_spread is None:
            r = s - q * gamma * sigma**2 * tau
            half = (gamma * sigma**2 * tau + (2 / gamma) * np.log(1 + gamma / k)) / 2
        else:
            r, half = s, symmetric_spread / 2
        bid, ask = r - half, r + half
        spreads.append(np.mean(ask - bid))
        p_bid = np.clip(A * np.exp(-k * (s - bid)) * dt, 0, 1)
        p_ask = np.clip(A * np.exp(-k * (ask - s)) * dt, 0, 1)
        if q_max is not None:                      # stop quoting the side that adds risk
            p_bid = np.where(q >= q_max, 0.0, p_bid)
            p_ask = np.where(q <= -q_max, 0.0, p_ask)
        hit_b = rng.random(n_paths) < p_bid
        hit_a = rng.random(n_paths) < p_ask
        q += hit_b.astype(float) - hit_a
        cash += np.where(hit_a, ask, 0.0) - np.where(hit_b, bid, 0.0)
        n_fill = hit_b.astype(float) + hit_a
        fills += n_fill
        cash -= fee * n_fill
        # adverse selection: an informed seller hit our bid -> price drops, and vice versa
        informed_move = (rng.random(n_paths) < informed) * jump
        s += informed_move * (hit_a.astype(float) - hit_b)
        s += sigma * np.sqrt(dt) * np.where(rng.random(n_paths) < 0.5, 1, -1)
    pnl = cash + q * s
    return np.mean(spreads), pnl, q, fills


def row(name, out):
    spr, pnl, q, fills = out
    print(f"{name:<28}{spr:>7.2f}{pnl.mean():>9.1f}{pnl.std():>8.1f}"
          f"{np.abs(q).max():>7.0f}{fills.mean():>8.0f}")


print(f"{'case':<28}{'spread':>7}{'mean':>9}{'std':>8}{'max|q|':>7}{'fills':>8}")
for g in (0.01, 0.1, 1.0):                      # the gamma table in section 9
    out = run(g)
    row(f"AS gamma={g}", out)
    row(f"  symmetric, same spread", run(g, symmetric_spread=out[0]))
print("-- adverse selection: 30% of fills followed by a 0.5 move against us")
row("AS gamma=0.1", run(0.1, informed=0.3, jump=0.5))
row("  symmetric 1.49", run(0.1, symmetric_spread=1.49, informed=0.3, jump=0.5))
print("-- inventory cap and fees (gamma=0.1)")
row("AS, |q| <= 5", run(0.1, q_max=5))
row("AS, fee 0.02 per fill", run(0.1, fee=0.02))
row("AS, rebate 0.02 per fill", run(0.1, fee=-0.02))
```

```text
(gamma table: see section 9)
-- adverse selection: 30% of fills followed by a 0.5 move against us
AS gamma=0.1                   1.49     58.8     6.8     10      97
  symmetric 1.49               1.49     57.7    18.9     33      92
-- inventory cap and fees (gamma=0.1)
AS, |q| <= 5                   1.49     64.8     6.4      5      97
AS, fee 0.02 per fill          1.49     63.0     6.3     10      97
AS, rebate 0.02 per fill       1.49     66.9     6.6     10      97
```

Mean profit drops by about 6 for the AS maker and by over 10 for the symmetric one, whose PnL standard deviation jumps to 18.9 — informed flow pushes it into exactly the positions that then lose. Real makers fight back with short-term signals (order-book imbalance, microprice from topic 24, moves on correlated venues) that shift quotes *before* the informed flow arrives, and by pulling quotes around news.

### Inventory limits

A hard cap `|q| ≤ q_max` (stop quoting the side that would increase risk) is cheap here: capping at 5 barely changes mean PnL. In production it is non-negotiable, alongside notional and loss limits (topic 38).

### Fees, rebates and tick size

Each fill pays or receives a fee. With ~97 fills per session, a fee of 0.02 per fill costs about 1.9 of PnL (65.0 → 63.0) and a rebate of the same size adds it back. Real books also have a **tick size**: quotes must be rounded to the grid, and a "tight" theoretical spread may round to one tick where you are queued behind everybody.

### Latency and queue position

The model assumes you can update quotes continuously at no cost. Real bots send cancel/replace messages that take time; a stale quote after a price jump gets **picked off**. Being first in the queue at a price level matters as much as the price itself (topic 24). Exchanges also enforce message rate limits.

Later work fills some gaps — Guéant, Lehalle and Fernandez-Tapia (2013) solve a version with inventory bounds — and open-source bots such as Hummingbot ship AS-style strategies you can read.

## 11. Engineering a market-making bot

```text
  market data (WS book + trades)        own orders & fills (private WS)
            |                                       |
            v                                       v
   [book builder] -> mid, microprice, σ̂     [position keeper] -> q, cash, PnL
            \                                       /
             v                                     v
              [quote engine]  r = s − q·γ·σ²·(T−t), spread, tick rounding
                     |
                     v
              [risk gate]  |q| ≤ q_max, notional, loss limit, price collar, stale-data check
                     |
                     v
              [order manager]  cancel/replace, client order ids, rate limits
                     |
                     v
                  exchange
```

Practical rules:

| Rule | Why |
|---|---|
| Re-quote only when the target moves by ≥ 1 tick | Saves message budget; avoids losing queue position for nothing |
| Pull quotes when market data is stale or gapped | A quote based on an old mid is a free option for others (topic 32) |
| Position comes from fills, reconciled with the exchange | Missed fill messages make q wrong, and then every skew is wrong (topic 37) |
| Kill switch: cancel all on loss limit or disconnect | The 3 a.m. scenario (topic 38) |
| Treat `T` as a rolling horizon (e.g. a session, or a constant window) | Crypto trades 24/7 and has no natural session end |

> **Interview angle:** "Your market maker is profitable in simulation but loses live. What do you check?" Adverse selection (are fills followed by moves against you?), latency (stale quotes picked off), fees and tick rounding, queue position, and whether the simulator's fill model is too generous.

## 12. Practice exercises

### Exercise 1 — Quotes by hand

`s = 50`, `q = −4`, `γ = 0.05`, `σ = 1`, `T − t = 0.5`, `k = 2`. Compute r, the spread, the bid and the ask.

**Answer:**

```text
r      = 50 − (−4) · 0.05 · 1 · 0.5 = 50 + 0.1 = 50.1
spread = 0.05 · 1 · 0.5 + (2 / 0.05) · ln(1 + 0.05 / 2)
       = 0.025 + 40 · 0.024693 = 0.025 + 0.98772 = 1.0127
bid = 50.1 − 0.50636 = 49.5936      ask = 50.1 + 0.50636 = 50.6064
```

Running `as_quotes(50.0, -4, 0.5, T=1.0, sigma=1.0, gamma=0.05, k=2.0)` prints `r=50.1000 spread=1.0127 bid=49.5936 ask=50.6064`. Short inventory, so the quotes move up and the bid is the eager side.

### Exercise 2 — The limits

With `k = 1.5`, what does the spread tend to (a) as γ → 0, (b) as t → T with γ = 0.1?

**Answer:** (a) `(2/γ)·ln(1+γ/k) → 2/k = 1.333` and the inventory term vanishes; with γ = 0.01 the order-flow term is already 1.329. (b) the inventory term `γσ²(T−t)` → 0, leaving `20 · ln(1.0667) = 1.291`.

### Exercise 3 — PnL accounting

Mid starts at 100. You buy 2 units at 99.30 and sell 1 at 100.70. At the end the mid is 98.00. What is your PnL, and how does it split into spread capture and inventory loss?

**Answer:** cash = −2 · 99.30 + 100.70 = −97.90; inventory 1 unit marked at 98.00 → PnL = −97.90 + 98.00 = **+0.10**. Split: one matched round trip earned 1.40; the leftover unit bought at 99.30 now marks at 98.00, a loss of 1.30. 1.40 − 1.30 = 0.10.

### Exercise 4 — Predict the fee effect

The AS run makes about 97 fills per path with mean PnL 65.0. Predict mean PnL with a maker fee of 0.02 per fill, then check against the simulation.

**Answer:** 65.0 − 97 · 0.02 ≈ 65.0 − 1.94 = **63.1**; the simulation prints 63.0. Fees scale with fills, not with profit — a strategy with thin edge per fill can be wiped out by one fee tier.

### Exercise 5 — Calibrate k by hand

Resting 0.5 from the mid you get 50 fills per unit time; resting 1.0 away you get 25. Find k and A.

**Answer:** `25 / 50 = exp(−k · 0.5)` → `k = ln 2 / 0.5 = 1.386`. Then `A = 50 · exp(1.386 · 0.5) = 50 · 2 = 100`.

### Exercise 6 — Find the bug

A teammate's quoter computes `r = s + q * gamma * sigma**2 * tau`. Everything else is the section 8 simulator. Predict what happens, then run it.

**Answer:** the skew has the wrong sign: when long, the bot *raises* its quotes, buying more eagerly and selling less. Inventory runs away instead of mean-reverting:

```text
strategy   avg spread  mean PnL  std PnL  mean q_T  std q_T
inventory        1.49   -2283.9    290.2     12.91    192.7
symmetric        1.49      68.2     13.8     -0.20      8.6
```

Mean PnL −2,284 with inventory std 193 versus 2.9 for the correct sign. A unit test such as "with q > 0 the ask must be closer to the mid than the bid" would catch this before it ships.

### Exercise 7 — Interview: explain the result

"In the simulation the symmetric quoter makes more money. Why would anyone use AS?"

**Answer:** the symmetric quoter's extra ~3 of mean profit costs double the PnL standard deviation and three times the inventory dispersion. Per unit of risk AS is far better (65.0/6.5 ≈ 10 vs 68.2/13.8 ≈ 5) and needs less capital; with adverse selection the symmetric quoter even loses its mean advantage (57.7 vs 58.8).

## 13. Summary

- A market maker earns **spread capture** and risks **inventory** and **adverse selection**; fees can add or subtract.
- Naive symmetric quoting lets inventory random-walk; **skewing** quotes against inventory pulls it back.
- AS model: mid `dS = σ dW`, CARA utility with risk aversion **γ**, fill intensity `λ(δ) = A·exp(−kδ)`.
- **Reservation price** `r = s − q·γ·σ²·(T−t)`; **spread** `γ·σ²·(T−t) + (2/γ)·ln(1+γ/k)`, quoted around r.
- Simulation reproduces the paper: slightly lower mean profit than a symmetric quoter, half the PnL volatility, much tighter inventory.
- Real bots add adverse-selection signals, inventory caps, fees and tick rounding, latency handling and a kill switch.

### Key terms

| Term | Plain meaning |
|---|---|
| Market maker | A trader who continuously quotes both a bid and an ask |
| Spread capture | Profit from buying at the bid and selling at the ask |
| Inventory risk | Loss from holding a position while the price moves |
| Adverse selection | Being filled mostly by traders who know more than you |
| Reservation price | Your private valuation of the asset given your inventory |
| Risk aversion (γ) | How strongly you penalise PnL variance |
| Order-arrival decay (k) | How quickly fill probability falls as quotes move away from the mid |
| Skew | Moving both quotes to lean against your inventory |
| Picked off | A stale quote filled after the price moved |

### Further reading

- M. Avellaneda & S. Stoikov, "High-frequency trading in a limit order book", *Quantitative Finance* 8(3), 2008.
- O. Guéant, C.-A. Lehalle & J. Fernandez-Tapia, "Dealing with the inventory risk: a solution to the market making problem", *Mathematics and Financial Economics*, 2013.

Next: topic 31 turns to Marcos López de Prado's ideas for doing machine learning on financial data without fooling yourself.
