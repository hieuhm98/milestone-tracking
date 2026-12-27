# Error Handling

## 1. Two kinds of failure

JavaScript and Python use exceptions for almost everything that goes wrong. Any call may throw, and nothing in a function's signature tells you that. Rust separates failures into two groups:

- **Bugs**: the program reached a state that should be impossible. Rust **panics**.
- **Expected failures**: a missing file, bad user input, a network that is down. Rust returns a value of type `Result`.

| Question | JavaScript / Python | Rust |
|---|---|---|
| How is failure reported? | `throw` / `raise` | `return Err(...)` |
| Is it visible in the signature? | No | Yes, in the return type |
| What if you ignore it? | it propagates on its own | the compiler warns you |

The benefit is that reading a signature tells you whether a call can fail. The price is that you have to say, at every such call, what you want to do about it.

## 2. panic!: when to stop

A panic stops the current thread. It prints a message with the file and line, then unwinds the stack, dropping values on the way. If it happens on the main thread, the program exits with a non-zero code.

```rust
fn main() {
    let items = vec!["a", "b"];

    if items.len() < 3 {
        panic!("expected three items, got {}", items.len());
    }
}
```

You have met implicit panics already: indexing past the end of a vector, or slicing a string inside a character. Integer division by zero also panics.

Panic when continuing would be wrong and no caller could reasonably recover, for example when an invariant of your own code is broken. Do not panic for anything a user or another system can cause. In a web server, a panic in one request handler usually kills only that request's task, but the user still gets a broken connection instead of a clear answer.

## 3. Result: success or error as a value

`Result` is an ordinary enum from the standard library:

```rust
enum Result<T, E> {
    Ok(T),
    Err(E),
}
```

`T` is the type of the successful value and `E` is the type of the error. A function that can fail says so in its return type:

```rust
use std::num::ParseIntError;

fn parse_id(raw: &str) -> Result<i64, ParseIntError> {
    raw.trim().parse::<i64>()
}

fn main() {
    match parse_id("42") {
        Ok(id) => println!("id {id}"),
        Err(err) => println!("bad id: {err}"),
    }

    match parse_id("abc") {
        Ok(id) => println!("id {id}"),
        Err(err) => println!("bad id: {err}"),
    }
}
```

The second call prints `bad id: invalid digit found in string`. You cannot reach the number without going through the enum, so forgetting the error case is impossible.

## 4. Handling a Result

`match` shows both branches, but shorter tools cover common cases.

| Method | On `Ok(v)` | On `Err(e)` |
|---|---|---|
| `unwrap()` | gives `v` | panics |
| `expect("msg")` | gives `v` | panics with your message |
| `unwrap_or(d)` | gives `v` | gives the default `d` |
| `unwrap_or_else(f)` | gives `v` | calls `f` with the error |
| `map(f)` | `Ok(f(v))` | unchanged |
| `map_err(f)` | unchanged | `Err(f(e))` |
| `ok()` | `Some(v)` | `None` |

```rust
fn main() {
    let port: u16 = "80x".parse().unwrap_or(3000);
    println!("{port}");

    let id: Result<i64, String> = "7"
        .parse::<i64>()
        .map_err(|e| format!("bad id: {e}"));
    println!("{id:?}");
}
```

`unwrap` and `expect` are fine in tests, in throwaway examples, and where you can prove the value is there. In production paths, each one is a possible crash. Prefer `expect` with a sentence that explains why it should never fail.

```bughunt
{"question":"The function promises to report bad input to its caller. Which line breaks that promise?","code":"fn read_port(raw: &str) -> Result<u16, String> {\n    let port: u16 = raw.trim().parse().unwrap();\n\n    Ok(port)\n}","bugs":[2],"explanation":"unwrap panics on input such as \"abc\", so the caller never receives an Err. The signature says the failure should be returned.","fix":"let port: u16 = raw\n    .trim()\n    .parse()\n    .map_err(|e| format!(\"bad port: {e}\"))?;"}
```

## 5. The ? operator

Most functions cannot fix an error; they should pass it to their caller. Writing a `match` each time is noisy, so Rust has `?`.

```rust
use std::fs;
use std::io;

fn first_line(path: &str) -> Result<String, io::Error> {
    let text = fs::read_to_string(path)?; // on Err: return it now

    Ok(text.lines().next().unwrap_or("").to_string())
}

fn main() {
    println!("{:?}", first_line("notes.txt"));
}
```

`expr?` means: if the value is `Ok`, unwrap it and continue; if it is `Err`, return from the function with that error. Before returning, `?` converts the error into the function's error type through the `From` trait.

```predict
{"question":"What does this program print, in order?","code":"use std::num::ParseIntError;\n\nfn double(s: &str) -> Result<i64, ParseIntError> {\n    let n: i64 = s.parse()?;\n    println!(\"parsed\");\n\n    Ok(n * 2)\n}\n\nfn main() {\n    println!(\"{:?}\", double(\"4\"));\n    println!(\"{}\", double(\"x\").is_err());\n}","options":["parsed, Ok(8), true","parsed, Ok(8), parsed, true","Ok(8), parsed, true","parsed, 8, false"],"answer":0,"explanation":"For \"4\" the function prints parsed before main can print the result. For \"x\" the ? returns early, so parsed is not printed again."}
```

`?` only works inside a function whose return type can hold the failure. It also works on `Option` in a function returning `Option`. The two do not mix directly: turn an `Option` into a `Result` with `ok_or(...)` first.

> **Common mistake:** using `?` in `fn main()` with no return type. Declare `fn main() -> Result<(), Box<dyn std::error::Error>>` and finish with `Ok(())`.

