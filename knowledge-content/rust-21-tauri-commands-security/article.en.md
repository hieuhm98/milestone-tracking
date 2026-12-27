# Commands, Files and Security in Tauri

The desktop window can show your web app. Now it needs to do something a browser tab cannot: write a file. That means letting a web page ask native code for help, so this topic is as much about limits as about features.

## 1. The trust boundary

In a Tauri app, the Rust core can do anything the user can. The page in the webview is different: treat it like any client of a public API.

Why distrust your own front end? Because a page can end up running code you did not write: a task title rendered as raw HTML, a compromised dependency, a link that navigates the window somewhere else. If that happens, the attacker gets exactly the powers the page has.

| Layer | What it limits |
|---|---|
| Commands | which native actions exist at all, and what input they accept |
| Capabilities | which windows may use core and plugin APIs |
| Content Security Policy (CSP) | what the page may load and where it may connect |

> **Key idea:** design each command as if a stranger could call it with any arguments. On a bad day, that is what happens.

## 2. Writing a command

A **command** is a Rust function that the page can call by name. This is the only one in the sample:

```rust
/// The front end may only send content; Rust decides where it is written.
#[tauri::command]
fn export_tasks(app: tauri::AppHandle, json: String) -> Result<String, String> {
    serde_json::from_str::<serde_json::Value>(&json).map_err(|e| format!("not JSON: {e}"))?;

    let dir = app.path().app_data_dir().map_err(|e| e.to_string())?;

    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;

    let path = dir.join("tasks.json");

    fs::write(&path, json).map_err(|e| e.to_string())?;

    Ok(path.display().to_string())
}
```

It becomes callable only when you register it:

```rust
tauri::Builder::default()
    .invoke_handler(tauri::generate_handler![export_tasks])
```

Call `invoke_handler` once and list every command in one `generate_handler!`; a second call replaces the first.

Look at what the signature allows. There is no path argument and no file name. The page chooses the content, and even that is checked to be JSON. The `app` argument is not sent by the page: Tauri injects it, much like an extractor in Axum.

## 3. Calling it from the front end

In JavaScript you would write `await invoke('export_tasks', { json })`. The sample does the same from Rust, in `web/src/desktop.rs`:

```rust
pub async fn export(json: &str) -> Result<String, String> {
    let args = js_sys::Object::new();

    js_sys::Reflect::set(&args, &"json".into(), &json.into()).map_err(|_| "bad arguments".to_string())?;

    invoke("export_tasks", args.into())
        .await
        .map(|path| path.as_string().unwrap_or_default())
        .map_err(|e| e.as_string().unwrap_or_else(|| "export failed".into()))
}
```

```flow
{"title":"One press of the Export button","actors":["Leptos page","Tauri IPC","Rust command","Disk"],"steps":[{"from":0,"to":0,"label":"serialise tasks","note":"serde_json turns the list into a pretty-printed string."},{"from":0,"to":1,"label":"invoke export_tasks","note":"The command name and an object with the key json."},{"from":1,"to":2,"label":"deserialise args","note":"A missing or wrongly typed argument rejects the call before your code runs."},{"from":2,"to":3,"label":"write tasks.json","note":"The folder is created first if it does not exist."},{"from":2,"to":1,"label":"Ok(path)","note":"The return value is serialised back to JSON."},{"from":1,"to":0,"label":"promise resolves","note":"The board shows Saved to and the path."}]}
```

`invoke` returns a JavaScript promise, so the Rust binding is an `async fn`. The `catch` attribute on it turns a rejected promise into `Err` instead of an exception that would break the WASM code.

## 4. Arguments, results and errors

Everything that crosses the boundary is serialised with serde.

- Arguments are matched **by name**. By default the page uses camelCase: a Rust parameter `file_name` is sent as `fileName`.
- The return value can be any type that implements `Serialize`, including the structs in `shared`.
- `Ok` resolves the promise; `Err` rejects it. The error type must be serialisable too, which is why the sample uses `String`. `std::io::Error` is not serialisable, hence the `map_err` calls.

For bigger apps, define an error enum with `thiserror` and implement `Serialize` for it, as `ApiError` turns errors into responses on the server.

A plain `fn` command runs on the **main thread**, the one that draws the window. Writing a small file is fine. For slow work, declare the command `async`, and move blocking calls into `tauri::async_runtime::spawn_blocking`, the same rule as with tokio on the server.

```rust
#[tauri::command]
async fn count_lines(app: tauri::AppHandle) -> Result<usize, String> {
    let path = app.path().app_data_dir().map_err(|e| e.to_string())?.join("tasks.json");

    tauri::async_runtime::spawn_blocking(move || {
        fs::read_to_string(path).map(|text| text.lines().count()).map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| e.to_string())?
}
```

(This one is an illustration; it is not in the sample.)

## 5. Keeping state

The sample needs no state, but most apps soon do: a database pool, a cache, user settings. It works like `State` in Axum. Register a value once, then ask for it in a command:

```rust
use std::sync::Mutex;

#[derive(Default)]
struct ExportCount(Mutex<u32>);

#[tauri::command]
fn count_export(counter: tauri::State<'_, ExportCount>) -> u32 {
    let mut total = counter.0.lock().unwrap();

    *total += 1;
    *total
}
```

Add `.manage(ExportCount::default())` to the builder and `count_export` to `generate_handler!`. The `Mutex` is needed because several calls can reach the same value; you do not need an `Arc`, Tauri already shares it. An `async` command that borrows `State` must return a `Result`.

> **Common mistake:** asking for a `State` type that was never passed to `manage`. It compiles, then the call fails at run time.

