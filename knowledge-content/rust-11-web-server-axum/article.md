# Xây Web Server với Axum

Giờ là lúc các mảnh ghép lại với nhau. **Axum** là web framework do nhóm tokio phát triển. Nó không có annotation thần bí: route là một lời gọi hàm, handler là một `async fn`, và kiểu của các tham số nói lên nó cần gì từ request. Bài này dùng server trong `samples/rust-taskboard/` và kết thúc khi bạn chạy được nó.

## 1. HTTP trong hai phút

Client gửi một **request** và server trả một **response**. Request có method, path, header và đôi khi có body. Response có status code, header và body.

| Method | Ý nghĩa trong taskboard | Status thành công thường gặp |
|---|---|---|
| `GET` | đọc danh sách task | `200 OK` |
| `POST` | tạo task, đăng ký, đăng nhập | `201 Created` hoặc `200 OK` |
| `PATCH` | sửa một phần của task | `200 OK` |
| `DELETE` | xóa task | `204 No Content` |

Status code chia theo nhóm. `2xx` là thành công, `4xx` là request có vấn đề, `5xx` là server lỗi. HTTP không nhớ gì giữa các request, nên client phải chứng minh mình là ai mỗi lần, ở đây bằng header `Authorization`.

## 2. Crate server và server đầu tiên

Với dự án mới, hai dependency là đủ để có server:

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

Nếu bạn quen Express, `Router` đóng vai `app`, còn `axum::serve` là `app.listen`. Nếu từ Python sang, nó gần với FastAPI, nơi chữ ký hàm cũng mô tả dữ liệu đầu vào.

Taskboard đặt server trong hai file. `lib.rs` dựng router, `main.rs` khởi động nó. Nhờ tách như vậy, test gọi được router mà không cần mở port.

## 3. Router

Hàm `app` của ứng dụng mẫu liệt kê toàn bộ API ở một chỗ:

```rust
let router = Router::new()
    .route("/api/health", get(|| async { "ok" }))
    .route("/api/auth/register", post(auth::register))
    .route("/api/auth/login", post(auth::login))
    .route("/api/tasks", get(tasks::list).post(tasks::create))
    .route("/api/tasks/{id}", patch(tasks::update).delete(tasks::remove))
```

```predict
{"question":"Với các route này và không có file tĩnh, GET /api/auth/login trả về gì?","options":["404 Not Found, vì không có route GET","405 Method Not Allowed","200 OK với body rỗng","401 Unauthorized, vì không có token"],"answer":1,"explanation":"Path khớp một route nhưng method không khớp, nên Axum trả 405. Path không tồn tại mới cho 404."}
```

Một path phục vụ được nhiều method, nối tiếp nhau như `get(...).post(...)`. Path khớp mà sai method cho `405`, path không khớp gì cho `404`.

`{id}` là path parameter. Đây là cú pháp của Axum 0.8. Tutorial cũ viết `/:id`, và dùng dạng đó ở 0.8 làm chương trình panic khi dựng router.

> **Lỗi hay gặp:** chép code từ tutorial của phiên bản Axum cũ. Hãy kiểm tra phiên bản trước; cú pháp path và trait extractor đã đổi ở 0.8.

## 4. Handler và response

**Handler** là một `async fn` có giá trị trả về đổi được thành response. Khả năng đó là trait `IntoResponse`, và nhiều kiểu đã có sẵn.

| Kiểu trả về | Response |
|---|---|
| `&'static str`, `String` | `200` với văn bản thuần |
| `StatusCode` | status đó, body rỗng |
| `Json<T>` | `200` với body JSON |
| `(StatusCode, Json<T>)` | status bạn chọn kèm JSON |
| `Result<T, E>` | theo vế được trả về |

Handler xóa trả `Result<StatusCode, ApiError>`: `204` khi xóa được một dòng, ngược lại là lỗi. Handler tạo trả một cặp để báo `201`:

```rust
Ok((StatusCode::CREATED, Json(to_task(row))))
```

