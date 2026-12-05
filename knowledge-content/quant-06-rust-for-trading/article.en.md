# Rust for Trading Systems

## 1. Why Rust shows up in trading

It is 3 a.m. and your crypto market-making gateway crashes. The core dump points to a C++ `PriceLevel*` that was kept after the vector holding it grew — the exact bug from topic 05. The process restarts, reconnects to eight exchanges, reconciles open orders, and for four minutes you are quoting nothing while the market moves.

Bugs like this — **use-after-free**, dangling pointers, **data races** between threads — are the classic failure modes of C++ systems. They are hard to find in testing because they depend on timing and memory layout. **Rust** is a systems language designed so that this whole class of bugs is rejected **by the compiler**, while keeping C++-level performance: no garbage collector, structs laid out in memory as you choose, zero-cost abstractions.

That combination is why Rust appears in trading job ads, especially at:

- **Crypto trading firms and exchanges** — many of these teams were founded after Rust 1.0 (2015), so they had no legacy C++ codebase to protect, and they often run many venue connections over WebSocket/REST where Rust's async ecosystem is strong.
- **Newer infrastructure projects** — for example the open-source NautilusTrader platform, which describes itself as a Rust-native engine with Python bindings (check its docs for current status).
- **Teams adding a safe component** next to an existing C++ core: a market-data normaliser, a risk service, a recorder.

Traditional HFT shops and banks still run mostly on C++ (huge codebases, tooling, hiring pool). As a quant developer you will most likely be **reading C++ and Rust both**, so this topic teaches Rust *by contrast with what you just learned*: the same ideas — ownership, moves, RAII, templates, avoiding allocation — but enforced by the compiler.

> **Note on code:** the Rust snippets here were checked by careful reading, not by running a compiler on this course's machine. Where a snippet is meant to be rejected by the compiler, the comment names the error you should expect. Try them on the Rust Playground (play.rust-lang.org).

> **Interview angle:** "Why would a trading firm pick Rust over C++?" A balanced answer: memory and thread safety checked at compile time with the same performance class as C++, a modern build tool (Cargo), and strong async networking — against a smaller talent pool, a steeper learning curve, and less mature low-latency vendor tooling than C++.

---

## 2. Rust in ten minutes, for a C++ or Python developer

```rust
// A struct with fields; no inheritance, no constructors, no null
#[derive(Debug, Clone, Copy, PartialEq)]
struct Quote {
    bid: i64, // price in ticks
    ask: i64,
}

impl Quote {
    // An associated function, used like a constructor
    fn new(bid: i64, ask: i64) -> Self {
        Quote { bid, ask }
    }

    // A method: &self borrows the quote read-only
    fn spread(&self) -> i64 {
        self.ask - self.bid
    }
}

fn main() {
    let q = Quote::new(650_000, 650_002); // immutable by default
    let mut mid_sum = 0;                  // `mut` is required to change a variable
    mid_sum += (q.bid + q.ask) / 2;
    println!("{:?} spread={} mid_sum={}", q, q.spread(), mid_sum);
    // Expected: Quote { bid: 650000, ask: 650002 } spread=2 mid_sum=650001
}
```

What to notice, coming from C++ or Python:

| Rust | Closest C++ / Python idea |
|---|---|
| `let x = 5;` immutable; `let mut x` to change it | `const` by default |
| `struct` + `impl` block; `trait` | class without inheritance; interface |
| `#[derive(Debug, Clone, Copy)]` | compiler-generated printing and copying |
| `Option<T>`, `Result<T, E>` | `std::optional`, `std::expected` (C++23) — no null, no exceptions |
| `Vec<T>`, `String`, `HashMap<K, V>` | `std::vector`, `std::string`, `std::unordered_map` |
| **Cargo** and **crates** (packages from crates.io) | CMake + Conan/vcpkg; pip packages |

Build modes matter as in C++: `cargo build` is a debug build (slow, with integer-overflow checks); `cargo build --release` is optimised. Never benchmark a debug build.

---

## 3. Ownership: every value has exactly one owner

Rust's central rule:

1. Every value has **one owner** (a variable, a struct field, a collection).
2. Assigning or passing a value **moves** it; the old name can no longer be used.
3. When the owner goes out of scope, the value is **dropped** (its destructor runs — RAII, as in C++).