## 6. Your own error type

A function often fails in more than one way. An enum lists the ways, and the caller can `match` on them.

```rust
use std::{fmt, num::ParseIntError};

#[derive(Debug)]
enum IdError {
    Empty,
    NotANumber(ParseIntError),
}

impl fmt::Display for IdError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Empty => write!(f, "id is empty"),
            Self::NotANumber(e) => write!(f, "id is not a number: {e}"),
        }
    }
}

impl std::error::Error for IdError {}

impl From<ParseIntError> for IdError {
    fn from(e: ParseIntError) -> Self {
        Self::NotANumber(e)
    }
}

fn parse_id(raw: &str) -> Result<i64, IdError> {
    if raw.is_empty() {
        return Err(IdError::Empty);
    }

    Ok(raw.parse()?)
}

fn main() {
    println!("{:?}", parse_id(""));
    println!("{:?}", parse_id("9"));
}
```

A good error type implements three things: `Debug` for developers, `Display` for a readable message, and the `Error` trait. The `From` implementation is what lets `?` turn a `ParseIntError` into an `IdError`.

## 7. thiserror: less boilerplate

Most of that code is mechanical. The `thiserror` crate generates it from attributes.

```toml
[dependencies]
thiserror = "2"
```

```rust
use std::num::ParseIntError;
use thiserror::Error;

#[derive(Debug, Error)]
enum IdError {
    #[error("id is empty")]
    Empty,
    #[error("id is not a number")]
    NotANumber(#[from] ParseIntError),
}
```

`#[error("...")]` writes the `Display` implementation. `#[from]` writes the `From` conversion and also records the original error as the source, so it is not lost. The message may use fields, such as `{0}` for the first field of a variant.

## 8. anyhow: for applications

Sometimes no caller will ever branch on the kind of error. The program only needs to add context and report it. The `anyhow` crate offers one error type that accepts any standard error.

```rust
use anyhow::{bail, Context, Result};

fn load_port(path: &str) -> Result<u16> {
    let text = std::fs::read_to_string(path)
        .with_context(|| format!("cannot read {path}"))?;
    let port: u16 = text.trim().parse().context("port is not a number")?;

    if port == 0 {
        bail!("port must not be 0");
    }

    Ok(port)
}

fn main() {
    if let Err(err) = load_port("port.txt") {
        eprintln!("{err:#}");
    }
}
```

`anyhow::Result<T>` is short for `Result<T, anyhow::Error>`. `context` wraps an error with a sentence about what you were doing, and `{err:#}` prints the whole chain on one line.

```scenario
{"situation":"You publish a small crate that parses configuration files. Its users want to react differently to a missing key and to a malformed value. Which error design do you choose?","choices":[{"label":"An enum derived with thiserror","outcome":"Users can match on the variants and each message is readable.","tradeoff":"You must keep the set of variants stable as the crate evolves.","verdict":"best"},{"label":"anyhow::Error everywhere","outcome":"Very quick to write, but users cannot match on the cause without downcasting.","tradeoff":"Fine inside an application, awkward as a public interface.","verdict":"ok"},{"label":"Panic with a clear message","outcome":"A bad file from a user crashes the program that uses your crate.","tradeoff":"Callers lose any chance to recover or show a friendly message.","verdict":"bad"}]}
```

A common rule of thumb: `thiserror` for libraries and for errors someone will inspect, `anyhow` for the top level of an application.

## 9. Errors in the taskboard

The server defines one enum for every way a request can fail:

```rust
#[derive(Debug, thiserror::Error)]
pub enum ApiError {
    #[error("{0}")]
    BadRequest(String),
    #[error("wrong email or password")]
    BadCredentials,
    #[error("missing or invalid token")]
    Unauthorized,
    #[error("not found")]
    NotFound,
    #[error("that email is already registered")]
    EmailTaken,
    #[error("internal error")]
    Internal(#[from] anyhow::Error),
}
```

It combines both crates: `thiserror` for the variants the client may see, and an `anyhow::Error` inside `Internal` for everything unexpected. Two small `From` implementations convert a `sqlx::Error` and a `TitleError`, so handlers can simply write `?`.

The `IntoResponse` implementation maps each variant to an HTTP status. For `Internal`, the detail is logged and the client receives only the words `internal error`. This matters for security: database messages can reveal table names and queries.

```flow
{"title":"A blank title travels back to the user","actors":["Browser","Handler","Validator","ApiError"],"steps":[{"from":0,"to":1,"label":"POST a blank title","note":"The create handler receives the JSON body."},{"from":1,"to":2,"label":"validate_title(..)","note":"The shared rule trims the text and checks its length."},{"from":2,"to":1,"label":"Err(TitleError::Empty)","note":"The failure is an ordinary return value."},{"from":1,"to":3,"label":"? converts with From","note":"TitleError becomes ApiError::BadRequest and the handler returns early."},{"from":3,"to":0,"label":"400 with an error message","note":"into_response chooses the status and builds the JSON body."}]}
```

The front end and the desktop code use `Result<T, String>` instead: there the only job of an error is to be shown to a person, so `map_err(|e| e.to_string())` is enough.

## 10. Key points

- Panic for bugs; return `Result` for failures you expect.
- `unwrap` and `expect` panic on `Err`, so keep them for tests and provable cases.
- `?` returns early on `Err` and converts the error through `From`.
- A custom error is an enum with `Debug`, `Display` and `Error`; `thiserror` writes most of it.
- `anyhow` suits application code that only adds context and reports.
- Never send internal error details to a client; log them instead.
