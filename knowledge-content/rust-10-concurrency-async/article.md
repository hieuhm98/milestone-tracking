# Concurrency và Async

Web server dành phần lớn đời mình để chờ: chờ mạng, chờ database, chờ ổ đĩa. Server mỗi lúc chỉ xử lý một request sẽ lãng phí gần hết thời gian đó. Rust cho bạn hai công cụ để làm nhiều việc cùng lúc, **thread** và **async task**, và compiler kiểm tra để cả hai không gây data race.

## 1. Concurrency và parallelism

**Concurrency** là nhiều công việc đang dở dang trong cùng một khoảng thời gian. **Parallelism** là nhiều công việc thực thi tại cùng một thời điểm, trên các nhân CPU khác nhau. Một đầu bếp trông ba cái nồi là concurrency. Ba đầu bếp là parallelism.

Loại công việc quyết định công cụ.

| Loại công việc | Ví dụ | Phù hợp |
|---|---|---|
| I/O-bound (chủ yếu chờ) | request HTTP, truy vấn database | async task |
| CPU-bound (chủ yếu tính) | băm mật khẩu, đổi cỡ ảnh | thread |

JavaScript chạy code của bạn trên một thread với event loop. Python có `asyncio` và thread. Rust có cả hai mô hình, và async task có thể chạy trên nhiều nhân cùng lúc.

## 2. Thread

`std::thread::spawn` khởi động một thread của hệ điều hành và trả về một handle. Gọi `join` sẽ chờ thread chạy xong và lấy kết quả.

```rust
use std::thread;

fn main() {
    let numbers = vec![1, 2, 3, 4];
    let handle = thread::spawn(move || numbers.iter().sum::<i32>());

    println!("{}", handle.join().unwrap()); // 10
}
```

Closure cần `move` vì thread mới có thể sống lâu hơn hàm đã tạo ra nó. Khi bạn biết chắc các thread xong trước khi hàm trả về, hãy dùng `thread::scope`. Trong scope, thread được phép mượn biến cục bộ:

```rust
use std::thread;

fn main() {
    let numbers = vec![1, 2, 3, 4];
    let (left, right) = numbers.split_at(2);

    thread::scope(|s| {
        s.spawn(|| println!("left: {}", left.iter().sum::<i32>()));
        s.spawn(|| println!("right: {}", right.iter().sum::<i32>()));
    });

    println!("still mine: {numbers:?}");
}
```

Hai dòng in bên trong scope có thể ra theo thứ tự bất kỳ.

> **Lỗi hay gặp:** không join thread đã spawn. Khi `main` trả về, cả chương trình thoát và các thread chưa xong bị dừng giữa chừng.

## 3. Channel

Thay vì dùng chung bộ nhớ rồi khóa lại, các thread có thể gửi tin nhắn cho nhau. Thư viện chuẩn có **channel** nhiều người gửi, một người nhận, trong `std::sync::mpsc`.

```rust
use std::sync::mpsc;
use std::thread;

fn main() {
    let (tx, rx) = mpsc::channel();

    for id in 1..=3 {
        let tx = tx.clone();

        thread::spawn(move || tx.send(id * 10).unwrap());
    }

    drop(tx);

    let mut results: Vec<i32> = rx.iter().collect();
    results.sort();

    println!("{results:?}"); // [10, 20, 30]
}
```

Gửi một giá trị là move nó đi, nên bên gửi không còn chạm vào được. Riêng luật này đã loại bỏ cả một họ bug.

Vòng lặp trên `rx` chỉ kết thúc khi **mọi** sender đã bị drop. Vì vậy ví dụ drop `tx` gốc. Thiếu dòng đó, chương trình chờ mãi mãi.

`mpsc::sync_channel(n)` tạo channel có giới hạn. Khi đầy, bên gửi phải chờ, nhờ đó bên sản xuất nhanh không làm tràn bộ nhớ. Cơ chế này gọi là backpressure.

## 4. Send và Sync

Đằng sau sự an toàn này là hai marker trait. Bạn hiếm khi tự hiện thực: compiler suy ra chúng từ các field của kiểu.

- `Send`: giá trị kiểu này được phép **move** sang thread khác.
- `Sync`: reference tới nó được phép **chia sẻ** giữa các thread.

| Kiểu | `Send` | `Sync` |
|---|---|---|
| `i32`, `String`, `Vec<T>` của các kiểu đó | có | có |
| `Rc<T>` | không | không |
| `RefCell<T>` | có, nếu `T` có | không |
| `Arc<T>` | có, nếu `T` là `Send` và `Sync` | cùng điều kiện |
| `Mutex<T>` | có, nếu `T` là `Send` | cùng điều kiện |

