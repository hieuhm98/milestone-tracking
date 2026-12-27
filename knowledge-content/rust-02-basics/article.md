# Rust cơ bản: biến, kiểu, hàm và luồng điều khiển

## 1. Biến mặc định là bất biến

Biến được khai báo bằng `let`. Khác `let` trong JavaScript, nó không được gán lại trừ khi bạn yêu cầu:

```rust
fn main() {
    let count = 1;
    let mut total = 10;

    total += count;
    println!("{total}");
}
```

`count` là **immutable** (bất biến). `total` được đánh dấu `mut` nên được phép đổi. Viết `count = 2;` sẽ làm build dừng với `error[E0384]: cannot assign twice to immutable variable`.

Trông thì khắt khe, nhưng nó giúp đọc code. Thấy một biến không có `mut`, bạn biết giá trị cuối scope vẫn như đầu scope. Trong JavaScript, `const` chỉ cố định tên biến, bạn vẫn push được vào mảng; trong Rust, biến bất biến cũng không cho sửa vector mà nó sở hữu.

> **Lỗi hay gặp:** thêm `mut` vào mọi biến để trình biên dịch im lặng. Chỉ thêm ở nơi giá trị thật sự đổi. Trình biên dịch sẽ cảnh báo `mut` thừa.

## 2. Shadowing và hằng số

Bạn có thể khai báo biến mới trùng tên biến cũ. Việc này gọi là **shadowing** (che biến):

```rust
let input = "42";
let input: i32 = input.parse().unwrap();
let input = input * 2;
```

Mỗi `let` tạo một biến mới, nên kiểu cũng được phép đổi. Rất tiện khi một giá trị đi qua nhiều bước và bạn không muốn đặt tên kiểu `input_str`, `input_num`. `unwrap` nghĩa là "đưa giá trị đây, không thì dừng chương trình"; chủ đề 6 có cách tốt hơn.

```predict
{"question":"Chương trình này in ra gì?","code":"fn main() {\n    let x = 5;\n    let x = x + 1;\n\n    {\n        let x = x * 2;\n        println!(\"inner {x}\");\n    }\n\n    println!(\"outer {x}\");\n}","options":["inner 12, rồi outer 6","inner 12, rồi outer 12","inner 10, rồi outer 5","Lỗi biên dịch: x khai báo hai lần"],"answer":0,"explanation":"let thứ hai che x bằng 6. Trong ngoặc, x thứ ba che tiếp bằng 12, và biến đó kết thúc ở dấu ngoặc đóng, nên x bên ngoài vẫn là 6."}
```

Shadowing không phải là thay đổi giá trị. Biến che trong khối con sẽ biến mất khi khối kết thúc.

**Hằng số** lại khác nữa. Nó khai báo bằng `const`, luôn phải ghi kiểu, phải tính được lúc biên dịch và được đặt ngoài hàm. Ứng dụng mẫu giữ giới hạn độ dài tiêu đề theo cách này:

```rust
pub const MAX_TITLE: usize = 120;
```

## 3. Các kiểu đơn

Mọi giá trị đều có kiểu xác định lúc biên dịch. Thường trình biên dịch **suy luận** được, bạn chỉ ghi ra khi cần chọn.

| Loại | Kiểu | Mặc định | Ví dụ |
|---|---|---|---|
| Số nguyên có dấu | `i8` đến `i128`, `isize` | `i32` | `-7` |
| Số nguyên không dấu | `u8` đến `u128`, `usize` | không có | `200u8` |
| Số thực | `f32`, `f64` | `f64` | `3.5` |
| Logic | `bool` | | `true` |
| Ký tự | `char` | | `'é'` |

Con số là độ rộng tính bằng bit. `usize` rộng bằng con trỏ, dùng cho độ dài và chỉ số. `char` viết trong nháy đơn, chiếm bốn byte và giữ một Unicode scalar value. Chữ trong nháy kép là kiểu khác, `&str`.

JavaScript chỉ có một kiểu `number`; số nguyên Python lớn bao nhiêu cũng được. Rust bắt bạn chọn kích thước, và lựa chọn đó có hệ quả, như phần sau cho thấy.

Chia số nguyên bỏ phần thập phân: `7 / 2` là `3`, còn `7.0 / 2.0` là `3.5`. Toán tử dư `%` lấy dấu của vế trái, nên `-7 % 2` là `-1`, trong khi Python cho `1`.

