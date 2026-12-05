# Modern C++ for Low Latency

## 1. Why C++ still runs the fast part of trading

Picture a market-making desk quoting an index future. Every time the price moves, the strategy must cancel its old quotes and send new ones. If a competitor reacts a few microseconds earlier, they trade against your stale quote at a price that is already wrong. That is being **picked off**, and it costs money every day.

The time from "market data packet arrives" to "order packet leaves" is **tick-to-trade latency**. On that path you care about two things:

- **Average speed** — how fast the code usually is.
- **Predictability** — how slow it is on its *worst* days. A system that takes 2 µs on average but pauses 3 ms once a minute loses exactly when the market is busiest.

C++ is the default language for this path at most HFT firms and market makers because it gives you both: no garbage collector (you decide when memory is freed), structs laid out exactly as declared, **zero-cost abstractions** (templates and inlining compile to code as fast as hand-written C), and direct access to the hardware (atomics, intrinsics, kernel-bypass network libraries). Python stays in research, Java is used with careful GC tuning, Rust is growing (next topic) — but on a low-latency team you will read and write C++.

This topic is the **subset of modern C++ (C++17/20)** that matters when nanoseconds count: where objects live, who owns them, what gets copied, what allocates, and how to measure it. Every program was compiled with `clang++ -std=c++20 -O2` and run on one laptop (Apple M1 Pro). Read the timings as *relative* costs, not universal facts.

> **Interview angle:** "Why C++ and not Java for a trading engine?" Don't just say "faster". Say: deterministic latency — no GC pauses, explicit control of allocation and memory layout, zero-cost abstractions — so the p99 stays close to the p50.

---

## 2. Value semantics: stack vs heap

In Python every variable is a reference to a heap object. In C++ a variable **is** the object. This is **value semantics**:

```cpp
struct Quote { long bid, ask, bid_qty, ask_qty; };

Quote a{100, 101, 5, 7};   // 32 bytes living right here, on the stack
Quote b = a;               // b is a full, independent copy
b.bid = 99;                // a.bid is still 100
```

| Storage | How you get it | Cost to create | Freed when |
|---|---|---|---|
| **Stack** | `Quote q;` inside a function | Practically free | The scope ends |
| **Heap** | `new`, `std::make_unique`, a vector's buffer | A call into the allocator: tens of ns, sometimes far more | You (or a smart pointer) free it |

The **stack** holds each function call's local variables; creating a local costs nothing extra. The **heap** is a pool managed by an allocator (`malloc`): every `new` must find a free block, maybe take a lock, maybe ask the OS for memory and pay a **page fault** (microseconds). Usually fast, **never predictable**.

A benchmark (the full program, with `shared_ptr` lines we use in section 3):

```cpp
#include <chrono>
#include <cstdio>
#include <memory>

template <typename T>
inline void do_not_optimize(T const& v) { asm volatile("" : : "r,m"(v) : "memory"); }

struct Quote { long bid, ask, bid_qty, ask_qty; };

template <typename F>
double ns_per_op(F&& f, int n) {
    auto t0 = std::chrono::steady_clock::now();

    for (int i = 0; i < n; ++i) f(i);

    return std::chrono::duration<double, std::nano>(std::chrono::steady_clock::now() - t0).count() / n;
}

long spread_val(std::shared_ptr<Quote> q) { return q->ask - q->bid; }         // refcount ++ and --
long spread_ref(const std::shared_ptr<Quote>& q) { return q->ask - q->bid; }  // no refcount

int main() {
    const int N = 10'000'000;
    auto sp = std::make_shared<Quote>(Quote{100, 101, 5, 7});
    long sum = 0;

    std::printf("new/delete Quote : %.2f ns/op\n", ns_per_op([](int i) {
        auto* q = new Quote{i, i + 1, 5, 7}; do_not_optimize(q); delete q; }, N));
    std::printf("stack Quote      : %.2f ns/op\n", ns_per_op([](int i) {
        Quote q{i, i + 1, 5, 7}; do_not_optimize(q); }, N));
    std::printf("shared_ptr by value     : %.2f ns/op\n", ns_per_op([&](int) {
        sum += spread_val(sp); do_not_optimize(sum); }, N));
    std::printf("shared_ptr by const ref : %.2f ns/op\n", ns_per_op([&](int) {
        sum += spread_ref(sp); do_not_optimize(sum); }, N));
}
```

