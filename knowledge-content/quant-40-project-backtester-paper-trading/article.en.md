# Project: Event-Driven Backtester and Paper Trading on AWS

## 1. What you are building and why

This capstone ties the course together: a small **event-driven backtester** whose strategy, risk and portfolio code runs **unchanged** in a **paper-trading** service on AWS. Interviewers like it because it covers the whole loop: collect data, test an idea honestly, add risk controls, deploy, monitor, and explain why paper results differ from the backtest.

Expect questions like "How do you stop look-ahead bias? How do you know paper trading matches the backtest?" The snippets in sections 4–9 form **one Python file**, run top to bottom (about 6 seconds on a laptop), on simulated data from `np.random.default_rng(42)` with no network calls.

This is a **project guide**, not a finished codebase: architecture, milestones, core classes and the tests that prove them. The glue (WebSocket clients, Dockerfile, dashboards) is yours to write.

> **Not investment advice.** The strategy is an engineering and statistics exercise on simulated prices. A backtest is not a promise; real money needs risk limits, small size and a kill switch.

---

## 2. Architecture on AWS

```text
 exchange WS --> collector (ECS) --> S3 Parquet lake --> backtests (laptop or AWS Batch)

 exchange WS --> paper trader (ECS):
                 feed -> strategy -> risk -> paper broker --> testnet / paper API
                  |                                ^               |
                  | metrics                        +---- fills ----+
                  v
                 Prometheus -> Grafana,  CloudWatch heartbeat alarm

 (everything in one AWS region, close to the venue)
```

| Component | Job | Course link |
|---|---|---|
| Collector | Venue WebSocket → bars and trades, reconnect with backoff | Topics 11, 37 |
| Data lake | Parquet in S3 by date and symbol; DuckDB, optionally ClickHouse | Topic 33 |
| Backtester | Replays the lake through the event core | Topics 34–36 |
| Paper trader | Live feed into the **same** strategy, risk and portfolio code | Topic 37 |
| Monitoring | Metrics, dashboard, alarms, kill switch | Topic 38 |

**Where to paper trade (as of late 2026; venues change this often, so check their docs):**

- **Binance**: Spot Testnet (`testnet.binance.vision`), Spot Demo Mode (`demo-api.binance.com`) and USDⓈ-M futures demo (`demo-fapi.binance.com`).
- **Bybit**: testnet (`api-testnet.bybit.com`) and Demo Trading (`api-demo.bybit.com`), each with its own keys.
- **Alpaca** (US stocks): `https://paper-api.alpaca.markets`, same API as live with separate keys.

Testnet books are thin and their prices can differ from the real market, so testnet fills check your **plumbing**, not your profitability.

---

## 3. Milestones and "definition of done"

Build thin vertical slices; each milestone ends with a demo.

| # | Milestone | Done when |
|---|---|---|
| M0 | Repo, tooling | `make test` runs in CI; README lists goals and non-goals |
| M1 | Event core | Unit tests pass; a replay is **deterministic** |
| M2 | Data | Collector writes Parquet; row counts per day; gaps logged |
| M3 | Backtest | Next-bar fills, fees, slippage; report with PnL, Sharpe, drawdown |
| M4 | Risk | Limits and a drawdown kill switch, one test per rule |
| M5 | Paper | Same code path on a testnet; daily backtest-vs-paper comparison |
| M6 | Ops | ECS deploy from CI, Grafana, heartbeat alarm, runbook |

Ship a crude version of every milestone before polishing one; the classic failure is never reaching M5.

> **Try it yourself:** Before coding, write the README section "What this does not do" (no live money, one venue, minute bars). Written-down scope is scope you do not drift into.

---

## 4. Code 1: events and the bus

An **event-driven** backtester handles one event at a time, in time order, as a live system would. A **vectorised** backtest (one pandas expression over all history) is faster for research, but leaks future data easily and cannot be reused live.

