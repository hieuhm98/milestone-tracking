# Crypto Perpetuals and Funding Rates

## 1. Why perpetuals matter for a quant developer

Your team runs a "delta-neutral" crypto strategy: long BTC spot, short the BTC perpetual, collect funding. One morning the PnL report shows −1,800 USDT overnight, though BTC barely moved. You dig in and find three things: funding flipped negative during a sell-off (the short *paid* instead of receiving), the bot's funding calculator used the last traded price instead of the **mark price**, and the short leg's isolated margin came within 2% of **liquidation** during a 3 a.m. wick, when no one was awake.

None of these are "alpha" problems. They are engineering problems on a product that barely existed outside crypto: the **perpetual swap** (perp). Perps are where most crypto trading volume happens, and they run 24/7 with leverage, funding payments every few hours and automatic liquidations.

As a quant developer you will:

- store and normalise **funding-rate histories** from several exchanges, each with its own interval and formula;
- compute **funding payments**, **margin** and **liquidation prices** in the risk system;
- build the **basis / funding arbitrage** backtest correctly, with fees and margin;
- design for **exchange risk**: outages, API changes and counterparty failure.

> **Not investment advice.** Leveraged crypto derivatives can wipe out an account in minutes, and the venues themselves can fail. Exchange rules quoted here are dated and hedged — always read the current contract specification.

---

## 2. Spot, dated futures and perpetual swaps

| Product | What you hold | Expiry | How price stays near spot |
|---|---|---|---|
| **Spot** | The coin itself (or a claim on it at the exchange) | None | It *is* the spot price |
| **Dated future** | A contract to buy/sell at a set date | Yes (e.g. quarterly) | Converges to spot at expiry (topic 21) |
| **Perpetual swap** | A futures-like contract with no expiry | None | **Funding payments** between longs and shorts |

A perpetual is a future that never expires. Without an expiry there is no convergence to force its price toward spot, so exchanges add a mechanism: every few hours, one side pays the other a **funding payment** proportional to how far the perp trades from the spot index. If the perp trades above spot, longs pay shorts, which makes being long expensive and pulls the price down — and vice versa.

The design is usually credited to BitMEX, which launched its XBTUSD perpetual in 2016; today every major venue (Binance, Bybit, OKX, Deribit, and on-chain venues such as Hyperliquid) lists perps.

### Linear vs inverse contracts

- **Linear** (USDT- or USDC-margined, e.g. `BTCUSDT`): size in coins, margin and PnL in stablecoins. `PnL = qty × (exit − entry)`. Easy to reason about; most volume today.
- **Inverse** (coin-margined, e.g. `BTCUSD`): each contract is worth a fixed USD amount, but margin and PnL are in BTC. `PnL (BTC) = USD_notional × (1/entry − 1/exit)`.

By hand, inverse: long $10,000 of BTCUSD at 50,000, exit at 60,000: `10,000 × (1/50,000 − 1/60,000) = 0.0333 BTC`, worth $2,000 at 60,000. Inverse PnL is **non-linear in USD**, and the collateral is BTC itself: a long inverse position backed by BTC gains twice when BTC rises (contract and collateral) and loses twice when it falls. Your PnL code must branch on contract type.

---

## 3. Three prices: last, index and mark

A perp screen shows several prices, and using the wrong one is a classic bug.

| Price | What it is | Used for |
|---|---|---|
| **Last price** | The most recent trade on this perp | Charts, your fills |
| **Index price** | A weighted average of **spot** prices from several exchanges | The "fair" reference for funding |
| **Mark price** | A smoothed fair price derived from the index plus a damped premium | **Unrealised PnL, margin and liquidation** |

Why a separate mark price? On a thin order book, one large market order can print a trade far from fair value (a **wick**). If liquidations used the last price, a single manipulative print could liquidate thousands of positions. The mark price is anchored to multi-exchange spot, so it moves only when the market really moves.

```text
spot venues (A, B, C) ──weighted avg──> INDEX price
                                            │
perp order book ──> LAST price              │ + damped/averaged premium
        │                                   v
        └──── premium (perp vs index) ──> MARK price ──> margin, liquidation, uPnL
```

Each exchange documents its own index constituents and mark-price formula, and they change over time (for example, when a constituent exchange has an outage). Store **which price** each stored PnL number was computed from.

> **Common misconception:** "My position can't be liquidated, the last trade is still above my liquidation price." Liquidation triggers on the **mark price**, not the last trade — and the opposite also holds: a scary wick in the last price may not liquidate you at all.

