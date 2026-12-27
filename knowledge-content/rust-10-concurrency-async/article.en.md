# Concurrency and Async

A web server spends most of its life waiting: for the network, for the database, for a disk. A server that handles one request at a time would waste almost all of that time. Rust gives you two tools for doing many things at once, **threads** and **async tasks**, and the compiler checks that neither of them causes a data race.

## 1. Concurrency and parallelism

**Concurrency** means several jobs are in progress during the same period. **Parallelism** means several jobs are executing at the same instant, on different CPU cores. One cook who watches three pots is concurrent. Three cooks are parallel.

The kind of work decides the tool.

| Kind of work | Examples | Good fit |
|---|---|---|
| I/O-bound (mostly waiting) | HTTP requests, database queries | async tasks |
| CPU-bound (mostly computing) | password hashing, image resizing | threads |

JavaScript runs your code on a single thread with an event loop. Python has `asyncio` and threads. Rust has both models, and async tasks can run on many cores at once.

## 2. Threads

`std::thread::spawn` starts an operating system thread and returns a handle. Calling `join` waits for the thread to finish and gives back its result.

```rust
use std::thread;

fn main() {
    let numbers = vec![1, 2, 3, 4];
    let handle = thread::spawn(move || numbers.iter().sum::<i32>());

    println!("{}", handle.join().unwrap()); // 10
}
```

The closure needs `move` because the new thread may outlive the function that started it. When you know the threads finish before the function returns, use `thread::scope`. Inside a scope, threads may borrow local variables:

```rust
use std::thread;

fn main() {
    let numbers = vec![1, 2, 3, 4];
    let (left, right) = numbers.split_at(2);

    thread::scope(|s| {
        s.spawn(|| println!("left: {}", left.iter().sum::<i32>()));
        s.spawn(|| println!("right: {}", right.iter().sum::<i32>()));
    });

    println!("still mine: {numbers:?}");
}
```

The two lines inside the scope can print in either order.

> **Common mistake:** not joining a spawned thread. When `main` returns, the whole program exits and unfinished threads are stopped in the middle of their work.

## 3. Channels

Instead of sharing memory and locking it, threads can send messages. The standard library has a **channel** with many senders and one receiver, in `std::sync::mpsc`.

```rust
use std::sync::mpsc;
use std::thread;

fn main() {
    let (tx, rx) = mpsc::channel();

    for id in 1..=3 {
        let tx = tx.clone();

        thread::spawn(move || tx.send(id * 10).unwrap());
    }

    drop(tx);

    let mut results: Vec<i32> = rx.iter().collect();
    results.sort();

    println!("{results:?}"); // [10, 20, 30]
}
```

Sending a value moves it, so the sender can no longer touch it. That rule alone removes a whole family of bugs.

The loop over `rx` ends only when **every** sender has been dropped. That is why the example drops the original `tx`. Without that line the program would wait forever.

`mpsc::sync_channel(n)` creates a bounded channel. When it is full, the sender waits, which stops a fast producer from filling the memory. This is called backpressure.

## 4. Send and Sync

Two marker traits are behind the safety of all this. You rarely implement them: the compiler derives them from the fields of your types.

- `Send`: a value of this type may be **moved** to another thread.
- `Sync`: a reference to it may be **shared** between threads.

| Type | `Send` | `Sync` |
|---|---|---|
| `i32`, `String`, `Vec<T>` of such types | yes | yes |
| `Rc<T>` | no | no |
| `RefCell<T>` | yes, if `T` is | no |
| `Arc<T>` | yes, if `T` is `Send` and `Sync` | same condition |
| `Mutex<T>` | yes, if `T` is `Send` | same condition |

`thread::spawn` requires its closure to be `Send`. If you capture an `Rc`, the build fails with a message naming the type that is not safe. In many languages the same mistake is a bug that appears once a week in production.

Note the limit of the guarantee. Rust prevents **data races**, meaning unsynchronized access to the same memory. It does not prevent deadlocks or logic errors caused by timing.

## 5. async, await and futures

An `async fn` returns a **future**: a value that describes work which can pause and resume. `.await` runs the future and, while it is waiting, gives the thread back so another task can use it.

```predict
{"question":"What does this program print?","code":"async fn hello(n: u8) {\n    println!(\"hello {n}\");\n}\n\n#[tokio::main]\nasync fn main() {\n    let a = hello(1);\n    let b = hello(2);\n\n    println!(\"start\");\n    b.await;\n    a.await;\n}","options":["hello 1, hello 2, start","start, hello 1, hello 2","start, hello 2, hello 1","hello 2, hello 1, start"],"answer":2,"explanation":"Calling an async function only creates a future. Its body runs when it is awaited, so 'start' comes first and the order follows the awaits, not the calls."}
```

A future is **lazy**. This is unlike a JavaScript promise, which starts running as soon as you create it. A Rust future that is never awaited never runs, and the compiler warns about it.

Under the surface the compiler turns each `async fn` into a state machine. Every `.await` is a point where it can stop and later continue. No thread is kept busy while it is stopped, so one server can hold thousands of waiting requests.

## 6. The tokio runtime

The language provides `async` and `await`, but not the engine that drives futures. That engine is a **runtime**, and the course uses tokio 1. For the experiments below, add it with all features:

```toml
[dependencies]
tokio = { version = "1", features = ["full"] }
```

`#[tokio::main]` creates the runtime and runs your `async fn main` on it. By default it uses one worker thread per CPU core.

