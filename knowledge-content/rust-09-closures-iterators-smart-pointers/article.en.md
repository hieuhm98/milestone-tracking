# Closures, Iterators and Smart Pointers

Open `server/src/tasks.rs` in the taskboard sample and you will see `rows.into_iter().map(to_task).collect()`. Open `auth.rs` and you will see `move || { ... }` handed to another thread. Open `lib.rs` and the JWT secret is an `Arc<str>`. This lesson explains those three tools: functions you can pass around, pipelines over data, and pointer types that add an ability to plain ownership.

## 1. Closures: functions that capture their surroundings

A **closure** is an anonymous function that can use variables from the place where it was written. The parameters go between vertical bars, and the types are usually inferred.

```rust
fn main() {
    let limit = 120;
    let fits = |title: &str| title.chars().count() <= limit;

    println!("{}", fits("buy milk")); // true
}
```

If you know JavaScript arrow functions or Python `lambda`, the idea is familiar. There are two differences. A Rust closure can have a full block body with many statements, and the compiler decides **how** each variable is captured, following the borrowing rules you already know:

- if the body only reads a variable, it is borrowed immutably;
- if the body changes it, it is borrowed mutably;
- if the body needs to own it (for example it returns it or drops it), it is moved in.

The sample uses closures to adapt errors. In `auth.rs`, `.map_err(|_| ApiError::Unauthorized)` throws away the library error and returns our own. A plain function name also works where a closure is expected: `.map(to_task)` in `tasks.rs` passes the function itself.

## 2. Fn, FnMut, FnOnce and `move`

Every closure has its own unnamed type. Functions that accept closures describe what they need with one of three traits.

| Trait | How it may be called | Typical body |
|---|---|---|
| `Fn` | many times, without changing captures | reads a value |
| `FnMut` | many times, needs exclusive access | updates a counter |
| `FnOnce` | guaranteed only once | gives away an owned value |

Every closure implements `FnOnce`. It also implements `FnMut` if it never moves a captured value out, and `Fn` if it never changes one either.

```rust
fn apply_twice(mut step: impl FnMut()) {
    step();
    step();
}

fn main() {
    let mut count = 0;

    apply_twice(|| count += 1);
    println!("{count}"); // 2
}
```

The `move` keyword forces the closure to take ownership of everything it uses. You need it when the closure may live longer than the current function, typically because it runs on another thread. This is what password hashing does in `auth.rs`:

```rust
let password = body.password;
let hash = tokio::task::spawn_blocking(move || {
    let salt = SaltString::generate(&mut OsRng);

    Argon2::default()
        .hash_password(password.as_bytes(), &salt)
        .map(|h| h.to_string())
})
.await
```

`password` is moved into the closure, so no reference can outlive the request.

> **Common mistake:** thinking `move` makes a closure `FnOnce`. `move` only decides how values get **in**. The trait depends on what the body does with them afterwards.

## 3. Iterators are lazy

An iterator is anything with a `next` method that returns `Some(item)` until it returns `None`. Methods such as `map` and `filter` do not run anything. They wrap one iterator in another and wait until somebody asks for items.

```predict
{"question":"What does this program print, in order?","code":"fn main() {\n    let numbers = vec![1, 2, 3];\n    let doubled = numbers.iter().map(|n| {\n        println!(\"map {n}\");\n        n * 2\n    });\n\n    println!(\"built\");\n    let first: Vec<i32> = doubled.take(2).collect();\n    println!(\"{first:?}\");\n}","options":["map 1, map 2, map 3, built, [2, 4]","built, map 1, map 2, [2, 4]","built, map 1, map 2, map 3, [2, 4]","map 1, map 2, built, [2, 4]"],"answer":1,"explanation":"map only describes the work, so 'built' comes first. collect then pulls items one by one, and take(2) stops after two, so the closure never sees 3."}
```

This is the biggest difference from JavaScript, where `array.map(...)` immediately creates a new array. Python generators behave much like Rust iterators.

Laziness gives you two things for free. A long chain walks the data **once**, without building a temporary list between steps. And a search such as `find` or `any` can stop as soon as it knows the answer.

There are three common ways to start a chain over a `Vec<T>`:

| Call | Item type | The vector afterwards |
|---|---|---|
| `v.iter()` | `&T` | still usable |
| `v.iter_mut()` | `&mut T` | still usable, items may have changed |
| `v.into_iter()` | `T` | moved, gone |

