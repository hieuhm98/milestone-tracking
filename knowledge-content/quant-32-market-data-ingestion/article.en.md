# Market Data Ingestion

## 1. Why this matters for a quant developer

Every strategy, backtest and risk number starts with market data, and bad data rarely crashes anything. A missed order-book update leaves a price level that no longer exists; a clock 3 ms slow makes fills look faster than they were. Each mistake quietly poisons everything built on top.

Ingestion is mostly a quant developer's job: connecting to feeds, keeping books in sync, stamping times, normalising formats and storing it all without losing a message. Every example here runs offline against a simulated feed.

> **Not investment advice.** This is data engineering on simulated data. Nothing here tells you what to trade.

## 2. The data types: from bars to every order

Market data comes at very different levels of detail:

| Type | One record is… | Typical use |
|---|---|---|
| **OHLCV bars** | open, high, low, close, volume per interval | daily/minute research, charts |
| **Trades** (time & sales) | one execution: time, price, size, aggressor side | volume, VWAP, trade-flow signals |
| **Quotes / L1 / top of book** | best bid and ask with sizes | spreads, mid-price, fill simulation |
| **L2 / market by price (MBP)** | aggregated size at each price level | depth, book imbalance, market impact |
| **L3 / market by order (MBO)** | every order added, modified, cancelled, executed | queue position, microstructure research |

**Tick-by-tick** data means every event as it happened, not sampled into bars. Bars are a lossy summary: you can always build bars from ticks (section 8), but never the reverse. That is why serious shops store the most detailed data they can afford and derive everything else. Equity venues publish L3-style feeds (for example Nasdaq TotalView-ITCH); many crypto venues publish L2 depth plus a separate trade stream.

## 3. Order books: snapshots vs incremental updates

A venue can send you the book in two ways:

- **Snapshot**: the full book (or its top N levels) at one moment. Simple to use, but heavy, so it is sent rarely or on request.
- **Incremental updates (deltas)**: only what changed — "bid 100.0 is now 2.5", "ask 100.3 is now 0" (level removed). Small and fast, but they only make sense if you apply *every* one, in order, to a correct starting book.

So a live book is always *snapshot + every delta since*. Most delta feeds send the new **absolute quantity** at a price level, not a "+0.3" change. That matters: applying the same absolute update twice is harmless, while applying a relative change twice corrupts the book. A quantity of 0 means "delete this level". You must always know *which* snapshot your deltas start from — the job of the sequence number.

## 4. Sequence numbers, gaps and resync

Each message from a sequenced feed carries an increasing **sequence number** (or update ID). It turns "did I miss anything?" from a guess into a check: if the last message you applied was 1020 and the next one starts at 1022, update 1021 is gone and your book is wrong from now on.

Binance's spot diff-depth stream is a well-documented example (as described in its spot API docs, checked December 2026). Each event carries `U` (first update ID in the event) and `u` (final update ID). The documented procedure for a local book is roughly:

1. Open the stream `<symbol>@depth` and **buffer** events; note `U` of the first one.
2. Fetch a REST snapshot (`/api/v3/depth?limit=5000`). If its `lastUpdateId` is lower than that first `U`, fetch again.
3. Drop buffered events with `u` ≤ `lastUpdateId` — the snapshot already includes them.
4. Apply the rest in order. Ignore an event with `u` lower than your book's update ID. If an event's `U` is greater than your book's update ID + 1, **you missed something: throw the book away and restart from step 2**.
5. After each event, set your book's update ID to its `u`. A quantity of 0 removes the level.

Exchange feeds over UDP multicast, such as CME's MDP 3.0, work the same way: sequenced packets, sent on two identical lines (A and B) so a packet lost on one can be taken from the other, plus a snapshot channel for recovery. The rule is always: **detect the gap, never paper over it, rebuild from a known-good state.**

## 5. Building a local order book in code

The script below simulates a venue that emits Binance-style diff events, then builds a local book from a snapshot. It deletes one event on purpose to show gap detection and resync. Prices are floats here to keep it short; section 7 shows why production code uses integer ticks.

