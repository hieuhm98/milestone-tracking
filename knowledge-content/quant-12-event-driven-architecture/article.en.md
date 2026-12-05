# Event-Driven Architecture for Trading Systems

## 1. Why this matters for a quant developer

A team backtests a strategy in a notebook that loops over a DataFrame. For production, another engineer rewrites it as a service reacting to WebSocket messages. Three weeks later live PnL is far below the backtest: the two code bases disagree on when a signal fires, what happens while an order is in flight, and how partial fills count.

The same week, the gateway reconnects after a network blip, the venue replays the last few fills, and the position service counts them twice.

Both incidents have one cure: build the system around **events**. Every input becomes an event, one loop processes events in a defined order, and the same strategy code runs on recorded events in a backtest and on live events in production. This topic covers each piece and ends with a sketch of a full system.

---

## 2. Events: the vocabulary of a trading system

An **event** is an immutable record that something happened at a point in time. The four core types:

| Event | Produced by | Consumed by | Example fields |
|---|---|---|---|
| **Market data** (quote, trade, book update) | Feed handler | Strategy, risk, PnL | symbol, bid, ask, exchange time |
| **Signal** | Strategy | Portfolio / risk | symbol, direction, strength |
| **Order** (new, cancel, replace) | Risk / order manager | Gateway or simulator | client order id, side, qty, price |
| **Fill** (execution report) | Gateway or simulator | Portfolio, risk, PnL | exec id, qty, price, fees |

Supporting types: order acks and rejects, timers and control events ("halt trading").

Two rules make events useful:

- **Immutable.** A handler never edits an event; it publishes a new one. A correction to a fill is a new event.
- **Stamped with event time.** Carry the time the thing happened (exchange time, or the time it reached the edge of your system): **event time**. The wall-clock time when your code handles it is **processing time**. Strategy logic must use event time, or a replay will make different decisions.

> **Common misconception:** "A signal is the same as an order." A signal is an opinion ("ETH looks cheap"); an order has passed sizing and risk checks. Keeping them apart lets you change risk rules without touching alpha code.

---

## 3. The event loop

An **event loop** takes the next event from a queue, hands it to every handler subscribed to its type, and repeats. Handlers may publish new events into the same queue. Below is a complete toy system: a strategy, a pre-trade risk check, a simulated exchange and a portfolio, wired through one loop. The queue is a heap ordered by `(timestamp, sequence number)`, so events run in time order and ties break in publish order.

