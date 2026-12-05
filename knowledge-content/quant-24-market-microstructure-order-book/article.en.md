# Market Microstructure and the Order Book

## 1. Why microstructure matters for a quant developer

A researcher's backtest on the BTC perpetual assumes every trade fills at the **mid price**. It shows a smooth 40% a year. In paper trading the same strategy loses money. The post-mortem finds the usual suspects: buys filled at the **ask**, sells at the **bid**, so every round trip paid the **spread**; larger orders **walked the book** to worse prices; and the limit orders that *did* fill were mostly the ones the market was about to run through.

None of that is visible in daily OHLC bars. It lives in **market microstructure**: how orders are submitted, queued, matched and reported. A quant developer needs it to:

- build the **order book** from a market-data feed and keep it correct (topic 32);
- write the **fill model** of a backtester so fills are realistic (topic 34);
- pick the right **order type** in the execution system (topic 25);
- design the **matching engine** of the portfolio project (topic 39).

This topic covers the mechanics: order types, the **limit order book**, **price-time priority**, bid/ask/spread/mid/**microprice**, depth, queue position, L1/L2/L3 data, tick size and auctions — and how to read an order book snapshot.

> **Not investment advice.** The numbers are simulated examples to practise the mechanics.

---

## 2. How an exchange works

An exchange is, at its core, a program — the **matching engine** — that receives orders, keeps a book of the ones that can't trade yet, and matches buyers with sellers according to published rules.

```text
 traders / algos ──orders──> gateway ──> risk checks ──> MATCHING ENGINE ──> trades
                                                            │    ▲
                                                            v    │
                                                     limit order book
                                                            │
                 market data feed <──── book updates + trades
```

Two kinds of participant, defined by what their order does:

- A **maker** (liquidity provider) posts a limit order that rests in the book and waits.
- A **taker** (liquidity taker) sends an order that trades immediately against resting orders.

Exchanges often charge takers more than makers, and some pay makers a **rebate** (the **maker-taker** fee model, topic 25). The same firm can be a maker on one order and a taker on the next.

Most trading happens in **continuous trading**: every incoming order is matched the moment it arrives. At the open and close, many venues instead run an **auction** (section 10). Crypto exchanges trade continuously 24/7; most stock exchanges trade in sessions.

---

## 3. Order types

| Order type | What it does | Typical use |
|---|---|---|
| **Limit** | Buy at or below / sell at or above a price; rests if not fillable | Control the price; make liquidity |
| **Market** | Trade immediately at the best available prices | Urgency; certainty of execution, not of price |
| **IOC** (immediate-or-cancel) | Fill what you can right now, cancel the rest | Take liquidity without leaving a resting order |
| **FOK** (fill-or-kill) | Fill the whole quantity immediately or nothing | All-or-nothing hedges, arbitrage legs |
| **Post-only** | Rest as a maker; rejected (or repriced) if it would trade immediately | Market making; guarantee maker fees |
| **Stop / stop-limit** | Becomes a market / limit order when a trigger price trades | Stop-losses, breakouts |

Plus **time in force**: **GTC** (good till cancelled), **Day** (expires at session end), **GTD** (good till a date). And venue-specific types: **iceberg** orders show only part of their size; **hidden** orders show nothing; **reduce-only** (crypto) can only shrink a position.

A limit order whose price crosses the opposite side — a buy limit at or above the best ask — is **marketable**: it trades immediately like a taker up to its limit, and any remainder rests in the book.

> **Common misconception:** "A market order fills at the price I see on the screen." It fills at whatever is in the book when it arrives. If the book is thin or moving, a market order can fill far away — which is why many trading systems never send raw market orders and use **marketable limit orders** or IOCs with a price cap instead.

> **Interview angle:** "When would you use FOK rather than IOC?" FOK when a partial fill is worse than nothing — for example one leg of an arbitrage where a half-filled leg leaves you with unhedged risk. IOC when any fill is useful and you just don't want a resting order.

---

## 4. The limit order book

The **limit order book** (LOB) is the set of all resting limit orders, organised by side and price:

- **Bids** — buy orders, best (highest) price first.
- **Asks** (offers) — sell orders, best (lowest) price first.
- Each **price level** holds a queue of orders; the book usually displays the total size per level.

A BTC-USDT perpetual snapshot (simulated, tick size 0.5):

```text
            price      size (BTC)
  ASKS   60,015.0        6.0
         60,012.0        3.0
         60,011.0        1.5
         60,010.5        0.8   <- best ask (lowest sell)
         -----------------------  spread = 0.5
         60,010.0        2.4   <- best bid (highest buy)
         60,009.5        1.1
         60,008.0        4.0
  BIDS   60,005.0        7.5
```

How to read it:

- Anyone can buy 0.8 BTC right now at 60,010.5, or sell 2.4 BTC at 60,010.0.
- Gaps between levels (no orders at 60,011.5 or 60,013.0) are normal; empty levels are simply not shown.
- The book is a **snapshot**: on a busy perp it changes many times per second, mostly through **cancellations**, not trades.

The book can never be **crossed** (best bid ≥ best ask) on a single venue, because such orders would match immediately. If your *own* reconstructed book shows a crossed state, you have a data bug — a missed update or out-of-order messages.

---

## 5. Bid, ask, spread, mid and microprice

From the top of the book:

| Measure | Formula | Snapshot value |
|---|---|---|
| Best bid / ask | top of each side | 60,010.0 / 60,010.5 |
| **Spread** | ask − bid | 0.5 (one tick) |
| Spread in bps | spread / mid × 10,000 | 0.083 bps |
| **Mid** | (bid + ask) / 2 | 60,010.25 |
| **Microprice** | (ask × bid_size + bid × ask_size) / (bid_size + ask_size) | 60,010.375 |
| Top imbalance | bid_size / (bid_size + ask_size) | 0.75 |

The **spread** is the cost of immediacy: buying at the ask and selling at the bid straight away loses one spread. For a liquid large-cap stock quoted 99.98 / 100.02, that is 0.04 on 100, i.e. 4 bps per round trip — before fees.

The **mid** is the usual "fair price" reference. But when the bid has 2.4 BTC and the ask only 0.8, the ask is more likely to be consumed first, so the next price move is more likely up. The **microprice** weights each side's price by the *opposite* side's size, leaning toward the thinner side: 60,010.375 sits closer to the ask. It is a simple, widely used short-term fair-value estimate in market making (topic 30).

```python
bids = [(60_010.0, 2.4), (60_009.5, 1.1), (60_008.0, 4.0), (60_005.0, 7.5)]  # best first
asks = [(60_010.5, 0.8), (60_011.0, 1.5), (60_012.0, 3.0), (60_015.0, 6.0)]  # best first

(bid, bid_sz), (ask, ask_sz) = bids[0], asks[0]
spread = ask - bid
mid = (bid + ask) / 2
micro = (ask * bid_sz + bid * ask_sz) / (bid_sz + ask_sz)
imbalance = bid_sz / (bid_sz + ask_sz)

print(f"best bid {bid} x {bid_sz} | best ask {ask} x {ask_sz}")
print(f"spread {spread:.1f} = {spread / mid * 1e4:.3f} bps, mid {mid:.2f}")
print(f"microprice {micro:.3f}, top-of-book imbalance {imbalance:.2f}")
```

```text
best bid 60010.0 x 2.4 | best ask 60010.5 x 0.8
spread 0.5 = 0.083 bps, mid 60010.25
microprice 60010.375, top-of-book imbalance 0.75
```

By hand: `(60,010.5 × 2.4 + 60,010.0 × 0.8) / 3.2 = 60,010.375`.

> **Common misconception:** "The last traded price is the current price." The last trade could be seconds old and on either side of the spread. For valuation and signals, use the mid or microprice from the *current* book; for fills, use the side you would actually trade on.

---

## 6. Depth, liquidity and walking the book

**Depth** is how much size sits at and near the top of the book. **Liquidity** is the ability to trade size quickly without moving the price much: tight spread + deep book = liquid.

A market buy larger than the best ask's size **walks the book**: it takes 0.8 BTC at 60,010.5, then 1.5 at 60,011.0, then more at 60,012.0, and so on. Its average price gets worse with size.

```python
# continues from the snapshot code above (asks, mid)
def walk_book(levels, qty):
    """Fill a market order against price levels; return (avg price, levels used)."""
    filled, cost, used = 0.0, 0.0, 0

    for price, size in levels:
        take = min(size, qty - filled)
        filled += take
        cost += take * price
        used += 1

        if filled >= qty:
            break

    if filled < qty:
        raise ValueError("not enough liquidity in the snapshot")

    return cost / filled, used


for qty in (0.5, 4.0, 10.0):
    avg, used = walk_book(asks, qty)
    slip_bps = (avg - mid) / mid * 1e4
    print(f"market buy {qty:>4} BTC: avg {avg:,.3f} over {used} level(s), "
          f"cost vs mid {slip_bps:.3f} bps = {(avg - mid) * qty:,.3f} USDT")
```

```text
market buy  0.5 BTC: avg 60,010.500 over 1 level(s), cost vs mid 0.042 bps = 0.125 USDT
market buy  4.0 BTC: avg 60,011.325 over 3 level(s), cost vs mid 0.179 bps = 4.300 USDT
market buy 10.0 BTC: avg 60,013.140 over 4 level(s), cost vs mid 0.482 bps = 28.900 USDT
```

By hand for 4 BTC: `0.8 × 60,010.5 + 1.5 × 60,011.0 + 1.7 × 60,012.0 = 240,045.3`, divided by 4 = 60,011.325. Cost versus mid grows faster than linearly with size — the start of **market impact** (topic 25).

Caveats a backtest must respect:

- The snapshot is only what is **displayed**. Hidden and iceberg orders can give you a better fill; cancellations racing your order can give a worse one.
- After you take liquidity, the book **refills** — but often at worse prices, and other algos react to your trade.
- Depth is fleeting in fast markets: during a sell-off, bids are cancelled faster than they are hit.

---

## 7. Price-time priority and queue position

Most exchanges match by **price-time priority** (FIFO):

1. **Price first**: a better price always trades first (higher bid, lower ask).
2. **Time second**: at the same price, the order that arrived **earlier** trades first.

Some venues use other rules — **pro-rata** matching (fills split by size at a price level) exists on some futures markets — so check each venue's rulebook. Under FIFO, **queue position** is valuable: being early at a price level means you fill before others when the price trades there.

A tiny matcher shows the rule. Three sell orders rest; a buy limit at 100.02 for 450 arrives:

```python
from collections import deque


class Book:
    """Tiny price-time priority book: one side only (asks), for illustration."""

    def __init__(self):
        self.asks = {}                      # price -> deque of [order_id, qty]

    def add_ask(self, oid, price, qty):
        self.asks.setdefault(price, deque()).append([oid, qty])

    def buy_limit(self, price, qty):
        fills = []

        for level in sorted(p for p in self.asks if p <= price):   # best price first
            queue = self.asks[level]

            while queue and qty > 0:                                # oldest order first
                oid, avail = queue[0]
                take = min(avail, qty)
                fills.append((oid, level, take))
                qty -= take
                queue[0][1] -= take

                if queue[0][1] == 0:
                    queue.popleft()

            if not queue:
                del self.asks[level]

            if qty == 0:
                break

        return fills, qty                   # leftover would rest as a bid


book = Book()
book.add_ask("A1", 100.02, 300)   # arrived first at 100.02
book.add_ask("B7", 100.02, 200)   # same price, arrived later
book.add_ask("C3", 100.01, 100)   # better price, arrived last
book.add_ask("D9", 100.05, 500)

fills, rest = book.buy_limit(100.02, 450)
for oid, px, q in fills:
    print(f"fill {q:>3} @ {px} against {oid}")
print("unfilled:", rest, "| remaining asks:", {p: list(q) for p, q in book.asks.items()})
```

```text
fill 100 @ 100.01 against C3
fill 300 @ 100.02 against A1
fill  50 @ 100.02 against B7
unfilled: 0 | remaining asks: {100.02: [['B7', 150]], 100.05: [['D9', 500]]}
```

C3 arrived last but had the best price, so it fills first. At 100.02, A1 beat B7 because it arrived earlier. D9 at 100.05 is above the buy's limit and untouched.

This toy uses floats as dict keys for readability. Real engines store prices as **integer ticks** (e.g. 10002 for 100.02) to avoid floating-point equality bugs, and use faster structures than sorting on every order — topic 39 builds one in C++.

### Queue position in practice

If you join the bid at 100.00 behind 5,000 shares, you fill only after those 5,000 shares trade or cancel. Rough estimate of waiting time: `queue ahead / (rate of trades at that price + rate of cancels ahead of you)`. Some important consequences:

- **Modifying** an order's price (and on many venues, increasing its size) sends it to the **back** of the queue. Decreasing size usually keeps priority — check the venue's rules.
- **Adverse selection**: your passive order is most likely to fill exactly when someone better informed is trading through the level. Fills you get are, on average, slightly worse than the fills you don't get.
- A backtest that assumes your limit order fills **whenever the price touches it** is wildly optimistic: you were probably at the back of the queue. A conservative rule fills only when the price **trades through** your level, or models the queue.

---

## 8. L1, L2 and L3 market data

Market data comes at different levels of detail:

| Level | Contents | Typical use | Volume |
|---|---|---|---|
| **L1** (top of book) | Best bid, best ask, their sizes; last trade | Quoting screens, simple signals, TCA | Low |
| **L2** (market by price) | Aggregated size at each price level, N levels deep | Most algos, depth features, slippage models | Medium |
| **L3** (market by order) | Every individual order: add, modify, cancel, execute, with order IDs | Queue-position models, exchange-grade simulators | High |

On top of the order book data you usually also receive the **trade feed** (prints: price, size, aggressor side, timestamp).

Feeds are delivered as a **snapshot** plus **incremental updates** (deltas) with **sequence numbers**. You apply deltas in order; if a sequence number is missing, your book is wrong and you must resync from a fresh snapshot. That pipeline is topic 32. A minimal L2 delta looks like:

```text
seq=1048577  side=ask  price=60010.5  size=0.0   # level removed (filled or cancelled)
seq=1048578  side=ask  price=60011.0  size=1.2   # level size now 1.2
seq=1048579  side=bid  price=60010.5  size=0.3   # new best bid; best ask is now 60011.0
```

The third line puts a bid at 60,010.5 — the same price as the old best ask. That is only valid because the first line removed that ask. Apply them out of order and your book is crossed: a quick way to detect a sequencing bug.

> **Try it yourself:** write a function that applies a list of L2 deltas to the snapshot in section 4 and asserts after each step that best bid < best ask.

---

## 9. Tick size

The **tick size** is the smallest allowed price increment. It shapes the whole book:

| Market | Tick (as of writing; check the venue) | Price | Tick in bps |
|---|---|---|---|
| US stock above $1 | $0.01 | $5.00 | 20 bps |
| US stock above $1 | $0.01 | $500.00 | 0.2 bps |
| ES futures | 0.25 index points | 5,000 | 0.5 bps |
| BTC perp (example above) | 0.5 USDT | 60,000 | 0.08 bps |

In the US, Regulation NMS Rule 612 has long set a $0.01 minimum quoting increment for stocks priced at $1 or more; in 2024 the SEC adopted an amendment introducing a $0.005 tick for certain heavily traded stocks, scheduled to take effect from November 2025 — check the current status before relying on it. Crypto venues set and change their own ticks per symbol.

### Large-tick vs small-tick instruments

- **Large-tick** (tick is big relative to price, e.g. a $5 stock): the spread is usually exactly one tick, queues at the best levels are long, and **queue position** decides who earns the spread. Price moves are discrete and "sticky".
- **Small-tick** (tick tiny relative to price, e.g. BTC at 60,000 with a 0.1 tick): the spread can be many ticks wide, queues are short, and orders compete by **price improvement** — stepping one tick ahead is cheap.

Developer gotchas: every order price must be a multiple of the tick (`round(price / tick) * tick`, done in integer ticks); ticks can differ by price band; and ticks change, so read them from the security master (topic 21), never hard-code.

---

## 10. Auctions

Many exchanges open and close with a **call auction** instead of continuous matching. Orders are collected for a period without trading, then everything matches **at one price** — the price that executes the **most volume**. Closing auctions set the official close used for index values, fund NAVs and many benchmarks, so a large share of daily volume in many stock markets trades there. In Vietnam, HOSE's ATO and ATC sessions are opening and closing call auctions.

Finding the clearing price: for each candidate price, compute **demand** (buy quantity willing to pay at least that price) and **supply** (sell quantity willing to sell at or below it); matched volume is the smaller of the two.

```python
buys = [(101.0, 300), (100.5, 200), (100.0, 400), (99.5, 500)]    # (limit, qty)
sells = [(99.0, 200), (99.5, 300), (100.0, 300), (100.5, 400)]

prices = sorted({p for p, _ in buys + sells})
best = None

print(" price  demand  supply  matched  imbalance")
for p in prices:
    demand = sum(q for lim, q in buys if lim >= p)
    supply = sum(q for lim, q in sells if lim <= p)
    matched = min(demand, supply)
    imbalance = demand - supply
    print(f"{p:6.1f} {demand:7} {supply:7} {matched:8} {imbalance:+10}")
    key = (matched, -abs(imbalance))

    if best is None or key > best[0]:
        best = (key, p)

print("clearing price:", best[1])
```

```text
 price  demand  supply  matched  imbalance
  99.0    1400     200      200      +1200
  99.5    1400     500      500       +900
 100.0     900     800      800       +100
 100.5     500    1200      500       -700
 101.0     300    1200      300       -900
clearing price: 100.0
```

At 100.0, 800 shares trade. Buyers who bid 101.0 pay only 100.0 — everyone gets the **same price**. 100 shares of buy interest at 100.0 remain unfilled (the **imbalance**); real exchanges have tie-break rules (minimum imbalance, closeness to a reference price) and publish indicative prices and imbalances before the auction so participants can react.

Volatility interruptions — **circuit breakers** and **limit up/limit down** bands — can also halt continuous trading and restart it with an auction.

---

## 11. Reading the book: signals and pitfalls

### Useful short-term features

- **Spread**: widening spreads signal uncertainty; many strategies stop trading above a threshold.
- **Order book imbalance**: more size on the bid than the ask (e.g. 0.75 at the top in our snapshot) tends to precede small upward moves over very short horizons. It is a weak signal, quickly arbitraged, but a standard feature.
- **Microprice drift**: the gap between microprice and mid.
- **Trade flow**: who is aggressing — the share of volume from buyer- vs seller-initiated trades.

### Pitfalls

- **Displayed ≠ available**: hidden and iceberg orders add liquidity you can't see; fast cancellations remove liquidity you can see.
- **Spoofing** — placing orders you intend to cancel to create a false impression of supply or demand — is illegal in the US (made explicit by the Dodd-Frank Act of 2010) and in many other jurisdictions. Your own algos must never behave that way, and your risk checks should flag high cancel-to-fill ratios.
- **Fragmentation**: US stocks trade on many venues at once; the best price across them is the **NBBO**. A single venue's book is only part of the picture. Crypto is fragmented across exchanges with no consolidated feed.
- **Timestamps**: exchange timestamp vs your receive timestamp can differ by milliseconds; ordering events correctly is critical (topic 32).
- **Stale or crossed books**: a book you haven't updated for a while, or one that is crossed, is a data problem — stop trading on it.

> **Interview angle:** "Your backtest fills limit orders whenever the price touches the limit. Why is that optimistic, and how would you fix it?" Because of queue position and adverse selection: touching your level doesn't mean your order traded, and the fills you do get cluster just before the price moves against you. Fix: fill only when the price trades through, or simulate the queue from L3 data, and compare backtest fill rates with live fill rates.

---

## 12. Practice exercises

### Exercise 1 — Read the top of the book

A stock shows bid 49.98 × 1,200 and ask 50.00 × 300. Compute the spread (in cents and bps), mid and microprice.

**Answer:** Spread `0.02` = 2 cents; mid `49.99`; spread in bps `0.02 / 49.99 × 10,000 ≈ 4.0 bps`. Microprice `(50.00 × 1,200 + 49.98 × 300) / 1,500 = (60,000 + 14,994) / 1,500 = 49.996`, close to the ask because the ask side is thin.

### Exercise 2 — Walk the book

Using the BTC snapshot in section 4, what average price does a **market sell** of 5 BTC get, and how many levels does it use?

**Answer:** `2.4 × 60,010.0 + 1.1 × 60,009.5 + 1.5 × 60,008.0 = 144,024.0 + 66,010.45 + 90,012.0 = 300,046.45`; divided by 5 = **60,009.29**, over 3 levels. Versus mid 60,010.25 that is 0.96 USDT per BTC worse, about 0.16 bps.

### Exercise 3 — Pick the order type

For each case, choose an order type: (a) a market maker posting quotes that must never pay taker fees; (b) the second leg of an arbitrage where a partial fill is unacceptable; (c) taking whatever liquidity is at the best ask without leaving a resting order.

**Answer:** (a) **Post-only**. (b) **FOK**. (c) **IOC** (as a marketable limit at the best ask).

### Exercise 4 — Priority

Resting bids at 20.10: order P (500 shares, 09:30:01), Q (300, 09:30:03). At 20.11: R (200, 09:30:05). A market sell of 600 arrives. Which orders fill, and how much?

**Answer:** Price first: **R fills 200 @ 20.11**. Then time at 20.10: **P fills 400 @ 20.10**. Q gets nothing; P keeps 100 resting.

### Exercise 5 — Auction clearing price

Buys: 200 @ 10.2, 300 @ 10.1, 400 @ 10.0. Sells: 300 @ 9.9, 300 @ 10.0, 300 @ 10.1. Find the price that maximises matched volume.

**Answer:** At 10.0: demand 900, supply 600 → 600. At 10.1: demand 500, supply 900 → 500. At 9.9: demand 900, supply 300 → 300. At 10.2: demand 200 → 200. **Clearing price 10.0**, 600 shares matched.

### Exercise 6 — Tick size in bps

What is a one-tick spread in bps for a $2.50 stock with a $0.01 tick, and for ES at 5,000 with a 0.25 tick? Which is the "large-tick" instrument?

**Answer:** `0.01 / 2.50 = 40 bps`; `0.25 / 5,000 = 0.5 bps`. The $2.50 stock is large-tick: its spread is pinned at one tick and queue position matters most.

### Exercise 7 — Spot the bug

A book builder keys price levels by `float` and applies the update `price = 0.1 + 0.2` to the level stored as `0.3`. The book ends up with two levels that look like 0.3. Why, and how do you fix it?

**Answer:** `0.1 + 0.2 == 0.30000000000000004` in floating point, which is a different dict key from `0.3`. Store prices as integer ticks (`round(price / tick)`), convert only for display.

### Exercise 8 — Design question

You must write the fill model for a backtester that trades with passive limit orders on BTC perps using L2 data only. Describe a conservative rule and how you would validate it.

**Answer:** Fill a resting buy only when the trade feed shows trades **below** your price (trade-through), or at your price with cumulative volume at that level exceeding the size that was ahead of you when you joined (estimated from L2 size at join time). Never fill on a mere touch. Validate by running the model on the paper-trading period and comparing simulated vs actual fill rates and post-fill price moves (adverse selection).

---

## 13. Summary

- An exchange's **matching engine** keeps a **limit order book** and matches orders by published rules; **makers** rest orders, **takers** trade against them.
- **Order types**: limit, market, IOC, FOK, post-only, stop, plus time in force; prefer marketable limits over raw market orders.
- **Bid**, **ask**, **spread** (cost of immediacy), **mid** (fair reference) and **microprice** (size-weighted fair value) come from the top of the book.
- Large orders **walk the book**; average price worsens with size — the root of slippage and market impact.
- **Price-time priority**: better price first, then earlier arrival; **queue position** and **adverse selection** decide passive fills.
- **L1** (top), **L2** (per price level), **L3** (per order) data; feeds are snapshot + sequenced deltas.
- **Tick size** shapes spreads and queues; store prices as integer ticks.
- **Auctions** match all orders at one volume-maximising price; closing auctions set official closes.

### Key terms

| Term | Plain meaning |
|---|---|
| Matching engine | Exchange program that matches buy and sell orders |
| Limit order book | All resting limit orders, by side and price |
| Maker / taker | Rests an order / trades against a resting order |
| Bid / ask | Best price to sell into / buy from right now |
| Spread | Ask minus bid; the cost of trading immediately |
| Mid price | Average of best bid and best ask |
| Microprice | Mid adjusted toward the thinner side by top-of-book sizes |
| Depth | Size available at and near the best prices |
| Price-time priority | Better price first, then earlier order first |
| Queue position | How much size is ahead of your order at its price |
| IOC / FOK | Fill now and cancel the rest / fill all now or nothing |
| Post-only | Order that must rest as a maker |
| L1 / L2 / L3 | Top of book / per-level depth / per-order data |
| Tick size | Smallest allowed price step |
| Call auction | Collect orders, then match all at one price |

### Further reading

- Larry Harris, *Trading and Exchanges: Market Microstructure for Practitioners* — the standard introduction.
- Álvaro Cartea, Sebastian Jaimungal and José Penalva, *Algorithmic and High-Frequency Trading* — microstructure with models and data.
- The rulebook and market-data specification of any venue you trade (matching rules, order types, tick tables).

**Next:** topic 25 turns these mechanics into money: slippage, fees, market impact and execution algorithms.
