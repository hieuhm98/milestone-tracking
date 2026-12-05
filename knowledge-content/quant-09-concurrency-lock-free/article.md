# Lập trình đồng thời & lock-free

## 1. Vì sao quant developer cần nắm chủ đề này

Thị trường cổ phiếu Mỹ vừa mở cửa. Thread feed handler của bạn giải mã 400.000 message mỗi giây và chuyển từng cái sang thread strategy. Cứ vài giây, strategy lại phản ứng **trễ hai mili-giây**, và một lệnh lẽ ra khớp ở 100,02 lại khớp ở 100,05.

Thủ phạm: hàng đợi giữa hai thread là một `std::queue` được bảo vệ bằng `std::mutex`. Khi cả hai thread cùng muốn lấy lock, hệ điều hành cho một thread đi ngủ. Tính trung bình thì gần như không tốn gì; nhưng ở phần **tail** (đuôi phân phối latency) thì tốn rất nhiều.

Bạn đã quen concurrency từ việc làm web (event loop của Node, thread pool). Điều khác biệt là thang thời gian: một request web có ngân sách hàng chục mili-giây, còn **hot path** (đường xử lý nóng) của hệ thống giao dịch chỉ có vài micro-giây. Bài này đi từ race và lock tới atomic, một **SPSC ring buffer** có test đàng hoàng, **LMAX Disruptor** và thread pinning.

---

## 2. Thread, process và async I/O

| Mô hình | Là gì | Chia sẻ bộ nhớ? | Dùng điển hình trong trading |
|---|---|---|---|
| **Process** | Một chương trình đang chạy với không gian địa chỉ riêng | Không (chỉ qua shared memory / IPC) | Gateway, strategy, risk là các service riêng; job research Python |
| **Thread** | Một luồng thực thi bên trong process | Có, mọi thứ | Thread feed handler + strategy + logger trong một binary C++ |
| **Async I/O** | Một thread xoay xở nhiều socket bằng event loop (`epoll`, `asyncio`, tokio) | Một thread nên bên trong không có chia sẻ | Bộ thu dữ liệu giữ 30 WebSocket tới các sàn |

Process cô lập (strategy crash không kéo gateway sập theo); thread giao tiếp rẻ nhất nhưng sinh nhiều bug nhất; async I/O có ích khi bạn chủ yếu *chờ* mạng, không giúp gì cho việc tính toán nặng CPU.

**GIL** của Python chỉ cho một thread chạy bytecode tại một thời điểm; trong C++, Rust và Java, các thread thật sự chạy song song — và chính vì thế chúng có thể làm hỏng dữ liệu của nhau.

```text
 NIC --> [feed handler] --q1--> [strategy] --q2--> [order gateway] --> exchange
                                    |
                                    +--q3--> [logger] --> disk
 Mỗi mũi tên là một hàng đợi có đúng một bên ghi và một bên đọc.
```

Mỗi hàng đợi ở đây có **một producer (bên ghi) và một consumer (bên đọc)**. Chính điều đó cho phép xây một hàng đợi cực nhanh (mục 7).

---

## 3. Race condition: khi hai thread cùng chạm vào một dữ liệu

**Race condition** là bug mà kết quả phụ thuộc vào thứ tự chạy của các thread. Trường hợp cơ bản là **data race**: hai thread truy cập cùng một vùng nhớ, ít nhất một bên ghi, và không có gì sắp xếp thứ tự các truy cập đó. Trong C++, đó là **undefined behaviour** (hành vi không xác định): compiler được phép giả định nó không bao giờ xảy ra.

`counter++` thực chất là ba bước: load, cộng, store. Hai thread có thể cùng load 41 và cùng store 42 — mất một lần tăng.

```cpp
#include <atomic>
#include <cstdio>
#include <thread>

int plain_counter = 0;               // shared, unprotected: a data race
std::atomic<int> atomic_counter{0};  // shared, atomic: no race

void work() {
    for (int i = 0; i < 1'000'000; ++i) {
        plain_counter++;                                        // read-modify-write, not atomic
        atomic_counter.fetch_add(1, std::memory_order_relaxed); // one indivisible step
    }
}

int main() {
    std::thread a(work), b(work);
    a.join();
    b.join();
    std::printf("plain  = %d\n", plain_counter);
    std::printf("atomic = %d\n", atomic_counter.load());
}
```

Đáp án đúng là 2.000.000. Trên một lần chạy laptop:

```text
# built with -O0, two runs        # built with -O2
plain  = 1461574                  plain  = 1000000
atomic = 2000000                  atomic = 2000000
plain  = 1478689
atomic = 2000000
```

