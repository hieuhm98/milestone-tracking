# Asset Classes – Equities, Futures, FX and Rates

## 1. Why asset classes matter for a quant developer

Your first week on a quant team. A researcher sends a message: "My momentum backtest on AAPL shows a 75% crash in August 2020 and the strategy shorted right before it. Is that real?" It is not. Apple did a **4-for-1 stock split** on 31 August 2020: every share became four shares worth a quarter of the price. Nothing happened to shareholders' wealth, but the raw price series fell from about $500 to about $125 overnight, and the backtest read that as a crash.

A week later a second message: "My crude-oil trend strategy makes money every month on the same day." That is the **futures roll**: the data stitched one expiring contract to the next without adjusting for the price gap between them, and the strategy is "trading" a gap that no one could ever capture.

Both are data-engineering bugs, and preventing them is the quant developer's job. To do it you need to know how each **asset class** works:

| Asset class | What you own or agree to | The data trap a developer must handle |
|---|---|---|
| Equities | A share of a company | Splits, dividends, delistings, ticker changes |
| Futures | A standardised contract to buy/sell later | Expiry, rolling, daily mark-to-market, multipliers |
| FX | One currency against another | Quote conventions, pips, 24-hour sessions |
| Rates | Bonds and interest-rate contracts | Price vs yield, day counts, accrued interest |

Options (topic 22) and crypto perpetuals (topic 23) build on the futures ideas here.

> **Not investment advice.** Every example is an engineering and arithmetic exercise. Real trading needs risk limits and the real contract specifications from the exchange.

---

## 2. Equities: shares, exchanges and the price you see

A **share** (stock, equity) is a slice of ownership in a company: 100 of 1,000,000 shares outstanding is 0.01% of its future profits. Shares trade on **exchanges** (NYSE, Nasdaq, HOSE in Vietnam) and off-exchange venues. Three numbers describe a stock at any moment:

- **Last price** — the price of the most recent trade.
- **Bid / ask** — the best price someone will pay / accept right now (topic 24 goes deep on this).
- **Close** — the official closing price, usually set by a closing auction.

Daily bar data (open, high, low, close, volume = **OHLCV**) is what most low-frequency research starts from.

### Long and short

