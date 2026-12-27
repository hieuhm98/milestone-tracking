# Cơ bản về WebAssembly và Leptos

## 1. Vì sao đưa Rust lên trình duyệt

Trình duyệt chạy JavaScript, nhưng cũng chạy được **WebAssembly** (Wasm): một định dạng lệnh nhị phân gọn mà Rust, C++, Go có thể biên dịch ra. Trình duyệt kiểm tra module, dịch sang mã máy rồi chạy trong cùng sandbox với JavaScript.

Với ứng dụng Taskboard, điểm hấp dẫn không phải tốc độ thuần. Đó là front end và back end viết bằng một ngôn ngữ và dùng chung crate `shared`. Struct `Task` và hàm `validate_title` mà server dùng cũng chính là mã chạy trên trình duyệt. Nếu front end là JavaScript còn back end là Rust, bạn phải viết các kiểu đó hai lần và tự giữ cho chúng khớp nhau.

| Câu hỏi | JavaScript (React) | Rust (Leptos) |
|---|---|---|
| Trình duyệt tải gì | Bundle JS | Module Wasm và một ít JS kết nối |
| Dùng chung kiểu với API Rust | Sinh mã hoặc viết tay | Import cùng một crate |
| Truy cập DOM trực tiếp | Có sẵn | Qua binding được sinh ra |
| Hệ sinh thái thư viện UI | Rất lớn | Nhỏ hơn nhiều |

Wasm không thay thế JavaScript. Module Wasm không tự chạm được vào trang; nó gọi API trình duyệt qua các binding do `wasm-bindgen` tạo ra. Bạn hiếm khi viết tay chúng, nhưng nên biết chúng tồn tại.

> **Lỗi hay gặp:** nghĩ rằng front end Wasm mặc nhiên nhanh hơn JavaScript. Với một form và một danh sách, mạng và DOM chiếm phần lớn thời gian, và lần tải đầu thường còn nặng hơn.

## 2. Chuẩn bị công cụ: target Wasm và Trunk

Mặc định Rust biên dịch cho chính máy bạn. Để tạo WebAssembly, bạn thêm một **target** thứ hai và cài **Trunk**, công cụ build đóng vai trò gần giống Vite trong dự án JavaScript.

```bash
rustup target add wasm32-unknown-unknown
cargo install trunk --locked
```

Tên target nói rõ: Wasm 32-bit, không rõ hãng, không rõ hệ điều hành. Không có hệ thống file, mặc định không có thread và không có socket. Vì vậy crate web gọi mạng bằng `fetch` của trình duyệt, không qua `tokio`.

Trong thư mục chứa `index.html`, hai lệnh đủ cho công việc hằng ngày:

```bash
trunk serve          # development server with rebuild and reload
trunk build --release  # optimised files written to dist/
```

```flow
{"title": "Điều gì xảy ra khi chạy trunk serve","actors": ["Bạn","Trunk","Cargo","wasm-bindgen","Trình duyệt"],"steps": [{"from": 0,"to": 1,"label": "trunk serve","note": "Trunk đọc Trunk.toml và index.html."},{"from": 1,"to": 2,"label": "build cho wasm32","note": "Cargo biên dịch crate web và các dependency thành file .wasm."},{"from": 1,"to": 3,"label": "sinh binding","note": "wasm-bindgen viết mã JavaScript để nạp module và nối nó với API trình duyệt."},{"from": 1,"to": 1,"label": "ghi dist/","note": "HTML được viết lại để nạp các file JS và Wasm có hash trong tên."},{"from": 4,"to": 1,"label": "GET /","note": "Trình duyệt xin trang ở cổng 8080."},{"from": 1,"to": 4,"label": "HTML, JS, Wasm","note": "Mã kết nối nạp module, module chạy main()."},{"from": 0,"to": 1,"label": "lưu một file","note": "Trunk build lại và tải lại trang. State của component bị mất."}]}
```

Lần build đầu chậm vì mọi dependency đều phải biên dịch. Các lần sau tận dụng lại, nhưng vẫn chậm hơn hot reload của JavaScript.

## 3. Cấu tạo của crate web

Front end là một package Cargo bình thường trong `web/`, cùng workspace với server. Danh sách dependency ngắn:

```toml
[dependencies]
shared.workspace = true
serde.workspace = true
serde_json.workspace = true
leptos = { version = "0.8", features = ["csr"] }
gloo-net = "0.6"
gloo-storage = "0.3"
wasm-bindgen = "0.2"
wasm-bindgen-futures = "0.4"
js-sys = "0.3"
console_error_panic_hook = "0.1"
```

Feature `csr` nghĩa là **client-side rendering**: server gửi một trang gần như trống, module Wasm dựng toàn bộ giao diện trên trình duyệt. Đây là mô hình giống ứng dụng React một trang cổ điển. Leptos cũng render được ở server, nhưng cần cách thiết lập khác mà khoá học không dùng.

File `index.html` có `<body>` rỗng và một thẻ link `data-trunk` cho stylesheet. Trunk tìm `Cargo.toml` nằm cạnh nó và build crate đó. Chương trình bắt đầu ở `main`:

```rust
fn main() {
    console_error_panic_hook::set_once();
    leptos::mount::mount_to_body(App);
}
```

`mount_to_body` render component `App` vào trang. Dòng đầu quan trọng hơn vẻ ngoài: không có panic hook, một panic của Rust hiện trên console thành lỗi khó hiểu "unreachable executed". Có nó, bạn thấy thông điệp và vị trí trong mã nguồn.

File workspace gốc không đưa `web` vào `default-members`, nên `cargo build` hay `cargo test` ở gốc sẽ bỏ qua nó. Hãy build front end bằng Trunk, hoặc kiểm tra riêng bằng `cargo check -p web --target wasm32-unknown-unknown`.

## 4. Component và macro view!

**Component** là một hàm gắn `#[component]` và trả về thứ render được, viết là `impl IntoView`. Tên theo kiểu PascalCase. Macro `view!` mô tả giao diện, khá giống JSX:

```rust
use leptos::prelude::*;

#[component]
fn Greeting(name: String, #[prop(default = 1)] times: usize) -> impl IntoView {
    view! {
        <h2>"Hello, " {name}</h2>
        <p class="hint">"Printed " {times} " time(s)"</p>
    }
}

#[component]
fn App() -> impl IntoView {
    view! { <Greeting name="Lan".to_string() times=3 /> }
}
```

Ba điểm khác JSX nên nhớ:

- Chữ thường phải đặt trong ngoặc kép: `"Hello, "`.
- Khối `{ }` chứa được mọi biểu thức Rust.
- Component có thể trả về nhiều phần tử gốc mà không cần thẻ bao.

Tham số của hàm chính là **props**. Chúng được kiểm tra lúc biên dịch, nên thiếu hay gõ sai prop là lỗi build, không phải chữ `undefined` trên màn hình. Gắn `#[prop(optional)]` hoặc `#[prop(default = ...)]` khi người gọi được phép bỏ qua.

## 5. Signal: state biết ai đang đọc nó

**Signal** là một giá trị ghi lại ai đọc nó và báo cho họ khi nó thay đổi. Cách đơn giản nhất để tạo là `RwSignal::new`:

```rust
#[component]
fn Counter() -> impl IntoView {
    let count = RwSignal::new(0);
    let double = move || count.get() * 2;

    view! {
        <button on:click=move |_| count.update(|n| *n += 1)>"+1"</button>
        <p>"Count: " {count} ", double: " {double}</p>
    }
}
```

| Phương thức | Tác dụng |
|---|---|
| `get()` | Trả về bản clone của giá trị và đăng ký người đọc |
| `with(\|v\| ...)` | Mượn giá trị, không clone |
| `set(value)` | Thay giá trị và báo cho người đăng ký |
| `update(\|v\| ...)` | Sửa giá trị tại chỗ rồi báo |

`double` là **derived signal**: chỉ là một closure đọc signal khác. Không cần mảng dependency, vì việc đăng ký xảy ra ngay khi `get` được gọi. Với phép tính tốn kém, `Memo::new` lưu lại kết quả.

Nếu muốn tách nửa đọc và nửa ghi, `let (count, set_count) = signal(0);` cho bạn một cặp, trông giống `useState`.