In C++, `b = a` copies by default and you write `std::move` to move. Rust is the reverse: **move by default**, and you write `.clone()` when you really want a copy. Cheap plain-data types like `i64` or our `Quote` can opt into implicit copying with `#[derive(Clone, Copy)]`.

```rust
#[derive(Debug)]
struct Order {
    client_id: String, // owns a heap buffer, so Order is not Copy
    qty: i64,
}

fn main() {
    let o = Order { client_id: String::from("mm-42"), qty: 5 };
    let mut book: Vec<Order> = Vec::with_capacity(1024); // like reserve(1024)

    book.push(o);              // `o` is MOVED into the vector
    // println!("{}", o.qty);  // error[E0382]: borrow of moved value: `o`

    let copy = book[0].client_id.clone(); // explicit, visible copy (allocates)
    println!("{} {}", copy, book.len());  // Expected: mm-42 1
}                                         // book dropped here: every Order and String freed
```

The commented line is a **compile error**, not a runtime crash. In C++ the equivalent (`book.push_back(std::move(o)); use(o.qty);`) compiles and reads a moved-from object.

Two latency consequences:

- **Copies are visible.** A `.clone()` in a code review is a flag: "this may allocate". C++ copies hide behind `=` and by-value parameters (topic 05, section 4).
- **No hidden refcounts.** Shared ownership exists (`Rc<T>`, `Arc<T>` — Rust's `shared_ptr`), but you must ask for it explicitly.

> **Common misconception:** "Moves in Rust copy the whole object." A move is a shallow bitwise copy of the value itself (for a `String`: pointer, length, capacity — 24 bytes), and the compiler often removes even that. The heap buffer is never duplicated.

---

## 4. Borrowing: many readers or one writer

Moving everything around would be impractical, so Rust lets you **borrow** a value through a reference:

| Reference | Meaning | How many at once |
|---|---|---|
| `&T` (shared borrow) | Read-only access | Any number |
| `&mut T` (mutable borrow) | Read-write access | Exactly one, and no `&T` at the same time |

This is the **borrowing rule**: *either many readers or one writer, never both*. The part of the compiler that enforces it is the **borrow checker**.

Here is the topic 05 crash again, written in Rust:

```rust
struct PriceLevel { price_ticks: i64, total_qty: i64 }

fn main() {
    let mut levels: Vec<PriceLevel> = Vec::new();
    levels.push(PriceLevel { price_ticks: 20_000, total_qty: 5 });

    let best = &levels[0];   // shared borrow of an element
    levels.push(PriceLevel { price_ticks: 20_001, total_qty: 7 });
    // error[E0502]: cannot borrow `levels` as mutable because it is also borrowed as immutable

    println!("{}", best.total_qty);
}
```

`push` needs `&mut levels` (it may reallocate), but `best` still holds a `&levels[...]` that is used later. In C++ this compiles and crashes on some runs; in Rust it does not compile. The fix is the same design fix as in C++: store an **index** (`let best_idx = 0;`) instead of a reference, or finish using `best` before pushing.

Why it matters for trading code:

- The same rule makes **data races impossible in safe Rust**: a data race needs two threads accessing the same memory with at least one writing, which is exactly "a writer plus another reader/writer".
- It also lets the compiler assume a `&mut` is not aliased, which can help optimisation (topic 08 discusses aliasing and vectorisation).

The cost: the borrow checker rejects some programs that are actually correct, especially graph-like structures (an order book where orders point to their level and levels to their orders). The usual Rust answer is **indices into arrays** (an "arena") instead of pointers — which, as topic 07 explains, is also more cache-friendly.

---

## 5. Lifetimes: references cannot outlive their data

A **lifetime** is the compiler's name for "the region of code where a reference is valid". Most of the time it is inferred. You see lifetime annotations (`'a`) only when a function returns a reference and the compiler needs to know *which input* it borrows from.

```rust
struct Level { price_ticks: i64, qty: i64 }
struct Book { bids: Vec<Level> }

// The returned reference lives as long as the borrowed book: 'a ties them together
fn best_bid<'a>(book: &'a Book) -> Option<&'a Level> {
    book.bids.iter().filter(|l| l.qty > 0).max_by_key(|l| l.price_ticks)
}

