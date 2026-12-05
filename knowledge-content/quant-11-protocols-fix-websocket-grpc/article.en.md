# Trading Protocols: FIX, WebSocket, gRPC and Binary Feeds

## 1. Why this matters for a quant developer

A small multi-asset desk runs one strategy that already speaks five protocols: **FIX** to an equities broker for orders and fills, Nasdaq's binary **ITCH** feed for the order book, **WebSocket** JSON streams from a crypto exchange, **REST** calls to that exchange for orders, and **gRPC** between its own services (strategy → risk → order router).

At 3 a.m. the broker's FIX session drops. On reconnect the logs say `MsgSeqNum too low` and the logon is refused. Nobody knows what a sequence reset is, and orders sit in limbo until morning.

Protocols are where trading systems touch the outside world, and most incidents happen at those edges. This topic teaches you to build and read these messages, handle their session rules (logon, heartbeats, sequence numbers, resends), and pick the right protocol for each job.

---

## 2. The protocol map

| Protocol | Transport | Encoding | Typical use |
|---|---|---|---|
| **FIX** (tag=value) | TCP | Text: `tag=value` fields separated by byte 0x01 | Orders and fills with brokers and many exchanges; drop copies |
| **ITCH** / **OUCH** (Nasdaq) | UDP multicast (MoldUDP64) / TCP (SoupBinTCP) | Fixed-layout binary | ITCH: full order-by-order market data. OUCH: order entry |
| **SBE** (Simple Binary Encoding) | Any (often UDP for data, TCP for orders) | Fixed-layout binary from an XML schema | CME market data (MDP 3.0) and order entry (iLink 3), others |
| **WebSocket** | TCP (+TLS), HTTP upgrade | Usually JSON text, sometimes binary | Crypto market data and private account streams |
| **REST** (HTTPS) | TCP + TLS | JSON | Crypto order entry, account queries, snapshots |
| **gRPC** | HTTP/2 over TCP | Protocol Buffers (binary) | Internal services: risk, positions, config, research APIs |

**Text** protocols (FIX, JSON) are readable and easy to debug but slow to parse; **binary** ones (ITCH, OUCH, SBE, protobuf) are compact and fast but need the spec to read. And there are two roles: **market data** (one-to-many, high volume, loss handled by recovery) and **order entry** (one-to-one, exactly-once, strict session rules).

---

## 3. FIX basics: tag=value messages

**FIX** (Financial Information eXchange) dates from the early 1990s and is maintained by the FIX Trading Community. Versions 4.2 and 4.4 are still everywhere; FIX 5.0 split the session layer into FIXT 1.1. Each counterparty publishes **rules of engagement**: required fields and accepted values.

A FIX message is a list of `tag=value` fields separated by the **SOH** character (byte 0x01, usually printed as `|`):

| Part | Fields | Notes |
|---|---|---|
| Header | `8` BeginString, `9` BodyLength, `35` MsgType, `49` SenderCompID, `56` TargetCompID, `34` MsgSeqNum, `52` SendingTime | `8`, `9`, `35` must come first, in that order |
| Body | Depends on MsgType | e.g. `55` Symbol, `54` Side, `38` OrderQty |
| Trailer | `10` CheckSum | Always last, always three digits |

Two integrity fields are computed, not typed:

- **BodyLength (9)** = number of bytes after the `9=...|` field up to and including the SOH just before `10=`.
- **CheckSum (10)** = sum of every byte before `10=`, modulo 256, written as three digits.

Here is a builder for a **NewOrderSingle** (`35=D`), a limit order to buy 100 AAPL at 189.25:

```python
SOH = "\x01"   # FIX field separator (byte 0x01), shown as | when printed


def fix_message(msg_type, fields, seq, sender="CLIENT1", target="EXCH"):
    """Build a FIX 4.4 message: header + body, then BodyLength(9) and CheckSum(10)."""
    header = [("35", msg_type), ("49", sender), ("56", target), ("34", str(seq)),
              ("52", "20261205-14:30:00.123")]
    body = "".join(f"{tag}={val}{SOH}" for tag, val in header + fields)
    head = f"8=FIX.4.4{SOH}9={len(body)}{SOH}"            # BodyLength = bytes after 9=..| up to 10=
    checksum = sum((head + body).encode()) % 256           # sum of all bytes before 10=, mod 256

    return f"{head}{body}10={checksum:03d}{SOH}"


def parse(raw):
    """Split a FIX message into a dict tag -> value (fine for messages without repeating groups)."""
    return dict(f.split("=", 1) for f in raw.strip(SOH).split(SOH))


new_order = fix_message("D", [
    ("11", "ORD-0001"),            # ClOrdID: OUR id for this order (must be unique)
    ("55", "AAPL"),                # Symbol
    ("54", "1"),                   # Side: 1 = Buy, 2 = Sell
    ("60", "20261205-14:30:00.123"),  # TransactTime
    ("38", "100"),                 # OrderQty
    ("40", "2"),                   # OrdType: 1 = Market, 2 = Limit
    ("44", "189.25"),              # Price (limit orders only)
    ("59", "0"),                   # TimeInForce: 0 = Day, 3 = IOC, 4 = FOK
], seq=2)

print(new_order.replace(SOH, "|"))
print("length in bytes:", len(new_order))

msg = parse(new_order)
print("BodyLength:", msg["9"], " CheckSum:", msg["10"], " Side:", msg["54"])
```

```text
8=FIX.4.4|9=131|35=D|49=CLIENT1|56=EXCH|34=2|52=20261205-14:30:00.123|11=ORD-0001|55=AAPL|54=1|60=20261205-14:30:00.123|38=100|40=2|44=189.25|59=0|10=185|
length in bytes: 154
BodyLength: 131  CheckSum: 185  Side: 1
```

A 100-share order costs 154 bytes of text, with no field names: meaning comes from tag numbers, which is why FIX developers end up memorising `35`, `11`, `54`, `38`, `44`.

> **Common misconception:** "The dict parser above is a FIX parser." Real FIX has **repeating groups** (several parties or legs in one message, the same tag repeated in a set order). Use a proper engine (QuickFIX, QuickFIX/J or a commercial one) in production.

---

## 4. The FIX session layer: logon, heartbeats and sequence numbers

FIX has two layers. The **application layer** carries business messages (orders, fills). The **session layer** makes sure they arrive in order, exactly once, over a TCP connection that may drop at any time.

| MsgType (35) | Name | Purpose |
|---|---|---|
| `A` | Logon | Start a session: `98=0` (no encryption), `108=30` (HeartBtInt, seconds) |
| `0` | Heartbeat | "I'm alive", sent when nothing else was sent for HeartBtInt seconds |
| `1` | TestRequest | "Are you alive?", forces a Heartbeat that echoes `112` TestReqID |
| `2` | ResendRequest | "Resend from `7` BeginSeqNo to `16` EndSeqNo" (`16=0` means "everything after") |
| `4` | SequenceReset | With `123=Y` (GapFill): "skip to `36` NewSeqNo", used instead of resending stale admin messages |
| `3` | Reject | Session-level reject of a malformed message |
| `5` | Logout | Orderly end of the session |

### Sequence numbers are the heart of FIX

Each side numbers every message it sends with `34` MsgSeqNum, starting at 1 for a new session (often each trading day), and **both sides persist their numbers across reconnects**. On every incoming message the receiver compares 34 with the number it expects:

```python
def on_inbound(expected, seq, poss_dup=False):
    """FIX session rule for an incoming MsgSeqNum(34). Returns (new_expected, action)."""
    if seq == expected:
        return expected + 1, "process"

    if seq > expected:                           # we missed messages: ask for them again
        return expected, f"queue it, send ResendRequest 35=2 7={expected} 16=0"

    if poss_dup:                                 # lower seq with PossDupFlag 43=Y: a resend we already have
        return expected, "ignore duplicate"

    return expected, "seq too low without 43=Y: serious error, Logout and alert"


expected = 57

for seq, dup in [(57, False), (58, False), (61, False), (59, True), (40, False)]:
    expected_before = expected
    expected, action = on_inbound(expected, seq, dup)
    print(f"expected {expected_before:>2}, got 34={seq:<2} 43={'Y' if dup else 'N'} -> {action}")
```