---

## 4. Funding rate mechanics

### The rule of signs

- **Funding rate > 0**: perp above index → **longs pay shorts**.
- **Funding rate < 0**: perp below index → **shorts pay longs**.

Funding is paid **peer to peer** between position holders; the exchange doesn't keep it. You pay or receive only if you **hold a position at the funding timestamp**.

### A typical formula (Binance-style)

Many centralised exchanges follow the same shape (as documented by Binance for its USDⓈ-M perpetuals at the time of writing):

```text
premium index P  = time-weighted average of (perp price − index) / index over the interval
interest rate I  = 0.01% per 8 hours (a fixed "cost of USD vs coin" term)

funding rate F   = P + clamp(I − P, −0.05%, +0.05%)
```

The clamp means: when the premium is within ±0.05% of the interest term, funding is just the 0.01% "baseline"; outside that band it follows the premium. Exchanges also **cap** the final rate per contract.

```python
def funding_rate(avg_premium, interest=0.0001, clamp=0.0005):
    """Binance-style 8h funding: F = P + clamp(I - P, -0.05%, +0.05%)."""
    diff = min(max(interest - avg_premium, -clamp), clamp)

    return avg_premium + diff


for p in (0.0, 0.0003, 0.0010, -0.0004, -0.0012):
    f = funding_rate(p)
    print(f"avg premium {p:+.4%} -> funding {f:+.4%} per 8h")
```

```text
avg premium +0.0000% -> funding +0.0100% per 8h
avg premium +0.0300% -> funding +0.0100% per 8h
avg premium +0.1000% -> funding +0.0500% per 8h
avg premium -0.0400% -> funding +0.0100% per 8h
avg premium -0.1200% -> funding -0.0700% per 8h
```

Notice: a small negative premium (−0.04%) still gives **positive** funding, because of the interest term. In calm markets the default 0.01% per 8 hours means longs pay shorts by default.

### Intervals differ — and change (dated)

As of late 2026, from the exchanges' public documentation:

| Venue | Typical funding interval | Notes |
|---|---|---|
| Binance USDⓈ-M | Every 8 h on most contracts (00:00, 08:00, 16:00 UTC) | Some contracts settle every 4 h or 1 h; Binance can switch a contract to more frequent settlement when the rate hits its cap |
| Bybit | 8 h by default, set per symbol | Since late 2025 a dynamic system can move a contract to hourly settlement when funding hits its limit |
| Hyperliquid | Every hour | Rate computed on an 8-hour basis and paid as 1/8 each hour |

These details **change without much notice**. Your system must read the interval and the next funding time from the exchange API per symbol, never hard-code "8 hours".

### Annualising

A rate is per interval, so normalise before comparing venues: `APR ≈ rate × intervals per year`. 0.01% per 8 h = `0.0001 × 3 × 365 = 10.95%` a year. 0.00125% per hour is the same 10.95%. Comparing a 1-hour rate with an 8-hour rate without normalising is a common dashboard bug.

---

## 5. Computing funding payments

```text
funding payment = position size × mark price × funding rate
sign: long pays when rate > 0, short receives (and vice versa)
```

By hand: long 2 BTC, mark price 60,000, rate +0.01%. Notional = 120,000 USDT. Payment = `120,000 × 0.0001 = 12 USDT`, **paid** by the long. A 0.5 BTC short receives `30,000 × 0.0001 = 3 USDT`.

```python
positions = [
    # (name, side, size in BTC)
    ("bot_A", "long", 2.0),
    ("bot_B", "short", 0.5),
]
mark_price = 60_000.0
funding = 0.0001          # +0.01% for this 8h interval

for name, side, size in positions:
    notional = size * mark_price
    sign = 1 if side == "long" else -1
    payment = -sign * notional * funding     # positive = you receive

    print(f"{name}: {side} {size} BTC, notional {notional:,.0f} USDT, funding {payment:+,.2f} USDT")
```

```text
bot_A: long 2.0 BTC, notional 120,000 USDT, funding -12.00 USDT
bot_B: short 0.5 BTC, notional 30,000 USDT, funding +3.00 USDT
```

### Why it matters at leverage

Funding is charged on **notional**, not on your margin. At 10× leverage, 0.01% per 8 h on notional is 0.1% per 8 h on your margin — about 110% a year of your capital if it never changed sign. In euphoric markets funding can sit at the cap for days, which is why leveraged longs bleed even when the price goes sideways.

### Engineering checklist

