# A Desktop App with Tauri 2

You already have a web front end written in Rust and an API behind it. This topic wraps that front end in a real desktop window that runs on macOS, Windows and Linux, without writing a second user interface.

## 1. How a Tauri app works

A Tauri app is one program with two sides.

- The **core** is native Rust. It starts first, creates windows and is allowed to do everything your user account can do: read files, open sockets, start processes.
- The **webview** is a browser engine inside a window. It renders your HTML, CSS and WebAssembly, and it is sandboxed like a web page.

The two sides talk by passing messages (called **IPC**, inter-process communication). The page cannot touch the disk itself; it asks the core to do it.

```flow
{"title":"Starting Taskboard on the desktop","actors":["User","Rust core","Webview","API server"],"steps":[{"from":0,"to":1,"label":"opens the app","note":"The operating system starts a normal native program."},{"from":1,"to":2,"label":"creates the window","note":"Title and size come from tauri.conf.json."},{"from":1,"to":2,"label":"serves bundled files","note":"The HTML, CSS and WASM built by Trunk are embedded in the binary."},{"from":2,"to":2,"label":"runs the Leptos app","note":"The same code as the web build."},{"from":2,"to":3,"label":"HTTP requests","note":"Tasks still live on the server; the desktop app is a client."},{"from":2,"to":1,"label":"invoke export_tasks","note":"Only work that needs the disk goes through the core."}]}
```

The webview is **not shipped with your app**. Tauri uses the one the operating system provides (the Linux AppImage format is the exception, as it packs the libraries along):

| OS | Webview | Engine family |
|---|---|---|
| Windows | WebView2 | Chromium (Edge) |
| macOS | WKWebView | WebKit (Safari) |
| Linux | WebKitGTK | WebKit |

That is the main difference from **Electron**, which bundles its own Chromium and Node.js into every app. Tauri installers are therefore usually a few megabytes instead of around a hundred. The price is that you have three engines to test, and their versions depend on the user's machine.

## 2. The project layout

The desktop shell is a small crate inside the workspace you already know:

```text
rust-taskboard/
  Cargo.toml            workspace
  shared/  server/      API and shared types
  web/                  Leptos front end (Trunk)
  desktop/src-tauri/
    Cargo.toml          the taskboard-desktop crate
    build.rs            runs tauri_build::build()
    tauri.conf.json     app name, window, build commands, bundle
    capabilities/       what the window may ask the core to do
    src/main.rs         the Rust core
    icons/              generated, see section 4
```

The crate's dependencies are short:

```toml
[build-dependencies]
tauri-build = { version = "2", features = [] }

[dependencies]
tauri = { version = "2", features = [] }
serde_json.workspace = true
```

And the whole program starts here (the command itself is the subject of the next topic):

```rust
fn main() {
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![export_tasks])
        .run(tauri::generate_context!())
        .expect("error while running the desktop app");
}
```

`generate_context!` reads `tauri.conf.json`, the capability files and the icons **at compile time**. A missing or misspelled entry is a build error, not a surprise at run time. `build.rs` does the other compile-time work, such as creating the Windows resource file.

The root workspace lists `desktop/src-tauri` as a member but not as a default member, so `cargo test` in CI does not need any desktop libraries.

## 3. What to install on each OS

You need Rust, the WASM target and Trunk as before, plus the native pieces of each platform.

| OS | You need |
|---|---|
| Windows | Microsoft C++ Build Tools ("Desktop development with C++") and WebView2 (already part of Windows 10 1803 and later) |
| macOS | Xcode Command Line Tools: `xcode-select --install` |
| Linux | WebKitGTK 4.1 development packages and a C toolchain |

On Debian or Ubuntu:

```bash
sudo apt update
sudo apt install libwebkit2gtk-4.1-dev build-essential curl wget file \
  libxdo-dev libssl-dev libayatana-appindicator3-dev librsvg2-dev
```

Fedora, Arch and others use different package names; the official Tauri prerequisites page lists them.

