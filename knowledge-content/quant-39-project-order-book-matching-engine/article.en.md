# Project: Order Book & Matching Engine in C++

## 1. Why build this project

The **limit order book** and its **matching engine** sit at the heart of every exchange: they decide who trades with whom, at what price, in what order. Building one is the classic quant-developer portfolio project because it touches everything an interviewer at a trading firm wants to probe in one small codebase:

- **Market microstructure** (topic 24): price-time priority, makers and takers, partial fills.
- **Data structures**: the choice between a tree, an array and a hash map shows up directly in latency.
- **Modern C++** (topics 5 and 7): value types, no allocation on the hot path, cache-friendly layout.
- **Engineering discipline**: tests that pin down the rules, a benchmark that reports percentiles honestly, a README that explains trade-offs.

Picture the interview: "You wrote a matching engine? How do you find the best ask after the last order at that price is cancelled? What is your p99 add-order latency, and how did you measure it?" This topic gives you a working answer to each question — every snippet below comes from one header that compiles with `clang++ -std=c++20 -O2 -Wall -Wextra` and passes its tests.

> **Scope note.** This is a learning and portfolio project, not exchange software. A real venue adds persistence, replication, risk checks, auctions, many order types and years of testing.

---

## 2. Requirements and scope

Write the requirements down first; they become your tests.

| Area | In scope (v1) | Out of scope |
|---|---|---|
| Instruments | One symbol per book | Multi-symbol routing |
| Order types | Limit (good-till-cancel), market | Stop, iceberg, post-only, auctions |
| Operations | Add, cancel, reduce quantity | Price amend that keeps priority |
| Priority | **Price-time**: best price first, then oldest first | Pro-rata matching |
| Prices | Integer **ticks** in a fixed range | Floating-point prices |
| Output | A list of trades per incoming order | Market data feed, persistence |
| Threading | Single-threaded core | Lock-free multi-producer input |

Two definitions you will use constantly:

- The **maker** is the resting order already on the book; the **taker** is the incoming order that crosses the spread and trades against it. The trade prints at the **maker's price**.
- A **tick** is the smallest price step. Storing prices as integer ticks (10000 = $100.00 with a $0.01 tick) avoids floating-point rounding — `0.1 + 0.2 != 0.3` has no place in a matching engine.

Why single-threaded? Real matching engines usually process one symbol's events **sequentially** on one core: the order of events *is* the fairness rule, and a single thread with no locks is both deterministic and fast. Parallelism comes from running many symbols on many cores, with a queue (topic 9's ring buffer) in front of each.

---

## 3. Matching by hand

Before code, run the rules on paper. Prices are in ticks ($0.01).

```text
 ASKS (sell)                 BIDS (buy)
 10010: [A1 qty 4]           9990: [B1 qty 5]
 10000: [A2 qty 4, A3 qty 6] <- A2 arrived before A3
```

Incoming: **BUY 12 @ 10010** (limit), id 5.

1. Best ask is 10000 ≤ 10010, so it crosses. Within 10000, A2 is older: trade **4 @ 10000** (A2 gone). Then A3: trade **6 @ 10000** (A3 gone). Level 10000 is empty, so the best ask moves to 10010.
2. 10010 ≤ 10010 still crosses. A1 has 4; the taker needs 2: trade **2 @ 10010**. A1 keeps 2.
3. The taker is fully filled, so nothing rests.

The taker's average price is (4×10000 + 6×10000 + 2×10010) / 12 = 10001.67 ticks ≈ $100.0167 — better than its 10010 limit, because trades happen at maker prices. The book afterwards: best bid 9990, best ask 10010 with 2 left. Running exactly this sequence through the engine of sections 5–7 prints:

```text
maker 2  4 @ 10000
maker 3  6 @ 10000
maker 1  2 @ 10010
best bid 9990, best ask 10010, ask depth 2
```

> **Common misconception:** "A buy limit at 10010 trades at 10010." It trades at the resting orders' prices, from best to worst, up to its limit. The limit is a worst acceptable price, not the execution price.

