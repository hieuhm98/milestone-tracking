# Backtesting Engine Design: Vectorized vs Event-Driven

## 1. Why the engine matters

A researcher shows you a notebook: a moving-average strategy on SPY with a Sharpe ratio of 2.4. You paper-trade it for a month and it loses money. Nobody changed the idea. What changed is **how the past was simulated**: the notebook traded at the same close that produced the signal, paid no spread, and assumed every order filled instantly at the printed price.

A **backtest** is a simulation of what a strategy *would have done* on historical data. The **backtesting engine** is the code that runs that simulation. As a quant developer you usually own it, and its design decides:

- **Whether results can be trusted.** Look-ahead, fills that could not have happened, missing fees.
- **How fast research goes.** Testing 10,000 parameter sets takes seconds or days.
- **How much code is reused in production.** The best engines run the *same* strategy object against history and against a live exchange.

In this topic you will build both kinds of backtester in Python on the same simulated data, check that they agree to the cent, then add realism: fees, slippage, latency, order-book fills and queue position. Everything printed comes from real runs. None of it is investment advice — a backtest is evidence, never a promise.

---

## 2. Two families: vectorized and event-driven

| | Vectorized | Event-driven |
|---|---|---|
| Idea | Whole-array maths: signals, positions and PnL as columns | A loop that feeds events (bars, ticks, fills) one at a time |
| Speed | Very fast (NumPy/pandas, thousands of runs a minute) | Slower (Python loop per event), faster in C++/Rust |
| Realism | Hard to model orders, partial fills, latency, path-dependent rules | Natural: orders, fills, queues, stops, risk checks |
| Look-ahead risk | High — one missing `shift(1)` leaks the future | Low by construction — the strategy only sees past events |
| Reuse in live trading | None, it is research code | High, same strategy class in live |
| Typical use | Screening ideas, parameter sweeps | Validating finalists, intraday and execution-sensitive strategies |

The usual workflow uses both: **screen with vectorized, confirm with event-driven**, and make the two agree on a simple case so you trust each.

> **Common misconception:** "Event-driven is always more accurate." It is only as accurate as its fill model. An event-driven engine that fills market orders at mid with no fees is just a slower wrong answer.

---

## 3. The data and the timing convention

We simulate 750 daily bars (about three years) with a fixed seed:

```python
import numpy as np, pandas as pd

def make_bars(n=750, seed=42):
    rng = np.random.default_rng(seed)
    idx = pd.bdate_range("2023-01-02", periods=n)
    close = 100 * np.exp(np.cumsum(rng.normal(0.0003, 0.012, n)))
    open_ = np.r_[100.0, close[:-1]] * np.exp(rng.normal(0, 0.003, n))   # gap vs prior close
    high = np.maximum(open_, close) * (1 + rng.uniform(0, 0.004, n))
    low = np.minimum(open_, close) * (1 - rng.uniform(0, 0.004, n))
    return pd.DataFrame({"open": open_, "high": high, "low": low, "close": close}, index=idx)

bars = make_bars()
print(bars.head(3).round(2))
```

```text
              open    high    low   close
2023-01-02  100.00  100.73  99.61  100.40
2023-01-03  100.31  100.40  98.90   99.18
2023-01-04   98.88  100.25  98.64  100.11
```

Before writing any engine, fix the **timing convention** — the single most important design decision:

```text
bar t-1                         bar t
open ... close(t-1)   |  open(t) ............. close(t)
          ^            |    ^
  signal computed here |  order fills here (next bar's open)
  using data <= close(t-1)
```

A signal computed from the close of bar `t-1` can only trade at the **next available price**, the open of bar `t`. Trading at `close(t-1)` itself assumes you could compute the signal and fill an order at the same instant — optimistic at best. Write the convention down; both engines below follow it.

---

## 4. A vectorized backtest done right

