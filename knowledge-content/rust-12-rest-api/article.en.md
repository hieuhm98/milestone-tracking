# Building a REST API: JSON, CRUD, Errors and CORS

## 1. From a router to a REST API

In the previous topic you got an Axum router running. A real API needs more than a greeting: it needs JSON going in and out, a clear set of operations, honest status codes and one predictable shape for errors. This topic walks through how `samples/rust-taskboard/` does all of that.

The whole surface of the API is declared in `server/src/lib.rs`:

```rust
let router = Router::new()
    .route("/api/health", get(|| async { "ok" }))
    .route("/api/auth/register", post(auth::register))
    .route("/api/auth/login", post(auth::login))
    .route("/api/tasks", get(tasks::list).post(tasks::create))
    .route("/api/tasks/{id}", patch(tasks::update).delete(tasks::remove))
    .layer(cors)
    .layer(TraceLayer::new_for_http())
    .with_state(state);
```

REST is a convention: the URL names a **resource** (tasks), the HTTP method names the **action**.

| Method and path | Handler | Success | Body in |
|---|---|---|---|
| `GET /api/tasks` | `tasks::list` | 200 | none |
| `POST /api/tasks` | `tasks::create` | 201 | `NewTask` |
| `PATCH /api/tasks/{id}` | `tasks::update` | 200 | `UpdateTask` |
| `DELETE /api/tasks/{id}` | `tasks::remove` | 204 | none |

Note the `{id}` syntax. Axum 0.8 uses braces; the old `/:id` form from earlier versions and from Express makes the router panic at startup.

---

## 2. serde: JSON with a type

In JavaScript you call `JSON.parse` and get "something". You hope it has a `title` string. In Rust, **serde** turns JSON into a struct you declared, or fails with an error. You opt in with two derives:

```rust
use serde::{Deserialize, Serialize};

#[derive(Debug, Serialize, Deserialize)]
pub struct NewTask {
    pub title: String,
}
```

`Deserialize` reads JSON into the struct, `Serialize` writes the struct out as JSON. The `serde` crate only defines the traits; the `serde_json` crate does the JSON format. In the workspace `Cargo.toml` the `derive` feature is switched on once and every crate reuses it.

```predict
{"question":"A client sends this JSON body to an endpoint that expects NewTask. What happens?","code":"{\"title\": \"buy milk\", \"done\": true}","options":["It is accepted: title is read and done is ignored","It is rejected because done is not a field of NewTask","The new task is stored as already done","It panics while reading the unknown field"],"answer":0,"explanation":"By default serde skips fields it does not know. NewTask has only title, so done never reaches your code. Add #[serde(deny_unknown_fields)] if you want such a body rejected."}
```

The defaults are worth memorising:

- An **unknown field** is silently ignored.
- A **missing** field of type `String`, `bool` or `i64` is an error.
- A missing field of type `Option<T>` becomes `None`.
- A **wrong type** (`"title": 5`) is an error. There is no silent coercion.

---

## 3. The shared crate: one contract for both sides

The sample puts every type that crosses the network in `shared/src/lib.rs`. The server, the web app and the desktop app all depend on it.

```rust
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Task {
    pub id: i64,
    pub title: String,
    pub done: bool,
    pub created_at: String,
}

#[derive(Debug, Default, Serialize, Deserialize)]
pub struct UpdateTask {
    pub title: Option<String>,
    pub done: Option<bool>,
}

#[derive(Debug, Serialize, Deserialize)]
pub struct ErrorBody {
    pub error: String,
}
```

If you rename `done` to `completed`, every place that still says `done` stops compiling, front end included. With a JavaScript front end and a separate backend you would discover that mismatch at runtime, or generate types from an OpenAPI file to prevent it.

The guarantee has a limit: it covers code **compiled together**. A desktop app installed on a user's laptop last month still speaks the old contract. Once clients update on their own schedule, only add optional fields, and remove things slowly.

---

## 4. Read: the list handler

