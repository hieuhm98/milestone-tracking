# Closure, Iterator và Smart Pointer

Mở `server/src/tasks.rs` trong ứng dụng mẫu taskboard, bạn sẽ thấy `rows.into_iter().map(to_task).collect()`. Mở `auth.rs`, bạn thấy `move || { ... }` được đưa sang một thread khác. Mở `lib.rs`, JWT secret có kiểu `Arc<str>`. Bài này giải thích ba công cụ đó: hàm có thể truyền đi, chuỗi xử lý dữ liệu, và các kiểu con trỏ bổ sung thêm khả năng cho ownership thông thường.

## 1. Closure: hàm bắt giữ biến xung quanh

**Closure** là hàm không tên, dùng được các biến ở nơi nó được viết ra. Tham số nằm giữa hai dấu gạch đứng, kiểu thường được suy luận.

```rust
fn main() {
    let limit = 120;
    let fits = |title: &str| title.chars().count() <= limit;

    println!("{}", fits("buy milk")); // true
}
```

Nếu bạn biết arrow function của JavaScript hay `lambda` của Python thì ý tưởng này quen thuộc. Có hai điểm khác. Closure của Rust có thể có thân nhiều câu lệnh, và compiler quyết định **cách** bắt giữ từng biến theo đúng luật borrowing bạn đã học:

- thân chỉ đọc biến thì biến được mượn bất biến;
- thân sửa biến thì biến được mượn khả biến;
- thân cần sở hữu biến (ví dụ trả nó ra hoặc drop nó) thì biến được move vào.

Ứng dụng mẫu dùng closure để chuyển đổi lỗi. Trong `auth.rs`, `.map_err(|_| ApiError::Unauthorized)` bỏ lỗi của thư viện và trả lỗi của mình. Tên một hàm thường cũng dùng được ở chỗ cần closure: `.map(to_task)` trong `tasks.rs` truyền chính hàm đó.

## 2. Fn, FnMut, FnOnce và `move`

Mỗi closure có một kiểu riêng không đặt tên được. Hàm nhận closure mô tả yêu cầu của nó bằng một trong ba trait.

| Trait | Được gọi thế nào | Thân điển hình |
|---|---|---|
| `Fn` | nhiều lần, không sửa biến bắt giữ | đọc một giá trị |
| `FnMut` | nhiều lần, cần quyền truy cập độc quyền | tăng bộ đếm |
| `FnOnce` | chỉ bảo đảm một lần | giao đi một giá trị sở hữu |

Mọi closure đều hiện thực `FnOnce`. Nó hiện thực thêm `FnMut` nếu không bao giờ move biến bắt giữ ra ngoài, và thêm `Fn` nếu cũng không sửa biến nào.

```rust
fn apply_twice(mut step: impl FnMut()) {
    step();
    step();
}

fn main() {
    let mut count = 0;

    apply_twice(|| count += 1);
    println!("{count}"); // 2
}
```

Từ khóa `move` buộc closure nhận quyền sở hữu mọi thứ nó dùng. Bạn cần nó khi closure có thể sống lâu hơn hàm hiện tại, thường vì nó chạy trên thread khác. Việc băm mật khẩu trong `auth.rs` làm đúng như vậy:

```rust
let password = body.password;
let hash = tokio::task::spawn_blocking(move || {
    let salt = SaltString::generate(&mut OsRng);

    Argon2::default()
        .hash_password(password.as_bytes(), &salt)
        .map(|h| h.to_string())
})
.await
```

`password` được move vào closure, nên không reference nào có thể sống lâu hơn request.

> **Lỗi hay gặp:** nghĩ rằng `move` biến closure thành `FnOnce`. `move` chỉ quyết định giá trị đi **vào** bằng cách nào. Trait phụ thuộc vào việc thân closure làm gì với chúng sau đó.

## 3. Iterator là lazy

Iterator là bất cứ thứ gì có method `next`, trả về `Some(item)` cho tới khi trả về `None`. Các method như `map` và `filter` không chạy gì cả. Chúng bọc iterator này trong iterator khác và chờ tới khi có người hỏi lấy phần tử.

