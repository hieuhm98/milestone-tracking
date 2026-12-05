# Memory Layout and CPU Caches

## 1. Why memory layout decides latency

A team profiles their market-data handler. The code is clean C++: no allocation on the hot path, no virtual calls, integer prices. Yet updating the book takes hundreds of nanoseconds on bad days. The culprit is not the instructions — it is **where the data sits in memory**. The book is a `std::map` of price levels, each level a separate heap node, and every lookup jumps to a new, cold part of memory. Rewriting it as a flat array of levels indexed by tick (topic 05, section 11) makes the same logic several times faster without changing a single formula.

The reason: a modern CPU core can do several additions per nanosecond, but fetching one value from main memory takes on the order of **100 ns**. Performance is mostly about **keeping the data the CPU needs close to it**. That is what this topic is about:

- the **memory hierarchy** (registers, L1/L2/L3 caches, RAM) and how slow each level is,
- **cache lines** and **locality**: why touching memory in order is fast,
- layout choices: **AoS vs SoA**, **padding and alignment**,
- multi-core traps: **false sharing** and **NUMA**,
- and a non-memory effect that behaves the same way: **branch prediction**.

Every C++ program was compiled with `clang++ -std=c++20 -O2` and run on one laptop (Apple M1 Pro). The *shape* of the results holds on any modern CPU; the exact numbers will differ on yours, and on an x86 server.

> **Interview angle:** "Why is iterating a `std::vector` faster than a `std::list` when both are O(n)?" Big-O counts operations; it ignores that every list node is a separate allocation, so each step is a likely cache miss, while the vector streams contiguous memory that the hardware prefetches. Expect this question in some form.

---

## 2. The memory hierarchy

The CPU keeps copies of recently used memory in small, fast **caches**. Each level is bigger and slower than the one above:

```text
   core ── registers        ~ a few hundred bytes   ~0.3 ns (1 cycle)
     │
     ├── L1 data cache      32–128 KB per core       ~1 ns    (3–5 cycles)
     ├── L2 cache           0.5–16 MB                ~3–15 ns
     ├── L3 / last-level    8–100+ MB, shared         ~10–40 ns
     │
   DRAM (main memory)       GBs                       ~60–120 ns
     │
   NVMe SSD / network       TBs / remote              10–100 µs and up
```

These are typical ranges, not exact numbers — they vary by chip. On x86 servers each core usually has its own L1 and L2 and all cores share an L3. Apple's M1 Pro used here has a large L1 (128 KB data per performance core), an L2 shared by a cluster of cores (12 MB), and a system-level cache instead of a classic L3.

Useful mental model: a cache miss to RAM costs about as long as **a few hundred simple instructions**. A tick-to-trade budget of 1–2 µs is only 10–20 RAM misses.

Two more terms you'll meet:

- A **cache hit** means the data was already in that cache level; a **cache miss** means the CPU had to go further down.
- The **working set** is the memory your hot loop actually touches. If it fits in L1/L2, everything is fast; once it spills out, speed drops in steps.

---

## 3. Measuring the hierarchy yourself

To see each level, we need loads the CPU **cannot overlap**. The trick is **pointer chasing**: build an array where each element holds the index of the next element to visit, in a random cycle. Each load depends on the previous one, so the time per step is the pure latency of whichever level the array fits in.

```cpp
#include <chrono>
#include <cstdio>
#include <numeric>
#include <random>
#include <vector>

// Walk a random cycle through an array: every load depends on the previous one,
// so the CPU cannot overlap them and we see the true latency of each cache level.
double ns_per_load(std::size_t bytes) {
    std::size_t n = bytes / sizeof(std::size_t);
    std::vector<std::size_t> order(n), next(n);
    std::iota(order.begin(), order.end(), 0);
    std::shuffle(order.begin() + 1, order.end(), std::mt19937_64(42));

    for (std::size_t i = 0; i < n; ++i) next[order[i]] = order[(i + 1) % n];

    const std::size_t steps = 20'000'000;
    std::size_t p = 0;
    auto t0 = std::chrono::steady_clock::now();

    for (std::size_t i = 0; i < steps; ++i) p = next[p];

    auto t1 = std::chrono::steady_clock::now();

    if (p == n) std::printf("impossible\n");   // use p so the loop is kept

    return std::chrono::duration<double, std::nano>(t1 - t0).count() / steps;
}

int main() {
    for (std::size_t kb : {16, 64, 256, 1024, 4096, 16384, 65536, 262144}) {
        std::printf("%8zu KB : %6.2f ns per load\n", kb, ns_per_load(kb * 1024));
    }
}
```