Không bật tối ưu thì khoảng một phần tư số lần tăng biến mất, mỗi lần chạy mất một lượng khác nhau. Với `-O2` nó in đúng 1.000.000: vì giả định không thread nào khác đụng tới `plain_counter`, compiler biến cả vòng lặp thành "load một lần, cộng một triệu, store một lần", và store của thread này ghi đè lên thread kia. Một đáp án sai mà trông "sạch sẽ" là loại nguy hiểm nhất.

> **Hiểu lầm thường gặp:** "Máy tôi in ra đúng, vậy là không có race." Undefined behaviour có thể qua cả nghìn lần test rồi hỏng trên một máy production đang bận. Hãy chạy **ThreadSanitizer** (`-fsanitize=thread`) trong CI cho mọi thành phần đa luồng.

---

## 4. Mutex, contention và deadlock

**Mutex** (khoá loại trừ lẫn nhau) chỉ cho thread đang giữ khoá chạm vào dữ liệu được bảo vệ. Chi phí của nó có hai mặt:

- **Không tranh chấp** (không ai khác giữ): một lệnh atomic, thường vài chục nano-giây trở xuống.
- **Có tranh chấp**: thread phải chờ sẽ spin một lúc rồi nhờ kernel cho ngủ. Việc đánh thức đi qua bộ lập lịch của OS: cỡ micro-giây, còn lâu hơn nhiều khi máy bận. Đó chính là cú giật 2 ms ở mục 1.

**Contention** (tranh chấp) là mức độ các thread va vào nhau trên cùng một lock. Với các critical section ngắn nhưng dày đặc, latency *trung bình* trông ổn trong khi **p99 / p99.9** rất tệ.

### Deadlock

**Deadlock** là các thread chờ nhau mãi mãi. Công thức kinh điển: hai lock được lấy theo thứ tự ngược nhau.

```cpp
std::mutex positions_mtx;   // protects the position table
std::mutex orders_mtx;      // protects the open-order table

void risk_thread() {        // locks positions, then orders
    std::lock_guard<std::mutex> a(positions_mtx);
    std::this_thread::sleep_for(std::chrono::milliseconds(10));
    std::lock_guard<std::mutex> b(orders_mtx);
    std::puts("risk check done");
}

void oms_thread() {         // locks orders, then positions: OPPOSITE order
    std::lock_guard<std::mutex> a(orders_mtx);
    std::this_thread::sleep_for(std::chrono::milliseconds(10));
    std::lock_guard<std::mutex> b(positions_mtx);
    std::puts("order update done");
}
```

Chạy hai hàm này trên hai thread, chương trình không in ra gì; sau 2 giây nó vẫn treo và chúng tôi phải kill. Mỗi thread giữ một lock và chờ lock còn lại. (`sleep_for` chỉ để chắc chắn gặp thời điểm xấu; ở production nó hiếm khi xảy ra — và vì thế còn tệ hơn.)

Cách sửa:

1. **Một thứ tự lock toàn cục**: ai cũng lấy `positions_mtx` trước `orders_mtx`, ghi rõ quy tắc ngay cạnh chỗ khai báo.
2. **Lấy cả hai cùng lúc** bằng `std::scoped_lock`, vốn có sẵn thuật toán tránh deadlock. Thay mỗi cặp `lock_guard` bằng `std::scoped_lock lock(positions_mtx, orders_mtx);` (thứ tự tham số nào cũng được), chương trình in `risk check done`, `order update done`, `finished`.
3. **Không chia sẻ**: giao dữ liệu cho một thread duy nhất và gửi message cho nó. Hệ thống giao dịch ưa cách này, dẫn tới hàng đợi và lõi event-driven (bài 12).

---

## 5. Atomic và memory ordering (trực giác)

Một **atomic** (`std::atomic<T>`) là biến mà các thao tác không thể bị chia nhỏ: không thread nào thấy được nửa lần ghi, và các thao tác đọc-sửa-ghi như `fetch_add` diễn ra như một bước.

Chỉ vậy thì chưa đủ. Compiler và CPU **sắp xếp lại (reorder)** các thao tác bộ nhớ để chạy nhanh hơn. Trong một thread bạn không bao giờ nhận ra; giữa các thread thì có. Mẫu cốt lõi của cả bài này là **ghi dữ liệu trước, rồi mới giương cờ**:

```cpp
#include <atomic>
#include <cstdio>
#include <thread>

struct Quote {
    double bid;
    double ask;
};

Quote latest;                     // plain data, written by one thread
std::atomic<bool> ready{false};   // the "flag" that publishes it

int main() {
    std::thread feed([] {
        latest = Quote{64000.5, 64001.0};             // 1. write the data
        ready.store(true, std::memory_order_release); // 2. publish: earlier writes become visible
    });

    std::thread strategy([] {
        while (!ready.load(std::memory_order_acquire)) {} // 3. wait for the flag
        // 4. acquire saw the release, so the quote is guaranteed complete here
        std::printf("bid %.1f ask %.1f\n", latest.bid, latest.ask);
    });

    feed.join();
    strategy.join();
}
```

```text
bid 64000.5 ask 64001.0
```

| Ordering | Cam kết | Hình dung |
|---|---|---|
| `relaxed` | Bản thân thao tác là atomic; không hứa gì về vùng nhớ khác | Bộ đếm thống kê |
| `release` (store) | Mọi lần ghi *trước* nó đi kèm theo nó | Dán kín phong bì |
| `acquire` (load) | Nếu nó thấy giá trị đã release, mọi lần ghi trước lần release đó đều thấy được sau nó | Mở phong bì |
| `seq_cst` (mặc định) | Acquire + release + một thứ tự toàn cục cho mọi thao tác seq_cst | Dễ suy luận nhất, đôi khi chậm hơn |

Nếu cả hai bên dùng `relaxed`, strategy có thể thấy `ready == true` mà vẫn đọc phải `latest` cũ hoặc mới ghi một nửa.

**x86 vs ARM.** Trên x86, load và store thông thường vốn đã hành xử như acquire/release (**TSO**, total store order), nên code `relaxed` sai thường vẫn "chạy được" ở đó rồi hỏng trên ARM có thứ tự yếu hơn (Apple M-series, AWS Graviton). Hãy viết theo memory model của C++, đừng viết theo CPU bạn đang test.

> **Góc phỏng vấn:** "Giải thích acquire/release." Vẽ hình ghi-rồi-giương-cờ ở trên: release ở bên ghi bắt cặp với acquire ở bên đọc. Thêm rằng `seq_cst` là mặc định an toàn khi không chắc.

---

## 6. Lock-free, wait-free và compare-and-swap

Đây là các **cam kết về tiến triển (progress guarantee)**: chuyện gì xảy ra với các thread khác nếu một thread bị dừng đúng lúc tệ nhất (bị OS giành CPU, page fault).

| Thuật ngữ | Cam kết | Ví dụ |
|---|---|---|
| **Blocking** | Thread đang giữ lock bị dừng thì mọi người dừng theo | Hàng đợi bảo vệ bằng mutex |
| **Lock-free** | Luôn có ít nhất một thread tiến lên; riêng một thread có thể phải thử lại nhiều lần | Vòng lặp thử lại CAS |
| **Wait-free** | Mọi thao tác xong trong một số bước giới hạn của chính nó | `fetch_add` trên đa số phần cứng; `try_push`/`try_pop` của SPSC |

"Lock-free" **không** có nghĩa là "nhanh"; nó nghĩa là "một thread bị ngưng lịch không thể chặn các thread khác".

Viên gạch cơ bản là **compare-and-swap (CAS)**: "nếu giá trị vẫn là X thì đặt thành Y; không thì cho tôi biết giờ nó là gì". Bốn thread cùng theo dõi vị thế lớn nhất từng thấy, không cần lock:

```cpp
std::atomic<long> max_position{0};   // highest position seen by any thread (risk metric)

// Lock-free "update if larger" with a compare-and-swap (CAS) loop.
void record_position(long pos) {
    long current = max_position.load(std::memory_order_relaxed);

    while (pos > current &&
           !max_position.compare_exchange_weak(current, pos, std::memory_order_relaxed)) {
        // CAS failed: another thread changed it; 'current' now holds the new value, retry
    }
}
// 4 threads each call record_position((i * 7 + t) % 1'000'003) for i < 1,000,000
```

```text
max position = 1000002
```

Kiểm tra lại bằng Python đơn luồng cũng ra 1000002. Mỗi lần CAS thất bại nghĩa là một thread khác đã thành công, nên cả hệ thống là lock-free; nhưng một thread xui xẻo có thể thử lại mãi, nên nó không wait-free.

Hai cái bẫy khi tự viết cấu trúc lock-free:

- **Vấn đề ABA**: một thread đọc con trỏ A rồi bị dừng; các thread khác pop A và sau đó push một node trùng đúng địa chỉ đó. CAS thấy A và thành công một cách sai lầm (cách sửa: gắn version, hazard pointer).
- **Thu hồi bộ nhớ**: bạn không thể `delete` một node mà thread khác có thể vẫn đang đọc.

Vì vậy các team giàu kinh nghiệm tránh cấu trúc lock-free dạng danh sách liên kết và dùng **ring buffer có giới hạn, cấp phát sẵn**, nơi cả hai vấn đề trên không tồn tại.

---

## 7. SPSC ring buffer: thiết kế

**Ring buffer** (bộ đệm vòng) là một mảng cố định dùng làm hàng đợi: bên ghi chạy tới, bên đọc đi theo sau, cả hai quay vòng về đầu mảng.

```text
 capacity = 8, indices grow forever, slot = index & 7

 slot:     0    1    2    3    4    5    6    7
         +----+----+----+----+----+----+----+----+
         |    |    | t2 | t3 | t4 | t5 |    |    |
         +----+----+----+----+----+----+----+----+
                     ^                   ^
                tail = 10            head = 14
                (next to read)       (next to write)

 size = head - tail = 4      free = capacity - size = 4
```

**SPSC** = **single producer, single consumer** (một bên ghi, một bên đọc). Chỉ producer ghi `head`, chỉ consumer ghi `tail`, nên không biến nào có hai bên ghi và không cần CAS. Cả hai thao tác trả về "đầy"/"rỗng" thay vì đứng chờ, nên chúng **wait-free**.

Mỗi lựa chọn thiết kế đều có lý do:

1. **Mảng cấp phát sẵn**: không cấp phát bộ nhớ trên hot path, không ABA, không phải thu hồi.
2. **Dung lượng là luỹ thừa của 2**: `index % capacity` trở thành `index & (capacity - 1)`, một phép AND thay cho phép chia.
3. **Chỉ số chỉ tăng**: kích thước là `head - tail`, đầy là `head - tail == capacity`. Bộ đếm 64-bit phải mất hàng thế kỷ mới tràn, và phép trừ không dấu vẫn đúng kể cả khi tràn.
4. **Ghi rồi mới công bố**: producer ghi slot, rồi store `head` với `release`; consumer load `head` với `acquire`, rồi mới đọc slot (đúng hình phong bì ở mục 5).
5. **Tách cache line** cho `head` và `tail`, nếu không mỗi lần một core ghi sẽ làm mất hiệu lực bản sao ở core kia: **false sharing** (bài 7).
6. **Bản sao cache của chỉ số bên kia**: producer chỉ đọc lại `tail` dùng chung khi hàng đợi *trông có vẻ* đầy; consumer chỉ đọc lại `head` khi *trông có vẻ* rỗng. Điều này cắt giảm mạnh lưu lượng giữa các core.

---

## 8. Cài đặt và kiểm thử SPSC ring buffer bằng C++

```cpp
#include <array>
#include <atomic>
#include <cassert>
#include <cstddef>
#include <cstdint>
#include <cstdio>
#include <optional>
#include <thread>

// Single-producer single-consumer ring buffer.
// Exactly ONE thread may call try_push and exactly ONE (other) thread may call try_pop.
template <typename T, std::size_t Capacity>
class SpscRing {
    static_assert(Capacity >= 2 && (Capacity & (Capacity - 1)) == 0,
                  "Capacity must be a power of two");

public:
    bool try_push(const T& value) {
        const std::size_t head = head_.load(std::memory_order_relaxed); // only we write head_

        if (head - tail_cache_ == Capacity) {                    // looks full: refresh our copy
            tail_cache_ = tail_.load(std::memory_order_acquire);

            if (head - tail_cache_ == Capacity) return false;    // really full
        }

        buffer_[head & (Capacity - 1)] = value;                  // 1. write the slot
        head_.store(head + 1, std::memory_order_release);        // 2. publish it
        return true;
    }

    std::optional<T> try_pop() {
        const std::size_t tail = tail_.load(std::memory_order_relaxed); // only we write tail_

        if (tail == head_cache_) {                               // looks empty: refresh our copy
            head_cache_ = head_.load(std::memory_order_acquire);

            if (tail == head_cache_) return std::nullopt;        // really empty
        }

        T value = buffer_[tail & (Capacity - 1)];                // 1. read the slot
        tail_.store(tail + 1, std::memory_order_release);        // 2. hand the slot back
        return value;
    }

private:
    // Each index lives on its own 64-byte cache line to avoid false sharing.
    alignas(64) std::atomic<std::size_t> head_{0}; // written by producer only
    alignas(64) std::size_t tail_cache_{0};        // producer's last view of tail_
    alignas(64) std::atomic<std::size_t> tail_{0}; // written by consumer only
    alignas(64) std::size_t head_cache_{0};        // consumer's last view of head_
    alignas(64) std::array<T, Capacity> buffer_{};
};
```