```python
import numpy as np

rng = np.random.default_rng(42)

# a fake venue: a true book that emits diff events with U/u ids
class FakeVenue:
    def __init__(self):
        self.bids = {100.0 - 0.1 * i: 1.0 for i in range(1, 6)}
        self.asks = {100.0 + 0.1 * i: 1.0 for i in range(1, 6)}
        self.update_id = 1000

    def step(self):
        n = int(rng.integers(1, 4))
        U = self.update_id + 1
        b, a = [], []
        for _ in range(n):
            side, out = (self.bids, b) if rng.random() < 0.5 else (self.asks, a)
            px = round(float(rng.choice(list(side))), 1)
            qty = 0.0 if rng.random() < 0.2 else round(float(rng.uniform(0.1, 3)), 2)
            if qty == 0.0 and len(side) > 2:
                del side[px]
            else:
                side[px] = qty or 0.5
            out.append((px, side.get(px, 0.0)))
            self.update_id += 1
        return {"U": U, "u": self.update_id, "b": b, "a": a}

    def snapshot(self):
        return {"lastUpdateId": self.update_id,
                "bids": dict(self.bids), "asks": dict(self.asks)}

# the client: a local book from snapshot + diffs
class GapError(Exception):
    pass

class LocalBook:
    def __init__(self, snap):
        self.bids, self.asks = dict(snap["bids"]), dict(snap["asks"])
        self.last_id = snap["lastUpdateId"]

    def apply(self, ev):
        if ev["u"] <= self.last_id:
            return "stale"                       # already in the snapshot
        if ev["U"] > self.last_id + 1:
            raise GapError(f"expected {self.last_id + 1}, got U={ev['U']}")
        for side, levels in ((self.bids, ev["b"]), (self.asks, ev["a"])):
            for px, qty in levels:
                if qty == 0.0:
                    side.pop(px, None)          # qty 0 removes the level
                else:
                    side[px] = qty
        self.last_id = ev["u"]
        return "applied"

venue = FakeVenue()
buffer = [venue.step() for _ in range(3)]   # events arrive before the snapshot
snap = venue.snapshot()
buffer += [venue.step() for _ in range(5)]

book = LocalBook(snap)
print("snapshot id:", snap["lastUpdateId"])
print("buffered:", [r for r in (book.apply(e) for e in buffer)])

events = [venue.step() for _ in range(6)]
del events[2]                                # simulate a lost message
resyncs = 0
for ev in events:
    try:
        book.apply(ev)
    except GapError as e:
        print("gap detected:", e)
        book, resyncs = LocalBook(venue.snapshot()), resyncs + 1
print("resyncs:", resyncs)
print("book matches venue:", book.bids == venue.bids and book.asks == venue.asks)
```

```text
snapshot id: 1004
buffered: ['stale', 'stale', 'stale', 'applied', 'applied', 'applied', 'applied', 'applied']
gap detected: expected 1021, got U=1022
resyncs: 1
book matches venue: True
```

Events sent *before* the snapshot are skipped as stale; the book applies five, spots the hole at 1021, resyncs and then matches the venue. In a real client, "resync" means repeating the whole buffer-and-snapshot procedure.

> **Try it yourself:** comment out the `raise GapError(...)` line so gaps are silently ignored, and rerun. The last line will usually print `False`. The book is now wrong, and nothing in the stream itself will ever tell you.

## 6. Timestamps: exchange time vs receive time

A good record carries at least two times:

- **Exchange (event) time**: when the venue's matching engine did it. Binance spot sends milliseconds by default, or microseconds if you ask for `timeUnit=MICROSECOND`.
- **Receive time**: when *your* process got it, stamped by your clock as early as possible.

Their difference is feed latency plus **your clock's error**, and only a good clock separates the two. The simulation gives each message a network delay (median about 2 ms) and measures latency with a correct clock and a clock 3 ms slow:

```python
import numpy as np
import pandas as pd

rng = np.random.default_rng(42)
n = 10_000
exch_us = np.cumsum(rng.exponential(5_000, n)).astype(np.int64)   # exchange time, µs
net_us = rng.lognormal(mean=np.log(2_000), sigma=0.5, size=n)     # true one-way delay

def receive_times(offset_us):
    """Local clock = true time + offset (a wrong clock)."""
    return (exch_us + net_us + offset_us).astype(np.int64)

for name, offset in [("synced", 0), ("clock 3 ms slow", -3_000)]:
    lat_ms = (receive_times(offset) - exch_us) / 1_000
    s = pd.Series(lat_ms)
    print(f"{name:16s} p50={s.median():6.2f} ms  p99={s.quantile(.99):6.2f} ms  "
          f"negative={(s < 0).mean():.1%}")
```

```text
synced           p50=  2.01 ms  p99=  6.41 ms  negative=0.0%
clock 3 ms slow  p50= -0.99 ms  p99=  3.41 ms  negative=78.2%
```

With the slow clock, 78% of messages appear to arrive *before* they were sent — an easy tell. A clock 3 ms *fast* is worse: everything just looks slower, and nothing looks impossible.

That is why clock synchronisation is part of the data pipeline:

- **NTP** over the internet typically gets you to milliseconds.
- **PTP** (Precision Time Protocol, IEEE 1588) with hardware timestamping gets to microseconds or better.
- **Regulation:** in the EU, MiFID II RTS 25 requires high-frequency trading firms to keep business clocks within 100 µs of UTC, with timestamps at 1 µs granularity.
- **AWS:** the Amazon Time Sync Service is available on every EC2 instance at `169.254.169.123`. AWS says supported instances get microsecond-level accuracy, with a PTP hardware clock option (status as of December 2026; check the EC2 docs for which instance types qualify).

> **Common misconception:** "The exchange timestamp is enough, so my clock doesn't matter." You still need receive time to measure latency, to replay data in the order your strategy *actually* saw it, and to find out when your feed was lagging. Backtests that use only exchange time assume you saw every update the instant it happened.

## 7. Normalising across venues

Venues spell the same ideas differently. Binance calls Bitcoin against Tether `BTCUSDT`, Coinbase lists `BTC-USD`, and BitMEX's Bitcoin perpetual is `XBTUSD`. These are three *different instruments*: USDT is not USD, and a perpetual is not spot. Normalisation maps each venue's message into **one internal schema**, using a reference-data table you control. It must not merge things that only look alike.

```python
from dataclasses import dataclass
from datetime import datetime
from decimal import Decimal

@dataclass(frozen=True)
class Trade:
    venue: str
    instrument: str      # our own canonical id
    ts_exch_ns: int      # exchange time, ns since epoch (UTC)
    ts_recv_ns: int      # our receive time
    price_ticks: int     # price as an integer number of ticks
    qty: Decimal
    taker_side: str      # "buy" or "sell": who crossed the spread
    trade_id: str

# reference data: venue symbol -> (canonical id, tick size)
REF = {
    ("binance", "BTCUSDT"): ("BTC/USDT:spot", Decimal("0.01")),
    ("coinbase", "BTC-USD"): ("BTC/USD:spot", Decimal("0.01")),
}

def to_ticks(px: str, tick: Decimal) -> int:
    q = Decimal(px) / tick
    if q != q.to_integral_value():
        raise ValueError(f"{px} is not on the {tick} grid")
    return int(q)

def from_binance(m, recv_ns):
    inst, tick = REF[("binance", m["s"])]
    return Trade("binance", inst, m["T"] * 1_000_000, recv_ns,
                 to_ticks(m["p"], tick), Decimal(m["q"]),
                 "sell" if m["m"] else "buy",   # m = buyer is maker
                 str(m["t"]))

def from_coinbase(m, recv_ns):
    inst, tick = REF[("coinbase", m["product_id"])]
    ts = datetime.fromisoformat(m["time"].replace("Z", "+00:00"))
    ts_ns = int(ts.timestamp()) * 1_000_000_000 + ts.microsecond * 1_000
    return Trade("coinbase", inst, ts_ns, recv_ns,
                 to_ticks(m["price"], tick), Decimal(m["size"]),
                 "buy" if m["side"] == "sell" else "sell",  # side = maker side
                 str(m["trade_id"]))

b = {"e": "trade", "s": "BTCUSDT", "t": 12345, "p": "97000.10",
     "q": "0.00500", "T": 1764932400123, "m": True}
c = {"type": "match", "product_id": "BTC-USD", "trade_id": 678,
     "price": "97010.25", "size": "0.01", "side": "sell",
     "time": "2025-12-05T11:00:00.123456Z"}
for t in (from_binance(b, 0), from_coinbase(c, 0)):
    print(t.instrument, t.ts_exch_ns, t.price_ticks, t.qty, t.taker_side)
print(0.1 + 0.2 == 0.3, Decimal("0.1") + Decimal("0.2") == Decimal("0.3"))
```