```text
new/delete Quote : 30.99 ns/op
stack Quote      : 0.74 ns/op
shared_ptr by value     : 17.56 ns/op
shared_ptr by const ref : 0.41 ns/op
```

`do_not_optimize` is an empty `asm` statement that makes the compiler believe the value is used, so it cannot delete the code being timed. The heap version costs ~40× the stack version — and this is the *friendly* case, where the allocator hands back the same block every time. A tick-to-trade budget of a few µs is only ~100 such allocations.

> **Common misconception:** "The heap is slow memory." Stack and heap are the same RAM behind the same caches. What is slow is the **act** of allocating and freeing, plus the scattered layout of many separately allocated objects.

---

## 3. RAII and smart pointers

**RAII** (Resource Acquisition Is Initialization) ties a resource to an object's lifetime: the constructor acquires (memory, socket, lock), the destructor releases. Destructors run on **every** exit path — normal return, early `return`, exception — so cleanup cannot be forgotten.

```cpp
#include <cstdio>
#include <memory>
#include <stdexcept>

struct Quote { long bid, ask; };

struct Guard {                                     // RAII: release in the destructor
    const char* name;
    ~Guard() { std::printf("[%s] released\n", name); }
};

void risky(bool fail) {
    Guard g{fail ? "risky(fail)" : "risky(ok)"};

    if (fail) throw std::runtime_error("exchange rejected order");
}

int main() {
    std::printf("raw %zu B, unique_ptr %zu B, shared_ptr %zu B\n", sizeof(Quote*),
                sizeof(std::unique_ptr<Quote>), sizeof(std::shared_ptr<Quote>));
    risky(false);

    try {
        risky(true);
    } catch (const std::exception& e) {
        std::printf("caught: %s\n", e.what());
    }

}
```

```text
raw 8 B, unique_ptr 8 B, shared_ptr 16 B
[risky(ok)] released
[risky(fail)] released
caught: exchange rejected order
```

The guard released even though an exception flew through. `std::lock_guard`, file handles and socket wrappers all use the same pattern.

| | `std::unique_ptr<T>` | `std::shared_ptr<T>` |
|---|---|---|
| Ownership | Exactly one owner | Many owners, the last one frees |
| Size | 8 B, same as a raw pointer | 16 B: object pointer + **control block** pointer |
| Copy | Not allowed, only **move** (`auto b = std::move(a);` leaves `a` null) | Allowed: bumps a reference count |
| Hidden cost | None | An **atomic** increment/decrement per copy/destroy |

The **control block** holds the reference count. Copies may happen on several threads, so the count is updated with **atomic** instructions, much dearer than a plain add. That is why passing a `shared_ptr` **by value** cost ~17 ns per call above (27 ns on another run), against 0.4 ns **by const reference**.

Rules of thumb: own heap objects with `std::unique_ptr`; a function that only *uses* an object takes `const T&` or `T*`, not a smart pointer; if you must use `shared_ptr`, pass it by `const&`.

> **Interview angle:** "What does `shared_ptr` cost?" Control block plus atomic refcount. Bonus: `std::make_shared` does one allocation for object and control block; `shared_ptr<T>(new T)` does two.

---

## 4. References, pointers and passing arguments

A **reference** (`T&`) is another name for an existing object: never null, never re-seated. A **pointer** (`T*`) holds an address: can be null, can change, needs `*` or `->`.

Pass small values (`long`, `double`) by value; read bigger objects through `const Order&`; modify through `Order&`; use `const Order*` when "no object" (`nullptr`) is valid; take `std::unique_ptr<Order>` to take ownership; take `std::string_view` to read text without owning it.

The commonest slowdown in code review is an accidental copy, and the classic is the range-`for`:

```cpp
for (auto lvl : levels) { ... }        // copies every element
for (const auto& lvl : levels) { ... } // reads in place
for (auto& lvl : levels) { ... }       // modifies in place
```

With a copy the loop is slower *and* modifications are silently lost (Exercise 2).

The dark side is a **dangling reference** — a reference to an object that no longer exists:

```cpp
const std::string& symbol() {
    std::string s = "BTC-PERP";
    return s;                // reference to a destroyed local: undefined behaviour
}
```

Clang warns here (`-Wreturn-stack-address`), one reason to always build with `-Wall -Wextra`. A `std::string_view` into a temporary string has the same trap.

---

## 5. Move semantics and `noexcept`

**Move semantics** let an object *steal* the internals of one that is about to die instead of copying them. Moving a `std::string` or `std::vector` copies three pointers and leaves the source empty, whatever the buffer size.

