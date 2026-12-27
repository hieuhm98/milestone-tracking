# Xử lý lỗi

## 1. Hai loại thất bại

JavaScript và Python dùng exception cho gần như mọi thứ trục trặc. Lệnh gọi nào cũng có thể throw, và chữ ký hàm không hề cho bạn biết. Rust chia thất bại thành hai nhóm:

- **Bug**: chương trình rơi vào trạng thái lẽ ra không thể có. Rust **panic**.
- **Thất bại được dự liệu**: thiếu file, người dùng nhập sai, mạng đứt. Rust trả về giá trị kiểu `Result`.

| Câu hỏi | JavaScript / Python | Rust |
|---|---|---|
| Báo lỗi bằng cách nào? | `throw` / `raise` | `return Err(...)` |
| Có thấy trong chữ ký hàm không? | Không | Có, ở kiểu trả về |
| Nếu lờ đi thì sao? | lỗi tự lan lên | compiler cảnh báo |

Cái được là đọc chữ ký là biết lời gọi có thể thất bại hay không. Cái giá là ở mỗi lời gọi như vậy, bạn phải nói rõ muốn làm gì với lỗi.

## 2. panic!: khi nào nên dừng

Panic dừng thread hiện tại. Nó in thông báo kèm file và dòng, rồi unwind stack, drop các giá trị trên đường đi. Nếu xảy ra ở main thread, chương trình thoát với mã khác 0.

```rust
fn main() {
    let items = vec!["a", "b"];

    if items.len() < 3 {
        panic!("expected three items, got {}", items.len());
    }
}
```

Bạn đã gặp panic ngầm: truy cập quá cuối vector, hoặc cắt chuỗi giữa một ký tự. Chia số nguyên cho 0 cũng panic.

Hãy panic khi chạy tiếp là sai và không người gọi nào khôi phục được, ví dụ khi một bất biến trong code của bạn bị phá. Đừng panic vì thứ người dùng hay hệ thống khác gây ra được. Trong web server, panic ở một handler thường chỉ làm chết task của request đó, nhưng người dùng vẫn nhận một kết nối hỏng thay vì câu trả lời rõ ràng.

## 3. Result: thành công hay lỗi đều là giá trị

`Result` là một enum bình thường của thư viện chuẩn:

```rust
enum Result<T, E> {
    Ok(T),
    Err(E),
}
```

`T` là kiểu của giá trị thành công, `E` là kiểu của lỗi. Hàm có thể thất bại thì nói ra ngay ở kiểu trả về:

```rust
use std::num::ParseIntError;

fn parse_id(raw: &str) -> Result<i64, ParseIntError> {
    raw.trim().parse::<i64>()
}

fn main() {
    match parse_id("42") {
        Ok(id) => println!("id {id}"),
        Err(err) => println!("bad id: {err}"),
    }

    match parse_id("abc") {
        Ok(id) => println!("id {id}"),
        Err(err) => println!("bad id: {err}"),
    }
}
```

Lời gọi thứ hai in `bad id: invalid digit found in string`. Muốn lấy được con số thì phải đi qua enum, nên không thể quên trường hợp lỗi.

## 4. Xử lý một Result

`match` cho thấy cả hai nhánh, nhưng có công cụ ngắn hơn cho các trường hợp hay gặp.

| Method | Với `Ok(v)` | Với `Err(e)` |
|---|---|---|
| `unwrap()` | trả `v` | panic |
| `expect("msg")` | trả `v` | panic kèm thông báo của bạn |
| `unwrap_or(d)` | trả `v` | trả giá trị mặc định `d` |
| `unwrap_or_else(f)` | trả `v` | gọi `f` với lỗi |
| `map(f)` | `Ok(f(v))` | giữ nguyên |
| `map_err(f)` | giữ nguyên | `Err(f(e))` |
| `ok()` | `Some(v)` | `None` |

```rust
fn main() {
    let port: u16 = "80x".parse().unwrap_or(3000);
    println!("{port}");

    let id: Result<i64, String> = "7"
        .parse::<i64>()
        .map_err(|e| format!("bad id: {e}"));
    println!("{id:?}");
}
```

`unwrap` và `expect` ổn trong test, ví dụ viết nhanh, và chỗ bạn chứng minh được giá trị chắc chắn có. Trên đường chạy production, mỗi cái là một khả năng crash. Nên dùng `expect` với một câu giải thích vì sao nó không bao giờ hỏng.