```text
BTC/USDT:spot 1764932400123000000 9700010 0.00500 sell
BTC/USD:spot 1764932400123456000 9701025 0.01 buy
False True
```

The decisions worth copying:

- **Canonical instrument IDs** come from your own reference data (base, quote, product type), not from venue symbols.
- **Prices as integer ticks** or `Decimal`, never binary floats: `0.1 + 0.2 == 0.3` is `False` in floating point. Checking that a price sits on the tick grid also catches bad parsing.
- **One time unit**: nanoseconds since the epoch in UTC, as integers. Binance sends milliseconds; Coinbase sends ISO strings with microseconds.
- **One side convention.** Binance's `m` flag says whether the buyer was the maker. Coinbase's match `side` is the *maker's* side, per its docs. Store the **taker (aggressor) side** explicitly, and test each mapping, because a flipped sign silently inverts every trade-flow signal.
- **Keep the raw message** (or at least venue IDs and sequence numbers), so you can re-parse after a bug fix.

## 8. From trades to OHLCV bars

Once trades are clean, bars are a `resample` away. The demo creates ten minutes of trades with one completely quiet minute:

```python
import numpy as np
import pandas as pd

rng = np.random.default_rng(42)
n = 2_000
ts = pd.Timestamp("2025-12-05", tz="UTC") + pd.to_timedelta(
    np.sort(rng.uniform(0, 600, n)), unit="s")          # 10 minutes of trades
ts = ts[(ts.minute != 4)]                                 # a quiet minute: no trades
px = 97_000 + np.cumsum(rng.normal(0, 2, len(ts)))
qty = rng.exponential(0.05, len(ts))
trades = pd.DataFrame({"price": px, "qty": qty}, index=ts)

bars = trades["price"].resample("1min").ohlc()
bars["volume"] = trades["qty"].resample("1min").sum()
bars["vwap"] = (trades["price"] * trades["qty"]).resample("1min").sum() / bars["volume"]
bars["trades"] = trades["price"].resample("1min").count()
print(bars.round(2).iloc[2:6].to_string())

# an empty bar should carry the last close forward, with zero volume
bars["close"] = bars["close"].ffill()
for c in ("open", "high", "low"):
    bars[c] = bars[c].fillna(bars["close"])
print(bars.loc["2025-12-05 00:04"].round(2).to_dict())
```

```text
                               open      high       low     close  volume      vwap  trades
2025-12-05 00:02:00+00:00  97022.61  97032.87  96983.98  97015.77    8.89  97008.48     192
2025-12-05 00:03:00+00:00  97015.01  97051.81  97010.81  97026.46    8.83  97037.01     189
2025-12-05 00:04:00+00:00       NaN       NaN       NaN       NaN    0.00       NaN       0
2025-12-05 00:05:00+00:00  97028.50  97060.77  97025.04  97043.34    8.52  97044.60     187
{'open': 97026.46, 'high': 97026.46, 'low': 97026.46, 'close': 97026.46, 'volume': 0.0, 'vwap': nan, 'trades': 0.0}
```

Three details matter. **Labels:** pandas labels a bar by its *start* (00:04 covers 00:04:00–00:04:59.999); some vendors label by the end, and mixing the two is a one-bar look-ahead bug. **Empty bars:** carry the last close forward with zero volume, and keep a `trades` count so code can tell "flat" from "empty". **VWAP** needs quantities — another reason to keep trades.

## 9. Buy or collect? Historical vendors vs your own collector

For research you usually need **history**, and you cannot record the past. Your options:

- **Vendors** such as Databento, LSEG Tick History or, for crypto, Tardis.dev and Kaiko sell normalised historical trades, quotes and depth. You get years of history at once; you pay, accept their schema and licence, and trust their capture.
- **Venue downloads.** Some venues publish free bulk files (Binance offers trade and kline archives at `data.binance.vision`), usually without full order-book depth.
- **Collect it yourself.** Free apart from infrastructure, with exactly the fields and timestamps *you* see (including your own receive times). But history starts the day you switch it on, and any outage is a permanent hole.

Most teams buy history for research and run their own collectors for live trading and to check vendor data. Read the licence terms: many feeds forbid redistribution, and equity and futures data often carries per-user fees.

## 10. A WebSocket collector with asyncio

A collector must never lose a message silently. The usual shape is two tasks joined by a queue:

- a **reader** that keeps the connection alive, stamps receive time and puts messages on a queue, reconnecting with backoff when the connection drops;
- a **writer** that takes messages off the queue and flushes them in **batches**, by row count or by age, to Parquet files (or to S3).

The demo replaces the real socket with `FakeFeed`, which fails 30% of handshakes and drops the connection now and then:

```python
import asyncio, random, tempfile, time
from pathlib import Path
import pyarrow as pa
import pyarrow.parquet as pq

random.seed(42)

class Disconnected(Exception):
    pass

class FakeFeed:
    """Stands in for a WebSocket: yields messages, sometimes drops."""
    def __init__(self):
        self.seq = 0

    async def connect(self):
        if random.random() < 0.3:
            raise ConnectionError("handshake failed")
        return self

    async def recv(self):
        await asyncio.sleep(0.0005)
        if random.random() < 0.002:
            raise Disconnected("socket closed")
        self.seq += 1
        return {"seq": self.seq, "price": 97_000 + random.gauss(0, 5),
                "qty": random.expovariate(20), "ts_exch_ns": time.time_ns()}

def backoff(attempt, base=0.01, cap=0.5):
    return random.uniform(0, min(cap, base * 2 ** attempt))   # "full jitter"

async def reader(feed, queue, stats, stop):
    attempt = 0
    while not stop.is_set():
        try:
            ws = await feed.connect()
            attempt = 0
            stats["connects"] += 1
            while not stop.is_set():
                msg = await ws.recv()
                msg["ts_recv_ns"] = time.time_ns()      # stamp on arrival
                await queue.put(msg)
        except (ConnectionError, Disconnected):
            stats["drops"] += 1
            await asyncio.sleep(backoff(attempt))
            attempt += 1

async def writer(queue, out_dir, stats, max_rows=500, max_wait=0.2):
    batch, last_flush = [], time.monotonic()
    while True:
        try:
            batch.append(await asyncio.wait_for(queue.get(), timeout=0.05))
        except asyncio.TimeoutError:
            pass
        full = len(batch) >= max_rows
        old = batch and time.monotonic() - last_flush > max_wait
        if full or old:
            path = out_dir / f"part-{stats['files']:05d}.parquet"
            pq.write_table(pa.Table.from_pylist(batch), path)  # S3 upload would go here
            stats["files"] += 1
            stats["rows"] += len(batch)
            batch, last_flush = [], time.monotonic()

async def main(seconds=3.0):
    out_dir = Path(tempfile.mkdtemp())
    stats = dict(connects=0, drops=0, files=0, rows=0)
    queue, stop = asyncio.Queue(maxsize=10_000), asyncio.Event()
    tasks = [asyncio.create_task(reader(FakeFeed(), queue, stats, stop)),
             asyncio.create_task(writer(queue, out_dir, stats))]
    await asyncio.sleep(seconds)
    stop.set()
    await asyncio.sleep(0.5)                 # let the writer drain
    for t in tasks:
        t.cancel()
    table = pq.read_table(out_dir)
    seqs = table.column("seq").to_pylist()
    print(stats)
    print("rows on disk:", table.num_rows, "| seq strictly increasing:",
          all(b > a for a, b in zip(seqs, seqs[1:])))

asyncio.run(main())
```

One run printed:

```text
{'connects': 8, 'drops': 14, 'files': 13, 'rows': 3567}
rows on disk: 3567 | seq strictly increasing: True
```

Counts vary between runs (the demo uses the wall clock). The design points:

- **Exponential backoff with jitter.** Waiting a random time up to `base·2^attempt` (capped) stops hundreds of clients reconnecting in lockstep after an outage. Reset the counter after a successful connect.
- **Stamp `ts_recv_ns` in the reader**, before any queueing delay.
- **Decouple reading from writing.** Disk or S3 stalls must not block the socket, or the venue will disconnect a slow consumer. The bounded queue (`maxsize`) turns a writer that is too slow into a visible problem instead of unbounded memory growth.
- **Flush by size or age**, so quiet markets still land on disk within a known delay.
- **After a reconnect, assume a gap.** The fake feed keeps its sequence across reconnects; a real one will not. Record a "disconnected from … to …" marker and, for books, run the snapshot resync from section 4.

Real venues add their own rules. For example, Binance's spot WebSocket docs (checked December 2026) say a connection is valid for only 24 hours, the server pings every 20 seconds and disconnects you if no pong arrives within a minute, and clients may send at most 5 messages per second. So your reader must expect scheduled disconnects and must not flood the venue with subscribe messages.

> **Interview angle:** "Design a system to record order-book data from three exchanges." Talk about one process per venue (or per symbol group), sequence checks with snapshot resync, receive-time stamping on a synchronised clock, raw plus normalised storage, batching to Parquet on S3 partitioned by date and symbol, and monitoring of gaps, lag and message rates. Add a second collector in another availability zone.

## 11. Running the collector on AWS

A sensible first deployment:

- **Compute:** a small EC2 instance or ECS/Fargate service per venue, in the region closest to the venue's servers, under a supervisor (systemd or ECS) that restarts it on crash.
- **Clock:** enable chrony with the Amazon Time Sync Service, and alert on clock offset.
- **Storage:** upload only *closed* Parquet files to S3, under keys like `venue=binance/type=depth/date=2026-12-05/symbol=BTCUSDT/part-00042.parquet`, so readers never see half-written ones (topic 33).
- **Redundancy:** two collectors in different availability zones; merge by sequence number as in exercise 3.
- **Monitoring:** message rate, seconds since the last message, gaps, resyncs, queue depth and p99 of `ts_recv − ts_exch` (topic 38).

## 12. Practice exercises

**1.** Your book's update ID is 5000. The next event has `U = 4998, u = 5003`. Apply it, skip it, or resync?

**Answer:** Apply it. `u` (5003) is above 5000, so it contains new updates, and `U` (4998) ≤ 5001 means nothing is missing. It overlaps updates you already have, which is safe because levels carry absolute quantities. Afterwards the book's ID is 5003.

**2.** A teammate computes feed latency as `ts_recv − ts_exch` and reports a median of −0.8 ms. What do you check first?

**Answer:** The local clock. Negative latency is impossible, so the receive clock is behind (or the units are mixed, e.g. ms vs µs). Check chrony/PTP status and the offset, and confirm both timestamps use the same unit and epoch.

**3.** You receive the same sequenced feed on lines A and B. Line A missed 3 and line B missed 4. Merge them so each sequence number appears once, in order.

```python
def arbitrate(feed_a, feed_b):
    """Merge two copies of one sequenced feed; keep each seq once, in order."""
    out, next_seq, pending = [], None, {}
    for msg in sorted(feed_a + feed_b, key=lambda m: m["t_recv"]):
        s = msg["seq"]
        if next_seq is None:
            next_seq = s
        if s < next_seq or s in pending:
            continue                          # duplicate from the slower line
        pending[s] = msg
        while next_seq in pending:
            out.append(pending.pop(next_seq))
            next_seq += 1
    return out, sorted(pending)               # leftovers = a real gap

a = [{"seq": s, "t_recv": s * 10} for s in (1, 2, 4, 5)]          # A lost 3
b = [{"seq": s, "t_recv": s * 10 + 3} for s in (1, 2, 3, 5)]      # B lost 4
merged, gap = arbitrate(a, b)
print([m["seq"] for m in merged], "unresolved:", gap)
```

