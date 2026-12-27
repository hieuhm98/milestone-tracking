# Ownership và borrowing

## 1. Vấn đề mà ownership giải quyết

Chương trình nào cũng xin hệ điều hành cấp bộ nhớ và phải trả lại. Có hai cách kinh điển. Trong C bạn tự giải phóng: quên thì rò rỉ, giải phóng hai lần hoặc quá sớm thì hỏng bộ nhớ. Trong JavaScript và Python, **garbage collector** tìm các object không còn dùng thay bạn, đổi lại tốn thêm bộ nhớ và công sức lúc chạy.

Rust đi con đường thứ ba. Trình biên dịch theo dõi ai chịu trách nhiệm cho từng giá trị và chèn phần dọn dẹp vào đúng chỗ. Nếu code có thể dùng bộ nhớ sau khi đã giải phóng, nó không biên dịch được.

Hệ thống này gọi là **ownership** (quyền sở hữu). Đây là phần của Rust không giống gì trong những ngôn ngữ bạn đã biết, nên hãy đi chậm. Nó cũng không chỉ chặn lỗi bộ nhớ: cùng bộ quy tắc đó ngăn hai phần chương trình sửa cùng một dữ liệu cùng lúc.

## 2. Stack và heap

Chương trình đang chạy giữ dữ liệu ở hai vùng.

| | Stack | Heap |
|---|---|---|
| Chứa gì | Giá trị có kích thước biết lúc biên dịch | Dữ liệu co giãn hoặc chỉ biết kích thước lúc chạy |
| Chi phí | Rất rẻ: chỉ dịch con trỏ | Allocator phải tìm chỗ trống |
| Vòng đời | Hết khi hàm trả về | Hết khi chủ sở hữu bị drop |
| Ví dụ | `i32`, `bool`, `[u8; 4]` | nội dung của `String`, các phần tử của `Vec` |

`String` dùng cả hai. Một phần nhỏ cố định trên stack giữ con trỏ, độ dài và dung lượng. Các ký tự nằm trên heap.

```rust
let n: i32 = 7;                        // entirely on the stack
let title = String::from("buy milk");  // header on the stack, text on the heap
```

Trong JavaScript bạn hiếm khi nghĩ tới chuyện này. Trong Rust, nó giải thích vì sao sao chép một số thì miễn phí còn sao chép một chuỗi phải yêu cầu rõ.

## 3. Ba quy tắc ownership

1. Mỗi giá trị có một **owner** (chủ sở hữu).
2. Tại một thời điểm chỉ có đúng một owner.
3. Khi owner ra khỏi scope, giá trị bị **drop** (huỷ).

Scope thường là một cặp ngoặc nhọn:

```rust
fn main() {
    let outer = String::from("app");

    {
        let inner = String::from("temp");
        println!("{outer} {inner}");
    } // inner is dropped here and its heap memory is freed

    println!("{outer}");
} // outer is dropped here
```

Không có lời gọi `free`, cũng không phải dừng chờ collector. Nhìn mã nguồn là biết mỗi giá trị chết ở đâu. Cơ chế này cũng đóng file, nhả lock và trả kết nối database về pool, việc mà Python làm bằng khối `with`.

## 4. Move

Phép gán làm gì với một giá trị trên heap?

```predict
{"question":"Chạy đoạn này thì sao?","code":"fn main() {\n    let a = String::from(\"task\");\n    let b = a;\n\n    println!(\"{a} {b}\");\n}","options":["Không biên dịch được vì a đã bị move","In ra: task task","In ra chuỗi rỗng rồi task","Biên dịch được, rồi crash vì giải phóng hai lần"],"answer":0,"explanation":"let b = a chuyển quyền sở hữu String sang b. Trình biên dịch không cho đọc a nữa và báo lỗi E0382: borrow of moved value."}
```

Trong JavaScript hay Python, `b = a` cho bạn hai tên trỏ tới một object. Rust không thể cho phép hai owner: cả hai sẽ cùng giải phóng một đoạn chữ. Vì vậy giá trị được **move** (chuyển đi). Chỉ phần nhỏ trên stack được sao chép, còn `a` trở nên không dùng được.

Move rất rẻ dù chuỗi dài bao nhiêu. Đó là chuyển trách nhiệm, không phải sao chép dữ liệu.

