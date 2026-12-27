# Command, file và bảo mật trong Tauri

Cửa sổ desktop đã hiển thị được web app. Giờ nó cần làm điều mà một tab trình duyệt không làm được: ghi file. Tức là cho trang web nhờ mã native giúp, nên bài này nói về giới hạn cũng nhiều như về tính năng.

## 1. Ranh giới tin cậy

Trong ứng dụng Tauri, Rust core làm được mọi thứ người dùng làm được. Trang trong webview thì khác: hãy đối xử với nó như một client bất kỳ của API công khai.

Vì sao không tin chính front end của mình? Vì một trang có thể rơi vào cảnh chạy mã bạn không viết: tiêu đề task được render thành HTML thô, một dependency bị cài mã độc, một đường link đưa cửa sổ sang nơi khác. Khi đó kẻ tấn công có đúng những quyền mà trang đang có.

| Lớp | Giới hạn điều gì |
|---|---|
| Command | có những hành động native nào, và chúng nhận đầu vào gì |
| Capability | cửa sổ nào được dùng API core và plugin |
| Content Security Policy (CSP) | trang được nạp gì và kết nối tới đâu |

> **Ý then chốt:** thiết kế mỗi command như thể người lạ có thể gọi nó với tham số bất kỳ. Vào một ngày xấu, đúng là như vậy.

## 2. Viết một command

**Command** là hàm Rust mà trang gọi được theo tên. Đây là command duy nhất trong sample:

```rust
/// The front end may only send content; Rust decides where it is written.
#[tauri::command]
fn export_tasks(app: tauri::AppHandle, json: String) -> Result<String, String> {
    serde_json::from_str::<serde_json::Value>(&json).map_err(|e| format!("not JSON: {e}"))?;

    let dir = app.path().app_data_dir().map_err(|e| e.to_string())?;

    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;

    let path = dir.join("tasks.json");

    fs::write(&path, json).map_err(|e| e.to_string())?;

    Ok(path.display().to_string())
}
```

Chỉ khi đăng ký nó mới gọi được:

```rust
tauri::Builder::default()
    .invoke_handler(tauri::generate_handler![export_tasks])
```

Chỉ gọi `invoke_handler` một lần và liệt kê mọi command trong một `generate_handler!`; lần gọi thứ hai sẽ thay thế lần đầu.

Hãy nhìn xem chữ ký hàm cho phép gì. Không có tham số đường dẫn, không có tên file. Trang chỉ chọn nội dung, và nội dung còn bị kiểm tra phải là JSON. Tham số `app` không do trang gửi: Tauri tự tiêm vào, giống extractor trong Axum.

## 3. Gọi từ front end

Trong JavaScript bạn sẽ viết `await invoke('export_tasks', { json })`. Sample làm y vậy bằng Rust, trong `web/src/desktop.rs`:

```rust
pub async fn export(json: &str) -> Result<String, String> {
    let args = js_sys::Object::new();

    js_sys::Reflect::set(&args, &"json".into(), &json.into()).map_err(|_| "bad arguments".to_string())?;

    invoke("export_tasks", args.into())
        .await
        .map(|path| path.as_string().unwrap_or_default())
        .map_err(|e| e.as_string().unwrap_or_else(|| "export failed".into()))
}
```

```flow
{"title":"Một lần bấm nút Export","actors":["Trang Leptos","Tauri IPC","Rust command","Ổ đĩa"],"steps":[{"from":0,"to":0,"label":"serialise tasks","note":"serde_json biến danh sách thành chuỗi JSON dễ đọc."},{"from":0,"to":1,"label":"invoke export_tasks","note":"Tên command và một object có khoá json."},{"from":1,"to":2,"label":"deserialise args","note":"Thiếu hoặc sai kiểu tham số thì lời gọi bị từ chối trước khi mã của bạn chạy."},{"from":2,"to":3,"label":"write tasks.json","note":"Thư mục được tạo trước nếu chưa có."},{"from":2,"to":1,"label":"Ok(path)","note":"Giá trị trả về được serialise ngược thành JSON."},{"from":1,"to":0,"label":"promise resolves","note":"Bảng task hiện Saved to kèm đường dẫn."}]}
```

`invoke` trả về một promise JavaScript, nên binding Rust là `async fn`. Thuộc tính `catch` trên đó biến promise bị reject thành `Err` thay vì một exception làm hỏng mã WASM.

## 4. Tham số, kết quả và lỗi

Mọi thứ đi qua ranh giới đều được serialise bằng serde.

- Tham số được khớp **theo tên**. Mặc định trang dùng camelCase: tham số Rust `file_name` được gửi là `fileName`.
- Giá trị trả về có thể là bất kỳ kiểu nào implement `Serialize`, kể cả các struct trong `shared`.
- `Ok` làm promise resolve; `Err` làm nó reject. Kiểu lỗi cũng phải serialise được, nên sample dùng `String`. `std::io::Error` không serialise được, vì thế mới có các lời gọi `map_err`.