---

## 4. Choosing the data structures

The engine needs four operations to be fast: find the best price, append to a price level, remove the oldest order at a level, and find any order by id (for cancel).

| Need | Textbook choice | Low-latency choice (this project) |
|---|---|---|
| Price levels, sorted | `std::map<Price, Level>` — O(log n), one heap node per level | `std::vector<Level>` indexed by `price − min_price` — O(1) |
| Orders inside a level (FIFO) | `std::list<Order>` — heap allocation per order | **Intrusive** doubly linked list: `prev`/`next` stored inside each order |
| Order storage | `new` per order | **Pre-allocated pool** + free list — zero `malloc` after start-up |
| Order id → order | `std::unordered_map` | `std::vector<int32_t>` indexed by id (ids are dense) |
| Best bid / ask | `map.begin()` | Cached `best_bid_` / `best_ask_`, rescanned only when a best level empties |

```text
 asks_ (vector, one Level per tick)          pool_ (vector<Order>, pre-allocated)
 index: ... 10000 10001 ... 10010 ...        slot 7: {id 2, qty 4, prev -1, next 9}
             |                   |           slot 9: {id 3, qty 6, prev  7, next -1}
             v                   v           slot 4: {id 1, qty 4, prev -1, next -1}
       {head 7, tail 9}    {head 4, tail 4}
                                             slot_of_[id] -> slot   (cancel in O(1))
```

An **intrusive list** means the list links live inside the elements, so adding an order to a level allocates nothing: you write two integers. Using **indexes instead of pointers** keeps nodes in one contiguous array (good for the cache, topic 7) and makes the structure trivially copyable.

The trade-off: the array of levels needs a **bounded price range**. For a $100 stock with a 1-cent tick and a ±10% band, that is about 2,000 levels per side — tiny. For BTC with a $0.10 tick over $0–200,000 it is two million levels (see exercise 2), so real engines keep a window around the current price and recentre it, or fall back to a tree for far-away prices.

---

## 5. Code 1: types and memory layout

The core types are plain structs with integer fields: no virtual functions, no pointers, nothing that allocates.

```cpp
using Price = int32_t;    // integer ticks, never floating point
using Qty = int32_t;
using OrderId = uint32_t;

enum class Side : uint8_t { Buy, Sell };

struct Trade {
    OrderId maker, taker;
    Price price;
    Qty qty;
};

struct Order {            // a node of an intrusive doubly linked list
    OrderId id = 0;
    Side side = Side::Buy;
    Price price = 0;
    Qty qty = 0;
    int32_t prev = -1;    // pool index of the previous order, -1 = none
    int32_t next = -1;
};

struct Level {            // all resting orders at one price, oldest first
    int32_t head = -1;
    int32_t tail = -1;
    Qty total = 0;
};
```

The book's state is a handful of vectors, all sized once in the constructor:

```cpp
    Price min_px_, max_px_;
    std::vector<Level> bids_, asks_;   // one slot per tick: O(1) level lookup
    std::vector<Order> pool_;          // pre-allocated order nodes
    std::vector<int32_t> free_;        // free pool slots (stack)
    std::vector<int32_t> slot_of_;     // order id -> pool slot, -1 if not resting
    Price best_bid_, best_ask_;
```

```cpp
    OrderBook(Price min_px, Price max_px, uint32_t max_ids)
        : min_px_(min_px), max_px_(max_px),
          bids_(max_px - min_px + 1), asks_(max_px - min_px + 1),
          pool_(max_ids), slot_of_(max_ids, -1),
          best_bid_(min_px - 1), best_ask_(max_px + 1) {
        free_.reserve(max_ids);

        for (int32_t i = static_cast<int32_t>(max_ids) - 1; i >= 0; --i) free_.push_back(i);
    }
```

The free list is a stack of pool slots. Taking a slot is `back()` + `pop_back()`; returning one is `push_back()` into capacity reserved up front — no allocation on the hot path. `slot_of_` maps an order id straight to its slot; this assumes ids are dense integers below `max_ids`, which is true when the engine assigns them. With client-chosen ids you would use a hash map with `reserve()`d capacity instead.