Strategy: hold 100 units when the 10-bar average close is above the 30-bar average, otherwise hold nothing. Costs: 5 bps fee on notional and 5 bps slippage on the fill price.

```python
def vectorized(bars, fast=10, slow=30, units=100, fee_rate=0.0005, slippage=0.0005, cash=100_000.0):
    c, o = bars["close"], bars["open"]
    signal = (c.rolling(fast).mean() > c.rolling(slow).mean()).astype(int) * units
    signal[c.rolling(slow).mean().isna()] = 0
    pos = signal.shift(1).fillna(0)                 # decided at close t-1, filled at open t
    trade = pos.diff().fillna(pos)
    fill = o * (1 + slippage * np.sign(trade))
    pnl = pos.shift(1).fillna(0) * (o - c.shift(1)).fillna(0) \
        + pos * (c - o) + trade * (o - fill) \
        - trade.abs() * fill * fee_rate
    return cash + pnl.cumsum(), int((trade != 0).sum())

eq, n = vectorized(bars)
print("trades:", n, " final equity:", round(eq.iloc[-1], 2))
```

```text
trades: 26  final equity: 96455.65
```

Read the PnL line slowly, because each term is one piece of the timing diagram:

- `pos.shift(1) * (open - prev close)` — the overnight gap earned by yesterday's position.
- `pos * (close - open)` — today's intraday move earned by today's position (entered at the open).
- `trade * (open - fill)` — slippage: buying above the open, selling below it.
- `|trade| * fill * fee_rate` — fees.

The strategy lost about 3.5% on a random walk after costs. That is the honest answer: on data with no real pattern, a trend rule plus costs should lose a little.

### The one-character bug

Here is the classic vectorized mistake on a simpler rule ("long when the close is above its 5-day average"):

```python
c = bars["close"]
signal = (c > c.rolling(5).mean()).astype(int) * 100      # long when above the 5-day average
leaky = (signal * c.diff()).sum()            # uses today's close to trade today's move
honest = (signal.shift(1) * c.diff()).sum()  # decided yesterday, earns today's move
print(f"leaky PnL: {leaky:9.2f}   honest PnL: {honest:9.2f}")
```

```text
leaky PnL:  25092.30   honest PnL:   -294.12
```

The leaky version holds the position *during* the move that created the signal: if today's close jumped up, the close is above its average, so it "was long" for the jump. A missing `.shift(1)` turned a losing rule into a 25% winner. This is **look-ahead bias**, and vectorized code makes it a one-character mistake.

---

## 5. Event-driven architecture

An event-driven engine replaces array maths with a **loop over events** and a few components that only talk through events:

```text
  Data handler --BarEvent--> Strategy --SignalEvent--> Portfolio
       ^                                                   |
       |                                              OrderEvent
       |                                                   v
  (next bar)   Portfolio <--FillEvent-- Simulated broker (fill model)

  All arrows go through one event queue, processed in time order.
```

| Component | Responsibility |
|---|---|
| **Data handler** | Streams historical bars/ticks in time order; never exposes the future |
| **Strategy** | Turns market events into signals (desired positions); keeps its own small state |
| **Portfolio** | Turns signals into orders, applies sizing and risk limits, tracks positions, cash and equity |
| **Execution handler / simulated broker** | Turns orders into fills using a **fill model**: price, fees, slippage, latency, partial fills |
| **Event queue / loop** | Delivers events in the right order; the only "clock" in the system |

Why the separation matters: the strategy does not know whether fills come from a simulator or Binance; the portfolio does not care whether bars come from Parquet or a WebSocket. Swap two components and the same strategy runs live (section 11).

### Look-ahead avoided by construction

In the vectorized version, correctness depends on remembering `shift(1)`. In the event-driven version the strategy is *handed* one bar at a time and stores what it needs. There is no DataFrame to index into the future; an order created at bar `t` can only be filled by the broker when bar `t+1` arrives. The design makes the bug hard to write.

---

