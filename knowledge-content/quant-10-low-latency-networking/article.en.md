# Low-Latency Networking

## 1. Why this matters for a quant developer

A market maker quotes BTC-perp. The price jumps; the exchange publishes the trade; three firms see it and all send a cancel for their now-stale ask. The exchange handles messages in arrival order. The first cancel is safe. The other two get **picked off**: their asks fill at the old, too-cheap price.

First and third can be a few microseconds apart, and most of those microseconds are spent **moving bytes**: fibre, switches, the network card, the operating system's network stack, your process, and back out. Your strategy logic might take 2 µs; the trip in and out can take far more.

This topic covers TCP vs UDP, Nagle and `TCP_NODELAY`, **multicast** feeds and **sequence gaps**, the cost of the **kernel** and **kernel bypass / zero-copy**, **colocation** and **hardware timestamping**, and how to **measure** latency honestly (p50/p99/p99.9, coordinated omission).

From AWS you know that "a few milliseconds" is fast for a web API. In trading, a few milliseconds is an eternity for some strategies and irrelevant for others; part of the job is knowing which world your strategy lives in.

---

## 2. Where the time goes: the latency budget

**Tick-to-trade** is the time from a market data packet arriving at your network card to your order leaving it. **Wire-to-wire** is the same idea measured on the cable outside the box. A simplified path:

```text
 exchange matching engine
   |  (1) propagation: fibre / microwave, ~5 us per km of fibre
   v
 switch(es) in the data centre          (2) switching: sub-microsecond to a few us each
   v
 NIC: receive, DMA into memory          (3) NIC + PCIe: around a microsecond
   v
 kernel: interrupt, IP/UDP processing,  (4) kernel stack: several us, with a long tail
         copy to socket buffer, wake-up
   v
 your process: decode, book update,     (5) application: what YOU control directly
         strategy, risk check, encode
   v
 kernel send path -> NIC -> wire -> exchange (the same costs in reverse)
```

The bracketed numbers are rough orders of magnitude; real values depend on hardware, configuration and load. Two physics facts are worth remembering:

- Light in fibre travels at about c / 1.47 ≈ 204,000 km/s, so roughly **4.9 µs per km**. In air (microwave) it is about **3.3 µs per km**.
- **Serialization delay**: putting bytes on the wire takes time. At 10 Gb/s a 1,500-byte packet takes 1,500 × 8 / 10e9 = **1.2 µs**; a 100-byte packet takes **80 ns**. Small packets and faster links help.

Worked example: two data centres 1,200 km apart. Fibre along the straight line takes 1,200 × 4.9 µs ≈ 5.9 ms one way; microwave about 1,200 × 3.34 µs ≈ 4.0 ms. Real fibre routes are longer than the straight line, so the gap is bigger, which is why firms built microwave networks between trading centres such as Chicago and New Jersey.

> **Interview angle:** "Where does latency come from in a trading system?" Walk the path: propagation, switching, serialization, NIC, kernel, application, and back. Then say which parts software can change (kernel, application) and which need money (colocation, NICs, microwave).

---

## 3. TCP vs UDP

| | **TCP** | **UDP** |
|---|---|---|
| Connection | Handshake, per-connection state | None: just send datagrams |
| Delivery | Reliable, ordered byte stream; retransmits lost data | Best effort: packets can be lost, duplicated or reordered |
| Message boundaries | None (a byte stream; you frame messages yourself) | Each datagram is one message |
| Flow / congestion control | Yes (can slow you down) | No |
| One-to-many | No: one connection per receiver | Yes, with **multicast** |
| Head-of-line blocking | Yes: one lost segment stalls everything behind it | No: later packets are delivered immediately |
| Typical trading use | **Order entry** (FIX, binary order protocols), REST, WebSocket | **Market data** feeds from exchanges |

Why the split? **Orders** must not be lost or duplicated, and the conversation is one-to-one, so TCP's reliability is worth its cost (the order protocol adds its own sequence numbers, topic 11). **Market data** goes to hundreds of subscribers at once and fairness matters, so multicast UDP lets the network copy one packet to everyone. If a packet is lost, it is better to keep processing newer data and **recover** the gap separately than to stall the whole feed as TCP would.

