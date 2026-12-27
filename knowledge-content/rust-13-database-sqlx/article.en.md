# Databases with sqlx: SQLite, Migrations and Safe Queries

## 1. Why SQLite and sqlx

The API from the previous topic needs somewhere to keep users and tasks. The sample uses **SQLite**: the whole database is one file, there is no server to install, and it is enough for a small application on one machine.

**sqlx** is an async database library. It is not an ORM: you write SQL yourself, and sqlx handles connections, parameters and turning rows into Rust values. If you know the `pg` or `better-sqlite3` packages, or Python's `sqlite3`, the feel is similar, with types added.

```toml
sqlx = { version = "0.8", features = ["runtime-tokio", "sqlite", "migrate"] }
```

The course pins sqlx 0.8; a newer 0.9 line exists with API changes.

`runtime-tokio` tells sqlx which async runtime to use, `sqlite` selects the driver and `migrate` adds schema migrations. Building the SQLite driver compiles C code, so the C toolchain from the first topic is needed.

---

## 2. Connecting with a pool

Opening a database connection for every request is wasteful, and one shared connection would make requests wait in a single line. A **pool** keeps a few connections and lends them out. From `server/src/lib.rs`:

```rust
pub async fn connect(url: &str) -> anyhow::Result<SqlitePool> {
    let options = SqliteConnectOptions::from_str(url)?
        .create_if_missing(true)
        .foreign_keys(true);
    // An in-memory database lives in one connection, so tests must not open a second.
    let max = if url.contains(":memory:") { 1 } else { 5 };
    let pool = SqlitePoolOptions::new().max_connections(max).connect_with(options).await?;

    sqlx::migrate!("./migrations").run(&pool).await?;

    Ok(pool)
}
```

- `create_if_missing(true)`: the first start creates the file.
- `foreign_keys(true)`: SQLite itself leaves foreign key checks off per connection. sqlx already turns them on, and the sample says so explicitly.
- A URL looks like `sqlite://taskboard.db` (relative) or `sqlite:///data/taskboard.db` (absolute, used in Docker).

`SqlitePool` is cheap to clone: every clone points at the same pool, which is why it can live in `AppState`. When all connections are busy, a query waits for one, and fails after a timeout (30 seconds by default).

SQLite allows many readers but **one writer at a time**. A bigger pool does not make writes faster. If you need several servers writing to one database, move to PostgreSQL, which sqlx also supports.

---

## 3. Migrations: the schema as versioned files

A **migration** is a SQL file that changes the schema. The sample has one, `server/migrations/0001_init.sql`:

```sql
CREATE TABLE users (
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
    email         TEXT NOT NULL UNIQUE,
    password_hash TEXT NOT NULL
);

CREATE TABLE tasks (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id    INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    title      TEXT NOT NULL,
    done       INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL
);

CREATE INDEX tasks_user ON tasks (user_id);
```

`sqlx::migrate!` reads these files **at compile time** and embeds them in the binary, so the server needs no SQL files at runtime. At startup, `run` applies the ones not yet recorded in the `_sqlx_migrations` table.

sqlx stores a checksum of each applied file. Change a file that has already run and the next start fails.

```scenario
{"situation":"Version 1 is running with real user data. You now need a due_date column on tasks.","choices":[{"label":"Add 0002_due_date.sql with ALTER TABLE","outcome":"On the next start only the new file runs; existing rows get NULL.","tradeoff":"The history grows by one file each change.","verdict":"best"},{"label":"Edit 0001_init.sql to include the column","outcome":"The stored checksum no longer matches and the server refuses to start.","tradeoff":"Tidy on a fresh database, broken on every existing one.","verdict":"bad"},{"label":"Run ALTER TABLE by hand on the server","outcome":"Production works, but new and test databases lack the column.","tradeoff":"Fast today; the schema in the repository is now wrong.","verdict":"bad"},{"label":"Delete the database file and start again","outcome":"The schema is correct and all user data is gone.","tradeoff":"Acceptable only on your own machine before release.","verdict":"ok"}]}
```

Two practical notes. The checksum covers the exact bytes, so a Git setting that converts line endings on Windows can trigger a mismatch. And because the files are embedded at compile time, add a `server/build.rs` containing `println!("cargo:rerun-if-changed=migrations");` if a newly added file is not picked up.

---

## 4. Running queries and reading rows

```rust
let rows: Vec<Row> =
    sqlx::query_as("SELECT id, title, done, created_at FROM tasks WHERE user_id = ? ORDER BY id DESC")
        .bind(user)
        .fetch_all(&state.db)
        .await?;
```

`query` is for statements where you do not read columns; `query_as` maps each row to a type. The method at the end says how many rows you expect:

| Method | Returns | When there is no row |
|---|---|---|
| `execute` | rows affected, last insert id | 0 affected |
| `fetch_one` | one row | error `RowNotFound` |
| `fetch_optional` | `Option<row>` | `None` |
| `fetch_all` | `Vec<row>` | empty vector |