Với app lớn hơn, hãy định nghĩa enum lỗi bằng `thiserror` và implement `Serialize` cho nó, giống cách `ApiError` biến lỗi thành response trên server.

Command là `fn` thường chạy trên **main thread**, luồng vẽ cửa sổ. Ghi một file nhỏ thì ổn. Với việc chậm, hãy khai báo command là `async` và đưa lời gọi blocking vào `tauri::async_runtime::spawn_blocking`, cùng quy tắc như với tokio trên server.

```rust
#[tauri::command]
async fn count_lines(app: tauri::AppHandle) -> Result<usize, String> {
    let path = app.path().app_data_dir().map_err(|e| e.to_string())?.join("tasks.json");

    tauri::async_runtime::spawn_blocking(move || {
        fs::read_to_string(path).map(|text| text.lines().count()).map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| e.to_string())?
}
```

(Đoạn này chỉ để minh hoạ, không có trong sample.)

## 5. Giữ state

Sample không cần state, nhưng đa số app sớm muộn sẽ cần: pool database, cache, cài đặt người dùng. Nó giống `State` trong Axum. Đăng ký giá trị một lần, rồi xin nó trong command:

```rust
use std::sync::Mutex;

#[derive(Default)]
struct ExportCount(Mutex<u32>);

#[tauri::command]
fn count_export(counter: tauri::State<'_, ExportCount>) -> u32 {
    let mut total = counter.0.lock().unwrap();

    *total += 1;
    *total
}
```

Thêm `.manage(ExportCount::default())` vào builder và `count_export` vào `generate_handler!`. Cần `Mutex` vì nhiều lời gọi có thể chạm vào cùng giá trị; không cần `Arc`, Tauri đã chia sẻ sẵn. Command `async` mượn `State` thì phải trả về `Result`.

> **Lỗi hay gặp:** xin một kiểu `State` chưa từng được đưa vào `manage`. Mã vẫn biên dịch, rồi lời gọi lỗi lúc chạy.

## 6. File và thư mục của ứng dụng

Đừng bao giờ ghi cạnh chương trình: app đã cài thường nằm trong thư mục người dùng không ghi được. Hãy hỏi Tauri chỗ đúng.

| Hệ điều hành | `app_data_dir()` của Taskboard |
|---|---|
| Windows | `C:\Users\you\AppData\Roaming\dev.example.taskboard` |
| macOS | `/Users/you/Library/Application Support/dev.example.taskboard` |
| Linux | `/home/you/.local/share/dev.example.taskboard` |

Thư mục có thể chưa tồn tại, nên mới có `create_dir_all`. Phương thức này đến từ trait `Manager`, nên file cần `use tauri::Manager;`.

Hãy so sample với một phiên bản "linh hoạt hơn" đầy cám dỗ:

```bughunt
{"question":"Command này cho trang chọn tên file. Dòng nào biến nó thành lỗ hổng bảo mật?","code":"#[tauri::command]\nfn export(app: AppHandle, name: String, json: String)\n    -> Result<(), String> {\n    let dir = app.path().app_data_dir()\n        .map_err(|e| e.to_string())?;\n    fs::create_dir_all(&dir)\n        .map_err(|e| e.to_string())?;\n    let path = dir.join(name);\n\n    fs::write(path, json).map_err(|e| e.to_string())\n}","bugs":[8],"explanation":"`join` không giữ bạn ở trong `dir`. Tên có `../` sẽ trèo ra ngoài, còn đường dẫn tuyệt đối thay thế hẳn `dir`. Bất kỳ script nào trong trang đều có thể ghi đè mọi file mà người dùng ghi được.","fix":"Cố định tên file trong Rust như sample. Nếu người dùng phải chọn nơi lưu, hãy mở hộp thoại lưu file native từ Rust bằng plugin dialog."}
```

## 7. Capability

File **capability** quy định một cửa sổ có những quyền nào với API core và plugin của Tauri. File `capabilities/default.json` của sample:

```text
{
  "identifier": "default",
  "description": "What the main window may do",
  "windows": ["main"],
  "permissions": ["core:default"]
}
```

`"main"` là nhãn một cửa sổ nhận được khi cấu hình không đặt nhãn. `core:default` bao gồm các tính năng core cơ bản. Nếu bạn thêm plugin, ví dụ cho hộp thoại hay hệ thống file, lời gọi của nó từ trang bị từ chối cho tới khi bạn thêm permission vào đây. Hãy thêm permission hẹp nhất đủ dùng.

