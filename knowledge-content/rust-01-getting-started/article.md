# Bắt đầu với Rust

## 1. Vì sao nên học Rust

Bạn đã viết và phát hành code bằng JavaScript hoặc Python. Vậy tại sao lại học một ngôn ngữ có trình biên dịch khó tính hơn? Vì Rust đẩy cả một nhóm lỗi từ môi trường production về ngay terminal của bạn.

Rust là ngôn ngữ **biên dịch, kiểu tĩnh**. Mã nguồn được dịch thành file chạy native, hoặc thành WebAssembly cho trình duyệt. Rust không có garbage collector, nhưng bạn cũng không tự giải phóng bộ nhớ: trình biên dịch kiểm tra ai sở hữu từng giá trị và tự chèn phần dọn dẹp.

| Câu hỏi | JavaScript / Python | Rust |
|---|---|---|
| Lỗi kiểu xuất hiện khi nào? | Lúc code đang chạy | Lúc biên dịch |
| Ai giải phóng bộ nhớ? | Garbage collector | Quy tắc ownership, kiểm tra lúc biên dịch |
| Deploy cái gì? | Mã nguồn kèm runtime | Thường chỉ một file chạy |
| Giá trị có thể thiếu bất ngờ? | Có: `undefined`, `None` | Không: "không có" là một kiểu, `Option<T>` |

Cái bạn được là tốc độ ổn định, tốn ít bộ nhớ và ít crash. Cái phải trả là tuần đầu vất vả hơn và thời gian build lâu hơn. Trình biên dịch từ chối cả những chương trình mà trong Python vẫn chạy được "hầu hết thời gian".

> **Lỗi hay gặp:** coi lỗi biên dịch như lời phán xét về mình. Thông báo lỗi của Rust rất chi tiết: chỉ đúng dòng, giải thích quy tắc và thường gợi ý cách sửa.

## 2. Bạn sẽ xây gì trong khoá học

Khoá học đi theo một ứng dụng tên **Taskboard**. Người dùng đăng ký, đăng nhập và giữ danh sách việc cần làm của riêng mình. Nó đủ nhỏ để đọc trong một buổi tối và đủ hoàn chỉnh để phát hành.

Toàn bộ nằm trong một repository gồm nhiều package Rust:

```text
shared/    kiểu dữ liệu và quy tắc dùng chung cho mọi phía
server/    HTTP API bằng Axum, database SQLite
web/       front end trên trình duyệt bằng Leptos, biên dịch ra WebAssembly
desktop/   vỏ Tauri dùng lại front end web
```

Cùng một kiểu `Task` được server, trang web và cửa sổ desktop sử dụng. Trong dự án JavaScript bạn có thể chia sẻ kiểu qua TypeScript; ở đây trình biên dịch kiểm tra mọi phía theo đúng một định nghĩa.

Thứ tự học có chủ ý. Chủ đề 1 đến 10 dạy ngôn ngữ. Sau đó bạn xây API, lớp database và xác thực, rồi front end web, deploy, và cuối cùng là bộ cài cho macOS, Windows và Linux.

## 3. Cài Rust bằng rustup

**rustup** là trình cài đặt và quản lý phiên bản chính thức. Hãy coi nó như `nvm` hay `pyenv`, khác ở chỗ gần như cả cộng đồng Rust đều dùng đúng công cụ này. Nó cài:

- `rustc`, trình biên dịch
- `cargo`, công cụ build và quản lý package
- `rustfmt`, trình định dạng code
- `clippy`, linter
- thư viện chuẩn và tài liệu đọc offline

Trên macOS và Linux, chạy lệnh sau trong terminal:

```bash
curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh
```

Trên Windows, tải `rustup-init.exe` từ `https://rustup.rs` rồi chạy, hoặc dùng trình quản lý gói:

```bash
winget install Rustlang.Rustup
```

Sau đó mở terminal **mới** để `PATH` có `~/.cargo/bin` (trên Windows là `%USERPROFILE%\.cargo\bin`), rồi kiểm tra:

```bash
rustc --version
cargo --version
```

Cứ sáu tuần Rust phát hành một bản stable mới. Cập nhật chỉ cần một lệnh, `rustup update`, còn `rustup doc` mở tài liệu trong trình duyệt mà không cần mạng.

## 4. Trình liên kết C trên từng hệ điều hành

`rustc` tạo ra các object file. Một chương trình riêng, **linker** (trình liên kết), ghép chúng với thư viện hệ thống thành file chạy cuối cùng. rustup không phải lúc nào cũng cài linker, nên máy mới thường vấp đúng chỗ này.