- Store every funding event: `exchange, symbol, funding_time (UTC), rate, mark_price, interval`. Reconcile it with the exchange's **funding-fee ledger** for your account — your computed payment and theirs should match to the cent.
- A backtest must apply funding **only if the position was open at the timestamp**. Opening one second after funding avoids that payment; closing one second before also avoids it.
- Funding times are in **UTC**. A Vietnamese team in UTC+7 sees "00:00 UTC" as 07:00 local — write times in UTC in code and logs.

---

## 6. Leverage and margin

Crypto perps let you choose **leverage**, often up to very high levels on major pairs (the exchange sets a maximum that falls as position size grows). Leverage sets your **initial margin**: `initial margin = notional / leverage`.

| Term | Meaning |
|---|---|
| **Initial margin** (IM) | Collateral locked to open: notional / leverage |
| **Maintenance margin** (MM) | Minimum collateral to keep the position: notional × **maintenance margin rate** (MMR) |
| **Margin ratio** | How close you are to liquidation, roughly MM / equity |
| **Equity** | Collateral + unrealised PnL (at mark price) |

### Cross vs isolated margin

- **Isolated margin**: each position has its own margin bucket. A liquidation can lose only that bucket. Good for containing a single strategy's risk.
- **Cross margin**: all positions share the account's whole balance. Profits on one position support losses on another, so liquidation comes later — but when it comes, it can take the whole account.

Design rule for a trading system: run **each strategy in its own sub-account**, and pick isolated or cross deliberately. Mixing a manual "fun" trade and a production strategy in one cross-margin account is how a side bet liquidates the main book.

> **Interview angle:** "Two strategies share a cross-margin account. One is a high-leverage momentum bot, the other a hedged carry trade. What can go wrong?" The momentum bot's loss drains shared collateral, the carry trade's short leg loses its margin buffer and can be liquidated in a rally — turning a hedged position into a naked long spot exposure.

---

## 7. Liquidation

When equity falls to the maintenance margin, the exchange **liquidates**: it takes over and closes your position. For an isolated linear position with one maintenance rate and no fees:

```text
long:   IM + (P − entry) × qty = MMR × P × qty   →   P_liq = (entry − entry/lev) / (1 − MMR)
short:  IM + (entry − P) × qty = MMR × P × qty   →   P_liq = (entry + entry/lev) / (1 + MMR)
```

By hand: long 1 BTC at 60,000, 10× isolated, MMR 0.5%. IM = 6,000. `P_liq = (60,000 − 6,000) / 0.995 = 54,271.36` — a fall of only 9.55%.

```python
def liquidation_price(entry, leverage, side, mmr=0.005):
    """Isolated margin, linear USDT contract, no fees, single maintenance rate.

    Liquidate when  margin + unrealised PnL  <=  mmr * size * mark.
    """
    im_per_unit = entry / leverage          # initial margin per 1 coin

    if side == "long":
        # im + (P - entry) = mmr * P
        return (entry - im_per_unit) / (1 - mmr)

    # short: im + (entry - P) = mmr * P
    return (entry + im_per_unit) / (1 + mmr)


entry = 60_000.0
for lev in (2, 5, 10, 20, 50):
    long_liq = liquidation_price(entry, lev, "long")
    short_liq = liquidation_price(entry, lev, "short")
    print(f"{lev:>2}x  long liq {long_liq:>9,.2f} ({long_liq / entry - 1:+.2%})"
          f"   short liq {short_liq:>9,.2f} ({short_liq / entry - 1:+.2%})")
```

```text
 2x  long liq 30,150.75 (-49.75%)   short liq 89,552.24 (+49.25%)
 5x  long liq 48,241.21 (-19.60%)   short liq 71,641.79 (+19.40%)
10x  long liq 54,271.36 (-9.55%)   short liq 65,671.64 (+9.45%)
20x  long liq 57,286.43 (-4.52%)   short liq 62,686.57 (+4.48%)
50x  long liq 59,095.48 (-1.51%)   short liq 60,895.52 (+1.49%)
```

Rule of thumb: liquidation distance ≈ `1/leverage − MMR`. At 50×, a 1.5% move — an ordinary hour for BTC — ends the trade.

### What the real exchange adds

- **Tiered MMR**: larger positions have higher maintenance rates, so the liquidation price moves closer as size grows.
- **Fees and funding** reduce equity and move the liquidation price over time.
- **Liquidation fee**: when liquidated you often lose the remaining margin, not just the shortfall.
- **Insurance fund**: if a liquidation fills worse than bankruptcy price, the exchange's insurance fund covers the gap.
- **Auto-deleveraging (ADL)**: if the insurance fund is not enough, the exchange closes profitable opposite positions against the bankrupt ones. Even a winning, low-leverage trader can be force-closed — a risk your strategy must handle.

