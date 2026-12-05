# Rust cho hệ thống trading

## 1. Vì sao Rust xuất hiện trong trading

Ba giờ sáng, gateway market making crypto của bạn sập. Core dump chỉ vào một `PriceLevel*` trong C++ được giữ lại sau khi vector chứa nó lớn lên — đúng con bug ở bài 05. Process khởi động lại, kết nối lại tới tám sàn, đối soát lệnh đang mở, và suốt bốn phút bạn không báo giá gì trong khi thị trường vẫn chạy.

Những bug kiểu này — **use-after-free** (dùng bộ nhớ đã giải phóng), dangling pointer, **data race** (hai thread đụng cùng một vùng nhớ mà không đồng bộ) — là kiểu hỏng kinh điển của hệ thống C++. Chúng khó bắt khi test vì phụ thuộc vào thời điểm và bố cục bộ nhớ. **Rust** là một ngôn ngữ hệ thống được thiết kế để **compiler** từ chối cả lớp bug này, mà vẫn giữ hiệu năng ngang C++: không garbage collector, struct được bố trí trong bộ nhớ theo ý bạn, zero-cost abstraction.

Sự kết hợp đó là lý do Rust xuất hiện trong tin tuyển dụng trading, nhất là ở:

- **Công ty trading crypto và sàn giao dịch** — nhiều team được lập sau Rust 1.0 (2015), nên không có codebase C++ cũ cần bảo vệ, và họ thường chạy rất nhiều kết nối tới các sàn qua WebSocket/REST, nơi hệ sinh thái async của Rust rất mạnh.
- **Các dự án hạ tầng mới** — ví dụ nền tảng mã nguồn mở NautilusTrader, tự mô tả là một engine viết bằng Rust kèm binding cho Python (hãy xem tài liệu của họ để biết tình trạng hiện tại).
- **Team thêm một thành phần an toàn** bên cạnh lõi C++ có sẵn: bộ chuẩn hoá market data, dịch vụ rủi ro, bộ ghi dữ liệu.

Các công ty HFT truyền thống và ngân hàng vẫn chạy chủ yếu bằng C++ (codebase khổng lồ, công cụ, nguồn tuyển dụng). Là quant developer, nhiều khả năng bạn sẽ **đọc cả C++ lẫn Rust**, nên bài này dạy Rust *bằng cách đối chiếu với những gì bạn vừa học*: cùng các ý tưởng — ownership, move, RAII, template, tránh cấp phát — nhưng được compiler ép buộc.

> **Ghi chú về code:** các đoạn Rust ở đây được kiểm tra bằng cách đọc kỹ, không chạy compiler trên máy của khoá học. Đoạn nào được viết ra để bị compiler từ chối thì comment ghi rõ lỗi bạn sẽ gặp. Hãy thử chúng trên Rust Playground (play.rust-lang.org).

> **Góc phỏng vấn:** "Vì sao một công ty trading chọn Rust thay vì C++?" Câu trả lời cân bằng: an toàn bộ nhớ và an toàn thread được kiểm tra lúc biên dịch với hiệu năng cùng hạng C++, công cụ build hiện đại (Cargo), networking async mạnh — đổi lại là nguồn nhân lực nhỏ hơn, đường cong học dốc hơn, và công cụ low-latency của các vendor chưa trưởng thành bằng C++.

---

## 2. Rust trong mười phút, cho dev C++ hoặc Python

```rust
// A struct with fields; no inheritance, no constructors, no null
#[derive(Debug, Clone, Copy, PartialEq)]
struct Quote {
    bid: i64, // price in ticks
    ask: i64,
}

impl Quote {
    // An associated function, used like a constructor
    fn new(bid: i64, ask: i64) -> Self {
        Quote { bid, ask }
    }

    // A method: &self borrows the quote read-only
    fn spread(&self) -> i64 {
        self.ask - self.bid
    }
}

fn main() {
    let q = Quote::new(650_000, 650_002); // immutable by default
    let mut mid_sum = 0;                  // `mut` is required to change a variable
    mid_sum += (q.bid + q.ask) / 2;
    println!("{:?} spread={} mid_sum={}", q, q.spread(), mid_sum);
    // Expected: Quote { bid: 650000, ask: 650002 } spread=2 mid_sum=650001
}
```

Những điểm cần để ý khi đến từ C++ hay Python:

| Rust | Ý tưởng gần nhất trong C++ / Python |
|---|---|
| `let x = 5;` là bất biến; `let mut x` mới đổi được | Mặc định là `const` |
| `struct` + khối `impl`; `trait` | class không có kế thừa; interface |
| `#[derive(Debug, Clone, Copy)]` | compiler tự sinh code in và copy |
| `Option<T>`, `Result<T, E>` | `std::optional`, `std::expected` (C++23) — không null, không exception |
| `Vec<T>`, `String`, `HashMap<K, V>` | `std::vector`, `std::string`, `std::unordered_map` |
| **Cargo** và **crate** (package trên crates.io) | CMake + Conan/vcpkg; package của pip |

Chế độ build quan trọng y như C++: `cargo build` là bản debug (chậm, có kiểm tra tràn số nguyên); `cargo build --release` là bản tối ưu. Đừng bao giờ benchmark bản debug.

---

## 3. Ownership: mỗi giá trị có đúng một chủ

Quy tắc trung tâm của Rust:

1. Mỗi giá trị có **một chủ sở hữu** (owner) — một biến, một trường của struct, một collection.
2. Gán hoặc truyền một giá trị là **move** nó; tên cũ không dùng được nữa.
3. Khi chủ sở hữu ra khỏi scope, giá trị bị **drop** (destructor chạy — RAII, như C++).

Trong C++, `b = a` mặc định là copy và bạn phải viết `std::move` để move. Rust ngược lại: **mặc định là move**, và bạn viết `.clone()` khi thật sự muốn copy. Các kiểu dữ liệu thuần, rẻ như `i64` hay `Quote` của ta có thể chọn copy ngầm bằng `#[derive(Clone, Copy)]`.

```rust
#[derive(Debug)]
struct Order {
    client_id: String, // owns a heap buffer, so Order is not Copy
    qty: i64,
}

fn main() {
    let o = Order { client_id: String::from("mm-42"), qty: 5 };
    let mut book: Vec<Order> = Vec::with_capacity(1024); // like reserve(1024)

    book.push(o);              // `o` is MOVED into the vector
    // println!("{}", o.qty);  // error[E0382]: borrow of moved value: `o`

    let copy = book[0].client_id.clone(); // explicit, visible copy (allocates)
    println!("{} {}", copy, book.len());  // Expected: mm-42 1
}                                         // book dropped here: every Order and String freed
```

Dòng bị comment là một **lỗi biên dịch**, không phải crash lúc chạy. Trong C++, đoạn tương đương (`book.push_back(std::move(o)); use(o.qty);`) biên dịch bình thường và đọc một object đã bị move.

Hai hệ quả cho latency:

- **Copy hiện rõ.** Một `.clone()` trong code review là một tín hiệu: "chỗ này có thể cấp phát". Copy trong C++ ẩn sau dấu `=` và tham số truyền theo giá trị (bài 05, mục 4).
- **Không có refcount ẩn.** Sở hữu chung vẫn có (`Rc<T>`, `Arc<T>` — `shared_ptr` của Rust), nhưng bạn phải yêu cầu nó một cách tường minh.

> **Hiểu lầm thường gặp:** "Move trong Rust copy cả object." Move là một lần copy nông từng bit của chính giá trị đó (với `String`: con trỏ, độ dài, capacity — 24 byte), và compiler thường xoá luôn cả bước đó. Buffer trên heap không bao giờ bị nhân đôi.

---

## 4. Borrowing: nhiều người đọc hoặc một người ghi

Move mọi thứ qua lại thì bất tiện, nên Rust cho bạn **mượn** (borrow) một giá trị qua reference:

| Reference | Ý nghĩa | Bao nhiêu cái cùng lúc |
|---|---|---|
| `&T` (shared borrow) | Chỉ đọc | Bao nhiêu cũng được |
| `&mut T` (mutable borrow) | Đọc và ghi | Đúng một, và không có `&T` nào cùng lúc |

Đó là **quy tắc mượn**: *hoặc nhiều người đọc, hoặc một người ghi, không bao giờ cả hai*. Phần compiler thực thi quy tắc này gọi là **borrow checker**.

Đây là con crash của bài 05, viết lại bằng Rust:

```rust
struct PriceLevel { price_ticks: i64, total_qty: i64 }

fn main() {
    let mut levels: Vec<PriceLevel> = Vec::new();
    levels.push(PriceLevel { price_ticks: 20_000, total_qty: 5 });

    let best = &levels[0];   // shared borrow of an element
    levels.push(PriceLevel { price_ticks: 20_001, total_qty: 7 });
    // error[E0502]: cannot borrow `levels` as mutable because it is also borrowed as immutable

    println!("{}", best.total_qty);
}
```

`push` cần `&mut levels` (nó có thể cấp phát lại), nhưng `best` vẫn đang giữ một `&levels[...]` được dùng ở phía sau. Trong C++ đoạn này biên dịch được và thỉnh thoảng crash; trong Rust nó không biên dịch. Cách sửa cũng là cách sửa thiết kế như bên C++: lưu một **chỉ số** (`let best_idx = 0;`) thay vì reference, hoặc dùng xong `best` trước khi push.

Vì sao điều này quan trọng với code trading:

- Cũng quy tắc đó khiến **data race là không thể trong Rust an toàn (safe Rust)**: một data race cần hai thread truy cập cùng vùng nhớ với ít nhất một bên ghi, tức chính là "một người ghi cộng thêm một người đọc/ghi khác".
- Nó cũng cho phép compiler giả định một `&mut` không bị trỏ chồng (aliasing), điều có thể giúp tối ưu (bài 08 bàn về aliasing và vector hoá).

Cái giá: borrow checker từ chối cả một số chương trình thật ra đúng, nhất là các cấu trúc dạng đồ thị (order book nơi lệnh trỏ tới mức giá và mức giá trỏ tới lệnh). Câu trả lời quen thuộc của Rust là **chỉ số vào mảng** (một "arena") thay cho con trỏ — mà như bài 07 giải thích, cách này còn thân thiện với cache hơn.

---

## 5. Lifetime: reference không được sống lâu hơn dữ liệu

**Lifetime** là cái tên compiler đặt cho "vùng code mà một reference còn hợp lệ". Phần lớn thời gian nó được tự suy ra. Bạn chỉ thấy chú thích lifetime (`'a`) khi một hàm trả về reference và compiler cần biết nó mượn từ *đầu vào nào*.