One laptop run:

```text
      16 KB :   1.65 ns per load
      64 KB :   1.65 ns per load
     256 KB :   4.80 ns per load
    1024 KB :   6.94 ns per load
    4096 KB :  11.84 ns per load
   16384 KB :  71.61 ns per load
   65536 KB : 136.05 ns per load
  262144 KB : 126.56 ns per load
```

Read it as a staircase:

| Working set | ns per load | Where the data lives |
|---|---|---|
| 16–64 KB | ~1.7 | L1 (128 KB on this core) |
| 256 KB – 4 MB | ~5–12 | L2 (12 MB) |
| 16 MB | ~72 (39 on another run) | Straddles the edge of L2: system cache and DRAM; noisy |
| 64–256 MB | ~130 | DRAM, plus TLB misses (section 10) |

From the fastest to the slowest step is roughly **80×**. The same algorithm, the same number of instructions — only the size of the data changed.

> **Try it yourself:** add sizes between 4 MB and 16 MB (6, 8, 12 MB) and find where the L2 step really happens on your machine.

---

## 4. Cache lines and locality

Caches don't move single bytes. They move fixed-size blocks called **cache lines** — **64 bytes** on x86 and most ARM server chips. (Apple M-series chips report 128 bytes: `sysctl hw.cachelinesize` printed `128` on this laptop.) When you read one `double`, the CPU fetches the whole line around it; the neighbouring 7 `double`s arrive for free.

That gives two kinds of **locality** to exploit:

- **Spatial locality**: after using an address, you soon use the addresses next to it. Arrays walked in order are ideal.
- **Temporal locality**: after using an address, you soon use it again. Small hot data stays in L1.

The classic demonstration: a matrix of returns, 4096 instruments × 4096 time steps, stored **row-major** (row after row in one vector, element `(r, c)` at `r * N + c`). Summing it row by row walks memory in order; summing column by column jumps `N * 8 = 32 KB` on every step.

```cpp
#include <chrono>
#include <cstdio>
#include <vector>

// A matrix of returns: 4096 instruments (rows) x 4096 time steps (columns),
// stored row-major in one contiguous vector: element (r, c) is at r * N + c.
constexpr std::size_t N = 4096;

template <typename F>
double time_ms(F&& f) {
    auto t0 = std::chrono::steady_clock::now();
    f();

    return std::chrono::duration<double, std::milli>(std::chrono::steady_clock::now() - t0).count();
}

int main() {
    std::vector<double> m(N * N);

    for (std::size_t i = 0; i < m.size(); ++i) m[i] = (i % 7) * 0.001;

    double s1 = 0, s2 = 0;

    double row_ms = time_ms([&] {                 // walk memory in order
        for (std::size_t r = 0; r < N; ++r)
            for (std::size_t c = 0; c < N; ++c) s1 += m[r * N + c];
    });

    double col_ms = time_ms([&] {                 // jump N * 8 = 32 KB every step
        for (std::size_t c = 0; c < N; ++c)
            for (std::size_t r = 0; r < N; ++r) s2 += m[r * N + c];
    });

    std::printf("matrix: %zu MB\n", m.size() * sizeof(double) >> 20);
    std::printf("row-by-row:       %7.1f ms (sum %.3f)\n", row_ms, s1);
    std::printf("column-by-column: %7.1f ms (sum %.3f)\n", col_ms, s2);
    std::printf("slowdown: %.1fx\n", col_ms / row_ms);
}
```

```text
matrix: 128 MB
row-by-row:          20.7 ms (sum 50331.645)
column-by-column:    78.9 ms (sum 50331.645)
slowdown: 3.8x
```

Same 16.8 million additions, same answer, ~3.8× slower. Row-by-row uses every byte of each fetched line; column-by-column uses 8 bytes of each line and must come back for the rest much later, by which time the line has been evicted. (The gap is "only" ~4× because the row loop is itself limited by the chain of dependent floating-point additions — topic 08 shows how to break that chain.)

The lesson generalises: **store data in the order you will read it**. NumPy arrays (topic 02) are row-major by default (`order='C'`); pandas stores each column as its own array, which is why column operations are fast and row-wise `apply` is slow.

---

## 5. Prefetching and memory-level parallelism