```python
from collections import deque
from dataclasses import dataclass


@dataclass(frozen=True)
class Bar:                 # market data event: one closed bar for one symbol
    ts: int                # minute index (a real system uses epoch ns)
    symbol: str
    close: float


@dataclass(frozen=True)
class Order:               # an order intent from the strategy
    ts: int
    symbol: str
    qty: float             # signed: + buy, - sell
    client_id: str


@dataclass(frozen=True)
class Fill:
    ts: int
    symbol: str
    qty: float
    price: float
    fee: float
    client_id: str


@dataclass(frozen=True)
class Reject:
    order: Order
    reason: str


class EventBus:
    """Single-threaded, deterministic: events are handled in publish order."""

    def __init__(self):
        self.queue, self.handlers = deque(), {}

    def subscribe(self, event_type, handler):
        self.handlers.setdefault(event_type, []).append(handler)

    def publish(self, event):
        self.queue.append(event)

    def run(self):
        while self.queue:
            event = self.queue.popleft()

            for handler in self.handlers.get(type(event), []):
                handler(event)


bus = EventBus()
bus.subscribe(Bar, lambda e: print("strategy saw", e))
bus.publish(Bar(0, "ETHUSDT", 3150.0))
bus.run()
```

```text
strategy saw Bar(ts=0, symbol='ETHUSDT', close=3150.0)
```

**Frozen** dataclasses mean no handler can modify an event the next handler sees. One queue on one thread means the same input always gives the same output: that **determinism** makes a backtest debuggable and comparable with paper trading. Every order carries a signed quantity and a **client id**, used to reconcile with the exchange and make retries idempotent (topic 37).

---

## 5. Code 2: data ingestion to a Parquet lake

In production the collector writes closed one-minute bars from the WebSocket. Here we simulate ten days of two assets: `AAA` is a random walk, and `BBB` follows `1.2 × AAA` in log price plus a **mean-reverting spread**, which is what a pairs strategy hopes to find. The data goes into a **hive-partitioned** Parquet dataset (`date=.../symbol=...` folders), the layout you would use in S3.

```python
import duckdb
import numpy as np
import pandas as pd
import pyarrow as pa
import pyarrow.dataset as ds

rng = np.random.default_rng(42)
n = 10 * 1440                                     # 10 days of 1-minute bars

log_x = np.log(100) + np.cumsum(rng.normal(0, 0.0007, n))
spread = np.zeros(n)

for t in range(1, n):                             # mean-reverting spread (OU-like)
    spread[t] = 0.995 * spread[t - 1] + rng.normal(0, 0.0004)

log_y = np.log(50) + 1.2 * (log_x - np.log(100)) + spread
ts = pd.date_range("2026-11-02", periods=n, freq="min", tz="UTC")
bars = pd.concat([
    pd.DataFrame({"ts": ts, "symbol": "AAA", "close": np.exp(log_x)}),
    pd.DataFrame({"ts": ts, "symbol": "BBB", "close": np.exp(log_y)}),
])
bars["date"] = bars["ts"].dt.strftime("%Y-%m-%d")

ds.write_dataset(pa.Table.from_pandas(bars, preserve_index=False), "lake/bars",
                 format="parquet", partitioning=["date", "symbol"],
                 partitioning_flavor="hive", existing_data_behavior="overwrite_or_ignore")

print(duckdb.sql("""
    SELECT symbol, count(*) AS bars, round(min(close), 2) AS lo, round(max(close), 2) AS hi
    FROM read_parquet('lake/bars/*/*/*.parquet', hive_partitioning = true)
    GROUP BY symbol ORDER BY symbol
""").fetchall())
```

```text
[('AAA', 14400, 87.05, 100.38), ('BBB', 14400, 42.27, 50.46)]
```

The lake holds 20 files (10 days × 2 symbols). DuckDB reads only the partitions a query needs, and the same SQL works on `s3://` paths with the `httpfs` extension. In production, write files per hour or day (not per message), keep raw trades too, and log **gaps** after reconnects instead of forward-filling them.

> **Common misconception:** "Exchange minute bars are clean." Collectors miss messages during reconnects, venues have maintenance windows, and a timestamp may be event time or receive time. Store the venue's event time with receive time beside it, and check counts per day.

---

## 6. Code 3: the strategy — pairs trading