```predict
{"question":"Chương trình này in ra gì, theo thứ tự nào?","code":"fn main() {\n    let numbers = vec![1, 2, 3];\n    let doubled = numbers.iter().map(|n| {\n        println!(\"map {n}\");\n        n * 2\n    });\n\n    println!(\"built\");\n    let first: Vec<i32> = doubled.take(2).collect();\n    println!(\"{first:?}\");\n}","options":["map 1, map 2, map 3, built, [2, 4]","built, map 1, map 2, [2, 4]","built, map 1, map 2, map 3, [2, 4]","map 1, map 2, built, [2, 4]"],"answer":1,"explanation":"map chỉ mô tả công việc nên 'built' in ra trước. Sau đó collect kéo từng phần tử, và take(2) dừng sau hai phần tử, nên closure không bao giờ thấy số 3."}
```

Đây là khác biệt lớn nhất so với JavaScript, nơi `array.map(...)` tạo ngay một mảng mới. Generator của Python hoạt động khá giống iterator của Rust.

Tính lazy cho bạn hai thứ miễn phí. Một chuỗi dài chỉ duyệt dữ liệu **một lần**, không dựng danh sách tạm giữa các bước. Và phép tìm kiếm như `find` hay `any` dừng ngay khi đã biết câu trả lời.

Có ba cách phổ biến để bắt đầu chuỗi trên một `Vec<T>`:

| Lời gọi | Kiểu phần tử | Vector sau đó |
|---|---|---|
| `v.iter()` | `&T` | vẫn dùng được |
| `v.iter_mut()` | `&mut T` | vẫn dùng được, phần tử có thể đã đổi |
| `v.into_iter()` | `T` | đã bị move, không còn |

## 4. Adapter và consumer

**Adapter** trả về một iterator khác. **Consumer** kéo cả chuỗi chạy và cho ra giá trị cuối. Không có consumer thì không có gì xảy ra, và compiler sẽ cảnh báo khi bạn quên.

| Adapter (lazy) | Consumer (chạy chuỗi) |
|---|---|
| `map`, `filter`, `filter_map` | `collect`, `for_each` |
| `take`, `skip`, `enumerate` | `count`, `sum`, `max` |
| `zip`, `chain`, `rev` | `find`, `any`, `all`, `fold` |

```rust
fn main() {
    let raw = ["  buy milk ", "", "write tests"];

    let titles: Vec<String> = raw
        .iter()
        .map(|t| t.trim())
        .filter(|t| !t.is_empty())
        .map(str::to_owned)
        .collect();

    println!("{titles:?}"); // ["buy milk", "write tests"]
}
```

`collect` dựng được nhiều loại container: `Vec`, `String`, `HashMap`. Compiler không đoán được bạn muốn loại nào, nên bạn phải ghi ra, ở khai báo biến hoặc viết `collect::<Vec<_>>()`.

Nó cũng gom được thành `Result`. Nếu mọi phần tử là `Ok`, bạn nhận `Ok` chứa tất cả giá trị. Gặp `Err` đầu tiên, nó dừng và trả lỗi đó.

```rust
fn main() {
    let numbers: Result<Vec<i32>, std::num::ParseIntError> =
        "1,2,x".split(',').map(|s| s.parse::<i32>()).collect();

    println!("{}", numbers.is_err()); // true
}
```

## 5. Closure và iterator trong taskboard

Handler liệt kê đổi các dòng từ database thành kiểu `Task` dùng chung chỉ bằng một dòng:

```rust
type Row = (i64, String, bool, String);

fn to_task((id, title, done, created_at): Row) -> Task {
    Task { id, title, done, created_at }
}

// bên trong handler
Ok(Json(rows.into_iter().map(to_task).collect()))
```

`into_iter` là lựa chọn đúng vì sau đó không cần các dòng nữa. Mỗi `String` được move từ dòng sang `Task`, không có ký tự nào bị sao chép.

`Option` cũng có các method tương tự và đọc như một chuỗi xử lý. Đây là cách extractor lấy token:

```rust
let token = parts
    .headers
    .get(header::AUTHORIZATION)
    .and_then(|v| v.to_str().ok())
    .and_then(|v| v.strip_prefix("Bearer "))
    .ok_or(ApiError::Unauthorized)?;
```