`ApiError` tự hiện thực `IntoResponse`, nhờ đó handler dùng `?` thoải mái. Bài sau sẽ xem kỹ nó.

## 5. Extractor

**Extractor** là kiểu lấy một thứ ra khỏi request. Bạn khai báo nó làm tham số, và Axum điền vào trước khi code của bạn chạy.

| Extractor | Lấy gì | Khi thất bại |
|---|---|---|
| `Path<i64>` | path parameter | `400` |
| `Query<T>` | query string | `400` |
| `Json<T>` | body JSON | `400`, `415` hoặc `422` |
| `State<AppState>` | dữ liệu dùng chung của app | kiểm tra lúc biên dịch |
| `AuthUser` | token (kiểu của ta) | `401` |

`Query` không được taskboard dùng, nhưng nó trông như sau:

```rust
#[derive(serde::Deserialize)]
struct Search {
    q: Option<String>,
}

async fn search(Query(params): Query<Search>) -> String {
    params.q.unwrap_or_default()
}
```

Với `Json`, status cho biết sai ở đâu: `415` khi header `Content-Type` thiếu hoặc không phải JSON, `400` khi cú pháp hỏng, `422` khi JSON hợp lệ nhưng sai cấu trúc.

Body của request chỉ đọc được một lần. Vì vậy extractor tiêu thụ body, như `Json`, phải là tham số **cuối cùng**.

```bughunt
{"question":"Gắn handler này vào router thì không biên dịch được. Dòng nào gây lỗi?","code":"use axum::{\n    extract::{Path, State},\n    Json,\n};\n\nasync fn rename(\n    State(state): State<AppState>,\n    Json(body): Json<UpdateTask>,\n    Path(id): Path<i64>,\n) -> String {\n    format!(\"{id}: {:?}\", body.title)\n}","bugs":[8],"explanation":"Json tiêu thụ body của request nên chỉ được là tham số cuối. Ở đây Path đứng sau nó.","fix":"Đổi chỗ hai dòng: `Path(id)` trước, `Json(body)` ở cuối."}
```

Tham số được trích xuất từ trái sang phải, lỗi đầu tiên sẽ kết thúc request. Trong `update`, `AuthUser` đứng trước `Path` và `Json`, nên người gọi ẩn danh nhận `401` mà server còn chưa xem tới body.

> **Lỗi hay gặp:** loay hoay với thông báo dài "the trait `Handler` is not implemented". Hãy kiểm tra thứ tự tham số, rồi future có `Send` không. Bật feature `macros` và thêm `#[axum::debug_handler]` cho thông báo rõ hơn nhiều.

## 6. State dùng chung

Handler cần pool database và JWT secret. Ứng dụng mẫu đặt cả hai trong một struct:

```rust
#[derive(Clone)]
pub struct AppState {
    pub db: SqlitePool,
    pub jwt_secret: Arc<str>,
}
```

`.with_state(state)` trao nó cho router, và handler nào cũng xin được bằng `State(state): State<AppState>`. State được clone cho mỗi request, nên các field phải rẻ khi clone. Pool và `Arc` đều vậy.

Quên `with_state` là lỗi biên dịch, không phải sự cố lúc chạy. Ở Express, bạn có thể gắn kết nối vào `app.locals` và chỉ phát hiện lỗi gõ sai khi request tới.

## 7. Layer và file tĩnh

**Layer** (middleware) bọc quanh các route, nhìn thấy request và response. Ứng dụng mẫu dùng hai layer từ `tower-http` 0.6.

`CorsLayer` liệt kê những origin khác được trình duyệt cho gọi API: ứng dụng desktop và dev server của front end. `TraceLayer` ghi log mỗi request.

Thứ tự có ý nghĩa. Layer thêm sau bọc ngoài layer thêm trước, và `.layer` chỉ tác động lên các route đã đăng ký **trước** nó.

