# WebAssembly and Leptos Basics

## 1. Why put Rust in the browser

A browser runs JavaScript, but it can also run **WebAssembly** (Wasm): a compact binary instruction format that languages such as Rust, C++ and Go can compile to. The browser validates the module, compiles it to machine code and runs it inside the same sandbox as JavaScript.

For the Taskboard app the appeal is not raw speed. It is that the front end and the back end are written in one language and share one `shared` crate. The `Task` struct and the `validate_title` function that the server uses are the very same code the browser runs. In a JavaScript front end with a Rust back end, you would have to write those types twice and keep them in step by hand.

| Question | JavaScript (React) | Rust (Leptos) |
|---|---|---|
| What the browser downloads | JS bundle | Wasm module plus a little JS glue |
| Sharing types with a Rust API | Code generation or by hand | Import the same crate |
| Direct DOM access | Built in | Through generated bindings |
| Ecosystem of UI libraries | Very large | Much smaller |

Wasm does not replace JavaScript. A Wasm module cannot touch the page on its own; it calls browser APIs through bindings produced by `wasm-bindgen`. You rarely write those by hand, but it helps to know that they exist.

> **Common mistake:** expecting a Wasm front end to be automatically faster than JavaScript. For a form and a list, the network and the DOM dominate, and the first download is often larger.

## 2. Set up the toolchain: the Wasm target and Trunk

Rust compiles to your own computer by default. To produce WebAssembly you add a second **target**, and you install **Trunk**, a build tool that plays roughly the role Vite plays for a JavaScript project.

```bash
rustup target add wasm32-unknown-unknown
cargo install trunk --locked
```

The target name says it plainly: 32-bit Wasm, unknown vendor, unknown operating system. There is no file system, no threads by default and no sockets. That is why the web crate talks to the network through the browser's `fetch`, not through `tokio`.

Inside the folder that holds `index.html`, two commands cover daily work:

```bash
trunk serve          # development server with rebuild and reload
trunk build --release  # optimised files written to dist/
```

```flow
{"title": "What happens when you run trunk serve","actors": ["You","Trunk","Cargo","wasm-bindgen","Browser"],"steps": [{"from": 0,"to": 1,"label": "trunk serve","note": "Trunk reads Trunk.toml and index.html."},{"from": 1,"to": 2,"label": "build for wasm32","note": "Cargo compiles the web crate and its dependencies to a .wasm file."},{"from": 1,"to": 3,"label": "generate bindings","note": "wasm-bindgen writes the JavaScript glue that loads the module and connects it to browser APIs."},{"from": 1,"to": 1,"label": "write dist/","note": "The HTML is rewritten to load the hashed JS and Wasm files."},{"from": 4,"to": 1,"label": "GET /","note": "The browser asks for the page on port 8080."},{"from": 1,"to": 4,"label": "HTML, JS, Wasm","note": "The glue loads the module, which runs main()."},{"from": 0,"to": 1,"label": "save a file","note": "Trunk rebuilds and reloads the page. Component state is lost."}]}
```

The first build is slow because every dependency is compiled. Later builds reuse the work, but they are still slower than a JavaScript hot reload.

## 3. Anatomy of the web crate

The front end is a normal Cargo package in `web/`, and a member of the same workspace as the server. Its dependencies are short:

```toml
[dependencies]
shared.workspace = true
serde.workspace = true
serde_json.workspace = true
leptos = { version = "0.8", features = ["csr"] }
gloo-net = "0.6"
gloo-storage = "0.3"
wasm-bindgen = "0.2"
wasm-bindgen-futures = "0.4"
js-sys = "0.3"
console_error_panic_hook = "0.1"
```

The `csr` feature means **client-side rendering**: the server sends an almost empty page, and the Wasm module builds the whole interface in the browser. It is the same model as a classic single-page React app. Leptos can also render on the server, but that needs a different setup that this course does not use.

The `index.html` file has an empty `<body>` and one `data-trunk` link for the stylesheet. Trunk finds the `Cargo.toml` next to it and builds that crate. The program starts in `main`:

```rust
fn main() {
    console_error_panic_hook::set_once();
    leptos::mount::mount_to_body(App);
}
```

`mount_to_body` renders the `App` component into the page. The first line matters more than it looks: without the panic hook, a Rust panic appears in the console as a cryptic "unreachable executed" error. With it, you see the message and the source location.