```text
expected 57, got 34=57 43=N -> process
expected 58, got 34=58 43=N -> process
expected 59, got 34=61 43=N -> queue it, send ResendRequest 35=2 7=59 16=0
expected 59, got 34=59 43=Y -> process
expected 60, got 34=40 43=N -> seq too low without 43=Y: serious error, Logout and alert
```

- A **gap** (61 when 59 was expected) triggers a ResendRequest; the other side resends with `43=Y` (**PossDupFlag**) or sends a SequenceReset-GapFill for admin messages not worth resending.
- A number **too low** without PossDupFlag means the sides disagree about history: the 3 a.m. incident. Typically the engine's sequence store was wiped on restart and it logged on with `34=1`. The fix is agreeing a reset with the counterparty, e.g. `141=Y` (ResetSeqNumFlag) on Logon if the rules of engagement allow.

**Heartbeats** catch dead connections TCP has not noticed: if nothing arrives for about HeartBtInt plus a margin, send a TestRequest; no answer means the session is down.

> **Interview angle:** "What happens when a FIX session reconnects after a crash?" Log on with the persisted sequence number; whoever sees a gap sends a ResendRequest; messages come back with PossDupFlag or are skipped by a GapFill. Never blindly resend *orders*: one resent as new is a double order.

---

## 5. FIX application messages: orders and execution reports

The order lifecycle: you send **NewOrderSingle** (`35=D`, `11=ORD-0001`); the venue answers with **ExecutionReports** (`35=8`): accepted, partial fills, filled. To change price or size you send a Cancel/Replace (`35=G`, new `11=ORD-0002`, `41=ORD-0001`); to cancel, `35=F` naming the latest ClOrdID in `41`. A refused cancel or replace comes back as `35=9` OrderCancelReject.

Key fields on the **ExecutionReport** (`35=8`):

| Tag | Name | Meaning |
|---|---|---|
| `11` / `41` | ClOrdID / OrigClOrdID | Your id for this request / the order it modifies |
| `37` | OrderID | The venue's id for the order |
| `17` | ExecID | Unique id of this report: use it to drop duplicates |
| `150` | ExecType | What just happened: `0` New, `F` Trade, `4` Canceled, `5` Replaced, `8` Rejected |
| `39` | OrdStatus | Where the order stands now: `0` New, `1` PartiallyFilled, `2` Filled, `4` Canceled, `8` Rejected |
| `32` / `31` | LastQty / LastPx | Size and price of *this* fill |
| `14` / `151` / `6` | CumQty / LeavesQty / AvgPx | Totals so far, quantity still open, average fill price |

Processing three reports for a 100-share order:

```python
# Uses SOH and parse() from section 3.
# Three ExecutionReports (35=8) the exchange sends back for our order ORD-0001 (100 shares).
# Header/trailer fields are omitted to keep the example short.
reports = [
    "35=8|37=X9001|11=ORD-0001|17=E1|150=0|39=0|55=AAPL|54=1|38=100|14=0|151=100|6=0",
    "35=8|37=X9001|11=ORD-0001|17=E2|150=F|39=1|55=AAPL|54=1|38=100|32=40|31=189.25|14=40|151=60|6=189.25",
    "35=8|37=X9001|11=ORD-0001|17=E3|150=F|39=2|55=AAPL|54=1|38=100|32=60|31=189.20|14=100|151=0|6=189.22",
]
STATUS = {"0": "New", "1": "PartiallyFilled", "2": "Filled", "4": "Canceled", "8": "Rejected"}

position, cash, seen_exec_ids = 0, 0.0, set()

for raw in reports:
    m = parse(raw.replace("|", SOH))

    if m["17"] in seen_exec_ids:          # ExecID already processed (e.g. a resent duplicate)
        continue

    seen_exec_ids.add(m["17"])

    if m["150"] == "F":                    # ExecType F = Trade: a fill happened
        qty, px = int(m["32"]), float(m["31"])
        position += qty
        cash -= qty * px

    print(f"{STATUS[m['39']]:16s} cum={m['14']:>3s} leaves={m['151']:>3s} avg={m['6']}")

print("position:", position, " cash:", round(cash, 2), " check avg:", round(-cash / position, 4))
```

