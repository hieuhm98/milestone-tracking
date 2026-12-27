# Building a Web Server with Axum

Now the pieces come together. **Axum** is a web framework built by the tokio team. It has no magic annotations: a route is a function call, a handler is an `async fn`, and the types of its arguments say what it needs from the request. This lesson uses the server of `samples/rust-taskboard/` and ends with you running it.

## 1. HTTP in two minutes

A client sends a **request** and the server answers with one **response**. A request has a method, a path, headers and sometimes a body. A response has a status code, headers and a body.

| Method | Meaning in the taskboard | Usual success status |
|---|---|---|
| `GET` | read tasks | `200 OK` |
| `POST` | create a task, register, log in | `201 Created` or `200 OK` |
| `PATCH` | change part of a task | `200 OK` |
| `DELETE` | remove a task | `204 No Content` |

Status codes come in families. `2xx` means success, `4xx` means the request has a problem, and `5xx` means the server failed. HTTP keeps no memory between requests, so a client proves who it is every time, here with an `Authorization` header.

## 2. The server crate and a first server

In a new project, two dependencies are enough for a server:

```toml
[dependencies]
axum = "0.8"
tokio = { version = "1", features = ["full"] }
```

```rust
use axum::{routing::get, Router};

#[tokio::main]
async fn main() {
    let app = Router::new().route("/", get(|| async { "hello" }));
    let listener = tokio::net::TcpListener::bind("127.0.0.1:3000")
        .await
        .unwrap();

    axum::serve(listener, app).await.unwrap();
}
```

If you come from Express, `Router` plays the role of `app`, and `axum::serve` is `app.listen`. From Python, it is close to FastAPI, where the signature of a function also describes its inputs.

The taskboard keeps the server in two files. `lib.rs` builds the router and `main.rs` starts it. With this split, tests can call the router without opening a port.

## 3. The router

The sample's `app` function lists the whole API in one place:

```rust
let router = Router::new()
    .route("/api/health", get(|| async { "ok" }))
    .route("/api/auth/register", post(auth::register))
    .route("/api/auth/login", post(auth::login))
    .route("/api/tasks", get(tasks::list).post(tasks::create))
    .route("/api/tasks/{id}", patch(tasks::update).delete(tasks::remove))
```

```predict
{"question":"With these routes and no static files, what does GET /api/auth/login return?","options":["404 Not Found, because no GET route exists","405 Method Not Allowed","200 OK with an empty body","401 Unauthorized, because there is no token"],"answer":1,"explanation":"The path matches a route but the method does not, so Axum answers 405. An unknown path would give 404."}
```

One path can serve several methods, chained as in `get(...).post(...)`. A path that matches with the wrong method gives `405`, and a path that matches nothing gives `404`.

`{id}` is a path parameter. This is the syntax of Axum 0.8. Older tutorials write `/:id`, and using that form in 0.8 makes the program panic when the router is built.

> **Common mistake:** copying code from a tutorial for an older Axum version. Check the version first; path syntax and extractor traits changed in 0.8.

## 4. Handlers and responses

A **handler** is an `async fn` whose return value can be turned into a response. That ability is the `IntoResponse` trait, and many types already have it.

| Return type | Response |
|---|---|
| `&'static str`, `String` | `200` with plain text |
| `StatusCode` | that status, empty body |
| `Json<T>` | `200` with a JSON body |
| `(StatusCode, Json<T>)` | your status with JSON |
| `Result<T, E>` | whichever side is returned |

The delete handler returns `Result<StatusCode, ApiError>`: `204` when a row was removed, and an error otherwise. The create handler returns a pair so it can say `201`:

```rust
Ok((StatusCode::CREATED, Json(to_task(row))))
```

`ApiError` implements `IntoResponse` itself, which is why handlers can use `?` freely. The next lesson looks at it closely.

## 5. Extractors

An **extractor** is a type that pulls one thing out of the request. You declare it as an argument, and Axum fills it in before your code runs.

| Extractor | Takes | If it fails |
|---|---|---|
| `Path<i64>` | a path parameter | `400` |
| `Query<T>` | the query string | `400` |
| `Json<T>` | a JSON body | `400`, `415` or `422` |
| `State<AppState>` | shared application data | checked at compile time |
| `AuthUser` | the token (our own type) | `401` |

`Query` is not used by the taskboard, but it looks like this:

```rust
#[derive(serde::Deserialize)]
struct Search {
    q: Option<String>,
}

async fn search(Query(params): Query<Search>) -> String {
    params.q.unwrap_or_default()
}
```

For `Json`, the status tells you what was wrong: `415` when the `Content-Type` header is missing or not JSON, `400` for broken syntax, and `422` for valid JSON with the wrong shape.

A request body can only be read once. For that reason an extractor that consumes the body, such as `Json`, must be the **last** argument.

