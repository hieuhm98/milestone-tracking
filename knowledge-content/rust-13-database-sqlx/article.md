# Database với sqlx: SQLite, migration và truy vấn an toàn

## 1. Vì sao chọn SQLite và sqlx

API ở bài trước cần chỗ lưu người dùng và task. Sample dùng **SQLite**: cả database là một file, không phải cài server, và đủ cho ứng dụng nhỏ chạy trên một máy.

**sqlx** là thư viện database bất đồng bộ. Nó không phải ORM: bạn tự viết SQL, còn sqlx lo kết nối, tham số và biến các dòng thành giá trị Rust. Nếu bạn biết package `pg`, `better-sqlite3` hay `sqlite3` của Python thì cảm giác tương tự, có thêm kiểu.

```toml
sqlx = { version = "0.8", features = ["runtime-tokio", "sqlite", "migrate"] }
```

Khoá học ghim sqlx 0.8; đã có dòng 0.9 mới hơn với API thay đổi.

`runtime-tokio` cho sqlx biết dùng async runtime nào, `sqlite` chọn driver và `migrate` thêm migration cho schema. Build driver SQLite có biên dịch code C, nên cần bộ công cụ C đã cài ở bài đầu.

---

## 2. Kết nối bằng pool

Mở một kết nối database cho mỗi request thì lãng phí, còn dùng chung một kết nối thì các request phải xếp một hàng. **Pool** giữ sẵn vài kết nối và cho mượn. Trích `server/src/lib.rs`:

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

- `create_if_missing(true)`: lần chạy đầu tạo file.
- `foreign_keys(true)`: bản thân SQLite để việc kiểm tra khoá ngoại tắt trên từng kết nối. sqlx đã bật sẵn, và sample ghi rõ ra.
- URL có dạng `sqlite://taskboard.db` (tương đối) hoặc `sqlite:///data/taskboard.db` (tuyệt đối, dùng trong Docker).

`SqlitePool` clone rất rẻ: mọi bản clone trỏ cùng một pool, vì thế nó nằm được trong `AppState`. Khi mọi kết nối đều bận, truy vấn sẽ chờ, và báo lỗi sau một timeout (mặc định 30 giây).

SQLite cho nhiều người đọc nhưng chỉ **một người ghi tại một thời điểm**. Pool to hơn không làm ghi nhanh hơn. Nếu cần nhiều server cùng ghi một database, hãy chuyển sang PostgreSQL, sqlx cũng hỗ trợ.

---

## 3. Migration: schema là các file có phiên bản

**Migration** là file SQL làm thay đổi schema. Sample có một file, `server/migrations/0001_init.sql`:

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

`sqlx::migrate!` đọc các file này **lúc biên dịch** và nhúng vào binary, nên khi chạy server không cần file SQL nào. Lúc khởi động, `run` áp dụng những file chưa được ghi trong bảng `_sqlx_migrations`.

sqlx lưu checksum của từng file đã áp dụng. Sửa một file đã chạy rồi thì lần khởi động sau sẽ lỗi.

```scenario
{"situation":"Phiên bản 1 đang chạy với dữ liệu người dùng thật. Giờ bạn cần thêm cột due_date cho tasks.","choices":[{"label":"Thêm 0002_due_date.sql với ALTER TABLE","outcome":"Lần khởi động sau chỉ file mới chạy; các dòng cũ nhận NULL.","tradeoff":"Mỗi lần đổi là thêm một file vào lịch sử.","verdict":"best"},{"label":"Sửa 0001_init.sql để thêm cột","outcome":"Checksum đã lưu không còn khớp và server không chịu khởi động.","tradeoff":"Gọn trên database mới, hỏng trên mọi database đang có.","verdict":"bad"},{"label":"Tự chạy ALTER TABLE trên server","outcome":"Production chạy được, nhưng database mới và database test thiếu cột.","tradeoff":"Nhanh hôm nay; schema trong repository từ nay sai.","verdict":"bad"},{"label":"Xoá file database rồi làm lại","outcome":"Schema đúng và toàn bộ dữ liệu người dùng mất.","tradeoff":"Chỉ chấp nhận được trên máy của bạn, trước khi phát hành.","verdict":"ok"}]}
```

