# Xây front end với Leptos

## 1. Front end phải làm những gì

Front end của Taskboard nhỏ, nhưng có gần đủ mọi thứ một web client thật cần: đăng nhập, nhớ phiên, tải danh sách, tạo, sửa, xoá mục, và báo cho người dùng khi có sự cố.

Mã nằm trong ba file của crate `web`:

| File | Trách nhiệm |
|---|---|
| `web/src/api.rs` | Mọi lời gọi HTTP, và đổi lỗi thành thông báo |
| `web/src/main.rs` | Component, signal và trình xử lý sự kiện |
| `web/src/desktop.rs` | Đoạn mã duy nhất biết về vỏ desktop |

Cách chia này đáng học theo. Component chỉ hỏi "danh sách công việc" và nhận về một `Result`. Chúng không biết gì về header, mã trạng thái hay URL. API đổi thì bạn sửa một module.

Kiểu request và response không hề được định nghĩa ở đây. `Task`, `NewTask`, `UpdateTask`, `Credentials`, `AuthResponse` và `ErrorBody` đến từ crate `shared`, đúng những định nghĩa mà handler Axum dùng. Đổi tên một field thì cả hai phía không biên dịch được cho tới khi khớp nhau, thay vì âm thầm hỏng trên production.

## 2. Một module cho HTTP

Crate web dùng `gloo-net`, lớp bọc Rust mỏng quanh `fetch` của trình duyệt. `api.rs` bắt đầu bằng địa chỉ gốc:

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

`option_env!` đọc biến môi trường lúc mã được **biên dịch**, không phải lúc chạy. Trình duyệt không có biến môi trường, nên đây là cách thường dùng để nhúng sẵn cấu hình. Ở bản web giá trị này rỗng, request đi tới các đường dẫn như `/api/tasks` trên cùng origin.

Khi đó việc tạo công việc đọc như một công thức ngắn:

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

`.json(...)` serialise phần body bằng serde và đặt content type. Bước này có thể lỗi, nên có dấu `?` trước khi `send`.

## 3. Đọc response và lỗi

Giống `fetch` trong JavaScript, `send` chỉ trả lỗi khi không có response nào, ví dụ server đang tắt. `401` hay `500` vẫn là một lần trao đổi thành công với trạng thái xấu, nên bạn phải tự kiểm tra:

```rust
async fn read<T: DeserializeOwned>(response: Response) -> Result<T, String> {
    if response.ok() {
        return response.json().await.map_err(|e| e.to_string());
    }

    Err(failure(response).await)
}
```

`ok()` đúng với mã từ 200 đến 299. `read` generic theo `T`, nên cùng một hàm trả được `Task`, `Vec<Task>` hay `AuthResponse`; trình biên dịch chọn kiểu theo chữ ký của hàm gọi.

Khi thất bại, `failure` thử parse `ErrorBody` của server và hiện chuỗi `error`. Nếu body không phải JSON đó, ví dụ một trang HTML từ proxy, nó dùng câu "request failed" kèm mã trạng thái.

Xoá thì không có body để parse, vì server trả `204 No Content`. Việc kiểm tra trạng thái vẫn bắt buộc.

```bughunt
{"question": "Người dùng báo công việc biến mất khỏi màn hình rồi hiện lại sau khi tải lại trang. Dòng nào gây ra?","code": "async fn remove(jwt: &str, id: i64) -> Result<(), String> {\n    let path = url(&format!(\"/api/tasks/{id}\"));\n\n    auth(Request::delete(&path), jwt)\n        .send()\n        .await\n        .map_err(|e| e.to_string())?;\n\n    Ok(())\n}","bugs": [9],"explanation": "send chỉ lỗi khi không có response. 401 hay 404 vẫn đi tới dòng 9 và được báo là thành công, nên hàm gọi xoá dòng dù server vẫn giữ.","fix": "if response.ok() { return Ok(()); }\nErr(failure(response).await)"}
```

## 4. Async trong trình duyệt: spawn_local

Các hàm API là `async`, nhưng trình xử lý sự kiện và thân component thì không. Ở server, `tokio` chạy future. Trong trình duyệt không có runtime tokio; bạn giao future cho event loop của JavaScript bằng `spawn_local`:

```rust
spawn_local(async move {
    match api::list(&token.get_value()).await {
        Ok(list) => tasks.set(list),
        Err(error) => message.set(Some(error)),
    }
});
```