```rust
use std::time::Duration;
use tokio::time::sleep;

async fn load(name: &str, ms: u64) -> String {
    sleep(Duration::from_millis(ms)).await;

    format!("{name} ready")
}

#[tokio::main]
async fn main() {
    let (a, b) = tokio::join!(load("tasks", 200), load("user", 300));

    println!("{a}, {b}"); // after about 300 ms, not 500
}
```

| Tool | What it does |
|---|---|
| `a.await; b.await;` | runs one after the other |
| `tokio::join!(a, b)` | runs both at once, waits for both |
| `tokio::select!` | takes whichever finishes first, drops the others |
| `tokio::spawn(a)` | starts a new task that runs on its own |

`join!` is the equivalent of `Promise.all`. A spawned task begins without being awaited, may move between worker threads, and therefore must be `Send` and `'static`. Awaiting its handle gives a `Result`, because the task may have panicked or been cancelled.

For messages between tasks, tokio has its own channels, such as `tokio::sync::mpsc`, whose `send` and `recv` are awaited and do not block the thread.

## 7. Never block the runtime

A worker thread runs many tasks by switching between them at `.await` points. A task that computes for a long time, or calls a blocking function, never reaches such a point. All the other tasks waiting on that thread are stuck with it.

```bughunt
{"question":"This compiles and returns the right text, yet the server slows down badly under load. Which line is the problem?","code":"use std::time::Duration;\n\nasync fn report(rows: Vec<String>) -> String {\n    println!(\"building {} rows\", rows.len());\n    std::thread::sleep(Duration::from_secs(2));\n    tokio::time::sleep(Duration::from_millis(10)).await;\n\n    rows.join(\"\\n\")\n}","bugs":[5],"explanation":"std::thread::sleep blocks the whole worker thread for two seconds. tokio::time::sleep on line 6 only pauses this task and lets others run.","fix":"Use `tokio::time::sleep(...).await` for a pause, or move real blocking work into `tokio::task::spawn_blocking`."}
```

For blocking or CPU-heavy work, use `tokio::task::spawn_blocking`. It runs the closure on a separate pool of threads made for this purpose and gives you a handle to await.

```rust
let total = tokio::task::spawn_blocking(move || heavy_sum(&numbers))
    .await
    .expect("the blocking task panicked");
```

> **Common mistake:** believing that writing `async` in front of a function makes its body non-blocking. It does not. Only the awaited operations give the thread back.

## 8. Shared state between tasks

Tasks share data the same way threads do: `Arc` for ownership and a lock for mutation. The question is which lock.

`std::sync::Mutex` is fine when you lock, change something and unlock without awaiting in between. A guard that is still alive at an `.await` usually makes the future not `Send`, and `tokio::spawn` rejects it. If you truly must hold a lock across an `.await`, use `tokio::sync::Mutex`, whose `lock()` is itself awaited.

```rust
use std::sync::{Arc, Mutex};

async fn remember(list: Arc<Mutex<Vec<String>>>, title: String) {
    {
        let mut guard = list.lock().unwrap();
        guard.push(title.clone());
    } // unlocked here, before any await

    notify(&title).await;
}
```

```scenario
{"situation":"A handler keeps a small in-memory cache. On a miss it must call a slow external API and store the answer.","choices":[{"label":"Lock, check, unlock; call the API; lock again to store","outcome":"Other requests are never stuck behind the slow call.","tradeoff":"Two requests that miss at the same moment may both call the API.","verdict":"best"},{"label":"Hold a tokio Mutex during the whole API call","outcome":"Only one call is made per miss, and it compiles.","tradeoff":"Every request that needs the cache, even a hit, waits for the slow API.","verdict":"ok"},{"label":"Hold a std Mutex guard across the await","outcome":"In a handler or a spawned task the compiler rejects the future.","tradeoff":"Forcing it around the check can leave worker threads blocked or deadlocked.","verdict":"bad"}]}
```

Cancellation also matters. When `select!` drops the losing branch, that future stops at its last `.await` and never resumes. Database transactions are rolled back when dropped, but two separate writes with an `.await` between them can be left half done.

## 9. Async in the taskboard

The server's `main.rs` shows the pieces together.

```rust
#[tokio::main]
async fn main() -> anyhow::Result<()> {
    // ... read configuration, connect the database
    let listener = tokio::net::TcpListener::bind(addr).await?;

    axum::serve(listener, app(state, static_dir))
        .with_graceful_shutdown(shutdown())
        .await?;

    Ok(())
}
```

`shutdown()` is a future that finishes when the process is asked to stop. It waits for two signals and takes the first:

```rust
tokio::select! {
    _ = ctrl_c => {}
    _ = terminate => {}
}
```

`ctrl_c` covers the terminal on every system. `terminate` is the Unix `SIGTERM`, which Docker sends when it stops a container. On other systems it is a future that never finishes, so only `ctrl_c` can win. After the signal, the server stops accepting connections and lets the requests in progress finish.

In `auth.rs`, password hashing with argon2 is slow **on purpose** and uses the CPU the whole time, so it goes to `spawn_blocking`. The result has two layers of errors: one from joining the task and one from the hashing itself. That explains the two `map_err` calls in a row.

The web front end also uses async, through `spawn_local`. It runs in the browser on a single thread, so its futures do not need to be `Send`.

## 10. Summary

- Async suits waiting, threads suit computing.
- `thread::spawn` needs `move` and owned data; `thread::scope` allows borrowing.
- Channels move values between threads or tasks.
- `Send` and `Sync` let the compiler reject data races.
- Futures are lazy. A runtime such as tokio drives them.
- Never block a worker thread; use `spawn_blocking`.
- Do not hold a `std` lock guard across an `.await`.

Next you will put all of this behind HTTP with Axum.