Có một điều bất ngờ: **command của chính bạn mặc định được phép** ở mọi cửa sổ. `export_tasks` không xuất hiện trong file mà vẫn chạy. Muốn đưa cả command của mình vào diện capability, hãy khai báo chúng trong `build.rs`:

```rust
fn main() {
    tauri_build::try_build(tauri_build::Attributes::new().app_manifest(
        tauri_build::AppManifest::new().commands(&["export_tasks"]),
    ))
    .expect("failed to run tauri-build");
}
```

Khi đó cửa sổ cần `"allow-export-tasks"` trong danh sách permission. Với một cửa sổ hiển thị trang của chính bạn, mặc định là hợp lý; với nhiều cửa sổ có mức tin cậy khác nhau, hãy siết lại.

## 8. Content Security Policy

CSP là danh sách luật mà webview áp lên trang. Sample đặt nó ở `app.security.csp`:

```text
default-src 'self';
script-src 'self' 'wasm-unsafe-eval';
style-src 'self' 'unsafe-inline';
connect-src 'self' ipc: http://ipc.localhost http://127.0.0.1:3000
```

(Trong file nó là một dòng.)

| Directive | Ý nghĩa |
|---|---|
| `default-src 'self'` | nếu không nói khác, chỉ nạp file của chính app |
| `'wasm-unsafe-eval'` | cho phép biên dịch WebAssembly; app Leptos cần |
| `style-src` | style được lấy từ đâu |
| `ipc:` và `http://ipc.localhost` | kênh mà `invoke` sử dụng |
| `http://127.0.0.1:3000` | server duy nhất trang được gọi |

Lúc biên dịch, Tauri thêm hash và nonce cho script và style đóng gói, nên đoạn script nạp nhỏ Trunk chèn vào `index.html` vẫn chạy. Trình duyệt bỏ qua `'unsafe-inline'` trong directive đã có hash hoặc nonce, nên đừng dựa vào nó.

Chính sách được áp cho file do chính Tauri phục vụ. Khi phát triển, trang đến từ Trunk, nên lỗi CSP có thể ẩn tới tận bản release.

## 9. API_BASE, CSP và CORS đi cùng nhau

Để app desktop gọi được API production, ba thiết lập phải khớp nhau.

| Thiết lập | Ở đâu | Ai thực thi |
|---|---|---|
| `API_BASE` | biến lúc biên dịch | mã của bạn ghép URL từ nó |
| `connect-src` | `tauri.conf.json` | webview, trước khi gửi |
| Origin trong CORS | `server/src/lib.rs` | webview, dựa vào phản hồi của server |

```predict
{"question":"Bạn build với API_BASE=https://api.example.com và giữ tauri.conf.json như sample. CORS trên server đã đúng. Đăng nhập thì sao?","options":["Chạy được, vì API_BASE ghi đè CSP","Webview chặn request trước khi nó được gửi","Server từ chối request với mã 403","Build lỗi vì hai giá trị khác nhau"],"answer":1,"explanation":"`connect-src` chỉ liệt kê API cục bộ. Webview từ chối kết nối đi nơi khác. Không có gì đối chiếu API_BASE với CSP lúc build."}
```

Vậy bản build production cần origin của API trong `connect-src`, thay cho địa chỉ cục bộ. Workflow release của sample tự sửa cấu hình trước khi build, như bài sau trình bày. Khi build tay, bạn tự sửa giá trị.

Trên server, CORS liệt kê các origin của app:

```rust
let origins = ["tauri://localhost", "http://tauri.localhost", "http://127.0.0.1:8080"]
    .map(HeaderValue::from_static);
```

CORS bảo vệ người dùng **trình duyệt** khỏi các website khác. Nó không bảo vệ API trước một chương trình như `curl`, vốn phớt lờ CORS. Thứ bảo vệ dữ liệu là phép kiểm tra token trong `AuthUser`.

Cũng nhớ rằng `option_env!` đặt giá trị vào trong file thực thi. Địa chỉ API thì không sao. Secret thì không được: ai cũng trích ra được từ app đã cài, nên `JWT_SECRET` chỉ nằm trên server.

## 10. Ý chính

- Coi webview là không đáng tin, Rust core là có đặc quyền.
- Command là một API endpoint: đăng ký nó, nhận tham số hẹp, kiểm tra chúng.
- Tham số khớp theo tên dạng camelCase; `Err` làm promise reject.
- Dùng `manage` và `State` cho dữ liệu chung, và thư mục của app cho file.
- Capability bảo vệ API core và plugin; command của bạn để mở trừ khi bạn siết lại.
- CSP giới hạn trang nạp gì và gọi đâu; hãy test ở bản release.
- `API_BASE`, `connect-src` và CORS phải khớp, và không secret nào được nằm trong app.