- `std::move(x)` moves nothing; it is a cast meaning "you may steal from `x`".
- A **move constructor** `T(T&& other)` does the stealing.

Why it matters for latency: when a `std::vector` runs out of capacity it allocates a bigger buffer and transfers the elements. If the element's move constructor is **not** `noexcept`, the vector **copies** instead, because a move that throws halfway would break its *strong exception guarantee*.

```cpp
#include <cstdio>
#include <string>
#include <utility>
#include <vector>

static int copies = 0, moves = 0;

template <bool NoExcept>
struct Order {
    std::string id;
    long qty;

    Order(std::string i, long q) : id(std::move(i)), qty(q) {}
    Order(const Order& o) : id(o.id), qty(o.qty) { ++copies; }
    Order(Order&& o) noexcept(NoExcept) : id(std::move(o.id)), qty(o.qty) { ++moves; }
};

template <bool NoExcept>
void fill(const char* label) {
    copies = moves = 0;
    std::vector<Order<NoExcept>> v;            // no reserve: it reallocates as it grows

    for (int i = 0; i < 1000; ++i) v.emplace_back("order-" + std::to_string(i), 100);

    std::printf("%-9s copies=%d moves=%d\n", label, copies, moves);
}

int main() {
    fill<true>("noexcept");
    fill<false>("throwing");
}
```

```text
noexcept  copies=0 moves=1023
throwing  copies=1023 moves=0
```

One missing keyword turned 1023 cheap moves into 1023 string copies, each of which may allocate. So: mark move operations `noexcept`, or better follow the **rule of zero** — with well-behaved members (`std::string`, `std::vector`, `std::unique_ptr`) don't write copy/move constructors at all; the generated ones are correct and `noexcept`.

> **Common misconception:** "`std::move` makes things fast." On a `const` object, or a type without a move constructor, it silently copies. Moving an `int` or `double` *is* a copy.

---

## 6. `std::vector` growth and `reserve`

A `std::vector` has a **size** (elements used) and a **capacity** (room allocated). A `push_back` at full capacity allocates a bigger buffer (libc++ and libstdc++ double it; MSVC grows by 1.5×), moves every element across and frees the old one.

```cpp
#include <cstdio>
#include <vector>

int main() {
    std::vector<int> v;
    int reallocations = 0;

    for (int i = 0; i < 1000; ++i) {
        auto cap = v.capacity();
        v.push_back(i);

        if (v.capacity() != cap) {
            ++reallocations;
            std::printf("%zu ", v.capacity());
        }
    }

    std::printf("\nreallocations without reserve: %d\n", reallocations);

    std::vector<int> w;
    w.reserve(1000);
    const int* before = w.data();

    for (int i = 0; i < 1000; ++i) w.push_back(i);

    std::printf("with reserve(1000): same buffer? %s\n", w.data() == before ? "yes" : "no");
}
```

```text
1 2 4 8 16 32 64 128 256 512 1024 
reallocations without reserve: 11
with reserve(1000): same buffer? yes
```

Doubling makes `push_back` **amortised O(1)**: 1000 pushes cause 1 + 2 + 4 + … + 512 = 1023 element moves, about one per element. Fine for throughput, **bad for tail latency**: most pushes cost a nanosecond, but push number 513 costs an allocation plus 512 moves. If it lands in a burst of market data, that message is the slow one.

- **`reserve` at start-up** for the maximum you expect (open orders, levels, fills per message).
- `clear()` keeps the capacity, so a vector reused per message stops allocating after warm-up.
- Reallocation **invalidates** all pointers, references and iterators into the vector. Holding a `PriceLevel*` into a vector that later grows is a classic crash.

> **Try it yourself:** make it 1025 pushes and predict the reallocation count before running (12: the last goes 1024 → 2048).

---

## 7. Templates and `constexpr`

A **template** is code parameterised by types or values; the compiler stamps out a specialised copy for each use, so there is no runtime cost. **`constexpr`** marks values and functions the compiler can evaluate when the inputs are known; `static_assert` checks a condition at compile time and refuses to build if it fails.

A good trading use: **prices as integer ticks**. Exchanges trade on a grid of **tick size** (0.25 index points, 0.01 USD…). A `double` price invites rounding trouble (`0.1 + 0.2 != 0.3`); an integer number of ticks makes equality exact and array indexing trivial.

