# Concurrency & Lock-Free Programming

## 1. Why this matters for a quant developer

US equities just opened. Your feed handler thread decodes 400,000 messages a second and hands each to a strategy thread. Every few seconds the strategy reacts **two milliseconds late**, and an order meant to fill at 100.02 fills at 100.05.

The culprit: the queue between the threads is a `std::queue` guarded by a `std::mutex`. When both threads want the lock at once, the OS puts one to sleep. On average that costs almost nothing; in the **tail** it costs a lot.

You know concurrency from web work (Node's event loop, thread pools). What changes is the time scale: a web request budget is tens of milliseconds, a trading hot path a few microseconds. This topic takes you from races and locks to atomics, a tested **SPSC ring buffer**, the **LMAX Disruptor**, and thread pinning.

---

## 2. Threads, processes and async I/O

| Model | What it is | Shares memory? | Typical trading use |
|---|---|---|---|
| **Process** | A running program with its own address space | No (only via shared memory / IPC) | Separate gateway, strategy and risk services; Python research jobs |
| **Thread** | An execution path inside a process | Yes, everything | Feed handler + strategy + logger threads in one C++ binary |
| **Async I/O** | One thread juggling many sockets with an event loop (`epoll`, `asyncio`, tokio) | One thread, so no sharing inside it | A collector holding 30 exchange WebSockets open |

Processes isolate (a strategy crash does not kill the gateway); threads communicate most cheaply and cause the most bugs; async I/O helps when you mostly *wait* on the network, not with CPU work.

Python's **GIL** runs one thread's bytecode at a time; in C++, Rust and Java threads truly run in parallel, which is exactly why they can corrupt each other's data.

```text
 NIC --> [feed handler] --q1--> [strategy] --q2--> [order gateway] --> exchange
                                    |
                                    +--q3--> [logger] --> disk
 Each arrow is a queue with exactly one writer and one reader.
```

Every queue here has **one producer and one consumer**. That fact makes a very fast queue possible (section 7).

---

## 3. Race conditions: when two threads touch the same data

A **race condition** is a bug whose result depends on thread timing. The basic case is a **data race**: two threads access the same memory, at least one writes, and nothing orders the accesses. In C++ that is **undefined behaviour**: the compiler may assume it never happens.

`counter++` is really three steps: load, add, store. Two threads can both load 41 and both store 42, losing one increment.

```cpp
#include <atomic>
#include <cstdio>
#include <thread>

int plain_counter = 0;               // shared, unprotected: a data race
std::atomic<int> atomic_counter{0};  // shared, atomic: no race

void work() {
    for (int i = 0; i < 1'000'000; ++i) {
        plain_counter++;                                        // read-modify-write, not atomic
        atomic_counter.fetch_add(1, std::memory_order_relaxed); // one indivisible step
    }
}

int main() {
    std::thread a(work), b(work);
    a.join();
    b.join();
    std::printf("plain  = %d\n", plain_counter);
    std::printf("atomic = %d\n", atomic_counter.load());
}
```

The right answer is 2,000,000. On one laptop run:

```text
# built with -O0, two runs        # built with -O2
plain  = 1461574                  plain  = 1000000
atomic = 2000000                  atomic = 2000000
plain  = 1478689
atomic = 2000000
```

Without optimisation about a quarter of the increments vanish, a different amount each run. With `-O2` it prints exactly 1,000,000: assuming no other thread touches `plain_counter`, the compiler turned the loop into "load once, add a million, store once", and one thread's store overwrote the other's. A clean-looking wrong answer is the most dangerous kind.

> **Common misconception:** "It printed the right answer on my machine, so there is no race." Undefined behaviour can pass a thousand tests and fail on a busy production box. Run **ThreadSanitizer** (`-fsanitize=thread`) in CI for every multi-threaded component.

---

## 4. Mutexes, contention and deadlock

A **mutex** (mutual exclusion lock) lets only the thread holding it touch the protected data. Its cost has two faces:

- **Uncontended** (nobody else holds it): one atomic instruction, typically tens of nanoseconds or less.
- **Contended**: the waiting thread spins briefly, then asks the kernel to sleep. Waking up goes through the OS scheduler: microseconds, much more on a busy machine. That is the 2 ms spike from section 1.

**Contention** is how often threads collide on the same lock. With frequent short critical sections the *average* looks fine while **p99 / p99.9** are terrible.

### Deadlock

A **deadlock** is threads waiting on each other forever. The textbook recipe is two locks taken in opposite orders:

```cpp
std::mutex positions_mtx;   // protects the position table
std::mutex orders_mtx;      // protects the open-order table

void risk_thread() {        // locks positions, then orders
    std::lock_guard<std::mutex> a(positions_mtx);
    std::this_thread::sleep_for(std::chrono::milliseconds(10));
    std::lock_guard<std::mutex> b(orders_mtx);
    std::puts("risk check done");
}

void oms_thread() {         // locks orders, then positions: OPPOSITE order
    std::lock_guard<std::mutex> a(orders_mtx);
    std::this_thread::sleep_for(std::chrono::milliseconds(10));
    std::lock_guard<std::mutex> b(positions_mtx);
    std::puts("order update done");
}
```

Started on two threads, this program prints nothing; it was still hanging after 2 s when we killed it. Each thread holds one lock and waits for the other. (`sleep_for` makes the bad timing certain; in production it happens rarely, which is worse.)

Fixes:

1. **One global lock order**: everyone takes `positions_mtx` before `orders_mtx`, documented next to the declarations.
2. **Lock both at once** with `std::scoped_lock`, which has built-in deadlock avoidance. Replacing each pair of `lock_guard`s with `std::scoped_lock lock(positions_mtx, orders_mtx);` (any argument order) prints `risk check done`, `order update done`, `finished`.
3. **Don't share**: give the data to one thread and send it messages. Trading systems prefer this, which leads to queues and event-driven cores (topic 12).

---

## 5. Atomics and memory ordering (the intuition)

An **atomic** (`std::atomic<T>`) is a variable whose operations are indivisible: no thread ever sees half a write, and read-modify-writes like `fetch_add` happen as one step.

That is not enough on its own. Compilers and CPUs **reorder** memory operations for speed. Within one thread you never notice; across threads you do. The core pattern of this topic is **write the data, then raise a flag**:

```cpp
#include <atomic>
#include <cstdio>
#include <thread>

struct Quote {
    double bid;
    double ask;
};

Quote latest;                     // plain data, written by one thread
std::atomic<bool> ready{false};   // the "flag" that publishes it

int main() {
    std::thread feed([] {
        latest = Quote{64000.5, 64001.0};             // 1. write the data
        ready.store(true, std::memory_order_release); // 2. publish: earlier writes become visible
    });

    std::thread strategy([] {
        while (!ready.load(std::memory_order_acquire)) {} // 3. wait for the flag
        // 4. acquire saw the release, so the quote is guaranteed complete here
        std::printf("bid %.1f ask %.1f\n", latest.bid, latest.ask);
    });

    feed.join();
    strategy.join();
}
```

```text
bid 64000.5 ask 64001.0
```

| Ordering | Promise | Mental picture |
|---|---|---|
| `relaxed` | The operation is atomic; nothing about other memory | A statistics counter |
| `release` (store) | All writes *before* it travel with it | Sealing an envelope |
| `acquire` (load) | If it sees a released value, all writes before that release are visible after it | Opening the envelope |
| `seq_cst` (default) | Acquire + release + one global order of all seq_cst operations | Simplest to reason about, sometimes slower |

With both sides `relaxed`, the strategy could see `ready == true` and still read a stale or half-written `latest`.

**x86 vs ARM.** On x86, plain loads and stores already behave like acquire/release (**TSO**, total store order), so buggy `relaxed` code often "works" there and then breaks on weaker-ordered ARM (Apple M-series, AWS Graviton). Write to the C++ memory model, not to your test CPU.

> **Interview angle:** "Explain acquire/release." Draw the write-then-flag picture: release on the writer pairs with acquire on the reader. Add that `seq_cst` is the safe default when unsure.

---

## 6. Lock-free, wait-free and compare-and-swap

These are **progress guarantees**: what happens to others if one thread is paused at the worst moment (pre-empted, page fault).

| Term | Guarantee | Example |
|---|---|---|
| **Blocking** | A paused lock holder stops everyone | Mutex-protected queue |
| **Lock-free** | Some thread always progresses; one thread may retry many times | CAS retry loop |
| **Wait-free** | Every operation finishes in a bounded number of its own steps | `fetch_add` on most hardware; SPSC `try_push`/`try_pop` |

"Lock-free" does **not** mean "fast"; it means "a descheduled thread cannot block the others".

The usual building block is **compare-and-swap (CAS)**: "if the value is still X, set it to Y; otherwise tell me what it is now". Four threads tracking the largest position seen, without a lock:

```cpp
std::atomic<long> max_position{0};   // highest position seen by any thread (risk metric)

// Lock-free "update if larger" with a compare-and-swap (CAS) loop.
void record_position(long pos) {
    long current = max_position.load(std::memory_order_relaxed);

    while (pos > current &&
           !max_position.compare_exchange_weak(current, pos, std::memory_order_relaxed)) {
        // CAS failed: another thread changed it; 'current' now holds the new value, retry
    }
}
// 4 threads each call record_position((i * 7 + t) % 1'000'003) for i < 1,000,000
```

```text
max position = 1000002
```

A single-threaded Python check gives the same 1000002. Each failed CAS means another thread succeeded, so the system is lock-free; but one unlucky thread could retry indefinitely, so it is not wait-free.

Two traps in home-made lock-free structures:

- **ABA problem**: a thread reads pointer A and pauses; others pop A and later push a node at the same address. The CAS sees A and wrongly succeeds (fixes: version tags, hazard pointers).
- **Memory reclamation**: you cannot `delete` a node another thread may still be reading.

So experienced teams avoid lock-free linked structures and use **bounded, pre-allocated ring buffers**, where neither problem exists.

---

## 7. The SPSC ring buffer: design

A **ring buffer** is a fixed array used as a queue: the writer moves forward, the reader follows, both wrap around.

```text
 capacity = 8, indices grow forever, slot = index & 7

 slot:     0    1    2    3    4    5    6    7
         +----+----+----+----+----+----+----+----+
         |    |    | t2 | t3 | t4 | t5 |    |    |
         +----+----+----+----+----+----+----+----+
                     ^                   ^
                tail = 10            head = 14
                (next to read)       (next to write)

 size = head - tail = 4      free = capacity - size = 4
```

**SPSC** = **single producer, single consumer**. Only the producer writes `head`, only the consumer writes `tail`, so no variable has two writers and no CAS is needed. Both operations return "full"/"empty" instead of waiting, so they are **wait-free**.

Each design choice has a reason:

1. **Pre-allocated array**: no allocation on the hot path, no ABA, no reclamation.
2. **Power-of-two capacity**: `index % capacity` becomes `index & (capacity - 1)`, one AND instead of a division.
3. **Indices that only grow**: size is `head - tail`, full is `head - tail == capacity`. 64-bit counters take centuries to wrap, and unsigned subtraction stays correct anyway.
4. **Write, then publish**: producer writes the slot, then stores `head` with `release`; consumer loads `head` with `acquire`, then reads the slot (section 5's envelope).
5. **Separate cache lines** for `head` and `tail`, or each write by one core invalidates the other core's copy: **false sharing** (topic 7).
6. **Cached copy of the other side's index**: the producer re-reads the shared `tail` only when the queue *looks* full; the consumer re-reads `head` only when it *looks* empty. This cuts cross-core traffic.

---

## 8. Implementing and testing the SPSC ring buffer in C++

```cpp
#include <array>
#include <atomic>
#include <cassert>
#include <cstddef>
#include <cstdint>
#include <cstdio>
#include <optional>
#include <thread>

// Single-producer single-consumer ring buffer.
// Exactly ONE thread may call try_push and exactly ONE (other) thread may call try_pop.
template <typename T, std::size_t Capacity>
class SpscRing {
    static_assert(Capacity >= 2 && (Capacity & (Capacity - 1)) == 0,
                  "Capacity must be a power of two");

public:
    bool try_push(const T& value) {
        const std::size_t head = head_.load(std::memory_order_relaxed); // only we write head_

        if (head - tail_cache_ == Capacity) {                    // looks full: refresh our copy
            tail_cache_ = tail_.load(std::memory_order_acquire);

            if (head - tail_cache_ == Capacity) return false;    // really full
        }

        buffer_[head & (Capacity - 1)] = value;                  // 1. write the slot
        head_.store(head + 1, std::memory_order_release);        // 2. publish it
        return true;
    }

    std::optional<T> try_pop() {
        const std::size_t tail = tail_.load(std::memory_order_relaxed); // only we write tail_

        if (tail == head_cache_) {                               // looks empty: refresh our copy
            head_cache_ = head_.load(std::memory_order_acquire);

            if (tail == head_cache_) return std::nullopt;        // really empty
        }

        T value = buffer_[tail & (Capacity - 1)];                // 1. read the slot
        tail_.store(tail + 1, std::memory_order_release);        // 2. hand the slot back
        return value;
    }

private:
    // Each index lives on its own 64-byte cache line to avoid false sharing.
    alignas(64) std::atomic<std::size_t> head_{0}; // written by producer only
    alignas(64) std::size_t tail_cache_{0};        // producer's last view of tail_
    alignas(64) std::atomic<std::size_t> tail_{0}; // written by consumer only
    alignas(64) std::size_t head_cache_{0};        // consumer's last view of head_
    alignas(64) std::array<T, Capacity> buffer_{};
};
```

The consumer's `release` store of `tail` tells the producer "this slot may be overwritten", pairing with the producer's `acquire` load.

### Tests

A single-threaded test asserts the edges (empty, full, FIFO, wrap-around); a two-thread stress test pushes 10 million ticks with sequence numbers and checks every one arrives, in order.

```cpp
struct Tick {
    std::uint64_t seq;
    double price;
};

int main() {
    // Test 1 (not shown): capacity-4 ring, asserts empty, full, FIFO order, wrap-around

    // Test 2: two threads, 10 million ticks, check order and that nothing is lost
    {
        constexpr std::uint64_t N = 10'000'000;
        static SpscRing<Tick, 1024> q;

        std::thread producer([] {
            for (std::uint64_t i = 0; i < N; ++i) {
                Tick t{i, 100.0 + static_cast<double>(i % 100) * 0.01};

                while (!q.try_push(t)) { /* busy-spin until there is room */ }
            }
        });

        std::uint64_t expected = 0;
        double checksum = 0.0;

        while (expected < N) {
            if (auto t = q.try_pop()) {
                if (t->seq != expected) {
                    std::printf("ORDER BUG: got %llu expected %llu\n",
                                (unsigned long long)t->seq, (unsigned long long)expected);
                    return 1;
                }

                checksum += t->price;
                ++expected;
            }
        }

        producer.join();
        std::printf("test 2 (two threads): %llu ticks in order, checksum %.2f\n",
                    (unsigned long long)expected, checksum);
    }
}
```

```text
$ clang++ -std=c++20 -O2 -Wall -Wextra -pthread spsc.cpp -o spsc && ./spsc
test 1 (single thread): ok
test 2 (two threads): 10000000 ticks in order, checksum 1004950000.00

$ clang++ -std=c++20 -O1 -g -fsanitize=thread -pthread spsc.cpp -o spsc_tsan && ./spsc_tsan
test 1 (single thread): ok
test 2 (two threads): 10000000 ticks in order, checksum 1004950000.00
```

Check the checksum by hand: 10,000,000 × 100 + 100,000 cycles × (0.00 + 0.01 + … + 0.99) = 1,000,000,000 + 100,000 × 49.5 = 1,004,950,000. ThreadSanitizer found no race.

### What a bug looks like

Swap the two lines in `try_push` so `head_` is stored before the slot is written. On one run:

```text
test 1 (single thread): ok
ORDER BUG: got 533 expected 1557
```

The single-threaded test still passes. The consumer saw the new `head`, read slot `1557 & 1023 = 533` before it was written, and got the **old** tick from one lap earlier (seq 533). ThreadSanitizer flags that build at once: `data race ... in try_pop()`. That is why stress tests check sequence numbers, not just counts.

> **Try it yourself:** set the stress test's capacity to 2 and re-run. It must still pass, only slower, because the producer hits "full" far more often.

---

## 9. Measuring it: throughput vs tail latency

Don't just assume "lock-free is faster". Measure.

**Throughput test** (one thread pushes 20 million integers flat out, another pops): on one laptop run (Apple M1 Pro, macOS, no pinning) `std::mutex` + `std::queue` took about 0.75 s and the SPSC ring about 1.6 s. **The mutex queue won**: flat out, the producer grabs the lock many times in a row and inserts in batches, while the nearly-empty ring bounces cache lines between cores on every message. (This CPU has 128-byte cache lines, so `alignas(64)` is not even enough; see `std::hardware_destructive_interference_size`.)

Trading cares about **latency per message**, especially the tail. So the second test paces the producer to one timestamped message every ~1 µs and records how long each waited. The SPSC half (the mutex half is the same with a `lock_guard` around `push` and `front`/`pop`):

```cpp
static SpscRing<std::int64_t, 4096> rq;
std::thread producer([] {
    for (int i = 0; i < N; ++i) {          // N = 200,000 messages
        pace(1000);                        // busy-wait ~1 us between messages

        while (!rq.try_push(now_ns())) {}  // payload = send timestamp
    }
});

while (static_cast<int>(lat.size()) < N) {
    if (auto sent = rq.try_pop()) lat.push_back(now_ns() - *sent);
}

producer.join();
report("SPSC ring buffer", lat);           // sorts, prints p50/p99/p99.9/max
```

On one laptop run:

```text
mutex + std::queue   p50   2667 ns  p99 212792 ns  p99.9  638750 ns  max   765584 ns
SPSC ring buffer     p50     84 ns  p99    791 ns  p99.9   17042 ns  max    42500 ns
```

Repeated runs on the same busy laptop varied a lot (SPSC p50 about 80–400 ns; mutex p99 from tens of microseconds to several milliseconds), but the shape never changed: the consumer polling under the mutex keeps colliding with the producer, and collisions land in the tail. The SPSC consumer never takes a lock, so it can never stop the producer.

Always report **percentiles**, never just the mean, and treat laptop numbers as examples: on an isolated, pinned core (section 11) they tighten a lot.

> **Common misconception:** "Lock-free queues have higher throughput." Sometimes not. Their dependable advantage is that a slow or descheduled thread cannot block the other side, which removes the worst tail latencies.

---

## 10. Beyond SPSC: MPMC queues and the LMAX Disruptor

With several producers (five strategies sending orders to one gateway) or several consumers you need **MPSC** or **MPMC** queues, where threads claim slots with `fetch_add` or CAS on a shared index. A well-known bounded MPMC design (Dmitry Vyukov's) gives each slot its own sequence number.

Every extra producer adds contention on a shared index. A common trading alternative: one **SPSC queue per producer**, polled round-robin by the consumer.

```text
 strategy A --SPSC--+
 strategy B --SPSC--+--> gateway thread polls each queue in turn
 strategy C --SPSC--+
```

### The LMAX Disruptor

The **Disruptor** came from LMAX, a London exchange, around 2010–2011 (Martin Thompson and colleagues). Martin Fowler's 2011 article "The LMAX Architecture" describes its single-threaded business logic handling about 6 million orders per second. Its ideas:

- **One pre-allocated ring** of reused event objects, indexed by **sequence numbers**: claim, fill, publish.
- **Many consumers read the same ring**, each with its own sequence (journal, replicate, business logic), with dependencies between them (logic waits for the journaler).
- **Single-writer principle**: each piece of state has exactly one writing thread.
- **Batching** for lagging consumers, and a **wait strategy** per consumer (busy-spin, yield, sleep, block).

The architectural lesson: keep the core **single-threaded**, feed it through rings, and put I/O on other threads around it (topic 12).

---

## 11. Thread pinning, busy-spinning and sleeping

A perfect queue is still slow if its consumer is asleep, hopping between cores, or sharing a core with a log compressor.

| Waiting style | Wake-up latency | CPU cost | Use for |
|---|---|---|---|
| **Busy-spin** (`while (!q.try_pop()) {}`) | Nanoseconds after data arrives | 100% of one core, always | Feed handler, strategy, gateway |
| **Block / sleep** (condition variable) | The OS must wake you: microseconds or more | ~0 while idle | Logging, monitoring, admin |

Spin loops often add a CPU pause hint (`_mm_pause()` on x86) to save power. Low-latency teams happily burn whole cores: cores are cheaper than missed fills.

**Pinning** (CPU affinity) fixes a thread to one core so its caches stay warm and the scheduler never migrates it:

```cpp
// Pin the calling thread to one CPU core (Linux). Returns false where unsupported.
bool pin_to_core(int core) {
#ifdef __linux__
    cpu_set_t set;                  // needs <pthread.h> and <sched.h>
    CPU_ZERO(&set);
    CPU_SET(core, &set);
    return pthread_setaffinity_np(pthread_self(), sizeof(set), &set) == 0;
#else
    (void)core;
    return false;   // macOS has no hard pinning API; it only takes affinity hints
#endif
}
```

On the macOS laptop used here, a thread calling it printed `not supported here`; on Linux it pins. Production setups go further:

`isolcpus` / `nohz_full` boot options keep the scheduler and timer ticks off trading cores, interrupts are steered elsewhere, a hot queue's two threads sit on the **same socket** (NUMA, topic 7), and deep power-saving states are disabled.

On AWS, bare-metal instances give the most control; on shared VMs a noisy neighbour can still disturb you, one reason latency-critical trading runs in colocation (topic 10).

> **Interview angle:** "Your strategy thread's p99 jumps every few seconds. What do you check?" Contended locks, allocation or logging on the hot path, thread migration (pin), other processes on the core (isolate), sleeping waits (spin), false sharing.

---

## 12. Practice exercises

### Exercise 1 — Ring buffer arithmetic

Capacity 1024, `head = 5000`, `tail = 4100`. How many messages are queued, how many slots are free, and which slots do the next push and pop use?

**Answer:** size = 5000 − 4100 = 900; free = 1024 − 900 = 124. Next push writes slot `5000 & 1023 = 904`, next pop reads slot `4100 & 1023 = 4` (5000 − 4×1024 = 904; 4100 − 4×1024 = 4).

### Exercise 2 — Spot the bug

A colleague "simplified" `try_push` to `head_.store(head + 1, std::memory_order_release);` followed by `buffer_[head & (Capacity - 1)] = value;`. The unit test passes. What breaks?

**Answer:** The consumer can see the new `head` before the slot is written and read data from the previous lap. Our run of exactly this change printed `ORDER BUG: got 533 expected 1557` (1557 − 1024 = 533), and ThreadSanitizer reported a data race in `try_pop`. Write the data first, then publish with `release`.

### Exercise 3 — The clean wrong answer

Why did the racy counter print exactly 1,000,000 at `-O2`?

**Answer:** Assuming no other writer, the compiler made the loop one load, one add of 1,000,000, one store. Both threads loaded 0 and stored 1,000,000, so one thread's whole contribution was lost. Same undefined behaviour as at `-O0`; the fix is an atomic or a lock, not a flag.

### Exercise 4 — Size the ring

At the open the feed produces 2.0 million messages/s in bursts of up to 5 ms; the strategy consumes 1.5 million/s. Smallest power-of-two capacity that does not fill during a burst?

**Answer:** Backlog grows at 0.5 million/s × 0.005 s = 2,500 messages, so **4096**. Also decide what happens when it *is* full (block, drop and resync from a snapshot, alert); silently dropping market data is never acceptable.

### Exercise 5 — Design the fan-out

One feed handler must deliver every event to three strategy threads running at different speeds. Give two designs and a trade-off.

**Answer:** (a) Three SPSC rings, the event pushed three times: fully isolated, a slow strategy only fills its own ring, but three copies. (b) A Disruptor-style single ring with one read sequence per strategy: one copy, but the producer may not overwrite a slot until the *slowest* reader passes it, so one slow strategy stalls all. Neither needs MPMC.

### Exercise 6 — Interview: where is `relaxed` enough?

**Answer:** Each side loads its *own* index with `relaxed` (`head_` in `try_push`, `tail_` in `try_pop`) because it is the only writer. Loads of the *other* side's index need `acquire` and stores of your own need `release`, because those are where slot data changes hands. A pure statistics counter can be `relaxed` too.

---

## 13. Summary

- A **data race** is undefined behaviour and can pass tests: use atomics or locks, and ThreadSanitizer.
- Mutexes are fine off the hot path; under **contention** they wreck tail latency. Avoid **deadlock** with one lock order, `std::scoped_lock`, or no sharing.
- **Release** on the writer + **acquire** on the reader: what was written before the flag is visible after it. x86 hides ordering bugs that ARM exposes.
- **Lock-free**: some thread always progresses. **Wait-free**: every operation finishes in bounded steps. Neither means "faster" by itself.
- The **SPSC ring buffer** (pre-allocated, power-of-two, monotonic indices, write-then-publish, separate cache lines, cached indices) is wait-free and the backbone of trading pipelines. Test with sequence numbers and TSan; measure percentiles.
- The **LMAX Disruptor**: one ring, sequence numbers, many readers, single writer.
- Hot threads **busy-spin** on **pinned**, isolated cores; cold threads sleep.

### Key terms

| Term | Plain meaning |
|---|---|
| Data race | Unsynchronised access to the same memory, at least one write; undefined behaviour in C++ |
| Contention | Threads colliding on the same lock or cache line |
| Deadlock | Threads waiting on each other forever |
| Acquire / release | Pairing that makes writes before a release visible after the matching acquire |
| Compare-and-swap (CAS) | "Set the value only if it is still what I expect" |
| Lock-free | Some thread always makes progress |
| Wait-free | Every operation finishes in bounded steps |
| SPSC ring buffer | Fixed circular queue with one writer and one reader |
| LMAX Disruptor | Ring design with sequence numbers and many readers |
| Busy-spin | Waiting by looping instead of sleeping |

### Further reading

- Anthony Williams, *C++ Concurrency in Action* (2nd ed.).
- Martin Fowler, "The LMAX Architecture" (2011), and the LMAX Disruptor technical paper.
- Jeff Preshing's blog posts on acquire and release semantics.

Next: **topic 10 — Low-latency networking**: where the data in these queues comes from.
