# Kiểm thử, ghi log và vận hành server cho đàng hoàng

## 1. "Sẵn sàng chạy" nghĩa là gì

API đã chạy trên máy bạn. Trước khi nó chạy ở nơi khác, bạn cần ba thứ: bằng chứng nó hoạt động đúng (test), cách nhìn thấy nó đang làm gì (log), và việc khởi động, dừng, cấu hình đoán trước được.

Bố cục của sample đã giúp sẵn. `server/src/lib.rs` dựng ứng dụng còn `server/src/main.rs` chỉ khởi động nó:

```rust
pub async fn connect(url: &str) -> anyhow::Result<SqlitePool> { /* ... */ }

pub fn app(state: AppState, static_dir: Option<String>) -> Router { /* ... */ }
```

`main.rs` đọc biến môi trường, mở port và phục vụ `app(...)`. Test dựng được đúng `Router` đó mà không cần những thứ kia. Nếu mọi thứ nằm trong `main` thì chẳng có gì để import. Nên tách như vậy từ sớm trong mọi dự án server: giờ chỉ tốn vài dòng, còn sau này gỡ route khỏi một `main` to thì rất mệt. Đó cũng là lời khuyên export `app` tách khỏi `app.listen` trong Express.

---

## 2. Test router bằng oneshot

`Router` của Axum là một **service**: thứ nhận request và trả response. `oneshot`, từ crate `tower`, gửi cho nó đúng một request, không mạng, không port. Đây là `server/tests/api.rs`:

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

Chạy bằng `cargo test` ở gốc workspace. Nó giống `supertest` của Express hay `TestClient` của FastAPI. Các file trong `tests/` là **integration test**: chúng chỉ thấy các item public của thư viện, đúng như người dùng thư viện.

```predict
{"question":"Một test gửi GET /api/nope tới router dựng ở trên, với static_dir là None. Status trả về là gì?","options":["404","200 với body rỗng","500","Test bị panic"],"answer":0,"explanation":"Không route nào khớp và không có fallback service, nên Axum trả 404. Nếu có thư mục static, cùng path đó sẽ rơi về index.html với status 200."}
```

---

## 3. Test luồng đã đăng nhập

Test giá trị nhất cho app này: một người dùng có đụng được task của người khác không? Cần hai tài khoản, nên trước hết viết một hàm phụ:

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

`oneshot` **tiêu thụ** router, nên hãy gọi trên bản clone. Các bản clone dùng chung pool, tức là chung database. Test sau đó đăng ký Alice và Bob, cho Alice tạo một task, gửi `DELETE` bằng token của Bob và khẳng định nhận `404`.

---

## 4. Giữ test trung thực và nhanh

Mỗi lần gọi `router()` mở một **database in-memory mới** và chạy migration. Test chạy song song và không thấy dữ liệu của nhau, nên không cần code dọn dẹp. `connect` giới hạn `:memory:` ở một kết nối.

`#[tokio::test]` tạo một tokio runtime cho test; hàm `#[test]` thường không thể là `async`.

Argon2 cố ý chậm, và chậm hơn nhiều trong bản debug chưa tối ưu. Nếu test ì ạch, hãy tối ưu riêng dependency đó trong `Cargo.toml` của workspace:

```toml
[profile.dev.package.argon2]
opt-level = 3
```

Hãy test những hành vi quan trọng ở ranh giới:

| Trường hợp | Mong đợi |
|---|---|
| Route cần bảo vệ mà không có token | 401 |
| Tiêu đề rỗng | 400 |
| Email trùng | 409 |
| Task của người khác | 404 |

Quy tắc thuần như `validate_title` nên được phủ bằng unit test trong `shared`, chạy không cần database.

---

## 5. tracing: log có cấu trúc

`println!` ghi văn bản không có mức, không có thời gian, không có ngữ cảnh. Crate **tracing** ghi lại các **event** kèm mức (`error`, `warn`, `info`, `debug`, `trace`) và các field có tên:

```rust
tracing::info!(user_id = user, "task created");
```

**Span** là một khoảng công việc, ví dụ một request. Event bên trong mang theo field của span, nhờ đó bạn lần theo được một request giữa rất nhiều request. Các macro `tracing` chỉ phát ra; **subscriber** quyết định đầu ra đi đâu:

```rust
tracing_subscriber::fmt()
    .with_env_filter(env::var("RUST_LOG").unwrap_or_else(|_| "info,tower_http=debug".into()))
    .init();
```

Attribute `#[tracing::instrument]` bọc hàm trong một span và ghi lại các tham số. Sự tiện lợi này có thể cắn ngược:

```bughunt
{"question":"Đoạn này biên dịch được và đăng nhập chạy tốt. Dòng nào gây vấn đề nghiêm trọng trong log?","code":"#[tracing::instrument(skip(state))]\npub async fn login(\n    State(state): State<AppState>,\n    Json(body): Json<Credentials>,\n) -> Result<Json<AuthResponse>, ApiError> {\n    tracing::info!(\"login attempt\");\n    // ...\n}","bugs":[1],"explanation":"instrument ghi mọi tham số không bị skip, bằng Debug. body là Credentials có derive Debug, nên mật khẩu dạng thô rơi vào log.","fix":"#[tracing::instrument(skip_all)], rồi chỉ thêm các field an toàn."}
```

