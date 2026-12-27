# Collection và chuỗi

## 1. Ba collection dùng hằng ngày

Chương trình nào cũng phải giữ một nhóm giá trị: danh sách việc, một dòng chữ, một bảng cấu hình. JavaScript có mảng, chuỗi và object. Thư viện chuẩn của Rust có `Vec<T>`, `String` và `HashMap<K, V>`.

| Nhu cầu | JavaScript | Python | Rust |
|---|---|---|---|
| Danh sách có thứ tự | `Array` | `list` | `Vec<T>` |
| Văn bản | `string` | `str` | `String` và `&str` |
| Tra cứu theo khoá | `Map` / object | `dict` | `HashMap<K, V>` |

Cả ba đều để nội dung trên heap nên có thể lớn dần khi chương trình chạy. Mỗi collection sở hữu thứ nó chứa: khi collection ra khỏi scope, mọi phần tử bên trong bị drop theo. Luật ownership và borrowing ở bài trước vẫn áp dụng, và đây là lúc bạn gặp chúng trong code bình thường.

## 2. Vec: danh sách co giãn

`Vec<T>` chứa số lượng tuỳ ý các giá trị cùng kiểu `T`. Tạo vector rỗng bằng `Vec::new()`, hoặc dùng macro `vec!` khi đã biết sẵn giá trị.

```rust
fn main() {
    let mut titles: Vec<String> = Vec::new();
    titles.push(String::from("buy milk"));
    titles.push(String::from("write report"));

    let scores = vec![90, 75, 82];

    println!("{} titles, {} scores", titles.len(), scores.len());

    let last = titles.pop(); // Option<String>
    println!("{last:?}");
}
```

Chương trình in `2 titles, 3 scores` rồi `Some("write report")`. `pop` trả về `Option` vì vector có thể rỗng.

Những method bạn dùng nhiều nhất:

| Method | Làm gì | Chi phí |
|---|---|---|
| `push(x)` | thêm vào cuối | rẻ |
| `pop()` | lấy phần tử cuối ra | rẻ |
| `insert(i, x)` | chèn vào vị trí `i` | dịch mọi phần tử phía sau |
| `remove(i)` | xoá và trả về phần tử `i` | dịch mọi phần tử phía sau |
| `retain(f)` | chỉ giữ phần tử mà `f` trả về true | một lượt duyệt |
| `sort()` | sắp xếp tại chỗ | n log n |

Vector phải khai báo `mut` thì mới sửa được. Khác JavaScript, nơi mảng `const` vẫn `push` được.

## 3. Đọc và sửa phần tử an toàn

Có hai cách đọc theo vị trí. `v[i]` trả về phần tử và **panic** (dừng thread hiện tại kèm lỗi) khi `i` vượt phạm vi. `v.get(i)` trả về `Option<&T>`, để bạn quyết định thiếu phần tử thì làm gì.

```predict
{"question":"Chạy chương trình này thì điều gì xảy ra?","code":"fn main() {\n    let v = vec![10, 20, 30];\n\n    println!(\"{:?}\", v.get(3));\n    println!(\"{}\", v[3]);\n}","options":["In None, sau đó panic","In undefined hai lần","Panic ngay ở println đầu tiên","Không biên dịch được"],"answer":0,"explanation":"get trả về None cho index không tồn tại nên dòng đầu in bình thường. Truy cập v[3] không có cách nào báo là thiếu, nên nó panic lúc chạy."}
```

```rust
fn main() {
    let v = vec![10, 20, 30];

    match v.get(5) {
        Some(x) => println!("found {x}"),
        None => println!("no element there"),
    }
}
```

Dùng `v[i]` khi index sai đồng nghĩa với bug trong code của bạn. Dùng `get` khi index đến từ người dùng, file hoặc mạng.

Borrowing quan trọng ở đây. Một reference tới phần tử là đang mượn cả vector, vì `push` có thể chuyển toàn bộ phần tử sang vùng nhớ lớn hơn và để reference cũ trỏ vào hư không.