> **Common misconception:** "With 5× leverage I can only lose 5× more than spot." Liquidation loses your **margin** at a ~20% adverse move. A spot holder who rides out a 20% dip still owns the coin; the 5× perp trader has nothing left to ride the recovery with.

---

## 8. Basis and cash-and-carry with dated futures

Crypto also has **dated futures** (quarterly contracts on CME, Deribit, OKX, Binance and others). Their premium over spot, the **basis**, converges to zero at expiry (topic 21). That creates the **cash-and-carry** trade:

1. Buy 1 BTC spot.
2. Sell 1 BTC of the dated future at a higher price.
3. Hold to expiry. Whatever BTC does, the two legs offset, and the basis is locked in.

By hand: spot 60,000, 90-day future 61,200. Basis = 1,200 = 2.0% over 90 days. Simple annualised: `2.0% × 365/90 = 8.11%`. Compare this with what the same dollars earn elsewhere (stablecoin lending, Treasury bills); the spread is the actual reward for the operational and counterparty risk.

Crypto basis tends to be **positive and larger than in traditional markets** when leveraged demand to be long is strong (traders pay up for leverage), and it compresses or turns negative in crashes. It is not a fixed cost-of-carry number like the equity index case.

---

## 9. Funding arbitrage: spot long + perp short

With a perp, the equivalent trade is **long spot, short perp** — and instead of locking the basis at entry, you **collect funding** every interval while it is positive. It has no expiry and no locked-in return: you earn whatever funding turns out to be.

The simulation below runs the trade for 30 days (90 funding intervals) on a simulated price path and simulated funding rates, with illustrative fees:

```python
import numpy as np

rng = np.random.default_rng(42)
n = 90                                    # 30 days x 3 funding intervals
price = 60_000 * np.exp(np.cumsum(rng.normal(0, 0.012, n)))
funding = rng.normal(0.0001, 0.00012, n)  # per-8h rates, mostly positive

qty = 1.0                                 # long 1 BTC spot, short 1 BTC perp
entry = 60_000.0
perp_margin = 20_000.0                    # isolated margin on the short (3x)

funding_cash = np.cumsum(qty * price * funding)        # short receives when > 0
perp_upnl = qty * (entry - price)                      # short perp PnL
spot_upnl = qty * (price - entry)                      # long spot PnL
fees = 2 * qty * entry * (0.0010 + 0.0005)             # open + close, spot 0.10%, perp 0.05%

net = funding_cash[-1] - fees + perp_upnl[-1] + spot_upnl[-1]
apr = net / (entry * qty + perp_margin) * 365 / 30

print(f"intervals with negative funding : {(funding < 0).sum()} of {n}")
print(f"funding received                : {funding_cash[-1]:,.2f} USDT")
print(f"fees (open + close, both legs)  : {fees:,.2f} USDT")
print(f"spot + perp price PnL           : {perp_upnl[-1] + spot_upnl[-1]:,.2f} USDT")
print(f"net PnL                         : {net:,.2f} USDT")
print(f"return on 80,000 USDT capital   : {apr:.2%} annualised")
print(f"worst perp unrealised loss      : {perp_upnl.min():,.2f} USDT "
      f"(margin left {perp_margin + perp_upnl.min():,.2f})")
```

```text
intervals with negative funding : 24 of 90
funding received                : 469.54 USDT
fees (open + close, both legs)  : 180.00 USDT
spot + perp price PnL           : 0.00 USDT
net PnL                         : 289.54 USDT
return on 80,000 USDT capital   : 4.40% annualised
worst perp unrealised loss      : -4,078.96 USDT (margin left 15,921.04)
```

Reading the result:

- The headline "funding ≈ 10.95% APR" shrinks to **4.40%** on the capital actually tied up, after fees, negative-funding intervals and the margin that must sit idle on the short.
- The price PnL nets to zero **in total**, but the two legs live in different places: the spot gain sits in a spot wallet while the perp loss eats the short's margin. During this path the short lost up to 4,079 USDT of its 20,000 margin. In a 40% rally a 3× short would be liquidated, leaving you **naked long spot** right at the top of the move.

### Risks the backtest must model

