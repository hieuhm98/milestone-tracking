# Ứng dụng desktop với Tauri 2

Bạn đã có front end web viết bằng Rust và một API phía sau. Bài này bọc front end đó trong một cửa sổ desktop thật, chạy trên macOS, Windows và Linux, mà không phải viết giao diện thứ hai.

## 1. Ứng dụng Tauri hoạt động thế nào

Ứng dụng Tauri là một chương trình có hai phía.

- **Core** là mã Rust native. Nó khởi động trước, tạo cửa sổ và được làm mọi thứ tài khoản của bạn làm được: đọc file, mở socket, chạy tiến trình.
- **Webview** là một engine trình duyệt nằm trong cửa sổ. Nó hiển thị HTML, CSS, WebAssembly và bị cô lập (sandbox) giống một trang web.

Hai phía nói chuyện bằng cách gửi thông điệp (**IPC**, giao tiếp giữa các tiến trình). Trang web không tự chạm vào ổ đĩa được; nó nhờ core làm.

```flow
{"title":"Khởi động Taskboard trên desktop","actors":["Người dùng","Rust core","Webview","API server"],"steps":[{"from":0,"to":1,"label":"mở ứng dụng","note":"Hệ điều hành chạy một chương trình native bình thường."},{"from":1,"to":2,"label":"tạo cửa sổ","note":"Tiêu đề và kích thước lấy từ tauri.conf.json."},{"from":1,"to":2,"label":"phục vụ file đóng gói","note":"HTML, CSS và WASM do Trunk build được nhúng trong file thực thi."},{"from":2,"to":2,"label":"chạy app Leptos","note":"Cùng mã với bản web."},{"from":2,"to":3,"label":"gọi HTTP","note":"Task vẫn nằm trên server; app desktop chỉ là client."},{"from":2,"to":1,"label":"invoke export_tasks","note":"Chỉ việc cần ổ đĩa mới đi qua core."}]}
```

Webview **không đi kèm ứng dụng**. Tauri dùng cái có sẵn của hệ điều hành (ngoại lệ là định dạng AppImage trên Linux, vì nó đóng gói kèm thư viện):

| Hệ điều hành | Webview | Họ engine |
|---|---|---|
| Windows | WebView2 | Chromium (Edge) |
| macOS | WKWebView | WebKit (Safari) |
| Linux | WebKitGTK | WebKit |

Đây là khác biệt chính so với **Electron**, vốn đóng gói riêng Chromium và Node.js vào từng ứng dụng. Vì vậy bộ cài Tauri thường chỉ vài megabyte thay vì cỡ một trăm. Cái giá là bạn phải test trên ba engine, và phiên bản của chúng tuỳ máy người dùng.

## 2. Cấu trúc dự án

Vỏ desktop là một crate nhỏ trong workspace bạn đã biết:

```text
rust-taskboard/
  Cargo.toml            workspace
  shared/  server/      API và kiểu dùng chung
  web/                  front end Leptos (Trunk)
  desktop/src-tauri/
    Cargo.toml          crate taskboard-desktop
    build.rs            chạy tauri_build::build()
    tauri.conf.json     tên app, cửa sổ, lệnh build, bundle
    capabilities/       cửa sổ được phép nhờ core làm gì
    src/main.rs         Rust core
    icons/              được sinh ra, xem mục 4
```

Phần phụ thuộc của crate rất ngắn:

```toml
[build-dependencies]
tauri-build = { version = "2", features = [] }

[dependencies]
tauri = { version = "2", features = [] }
serde_json.workspace = true
```

Và cả chương trình bắt đầu từ đây (bản thân command là chủ đề bài sau):

```rust
fn main() {
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![export_tasks])
        .run(tauri::generate_context!())
        .expect("error while running the desktop app");
}
```