// Rejected: returning a reference to a local that dies at the end of the function
// fn make_symbol() -> &String {
//     let s = String::from("BTC-PERP");
//     &s
// }   // error[E0106]: missing lifetime specifier — and there is no valid lifetime to give
```

The intuition: `'a` is not something you *choose*; it is a promise you *describe*. "The `Level` I return lives inside the `Book` you lent me, so you may use it as long as the book is alive and not mutated." The dangling-reference bug from topic 05 (`return s;` of a local) cannot be expressed in safe Rust — the fix is to return the owned `String` itself (a move, no copy).

Rules of thumb for beginners:

- Functions that take references and return owned values (`i64`, `String`, `Vec`) need no annotations.
- If you are fighting lifetimes in a struct (`struct Parser<'a> { buf: &'a [u8] }`), it is fine — that is a zero-copy parser borrowing an input buffer, which is exactly what fast market-data decoding wants.
- If the fight goes on for long, consider owning the data or using indices.

---

## 6. `Option` and `Result`: no null, no exceptions

Rust has no null and no exceptions. Absence and failure are **values** in the type system:

```rust
enum Option<T> { Some(T), None }       // "maybe a value" (built into the standard library)
enum Result<T, E> { Ok(T), Err(E) }    // "a value or an error"
```

The compiler forces you to handle both cases before you can use the value. For a trading system that is a big deal: an exchange sends `"price":""` or a field you did not expect, and the code path that handles it was written on purpose, not discovered in production.

```rust
#[derive(Debug)]
enum ParseError {
    Empty,
    BadNumber(String),
    OffTick { price: f64, tick: f64 },
}

// Convert "65000.50" into integer ticks of 0.10
fn parse_price(s: &str, tick: f64) -> Result<i64, ParseError> {
    if s.is_empty() {
        return Err(ParseError::Empty);
    }

    let px: f64 = s.parse().map_err(|_| ParseError::BadNumber(s.to_string()))?;
    let ticks = (px / tick).round();

    if (ticks * tick - px).abs() > tick * 1e-6 {
        return Err(ParseError::OffTick { price: px, tick });
    }

    Ok(ticks as i64)
}

fn main() {
    for s in ["65000.50", "", "65k", "65000.55"] {
        match parse_price(s, 0.10) {
            Ok(t) => println!("{s:>9} -> {t} ticks"),
            Err(e) => println!("{s:>9} -> error {e:?}"),
        }
    }
    // Expected:
    //  65000.50 -> 650005 ticks
    //           -> error Empty
    //       65k -> error BadNumber("65k")
    //  65000.55 -> error OffTick { price: 65000.55, tick: 0.1 }
}
```

Check the first line by hand: 65000.50 / 0.10 = 650,005 ticks. For 65000.55, the nearest tick count is 650,005 or 650,006 (65000.50 or 65000.60), and both are 0.05 away, which is far more than the tolerance, so it is rejected as off-tick.

The **`?` operator** is the key ergonomic piece: `expr?` means "if this is `Err`, return it from the current function now; otherwise unwrap the `Ok` value". It replaces exception propagation, but every place an error can leave a function is visible in the source.

What about crashes? `panic!` exists (and `.unwrap()` on `None`/`Err` panics), but it is reserved for bugs — "this should be impossible". Many trading teams forbid `.unwrap()` on hot-path and gateway code in review, because a panic in the order gateway is the same 3 a.m. outage as a segfault.

> **Interview angle:** "How does Rust handle errors?" `Result<T, E>` + `?` for recoverable errors that the type system forces you to handle; `panic!` for bugs. Bonus: errors as values have no hidden control flow and no unwinding cost on the success path.

---

## 7. Enums and `match`: modelling order events

Rust **enums** are *sum types*: a value is exactly one of several variants, and each variant can carry its own data. They are perfect for the message types of a trading system, where an exchange report is either an ack, a fill, a cancel or a reject — never two at once.

