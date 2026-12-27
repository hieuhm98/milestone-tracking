# Trait, generic và lifetime

## 1. Chia sẻ hành vi khi không có class

Rust không có class và không có kế thừa. Nó có ba công cụ, kết hợp lại giúp bạn viết code một lần rồi dùng cho nhiều kiểu:

- **Trait** mô tả hành vi mà một kiểu có thể có.
- **Generic** cho hàm hoặc struct làm việc với kiểu do người gọi chọn.
- **Lifetime** mô tả một reference còn hợp lệ trong bao lâu.

Trait gần giống `interface` của TypeScript hay protocol của Python, với một khác biệt: một kiểu không tự khớp trait chỉ vì có đúng method. Phải có người viết `impl Trait for Type`.

| Khái niệm | TypeScript | Rust |
|---|---|---|
| Hành vi dùng chung | `interface` | `trait` |
| Tham số kiểu | `function f<T>()` | `fn f<T>()` |
| Ràng buộc | `T extends Named` | `T: Named` |
| Reference sống bao lâu | garbage collector | lifetime |

## 2. Định nghĩa và cài trait

Trait liệt kê chữ ký method. Nó cũng có thể cho sẵn thân mặc định mà các kiểu được hưởng, trừ khi tự viết lại.

```rust
trait Summary {
    fn title(&self) -> String;

    fn summary(&self) -> String {
        format!("Task: {}", self.title())
    }
}

struct Task {
    name: String,
}

impl Summary for Task {
    fn title(&self) -> String {
        self.name.clone()
    }
}

fn main() {
    let task = Task { name: "buy milk".into() };

    println!("{}", task.summary());
}
```

```predict
{"question":"Chương trình này in ra gì?","code":"trait Greet {\n    fn name(&self) -> String;\n\n    fn hello(&self) -> String {\n        format!(\"Hello, {}\", self.name())\n    }\n}\n\nstruct An;\nstruct Bot;\n\nimpl Greet for An {\n    fn name(&self) -> String { \"An\".into() }\n}\n\nimpl Greet for Bot {\n    fn name(&self) -> String { \"R2\".into() }\n    fn hello(&self) -> String { \"beep\".into() }\n}\n\nfn main() {\n    println!(\"{} / {}\", An.hello(), Bot.hello());\n}","options":["Hello, An / beep","Hello, An / Hello, R2","beep / beep","Không biên dịch được"],"answer":0,"explanation":"An chỉ cài name nên nhận hello mặc định. Bot tự viết hello, thay bản mặc định cho riêng Bot."}
```

Bạn cài được trait của mình cho kiểu của crate khác, và trait của crate khác cho kiểu của mình. Bạn không cài được trait ngoại cho kiểu ngoại. **Orphan rule** này ngăn hai crate đưa ra hai phần cài xung đột nhau.

## 3. Derive và các trait chuẩn

Nhiều trait được compiler sinh giúp qua `#[derive]`:

```rust
#[derive(Debug, Clone, Default, PartialEq)]
struct Settings {
    name: String,
    retries: u32,
}

fn main() {
    let a = Settings::default();
    let mut b = a.clone();

    b.retries = 3;
    println!("{b:?} equal: {}", a == b);
}
```

| Trait | Cho bạn |
|---|---|
| `Debug` | in bằng `{:?}` |
| `Clone` / `Copy` | nhân bản tường minh hoặc ngầm |
| `PartialEq` | `==` và `!=` |
| `Default` | một giá trị rỗng hợp lý |
| `Display` | in bằng `{}`, phải tự viết |
| `From` | chuyển kiểu; cài nó là có luôn `Into` |

Derive chỉ được khi mọi field cũng cài trait đó. Crate ngoài thêm derive riêng, ví dụ `Serialize` của `serde`.

## 4. Hàm và kiểu generic

Không có generic thì mỗi kiểu phải viết một hàm. Tham số kiểu xoá đi sự lặp lại:

```rust
fn largest<T: PartialOrd + Copy>(items: &[T]) -> Option<T> {
    let mut best = *items.first()?;

    for &item in items {
        if item > best {
            best = item;
        }
    }

    Some(best)
}

fn main() {
    println!("{:?}", largest(&[3, 9, 2]));
    println!("{:?}", largest(&['a', 'z', 'q']));
}
```