---

## 6. Code 2: matching and resting

The public entry points validate input, then share one matching loop:

```cpp
    // Limit order: match what crosses, rest the remainder. False = rejected.
    bool add_limit(OrderId id, Side side, Price px, Qty qty, std::vector<Trade>& out) {
        if (px < min_px_ || px > max_px_ || qty <= 0) return false;
        if (id >= slot_of_.size() || slot_of_[id] >= 0) return false;  // unknown or live id

        qty = match(id, side, px, qty, out);

        if (qty > 0) rest(id, side, px, qty);

        return true;
    }

    // Market order: match at any price, never rests (unfilled part is dropped).
    void add_market(OrderId id, Side side, Qty qty, std::vector<Trade>& out) {
        match(id, side, side == Side::Buy ? max_px_ : min_px_, qty, out);
    }
```

`match` walks the opposite side from the best price inward, and within each level from the oldest order (`head`) forward — that is price-time priority in eight lines:

```cpp
    Qty match(OrderId taker, Side side, Price limit, Qty qty, std::vector<Trade>& out) {
        const Side maker_side = side == Side::Buy ? Side::Sell : Side::Buy;

        while (qty > 0) {
            Price px = side == Side::Buy ? best_ask_ : best_bid_;
            bool crosses = side == Side::Buy ? (has_ask() && px <= limit)
                                             : (has_bid() && px >= limit);

            if (!crosses) break;

            Level& lvl = level(maker_side, px);

            while (qty > 0 && lvl.head != -1) {     // oldest order first
                int32_t s = lvl.head;
                Order& m = pool_[s];
                Qty fill = m.qty < qty ? m.qty : qty;
                out.push_back({m.id, taker, px, fill});  // trade at the maker's price
                qty -= fill;

                if (fill == m.qty) {
                    remove(s);                       // may move best_ask_/best_bid_
                } else {
                    m.qty -= fill;
                    lvl.total -= fill;
                }
            }
        }

        return qty;
    }
```

What remains of a limit order is appended at the **tail** of its level, so later arrivals at the same price queue behind it:

```cpp
    void rest(OrderId id, Side side, Price px, Qty qty) {
        int32_t s = free_.back();
        free_.pop_back();
        pool_[s] = Order{id, side, px, qty, -1, -1};
        slot_of_[id] = s;

        Level& lvl = level(side, px);
        pool_[s].prev = lvl.tail;                    // append at the tail: time priority

        if (lvl.tail != -1) {
            pool_[lvl.tail].next = s;
        } else {
            lvl.head = s;
        }

        lvl.tail = s;
        lvl.total += qty;

        if (side == Side::Buy && px > best_bid_) best_bid_ = px;
        if (side == Side::Sell && px < best_ask_) best_ask_ = px;
    }
```

Details worth saying out loud in an interview:

- The trade price is the level price `px`, i.e. the **maker's** price.
- A market order is just a match with the limit set to the edge of the price range, and its remainder is dropped.
- The output vector is owned by the caller and reused, so emitting trades does not allocate either (after the first few calls grow its capacity).

---

## 7. Code 3: cancel, reduce and the best price

Cancel and reduce find the order through `slot_of_` in O(1):

```cpp
    bool cancel(OrderId id) {
        if (id >= slot_of_.size() || slot_of_[id] < 0) return false;

        remove(slot_of_[id]);

        return true;
    }

    // Reduce quantity in place: keeps time priority. (Price change = cancel + new.)
    bool reduce(OrderId id, Qty new_qty) {
        if (id >= slot_of_.size() || slot_of_[id] < 0) return false;

        Order& o = pool_[slot_of_[id]];

        if (new_qty <= 0 || new_qty >= o.qty) return false;

        level(o.side, o.price).total -= o.qty - new_qty;
        o.qty = new_qty;

        return true;
    }
```