Crypto exchanges are different: public market data is usually a **WebSocket over TCP** across the internet, with head-of-line blocking and internet jitter, which is one reason crypto latency is counted in milliseconds.

TCP framing gotcha: one `recv()` may return half a message or two and a half. Always loop until you have a whole frame (`read_exact` in the next section).

---

## 4. Nagle's algorithm, delayed ACK and `TCP_NODELAY`

**Nagle's algorithm** (RFC 896, 1984) was designed for slow networks full of tiny packets, such as one-character telnet keystrokes. Rule: if you have sent data that is not yet acknowledged, **hold** further small writes and send them together later, once an ACK arrives.

**Delayed ACK** is the receiver-side counterpart: the receiver waits a little before acknowledging, hoping to piggy-back the ACK on a reply.

Each is reasonable alone. Together they can deadlock briefly:

```text
 client: send(header)  ----------------------------> server receives header, waits for body
 client: send(body)    -> HELD by Nagle (header not ACKed yet)
 server: delays its ACK, hoping to send a reply with it ... but it can't reply without the body
         ... delayed-ACK timer fires (Linux: tens of ms) ... ACK -> client
 client: Nagle releases body -------------------------> server replies
```

The trigger is the **write-write-read** pattern: two small writes, then wait for a response. In order entry, that can turn a 30 µs round trip into tens of milliseconds. The fix in trading systems is universal: set **`TCP_NODELAY`** on every latency-sensitive socket, and build each message in one buffer so it goes out in one `send()`.

Here is a measurement on the loopback interface. A client sends a 16-byte header and a 16-byte body as two `send()` calls, then waits for an 8-byte reply; we time 50 round trips with Nagle on and off. The core of the client:

```cpp
    int fd = socket(AF_INET, SOCK_STREAM, 0);
    connect(fd, reinterpret_cast<sockaddr*>(&addr), sizeof(addr));
    int flag = nodelay ? 1 : 0;
    setsockopt(fd, IPPROTO_TCP, TCP_NODELAY, &flag, sizeof(flag));

    char header[16] = "HDR", body[16] = "BODY", ack[8];
    std::vector<double> us;

    for (int i = 0; i < 50; ++i) {
        auto t0 = std::chrono::steady_clock::now();
        send(fd, header, sizeof(header), 0);   // write #1: small header
        send(fd, body, sizeof(body), 0);       // write #2: small body (write-write-read)
        read_exact(fd, ack, sizeof(ack));      // wait for the reply
        auto t1 = std::chrono::steady_clock::now();
        us.push_back(std::chrono::duration<double, std::micro>(t1 - t0).count());
    }
```

`read_exact` loops over `recv()` until all 8 bytes have arrived. On one laptop run (macOS, loopback):

```text
Nagle ON  (default)    : median round trip     140.2 us
TCP_NODELAY (Nagle OFF): median round trip      97.9 us
```

Across runs on the same busy laptop the medians moved (roughly 90–220 µs with Nagle, 35–100 µs without), but Nagle was slower every time. macOS acknowledges loopback traffic quickly, so the penalty here is tens of microseconds; on Linux, whose minimum delayed-ACK timeout is about 40 ms, the same pattern can stall a round trip by up to that much.

> **Common misconception:** "`TCP_NODELAY` makes TCP faster." It only stops the kernel from *holding back* small writes. If your code does five tiny `send()` calls per order, you now send five packets: better latency, but more overhead. Build the whole message, then send once.

---

## 5. Multicast market data feeds

**IP multicast** sends one packet to a **group address** (224.0.0.0–239.255.255.255); switches copy it to every port where a receiver has **joined** the group (via IGMP, triggered from code with `IP_ADD_MEMBERSHIP`). The sender does not know how many receivers exist.

Exchanges typically publish each feed on **two identical multicast lines, A and B**, over separate network paths. If line A drops a packet, B's copy usually survives. Taking whichever copy arrives first is **line arbitration** (section 6).