```rust
type Row = (i64, String, bool, String);

fn to_task((id, title, done, created_at): Row) -> Task {
    Task { id, title, done, created_at }
}

pub async fn list(
    State(state): State<AppState>,
    AuthUser(user): AuthUser,
) -> Result<Json<Vec<Task>>, ApiError> {
    let rows: Vec<Row> = sqlx::query_as(
        "SELECT id, title, done, created_at FROM tasks WHERE user_id = ? ORDER BY id DESC",
    )
    .bind(user)
    .fetch_all(&state.db)
    .await?;

    Ok(Json(rows.into_iter().map(to_task).collect()))
}
```

Read the signature first, because it describes the endpoint:

- `State` hands you the database pool.
- `AuthUser` means "this route needs a valid token". You will build it in the security topic.
- `Json<Vec<Task>>` is the success body. `Json` serialises it and sets `Content-Type: application/json`.
- `Result<_, ApiError>` is the failure path.

The handler contains no status code for success: returning `Json` alone means 200. The database side is covered in the next topic.

---

## 5. Create: validate, then answer 201

```rust
pub async fn create(
    State(state): State<AppState>,
    AuthUser(user): AuthUser,
    Json(body): Json<NewTask>,
) -> Result<(StatusCode, Json<Task>), ApiError> {
    let title = validate_title(&body.title)?;
    let created_at = chrono::Utc::now().to_rfc3339();
    // ... INSERT ... RETURNING, see the next topic
    Ok((StatusCode::CREATED, Json(to_task(row))))
}
```

A tuple of `(StatusCode, Json<T>)` sets both the status and the body. The server, not the client, decides `id`, `user_id` and `created_at`.

serde proves that `title` is a string. It does not prove that the string is sensible. That is **validation**, and it lives in the shared crate:

```rust
pub fn validate_title(raw: &str) -> Result<String, TitleError> {
    let title = raw.trim();

    if title.is_empty() {
        return Err(TitleError::Empty);
    }

    if title.chars().count() > MAX_TITLE {
        return Err(TitleError::TooLong);
    }

    Ok(title.to_owned())
}
```

It returns the cleaned value, so the caller cannot forget to use the trimmed one. The front end runs the same function to answer the user without a round trip, but the server must still run it: anyone can call your API with `curl`.

> **Common mistake:** using `title.len()` for a character limit. `len()` counts bytes, so `"é".len()` is 2. `chars().count()` counts Unicode scalar values, which is what the sample uses.

---

## 6. Update and delete: partial changes and 404

`PATCH` changes only what you send. That is why every field of `UpdateTask` is an `Option`: `{"done": true}` leaves the title alone.

```rust
let title = body.title.as_deref().map(validate_title).transpose()?;
```

This one line handles three cases. `as_deref` turns `Option<String>` into `Option<&str>`. `map` validates the title if there is one, giving `Option<Result<...>>`. `transpose` flips it into `Result<Option<...>>`, so `?` can return early on a bad title while `None` stays `None`.

The update then filters on the task id **and** the owner, and turns "no row" into 404:

```rust
row.map(|r| Json(to_task(r))).ok_or(ApiError::NotFound)
```

Delete returns no body:

```rust
if done.rows_affected() == 0 {
    return Err(ApiError::NotFound);
}

Ok(StatusCode::NO_CONTENT)
```

Someone else's task also produces 404, not 403. A 403 would confirm that the id exists, which tells an attacker something.

---

## 7. ApiError: one place for failures

Without a plan, each handler invents its own error response. The sample lists every failure in one enum, in `server/src/error.rs`:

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

`From<sqlx::Error>` and `From<TitleError>` are implemented too, so `?` converts those errors for you. Implementing `IntoResponse` tells Axum how to send it:

```rust
let status = match &self {
    Self::BadRequest(_) => StatusCode::BAD_REQUEST,
    Self::BadCredentials | Self::Unauthorized => StatusCode::UNAUTHORIZED,
    Self::NotFound => StatusCode::NOT_FOUND,
    Self::EmailTaken => StatusCode::CONFLICT,
    Self::Internal(err) => {
        // The detail goes to the log, never to the client.
        tracing::error!("{err:#}");
        StatusCode::INTERNAL_SERVER_ERROR
    }
};

(status, Json(ErrorBody { error: self.to_string() })).into_response()
```