`generate_context!` đọc `tauri.conf.json`, các file capability và icon **lúc biên dịch**. Thiếu hay gõ sai một mục là lỗi build, không phải bất ngờ lúc chạy. `build.rs` lo phần còn lại lúc biên dịch, ví dụ tạo file resource cho Windows.

Workspace gốc khai báo `desktop/src-tauri` là thành viên nhưng không phải thành viên mặc định, nên `cargo test` trong CI không cần thư viện desktop nào.

## 3. Cần cài gì trên từng hệ điều hành

Bạn cần Rust, target WASM và Trunk như trước, cộng thêm phần native của mỗi nền tảng.

| Hệ điều hành | Cần có |
|---|---|
| Windows | Microsoft C++ Build Tools ("Desktop development with C++") và WebView2 (đã có sẵn từ Windows 10 1803) |
| macOS | Xcode Command Line Tools: `xcode-select --install` |
| Linux | Gói phát triển WebKitGTK 4.1 và bộ công cụ C |

Trên Debian hoặc Ubuntu:

```bash
sudo apt update
sudo apt install libwebkit2gtk-4.1-dev build-essential curl wget file \
  libxdo-dev libssl-dev libayatana-appindicator3-dev librsvg2-dev
```

Fedora, Arch và các bản khác dùng tên gói khác; trang prerequisites chính thức của Tauri có liệt kê.

> **Lỗi hay gặp:** cài `libwebkit2gtk-4.0-dev` theo một bài blog cũ. Đó là thứ Tauri 1 dùng. Tauri 2 cần **4.1**.

## 4. CLI và icon

Cài công cụ dòng lệnh Tauri một lần:

```bash
cargo install tauri-cli --locked
cargo tauri --version
```

Nó thêm lệnh con `cargo tauri`. Dự án có front end JavaScript thường dùng gói npm `@tauri-apps/cli`; đó là cùng một công cụ.

Trước lần build đầu tiên, hãy tạo icon. Sample không kèm sẵn:

```bash
cd desktop
cargo tauri icon path/to/logo.png
```

Đưa vào một PNG vuông nền trong suốt, tốt nhất 1024 x 1024. Lệnh sẽ ghi mọi kích thước và định dạng vào `src-tauri/icons/`, gồm `.ico` cho Windows và `.icns` cho macOS. Hãy commit thư mục đó: CI cũng cần.

> **Lỗi hay gặp:** bỏ qua bước này vì "icon chỉ cần cho bộ cài". Icon được đọc lúc biên dịch, nên ngay cả `cargo tauri dev` cũng lỗi nếu thiếu.

## 5. Phần build trong file cấu hình

`tauri.conf.json` cho CLI biết cách lấy front end. Đây là của sample:

```text
{
  "productName": "Taskboard",
  "version": "0.1.0",
  "identifier": "dev.example.taskboard",
  "build": {
    "beforeDevCommand": { "script": "trunk serve", "cwd": "../../web" },
    "devUrl": "http://127.0.0.1:8080",
    "beforeBuildCommand": { "script": "trunk build --release", "cwd": "../../web" },
    "frontendDist": "../../web/dist"
  }
}
```

| Khoá | Dùng bởi | Ý nghĩa |
|---|---|---|
| `beforeDevCommand` | `cargo tauri dev` | chạy dev server của front end |
| `devUrl` | dev | cửa sổ nạp địa chỉ này |
| `beforeBuildCommand` | `cargo tauri build` | tạo ra file tĩnh |
| `frontendDist` | build | thư mục được nhúng vào file thực thi |

Đường dẫn tương đối được tính từ `desktop/src-tauri`, nên `../../web` nghĩa là: lên `desktop`, lên gốc workspace, rồi vào `web`.

`identifier` là tên miền đảo ngược, phải duy nhất cho ứng dụng của bạn. Hệ điều hành dùng nó để đặt tên thư mục dữ liệu, nên đổi sau này sẽ khiến file cục bộ của người dùng như biến mất. Hãy thay `dev.example` bằng tên miền bạn sở hữu.