The idea comes from topic 29: if `log(BBB) - beta × log(AAA)` is mean-reverting, sell the spread when it is stretched high and buy it when stretched low.

```python
import numpy as np


class PairsStrategy:
    """Trade the spread log(y) - beta*log(x) - alpha when its z-score is stretched."""

    def __init__(self, bus, y, x, lookback=600, entry_z=2.0, exit_z=0.5, notional=10_000):
        self.bus, self.y, self.x = bus, y, x
        self.lookback, self.entry_z, self.exit_z, self.notional = lookback, entry_z, exit_z, notional
        self.logp = {y: [], x: []}
        self.last = {}
        self.target = 0                  # +1 long spread, -1 short spread, 0 flat
        self.pos = {y: 0.0, x: 0.0}      # what we have asked for so far
        self.seq = 0
        bus.subscribe(Bar, self.on_bar)
        bus.subscribe(Reject, self.on_reject)

    def on_reject(self, rej):                                # risk said no: undo our belief
        self.pos[rej.order.symbol] -= rej.order.qty

    def on_bar(self, bar):
        self.last[bar.symbol] = bar.close
        self.logp[bar.symbol].append(np.log(bar.close))
        ly, lx = self.logp[self.y], self.logp[self.x]

        if len(ly) != len(lx) or len(ly) < self.lookback:   # wait for both legs + history
            return

        wy, wx = np.array(ly[-self.lookback:]), np.array(lx[-self.lookback:])
        beta, alpha = np.polyfit(wx, wy, 1)                  # hedge ratio by OLS
        spread = wy - beta * wx - alpha
        z = (spread[-1] - spread.mean()) / spread.std()

        if self.target == 0 and abs(z) > self.entry_z:
            self.target = -1 if z > 0 else 1                 # sell the rich leg
        elif self.target != 0 and abs(z) < self.exit_z:
            self.target = 0

        want_y = self.target * self.notional / self.last[self.y]
        want_x = -self.target * beta * self.notional / self.last[self.x]

        for sym, want in ((self.y, want_y), (self.x, want_x)):
            delta = want - self.pos[sym]

            if abs(delta) * self.last[sym] > 50:             # skip tiny rebalances
                self.seq += 1
                self.pos[sym] = want
                self.bus.publish(Order(bar.ts, sym, delta, f"pairs-{self.seq:05d}"))
```

On each `BBB` bar, once both legs have `lookback` minutes of history, the strategy fits `log(y) = alpha + beta × log(x)` by least squares (`beta` is the **hedge ratio**), computes the spread's **z-score**, enters when `|z| > entry_z` (short the spread if `z > 0`) and exits when `|z| < exit_z`. The target becomes `notional` dollars of `y` and `beta × notional` of `x` on the other side, with an `Order` for each change above $50.

The strategy knows only what it has **asked for** (`self.pos`); the true position lives in the portfolio, built from fills. On a `Reject` event it rolls its belief back.

---

## 7. Code 4: portfolio, risk limits and the kill switch

The **portfolio** turns fills into positions, cash and fees. The **risk manager** sits between strategy and broker and is the only component that calls `broker.submit`.

