# Cargo, module và kiểm thử

## 1. Package và crate

Ba từ dễ lẫn:

- **Crate** là một đơn vị biên dịch: hoặc là thư viện, hoặc là chương trình chạy được.
- **Package** là thứ một file `Cargo.toml` mô tả. Nó chứa ít nhất một crate: tối đa một thư viện, và số binary tuỳ ý.
- **Module** tổ chức code bên trong một crate.

| File | Trở thành |
|---|---|
| `src/main.rs` | một binary crate mang tên package |
| `src/lib.rs` | library crate của package |
| `src/bin/tool.rs` | thêm một binary tên `tool` |

Một package có thể có cả `lib.rs` lẫn `main.rs`. Cách bố trí phổ biến là để logic trong thư viện và giữ `main.rs` mỏng, vì code khác và test chỉ import được thư viện. Với lập trình viên JavaScript, Cargo đóng cả vai npm, bundler và test runner.

## 2. Cargo.toml và dependency

`cargo new my-app` tạo một package. `cargo add serde --features derive` ghi thêm một dependency, và kho nó tải về là crates.io.

```toml
[package]
name = "my-app"
version = "0.1.0"
edition = "2021"

[dependencies]
serde = { version = "1", features = ["derive"] }
axum = "0.8"

[dev-dependencies]
tower = { version = "0.5", features = ["util"] }
```

Yêu cầu phiên bản là một khoảng, không phải một số chính xác. `"1"` nhận mọi bản 1.x. `"0.8"` chỉ nhận 0.8.x, vì trước 1.0 việc đổi số thứ hai có thể làm vỡ code.

`Cargo.lock` ghi các phiên bản chính xác đã chọn, giống `package-lock.json`. Hãy commit nó để máy bạn, đồng đội và CI build ra cùng một thứ. `cargo update` nâng lên bản mới hơn trong khoảng cho phép.

`dev-dependencies` chỉ dùng cho test và example. Chúng không nằm trong thứ bạn phát hành.

## 3. Module và phạm vi nhìn thấy

Module gom các item liên quan và quyết định ai nhìn thấy chúng. **Mọi thứ mặc định là private**, ngược với Python.

```rust
mod billing {
    pub struct Invoice {
        pub total: u32,
        note: String,
    }

    pub fn new_invoice(total: u32) -> Invoice {
        Invoice { total, note: String::new() }
    }
}

fn main() {
    let invoice = billing::new_invoice(50);

    println!("{}", invoice.total);
    // println!("{}", invoice.note); // lỗi: field `note` là private
}
```

Item private được thấy trong module định nghĩa nó và trong các module con của module đó. `pub` mở ra bên ngoài, còn `pub(crate)` mở cho toàn crate nhưng không cho crate khác. `pub struct` vẫn có field private trừ khi từng field được đánh `pub`.

```predict
{"question":"Chương trình này ra sao?","code":"mod shop {\n    pub mod cart {\n        fn secret() -> u32 {\n            7\n        }\n\n        pub fn total() -> u32 {\n            secret() + 1\n        }\n    }\n}\n\nfn main() {\n    println!(\"{}\", shop::cart::total());\n}","options":["In ra 8","Lỗi: secret là private","Lỗi: shop không pub","In ra 7"],"answer":0,"explanation":"total nằm cùng module với secret nên gọi được. main nằm ngang hàng với shop nên gọi tên shop không cần pub, còn cart và total đều public."}
```

## 4. File, đường dẫn và use

Module thường nằm ở file riêng. Trong `lib.rs`, dòng `mod auth;` bảo compiler nạp `src/auth.rs` (hoặc `src/auth/mod.rs`). Khác JavaScript, một file **không** thuộc chương trình cho đến khi có dòng `mod` khai báo nó.

```rust
mod auth;
mod tasks;

use crate::tasks::list;
```

Đường dẫn có thể bắt đầu bằng `crate::` (gốc của crate này), `super::` (module cha), `self::` (module hiện tại) hoặc tên một crate ngoài. `use` tạo lối tắt, và ngoặc nhọn lồng nhau gom nhiều import: `use std::{env, net::SocketAddr};`.

```bughunt
{"question":"Compiler từ chối dòng nào?","code":"mod math {\n    pub fn add(a: i32, b: i32) -> i32 {\n        a + b\n    }\n\n    fn double(a: i32) -> i32 {\n        a * 2\n    }\n}\n\nfn main() {\n    println!(\"{}\", math::add(1, 2));\n    println!(\"{}\", math::double(4));\n}","bugs":[13],"explanation":"double không có pub nên chỉ code bên trong math gọi được. main ở ngoài, và compiler báo hàm này là private.","fix":"pub fn double(a: i32) -> i32 {\n    a * 2\n}"}
```

> **Lỗi hay gặp:** tạo `helpers.rs` rồi thắc mắc sao không tìm thấy gì trong đó. Hãy thêm `mod helpers;` vào module cha.

## 5. Workspace

**Workspace** giữ nhiều package chung một chỗ. Chúng dùng chung một `Cargo.lock` và một thư mục `target/`, nên mỗi dependency chỉ biên dịch một lần. Đây là file gốc của project mẫu taskboard:

```toml
[workspace]
resolver = "2"
members = ["shared", "server", "web", "desktop/src-tauri"]
default-members = ["shared", "server"]

[workspace.dependencies]
serde = { version = "1", features = ["derive"] }
serde_json = "1"
shared = { path = "shared" }

[profile.release]
lto = true
codegen-units = 1
strip = true
```