```rust
fn main() {
    let mut v = vec![1, 2, 3];
    let first = v[0]; // copy con số, không còn borrow nào

    v.push(4);
    println!("{first} {v:?}");
}
```

Nếu viết `let first = &v[0];` rồi dùng `first` sau lệnh `push`, compiler từ chối chương trình với lỗi E0502.

> **Lỗi hay gặp:** giữ reference vào trong vector rồi sửa vector. Hãy copy hoặc clone giá trị cần dùng, hoặc dùng xong reference trước khi sửa.

## 4. String và &str

Rust có hai kiểu văn bản chính, và người mới nào cũng bất ngờ.

- `String` là vùng đệm trên heap, có chủ sở hữu và lớn thêm được. Bạn nối thêm vào nó được.
- `&str` (string slice) là cái nhìn đi mượn vào các byte UTF-8 nằm ở nơi khác: trong một `String`, hoặc ngay trong file nhị phân với chuỗi literal như `"hello"`.

```rust
fn shout(text: &str) -> String {
    text.to_uppercase()
}

fn main() {
    let owned: String = String::from("hello");
    let literal: &str = "world";

    println!("{}", shout(&owned)); // &String được nhận như &str
    println!("{}", shout(literal));
    println!("{owned}");           // vẫn dùng được: ta chỉ cho mượn
}
```

Hàm chỉ đọc văn bản nên nhận `&str`. Người gọi truyền được literal, `&String` hay slice mà không mất quyền sở hữu và không phải cấp phát bản sao. Trả về `String` khi hàm tạo ra văn bản mới.

```scenario
{"situation":"Bạn viết hàm đếm số từ trong tiêu đề task. Hàm chỉ đọc tiêu đề, còn người gọi có cả giá trị String lẫn literal. Bạn chọn chữ ký nào?","choices":[{"label":"fn count(title: &str) -> usize","outcome":"Literal, &String và slice đều dùng được, người gọi vẫn giữ quyền sở hữu.","tradeoff":"Hàm không thể cất văn bản lại để dùng sau nếu không copy.","verdict":"best"},{"label":"fn count(title: String) -> usize","outcome":"Người gọi phải giao luôn String hoặc clone trước mỗi lần gọi.","tradeoff":"Viết dễ, nhưng tốn một lần cấp phát hoặc mất giá trị của người gọi.","verdict":"bad"},{"label":"fn count(title: &String) -> usize","outcome":"Mượn được, nhưng literal phải đổi thành String trước.","tradeoff":"Không hơn gì &str, và Clippy sẽ cảnh báo.","verdict":"ok"}]}
```

Để đổi `&str` thành `String`, dùng `to_string()`, `to_owned()` hoặc `String::from`. Ở đây cả ba làm cùng một việc.

## 5. UTF-8: byte, char và vì sao không có s[0]

Chuỗi Rust luôn là UTF-8 hợp lệ. Một ký tự chiếm từ một đến bốn byte, nên `len()` đếm **byte**, không đếm ký tự.

```predict
{"question":"Chương trình này in ra gì?","code":"fn main() {\n    let s = \"Việt\";\n\n    println!(\"{} {}\", s.len(), s.chars().count());\n}","options":["4 4","6 4","8 4","4 6"],"answer":1,"explanation":"V, i và t mỗi chữ một byte. Chữ ệ chiếm ba byte trong UTF-8, nên có 6 byte nhưng chỉ 4 char."}
```

Vì vậy `s[0]` không biên dịch được: vị trí byte không trùng với vị trí ký tự. JavaScript cho viết `s[0]`, nhưng nó đánh chỉ số theo đơn vị UTF-16 và có thể trả về nửa emoji.

```rust
fn main() {
    let s = "Việt";

    println!("{:?}", s.chars().next());   // Some('V')
    println!("{:?}", s.chars().nth(2));   // Some('ệ')

    for (byte_index, ch) in s.char_indices() {
        println!("{byte_index}: {ch}");
    }

    println!("{:?}", s.get(0..3));        // None: byte 3 nằm giữa ệ
}
```