```cpp
constexpr double kTickSize = 0.25;   // e.g. an index future quoted in 0.25 steps

constexpr std::int64_t to_ticks(double price) {
    return static_cast<std::int64_t>(price / kTickSize + (price >= 0 ? 0.5 : -0.5));
}

static_assert(to_ticks(5000.25) == 20001, "checked by the compiler, free at runtime");
```

By hand: 5000.25 / 0.25 = 20001; + 0.5, truncated → 20001. The `+ 0.5` rounding protects against a parsed price like `5000.2499999999`.

Templates also fix sizes at compile time (`BidSide<4096>` in section 11: storage inside the object, no heap) and resolve calls at compile time so they can be inlined (next section); `if constexpr` removes a configuration branch from the binary entirely.

---

## 8. Virtual calls vs compile-time polymorphism

A **virtual call** goes through the object's **vtable** (a table of function pointers): load the table pointer, load the address, jump. The jump is cheap when predicted; the real cost is that the compiler **cannot inline** a call it cannot see, so it cannot optimise across it. **Static polymorphism** makes the strategy a template parameter so the exact type is known.

```cpp
#include <chrono>
#include <cstdio>
#include <memory>
#include <random>
#include <vector>

struct Tick { long price, qty; };

struct IStrategy { virtual ~IStrategy() = default; virtual long on_tick(const Tick&) = 0; };
struct MomV : IStrategy { long on_tick(const Tick& t) override { return t.price > 100 ? t.qty : 0; } };
struct RevV : IStrategy { long on_tick(const Tick& t) override { return t.price < 100 ? t.qty : 0; } };
struct Mom { long on_tick(const Tick& t) const { return t.price > 100 ? t.qty : 0; } };

template <typename S>                       // the type is known: on_tick gets inlined
long run(S& s, const std::vector<Tick>& ticks) {
    long pos = 0;

    for (const Tick& t : ticks) pos += s.on_tick(t);

    return pos;
}

int main(int argc, char**) {
    std::mt19937 rng(42);
    std::uniform_int_distribution<long> px(95, 105), q(1, 10);
    std::vector<Tick> ticks(20'000'000);

    for (Tick& t : ticks) t = {px(rng), q(rng)};

    // Pick the class at runtime so the compiler cannot devirtualise the call
    std::unique_ptr<IStrategy> vs;

    if (argc > 5) vs = std::make_unique<RevV>(); else vs = std::make_unique<MomV>();

    Mom m;
    auto ns = [&](auto d) { return std::chrono::duration<double, std::nano>(d).count() / ticks.size(); };
    auto t0 = std::chrono::steady_clock::now();
    long a = run<IStrategy>(*vs, ticks);   // virtual call per tick
    auto t1 = std::chrono::steady_clock::now();
    long b = run(m, ticks);                // inlined
    auto t2 = std::chrono::steady_clock::now();
    std::printf("virtual %.2f ns/tick, template %.2f ns/tick, pos %ld == %ld\n", ns(t1 - t0), ns(t2 - t1), a, b);
}
```

```text
virtual 1.24 ns/tick, template 0.32 ns/tick, pos 49990917 == 49990917
```

Same answer, ~4× faster per tick: the inlined loop becomes tight, vectorisable code (topic 08). The `argc` trick matters — if the compiler could see which class was created it would **devirtualise** the call and the benchmark would measure nothing.

1 ns matters only in loops over every tick or level; virtual calls are fine at the *edges* (picking a strategy or exchange adapter at start-up). `final` helps the compiler devirtualise; `std::variant` + `std::visit` suits a closed set of types.

> **Interview angle:** "What does a virtual function cost?" A vtable pointer per object (8 B), an indirect call, a possible misprediction if the target changes, and above all **lost inlining**. Then offer templates / CRTP as the static alternative.

---

## 9. Keep allocations off the hot path

The **hot path** runs for every market-data message and order: parse, update book, signal, risk check, send. A common rule on low-latency teams: **no heap allocation on the hot path after warm-up**. Hidden allocations are everywhere:

| Innocent-looking code | Allocates because… |
|---|---|
| `std::string tag = "BTC-PERP-fills-batch-vwap";` | Longer than the small-string buffer (22 chars in libc++, 15 in libstdc++) |
| `std::vector<Fill> tmp(begin, end);` | A new buffer every call |
| `push_back` past capacity | Reallocation |
| `std::function` holding a big lambda | Large captures go to the heap |
| `std::map` / `std::unordered_map` insert | One node per element |
| `std::to_string`, `std::ostringstream`, formatted logging | Strings built at runtime |