- **Long**: you buy and profit if the price rises. Loss is limited to what you paid (the price can't go below 0).
- **Short**: you borrow shares, sell them, and buy back later. You profit if the price falls; the loss is in theory unlimited, because the price can rise without limit. Section 10 covers the mechanics and costs.

### Market capitalisation

**Market cap** = price × shares outstanding. A $100 stock with 1,000 shares has a $100,000 cap. Cap is what index weights are built from, so it matters in the next section.

> **Common misconception:** "A $500 stock is more expensive than a $50 stock." Price per share alone says nothing about value — a company can split its shares 10-for-1 and nothing changes except the number on the screen. Compare valuations (cap, earnings), not share prices.

---

## 3. Indices and ETFs

An **index** is a number that tracks a basket of stocks: S&P 500, Nasdaq-100, VN30. Most modern indices are **capitalisation-weighted**: each stock's weight is its market cap divided by the total cap.

### Worked example by hand

| Stock | Price | Shares | Market cap | Weight |
|---|---|---|---|---|
| AAA | 100 | 1,000 | 100,000 | 25% |
| BBB | 50 | 4,000 | 200,000 | 50% |
| CCC | 20 | 5,000 | 100,000 | 25% |
| **Total** | | | **400,000** | 100% |

If AAA rises 10% (to 110) and the others are flat, the index rises `0.25 × 10% = 2.5%` (new total cap 410,000 / 400,000).

A **price-weighted** index (like the Dow Jones Industrial Average) just averages prices. The same move gives `(110+50+20)/(100+50+20) − 1 = 5.88%`, because AAA has the highest price, not the biggest company. Knowing which weighting your benchmark uses changes your hedge ratio.

In real indices the "shares" are usually **free-float** shares (those available to trade), and the sum is divided by a **divisor** the index provider adjusts so that corporate actions and membership changes don't make the index jump.

### ETFs

An **ETF** (exchange-traded fund) is a fund whose units trade like a stock. SPY tracks the S&P 500, QQQ the Nasdaq-100. Large dealers called **authorised participants** can create new ETF units by delivering the underlying basket, or redeem units for the basket. That **creation/redemption** arbitrage keeps the ETF's price close to its **NAV** (net asset value).

For a quant developer, ETFs are a cheap way to trade (or hedge) a whole index, a classic pair-trading universe (SPY/QQQ, topic 29), and a data trap of their own: they pay dividends, and leveraged ETFs reverse-split often.

> **Interview angle:** "How would you hedge the market exposure of a portfolio of 50 US tech stocks?" A good answer: estimate the portfolio's beta to an index (regression, topic 16), then short that beta times the portfolio value in an index future (ES/NQ) or ETF (SPY/QQQ). Mention the costs: futures need rolling, ETF shorts need borrow.

---

## 4. Corporate actions and adjusted prices

A **corporate action** is a company event that changes the share count or pays out value: **splits**, **reverse splits**, **cash dividends**, spin-offs, mergers, ticker changes. They create jumps in the raw price that are not returns.

### Splits

In an N-for-1 split, each share becomes N shares and the price divides by N. A 2-for-1 split on a $404 stock gives two shares at about $202. Holder's wealth: unchanged.

### Cash dividends

On the **ex-dividend date** (ex-date) the stock starts trading without the right to the next dividend, so its price drops by roughly the dividend. If a stock closed at $203 and pays $1.99, it opens "ex" around $201. The holder lost $1.99 of price but receives $1.99 in cash: total wealth roughly unchanged.

### Adjustment factors

The standard fix is **backward adjustment**: keep today's prices as they are and multiply all *earlier* prices by a factor, so returns across the event are correct.

- Split N-for-1 on day t: factor for earlier days = `1 / N`.
- Dividend D on ex-date t, previous close P: factor for earlier days = `1 − D / P`.
- Several events: multiply the factors of all events that happen *after* a given day.

By hand: previous close 203, dividend 1.99 → factor `1 − 1.99/203 = 0.990197`. All prices before the ex-date get multiplied by 0.990197; prices before the split also get × 0.5.

### Code: build an adjusted close

```python
import pandas as pd

raw = pd.DataFrame(
    {
        "close": [402.0, 398.0, 404.0, 201.0, 203.0, 199.0, 200.0],
        "split": [1, 1, 1, 2, 1, 1, 1],          # 2-for-1 split effective on day 4
        "dividend": [0, 0, 0, 0, 0, 1.99, 0],    # $1.99 cash dividend, ex-date day 6
    },
    index=pd.date_range("2026-03-02", periods=7, freq="B"),
)

# Factor for each day = product of all FUTURE events' adjustments.
prev_close = raw["close"].shift(1)
event_factor = (1 / raw["split"]) * (1 - raw["dividend"] / prev_close)
event_factor = event_factor.fillna(1.0)

# An event on day t adjusts every price BEFORE day t.
adj_factor = event_factor[::-1].cumprod()[::-1].shift(-1).fillna(1.0)
raw["adj_close"] = (raw["close"] * adj_factor).round(4)

raw["raw_ret"] = raw["close"].pct_change().round(4)
raw["adj_ret"] = raw["adj_close"].pct_change().round(4)
print(raw)
```

```text
            close  split  dividend  adj_close  raw_ret  adj_ret
2026-03-02  402.0      1      0.00   199.0296      NaN      NaN
2026-03-03  398.0      1      0.00   197.0492  -0.0100  -0.0100
2026-03-04  404.0      1      0.00   200.0198   0.0151   0.0151
2026-03-05  201.0      2      0.00   199.0296  -0.5025  -0.0050
2026-03-06  203.0      1      0.00   201.0100   0.0100   0.0100
2026-03-09  199.0      1      1.99   199.0000  -0.0197  -0.0100
2026-03-10  200.0      1      0.00   200.0000   0.0050   0.0050
```

The raw return on the split day is −50.25%; the adjusted one is −0.50%, the real move (201 vs 404/2 = 202). On the ex-date the raw return is −1.97% but the adjusted one is −1.00%, close to the total return `(199 + 1.99)/203 − 1 = −0.99%`.

### Rules that keep pipelines correct

- **Store raw prices and corporate actions separately**; compute adjusted series on read. Adjusted history changes with every new dividend, so a stored "adjusted close" goes stale.
- **Adjusted prices for returns and signals**, **raw prices for orders** — you can't send an order at an adjusted price.
- Check what your vendor's "adjusted close" includes: splits only, or dividends too.
- Keep **delisted stocks**, or the backtest only sees winners (**survivorship bias**, topic 35).

> **Try it yourself:** add a 3-for-1 split on the last day and check that every earlier adjusted price divides by 3 while the adjusted returns stay the same.

---

## 5. Futures: standardised contracts

A **futures contract** is an agreement to buy or sell an asset at a set price on a future date, traded on an exchange (CME, ICE, Eurex, HNX for VN30 futures). The exchange's **clearing house** becomes the counterparty to both sides, so you don't care who is on the other side.

Everything about the contract is standardised in its **contract specification**. Example: the CME **E-mini S&P 500** (symbol ES), as published by CME at the time of writing — always check the current spec:

| Field | ES value | Meaning |
|---|---|---|
| Underlying | S&P 500 index | What the price tracks |
| Multiplier | $50 × index | Dollar value of 1 index point |
| Tick size | 0.25 index points | Smallest price step |
| Tick value | 0.25 × $50 = $12.50 | PnL of a one-tick move per contract |
| Expiry months | Mar, Jun, Sep, Dec (H, M, U, Z) | Quarterly cycle |
| Settlement | Cash | No shares are delivered |

The smaller **Micro E-mini** (MES) has a $5 multiplier: the same index, one tenth of the exposure.

### Notional and PnL

**Notional value** = price × multiplier. One ES at 5,000 = `5,000 × 50 = $250,000` of S&P 500 exposure.

**PnL** = (exit − entry) × multiplier × contracts. Long 2 ES from 5,000.00 to 4,955.75: `−44.25 × 50 × 2 = −$4,425`.

### Month codes and symbols

Symbols combine root + month code + year: `ESZ6` = ES December 2026 (F Jan, G Feb, H Mar, J Apr, K May, M Jun, N Jul, Q Aug, U Sep, V Oct, X Nov, Z Dec). A one-digit year is ambiguous across decades — store the full expiry date.

### Cash vs physical settlement

- **Cash-settled** (equity index futures): the final mark-to-market is paid in cash.
- **Physically delivered** (crude oil CL, many bond and grain futures): hold through expiry and you must deliver or take delivery. A bot that forgets to roll one is an operational incident.

> **Common misconception:** "Buying one ES contract costs $250,000." You don't pay the notional. You post **margin** — a fraction of it — and settle gains and losses daily. That is where the leverage comes from.

---

## 6. Margin and daily mark-to-market

Futures use **margin** as a performance bond, not a down payment:

- **Initial margin** — the deposit required to open a position.
- **Maintenance margin** — the minimum balance you must keep. Below it, you get a **margin call** and must top the account back up to the *initial* level (or the broker reduces your position).
- **Variation margin** — every day, the clearing house **marks every position to market** at the official **settlement price**, and the day's gain or loss moves in cash between accounts.

Margin levels are set by the exchange and your broker and change with volatility. For ES they have been in the low tens of thousands of dollars per contract in recent years; the numbers below are **illustrative only**.

### Worked example

Long 2 ES at 5,000.00, illustrative initial margin $20,000 and maintenance $18,000 per contract. Deposit $40,000.

Day 1 settle 4,987.50: variation = `(4,987.50 − 5,000.00) × 50 × 2 = −$1,250`. Balance $38,750 — still above the $36,000 maintenance level.

```python
MULT = 50            # ES: $50 per index point
INITIAL = 20_000     # illustrative initial margin per contract
MAINT = 18_000       # illustrative maintenance margin per contract

settles = [5000.00, 4987.50, 4962.25, 4931.00, 4955.75]
contracts = 2
balance = contracts * INITIAL   # deposit exactly the initial margin

print(f"{'day':>3} {'settle':>8} {'var_margin':>11} {'balance':>9}  note")
print(f"{0:>3} {settles[0]:>8.2f} {'':>11} {balance:>9,.0f}  opened long {contracts} @ {settles[0]:.2f}")

for day in range(1, len(settles)):
    vm = (settles[day] - settles[day - 1]) * MULT * contracts
    balance += vm
    note = ""

    if balance < contracts * MAINT:
        top_up = contracts * INITIAL - balance
        note = f"MARGIN CALL: deposit {top_up:,.0f}"
        balance += top_up

    print(f"{day:>3} {settles[day]:>8.2f} {vm:>11,.0f} {balance:>9,.0f}  {note}")

total = (settles[-1] - settles[0]) * MULT * contracts
print(f"total PnL = {total:,.0f}")
```

```text
day   settle  var_margin   balance  note
  0  5000.00                40,000  opened long 2 @ 5000.00
  1  4987.50      -1,250    38,750  
  2  4962.25      -2,525    36,225  
  3  4931.00      -3,125    40,000  MARGIN CALL: deposit 6,900
  4  4955.75       2,475    42,475  
total PnL = -4,425
```

On day 3 the balance falls to $33,100, below $36,000, so you must deposit $6,900 to get back to $40,000 (the balance shown is after the deposit). The total PnL is the same −$4,425 you get from entry and exit alone — mark-to-market changes *when* cash moves, not how much.

For the systems you build: a backtest that ignores daily settlement can "survive" a drawdown that in reality would have forced liquidation, and the risk system must track **margin utilisation** intraday, not only at end of day.

> **Interview angle:** "Why do futures have daily settlement?" It caps how much loss can build up before the clearing house collects it, so a default costs at most about one day's move. That is why the clearing house can stand between every buyer and seller.

---

## 7. Futures pricing: cost of carry, contango and backwardation

Why does a futures price differ from the **spot** price (the price for immediate delivery)? Because holding the asset until the delivery date has costs and benefits. The **cost-of-carry** model, with continuous compounding:

```text
F = S × exp((r + u − q − y) × T)

S  spot price          r  risk-free interest rate
T  years to expiry     q  income from the asset (dividend yield)
u  storage cost        y  convenience yield (benefit of holding the physical asset)
```

The intuition: buying the future instead of the asset lets you keep your cash in the bank (earn r) but you miss the dividends (q). If the futures price were far above this "fair value", you could buy the stock basket, sell the future and lock in a profit — **index arbitrage** keeps them close.

### By hand

S&P 500 at 5,000, r = 4.5%, dividend yield q = 1.5%, 3 months (T = 0.25): `F = 5000 × exp(0.03 × 0.25) = 5037.64`. The difference `F − S` is the **basis** (some desks define basis as `S − F`; check the convention in your team).

```python
import math

S, r, q = 5000.0, 0.045, 0.015
for months in (1, 3, 6, 12):
    T = months / 12
    F = S * math.exp((r - q) * T)
    print(f"T={months:>2}m  fair F = {F:,.2f}  basis F-S = {F - S:6.2f}")
```

```text
T= 1m  fair F = 5,012.52  basis F-S =  12.52
T= 3m  fair F = 5,037.64  basis F-S =  37.64
T= 6m  fair F = 5,075.57  basis F-S =  75.57
T=12m  fair F = 5,152.27  basis F-S = 152.27
```

### Contango and backwardation

- **Contango**: later-dated futures trade *above* nearer ones (and above spot). Normal when carry is positive: interest + storage > income.
- **Backwardation**: later-dated futures trade *below*. Happens when holding the physical asset is valuable right now (a supply shortage gives a high convenience yield).

```text
price
  ^                         contango: curve slopes up
  |                  * Jun
  |           * Mar
  |    * spot
  |
  |    * spot
  |           * Mar
  |                  * Jun  backwardation: curve slopes down
  +---------------------------------> expiry
```

### Convergence

As expiry approaches, T → 0 and the futures price **converges** to spot. The basis shrinks to zero at expiry. This is the engine behind the crypto cash-and-carry trade in topic 23.

> **Common misconception:** "Contango means the market expects the price to rise." Not necessarily. Contango mostly reflects carry costs (interest, storage). A long futures position in a contango market loses the basis as it converges, even if spot doesn't move — this **roll yield** is why long-only commodity funds can lag the spot price for years.

---

## 8. Expiry, rolling and continuous contracts

A futures position dies at expiry. To keep exposure, a trader **rolls**: sells the expiring (front) contract and buys the next one. Most volume migrates to the next contract several days before expiry; the **roll date** is a rule your team chooses (fixed days before expiry, or when the next contract's volume or open interest overtakes the front).

### The research problem

A researcher wants one long price history for "crude oil", but each contract lives only months. Joining them naively creates a jump on each roll date equal to the price gap between the two contracts — a fake return.

Fixes:

| Method | How | Keeps | Breaks |
|---|---|---|---|
| Naive splice | Just switch contract | Real price levels | Returns on roll days (fake jumps) |
| **Back-adjusted** (difference, "Panama") | Add the roll gap to all earlier prices | Point (dollar) changes | Old prices can go negative; % returns slightly off |
| **Ratio-adjusted** | Multiply earlier prices by back/front ratio | % returns | Dollar PnL per point |

### Code: naive splice vs back-adjusted

```python
import numpy as np
import pandas as pd

rng = np.random.default_rng(42)
days = pd.date_range("2026-02-02", periods=10, freq="B")
spot = 80 + np.cumsum(rng.normal(0, 0.5, len(days)))

# Two oil contracts in contango: the March one ~1.2 below the April one.
front = pd.Series(spot + 0.4, index=days).round(2)   # CLH (March)
back = pd.Series(spot + 1.6, index=days).round(2)    # CLJ (April)
roll_day = days[5]                                   # switch to April here

naive = pd.concat([front[:roll_day].iloc[:-1], back[roll_day:]])

gap = back[roll_day] - front[roll_day]               # price gap on roll day
back_adj = naive.copy()
back_adj.loc[back_adj.index < roll_day] += gap       # shift history up by the gap
# ratio-adjusted: multiply instead, by back[roll_day] / front[roll_day]

out = pd.DataFrame({"front": front, "back": back, "naive": naive,
                    "back_adj": back_adj.round(2)})
print(out.iloc[3:8])
print(f"gap on roll day = {gap:.2f}")
print("naive return on roll day   :", round(naive.pct_change()[roll_day], 4))
print("true April return that day :", round(back.pct_change()[roll_day], 4))
print("back_adj return on roll day:", round(back_adj.pct_change()[roll_day], 4))
```

```text
            front   back  naive  back_adj
2026-02-05  80.88  82.08  80.88     82.08
2026-02-06  79.90  81.10  79.90     81.10
2026-02-09  79.25  80.45  80.45     80.45
2026-02-10  79.32  80.52  80.52     80.52
2026-02-11  79.16  80.36  80.36     80.36
gap on roll day = 1.20
naive return on roll day   : 0.0069
true April return that day : -0.008
back_adj return on roll day: -0.008
```

On the roll day oil actually *fell* 0.8%, but the naive series shows +0.69% because it jumped from the cheaper March price to the dearer April price. In contango, every roll adds such a fake gain — exactly the "makes money every month on the same day" bug from section 1.

### Rules

- **Signals** from an adjusted continuous series; **execution and PnL** from the real contract you hold.
- The roll costs money in practice: two trades, two spreads, and you pay or earn the calendar spread. A backtest must charge it.
- Store each contract separately with its expiry; build continuous series as a view, with the roll rule recorded as a parameter.

---

## 9. FX and rates at a glance

### FX (foreign exchange)

A **currency pair** quotes how much of the **quote** currency buys one unit of the **base**: EUR/USD = 1.0850 means 1 euro costs 1.0850 dollars. FX trades almost 24 hours a day, five days a week, mostly **over the counter** (between banks and through electronic venues), not on one central exchange.

- A **pip** is the conventional small unit: 0.0001 for most pairs (0.01 for JPY pairs).
- A **standard lot** = 100,000 units of the base. One pip on 1 lot of EUR/USD = `100,000 × 0.0001 = $10`.
- Long 2 lots EUR/USD from 1.0850 to 1.0812: `(1.0812 − 1.0850) × 200,000 = −$760`.

Developer traps: pairs quoted both ways (USD/VND vs VND/USD), converting PnL into the account currency, and **rollover/swap** — holding a spot FX position overnight earns or pays the interest-rate difference between the two currencies.

### Rates (interest-rate products)

A **bond** pays coupons and returns its face value at maturity. Its price is the present value of those cash flows, so **price and yield move in opposite directions**. A 10-year bond with a 4% annual coupon, priced at a 5% yield, is worth 92.28 per 100 face. Raising the yield by one basis point (0.01%) lowers the price by about 0.073 — that sensitivity is the bond's **DV01** (dollar value of one basis point), the main risk number of a rates desk.

Much rates trading uses **futures** (Treasury, SOFR) and **swaps** (fixed for floating payments). The developer gotchas are conventions: **day-count** rules (ACT/360, 30/360, ACT/ACT), accrued interest ("clean" vs "dirty" price) and holiday calendars.

---

## 10. Leverage, long/short and borrowing to short

### Leverage

**Leverage** = gross exposure / equity. With $100,000 in the account and long 2 ES at 5,000 (notional `2 × 5,000 × 50 = $500,000`), leverage is **5×**. A 1% fall in the index loses $5,000, or 5% of equity. A 20% fall wipes out the account.

Leverage is built in for futures, FX and crypto perpetuals. For stocks, a broker **margin account** lends against your holdings (in the US, Regulation T sets 50% initial margin for stock purchases; brokers add their own rules).

### Short selling mechanics

To short a stock you must **borrow** it first (through your prime broker's **securities lending** desk):

1. Locate shares to borrow (a "**locate**").
2. Sell them; the cash is held as collateral.
3. Pay a **borrow fee** (annual rate, charged daily). Easy-to-borrow stocks cost a fraction of a percent per year; **hard-to-borrow** names can cost tens of percent.
4. Pay any **dividends** the stock pays to the lender (you owe them, because the lender lost them).
5. Buy back and return the shares. The lender can also **recall** them, forcing you to close.

### By hand

Short 1,000 shares at $50, cover at $45 after 30 days. Borrow fee 3%/year on $50,000, ACT/360: `0.03 × 50,000 × 30/360 = $125`. A $0.50 dividend paid during the period costs `$500`.

```text
gross PnL   = (50 − 45) × 1,000 = 5,000
borrow fee  = 125
dividend    = 500
net PnL     = 4,375
```

### What changes in code

- A short has **negative quantity**; `(price − entry) × qty` then works for both sides.
- A long/short backtest must charge borrow fees and exclude stocks that were **not borrowable** — otherwise the short side profits from names no one could short (often the ones that fell most).
- Some markets restrict shorting (rules on price declines, crisis bans, limits for retail). Check before assuming you can short.

> **Common misconception:** "Short and long are symmetric." They are not: a long's loss is capped at 100%, a short's isn't; the short pays borrow and dividends; and the lender can recall the shares at the worst time (a **short squeeze**).

---

## 11. Putting it together: the security master and data pitfalls

Every serious trading system has a **security master**: the table that says what each instrument is. A minimal one:

| Field | Example (stock) | Example (future) |
|---|---|---|
| internal_id | 100231 | 200877 |
| symbol | AAPL | ESZ6 |
| asset_class | equity | future |
| exchange | XNAS | XCME |
| currency | USD | USD |
| multiplier | 1 | 50 |
| tick_size | 0.01 | 0.25 |
| expiry | — | 2026-12-18 |
| valid_from / valid_to | listing → delisting | listing → expiry |

Use an **internal id**, not the ticker, as the key: tickers get reused and renamed (Facebook's ticker FB became META in 2022; an old ticker can be reassigned to a different company years later).

### Pitfalls checklist

- **Split jumps** and **fake roll returns** — adjust (sections 4 and 8).
- **Multiplier missing** — PnL off by 50× (ES) or 1,000× (CL is 1,000 barrels).
- **Survivorship and point-in-time membership** — "S&P 500 stocks in 2015" means the 2015 list, not today's.
- **Time zones and sessions** — CME futures and NYSE stocks "close" at different times; FX has no single close.
- **Currency** — convert every PnL to one reporting currency at the right FX rate and time.

> **Interview angle:** "Design the table that lets a backtest know which stocks were tradable on any past date." Expected ideas: an internal id, valid-from/valid-to ranges for listings and index membership, a separate corporate-actions table, and point-in-time queries (as-of joins, topic 33).

---

## 12. Practice exercises

### Exercise 1 — Index weights by hand

An index has three stocks: X (price 40, 5,000 shares), Y (price 100, 1,000 shares), Z (price 25, 4,000 shares). Compute the cap weights. If Y falls 10%, what is the index return?

**Answer:** Caps: X 200,000, Y 100,000, Z 100,000, total 400,000 → weights 50%, 25%, 25%. Index return `= 0.25 × (−10%) = −2.5%` (new total 390,000 / 400,000 − 1).

### Exercise 2 — Dividend adjustment factor

A stock closes at $80.00. The next day is the ex-date of a $1.20 dividend. What factor multiplies all prices before the ex-date? What is the adjusted value of the $80.00 close?

**Answer:** `1 − 1.20 / 80 = 0.985`, so the adjusted close is `80 × 0.985 = 78.80`. An ex-date open at $78.80 is then a 0% adjusted return.

### Exercise 3 — Futures PnL and tick value

You short 3 Micro E-mini S&P 500 contracts (MES, $5 per point, tick 0.25) at 5,120.50 and buy them back at 5,101.25. What is the tick value, how many ticks did you make, and what is the PnL?

**Answer:** Tick value `0.25 × 5 = $1.25`. Move `19.25` points = 77 ticks. PnL `= 19.25 × 5 × 3 = +$288.75` (a short gains when the price falls).

### Exercise 4 — Margin call

Long 1 ES at 5,000, initial margin $20,000, maintenance $18,000 (illustrative). At what settlement price do you first get a margin call?

**Answer:** You get a call when the balance falls below $18,000, i.e. after a loss of more than $2,000 = 40 points. So any settlement below **4,960.00** triggers a call (at exactly 4,960 the balance is $18,000, which is not *below* maintenance). You then deposit enough to get back to $20,000.

### Exercise 5 — Fair value

Gold spot is $2,000, the interest rate is 4%, storage costs 0.5% per year, no income or convenience yield. Compute the fair 6-month futures price. Is the curve in contango or backwardation?

**Answer:** `F = 2000 × exp((0.04 + 0.005) × 0.5) = 2000 × exp(0.0225) ≈ 2045.51`. F > S, so **contango**.

```python
import math
print(round(2000 * math.exp((0.04 + 0.005) * 0.5), 2))   # 2045.51
```

### Exercise 6 — Debug the continuous contract

A colleague's code builds a continuous contract by concatenating front-month prices and computing `pct_change()` directly. Their trend strategy on natural gas shows a steady loss on every roll date, the opposite of the crude-oil bug. What is the likely market state, and how do you fix the code?

**Answer:** Each roll jumps to a *cheaper* next contract, so the curve is in **backwardation** and the naive splice shows a fake loss. Fix: back- or ratio-adjust before computing returns, and compute PnL from the contract actually held, charging the roll's trading cost.

### Exercise 7 — Short with costs

Short 2,000 shares at $30, cover at $33 after 60 days. Borrow fee 2% per year (ACT/360) on the initial $60,000; no dividends. What is the net PnL?

**Answer:** Gross `(30 − 33) × 2,000 = −$6,000`. Borrow `0.02 × 60,000 × 60/360 = $200`. Net **−$6,200**. Costs make a losing short worse, never better.

### Exercise 8 — Design question

A team backtests on a CSV of "adjusted close" prices downloaded a year ago. Name two problems and a better design.

**Answer:** (1) The adjustment is frozen at download time, so new data won't line up after later dividends and splits. (2) It likely lacks delisted stocks (survivorship bias) and raw prices for sizing orders. Better: raw bars plus a corporate-actions table keyed by internal id, adjusted series computed on read, delisted names kept, and a test that adjusted returns across every split look like normal days.

---

## 13. Summary

- Each **asset class** brings its own mechanics and data traps; the quant developer makes the data honest.
- **Equities**: long/short, market cap, cap- vs price-weighted **indices**, **ETFs** kept near NAV by creation/redemption.
- **Corporate actions** (splits, dividends) need **backward-adjusted** prices for returns; use raw prices for orders. Store raw + actions, adjust on read.
- **Futures**: standardised **contract specs** (multiplier, tick, expiry, settlement), **notional = price × multiplier**, margin instead of full payment, **daily mark-to-market** with variation margin and margin calls.
- **Cost of carry** gives fair value; **contango** / **backwardation** describe the curve's slope; futures **converge** to spot at expiry.
- **Rolling** is needed to stay in a position; **continuous contracts** must be back- or ratio-adjusted or they show fake roll returns.
- **FX** (pairs, pips, lots, swaps) and **rates** (price vs yield, DV01, day counts) bring their own conventions.
- **Leverage** = exposure / equity; **shorting** requires a borrow, fees, dividends paid away and recall risk.

### Key terms

| Term | Plain meaning |
|---|---|
| Corporate action | Company event (split, dividend) that changes share count or pays value |
| Adjusted price | Past prices rescaled so returns across corporate actions are correct |
| Ex-dividend date | First day a stock trades without the next dividend |
| Contract specification | The exchange's rules for a futures contract: size, tick, expiry, settlement |
| Multiplier | Dollars per one point of futures price |
| Initial / maintenance margin | Deposit to open / minimum balance to keep a position |
| Mark-to-market | Daily revaluation at the settlement price, with cash moving each day |
| Contango / backwardation | Later futures priced above / below nearer ones |
| Basis | Difference between futures and spot prices |
| Continuous contract | One stitched price history across many expiries |
| DV01 | Price change for a one-basis-point change in yield |
| Borrow fee | Cost of borrowing shares to short them |

### Further reading

- John C. Hull, *Options, Futures, and Other Derivatives* — chapters on futures markets and forward/futures pricing.
- CME Group's education pages and contract specification pages (check the live spec for any product you use).
- Ernest Chan, *Algorithmic Trading* — chapters on futures and calendar spreads, with data-handling notes.

**Next:** topic 22 adds the most important non-linear product — options, Black–Scholes and the Greeks.