Member dùng lại phiên bản khai báo ở trên bằng `serde.workspace = true`, nên chỉ phải viết một chỗ. `default-members` khiến lệnh `cargo build` trơn ở gốc chỉ build phía server: web app biên dịch ra WebAssembly còn desktop app cần thư viện hệ thống. Dùng `-p` để chọn package, ví dụ `cargo test -p shared`.

```scenario
{"situation":"Server và web front end phải thống nhất hình dạng của Task và luật độ dài tiêu đề. Bạn đặt chúng ở đâu?","choices":[{"label":"Một library crate dùng chung trong workspace","outcome":"Hai bên import cùng kiểu, nên lệch nhau là lỗi biên dịch.","tradeoff":"Crate này không được kéo dependency chỉ của server để còn build ra WebAssembly.","verdict":"best"},{"label":"Copy struct vào cả hai crate","outcome":"Mỗi bên độc lập và dễ bắt đầu.","tradeoff":"Hai bản dần lệch nhau và lỗi chỉ lộ lúc chạy.","verdict":"bad"},{"label":"Để trong server rồi cho web phụ thuộc vào nó","outcome":"Mỗi kiểu chỉ có một định nghĩa.","tradeoff":"Front end kéo theo code database và server, thứ có thể còn không biên dịch được cho trình duyệt.","verdict":"bad"}]}
```

## 6. Feature và biên dịch có điều kiện

**Feature** là phần tuỳ chọn của một crate mà bạn bật khi phụ thuộc vào nó. Nhờ vậy bản build gọn: `sqlx` chỉ biên dịch những driver database bạn yêu cầu.

```toml
sqlx = { version = "0.8", features = ["runtime-tokio", "sqlite", "migrate"] }
leptos = { version = "0.8", features = ["csr"] }
```

Bạn tự định nghĩa feature được:

```toml
[features]
export = []
```

```rust
#[cfg(feature = "export")]
pub fn export_csv() {
    println!("exporting");
}
```

Code sau `#[cfg(...)]` bị loại bỏ hoàn toàn khi điều kiện sai. Cùng attribute đó chọn theo hệ điều hành, như `#[cfg(unix)]`, server dùng nó để nghe tín hiệu `SIGTERM`. Feature có tính **cộng dồn**: nếu hai crate trong bản build đòi feature khác nhau của một dependency, Cargo bật tất cả.

## 7. Unit test

Test được tích hợp sẵn trong ngôn ngữ và Cargo. Unit test thường nằm cùng file với code, trong một module chỉ biên dịch khi test:

```rust
pub fn add(a: u32, b: u32) -> u32 {
    a + b
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn adds_numbers() {
        assert_eq!(add(2, 3), 5);
    }
}
```

`assert!`, `assert_eq!` và `assert_ne!` panic khi sai, và panic đánh dấu test là thất bại. Vì module test là module con, nó gọi được cả hàm private.

```bash
cargo test                    # chạy mọi test trong default members
cargo test rejects            # chỉ test có tên chứa "rejects"
cargo test -- --nocapture     # hiện output của println!
```

Mặc định các test chạy song song trên nhiều thread, nên chúng không được phụ thuộc trạng thái chung như một file dùng chung.

## 8. Integration test và doc test

File trong thư mục `tests/` nằm cạnh `src/` là **integration test**. Mỗi file được biên dịch thành một crate riêng, nên chỉ dùng được API public của thư viện, y như người dùng thật.

Server taskboard làm vậy với router của nó. Nó dựng app với database trong bộ nhớ và gửi request mà không mở port:

```rust
#[tokio::test]
async fn tasks_need_a_token() {
    let request = Request::get("/api/tasks").body(Body::empty()).unwrap();
    let response = router().await.oneshot(request).await.unwrap();

    assert_eq!(response.status(), StatusCode::UNAUTHORIZED);
}
```

`#[tokio::test]` cung cấp async runtime, còn `oneshot` đến từ dev-dependency `tower`.

Ví dụ code nằm trong comment tài liệu `///` của một thư viện cũng được `cargo test` biên dịch và chạy. Các **doc test** này giữ cho ví dụ không bị lỗi thời.

## 9. Clippy và rustfmt

Hai công cụ chính thức giữ code nhất quán:

```bash
cargo fmt                                    # format mọi file
cargo fmt --check                            # báo lỗi nếu còn chỗ chưa format
cargo clippy --all-targets -- -D warnings    # lint, coi cảnh báo là lỗi
```

`rustfmt` chấm dứt tranh cãi về style: cả cộng đồng format giống nhau. `clippy` là linter chỉ ra chỗ có thể sai và code vụng, ví dụ clone một giá trị vốn đã `Copy`, và thường gợi ý cách sửa. `--all-targets` gồm cả test. Nếu cảnh báo không đúng với trường hợp của bạn, tắt riêng cho item đó bằng `#[allow(clippy::lint_name)]` và ghi lý do.

`cargo check` là cách nhanh nhất để hỏi compiler về lỗi khi đang gõ, vì nó bỏ qua bước tạo file nhị phân. Một pipeline CI hợp lý chạy kiểm tra format, clippy rồi test, theo thứ tự đó.

## 10. Ý chính

- Package chứa crate; crate được tổ chức thành module.
- Item mặc định private; `pub` và `pub(crate)` mở rộng phạm vi.
- Một file chỉ tham gia chương trình qua khai báo `mod`.
- Workspace dùng chung lock file và thư mục build, `default-members` giới hạn build trơn.
- Feature cộng dồn, và `#[cfg]` loại code lúc biên dịch.
- Unit test nằm cạnh code; integration test trong `tests/` chỉ dùng API public.
- Chạy `cargo fmt`, `cargo clippy` và `cargo test` trước khi push.