```rust
struct Level { price_ticks: i64, qty: i64 }
struct Book { bids: Vec<Level> }

// The returned reference lives as long as the borrowed book: 'a ties them together
fn best_bid<'a>(book: &'a Book) -> Option<&'a Level> {
    book.bids.iter().filter(|l| l.qty > 0).max_by_key(|l| l.price_ticks)
}

// Rejected: returning a reference to a local that dies at the end of the function
// fn make_symbol() -> &String {
//     let s = String::from("BTC-PERP");
//     &s
// }   // error[E0106]: missing lifetime specifier — and there is no valid lifetime to give
```

Trực giác: `'a` không phải thứ bạn *chọn*; nó là lời hứa bạn *mô tả*. "`Level` tôi trả về nằm bên trong `Book` bạn cho tôi mượn, nên bạn được dùng nó chừng nào book còn sống và không bị sửa." Bug dangling reference ở bài 05 (`return s;` một biến cục bộ) không thể viết ra trong safe Rust — cách sửa là trả về chính `String` sở hữu (một lần move, không copy).

Quy tắc kinh nghiệm cho người mới:

- Hàm nhận reference và trả về giá trị sở hữu (`i64`, `String`, `Vec`) không cần chú thích gì.
- Nếu bạn phải vật lộn với lifetime trong một struct (`struct Parser<'a> { buf: &'a [u8] }`), cũng không sao — đó là một parser zero-copy mượn buffer đầu vào, đúng thứ mà việc decode market data nhanh cần.
- Nếu cuộc vật lộn kéo dài, hãy cân nhắc sở hữu dữ liệu hoặc dùng chỉ số.

---

## 6. `Option` và `Result`: không null, không exception

Rust không có null và không có exception. Sự vắng mặt và thất bại là **giá trị** trong hệ thống kiểu:

```rust
enum Option<T> { Some(T), None }       // "maybe a value" (built into the standard library)
enum Result<T, E> { Ok(T), Err(E) }    // "a value or an error"
```

Compiler buộc bạn xử lý cả hai trường hợp trước khi dùng được giá trị. Với hệ thống trading đó là chuyện lớn: sàn gửi `"price":""` hay một trường bạn không lường trước, và nhánh code xử lý nó được viết có chủ đích, chứ không phải được phát hiện trên production.

```rust
#[derive(Debug)]
enum ParseError {
    Empty,
    BadNumber(String),
    OffTick { price: f64, tick: f64 },
}

// Convert "65000.50" into integer ticks of 0.10
fn parse_price(s: &str, tick: f64) -> Result<i64, ParseError> {
    if s.is_empty() {
        return Err(ParseError::Empty);
    }

    let px: f64 = s.parse().map_err(|_| ParseError::BadNumber(s.to_string()))?;
    let ticks = (px / tick).round();

    if (ticks * tick - px).abs() > tick * 1e-6 {
        return Err(ParseError::OffTick { price: px, tick });
    }

    Ok(ticks as i64)
}

fn main() {
    for s in ["65000.50", "", "65k", "65000.55"] {
        match parse_price(s, 0.10) {
            Ok(t) => println!("{s:>9} -> {t} ticks"),
            Err(e) => println!("{s:>9} -> error {e:?}"),
        }
    }
    // Expected:
    //  65000.50 -> 650005 ticks
    //           -> error Empty
    //       65k -> error BadNumber("65k")
    //  65000.55 -> error OffTick { price: 65000.55, tick: 0.1 }
}
```

Tính tay dòng đầu: 65000,50 / 0,10 = 650.005 tick. Với 65000,55, số tick gần nhất là 650.005 hoặc 650.006 (65000,50 hoặc 65000,60), cả hai đều lệch 0,05, lớn hơn rất nhiều so với dung sai, nên bị từ chối vì không nằm trên lưới tick.

**Toán tử `?`** là mảnh ghép tiện dụng quan trọng nhất: `expr?` nghĩa là "nếu đây là `Err` thì trả nó ra khỏi hàm hiện tại ngay; không thì lấy giá trị trong `Ok`". Nó thay cho việc lan truyền exception, nhưng mọi chỗ lỗi có thể thoát ra khỏi hàm đều hiện rõ trong mã nguồn.

Còn crash thì sao? `panic!` có tồn tại (và `.unwrap()` trên `None`/`Err` sẽ panic), nhưng nó dành cho bug — "chuyện này lẽ ra không thể xảy ra". Nhiều team trading cấm `.unwrap()` trong code hot path và gateway khi review, vì một lần panic trong order gateway cũng là sự cố 3 giờ sáng y như segfault.

> **Góc phỏng vấn:** "Rust xử lý lỗi thế nào?" `Result<T, E>` + `?` cho lỗi có thể phục hồi mà hệ thống kiểu buộc bạn xử lý; `panic!` cho bug. Điểm cộng: lỗi là giá trị nên không có luồng điều khiển ẩn và không tốn chi phí unwinding trên nhánh thành công.

---

## 7. Enum và `match`: mô hình hoá sự kiện lệnh

**Enum** của Rust là *sum type* (kiểu tổng): một giá trị là đúng một trong vài biến thể (variant), và mỗi biến thể mang dữ liệu riêng. Chúng hợp hoàn hảo với các loại message trong hệ thống trading, nơi báo cáo từ sàn là ack, fill, cancel hoặc reject — không bao giờ hai thứ cùng lúc.