```text
[1, 2, 3, 4, 5] unresolved: []
```

**Answer:** Take each sequence number from whichever line delivers it first, drop later duplicates, and release messages only in sequence order. Here every gap was covered by the other line. Anything still in `pending` at the end is a real gap that needs a snapshot or replay.

**4.** Why is this price-level code a bug waiting to happen?

```python
px = 0.0
for _ in range(10):
    px += 0.1                 # ten tick moves of 0.1
print(px, px == 1.0, round(px / 0.1))
```

```text
0.9999999999999999 False 10
```

**Answer:** Binary floats cannot represent 0.1 exactly, so ten 0.1 steps give `0.9999999999999999`. Used as a dictionary key for a price level, that creates a "new" level next to 1.0. Store prices as integer ticks (`round(px / tick)` at the boundary) or as `Decimal` parsed from the original string.

**5.** All 300 of your collector instances reconnect immediately after a venue outage and then retry every second. What goes wrong, and what is the fix?

**Answer:** A thundering herd: synchronised retries hit the venue's connection limits (Binance documents 300 connections per 5 minutes per IP, as of December 2026), get you rate-limited or banned, and delay recovery. Use exponential backoff with random jitter and a cap, and reset it after a successful connect.

**6.** Your writer uploads every message to S3 as its own object. Name two problems and a better design.

**Answer:** S3 charges per request and adds tens of milliseconds per write, so throughput collapses and costs explode; millions of tiny objects are also slow to query. Batch in memory, write a Parquet file per N rows or T seconds, and upload closed files.

**7.** A vendor's one-minute bars are labelled at the *end* of each minute; yours are labelled at the *start*. You join them on timestamp. What happens?

**Answer:** Every bar is matched with the bar one minute apart, so one dataset effectively sees the other's future. Convert both to one convention (and document it) before joining.

## 13. Summary

- Data comes as **bars, trades, quotes, L2 (by price) and L3 (by order)**; keep the most detailed data you can and derive the rest.
- A live **order book is snapshot + every delta**; deltas usually carry absolute quantities, and 0 deletes a level.
- **Sequence numbers** make gaps detectable: on a gap, discard the book and **resync from a snapshot**.
- Store **exchange time and receive time**; negative latency means a bad clock. Synchronise with NTP/PTP (MiFID II RTS 25: 100 µs for HFT).
- **Normalise** into one schema with canonical instrument IDs, integer-tick prices, one time unit and an explicit **aggressor side**.
- Build **bars from trades** carefully: label convention, empty bars, VWAP.
- **Buy history, collect the present**, and read licences.
- A collector is **reader → bounded queue → batched writer**, with jittered backoff, gap markers after reconnects, closed Parquet files on S3, redundancy and monitoring.

### Key terms

| Term | Plain meaning |
|---|---|
| Tick-by-tick data | Every market event as it happened, not sampled into bars |
| L2 / market by price | Total size at each price level |
| L3 / market by order | Every individual order event |
| Snapshot | The full book at one moment |
| Incremental update (delta) | Only the levels that changed since the previous message |
| Sequence number | An increasing ID that lets you detect missing messages |
| Resync | Throwing away the book and rebuilding it from a fresh snapshot |
| Receive timestamp | When your system got the message, by your clock |
| PTP | Precision Time Protocol, for sub-microsecond clock sync |
| Aggressor (taker) side | The side of the order that crossed the spread |
| Exponential backoff with jitter | Randomised, growing waits between reconnect attempts |

### Further reading

- Binance, "WebSocket Streams" and "How to manage a local order book correctly", in the public `binance-spot-api-docs` repository on GitHub.
- Commission Delegated Regulation (EU) 2017/574 (MiFID II RTS 25) on clock synchronisation.
- AWS, "Precision clock and time synchronization on your EC2 instance" (EC2 User Guide).
- Marc Brooker, "Exponential Backoff And Jitter", AWS Architecture Blog (2015).

Next: topic 33 decides where all this data lives — Parquet on S3, Arrow, DuckDB, ClickHouse, TimescaleDB and kdb+.