Bạn cắt được theo khoảng byte như `&s[0..2]`, nhưng chương trình panic nếu điểm cắt rơi vào giữa một ký tự. `s.get(range)` thì trả về `None`.

> **Lỗi hay gặp:** kiểm tra giới hạn độ dài bằng `len()`. Tiêu đề tiếng Việt 50 ký tự có thể dài hơn 50 byte rất nhiều. Hãy đếm bằng `chars().count()`.

Một `char` là một Unicode scalar value. Thứ người đọc thấy là một chữ cái có thể gồm hai `char` khi dấu được lưu riêng, nên ngay cả `chars().count()` cũng chỉ gần đúng số chữ nhìn thấy.

## 6. Ghép và cắt chuỗi

Nối văn bản bằng `push_str`, nối một `char` bằng `push`. Khi ghép nhiều giá trị, `format!` thường rõ ràng nhất và nó không lấy quyền sở hữu của đối số.

```rust
fn main() {
    let mut path = String::from("/api");
    path.push('/');
    path.push_str("tasks");

    let id = 7;
    let url = format!("{path}/{id}");

    println!("{url}");
}
```

Toán tử `+` cũng dùng được, nhưng `a + &b` chuyển `a` vào kết quả, điều này hay làm người mới rối.

Phần lớn method dọn chuỗi trả về slice của chuỗi gốc nên không cấp phát:

```rust
fn main() {
    let header = "Bearer abc123";
    let line = "  milk, bread ,eggs  ";

    if let Some(token) = header.strip_prefix("Bearer ") {
        println!("token = {token}");
    }

    let items: Vec<&str> = line.split(',').map(str::trim).collect();
    println!("{items:?}");

    let port: Result<u16, _> = "3000".parse::<u16>();
    println!("{port:?}");
}
```

`trim`, `strip_prefix` và `split` trả lại các slice `&str`. `to_lowercase` và `replace` phải tạo văn bản khác đi, nên trả về một `String` mới.

## 7. HashMap: tra cứu theo khoá

`HashMap<K, V>` lưu các cặp khoá và giá trị. Nó không nằm trong prelude, nên phải import trước.

```rust
use std::collections::HashMap;

fn main() {
    let mut owners: HashMap<String, u32> = HashMap::new();

    owners.insert("an".to_string(), 2);
    owners.insert("binh".to_string(), 5);

    let old = owners.insert("an".to_string(), 3); // thay giá trị
    println!("{old:?}");                          // Some(2)

    println!("{:?}", owners.get("binh"));         // Some(5)
    println!("{:?}", owners.get("chi"));          // None
}
```

`get` trả về `Option<&V>`, nên khoá không tồn tại không bao giờ bị lặng lẽ coi như `undefined`. Insert một `String` là chuyển nó vào trong map.

Để cập nhật một giá trị có thể chưa tồn tại, dùng API `entry`. Nó tìm khoá một lần và đưa bạn một mutable reference.

```rust
use std::collections::HashMap;

fn main() {
    let text = "todo done todo todo";
    let mut counts: HashMap<&str, u32> = HashMap::new();

    for word in text.split_whitespace() {
        *counts.entry(word).or_insert(0) += 1;
    }

    println!("{counts:?}");
}
```

Thứ tự duyệt **không** được quy định và có thể khác nhau giữa các lần chạy, không như `Map` của JavaScript vốn nhớ thứ tự chèn. Cần khoá được sắp xếp thì dùng `BTreeMap`. Chỉ cần biết một giá trị có mặt hay không thì dùng `HashSet`.

## 8. Duyệt: iter, iter_mut, into_iter

Cách bạn viết vòng `for` quyết định bạn mượn hay tiêu thụ collection.

| Vòng lặp | Method | Kiểu item | Vector sau đó |
|---|---|---|---|
| `for x in &v` | `v.iter()` | `&T` | vẫn dùng được |
| `for x in &mut v` | `v.iter_mut()` | `&mut T` | vẫn dùng được, có thể đã đổi |
| `for x in v` | `v.into_iter()` | `T` | đã bị move, không còn |