## 6. Files and app directories

Never write next to the program: installed apps usually live in folders the user cannot write to. Ask Tauri for the right place.

| OS | `app_data_dir()` for Taskboard |
|---|---|
| Windows | `C:\Users\you\AppData\Roaming\dev.example.taskboard` |
| macOS | `/Users/you/Library/Application Support/dev.example.taskboard` |
| Linux | `/home/you/.local/share/dev.example.taskboard` |

The folder may not exist yet, hence `create_dir_all`. The method comes from the `Manager` trait, so the file needs `use tauri::Manager;`.

Compare the sample with a tempting "more flexible" version:

```bughunt
{"question":"This command lets the page choose the file name. Which line turns it into a security hole?","code":"#[tauri::command]\nfn export(app: AppHandle, name: String, json: String)\n    -> Result<(), String> {\n    let dir = app.path().app_data_dir()\n        .map_err(|e| e.to_string())?;\n    fs::create_dir_all(&dir)\n        .map_err(|e| e.to_string())?;\n    let path = dir.join(name);\n\n    fs::write(path, json).map_err(|e| e.to_string())\n}","bugs":[8],"explanation":"`join` does not keep you inside `dir`. A name with `../` climbs out, and an absolute path replaces `dir` completely. Any script in the page could overwrite any file the user can.","fix":"Fix the name in Rust, as the sample does. If users must choose a location, open a native save dialog from Rust with the dialog plugin."}
```

## 7. Capabilities

A **capability** file says which permissions a window has for Tauri's core and plugin APIs. The sample's `capabilities/default.json`:

```text
{
  "identifier": "default",
  "description": "What the main window may do",
  "windows": ["main"],
  "permissions": ["core:default"]
}
```

`"main"` is the label a window gets when the config does not set one. `core:default` covers the basic core features. If you add a plugin, for example for dialogs or the file system, its calls from the page are refused until you add its permission here. Add the narrowest permission that works.

There is one surprise: **your own commands are allowed by default** in every window. `export_tasks` appears nowhere in the file and still works. To put your commands under capabilities as well, declare them in `build.rs`:

```rust
fn main() {
    tauri_build::try_build(tauri_build::Attributes::new().app_manifest(
        tauri_build::AppManifest::new().commands(&["export_tasks"]),
    ))
    .expect("failed to run tauri-build");
}
```

Then a window needs `"allow-export-tasks"` in its permissions. With one window showing your own pages, the default is reasonable; with several windows of different trust, restrict them.

## 8. Content Security Policy

CSP is a rule list the webview enforces on the page. The sample sets it under `app.security.csp`:

```text
default-src 'self';
script-src 'self' 'wasm-unsafe-eval';
style-src 'self' 'unsafe-inline';
connect-src 'self' ipc: http://ipc.localhost http://127.0.0.1:3000
```

(It is one line in the file.)

| Directive | Meaning |
|---|---|
| `default-src 'self'` | unless stated otherwise, load only the app's own files |
| `'wasm-unsafe-eval'` | allow compiling WebAssembly; the Leptos app needs it |
| `style-src` | where styles may come from |
| `ipc:` and `http://ipc.localhost` | the channel `invoke` uses |
| `http://127.0.0.1:3000` | the only server the page may call |

At compile time Tauri adds hashes and nonces for your bundled scripts and styles, so the small loader script Trunk puts in `index.html` still runs. Browsers ignore `'unsafe-inline'` in a directive that has a hash or nonce, so do not rely on it.

The policy is applied to the files Tauri serves itself. In development the page comes from Trunk, so a CSP mistake can stay hidden until a release build.

## 9. API_BASE, CSP and CORS together

For a desktop app to reach a production API, three settings must agree.

| Setting | Where | Who enforces it |
|---|---|---|
| `API_BASE` | compile-time variable | your code builds URLs with it |
| `connect-src` | `tauri.conf.json` | the webview, before sending |
| CORS origins | `server/src/lib.rs` | the webview, using the server's reply |

```predict
{"question":"You build with API_BASE=https://api.example.com and leave tauri.conf.json as in the sample. The server's CORS is correct. What happens on login?","options":["It works, because API_BASE overrides the CSP","The webview blocks the request before it is sent","The server rejects the request with status 403","The build fails because the two values differ"],"answer":1,"explanation":"`connect-src` lists only the local API. The webview refuses to connect anywhere else. Nothing compares API_BASE with the CSP at build time."}
```

So a production build needs the API's origin in `connect-src`, in place of the local address. The sample's release workflow rewrites the config for this before building, as the next topic shows. For a manual build, edit the value yourself.

On the server, CORS lists the app's origins:

```rust
let origins = ["tauri://localhost", "http://tauri.localhost", "http://127.0.0.1:8080"]
    .map(HeaderValue::from_static);
```

CORS protects users of **browsers** from other websites. It does not protect your API from a program such as `curl`, which ignores it. The token check in `AuthUser` is what protects the data.

Also remember that `option_env!` puts the value inside the binary. An API address is fine there. A secret is not: anyone can extract it from an installed app, so `JWT_SECRET` stays on the server only.

## 10. Key points

- Treat the webview as untrusted and the Rust core as privileged.
- A command is an API endpoint: register it, take narrow arguments, validate them.
- Arguments go by name in camelCase; `Err` rejects the promise.
- Use `manage` and `State` for shared data, and app directories for files.
- Capabilities guard core and plugin APIs; your own commands are open unless you restrict them.
- CSP limits what the page loads and calls; test it in a release build.
- `API_BASE`, `connect-src` and CORS must match, and no secret belongs in the app.