`Row` is a tuple, `(i64, String, bool, String)`, filled **by position**. SQLite has no real boolean type; `done` is stored as 0 or 1 and decoded into `bool`. The alternative is `#[derive(sqlx::FromRow)]` on a struct, matched by column name. The sample keeps `Task` in the shared crate free of database dependencies, so it converts a tuple with `to_task`.

These queries are checked when they run, not when you compile. sqlx also has `query!` macros that check SQL against a real database during the build; they need extra setup, so the sample does not use them.

---

## 5. Bound parameters and SQL injection

Each `?` is a placeholder. `bind` supplies the values in order, and the database receives them **separately from the SQL text**. A value is never parsed as SQL.

Building the text yourself looks harmless:

```rust
// NEVER do this
let sql = format!("SELECT id, password_hash FROM users WHERE email = '{email}'");
```

With the email `' OR '1'='1` the condition is always true and the query returns somebody's account. With `bind`, the same input is just a strange email that matches nothing.

```rust
let (id, hash): (i64, String) =
    sqlx::query_as("SELECT id, password_hash FROM users WHERE email = ?")
        .bind(&email)
        .fetch_optional(&state.db)
        .await?
        .ok_or(ApiError::BadCredentials)?;
```

> **Common mistake:** escaping quotes by hand "because this value is safe". Bind every value, including ones that come from your own database.

Placeholders stand for **values** only. A table name or `ORDER BY` column cannot be bound; choose it from a fixed list with `match`.

---

## 6. Writing data: RETURNING and COALESCE

`INSERT ... RETURNING` gives you the new row in the same statement, including the generated `id` and the default `done`:

```rust
let row: Row = sqlx::query_as(
    "INSERT INTO tasks (user_id, title, created_at) VALUES (?, ?, ?) RETURNING id, title, done, created_at",
)
.bind(user)
.bind(title)
.bind(created_at)
.fetch_one(&state.db)
.await?;
```

Registration only needs the id, so it uses `execute` and `last_insert_rowid()`. It also turns a broken `UNIQUE` rule into 409:

```rust
.map_err(|e| match &e {
    sqlx::Error::Database(db) if db.is_unique_violation() => ApiError::EmailTaken,
    _ => e.into(),
})?
```

Relying on the constraint is correct: "SELECT first, then INSERT" lets two simultaneous requests both pass the check.

For partial updates the sample uses `COALESCE(a, b)`, which returns the first value that is not `NULL`. A `None` is bound as `NULL`.

```predict
{"question":"The body is {\"done\": true}, so title is bound as NULL. What happens to the title column?","code":"UPDATE tasks\nSET title = COALESCE(?, title), done = COALESCE(?, done)\nWHERE id = ? AND user_id = ?","options":["It keeps its current value","It becomes NULL","The statement fails on NOT NULL","It becomes an empty string"],"answer":0,"explanation":"COALESCE(NULL, title) evaluates to title, so the column is written with the value it already has."}
```

The limitation: with this trick you can never set a column to `NULL` on purpose. That is fine here, where no updatable column is nullable.

---

## 7. Ownership checks

Authentication tells you **who** is calling. It does not say the row with id 7 is theirs. Every task query therefore filters on `user_id`, taken from the verified token and never from the body or URL.

```bughunt
{"question":"A new delete handler compiles and its happy-path test passes. Which line is the security hole?","code":"pub async fn remove(\n    State(state): State<AppState>,\n    AuthUser(user): AuthUser,\n    Path(id): Path<i64>,\n) -> Result<StatusCode, ApiError> {\n    let done = sqlx::query(\"DELETE FROM tasks WHERE id = ?\")\n        .bind(id)\n        .execute(&state.db)\n        .await?;\n    // ... 404 when nothing was deleted\n}","bugs":[6],"explanation":"The query filters only by task id, so any signed-in user can delete anyone's task by trying numbers. user is never used.","fix":"DELETE FROM tasks WHERE id = ? AND user_id = ?, then bind id and user."}
```

This flaw is called an insecure direct object reference. The compiler's "unused variable" warning for `user` would be a hint, so do not ignore warnings. A test with two users is the real protection.

---

## 8. Transactions: all or nothing

Each statement in the sample is atomic on its own. When several writes must succeed together, use a transaction:

```rust
let mut tx = state.db.begin().await?;

sqlx::query("DELETE FROM tasks WHERE user_id = ?").bind(user).execute(&mut *tx).await?;
sqlx::query("DELETE FROM users WHERE id = ?").bind(user).execute(&mut *tx).await?;

tx.commit().await?;
```

If `?` returns early, `tx` is dropped without `commit` and the changes are rolled back. Pass `&mut *tx`, not `&state.db`, or the statement runs on another connection, outside the transaction.

(For this particular case `ON DELETE CASCADE` already removes the tasks when the user is deleted.)

---

## 9. Key points

- sqlx is SQL plus types, not an ORM; the pool is shared through `AppState`.
- SQLite is one file with one writer at a time.
- Never edit an applied migration; add a new one.
- Choose `execute`, `fetch_one`, `fetch_optional` or `fetch_all` by the number of rows expected.
- Bind every value; never build SQL with `format!`.
- Let constraints enforce uniqueness, and use `RETURNING` to get the new row.
- Put the owner in the `WHERE` clause of every query on user data.