If RAM is ~130 ns away, how did the row-by-row loop manage ~1.2 ns per element? Two mechanisms:

1. **Hardware prefetching.** The CPU watches the addresses you load. When it sees a pattern — sequential, or a constant stride — it starts fetching the next lines *before* you ask. Sequential access is the easiest pattern of all.
2. **Memory-level parallelism.** An out-of-order core can have many independent cache misses in flight at once (often 10–20+ per core). If the next address does not depend on the previous load, the waits overlap.

Pointer chasing (section 3) defeats both: the next address is unknown until the current load returns. Random but *independent* loads defeat only the prefetcher:

```cpp
#include <algorithm>
#include <chrono>
#include <cstdint>
#include <cstdio>
#include <numeric>
#include <random>
#include <vector>

int main() {
    const std::size_t n = 16'000'000;                 // 16M prices * 8 B = 128 MB
    std::vector<std::int64_t> px(n);
    std::vector<std::uint32_t> seq_idx(n), rnd_idx(n);

    for (std::size_t i = 0; i < n; ++i) px[i] = 650'000 + static_cast<std::int64_t>(i % 50);

    std::iota(seq_idx.begin(), seq_idx.end(), 0u);
    rnd_idx = seq_idx;
    std::shuffle(rnd_idx.begin(), rnd_idx.end(), std::mt19937(42));

    auto run = [&](const std::vector<std::uint32_t>& idx, const char* label) {
        auto t0 = std::chrono::steady_clock::now();
        std::int64_t sum = 0;

        for (std::uint32_t i : idx) sum += px[i];      // same elements, different order

        auto t1 = std::chrono::steady_clock::now();
        std::printf("%-11s %6.2f ns per element (sum %lld)\n", label,
                    std::chrono::duration<double, std::nano>(t1 - t0).count() / n, (long long)sum);
    };

    run(seq_idx, "sequential:");
    run(rnd_idx, "random:");
}
```

```text
sequential:   0.36 ns per element (sum 10400392000000)
random:       4.06 ns per element (sum 10400392000000)
```

Three access patterns over memory far bigger than the caches:

| Pattern | ns per element | Why |
|---|---|---|
| Sequential | ~0.4 | Prefetcher streams lines ahead; whole lines used |
| Random, independent | ~4 | No prefetch, but many misses overlap |
| Random, dependent (pointer chase) | ~130 | One miss at a time |

That last row is what a linked list, a tree (`std::map`) or a hash table with chained nodes does on every lookup when it does not fit in cache. In a trading system, the order book, the order-id → order lookup and the instrument table are exactly such structures — design them to be **flat and contiguous**.