```text
New              cum=  0 leaves=100 avg=0
PartiallyFilled  cum= 40 leaves= 60 avg=189.25
Filled           cum=100 leaves=  0 avg=189.22
position: 100  cash: -18922.0  check avg: 189.22
```

By hand: (40 × 189.25 + 60 × 189.20) / 100 = 189.22. `CumQty + LeavesQty = OrderQty` holds on every live report (0+100, 40+60, 100+0): a cheap sanity check. (Production code uses integer ticks or decimals, not floats.)

Two rules that prevent real losses: **ClOrdID must be unique** per session (it matches responses to requests and names a cancel's target), and **positions change only on fills (150=F), de-duplicated by ExecID**, never on the order you *sent*.

---

## 6. Binary exchange protocols: ITCH and OUCH

FIX is too verbose for a full exchange feed. Nasdaq's **TotalView-ITCH** publishes every order add, execute, cancel and delete as compact binary messages over UDP multicast in **MoldUDP64** packets (sequence-numbered, with retransmission; topic 10). **OUCH** is its order entry protocol over TCP (**SoupBinTCP**).

Each ITCH message has a one-byte type, then fields at fixed offsets, **big-endian**, prices as integers with 4 implied decimals. "Add Order" (type `A`) is 36 bytes:

```python
import struct

# Nasdaq TotalView-ITCH 5.0 "Add Order - No MPID Attribution" (message type 'A'), 36 bytes, big-endian:
#   type c | stock locate H | tracking H | timestamp 6 bytes (ns since midnight) | order ref Q |
#   side c ('B'/'S') | shares I | stock 8s (space padded) | price I (4 implied decimals)
def encode_add_order(locate, ts_ns, ref, side, shares, stock, price):
    ts6 = ts_ns.to_bytes(6, "big")

    return (struct.pack(">cHH", b"A", locate, 0) + ts6 +
            struct.pack(">QcI8sI", ref, side, shares, stock.ljust(8).encode(), round(price * 10_000)))


def decode_add_order(buf):
    msg_type, locate, _tracking = struct.unpack_from(">cHH", buf, 0)
    ts_ns = int.from_bytes(buf[5:11], "big")
    ref, side, shares, stock, price = struct.unpack_from(">QcI8sI", buf, 11)

    return {"type": msg_type.decode(), "locate": locate, "ts_ns": ts_ns, "ref": ref,
            "side": side.decode(), "shares": shares, "stock": stock.decode().strip(),
            "price": price / 10_000}


# 14:30:00.000123456 after midnight, in nanoseconds
ts = ((14 * 60 + 30) * 60) * 1_000_000_000 + 123_456
raw = encode_add_order(locate=13, ts_ns=ts, ref=88_001, side=b"B", shares=100, stock="AAPL", price=189.25)

print("bytes on the wire:", len(raw))
print(raw.hex(" "))
print(decode_add_order(raw))
```

```text
bytes on the wire: 36
41 00 0d 00 00 2f 79 c2 76 f2 40 00 00 00 00 00 01 57 c1 42 00 00 00 64 41 41 50 4c 20 20 20 20 00 1c e0 94
{'type': 'A', 'locate': 13, 'ts_ns': 52200000123456, 'ref': 88001, 'side': 'B', 'shares': 100, 'stock': 'AAPL', 'price': 189.25}
```

`41` is ASCII `A`; the last four bytes `00 1c e0 94` are 1,892,500, i.e. 189.25. ITCH is **order-by-order** (L3) data: later messages refer to order ref 88001 to execute, cancel or delete it, and you rebuild the book yourself (topics 24 and 39).

---

## 7. SBE and what parsing really costs

**SBE** (Simple Binary Encoding) is the FIX Trading Community's standard for binary messages, used by CME for market data (MDP 3.0) and order entry (iLink 3) and offered by other venues too (Binance, for example, documents SBE market data streams as of 2026). Its design rules:

- An **XML schema** defines each message; generators produce C++/Java/etc. codecs.
- Fixed-size fields sit at **fixed offsets**: a decoder reads them in place, without scanning (**zero-copy**).
- A small header (block length, template id, schema id, version) lets old decoders skip newer fields; variable-length data and groups follow the fixed block.

Measured: a C++ program decodes an order (price, quantity, side) 2 million times from FIX-style text and from a 13-byte binary layout, cycling through 1,024 different messages so nothing can be cached. The text side, `parse_fix`, walks the message field by field: `std::from_chars` for the tag number, `memchr` for the next SOH, and digit-by-digit conversion of `44=189.25` into 1,892,500 ticks. The binary side reads fixed offsets:

```cpp
// Binary: fixed offsets, like SBE or ITCH. Read each field directly where it lies.
#pragma pack(push, 1)
struct WireOrder {
    int64_t price_ticks;
    uint32_t qty;
    char side;
};
#pragma pack(pop)

Order parse_binary(const char* buf) {
    WireOrder w;
    std::memcpy(&w, buf, sizeof(w));                     // safe unaligned read; compiles to loads

    return Order{w.price_ticks, w.qty, w.side};
}
```

On one laptop run (`-O2`, Apple M1 Pro; prices written with four decimals, hence 156 bytes):

```text
text  : 156 bytes/msg,  369.5 ns/msg
binary: 13 bytes/msg,    0.9 ns/msg
same result: yes
```

Two more runs gave 405 and 353 ns for text, 0.8 ns for binary. A tuned FIX engine beats this simple parser, but the gap stays: text is scanned byte by byte and digits converted, while binary is a couple of loads. At millions of messages per second, that decides whether one core keeps up.

> **Common misconception:** "Binary means I can `memcpy` my C++ struct onto the wire." Only if both sides agree on padding, alignment, byte order and versions, which is what SBE's schema and generated code handle. ITCH is big-endian; x86 and ARM CPUs are little-endian.

---

## 8. WebSocket market data (the crypto way)

Crypto exchanges stream market data over **WebSocket** (RFC 6455): a TCP (+TLS) connection that starts as an HTTP request with `Upgrade: websocket`, then carries text or binary frames both ways, plus **ping/pong** frames for liveness. You connect, maybe send a JSON subscribe message, and receive JSON events. Details change, so read the current docs: as of 2026, Binance's spot streams are served from `wss://stream.binance.com:9443` (or 443), its server pings and expects pongs, and it closes each connection after 24 hours, so a collector must reconnect on purpose, not only on errors.

### Building a local order book from snapshot + diffs

Most venues publish book **diffs** on the WebSocket and a **snapshot** over REST. Each diff carries update ids (Binance: `U` first, `u` last). The procedure: buffer diffs, fetch a snapshot with `lastUpdateId`, drop diffs it already contains, apply the rest in order, resync if ids jump.

```python
# Local order book from a REST snapshot + WebSocket diffs (Binance-style U/u update ids).
# Quantities are absolute; 0 removes the level.

snapshot = {"lastUpdateId": 1002,
            "bids": {64000.0: 1.5, 63999.5: 2.0},
            "asks": {64000.5: 0.8, 64001.0: 1.2}}

# Events buffered from the WebSocket while we fetched the snapshot, then live ones.
events = [
    {"U": 998,  "u": 1001, "b": [[64000.0, 1.0]], "a": []},              # older than snapshot
    {"U": 1002, "u": 1004, "b": [[64000.0, 1.7]], "a": [[64000.5, 0.0]]}, # straddles 1002 -> first to apply
    {"U": 1005, "u": 1005, "b": [], "a": [[64001.0, 0.9]]},
    {"U": 1008, "u": 1009, "b": [[63999.5, 0.0]], "a": []},              # 1006-1007 missing!
]

book = {"bids": dict(snapshot["bids"]), "asks": dict(snapshot["asks"])}
last_id = snapshot["lastUpdateId"]


def apply(side, levels):
    for price, qty in levels:
        if qty == 0:
            book[side].pop(price, None)
        else:
            book[side][price] = qty


for ev in events:
    if ev["u"] <= last_id:
        print(f"skip  U={ev['U']} u={ev['u']} (already in snapshot)")
        continue

    if ev["U"] > last_id + 1:
        print(f"GAP   U={ev['U']} but expected {last_id + 1} -> drop book, fetch new snapshot")
        break

    apply("bids", ev["b"])
    apply("asks", ev["a"])
    last_id = ev["u"]
    best_bid, best_ask = max(book["bids"]), min(book["asks"])
    print(f"apply U={ev['U']} u={ev['u']} -> best bid {best_bid} / best ask {best_ask}, last_id={last_id}")
```

```text
skip  U=998 u=1001 (already in snapshot)
apply U=1002 u=1004 -> best bid 64000.0 / best ask 64001.0, last_id=1004
apply U=1005 u=1005 -> best bid 64000.0 / best ask 64001.0, last_id=1005
GAP   U=1008 but expected 1006 -> drop book, fetch new snapshot
```

The ask at 64000.5 was removed (quantity 0), so the best ask moved to 64001.0. It is the multicast gap idea (topic 10) over TCP: even a reliable stream skips ids when the venue drops a slow consumer or you reconnect. Venues send prices as JSON **strings** so you can parse exact decimals; floats keep the demo short.

---

## 9. REST for orders

On most crypto venues you place orders with signed HTTPS requests (many also offer order entry over WebSocket, which saves the per-request connection and TLS work). A Binance-style signed request:

```python
import hashlib
import hmac
from urllib.parse import urlencode

API_SECRET = b"demo-secret-never-hardcode-a-real-one"    # real keys live in a secrets manager

params = {
    "symbol": "BTCUSDT",
    "side": "BUY",
    "type": "LIMIT",
    "timeInForce": "GTC",
    "quantity": "0.010",
    "price": "64000.50",
    "newClientOrderId": "mm-20261205-000042",   # OUR idempotency key: safe to retry
    "recvWindow": 5000,                          # reject if it arrives > 5 s after timestamp
    "timestamp": 1796481000123,                  # ms since epoch, from a synced clock
}
query = urlencode(params)
signature = hmac.new(API_SECRET, query.encode(), hashlib.sha256).hexdigest()

print("POST /api/v3/order")
print(query + "&signature=" + signature)
```

```text
POST /api/v3/order
symbol=BTCUSDT&side=BUY&type=LIMIT&timeInForce=GTC&quantity=0.010&price=64000.50&newClientOrderId=mm-20261205-000042&recvWindow=5000&timestamp=1796481000123&signature=8a4ed0f832d24f5fe979ff13f2aea61df0850f3006f119f6272e7cbf22044942
```

What production REST order code must handle:

- **Signing**: HMAC-SHA256 over the exact query string (some venues use Ed25519 or RSA keys). The API key goes in a header; the secret never leaves your machine.
- **Clock**: `timestamp` + `recvWindow` reject stale requests, so clocks must be NTP-synced.
- **Timeouts**: after a timeout you do not know whether the order exists. Query it by **client order id**, or retry with the **same** id so the venue rejects the duplicate (FIX's ClOrdID idea in HTTP clothes). Never retry with a fresh id.
- **Rate limits**: exceed them and you are throttled or banned; track the limit headers.

---

## 10. gRPC and Protocol Buffers for internal services

Inside your own system you control both ends. **gRPC** (open-source, from Google) defines services in a `.proto` file, generates code per language, and sends calls over **HTTP/2** encoded as **Protocol Buffers** (protobuf).

```protobuf
syntax = "proto3";

package risk.v1;

message OrderIntent {
  string client_order_id = 1;
  string symbol = 2;
  int64 price_ticks = 3;
  int64 qty = 4;
  bool is_buy = 5;
}

message RiskDecision {
  bool approved = 1;
  string reason = 2;
}

service RiskService {
  rpc Check(OrderIntent) returns (RiskDecision);   // unary call
}
```

gRPC offers **unary**, **server-**, **client-** and **bidirectional streaming** calls and **deadlines** (give every call one), multiplexed over one HTTP/2 connection.

Protobuf stays small because each field is a key (`field_number << 3 | wire_type`) plus a value, and integers are **varints** (7 bits per byte, high bit = "more follows"):

```python
import json


def varint(n):
    """Protobuf base-128 varint: 7 bits per byte, high bit = 'more bytes follow'."""
    out = bytearray()

    while True:
        byte = n & 0x7F
        n >>= 7

        if n:
            out.append(byte | 0x80)
        else:
            out.append(byte)
            return bytes(out)


def field_varint(number, value):          # wire type 0
    return varint(number << 3 | 0) + varint(value)


def field_string(number, text):           # wire type 2 = length-delimited
    data = text.encode()

    return varint(number << 3 | 2) + varint(len(data)) + data


# message Quote { string symbol = 1; int64 bid_ticks = 2; int64 ask_ticks = 3; uint32 bid_qty = 4; }
quote = (field_string(1, "BTCUSDT") + field_varint(2, 6_400_050) +
         field_varint(3, 6_400_060) + field_varint(4, 3))
as_json = json.dumps({"symbol": "BTCUSDT", "bid_ticks": 6400050, "ask_ticks": 6400060, "bid_qty": 3})

print("varint(300)  :", varint(300).hex(" "))
print("protobuf     :", len(quote), "bytes ->", quote.hex(" "))
print("JSON         :", len(as_json), "bytes ->", as_json)
```

```text
varint(300)  : ac 02
protobuf     : 21 bytes -> 0a 07 42 54 43 55 53 44 54 10 b2 d0 86 03 18 bc d0 86 03 20 03
JSON         : 79 bytes -> {"symbol": "BTCUSDT", "bid_ticks": 6400050, "ask_ticks": 6400060, "bid_qty": 3}
```

21 bytes instead of 79, with no field names on the wire. **Schema evolution** is the other win: never reuse a field number, add new fields with new numbers, and old and new services keep talking.

gRPC fits risk, position and PnL services, configuration and research APIs between your own services (on AWS, ECS/EKS). It does not fit the microsecond hot path inside a process (use queues, topic 9) or exchange connectivity (speak the venue's protocol). Varint decoding is fast but slower than SBE's fixed offsets.

---

## 11. Choosing a protocol

| Need | Good choice | Why |
|---|---|---|
| Orders to a broker / traditional exchange | FIX, or the venue's binary protocol (OUCH, iLink 3) | Standard sessions, sequence numbers, recovery |
| Full-depth market data in colo | Venue binary feed (ITCH, MDP 3.0/SBE) | Compact, fast, one-to-many |
| Crypto data / orders | Venue WebSocket / signed REST or WebSocket API | It is what the venue offers |
| Between your own services | gRPC/protobuf (or a message bus, topic 12) | Typed contracts, streaming, schema evolution |
| Inside one process, hot path | No protocol: structs in a ring buffer | Encoding is wasted time |
| Copies of fills for back office | FIX drop copy | Independent record of every fill |

Rules of thumb:

- **Normalise at the edge**: each venue adapter converts to *your* event types (integer ticks, one side enum, one timestamp convention); strategies never see FIX tags or exchange JSON.
- **Every protocol has sequence numbers somewhere** (FIX `34`, MoldUDP64, update ids): check them.
- **Every order path needs an idempotency key** and a way to ask "does this order exist?" after a disconnect.

---

## 12. Practice exercises

### Exercise 1 — BodyLength by hand

A heartbeat is `8=FIX.4.4|9=??|35=0|49=CLIENT1|56=EXCH|34=7|52=20261205-14:30:00.123|10=...|`. What is BodyLength?

**Answer:** Count from `35=` through the SOH before `10=`: 5 (`35=0|`) + 11 (`49=CLIENT1|`) + 8 (`56=EXCH|`) + 5 (`34=7|`) + 25 (`52=...123|`) = **54**. `fix_message("0", [], seq=7)` indeed produces `9=54` (and `10=227`).

### Exercise 2 — Read the fills

A 500-share buy fills 100 @ 50.10, 200 @ 50.20 and 200 @ 50.00. CumQty, LeavesQty, OrdStatus and AvgPx on the last ExecutionReport?

**Answer:** CumQty 500, LeavesQty 0, `39=2` (Filled), AvgPx = (5,010 + 10,040 + 10,000) / 500 = **50.10**.

### Exercise 3 — Session recovery

Your engine expects `34=120` and receives `34=125`. What do you send, and how might the counterparty answer?

**Answer:** Queue 125 and send `35=2` with `7=120`, `16=0`. The counterparty resends 120–124 with `43=Y`, possibly replacing heartbeats by a `35=4` SequenceReset with `123=Y` and `36=` the next number. Then you process 125.

### Exercise 4 — Decode an ITCH price

An ITCH price field holds `00 12 d6 44`. What price is it?

**Answer:** 0x0012D644 = 1,234,500; four implied decimals give **123.45**.

### Exercise 5 — Spot the bug

A REST order client times out after 2 s and retries with a newly generated `newClientOrderId`. What can go wrong?

**Answer:** The first request may have reached the exchange, so the retry creates a **second order** and doubles the position. Retry with the **same** client order id (the venue rejects the duplicate), or query the order by that id first.

### Exercise 6 — Design

A crypto market maker on AWS has a separate risk service and needs a copy of all fills for the back office. Which protocol for each link?

**Answer:** Market data: the venue WebSocket (or its SBE stream), with snapshot + update-id checks. Orders: the venue's signed WebSocket or REST API with idempotent client order ids. Strategy → risk: per-order checks in-process on the hot path, gRPC with deadlines for limits and positions. Fills: the venue's private user-data stream, recorded and republished on your message bus (topic 12).

---

## 13. Summary

- Trading systems speak several protocols at once, and most incidents happen at these edges.
- **FIX**: `tag=value|` text, header `8`/`9`/`35` first, `10` CheckSum last; BodyLength and CheckSum are computed.
- FIX **session layer** (Logon `A`, Heartbeat `0`, TestRequest `1`, ResendRequest `2`, SequenceReset `4`, Logout `5`): persisted **MsgSeqNum** (`34`), PossDupFlag (`43`), gap fills.
- Orders: `35=D` in, `35=8` back (ExecType `150`, OrdStatus `39`, CumQty/LeavesQty/AvgPx); unique **ClOrdID**; positions from fills, de-duplicated by **ExecID**.
- **ITCH/OUCH/SBE**: fixed binary layouts; decoding took about 1 ns vs hundreds of ns for naive text in our run.
- **WebSocket** data: snapshot + diffs with update ids, ping/pong, planned reconnects. **REST** orders: signing, timestamps, rate limits, idempotent client order ids.
- **gRPC/protobuf** between your services: typed contracts, streaming, varints, schema evolution; not on the in-process hot path.

### Key terms

| Term | Plain meaning |
|---|---|
| FIX | Text protocol of numbered `tag=value` fields for orders and fills |
| MsgSeqNum (34) | Per-session message counter that detects gaps |
| ResendRequest (35=2) | "Send me messages from X to Y again" |
| ClOrdID (11) | Your unique id for an order request |
| ExecutionReport (35=8) | The venue's report of order state and fills |
| ITCH / OUCH | Nasdaq's binary market data / order entry protocols |
| SBE | Schema-driven binary encoding with fixed field offsets |
| gRPC | RPC framework on HTTP/2 using Protocol Buffers |
| Varint | Integer encoding using 7 bits per byte |

### Further reading

- The FIX Trading Community's online FIX specification (FIX 4.4, FIXT 1.1).
- Nasdaq TotalView-ITCH 5.0 and OUCH specs; the SBE spec (FIX Trading Community, GitHub).
- The gRPC and Protocol Buffers docs (grpc.io, protobuf.dev).

Next: **topic 12 — Event-driven architecture**, where these normalised messages become events flowing through one deterministic core.