```flow
{"title":"Từ file mã nguồn đến chương trình chạy","actors":["Bạn","cargo","rustc","Linker"],"steps":[{"from":0,"to":1,"label":"cargo run","note":"Cargo đọc Cargo.toml và xác định cần build những gì."},{"from":1,"to":2,"label":"biên dịch từng crate","note":"Trình biên dịch kiểm tra kiểu và sinh mã máy."},{"from":2,"to":3,"label":"object file","note":"rustc gọi linker của hệ thống, thứ không phải nền tảng nào cũng có sẵn."},{"from":3,"to":1,"label":"file chạy","note":"File đã liên kết được ghi vào thư mục target."},{"from":1,"to":0,"label":"chạy chương trình","note":"cargo run khởi chạy file và hiển thị kết quả."}]}
```

Cài linker đúng với hệ điều hành của bạn:

| Hệ điều hành | Cần cài | Cách cài |
|---|---|---|
| macOS | Xcode Command Line Tools | `xcode-select --install` |
| Ubuntu, Debian | `gcc` và các công cụ đi kèm | `sudo apt install build-essential` |
| Fedora | `gcc` | `sudo dnf install gcc` |
| Windows | Visual Studio Build Tools | chọn **Desktop development with C++** |

Trên Windows, toolchain mặc định tên là MSVC vì dùng linker của Microsoft. Trình cài rustup có thể đề nghị cài luôn Build Tools cho bạn. Cũng có toolchain GNU, nhưng hãy dùng MSVC trừ khi có lý do cụ thể: phần desktop của khoá học mặc định bạn dùng nó.

> **Lỗi hay gặp:** thấy ``error: linker `link.exe` not found`` rồi cài lại Rust. Rust không sao; thiếu là bộ công cụ build C++. Cài chúng rồi mở terminal mới.

## 5. Dự án đầu tiên với cargo

Bạn hiếm khi gọi `rustc` trực tiếp. Cargo tạo dự án, tải thư viện và build:

```bash
cargo new hello
cd hello
cargo run
```

`cargo new` tạo cấu trúc sau, kèm một Git repository nếu bạn chưa ở trong repo nào:

```text
hello/
  Cargo.toml
  src/
    main.rs
```

`Cargo.toml` là file manifest, tương đương `package.json` hay `pyproject.toml`:

```toml
[package]
name = "hello"
version = "0.1.0"
edition = "2021"

[dependencies]
```

**Edition** chọn một bộ quy tắc ngôn ngữ. Nó không phải phiên bản trình biên dịch: trình biên dịch mới vẫn build được edition cũ. Khoá học dùng edition 2021. Cargo đời mới ghi `edition = "2024"` cho dự án mới, nên hãy chạy `cargo new --edition 2021 hello` nếu muốn file của bạn khớp với khoá học.

## 6. Đọc chương trình đầu tiên

Mở `src/main.rs`. Cargo đã viết sẵn một chương trình:

```rust
fn main() {
    println!("Hello, world!");
}
```

Ba điều cần để ý:

- `fn` khai báo hàm, và `main` là nơi file chạy bắt đầu. Khác với script Python, không có code nào chạy ngoài hàm.
- `println!` có dấu chấm than vì nó là **macro**, không phải hàm. Macro sinh code lúc biên dịch, nhờ đó `println!` kiểm tra được chuỗi định dạng.
- Câu lệnh kết thúc bằng dấu chấm phẩy, khối lệnh dùng ngoặc nhọn.

Sửa chương trình để in biến:

```rust
fn main() {
    let name = "Lan";
    let tasks = 3;
    println!("{name} has {tasks} tasks");
    println!("{} + 1 = {}", tasks, tasks + 1);
}
```

Tên biến có thể đặt thẳng trong ngoặc nhọn, giống template string. Biểu thức như `tasks + 1` thì không, nên phải truyền thành đối số riêng.

```predict
{"question":"Chuỗi định dạng có hai chỗ trống nhưng chỉ có một đối số. `cargo run` sẽ thế nào?","code":"fn main() {\n    let name = \"Lan\";\n    println!(\"{} has {} tasks\", name);\n}","options":["Không biên dịch được","In ra: Lan has {} tasks","Biên dịch được, rồi panic khi chạy tới dòng đó","In ra: Lan has  tasks"],"answer":0,"explanation":"println! là macro nên chuỗi định dạng được kiểm tra lúc biên dịch. Thiếu đối số là lỗi biên dịch, không có file chạy nào được tạo ra."}
```