Don't guess — **count**. Replacing the global `operator new` lets a test assert "zero allocations in this loop":

```cpp
#include <cstdio>
#include <cstdlib>
#include <new>
#include <string>
#include <vector>

static long g_allocs = 0;

void* operator new(std::size_t n) {
    ++g_allocs;

    if (void* p = std::malloc(n)) return p;

    throw std::bad_alloc{};
}
void operator delete(void* p) noexcept { std::free(p); }
void operator delete(void* p, std::size_t) noexcept { std::free(p); }

struct Fill { long price_ticks, qty; };

double vwap(const Fill* f, int n, bool copy) {
    std::vector<Fill> tmp;                            // empty vector: no allocation yet

    if (copy) tmp.assign(f, f + n);                   // the "convenient" version copies first

    const Fill* p = copy ? tmp.data() : f;
    double notional = 0, qty = 0;

    for (int i = 0; i < n; ++i) { notional += double(p[i].price_ticks) * p[i].qty; qty += p[i].qty; }

    return notional / qty;
}

int main() {
    Fill fills[] = {{650001, 2}, {650002, 1}, {650000, 5}, {650003, 2}};
    double sink = 0;

    for (bool copy : {true, false}) {
        long before = g_allocs;

        for (int i = 0; i < 100000; ++i) sink += vwap(fills, 4, copy);

        std::printf("copy=%d: %ld allocations for 100000 messages\n", copy, g_allocs - before);
    }

    std::printf("vwap = %.1f ticks (sink %.0f)\n", vwap(fills, 4, false), sink);
}
```

```text
copy=1: 100000 allocations for 100000 messages
copy=0: 0 allocations for 100000 messages
vwap = 650001.0 ticks (sink 130000200000)
```

One allocation per message when the function copies into a temporary vector, zero when it reads the caller's memory. Check the VWAP by hand: notional = 650001·2 + 650002·1 + 650000·5 + 650003·2 = 6,500,010; quantity 10; VWAP = 650,001.0 ticks.

Techniques that remove allocation:

- **Pre-allocate at start-up**: `reserve`, fixed `std::array`, ring buffers sized to the maximum.
- **Object pools / free lists**: create 100,000 `Order` objects once; a new order pops one, a finished order pushes it back.
- **Reuse buffers**: a member vector you `clear()` each message keeps its capacity.
- **`std::pmr::monotonic_buffer_resource`** (C++17): hands out memory from a pre-allocated block.

---

## 10. Measuring time with `std::chrono`

| Clock | Use it for | Watch out |
|---|---|---|
| `steady_clock` | Durations (latency) | Monotonic, never jumps back |
| `system_clock` | Wall-clock timestamps | Jumps when NTP adjusts the clock |
| `high_resolution_clock` | Avoid | An alias of one of the two; which one varies |

Latency is a **distribution**: record every sample and report **percentiles** — p50 (median), p99 (1 in 100 is slower), p99.9, max. Here we time a tiny EWMA update three ways:

```cpp
#include <algorithm>
#include <chrono>
#include <cstdio>
#include <vector>

using Clock = std::chrono::steady_clock;

struct Ewma {                                 // the "hot path": an EWMA of mid prices
    double value = 0, alpha = 0.1;
    void update(double x) { value += alpha * (x - value); }
};

double ns(Clock::duration d) { return std::chrono::duration<double, std::nano>(d).count(); }

int main() {
    const int N = 1'000'000;
    std::vector<double> s;
    s.reserve(N);                             // no allocation while measuring
    Ewma e;

    for (int i = 0; i < N; ++i) {             // 1) time each call
        auto t0 = Clock::now();
        e.update(65000.0 + (i % 100) * 0.5);
        s.push_back(ns(Clock::now() - t0));
    }

    std::sort(s.begin(), s.end());
    std::printf("per-call: p50=%.0f p99=%.0f p99.9=%.0f max=%.0f ns\n",
                s[N / 2], s[N * 99 / 100], s[N * 999 / 1000], s.back());

    auto t0 = Clock::now();                   // 2) time the batch and divide

    for (int i = 0; i < N; ++i) e.update(65000.0 + (i % 100) * 0.5);

    std::printf("batch: %.2f ns per update\n", ns(Clock::now() - t0) / N);

    long long acc = 0;                        // 3) what does now() itself cost?
    t0 = Clock::now();

    for (int i = 0; i < N; ++i) acc += Clock::now().time_since_epoch().count() & 1;

    std::printf("Clock::now(): %.1f ns per call (%.1f %lld)\n", ns(Clock::now() - t0) / N, e.value, acc % 2);
}
```