Số thực hành xử giống JavaScript và Python, vì cả ba cùng theo chuẩn IEEE 754. `0.1 + 0.2 == 0.3` cho `false`. Muốn so sánh kết quả tính toán, hãy kiểm tra hiệu số đủ nhỏ:

```rust
let sum: f64 = 0.1 + 0.2;
let close = (sum - 0.3).abs() < 1e-9;    // true
```

Với tiền, hãy lưu số xu nguyên trong kiểu số nguyên thay vì phần lẻ trong số thực.

## 4. Tràn số và chuyển kiểu

`u8` chứa được từ 0 đến 255. Bước qua mép một đơn vị thì sao?

```predict
{"question":"Chạy chương trình này bằng `cargo run` (bản debug) thì sao?","code":"fn add_one(n: u8) -> u8 {\n    n + 1\n}\n\nfn main() {\n    println!(\"{}\", add_one(255));\n}","options":["Panic: attempt to add with overflow","In ra 0","In ra 256","In ra 255"],"answer":0,"explanation":"Bản debug kiểm tra phép toán số nguyên và panic khi tràn. Bản release mặc định không kiểm tra, giá trị sẽ quay vòng về 0."}
```

Đừng dựa vào hành vi nào cả. Hãy nói rõ ý bạn:

```rust
let n: u8 = 255;

println!("{:?}", n.checked_add(1));    // None
println!("{}", n.wrapping_add(1));     // 0
println!("{}", n.saturating_add(1));   // 255
```

Rust cũng không bao giờ tự chuyển kiểu số. Cộng `i32` với `i64` là lỗi mismatched types. Hãy chuyển kiểu tường minh:

```rust
let small: i32 = 300;
let big: i64 = i64::from(small);       // always safe
let byte = u8::try_from(small);        // Err: 300 does not fit
let cut = small as u8;                 // 44: silently truncated
```

> **Lỗi hay gặp:** chỗ nào cũng dùng `as`. Nó không bao giờ báo lỗi nên có thể che việc mất dữ liệu. Dùng `from` khi chuyển luôn vừa, `try_from` khi có thể không vừa.

## 5. Tuple và mảng

**Tuple** gom một số lượng cố định các giá trị có thể khác kiểu. Tách nó bằng pattern, hoặc dùng `.0`, `.1`:

```rust
let task = (7, "buy milk", false);
let (id, title, done) = task;

println!("{id} {title} {done} {}", task.0);
```

**Mảng** có độ dài cố định và một kiểu phần tử. Độ dài là một phần của kiểu:

```rust
let scores: [u32; 3] = [90, 75, 88];
let zeros = [0; 5];

println!("{} {}", scores[0], zeros.len());
```

Đọc quá cuối mảng không trả về `undefined`. Chương trình panic, hoặc trình biên dịch từ chối khi chỉ số sai rõ ràng. Còn `scores.get(10)` trả về `None`. Mảng co giãn như của JavaScript tương ứng với `Vec`, học ở chủ đề 5.

## 6. Hàm

Hàm bắt đầu bằng `fn`, đặt tên kiểu `snake_case` và có thể được gọi trước chỗ nó xuất hiện trong file. Tham số bắt buộc ghi kiểu, kiểu trả về đứng sau `->`:

```rust
fn area(width: u32, height: u32) -> u32 {
    width * height
}

fn greet(name: &str) {
    println!("Hi {name}");
}
```

`greet` không trả về gì đáng kể. Kiểu trả về của nó là `()`, gọi là **unit type**, gần giống `None` trong Python hay `void` trong TypeScript.

Kiểu trong chữ ký hàm không bao giờ được suy luận. Đó là đánh đổi có chủ ý: chữ ký là hợp đồng, nhờ vậy trình biên dịch kiểm tra thân hàm và nơi gọi một cách độc lập. Cũng không có tham số mặc định hay tuỳ chọn.

## 7. Biểu thức và câu lệnh

Hầu hết mọi thứ trong Rust là **expression** (biểu thức): chúng tạo ra giá trị. Một khối lệnh cũng là biểu thức, giá trị của nó là dòng cuối **không có dấu chấm phẩy**.

```rust
let price = {
    let base = 100;
    base + base / 10
};
```