Lệnh store `tail` với `release` của consumer báo cho producer "slot này ghi đè được rồi", bắt cặp với lệnh load `acquire` của producer.

### Kiểm thử

Một test đơn luồng assert các trường hợp biên (rỗng, đầy, FIFO, quay vòng); một stress test hai thread đẩy 10 triệu tick có số thứ tự và kiểm tra từng tick tới nơi, đúng thứ tự.

```cpp
struct Tick {
    std::uint64_t seq;
    double price;
};

int main() {
    // Test 1 (not shown): capacity-4 ring, asserts empty, full, FIFO order, wrap-around

    // Test 2: two threads, 10 million ticks, check order and that nothing is lost
    {
        constexpr std::uint64_t N = 10'000'000;
        static SpscRing<Tick, 1024> q;

        std::thread producer([] {
            for (std::uint64_t i = 0; i < N; ++i) {
                Tick t{i, 100.0 + static_cast<double>(i % 100) * 0.01};

                while (!q.try_push(t)) { /* busy-spin until there is room */ }
            }
        });

        std::uint64_t expected = 0;
        double checksum = 0.0;

        while (expected < N) {
            if (auto t = q.try_pop()) {
                if (t->seq != expected) {
                    std::printf("ORDER BUG: got %llu expected %llu\n",
                                (unsigned long long)t->seq, (unsigned long long)expected);
                    return 1;
                }

                checksum += t->price;
                ++expected;
            }
        }

        producer.join();
        std::printf("test 2 (two threads): %llu ticks in order, checksum %.2f\n",
                    (unsigned long long)expected, checksum);
    }
}
```

```text
$ clang++ -std=c++20 -O2 -Wall -Wextra -pthread spsc.cpp -o spsc && ./spsc
test 1 (single thread): ok
test 2 (two threads): 10000000 ticks in order, checksum 1004950000.00

$ clang++ -std=c++20 -O1 -g -fsanitize=thread -pthread spsc.cpp -o spsc_tsan && ./spsc_tsan
test 1 (single thread): ok
test 2 (two threads): 10000000 ticks in order, checksum 1004950000.00
```

Tự kiểm tra checksum bằng tay: 10.000.000 × 100 + 100.000 chu kỳ × (0,00 + 0,01 + … + 0,99) = 1.000.000.000 + 100.000 × 49,5 = 1.004.950.000. ThreadSanitizer không tìm thấy race nào.

### Bug trông như thế nào

Đổi chỗ hai dòng trong `try_push` để `head_` được store trước khi slot được ghi. Trên một lần chạy:

```text
test 1 (single thread): ok
ORDER BUG: got 533 expected 1557
```

Test đơn luồng vẫn qua. Consumer thấy `head` mới, đọc slot `1557 & 1023 = 533` trước khi nó được ghi, và nhận tick **cũ** của vòng trước (seq 533). ThreadSanitizer bắt được ngay bản build đó: `data race ... in try_pop()`. Đó là lý do stress test phải kiểm tra số thứ tự, không chỉ đếm số lượng.

> **Tự thử:** đặt dung lượng của stress test thành 2 rồi chạy lại. Nó vẫn phải qua, chỉ chậm hơn, vì producer chạm "đầy" thường xuyên hơn nhiều.

---

## 9. Đo đạc: throughput và tail latency

Đừng mặc định "lock-free thì nhanh hơn". Hãy đo.

**Test throughput** (một thread đẩy 20 triệu số nguyên hết tốc lực, thread kia lấy ra): trên một lần chạy laptop (Apple M1 Pro, macOS, không pinning), `std::mutex` + `std::queue` mất khoảng 0,75 s còn SPSC ring khoảng 1,6 s. **Hàng đợi mutex thắng**: khi chạy hết tốc lực, producer giành lock nhiều lần liên tiếp và chèn theo lô, còn ring gần như luôn rỗng nên cache line bị chuyền qua lại giữa các core với mỗi message. (CPU này có cache line 128 byte, nên `alignas(64)` còn chưa đủ; xem `std::hardware_destructive_interference_size`.)

