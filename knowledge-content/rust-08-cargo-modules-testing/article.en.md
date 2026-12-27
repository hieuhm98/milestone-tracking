# Cargo, Modules and Testing

## 1. Packages and crates

Three words are easy to mix up:

- A **crate** is one unit of compilation: either a library or an executable.
- A **package** is what a `Cargo.toml` describes. It holds at least one crate: at most one library, and any number of binaries.
- A **module** organises the code inside a crate.

| File | What it becomes |
|---|---|
| `src/main.rs` | a binary crate named after the package |
| `src/lib.rs` | the library crate of the package |
| `src/bin/tool.rs` | an extra binary called `tool` |

A package can have both `lib.rs` and `main.rs`. A common layout puts the logic in the library and keeps `main.rs` thin, because other code and tests can only import a library. For a JavaScript developer, Cargo plays the role of npm, the bundler and the test runner together.

## 2. Cargo.toml and dependencies

`cargo new my-app` creates a package. `cargo add serde --features derive` records a dependency, and the registry it downloads from is crates.io.

```toml
[package]
name = "my-app"
version = "0.1.0"
edition = "2021"

[dependencies]
serde = { version = "1", features = ["derive"] }
axum = "0.8"

[dev-dependencies]
tower = { version = "0.5", features = ["util"] }
```

A requirement is a range, not an exact version. `"1"` accepts any 1.x release. `"0.8"` accepts 0.8.x only, because before 1.0 a change of the second number may break code.

`Cargo.lock` records the exact versions chosen, like `package-lock.json`. Commit it, so that your machine, your teammates and CI build the same thing. `cargo update` moves to newer versions inside the allowed ranges.

`dev-dependencies` are used by tests and examples only. They are not part of what you ship.

## 3. Modules and visibility

A module groups related items and controls who can see them. **Everything is private by default**, the opposite of Python.

```rust
mod billing {
    pub struct Invoice {
        pub total: u32,
        note: String,
    }

    pub fn new_invoice(total: u32) -> Invoice {
        Invoice { total, note: String::new() }
    }
}

fn main() {
    let invoice = billing::new_invoice(50);

    println!("{}", invoice.total);
    // println!("{}", invoice.note); // error: field `note` is private
}
```

A private item is visible inside the module where it is defined and in that module's children. `pub` opens it to the outside, and `pub(crate)` opens it to the whole crate but not to other crates. A `pub struct` still has private fields unless each field is marked `pub`.

```predict
{"question":"What happens with this program?","code":"mod shop {\n    pub mod cart {\n        fn secret() -> u32 {\n            7\n        }\n\n        pub fn total() -> u32 {\n            secret() + 1\n        }\n    }\n}\n\nfn main() {\n    println!(\"{}\", shop::cart::total());\n}","options":["It prints 8","It fails: secret is private","It fails: shop is not pub","It prints 7"],"answer":0,"explanation":"total is in the same module as secret, so it may call it. main sits next to shop, so it can name shop without pub, and cart and total are both public."}
```

## 4. Files, paths and use

Modules usually live in their own files. In `lib.rs`, the line `mod auth;` tells the compiler to load `src/auth.rs` (or `src/auth/mod.rs`). Unlike JavaScript, a file is **not** part of your program until some `mod` line declares it.

```rust
mod auth;
mod tasks;

use crate::tasks::list;
```

A path can start from `crate::` (the root of this crate), `super::` (the parent module), `self::` (the current module) or the name of an external crate. `use` creates a shortcut, and nested braces group several imports: `use std::{env, net::SocketAddr};`.

```bughunt
{"question":"Which line does the compiler reject?","code":"mod math {\n    pub fn add(a: i32, b: i32) -> i32 {\n        a + b\n    }\n\n    fn double(a: i32) -> i32 {\n        a * 2\n    }\n}\n\nfn main() {\n    println!(\"{}\", math::add(1, 2));\n    println!(\"{}\", math::double(4));\n}","bugs":[13],"explanation":"double has no pub, so only code inside math can call it. main is outside, and the compiler reports that the function is private.","fix":"pub fn double(a: i32) -> i32 {\n    a * 2\n}"}
```

> **Common mistake:** creating `helpers.rs` and wondering why nothing in it is found. Add `mod helpers;` to the parent module.

## 5. Workspaces

A **workspace** keeps several packages together. They share one `Cargo.lock` and one `target/` directory, so a dependency is compiled once. This is the root file of the taskboard sample:

```toml
[workspace]
resolver = "2"
members = ["shared", "server", "web", "desktop/src-tauri"]
default-members = ["shared", "server"]

[workspace.dependencies]
serde = { version = "1", features = ["derive"] }
serde_json = "1"
shared = { path = "shared" }

[profile.release]
lto = true
codegen-units = 1
strip = true
```