> **Common mistake:** installing `libwebkit2gtk-4.0-dev` from an old blog post. That is what Tauri 1 used. Tauri 2 needs **4.1**.

## 4. The CLI and the icons

Install the Tauri command line tool once:

```bash
cargo install tauri-cli --locked
cargo tauri --version
```

It adds the `cargo tauri` subcommand. Projects with a JavaScript front end often use the npm package `@tauri-apps/cli` instead; it is the same tool.

Before the first build, create the icons. The sample does not include them:

```bash
cd desktop
cargo tauri icon path/to/logo.png
```

Give it a square PNG with a transparent background, ideally 1024 by 1024. It writes all sizes and formats into `src-tauri/icons/`, including the `.ico` for Windows and the `.icns` for macOS. Commit that folder: CI needs it too.

> **Common mistake:** skipping this step because "icons are only for the installer". The icons are read while compiling, so even `cargo tauri dev` fails without them.

## 5. The build section of the config

`tauri.conf.json` tells the CLI how to get your front end. This is the sample's:

```text
{
  "productName": "Taskboard",
  "version": "0.1.0",
  "identifier": "dev.example.taskboard",
  "build": {
    "beforeDevCommand": { "script": "trunk serve", "cwd": "../../web" },
    "devUrl": "http://127.0.0.1:8080",
    "beforeBuildCommand": { "script": "trunk build --release", "cwd": "../../web" },
    "frontendDist": "../../web/dist"
  }
}
```

| Key | Used by | Meaning |
|---|---|---|
| `beforeDevCommand` | `cargo tauri dev` | start the front-end dev server |
| `devUrl` | dev | the window loads this address |
| `beforeBuildCommand` | `cargo tauri build` | produce the static files |
| `frontendDist` | build | the folder that gets embedded in the binary |

The relative paths are resolved from `desktop/src-tauri`, so `../../web` means: up to `desktop`, up to the workspace root, then into `web`.

`identifier` is a reverse domain name that must be unique to your app. The OS uses it to name the app's data folder, so changing it later makes users' local files seem to disappear. Replace `dev.example` with a domain you control.

The `$schema` line in the real file lets your editor autocomplete and check the keys.

## 6. Running in development

You need two terminals.

```bash
# terminal 1, at the workspace root
JWT_SECRET=dev-secret cargo run -p server

# terminal 2
cd desktop
cargo tauri dev
```

On Windows PowerShell, set the variable with `$env:JWT_SECRET = "dev-secret"` first.

The CLI runs `trunk serve` for you, waits until `devUrl` answers, compiles the core and opens the window. The first compile takes several minutes; later ones are much faster.

```predict
{"question":"You still have `trunk serve` running from the web lessons, and now you start `cargo tauri dev`. What happens?","options":["The CLI notices the running server and skips beforeDevCommand","The second Trunk cannot bind port 8080 and reports an error","Trunk silently picks port 8081 and the window follows it","Both servers share port 8080 and take turns"],"answer":1,"explanation":"Tauri runs beforeDevCommand as written, without checking the port first. Trunk.toml fixes port 8080, which is taken. Stop your own `trunk serve` and let the CLI start it."}
```

While it runs, a change in `web/` rebuilds the WASM and reloads the page; a change in `src-tauri/` recompiles and restarts the app. Right-click and choose **Inspect** to open the webview's developer tools in a debug build.

Requests to `/api` work here exactly as in the browser, because the window loads from Trunk and Trunk's proxy forwards them to port 3000.

## 7. Reusing the web front end

There is no desktop copy of the UI. The one place that knows about Tauri is `web/src/desktop.rs`:

```rust
#[wasm_bindgen(inline_js = "
export function inTauri() { return Boolean(window.__TAURI__); }
export function invoke(cmd, args) { return window.__TAURI__.core.invoke(cmd, args); }
")]
extern "C" {
    #[wasm_bindgen(js_name = inTauri)]
    pub fn in_tauri() -> bool;

    #[wasm_bindgen(js_name = invoke, catch)]
    async fn invoke(cmd: &str, args: JsValue) -> Result<JsValue, JsValue>;
}
```