Removal unlinks the node in O(1) and, only if it emptied the **best** level, scans outward for the next non-empty level:

```cpp
    void remove(int32_t s) {
        Order& o = pool_[s];
        Level& lvl = level(o.side, o.price);

        if (o.prev != -1) pool_[o.prev].next = o.next; else lvl.head = o.next;
        if (o.next != -1) pool_[o.next].prev = o.prev; else lvl.tail = o.prev;

        lvl.total -= o.qty;
        slot_of_[o.id] = -1;
        free_.push_back(s);

        if (lvl.head == -1) {                        // level emptied: maybe move best
            if (o.side == Side::Buy && o.price == best_bid_) {
                while (best_bid_ >= min_px_ && bids_[best_bid_ - min_px_].head == -1) --best_bid_;
            } else if (o.side == Side::Sell && o.price == best_ask_) {
                while (best_ask_ <= max_px_ && asks_[best_ask_ - min_px_].head == -1) ++best_ask_;
            }
        }
    }
```

The scan is O(distance to the next level), usually a few ticks because liquidity clusters near the touch. If a book can have wide gaps, keep a **bitmap of non-empty levels** and find the next set bit with a count-leading/trailing-zeros instruction — 64 levels per machine word.

Why does `reduce` refuse to *increase* quantity? Exchanges give time priority to the size you queued with. Raising size in place would let you jump the queue with new quantity, so an increase (or any price change) must be a cancel plus a new order at the back of the queue.

> **Interview angle:** "How do you find the next best price after a cancel?" Mention the cached best, the outward scan, its worst case, and the bitmap improvement. Then mention what `std::map` gives you for free (sorted iteration) and what it costs (a heap node per level and pointer chasing).

---

## 8. Tests that pin down the rules

Tests encode the requirements of section 2. A minimal harness with a `CHECK` macro is enough for a portfolio project (use GoogleTest or Catch2 if you prefer). An excerpt of the test file (the other groups and the end of `main` are omitted):

```cpp
static int failures = 0;
#define CHECK(cond) \
    do { if (!(cond)) { std::printf("FAIL line %d: %s\n", __LINE__, #cond); ++failures; } } while (0)

int main() {
    std::vector<Trade> t;

    {   // 2. time priority: the older order at the same price fills first
        OrderBook b(9000, 11000, 100);
        t.clear();
        b.add_limit(1, Side::Sell, 10000, 10, t);
        b.add_limit(2, Side::Sell, 10000, 10, t);
        b.add_limit(3, Side::Buy, 10000, 15, t);
        CHECK(t.size() == 2 && t[0].maker == 1 && t[0].qty == 10);
        CHECK(t[1].maker == 2 && t[1].qty == 5 && b.depth(Side::Sell, 10000) == 5);
    }

    {   // 3. price priority, and the trade prints at the maker's price
        OrderBook b(9000, 11000, 100);
        t.clear();
        b.add_limit(1, Side::Sell, 10010, 4, t);
        b.add_limit(2, Side::Sell, 10000, 4, t);
        b.add_limit(3, Side::Buy, 10010, 6, t);
        CHECK(t.size() == 2 && t[0].maker == 2 && t[0].price == 10000);
        CHECK(t[1].maker == 1 && t[1].price == 10010 && t[1].qty == 2);
    }

    {   // 6. reducing quantity keeps time priority
        OrderBook b(9000, 11000, 100);
        t.clear();
        b.add_limit(1, Side::Sell, 10000, 10, t);
        b.add_limit(2, Side::Sell, 10000, 10, t);
        CHECK(b.reduce(1, 3));
        b.add_limit(3, Side::Buy, 10000, 3, t);
        CHECK(t.size() == 1 && t[0].maker == 1 && t[0].qty == 3);
    }
```

The full file has eight groups: best prices, time priority, price priority and maker price, resting remainder, cancel and best-price update, reduce keeps priority, market orders never rest, and invalid input (out-of-range price, zero quantity, duplicate live id). Built and run:

```text
$ clang++ -std=c++20 -O2 -Wall -Wextra -pthread tests.cpp -o tests && ./tests
all 8 test groups passed
```

Also build the tests with `-fsanitize=address,undefined`: index bugs in an intrusive list are silent at `-O2` and loud under AddressSanitizer. The suite above is clean under both sanitizers.

Two more testing ideas that impress reviewers:

- **Differential testing**: run the same random operation stream through two independent implementations and compare every trade. The benchmark in section 9 does exactly this against a `std::map` version.
- **Invariants after every operation** (in a debug build): best bid < best ask, each level's `total` equals the sum of its orders, every resting id maps back to its own slot.

---

## 9. The benchmark harness

A benchmark needs a **realistic, reproducible workload** and **honest measurement**.

Workload (generated once with `std::mt19937_64` seeded with 42, so both engines see the identical stream of 2,000,000 operations): 55% limit orders within a few ticks of a slowly drifting mid (some cross the spread and trade), 40% cancels of random earlier ids (many already gone, as in real flow), 5% small market orders.

The baseline is the textbook design:

```cpp
// Baseline: the "textbook" design with node-based standard containers.
class MapBook {
    struct Node { OrderId id; Qty qty; };
    using Queue = std::list<Node>;
    struct Loc { Side side; Price px; Queue::iterator it; };

    std::map<Price, Queue, std::greater<Price>> bids_;   // best (highest) first
    std::map<Price, Queue> asks_;                        // best (lowest) first
    std::unordered_map<OrderId, Loc> where_;
```

The timing loop calls the same three methods on either engine:

```cpp
    for (const Op& op : ops) {
        trades.clear();
        auto a = time_each ? clock::now() : clock::time_point{};

        if (op.kind == Kind::Limit) {
            book.add_limit(op.id, op.side, op.px, op.qty, trades);
        } else if (op.kind == Kind::Cancel) {
            book.cancel(op.id);
        } else {
            book.add_market(op.id, op.side, op.qty, trades);
        }

        if (time_each) ns.push_back((clock::now() - a).count());

        n_trades += static_cast<int64_t>(trades.size());

        for (const Trade& t : trades) traded += t.qty;
    }
```

Two passes per engine: one without per-operation timing, for throughput; one timing every operation with `std::chrono::steady_clock`, for percentiles. On one laptop run (Apple M1 Pro, clang 21, `-O2`):

```text
array+pool  46.4 M ops/s   trades 924375  volume 22362803
std::map     9.9 M ops/s   trades 924375  volume 22362803
array+pool p50   41 ns  p99   166 ns  p99.9    250 ns  max   33458 ns
std::map   p50   84 ns  p99   542 ns  p99.9    875 ns  max 1614375 ns
```

How to read this honestly:

- Both engines produced **exactly the same 924,375 trades and volume** — the differential test passed, so the speed comparison is apples to apples.
- Throughput: about **4.7×** faster on this machine and workload. Your numbers will differ with CPU, compiler and workload; quote them as "on my machine", with the spec.
- The per-op numbers come in steps of about 42 ns (41, 84, 166, 250…). That is the **timer resolution** of `steady_clock` on this machine, not the engine. A "p50 of 41 ns" really means "under one clock tick"; the throughput figure (46.4 M ops/s ≈ 22 ns per op on average) is the better guide for very short operations. On x86 Linux you would get finer resolution.
- The **max** values (33 µs, 1.6 ms) are mostly the operating system interrupting the thread, plus `std::map`'s allocations. Tails like this are why trading systems pin threads to isolated cores (topic 9).
- Timing every op adds the cost of two clock reads to each measurement; report that the harness has overhead.

---

## 10. Optimisation steps, in order

The order in which you optimise matters as much as the tricks. A sensible sequence for this project:

1. **Correct first**: the `std::map` version, with tests. Keep it forever as the differential-test oracle.
2. **Integer ticks**: no floating point in prices or quantities.
3. **Array of levels**: O(1) price lookup, contiguous memory.
4. **Pool + intrusive list**: no allocation per order; nodes live in one array.
5. **Dense id → slot vector** instead of a hash map, when ids allow it.
6. **Reuse output buffers** (the `trades` vector) instead of returning new vectors.
7. **Measure after each step** with the same seeded workload; keep a table in the README.

