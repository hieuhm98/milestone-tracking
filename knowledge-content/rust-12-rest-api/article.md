# Xây REST API: JSON, CRUD, lỗi và CORS

## 1. Từ router tới REST API

Ở bài trước bạn đã chạy được một router Axum. Một API thật cần nhiều hơn một lời chào: JSON vào và ra, một bộ thao tác rõ ràng, status code trung thực và một hình dạng lỗi đoán trước được. Bài này đi qua cách `samples/rust-taskboard/` làm những việc đó.

Toàn bộ bề mặt API được khai báo trong `server/src/lib.rs`:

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

REST là một quy ước: URL đặt tên **tài nguyên** (tasks), method HTTP đặt tên **hành động**.

| Method và path | Handler | Thành công | Body gửi lên |
|---|---|---|---|
| `GET /api/tasks` | `tasks::list` | 200 | không |
| `POST /api/tasks` | `tasks::create` | 201 | `NewTask` |
| `PATCH /api/tasks/{id}` | `tasks::update` | 200 | `UpdateTask` |
| `DELETE /api/tasks/{id}` | `tasks::remove` | 204 | không |

Chú ý cú pháp `{id}`. Axum 0.8 dùng ngoặc nhọn; dạng `/:id` cũ (và của Express) khiến router panic ngay khi khởi động.

---

## 2. serde: JSON có kiểu

Trong JavaScript bạn gọi `JSON.parse` và nhận về "cái gì đó", rồi hy vọng nó có chuỗi `title`. Trong Rust, **serde** biến JSON thành đúng struct bạn khai báo, hoặc báo lỗi. Bạn bật nó bằng hai derive:

```rust
use serde::{Deserialize, Serialize};

#[derive(Debug, Serialize, Deserialize)]
pub struct NewTask {
    pub title: String,
}
```

`Deserialize` đọc JSON vào struct, `Serialize` ghi struct ra JSON. Crate `serde` chỉ định nghĩa các trait; crate `serde_json` lo phần định dạng JSON. Trong `Cargo.toml` của workspace, feature `derive` được bật một lần và mọi crate dùng lại.

```predict
{"question":"Client gửi body JSON này tới endpoint đang chờ NewTask. Chuyện gì xảy ra?","code":"{\"title\": \"buy milk\", \"done\": true}","options":["Được chấp nhận: đọc title, bỏ qua done","Bị từ chối vì done không phải field của NewTask","Task mới được lưu ở trạng thái đã xong","Panic khi đọc tới field lạ"],"answer":0,"explanation":"Mặc định serde bỏ qua field nó không biết. NewTask chỉ có title nên done không bao giờ tới code của bạn. Thêm #[serde(deny_unknown_fields)] nếu muốn từ chối body như vậy."}
```

Các mặc định nên thuộc lòng:

- **Field lạ** bị bỏ qua trong im lặng.
- **Thiếu** field kiểu `String`, `bool` hay `i64` là lỗi.
- Thiếu field kiểu `Option<T>` thì thành `None`.
- **Sai kiểu** (`"title": 5`) là lỗi. Không có chuyện tự ép kiểu.

---

## 3. Crate shared: một hợp đồng cho cả hai phía

Sample đặt mọi kiểu đi qua mạng vào `shared/src/lib.rs`. Server, web app và desktop app đều phụ thuộc vào nó.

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

Nếu bạn đổi tên `done` thành `completed`, mọi chỗ còn viết `done` sẽ không biên dịch được, kể cả front end. Với front end JavaScript và backend tách rời, bạn chỉ phát hiện lệch hợp đồng lúc chạy, hoặc phải sinh kiểu từ file OpenAPI để phòng.

Bảo đảm này có giới hạn: nó chỉ áp dụng cho code **được biên dịch cùng nhau**. Bản desktop người dùng cài tháng trước vẫn nói hợp đồng cũ. Khi client cập nhật theo lịch riêng của họ, chỉ nên thêm field tùy chọn và gỡ bỏ thật chậm.

---

## 4. Đọc: handler danh sách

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

Hãy đọc chữ ký trước, vì nó mô tả endpoint:

- `State` đưa cho bạn connection pool của database.
- `AuthUser` nghĩa là "route này cần token hợp lệ". Bạn sẽ xây nó ở bài bảo mật.
- `Json<Vec<Task>>` là body khi thành công. `Json` serialise nó và đặt `Content-Type: application/json`.
- `Result<_, ApiError>` là đường đi khi thất bại.

Handler không ghi status code thành công: chỉ trả `Json` nghĩa là 200. Phần database nằm ở bài sau.

---

## 5. Tạo mới: kiểm tra rồi trả 201

```rust
pub async fn create(
    State(state): State<AppState>,
    AuthUser(user): AuthUser,
    Json(body): Json<NewTask>,
) -> Result<(StatusCode, Json<Task>), ApiError> {
    let title = validate_title(&body.title)?;
    let created_at = chrono::Utc::now().to_rfc3339();
    // ... INSERT ... RETURNING, xem bài sau
    Ok((StatusCode::CREATED, Json(to_task(row))))
}
```

Tuple `(StatusCode, Json<T>)` đặt cả status lẫn body. Server, không phải client, quyết định `id`, `user_id` và `created_at`.

serde chứng minh `title` là chuỗi, chứ không chứng minh chuỗi đó hợp lý. Đó là việc của **validation**, và nó nằm trong crate shared:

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

Hàm trả về giá trị đã làm sạch, nên người gọi không thể quên dùng bản đã trim. Front end chạy cùng hàm này để báo cho người dùng ngay, không cần gửi request, nhưng server vẫn phải chạy lại: ai cũng gọi được API của bạn bằng `curl`.

> **Lỗi hay gặp:** dùng `title.len()` để giới hạn số ký tự. `len()` đếm byte, nên `"é".len()` là 2. `chars().count()` đếm Unicode scalar value, và đó là cách sample dùng.

---

## 6. Sửa và xoá: thay đổi một phần và 404

`PATCH` chỉ đổi những gì bạn gửi. Vì vậy mọi field của `UpdateTask` đều là `Option`: `{"done": true}` giữ nguyên tiêu đề.

```rust
let title = body.title.as_deref().map(validate_title).transpose()?;
```

Một dòng này xử lý ba trường hợp. `as_deref` biến `Option<String>` thành `Option<&str>`. `map` kiểm tra tiêu đề nếu có, cho ra `Option<Result<...>>`. `transpose` lật nó thành `Result<Option<...>>`, để `?` thoát sớm khi tiêu đề sai còn `None` vẫn là `None`.

Câu update sau đó lọc theo id của task **và** chủ sở hữu, rồi biến "không có dòng nào" thành 404:

```rust
row.map(|r| Json(to_task(r))).ok_or(ApiError::NotFound)
```

Xoá không trả body:

```rust
if done.rows_affected() == 0 {
    return Err(ApiError::NotFound);
}

Ok(StatusCode::NO_CONTENT)
```

Task của người khác cũng cho 404, không phải 403. Trả 403 là xác nhận id đó tồn tại, tức là tiết lộ cho kẻ tấn công.

---

## 7. ApiError: một chỗ cho mọi thất bại

Nếu không tính trước, mỗi handler sẽ tự chế một kiểu trả lỗi. Sample liệt kê mọi thất bại trong một enum, ở `server/src/error.rs`:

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

`From<sqlx::Error>` và `From<TitleError>` cũng được cài đặt, nên `?` tự chuyển đổi các lỗi đó. Cài `IntoResponse` là chỉ cho Axum cách gửi nó đi:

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

Thêm một variant mà quên status thì `match` không còn biên dịch được. Giờ hãy tìm lỗi trong một biến thể của đoạn code này:

```bughunt
{"question":"Đồng nghiệp viết bản này. Một dòng có thể làm lộ chi tiết nội bộ cho client. Dòng nào?","code":"fn into_response(self) -> Response {\n    let (status, message) = match &self {\n        Self::NotFound => (404, self.to_string()),\n        Self::Internal(err) => {\n            tracing::error!(\"{err:#}\");\n            (500, format!(\"{err:#}\"))\n        }\n        _ => (400, self.to_string()),\n    };\n    build(status, message)\n}","bugs":[6],"explanation":"Dòng 6 gửi cả chuỗi lỗi cho client: câu SQL, tên bảng hay đường dẫn file. Hãy ghi chi tiết vào log, còn trả lời bằng một thông báo cố định.","fix":"(500, \"internal error\".to_string())"}
```