The workspace root leaves `web` out of `default-members`, so a plain `cargo build` or `cargo test` at the root skips it. Build the front end with Trunk, or check it explicitly with `cargo check -p web --target wasm32-unknown-unknown`.

## 4. Components and the view! macro

A **component** is a function marked with `#[component]` that returns something that can be rendered, written `impl IntoView`. Its name is in PascalCase. The `view!` macro describes the markup, much like JSX:

```rust
use leptos::prelude::*;

#[component]
fn Greeting(name: String, #[prop(default = 1)] times: usize) -> impl IntoView {
    view! {
        <h2>"Hello, " {name}</h2>
        <p class="hint">"Printed " {times} " time(s)"</p>
    }
}

#[component]
fn App() -> impl IntoView {
    view! { <Greeting name="Lan".to_string() times=3 /> }
}
```

Three differences from JSX are worth remembering:

- Plain text is written in quotes: `"Hello, "`.
- A `{ }` block holds any Rust expression.
- A component may return several root elements without a wrapper.

The function arguments are the **props**. They are checked at compile time, so a missing or misspelled prop is a build error, not an `undefined` on screen. Mark a prop with `#[prop(optional)]` or `#[prop(default = ...)]` when callers may leave it out.

## 5. Signals: state that knows who reads it

A **signal** is a value that records who reads it and notifies them when it changes. The simplest way to create one is `RwSignal::new`:

```rust
#[component]
fn Counter() -> impl IntoView {
    let count = RwSignal::new(0);
    let double = move || count.get() * 2;

    view! {
        <button on:click=move |_| count.update(|n| *n += 1)>"+1"</button>
        <p>"Count: " {count} ", double: " {double}</p>
    }
}
```

| Method | What it does |
|---|---|
| `get()` | Returns a clone of the value and subscribes the reader |
| `with(\|v\| ...)` | Borrows the value without cloning it |
| `set(value)` | Replaces the value and notifies subscribers |
| `update(\|v\| ...)` | Changes the value in place, then notifies |

`double` is a **derived signal**: just a closure that reads another signal. You need no dependency array, because the subscription happens when `get` is called. For an expensive calculation, `Memo::new` caches the result.

If you prefer separate read and write halves, `let (count, set_count) = signal(0);` gives you a pair, which looks like `useState`.

A signal handle is `Copy`, even when the value inside is a `String` or a `Vec`. The handle is only a small key; the data lives in storage owned by the reactive system. That is why you can move `count` into several closures without cloning anything.

## 6. Reactive or not: why closures matter

In React, the component function runs again after every state change. In Leptos, a component function runs **once**. It builds the DOM and wires up subscriptions; afterwards only the small closures that read a changed signal run again. This is called **fine-grained reactivity**.

```predict
{"question": "The user clicks +1 three times. What do the two paragraphs show?","code": "let count = RwSignal::new(0);\n\nview! {\n    <button on:click=move |_| count.update(|n| *n += 1)>\"+1\"</button>\n    <p>\"A: \" {count.get()}</p>\n    <p>\"B: \" {move || count.get()}</p>\n}","options": ["A: 3 and B: 3","A: 0 and B: 3","A: 0 and B: 0","It does not compile"],"answer": 1,"explanation": "count.get() is evaluated once, while the component is being built, so paragraph A receives the plain number 0. Paragraph B receives a closure, which Leptos runs again each time the signal changes."}
```

The rule is short: to make a piece of the view update, give it a signal or a closure, not a value you have already read.

```rust
view! {
    <p>{count}</p>                        // updates: a signal
    <p>{move || count.get() + 1}</p>      // updates: a closure
    <p>{count.get() + 1}</p>              // frozen at the first value
}
```

The frozen version compiles, which is what makes it dangerous. In development builds Leptos usually prints a console warning when a signal is read outside a tracking context.

> **Common mistake:** putting a `println!` or a log call in a component body to "see it re-render". It runs once. Put the log inside the reactive closure you want to observe.

## 7. Events and two-way binding

An event handler is written with `on:`, followed by the event name. The value is a closure that receives the browser event:

```rust
let email = RwSignal::new(String::new());

view! {
    <form on:submit=move |ev: SubmitEvent| {
        ev.prevent_default();
        send("/api/auth/login");
    }>
        <input type="email" placeholder="Email" bind:value=email />
        <button type="submit">"Log in"</button>
    </form>
}
```