Tay cầm (handle) của signal là `Copy`, kể cả khi giá trị bên trong là `String` hay `Vec`. Handle chỉ là một khoá nhỏ; dữ liệu nằm trong vùng lưu trữ do hệ reactive quản lý. Nhờ vậy bạn move `count` vào nhiều closure mà không phải clone.

## 6. Reactive hay không: vì sao closure quan trọng

Trong React, hàm component chạy lại sau mỗi lần state đổi. Trong Leptos, hàm component chỉ chạy **một lần**. Nó dựng DOM và nối các đăng ký; về sau chỉ những closure nhỏ đọc signal vừa đổi mới chạy lại. Cách này gọi là **fine-grained reactivity** (phản ứng ở mức chi tiết).

```predict
{"question": "Người dùng bấm +1 ba lần. Hai đoạn văn hiển thị gì?","code": "let count = RwSignal::new(0);\n\nview! {\n    <button on:click=move |_| count.update(|n| *n += 1)>\"+1\"</button>\n    <p>\"A: \" {count.get()}</p>\n    <p>\"B: \" {move || count.get()}</p>\n}","options": ["A: 3 và B: 3","A: 0 và B: 3","A: 0 và B: 0","Không biên dịch được"],"answer": 1,"explanation": "count.get() được tính một lần khi component đang được dựng, nên đoạn A nhận con số 0 cố định. Đoạn B nhận một closure, và Leptos chạy lại nó mỗi khi signal thay đổi."}
```

Quy tắc rất ngắn: muốn một phần giao diện cập nhật, hãy đưa cho nó signal hoặc closure, đừng đưa giá trị đã đọc sẵn.

```rust
view! {
    <p>{count}</p>                        // updates: a signal
    <p>{move || count.get() + 1}</p>      // updates: a closure
    <p>{count.get() + 1}</p>              // frozen at the first value
}
```

Bản bị "đóng băng" vẫn biên dịch được, nên mới nguy hiểm. Ở bản build development, Leptos thường in cảnh báo trên console khi signal được đọc ngoài ngữ cảnh theo dõi.

> **Lỗi hay gặp:** đặt `println!` hay lệnh log trong thân component để "xem nó render lại". Nó chỉ chạy một lần. Hãy đặt log trong closure reactive mà bạn muốn quan sát.

## 7. Sự kiện và binding hai chiều

Trình xử lý sự kiện viết bằng `on:` rồi đến tên sự kiện. Giá trị là closure nhận sự kiện của trình duyệt:

```rust
let email = RwSignal::new(String::new());

view! {
    <form on:submit=move |ev: SubmitEvent| {
        ev.prevent_default();
        send("/api/auth/login");
    }>
        <input type="email" placeholder="Email" bind:value=email />
        <button type="submit">"Log in"</button>
    </form>
}
```

`SubmitEvent` import từ `leptos::ev`. Giống JavaScript, `prevent_default` chặn trình duyệt tải lại trang.

`bind:value=email` nối ô nhập với signal theo cả hai chiều: gõ chữ thì signal đổi, set signal thì ô nhập đổi. Nó thay cho cặp `value` và `onChange` quen thuộc của React.

Danh sách của Taskboard còn dùng hai tiền tố khác. `prop:checked=done` gán **property** của DOM, là thứ bạn cần cho checkbox sau khi người dùng đã bấm; attribute `checked` thường chỉ đặt trạng thái ban đầu. `class:done=done` thêm hoặc gỡ một class CSS.

```bughunt
{"question": "Các nút vẫn chạy, nhưng tổng số trên màn hình không bao giờ đổi. Dòng nào sai?","code": "#[component]\nfn Counter() -> impl IntoView {\n    let count = RwSignal::new(0);\n\n    view! {\n        <button on:click=move |_| count.update(|n| *n += 1)>\n            \"+1\"\n        </button>\n        <p>\"Total: \" {count.get()}</p>\n        <button on:click=move |_| count.set(0)>\"0\"</button>\n    }\n}","bugs": [9],"explanation": "Dòng 9 đọc signal một lần lúc dựng view, nên đoạn văn chỉ giữ một con số. Các handler đúng là có đổi signal, nhưng không có gì trên màn hình đăng ký theo dõi nó.","fix": "<p>\"Total: \" {count}</p>"}
```