```text
per-call: p50=41 p99=42 p99.9=42 max=10250 ns
batch: 2.87 ns per update
Clock::now(): 20.9 ns per call (65045.0 1)
```

The output is a lesson in itself:

- The update really costs **~3 ns** (batch), but per-call timing says 41 ns. On this machine the counter behind `steady_clock` ticks at 24 MHz, so time moves in steps of 1/24,000,000 s ≈ **41.7 ns**: every sample is 0 or ~42 ns. We measured the clock, not the code. (Other runs printed p99.9 = 84: two steps.)
- `now()` itself costs ~21 ns. Bracketing 3 ns of work with two of those is meaningless.
- The **max** of ~10 µs is real: an interrupt, context switch or page fault — exactly the outliers tail-latency work hunts.

Rules: time **meaningful chunks** (a whole message handler, tick-to-trade); benchmark tiny functions in batches (or with Google Benchmark); know your clock's resolution and cost (x86 shops often read the **TSC** counter with `rdtsc`: a few ns, fine resolution); **warm up** first; keep samples in a pre-reserved buffer; never `printf` inside the measured region.

---

## 11. Worked example: a price-level book side

Now combine everything into the **bid side** of an order book aggregated by price level (topic 24 explains order books, topic 39 builds a full matching engine): integer ticks, a **fixed array** indexed by `tick - base` (O(1) updates, no heap, contiguous memory — topic 07), size as a template parameter, no virtual calls, no strings.

```cpp
#include <array>
#include <cstdint>
#include <cstdio>

constexpr double kTick = 0.25;
constexpr std::int64_t to_ticks(double p) { return static_cast<std::int64_t>(p / kTick + 0.5); }
constexpr double to_price(std::int64_t t) { return t * kTick; }

struct PriceLevel {
    std::int64_t price_ticks = 0;   // 8 B
    std::int64_t total_qty = 0;     // 8 B
    std::uint32_t order_count = 0;  // 4 B (+4 B padding)
};

template <std::size_t N>
class BidSide {
public:
    explicit BidSide(std::int64_t lo) : base_(lo) {
        for (std::size_t i = 0; i < N; ++i) lv_[i].price_ticks = lo + std::int64_t(i);
    }

    bool add(std::int64_t tick, std::int64_t qty) {
        std::int64_t i = tick - base_;

        if (i < 0 || i >= std::int64_t(N)) return false;   // outside our window

        lv_[i].total_qty += qty;
        lv_[i].order_count += 1;

        if (tick > best_) best_ = tick;

        return true;
    }

    void remove(std::int64_t tick, std::int64_t qty) {
        lv_[tick - base_].total_qty -= qty;
        lv_[tick - base_].order_count -= 1;

        while (best_ >= base_ && lv_[best_ - base_].total_qty == 0) --best_;   // walk down to next level
    }

    const PriceLevel* best() const { return best_ >= base_ ? &lv_[best_ - base_] : nullptr; }

private:
    std::int64_t base_, best_ = -1;
    std::array<PriceLevel, N> lv_{};
};

int main() {
    BidSide<4096> bids(to_ticks(4990.00));   // 4096 levels inside the object: no heap
    std::printf("sizeof(PriceLevel)=%zu, sizeof(BidSide<4096>)=%zu\n", sizeof(PriceLevel), sizeof(bids));

    bids.add(to_ticks(5000.00), 3);
    bids.add(to_ticks(5000.25), 2);
    bids.add(to_ticks(5000.25), 4);
    bids.add(to_ticks(4999.75), 10);

    auto show = [&](const char* what) {
        const PriceLevel* b = bids.best();
        std::printf("%-20s best bid %.2f qty %lld orders %u\n", what, to_price(b->price_ticks),
                    (long long)b->total_qty, b->order_count);
    };

    show("after 4 adds:");
    bids.remove(to_ticks(5000.25), 2);
    show("cancel 2 @ 5000.25:");
    bids.remove(to_ticks(5000.25), 4);
    show("cancel 4 @ 5000.25:");
}
```

```text
sizeof(PriceLevel)=24, sizeof(BidSide<4096>)=98320
after 4 adds:        best bid 5000.25 qty 6 orders 2
cancel 2 @ 5000.25:  best bid 5000.25 qty 4 orders 1
cancel 4 @ 5000.25:  best bid 5000.00 qty 3 orders 1
```