Hai lưu ý thực tế. Checksum tính trên từng byte, nên cấu hình Git tự đổi kiểu xuống dòng trên Windows có thể gây lệch. Và vì file được nhúng lúc biên dịch, hãy thêm `server/build.rs` chứa `println!("cargo:rerun-if-changed=migrations");` nếu file mới thêm không được nhận.

---

## 4. Chạy truy vấn và đọc dòng

```rust
let rows: Vec<Row> =
    sqlx::query_as("SELECT id, title, done, created_at FROM tasks WHERE user_id = ? ORDER BY id DESC")
        .bind(user)
        .fetch_all(&state.db)
        .await?;
```

`query` dùng cho câu lệnh bạn không đọc cột; `query_as` ánh xạ mỗi dòng sang một kiểu. Method cuối cùng cho biết bạn chờ bao nhiêu dòng:

| Method | Trả về | Khi không có dòng nào |
|---|---|---|
| `execute` | số dòng bị ảnh hưởng, id vừa chèn | 0 dòng |
| `fetch_one` | một dòng | lỗi `RowNotFound` |
| `fetch_optional` | `Option<row>` | `None` |
| `fetch_all` | `Vec<row>` | vector rỗng |

`Row` là tuple `(i64, String, bool, String)`, điền **theo vị trí**. SQLite không có kiểu boolean thật; `done` lưu 0 hoặc 1 và được giải mã thành `bool`. Cách khác là `#[derive(sqlx::FromRow)]` trên struct, khớp theo tên cột. Sample giữ `Task` trong crate shared không phụ thuộc database, nên chuyển tuple bằng `to_task`.

Các truy vấn này được kiểm tra khi chạy, không phải khi biên dịch. sqlx còn có macro `query!` kiểm tra SQL với database thật ngay lúc build; chúng cần thiết lập thêm nên sample không dùng.

---

## 5. Tham số bind và SQL injection

Mỗi `?` là một chỗ giữ chỗ. `bind` cấp giá trị theo thứ tự, và database nhận chúng **tách riêng khỏi câu SQL**. Giá trị không bao giờ bị phân tích như SQL.

Tự ghép chuỗi trông có vẻ vô hại:

```rust
// NEVER do this
let sql = format!("SELECT id, password_hash FROM users WHERE email = '{email}'");
```

Với email `' OR '1'='1` điều kiện luôn đúng và truy vấn trả về tài khoản của ai đó. Với `bind`, cùng đầu vào đó chỉ là một email kỳ lạ không khớp gì.

```rust
let (id, hash): (i64, String) =
    sqlx::query_as("SELECT id, password_hash FROM users WHERE email = ?")
        .bind(&email)
        .fetch_optional(&state.db)
        .await?
        .ok_or(ApiError::BadCredentials)?;
```

> **Lỗi hay gặp:** tự escape dấu nháy "vì giá trị này an toàn". Hãy bind mọi giá trị, kể cả giá trị lấy từ database của chính bạn.

Chỗ giữ chỗ chỉ thay cho **giá trị**. Tên bảng hay cột `ORDER BY` không bind được; hãy chọn từ danh sách cố định bằng `match`.

---

## 6. Ghi dữ liệu: RETURNING và COALESCE

`INSERT ... RETURNING` trả dòng mới ngay trong cùng câu lệnh, gồm cả `id` được sinh và giá trị mặc định của `done`:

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

Đăng ký chỉ cần id, nên dùng `execute` và `last_insert_rowid()`. Nó cũng biến việc vi phạm `UNIQUE` thành 409:

```rust
.map_err(|e| match &e {
    sqlx::Error::Database(db) if db.is_unique_violation() => ApiError::EmailTaken,
    _ => e.into(),
})?
```