```python
class Portfolio:
    def __init__(self, bus):
        self.cash, self.pos, self.px, self.fees = 0.0, {}, {}, 0.0
        bus.subscribe(Bar, lambda b: self.px.__setitem__(b.symbol, b.close))
        bus.subscribe(Fill, self.on_fill)

    def on_fill(self, f):
        self.pos[f.symbol] = self.pos.get(f.symbol, 0.0) + f.qty
        self.cash -= f.qty * f.price + f.fee
        self.fees += f.fee

    def gross(self, extra_symbol=None, extra_qty=0.0):
        pos = dict(self.pos)
        pos[extra_symbol] = pos.get(extra_symbol, 0.0) + extra_qty

        return sum(abs(q) * self.px.get(s, 0.0) for s, q in pos.items() if s)

    def equity(self):
        return self.cash + sum(q * self.px[s] for s, q in self.pos.items())


class RiskManager:
    """Pre-trade checks plus a drawdown kill switch that leaves only reduce-only orders."""

    def __init__(self, bus, broker, portfolio, max_order=25_000, max_gross=40_000, max_dd=1_500):
        self.bus, self.broker, self.pf = bus, broker, portfolio
        self.max_order, self.max_gross, self.max_dd = max_order, max_gross, max_dd
        self.peak, self.killed, self.rejected = 0.0, False, 0
        bus.subscribe(Order, self.on_order)

    def on_order(self, o):
        px = self.pf.px[o.symbol]
        reduces = abs(self.pf.pos.get(o.symbol, 0.0) + o.qty) < abs(self.pf.pos.get(o.symbol, 0.0))
        too_big = abs(o.qty) * px > self.max_order
        too_gross = self.pf.gross(o.symbol, o.qty) > self.max_gross

        if (self.killed and not reduces) or too_big or too_gross:
            self.rejected += 1
            self.bus.publish(Reject(o, "kill switch" if self.killed else "limit"))
        else:
            self.broker.submit(o)

    def on_equity(self, equity):
        self.peak = max(self.peak, equity)

        if not self.killed and self.peak - equity > self.max_dd:
            self.killed = True


class StubBroker:
    def __init__(self):
        self.sent = []

    def submit(self, order):
        self.sent.append(order)


bus, broker = EventBus(), StubBroker()
pf = Portfolio(bus)
risk = RiskManager(bus, broker, pf, max_dd=1_000)
pf.px.update({"AAA": 100.0, "BBB": 50.0})
pf.pos.update({"BBB": 200.0})                        # long 200 BBB = 10,000 USD

risk.on_order(Order(1, "BBB", 600.0, "t1"))          # 30,000 USD order: too big
risk.on_equity(2_000)
risk.on_equity(900)                                  # drawdown 1,100 > 1,000: kill
risk.on_order(Order(2, "BBB", 50.0, "t2"))           # adds risk: blocked
risk.on_order(Order(3, "BBB", -200.0, "t3"))         # closes the position: allowed
print("sent:", [o.client_id for o in broker.sent], "| rejected:", risk.rejected, "| killed:", risk.killed)
```

```text
sent: ['t3'] | rejected: 2 | killed: True
```

The test checks each rule from topic 38: a $30,000 order breaks `max_order`; equity falling from 2,000 to 900 trips the kill switch; after that, an order that adds risk is blocked but one that **reduces** the position still goes out. A kill switch that blocks closing orders can trap you in a losing position.