Trading quan tâm tới **latency từng message**, nhất là phần tail. Vì vậy test thứ hai cho producer gửi đều một message có timestamp khoảng mỗi 1 µs và ghi lại mỗi message phải chờ bao lâu. Nửa SPSC (nửa mutex giống hệt, chỉ thêm `lock_guard` quanh `push` và `front`/`pop`):

```cpp
static SpscRing<std::int64_t, 4096> rq;
std::thread producer([] {
    for (int i = 0; i < N; ++i) {          // N = 200,000 messages
        pace(1000);                        // busy-wait ~1 us between messages

        while (!rq.try_push(now_ns())) {}  // payload = send timestamp
    }
});

while (static_cast<int>(lat.size()) < N) {
    if (auto sent = rq.try_pop()) lat.push_back(now_ns() - *sent);
}

producer.join();
report("SPSC ring buffer", lat);           // sorts, prints p50/p99/p99.9/max
```

Trên một lần chạy laptop:

```text
mutex + std::queue   p50   2667 ns  p99 212792 ns  p99.9  638750 ns  max   765584 ns
SPSC ring buffer     p50     84 ns  p99    791 ns  p99.9   17042 ns  max    42500 ns
```

Các lần chạy lặp lại trên cùng chiếc laptop đang bận dao động khá nhiều (p50 của SPSC khoảng 80–400 ns; p99 của mutex từ vài chục micro-giây tới vài mili-giây), nhưng hình dạng không đổi: consumer thăm dò dưới mutex liên tục va chạm với producer, và các va chạm đó rơi vào phần tail. Consumer SPSC không bao giờ lấy lock, nên không bao giờ chặn được producer.

Luôn báo cáo **percentile**, đừng chỉ đưa trung bình, và coi số đo trên laptop chỉ là ví dụ: trên một core được cô lập và pin (mục 11), con số sẽ gọn hơn nhiều.

> **Hiểu lầm thường gặp:** "Hàng đợi lock-free có throughput cao hơn." Không phải lúc nào cũng vậy. Ưu điểm chắc chắn của nó là một thread chậm hoặc bị ngưng lịch không thể chặn bên kia, nhờ đó loại bỏ những latency tệ nhất ở phần tail.

---

## 10. Vượt ra ngoài SPSC: hàng đợi MPMC và LMAX Disruptor

Khi có nhiều producer (năm strategy cùng gửi lệnh tới một gateway) hoặc nhiều consumer, bạn cần hàng đợi **MPSC** hoặc **MPMC**, nơi các thread giành slot bằng `fetch_add` hoặc CAS trên một chỉ số dùng chung. Một thiết kế MPMC có giới hạn nổi tiếng (của Dmitry Vyukov) gắn cho mỗi slot một số thứ tự riêng.

Mỗi producer thêm vào là thêm tranh chấp trên chỉ số chung. Một lựa chọn phổ biến trong trading: **mỗi producer một hàng đợi SPSC**, consumer lần lượt thăm dò từng hàng.

```text
 strategy A --SPSC--+
 strategy B --SPSC--+--> gateway thread polls each queue in turn
 strategy C --SPSC--+
```

### LMAX Disruptor

**Disruptor** ra đời ở LMAX, một sàn giao dịch ở London, khoảng 2010–2011 (Martin Thompson và cộng sự). Bài viết năm 2011 "The LMAX Architecture" của Martin Fowler mô tả phần business logic đơn luồng của nó xử lý khoảng 6 triệu lệnh mỗi giây. Các ý tưởng chính:

- **Một ring cấp phát sẵn** gồm các object sự kiện được tái sử dụng, đánh chỉ số bằng **sequence number**: giành, điền, công bố.
- **Nhiều consumer cùng đọc một ring**, mỗi consumer có sequence riêng (ghi journal, replicate, business logic), có phụ thuộc giữa chúng (logic chờ journal ghi xong).
- **Nguyên tắc một bên ghi (single-writer)**: mỗi mẩu trạng thái chỉ có đúng một thread ghi.
- **Xử lý theo lô (batching)** cho consumer bị tụt lại, và **wait strategy** riêng cho từng consumer (busy-spin, yield, sleep, block).

Bài học kiến trúc: giữ lõi **đơn luồng**, nạp dữ liệu cho nó qua ring, và đặt I/O ở các thread xung quanh (bài 12).

---

## 11. Thread pinning, busy-spin và ngủ

Một hàng đợi hoàn hảo vẫn chậm nếu consumer của nó đang ngủ, nhảy qua lại giữa các core, hay chia core với một tiến trình nén log.