Trong JavaScript, giá trị bị thiếu trong thông báo sẽ hiện thành `undefined` trong log. Ở đây lỗi đó không bao giờ tới được chương trình đang chạy.

## 7. Các lệnh cargo dùng hằng ngày

Đây là những lệnh bạn sẽ gõ mỗi ngày:

| Lệnh | Làm gì | Thứ gần giống bạn đã biết |
|---|---|---|
| `cargo check` | Kiểm tra kiểu, không tạo file chạy | `tsc --noEmit` |
| `cargo build` | Biên dịch bản debug | bước build |
| `cargo run` | Build nếu cần rồi chạy | `npm run dev` |
| `cargo test` | Build và chạy test | `pytest` |
| `cargo fmt` | Định dạng code | Prettier, Black |
| `cargo clippy` | Soi các lỗi phổ biến | ESLint, Ruff |
| `cargo add serde` | Thêm thư viện vào manifest | `npm install serde` |

Thư viện được gọi là **crate**, tải từ kho công khai `crates.io`. Phiên bản ghi `"1"` nghĩa là "bất kỳ bản 1.x nào tương thích". Phiên bản chính xác được chọn nằm trong `Cargo.lock`, file bạn nên commit với ứng dụng, giống lock file của npm.

Có hai profile build. Bản **debug** mặc định biên dịch nhanh và giữ thêm các bước kiểm tra, kết quả nằm trong `target/debug/`. `cargo build --release` tối ưu mạnh, mất lâu hơn và ghi vào `target/release/`. Đừng đánh giá tốc độ của Rust bằng bản debug.

```scenario
{"situation":"Bạn đang sửa một dự án cỡ vừa và muốn biết, sau mỗi thay đổi nhỏ, code còn đúng kiểu hay không. Build đầy đủ mất khá lâu.","choices":[{"label":"Chạy cargo check","outcome":"Bạn nhận cùng các lỗi kiểu và borrow, sớm hơn rõ rệt.","tradeoff":"Không có file chạy, nên muốn chạy vẫn phải build.","verdict":"best"},{"label":"Chạy cargo build","outcome":"Bạn nhận lỗi và thêm một file chạy bản debug.","tradeoff":"Phải chờ sinh mã và liên kết dù chưa dùng tới.","verdict":"ok"},{"label":"Chạy cargo build --release","outcome":"Bạn có file chạy đã tối ưu sau một lúc chờ dài.","tradeoff":"Vòng phản hồi chậm nhất, tốn vào việc tối ưu chưa cần khi đang sửa code.","verdict":"bad"}]}
```

## 8. Cài đặt editor và đọc lỗi biên dịch

Cài extension **rust-analyzer** cho VS Code, hoặc bật nó trong editor bạn thích. Nó hiện kiểu được suy luận ngay trong dòng, gợi ý phương thức và báo lỗi khi bạn đang gõ.

Lỗi biên dịch có hình dạng rất ổn định. Giả sử bạn viết `let port: u16 = "3000";`:

```text
error[E0308]: mismatched types
 --> src/main.rs:2:21
  |
2 |     let port: u16 = "3000";
  |               ---   ^^^^^^ expected `u16`, found `&str`
  |               |
  |               expected due to this
```

Đọc từ trên xuống: mã lỗi, file kèm dòng và cột, rồi các nhãn dưới dòng code. Muốn giải thích dài hơn kèm ví dụ, hãy hỏi chính trình biên dịch:

```bash
rustc --explain E0308
```

> **Lỗi hay gặp:** sửa lỗi cuối cùng trước. Một sai sót ở đầu có thể kéo theo nhiều thông báo phía sau, nên hãy bắt đầu từ trên cùng, sửa, rồi biên dịch lại.

## 9. Tóm tắt

- Rust là ngôn ngữ biên dịch, kiểu tĩnh, không có garbage collector và kiểm tra an toàn bộ nhớ lúc biên dịch.
- rustup cài và cập nhật toolchain trên macOS, Windows và Linux.
- Cần thêm linker: Xcode Command Line Tools trên macOS, `build-essential` hoặc `gcc` trên Linux, C++ Build Tools trên Windows.
- Cargo tạo dự án, build, chạy, test và quản lý thư viện; `Cargo.toml` là manifest.
- `cargo check` cho phản hồi nhanh nhất, còn `--release` dành cho file bạn phát hành.
- Khoá học xây một ứng dụng, Taskboard: crate dùng chung, API Axum, trang web Leptos và vỏ desktop Tauri.
