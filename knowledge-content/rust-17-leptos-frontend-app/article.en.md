# Building the Front End with Leptos

## 1. What the front end has to do

The Taskboard front end is small, but it contains almost everything a real web client needs: it signs a user in, remembers the session, loads a list, creates, updates and deletes items, and tells the user when something goes wrong.

The code lives in three files of the `web` crate:

| File | Responsibility |
|---|---|
| `web/src/api.rs` | Every HTTP call, and turning failures into messages |
| `web/src/main.rs` | Components, signals and event handlers |
| `web/src/desktop.rs` | The only code that knows about the desktop shell |

This split is worth copying. Components ask for "the list of tasks" and receive a `Result`. They do not know about headers, status codes or URLs. If the API changes, you edit one module.

The request and response types are not defined here at all. `Task`, `NewTask`, `UpdateTask`, `Credentials`, `AuthResponse` and `ErrorBody` come from the `shared` crate, the same definitions the Axum handlers use. Rename a field and both sides fail to compile until they agree, instead of failing silently in production.

## 2. One module for HTTP

The web crate uses `gloo-net`, a thin Rust wrapper over the browser's `fetch`. `api.rs` starts with the base address:

```rust
/// Empty for the web build (same origin). The desktop build sets it at compile time.
const BASE: &str = match option_env!("API_BASE") {
    Some(base) => base,
    None => "",
};

fn url(path: &str) -> String {
    format!("{BASE}{path}")
}

fn auth(request: RequestBuilder, token: &str) -> RequestBuilder {
    request.header("Authorization", &format!("Bearer {token}"))
}
```

`option_env!` reads an environment variable while the code is **compiled**, not while it runs. A browser has no environment variables, so this is the usual way to bake in a setting. For the web build the value is empty and requests go to paths such as `/api/tasks` on the same origin.

Creating a task then reads like a short recipe:

```rust
pub async fn create(token: &str, title: String) -> Result<Task, String> {
    let response = auth(Request::post(&url("/api/tasks")), token)
        .json(&NewTask { title })
        .map_err(|e| e.to_string())?
        .send()
        .await
        .map_err(|e| e.to_string())?;

    read(response).await
}
```

`.json(...)` serialises the body with serde and sets the content type. It can fail, which is why a `?` follows it before `send`.

## 3. Reading responses and errors

Like `fetch` in JavaScript, `send` returns an error only when no response arrived at all, for example when the server is down. A `401` or a `500` is a successful exchange with a bad status, so you have to check it yourself:

```rust
async fn read<T: DeserializeOwned>(response: Response) -> Result<T, String> {
    if response.ok() {
        return response.json().await.map_err(|e| e.to_string());
    }

    Err(failure(response).await)
}
```

`ok()` is true for statuses from 200 to 299. `read` is generic over `T`, so the same function returns a `Task`, a `Vec<Task>` or an `AuthResponse`; the compiler picks the type from the caller's signature.

For failures, `failure` tries to parse the server's `ErrorBody` and shows its `error` text. If the body is not that JSON, for instance an HTML page from a proxy, it falls back to "request failed" with the status code.

Deletion has no body to parse, because the server answers `204 No Content`. The status check is still required.

```bughunt
{"question": "Users report that a task disappears from the screen and comes back after a reload. Which line is the problem?","code": "async fn remove(jwt: &str, id: i64) -> Result<(), String> {\n    let path = url(&format!(\"/api/tasks/{id}\"));\n\n    auth(Request::delete(&path), jwt)\n        .send()\n        .await\n        .map_err(|e| e.to_string())?;\n\n    Ok(())\n}","bugs": [9],"explanation": "send only fails when there is no response. A 401 or 404 reaches line 9 and is reported as success, so the caller removes the row although the server kept it.","fix": "if response.ok() { return Ok(()); }\nErr(failure(response).await)"}
```

## 4. Async in the browser: spawn_local