| Kiểu chờ | Độ trễ khi thức dậy | Chi phí CPU | Dùng cho |
|---|---|---|---|
| **Busy-spin** (`while (!q.try_pop()) {}`) | Vài nano-giây sau khi dữ liệu tới | 100% một core, lúc nào cũng vậy | Feed handler, strategy, gateway |
| **Block / ngủ** (condition variable) | OS phải đánh thức bạn: micro-giây trở lên | ~0 khi rảnh | Logging, monitoring, quản trị |

Vòng spin thường thêm gợi ý pause cho CPU (`_mm_pause()` trên x86) để đỡ tốn điện. Các team low-latency sẵn sàng đốt trọn vài core: core rẻ hơn nhiều so với các lệnh khớp hụt.

**Pinning** (CPU affinity — gắn thread vào core) cố định một thread vào một core để cache luôn "nóng" và bộ lập lịch không bao giờ di chuyển nó:

```cpp
// Pin the calling thread to one CPU core (Linux). Returns false where unsupported.
bool pin_to_core(int core) {
#ifdef __linux__
    cpu_set_t set;                  // needs <pthread.h> and <sched.h>
    CPU_ZERO(&set);
    CPU_SET(core, &set);
    return pthread_setaffinity_np(pthread_self(), sizeof(set), &set) == 0;
#else
    (void)core;
    return false;   // macOS has no hard pinning API; it only takes affinity hints
#endif
}
```

Trên chiếc laptop macOS dùng ở đây, thread gọi hàm này in ra `not supported here`; trên Linux nó pin thật. Môi trường production còn đi xa hơn: tuỳ chọn khởi động `isolcpus` / `nohz_full` giữ bộ lập lịch và timer tick tránh xa các core giao dịch, interrupt được chuyển sang core khác, hai thread của một hàng đợi nóng nằm trên **cùng socket** (NUMA, bài 7), và các chế độ tiết kiệm điện sâu bị tắt.

Trên AWS, instance bare-metal cho nhiều quyền kiểm soát nhất; trên VM dùng chung, "hàng xóm ồn ào" vẫn có thể làm phiền bạn — một lý do khiến giao dịch cực nhạy latency thường chạy ở colocation (bài 10).

> **Góc phỏng vấn:** "p99 của thread strategy cứ vài giây lại nhảy vọt. Bạn kiểm tra gì?" Lock bị tranh chấp, cấp phát bộ nhớ hoặc ghi log trên hot path, thread bị di chuyển (pin nó lại), tiến trình khác chạy chung core (cô lập core), chờ bằng cách ngủ (chuyển sang spin), false sharing.

---

## 12. Bài tập thực hành

### Bài 1 — Số học ring buffer

Dung lượng 1024, `head = 5000`, `tail = 4100`. Đang có bao nhiêu message trong hàng, còn bao nhiêu slot trống, và lần push/pop kế tiếp dùng slot nào?

**Đáp án:** kích thước = 5000 − 4100 = 900; trống = 1024 − 900 = 124. Lần push kế tiếp ghi slot `5000 & 1023 = 904`, lần pop kế tiếp đọc slot `4100 & 1023 = 4` (5000 − 4×1024 = 904; 4100 − 4×1024 = 4).

### Bài 2 — Tìm bug

Một đồng nghiệp "rút gọn" `try_push` thành `head_.store(head + 1, std::memory_order_release);` rồi mới `buffer_[head & (Capacity - 1)] = value;`. Unit test vẫn qua. Cái gì hỏng?

**Đáp án:** Consumer có thể thấy `head` mới trước khi slot được ghi và đọc phải dữ liệu của vòng trước. Lần chạy đúng thay đổi này của chúng tôi in ra `ORDER BUG: got 533 expected 1557` (1557 − 1024 = 533), và ThreadSanitizer báo data race trong `try_pop`. Ghi dữ liệu trước, rồi mới công bố bằng `release`.

### Bài 3 — Đáp án sai mà trông sạch

Vì sao bộ đếm có race lại in ra đúng 1.000.000 khi build `-O2`?

**Đáp án:** Giả định không có bên ghi nào khác, compiler biến vòng lặp thành một lần load, một lần cộng 1.000.000, một lần store. Cả hai thread load 0 rồi store 1.000.000, nên toàn bộ phần đóng góp của một thread bị mất. Vẫn là undefined behaviour như ở `-O0`; cách sửa là atomic hoặc lock, không phải đổi flag.

### Bài 4 — Chọn kích thước ring

Lúc mở cửa, feed sinh 2,0 triệu message/giây trong các đợt bùng nổ dài tối đa 5 ms; strategy tiêu thụ 1,5 triệu/giây. Dung lượng luỹ thừa của 2 nhỏ nhất để không bị đầy trong một đợt bùng nổ?