Chữ "local" có ý nghĩa. Front end Wasm chạy trên một thread, nên future không cần `Send`. Lời gọi trả về ngay; phần thân chạy tiếp sau, khi response tới. Kết quả chỉ quay lại giao diện qua signal.

Khối `async move` lấy quyền sở hữu những gì nó dùng. Signal là `Copy` nên không tốn gì. Token là `String`, không `Copy`, lại được nhiều closure cần tới. Vì vậy `Board` bọc nó một lần:

```rust
let token = StoredValue::new(token);
```

`StoredValue` cho một handle `Copy` giống signal, nhưng không reactive: đọc nó không đăng ký gì cả. Điều đó hợp với giá trị không đổi trong suốt thời gian bảng đang hiện. `get_value` trả về bản clone.

## 5. Danh sách với For và key

Bạn có thể dựng danh sách bằng `tasks.get().into_iter().map(...)`, nhưng như vậy mọi dòng bị tạo lại sau mỗi thay đổi. Component `For` giữ lại các dòng và chỉ thêm, xoá, chuyển chỗ khi cần:

```rust
<For
    each=move || tasks.get()
    key=|task| (task.id, task.done)
    children=move |task| view! { <li>{task.title}</li> }
/>
```

`key` định danh một dòng, như `key` trong React. Có một khác biệt quan trọng: trong Leptos, `children` chỉ chạy **khi một key xuất hiện lần đầu**.

```predict
{"question": "Danh sách dùng key chỉ là id. Công việc đầu tiên đổi từ done: false sang done: true. Dòng đó ra sao?","code": "<For\n    each=move || tasks.get()\n    key=|task| task.id\n    children=move |task| view! {\n        <li class:done=task.done>{task.title}</li>\n    }\n/>","options": ["Dòng giữ nguyên hình dạng cũ","Dòng được thêm class done","Cả danh sách được dựng lại","Chương trình panic"],"answer": 0,"explanation": "Key không đổi nên For giữ dòng cũ và không gọi children nữa. Dòng đã giữ giá trị false cố định, bên trong không có gì reactive."}
```

Vì vậy mã mẫu đặt key là `(task.id, task.done)`. Đổi trạng thái công việc làm key đổi, nên dòng được thay bằng dòng mới hiển thị trạng thái mới. Đơn giản và đủ dùng cho ứng dụng này.

Cách này cũng có giới hạn. Giao diện hiện chưa sửa được tiêu đề, nhưng nếu sửa được, tiêu đề mới với cùng id và `done` sẽ không hiện ra. Bạn phải thêm tiêu đề vào key, hoặc cho mỗi dòng signal riêng.

## 6. Form và luật kiểm tra dùng chung

Form thêm mới gắn ô nhập với một signal và xử lý `submit`:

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

`validate_title` cắt khoảng trắng và từ chối tiêu đề rỗng hoặc quá dài. Client gọi nó để phản hồi tức thì; server gọi lại vì ai cũng gửi request được mà không cần front end của bạn. Kiểm tra ở client là để tiện, kiểm tra ở server là để an toàn. Dùng chung một hàm thì hai luật không thể lệch nhau.

Ô nhập chỉ được xoá sau khi thành công, nên request lỗi không làm mất chữ người dùng đã gõ. Công việc mới được chèn vào vị trí 0, khớp thứ tự mới nhất trước của server.

> **Lỗi hay gặp:** tin vào kiểm tra ở client rồi bỏ kiểm tra ở server. Một lệnh `curl` là bỏ qua toàn bộ front end.

## 7. Trạng thái đang tải và lỗi

Mỗi request có ba trạng thái cần hiển thị: đang chờ, thành công, thất bại. Mã mẫu xử lý thất bại bằng một signal `message`, hiện trong `<p class="error">`.

Nó **không** có trạng thái đang tải, nên danh sách rỗng và danh sách chưa về trông giống nhau. Bạn có thể thêm chỉ với một signal:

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

Hãy đặt `loading` thành false sau cả hai nhánh, nếu không request lỗi sẽ quay mãi. Leptos còn có `LocalResource` và `<Suspense>` cho dữ liệu phụ thuộc vào signal.

Lúc cập nhật, lỗi cũng cần được xử lý cẩn thận như vậy.