The API functions are `async`, but event handlers and component bodies are not. On the server, `tokio` runs futures. In the browser there is no tokio runtime; you hand the future to the JavaScript event loop with `spawn_local`:

```rust
spawn_local(async move {
    match api::list(&token.get_value()).await {
        Ok(list) => tasks.set(list),
        Err(error) => message.set(Some(error)),
    }
});
```

The word "local" matters. A Wasm front end runs on one thread, so the future does not need to be `Send`. The call returns immediately; the block continues later, when the response arrives. The result comes back to the interface only through signals.

The `async move` block takes ownership of what it uses. Signals are `Copy`, so that costs nothing. The token is a `String`, which is not `Copy`, and it is needed by many closures. `Board` therefore wraps it once:

```rust
let token = StoredValue::new(token);
```

A `StoredValue` gives a `Copy` handle like a signal, but it is not reactive: reading it subscribes to nothing. That fits a value that never changes while the board is on screen. `get_value` returns a clone.

## 5. Lists with For and keys

You could build the list with `tasks.get().into_iter().map(...)`, but that recreates every row after any change. The `For` component keeps rows and only adds, removes or moves what is needed:

```rust
<For
    each=move || tasks.get()
    key=|task| (task.id, task.done)
    children=move |task| view! { <li>{task.title}</li> }
/>
```

The `key` identifies a row, as `key` does in React. There is one important difference: in Leptos, `children` runs **only when a key appears for the first time**.

```predict
{"question": "The list is keyed by id only. The first task changes from done: false to done: true. What happens to its row?","code": "<For\n    each=move || tasks.get()\n    key=|task| task.id\n    children=move |task| view! {\n        <li class:done=task.done>{task.title}</li>\n    }\n/>","options": ["The row keeps its old look","The row gets the done class","The whole list is rebuilt","The program panics"],"answer": 0,"explanation": "The key is unchanged, so For keeps the existing row and does not call children again. The row captured the plain value false, and nothing inside it is reactive."}
```

That is why the sample keys each row by `(task.id, task.done)`. Toggling a task changes its key, so the row is replaced with a fresh one that shows the new state. It is simple and it works for this app.

It also has a limit. The UI cannot edit titles today, but if it could, a new title with the same id and `done` would not appear. You would either add the title to the key, or give each row its own signals.

## 6. Forms and shared validation

The add form binds its input to a signal and handles `submit`:

```rust
let add = move |ev: SubmitEvent| {
    ev.prevent_default();

    // The same rule the server applies, so the user hears about it without a round trip.
    let value = match validate_title(&title.get()) {
        Ok(value) => value,
        Err(error) => return message.set(Some(error.to_string())),
    };

    spawn_local(async move {
        match api::create(&token.get_value(), value).await {
            Ok(task) => {
                tasks.update(|list| list.insert(0, task));
                title.set(String::new());
                message.set(None);
            }
            Err(error) => message.set(Some(error)),
        }
    });
};
```

`validate_title` trims the text and rejects an empty or too long title. The client calls it to give instant feedback; the server calls it again because anyone can send a request without your front end. Client validation is for comfort, server validation is for safety. Sharing the function means the two rules cannot drift apart.

The input is cleared only after success, so a failed request does not destroy what the user typed. The new task is inserted at position 0, matching the server's newest-first order.

> **Common mistake:** trusting the client check and removing the server one. A single `curl` command skips the whole front end.

## 7. Loading and error states

Every request has three outcomes to show: still waiting, succeeded, failed. The sample handles failure with one `message` signal, displayed in `<p class="error">`.

It does **not** show a loading state, so an empty list and a list that has not arrived look the same. You can add one with a single signal:

```rust
let loading = RwSignal::new(true);

spawn_local(async move {
    match api::list(&token.get_value()).await {
        Ok(list) => tasks.set(list),
        Err(error) => message.set(Some(error)),
    }

    loading.set(false);
});

view! {
    {move || loading.get().then(|| view! { <p>"Loading..."</p> })}
}
```