```rust
fn main() {
    let mut prices = vec![10, 20, 30];

    for p in &mut prices {
        *p += 1;
    }

    let doubled: Vec<i32> = prices.iter().map(|p| p * 2).collect();

    println!("{prices:?} {doubled:?}");
}
```

`map` và `filter` là lazy: chúng không làm gì cho đến khi có thứ tiêu thụ chúng như `collect`, `sum` hoặc vòng `for`. `collect` dựng được nhiều loại collection, nên thường bạn chỉ rõ loại nào bằng type annotation.

Compiler cũng chặn việc sửa vector trong lúc đang duyệt nó:

```bughunt
{"question":"Chương trình này định thêm bread khi danh sách có milk. Compiler sẽ từ chối dòng nào?","code":"fn main() {\n    let mut list = vec![String::from(\"milk\")];\n    for item in &list {\n        if item == \"milk\" {\n            list.push(String::from(\"bread\"));\n        }\n    }\n}","bugs":[5],"explanation":"Vòng lặp giữ một shared borrow của list cho đến khi kết thúc, còn push cần mutable borrow. Compiler báo lỗi E0502.","fix":"let found = list.iter().any(|item| item == \"milk\");\n\nif found {\n    list.push(String::from(\"bread\"));\n}"}
```

Trong JavaScript đoạn code tương tự vẫn chạy, và lỗi loại này về sau mới lộ ra thành kết quả kỳ lạ. Ở đây chúng bị bắt trước khi chương trình khởi động.

## 9. Collection trong taskboard

Project mẫu `taskboard` dùng các kiểu này khắp nơi. Crate dùng chung kiểm tra tiêu đề bằng cách mượn văn bản thô và trả về một bản đã làm sạch, có chủ sở hữu:

```rust
pub fn validate_title(raw: &str) -> Result<String, TitleError> {
    let title = raw.trim();

    if title.is_empty() {
        return Err(TitleError::Empty);
    }

    if title.chars().count() > MAX_TITLE {
        return Err(TitleError::TooLong);
    }

    Ok(title.to_owned())
}
```

Để ý trình tự: `trim` tạo một slice không cần copy, hai phép kiểm tra đọc nó, và chỉ tiêu đề hợp lệ mới được đổi thành `String`.

Ở server, các dòng database trở thành danh sách task chỉ bằng một dòng: `rows.into_iter().map(to_task).collect()`. `into_iter` tiêu thụ các dòng, nên chuỗi bên trong được move vào task thay vì clone.

Ở web front end, danh sách task là một `Vec<Task>`. Xoá dùng `retain`, còn cập nhật thì tìm phần tử khớp qua `iter_mut`:

```rust
list.retain(|t| t.id != id);

if let Some(slot) = list.iter_mut().find(|t| t.id == id) {
    *slot = updated;
}
```

Hai đoạn này nằm ở hai handler khác nhau. Task mới được thêm bằng `list.insert(0, task)`, phải dịch mọi phần tử nhưng giữ cái mới nhất ở trên cùng. Với danh sách việc cá nhân, chi phí đó không đáng kể.

## 10. Ý chính

- `Vec<T>` là danh sách co giãn; `v[i]` panic khi vượt phạm vi, `v.get(i)` trả về `Option`.
- Reference vào trong collection là mượn cả collection, nên không sửa nó cùng lúc được.
- `String` sở hữu văn bản; `&str` mượn. Tham số nhận `&str`, văn bản mới thì trả `String`.
- Chuỗi là UTF-8: `len()` là số byte, `chars().count()` đếm ký tự, còn `s[0]` không biên dịch.
- `HashMap` không bảo đảm thứ tự; `entry(...).or_insert(...)` là cách thường dùng để đếm hoặc gom nhóm.
- `iter` cho mượn, `iter_mut` cho mượn để sửa, `into_iter` tiêu thụ.