## 8. Render có điều kiện và chia sẻ state

Vì `match` và `if` là biểu thức, bạn có thể chọn thứ cần render ngay trong một closure reactive. Gốc của Taskboard chuyển giữa hai màn hình như sau:

```rust
#[component]
fn App() -> impl IntoView {
    let token = RwSignal::new(LocalStorage::get::<String>(TOKEN_KEY).ok());

    view! {
        <h1>"Taskboard"</h1>
        {move || match token.get() {
            Some(current) => view! { <Board token=current session=token /> }.into_any(),
            None => view! { <SignIn session=token /> }.into_any(),
        }}
    }
}
```

Hai nhánh tạo ra hai kiểu Rust khác nhau, mà `match` chỉ được có một kiểu. `into_any` xoá đi sự khác biệt đó. Bạn sẽ hay gặp lỗi này: "match arms have incompatible types".

State được chia sẻ bằng cách truyền signal xuống. `SignIn` nhận `session: RwSignal<Option<String>>` và gọi `session.set(Some(auth.token))` khi đăng nhập thành công. `App` đang đăng ký nên màn hình chuyển sang bảng công việc. Không cần prop callback hay thư viện quản lý state.

Với cây component sâu, `provide_context` và `use_context` truyền giá trị mà không phải liệt kê ở từng prop, giống React context. Với ứng dụng hai tầng, props thường rõ ràng hơn.

Khi view chỉ chuyển giữa "có" và "không có", `condition.then(|| view! { ... })` là đủ. Nút Export dùng đúng cách này, nên nó chỉ xuất hiện trong vỏ desktop.

## 9. Chọn mô hình render và gỡ lỗi

Client-side rendering là một lựa chọn, không phải lựa chọn duy nhất.

```scenario
{"situation": "Nhóm bạn cần làm một dashboard nội bộ, sau màn hình đăng nhập, chạy cạnh API Axum có sẵn. Bạn chọn cách dựng front end nào?","choices": [{"label": "Leptos client-side rendering, build bằng Trunk","outcome": "Ra các file tĩnh, server Axum hay bất kỳ host file nào cũng phục vụ được.","tradeoff": "Lần tải đầu phải chờ file Wasm, và công cụ tìm kiếm gần như không thấy gì.","verdict": "best"},{"label": "Leptos server-side rendering kèm hydration","outcome": "Hiện nội dung sớm hơn và HTML đọc được.","tradeoff": "Build phức tạp hơn với hai target và mã phải chạy được ở cả hai phía, lợi ích ít khi đã nằm sau đăng nhập.","verdict": "ok"},{"label": "Tự thao tác DOM bằng web-sys","outcome": "Kết quả nhỏ và ít dependency.","tradeoff": "Bạn phải tự làm lại việc cập nhật, danh sách và dọn sự kiện, mã phình ra nhanh.","verdict": "bad"}]}
```

Khi có lỗi, kiểm tra theo thứ tự:

1. Terminal đang chạy `trunk serve`, để xem lỗi biên dịch.
2. Console của trình duyệt, để xem panic và cảnh báo của Leptos.
3. Tab Network, để chắc file `.wasm` đã tải và các lời gọi API trả đúng thứ bạn chờ đợi.

Lỗi biên dịch dài trong `view!` thường chỉ do một kiểu sai. Đọc lỗi đầu tiên, đừng đọc lỗi cuối, và chia view thành component nhỏ hơn khi thông báo trở nên khó đọc.

## 10. Ý chính

- WebAssembly cho trình duyệt chạy Rust đã biên dịch trong cùng sandbox với JavaScript.
- Lợi ích chính ở đây là một ngôn ngữ và crate `shared`, không phải tốc độ.
- Thêm target `wasm32-unknown-unknown` và dùng Trunk để chạy thử và build.
- Component là hàm chạy một lần; `view!` mô tả giao diện của nó.
- Signal theo dõi người đọc; đưa cho view signal hoặc closure thì nó mới cập nhật.
- Dùng `on:` cho sự kiện, `bind:value` cho ô nhập, `prop:` và `class:` cho property và class.
- Chia sẻ state bằng cách truyền signal qua props, và dùng `into_any` khi các nhánh khác kiểu.