Dòng `$schema` trong file thật giúp editor gợi ý và kiểm tra khoá.

## 6. Chạy khi phát triển

Bạn cần hai terminal.

```bash
# terminal 1, tại gốc workspace
JWT_SECRET=dev-secret cargo run -p server

# terminal 2
cd desktop
cargo tauri dev
```

Trên Windows PowerShell, đặt biến trước bằng `$env:JWT_SECRET = "dev-secret"`.

CLI tự chạy `trunk serve`, đợi đến khi `devUrl` trả lời, biên dịch core rồi mở cửa sổ. Lần biên dịch đầu mất vài phút; các lần sau nhanh hơn nhiều.

```predict
{"question":"Bạn vẫn đang để `trunk serve` chạy từ các bài web, giờ lại chạy `cargo tauri dev`. Chuyện gì xảy ra?","options":["CLI thấy server đang chạy và bỏ qua beforeDevCommand","Trunk thứ hai không chiếm được cổng 8080 và báo lỗi","Trunk lặng lẽ chọn cổng 8081 và cửa sổ đi theo","Hai server dùng chung cổng 8080 và luân phiên"],"answer":1,"explanation":"Tauri chạy beforeDevCommand đúng như đã ghi, không kiểm tra cổng trước. Trunk.toml cố định cổng 8080 và cổng đó đã bị chiếm. Hãy tắt `trunk serve` của bạn để CLI tự chạy."}
```

Trong lúc chạy, sửa trong `web/` sẽ build lại WASM và tải lại trang; sửa trong `src-tauri/` sẽ biên dịch và khởi động lại app. Ở bản debug, bấm chuột phải và chọn **Inspect** để mở công cụ lập trình của webview.

Request tới `/api` ở đây chạy y như trong trình duyệt, vì cửa sổ nạp từ Trunk và proxy của Trunk chuyển chúng sang cổng 3000.

## 7. Tái sử dụng front end web

Không có bản sao giao diện dành cho desktop. Nơi duy nhất biết về Tauri là `web/src/desktop.rs`:

```rust
#[wasm_bindgen(inline_js = "
export function inTauri() { return Boolean(window.__TAURI__); }
export function invoke(cmd, args) { return window.__TAURI__.core.invoke(cmd, args); }
")]
extern "C" {
    #[wasm_bindgen(js_name = inTauri)]
    pub fn in_tauri() -> bool;

    #[wasm_bindgen(js_name = invoke, catch)]
    async fn invoke(cmd: &str, args: JsValue) -> Result<JsValue, JsValue>;
}
```

`window.__TAURI__` chỉ tồn tại bên trong Tauri, và chỉ vì cấu hình đặt `"withGlobalTauri": true`. Bảng task dùng nó để hiện thêm một nút:

```rust
{desktop::in_tauri().then(|| view! { <button on:click=export>"Export"</button> })}
```

Trong trình duyệt, `then` trả về `None` và không render gì. Dự án JavaScript sẽ import `invoke` từ `@tauri-apps/api`; với front end Rust, đối tượng toàn cục giúp khỏi cần npm.

```scenario
{"situation":"Nhóm bạn cần bản desktop của Taskboard. Front end web đã chạy, hai người biết Rust, một người biết JavaScript, người dùng có đủ cả ba hệ điều hành desktop.","choices":[{"label":"Bọc front end hiện có bằng Tauri","outcome":"Một codebase giao diện; tính năng riêng của desktop nằm sau một phép kiểm tra lúc chạy.","tradeoff":"Phải test ba engine webview và cài bộ công cụ native trên mỗi máy build.","verdict":"best"},{"label":"Bọc bằng Electron","outcome":"Cùng giao diện chạy trên một Chromium dễ đoán ở mọi nơi.","tradeoff":"Tải về và tốn bộ nhớ lớn hơn nhiều, thêm một main process Node.js phải bảo mật và bảo trì.","verdict":"ok"},{"label":"Viết giao diện native cho từng OS","outcome":"Mỗi app có thể cho cảm giác native hoàn toàn.","tradeoff":"Ba giao diện mới phải xây và giữ đồng bộ, với nhóm ba người.","verdict":"bad"}]}
```