A tiny multicast publisher and subscriber on one machine (full program compiled and run; socket setup lines trimmed here). The sender "loses" sequence 3 on purpose; the receiver detects the gap:

```cpp
constexpr const char* GROUP = "239.1.1.1";   // administratively scoped multicast group
constexpr uint16_t PORT = 30001;

struct Packet {                // a toy market data packet
    uint64_t seq;              // sequence number: detects gaps
    int64_t price_ticks;       // price in integer ticks
};

// Receiver (after socket() + bind() on PORT): JOIN the group.
ip_mreq mreq{};
inet_pton(AF_INET, GROUP, &mreq.imr_multiaddr);
mreq.imr_interface.s_addr = htonl(INADDR_ANY);

if (setsockopt(rx, IPPROTO_IP, IP_ADD_MEMBERSHIP, &mreq, sizeof(mreq)) != 0) {
    std::perror("IP_ADD_MEMBERSHIP");
    return 1;
}

// Sender thread: plain UDP sendto() to GROUP:PORT, no connection, no handshake.
for (uint64_t seq = 1; seq <= 5; ++seq) {
    if (seq == 3) continue;   // simulate a lost packet

    Packet p{seq, 6400000 + static_cast<int64_t>(seq)};
    sendto(tx, &p, sizeof(p), 0, reinterpret_cast<sockaddr*>(&dst), sizeof(dst));
}

// Receiver loop: compare each sequence number with the one we expect.
uint64_t expected = 1;
Packet p{};

while (recv(rx, &p, sizeof(p), 0) == static_cast<ssize_t>(sizeof(p))) {
    if (p.seq != expected) {
        std::printf("GAP: expected seq %llu, got %llu -> request retransmit / resync\n",
                    (unsigned long long)expected, (unsigned long long)p.seq);
    }

    std::printf("seq %llu price_ticks %lld\n", (unsigned long long)p.seq, (long long)p.price_ticks);
    expected = p.seq + 1;
}
```

```text
seq 1 price_ticks 6400001
seq 2 price_ticks 6400002
GAP: expected seq 3, got 4 -> request retransmit / resync
seq 4 price_ticks 6400004
seq 5 price_ticks 6400005
```

Notes for real feeds:

- Real packets are binary layouts defined by the exchange spec, often several messages per packet (topic 11 covers ITCH and SBE). Copying a C struct onto the wire is only OK in a toy.
- Prices are **integer ticks**, not `double`, so they compare exactly.
- Multicast does not cross the public internet and is not available in a standard AWS VPC (AWS supports it only through Transit Gateway multicast domains). Exchange multicast is consumed in colocation or over dedicated lines.

---

## 6. Packet loss and sequence gaps