`thread::spawn` yêu cầu closure phải `Send`. Nếu bạn bắt giữ một `Rc`, build thất bại với thông báo nêu rõ kiểu không an toàn. Ở nhiều ngôn ngữ, cùng lỗi đó là một bug mỗi tuần xuất hiện một lần trên production.

Hãy nhớ giới hạn của bảo đảm này. Rust ngăn **data race**, tức là truy cập cùng vùng nhớ mà không đồng bộ. Nó không ngăn deadlock hay lỗi logic do thứ tự thời gian.

## 5. async, await và future

Một `async fn` trả về một **future**: giá trị mô tả công việc có thể tạm dừng và tiếp tục. `.await` chạy future và trong lúc chờ thì trả thread lại để task khác dùng.

```predict
{"question":"Chương trình này in ra gì?","code":"async fn hello(n: u8) {\n    println!(\"hello {n}\");\n}\n\n#[tokio::main]\nasync fn main() {\n    let a = hello(1);\n    let b = hello(2);\n\n    println!(\"start\");\n    b.await;\n    a.await;\n}","options":["hello 1, hello 2, start","start, hello 1, hello 2","start, hello 2, hello 1","hello 2, hello 1, start"],"answer":2,"explanation":"Gọi hàm async chỉ tạo ra future. Thân hàm chạy khi được await, nên 'start' ra trước và thứ tự đi theo các lệnh await, không theo lệnh gọi."}
```

Future là **lazy**. Điều này khác promise của JavaScript, thứ bắt đầu chạy ngay khi được tạo. Future của Rust không được await thì không bao giờ chạy, và compiler sẽ cảnh báo.

Bên dưới, compiler biến mỗi `async fn` thành một state machine (máy trạng thái). Mỗi `.await` là một điểm nó có thể dừng rồi chạy tiếp sau. Không thread nào bị chiếm trong lúc dừng, nên một server giữ được hàng nghìn request đang chờ.

## 6. Runtime tokio

Ngôn ngữ cung cấp `async` và `await`, nhưng không kèm động cơ để chạy future. Động cơ đó là **runtime**, và khóa học dùng tokio 1. Để thử các ví dụ dưới đây, thêm nó với đầy đủ feature:

```toml
[dependencies]
tokio = { version = "1", features = ["full"] }
```

`#[tokio::main]` tạo runtime và chạy `async fn main` của bạn trên đó. Mặc định nó dùng mỗi nhân CPU một worker thread.

```rust
use std::time::Duration;
use tokio::time::sleep;

async fn load(name: &str, ms: u64) -> String {
    sleep(Duration::from_millis(ms)).await;

    format!("{name} ready")
}

#[tokio::main]
async fn main() {
    let (a, b) = tokio::join!(load("tasks", 200), load("user", 300));

    println!("{a}, {b}"); // after about 300 ms, not 500
}
```

| Công cụ | Làm gì |
|---|---|
| `a.await; b.await;` | chạy lần lượt |
| `tokio::join!(a, b)` | chạy đồng thời, chờ cả hai |
| `tokio::select!` | lấy cái xong trước, drop các cái còn lại |
| `tokio::spawn(a)` | tạo task mới tự chạy |

`join!` tương đương `Promise.all`. Task được spawn bắt đầu mà không cần await, có thể chuyển giữa các worker thread, do đó phải là `Send` và `'static`. Await handle của nó cho một `Result`, vì task có thể đã panic hoặc bị hủy.

Để gửi tin giữa các task, tokio có channel riêng, ví dụ `tokio::sync::mpsc`, với `send` và `recv` được await và không chặn thread.

## 7. Đừng bao giờ chặn runtime

Một worker thread chạy nhiều task bằng cách chuyển qua lại tại các điểm `.await`. Task tính toán quá lâu, hoặc gọi hàm blocking, sẽ không bao giờ tới điểm đó. Mọi task khác đang chờ trên thread ấy bị kẹt theo.

```bughunt
{"question":"Đoạn này biên dịch được và trả đúng nội dung, nhưng server chậm hẳn khi tải cao. Dòng nào là thủ phạm?","code":"use std::time::Duration;\n\nasync fn report(rows: Vec<String>) -> String {\n    println!(\"building {} rows\", rows.len());\n    std::thread::sleep(Duration::from_secs(2));\n    tokio::time::sleep(Duration::from_millis(10)).await;\n\n    rows.join(\"\\n\")\n}","bugs":[5],"explanation":"std::thread::sleep chặn cả worker thread suốt hai giây. tokio::time::sleep ở dòng 6 chỉ tạm dừng task này và để task khác chạy.","fix":"Dùng `tokio::time::sleep(...).await` khi cần tạm dừng, hoặc đưa công việc blocking thật sự vào `tokio::task::spawn_blocking`."}
```