```python
import hashlib
import heapq
from dataclasses import dataclass, field

import numpy as np


@dataclass(frozen=True, order=True)
class Event:
    ts: int                                   # event time in microseconds, NOT wall-clock
    seq: int                                  # tie-breaker: global publish order
    kind: str = field(compare=False)          # "quote", "order", "fill"
    data: dict = field(compare=False, default_factory=dict)


class Engine:
    """Single-threaded loop: events handled strictly in (ts, seq) order."""

    def __init__(self):
        self.queue, self.seq, self.handlers, self.log = [], 0, {}, []

    def subscribe(self, kind, handler):
        self.handlers.setdefault(kind, []).append(handler)

    def publish(self, ts, kind, **data):
        self.seq += 1
        heapq.heappush(self.queue, Event(ts, self.seq, kind, data))

    def run(self):
        while self.queue:
            ev = heapq.heappop(self.queue)
            self.log.append(ev)

            for handler in self.handlers.get(ev.kind, []):
                handler(ev)


class Strategy:
    """Buy when the mid is 1.5+ ticks below its 5-quote average, sell when 1.5+ above."""

    def __init__(self, engine, risk):
        self.risk, self.mids = risk, []
        engine.subscribe("quote", self.on_quote)

    def on_quote(self, ev):
        mid = (ev.data["bid"] + ev.data["ask"]) / 2
        self.mids = (self.mids + [mid])[-5:]
        avg = sum(self.mids) / len(self.mids)

        if mid <= avg - 1.5:
            self.risk.submit(ev.ts, side=+1, px=ev.data["ask"])
        elif mid >= avg + 1.5:
            self.risk.submit(ev.ts, side=-1, px=ev.data["bid"])


class Risk:
    """Pre-trade check: the position must stay within [-2, +2]."""

    def __init__(self, engine, portfolio):
        self.engine, self.portfolio = engine, portfolio

    def submit(self, ts, side, px):
        if abs(self.portfolio.position + side) > 2:
            return

        self.engine.publish(ts, "order", side=side, px=px)


class SimExchange:
    """Fills every order 50 us later at its limit price."""

    def __init__(self, engine):
        self.engine = engine
        engine.subscribe("order", self.on_order)

    def on_order(self, ev):
        self.engine.publish(ev.ts + 50, "fill", side=ev.data["side"], px=ev.data["px"])


class Portfolio:
    def __init__(self, engine):
        self.position, self.cash = 0, 0
        engine.subscribe("fill", self.on_fill)

    def on_fill(self, ev):
        self.position += ev.data["side"]
        self.cash -= ev.data["side"] * ev.data["px"]


def build(with_exchange=True):
    engine = Engine()
    portfolio = Portfolio(engine)
    Strategy(engine, Risk(engine, portfolio))

    if with_exchange:
        SimExchange(engine)

    return engine, portfolio


def make_quotes(n=40):
    steps = np.random.default_rng(42).choice([-2, -1, 0, 1, 2], size=n)

    return [(1_000 * i, int(m) - 1, int(m) + 1) for i, m in enumerate(64_000 + np.cumsum(steps))]


def state_hash(engine, portfolio):
    text = repr([(e.ts, e.kind, sorted(e.data.items())) for e in engine.log])

    return hashlib.sha256((text + repr((portfolio.position, portfolio.cash))).encode()).hexdigest()[:16]
```

Run it on 40 synthetic quotes:

```python
engine, portfolio = build()

for ts, bid, ask in make_quotes():
    engine.publish(ts, "quote", bid=bid, ask=ask)

engine.run()
trades = [ev for ev in engine.log if ev.kind != "quote"]

for ev in trades[:4]:
    print(f"t={ev.ts:>6} us  {ev.kind:5s} side={ev.data['side']:+d} px={ev.data['px']}")

print("events:", len(engine.log), " orders+fills:", len(trades))
print("position:", portfolio.position, " cash:", portfolio.cash, " hash:", state_hash(engine, portfolio))
```

Output (deterministic, so you will see the same numbers):

```text
t=  5000 us  order side=-1 px=64001
t=  5050 us  fill  side=-1 px=64001
t=  9000 us  order side=+1 px=63999
t=  9050 us  fill  side=+1 px=63999
events: 58  orders+fills: 18
position: -1  cash: 64002  hash: b48a4b801101fed1
```

Things to notice:

- **Components talk through events.** The exchange publishes `fill` without knowing the portfolio exists. The one direct call, `Strategy` to `Risk`, is deliberate: risk must approve before an order exists.
- **Time is data.** The exchange "waits" 50 µs by publishing at `ts + 50`. Nothing sleeps, so a day replays in milliseconds.
- **Ties are defined.** The quote at t=5000 runs before the order it triggers, which gets a higher sequence number.

---

## 4. Message bus and pub-sub

The `subscribe`/`publish` pair is a tiny **message bus**. In **publish-subscribe** (pub-sub), producers send events to a **topic** (here, the event kind) and the bus delivers them to every subscriber. Producers and consumers do not know about each other.

What you gain:

- **Free consumers and fan-out.** A recorder subscribes to `fill` and `quote` without touching the gateway or feed.
- **Swappable producers.** The portfolio does not care whether a `fill` came from a simulator or a FIX ExecutionReport (topic 11).