```bughunt
{"question":"Hàm này hứa báo input sai cho người gọi. Dòng nào phá lời hứa đó?","code":"fn read_port(raw: &str) -> Result<u16, String> {\n    let port: u16 = raw.trim().parse().unwrap();\n\n    Ok(port)\n}","bugs":[2],"explanation":"unwrap panic với input như \"abc\", nên người gọi không bao giờ nhận được Err. Chữ ký hàm nói rằng lỗi phải được trả về.","fix":"let port: u16 = raw\n    .trim()\n    .parse()\n    .map_err(|e| format!(\"bad port: {e}\"))?;"}
```

## 5. Toán tử ?

Đa số hàm không tự sửa được lỗi; chúng nên đẩy lỗi lên cho người gọi. Viết `match` mỗi lần thì rườm, nên Rust có `?`.

```rust
use std::fs;
use std::io;

fn first_line(path: &str) -> Result<String, io::Error> {
    let text = fs::read_to_string(path)?; // Err thì trả về ngay

    Ok(text.lines().next().unwrap_or("").to_string())
}

fn main() {
    println!("{:?}", first_line("notes.txt"));
}
```

`expr?` nghĩa là: nếu giá trị là `Ok` thì lấy ra và chạy tiếp; nếu là `Err` thì thoát hàm với lỗi đó. Trước khi trả về, `?` đổi lỗi sang kiểu lỗi của hàm thông qua trait `From`.

```predict
{"question":"Chương trình này in gì, theo thứ tự nào?","code":"use std::num::ParseIntError;\n\nfn double(s: &str) -> Result<i64, ParseIntError> {\n    let n: i64 = s.parse()?;\n    println!(\"parsed\");\n\n    Ok(n * 2)\n}\n\nfn main() {\n    println!(\"{:?}\", double(\"4\"));\n    println!(\"{}\", double(\"x\").is_err());\n}","options":["parsed, Ok(8), true","parsed, Ok(8), parsed, true","Ok(8), parsed, true","parsed, 8, false"],"answer":0,"explanation":"Với \"4\", hàm in parsed trước khi main in được kết quả. Với \"x\", ? thoát sớm nên parsed không được in lần nữa."}
```

`?` chỉ dùng được trong hàm có kiểu trả về chứa được thất bại đó. Nó cũng chạy với `Option` trong hàm trả `Option`. Hai loại không trộn trực tiếp: đổi `Option` thành `Result` bằng `ok_or(...)` trước.

> **Lỗi hay gặp:** dùng `?` trong `fn main()` không có kiểu trả về. Hãy khai báo `fn main() -> Result<(), Box<dyn std::error::Error>>` và kết thúc bằng `Ok(())`.

## 6. Kiểu lỗi của riêng bạn

Một hàm thường thất bại theo nhiều cách. Enum liệt kê các cách đó, và người gọi `match` được trên chúng.

```rust
use std::{fmt, num::ParseIntError};

#[derive(Debug)]
enum IdError {
    Empty,
    NotANumber(ParseIntError),
}

impl fmt::Display for IdError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Empty => write!(f, "id is empty"),
            Self::NotANumber(e) => write!(f, "id is not a number: {e}"),
        }
    }
}

impl std::error::Error for IdError {}

impl From<ParseIntError> for IdError {
    fn from(e: ParseIntError) -> Self {
        Self::NotANumber(e)
    }
}

fn parse_id(raw: &str) -> Result<i64, IdError> {
    if raw.is_empty() {
        return Err(IdError::Empty);
    }

    Ok(raw.parse()?)
}

fn main() {
    println!("{:?}", parse_id(""));
    println!("{:?}", parse_id("9"));
}
```

Một kiểu lỗi tốt cài ba thứ: `Debug` cho lập trình viên, `Display` cho thông báo đọc được, và trait `Error`. Phần cài `From` là thứ cho phép `?` biến `ParseIntError` thành `IdError`.

## 7. thiserror: bớt code lặp

Phần lớn đoạn trên là code máy móc. Crate `thiserror` sinh ra nó từ các attribute.

```toml
[dependencies]
thiserror = "2"
```

```rust
use std::num::ParseIntError;
use thiserror::Error;

#[derive(Debug, Error)]
enum IdError {
    #[error("id is empty")]
    Empty,
    #[error("id is not a number")]
    NotANumber(#[from] ParseIntError),
}
```

`#[error("...")]` viết phần cài `Display`. `#[from]` viết phép chuyển `From` và đồng thời ghi lỗi gốc làm *source*, nên nó không bị mất. Thông báo dùng được các field, ví dụ `{0}` cho field đầu của variant.

