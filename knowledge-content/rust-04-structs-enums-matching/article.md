# Struct, enum và pattern matching

## 1. Vì sao cần kiểu của riêng bạn

Đến giờ bạn đã dùng số, chuỗi, tuple và mảng. Chương trình thật nói về công việc, người dùng và lỗi. Rust cho bạn hai công cụ để mô tả chúng:

- **struct** nói rằng "giá trị có tất cả các phần này"
- **enum** nói rằng "giá trị là đúng một trong các trường hợp này"

Trong JavaScript bạn sẽ dùng object literal và một trường chuỗi `type`; trong Python là class hoặc dataclass. Khác biệt là trình biên dịch Rust biết mọi trường và mọi trường hợp, và kiểm tra rằng bạn đã xử lý chúng.

Một kiểu tốt khiến chương trình sai trở nên khó viết. Nếu người dùng không thể tồn tại mà thiếu email, kiểu không nên cho phép điều đó. Nếu một request có thể thất bại theo năm cách, kiểu nên liệt kê năm cách. Khi đó bạn viết ít code kiểm tra những tình huống không bao giờ xảy ra, và người đọc hiểu quy tắc ngay từ định nghĩa.

## 2. Định nghĩa và tạo struct

Kiểu trung tâm của ứng dụng mẫu là một struct:

```rust
pub struct Task {
    pub id: i64,
    pub title: String,
    pub done: bool,
    pub created_at: String,
}
```

`pub` cho phép code ngoài module nhìn thấy struct và từng trường. Bạn tạo giá trị bằng cách nêu đủ mọi trường. Không có object dựng dở với các thuộc tính `undefined`.

```rust
let title = String::from("buy milk");

let task = Task {
    id: 1,
    title,                       // shorthand for title: title
    done: false,
    created_at: String::from("2026-01-05T09:00:00Z"),
};

let finished = Task { done: true, ..task };
```

Phần `..task` là **struct update syntax**: lấy các trường còn lại từ `task`. Nó tuân theo quy tắc ownership, nên hai trường `String` bị move sang `finished`.

```bughunt
{"question":"Hai dòng nào khiến đoạn này không biên dịch được?","code":"struct Task { title: String, done: bool }\nfn main() {\n    let task = Task { title: \"milk\", done: false };\n    task.done = true;\n    println!(\"{}\", task.title);\n}","bugs":[3,4],"explanation":"Dòng 3 đưa &str vào trường kiểu String (E0308). Dòng 4 sửa trường của một biến không có mut (E0594). Tính mutable thuộc về cả biến, không thuộc từng trường.","fix":"let mut task = Task { title: \"milk\".to_string(), done: false };"}
```

Còn hai dạng khác. **Tuple struct** có các trường không tên; ứng dụng mẫu dùng `pub struct AuthUser(pub i64);` để id người dùng không bị lẫn với số bất kỳ. **Unit struct** không có trường nào.

## 3. Phương thức với impl

Dữ liệu khai báo trong struct. Hành vi nằm trong khối `impl`:

```rust
struct Counter {
    hits: u32,
}

impl Counter {
    fn new() -> Self {
        Self { hits: 0 }
    }

    fn get(&self) -> u32 {
        self.hits
    }

    fn bump(&mut self) {
        self.hits += 1;
    }
}

let mut counter = Counter::new();
counter.bump();
println!("{}", counter.get());
```

Tham số đầu tiên cho biết phương thức dùng giá trị thế nào:

| Receiver | Ý nghĩa | Sau lời gọi |
|---|---|---|
| `&self` | đọc | bạn vẫn giữ |
| `&mut self` | sửa | bạn vẫn giữ, đã thay đổi |
| `self` | tiêu thụ | giá trị đã bị move |

`Self` nghĩa là "kiểu của khối impl này". Hàm không có `self`, như `new`, là **associated function**, gọi bằng `::`. Rust không có constructor: `new` chỉ là thói quen đặt tên.

## 4. In và so sánh: derive

Struct mới không in hay so sánh được cho tới khi bạn yêu cầu. **Derive** nhờ trình biên dịch viết phần code hiển nhiên:

```rust
#[derive(Debug, Clone, PartialEq)]
struct Point {
    x: i32,
    y: i32,
}

let a = Point { x: 1, y: 2 };
let b = a.clone();

println!("{a:?}");          // Point { x: 1, y: 2 }
println!("{}", a == b);     // true
```

`Debug` bật `{:?}` cho lập trình viên, `Clone` thêm `.clone()`, `PartialEq` thêm `==`. Trong ứng dụng mẫu, `Task` còn derive `Serialize` và `Deserialize` để đổi qua lại với JSON; phần đó thuộc chủ đề 12. Trait được giải thích ở chủ đề 7.

> **Lỗi hay gặp:** in struct bằng `{}` rồi gặp ``error[E0277]: `Point` doesn't implement `std::fmt::Display` ``. Hãy derive `Debug` rồi dùng `{:?}`.

## 5. Enum mang dữ liệu

Enum liệt kê các trường hợp có thể, gọi là **variant**. Khác enum ở đa số ngôn ngữ, mỗi variant có thể mang dữ liệu riêng:

```rust
enum Command {
    Add(String),
    Finish { id: i64 },
    List,
}

let next = Command::Add(String::from("buy milk"));
```

Ứng dụng mẫu mô tả mọi thứ có thể sai với tiêu đề, và với request, bằng enum:

```rust
pub enum TitleError {
    Empty,
    TooLong,
}
```

`ApiError` có các variant như `BadRequest(String)`, `NotFound` và `EmailTaken`. Hàm trả về nó không thể thất bại theo cách nằm ngoài danh sách.

## 6. Option thay cho null

Rust không có `null`. Giá trị có thể vắng mặt mang kiểu `Option<T>`, một enum bình thường trong thư viện chuẩn:

```rust
enum Option<T> {
    Some(T),
    None,
}
```

`UpdateTask` dùng nó để client đổi một trường và giữ nguyên trường kia:

```rust
pub struct UpdateTask {
    pub title: Option<String>,
    pub done: Option<bool>,
}
```

`Option<i32>` không phải `i32`, nên bạn không thể lỡ tay cộng vào nó. Trước hết phải quyết định `None` nghĩa là gì:

```rust
let page: Option<u32> = None;

let shown = page.unwrap_or(1);                 // 1
let next = page.map(|p| p + 1);                // None
let checked = page.ok_or("page is missing");   // Err(..)
```

> **Lỗi hay gặp:** gọi `unwrap()` để lấy giá trị ra. Gặp `None` nó sẽ panic. Chấp nhận được trong test và thử nghiệm nhanh, không nên có trong server đang xử lý request.

## 7. match

`match` so một giá trị với các **pattern** từ trên xuống và chạy nhánh đầu tiên khớp. Pattern có thể lấy dữ liệu ra khỏi variant:

```rust
match next {
    Command::Add(title) => println!("add {title}"),
    Command::Finish { id } if id > 0 => println!("finish {id}"),
    Command::Finish { .. } => println!("bad id"),
    Command::List => println!("list"),
}
```

```predict
{"question":"Khoảng thứ hai và thứ ba đều chứa 3. Chương trình in gì?","code":"fn main() {\n    let open = 3;\n\n    let label = match open {\n        0 => \"none\",\n        1..=3 => \"few\",\n        3..=9 => \"several\",\n        _ => \"many\",\n    };\n\n    println!(\"{label}\");\n}","options":["few","several","Không biên dịch được: pattern chồng nhau","few rồi several"],"answer":0,"explanation":"Các nhánh được thử từ trên xuống và chỉ nhánh khớp đầu tiên chạy. Trình biên dịch cảnh báo đầu mút bị trùng nhưng vẫn build."}
```

`match` phải **exhaustive** (đầy đủ): mọi giá trị có thể đều cần một nhánh. Thiếu một variant là lỗi E0004. `_` bắt mọi trường hợp còn lại, còn `|` ghép các lựa chọn.