What you pay: control flow is harder to follow, because "who handles this?" is decided at run time. A handler that throws can break the loop for everyone. And ordering is only as strong as the bus promises: inside one process you get a total order; across machines, usually order **per topic or per key** at best.

Buses range from in-process ring buffers (nanoseconds, topic 9) through shared memory between processes (Aeron IPC, Chronicle Queue) to the network (Aeron over UDP, multicast, Kafka, NATS), from microseconds to milliseconds.

---

## 5. A single-threaded deterministic core

The strongest pattern in low-latency trading is a **single-threaded core**. One thread owns all trading state (books, positions, open orders, limits) and processes events one at a time. Other threads only do I/O: they decode packets and push events in through queues, or take orders out and send them.

Why one thread:

- **No locks on the hot path.** One owner means no data races and no contention (topic 9).
- **Determinism.** The same input events in the same order give exactly the same outputs, so every bug becomes a reproducible test case.
- **Fast enough.** Martin Fowler's 2011 article on the LMAX architecture reports its single-threaded business logic processor at about 6 million orders per second.

Determinism is easy to lose. The usual leaks:

| Leak | Fix |
|---|---|
| Reading the wall clock (`time.time()`, `datetime.now()`) in logic | Use the event timestamp, or a clock the loop advances |
| Unseeded randomness | Seed from configuration and log the seed |
| Iteration order of hash-based containers | Sort, or use insertion-ordered containers |
| Threads racing to publish into the core | Sequence every input at the edge |
| Calling a database or REST API during handling | Turn the response into a journaled event |

The hash-order leak surprises Python users. String hashing is randomised per process (`PYTHONHASHSEED`), so a `set` of symbols can iterate in a different order in each process:

```python
import os
import subprocess
import sys

code = 'print(list({"BTCUSDT", "ETHUSDT", "SOLUSDT", "XRPUSDT"}))'

for seed in ["1", "2"]:
    env = dict(os.environ, PYTHONHASHSEED=seed)   # each new process normally gets a random seed
    out = subprocess.run([sys.executable, "-c", code], env=env, capture_output=True, text=True)
    print(f"process with seed {seed}:", out.stdout.strip())

print("sorted, any process:", sorted({"BTCUSDT", "ETHUSDT", "SOLUSDT", "XRPUSDT"}))
```

```text
process with seed 1: ['BTCUSDT', 'XRPUSDT', 'ETHUSDT', 'SOLUSDT']
process with seed 2: ['XRPUSDT', 'ETHUSDT', 'SOLUSDT', 'BTCUSDT']
sorted, any process: ['BTCUSDT', 'ETHUSDT', 'SOLUSDT', 'XRPUSDT']
```

A strategy that sends orders while looping over a set can send them in a different order on replay, changing queue position and fills. Sort first.

> **Interview angle:** "Why make a trading engine single-threaded on a 32-core machine?" The logic is small and cache-hot, so one thread is fast; locks and cache-line ping-pong cost more than they save; determinism enables replay. Parallelism goes around the core (feeds, gateways, logging) or across independent cores (one per instrument group).

---

## 6. Event sourcing and replay

**Event sourcing** stores the sequence of events, not just the current state. State (position, cash, open orders) is a function of the event log: replay the events through the same handlers and you rebuild it. The log is the **journal**.

What goes into the journal? Everything that crosses the boundary **into** the deterministic core: market data, order acks and rejects, fills, timer ticks, configuration changes, operator commands. Orders are not needed for replay, because the core regenerates them (you still record them for audit).

The demo runs the system "live" and journals quotes and fills as JSON lines. It then builds a fresh core with the same strategy, risk and portfolio code but **no exchange**, and feeds it the journal. Fills now come from the journal, as they would after a real session. Append this to the file from section 3:

```python
import json

# Live run: SimExchange stands in for the venue. Every event that crosses the
# boundary INTO the core (quotes from the feed, fills from the venue) is journaled.
journal = []
engine, portfolio = build()

for kind in ("quote", "fill"):
    engine.subscribe(kind, lambda ev: journal.append(json.dumps([ev.ts, ev.kind, ev.data])))

for ts, bid, ask in make_quotes():
    engine.publish(ts, "quote", bid=bid, ask=ask)

engine.run()

# Replay: same Strategy, Risk and Portfolio code, NO exchange. Fills come from the journal.
replay, replay_portfolio = build(with_exchange=False)

for line in journal:
    ts, kind, data = json.loads(line)
    replay.publish(ts, kind, **data)

replay.run()
print("journal lines:", len(journal))
print("live  :", state_hash(engine, portfolio), (portfolio.position, portfolio.cash))
print("replay:", state_hash(replay, replay_portfolio), (replay_portfolio.position, replay_portfolio.cash))
```

```text
journal lines: 49
live  : b48a4b801101fed1 (-1, 64002)
replay: b48a4b801101fed1 (-1, 64002)
```

Identical hashes mean the replay made the same decisions in the same order and reached the same state. That buys you:

- **Debugging:** replay up to the event before an incident and step through it.
- **Recovery:** rebuild state after a crash; periodic **snapshots** keep this fast (load the latest, replay only later events).
- **Audit and safe releases:** show the exact inputs behind any order, and diff a new build's outputs on the same journal before deploying.

> **Try it yourself:** In `Strategy.on_quote`, return early when `time.time_ns() // 1000 % 2 == 1` (an odd microsecond). Run the replay a few times. The hashes disagree: the replay sends different orders, even though the final position still matches because the fills come from the journal. Logic that reads the wall clock cannot be replayed.

LMAX popularised this design: input events are journaled and replicated to a standby **before** the business logic sees them, so the standby replays the same journal, stays in the same state and can take over.

---

## 7. Same code for backtest and live

Once the strategy only reacts to events, backtest and live differ only in **where events come from and where orders go**. Put those differences behind small adapters:

| Concern | Backtest adapter | Live adapter |
|---|---|---|
| Market data | Reads historical files, publishes events | Feed handler decodes WebSocket/ITCH, publishes events |
| Clock | Jumps to each event's timestamp | Real time, stamped at the edge |
| Execution | Simulator with a fill model (latency, queue position, fees) | Gateway speaking FIX/REST, turning reports into fills |

Strategy, risk and portfolio are the same classes in both, which removes the biggest source of backtest-live gaps: two implementations of one idea. What remains is model error (optimistic fills, wrong latency), and that you can measure: run the live journal's market data through the simulator and compare simulated fills with real ones.

> **Common misconception:** "Event-driven backtests are just slow vectorised backtests." A vectorised NumPy backtest can be 100 times faster, but it cannot naturally express orders in flight, partial fills or position-dependent limits. Screen ideas vectorised, then validate survivors in the engine that also runs live (topic 34).

---

## 8. Idempotency: surviving duplicates

Messaging systems offer three delivery guarantees:

- **At most once:** may be lost, never duplicated.
- **At least once:** never lost, may be duplicated (redelivery after a reconnect, retry after a timeout).
- **Exactly once:** generally not achievable at the transport level. What you can achieve is **exactly-once effects**: at-least-once delivery plus **idempotent** handlers.

A handler is **idempotent** if applying an event twice has the same effect as applying it once. The usual trick is a unique id per event plus a record of ids already applied. Fills have one: the execution id (FIX tag 17, ExecID, from topic 11).