Add a variant and forget its status, and the `match` no longer compiles. Now spot what goes wrong in a variation of this code:

```bughunt
{"question":"A teammate wrote this version. One line can leak internal details to clients. Which one?","code":"fn into_response(self) -> Response {\n    let (status, message) = match &self {\n        Self::NotFound => (404, self.to_string()),\n        Self::Internal(err) => {\n            tracing::error!(\"{err:#}\");\n            (500, format!(\"{err:#}\"))\n        }\n        _ => (400, self.to_string()),\n    };\n    build(status, message)\n}","bugs":[6],"explanation":"Line 6 sends the whole error chain to the client: SQL text, table names or file paths. Log the detail, but answer with a fixed message.","fix":"(500, \"internal error\".to_string())"}
```

---

## 8. Requests rejected before your code runs

Extractors can fail on their own, and then the handler body never executes:

| Problem | Status from Axum |
|---|---|
| `Content-Type` is not JSON | 415 |
| Body is not valid JSON | 400 |
| Valid JSON, wrong shape (missing `title`) | 422 |
| `/api/tasks/abc` where an `i64` is expected | 400 |
| Method not registered on the path | 405 |

These responses are plain text, **not** `ErrorBody`. The web client copes: when the body does not parse, it shows `request failed (422)`. If your public API must always answer with the same JSON shape, write your own extractor that wraps `Json` and maps its rejection to `ApiError`.

Order matters in the signature. The body can be read only once, so `Json` must be the **last** argument. `State`, `Path` and `AuthUser` only look at the request head and come before it. A useful side effect: a request without a token is refused before the body is parsed.

---

## 9. CORS: which web pages may call you

Browsers stop a page on one **origin** (scheme, host and port) from reading responses of another, unless the server allows it. That permission system is CORS. The web build is served by the API itself, so it is same-origin. The desktop app is not:

```rust
let origins = ["tauri://localhost", "http://tauri.localhost", "http://127.0.0.1:8080"]
    .map(HeaderValue::from_static);
let cors = CorsLayer::new()
    .allow_origin(origins)
    .allow_methods([Method::GET, Method::POST, Method::PATCH, Method::DELETE])
    .allow_headers([header::AUTHORIZATION, header::CONTENT_TYPE]);
```

Because our requests carry `Authorization` or JSON, the browser first asks permission with a **preflight** `OPTIONS` request:

```flow
{"title":"A cross-origin PATCH from the desktop app","actors":["Web view","CorsLayer","Handler"],"steps":[{"from":0,"to":1,"label":"OPTIONS /api/tasks/7","note":"The preflight names the origin, the method and the headers it wants to send."},{"from":1,"to":0,"label":"Allow headers","note":"CorsLayer answers by itself. The handler and the token check do not run."},{"from":0,"to":1,"label":"PATCH + Authorization","note":"The browser sends the real request only if the preflight allowed it."},{"from":1,"to":2,"label":"Pass to update","note":"Now the extractors and the handler run as usual."},{"from":2,"to":0,"label":"200 + Allow-Origin","note":"The response carries the allow-origin header, so the page may read it."}]}
```

> **Common mistake:** treating CORS as access control. It is enforced by browsers only. `curl`, scripts and other servers ignore it, so authentication is still required.

---

## 10. Key points

- serde turns JSON into declared types; unknown fields are ignored and missing required fields are errors.
- The `shared` crate keeps client and server in step at compile time.
- Use 201 for created, 204 for deleted, 404 for missing or not yours, 409 for a duplicate.
- Types check shape; `validate_title` checks meaning, and the server always runs it.
- One `ApiError` enum with `IntoResponse` keeps errors consistent and hides internal detail.
- Extractor rejections have their own statuses; `Json` goes last.
- CORS controls which browser origins may read your API. It is not authentication.
