# Testing, Logging and Running the Server Well

## 1. What "ready to run" means

The API works on your machine. Before it runs somewhere else, you want three things: proof that it behaves (tests), a way to see what it is doing (logs), and predictable start, stop and configuration.

The sample's layout already helps. `server/src/lib.rs` builds the application and `server/src/main.rs` only starts it:

```rust
pub async fn connect(url: &str) -> anyhow::Result<SqlitePool> { /* ... */ }

pub fn app(state: AppState, static_dir: Option<String>) -> Router { /* ... */ }
```

`main.rs` reads the environment, opens a port and serves `app(...)`. A test can build the same `Router` without any of that. If everything lived in `main`, there would be nothing to import. This split is worth doing early in any server project: it costs a few lines now, while moving routes out of a large `main` later is tedious. It is the same advice as exporting `app` separately from `app.listen` in Express.

---

## 2. Testing the router with oneshot

An Axum `Router` is a **service**: something that takes a request and returns a response. `oneshot`, from the `tower` crate, sends it exactly one request with no network and no port. This is `server/tests/api.rs`:

```rust
use axum::{
    body::Body,
    http::{Request, StatusCode},
};
use server::{app, connect, AppState};
use tower::ServiceExt;

async fn router() -> axum::Router {
    let db = connect("sqlite::memory:").await.expect("database");

    app(AppState::new(db, "test-secret".into()), None)
}

#[tokio::test]
async fn tasks_need_a_token() {
    let request = Request::get("/api/tasks").body(Body::empty()).unwrap();
    let response = router().await.oneshot(request).await.unwrap();

    assert_eq!(response.status(), StatusCode::UNAUTHORIZED);
}
```

Run it with `cargo test` at the workspace root. It is like `supertest` in Express or `TestClient` in FastAPI. Files in `tests/` are **integration tests**: they see only the public items of your library, just as a user of it would.

```predict
{"question":"A test sends GET /api/nope to the router built above, with static_dir set to None. What status comes back?","options":["404","200 with an empty body","500","The test panics"],"answer":0,"explanation":"No route matches and there is no fallback service, so Axum answers 404. With a static directory the same path would fall back to index.html with status 200."}
```

---

## 3. Testing a signed-in flow

The most valuable test for this app: can one user touch another user's task? It needs two accounts, so first write a helper:

```rust
use axum::{body::to_bytes, Router};
use shared::AuthResponse;

async fn register(app: &Router, email: &str) -> String {
    let body = serde_json::json!({ "email": email, "password": "password123" });
    let request = Request::post("/api/auth/register")
        .header("content-type", "application/json")
        .body(Body::from(body.to_string()))
        .unwrap();
    let response = app.clone().oneshot(request).await.unwrap();

    assert_eq!(response.status(), StatusCode::CREATED);

    let bytes = to_bytes(response.into_body(), usize::MAX).await.unwrap();

    serde_json::from_slice::<AuthResponse>(&bytes).unwrap().token
}
```

`oneshot` **consumes** the router, so call it on a clone. Clones share the same pool and therefore the same database. The test then registers Alice and Bob, lets Alice create a task, sends `DELETE` with Bob's token and asserts `404`.

---

## 4. Keeping tests honest and fast

Each call to `router()` opens a **new in-memory database** and runs the migrations. Tests run in parallel and cannot see each other's data, so no clean-up code is needed. `connect` limits `:memory:` to one connection.

`#[tokio::test]` creates a tokio runtime for the test; a plain `#[test]` function cannot be `async`.

Argon2 is slow on purpose, and much slower in an unoptimised debug build. If tests drag, optimise just that dependency in the workspace `Cargo.toml`:

```toml
[profile.dev.package.argon2]
opt-level = 3
```

Test behaviour that matters, at the boundary:

| Case | Expected |
|---|---|
| No token on a protected route | 401 |
| Blank title | 400 |
| Duplicate email | 409 |
| Another user's task | 404 |

Pure rules such as `validate_title` are better covered by unit tests in `shared`, which run without a database.

---

## 5. tracing: logs with structure

`println!` writes text with no level, no time and no context. The **tracing** crate records **events** with a level (`error`, `warn`, `info`, `debug`, `trace`) and named fields:

```rust
tracing::info!(user_id = user, "task created");
```

A **span** is a period of work, such as one request. Events inside it carry its fields, which lets you follow one request among many. The `tracing` macros only emit; a **subscriber** decides where output goes:

```rust
tracing_subscriber::fmt()
    .with_env_filter(env::var("RUST_LOG").unwrap_or_else(|_| "info,tower_http=debug".into()))
    .init();
```

The attribute `#[tracing::instrument]` wraps a function in a span and records its arguments. That convenience can bite:

```bughunt
{"question":"This compiles and login works. Which line creates a serious problem in the logs?","code":"#[tracing::instrument(skip(state))]\npub async fn login(\n    State(state): State<AppState>,\n    Json(body): Json<Credentials>,\n) -> Result<Json<AuthResponse>, ApiError> {\n    tracing::info!(\"login attempt\");\n    // ...\n}","bugs":[1],"explanation":"instrument records every argument that is not skipped, using Debug. body is a Credentials, which derives Debug, so the plain password lands in the log.","fix":"#[tracing::instrument(skip_all)], then add only safe fields."}
```

> **Common mistake:** logging whole request structs "for debugging". Never log passwords, tokens or secrets.

---

## 6. Request logs and levels

One line in `app` logs HTTP traffic:

```rust
.layer(TraceLayer::new_for_http())
```

It opens a span for each request with the method and URI, and records the status and latency when the response is ready. These are `debug` messages from the `tower_http` target, which is why the default filter is `info,tower_http=debug`.

`RUST_LOG` changes this without recompiling:

```bash
RUST_LOG=warn cargo run -p server
RUST_LOG=info,tower_http=debug,sqlx=debug cargo run -p server
```

With `RUST_LOG=info` the request spans disappear, so an `internal error` line loses the method and path that caused it. Keep that in mind when you quieten production logs.

`ApiError` logs the detail of a 500 with `tracing::error!("{err:#}")`; the `#` prints the whole chain of causes. The query string is part of the URI and is logged, one more reason to keep tokens out of URLs.

In a container, write to standard output and let the platform collect it. For machine-readable logs, `tracing-subscriber` offers JSON output behind its `json` feature.

---

## 7. Graceful shutdown

A deploy stops the old process. If it dies instantly, requests in progress fail. The sample hands Axum a future that completes when a stop signal arrives:

```rust
axum::serve(listener, app(state, static_dir))
    .with_graceful_shutdown(shutdown())
    .await?;
```

```rust
tokio::select! {
    _ = ctrl_c => {}
    _ = terminate => {}
}
```

Both branches are futures, and `select!` finishes as soon as either one does. `ctrl_c` is what you press in a terminal. `terminate` listens for `SIGTERM`, which `docker stop` and most platforms send; it exists only on Unix, so on Windows the sample uses a future that never completes.

```flow
{"title":"What happens on docker stop","actors":["Docker","Server","Client"],"steps":[{"from":2,"to":1,"label":"Request in progress","note":"A client is waiting for a response."},{"from":0,"to":1,"label":"SIGTERM","note":"The shutdown future completes."},{"from":1,"to":1,"label":"Stop accepting","note":"No new connections are taken."},{"from":1,"to":2,"label":"Finish and answer","note":"The request already in progress completes normally."},{"from":1,"to":0,"label":"Process exits","note":"If it takes longer than the grace period (10 seconds by default), Docker kills it."}]}
```

Axum itself sets no time limit on the waiting, so a very long request is cut off by the platform's kill.

---

## 8. Configuration from the environment

The same binary should run on your laptop and on a server. What differs comes from environment variables:

| Variable | Default | Meaning |
|---|---|---|
| `JWT_SECRET` | none, **required** | Token signing key |
| `DATABASE_URL` | `sqlite://taskboard.db` | Database location |
| `HOST` | `127.0.0.1` | IP address to listen on |
| `PORT` | `3000` | Port |
| `STATIC_DIR` | unset | Folder with the web build |
| `RUST_LOG` | `info,tower_http=debug` | Log filter |

```rust
let secret = env::var("JWT_SECRET").map_err(|_| anyhow::anyhow!("JWT_SECRET is not set"))?;
let port: u16 = env::var("PORT").ok().and_then(|p| p.parse().ok()).unwrap_or(3000);
```

The first line **fails fast**. The second is forgiving: `PORT=80a` silently becomes 3000, which can cost an hour of searching. Failing on a present but invalid value is stricter.

`127.0.0.1` accepts connections from the same machine only. Inside a container you need `0.0.0.0`, which the Dockerfile sets. The server does not read `.env` files by itself.

Test these two settings by starting the server with them: a missing secret should stop it with a clear message, and a different `PORT` should show up in the `listening on` line. Configuration mistakes are cheapest to find at startup, before any user sends a request.

One endpoint is left: `/api/health` returns `ok` as long as the process serves requests. It does not check the database.

---

## 9. Key points

- Build the router in the library; `main` only wires and serves.
- `oneshot` tests routes without a network; clone the router to send several requests.
- A fresh in-memory database per test keeps tests independent.
- `tracing` gives levels, fields and spans; `RUST_LOG` filters without a rebuild.
- `instrument` records arguments, so skip anything sensitive.
- Handle `SIGTERM` so deploys do not drop requests.
- Read configuration from the environment and fail early when it is wrong.