```python
class Portfolio:
    def __init__(self, idempotent):
        self.position, self.seen, self.idempotent = 0, set(), idempotent

    def on_fill(self, fill):
        if self.idempotent and fill["exec_id"] in self.seen:
            return                                  # already applied: ignore the redelivery

        self.seen.add(fill["exec_id"])
        self.position += fill["side"] * fill["qty"]


fills = [{"exec_id": "E1", "side": +1, "qty": 100}, {"exec_id": "E2", "side": +1, "qty": 50},
         {"exec_id": "E3", "side": -1, "qty": 30}]
delivered = fills[:2] + fills + fills[2:]   # reconnect after E2, venue replays from E1

for idempotent in (False, True):
    portfolio = Portfolio(idempotent)

    for f in delivered:
        portfolio.on_fill(f)

    print(f"idempotent={idempotent!s:5s} position = {portfolio.position}")

print("true position            =", sum(f["side"] * f["qty"] for f in fills))
```

```text
idempotent=False position = 240
idempotent=True  position = 120
true position            = 120
```

Without de-duplication the position is 240 instead of 120, and risk, hedges and PnL are wrong from then on.

The same idea applies on the way out: an order needs a **client order id** that stays the same across retries, so a venue that already has it rejects the duplicate instead of opening a second order. Keep the seen-id set bounded (per trading day or session), rebuild it from the journal after a restart, and tolerate odd ordering, such as a cancel ack arriving before the new-order ack.

---

## 9. Back-pressure: when events arrive faster than you can handle them

Market data is bursty: at the open or after a headline, rates can jump 10 to 100 times. If the core is slower than the feed, its input queue grows, and every event waits behind the backlog.

**Back-pressure** is how a system handles a consumer slower than its producer:

| Policy | What happens | Good for |
|---|---|---|
| **Block** the producer | Producer waits for room | Internal stages you control; never a UDP feed handler, which would lose packets |
| **Drop** | New or oldest events discarded | Telemetry, never fills |
| **Conflate** | Keep only the latest value per key | Quotes and top of book: only the latest matters |
| **Shed / halt** | Stop trading, cancel resting orders | Last resort: no data beats stale data |

The simulation sends quotes for three symbols at an average of 3 per tick into a core that handles 2 per tick, for 2,000 ticks, and reports the largest queue and the 99th-percentile **age** of the quotes the core actually handles:

```python
from collections import OrderedDict, deque

import numpy as np

arrivals = np.random.default_rng(42).poisson(3, size=2_000)   # quotes per tick; the core handles 2


def simulate(policy, cap=50):
    q = OrderedDict() if policy == "conflate" else deque()
    ages, max_len, lost = [], 0, 0

    for t, n in enumerate(arrivals):
        for i in range(n):
            sym = ("BTC", "ETH", "SOL")[i % 3]

            if policy == "conflate":
                lost += sym in q
                q[sym] = t                    # overwrite the stale quote, keep its queue slot
            elif policy == "drop" and len(q) >= cap:
                lost += 1                     # drop the newest arrival
            else:
                q.append(t)

        max_len = max(max_len, len(q))

        for _ in range(min(2, len(q))):
            born = q.popitem(last=False)[1] if policy == "conflate" else q.popleft()
            ages.append(t - born)

    return max_len, np.percentile(ages, 99), lost


for policy in ["unbounded", "drop", "conflate"]:
    max_len, p99_age, lost = simulate(policy)
    print(f"{policy:9s} max queue {max_len:5d}  p99 age {p99_age:4.0f} ticks  dropped/merged {lost}")
```

```text
unbounded max queue  1932  p99 age  645 ticks  dropped/merged 0
drop      max queue    50  p99 age   24 ticks  dropped/merged 1882
conflate  max queue     3  p99 age    1 ticks  dropped/merged 2183
```

The unbounded queue loses nothing, yet the core trades on quotes hundreds of ticks old. Dropping caps the age but discards the freshest data. Conflation keeps one pending quote per symbol: the queue never exceeds 3 and data is about a tick old. Only snapshot-like data can be conflated; fills, acks and trades must arrive in full, and if their queue overflows, stop trading.