## 8. anyhow: dành cho ứng dụng

Đôi khi không người gọi nào phân nhánh theo loại lỗi. Chương trình chỉ cần thêm ngữ cảnh rồi báo ra. Crate `anyhow` cho một kiểu lỗi nhận được mọi lỗi chuẩn.

```rust
use anyhow::{bail, Context, Result};

fn load_port(path: &str) -> Result<u16> {
    let text = std::fs::read_to_string(path)
        .with_context(|| format!("cannot read {path}"))?;
    let port: u16 = text.trim().parse().context("port is not a number")?;

    if port == 0 {
        bail!("port must not be 0");
    }

    Ok(port)
}

fn main() {
    if let Err(err) = load_port("port.txt") {
        eprintln!("{err:#}");
    }
}
```

`anyhow::Result<T>` là viết tắt của `Result<T, anyhow::Error>`. `context` bọc lỗi bằng một câu nói bạn đang làm gì, và `{err:#}` in cả chuỗi nguyên nhân trên một dòng.

```scenario
{"situation":"Bạn phát hành một crate nhỏ đọc file cấu hình. Người dùng muốn xử lý khác nhau giữa thiếu khoá và giá trị sai định dạng. Bạn chọn thiết kế lỗi nào?","choices":[{"label":"Một enum derive bằng thiserror","outcome":"Người dùng match được theo variant và thông báo nào cũng dễ đọc.","tradeoff":"Bạn phải giữ tập variant ổn định khi crate phát triển.","verdict":"best"},{"label":"anyhow::Error ở mọi nơi","outcome":"Viết rất nhanh, nhưng người dùng không match được nguyên nhân nếu không downcast.","tradeoff":"Ổn bên trong ứng dụng, vướng víu khi làm giao diện công khai.","verdict":"ok"},{"label":"Panic với thông báo rõ","outcome":"Một file sai của người dùng làm crash chương trình đang dùng crate của bạn.","tradeoff":"Người gọi mất cơ hội khôi phục hoặc hiện thông báo thân thiện.","verdict":"bad"}]}
```

Quy tắc hay dùng: `thiserror` cho thư viện và cho lỗi sẽ có người soi, `anyhow` cho tầng trên cùng của ứng dụng.

## 9. Lỗi trong taskboard

Server định nghĩa một enum cho mọi cách một request có thể thất bại:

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

Nó kết hợp cả hai crate: `thiserror` cho các variant client được thấy, và một `anyhow::Error` bên trong `Internal` cho mọi thứ bất ngờ. Hai phần cài `From` nhỏ chuyển `sqlx::Error` và `TitleError`, nên handler chỉ việc viết `?`.

Phần cài `IntoResponse` ánh xạ mỗi variant sang một HTTP status. Với `Internal`, chi tiết được ghi log còn client chỉ nhận dòng chữ `internal error`. Điều này quan trọng về bảo mật: thông báo của database có thể lộ tên bảng và câu query.

```flow
{"title":"Tiêu đề rỗng đi ngược về người dùng","actors":["Browser","Handler","Validator","ApiError"],"steps":[{"from":0,"to":1,"label":"POST tiêu đề rỗng","note":"Handler create nhận body JSON."},{"from":1,"to":2,"label":"validate_title(..)","note":"Luật dùng chung trim văn bản rồi kiểm tra độ dài."},{"from":2,"to":1,"label":"Err(TitleError::Empty)","note":"Thất bại là một giá trị trả về bình thường."},{"from":1,"to":3,"label":"? đổi kiểu qua From","note":"TitleError thành ApiError::BadRequest và handler thoát sớm."},{"from":3,"to":0,"label":"400 kèm thông báo lỗi","note":"into_response chọn status và dựng body JSON."}]}
```

Front end và code desktop thì dùng `Result<T, String>`: ở đó việc duy nhất của lỗi là được hiện cho người xem, nên `map_err(|e| e.to_string())` là đủ.

## 10. Ý chính

- Bug thì panic; thất bại dự liệu được thì trả `Result`.
- `unwrap` và `expect` panic khi gặp `Err`, chỉ dùng cho test và trường hợp chứng minh được.
- `?` thoát sớm khi `Err` và đổi kiểu lỗi qua `From`.
- Lỗi tự định nghĩa là enum có `Debug`, `Display` và `Error`; `thiserror` viết hộ phần lớn.
- `anyhow` hợp với code ứng dụng chỉ thêm ngữ cảnh rồi báo lỗi.
- Đừng gửi chi tiết lỗi nội bộ cho client; hãy ghi log.