## 6. Building the engine: events, data, strategy

```python
from collections import deque
from dataclasses import dataclass
import numpy as np, pandas as pd

@dataclass
class BarEvent:
    ts: pd.Timestamp
    open: float
    high: float
    low: float
    close: float

@dataclass
class SignalEvent:
    ts: pd.Timestamp
    target: int          # desired position in units

@dataclass
class OrderEvent:
    ts: pd.Timestamp
    qty: int             # +buy, -sell

@dataclass
class FillEvent:
    ts: pd.Timestamp
    qty: int
    price: float
    fee: float

def bar_stream(df):
    for row in df.itertuples():
        yield BarEvent(row.Index, row.open, row.high, row.low, row.close)

class SmaCross:
    def __init__(self, fast=10, slow=30, units=100):
        self.fast, self.slow, self.units = fast, slow, units
        self.closes = deque(maxlen=slow)

    def on_bar(self, bar):
        self.closes.append(bar.close)

        if len(self.closes) < self.slow:
            return None

        c = np.fromiter(self.closes, float)
        long = c[-self.fast:].mean() > c.mean()

        return SignalEvent(bar.ts, self.units if long else 0)
```

Notes on the design:

- Events are small immutable-ish records with a timestamp. In a production engine they also carry a sequence number so ties are ordered deterministically.
- The strategy emits a **target position**, not an order. "I want 100 units" is easier to reason about than "buy 100", and it survives restarts: after a crash, compare target to actual and trade the difference.
- `deque(maxlen=slow)` keeps only the last 30 closes — constant memory, the same in backtest and live.

---

## 7. Portfolio, simulated broker and the loop

```python
class Portfolio:
    def __init__(self, cash=100_000.0):
        self.cash, self.pos = cash, 0
        self.equity, self.fills = [], []

    def on_signal(self, sig):
        delta = sig.target - self.pos

        return OrderEvent(sig.ts, delta) if delta != 0 else None

    def on_fill(self, f):
        self.pos += f.qty
        self.cash -= f.qty * f.price + f.fee
        self.fills.append(f)

    def mark(self, bar):
        self.equity.append((bar.ts, self.cash + self.pos * bar.close))

class SimBroker:
    def __init__(self, fee_rate=0.0005, slippage=0.0005):
        self.fee_rate, self.slippage = fee_rate, slippage
        self.pending = []

    def submit(self, order):
        self.pending.append(order)

    def on_bar(self, bar):
        fills = []

        for o in self.pending:
            price = bar.open * (1 + self.slippage * np.sign(o.qty))
            fee = abs(o.qty) * price * self.fee_rate
            fills.append(FillEvent(bar.ts, o.qty, price, fee))

        self.pending = []

        return fills

def run_backtest(df, strategy, portfolio, broker):
    events = deque()

    for bar in bar_stream(df):
        events.append(bar)

        while events:
            ev = events.popleft()

            if isinstance(ev, BarEvent):
                events.extend(broker.on_bar(ev))      # old orders fill at this open
                sig = strategy.on_bar(ev)             # then the strategy sees the close

                if sig:
                    events.append(sig)
            elif isinstance(ev, SignalEvent):
                order = portfolio.on_signal(ev)

                if order:
                    events.append(order)
            elif isinstance(ev, OrderEvent):
                broker.submit(ev)
            elif isinstance(ev, FillEvent):
                portfolio.on_fill(ev)

        portfolio.mark(bar)                          # equity at this bar's close

    return pd.Series(dict(portfolio.equity))
```

The order of operations inside one bar is the timing diagram in code: (1) orders from the previous bar fill at this bar's **open**; (2) the strategy sees this bar's **close** and emits a signal; (3) the portfolio converts it into an order, which waits in the broker until the next bar; (4) equity is marked at the close.

---

## 8. Running it — and making two engines agree