> **Interview angle:** "Your strategy falls behind the feed at the open. What do you do?" Measure first: event age at handling time, queue depth, handler time. Then conflate market data per symbol, keep orders and fills on a separate lossless path, make handlers cheaper, shard symbols across cores, and add a kill switch when event age passes a threshold.

---

## 10. Kafka vs in-process queues

**Apache Kafka** is a distributed, replicated, append-only log. Records go to **topics** split into **partitions**; order holds within a partition, and a key (say, account id) keeps one key's events in one partition. Consumers in a **consumer group** share partitions and track **offsets**, so they can re-read from any point within retention. Kafka 4.0 (March 2025) runs only in KRaft mode, without ZooKeeper. Since Kafka 3.0 producers are idempotent by default, and transactions give exactly-once effects for consume-process-produce loops inside Kafka.

| | In-process queue | Kafka |
|---|---|---|
| Latency | Nanoseconds to about a microsecond | Typically milliseconds end to end, higher tails |
| Durability | Gone with the process, unless journaled | Replicated, kept for the retention period |
| Replay | Only from your own journal | Built in: reset the offset |
| Ordering | Total | Per partition |
| Operations | None | A cluster to run and upgrade |

Rules of thumb:

- **Hot path** (feed, strategy, risk, gateway): in-process queues or shared memory, never Kafka. A millisecond outlives many trading opportunities.
- **Fan-out to the rest of the firm** (fills to PnL, positions to dashboards, data to storage, audit): Kafka fits well; durability and replay matter more than microseconds.
- **Fast cross-machine messaging:** Aeron (UDP unicast/multicast) or the venue's own multicast.

> **Common misconception:** "Kafka gives us exactly-once, so handlers need not be idempotent." Kafka's guarantee covers reads and writes to Kafka inside a transaction. Side effects outside it, such as sending an order or updating a database, still happen at least once unless those handlers are idempotent.

---

## 11. Sketching an event-driven trading system

A design you can draw in a system-design interview:

```text
  venue feeds (UDP multicast / WebSocket)
          |
   [feed handlers]  decode, normalise, stamp receive time, sequence
          |  (ring buffer, conflated per symbol)
          v
  +-------------------- deterministic core (1 thread) -------------------+
  |  journal-in --> book builder --> strategy --> risk --> order manager |
  |                     ^                                       |        |
  |                     +------------ fills, acks --------------+        |
  +----------------------------------------------------------------------+
          |  (ring buffer, lossless)                ^
          v                                         | fills, acks (journaled)
   [order gateways]  FIX / REST / OUCH  ------------+
          |
     venues
   side outputs --> [publisher] --> Kafka --> PnL, risk dashboard, storage, audit
```

Walk through it:

1. **Edges are threads; the core is one thread** holding all state. Feed handlers and gateways do I/O and protocols (topics 10, 11).
2. **Every input is sequenced and journaled** for replay, standby replication and audit.
3. **Market data may be conflated; fills and acks must be lossless.**
4. **Risk runs synchronously inside the core.** Hard limits (max position, order size, price collars, order rate) cannot be skipped.
5. **Idempotency at both edges:** client order ids out, exec ids in.
6. **Slow consumers stay off the hot path;** a publisher forwards outputs to Kafka.
7. **Failure plan:** load the latest snapshot, replay the journal, reconcile open orders with each venue, then resume. A watchdog cancels resting orders if the core stops heartbeating.
8. **Scale by sharding:** one core per instrument group, with firm-wide risk on top.

---

## 12. Practice exercises

### Exercise 1 — Count the damage

Fills arrive: E1 buy 100, E2 sell 40. After a reconnect the venue redelivers E1 and E2. What does a naive portfolio show, and what is the truth?

**Answer:** Naive: 100 − 40 + 100 − 40 = 120. True: 100 − 40 = 60. De-duplicate by exec id to get 60.

### Exercise 2 — How stale?