Dựa vào ràng buộc là cách đúng: kiểu "SELECT trước rồi INSERT" cho phép hai request đồng thời cùng lọt qua bước kiểm tra.

Để cập nhật một phần, sample dùng `COALESCE(a, b)`, hàm trả giá trị đầu tiên khác `NULL`. `None` được bind thành `NULL`.

```predict
{"question":"Body là {\"done\": true}, nên title được bind là NULL. Cột title sẽ ra sao?","code":"UPDATE tasks\nSET title = COALESCE(?, title), done = COALESCE(?, done)\nWHERE id = ? AND user_id = ?","options":["Giữ nguyên giá trị hiện tại","Thành NULL","Câu lệnh lỗi vì NOT NULL","Thành chuỗi rỗng"],"answer":0,"explanation":"COALESCE(NULL, title) cho ra title, nên cột được ghi đúng giá trị nó đang có."}
```

Hạn chế: với mẹo này bạn không bao giờ chủ động đặt một cột về `NULL` được. Ở đây không sao, vì không cột nào được sửa mà cho phép NULL.

---

## 7. Kiểm tra quyền sở hữu

Xác thực cho biết **ai** đang gọi. Nó không nói dòng có id 7 là của người đó. Vì vậy mọi truy vấn task đều lọc theo `user_id`, lấy từ token đã kiểm chứng, không bao giờ từ body hay URL.

```bughunt
{"question":"Một handler xoá mới biên dịch được và test luồng thuận đã qua. Dòng nào là lỗ hổng bảo mật?","code":"pub async fn remove(\n    State(state): State<AppState>,\n    AuthUser(user): AuthUser,\n    Path(id): Path<i64>,\n) -> Result<StatusCode, ApiError> {\n    let done = sqlx::query(\"DELETE FROM tasks WHERE id = ?\")\n        .bind(id)\n        .execute(&state.db)\n        .await?;\n    // ... 404 when nothing was deleted\n}","bugs":[6],"explanation":"Truy vấn chỉ lọc theo id của task, nên bất kỳ ai đã đăng nhập đều xoá được task của người khác bằng cách thử số. user không hề được dùng.","fix":"DELETE FROM tasks WHERE id = ? AND user_id = ?, rồi bind id và user."}
```

Lỗ hổng này gọi là insecure direct object reference. Cảnh báo "unused variable" cho `user` là một gợi ý, nên đừng bỏ qua cảnh báo. Test với hai người dùng mới là lớp bảo vệ thật.

---

## 8. Transaction: tất cả hoặc không gì cả

Mỗi câu lệnh trong sample tự nó đã là nguyên tử. Khi nhiều lệnh ghi phải cùng thành công, hãy dùng transaction:

```rust
let mut tx = state.db.begin().await?;

sqlx::query("DELETE FROM tasks WHERE user_id = ?").bind(user).execute(&mut *tx).await?;
sqlx::query("DELETE FROM users WHERE id = ?").bind(user).execute(&mut *tx).await?;

tx.commit().await?;
```

Nếu `?` thoát sớm, `tx` bị drop mà chưa `commit` và các thay đổi được rollback. Hãy truyền `&mut *tx`, không phải `&state.db`, nếu không câu lệnh chạy trên kết nối khác, nằm ngoài transaction.

(Riêng trường hợp này `ON DELETE CASCADE` đã tự xoá task khi xoá người dùng.)

---

## 9. Ý chính

- sqlx là SQL cộng kiểu, không phải ORM; pool được chia sẻ qua `AppState`.
- SQLite là một file, mỗi lúc chỉ một người ghi.
- Không sửa migration đã áp dụng; hãy thêm file mới.
- Chọn `execute`, `fetch_one`, `fetch_optional` hay `fetch_all` theo số dòng mong đợi.
- Bind mọi giá trị; không bao giờ ghép SQL bằng `format!`.
- Để ràng buộc lo tính duy nhất, và dùng `RETURNING` để lấy dòng mới.
- Đặt chủ sở hữu vào mệnh đề `WHERE` của mọi truy vấn trên dữ liệu người dùng.