```rust
#[derive(Debug, Clone, Copy, PartialEq)]
enum Side { Buy, Sell }

#[derive(Debug)]
enum OrderEvent {
    Ack { client_id: u64 },
    Fill { client_id: u64, side: Side, price_ticks: i64, qty: i64 },
    Cancelled { client_id: u64 },
    Rejected { client_id: u64, reason: String },
}

struct Position { qty: i64, cash_ticks: i64 }

impl Position {
    fn on_event(&mut self, ev: &OrderEvent) {
        match ev {
            OrderEvent::Fill { side: Side::Buy, price_ticks, qty, .. } => {
                self.qty += qty;
                self.cash_ticks -= price_ticks * qty;
            }
            OrderEvent::Fill { side: Side::Sell, price_ticks, qty, .. } => {
                self.qty -= qty;
                self.cash_ticks += price_ticks * qty;
            }
            OrderEvent::Rejected { reason, .. } => eprintln!("reject: {reason}"),
            OrderEvent::Ack { .. } | OrderEvent::Cancelled { .. } => {}
        }
    }
}

fn main() {
    let mut pos = Position { qty: 0, cash_ticks: 0 };
    let events = [
        OrderEvent::Ack { client_id: 1 },
        OrderEvent::Fill { client_id: 1, side: Side::Buy, price_ticks: 650_000, qty: 3 },
        OrderEvent::Fill { client_id: 2, side: Side::Sell, price_ticks: 650_010, qty: 1 },
        OrderEvent::Rejected { client_id: 3, reason: "price collar".into() },
    ];

    for ev in &events {
        pos.on_event(ev);
    }

    println!("qty={} cash_ticks={}", pos.qty, pos.cash_ticks);
    // Expected (the reject line goes to stderr): qty=2 cash_ticks=-1299990
}
```

Tính tay: mua 3 ở 650.000 → qty 3, cash −1.950.000; bán 1 ở 650.010 → qty 2, cash −1.950.000 + 650.010 = −1.299.990.

Tính năng ăn tiền là `match` **phải vét hết các trường hợp** (exhaustive). Tháng sau thêm một biến thể `Expired { client_id: u64 }`, và mọi `match` chưa xử lý nó đều không biên dịch được (`error[E0004]: non-exhaustive patterns`). Trong C++ với `switch` trên một `enum` có kèm `default:`, message mới âm thầm rơi vào nhánh default — nguồn gốc kinh điển của sai lệch vị thế.

Hai ghi chú thiết kế:

- Enum lớn bằng biến thể lớn nhất cộng một tag. `Rejected` chứa một `String` (24 byte); nếu bạn quan tâm kích thước sự kiện trong hàng đợi, hãy lưu **mã** lý do (`u16`).
- Dùng nó cho **state machine** nữa: `enum OrderState { PendingNew, Live { leaves: i64 }, PartiallyFilled { .. }, Done }` khiến các trạng thái vô lý không thể biểu diễn được.

---

## 8. Zero-cost abstraction: iterator, generic, newtype

"Zero-cost" nghĩa là: abstraction biên dịch ra đúng mã máy bạn sẽ tự viết tay. Rust lấy ý tưởng của C++ và giữ nguyên nó.

### Iterator

```rust
// Notional of all buy fills: no explicit loop, no temporary Vec
fn buy_notional(fills: &[(i64, i64, bool)]) -> i64 {
    fills.iter()
        .filter(|(_, _, is_buy)| *is_buy)
        .map(|(px, qty, _)| px * qty)
        .sum()
}
```

Chuỗi `iter().filter().map().sum()` là lazy và không cấp phát gì; trong bản release nó biên dịch thành một vòng lặp duy nhất, nhanh như `for` viết tay. Iterator còn loại bỏ phần lớn **bounds check** (kiểm tra chỉ số): đánh chỉ số `v[i]` trong Rust kiểm tra `i < v.len()` (và panic nếu sai), còn duyệt bằng iterator thì không cần.

### Generic và trait object

**Generic** (`fn run<S: Strategy>(s: &mut S)`) được biên dịch riêng cho từng kiểu cụ thể — **monomorphisation**, như template của C++ — nên lời gọi là tĩnh và inline được. **Trait object** (`fn run(s: &mut dyn Strategy)`) dispatch qua **vtable**, như hàm ảo. Cùng sự đánh đổi như bài 05, mục 8, cùng câu trả lời: generic ở hot path, `dyn` ở rìa hệ thống (plug-in, collection chứa nhiều kiểu khác nhau).

### Newtype: an toàn kiểu miễn phí

```rust
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
struct PriceTicks(i64);

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
struct Qty(i64);

fn send_order(price: PriceTicks, qty: Qty) { /* ... */ }

// send_order(Qty(5), PriceTicks(650_000));  // error[E0308]: mismatched types
```

**Newtype** bọc một giá trị trong một struct. Lúc chạy `PriceTicks` chỉ là một `i64` (cùng kích thước, cùng thanh ghi), nhưng compiler không cho bạn truyền khối lượng vào chỗ cần giá. Đảo tham số kiểu `send_order(qty, price)` là một cách có thật để gửi lệnh 650.000 lot ở giá 5.

---

## 9. Concurrency không sợ hãi: `Send`, `Sync`, thread và channel