```flow
{"title":"Một request POST /api/tasks","actors":["Browser","Trace","CORS","Handler"],"steps":[{"from":0,"to":1,"label":"POST /api/tasks","note":"TraceLayer được thêm cuối nên nằm ngoài cùng và thấy request trước."},{"from":1,"to":2,"label":"chuyển tiếp","note":"CorsLayer kiểm tra origin và tự trả lời request preflight."},{"from":2,"to":3,"label":"định tuyến, trích xuất","note":"Router chọn tasks::create và chạy các extractor."},{"from":3,"to":3,"label":"kiểm tra và lưu","note":"Handler lưu task vào database."},{"from":3,"to":2,"label":"201 + JSON Task","note":"Response đi ngược qua các layer."},{"from":2,"to":0,"label":"thêm header CORS","note":"Với origin được phép, trình duyệt giờ đọc được câu trả lời; Trace ghi lại trên đường về."}]}
```

Khi `STATIC_DIR` được đặt, server còn phát luôn front end đã build:

```rust
let index = ServeFile::new(format!("{dir}/index.html"));

router.fallback_service(ServeDir::new(dir).fallback(index))
```

Request không khớp route nào sẽ được tìm như một file. Nếu không có file đó, `index.html` được trả về để front end tự quyết định hiển thị gì. Fallback được thêm sau các layer, nên file tĩnh không được layer bọc.

## 8. Khởi động server

`main.rs` đọc cấu hình từ biến môi trường.

| Biến | Mặc định | Mục đích |
|---|---|---|
| `JWT_SECRET` | không có, bắt buộc | ký token đăng nhập |
| `DATABASE_URL` | `sqlite://taskboard.db` | nơi lưu dữ liệu |
| `HOST` | `127.0.0.1` | interface mạng nào |
| `PORT` | `3000` | port nào |
| `STATIC_DIR` | không đặt | thư mục front end đã build |
| `RUST_LOG` | `info,tower_http=debug` | mức độ ghi log |

Secret cố ý không có giá trị mặc định. Server khởi động với secret đoán được còn tệ hơn server từ chối khởi động.

Host mặc định `127.0.0.1` chỉ nhận kết nối từ chính máy bạn. Trong container bạn đặt `HOST=0.0.0.0`, nếu không bên ngoài không gọi vào được. Sau khi bind, `axum::serve` chạy cho tới khi có tín hiệu tắt như ở bài trước.

## 9. Chạy ứng dụng mẫu

Từ thư mục `samples/rust-taskboard/`:

```bash
JWT_SECRET=dev-secret cargo run -p server
```

Trên PowerShell, đặt biến trước bằng `$env:JWT_SECRET = "dev-secret"`. README của ứng dụng mẫu ghi rằng code chưa được biên dịch, nên hãy đọc kỹ mọi lỗi build. Sau đó, ở terminal thứ hai (Git Bash trên Windows):

```bash
curl -i http://127.0.0.1:3000/api/health
curl -i http://127.0.0.1:3000/api/tasks   # 401, no token

curl -X POST http://127.0.0.1:3000/api/auth/register \
  -H "Content-Type: application/json" \
  -d '{"email":"an@example.com","password":"correct-horse"}'
```

Câu trả lời chứa một `token`. Gán nó vào biến rồi tạo task:

```bash
TOKEN="paste-the-token-here"

curl -X POST http://127.0.0.1:3000/api/tasks \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"title":"learn axum"}'
```

Hãy nhìn terminal của server: `TraceLayer` ghi method, path, status và thời gian của từng request. Thử tiêu đề rỗng và path sai, rồi kiểm tra status code có đúng như bạn đoán không.

## 10. Tóm tắt

- Router ánh xạ method và path tới handler. Axum 0.8 viết tham số là `{id}`.
- Handler trả về bất cứ thứ gì hiện thực `IntoResponse`.
- Extractor là tham số có kiểu. Cái đọc body đứng cuối.
- `State` mang dữ liệu dùng chung và phải rẻ khi clone.
- Layer bọc quanh route; file tĩnh được phục vụ bằng fallback.
- Cấu hình đến từ môi trường, và secret là bắt buộc.

Bài sau bạn sẽ thiết kế chính REST API: JSON, kiểm tra dữ liệu và lỗi.