```rust
#[derive(Debug, Clone, Copy, PartialEq)]
enum Side { Buy, Sell }

#[derive(Debug)]
enum OrderEvent {
    Ack { client_id: u64 },
    Fill { client_id: u64, side: Side, price_ticks: i64, qty: i64 },
    Cancelled { client_id: u64 },
    Rejected { client_id: u64, reason: String },
}

struct Position { qty: i64, cash_ticks: i64 }

impl Position {
    fn on_event(&mut self, ev: &OrderEvent) {
        match ev {
            OrderEvent::Fill { side: Side::Buy, price_ticks, qty, .. } => {
                self.qty += qty;
                self.cash_ticks -= price_ticks * qty;
            }
            OrderEvent::Fill { side: Side::Sell, price_ticks, qty, .. } => {
                self.qty -= qty;
                self.cash_ticks += price_ticks * qty;
            }
            OrderEvent::Rejected { reason, .. } => eprintln!("reject: {reason}"),
            OrderEvent::Ack { .. } | OrderEvent::Cancelled { .. } => {}
        }
    }
}

fn main() {
    let mut pos = Position { qty: 0, cash_ticks: 0 };
    let events = [
        OrderEvent::Ack { client_id: 1 },
        OrderEvent::Fill { client_id: 1, side: Side::Buy, price_ticks: 650_000, qty: 3 },
        OrderEvent::Fill { client_id: 2, side: Side::Sell, price_ticks: 650_010, qty: 1 },
        OrderEvent::Rejected { client_id: 3, reason: "price collar".into() },
    ];

    for ev in &events {
        pos.on_event(ev);
    }

    println!("qty={} cash_ticks={}", pos.qty, pos.cash_ticks);
    // Expected (the reject line goes to stderr): qty=2 cash_ticks=-1299990
}
```

By hand: buy 3 at 650,000 → qty 3, cash −1,950,000; sell 1 at 650,010 → qty 2, cash −1,950,000 + 650,010 = −1,299,990.

The killer feature is that `match` is **exhaustive**. Add a new variant `Expired { client_id: u64 }` next month, and every `match` that does not handle it fails to compile (`error[E0004]: non-exhaustive patterns`). In C++ with a `switch` over an `enum` plus a `default:`, the new message silently falls into the default branch — a classic source of position breaks.

Two design notes:

- The enum is as large as its largest variant plus a tag. `Rejected` holds a `String` (24 bytes); if you care about the size of events in a queue, store a reason **code** (`u16`) instead.
- Use it for **state machines** too: `enum OrderState { PendingNew, Live { leaves: i64 }, PartiallyFilled { .. }, Done }` makes illegal states unrepresentable.

---

## 8. Zero-cost abstractions: iterators, generics, newtypes

"Zero-cost" means: the abstraction compiles to the same machine code you would write by hand. Rust takes the C++ idea and keeps it.

### Iterators

```rust
// Notional of all buy fills: no explicit loop, no temporary Vec
fn buy_notional(fills: &[(i64, i64, bool)]) -> i64 {
    fills.iter()
        .filter(|(_, _, is_buy)| *is_buy)
        .map(|(px, qty, _)| px * qty)
        .sum()
}
```

The chain `iter().filter().map().sum()` is lazy and allocates nothing; in a release build it compiles down to one loop, as fast as a hand-written `for`. Iterators also remove most **bounds checks**: indexing `v[i]` in Rust checks `i < v.len()` (and panics otherwise), while iterating does not need to.

### Generics vs trait objects

**Generics** (`fn run<S: Strategy>(s: &mut S)`) are compiled once per concrete type — **monomorphisation**, like C++ templates — so calls are static and inlinable. **Trait objects** (`fn run(s: &mut dyn Strategy)`) dispatch through a **vtable**, like virtual functions. Same trade-off as topic 05, section 8, same answer: generics in the hot path, `dyn` at the edges (plug-ins, heterogeneous collections).

### Newtypes: type safety for free

```rust
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
struct PriceTicks(i64);

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
struct Qty(i64);

fn send_order(price: PriceTicks, qty: Qty) { /* ... */ }

// send_order(Qty(5), PriceTicks(650_000));  // error[E0308]: mismatched types
```

A **newtype** wraps one value in a struct. At runtime `PriceTicks` is just an `i64` (same size, same registers), but the compiler will not let you pass a quantity where a price is expected. Swapped arguments in `send_order(qty, price)` are a real-world way to send a 650,000-lot order at price 5.