## 4. Adapters and consumers

An **adapter** returns another iterator. A **consumer** drives the chain and produces a final value. Nothing happens without a consumer, and the compiler warns you when you forget one.

| Adapters (lazy) | Consumers (run the chain) |
|---|---|
| `map`, `filter`, `filter_map` | `collect`, `for_each` |
| `take`, `skip`, `enumerate` | `count`, `sum`, `max` |
| `zip`, `chain`, `rev` | `find`, `any`, `all`, `fold` |

```rust
fn main() {
    let raw = ["  buy milk ", "", "write tests"];

    let titles: Vec<String> = raw
        .iter()
        .map(|t| t.trim())
        .filter(|t| !t.is_empty())
        .map(str::to_owned)
        .collect();

    println!("{titles:?}"); // ["buy milk", "write tests"]
}
```

`collect` can build many container types: a `Vec`, a `String`, a `HashMap`. The compiler cannot guess which one you want, so you write it, either on the variable or as `collect::<Vec<_>>()`.

It can also collect into a `Result`. If every item is `Ok`, you get `Ok` with all the values. At the first `Err` it stops and returns that error.

```rust
fn main() {
    let numbers: Result<Vec<i32>, std::num::ParseIntError> =
        "1,2,x".split(',').map(|s| s.parse::<i32>()).collect();

    println!("{}", numbers.is_err()); // true
}
```

## 5. Closures and iterators in the taskboard

The list handler turns database rows into the shared `Task` type in one line:

```rust
type Row = (i64, String, bool, String);

fn to_task((id, title, done, created_at): Row) -> Task {
    Task { id, title, done, created_at }
}

// inside the handler
Ok(Json(rows.into_iter().map(to_task).collect()))
```

`into_iter` is the right choice because the rows are not needed afterwards. Each `String` moves from the row into the `Task`, so no text is copied.

`Option` has similar methods, and they read like a pipeline too. This is how the extractor finds the token:

```rust
let token = parts
    .headers
    .get(header::AUTHORIZATION)
    .and_then(|v| v.to_str().ok())
    .and_then(|v| v.strip_prefix("Bearer "))
    .ok_or(ApiError::Unauthorized)?;
```

Each step runs only if the previous one produced a value. A missing header, a header that is not readable text and a wrong prefix all end in the same `401` response, without a single nested `if`.

> **Common mistake:** calling `.map(...)` for a side effect, such as printing, and never consuming the result. Nothing runs. Use a `for` loop when the goal is an effect rather than a new value.

## 6. `Box<T>`: one owner, value on the heap

A **smart pointer** is a type that behaves like a reference but also owns something and follows extra rules. The simplest is `Box<T>`: it puts a value on the heap and keeps a fixed-size pointer to it. When the box goes out of scope, the value is freed.

You rarely need it for ordinary data. Two cases call for it.

A recursive type has no finite size unless something breaks the recursion:

```rust
enum List {
    Cons(i32, Box<List>),
    Nil,
}
```

The second case is a **trait object**, written `Box<dyn Trait>`, which holds values of different concrete types behind one interface. Since each closure has its own type, this is how you put several of them in one `Vec`:

```rust
fn main() {
    let rules: Vec<Box<dyn Fn(&str) -> bool>> = vec![
        Box::new(|t: &str| !t.is_empty()),
        Box::new(|t: &str| t.chars().count() <= 120),
    ];

    let ok = rules.iter().all(|rule| rule("buy milk"));
    println!("{ok}"); // true
}
```

## 7. `Rc<T>` and `RefCell<T>`: sharing inside one thread

Sometimes one value needs several owners, for example two lists that share a tail. `Rc<T>` counts references. `Rc::clone` does not copy the data, it increments the count, and the value is dropped when the count reaches zero.

```rust
use std::rc::Rc;

fn main() {
    let name = Rc::new(String::from("taskboard"));
    let other = Rc::clone(&name);

    println!("{} {}", Rc::strong_count(&name), other); // 2 taskboard
}
```

`Rc` only gives shared, read-only access. To change the value you combine it with `RefCell<T>`, which checks the borrowing rules **at run time** instead of at compile time. `borrow()` gives a reader, `borrow_mut()` gives a writer, and breaking the rule of "many readers or one writer" causes a panic.