## 8. Khác biệt thật sự duy nhất: API ở đâu

Ở bản release không có Trunk và không có proxy. File nằm ngay trong ứng dụng, được phục vụ từ một origin đặc biệt:

| Nền tảng | Origin của trang |
|---|---|
| macOS, Linux | `tauri://localhost` |
| Windows | `http://tauri.localhost` |

Vì thế URL tương đối `/api/tasks` không còn tới được server. `web/src/api.rs` giải quyết bằng một giá trị cố định **lúc biên dịch**:

```rust
const BASE: &str = match option_env!("API_BASE") {
    Some(base) => base,
    None => "",
};
```

```predict
{"question":"Bạn chạy `cargo tauri build` mà không đặt API_BASE, cài app rồi thử đăng nhập. Chuyện gì xảy ra?","code":"const BASE: &str = match option_env!(\"API_BASE\") {\n    Some(base) => base,\n    None => \"\",\n};","options":["App tự tìm thấy server ở cổng 3000","Build thất bại vì thiếu API_BASE","Đăng nhập lỗi: request không hề tới được API của bạn","Đăng nhập được vì CORS chuyển tiếp request"],"answer":2,"explanation":"`option_env!` trả về `None` thay vì báo lỗi, nên BASE rỗng và request đi tới chính origin của app. Ở đó không có API nào, và CORS không hề chuyển tiếp gì."}
```

Để build thử cục bộ, đặt biến ngay trên dòng lệnh:

```bash
API_BASE=http://127.0.0.1:3000 cargo tauri build
```

Server cũng phải chấp nhận origin mới, nên `server/src/lib.rs` liệt kê `tauri://localhost` và `http://tauri.localhost` trong lớp CORS. Bài sau nói về điều này cùng với content security policy.

## 9. Bản release đầu tiên

```bash
cd desktop
API_BASE=http://127.0.0.1:3000 cargo tauri build
```

Lệnh này chạy `trunk build --release`, biên dịch core có tối ưu và tạo bộ cài cho hệ điều hành bạn đang dùng. Vì crate thuộc workspace, kết quả nằm trong thư mục `target` ở **gốc**, không nằm trong `src-tauri`:

```text
target/release/taskboard-desktop        chương trình (.exe trên Windows)
target/release/bundle/                  bộ cài, mỗi định dạng một thư mục
```

Chạy server, cài thứ vừa build rồi đăng nhập. Hãy test sớm: một số lỗi chỉ lộ ra ở bản release, vì chỉ khi đó app mới tự phục vụ file của mình.

> **Lỗi hay gặp:** chỉ test bằng `cargo tauri dev` suốt nhiều tuần, đến ngày phát hành mới thấy lời gọi API hoặc content security policy chạy khác.

## 10. Ý chính

- Ứng dụng Tauri gồm một Rust core có đặc quyền và một webview bị sandbox do hệ điều hành cung cấp.
- `desktop/src-tauri` chứa cấu hình, capability, icon và vài dòng Rust.
- Mỗi hệ điều hành cần bộ công cụ native riêng; Linux cần WebKitGTK 4.1.
- Tạo icon trước lần build đầu tiên.
- `beforeDevCommand` và `devUrl` phục vụ phát triển; `beforeBuildCommand` và `frontendDist` phục vụ phát hành.
- Front end web được dùng lại nguyên vẹn, chỉ thêm một phép kiểm tra lúc chạy.
- Bản release có origin riêng, nên địa chỉ API phải được biên dịch vào bằng `API_BASE`.