`window.__TAURI__` exists only inside Tauri, and only because the config sets `"withGlobalTauri": true`. The board uses it to show one extra button:

```rust
{desktop::in_tauri().then(|| view! { <button on:click=export>"Export"</button> })}
```

In a browser `then` returns `None` and nothing is rendered. A JavaScript project would import `invoke` from `@tauri-apps/api` instead; with a Rust front end, the global object avoids needing npm.

```scenario
{"situation":"Your team asks for a desktop version of Taskboard. The web front end works, two developers know Rust and one knows JavaScript, and users are on all three desktop systems.","choices":[{"label":"Wrap the existing front end in Tauri","outcome":"One UI codebase; desktop-only features go behind a runtime check.","tradeoff":"You must test three webview engines and install a native toolchain on each build machine.","verdict":"best"},{"label":"Wrap it in Electron","outcome":"The same UI runs on one predictable Chromium everywhere.","tradeoff":"Much larger downloads and memory use, and a Node.js main process to secure and maintain.","verdict":"ok"},{"label":"Write a native UI for each OS","outcome":"Each app can feel fully native.","tradeoff":"Three new interfaces to build and keep in step, with a team of three.","verdict":"bad"}]}
```

## 8. The one real difference: where the API is

In a release build there is no Trunk and no proxy. The files come from inside the app, served from a special origin:

| Platform | Origin of the page |
|---|---|
| macOS, Linux | `tauri://localhost` |
| Windows | `http://tauri.localhost` |

So the relative URL `/api/tasks` no longer reaches your server. `web/src/api.rs` solves this with a value fixed **at compile time**:

```rust
const BASE: &str = match option_env!("API_BASE") {
    Some(base) => base,
    None => "",
};
```

```predict
{"question":"You run `cargo tauri build` without setting API_BASE, install the app and try to log in. What happens?","code":"const BASE: &str = match option_env!(\"API_BASE\") {\n    Some(base) => base,\n    None => \"\",\n};","options":["The app finds the server on port 3000 by itself","The build fails because API_BASE is missing","Login fails: the request never leaves the app for your API","Login works because CORS forwards the request"],"answer":2,"explanation":"`option_env!` yields `None` instead of failing, so BASE is empty and the request goes to the app's own origin. No API lives there, and CORS never forwards anything."}
```

For a local test build, set it on the command line:

```bash
API_BASE=http://127.0.0.1:3000 cargo tauri build
```

The server must also accept the new origin, which is why `server/src/lib.rs` lists `tauri://localhost` and `http://tauri.localhost` in its CORS layer. The next topic covers this together with the content security policy.

## 9. The first release build

```bash
cd desktop
API_BASE=http://127.0.0.1:3000 cargo tauri build
```

This runs `trunk build --release`, compiles the core with optimisations and creates installers for the OS you are on. Because the crate belongs to a workspace, the output is in the **root** `target` folder, not inside `src-tauri`:

```text
target/release/taskboard-desktop        the program (.exe on Windows)
target/release/bundle/                  installers, one folder per format
```

Start the server, install what you built, and log in. Test this early: several problems appear only in a release build, because only then does the app serve its own files.

> **Common mistake:** testing only with `cargo tauri dev` for weeks, then discovering on release day that API calls, or the content security policy, behave differently.

## 10. Summary

- A Tauri app is a privileged Rust core plus a sandboxed webview provided by the OS.
- `desktop/src-tauri` holds the config, capabilities, icons and a few lines of Rust.
- Each OS needs its native toolchain; Linux needs WebKitGTK 4.1.
- Create the icons before the first build.
- `beforeDevCommand` and `devUrl` drive development; `beforeBuildCommand` and `frontendDist` drive releases.
- The web front end is reused unchanged apart from one runtime check.
- A release build has its own origin, so the API address must be compiled in with `API_BASE`.