```bughunt
{"question":"This compiles. Which line panics when the program runs?","code":"use std::cell::RefCell;\n\nfn main() {\n    let log = RefCell::new(vec![String::from(\"start\")]);\n\n    let first = log.borrow();\n    log.borrow_mut().push(String::from(\"next\"));\n    println!(\"{}\", first[0]);\n}","bugs":[7],"explanation":"`first` is a reading borrow that stays alive until its last use on line 8. Asking for a writer on line 7 breaks the rule, and RefCell panics at run time.","fix":"Copy what you need first: `let first = log.borrow()[0].clone();`, so the reading borrow ends before `borrow_mut`."}
```

> **Common mistake:** reaching for `Rc<RefCell<T>>` to silence the borrow checker. It moves an error you would have seen while compiling into a panic in production. Try passing `&mut` or restructuring ownership first.

## 8. `Arc<T>` and `Mutex<T>`: sharing across threads

`Rc` updates its counter with ordinary instructions, so the compiler refuses to send it to another thread. `Arc<T>` (atomically reference counted) is the thread-safe version. It costs a little more per clone and nothing extra when reading.

For shared data that changes, wrap it in `Mutex<T>`. You can only reach the value by calling `lock()`, which returns a guard. The lock is released when the guard is dropped.

```rust
use std::sync::{Arc, Mutex};
use std::thread;

fn main() {
    let counter = Arc::new(Mutex::new(0));
    let mut handles = Vec::new();

    for _ in 0..4 {
        let counter = Arc::clone(&counter);

        handles.push(thread::spawn(move || {
            *counter.lock().unwrap() += 1;
        }));
    }

    for handle in handles {
        handle.join().unwrap();
    }

    println!("{}", *counter.lock().unwrap()); // 4
}
```

`lock()` returns a `Result` because a mutex becomes **poisoned** if a thread panics while holding it. Calling `unwrap` here is a common and accepted choice.

In the sample, `AppState` holds `jwt_secret: Arc<str>`. Axum clones the state for each request, and cloning an `Arc` is cheap: no new copy of the secret is made. The secret never changes, so no mutex is needed. `SqlitePool` is also cheap to clone, because it is a shared handle internally.

## 9. Choosing the right tool

| Need | Use |
|---|---|
| one owner, normal data | the value itself |
| one owner, recursive type or `dyn Trait` | `Box<T>` |
| several owners, one thread | `Rc<T>` |
| several owners, one thread, mutation | `Rc<RefCell<T>>` |
| several owners, many threads, read only | `Arc<T>` |
| several owners, many threads, mutation | `Arc<Mutex<T>>` or `Arc<RwLock<T>>` |

The order of the table is also the order of preference. Each step down adds a cost or a new way to fail. `RwLock` allows many readers at once or one writer, which helps when reads are far more frequent than writes.

```scenario
{"situation":"Your API needs a counter of requests served, shared by all handlers. It only goes up and is read by a status route.","choices":[{"label":"Arc<AtomicU64> in the state","outcome":"Every handler adds to it with fetch_add and no handler ever waits for a lock.","tradeoff":"Works for a single number only; several values that must change together need a lock.","verdict":"best"},{"label":"Arc<Mutex<u64>> in the state","outcome":"Correct and easy to read; handlers lock, add one and unlock.","tradeoff":"A lock is more than a single counter needs, and a guard held too long would serialize requests.","verdict":"ok"},{"label":"Rc<RefCell<u64>> in the state","outcome":"The program does not compile, because Axum state must be safe to send between threads.","tradeoff":"You lose time and then have to replace both types anyway.","verdict":"bad"}]}
```

The atomic types in `std::sync::atomic` are the lightest choice for plain counters and flags.

## 10. Summary

- A closure captures variables by reference, by mutable reference or by value. `move` forces capture by value.
- `Fn`, `FnMut` and `FnOnce` describe how a closure may be called.
- Iterators are lazy. Adapters describe the work, a consumer such as `collect` runs it.
- `Box` is one owner on the heap, `Rc` and `Arc` are shared owners, `RefCell` and `Mutex` allow mutation through a shared handle.
- Reach for the simplest option first. Plain ownership and borrowing solve most problems.

Next you will use these tools for real: threads, channels and `async` code.