```python
pf = Portfolio()
eq_event = run_backtest(bars, SmaCross(10, 30), pf, SimBroker())
print("fills:", len(pf.fills), " final equity:", round(eq_event.iloc[-1], 2))
for f in pf.fills[:3]:
    print(f.ts.date(), f.qty, round(f.price, 4), round(f.fee, 4))

eq_vec, _ = vectorized(bars)
print("max abs difference:", float((eq_event - eq_vec).abs().max()))
```

```text
fills: 26  final equity: 96455.65
2023-02-13 100 101.5519 5.0776
2023-04-14 -100 103.0703 5.1535
2023-06-29 100 97.8268 4.8913
max abs difference: 1.4551915228366852e-11
```

The two engines agree on every bar to about 1e-11 dollars — floating-point noise. This **reconciliation test** is one of the most valuable things you can build:

- If the vectorized and event-driven results differ, one of them has a timing or cost bug, and the difference tells you on which date to look.
- Keep it in CI. When someone "optimises" the vectorized code and forgets a `shift`, the test fails.

Check the first fill by hand: the signal fired at the close of 2023-02-10; the fill came at the next open with 5 bps slippage, `101.5519 = open × 1.0005`, and the fee is `100 × 101.5519 × 0.0005 = 5.0776`.

> **Try it yourself:** Change `slippage` to `0` and `fee_rate` to `0` in both engines. They still agree — and the final equity rises. The gap between the two runs is what costs did to this strategy.

---

## 9. Fill models: fees, slippage and latency

The **fill model** answers "at what price, how much, and when would this order have filled?" Choices from simple to realistic:

| Model | Fill price | Good for | Danger |
|---|---|---|---|
| Same bar close | Close of signal bar | Nothing serious | Look-ahead: you trade on the price that made the signal |
| Next bar open + fixed bps | Open × (1 ± slippage) | Daily/hourly strategies | Ignores size and liquidity |
| Spread + impact model | Mid ± half-spread ± k·√(size/volume) | Larger orders (topic 25) | Needs calibration |
| Walk the order book | Volume-weighted across L2 levels | Intraday, crypto | Needs L2 data; ignores how the book reacts |
| Queue simulation for limit orders | Your limit price, only after the queue ahead trades | Market making | Needs L3 or careful L2 assumptions |

Plus three more ingredients:

- **Fees**: maker/taker fees and rebates by venue and tier (topic 25). Use the tier you will actually have, not the best one.
- **Latency**: the delay between the data you reacted to and your order reaching the venue. For a daily strategy one bar is plenty; for a market maker, microseconds matter and you simulate them explicitly.
- **Partial fills and rejections**: limit orders may fill partly or not at all; exchanges reject orders during outages or if they break limits.

Fill-model error is **not symmetric**: optimistic fills always flatter the strategy. When in doubt, be pessimistic.

---

## 10. Fills against an order book

For intraday and crypto strategies, use the book. A **market order** consumes liquidity level by level ("walks the book"):

```python
def walk_book(levels, qty):
    """Fill a market order against (price, size) levels; return avg price and filled qty."""
    left, cost = qty, 0.0

    for price, size in levels:
        take = min(left, size)
        cost += take * price
        left -= take

        if left == 0:
            break

    filled = qty - left

    return cost / filled, filled

asks = [(65_000.0, 0.8), (65_000.5, 1.5), (65_001.0, 2.0), (65_002.5, 4.0)]
bids = [(64_999.5, 1.2), (64_999.0, 2.5)]
mid = (asks[0][0] + bids[0][0]) / 2

for q in (0.5, 3.0, 9.0):
    avg, filled = walk_book(asks, q)
    print(f"buy {q:>4} BTC: filled {filled:.1f} at avg {avg:,.2f}  "
          f"slippage vs mid {(avg - mid) / mid * 1e4:.2f} bps")
```