---

## 9. Fearless concurrency: `Send`, `Sync`, threads and channels

Rust extends ownership to threads with two **marker traits** the compiler computes automatically:

- **`Send`**: a value of this type can be **moved** to another thread.
- **`Sync`**: a `&T` can be **shared** between threads (i.e. `&T` is `Send`).

Most types are both. The exceptions are exactly the dangerous ones: `Rc<T>` (a non-atomic refcount) is neither `Send` nor `Sync`; `RefCell<T>` (runtime-checked borrowing for one thread) is not `Sync`. Try to send an `Rc` into `std::thread::spawn` and the program does not compile (`error[E0277]: Rc<...> cannot be sent between threads safely`). The thread-safe versions are `Arc<T>` (atomic refcount — exactly `shared_ptr`) and `Mutex<T>` / `RwLock<T>`.

A typical layout for a trading process: a market-data thread decodes messages and passes them to a strategy thread through a channel.

```rust
use std::sync::mpsc;
use std::thread;

#[derive(Debug, Clone, Copy)]
struct BookTop { bid: i64, ask: i64, seq: u64 }

fn main() {
    // A bounded channel: if the strategy falls behind, the sender blocks (back-pressure)
    let (tx, rx) = mpsc::sync_channel::<BookTop>(1024);

    let feed = thread::spawn(move || {
        for seq in 0..5u64 {
            let top = BookTop { bid: 650_000 + seq as i64, ask: 650_002 + seq as i64, seq };
            tx.send(top).expect("strategy thread hung up");
        }
        // tx dropped here: the channel closes and the receiver's loop ends
    });

    let strategy = thread::spawn(move || {
        let mut last_mid = 0;

        for top in rx {
            last_mid = (top.bid + top.ask) / 2;
        }

        last_mid
    });

    feed.join().unwrap();
    println!("last mid = {}", strategy.join().unwrap()); // Expected: last mid = 650005
}
```

By hand: the last message has `seq = 4`, so bid 650,004, ask 650,006, mid 650,005.

Notice what the compiler checked for you: `tx` was **moved** into the feed thread and `rx` into the strategy thread (the `move` closures), so no one else can use them; `BookTop` is `Copy + Send`; there is no shared mutable state at all. If you tried to let both threads mutate one `Vec` without a `Mutex`, it would not compile.

For the hot path, the standard `mpsc` channel is a reasonable start but not the fastest option. Low-latency Rust code uses crates such as `crossbeam` channels or lock-free SPSC ring buffers (topic 09 builds one in C++), plus thread pinning and busy-spinning — the same techniques as in C++. Rust guarantees **no data races**; it does **not** guarantee no deadlocks, no priority inversion or good latency. Those are still your design job.

> **Common misconception:** "Rust prevents all concurrency bugs." It prevents data races in safe code. Deadlocks (two mutexes locked in opposite orders), logical races (checking a position then sending an order based on a stale value) and starvation are still possible.

---

## 10. Async with tokio: many connections, few threads

A crypto trading process often holds dozens of WebSocket connections: market data and private order streams on several exchanges, each with heartbeats, reconnects and rate limits. One OS thread per connection works but wastes memory and context switches. **Async** Rust lets one thread juggle many I/O tasks.

The concept in four points:

1. An `async fn` returns a **future** — a value describing work that can pause while waiting for I/O. Futures are **lazy**: nothing happens until something `.await`s or spawns them.
2. A **runtime** (the de facto standard is **tokio**) polls futures, parks them while their socket has no data, and wakes them when it does (using epoll on Linux, kqueue on macOS).
3. `tokio::spawn` runs a task concurrently; `tokio::select!` waits on several futures and runs the branch of whichever finishes first.
4. Tasks must not **block**: a long CPU loop or a `std::thread::sleep` inside a task stalls every other task on that worker thread.

A sketch of one exchange connection. It needs the `tokio` crate, and the WebSocket types are stand-ins with their bodies elided, not a real library API — read it for the shape, not to compile:

```rust
use std::time::Duration;
use tokio::time::{interval, sleep};

// Stand-ins for a real WebSocket client, split into a read half and a write half
struct Reader;
struct Writer;
async fn connect(url: &str) -> Result<(Reader, Writer), String> { todo!() }
impl Reader { async fn next_message(&mut self) -> Option<String> { todo!() } }
impl Writer { async fn send_ping(&mut self) -> Result<(), String> { todo!() } }

async fn run_feed(url: &str) {
    let mut backoff = Duration::from_millis(100);

    loop {
        match connect(url).await {
            Ok((mut reader, mut writer)) => {
                backoff = Duration::from_millis(100);         // reset after a good connect
                let mut heartbeat = interval(Duration::from_secs(15));

                loop {
                    tokio::select! {
                        msg = reader.next_message() => match msg {
                            Some(m) => handle(m),             // decode + forward to the strategy
                            None => break,                    // stream closed: reconnect
                        },
                        _ = heartbeat.tick() => {
                            if writer.send_ping().await.is_err() { break; }
                        }
                    }
                }
            }
            Err(e) => eprintln!("connect failed: {e}"),
        }

        sleep(backoff).await;                                 // exponential backoff, capped
        backoff = (backoff * 2).min(Duration::from_secs(30));
    }
}

fn handle(_m: String) {}
```

The 3 a.m. disconnect is now a few lines: the stream ends, the inner loop breaks, the outer loop sleeps with **exponential backoff** (100 ms, 200 ms, 400 ms … capped at 30 s) and reconnects. (Topic 37 adds what must happen *after* the reconnect: resubscribe, resync the book from a snapshot, reconcile orders.)

Where async fits and where it does not:

| Workload | Good fit |
|---|---|
| Many exchange connections, REST calls, a risk/position service, a data recorder | **Async (tokio)** — I/O-bound, thousands of tasks, latency in ms |
| The tick-to-trade hot path of an HFT strategy | **Dedicated pinned threads**, busy-spinning on a ring buffer, no runtime scheduling in between |

A common architecture combines them: async tasks own the network edges and hand decoded messages to a synchronous, single-threaded strategy core through lock-free queues.

---

## 11. Performance notes: `unsafe`, bounds checks, FFI

Rust is in the same performance class as C++ because it compiles through LLVM (the same back end as clang) with no runtime or GC. A few practical points:

- **Bounds checks**: `v[i]` checks the index. In hot loops, prefer iterators or slices (the compiler can often prove the bounds once), and measure before reaching for `get_unchecked`.
- **`unsafe`**: a block where you may dereference raw pointers, call C functions or skip checks. It does not turn off the borrow checker; it lets you make promises the compiler cannot verify. Good practice: keep `unsafe` small, wrapped in a safe API, with a comment stating the invariant (`// SAFETY: idx < len checked above`). A ring buffer or a kernel-bypass network driver will contain some.
- **Integer overflow**: panics in debug builds, wraps silently in release builds by default. For quantities and PnL use `checked_add` / `saturating_add` where overflow is possible, or `i128` for intermediate notional.
- **Allocation**: the same rules as topic 05 — `Vec::with_capacity`, reuse buffers with `clear()`, avoid `String` building and `format!` on the hot path, use `&str` / `&[u8]` slices for zero-copy parsing.
- **FFI (foreign function interface)**: Rust calls C directly (`extern "C"`) and can expose a C ABI, so it can link to a C++ core through a C layer. **PyO3** builds Python extension modules in Rust — a popular path for putting a fast Rust core under a Python research API.
- **SIMD**: `std::arch` intrinsics and auto-vectorisation work as in C++ (topic 08); the portable `std::simd` module has long been nightly-only — check its current status.

---

## 12. C++ vs Rust: choosing for a trading team

There is no universal winner; it is a team and codebase decision.

| Criterion | C++ | Rust |
|---|---|---|
| Memory / thread safety | Discipline, reviews, sanitizers, static analysis | Compile-time guarantees in safe code |
| Raw latency ceiling | Top tier | Same tier in practice |
| Existing code, vendor SDKs, FIX engines, kernel-bypass libraries | Huge, mature | Growing; often via C bindings |
| Hiring pool for low-latency work | Large and experienced | Smaller, growing fast |
| Learning curve | Long (UB, legacy features) | Steep at first (borrow checker) |
| Build, packages, tests | Fragmented (CMake, Conan/vcpkg…) | Cargo, one standard |
| Async networking | Several libraries (Asio, …) | tokio ecosystem, very strong |