Quotes arrive at exactly 3 per tick, the core handles exactly 2 per tick, and the FIFO queue is unbounded and starts empty. Roughly how old is the quote handled at tick 1,500?

**Answer:** About 500 ticks. By tick t the core has handled about 2t quotes: those that arrived by tick 2t/3. So the current quote is about t/3 = 500 ticks old, and the age keeps growing while the overload lasts.

### Exercise 3 — Find the leaks

A strategy handler (a) stores `datetime.now()` on each signal, (b) sizes orders with an unseeded `random.random()`, (c) loops over `self.symbols`, a Python `set`, to send orders, (d) reads the price from `ev.data["ask"]`. Which break replay?

**Answer:** (a), (b) and (c). Use `ev.ts` instead of the wall clock; seed the generator from configuration and log the seed; iterate `sorted(self.symbols)`. (d) is fine: the event carries the data.

### Exercise 4 — Pick the transport

Choose an in-process queue, Kafka, or Aeron/multicast for: (1) feed handler to strategy in one process, (2) fills to PnL, the warehouse and compliance, (3) quotes between two colocated servers within microseconds.

**Answer:** (1) In-process queue or ring buffer. (2) Kafka: durable, replayable, many consumers, and milliseconds do not matter. (3) Aeron over UDP or multicast; Kafka is too slow.

### Exercise 5 — What goes into the journal?

To replay a live day, which must be journaled: quotes, order acks, fills, orders the core sent, timer ticks, a risk-limit change an operator made at noon?

**Answer:** Everything except the orders the core sent: those are outputs the core regenerates (keep them for audit and to check the replay).

### Exercise 6 — Snapshot frequency

A day has 50 million journaled events over 6.5 hours, and replay runs at 2 million events per second. What is the worst-case restart time with no snapshots? With hourly snapshots?

**Answer:** No snapshots: 50M / 2M = 25 s. Hourly: at most one hour of events, 50M / 6.5 ≈ 7.7M, so about 3.8 s plus loading the snapshot.

---

## 13. Summary

- Event-driven systems turn every input (market data, signals, orders, fills, timers) into an immutable, timestamped event processed by a loop in a defined order.
- Pub-sub decouples producers from consumers, at the cost of harder-to-trace control flow and weaker ordering across machines.
- A single-threaded deterministic core owns all trading state: no locks, reproducible behaviour, enough speed. Guard determinism with event time, seeded randomness, sorted iteration and sequencing at the edge.
- Event sourcing journals every input, so replay rebuilds state exactly; adapters let backtest and live share strategy code.
- Delivery is at least once: make handlers idempotent with exec ids for fills and stable client order ids for orders.
- Handle overload on purpose: conflate quotes, keep fills lossless, halt when data is too old.
- Kafka is a durable, replayable log for firm-wide fan-out, measured in milliseconds; the hot path uses in-process queues or shared memory.

### Key terms

| Term | Meaning |
|---|---|
| Event | Immutable record that something happened at a given time |
| Event time / processing time | When it happened vs when your code handled it |
| Pub-sub | Producers publish to topics; every subscriber receives the event |
| Deterministic core | One thread owning state; same inputs give same outputs |
| Event sourcing / journal | Store the event log; rebuild state by replaying it |
| Idempotent handler | Applying an event twice equals applying it once |
| Back-pressure | Handling a consumer slower than its producer |
| Conflation | Keep only the latest pending value per key |
| Partition / offset (Kafka) | Ordered shard of a topic / a consumer's position in it |

### Further reading

- Martin Fowler, "The LMAX Architecture" (2011).
- Martin Kleppmann, *Designing Data-Intensive Applications*: logs, event sourcing and delivery guarantees.
- Aeron (github.com/real-logic/aeron) and NautilusTrader, an open-source engine that runs the same strategy code in backtest and live.

**Next topic:** Phase 2 begins with probability and distributions (topic 13): the maths for reasoning about returns, fat tails and risk.