```text
buy  0.5 BTC: filled 0.5 at avg 65,000.00  slippage vs mid 0.04 bps
buy  3.0 BTC: filled 3.0 at avg 65,000.48  slippage vs mid 0.11 bps
buy  9.0 BTC: filled 8.3 at avg 65,001.54  slippage vs mid 0.27 bps
```

Bigger orders pay more, and the 9 BTC order ran out of visible depth at 8.3 BTC. A real exchange would keep matching against whatever arrives, or reject the remainder; the simulator must choose a rule and say it. Walking a *snapshot* is also optimistic: in reality other traders react, and the book you see is already a few milliseconds old.

### Limit orders and queue position

A **limit order** resting at the bid fills only after everyone ahead of it at that price (**price-time priority**, topic 24). A simple, conservative simulator tracks the **queue ahead**:

```python
class RestingBid:
    """A limit buy that fills only after the queue ahead of it has traded away."""

    def __init__(self, price, qty, queue_ahead):
        self.price, self.qty, self.queue_ahead, self.filled = price, qty, queue_ahead, 0.0

    def on_trade(self, price, size):
        if price > self.price:
            return                                   # trade above our price: not our level

        if price < self.price:                       # price traded through us: we are filled
            self.filled = self.qty
            return

        eat = min(size, self.queue_ahead)           # trade at our price: eat the queue first
        self.queue_ahead -= eat
        self.filled = min(self.qty, self.filled + size - eat)

order = RestingBid(64_999.5, qty=0.5, queue_ahead=1.2)
for p, s in [(64_999.5, 0.4), (65_000.0, 1.0), (64_999.5, 0.6), (64_999.5, 0.5)]:
    order.on_trade(p, s)
    print(f"trade {s} @ {p:,.1f} -> queue ahead {order.queue_ahead:.1f}, filled {order.filled:.1f}")
```

```text
trade 0.4 @ 64,999.5 -> queue ahead 0.8, filled 0.0
trade 1.0 @ 65,000.0 -> queue ahead 0.8, filled 0.0
trade 0.6 @ 64,999.5 -> queue ahead 0.2, filled 0.0
trade 0.5 @ 64,999.5 -> queue ahead 0.0, filled 0.3
```

The naive alternative — "my bid fills whenever the price touches it" — is one of the most common reasons market-making backtests look brilliant and lose money live. Touches without enough volume behind them do not fill you, and the fills you *do* get are often the ones just before the price moves against you (**adverse selection**). This simulator still ignores cancellations ahead of you (which would move you forward) — another choice to document.

---

## 11. Sharing code between backtest and live

The payoff of the event-driven design is that the strategy does not care where events come from:

```text
            BACKTEST                               LIVE
  ParquetBarStream  --BarEvent-->           ExchangeWebSocket --BarEvent-->
                         Strategy (same class, same parameters)
                         Portfolio + risk checks (same code)
  SimBroker (fill model) <--Order--         ExchangeBroker (REST/FIX) <--Order--
  simulated clock (event time)              wall clock + timers
```

Rules that make this work:

- **Common interfaces.** `DataSource.events()`, `Broker.submit(order)` and `Broker.on_fill` have a simulated and a live implementation.
- **Never read the wall clock in strategy code.** Use the event timestamp (or an injected clock). `datetime.now()` inside a strategy behaves differently in a backtest that replays 2023.
- **Determinism.** Same events in, same orders out — no unseeded randomness, no iteration over unordered sets. Then a live session can be **replayed** from its event log (topic 12) and compared order by order with what actually happened.
- **Track in-flight orders.** Live, an order takes time to fill. The portfolio must count orders sent but not yet filled, or it will send the same order again on the next signal (exercise 2 shows what happens).
- **Idempotent order IDs.** Each order gets a client order id so a retry after a timeout cannot double-trade (topic 37).

---

## 12. Frameworks worth knowing