```bughunt
{"question":"Adding this handler to a router fails to compile. Which line is the cause?","code":"use axum::{\n    extract::{Path, State},\n    Json,\n};\n\nasync fn rename(\n    State(state): State<AppState>,\n    Json(body): Json<UpdateTask>,\n    Path(id): Path<i64>,\n) -> String {\n    format!(\"{id}: {:?}\", body.title)\n}","bugs":[8],"explanation":"Json consumes the request body, so it may only be the last argument. Here Path comes after it.","fix":"Swap the two lines: `Path(id)` first, then `Json(body)` at the end."}
```

Arguments are extracted from left to right, and the first failure ends the request. In `update`, `AuthUser` comes before `Path` and `Json`, so an anonymous caller gets `401` without the server even looking at the body.

> **Common mistake:** puzzling over a long "the trait `Handler` is not implemented" error. Check the order of arguments, then that the future is `Send`. Enabling the `macros` feature and adding `#[axum::debug_handler]` gives a much clearer message.

## 6. Shared state

Handlers need the database pool and the JWT secret. The sample puts both in one struct:

```rust
#[derive(Clone)]
pub struct AppState {
    pub db: SqlitePool,
    pub jwt_secret: Arc<str>,
}
```

`.with_state(state)` hands it to the router, and any handler can ask for it with `State(state): State<AppState>`. The state is cloned for each request, so its fields must be cheap to clone. A pool and an `Arc` both are.

Forgetting `with_state` is a compile error, not a crash at run time. In Express you might attach a connection to `app.locals` and discover a typo only when the request arrives.

## 7. Layers and static files

A **layer** (middleware) wraps the routes and sees requests and responses. The sample uses two from `tower-http` 0.6.

`CorsLayer` lists which other origins a browser may call the API from: the desktop app and the development server of the front end. `TraceLayer` logs each request.

The order matters. A layer added later wraps the ones added earlier, and `.layer` only affects routes that were registered **before** it.

```flow
{"title":"A POST /api/tasks request","actors":["Browser","Trace","CORS","Handler"],"steps":[{"from":0,"to":1,"label":"POST /api/tasks","note":"TraceLayer was added last, so it is outermost and sees the request first."},{"from":1,"to":2,"label":"pass through","note":"CorsLayer checks the origin and answers preflight requests itself."},{"from":2,"to":3,"label":"route and extract","note":"The router picks tasks::create and runs the extractors."},{"from":3,"to":3,"label":"validate and insert","note":"The handler saves the task in the database."},{"from":3,"to":2,"label":"201 + Task JSON","note":"The response travels back through the layers."},{"from":2,"to":0,"label":"add CORS headers","note":"For an allowed origin the browser can now read the answer; Trace records it on the way."}]}
```

When `STATIC_DIR` is set, the server also delivers the built front end:

```rust
let index = ServeFile::new(format!("{dir}/index.html"));

router.fallback_service(ServeDir::new(dir).fallback(index))
```

A request that matches no route is looked up as a file. If there is no such file, `index.html` is returned so the front end can decide what to show. The fallback is added after the layers, so static files are not wrapped by them.

## 8. Starting the server

`main.rs` reads its settings from environment variables.

| Variable | Default | Purpose |
|---|---|---|
| `JWT_SECRET` | none, required | signs the login tokens |
| `DATABASE_URL` | `sqlite://taskboard.db` | where the data lives |
| `HOST` | `127.0.0.1` | which network interface |
| `PORT` | `3000` | which port |
| `STATIC_DIR` | unset | folder of the built front end |
| `RUST_LOG` | `info,tower_http=debug` | how much to log |

The secret has no default on purpose. A server that starts with a guessable secret is worse than one that refuses to start.

The default host `127.0.0.1` accepts connections from your own machine only. Inside a container you set `HOST=0.0.0.0`, or nothing outside can reach it. After binding, `axum::serve` runs until the shutdown signal from the previous lesson.

## 9. Run the sample

From the folder `samples/rust-taskboard/`:

```bash
JWT_SECRET=dev-secret cargo run -p server
```

In PowerShell, set the variable first with `$env:JWT_SECRET = "dev-secret"`. The sample's README notes that the code has not been compiled yet, so read any build error carefully. Then, in a second terminal (Git Bash on Windows):

```bash
curl -i http://127.0.0.1:3000/api/health
curl -i http://127.0.0.1:3000/api/tasks   # 401, no token

curl -X POST http://127.0.0.1:3000/api/auth/register \
  -H "Content-Type: application/json" \
  -d '{"email":"an@example.com","password":"correct-horse"}'
```

The answer contains a `token`. Put it in a variable and create a task:

```bash
TOKEN="paste-the-token-here"

curl -X POST http://127.0.0.1:3000/api/tasks \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"title":"learn axum"}'
```

Watch the server terminal: `TraceLayer` writes the method, path, status and time of each request. Try an empty title and a wrong path, and check that the status codes match what you expect.

## 10. Summary

- A router maps a method and a path to a handler. Axum 0.8 writes parameters as `{id}`.
- Handlers return anything that implements `IntoResponse`.
- Extractors are typed arguments. The one that reads the body goes last.
- `State` carries shared data and must be cheap to clone.
- Layers wrap routes; static files are served by a fallback.
- Settings come from the environment, and the secret is mandatory.

Next you will design the REST API itself: JSON, validation and errors.