`Vec<T>`, `Option<T>` và `Result<T, E>` là các kiểu generic bạn đã dùng. Bạn tự định nghĩa được, ví dụ `struct Page<T> { items: Vec<T>, total: usize }`.

Compiler tạo một bản chuyên biệt của code generic cho mỗi kiểu cụ thể được dùng. Việc này gọi là **monomorphization**. Lúc chạy không tốn thêm gì, nhưng thời gian biên dịch và kích thước file nhị phân tăng.

## 5. Trait bound, impl Trait và where

Bên trong hàm generic, bạn chỉ dùng được những gì bound cam kết. Trong `largest`, `PartialOrd` cho phép `>` còn `Copy` cho phép lấy giá trị ra khỏi slice. Bỏ một bound là hàm không biên dịch nữa.

Có vài cách viết cùng một yêu cầu:

```rust
use std::fmt::Display;

fn show<T: Display>(item: T) {
    println!("{item}");
}

fn show_short(item: impl Display) {
    println!("{item}");
}

fn show_pair<A, B>(a: A, b: B)
where
    A: Display,
    B: Display + Clone,
{
    println!("{a} {}", b.clone());
}

fn main() {
    show(1);
    show_short("two");
    show_pair(3, "four");
}
```

`impl Display` ở tham số là cách viết tắt cho một tham số kiểu không tên. Ở vị trí trả về, `fn app() -> impl Display` nghĩa là "một kiểu duy nhất nào đó cài `Display` mà tôi không gọi tên". Nó không thể trả hai kiểu khác nhau từ hai nhánh.

> **Lỗi hay gặp:** tưởng tham số generic có những method chưa ai cam kết. Nếu lỗi báo không tìm thấy method hay toán tử cho `T`, hãy thêm trait bound cung cấp nó.

## 6. Static dispatch và dynamic dispatch

Generic là **static dispatch**: compiler biết kiểu cụ thể và gọi method trực tiếp. Đôi khi bạn cần giá trị thuộc nhiều kiểu nằm chung một chỗ, ví dụ danh sách các kênh thông báo. **Trait object**, viết là `dyn Trait`, làm được điều đó.

```rust
trait Notify {
    fn send(&self, text: &str);
}

struct Email;
struct Console;

impl Notify for Email {
    fn send(&self, text: &str) {
        println!("email: {text}");
    }
}

impl Notify for Console {
    fn send(&self, text: &str) {
        println!("console: {text}");
    }
}

fn main() {
    let channels: Vec<Box<dyn Notify>> = vec![Box::new(Email), Box::new(Console)];

    for channel in &channels {
        channel.send("task done");
    }
}
```

`Box` đưa từng giá trị lên heap, nên mọi phần tử cùng kích thước. Method được tra lúc chạy qua một bảng con trỏ. Không phải trait nào cũng dùng được kiểu này: ví dụ trait có method generic thì không *dyn compatible*.

```scenario
{"situation":"Một app gửi tin qua mọi kênh người dùng đã bật. Tập kênh được đọc từ file cấu hình lúc khởi động, lẫn email, console và chat. Bạn lưu các kênh thế nào?","choices":[{"label":"Vec<Box<dyn Notify>>","outcome":"Kiểu nào trộn với nhau cũng nằm chung danh sách, thêm kênh mới chỉ cần impl.","tradeoff":"Mỗi kênh một lần cấp phát heap và gọi gián tiếp, ở đây đều không đáng kể.","verdict":"best"},{"label":"Struct generic App<T: Notify>","outcome":"Nhanh, nhưng một App chỉ chứa được một kiểu kênh cụ thể.","tradeoff":"Không diễn tả được danh sách hỗn hợp chọn lúc chạy.","verdict":"bad"},{"label":"Một enum, mỗi kênh một variant","outcome":"Chạy tốt và không cần box khi danh sách kênh là đóng.","tradeoff":"Thêm kênh là phải sửa enum và mọi match trên nó.","verdict":"ok"}]}
```

## 7. Lifetime: vì sao tồn tại

Reference không bao giờ được sống lâu hơn giá trị nó trỏ tới. Compiler kiểm tra bằng cách so **lifetime**, tức các vùng code mà reference còn hợp lệ. Thường thì nó tự suy ra.