Rust mở rộng ownership sang thread bằng hai **marker trait** mà compiler tự tính:

- **`Send`**: giá trị kiểu này có thể được **move** sang thread khác.
- **`Sync`**: một `&T` có thể được **chia sẻ** giữa các thread (tức `&T` là `Send`).

Hầu hết các kiểu đều có cả hai. Ngoại lệ chính là những kiểu nguy hiểm: `Rc<T>` (refcount không atomic) không `Send` cũng không `Sync`; `RefCell<T>` (kiểm tra mượn lúc chạy, cho một thread) không `Sync`. Thử gửi một `Rc` vào `std::thread::spawn` là chương trình không biên dịch (`error[E0277]: Rc<...> cannot be sent between threads safely`). Phiên bản an toàn cho thread là `Arc<T>` (refcount atomic — đúng là `shared_ptr`) và `Mutex<T>` / `RwLock<T>`.

Bố cục điển hình của một process trading: một thread market data decode message rồi chuyển sang thread strategy qua một channel.

```rust
use std::sync::mpsc;
use std::thread;

#[derive(Debug, Clone, Copy)]
struct BookTop { bid: i64, ask: i64, seq: u64 }

fn main() {
    // A bounded channel: if the strategy falls behind, the sender blocks (back-pressure)
    let (tx, rx) = mpsc::sync_channel::<BookTop>(1024);

    let feed = thread::spawn(move || {
        for seq in 0..5u64 {
            let top = BookTop { bid: 650_000 + seq as i64, ask: 650_002 + seq as i64, seq };
            tx.send(top).expect("strategy thread hung up");
        }
        // tx dropped here: the channel closes and the receiver's loop ends
    });

    let strategy = thread::spawn(move || {
        let mut last_mid = 0;

        for top in rx {
            last_mid = (top.bid + top.ask) / 2;
        }

        last_mid
    });

    feed.join().unwrap();
    println!("last mid = {}", strategy.join().unwrap()); // Expected: last mid = 650005
}
```

Tính tay: message cuối có `seq = 4`, nên bid 650.004, ask 650.006, mid 650.005.

Để ý compiler đã kiểm tra giúp bạn những gì: `tx` được **move** vào thread feed và `rx` vào thread strategy (các closure `move`), nên không ai khác dùng được chúng; `BookTop` là `Copy + Send`; không hề có trạng thái dùng chung có thể sửa. Nếu bạn thử cho cả hai thread cùng sửa một `Vec` mà không có `Mutex`, chương trình sẽ không biên dịch.

Với hot path, channel `mpsc` chuẩn là điểm khởi đầu hợp lý nhưng không phải nhanh nhất. Code Rust low-latency dùng các crate như channel của `crossbeam` hoặc ring buffer SPSC lock-free (bài 09 tự xây một cái bằng C++), cộng với ghim thread và busy-spin — đúng các kỹ thuật như trong C++. Rust đảm bảo **không có data race**; nó **không** đảm bảo không deadlock, không priority inversion hay latency tốt. Những thứ đó vẫn là việc thiết kế của bạn.

> **Hiểu lầm thường gặp:** "Rust ngăn mọi bug concurrency." Nó ngăn data race trong safe code. Deadlock (hai mutex bị khoá theo thứ tự ngược nhau), race logic (kiểm tra vị thế rồi gửi lệnh dựa trên một giá trị đã cũ) và starvation vẫn có thể xảy ra.

---

## 10. Async với tokio: nhiều kết nối, ít thread

Một process trading crypto thường giữ hàng chục kết nối WebSocket: market data và stream lệnh riêng trên nhiều sàn, mỗi kết nối có heartbeat, reconnect và rate limit. Mỗi kết nối một thread hệ điều hành thì chạy được nhưng tốn bộ nhớ và context switch. **Async** Rust cho phép một thread tung hứng nhiều tác vụ I/O.

Khái niệm gói gọn trong bốn ý:

1. Một `async fn` trả về một **future** — giá trị mô tả một công việc có thể tạm dừng trong lúc chờ I/O. Future là **lazy**: không có gì xảy ra cho tới khi có ai `.await` hoặc spawn nó.
2. Một **runtime** (chuẩn trên thực tế là **tokio**) poll các future, cất chúng đi khi socket chưa có dữ liệu và đánh thức khi có (dùng epoll trên Linux, kqueue trên macOS).
3. `tokio::spawn` chạy một task song song; `tokio::select!` chờ nhiều future và chạy nhánh của future nào xong trước.
4. Task không được **block**: một vòng lặp CPU dài hoặc `std::thread::sleep` bên trong task sẽ làm đứng mọi task khác trên worker thread đó.

Phác thảo một kết nối tới sàn. Nó cần crate `tokio`, và các kiểu WebSocket chỉ là hình nhân đứng thế với phần thân bị lược bỏ, không phải API của thư viện thật — hãy đọc để thấy hình dáng, không phải để biên dịch:

```rust
use std::time::Duration;
use tokio::time::{interval, sleep};

// Stand-ins for a real WebSocket client, split into a read half and a write half
struct Reader;
struct Writer;
async fn connect(url: &str) -> Result<(Reader, Writer), String> { todo!() }
impl Reader { async fn next_message(&mut self) -> Option<String> { todo!() } }
impl Writer { async fn send_ping(&mut self) -> Result<(), String> { todo!() } }

async fn run_feed(url: &str) {
    let mut backoff = Duration::from_millis(100);

    loop {
        match connect(url).await {
            Ok((mut reader, mut writer)) => {
                backoff = Duration::from_millis(100);         // reset after a good connect
                let mut heartbeat = interval(Duration::from_secs(15));

                loop {
                    tokio::select! {
                        msg = reader.next_message() => match msg {
                            Some(m) => handle(m),             // decode + forward to the strategy
                            None => break,                    // stream closed: reconnect
                        },
                        _ = heartbeat.tick() => {
                            if writer.send_ping().await.is_err() { break; }
                        }
                    }
                }
            }
            Err(e) => eprintln!("connect failed: {e}"),
        }

        sleep(backoff).await;                                 // exponential backoff, capped
        backoff = (backoff * 2).min(Duration::from_secs(30));
    }
}

fn handle(_m: String) {}
```

Sự cố mất kết nối lúc 3 giờ sáng giờ chỉ còn vài dòng: stream kết thúc, vòng trong `break`, vòng ngoài ngủ theo **exponential backoff** (100 ms, 200 ms, 400 ms … tối đa 30 s) rồi kết nối lại. (Bài 37 bổ sung những gì phải làm *sau* khi kết nối lại: đăng ký lại, đồng bộ lại book từ snapshot, đối soát lệnh.)

Async hợp và không hợp ở đâu:

| Workload | Lựa chọn hợp |
|---|---|
| Nhiều kết nối tới sàn, gọi REST, dịch vụ rủi ro/vị thế, bộ ghi dữ liệu | **Async (tokio)** — nặng về I/O, hàng nghìn task, latency tính bằng ms |
| Đường tick-to-trade của một strategy HFT | **Thread riêng được ghim**, busy-spin trên một ring buffer, không có runtime nào xếp lịch xen vào |

Một kiến trúc phổ biến kết hợp cả hai: các task async giữ phần rìa mạng và chuyển message đã decode cho một lõi strategy đồng bộ, đơn luồng qua các hàng đợi lock-free.

---

## 11. Ghi chú hiệu năng: `unsafe`, bounds check, FFI

Rust cùng hạng hiệu năng với C++ vì nó biên dịch qua LLVM (cùng back end với clang), không runtime, không GC. Vài điểm thực tế:

- **Bounds check**: `v[i]` kiểm tra chỉ số. Trong vòng lặp nóng, ưu tiên iterator hoặc slice (compiler thường chứng minh được giới hạn một lần), và hãy đo trước khi nghĩ tới `get_unchecked`.
- **`unsafe`**: một khối cho phép dereference con trỏ thô, gọi hàm C hoặc bỏ qua kiểm tra. Nó không tắt borrow checker; nó cho bạn đưa ra những lời hứa compiler không tự kiểm chứng được. Thực hành tốt: giữ `unsafe` nhỏ, bọc trong API an toàn, kèm comment nêu bất biến (`// SAFETY: idx < len checked above`). Một ring buffer hay driver mạng kernel-bypass sẽ có ít nhiều `unsafe`.
- **Tràn số nguyên**: panic ở bản debug, mặc định âm thầm quay vòng ở bản release. Với khối lượng và PnL, dùng `checked_add` / `saturating_add` ở chỗ có thể tràn, hoặc `i128` cho notional trung gian.
- **Cấp phát**: cùng quy tắc như bài 05 — `Vec::with_capacity`, tái dùng buffer bằng `clear()`, tránh dựng `String` và `format!` trên hot path, dùng slice `&str` / `&[u8]` để parse zero-copy.
- **FFI (foreign function interface)**: Rust gọi thẳng C (`extern "C"`) và có thể xuất ABI kiểu C, nên có thể nối với lõi C++ qua một lớp C. **PyO3** dựng module mở rộng cho Python bằng Rust — con đường phổ biến để đặt một lõi Rust nhanh bên dưới API research bằng Python.
- **SIMD**: intrinsic trong `std::arch` và auto-vectorization hoạt động như trong C++ (bài 08); module di động `std::simd` từ lâu chỉ có trên nightly — hãy kiểm tra tình trạng hiện tại.

---

## 12. C++ hay Rust: lựa chọn cho một team trading

Không có người thắng tuyệt đối; đây là quyết định theo team và codebase.

| Tiêu chí | C++ | Rust |
|---|---|---|
| An toàn bộ nhớ / thread | Kỷ luật, review, sanitizer, phân tích tĩnh | Đảm bảo lúc biên dịch trong safe code |
| Trần latency | Hạng cao nhất | Cùng hạng trên thực tế |
| Code sẵn có, SDK của vendor, FIX engine, thư viện kernel-bypass | Khổng lồ, trưởng thành | Đang lớn; thường qua binding C |
| Nguồn tuyển dụng cho việc low-latency | Lớn, giàu kinh nghiệm | Nhỏ hơn, tăng nhanh |
| Đường cong học | Dài (UB, tính năng cũ) | Dốc lúc đầu (borrow checker) |
| Build, package, test | Phân mảnh (CMake, Conan/vcpkg…) | Cargo, một chuẩn chung |
| Networking async | Vài thư viện (Asio, …) | Hệ sinh thái tokio, rất mạnh |

Các quyết định điển hình trên thực tế:

- **HFT / market maker lâu năm với lõi C++ lớn**: giữ C++, có thể viết các dịch vụ độc lập mới (bộ ghi dữ liệu, rủi ro, công cụ) bằng Rust.
- **Công ty trading crypto mới**: Rust từ đầu tới cuối là phổ biến — an toàn cộng async cho hàng chục kết nối tới sàn, và yêu cầu latency (từ micro giây tới mili giây qua internet tới sàn) hoàn toàn trong tầm với.
- **Quỹ nặng về research**: Python cho research, với Rust (qua PyO3) hoặc C++ (qua pybind11) cho vài kernel nóng.

Với sự nghiệp của bạn, kế hoạch an toàn nhất là: vững C++ (vẫn là ngôn ngữ phỏng vấn ở hầu hết công ty HFT), học đủ Rust để đọc và viết dịch vụ, và giải thích được bảng trên.

> **Góc phỏng vấn:** Nếu bị hỏi "C++ hay Rust cho một order gateway mới?", đừng chọn phe mù quáng. Hỏi về codebase hiện có, kỹ năng của team, mục tiêu latency và các sàn (giao thức nhị phân colocated hay WebSocket qua internet), rồi lập luận từ đó.

---

## 13. Bài tập thực hành

### Bài 1 — Đoán phán quyết của compiler

Đoạn nào biên dịch được? Đoạn nào không thì vi phạm quy tắc gì?

```rust
// (a)
let s = String::from("BTC-PERP");
let t = s;
println!("{s}");

// (b)
let q = Quote { bid: 1, ask: 2 };   // Quote derives Clone, Copy
let r = q;
println!("{}", q.bid);

// (c)
let mut v = vec![1, 2, 3];
let first = &v[0];
v.push(4);
println!("{first}");
```

**Đáp án:** (a) không biên dịch: `String` không phải `Copy`, nên `let t = s` **move** nó và `s` không dùng được nữa (E0382). (b) biên dịch được: `Quote` là `Copy`, nên `let r = q` copy hai số `i64` và `q` vẫn hợp lệ. (c) không biên dịch: `first` là một shared borrow vẫn được dùng sau `v.push(4)`, mà push cần mutable borrow (E0502) — compiler đang chặn đúng con bug "con trỏ vào vector đã cấp phát lại".

### Bài 2 — Sửa lỗi borrow bằng chỉ số

Viết lại (c) để nó biên dịch và in phần tử đầu tiên sau khi push.

**Đáp án:** Giữ chỉ số hoặc copy giá trị thay vì giữ reference:

```rust
let mut v = vec![1, 2, 3];
let first_idx = 0;
v.push(4);
println!("{}", v[first_idx]); // Expected: 1
```

Hoặc `let first = v[0];` (`i32` là `Copy`, nên đây là copy giá trị và không giữ borrow nào). Ý tưởng này mang thẳng sang order book: lưu **chỉ số** của mức giá, không lưu reference.

### Bài 3 — Tính vị thế bằng tay

Dùng code `Position::on_event` ở mục 7, bắt đầu từ trạng thái không có vị thế, xử lý: Fill Buy 2 @ 100, Fill Buy 1 @ 103, Fill Sell 3 @ 104, Rejected, Ack. `qty` và `cash_ticks` bằng bao nhiêu? PnL đã chốt (realised PnL) tính bằng tick là bao nhiêu?

**Đáp án:** Mua 2 @ 100 → qty 2, cash −200. Mua 1 @ 103 → qty 3, cash −303. Bán 3 @ 104 → qty 0, cash −303 + 312 = **+9**. Reject và Ack không thay đổi gì. Cuối cùng `qty = 0`, `cash_ticks = 9`; vì vị thế đã về 0, PnL đã chốt chính là cash: **+9 tick** (chưa trừ phí).

### Bài 4 — Thêm một biến thể sự kiện

Sàn ra mắt lệnh huỷ do "self-trade prevention". Bạn thêm `OrderEvent::StpCancelled { client_id: u64 }`. Chuyện gì xảy ra khi build, và vì sao điều đó tốt?

**Đáp án:** Mọi `match` vét hết trên `OrderEvent` mà không nhắc tới biến thể mới đều báo E0004 (non-exhaustive patterns), kể cả `Position::on_event` — nhưng chỉ khi nó không có nhánh wildcard `_ =>`. Đó chính là mục đích: compiler liệt kê mọi chỗ phải quyết định lệnh huỷ STP có nghĩa là gì. Bài học: **tránh nhánh `_ =>` gom tất cả trên enum message**, hãy liệt kê biến thể tường minh (như mục 7 làm với `Ack | Cancelled`), để biến thể mới không thể lọt qua trong im lặng.

### Bài 5 — Chạy tay `parse_price`

Với tick 0,10, `parse_price` trả về gì cho `"0.30"`, `"abc"` và `"65000.04"`?

**Đáp án:** `"0.30"`: trong dấu phẩy động 0,30 / 0,10 = 2.9999999999999996; `round()` cho 3; 3 × 0,10 = 0.30000000000000004, lệch 0,30 khoảng 5,6e-17, nhỏ hơn rất xa dung sai 1e-7 → `Ok(3)`. `"abc"`: `parse` thất bại → `Err(BadNumber("abc"))`. `"65000.04"`: số tick gần nhất là 650.000 (65000,00), lệch 0,04 > 1e-7 → `Err(OffTick { .. })`. Chính phép kiểm tra dung sai làm cho phép chia số thực trở nên an toàn.