Set `loading` to false after both branches, or a failed request spins forever. Leptos also offers `LocalResource` and `<Suspense>` for data that depends on signals.

Errors need the same care during updates.

```scenario
{"situation": "Ticking a checkbox sends a request that fails. In the sample the box stays ticked although the server did not change. What do you do?","choices": [{"label": "On failure, set the checkbox back and show the error","outcome": "The screen matches the server again and the user knows why.","tradeoff": "A little more code: the handler must keep the event target or force the row to re-render.","verdict": "best"},{"label": "Reload the whole list after every failure","outcome": "Server state is restored.","tradeoff": "Unchanged keys keep their rows, so the box may stay wrong, and the extra request can fail too.","verdict": "bad"},{"label": "Leave it, the error text is enough","outcome": "Nothing new to write.","tradeoff": "The screen disagrees with the server until the page is reloaded.","verdict": "ok"}]}
```

## 8. Updating, deleting and the session

Each row owns two small handlers. `toggle` calls `api::set_done` with `!done` and replaces the item in the vector with the server's answer. `delete` calls `api::remove` and then keeps every other item with `retain`:

```rust
Ok(()) => tasks.update(|list| list.retain(|t| t.id != id)),
```

Both change the screen only after the server agrees. The alternative, **optimistic updates**, changes the screen first and undoes it on failure. It feels faster and is more work.

The session is a `token` signal in `App`, initialised from `localStorage` through `gloo-storage`, so a reload keeps the user signed in. Logging out deletes the stored key and sets the signal to `None`, which brings back the login form:

```rust
let log_out = move |_| {
    LocalStorage::delete(TOKEN_KEY);
    session.set(None);
};
```

Scripts on the page can read `localStorage`, so a cross-site scripting bug would expose the token. The security topic discusses cookies as the alternative. One more gap: when the token expires, the app shows the server's error but stays on the board. Logging out on a `401` is a good exercise.

## 9. The development proxy

In development two processes run: the API on port 3000 and Trunk on port 8080. `web/Trunk.toml` connects them:

```toml
[serve]
port = 8080

# In development the API runs on :3000; the proxy keeps the browser on one origin.
[[proxy]]
backend = "http://127.0.0.1:3000/api"
```

```flow
{"title": "A login request in development","actors": ["Browser","Trunk :8080","Axum :3000"],"steps": [{"from": 0,"to": 1,"label": "GET /","note": "Trunk serves the page, the JavaScript glue and the Wasm file."},{"from": 0,"to": 1,"label": "POST /api/auth/login","note": "The path is relative, so the browser sends it to port 8080."},{"from": 1,"to": 2,"label": "forward /api/...","note": "Paths under /api are passed to the backend."},{"from": 2,"to": 2,"label": "check password","note": "The handler verifies the hash and signs a token."},{"from": 2,"to": 1,"label": "200 + AuthResponse"},{"from": 1,"to": 0,"label": "200 + AuthResponse","note": "To the browser, everything came from one origin."}]}
```

Because the browser only talks to one origin, no CORS preflight is needed, and production behaves the same way: there Axum serves the built files and the API from one port. The desktop build is different, since its page has its own origin. It sets `API_BASE` and relies on the server's CORS list.

Run it in two terminals:

```bash
JWT_SECRET=dev-secret cargo run -p server
cd web && trunk serve
```

## 10. Key points

- Keep all HTTP code in one module that returns `Result` to the components.
- `send` fails only on network problems; check `response.ok()` yourself.
- Use `spawn_local` to run futures in the browser and report back through signals.
- `For` reuses rows by key, so the key must change when the row must be redrawn.
- Validate on the client for speed and on the server for safety, with one shared function.
- Show loading and failure, not only success.
- The Trunk proxy gives development the same single origin as production.