| Risk | What happens | Mitigation |
|---|---|---|
| Funding flips negative | The short pays instead of receiving | Exit rules on predicted funding; track realised funding |
| Short-leg liquidation | A rally drains the perp margin | Low leverage, auto top-up from the spot side, alerts |
| Basis/price divergence | Perp and spot drift apart temporarily | Size within margin buffer; mark-to-market both legs |
| Fees and slippage | Entry/exit eat several days of funding | Maker orders, minimum holding period in the backtest |
| Exchange failure | Assets frozen on the venue | Venue limits, spread across venues (section 10) |

---

## 10. 24/7 markets and exchange risk

### Markets never close

- No closing auction, no "end of day". Define your own daily cut (usually 00:00 UTC) for PnL and reports, and use it consistently.
- Weekends and holidays have thinner order books and larger wicks. Your risk limits and on-call rota must assume something will happen at 3 a.m. on a Sunday.
- **Exchange maintenance windows** and API outages are the "market closures" of crypto: orders can't be cancelled while prices keep moving elsewhere.

### Exchange (counterparty) risk

In traditional futures, a regulated clearing house stands between you and the counterparty. On a centralised crypto exchange, **the exchange is the custodian, the matching engine and the clearing house at once**. If it fails, your margin may be gone. The collapse of FTX in November 2022 froze customer assets, including those of trading firms that were fully hedged — their hedges lived on the exchange that failed.

Practical controls a quant developer builds:

- **Per-venue exposure limits** (capital held, open notional) and daily sweeps of excess cash off exchanges.
- **Withdrawal tests** — a periodic small withdrawal proves the venue still pays out.
- **API keys with least privilege**: trading-only keys for bots, withdrawal disabled or allow-listed addresses only.
- **Reconciliation** of positions, balances and funding ledgers against the exchange after every restart (topic 37).

---

## 11. Building it: data and risk checks for perps

A minimal schema for perp research and risk:

| Table | Key fields |
|---|---|
| `instruments` | exchange, symbol, linear/inverse, contract size, tick size, max leverage tiers, MMR tiers, funding interval, valid_from/valid_to |
| `funding_events` | exchange, symbol, funding_time_utc, rate, mark_price, interval_hours |
| `prices` | exchange, symbol, ts_utc, last, mark, index |
| `positions` | account, symbol, qty (signed), entry, margin_mode, isolated_margin |

Checks worth automating:

- **Normalised funding**: every rate stored with its interval, so APR comparisons across venues are honest.
- **Liquidation distance alert**: `abs(mark − liq_price) / mark < threshold` pages someone, with tiered thresholds (e.g. warn at 15%, page at 8%).
- **Funding reconciliation**: computed payment vs the exchange's ledger, per interval.
- **Spec drift**: diff the exchange's instrument endpoint against `instruments` daily; a changed funding interval or tick size should open a ticket, not silently break the backtest.

> **Try it yourself:** extend the section 9 simulation so the short leg is liquidated when its margin plus unrealised PnL falls below `0.5% × notional`, then raise the price volatility until it happens. How much of the funding PnL survives?

---

## 12. Practice exercises

### Exercise 1 — Funding payment by hand

You are short 3 ETH perpetual at a mark price of 3,000 USDT. The funding rate is −0.02%. Who pays whom, and how much?

**Answer:** Negative funding: shorts pay longs. Notional `3 × 3,000 = 9,000 USDT`; payment `9,000 × 0.0002 = 1.80 USDT`, **paid by you**.

### Exercise 2 — The clamp

Using `F = P + clamp(0.01% − P, −0.05%, +0.05%)`, compute the funding rate for an average premium of +0.04% and of +0.08%.

**Answer:** P = 0.04%: `0.01 − 0.04 = −0.03%`, inside the band → F = `0.04 − 0.03 = 0.01%`. P = 0.08%: `0.01 − 0.08 = −0.07%`, clamped to −0.05% → F = `0.08 − 0.05 = 0.03%`.

### Exercise 3 — Liquidation price

Short 1 ETH at 3,000 with 20× isolated leverage and MMR 0.5% (no fees). Where is the liquidation price?

**Answer:** IM = 150. `P_liq = (3,000 + 150) / 1.005 = 3,134.33` — a rise of about 4.5%.

### Exercise 4 — Compare funding across venues

Venue A pays 0.01% every 8 hours. Venue B pays 0.00125% every hour. Which pays more per year?

**Answer:** Neither: `0.0001 × 3 × 365 = 10.95%` and `0.0000125 × 24 × 365 = 10.95%`. They are the same — which is why rates must be stored with their interval.