Mỗi bước chỉ chạy khi bước trước cho ra giá trị. Thiếu header, header không đọc được thành chữ hay sai tiền tố đều dẫn tới cùng một phản hồi `401`, không cần `if` lồng nhau nào.

> **Lỗi hay gặp:** gọi `.map(...)` để làm side effect, ví dụ in ra màn hình, rồi không tiêu thụ kết quả. Sẽ không có gì chạy. Hãy dùng vòng `for` khi mục tiêu là tác động chứ không phải tạo giá trị mới.

## 6. `Box<T>`: một chủ sở hữu, giá trị trên heap

**Smart pointer** là kiểu hoạt động như reference nhưng còn sở hữu dữ liệu và tuân theo luật bổ sung. Đơn giản nhất là `Box<T>`: đặt giá trị lên heap và giữ một con trỏ kích thước cố định tới nó. Khi box ra khỏi scope, giá trị được giải phóng.

Với dữ liệu thông thường bạn hiếm khi cần nó. Có hai trường hợp cần.

Kiểu đệ quy không có kích thước hữu hạn nếu không có gì cắt vòng đệ quy:

```rust
enum List {
    Cons(i32, Box<List>),
    Nil,
}
```

Trường hợp thứ hai là **trait object**, viết `Box<dyn Trait>`, chứa giá trị của nhiều kiểu cụ thể khác nhau sau cùng một giao diện. Vì mỗi closure có kiểu riêng, đây là cách đặt nhiều closure vào một `Vec`:

```rust
fn main() {
    let rules: Vec<Box<dyn Fn(&str) -> bool>> = vec![
        Box::new(|t: &str| !t.is_empty()),
        Box::new(|t: &str| t.chars().count() <= 120),
    ];

    let ok = rules.iter().all(|rule| rule("buy milk"));
    println!("{ok}"); // true
}
```

## 7. `Rc<T>` và `RefCell<T>`: chia sẻ trong một thread

Đôi khi một giá trị cần nhiều chủ sở hữu, ví dụ hai danh sách dùng chung phần đuôi. `Rc<T>` đếm số tham chiếu. `Rc::clone` không sao chép dữ liệu mà tăng bộ đếm, và giá trị bị drop khi bộ đếm về không.

```rust
use std::rc::Rc;

fn main() {
    let name = Rc::new(String::from("taskboard"));
    let other = Rc::clone(&name);

    println!("{} {}", Rc::strong_count(&name), other); // 2 taskboard
}
```

`Rc` chỉ cho quyền đọc chung. Muốn sửa giá trị, bạn kết hợp nó với `RefCell<T>`, thứ kiểm tra luật borrowing **lúc chạy** thay vì lúc biên dịch. `borrow()` cho quyền đọc, `borrow_mut()` cho quyền ghi, và vi phạm luật "nhiều người đọc hoặc một người ghi" sẽ gây panic.

```bughunt
{"question":"Đoạn này biên dịch được. Dòng nào gây panic khi chạy?","code":"use std::cell::RefCell;\n\nfn main() {\n    let log = RefCell::new(vec![String::from(\"start\")]);\n\n    let first = log.borrow();\n    log.borrow_mut().push(String::from(\"next\"));\n    println!(\"{}\", first[0]);\n}","bugs":[7],"explanation":"`first` là một lượt mượn đọc, còn sống tới lần dùng cuối ở dòng 8. Xin quyền ghi ở dòng 7 là phá luật, và RefCell panic lúc chạy.","fix":"Sao chép thứ cần dùng trước: `let first = log.borrow()[0].clone();`, để lượt mượn đọc kết thúc trước `borrow_mut`."}
```

> **Lỗi hay gặp:** vớ lấy `Rc<RefCell<T>>` để borrow checker im lặng. Lỗi đáng lẽ thấy lúc biên dịch bị chuyển thành panic trên production. Hãy thử truyền `&mut` hoặc tổ chức lại ownership trước.

## 8. `Arc<T>` và `Mutex<T>`: chia sẻ giữa các thread

`Rc` cập nhật bộ đếm bằng lệnh thông thường, nên compiler không cho gửi nó sang thread khác. `Arc<T>` (đếm tham chiếu kiểu atomic) là phiên bản an toàn giữa các thread. Mỗi lần clone tốn hơn một chút, còn đọc dữ liệu thì không tốn thêm.