Typical decisions in practice:

- **Established HFT / market maker with a large C++ core**: stay in C++, maybe write new standalone services (recorders, risk, tooling) in Rust.
- **New crypto trading firm**: Rust end to end is common — safety plus async for dozens of venue connections, and the latency needs (microseconds to milliseconds over the internet to an exchange) are well within reach.
- **Research-heavy fund**: Python for research, with Rust (via PyO3) or C++ (via pybind11) for the few hot kernels.

For your career, the safest plan is: get solid in C++ (still the interview language at most HFT firms), learn enough Rust to read and write services, and be able to explain this table.

> **Interview angle:** If asked "C++ or Rust for a new order gateway?", don't pick a side blindly. Ask about the existing codebase, the team's skills, the latency target and the venues (colocated binary protocol vs WebSocket over the internet), then argue from those.

---

## 13. Practice exercises

### Exercise 1 — Predict the compiler's verdict

Which of these compile? For those that don't, name the rule.

```rust
// (a)
let s = String::from("BTC-PERP");
let t = s;
println!("{s}");

// (b)
let q = Quote { bid: 1, ask: 2 };   // Quote derives Clone, Copy
let r = q;
println!("{}", q.bid);

// (c)
let mut v = vec![1, 2, 3];
let first = &v[0];
v.push(4);
println!("{first}");
```

**Answer:** (a) does not compile: `String` is not `Copy`, so `let t = s` **moves** it and `s` can't be used (E0382). (b) compiles: `Quote` is `Copy`, so `let r = q` copies the two `i64`s and `q` stays valid. (c) does not compile: `first` is a shared borrow still used after `v.push(4)`, which needs a mutable borrow (E0502) — the compiler is preventing the "pointer into a reallocated vector" bug.

### Exercise 2 — Fix the borrow error with an index

Rewrite (c) so that it compiles and prints the first element after the push.

**Answer:** Keep an index or copy the value instead of a reference:

```rust
let mut v = vec![1, 2, 3];
let first_idx = 0;
v.push(4);
println!("{}", v[first_idx]); // Expected: 1
```

Or `let first = v[0];` (an `i32` is `Copy`, so this copies the value and holds no borrow). The idea carries straight into order books: store level **indices**, not references.

### Exercise 3 — Compute a position by hand

Using the `Position::on_event` code from section 7, starting flat, process: Fill Buy 2 @ 100, Fill Buy 1 @ 103, Fill Sell 3 @ 104, Rejected, Ack. What are `qty` and `cash_ticks`? What is the realised PnL in ticks?

**Answer:** Buy 2 @ 100 → qty 2, cash −200. Buy 1 @ 103 → qty 3, cash −303. Sell 3 @ 104 → qty 0, cash −303 + 312 = **+9**. Reject and Ack don't change anything. Final `qty = 0`, `cash_ticks = 9`; since the position is flat, the realised PnL is the cash: **+9 ticks** (before fees).

### Exercise 4 — Add an event variant

The exchange introduces "self-trade prevention" cancels. You add `OrderEvent::StpCancelled { client_id: u64 }`. What happens when you build, and why is that good?

**Answer:** Every exhaustive `match` on `OrderEvent` that doesn't mention the new variant fails with E0004 (non-exhaustive patterns), including `Position::on_event` — but only if it has no wildcard `_ =>` arm. That is the point: the compiler lists every place that must decide what an STP cancel means. Lesson: **avoid `_ =>` catch-alls on message enums**, list variants explicitly (as section 7 does with `Ack | Cancelled`), so new variants can't slip through silently.

### Exercise 5 — `parse_price` by hand

With a 0.10 tick, what does `parse_price` return for `"0.30"`, `"abc"`, and `"65000.04"`?

**Answer:** `"0.30"`: 0.30 / 0.10 = 2.9999999999999996 in floating point; `round()` gives 3; 3 × 0.10 = 0.30000000000000004, which differs from 0.30 by about 5.6e-17, far below the tolerance 1e-7 → `Ok(3)`. `"abc"`: `parse` fails → `Err(BadNumber("abc"))`. `"65000.04"`: nearest tick count 650,000 (65000.00), off by 0.04 > 1e-7 → `Err(OffTick { .. })`. The tolerance check is what makes the floating-point division safe.