Trace it by hand:

1. Levels: 5000.00 → 3; 5000.25 → 2 + 4 = 6 (two orders); 4999.75 → 10. Best bid = highest price with quantity = **5000.25, qty 6**.
2. Cancel 2 at 5000.25 → qty 4, one order. Still best.
3. Cancel 4 → qty 0; the `while` loop steps down one tick to 5000.00 (qty 3), the new best.

`sizeof(PriceLevel)` is 24, not 20: the compiler pads it to a multiple of 8 so the `int64_t` fields of the *next* array element stay aligned (topic 07). 98,320 = 4096 × 24 + 16 bytes for `base_` and `best_`.

Production adds re-centring when price leaves the window, an ask side and per-order queues (topic 39) — but never `std::map<double, PriceLevel>`: a heap node per level, scattered memory, `double` keys.

---

## 12. Hot-path checklist and common pitfalls

| Check in code review | Why |
|---|---|
| No `new`, `make_shared`, growing containers or string building after warm-up | Allocation = unpredictable latency |
| Containers `reserve`d to their maximum at start-up | No reallocation spikes, no invalidated pointers |
| Big objects by `const&`; `shared_ptr` never by value | No copies, no atomic refcounts |
| Range-for uses `const auto&` / `auto&` | No silent copies |
| Move constructors `noexcept` (or rule of zero) | Containers move instead of copy |
| No virtual calls in innermost loops | Inlining and vectorisation |
| Prices/quantities as integers (ticks, lots, satoshis) | Exact comparison, no drift |
| No exceptions for normal control flow | A throw costs microseconds |
| No logging/formatting on the hot path | Hand raw values to a background logger |

Pitfalls that bite newcomers: **benchmarking a debug build** (`-O0` has a different profile — benchmark what you ship); **the optimiser deleting your benchmark** (unused result → 0 ns); **undefined behaviour** (signed overflow, out-of-bounds reads, dangling references — the optimiser assumes they never happen; test with `-fsanitize=address,undefined`); and **`std::map` by habit** where a sorted vector or tick-indexed array wins (topic 07).

> **Interview angle:** Given "make this handler faster", walk it in order: measure first, then remove allocations, copies, indirections in loops, then fix data layout. "I'd profile before changing anything" earns points.

---

## 13. Practice exercises

### Exercise 1 — Reallocations by hand

An empty `std::vector<Order>` on libc++ receives 600 `push_back`s without `reserve`. How many reallocations, what final capacity, how many element moves (with a `noexcept` move constructor)?

**Answer:** Capacities go 1, 2, 4, …, 512, 1024: **11 reallocations**, final capacity **1024** (push 513 forced 512 → 1024). Moves happen when growing from 1, 2, 4, …, 512 elements: 1 + 2 + … + 512 = **1023**. Same as the 1000-push runs in sections 5–6, since 600 and 1000 both lie between 513 and 1024.

### Exercise 2 — Debug the session reset

```cpp
#include <cstdio>
#include <vector>

struct PriceLevel { long price_ticks, total_qty; unsigned order_count; };

int main() {
    std::vector<PriceLevel> levels{{20000, 5, 1}, {20001, 7, 2}, {20002, 3, 1}};

    for (auto lvl : levels) {          // meant to reset every level for a new session
        lvl.total_qty = 0;
        lvl.order_count = 0;
    }

    std::printf("%ld %ld %ld\n", levels[0].total_qty, levels[1].total_qty, levels[2].total_qty);

    double qty = 0.0;                  // Exercise 3: ten fills of 0.1 BTC

    for (int i = 0; i < 10; ++i) qty += 0.1;

    std::printf("qty == 1.0 ? %s (qty = %.17g)\n", qty == 1.0 ? "yes" : "no", qty);
}
```

What does the first line print, and why? Fix it.

**Answer:** It prints `5 7 3`: `auto lvl` copies each element, so the writes go to a temporary that is thrown away. Write `for (auto& lvl : levels)`; with that fix the line prints `0 0 0`.

### Exercise 3 — Ten fills of 0.1 BTC

In the same program, is the position exactly 1.0? What should a position keeper do?

**Answer:** No:

```text
qty == 1.0 ? no (qty = 0.99999999999999989)
```