```scenario
{"situation": "Đánh dấu checkbox gửi một request và request đó lỗi. Ở mã mẫu, ô vẫn được đánh dấu dù server không đổi. Bạn làm gì?","choices": [{"label": "Khi lỗi, trả checkbox về cũ và hiện thông báo","outcome": "Màn hình khớp lại với server và người dùng hiểu lý do.","tradeoff": "Thêm một ít mã: handler phải giữ phần tử phát sự kiện hoặc ép dòng render lại.","verdict": "best"},{"label": "Tải lại cả danh sách sau mỗi lần lỗi","outcome": "Dữ liệu được lấy lại từ server.","tradeoff": "Key không đổi thì dòng được giữ nguyên, ô có thể vẫn sai, và request thêm cũng có thể lỗi.","verdict": "bad"},{"label": "Để nguyên, có dòng báo lỗi là đủ","outcome": "Không phải viết gì thêm.","tradeoff": "Màn hình lệch với server cho tới khi tải lại trang.","verdict": "ok"}]}
```

## 8. Cập nhật, xoá và phiên đăng nhập

Mỗi dòng có hai handler nhỏ. `toggle` gọi `api::set_done` với `!done` rồi thay mục trong vector bằng kết quả server trả về. `delete` gọi `api::remove` rồi giữ lại mọi mục khác bằng `retain`:

```rust
Ok(()) => tasks.update(|list| list.retain(|t| t.id != id)),
```

Cả hai chỉ đổi màn hình sau khi server đồng ý. Cách ngược lại, **optimistic update** (cập nhật lạc quan), đổi màn hình trước rồi hoàn tác nếu lỗi. Cảm giác nhanh hơn và tốn công hơn.

Phiên đăng nhập là signal `token` trong `App`, khởi tạo từ `localStorage` qua `gloo-storage`, nên tải lại trang vẫn còn đăng nhập. Đăng xuất xoá khoá đã lưu và đặt signal về `None`, form đăng nhập hiện lại:

```rust
let log_out = move |_| {
    LocalStorage::delete(TOKEN_KEY);
    session.set(None);
};
```

Script trên trang đọc được `localStorage`, nên một lỗi cross-site scripting sẽ làm lộ token. Bài bảo mật bàn về cookie như một lựa chọn khác. Còn một lỗ hổng nữa: khi token hết hạn, ứng dụng hiện lỗi của server nhưng vẫn ở màn hình bảng. Tự đăng xuất khi gặp `401` là một bài tập hay.

## 9. Proxy khi phát triển

Lúc phát triển có hai tiến trình: API ở cổng 3000 và Trunk ở cổng 8080. `web/Trunk.toml` nối chúng lại:

```toml
[serve]
port = 8080

# In development the API runs on :3000; the proxy keeps the browser on one origin.
[[proxy]]
backend = "http://127.0.0.1:3000/api"
```

```flow
{"title": "Một request đăng nhập khi phát triển","actors": ["Trình duyệt","Trunk :8080","Axum :3000"],"steps": [{"from": 0,"to": 1,"label": "GET /","note": "Trunk phục vụ trang, mã JavaScript kết nối và file Wasm."},{"from": 0,"to": 1,"label": "POST /api/auth/login","note": "Đường dẫn tương đối, nên trình duyệt gửi tới cổng 8080."},{"from": 1,"to": 2,"label": "chuyển /api/...","note": "Các đường dẫn dưới /api được chuyển cho backend."},{"from": 2,"to": 2,"label": "kiểm mật khẩu","note": "Handler xác minh hash và ký token."},{"from": 2,"to": 1,"label": "200 + AuthResponse"},{"from": 1,"to": 0,"label": "200 + AuthResponse","note": "Với trình duyệt, mọi thứ đến từ một origin."}]}
```

Vì trình duyệt chỉ nói chuyện với một origin, không cần preflight CORS, và production cũng hoạt động như vậy: ở đó Axum phục vụ cả file đã build lẫn API trên một cổng. Bản desktop thì khác, vì trang của nó có origin riêng. Nó đặt `API_BASE` và dựa vào danh sách CORS của server.

Chạy trong hai terminal:

```bash
JWT_SECRET=dev-secret cargo run -p server
cd web && trunk serve
```

## 10. Ý chính

- Gom toàn bộ mã HTTP vào một module trả `Result` cho component.
- `send` chỉ lỗi khi mạng có vấn đề; tự kiểm tra `response.ok()`.
- Dùng `spawn_local` để chạy future trong trình duyệt và báo kết quả qua signal.
- `For` dùng lại dòng theo key, nên key phải đổi khi dòng cần vẽ lại.
- Kiểm tra ở client cho nhanh và ở server cho an toàn, bằng một hàm dùng chung.
- Hiển thị cả đang tải và thất bại, không chỉ thành công.
- Proxy của Trunk cho môi trường phát triển một origin duy nhất giống production.