---

## 8. Request bị từ chối trước khi code của bạn chạy

Extractor có thể tự thất bại, và khi đó thân handler không hề chạy:

| Vấn đề | Status Axum trả |
|---|---|
| `Content-Type` không phải JSON | 415 |
| Body không phải JSON hợp lệ | 400 |
| JSON hợp lệ nhưng sai hình dạng (thiếu `title`) | 422 |
| `/api/tasks/abc` trong khi cần `i64` | 400 |
| Method không đăng ký cho path đó | 405 |

Các response này là văn bản thường, **không** phải `ErrorBody`. Web client vẫn xoay xở được: khi body không parse được, nó hiện `request failed (422)`. Nếu API công khai của bạn phải luôn trả cùng một dạng JSON, hãy viết extractor riêng bọc `Json` và chuyển rejection của nó thành `ApiError`.

Thứ tự trong chữ ký có ý nghĩa. Body chỉ đọc được một lần, nên `Json` phải là tham số **cuối cùng**. `State`, `Path` và `AuthUser` chỉ xem phần đầu request nên đứng trước. Một tác dụng phụ có lợi: request không có token bị từ chối trước khi body được parse.

---

## 9. CORS: trang web nào được gọi bạn

Trình duyệt không cho trang ở một **origin** (scheme, host và port) đọc response của origin khác, trừ khi server cho phép. Cơ chế cấp phép đó là CORS. Bản web do chính API phục vụ nên cùng origin. Bản desktop thì không:

```rust
let origins = ["tauri://localhost", "http://tauri.localhost", "http://127.0.0.1:8080"]
    .map(HeaderValue::from_static);
let cors = CorsLayer::new()
    .allow_origin(origins)
    .allow_methods([Method::GET, Method::POST, Method::PATCH, Method::DELETE])
    .allow_headers([header::AUTHORIZATION, header::CONTENT_TYPE]);
```

Vì request của ta mang `Authorization` hoặc JSON, trình duyệt hỏi xin phép trước bằng một request **preflight** `OPTIONS`:

```flow
{"title":"Một PATCH khác origin từ app desktop","actors":["Web view","CorsLayer","Handler"],"steps":[{"from":0,"to":1,"label":"OPTIONS /api/tasks/7","note":"Preflight nêu origin, method và các header muốn gửi."},{"from":1,"to":0,"label":"Allow headers","note":"CorsLayer tự trả lời. Handler và bước kiểm tra token không chạy."},{"from":0,"to":1,"label":"PATCH + Authorization","note":"Trình duyệt chỉ gửi request thật khi preflight cho phép."},{"from":1,"to":2,"label":"Chuyển tới update","note":"Lúc này extractor và handler chạy như bình thường."},{"from":2,"to":0,"label":"200 + Allow-Origin","note":"Response mang header allow-origin nên trang được đọc nó."}]}
```

> **Lỗi hay gặp:** coi CORS là kiểm soát truy cập. Chỉ trình duyệt mới thực thi nó. `curl`, script và server khác bỏ qua, nên vẫn phải xác thực.

---

## 10. Ý chính

- serde biến JSON thành kiểu đã khai báo; field lạ bị bỏ qua, thiếu field bắt buộc là lỗi.
- Crate `shared` giữ client và server khớp nhau ngay lúc biên dịch.
- Dùng 201 khi tạo, 204 khi xoá, 404 khi không có hoặc không phải của bạn, 409 khi trùng.
- Kiểu dữ liệu kiểm tra hình dạng; `validate_title` kiểm tra ý nghĩa, và server luôn chạy nó.
- Một enum `ApiError` cài `IntoResponse` giữ lỗi nhất quán và giấu chi tiết nội bộ.
- Extractor rejection có status riêng; `Json` đứng cuối.
- CORS quyết định origin trình duyệt nào được đọc API. Nó không phải xác thực.