### Exercise 5 — Basis yield

BTC spot is 60,000 and the 90-day future is 61,200. What is the simple annualised basis? What would you compare it with?

**Answer:** `1,200 / 60,000 = 2.0%` over 90 days → `2.0% × 365/90 = 8.11%` a year. Compare with risk-free alternatives (T-bills, stablecoin yields) and subtract fees; the difference pays for counterparty and operational risk.

### Exercise 6 — Find the bug

```python
def funding_pnl(qty, mark, rate):
    # qty > 0 long, qty < 0 short
    return abs(qty) * mark * rate
```

What is wrong, and what is the fix?

**Answer:** It ignores the side: every position "receives" when the rate is positive. Longs pay positive funding, so the correct formula is `return -qty * mark * rate` (signed quantity). Check: long 2 at 60,000, +0.01% → −12; short 0.5 → +3.

### Exercise 7 — Inverse contract PnL

You are long $10,000 of an inverse BTCUSD perp from 50,000 and close at 60,000. What is your PnL in BTC and in USD at exit?

**Answer:** `10,000 × (1/50,000 − 1/60,000) = 0.0333 BTC`, worth `0.0333 × 60,000 = $2,000`. Same USD result as a linear contract here, but the PnL is paid in BTC, so its USD value keeps moving with the price.

### Exercise 8 — Design question

You will run a spot-long/perp-short funding strategy for a fund. List four controls you would build before going live.

**Answer:** (1) Per-venue capital and notional limits with daily sweeps of excess cash. (2) A liquidation-distance monitor on the short leg with alerts and automatic margin top-up from a buffer. (3) Funding reconciliation against the exchange ledger and an exit rule when predicted funding stays negative. (4) Spec-drift detection on funding intervals, tick sizes and MMR tiers. Also: trading-only API keys and a kill switch (topic 38).

---

## 13. Summary

- A **perpetual swap** is a future with no expiry; **funding payments** between longs and shorts keep it near the spot **index**.
- **Linear** contracts settle in stablecoins; **inverse** contracts settle in the coin, with non-linear USD PnL.
- **Last**, **index** and **mark** prices differ; margin, unrealised PnL and **liquidation use the mark price**.
- Funding > 0: longs pay shorts; payment = size × mark × rate, charged only to positions open at the timestamp. A common formula is `P + clamp(I − P, ±0.05%)` with I = 0.01% per 8 h.
- Funding intervals differ by venue and contract (8 h, 4 h, 1 h) and can change: read them from the API, normalise to APR.
- **Leverage** sets initial margin; **cross** vs **isolated** decides what a liquidation can take; liquidation distance ≈ `1/leverage − MMR`; insurance funds and **ADL** handle the shortfall.
- **Cash-and-carry** locks a dated future's basis; **funding arbitrage** (long spot, short perp) collects floating funding, with real risks: negative funding, short-leg liquidation, fees and **exchange failure**.
- Crypto runs **24/7**: define your own day boundary in UTC, monitor overnight, and treat the exchange itself as a counterparty risk.

### Key terms

| Term | Plain meaning |
|---|---|
| Perpetual swap | Futures-like contract with no expiry |
| Funding rate | Periodic payment rate between longs and shorts |
| Index price | Weighted average of spot prices across exchanges |
| Mark price | Smoothed fair price used for margin and liquidation |
| Linear / inverse contract | Settled in stablecoins / in the coin itself |
| Initial margin | Collateral locked to open: notional / leverage |
| Maintenance margin | Minimum collateral before liquidation |
| Cross / isolated margin | Shared account balance / separate bucket per position |
| Liquidation | Forced close when equity hits maintenance margin |
| Insurance fund | Exchange fund that covers liquidation shortfalls |
| Auto-deleveraging (ADL) | Forced reduction of winning positions when the fund runs out |
| Basis | Futures or perp price minus spot |
| Cash-and-carry | Long spot + short future to lock the basis |
| Funding arbitrage | Long spot + short perp to collect funding |

### Further reading

- The exchanges' own documentation pages on funding rates, mark price and liquidation (Binance, Bybit, OKX, Hyperliquid) — read the current version, they change.
- BitMEX research blog posts on the perpetual swap's design and funding history.
- Ernest Chan, *Algorithmic Trading* — the chapter on futures and calendar-spread arbitrage applies directly to basis trades.

**Next:** topic 24 opens the order book itself — how exchanges match orders, and what the bid, ask and spread really are.