### Bài 6 — Tìm bug threading

Một đồng nghiệp viết:

```rust
use std::rc::Rc;
use std::cell::RefCell;

let book = Rc::new(RefCell::new(Vec::<i64>::new()));
let b2 = book.clone();
std::thread::spawn(move || b2.borrow_mut().push(1));
```

Chuyện gì xảy ra và sửa thế nào?

**Đáp án:** Nó không biên dịch: `Rc` không phải `Send` (refcount không atomic), nên `b2` không thể move vào thread mới (E0277); `RefCell` cũng không phải `Sync`. Sửa: `Arc<Mutex<Vec<i64>>>` và `b2.lock().unwrap().push(1)` — hoặc tốt hơn cho một thiết kế trading, đừng chia sẻ book chút nào: giao nó cho một thread và gửi cập nhật qua channel (mục 9).

### Bài 7 — Thiết kế: phần nào viết async?

Bạn xây một hệ thống stat-arb crypto: market data từ 6 sàn qua WebSocket, một strategy tính spread ở mỗi cập nhật, lệnh gửi qua REST và WebSocket, một bộ ghi fill vào Postgres. Thành phần nào viết bằng tokio, thành phần nào là thread thường?

**Đáp án:** Tokio cho phần rìa nặng về I/O: 6 kết nối market data (reconnect, heartbeat, backoff), các order gateway (REST + WebSocket riêng), bộ ghi fill (client database async). Lõi strategy là một thread đồng bộ, được cấp dữ liệu qua một channel có giới hạn hoặc ring buffer: nó nặng về CPU, phải tất định (cùng code để replay backtest, bài 12), và không được để task khác làm đứng. Nếu latency trở nên quan trọng, ghim thread đó và busy-poll hàng đợi của nó.

---

## 14. Tóm tắt

- Rust cho hiệu năng cùng hạng C++ (LLVM, không GC, zero-cost abstraction) trong khi compiler từ chối use-after-free, dangling reference và data race trong safe code.
- **Ownership**: một chủ, **mặc định là move**, `.clone()` cho những bản copy hiện rõ, drop = RAII.
- **Borrowing**: nhiều `&T` hoặc một `&mut T`; nó biến bug vô hiệu hoá con trỏ của bài 05 thành lỗi biên dịch. Dùng chỉ số thay cho reference trong cấu trúc book.
- **Lifetime** mô tả reference được mượn còn hợp lệ bao lâu; thường được tự suy ra.
- **`Option`/`Result` + `?`**: không null, không exception; `panic!` chỉ cho bug; tránh `.unwrap()` trong gateway.
- **Enum + `match` vét hết** mô hình hoá sự kiện lệnh và state machine; tránh nhánh gom `_ =>`.
- **Generic** = template (tĩnh, inline được), **`dyn Trait`** = virtual call; **newtype** thêm an toàn kiểu miễn phí.
- **`Send`/`Sync`** biến an toàn thread thành thuộc tính lúc biên dịch; channel và `Arc<Mutex<_>>` là công cụ; deadlock vẫn có thể xảy ra.
- **Async (tokio)** hợp với nhiều kết nối I/O; hot path ở lại trên các thread riêng.
- Chọn C++ hay Rust tuỳ vào codebase, team, các sàn và mục tiêu latency.

### Thuật ngữ chính

| Thuật ngữ | Nghĩa dễ hiểu |
|---|---|
| Ownership | Mỗi giá trị có một chủ, chủ giải phóng nó khi ra khỏi scope |
| Move | Chuyển quyền sở hữu; biến cũ không dùng được nữa |
| Borrow (`&T`, `&mut T`) | Reference: nhiều cái chỉ đọc hoặc một cái đọc-ghi |
| Borrow checker | Phần compiler thực thi quy tắc mượn |
| Lifetime (`'a`) | Vùng code mà một reference còn hợp lệ |
| `Option` / `Result` | "Có thể có giá trị" / "giá trị hoặc lỗi", thay cho null và exception |
| Toán tử `?` | Trả lỗi ra sớm, nếu không thì lấy giá trị |
| `match` vét hết | Mọi biến thể enum phải được xử lý, nếu không sẽ không biên dịch |
| Monomorphisation | Biên dịch một bản riêng của code generic cho mỗi kiểu cụ thể |
| Newtype | Struct một trường, cho giá trị một kiểu riêng mà không tốn gì |
| `Send` / `Sync` | An toàn để move sang / chia sẻ giữa các thread |
| `Arc` | Con trỏ đếm tham chiếu atomic (`shared_ptr` của Rust) |
| Future / tokio | Phép tính async tạm dừng được / runtime async phổ biến nhất |
| `unsafe` | Code nơi bạn tự giữ những bất biến compiler không kiểm được |

### Đọc thêm

- Steve Klabnik và Carol Nichols, *The Rust Programming Language* ("the Book", miễn phí trên mạng) — các chương ownership, enum, xử lý lỗi, concurrency.
- Tutorial của tokio (tokio.rs) — khái niệm async và `select!`.
- Mara Bos, *Rust Atomics and Locks* — cầu nối sang bài 09.

Bài tiếp theo: **bố cục bộ nhớ và cache của CPU** — vì sao dữ liệu nằm ở đâu trong bộ nhớ quan trọng không kém ngôn ngữ bạn dùng để viết nó.