Further steps, only when the profiler says so: a bitmap for best-price search; storing hot fields (price, qty, next) separately from cold ones (client id, timestamps); `[[likely]]`/`[[unlikely]]` on the validation branches; pinning the thread and pre-faulting memory at start-up; a lock-free SPSC queue in front of the engine. Profile with `perf` (Linux) or Instruments (macOS) rather than guessing.

> **Common misconception:** "`std::map` is O(log n), so it is fine." Big-O hides constants. Each map node and list node is a separate heap allocation scattered in memory; following pointers between them costs cache misses (topic 7). The array version wins mainly on memory layout, not on asymptotics.

---

## 11. The Rust version and presenting it on GitHub

### Notes on a Rust port

The same design maps naturally to Rust (topic 6). Indexes instead of pointers are especially idiomatic, because they sidestep the borrow checker's objections to self-referential linked lists:

```rust
#[derive(Clone, Copy, PartialEq, Eq)]
enum Side { Buy, Sell }

#[derive(Clone, Copy)]
struct Order { id: u32, side: Side, price: i32, qty: i32, prev: Option<u32>, next: Option<u32> }

#[derive(Clone, Copy, Default)]
struct Level { head: Option<u32>, tail: Option<u32>, total: i32 }

struct OrderBook {
    bids: Vec<Level>,
    asks: Vec<Level>,
    pool: Vec<Order>,          // pre-allocated, like the C++ pool
    free: Vec<u32>,
    slot_of: Vec<Option<u32>>, // order id -> pool slot
    best_bid: i32,
    best_ask: i32,
}
```

`Option<u32>` replaces the `-1` sentinel and makes "no next order" impossible to forget. Rust is not installed in this course's environment, so this snippet has been checked by reading only; write the rest with `cargo test` and benchmark with the `criterion` crate. Expect performance in the same range as C++ for the same layout.

### Presenting it

A reviewer spends about two minutes on your repository. Make them count:

```text
orderbook/
  README.md          what it does, rules, design diagram, benchmark table, limitations
  include/orderbook.hpp
  tests/tests.cpp    + a sanitizer build
  bench/bench.cpp    seeded workload, std::map baseline, percentile output
  docs/design.md     data-structure choices and the optimisation log
  .github/workflows/ci.yml   build + tests + ASan/UBSan on every push
```

In the README: the matching rules in one table, a benchmark table **with the machine and compiler**, a clear "not production software" note, and a "what I would do next" list (bitmap best-price search, ITCH-style message replay, multi-symbol sharding). That list shows judgement — the thing interviews are really testing.

---

## 12. Practice exercises

### Exercise 1 — Match by hand

Bids: 10000 `[B1 qty 3]`, 9995 `[B2 qty 2, B3 qty 5]` (B2 older). Incoming **SELL 7 @ 9990**. List the trades and the book afterwards.

**Answer:** Best bid 10000 ≥ 9990: **3 @ 10000** with B1. Next level 9995: **2 @ 9995** with B2, then **2 @ 9995** with B3 (B3 keeps 3). Filled 7, nothing rests. Running it through the engine prints:

```text
maker 1  3 @ 10000
maker 2  2 @ 9995
maker 3  2 @ 9995
best bid 9995, bid depth 3, has ask 0
```

### Exercise 2 — Size the level array

`sizeof(Level)` is 12 bytes here. How much memory do the two level arrays need for BTC with a $0.10 tick over $0–$200,000?

**Answer:** 200,000 / 0.10 = 2,000,000 ticks, plus one = 2,000,001 levels per side. 2,000,001 × 12 B ≈ **24 MB per side, 48 MB for both** — mostly cold memory. Better: a window of, say, ±5% around the current price (about 64,000 levels at $64,000), recentred when the price drifts, with far-away orders in a fallback tree.

