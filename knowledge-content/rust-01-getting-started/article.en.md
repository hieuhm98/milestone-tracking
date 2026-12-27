# Getting Started with Rust

## 1. Why learn Rust

You already ship code in JavaScript or Python. So why learn a language with a stricter compiler? Because Rust moves a whole class of failures from production to your terminal.

Rust is a **compiled, statically typed** language. It turns your source into a native binary, or into WebAssembly for the browser. It has no garbage collector, yet you do not free memory by hand: the compiler checks who owns each value and inserts the cleanup for you.

| Question | JavaScript / Python | Rust |
|---|---|---|
| When do type errors appear? | While the code runs | While it compiles |
| Who frees memory? | A garbage collector | Ownership rules, checked at compile time |
| What do you deploy? | Source plus a runtime | Usually one binary |
| Can a value be missing by surprise? | Yes: `undefined`, `None` | No: absence is a type, `Option<T>` |

What you gain is predictable speed, low memory use and fewer crashes. What you pay is a longer first week and slower builds. The compiler rejects programs that would run "most of the time" in Python.

> **Common mistake:** reading a compiler error as a verdict on you. Rust errors are unusually detailed. They point at the exact line, explain the rule and often suggest the fix.

## 2. What you will build in this course

The course follows one application called **Taskboard**. A user registers, logs in and keeps a personal to-do list. It is small enough to read in an evening and complete enough to ship.

It lives in one repository with several Rust packages:

```text
shared/    types and rules used by every side
server/    HTTP API with Axum and a SQLite database
web/       browser front end with Leptos, compiled to WebAssembly
desktop/   a Tauri shell that reuses the web front end
```

The same `Task` type is used by the server, the web page and the desktop window. In a JavaScript project you might share it through TypeScript; here the compiler checks every side against one definition.

The order is deliberate. Topics 1 to 10 teach the language. Then you build the API, the database layer and authentication, then the web front end, deployment, and finally installers for macOS, Windows and Linux.

## 3. Installing Rust with rustup

**rustup** is the official installer and version manager. Think of it as `nvm` or `pyenv`, except that almost everyone in the Rust world uses this one tool. It installs:

- `rustc`, the compiler
- `cargo`, the build tool and package manager
- `rustfmt`, the formatter
- `clippy`, the linter
- the standard library and offline documentation

On macOS and Linux, run this in a terminal:

```bash
curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh
```

On Windows, download `rustup-init.exe` from `https://rustup.rs` and run it, or use the package manager:

```bash
winget install Rustlang.Rustup
```

Then open a **new** terminal, so that your `PATH` includes `~/.cargo/bin` (on Windows, `%USERPROFILE%\.cargo\bin`), and check:

```bash
rustc --version
cargo --version
```

Rust releases a new stable version every six weeks. Updating is one command, `rustup update`, and `rustup doc` opens the documentation in your browser without a network connection.

## 4. The C linker on each operating system

`rustc` produces object files. A separate program, the **linker**, joins them with system libraries into the final executable. rustup does not always install one, so this is where a fresh machine usually fails.

```flow
{"title":"From source file to running program","actors":["You","cargo","rustc","Linker"],"steps":[{"from":0,"to":1,"label":"cargo run","note":"Cargo reads Cargo.toml and works out what needs building."},{"from":1,"to":2,"label":"compile each crate","note":"The compiler type-checks the code and emits machine code."},{"from":2,"to":3,"label":"object files","note":"rustc calls the system linker, which it does not ship on every platform."},{"from":3,"to":1,"label":"executable","note":"The linked binary is written under the target directory."},{"from":1,"to":0,"label":"run it","note":"cargo run starts the binary and shows its output."}]}
```

Install the linker that matches your system:

| System | What to install | How |
|---|---|---|
| macOS | Xcode Command Line Tools | `xcode-select --install` |
| Ubuntu, Debian | `gcc` and friends | `sudo apt install build-essential` |
| Fedora | `gcc` | `sudo dnf install gcc` |
| Windows | Visual Studio Build Tools | select **Desktop development with C++** |

On Windows the default toolchain is called MSVC because it uses Microsoft's linker. The rustup installer can offer to install the Build Tools for you. A GNU toolchain also exists, but stay with MSVC unless you have a specific reason: it is what the desktop part of this course expects.

> **Common mistake:** seeing ``error: linker `link.exe` not found`` and reinstalling Rust. Rust is fine; the C++ build tools are missing. Install them, then open a new terminal.

## 5. Your first project with cargo

You rarely call `rustc` directly. Cargo creates the project, downloads dependencies and builds it:

```bash
cargo new hello
cd hello
cargo run
```

`cargo new` produces this layout, plus a Git repository if you are not already inside one:

```text
hello/
  Cargo.toml
  src/
    main.rs
```

`Cargo.toml` is the manifest, the equivalent of `package.json` or `pyproject.toml`:

```toml
[package]
name = "hello"
version = "0.1.0"
edition = "2021"

[dependencies]
```

The **edition** chooses a set of language rules. It is not the compiler version: a current compiler builds old editions too. This course uses edition 2021. A recent cargo writes `edition = "2024"` for new projects, so run `cargo new --edition 2021 hello` if you want your files to match ours.

## 6. Reading the first program

Open `src/main.rs`. Cargo already wrote a program for you:

```rust
fn main() {
    println!("Hello, world!");
}
```

Three things to notice:

- `fn` declares a function, and `main` is where a binary starts. Unlike a Python script, no code runs outside a function.
- `println!` has an exclamation mark because it is a **macro**, not a function. Macros generate code at compile time, which lets `println!` check your format string.
- Statements end with a semicolon, and blocks use braces.

Change the program to print variables:

```rust
fn main() {
    let name = "Lan";
    let tasks = 3;
    println!("{name} has {tasks} tasks");
    println!("{} + 1 = {}", tasks, tasks + 1);
}
```

A variable name can go straight inside the braces, much like a template string. An expression such as `tasks + 1` cannot, so it is passed as a separate argument.

```predict
{"question":"The format string has two placeholders but only one argument. What happens with `cargo run`?","code":"fn main() {\n    let name = \"Lan\";\n    println!(\"{} has {} tasks\", name);\n}","options":["It fails to compile","It prints: Lan has {} tasks","It compiles, then panics when the line runs","It prints: Lan has  tasks"],"answer":0,"explanation":"println! is a macro, so the format string is checked during compilation. A missing argument is a compile error and no binary is produced."}
```

In JavaScript a missing value in a message shows up as `undefined` in your logs. Here the mistake never reaches a running program.

## 7. Everyday cargo commands

These are the commands you will type every day:

| Command | What it does | Closest thing you know |
|---|---|---|
| `cargo check` | Type-checks without producing a binary | `tsc --noEmit` |
| `cargo build` | Compiles a debug binary | a build step |
| `cargo run` | Builds if needed, then runs | `npm run dev` |
| `cargo test` | Builds and runs the tests | `pytest` |
| `cargo fmt` | Formats the code | Prettier, Black |
| `cargo clippy` | Lints for common problems | ESLint, Ruff |
| `cargo add serde` | Adds a dependency to the manifest | `npm install serde` |

Dependencies are called **crates** and come from the public registry, `crates.io`. A version such as `"1"` means "any compatible 1.x release". The exact versions chosen are recorded in `Cargo.lock`, which you commit for applications, just like a lock file in npm.

Builds come in two profiles. The default **debug** build compiles quickly and keeps extra checks, and its output lands in `target/debug/`. `cargo build --release` optimises heavily, takes longer and writes to `target/release/`. Never judge Rust's speed from a debug build.

```scenario
{"situation":"You are editing a medium-sized project and want to know, after each small change, whether the code still type-checks. A full build takes a while.","choices":[{"label":"Run cargo check","outcome":"You get the same type and borrow errors, noticeably sooner.","tradeoff":"No binary is produced, so you still build before running it.","verdict":"best"},{"label":"Run cargo build","outcome":"You get the errors and also a debug binary.","tradeoff":"You pay for code generation and linking that you do not use yet.","verdict":"ok"},{"label":"Run cargo build --release","outcome":"You get an optimised binary after a long wait.","tradeoff":"The slowest feedback loop, spent on optimisation you do not need while editing.","verdict":"bad"}]}
```

## 8. Editor setup and reading compiler errors

Install the **rust-analyzer** extension in VS Code, or enable it in your editor of choice. It shows inferred types inline, completes methods and reports errors as you type.

A compiler error has a predictable shape. Suppose you write `let port: u16 = "3000";`:

```text
error[E0308]: mismatched types
 --> src/main.rs:2:21
  |
2 |     let port: u16 = "3000";
  |               ---   ^^^^^^ expected `u16`, found `&str`
  |               |
  |               expected due to this
```

Read it from the top: the error code, the file with line and column, then the labels under your code. For a longer explanation with examples, ask the compiler:

```bash
rustc --explain E0308
```

> **Common mistake:** fixing the last error first. One early mistake can cause several later messages, so start at the top, fix, and compile again.

## 9. Summary

- Rust is compiled and statically typed, has no garbage collector and checks memory safety while compiling.
- rustup installs and updates the toolchain on macOS, Windows and Linux.
- A linker is also required: Xcode Command Line Tools on macOS, `build-essential` or `gcc` on Linux, the C++ Build Tools on Windows.
- Cargo creates, builds, runs, tests and manages dependencies; `Cargo.toml` is the manifest.
- `cargo check` gives the fastest feedback, and `--release` is for the binary you ship.
- The course builds one app, Taskboard: a shared crate, an Axum API, a Leptos web page and a Tauri desktop shell.