`match` cũng là biểu thức. Ứng dụng mẫu đổi lỗi thành status code theo cách này:

```rust
let status = match &self {
    Self::BadRequest(_) => StatusCode::BAD_REQUEST,
    Self::BadCredentials | Self::Unauthorized => StatusCode::UNAUTHORIZED,
    Self::NotFound => StatusCode::NOT_FOUND,
    Self::EmailTaken => StatusCode::CONFLICT,
    Self::Internal(err) => {
        tracing::error!("{err:#}");
        StatusCode::INTERNAL_SERVER_ERROR
    }
};
```

Match trên `&self` là mượn, nên lỗi không bị tiêu thụ và sau đó vẫn chuyển được thành thông báo.

## 8. if let và let else

Khi chỉ quan tâm một trường hợp, `match` đầy đủ trở nên rườm rà. **`if let`** chạy khối lệnh nếu pattern khớp:

```rust
let nickname = Some("Lan");

if let Some(name) = nickname {
    println!("hi {name}");
} else {
    println!("hi there");
}
```

**`let else`** có hình dạng ngược lại: gán được giá trị, hoặc rời đi. Khối `else` bắt buộc phải thoát bằng `return`, `break`, `continue` hoặc panic:

```rust
fn show(raw: &str) {
    let Ok(id) = raw.parse::<i64>() else {
        println!("not a number");
        return;
    };

    println!("task {id}");
}
```

Luồng thành công không bị thụt vào, giống guard clause trong JavaScript. Khi chỉ cần câu trả lời có hay không, còn có macro `matches!`:

```rust
let is_add = matches!(next, Command::Add(_));
```

## 9. Mô hình hoá trạng thái bằng kiểu

Chọn struct hay enum quyết định những sai lầm nào có thể xảy ra.

```scenario
{"situation":"Một công việc có thể đang mở, đang làm kèm người phụ trách, hoặc đã xong kèm ngày hoàn thành. Bạn đang thiết kế kiểu trong Rust.","choices":[{"label":"Enum, mỗi variant giữ dữ liệu riêng","outcome":"Công việc đang mở không có người phụ trách hay ngày, vì ở đó các trường này không tồn tại.","tradeoff":"Đọc dữ liệu phải match, và thêm trạng thái thì phải sửa mọi match.","verdict":"best"},{"label":"Struct có hai trường Option và cờ done","outcome":"Chạy ổn chừng nào mọi nơi gọi giữ các trường nhất quán.","tradeoff":"Vẫn tạo được công việc đã xong mà thiếu ngày, hoặc đang mở mà có ngày, nên phải kiểm tra lúc chạy.","verdict":"ok"},{"label":"Struct với trường status kiểu String","outcome":"Viết dễ và gõ sai cũng dễ.","tradeoff":"Giá trị như \"Done\" hay \"dnoe\" vẫn biên dịch và chỉ sai về hành vi.","verdict":"bad"}]}
```

Trang web của ứng dụng mẫu làm điều này ở quy mô nhỏ: token đã lưu là `Option<String>`, và một `match` chọn giữa bảng công việc và form đăng nhập. Không có cách nào hiện bảng mà thiếu token.

```rust
match token.get() {
    Some(current) => view! { <Board token=current session=token /> }.into_any(),
    None => view! { <SignIn session=token /> }.into_any(),
}
```

Chưa cần lo phần `view!`; chủ đề 16 sẽ giải thích.

## 10. Tóm tắt

- Struct gom các trường cùng tồn tại; enum là một trong nhiều variant, mỗi variant có dữ liệu riêng.
- `impl` thêm phương thức; `&self`, `&mut self` và `self` cho biết đọc, sửa hay tiêu thụ.
- `derive` cung cấp `Debug`, `Clone`, `PartialEq` và hơn nữa.
- `Option<T>` thay cho null, và trình biên dịch bắt bạn xử lý `None`.
- `match` phải đầy đủ và chạy nhánh khớp đầu tiên; `if let` và `let else` là dạng ngắn.
- Hãy chọn kiểu khiến trạng thái vô lý không thể tạo ra được.