### Exercise 3 — Find the infinite loop

A teammate deletes the "level emptied: maybe move best" block from `remove()`. Which test hangs, and why?

**Answer:** After the last order at the best ask is filled or cancelled, `best_ask_` still points at the empty level. In `match`, `crosses` is still true, the inner loop does nothing because `head == -1`, and `while (qty > 0)` repeats forever. Test group 3 is the first to hang: its buy empties level 10000 and then spins on it (verified by deleting the block and running the suite). A hang is worse than a crash in production: the engine stops processing silently.

### Exercise 4 — Add an IOC order

Add an **immediate-or-cancel** limit order: trade whatever crosses now, never rest the remainder.

**Answer:** It is `add_limit` without the `rest` call:

```cpp
    // Immediate-or-cancel: trade what crosses now, drop the rest.
    bool add_ioc(OrderId id, Side side, Price px, Qty qty, std::vector<Trade>& out) {
        if (px < min_px_ || px > max_px_ || qty <= 0) return false;

        match(id, side, px, qty, out);

        return true;
    }
```

With one SELL 3 @ 10000 resting, `add_ioc(2, Side::Buy, 10000, 5, t)` produced one trade of 3 and left no bid — the unfilled 2 were dropped (output: `IOC trades 1, filled 3, rests? no`).

### Exercise 5 — Read the benchmark

A friend's README says "p50 add-order latency: 41 ns" from a `steady_clock` loop on an M1 laptop. What would you ask?

**Answer:** What is the timer resolution? Here it is about 42 ns, so 41 ns means "below one tick", not a measurement. Ask for batch timing (total time ÷ operations: 1 / 46.4 M ≈ 22 ns average here), the workload description and seed, the machine and compiler, and whether percentiles include timer overhead.

### Exercise 6 — Why not `double`? (interview)

"Why store prices as integers instead of `double`?"

**Answer:** Binary floating point cannot represent most decimal prices exactly (`0.1 + 0.2 != 0.3`), so two orders at "the same" price could land in different levels, and equality checks become fragile. Integer ticks are exact, compare in one instruction, and index the level array directly. Convert to decimals only at the edges (parsing input, publishing output).

---

## 13. Summary

- A matching engine applies **price-time priority**: best price first, oldest first within a price; trades print at the **maker's price**.
- Write requirements first; they become the **tests**. Keep the core **single-threaded** and deterministic per symbol.
- Low-latency layout: **integer ticks**, an **array of levels**, an **intrusive list** in a **pre-allocated pool**, a dense **id → slot** map, cached best prices.
- Cancel is O(1); the best price is rescanned only when the best level empties (a **bitmap** helps for sparse books).
- **Differential testing** against a simple `std::map` engine catches logic bugs; sanitizers catch index bugs.
- Benchmark with a **seeded workload**, report **throughput and percentiles**, state the machine, and know your **timer resolution**.
- On one laptop run the array+pool engine did about 46 M ops/s versus about 10 M for `std::map`, with identical trades.
- Present it like a product: README with rules, diagram, benchmark table, limitations and next steps; CI with sanitizers.

### Key terms

| Term | Plain meaning |
|---|---|
| Matching engine | Code that pairs incoming orders with resting ones |
| Price-time priority | Better price first; at equal price, earlier order first |
| Maker / taker | Resting order / incoming order that trades against it |
| Tick | Smallest price step, stored as an integer |
| Intrusive list | Linked list whose links live inside the elements |
| Object pool | Memory for objects allocated once, then reused |
| Differential testing | Comparing two implementations on the same inputs |
| Timer resolution | Smallest time step a clock can show |

### Further reading

- Topic 24 of this course (market microstructure) for the order types and book vocabulary.
- Nasdaq TotalView-ITCH specification — a real binary order-book message format to replay through your engine.
- *Trading and Exchanges* by Larry Harris — how markets and matching rules work.

Next: **topic 40 — project: an event-driven backtester and paper-trading system on AWS**.