```rust
fn main() {
    let title;

    {
        let text = String::from("report");
        title = &text;
    } // text bị drop ở đây

    println!("{title}"); // lỗi: borrowed value does not live long enough
}
```

Ở ngôn ngữ có garbage collector, chuỗi sẽ còn sống. Ở C, chương trình sẽ đọc vùng nhớ đã giải phóng. Rust từ chối biên dịch.

## 8. Chú thích lifetime

Khi hàm trả về một reference và nhận vào vài reference, compiler không đoán được kết quả đến từ đầu vào nào. Bạn nói cho nó bằng một tham số lifetime như `'a`:

```rust
fn longer<'a>(a: &'a str, b: &'a str) -> &'a str {
    if a.len() >= b.len() {
        a
    } else {
        b
    }
}

fn main() {
    let x = String::from("alpha");
    let y = "be";

    println!("{}", longer(&x, y));
}
```

Chú thích này không làm thứ gì sống lâu hơn. Nó phát biểu một quan hệ: kết quả chỉ hợp lệ khi cả hai đầu vào còn hợp lệ.

```bughunt
{"question":"Compiler báo dòng nào đang mượn một giá trị không sống đủ lâu?","code":"fn longer<'a>(a: &'a str, b: &'a str) -> &'a str {\n    if a.len() >= b.len() { a } else { b }\n}\n\nfn main() {\n    let first = String::from(\"long title\");\n    let result;\n    {\n        let second = String::from(\"short\");\n        result = longer(&first, &second);\n    }\n    println!(\"{result}\");\n}","bugs":[10],"explanation":"result có thể trỏ vào một trong hai đối số, nên không dùng được sau khi second bị drop. Compiler báo phép mượn ở dòng 10, dù lúc chạy thì first mới là thứ được trả về."}
```

Khi chỉ có một reference đầu vào, hoặc có `&self`, compiler tự điền lifetime (**elision**), vì thế phần lớn code không có chú thích nào. Struct lưu reference thì cần: `struct Parser<'a> { input: &'a str }`.

`'static` nghĩa là reference hợp lệ suốt chương trình, như chuỗi literal. Khi phân vân, hãy lưu `String` có sở hữu trong struct.

## 9. Trait và generic trong taskboard

Web client đọc mọi loại response bằng một hàm generic:

```rust
async fn read<T: DeserializeOwned>(response: Response) -> Result<T, String> {
    if response.ok() {
        return response.json().await.map_err(|e| e.to_string());
    }

    Err(failure(response).await)
}
```

Kiểu trả về mà người gọi mong đợi quyết định `T` là gì: `Task`, `Vec<Task>` hay `AuthResponse`. `DeserializeOwned` nói rằng giá trị sở hữu dữ liệu của nó và không mượn gì từ response, thứ đã không còn khi người gọi dùng đến.

Server cài các trait do thư viện định nghĩa. `IntoResponse` biến `ApiError` thành phản hồi HTTP. `FromRequestParts` biến `AuthUser` thành thứ handler có thể yêu cầu như một tham số:

```rust
impl FromRequestParts<AppState> for AuthUser {
    type Rejection = ApiError;

    async fn from_request_parts(parts: &mut Parts, state: &AppState) -> Result<Self, Self::Rejection> {
        // đọc Bearer token, kiểm tra, trả về user id
    }
}
```

`type Rejection` là **associated type**: phần cài chọn nó một lần, nên người gọi không bao giờ phải chỉ định. Lifetime cũng xuất hiện ở front end, nơi một closure nhận `path: &'static str` vì request chạy sau khi handler của cú click đã trả về.

## 10. Ý chính

- Trait khai báo hành vi; kiểu tham gia bằng `impl Trait for Type`.
- `#[derive]` sinh các phần cài phổ biến như `Debug`, `Clone`, `PartialEq`.
- Bound như `T: Display` nói hàm generic được làm gì với `T`.
- Generic được biên dịch riêng cho từng kiểu; `dyn Trait` chọn method lúc chạy.
- Lifetime mô tả quan hệ giữa các reference; nó không kéo dài đời sống của giá trị.
- Trong struct, ưu tiên kiểu có sở hữu cho đến khi việc mượn rõ ràng đáng làm.