Compilers also offer `__builtin_prefetch(addr)` to request a line early. It helps occasionally (e.g. prefetching the next message's book level while finishing the current one), but measure: the hardware prefetcher is usually better at regular patterns.

---

## 6. AoS vs SoA: lay out data for the query

Suppose you hold 4 million live orders and frequently ask "how much quantity is still open?". Two layouts:

- **Array of Structs (AoS)**: `std::vector<Order>`, one 64-byte record per order. Natural for object-oriented code.
- **Struct of Arrays (SoA)**: one array per field — all quantities together, all filled amounts together. This is a **columnar** layout, like pandas, Arrow and Parquet (topic 03).

```text
AoS  [id|px|qty|filled|ts|trader|venue|symbol][id|px|qty|filled|ts|...]...
       each 64-byte line holds ONE order; the query needs 16 of its 64 bytes

SoA  qty:    [q0|q1|q2|q3|q4|q5|q6|q7][q8|...]      8 orders per 64-byte line
     filled: [f0|f1|f2|f3|f4|f5|f6|f7][f8|...]
```

```cpp
#include <chrono>
#include <cstdint>
#include <cstdio>
#include <vector>

// Array of Structs: one 64-byte record per order
struct Order {
    std::int64_t id;
    std::int64_t price_ticks;
    std::int64_t qty;
    std::int64_t filled;
    std::int64_t ts_ns;
    std::int32_t trader;
    std::int32_t venue;
    char symbol[16];
};
static_assert(sizeof(Order) == 64);

// Struct of Arrays: one array per field
struct Orders {
    std::vector<std::int64_t> id, price_ticks, qty, filled, ts_ns;
};

int main() {
    const std::size_t n = 4'000'000;
    std::vector<Order> aos(n);
    Orders soa;

    for (auto* v : {&soa.id, &soa.price_ticks, &soa.qty, &soa.filled, &soa.ts_ns}) v->resize(n);

    for (std::size_t i = 0; i < n; ++i) {
        aos[i].qty = soa.qty[i] = static_cast<std::int64_t>(i % 100);
        aos[i].filled = soa.filled[i] = static_cast<std::int64_t>(i % 30);
    }

    // Question: how much quantity is still open (qty - filled) across all orders?
    for (int rep = 0; rep < 3; ++rep) {
        auto t0 = std::chrono::steady_clock::now();
        std::int64_t open_aos = 0;

        for (const Order& o : aos) open_aos += o.qty - o.filled;

        auto t1 = std::chrono::steady_clock::now();
        std::int64_t open_soa = 0;

        for (std::size_t i = 0; i < n; ++i) open_soa += soa.qty[i] - soa.filled[i];

        auto t2 = std::chrono::steady_clock::now();
        auto ms = [](auto d) { return std::chrono::duration<double, std::milli>(d).count(); };
        std::printf("AoS %.2f ms, SoA %.2f ms (open %lld == %lld)\n",
                    ms(t1 - t0), ms(t2 - t1), (long long)open_aos, (long long)open_soa);
    }
}
```

```text
AoS 18.58 ms, SoA 1.09 ms (open 140000100 == 140000100)
AoS 6.16 ms, SoA 1.57 ms (open 140000100 == 140000100)
AoS 5.55 ms, SoA 1.45 ms (open 140000100 == 140000100)
```

The first repetition can be slower (pages and caches still cold; another run did not show it). Warm, SoA is ~3.8× faster — and the arithmetic explains it: AoS drags 4M × 64 B = **256 MB** through the caches; SoA reads two arrays of 4M × 8 B = **64 MB**, a quarter as much. SoA arrays of plain numbers are also exactly what SIMD wants (topic 08).

When AoS wins: when you use **most fields of one record together** — e.g. the matching engine processing one order at a time (id, price, qty, side, timestamp). Real systems mix both, and a common compromise is **hot/cold splitting**: keep the fields the hot path touches in a compact struct, move rarely used ones (client tags, text, audit info) into a separate array indexed by the same id.

---

## 7. Padding and alignment

Each type has an **alignment**: an `int64_t` or `double` must sit at an address divisible by 8, an `int32_t` by 4. The compiler inserts invisible **padding** bytes between fields to respect it, and rounds the struct size up to a multiple of its largest alignment (so that arrays of the struct stay aligned).

```cpp
#include <cstddef>
#include <cstdint>
#include <cstdio>

struct FillBad {            // fields in "natural" order
    char side;              // 'B' or 'S'
    std::int64_t price_ticks;
    std::int32_t qty;
    bool is_maker;
    std::int64_t ts_ns;
};

struct FillGood {           // same fields, largest first
    std::int64_t price_ticks;
    std::int64_t ts_ns;
    std::int32_t qty;
    char side;
    bool is_maker;
};

int main() {
    std::printf("FillBad : size %zu, align %zu | offsets side=%zu price=%zu qty=%zu maker=%zu ts=%zu\n",
                sizeof(FillBad), alignof(FillBad), offsetof(FillBad, side), offsetof(FillBad, price_ticks),
                offsetof(FillBad, qty), offsetof(FillBad, is_maker), offsetof(FillBad, ts_ns));
    std::printf("FillGood: size %zu, align %zu | offsets price=%zu ts=%zu qty=%zu side=%zu maker=%zu\n",
                sizeof(FillGood), alignof(FillGood), offsetof(FillGood, price_ticks), offsetof(FillGood, ts_ns),
                offsetof(FillGood, qty), offsetof(FillGood, side), offsetof(FillGood, is_maker));
    std::printf("1M fills: %zu MB vs %zu MB\n", sizeof(FillBad), sizeof(FillGood));   // N bytes x 1e6 = N MB
}
```

```text
FillBad : size 32, align 8 | offsets side=0 price=8 qty=16 maker=20 ts=24
FillGood: size 24, align 8 | offsets price=0 ts=8 qty=16 side=20 maker=21
1M fills: 32 MB vs 24 MB
```

Draw `FillBad` by hand:

```text
offset: 0    1 ........ 7  8 ............ 15  16 .. 19  20  21 .. 23  24 ........... 31
        side [7 B padding]  price_ticks        qty       mkr [3 B pad]  ts_ns
```

11 of its 32 bytes are padding. Sorting fields from largest to smallest alignment removes almost all of it: 24 bytes, 25% less memory and 25% more fills per cache line, for free. The rule of thumb: **order fields by decreasing size**, then check with `sizeof` and a `static_assert`.

Related tools:

- `alignas(64)` forces an object to start on a 64-byte boundary — used to put a hot struct at the start of a cache line, or to keep two objects on separate lines (next section).
- `#pragma pack` / `__attribute__((packed))` removes padding, e.g. to map a binary exchange message byte-for-byte. Fields may then be misaligned, which is slower on some CPUs and dangerous if you take their address; copy them out with `memcpy` instead.
- Wire formats (ITCH, SBE — topic 11) are designed with fixed offsets so that decoding is just reading fields at known positions.

---

## 8. False sharing

Caches keep cores consistent with a **coherence protocol** (MESI and its variants): a cache line can be in many cores' caches for reading, but a core that wants to *write* must own the line exclusively, which invalidates the other copies. Ownership moves per **line**, not per variable.

**False sharing** happens when two threads write to *different* variables that happen to sit on the *same* cache line. Logically they share nothing; physically the line ping-pongs between the cores on every write.

```cpp
#include <atomic>
#include <chrono>
#include <cstdio>
#include <thread>

// Two threads, each updating ITS OWN counter (e.g. messages handled per feed).
struct Packed {
    std::atomic<long> a{0};
    std::atomic<long> b{0};            // 8 bytes after `a`: same cache line
};

struct Padded {
    alignas(128) std::atomic<long> a{0};
    alignas(128) std::atomic<long> b{0};   // its own 128-byte block
};

template <typename T>
double run_ms() {
    T c;
    const long iters = 50'000'000;
    auto t0 = std::chrono::steady_clock::now();
    std::thread t1([&] { for (long i = 0; i < iters; ++i) c.a.fetch_add(1, std::memory_order_relaxed); });
    std::thread t2([&] { for (long i = 0; i < iters; ++i) c.b.fetch_add(1, std::memory_order_relaxed); });
    t1.join();
    t2.join();
    auto t3 = std::chrono::steady_clock::now();

    if (c.a + c.b != 2 * iters) std::printf("lost updates!\n");

    return std::chrono::duration<double, std::milli>(t3 - t0).count();
}

int main() {
    std::printf("sizeof(Packed)=%zu sizeof(Padded)=%zu\n", sizeof(Packed), sizeof(Padded));

    for (int rep = 0; rep < 3; ++rep) {
        std::printf("packed %.0f ms, padded %.0f ms\n", run_ms<Packed>(), run_ms<Padded>());
    }
}
```

```text
sizeof(Packed)=16 sizeof(Padded)=256
packed 842 ms, padded 168 ms
packed 658 ms, padded 216 ms
packed 977 ms, padded 143 ms
```

Same work, no shared variables, yet the packed version is **3–7× slower** and noisy from run to run. Where this bites in trading systems:

- per-thread statistics in one array (`long msgs[NUM_THREADS]`),
- the **head and tail indices of a ring buffer** (producer writes one, consumer the other — topic 09 pads them apart),
- a "latest price" written by the feed thread next to a flag written by the strategy thread.

The fix is padding: `alignas(64)` on x86; 128 is the safer choice on Apple Silicon and some other chips. C++17 offers `std::hardware_destructive_interference_size` for this, but compilers pick conservative values — this laptop's clang reports 256 — so many teams just hard-code 64 or 128 for their target hardware.

> **Common misconception:** "`std::atomic` makes it fast because there is no lock." Atomics guarantee correctness, not speed. Two threads hammering atomics on the same cache line still serialise on that line, whether or not the variables are the same.

---

## 9. Branch prediction

Modern CPUs run far ahead of the current instruction. At every `if`, they **predict** which way it will go and keep executing speculatively. A correct guess costs nothing; a **misprediction** throws away the speculative work, typically 10–20 cycles (a few ns). The predictor learns patterns: a branch that is always true, or alternates regularly, is predicted almost perfectly; a branch that depends on random data is wrong about half the time.

```cpp
#include <algorithm>
#include <chrono>
#include <cstdio>
#include <random>
#include <vector>

struct Tick { int price_change; int qty; };

// Upticks and downticks take different code paths. The empty asm stands in for
// real work on one path and stops the compiler from turning the `if` into a
// branch-free select, so the CPU really has to predict the branch.
long long process(const std::vector<Tick>& ticks) {
    long long up_volume = 0, other_volume = 0;

    for (const Tick& t : ticks) {
        if (t.price_change > 0) {
            asm volatile("");
            up_volume += t.qty;
        } else {
            other_volume += t.qty;
        }
    }

    return up_volume - other_volume;          // net uptick volume
}

int main() {
    std::mt19937 rng(42);
    std::uniform_int_distribution<int> chg(-5, 5), q(1, 100);
    std::vector<Tick> ticks(20'000'000);

    for (Tick& t : ticks) t = {chg(rng), q(rng)};

    auto run = [&](const char* label) {
        auto t0 = std::chrono::steady_clock::now();
        long long r = process(ticks);
        auto t1 = std::chrono::steady_clock::now();
        std::printf("%-9s %.2f ns per tick (result %lld)\n", label,
                    std::chrono::duration<double, std::nano>(t1 - t0).count() / ticks.size(), r);
    };

    run("random:");
    std::sort(ticks.begin(), ticks.end(), [](const Tick& a, const Tick& b) { return a.price_change < b.price_change; });
    run("sorted:");
}
```

```text
random:   4.28 ns per tick (result -91819937)
sorted:   0.52 ns per tick (result -91819937)
```

Same ticks, same result, **~8× faster** once sorted, because the branch becomes "false, false, …, false, true, true, …" — trivially predictable. With random price changes the branch is taken 5 times out of 11 and is mispredicted constantly.

An honest note: the first version of this benchmark, without the `asm volatile("")` line, showed **no difference at all**. At `-O2` the compiler had turned the `if` into **branch-free** code (a conditional select), which has no branch to mispredict. That is the practical takeaway:

- Simple `if`s on data are often made branch-free by the compiler; check the assembly (Compiler Explorer, godbolt.org) before "optimising".
- You can write branch-free code yourself: `up_volume += (t.price_change > 0) * t.qty;`.
- For truly unpredictable branches in hot paths (e.g. a side check on random order flow), arrange data so outcomes cluster, or move rare cases (errors, risk rejects) out of the main path. C++20 `[[likely]]` / `[[unlikely]]` hint the compiler's code layout; they do not train the hardware predictor.

---

## 10. TLBs, pages and NUMA

Two more layers sit between your pointer and the data.

**Virtual memory and the TLB.** Programs use virtual addresses, which the CPU translates to physical ones in units of **pages** (4 KB on x86 Linux; 16 KB on Apple Silicon macOS). Recent translations are cached in the **TLB** (translation lookaside buffer), which holds only a limited number of entries. A working set spread over many pages causes **TLB misses**, each needing a walk through page tables in memory — part of why the 64–256 MB rows of section 3 cost ~130 ns. Low-latency systems often use **huge pages** (2 MB or 1 GB on x86 Linux) for big tables such as order books or ring buffers, so far fewer TLB entries cover the same memory.

Related practice from topic 05: **pre-fault** memory at start-up (touch every page) so the first real message does not pay for the OS mapping a page in.

**NUMA (Non-Uniform Memory Access).** Servers with two or more CPU sockets attach part of the RAM to each socket. A core reading memory attached to *its own* socket is faster than reading the other socket's memory across the interconnect.

```text
  Socket 0                        Socket 1
  [cores 0-15]  <-- interconnect -->  [cores 16-31]
  [local RAM 0]                    [local RAM 1]

  core 3 reading RAM 0 : local  (fast)
  core 3 reading RAM 1 : remote (slower, and shares interconnect bandwidth)
```

Linux by default places a page on the node of the thread that **first touches** it. Practical rules for a trading box:

- **Pin** each hot thread to a core (`taskset`, `pthread_setaffinity_np`) and keep the threads of one pipeline on one socket.
- Allocate and first-touch each thread's data **from that thread**, or bind explicitly (`numactl --cpunodebind=0 --membind=0 ./engine`).
- Put the network card's interrupts and the thread that reads it on the socket the NIC is attached to.
- Check the layout with `lscpu` and `numactl --hardware`.

Laptops (including this M1 Pro) are single-node, so you can't measure NUMA effects here; on a dual-socket colocation server they are real and worth testing.

---

## 11. Applying it to trading data structures

A checklist that turns this topic into design decisions:

| Structure | Cache-unfriendly version | Cache-friendly version |
|---|---|---|
| Order book levels | `std::map<price, Level>`: one node per level, pointer chasing | Array indexed by `tick - base` (topic 05), or sorted vector of levels |
| Orders at a level | `std::list<Order>` of heap nodes | Intrusive list over a pre-allocated pool (indices, not pointers) |
| Order-id lookup | `std::unordered_map` with chained nodes | Open-addressing hash table in one flat array, or ids that *are* array indices |
| Tick history for research | Vector of 100-byte tick objects | Columnar arrays (SoA): timestamps, prices, sizes — Arrow/Parquet on disk |
| Per-thread counters | `long stats[threads]` | One `alignas(64/128)` struct per thread |
| Queue between threads | Mutex + `std::deque` | Pre-allocated ring buffer, head/tail on separate lines (topic 09) |

And a debugging order when something is slow:

1. **Measure the working set**: how many bytes does the hot loop touch per message? Does it fit in L1/L2?
2. **Count indirections**: every `->` into a separately allocated object is a potential miss.
3. **Check sizes**: `sizeof` your hot structs; reorder fields; split hot from cold.
4. **Look for sharing**: any line written by two threads?
5. **Use hardware counters** to confirm: `perf stat -e cache-misses,branch-misses` on Linux, Instruments on macOS, Intel VTune.

> **Interview angle:** "Design an order book for a fast exchange feed." Interviewers listen for: integer prices, a flat array of levels around the mid-price, pre-allocated order pool with index-based lists, an id → slot table, no `std::map` or per-order `new` on the hot path, and an explanation in terms of cache lines.

---

## 12. Practice exercises

### Exercise 1 — Count the bytes

You sum `qty` over 1 million orders. In AoS each `Order` is 64 bytes; in SoA `qty` is an array of `int64_t`. With 64-byte cache lines, how many lines does each version pull in, and how many bytes?

**Answer:** AoS: each order occupies one full line, so **1,000,000 lines = 64 MB**, of which only 8 bytes per line are used. SoA: 1,000,000 × 8 B = 8 MB = **125,000 lines**. That's 8× less memory traffic, and the SoA array is a perfect sequential stream for the prefetcher. (Section 6 measured ~4× for a query reading two fields.)

### Exercise 2 — Padding by hand

```cpp
struct QuoteState {
    bool active;
    double fair_value;
    std::int32_t qty;
    bool is_bid;
};
```

What is `sizeof(QuoteState)`? Reorder it to be as small as possible.

**Answer:** `active` at 0, 7 bytes padding, `fair_value` at 8–15, `qty` at 16–19, `is_bid` at 20, then 3 bytes of tail padding to reach a multiple of 8: **24 bytes**. Reordered as `double fair_value; int32_t qty; bool active; bool is_bid;` it is 8 + 4 + 1 + 1 = 14, rounded up to **16 bytes**. Compiled and printed on this machine: `24 16`.

### Exercise 3 — Fix the loop order

A volatility-surface routine stores implied vols row-major as `vol[expiry * n_strikes + strike]` and computes the average per strike like this:

```cpp
for (std::size_t k = 0; k < n_strikes; ++k)
    for (std::size_t e = 0; e < n_expiries; ++e)
        avg[k] += vol[e * n_strikes + k] / n_expiries;
```

Why is it slow for large surfaces, and how do you fix it without changing the result?

**Answer:** The inner loop walks down a column, jumping `n_strikes * 8` bytes per step: one cache line per element. Swap the loops so the inner loop walks along a row (`for e … for k … avg[k] += vol[e * n_strikes + k] / n_expiries;`). Each `avg[k]` still receives the same terms (in the same order of `e`), but memory is now read sequentially, as in section 4 (3.8× there).

### Exercise 4 — Spot the false sharing

```cpp
struct Stats { long msgs; long gaps; };
Stats per_feed[4];   // feed thread i updates per_feed[i] millions of times per second
```

Four feed threads run on four cores and the system is slower with four feeds than expected. What's wrong and how do you fix it?

**Answer:** `Stats` is 16 bytes, so all four entries fit in one 64-byte line (and certainly in one 128-byte line). Every update by one thread invalidates the line in the other three cores: false sharing. Fix: `struct alignas(128) Stats { long msgs; long gaps; };` (or 64 on x86) so each feed's stats own a full line; or keep counters thread-local and publish them periodically. Section 8 measured a 3–7× slowdown from this pattern.

### Exercise 5 — Latency budget for a book lookup

A `std::map`-based book needs about 6 dependent node visits per update (tree depth) and, under load, most of them miss to DRAM. Using the ladder from section 3 (~130 ns for a DRAM miss, ~1.7 ns for L1), estimate the memory cost per update for this book and for a flat tick-indexed array that needs 1 load which stays in L1.

**Answer:** Tree: 6 × 130 ns ≈ **780 ns** of pure waiting, because each node's address comes from the previous node (dependent, like pointer chasing). Array: 1 × 1.7 ns ≈ **2 ns**. Real numbers will be better for the tree when the upper levels stay cached, but the gap of two orders of magnitude is why fast books are arrays.

### Exercise 6 — Interview: vector vs list

"You need to keep 10,000 resting orders and iterate over them on every price update; inserts and deletes happen in the middle. `std::list` gives O(1) insert/delete, `std::vector` O(n). Which do you choose?"

**Answer:** Usually the vector (or a pre-allocated pool with index-based links). Iterating 10,000 contiguous 32–64-byte entries streams a few hundred KB sequentially with prefetching; the list visits 10,000 separately allocated nodes, each a likely cache miss. A middle delete in a vector moves on average 5,000 small elements — a fast `memmove`. Better still: mark-and-compact, or a pool where deletes swap in the last element (if order doesn't matter) or use free lists. Mention measuring with real message rates.

### Exercise 7 — Design: hot/cold split

The `Order` struct in your matching engine is 160 bytes: id, price, qty, side, timestamp, plus a 64-byte client tag, a 32-byte account string and audit fields. The matching loop reads id, price, qty, side and timestamp. Propose a layout.

**Answer:** Split it. A **hot** struct `{ int64 id; int64 price_ticks; int64 qty; int64 ts_ns; uint8 side; }` padded to 40 bytes (or packed with the next-in-queue index into 48 or 64 bytes), stored in a pre-allocated pool. A **cold** array indexed by the same slot holds the client tag, account and audit data, touched only when sending reports or logging. The matching loop now pulls one or two cache lines per order instead of three, and more orders fit in L1/L2.

---

## 13. Summary

- The CPU is fast; memory is slow. L1 hits cost ~1–2 ns, a DRAM miss ~100+ ns (measured: 1.65 ns → ~130 ns on one laptop).
- Caches move **cache lines** (64 B on x86, 128 B reported on Apple M-series). Use whole lines: **spatial** and **temporal locality**.
- Walk memory in storage order: row vs column sum was 3.8× apart.
- **Prefetching** loves sequential access; **dependent** loads (lists, trees) pay full latency one miss at a time.
- **SoA** for scans over a few fields (3.8× in our test), **AoS** when you use whole records; split hot from cold.
- Order struct fields by size to remove **padding**; check with `sizeof` and `static_assert`.
- **False sharing**: separate variables written by different threads onto different lines (`alignas`).
- **Branch prediction**: unpredictable branches cost ~8× in our test; compilers often go branch-free for you.
- **TLB** misses and **NUMA** matter on big working sets and multi-socket servers: huge pages, pinning, first-touch.

### Key terms

| Term | Plain meaning |
|---|---|
| Cache (L1/L2/L3) | Small fast memories near the core holding recently used data |
| Cache line | Block of memory moved as a unit (64 B on x86) |
| Cache miss | The data wasn't in that cache; fetch from a slower level |
| Spatial / temporal locality | Use nearby data soon / reuse the same data soon |
| Working set | Memory a hot loop actually touches |
| Hardware prefetcher | CPU unit that fetches lines ahead of a detected pattern |
| AoS / SoA | Records stored together / each field in its own array |
| Padding / alignment | Filler bytes / required address multiple for a type |
| False sharing | Threads writing different variables on the same cache line |
| Branch misprediction | CPU guessed an `if` wrong and discards speculative work |
| TLB | Cache of virtual-to-physical page translations |
| NUMA | Memory attached to different sockets has different speed |

### Further reading

- Ulrich Drepper, "What Every Programmer Should Know About Memory" (2007) — still the classic deep dive.
- Scott Meyers, "CPU Caches and Why You Care" (talk).
- Agner Fog's optimisation manuals (agner.org/optimize) — x86 microarchitecture details.

Next: **SIMD** — once the data is laid out in contiguous arrays, process 2, 4 or 8 values per instruction.