You will often extend an existing engine rather than write one. As of 2026 (check each project's status before you depend on it):

| Framework | Style | Notes |
|---|---|---|
| **QuantConnect LEAN** | Event-driven, C# core, Python strategies | Open source; the same algorithm runs in backtest and live through brokerage plug-ins; large data library on the hosted platform |
| **NautilusTrader** | Event-driven, Rust core, Python API | Built for the same code in backtest and live, with order-book-level simulation |
| **backtrader** | Event-driven, pure Python | Popular and well documented, but development has been slow for years |
| **Zipline** (zipline-reloaded) | Event-driven, daily equities | Originally Quantopian's engine; the community fork keeps it running |
| **vectorbt** | Vectorized, NumPy + Numba | Very fast parameter sweeps; an open-source version and a commercial PRO version |

Reading their source is a great way to learn engine design: look at how LEAN models fills and fees, or how NautilusTrader shares its execution engine between backtest and live. QuantStart's articles on event-driven backtesting in Python describe essentially the architecture built in this topic.

> **Interview angle:** "Design a backtester" is a common quant-dev system-design question. Cover: the timing convention, event types and components, how look-ahead is prevented, the fill model (fees, slippage, latency, partial fills, queue position), reconciliation against a vectorized version, determinism and replay, and how the same strategy runs live.

---

## 13. Practice exercises

### Exercise 1 — A fill by hand

A buy order for 100 units fills at the next open, 50.00, with 5 bps slippage and a 5 bps fee on fill notional. What are the fill price, notional and fee?

**Answer:** Fill price = 50.00 × 1.0005 = **50.025**. Notional = 100 × 50.025 = **5,002.50**. Fee = 5,002.50 × 0.0005 = **2.50125**. Total cash out ≈ 5,005.00 instead of 5,000 — 10 bps paid on entry alone, and the same again on exit.

### Exercise 2 — Debug the latency upgrade

A teammate adds a broker where orders fill only after `delay` bars, keeping the same `Portfolio`. Results:

```text
delay 1 bar(s): fills 26, final equity 96,455.65
delay 2 bar(s): fills 606, final equity 73,691.63
delay 5 bar(s): fills 715, final equity -49,000,803,273,261,220,513,704,487,597,036,192,785,746,878,531,935,141,888.00
```

What is wrong, and how do you fix it?

**Answer:** `Portfolio.on_signal` compares the target only with the **filled** position. While an order is in flight, every new bar's signal sees the old position and sends the same order again, so orders pile up and the position explodes. Track working (sent but unfilled) quantity:

```python
class SafePortfolio(Portfolio):
    """Counts orders already sent but not yet filled."""

    def __init__(self, cash=100_000.0):
        super().__init__(cash)
        self.working = 0

    def on_signal(self, sig):
        delta = sig.target - self.pos - self.working

        if delta == 0:
            return None

        self.working += delta

        return OrderEvent(sig.ts, delta)

    def on_fill(self, f):
        super().on_fill(f)
        self.working -= f.qty
```

```text
delay 1 bar(s): fills 26, final equity 96,455.65
delay 2 bar(s): fills 26, final equity 95,715.49
delay 5 bar(s): fills 26, final equity 96,990.36
```

The same bug exists live — a slow exchange acknowledgement plus a naive position check sends duplicate orders. (That delay 5 ends higher than delay 1 here is just noise on random data, not a reason to add latency.)

### Exercise 3 — Spot the look-ahead

Which line leaks the future, and why? `pnl = (signal * close.diff()).sum()` with `signal = (close > close.rolling(5).mean())`.

**Answer:** `signal[t]` uses `close[t]`, and `close.diff()[t]` is the move *into* `close[t]`. Multiplying them credits the strategy with a move it needed to know in advance. Use `signal.shift(1)`. On our data: leaky PnL 25,092.30 vs honest −294.12.

### Exercise 4 — Walk the book by hand

Asks: 0.8 BTC @ 65,000.0, 1.5 @ 65,000.5, 2.0 @ 65,001.0. What is the average price of a 2.0 BTC market buy?

**Answer:** 0.8 at 65,000.0 = 52,000.0, then 1.2 at 65,000.5 = 78,000.6. Total 130,000.6 / 2.0 = **65,000.30**. `walk_book(asks, 2.0)` returns `(65000.299999999996, 2.0)` — the tail digits are float rounding.

### Exercise 5 — Queue position by hand

You rest a bid for 1.0 BTC at 64,999.5 with 2.0 BTC ahead of you. Trades: 1.5 at 64,999.5, 0.3 at 65,000.0, 1.0 at 64,999.5. How much are you filled?

**Answer:** First trade eats 1.5 of the queue (0.5 left ahead). The trade at 65,000.0 is above your price and does nothing. The last trade eats the remaining 0.5 and fills you **0.5 BTC**. The `RestingBid` class returns `queue_ahead 0.0, filled 0.5`. A "fill on touch" model would have claimed 1.0 BTC on the first trade.

### Exercise 6 — Design for live reuse

List the interfaces you would define so `SmaCross` runs unchanged against Binance testnet.

**Answer:** A `DataSource` with `events()` (Parquet replay vs WebSocket bars), a `Broker` with `submit(order)` and fill callbacks (`SimBroker` vs a REST/WebSocket adapter that maps exchange execution reports to `FillEvent`), and a `Clock` (event time vs wall clock for timers). Portfolio and risk stay identical. Add client order ids, in-flight order tracking, and an event log so a live session can be replayed in the backtester.

### Exercise 7 — Interview question

"Same strategy: your vectorized backtest shows Sharpe 3.0, the event-driven one 0.8. Where do you look?"

**Answer:** First the timing convention (missing `shift`, same-bar fills), then costs (fees and slippage applied in one engine only, or on the wrong notional), then position handling (vectorized assumes instant target positions; event-driven has in-flight orders, rounding to lot size, cash limits), then data alignment (different bar sets, time zones, adjusted vs unadjusted prices). Make them agree on a zero-cost case first, then add costs one at a time, and diff the equity curves to find the first date they diverge.

---

## 14. Summary

- A backtest simulates the past; the **engine's assumptions** (timing, fills, costs) decide whether it means anything.
- **Vectorized**: fast, ideal for screening and sweeps, but look-ahead is one missing `shift(1)` away.
- **Event-driven**: data handler → strategy → portfolio → simulated broker through an event queue; look-ahead is hard to write, and the same strategy can run live.
- Fix the **timing convention** first: signal at close `t-1`, fill at open `t` (or later with latency).
- Build a **reconciliation test**: both engines must agree on a simple case (ours agreed to 1e-11).
- **Fill models** range from next-open-plus-bps to order-book walks and queue simulation; optimistic fills always flatter.
- For live reuse: common interfaces, event time not wall time, determinism and replay, in-flight order tracking, client order ids.

### Key terms

| Term | Plain meaning |
|---|---|
| Backtest | Simulation of what a strategy would have done on historical data |
| Vectorized backtest | Whole-array computation of signals, positions and PnL |
| Event-driven backtest | A loop delivering events one at a time to strategy, portfolio and broker |
| Look-ahead bias | Using information that was not available at decision time |
| Fill model | Rules for price, size and timing of simulated fills |
| Slippage | Difference between the expected price and the actual fill price |
| Queue position | How much volume sits ahead of your limit order at the same price |
| Reconciliation test | Checking that two independent implementations give the same result |
| In-flight order | An order sent but not yet filled or cancelled |

### Further reading

- QuantStart, the article series on event-driven backtesting in Python.
- QuantConnect LEAN documentation and source code (reality modelling: fills, fees, slippage).
- Ernest Chan, *Quantitative Trading* — the chapter on backtesting and its pitfalls.

Next: **35 — Backtest pitfalls and overfitting**, where we try to break backtests on purpose.