> **Interview angle:** "Where does risk live in your system?" Answer: in one component on the only path to the broker, checked before every order, tested rule by rule, with limits on order size, gross exposure and drawdown. Add that production also needs a venue-side control (a dead man's switch or account limits), because your process can crash.

---

## 8. Code 5: the simulated broker and the backtest

The **simulated broker** decides your price, and it is where most backtests lie. The rules here: fill at the **next** bar's close of the symbol, never the signal's bar, plus slippage and fees.

```python
class SimBroker:
    """Fills each order at the NEXT bar's close of its symbol, plus slippage and fees."""

    def __init__(self, bus, fee_bps=2.0, slip_bps=1.0):
        self.bus, self.fee, self.slip, self.pending = bus, fee_bps / 1e4, slip_bps / 1e4, []
        bus.subscribe(Bar, self.on_bar)

    def submit(self, order):
        self.pending.append(order)

    def on_bar(self, bar):
        still = []

        for o in self.pending:
            if o.symbol != bar.symbol or o.ts >= bar.ts:     # never fill on the signal's bar
                still.append(o)
                continue

            price = bar.close * (1 + self.slip if o.qty > 0 else 1 - self.slip)
            self.bus.publish(Fill(bar.ts, o.symbol, o.qty, price, abs(o.qty) * price * self.fee, o.client_id))

        self.pending = still


def build_system(bus, broker, **strategy_args):      # shared by backtest AND live
    portfolio = Portfolio(bus)
    risk = RiskManager(bus, broker, portfolio)
    PairsStrategy(bus, "BBB", "AAA", **strategy_args)

    return portfolio, risk


def run_backtest(bars, fee_bps=2.0, slip_bps=1.0, **strategy_args):
    bus = EventBus()
    broker = SimBroker(bus, fee_bps, slip_bps)       # created first: fills before signals
    portfolio, risk = build_system(bus, broker, **strategy_args)
    equity = []

    for t, sym, close in zip(bars["t"], bars["symbol"], bars["close"]):
        bus.publish(Bar(t, sym, close))

        if sym == "BBB":                             # both legs of minute t are in
            bus.run()
            equity.append(portfolio.equity())
            risk.on_equity(equity[-1])

    return np.array(equity), portfolio, risk


def report(name, equity, pf, risk, capital=20_000):
    r = np.diff(equity) / capital
    sharpe = r.mean() / r.std() * np.sqrt(525_600)   # 1-minute bars, 24/7 market
    dd = (np.maximum.accumulate(equity) - equity).max()
    print(f"{name:12s} PnL {equity[-1]:8.0f}  fees {pf.fees:6.0f}  Sharpe {sharpe:5.2f}  "
          f"maxDD {dd:5.0f}  rejects {risk.rejected:3d}  killed {risk.killed}")


import pandas as pd

bars = pd.read_parquet("lake/bars").sort_values(["ts", "symbol"])
bars["t"] = (bars["ts"] - bars["ts"].min()) // pd.Timedelta("1min")

for name, fee, slip in [("no costs", 0.0, 0.0), ("2bp+1bp", 2.0, 1.0), ("5bp+3bp", 5.0, 3.0)]:
    report(name, *run_backtest(bars, fee, slip))
```

```text
no costs     PnL      765  fees      0  Sharpe 14.66  maxDD   187  rejects   0  killed False
2bp+1bp      PnL      -13  fees    519  Sharpe -0.25  maxDD   250  rejects   0  killed False
5bp+3bp      PnL    -1310  fees   1297  Sharpe -21.68  maxDD  1345  rejects   0  killed False
```

Without costs the strategy looks excellent (Sharpe 14.66). With a 2 basis point fee plus 1 bp of slippage per side, PnL is −13; at 5 + 3 bp it loses 1,310. The edge is real (the data has a mean-reverting spread) but smaller than the cost of trading it this often. That is the most common result in research; showing it honestly is a strength.

Two design details. `build_system` creates portfolio, risk and strategy, and **both the backtest and the live runner call it**, so the trading logic exists once. And the broker subscribes to `Bar` **before** the strategy, so old orders fill before new signals appear: handler order is part of the semantics, so test it.

> **Common misconception:** "Sharpe 14 means a great strategy." Minute returns annualised by `sqrt(525,600)` turn small, steady, cost-free gains into huge ratios. Always show the cost-adjusted number and the fees beside it.

---

## 9. Code 6: from backtest to paper trading, one code path

The paper trader swaps only the **data source** (WebSocket instead of Parquet) and the **broker** (testnet client instead of simulator).

```python
import asyncio


class PaperBroker(SimBroker):
    """Same fill rules here; in production this class wraps a testnet or paper-trading API."""


async def replay_feed(bars, minutes):                # stands in for the exchange WebSocket
    for row in bars.head(2 * minutes).itertuples():
        await asyncio.sleep(0)                       # yield to the event loop, like real I/O
        yield Bar(row.t, row.symbol, row.close)


async def run_live(bars, minutes):
    bus = EventBus()
    broker = PaperBroker(bus)
    portfolio, risk = build_system(bus, broker)

    async for bar in replay_feed(bars, minutes):
        bus.publish(bar)

        if bar.symbol == "BBB":
            bus.run()
            risk.on_equity(portfolio.equity())

    return portfolio


live = asyncio.run(run_live(bars, 3000))
bt_equity, bt_pf, _ = run_backtest(bars.head(6000))
print(f"live path: equity {live.equity():.4f}, fees {live.fees:.4f}")
print(f"backtest : equity {bt_equity[-1]:.4f}, fees {bt_pf.fees:.4f}")
```

```text
live path: equity 70.9289, fees 114.2740
backtest : equity 70.9289, fees 114.2740
```

The "live" feed is a replay that yields to the asyncio loop between bars, like a WebSocket client, and `PaperBroker` keeps the simulator's fill rules. On the same 3,000 minutes the two paths give **identical** equity and fees: proof that the live wiring adds no logic. Keep it as a CI regression test.

In production `PaperBroker.submit` calls the testnet API with the `client_id`, and fills arrive as events from the user-data stream. Then results **will** diverge, and measuring that is the real output of M5: fill price versus model in basis points, missed or partial fills, signal-to-acknowledgement latency, and daily PnL difference after replaying the day's collected data.

---

## 10. Deploying and monitoring on AWS

Run the paper trader as one container on **ECS** with exactly one task (topic 37: `desiredCount` 1, `minimumHealthyPercent` 0, `maximumPercent` 100, so a deploy never runs two traders).

- Image: a slim Python base, a locked requirements file, a non-root user, and the config path as an argument.
- Paper-account keys in Secrets Manager, read through the task role. No live key should exist in this project.
- Parameters in a versioned YAML file, logged at start-up with the git commit hash, so every fill traces back to exact code.
- On `SIGTERM`: stop new orders, cancel open ones, save state, exit within the stop timeout.

| Grafana panel | Alert when |
|---|---|
| Heartbeat: seconds since last bar | over 120 s (CloudWatch, missing data = breaching) |
| Equity and drawdown | drawdown nears the kill-switch limit |
| Orders, fills, rejects by reason | reject rate jumps |
| Paper vs backtest slippage (bps) | outside the band you set |
| Kill switch state (0/1) | any change |

Keep cost low: one small Fargate task, S3, a laptop for backtests.

---

## 11. What "done" looks like and how to talk about it

Done means a stranger can clone the repo and, in ten minutes, run the tests and a sample backtest. The README holds the diagram, `make test` / `make backtest` / `make paper`, the backtest table **with costs**, the risk rules and their tests, at least two weeks of backtest-vs-paper comparison, and limitations with next steps.

Talking points, each with a number:

- "Backtest and live share `build_system`; a CI test proves identical equity on the same data."
- "Next-bar fills and costs are on by default; 3 bp per side turned a Sharpe-14 backtest into a loss."
- "Risk is the only path to the broker; the kill switch still lets reduce-only orders through."

> **Interview angle:** "What would you change before real money?" Good answers: walk-forward and out-of-sample tests, a cost model fitted to real fills, venue-side limits, reconciliation with the exchange as source of truth, and a starting size small enough that losing it all is acceptable.

---

## 12. Practice exercises

### Exercise 1 — The best of nine

You call `run_backtest` for 9 parameter sets (lookback, entry_z, exit_z) on the same 10 days with 2 bp fees and 1 bp slippage, printing `report` for each:

```text
300 2.0 0.5  PnL     -511  fees    830  Sharpe -9.34  maxDD   560  rejects   0  killed False
300 2.5 0.25 PnL     -313  fees    459  Sharpe -6.27  maxDD   476  rejects   0  killed False
300 3.0 0.5  PnL     -171  fees    226  Sharpe -5.15  maxDD   237  rejects   0  killed False
600 2.0 0.5  PnL      -13  fees    519  Sharpe -0.25  maxDD   250  rejects   0  killed False
600 2.5 0.25 PnL      182  fees    297  Sharpe  3.85  maxDD   173  rejects   0  killed False
600 3.0 0.5  PnL       70  fees    138  Sharpe  2.04  maxDD   135  rejects   0  killed False
1440 2.0 0.5 PnL      284  fees    256  Sharpe  6.10  maxDD   136  rejects   0  killed False
1440 2.5 0.25 PnL      314  fees    120  Sharpe  8.46  maxDD    94  rejects   0  killed False
1440 3.0 0.5 PnL        0  fees     29  Sharpe  0.01  maxDD    96  rejects   0  killed False
```

Can you report "Sharpe 8.46" for the best row?

**Answer:** No. It is the maximum of 9 noisy estimates on the same data, so it is biased upwards (**selection bias**, topic 35). Report the number of trials, choose parameters on one period and evaluate on a later, untouched one (**walk-forward**), and expect a much lower out-of-sample Sharpe. Notice too that the best rows trade least (lowest fees): costs drive the ranking.

### Exercise 2 — Where did the money go?

With no costs PnL is 765. With 2 bp fees and 1 bp slippage, fees are 519 and PnL is −13. Estimate traded notional and slippage cost, and check the numbers add up.

**Answer:** Fees are 2 bp of notional, so notional ≈ 519 / 0.0002 ≈ **$2.6 million** in 10 days (130 times the $20,000 capital). Slippage at 1 bp is ≈ **$260**. Check: 765 − 519 − 260 ≈ −14, matching −13 within rounding. Turnover, not the fee rate alone, kills the strategy.

### Exercise 3 — Filling on the signal bar

A teammate makes the broker fill at the close of the bar that produced the signal. Why is that wrong, and does it always flatter the result?

**Answer:** The z-score was computed from that close, so an order sent afterwards cannot trade at it; it is **look-ahead**. It does not always flatter: on this data a same-bar version happened to give PnL −57 versus −13 for next-bar fills (we ran it). The sign is not the point; the number is one you could never have traded.

### Exercise 4 — One leg rejected

Risk accepts the `BBB` order but rejects the `AAA` order. What do you hold, and what does section 6's code miss?

**Answer:** An **unhedged** `BBB` position: directional risk, the opposite of a pairs trade. `on_reject` rolls back the `AAA` belief so the strategy retries next bar, but nothing unwinds the filled leg. Fixes: check **both legs together** before sending either, or reduce the other leg when one is rejected, and alert when legs stay unbalanced for N minutes. This is **leg risk**.

### Exercise 5 — The strategy that never exits

Someone sets `exit_z=0.0` to "hold until fully reverted", and the backtest holds one trade for days. Why?

**Answer:** The exit test is `abs(z) < self.exit_z`, and an absolute value is never below 0, so the strategy never goes flat. Use a small positive band (0.25 or 0.5) or a sign-change test, and add a unit test with a hand-made spread that must produce an exit.

### Exercise 6 — Is Sharpe 3.85 meaningful on 10 days?

The `600 2.5 0.25` row has Sharpe 3.85 on 14,400 one-minute returns. Roughly how uncertain is it?

**Answer:** For small per-period Sharpe ratios, the standard error of the annualised Sharpe is about `sqrt(periods_per_year / N)` = `sqrt(525,600 / 14,400)` ≈ **6**. So 3.85 is under one standard error from zero, and even 8.46 is only about 1.4. Ten days cannot separate skill from luck.

---

## 13. Summary

- Project: an **event-driven backtester** whose strategy, risk and portfolio code runs unchanged in a **paper trader** on ECS.
- Build in **milestones** M0–M6, each with a definition of done; crude end to end before polish.
- Core: immutable events, a **deterministic** single-threaded bus, signed quantities, client ids.
- Data: **hive-partitioned Parquet** in S3, queried with DuckDB, gaps logged.
- Honest backtests: **next-bar fills**, fees and slippage; here 3 bp per side turned Sharpe 14.66 into a loss.
- **Risk** is the only path to the broker; the kill switch still allows **reduce-only** orders.
- One code path (`build_system`), with a CI test proving identical results.
- Paper trade on a **testnet or paper account** (check venue docs) and measure divergence daily.

### Key terms

| Term | Plain meaning |
|---|---|
| Event-driven backtest | Replaying events one by one through the live code |
| Look-ahead bias | Using information not available at decision time |
| Next-bar fill | Filling at a price after the signal's bar |
| Hedge ratio | Units of one asset that offset one unit of the other |
| Leg risk | Holding one side of a pair without the other |
| Paper trading | Trading a simulated account, no real money |
| Walk-forward test | Fit on the past, test on the following period |
| Selection bias | The best of many trials looks better than it is |

### Further reading

- Ernest Chan, *Algorithmic Trading* — mean reversion and pairs trading.
- QuantStart's articles on event-driven backtesting in Python.
- Marcos López de Prado, *Advances in Financial Machine Learning* — backtest overfitting.

This is the last topic of the course. Next: pick this project or topic 39's, ship M0–M3 in two weeks, and write the README before the code grows.