Với dữ liệu dùng chung mà có thay đổi, hãy bọc nó trong `Mutex<T>`. Bạn chỉ chạm được vào giá trị bằng cách gọi `lock()`, hàm này trả về một guard. Khóa được mở khi guard bị drop.

```rust
use std::sync::{Arc, Mutex};
use std::thread;

fn main() {
    let counter = Arc::new(Mutex::new(0));
    let mut handles = Vec::new();

    for _ in 0..4 {
        let counter = Arc::clone(&counter);

        handles.push(thread::spawn(move || {
            *counter.lock().unwrap() += 1;
        }));
    }

    for handle in handles {
        handle.join().unwrap();
    }

    println!("{}", *counter.lock().unwrap()); // 4
}
```

`lock()` trả về `Result` vì mutex bị **poisoned** (nhiễm độc) nếu một thread panic khi đang giữ khóa. Gọi `unwrap` ở đây là lựa chọn phổ biến và chấp nhận được.

Trong ứng dụng mẫu, `AppState` giữ `jwt_secret: Arc<str>`. Axum clone state cho mỗi request, và clone một `Arc` rất rẻ: không tạo bản sao mới của secret. Secret không bao giờ đổi nên không cần mutex. `SqlitePool` cũng rẻ khi clone, vì bên trong nó là một handle dùng chung.

## 9. Chọn đúng công cụ

| Nhu cầu | Dùng |
|---|---|
| một chủ, dữ liệu thường | chính giá trị đó |
| một chủ, kiểu đệ quy hoặc `dyn Trait` | `Box<T>` |
| nhiều chủ, một thread | `Rc<T>` |
| nhiều chủ, một thread, có sửa | `Rc<RefCell<T>>` |
| nhiều chủ, nhiều thread, chỉ đọc | `Arc<T>` |
| nhiều chủ, nhiều thread, có sửa | `Arc<Mutex<T>>` hoặc `Arc<RwLock<T>>` |

Thứ tự trong bảng cũng là thứ tự ưu tiên. Mỗi bước đi xuống thêm một chi phí hoặc một cách hỏng mới. `RwLock` cho phép nhiều người đọc cùng lúc hoặc một người ghi, có ích khi đọc nhiều hơn ghi rất xa.

```scenario
{"situation":"API của bạn cần một bộ đếm số request đã phục vụ, mọi handler dùng chung. Nó chỉ tăng và được một route trạng thái đọc.","choices":[{"label":"Arc<AtomicU64> trong state","outcome":"Mọi handler cộng vào bằng fetch_add và không handler nào phải chờ khóa.","tradeoff":"Chỉ hợp với một con số đơn lẻ; nhiều giá trị phải đổi cùng nhau thì cần khóa.","verdict":"best"},{"label":"Arc<Mutex<u64>> trong state","outcome":"Đúng và dễ đọc; handler khóa, cộng một rồi mở khóa.","tradeoff":"Một cái khóa là thừa so với một bộ đếm, và giữ guard quá lâu sẽ làm các request phải xếp hàng.","verdict":"ok"},{"label":"Rc<RefCell<u64>> trong state","outcome":"Chương trình không biên dịch được, vì state của Axum phải gửi được giữa các thread an toàn.","tradeoff":"Mất thời gian rồi vẫn phải thay cả hai kiểu.","verdict":"bad"}]}
```

Các kiểu atomic trong `std::sync::atomic` là lựa chọn nhẹ nhất cho bộ đếm và cờ đơn giản.

## 10. Tóm tắt

- Closure bắt giữ biến bằng reference, reference khả biến hoặc bằng giá trị. `move` buộc bắt giữ bằng giá trị.
- `Fn`, `FnMut` và `FnOnce` mô tả closure được gọi theo cách nào.
- Iterator là lazy. Adapter mô tả công việc, consumer như `collect` mới chạy nó.
- `Box` là một chủ trên heap, `Rc` và `Arc` là nhiều chủ, `RefCell` và `Mutex` cho phép sửa qua một handle dùng chung.
- Chọn cách đơn giản nhất trước. Ownership và borrowing thông thường giải quyết được hầu hết vấn đề.

Bài sau bạn sẽ dùng thật những công cụ này: thread, channel và code `async`.