### Exercise 6 — Spot the threading bug

A colleague writes:

```rust
use std::rc::Rc;
use std::cell::RefCell;

let book = Rc::new(RefCell::new(Vec::<i64>::new()));
let b2 = book.clone();
std::thread::spawn(move || b2.borrow_mut().push(1));
```

What happens and how do you fix it?

**Answer:** It doesn't compile: `Rc` is not `Send` (its refcount is not atomic), so `b2` cannot move into the new thread (E0277); `RefCell` is not `Sync` either. Fix: `Arc<Mutex<Vec<i64>>>` and `b2.lock().unwrap().push(1)` — or better for a trading design, don't share the book at all: give it to one thread and send it updates through a channel (section 9).

### Exercise 7 — Design: which parts in async?

You are building a crypto stat-arb system: market data from 6 exchanges over WebSocket, a strategy computing spreads every update, orders through REST and WebSocket, a Postgres writer for fills. Which components would you write with tokio, and which as plain threads?

**Answer:** Tokio for the I/O-bound edges: the 6 market-data connections (reconnect, heartbeat, backoff), the order gateways (REST + private WebSocket), the fill writer (async database client). The strategy core as one synchronous thread fed by a bounded channel or ring buffer: it is CPU-bound, must be deterministic (same code for backtest replay, topic 12), and must not be stalled by other tasks. If latency becomes critical, pin that thread and busy-poll its queue.

---

## 14. Summary

- Rust gives C++-class performance (LLVM, no GC, zero-cost abstractions) while the compiler rejects use-after-free, dangling references and data races in safe code.
- **Ownership**: one owner, **move by default**, `.clone()` for visible copies, drop = RAII.
- **Borrowing**: many `&T` or one `&mut T`; it turns topic 05's invalidation bug into a compile error. Use indices instead of references in book structures.
- **Lifetimes** describe how long a borrowed reference is valid; usually inferred.
- **`Option`/`Result` + `?`**: no null, no exceptions; `panic!` only for bugs; avoid `.unwrap()` in gateways.
- **Enums + exhaustive `match`** model order events and state machines; avoid `_ =>` catch-alls.
- **Generics** = templates (static, inlined), **`dyn Trait`** = virtual calls; **newtypes** add type safety for free.
- **`Send`/`Sync`** make thread safety a compile-time property; channels and `Arc<Mutex<_>>` are the tools; deadlocks are still possible.
- **Async (tokio)** suits many I/O connections; the hot path stays on dedicated threads.
- The C++ vs Rust choice depends on codebase, team, venues and latency target.

### Key terms

| Term | Plain meaning |
|---|---|
| Ownership | Each value has one owner that frees it when it goes out of scope |
| Move | Transfer of ownership; the old variable becomes unusable |
| Borrow (`&T`, `&mut T`) | A reference: many read-only or one read-write |
| Borrow checker | The compiler pass enforcing the borrowing rules |
| Lifetime (`'a`) | The region where a reference is valid |
| `Option` / `Result` | "Maybe a value" / "value or error", replacing null and exceptions |
| `?` operator | Return the error early, otherwise unwrap the value |
| Exhaustive `match` | Every enum variant must be handled, or it does not compile |
| Monomorphisation | Compiling a separate copy of generic code per concrete type |
| Newtype | A one-field struct giving a value its own type at zero cost |
| `Send` / `Sync` | Safe to move to / share between threads |
| `Arc` | Atomically reference-counted pointer (Rust's `shared_ptr`) |
| Future / tokio | A pausable async computation / the most used async runtime |
| `unsafe` | Code where you uphold invariants the compiler can't check |

### Further reading

- Steve Klabnik and Carol Nichols, *The Rust Programming Language* ("the Book", free online) — chapters on ownership, enums, error handling, concurrency.
- The tokio tutorial (tokio.rs) — async concepts and `select!`.
- Mara Bos, *Rust Atomics and Locks* — the bridge to topic 09.

Next: **memory layout and CPU caches** — why where your data sits in memory matters as much as the language you write it in.