0.1 has no exact binary representation and each addition rounds, so `if (position == 1.0) close_out();` never fires. Store quantities as integers in the smallest unit (satoshis: 1 BTC = 100,000,000; contracts; lots) and prices as integer ticks; convert to `double` only for analytics and display.

### Exercise 4 — Why did the vector copy?

A teammate added a custom move constructor to `Order` (it logs moves) and the profile now shows `std::string` copy constructors inside `push_back`. Cause and two fixes?

**Answer:** The custom move constructor is not `noexcept`, so during reallocation `std::vector` copies to keep its strong exception guarantee — section 5 shows 1023 copies instead of 1023 moves. Fix 1: mark it `noexcept`. Fix 2: delete the custom constructors (rule of zero) and log elsewhere. Either way, also `reserve` so reallocation never happens on the hot path.

### Exercise 5 — Count the allocations

How many heap allocations does one call do on libc++ (small-string buffer 22 chars)?

```cpp
std::string make_key(const std::string& venue, const std::string& symbol) {
    return venue + ":" + symbol;
}
// called as make_key("BINANCE", "BTCUSDT")
```

**Answer:** **Zero.** The temporaries "BINANCE" and "BTCUSDT" (7 chars each) and the result "BINANCE:BTCUSDT" (15 chars) all fit in the small-string buffer. With the symbol "BTCUSDT-PERP-2026-12-26" (23 chars), counting with section 9's `operator new` gives **2 allocations** per call: the 23-char temporary and the 31-char result. String-building allocates *depending on the data* — the worst kind of latency bug. Use an integer instrument id as the key.

### Exercise 6 — Design: strategy plug-ins

The engine runs 30 strategies chosen by config at start-up, each called on every tick of 2,000 instruments. A colleague proposes `std::vector<std::shared_ptr<IStrategy>>` with a virtual `on_tick`. Propose a lower-latency design and its cost.

**Answer:** Resolve types once at start-up and run templated loops: a templated `Engine<Strategy>` per strategy type, or a `std::variant` of the concrete types dispatched with `std::visit`, holding strategies **by value** in contiguous vectors (no `shared_ptr`, no per-object heap). The hot loop is inlined and cache-friendly. The price is flexibility: a new strategy type means recompiling, and build time and binary size grow with each instantiation — usually worth it for a fixed set chosen at start-up.

### Exercise 7 — Interview: stack or heap?

"Where does `std::vector<int> v(1000);` declared inside a function live?"

**Answer:** Both. The `vector` object (three pointers, 24 B) is on the stack; the 1000 `int`s (4000 B) are in a heap buffer it owns, freed by its destructor (RAII). For elements on the stack use `std::array<int, 1000>`, whose size must be a compile-time constant.

---

## 14. Summary

- C++ owns the latency-critical path because it gives **predictable** latency: no GC, explicit control of memory and layout, zero-cost abstractions.
- Stack objects are free; heap allocation costs an allocator call (~30 ns here, sometimes far more). **Count** allocations and aim for zero on the hot path.
- **RAII** ties resources to lifetimes; `unique_ptr` is free, `shared_ptr` costs **atomic** refcounts — pass it by `const&`.
- Watch for copies (range-for, by-value parameters); make moves **`noexcept`**; **`reserve`** vectors at start-up.
- Templates and `constexpr` move work to compile time and enable inlining; **integer ticks** beat `double` prices.
- Time with `steady_clock`, report **percentiles**, and know your clock's resolution and cost.

### Key terms

| Term | Plain meaning |
|---|---|
| Tick-to-trade | Time from market data arriving to your order leaving |
| Hot path | Code run on every message; must be fast and predictable |
| RAII | The destructor releases the resource when the owner leaves scope |
| `unique_ptr` / `shared_ptr` | Single owner, free / shared owners, atomic refcount |
| Move semantics | Steal an expiring object's internals instead of copying |
| `noexcept` | Promise not to throw; lets containers move safely |
| `reserve` | Allocate capacity up front so pushes don't reallocate |
| `constexpr` | Evaluated by the compiler when the inputs are known |
| Virtual call / vtable | Call through a table of function pointers; not inlinable |
| p99 | Value below which 99% of samples fall |

### Further reading

- Scott Meyers, *Effective Modern C++* — move semantics, smart pointers, `noexcept`.
- Carl Cook, "When a Microsecond Is an Eternity: High Performance Trading Systems in C++" (CppCon 2017).
- cppreference.com — reference for every standard-library type used here.

Next: **Rust for trading** — the same control over memory, with the compiler checking ownership for you.