Nếu biến là `mut`, bạn có thể gán cho biến đã bị move một giá trị mới rồi dùng tiếp.

> **Lỗi hay gặp:** nghĩ rằng move đã xoá dữ liệu. Heap không hề thay đổi; trình biên dịch chỉ đơn giản không cho dùng tên cũ.

## 5. Clone và Copy

Nếu thật sự muốn hai chuỗi độc lập, hãy yêu cầu:

```rust
let a = String::from("task");
let b = a.clone();

println!("{a} {b}");
```

`clone` nhân đôi dữ liệu trên heap. Vì phải viết ra, bạn thấy được chương trình tốn bộ nhớ ở đâu.

Các kiểu nhỏ nằm hoàn toàn trên stack là **Copy**: gán là nhân bản các bit và bản gốc vẫn dùng được.

```rust
let x = 5;
let y = x;

println!("{x} {y}");
```

| Copy | Không Copy (bị move) |
|---|---|
| số nguyên, số thực, `bool`, `char` | `String` |
| tuple và mảng chỉ gồm kiểu Copy | `Vec<T>`, `HashMap<K, V>` |
| tham chiếu chia sẻ `&T` | tham chiếu sửa được `&mut T` |

Kiểu sở hữu một tài nguyên cần dọn dẹp thì không thể là `Copy`. Struct của bạn mặc định bị move, trừ khi bạn chủ động thêm `#[derive(Clone, Copy)]`, và chỉ được phép khi mọi trường đều `Copy`.

## 6. Ownership và hàm

Truyền giá trị vào hàm theo đúng quy tắc của phép gán:

```rust
fn consume(text: String) {
    println!("{text}");
}

fn main() {
    let title = String::from("buy milk");
    consume(title);
    // title cannot be used here any more
}
```

Hàm cũng có thể trả quyền sở hữu lại qua giá trị trả về. Làm vậy với mọi tham số thì rất mệt, nên mới có tham chiếu.

```scenario
{"situation":"Bạn viết hàm đếm số từ trong tiêu đề công việc. Nơi gọi vẫn cần tiêu đề sau đó.","choices":[{"label":"fn words(title: &str) -> usize","outcome":"Nơi gọi cho mượn chữ và vẫn dùng tiếp. Truyền string literal cũng được.","tradeoff":"Hàm chỉ được đọc chữ, đúng bằng những gì nó cần.","verdict":"best"},{"label":"fn words(title: String) -> usize","outcome":"Chạy được, nhưng nơi gọi phải giao luôn String.","tradeoff":"Nơi gọi còn cần thì phải clone, tốn thêm một lần cấp phát.","verdict":"bad"},{"label":"fn words(title: &String) -> usize","outcome":"Nơi gọi vẫn giữ String.","tradeoff":"Muốn truyền literal hay slice thì phải tạo String trước.","verdict":"ok"}]}
```

Quy tắc kinh nghiệm: chỉ nhìn thì mượn, muốn giữ lại thì nhận quyền sở hữu.

## 7. Tham chiếu và borrowing

**Tham chiếu**, viết là `&`, cho phép code dùng giá trị mà không sở hữu. Tạo ra nó gọi là **borrowing** (mượn).

```rust
fn length(text: &str) -> usize {
    text.len()
}

fn shout(text: &mut String) {
    text.push('!');
}

fn main() {
    let mut title = String::from("ship it");

    println!("{}", length(&title));
    shout(&mut title);
    println!("{title}");
}
```

`&title` là tham chiếu **shared**: chỉ đọc. `&mut title` là tham chiếu **mutable**: được sửa giá trị. Cả biến lẫn chỗ mượn đều phải ghi `mut`, nên thay đổi được nhìn thấy ngay ở nơi gọi. Hàm Python có thể âm thầm sửa list bạn truyền vào; ở đây bạn thấy trước là nó có thể sửa.

Khi tham chiếu không còn dùng, không có gì bị drop, vì nó chưa từng sở hữu gì.

Server mẫu dựa vào điều này. Nó truyền `&email` cho câu truy vấn, vốn chỉ cần đọc, rồi sau đó move `email` vào response.

## 8. Quy tắc borrowing

Tại bất kỳ thời điểm nào, với một giá trị, bạn được có:

- bao nhiêu tham chiếu shared `&T` cũng được, **hoặc**
- đúng một tham chiếu mutable `&mut T`.

Và tham chiếu không bao giờ được sống lâu hơn giá trị mà nó trỏ tới.

```bughunt
{"question":"Trình biên dịch từ chối dòng nào?","code":"fn main() {\n    let mut tasks = vec![String::from(\"milk\")];\n    let first = &tasks[0];\n    tasks.push(String::from(\"eggs\"));\n    println!(\"{first}\");\n}","bugs":[4],"explanation":"first mượn từ vector và còn được dùng ở dòng 5. push cần mượn mutable và có thể dời các phần tử sang vùng nhớ mới, khiến first trỏ vào chỗ đã giải phóng. Trình biên dịch báo E0502.","fix":"Print first before pushing, or clone the item: let first = tasks[0].clone();"}
```

Cùng lỗi này trong JavaScript hay C++ sẽ hiện ra thành giá trị cũ hoặc crash. Rust báo nó trước khi chương trình tồn tại.

Một lần mượn kéo dài tới **lần dùng cuối**, không phải tới dấu ngoặc đóng. Đoạn này biên dịch được:

```rust
let mut name = String::from("Lan");
let view = &name;
println!("{view}");          // last use of view
name.push_str(" Anh");       // fine
```

Trả về tham chiếu tới biến cục bộ cũng bị từ chối, vì biến bị drop khi hàm kết thúc. Hãy trả về chính giá trị và để quyền sở hữu chuyển sang nơi gọi.

> **Lỗi hay gặp:** thêm `clone()` cho đến khi hết lỗi. Trước hết hãy hỏi phần nào của code nên sở hữu dữ liệu; thường chỉ cần đổi thứ tự hai dòng là đủ.

## 9. Slice

**Slice** là tham chiếu tới một phần của tập hợp. `&str` là slice của chuỗi, còn `&[T]` là slice của mảng hoặc vector.

```rust
let line = String::from("buy milk");
let verb: &str = &line[0..3];          // "buy"

let scores = [90, 75, 88];
let top_two: &[i32] = &scores[..2];    // [90, 75]
```

Hàm nhận `&str` chấp nhận literal, slice và cả tham chiếu tới `String`, vì Rust tự đổi `&String` thành `&str` cho bạn. Việc này gọi là **deref coercion**:

```rust
fn first_word(text: &str) -> &str {
    text.split_whitespace().next().unwrap_or("")
}

let owned = String::from("call mum");

println!("{}", first_word(&owned));       // call
println!("{}", first_word("pay rent"));   // pay
```

Từ được trả về cũng là một slice của đối số. Không có gì bị sao chép, và trình biên dịch giữ bản gốc còn sống và không bị sửa chừng nào bạn còn dùng kết quả.

Slice là một lần mượn nên các quy tắc trên áp dụng: không thể xoá `line` khi `verb` còn đang dùng.

Vị trí trong chuỗi tính bằng **byte**, không phải ký tự. `"việc".len()` là 6 dù bạn thấy bốn chữ cái, và cắt ngang giữa một chữ sẽ panic. Dùng `chars()` khi bạn muốn nói ký tự, như ứng dụng mẫu làm để giới hạn tiêu đề:

```rust
if title.chars().count() > MAX_TITLE {
    return Err(TitleError::TooLong);
}
```

`validate_title` của ứng dụng mẫu nhận `&str`, trim nó (kết quả là slice của đầu vào, không sao chép), và chỉ ở cuối mới gọi `to_owned()` để giao cho nơi gọi một `String` riêng. Mượn để xem, sở hữu để giữ.

## 10. Tóm tắt

- Mỗi giá trị có một owner và bị drop khi owner rời scope.
- Gán hoặc truyền giá trị trên heap là move; `clone` sao chép khi bạn yêu cầu; kiểu `Copy` được nhân bản tự động.
- Tham chiếu mượn mà không sở hữu: nhiều `&T` hoặc một `&mut T`, không bao giờ cả hai cùng lúc.
- Tham chiếu không được sống lâu hơn thứ nó trỏ tới.
- Slice như `&str` và `&[T]` mượn một phần tập hợp; chỉ số chuỗi tính theo byte.
- Với tham số chỉ để đọc, nên dùng `&str`.