Với công việc blocking hoặc nặng CPU, dùng `tokio::task::spawn_blocking`. Nó chạy closure trên một nhóm thread riêng dành cho việc này và trả handle để bạn await.

```rust
let total = tokio::task::spawn_blocking(move || heavy_sum(&numbers))
    .await
    .expect("the blocking task panicked");
```

> **Lỗi hay gặp:** tin rằng viết `async` trước hàm thì thân hàm không còn blocking. Không phải. Chỉ những thao tác được await mới trả thread lại.

## 8. Trạng thái dùng chung giữa các task

Task chia sẻ dữ liệu giống thread: `Arc` để cùng sở hữu và khóa để sửa. Câu hỏi là dùng khóa nào.

`std::sync::Mutex` ổn khi bạn khóa, sửa rồi mở mà không await ở giữa. Guard còn sống tại một `.await` thường làm future không còn `Send`, và `tokio::spawn` từ chối nó. Nếu thật sự phải giữ khóa qua `.await`, dùng `tokio::sync::Mutex`, có `lock()` cũng được await.

```rust
use std::sync::{Arc, Mutex};

async fn remember(list: Arc<Mutex<Vec<String>>>, title: String) {
    {
        let mut guard = list.lock().unwrap();
        guard.push(title.clone());
    } // unlocked here, before any await

    notify(&title).await;
}
```

```scenario
{"situation":"Một handler giữ cache nhỏ trong bộ nhớ. Khi không có trong cache, nó phải gọi một API ngoài rất chậm rồi lưu kết quả.","choices":[{"label":"Khóa, kiểm tra, mở; gọi API; khóa lại để lưu","outcome":"Request khác không bao giờ bị kẹt sau lời gọi chậm.","tradeoff":"Hai request cùng trượt cache một lúc có thể cùng gọi API.","verdict":"best"},{"label":"Giữ tokio Mutex suốt lời gọi API","outcome":"Mỗi lần trượt cache chỉ gọi một lần, và biên dịch được.","tradeoff":"Mọi request cần cache, kể cả trúng cache, đều phải chờ API chậm.","verdict":"ok"},{"label":"Giữ guard của std Mutex qua await","outcome":"Trong handler hay task được spawn, compiler từ chối future đó.","tradeoff":"Cố lách qua kiểm tra có thể khiến worker thread bị chặn hoặc deadlock.","verdict":"bad"}]}
```

Việc hủy (cancellation) cũng quan trọng. Khi `select!` drop nhánh thua, future đó dừng ở `.await` cuối cùng và không bao giờ chạy tiếp. Transaction của database được rollback khi bị drop, nhưng hai lần ghi riêng có `.await` ở giữa có thể bị làm dở.

## 9. Async trong taskboard

`main.rs` của server cho thấy các mảnh ghép cùng nhau.

```rust
#[tokio::main]
async fn main() -> anyhow::Result<()> {
    // ... read configuration, connect the database
    let listener = tokio::net::TcpListener::bind(addr).await?;

    axum::serve(listener, app(state, static_dir))
        .with_graceful_shutdown(shutdown())
        .await?;

    Ok(())
}
```

`shutdown()` là một future hoàn thành khi tiến trình được yêu cầu dừng. Nó chờ hai tín hiệu và lấy cái đến trước:

```rust
tokio::select! {
    _ = ctrl_c => {}
    _ = terminate => {}
}
```

`ctrl_c` dùng cho terminal trên mọi hệ điều hành. `terminate` là `SIGTERM` của Unix, tín hiệu Docker gửi khi dừng container. Trên hệ khác nó là future không bao giờ xong, nên chỉ `ctrl_c` thắng được. Sau tín hiệu, server ngừng nhận kết nối mới và để các request đang xử lý chạy xong.

Trong `auth.rs`, băm mật khẩu bằng argon2 **cố ý** chậm và dùng CPU liên tục, nên được đưa vào `spawn_blocking`. Kết quả có hai lớp lỗi: một từ việc join task và một từ chính việc băm. Đó là lý do có hai lời gọi `map_err` liên tiếp.

Web front end cũng dùng async, qua `spawn_local`. Nó chạy trong trình duyệt trên một thread, nên future của nó không cần `Send`.

## 10. Tóm tắt

- Async hợp với việc chờ, thread hợp với việc tính.
- `thread::spawn` cần `move` và dữ liệu sở hữu; `thread::scope` cho phép mượn.
- Channel move giá trị giữa các thread hoặc task.
- `Send` và `Sync` giúp compiler từ chối data race.
- Future là lazy. Runtime như tokio chạy chúng.
- Đừng chặn worker thread; dùng `spawn_blocking`.
- Đừng giữ guard của khóa `std` qua `.await`.

Bài sau bạn sẽ đặt tất cả những điều này sau HTTP với Axum.