A member reuses a version declared at the top with `serde.workspace = true`, so it is written in one place. `default-members` limits a plain `cargo build` at the root to the server side: the web app compiles to WebAssembly and the desktop app needs system libraries. Use `-p` to pick a package, for example `cargo test -p shared`.

```scenario
{"situation":"The server and the web front end must agree on the shape of a Task and on the title length rule. Where do you put them?","choices":[{"label":"A shared library crate in the workspace","outcome":"Both sides import the same types, so a mismatch is a compile error.","tradeoff":"The crate must stay free of server-only dependencies so it builds for WebAssembly.","verdict":"best"},{"label":"Copy the structs into both crates","outcome":"Each side is independent and easy to start.","tradeoff":"The copies drift apart and the error appears only at run time.","verdict":"bad"},{"label":"Put them in the server and depend on it from web","outcome":"There is one definition of each type.","tradeoff":"The front end drags in the database and server code, which may not even compile for the browser.","verdict":"bad"}]}
```

## 6. Features and conditional compilation

A **feature** is an optional part of a crate that you switch on when you depend on it. It keeps builds small: `sqlx` compiles only the database drivers you ask for.

```toml
sqlx = { version = "0.8", features = ["runtime-tokio", "sqlite", "migrate"] }
leptos = { version = "0.8", features = ["csr"] }
```

You can define features of your own:

```toml
[features]
export = []
```

```rust
#[cfg(feature = "export")]
pub fn export_csv() {
    println!("exporting");
}
```

Code behind `#[cfg(...)]` is removed entirely when the condition is false. The same attribute selects by operating system, such as `#[cfg(unix)]`, which the server uses to listen for the `SIGTERM` signal. Features are **additive**: if two crates in the build ask for different features of one dependency, Cargo enables them all.

## 7. Unit tests

Tests are built into the language and Cargo. Unit tests usually sit in the same file as the code, in a module compiled only for testing:

```rust
pub fn add(a: u32, b: u32) -> u32 {
    a + b
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn adds_numbers() {
        assert_eq!(add(2, 3), 5);
    }
}
```

`assert!`, `assert_eq!` and `assert_ne!` panic on failure, and a panic marks the test as failed. Because the test module is a child, it can call private functions.

```bash
cargo test                    # run everything in the default members
cargo test rejects            # only tests whose name contains "rejects"
cargo test -- --nocapture     # show println! output
```

Tests run in parallel threads by default, so they must not depend on shared state such as one common file.

## 8. Integration tests and doc tests

Files in a `tests/` directory next to `src/` are **integration tests**. Each file is compiled as a separate crate, so it can only use the public API of the library, exactly as a user would.

The taskboard server does this with its router. It builds the app with an in-memory database and sends a request without opening a port:

```rust
#[tokio::test]
async fn tasks_need_a_token() {
    let request = Request::get("/api/tasks").body(Body::empty()).unwrap();
    let response = router().await.oneshot(request).await.unwrap();

    assert_eq!(response.status(), StatusCode::UNAUTHORIZED);
}
```

`#[tokio::test]` provides the async runtime, and `oneshot` comes from the `tower` dev-dependency.

Code examples inside `///` documentation comments of a library are compiled and run by `cargo test` as well. These **doc tests** stop the examples from going out of date.

## 9. Clippy and rustfmt

Two official tools keep code consistent:

```bash
cargo fmt                                    # format all files
cargo fmt --check                            # fail if something is unformatted
cargo clippy --all-targets -- -D warnings    # lint, warnings are errors
```

`rustfmt` settles style arguments: the whole community formats code the same way. `clippy` is a linter that points out likely mistakes and clumsy code, such as cloning a value that is already `Copy`, and usually suggests the fix. `--all-targets` includes the tests. If a warning is wrong for your case, silence it on that item with `#[allow(clippy::lint_name)]` and say why.

`cargo check` is the fastest way to ask the compiler for errors while you type, since it skips producing the binary. A sensible CI pipeline runs the format check, clippy and the tests, in that order.

## 10. Key points

- A package contains crates; a crate is organised into modules.
- Items are private by default; `pub` and `pub(crate)` widen visibility.
- A file joins the program only through a `mod` declaration.
- A workspace shares a lock file and build directory, and `default-members` limits plain builds.
- Features are additive and `#[cfg]` removes code at compile time.
- Unit tests live beside the code; integration tests in `tests/` use only the public API.
- Run `cargo fmt`, `cargo clippy` and `cargo test` before you push.