> **Lỗi hay gặp:** log nguyên struct của request "để debug". Không bao giờ log mật khẩu, token hay secret.

---

## 6. Log request và các mức

Một dòng trong `app` ghi log lưu lượng HTTP:

```rust
.layer(TraceLayer::new_for_http())
```

Nó mở một span cho mỗi request gồm method và URI, rồi ghi status và độ trễ khi response sẵn sàng. Đây là message mức `debug` thuộc target `tower_http`, vì thế bộ lọc mặc định là `info,tower_http=debug`.

`RUST_LOG` đổi việc này mà không cần biên dịch lại:

```bash
RUST_LOG=warn cargo run -p server
RUST_LOG=info,tower_http=debug,sqlx=debug cargo run -p server
```

Với `RUST_LOG=info` các span của request biến mất, nên dòng `internal error` mất luôn method và path đã gây ra nó. Hãy nhớ điều này khi giảm log trên production.

`ApiError` ghi chi tiết của lỗi 500 bằng `tracing::error!("{err:#}")`; dấu `#` in cả chuỗi nguyên nhân. Query string là một phần của URI và được log, thêm một lý do để không đặt token trên URL.

Trong container, hãy ghi ra standard output và để nền tảng thu gom. Nếu cần log cho máy đọc, `tracing-subscriber` có đầu ra JSON sau feature `json`.

---

## 7. Graceful shutdown

Mỗi lần deploy là dừng process cũ. Nếu nó chết ngay, các request đang xử lý sẽ lỗi. Sample đưa cho Axum một future chỉ hoàn thành khi có tín hiệu dừng:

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

Cả hai nhánh đều là future, và `select!` kết thúc ngay khi một trong hai xong. `ctrl_c` là phím bạn bấm trong terminal. `terminate` nghe `SIGTERM`, tín hiệu mà `docker stop` và hầu hết nền tảng gửi; nó chỉ có trên Unix, nên trên Windows sample dùng một future không bao giờ hoàn thành.

```flow
{"title":"Chuyện xảy ra khi docker stop","actors":["Docker","Server","Client"],"steps":[{"from":2,"to":1,"label":"Request đang xử lý","note":"Một client đang chờ response."},{"from":0,"to":1,"label":"SIGTERM","note":"Future shutdown hoàn thành."},{"from":1,"to":1,"label":"Ngừng nhận mới","note":"Không nhận thêm kết nối."},{"from":1,"to":2,"label":"Xử lý xong, trả lời","note":"Request đang dở hoàn tất bình thường."},{"from":1,"to":0,"label":"Process thoát","note":"Nếu lâu hơn thời gian ân hạn (mặc định 10 giây), Docker giết nó."}]}
```

Bản thân Axum không giới hạn thời gian chờ, nên một request quá dài sẽ bị cắt bởi lệnh kill của nền tảng.

---

## 8. Cấu hình từ biến môi trường

Cùng một binary phải chạy được trên laptop và trên server. Phần khác nhau đến từ biến môi trường:

| Biến | Mặc định | Ý nghĩa |
|---|---|---|
| `JWT_SECRET` | không có, **bắt buộc** | Khoá ký token |
| `DATABASE_URL` | `sqlite://taskboard.db` | Vị trí database |
| `HOST` | `127.0.0.1` | Địa chỉ IP để lắng nghe |
| `PORT` | `3000` | Port |
| `STATIC_DIR` | chưa đặt | Thư mục chứa bản build web |
| `RUST_LOG` | `info,tower_http=debug` | Bộ lọc log |

```rust
let secret = env::var("JWT_SECRET").map_err(|_| anyhow::anyhow!("JWT_SECRET is not set"))?;
let port: u16 = env::var("PORT").ok().and_then(|p| p.parse().ok()).unwrap_or(3000);
```

Dòng đầu **fail fast**. Dòng sau thì dễ dãi: `PORT=80a` lặng lẽ thành 3000, có thể khiến bạn mất cả giờ đi tìm. Báo lỗi khi có giá trị nhưng sai là cách chặt chẽ hơn.

`127.0.0.1` chỉ nhận kết nối từ chính máy đó. Trong container bạn cần `0.0.0.0`, và Dockerfile đã đặt sẵn. Server không tự đọc file `.env`.

Hãy thử các thiết lập này bằng cách khởi động server với chúng: thiếu secret thì server phải dừng kèm thông báo rõ ràng, còn đổi `PORT` thì dòng `listening on` phải hiện port mới. Lỗi cấu hình rẻ nhất khi phát hiện ngay lúc khởi động, trước khi có người dùng nào gửi request.

Còn một endpoint nữa: `/api/health` trả `ok` chừng nào process còn phục vụ request. Nó không kiểm tra database.

---

## 9. Ý chính

- Dựng router trong thư viện; `main` chỉ nối dây và phục vụ.
- `oneshot` test route không cần mạng; clone router để gửi nhiều request.
- Mỗi test một database in-memory mới giữ các test độc lập.
- `tracing` cho mức, field và span; `RUST_LOG` lọc mà không cần build lại.
- `instrument` ghi lại tham số, nên hãy skip mọi thứ nhạy cảm.
- Xử lý `SIGTERM` để deploy không làm rơi request.
- Đọc cấu hình từ môi trường và báo lỗi sớm khi nó sai.