`price` bằng `110`. Thêm chấm phẩy sau dòng cuối thì giá trị của khối thành `()`. Cũng nhờ quy tắc này mà `area` ở trên không cần `return`. Dùng `return` khi muốn thoát hàm sớm.

```bughunt
{"question":"Hàm này cần cộng ba mức giá. Hai dòng nào khiến nó không biên dịch được?","code":"fn total(prices: [i32; 3]) -> i32 {\n    let sum = 0;\n    for p in prices {\n        sum += p;\n    }\n    sum;\n}","bugs":[2,6],"explanation":"sum bị thay đổi trong vòng lặp nhưng khai báo không có mut. Dấu chấm phẩy sau sum cuối cùng biến giá trị thành câu lệnh, nên hàm trả về () thay vì i32.","fix":"let mut sum = 0;\n// and end the function with:\nsum"}
```

## 8. Rẽ nhánh với if

`if` không cần ngoặc tròn quanh điều kiện, và điều kiện phải là `bool`. Không có truthy/falsy: `if count` hay `if name` không biên dịch được, hãy viết `if count != 0` hoặc `if !name.is_empty()`.

Vì `if` là biểu thức, nó thay cho toán tử ba ngôi:

```rust
let open = 3;
let label = if open == 1 { "task" } else { "tasks" };
```

Hai nhánh phải cho cùng một kiểu. Khi có nhiều nhánh theo một giá trị, `match` ở chủ đề 4 rõ ràng hơn một chuỗi dài.

Ứng dụng mẫu đọc port từ biến môi trường, ghi chú kiểu để `parse` biết cần tạo ra gì, và dùng 3000 khi không có:

```rust
let port: u16 = env::var("PORT").ok().and_then(|p| p.parse().ok()).unwrap_or(3000);
```

Đến chủ đề 9 bạn sẽ hiểu hết từng mảnh của dòng này.

## 9. Vòng lặp

Rust có ba loại vòng lặp. `loop` lặp đến khi bạn `break`, và `break` có thể mang giá trị ra ngoài:

```rust
let mut attempts = 0;

let result = loop {
    attempts += 1;

    if attempts == 3 {
        break attempts * 10;
    }
};
```

`while` lặp khi điều kiện còn đúng. `for` duyệt qua mọi thứ lặp được, và là loại bạn dùng nhiều nhất:

```rust
for i in 0..3 {
    println!("{i}");          // 0 1 2
}

for i in (1..=3).rev() {
    println!("{i}");          // 3 2 1
}

for score in [90, 75, 88] {
    println!("{score}");
}
```

`0..3` không gồm điểm cuối, còn `1..=3` có gồm. Không có vòng `for (;;)` kiểu C, nhờ đó loại được cả một họ lỗi lệch một đơn vị.

Với vòng lặp lồng nhau, `break` trơn chỉ thoát vòng trong. Hãy đặt **label** (nhãn), bắt đầu bằng một dấu nháy đơn, cho vòng ngoài để thoát cả hai:

```rust
'search: for row in 0..3 {
    for col in 0..3 {
        if row * col == 2 {
            println!("found at {row},{col}");
            break 'search;       // prints: found at 1,2
        }
    }
}
```

`continue` cũng vậy: `continue 'search` nhảy sang hàng kế tiếp. Trong JavaScript bạn cũng có `break` kèm nhãn; Python không có, phải dùng cờ hoặc một hàm với `return`.

> **Lỗi hay gặp:** viết `while` với chỉ số tự quản để đọc một danh sách. `for item in list` ngắn hơn, không thể chạy quá cuối và không cần biến đếm mà bạn có thể quên tăng.

## 10. Tóm tắt

- Biến là bất biến trừ khi khai báo `mut`; shadowing tạo biến mới.
- `const` cần ghi kiểu và giá trị tính được lúc biên dịch.
- Kiểu số có kích thước rõ ràng, và không bao giờ tự chuyển kiểu.
- Tràn số thì panic ở bản debug và mặc định quay vòng ở bản release; dùng các phương thức `checked_`, `wrapping_`, `saturating_`.
- Biểu thức cuối không có chấm phẩy là giá trị của khối hoặc hàm.
- Điều kiện `if` phải là `bool`, còn `if` và `loop` có thể tạo ra giá trị.