**Đáp án:** Lượng tồn đọng tăng 0,5 triệu/giây × 0,005 giây = 2.500 message, nên chọn **4096**. Đồng thời phải quyết định làm gì khi nó *thật sự* đầy (chặn producer, bỏ rồi đồng bộ lại từ snapshot, báo động); âm thầm bỏ market data là không bao giờ chấp nhận được.

### Bài 5 — Thiết kế fan-out

Một feed handler phải giao mọi sự kiện cho ba thread strategy chạy ở tốc độ khác nhau. Đưa ra hai thiết kế và một đánh đổi.

**Đáp án:** (a) Ba SPSC ring, mỗi sự kiện được đẩy ba lần: cô lập hoàn toàn, strategy chậm chỉ làm đầy ring của chính nó, nhưng tốn ba bản sao. (b) Một ring kiểu Disruptor với mỗi strategy một sequence đọc riêng: chỉ một bản sao, nhưng producer không được ghi đè slot cho tới khi bên đọc *chậm nhất* đi qua, nên một strategy chậm làm cả ba bị nghẽn. Cả hai đều không cần MPMC.

### Bài 6 — Phỏng vấn: chỗ nào `relaxed` là đủ?

**Đáp án:** Mỗi bên load chỉ số *của chính mình* bằng `relaxed` (`head_` trong `try_push`, `tail_` trong `try_pop`) vì nó là bên ghi duy nhất. Load chỉ số của bên *kia* cần `acquire`, và store chỉ số của mình cần `release`, vì đó là chỗ dữ liệu trong slot được trao tay. Một bộ đếm thống kê thuần tuý cũng có thể dùng `relaxed`.

---

## 13. Tóm tắt

- **Data race** là undefined behaviour và có thể qua test: dùng atomic hoặc lock, và ThreadSanitizer.
- Mutex ổn khi ở ngoài hot path; khi có **contention** nó phá nát tail latency. Tránh **deadlock** bằng một thứ tự lock, `std::scoped_lock`, hoặc không chia sẻ.
- **Release** ở bên ghi + **acquire** ở bên đọc: những gì ghi trước khi giương cờ sẽ thấy được sau khi thấy cờ. x86 che giấu các bug ordering mà ARM làm lộ ra.
- **Lock-free**: luôn có thread tiến lên. **Wait-free**: mọi thao tác xong trong số bước giới hạn. Cả hai tự thân không có nghĩa là "nhanh hơn".
- **SPSC ring buffer** (cấp phát sẵn, luỹ thừa của 2, chỉ số chỉ tăng, ghi rồi công bố, tách cache line, cache chỉ số) là wait-free và là xương sống của pipeline giao dịch. Test bằng số thứ tự và TSan; đo bằng percentile.
- **LMAX Disruptor**: một ring, sequence number, nhiều bên đọc, một bên ghi.
- Thread nóng **busy-spin** trên core được **pin** và cô lập; thread nguội thì ngủ.

### Thuật ngữ chính

| Thuật ngữ | Nghĩa dễ hiểu |
|---|---|
| Data race | Truy cập cùng vùng nhớ không đồng bộ, ít nhất một bên ghi; undefined behaviour trong C++ |
| Contention | Các thread va nhau trên cùng một lock hoặc cache line |
| Deadlock | Các thread chờ nhau mãi mãi |
| Acquire / release | Cặp ordering làm cho mọi lần ghi trước release thấy được sau acquire tương ứng |
| Compare-and-swap (CAS) | "Chỉ đặt giá trị nếu nó vẫn đúng như tôi nghĩ" |
| Lock-free | Luôn có ít nhất một thread tiến lên |
| Wait-free | Mọi thao tác xong trong số bước giới hạn |
| SPSC ring buffer | Hàng đợi vòng cố định với một bên ghi và một bên đọc |
| LMAX Disruptor | Thiết kế ring dùng sequence number và nhiều bên đọc |
| Busy-spin | Chờ bằng vòng lặp thay vì ngủ |

### Đọc thêm

- Anthony Williams, *C++ Concurrency in Action* (bản 2).
- Martin Fowler, "The LMAX Architecture" (2011), và tài liệu kỹ thuật LMAX Disruptor.
- Các bài blog của Jeff Preshing về ngữ nghĩa acquire và release.

Tiếp theo: **bài 10 — Mạng độ trễ thấp**: dữ liệu trong các hàng đợi này đến từ đâu.