`SubmitEvent` is imported from `leptos::ev`. As in JavaScript, `prevent_default` stops the browser from reloading the page.

`bind:value=email` connects the input and the signal in both directions: typing updates the signal, and setting the signal updates the input. It replaces the usual React pair of `value` and `onChange`.

Two more prefixes appear in the Taskboard list. `prop:checked=done` sets a DOM **property**, which is what you need for a checkbox after the user has clicked it; a plain `checked` attribute only sets the initial state. `class:done=done` adds or removes one CSS class.

```bughunt
{"question": "The buttons work, but the total on screen never changes. Which line is wrong?","code": "#[component]\nfn Counter() -> impl IntoView {\n    let count = RwSignal::new(0);\n\n    view! {\n        <button on:click=move |_| count.update(|n| *n += 1)>\n            \"+1\"\n        </button>\n        <p>\"Total: \" {count.get()}</p>\n        <button on:click=move |_| count.set(0)>\"0\"</button>\n    }\n}","bugs": [9],"explanation": "Line 9 reads the signal once while the view is built, so the paragraph holds a plain number. The handlers do change the signal, but nothing on screen is subscribed to it.","fix": "<p>\"Total: \" {count}</p>"}
```

## 8. Conditional rendering and sharing state

Because `match` and `if` are expressions, you can choose what to render inside a reactive closure. The root of the Taskboard app switches between two screens this way:

```rust
#[component]
fn App() -> impl IntoView {
    let token = RwSignal::new(LocalStorage::get::<String>(TOKEN_KEY).ok());

    view! {
        <h1>"Taskboard"</h1>
        {move || match token.get() {
            Some(current) => view! { <Board token=current session=token /> }.into_any(),
            None => view! { <SignIn session=token /> }.into_any(),
        }}
    }
}
```

The two branches produce two different Rust types, and a `match` must have one type. `into_any` erases the difference. You will meet this error often: "match arms have incompatible types".

State is shared by passing the signal down. `SignIn` receives `session: RwSignal<Option<String>>` and calls `session.set(Some(auth.token))` after a successful login. `App` is subscribed, so the screen changes to the board. No callback prop and no state library are needed.

For deeply nested trees, `provide_context` and `use_context` pass a value without listing it in every prop, like React context. For a two-level app, plain props are clearer.

When the view must switch between only "something" and "nothing", `condition.then(|| view! { ... })` is enough. The Export button uses exactly that, so it only exists inside the desktop shell.

## 9. Choosing the rendering model, and debugging

Client-side rendering is a choice, not the only option.

```scenario
{"situation": "Your team must build an internal dashboard behind a login, served next to an existing Axum API. Which front-end setup do you choose?","choices": [{"label": "Leptos with client-side rendering, built by Trunk","outcome": "Static files that the Axum server or any file host can serve.","tradeoff": "The first load waits for the Wasm download, and search engines see little.","verdict": "best"},{"label": "Leptos with server-side rendering and hydration","outcome": "Faster first paint and readable HTML.","tradeoff": "A more complex build with two compile targets and code that must run on both sides, for little gain behind a login.","verdict": "ok"},{"label": "Manipulate the DOM yourself with web-sys","outcome": "Small and dependency-light output.","tradeoff": "You rebuild updates, lists and event cleanup by hand, and the code grows quickly.","verdict": "bad"}]}
```

When something goes wrong, check these in order:

1. The terminal running `trunk serve`, for compile errors.
2. The browser console, for panics and Leptos warnings.
3. The Network tab, to confirm the `.wasm` file loaded and API calls return what you expect.

Long compile errors in `view!` often point at one wrong type. Read the first error, not the last, and cut the view into smaller components when the message becomes unreadable.

## 10. Key points

- WebAssembly lets the browser run compiled Rust in the same sandbox as JavaScript.
- The main benefit here is one language and a `shared` crate, not speed.
- Add the `wasm32-unknown-unknown` target and use Trunk to serve and build.
- A component is a function that runs once; `view!` describes its markup.
- Signals track their readers; give the view a signal or a closure so it can update.
- Use `on:` for events, `bind:value` for inputs, `prop:` and `class:` for properties and classes.
- Share state by passing signals as props, and use `into_any` when branches differ in type.