Every serious feed puts a **sequence number** on each message (or on each packet plus a message count, as Nasdaq's **MoldUDP64** framing does). The receiver keeps `expected_seq`:

| Received | Meaning | Action |
|---|---|---|
| `seq == expected` | Normal | Process, `expected += 1` |
| `seq < expected` | Duplicate (e.g. the copy from line B) | Drop |
| `seq > expected` | **Gap**: messages were lost | Arbitrate with the other line; if lost on both, recover |

### Arbitrating lines A and B

Simulated feed: 30 packets, both lines lose about 15% independently, and each line has its own delay and jitter. The arbiter processes packets in arrival order and keeps the first copy of each sequence number.

```python
import numpy as np

rng = np.random.default_rng(42)
N = 30

# The exchange publishes seq 1..N on two multicast lines, A and B (identical packets).
# Each line loses ~15% of packets independently and arrives with its own jitter (microseconds).
arrivals = []

for line, base_delay in (("A", 5.0), ("B", 6.0)):
    for seq in range(1, N + 1):
        if rng.random() < 0.15:
            continue                                   # lost on this line

        t = seq * 10.0 + base_delay + rng.normal(0, 1.0)
        arrivals.append((t, seq, line))

arrivals.sort()                                        # process in arrival-time order
lost_a = sorted(set(range(1, N + 1)) - {s for _, s, l in arrivals if l == "A"})
lost_b = sorted(set(range(1, N + 1)) - {s for _, s, l in arrivals if l == "B"})
print("lost on A:", lost_a)
print("lost on B:", lost_b)

# Arbitration: take the first copy of each seq from either line, drop the late duplicate.
next_seq, gaps, used = 1, [], {"A": 0, "B": 0}

for t, seq, line in arrivals:
    if seq < next_seq:
        continue                                       # duplicate: already handled

    if seq > next_seq:
        gaps.append((next_seq, seq - 1))               # missing on BOTH lines -> recover

    used[line] += 1
    next_seq = seq + 1

print("first copy came from:", used)
print("gaps after arbitration:", gaps)
```

```text
lost on A: [3, 10, 20, 27]
lost on B: [2, 3, 8, 17, 24]
first copy came from: {'A': 22, 'B': 7}
gaps after arbitration: [(3, 3)]
```

Line A alone lost 4 packets and line B 5, but after arbitration only sequence 3, lost on **both**, is a real gap. Line B supplied 7 first copies: the ones A lost, plus a few where B's jitter made it arrive first. (A simplification: this arbiter treats any older sequence as a duplicate; a production arbiter also holds a short window for packets that arrive slightly out of order.)

### Recovering a real gap

When both lines miss a message, venues offer some of these (check each spec): a **retransmission request** to a recovery server for the missing range, buffering newer messages meanwhile; or a **snapshot / recovery feed** that periodically publishes full book state, from which you rebuild and then replay later increments. Meanwhile **mark the book stale**: never trade on a book you know is wrong; pulling quotes during recovery is common.

> **Common misconception:** "We have a gap of one message; just skip it." If the missing message was "cancel order 123 at 64,000", your book now shows liquidity that does not exist. A gap means the book is **unknown** until recovery completes.

---

## 7. What the kernel costs

On the normal Linux receive path: the NIC DMA-writes the packet into memory and raises an **interrupt**; the driver and **softirq** run the IP and UDP/TCP layers; the payload lands in the socket buffer; your thread, blocked in `recv()` or `epoll_wait()`, is **woken** by the scheduler; and `recv()`, a **system call**, **copies** the bytes into your buffer.

Each step is fast, but together they cost several microseconds, and the slow cases (a delayed wake-up, an interrupt on a busy core) create a long **tail**. Sending has mirror-image costs.

Tuning that stays inside the kernel, from cheap to more invasive:

| Knob | What it does |
|---|---|
| `TCP_NODELAY` | Disable Nagle on latency-sensitive TCP sockets |
| Busy polling (`SO_BUSY_POLL`, `net.core.busy_poll`) | The receiving thread polls the device queue instead of sleeping for an interrupt |
| Interrupt coalescing (`ethtool -C`) | Fewer, batched interrupts save CPU but add delay; low-latency setups turn it down |
| IRQ and thread affinity | Put the NIC's interrupts and your feed thread on chosen cores of the same NUMA node (topic 9) |
| Bigger socket buffers (`SO_RCVBUF`) | Survive bursts without the kernel dropping packets |
| `recvmmsg()` / `sendmmsg()` | Many packets per system call |

The next step is to skip the kernel entirely.

---

## 8. Kernel bypass and zero-copy

**Kernel bypass** means your process talks to the network card directly from user space: no interrupt, no system call, no copy into a socket buffer. A pinned thread busy-polls the NIC's receive ring (the busy-spin idea from topic 9).

| Technology | How it works | Code changes |
|---|---|---|
| **OpenOnload** (Solarflare, now AMD) | User-space TCP/UDP stack that intercepts ordinary socket calls | Often none: launch with `onload ./feed_handler` |
| **ef_vi** (same vendor) | Low-level API exposing raw Ethernet frames | Large |
| **DPDK** (open source) | Poll-mode drivers take the NIC away from the kernel | Large: no sockets |
| **NVIDIA (Mellanox) VMA** | Socket-compatible acceleration for NVIDIA NICs | Few or none |
| **FPGA / SmartNIC** | Parse the feed, even send orders, in hardware | Hardware engineering |

Rule of thumb: bypass removes several microseconds per direction and, more importantly, tightens the tail. Vendor benchmarks are best cases; measure on your own hardware. The costs: cores spinning at 100%, special NICs, harder debugging (`tcpdump` does not see bypassed traffic without extra tooling), vendor lock-in.

### Zero-copy, `sendfile` and `io_uring`

"Zero-copy" means bytes are not copied between kernel and user buffers:

- **`sendfile()`** sends a file to a socket entirely inside the kernel. Great for serving recorded market data files; irrelevant for tiny orders.
- **`MSG_ZEROCOPY`** (Linux) avoids the copy for large `send()` calls; for small messages its bookkeeping costs more than it saves.
- **`io_uring`** (Linux 5.1+, 2019) shares a submission ring and a completion ring between your process and the kernel, so you queue many I/O operations and reap results with few or no system calls. It is **not** bypass (the kernel stack still runs), but it suits high-throughput collectors and storage.
- Bypass stacks are zero-copy by design: the NIC writes into memory your process reads.
- Inside your process, zero-copy means **parsing in place** instead of copying into intermediate objects (SBE, topic 11).

```text
 normal path:    NIC -> kernel buffer --copy--> your buffer -> parse -> copy into objects
 bypass + in-place parse:   NIC -> ring your process owns -> read fields where they lie
```

> **Interview angle:** "What is kernel bypass and what does it cost?" Mechanism (user-space polling of NIC queues, no syscalls or copies), benefit (microseconds and a tighter tail), costs (burned cores, special hardware, lock-in, harder observability).

---

## 9. Colocation and geography

Software cannot beat the speed of light, so latency-sensitive firms move their servers **next to the matching engine**.

- **Colocation (colo)**: renting rack space inside the exchange's data centre (well-known US examples: NYSE in Mahwah, NJ; Nasdaq in Carteret, NJ; CME in Aurora, IL). Your server connects to the exchange through a **cross-connect** cable.
- **Fairness rules**: venues typically give every colo customer the same cable length to the matching engine (equidistant cabling), so position in the building does not matter.
- **Between venues** (e.g. index futures in Chicago vs ETFs in New Jersey): the shortest fibre or **microwave** links, since radio in air is faster than light in glass.
- **Crypto**: most exchanges run in public clouds. Find which region an exchange's API endpoints are in (AWS Tokyo is often reported for several large venues, but check, as this changes) and run your bot in the same region, even the same availability zone.

In colo the network path is short and predictable, so the **kernel and your code** become the dominant part of latency, which is when the earlier sections pay off.

---

## 10. Clocks and hardware timestamping

To measure microseconds you need clocks you can trust.

- **Software timestamps** (`clock_gettime()`, `std::chrono`): taken when your code gets to it, including kernel and scheduling delay.
- **Kernel timestamps** (`SO_TIMESTAMPNS`): when the kernel processes the packet.
- **Hardware timestamps** (`SO_TIMESTAMPING` with NIC support): when the packet hits the port. The reference for tick-to-trade and packet captures.

Clocks on different machines also drift apart, so they are synchronised:

| Method | Typical accuracy | Notes |
|---|---|---|
| **NTP** over the internet | Around milliseconds | Fine for logs, not for latency measurement |
| NTP on a good local network | Down to tens of microseconds | Depends heavily on setup |
| **PTP** (IEEE 1588) with hardware timestamping | Sub-microsecond | Standard in colo; needs PTP-capable NICs and switches |

Regulation also cares: in the EU, MiFID II (RTS 25) requires high-frequency trading firms to keep clocks within **100 µs of UTC** and to timestamp with **1 µs granularity or finer**.

A practical rule: compare timestamps only when they came from the **same clock**. "Exchange send time vs my receive time" mixes two clocks and is only as good as their synchronisation; "my NIC receive vs my NIC send" (tick-to-trade inside one box) uses one clock.

---

## 11. Measuring latency: percentiles, tails and coordinated omission

Latency is a **distribution**, not a number. Always report:

- **p50** (median): the typical case.
- **p99, p99.9**: the **tail**, the 1-in-100 and 1-in-1,000 cases.
- **max**: often a one-off, but must be explained.

Why the tail matters more than the mean:

- An order that is late once every 1,000 messages is late **many times per second** on a busy feed.
- **Fan-out amplification**: if one decision waits on 10 independent messages, each with a 1% chance of being slower than p99, the chance that at least one is slow is 1 − 0.99^10 ≈ **9.6%**. Your "1% problem" now affects almost one decision in ten.

### Coordinated omission

A common benchmarking mistake, named by Gil Tene: a **closed-loop** tester sends a request, waits for the reply, then sends the next. If the system stalls for 200 ms, the tester also stops sending for 200 ms and records **one** slow sample. In reality the market keeps sending messages during the stall, and every one of them queues up behind it.

```python
import numpy as np

rng = np.random.default_rng(42)

INTERVAL_US = 100.0        # a market data message arrives every 100 us
N = 100_000                # 10 seconds of messages
STALL_US = 200_000.0       # one 200 ms hiccup in the middle (GC pause, swapping, ...)

service = rng.lognormal(mean=np.log(20.0), sigma=0.3, size=N)   # normal cost ~20 us
service[N // 2] += STALL_US

# Naive closed-loop tester: send, wait for the reply, record, send the next one.
# It records the stall ONCE, and sends nothing while it waits.
naive = service

# Open-loop view: messages keep arriving on schedule and queue up behind the stall.
# Latency = finish time - arrival time.
arrival = np.arange(N) * INTERVAL_US
real = np.empty(N)
free_at = 0.0

for i in range(N):
    start = max(arrival[i], free_at)
    free_at = start + service[i]
    real[i] = free_at - arrival[i]

for name, x in (("naive (closed loop)", naive), ("on schedule (open loop)", real)):
    p50, p99, p999 = np.percentile(x, [50, 99, 99.9])
    print(f"{name:24s} p50 {p50:6.1f}  p99 {p99:9.1f}  p99.9 {p999:9.1f}  max {x.max():9.1f}  (us)")

print("messages that waited > 1 ms:", int((real > 1000).sum()))
```

```text
naive (closed loop)      p50   19.9  p99      40.4  p99.9      50.7  max  200025.2  (us)
on schedule (open loop)  p50   20.1  p99  120936.9  p99.9  192074.3  max  200025.2  (us)
messages that waited > 1 ms: 2520
```

Same system, same stall: the naive report says p99 = 40 µs, the honest one 121 ms, because 2,520 messages were stuck behind the stall. **HdrHistogram** records distributions compactly and can correct for coordinated omission; in production, hardware timestamps on a network tap see every packet whether or not your process was awake.

> **Try it yourself:** change `INTERVAL_US` to 1000 (a quieter market) and re-run. The stall is the same, but fewer messages queue behind it, so the open-loop p99 drops. Tail latency depends on load, not just on the code.

---

## 12. Practice exercises

### Exercise 1 — Speed of light budget

Your colo server is 300 m of fibre from the matching engine. A competitor's is 150 m. How much one-way latency does the extra fibre cost you?

**Answer:** 150 m extra × 4.9 µs/km = 0.15 km × 4.9 µs/km ≈ **0.74 µs**, about 735 ns. Small, but in a race decided by hundreds of nanoseconds it matters, which is why venues equalise cable lengths.

### Exercise 2 — Serialization

How long does it take to put a 64-byte order message on the wire at 10 Gb/s, and a 1,500-byte packet at 1 Gb/s?

**Answer:** 64 × 8 / 10e9 = **51.2 ns**. 1,500 × 8 / 1e9 = **12 µs**. On slow links, packet size alone costs microseconds.

### Exercise 3 — Spot the Nagle bug

An order gateway writes a 20-byte FIX header and then the 60-byte body in two `send()` calls, then waits for the exchange's acknowledgement. Its p50 round trip in production is about 40 ms on Linux, while the exchange says it answers in 50 µs. What do you change?

**Answer:** It is the write-write-read pattern: Nagle holds the body until the header is ACKed, and the peer delays its ACK (Linux delayed-ACK minimum ≈ 40 ms). Set `TCP_NODELAY` on the socket **and** assemble header + body in one buffer so it goes out in one `send()`.

### Exercise 4 — Arbitrate by hand

Line A delivers sequences 1, 2, 4, 5, 7. Line B delivers 1, 3, 4, 6. Which messages come from B, and is there still a gap?

**Answer:** A provides 1, 2, 4, 5, 7; B fills **3** and **6**. Union = 1–7, so **no gap**. If both lines had missed 6, you would mark the book stale and request a retransmission or rebuild from the snapshot feed.

### Exercise 5 — Tail amplification

Each of 5 independent venue feeds has a 1% chance per decision of a message slower than its p99. What is the chance a decision that needs all 5 sees at least one slow message? And with 100 messages, each with a 0.1% chance?

**Answer:** 1 − 0.99^5 ≈ **4.9%**. 1 − 0.999^100 ≈ **9.5%**. The more things a decision waits on, the more the tail of each one matters.

### Exercise 6 — Choose the stack

You are building (a) a crypto market data collector that stores 40 WebSocket streams from exchanges' cloud endpoints to S3, and (b) a CME futures market maker in Aurora colo. Kernel bypass for which?

**Answer:** (a) No: internet jitter is in milliseconds; an async I/O collector on a normal kernel is plenty, and reliability matters more. (b) Yes: in colo the path is short, so the kernel is a large share of latency; use OpenOnload or similar on a pinned, isolated core, and hardware timestamps to measure.

### Exercise 7 — Read the benchmark

A vendor quotes "average latency 1.8 µs" for its feed handler. What three questions do you ask?

**Answer:** (1) What are p99, p99.9 and max? (2) Open loop at realistic rates including bursts, or closed loop that hides stalls? (3) Which clock: hardware timestamps on the wire, or software timestamps that skip the NIC and kernel?

---

## 13. Summary

- Latency = propagation (~4.9 µs/km of fibre) + switching + serialization + NIC + kernel + your code, both ways.
- **TCP** for order entry, **UDP multicast** for exchange market data; crypto public data is usually WebSocket over TCP.
- **Nagle + delayed ACK** stall write-write-read patterns: set `TCP_NODELAY` and send each message in one `send()`.
- **Sequence numbers** reveal gaps; **A/B arbitration** hides most loss; a gap on both lines means the book is unknown until **retransmission** or **snapshot** recovery.
- The kernel costs microseconds and a long tail: tune it or **bypass** it (OpenOnload, DPDK, FPGA). `io_uring`, `sendfile`, `MSG_ZEROCOPY` cut syscalls and copies but are not bypass.
- **Colocation** and microwave beat any software trick; in crypto, run in the exchange's cloud region.
- Compare only **same-clock** timestamps; use **hardware timestamps** and **PTP**.
- Report **p50/p99/p99.9/max**, measure open-loop, beware **coordinated omission** and fan-out.

### Key terms

| Term | Plain meaning |
|---|---|
| Tick-to-trade | Time from market data in to order out |
| Serialization delay | Time to push a packet's bits onto the wire |
| Nagle's algorithm | Kernel holds small writes until earlier data is ACKed |
| `TCP_NODELAY` | Socket option that turns Nagle off |
| Multicast | One packet delivered to every receiver that joined a group |
| A/B line arbitration | Taking the first copy of each message from two identical feeds |
| Sequence gap | Missing sequence numbers: the book can no longer be trusted |
| Kernel bypass | Using the NIC from user space with no syscalls or copies |
| Colocation | Your server inside the exchange's data centre |
| PTP | Precision Time Protocol: sub-microsecond clock sync |
| Coordinated omission | A benchmark that stops measuring while the system stalls |

### Further reading

- Gil Tene, "How NOT to Measure Latency" (talk).
- Linux kernel docs, `Documentation/networking/timestamping.rst`.
- A real feed spec, e.g. Nasdaq TotalView-ITCH over MoldUDP64.

Next: **topic 11 — FIX, WebSocket, gRPC and binary protocols**, the formats that travel over these networks.
