# C++ hiện đại cho low latency

## 1. Vì sao C++ vẫn chạy phần nhanh nhất của trading

Hãy hình dung một desk market making đang báo giá hợp đồng tương lai chỉ số. Mỗi lần giá nhích, chiến lược phải huỷ quote cũ và gửi quote mới. Nếu đối thủ phản ứng sớm hơn vài micro giây, họ sẽ khớp vào quote cũ của bạn ở mức giá đã sai. Người trong nghề gọi đó là bị **picked off** ("bị bắn tỉa"), và nó tốn tiền thật mỗi ngày.

Khoảng thời gian từ "gói dữ liệu thị trường tới" đến "gói lệnh rời máy" gọi là **tick-to-trade latency** (độ trễ từ tick tới lệnh). Trên đường đi đó bạn quan tâm hai thứ:

- **Tốc độ trung bình** — code thường chạy nhanh cỡ nào.
- **Độ ổn định** — code chậm cỡ nào vào những lúc *tệ nhất*. Một hệ thống trung bình 2 µs nhưng cứ mỗi phút lại khựng 3 ms sẽ thua đúng lúc thị trường sôi động nhất.

C++ là ngôn ngữ mặc định cho đường đi này ở hầu hết các công ty HFT và market maker vì nó cho bạn cả hai: không có garbage collector (bạn quyết định khi nào giải phóng bộ nhớ), struct được xếp trong bộ nhớ đúng như khai báo, **zero-cost abstraction** (template và inlining biên dịch ra code nhanh như C viết tay), và truy cập thẳng phần cứng (atomic, intrinsic, thư viện mạng kernel-bypass). Python ở lại với research, Java được dùng kèm tinh chỉnh GC rất kỹ, Rust đang lên (bài sau) — nhưng vào một team low-latency, bạn sẽ đọc và viết C++.

Bài này là **tập con của C++ hiện đại (C++17/20)** quan trọng khi từng nano giây đều được tính: object nằm ở đâu, ai sở hữu nó, cái gì bị copy, cái gì cấp phát bộ nhớ, và đo bằng cách nào. Mọi chương trình đều được biên dịch bằng `clang++ -std=c++20 -O2` và chạy trên một chiếc laptop (Apple M1 Pro). Hãy đọc các con số thời gian như chi phí *tương đối*, không phải sự thật cho mọi máy.

> **Góc phỏng vấn:** "Vì sao dùng C++ chứ không phải Java cho trading engine?" Đừng chỉ nói "nhanh hơn". Hãy nói: latency có tính tất định — không có GC pause, kiểm soát rõ ràng việc cấp phát và bố cục bộ nhớ, zero-cost abstraction — nên p99 bám sát p50.

---

## 2. Value semantics: stack và heap

Trong Python, mọi biến là một tham chiếu tới object trên heap. Trong C++, biến **chính là** object. Đó là **value semantics** (ngữ nghĩa giá trị):

```cpp
struct Quote { long bid, ask, bid_qty, ask_qty; };

Quote a{100, 101, 5, 7};   // 32 bytes living right here, on the stack
Quote b = a;               // b is a full, independent copy
b.bid = 99;                // a.bid is still 100
```

| Vùng nhớ | Cách tạo | Chi phí tạo | Được giải phóng khi |
|---|---|---|---|
| **Stack** | `Quote q;` trong một hàm | Gần như miễn phí | Hết scope |
| **Heap** | `new`, `std::make_unique`, buffer của vector | Một lần gọi bộ cấp phát: vài chục ns, có khi hơn nhiều | Bạn (hoặc smart pointer) giải phóng |

**Stack** chứa biến cục bộ của từng lời gọi hàm; tạo một biến cục bộ không tốn thêm gì. **Heap** là một vùng nhớ do bộ cấp phát (`malloc`) quản lý: mỗi lần `new` phải tìm một khối trống, có thể phải lấy lock, có thể phải xin hệ điều hành thêm bộ nhớ và chịu một **page fault** (vài micro giây). Thường thì nhanh, nhưng **không bao giờ đoán trước được**.

Một benchmark (chương trình đầy đủ, kèm mấy dòng `shared_ptr` dùng ở mục 3):

```cpp
#include <chrono>
#include <cstdio>
#include <memory>

template <typename T>
inline void do_not_optimize(T const& v) { asm volatile("" : : "r,m"(v) : "memory"); }

struct Quote { long bid, ask, bid_qty, ask_qty; };

template <typename F>
double ns_per_op(F&& f, int n) {
    auto t0 = std::chrono::steady_clock::now();

    for (int i = 0; i < n; ++i) f(i);

    return std::chrono::duration<double, std::nano>(std::chrono::steady_clock::now() - t0).count() / n;
}

long spread_val(std::shared_ptr<Quote> q) { return q->ask - q->bid; }         // refcount ++ and --
long spread_ref(const std::shared_ptr<Quote>& q) { return q->ask - q->bid; }  // no refcount

int main() {
    const int N = 10'000'000;
    auto sp = std::make_shared<Quote>(Quote{100, 101, 5, 7});
    long sum = 0;

    std::printf("new/delete Quote : %.2f ns/op\n", ns_per_op([](int i) {
        auto* q = new Quote{i, i + 1, 5, 7}; do_not_optimize(q); delete q; }, N));
    std::printf("stack Quote      : %.2f ns/op\n", ns_per_op([](int i) {
        Quote q{i, i + 1, 5, 7}; do_not_optimize(q); }, N));
    std::printf("shared_ptr by value     : %.2f ns/op\n", ns_per_op([&](int) {
        sum += spread_val(sp); do_not_optimize(sum); }, N));
    std::printf("shared_ptr by const ref : %.2f ns/op\n", ns_per_op([&](int) {
        sum += spread_ref(sp); do_not_optimize(sum); }, N));
}
```

```text
new/delete Quote : 30.99 ns/op
stack Quote      : 0.74 ns/op
shared_ptr by value     : 17.56 ns/op
shared_ptr by const ref : 0.41 ns/op
```

`do_not_optimize` là một câu lệnh `asm` rỗng khiến compiler tin rằng giá trị đã được dùng, nên không thể xoá đoạn code đang đo. Bản heap tốn gấp ~40 lần bản stack — và đây là trường hợp *dễ chịu*, khi bộ cấp phát trả lại đúng một khối nhớ mỗi lần. Ngân sách tick-to-trade vài µs chỉ đủ cho khoảng 100 lần cấp phát như vậy.

> **Hiểu lầm thường gặp:** "Heap là bộ nhớ chậm." Stack và heap là cùng một RAM, đứng sau cùng các tầng cache. Thứ chậm là **hành động** cấp phát và giải phóng, cộng với việc nhiều object cấp phát riêng lẻ nằm rải rác khắp nơi.

---

## 3. RAII và smart pointer

**RAII** (Resource Acquisition Is Initialization) gắn một tài nguyên với vòng đời của object: constructor lấy tài nguyên (bộ nhớ, socket, lock), destructor trả lại. Destructor chạy trên **mọi** lối ra — return bình thường, `return` sớm, exception — nên không thể quên dọn dẹp.

```cpp
#include <cstdio>
#include <memory>
#include <stdexcept>

struct Quote { long bid, ask; };

struct Guard {                                     // RAII: release in the destructor
    const char* name;
    ~Guard() { std::printf("[%s] released\n", name); }
};

void risky(bool fail) {
    Guard g{fail ? "risky(fail)" : "risky(ok)"};

    if (fail) throw std::runtime_error("exchange rejected order");
}

int main() {
    std::printf("raw %zu B, unique_ptr %zu B, shared_ptr %zu B\n", sizeof(Quote*),
                sizeof(std::unique_ptr<Quote>), sizeof(std::shared_ptr<Quote>));
    risky(false);

    try {
        risky(true);
    } catch (const std::exception& e) {
        std::printf("caught: %s\n", e.what());
    }

}
```

```text
raw 8 B, unique_ptr 8 B, shared_ptr 16 B
[risky(ok)] released
[risky(fail)] released
caught: exchange rejected order
```

Guard vẫn được giải phóng dù có exception bay qua. `std::lock_guard`, file handle và wrapper cho socket đều dùng đúng mẫu này.

| | `std::unique_ptr<T>` | `std::shared_ptr<T>` |
|---|---|---|
| Sở hữu | Đúng một chủ | Nhiều chủ, chủ cuối cùng giải phóng |
| Kích thước | 8 B, bằng con trỏ thô | 16 B: con trỏ tới object + con trỏ tới **control block** |
| Copy | Không được, chỉ **move** (`auto b = std::move(a);` để `a` thành null) | Được: tăng bộ đếm tham chiếu |
| Chi phí ẩn | Không có | Một lần tăng/giảm **atomic** mỗi lần copy/huỷ |

**Control block** chứa bộ đếm tham chiếu (reference count). Việc copy có thể xảy ra trên nhiều thread, nên bộ đếm được cập nhật bằng lệnh **atomic**, đắt hơn phép cộng thường rất nhiều. Đó là lý do truyền `shared_ptr` **theo giá trị** tốn ~17 ns mỗi lần gọi ở trên (27 ns ở một lần chạy khác), so với 0,4 ns khi truyền **theo const reference**.

Quy tắc kinh nghiệm: object sở hữu trên heap thì dùng `std::unique_ptr`; hàm chỉ *dùng* object thì nhận `const T&` hoặc `T*`, không nhận smart pointer; nếu buộc phải dùng `shared_ptr`, truyền nó bằng `const&`.

> **Góc phỏng vấn:** "`shared_ptr` tốn gì?" Control block cộng refcount atomic. Điểm cộng: `std::make_shared` chỉ cấp phát một lần cho cả object lẫn control block; `shared_ptr<T>(new T)` cấp phát hai lần.

---

## 4. Reference, pointer và cách truyền tham số

**Reference** (`T&`) là một cái tên khác cho object có sẵn: không bao giờ null, không gán lại được. **Pointer** (`T*`) giữ một địa chỉ: có thể null, có thể đổi, cần `*` hoặc `->` để dùng.

Giá trị nhỏ (`long`, `double`) thì truyền theo giá trị; đọc object lớn qua `const Order&`; sửa qua `Order&`; dùng `const Order*` khi "không có object" (`nullptr`) là hợp lệ; nhận `std::unique_ptr<Order>` khi muốn nhận quyền sở hữu; nhận `std::string_view` để đọc chuỗi mà không sở hữu nó.

Thủ phạm làm chậm hay gặp nhất khi review code là một lần copy vô tình, kinh điển nhất là vòng range-`for`:

```cpp
for (auto lvl : levels) { ... }        // copies every element
for (const auto& lvl : levels) { ... } // reads in place
for (auto& lvl : levels) { ... }       // modifies in place
```

Khi copy, vòng lặp chậm hơn *và* mọi thay đổi bị mất trong im lặng (bài tập 2).

Mặt tối là **dangling reference** (tham chiếu treo) — tham chiếu tới object đã không còn tồn tại:

```cpp
const std::string& symbol() {
    std::string s = "BTC-PERP";
    return s;                // reference to a destroyed local: undefined behaviour
}
```

Clang có cảnh báo trường hợp này (`-Wreturn-stack-address`), một lý do để luôn build với `-Wall -Wextra`. `std::string_view` trỏ vào một chuỗi tạm cũng mắc đúng bẫy đó.

---

## 5. Move semantics và `noexcept`

**Move semantics** cho phép một object *lấy luôn* phần ruột của một object sắp bị huỷ thay vì copy. Move một `std::string` hay `std::vector` chỉ copy ba con trỏ và để object nguồn rỗng, bất kể buffer lớn cỡ nào.

- `std::move(x)` không move gì cả; nó chỉ là một phép ép kiểu mang nghĩa "được phép lấy ruột của `x`".
- **Move constructor** `T(T&& other)` mới là nơi thực sự lấy ruột.

Vì sao điều này quan trọng với latency: khi `std::vector` hết capacity, nó cấp phát buffer lớn hơn và chuyển các phần tử sang. Nếu move constructor của phần tử **không** có `noexcept`, vector sẽ **copy** thay vì move, vì một lần move ném exception giữa chừng sẽ phá vỡ *strong exception guarantee* (cam kết "hoặc thành công, hoặc như chưa có gì") của nó.

```cpp
#include <cstdio>
#include <string>
#include <utility>
#include <vector>

static int copies = 0, moves = 0;

template <bool NoExcept>
struct Order {
    std::string id;
    long qty;

    Order(std::string i, long q) : id(std::move(i)), qty(q) {}
    Order(const Order& o) : id(o.id), qty(o.qty) { ++copies; }
    Order(Order&& o) noexcept(NoExcept) : id(std::move(o.id)), qty(o.qty) { ++moves; }
};

template <bool NoExcept>
void fill(const char* label) {
    copies = moves = 0;
    std::vector<Order<NoExcept>> v;            // no reserve: it reallocates as it grows

    for (int i = 0; i < 1000; ++i) v.emplace_back("order-" + std::to_string(i), 100);

    std::printf("%-9s copies=%d moves=%d\n", label, copies, moves);
}

int main() {
    fill<true>("noexcept");
    fill<false>("throwing");
}
```

```text
noexcept  copies=0 moves=1023
throwing  copies=1023 moves=0
```

Thiếu một từ khoá, 1023 lần move rẻ biến thành 1023 lần copy chuỗi, lần nào cũng có thể cấp phát. Vậy nên: đánh dấu các thao tác move là `noexcept`, hoặc tốt hơn là theo **rule of zero** — khi các member đều "ngoan" (`std::string`, `std::vector`, `std::unique_ptr`) thì đừng tự viết copy/move constructor; bản do compiler sinh ra vừa đúng vừa `noexcept`.

> **Hiểu lầm thường gặp:** "`std::move` làm mọi thứ nhanh hơn." Với object `const`, hoặc kiểu không có move constructor, nó âm thầm copy. Move một `int` hay `double` *chính là* copy.

---

## 6. `std::vector` tăng trưởng và `reserve`

`std::vector` có **size** (số phần tử đang dùng) và **capacity** (chỗ đã cấp phát). Một lần `push_back` khi đã đầy sẽ cấp phát buffer lớn hơn (libc++ và libstdc++ nhân đôi; MSVC tăng 1,5 lần), chuyển từng phần tử sang rồi giải phóng buffer cũ.

```cpp
#include <cstdio>
#include <vector>

int main() {
    std::vector<int> v;
    int reallocations = 0;

    for (int i = 0; i < 1000; ++i) {
        auto cap = v.capacity();
        v.push_back(i);

        if (v.capacity() != cap) {
            ++reallocations;
            std::printf("%zu ", v.capacity());
        }
    }

    std::printf("\nreallocations without reserve: %d\n", reallocations);

    std::vector<int> w;
    w.reserve(1000);
    const int* before = w.data();

    for (int i = 0; i < 1000; ++i) w.push_back(i);

    std::printf("with reserve(1000): same buffer? %s\n", w.data() == before ? "yes" : "no");
}
```

```text
1 2 4 8 16 32 64 128 256 512 1024 
reallocations without reserve: 11
with reserve(1000): same buffer? yes
```

Nhân đôi giúp `push_back` có độ phức tạp **O(1) khấu hao** (amortised): 1000 lần push gây ra 1 + 2 + 4 + … + 512 = 1023 lần move phần tử, khoảng một lần cho mỗi phần tử. Tốt cho throughput, nhưng **tệ cho tail latency** (độ trễ ở phần đuôi phân phối): hầu hết các lần push tốn một nano giây, riêng lần thứ 513 tốn một lần cấp phát cộng 512 lần move. Nếu nó rơi đúng vào một đợt dữ liệu thị trường dồn dập, message đó sẽ là message chậm.

- **`reserve` lúc khởi động** cho mức tối đa bạn dự kiến (số lệnh đang mở, số mức giá, số fill trong một message).
- `clear()` giữ nguyên capacity, nên một vector được tái sử dụng cho mỗi message sẽ hết cấp phát sau giai đoạn warm-up.
- Cấp phát lại **làm vô hiệu** mọi pointer, reference và iterator trỏ vào vector. Giữ một `PriceLevel*` trỏ vào vector rồi sau đó vector lớn lên là một kiểu crash kinh điển.

> **Tự thử:** đổi thành 1025 lần push và đoán số lần cấp phát lại trước khi chạy (12: lần cuối đi từ 1024 → 2048).

---

## 7. Template và `constexpr`

**Template** là code được tham số hoá theo kiểu hoặc giá trị; compiler đóng ra một bản chuyên biệt cho mỗi lần dùng, nên không tốn gì lúc chạy. **`constexpr`** đánh dấu giá trị và hàm mà compiler tính được khi đầu vào đã biết; `static_assert` kiểm tra điều kiện lúc biên dịch và từ chối build nếu sai.

Một ứng dụng hay trong trading: **giá là số nguyên tick**. Sàn giao dịch khớp lệnh trên một lưới bước giá gọi là **tick size** (0,25 điểm chỉ số, 0,01 USD…). Giá kiểu `double` dễ dính lỗi làm tròn (`0.1 + 0.2 != 0.3`); một số nguyên đếm tick thì so sánh bằng là chính xác và đánh chỉ số mảng là chuyện nhỏ.

```cpp
constexpr double kTickSize = 0.25;   // e.g. an index future quoted in 0.25 steps

constexpr std::int64_t to_ticks(double price) {
    return static_cast<std::int64_t>(price / kTickSize + (price >= 0 ? 0.5 : -0.5));
}

static_assert(to_ticks(5000.25) == 20001, "checked by the compiler, free at runtime");
```

Tính tay: 5000,25 / 0,25 = 20001; cộng 0,5 rồi cắt phần thập phân → 20001. Phép làm tròn `+ 0.5` bảo vệ trước những giá parse ra kiểu `5000.2499999999`.

Template cũng cố định kích thước lúc biên dịch (`BidSide<4096>` ở mục 11: dữ liệu nằm ngay trong object, không dùng heap) và chốt lời gọi hàm lúc biên dịch để có thể inline (mục sau); `if constexpr` xoá hẳn một nhánh cấu hình khỏi file binary.

---

## 8. Virtual call và đa hình lúc biên dịch

Một **virtual call** (lời gọi hàm ảo) đi qua **vtable** của object (bảng con trỏ hàm): nạp con trỏ tới bảng, nạp địa chỉ hàm, rồi nhảy. Cú nhảy rẻ nếu CPU đoán đúng; cái giá thật là compiler **không thể inline** một lời gọi nó không nhìn thấy đích, nên không tối ưu xuyên qua nó được. **Đa hình tĩnh** (static polymorphism) biến strategy thành tham số template để compiler biết chính xác kiểu.

```cpp
#include <chrono>
#include <cstdio>
#include <memory>
#include <random>
#include <vector>

struct Tick { long price, qty; };

struct IStrategy { virtual ~IStrategy() = default; virtual long on_tick(const Tick&) = 0; };
struct MomV : IStrategy { long on_tick(const Tick& t) override { return t.price > 100 ? t.qty : 0; } };
struct RevV : IStrategy { long on_tick(const Tick& t) override { return t.price < 100 ? t.qty : 0; } };
struct Mom { long on_tick(const Tick& t) const { return t.price > 100 ? t.qty : 0; } };

template <typename S>                       // the type is known: on_tick gets inlined
long run(S& s, const std::vector<Tick>& ticks) {
    long pos = 0;

    for (const Tick& t : ticks) pos += s.on_tick(t);

    return pos;
}

int main(int argc, char**) {
    std::mt19937 rng(42);
    std::uniform_int_distribution<long> px(95, 105), q(1, 10);
    std::vector<Tick> ticks(20'000'000);

    for (Tick& t : ticks) t = {px(rng), q(rng)};

    // Pick the class at runtime so the compiler cannot devirtualise the call
    std::unique_ptr<IStrategy> vs;

    if (argc > 5) vs = std::make_unique<RevV>(); else vs = std::make_unique<MomV>();

    Mom m;
    auto ns = [&](auto d) { return std::chrono::duration<double, std::nano>(d).count() / ticks.size(); };
    auto t0 = std::chrono::steady_clock::now();
    long a = run<IStrategy>(*vs, ticks);   // virtual call per tick
    auto t1 = std::chrono::steady_clock::now();
    long b = run(m, ticks);                // inlined
    auto t2 = std::chrono::steady_clock::now();
    std::printf("virtual %.2f ns/tick, template %.2f ns/tick, pos %ld == %ld\n", ns(t1 - t0), ns(t2 - t1), a, b);
}
```

```text
virtual 1.24 ns/tick, template 0.32 ns/tick, pos 49990917 == 49990917
```

Cùng kết quả, nhanh hơn ~4 lần mỗi tick: vòng lặp đã inline trở thành code chặt chẽ, vector hoá được (bài 08). Mẹo `argc` rất quan trọng — nếu compiler thấy được class nào được tạo, nó sẽ tự **devirtualise** (biến lời gọi ảo thành gọi trực tiếp) và benchmark chẳng đo được gì.

1 ns chỉ đáng kể trong vòng lặp chạy qua từng tick hay từng mức giá; virtual call hoàn toàn ổn ở *rìa* hệ thống (chọn strategy hay exchange adapter lúc khởi động). `final` giúp compiler devirtualise; `std::variant` + `std::visit` hợp với một tập kiểu đóng.

> **Góc phỏng vấn:** "Hàm ảo tốn gì?" Mỗi object thêm một con trỏ vtable (8 B), một lời gọi gián tiếp, có thể đoán sai nhánh nếu đích thay đổi, và quan trọng nhất là **mất inlining**. Sau đó đưa ra template / CRTP làm phương án tĩnh.

---

## 9. Đưa cấp phát ra khỏi hot path

**Hot path** là code chạy cho mọi message dữ liệu thị trường và mọi lệnh: parse, cập nhật order book, tính tín hiệu, kiểm tra rủi ro, gửi lệnh. Quy tắc phổ biến ở các team low-latency: **không cấp phát heap trên hot path sau warm-up**. Cấp phát ẩn có ở khắp nơi:

| Code trông vô hại | Cấp phát vì… |
|---|---|
| `std::string tag = "BTC-PERP-fills-batch-vwap";` | Dài hơn buffer chuỗi ngắn (22 ký tự ở libc++, 15 ở libstdc++) |
| `std::vector<Fill> tmp(begin, end);` | Buffer mới mỗi lần gọi |
| `push_back` vượt capacity | Cấp phát lại |
| `std::function` giữ một lambda lớn | Phần capture lớn bị đẩy lên heap |
| Insert vào `std::map` / `std::unordered_map` | Mỗi phần tử một node |
| `std::to_string`, `std::ostringstream`, log có định dạng | Chuỗi được dựng lúc chạy |

Đừng đoán — hãy **đếm**. Thay `operator new` toàn cục cho phép một test khẳng định "vòng lặp này không cấp phát lần nào":

```cpp
#include <cstdio>
#include <cstdlib>
#include <new>
#include <string>
#include <vector>

static long g_allocs = 0;

void* operator new(std::size_t n) {
    ++g_allocs;

    if (void* p = std::malloc(n)) return p;

    throw std::bad_alloc{};
}
void operator delete(void* p) noexcept { std::free(p); }
void operator delete(void* p, std::size_t) noexcept { std::free(p); }

struct Fill { long price_ticks, qty; };

double vwap(const Fill* f, int n, bool copy) {
    std::vector<Fill> tmp;                            // empty vector: no allocation yet

    if (copy) tmp.assign(f, f + n);                   // the "convenient" version copies first

    const Fill* p = copy ? tmp.data() : f;
    double notional = 0, qty = 0;

    for (int i = 0; i < n; ++i) { notional += double(p[i].price_ticks) * p[i].qty; qty += p[i].qty; }

    return notional / qty;
}

int main() {
    Fill fills[] = {{650001, 2}, {650002, 1}, {650000, 5}, {650003, 2}};
    double sink = 0;

    for (bool copy : {true, false}) {
        long before = g_allocs;

        for (int i = 0; i < 100000; ++i) sink += vwap(fills, 4, copy);

        std::printf("copy=%d: %ld allocations for 100000 messages\n", copy, g_allocs - before);
    }

    std::printf("vwap = %.1f ticks (sink %.0f)\n", vwap(fills, 4, false), sink);
}
```

```text
copy=1: 100000 allocations for 100000 messages
copy=0: 0 allocations for 100000 messages
vwap = 650001.0 ticks (sink 130000200000)
```

Một lần cấp phát mỗi message khi hàm copy vào vector tạm, không lần nào khi nó đọc thẳng bộ nhớ của bên gọi. Kiểm tra VWAP bằng tay: notional = 650001·2 + 650002·1 + 650000·5 + 650003·2 = 6.500.010; khối lượng 10; VWAP = 650.001,0 tick.

Các kỹ thuật loại bỏ cấp phát:

- **Cấp phát trước lúc khởi động**: `reserve`, `std::array` cố định, ring buffer có kích thước tối đa.
- **Object pool / free list**: tạo sẵn 100.000 object `Order` một lần; lệnh mới lấy một cái ra, lệnh xong trả lại.
- **Tái sử dụng buffer**: một vector thành viên được `clear()` mỗi message vẫn giữ capacity.
- **`std::pmr::monotonic_buffer_resource`** (C++17): cấp bộ nhớ từ một khối đã cấp phát sẵn.

---

## 10. Đo thời gian với `std::chrono`

| Clock | Dùng cho | Lưu ý |
|---|---|---|
| `steady_clock` | Đo khoảng thời gian (latency) | Đơn điệu, không bao giờ lùi |
| `system_clock` | Timestamp theo giờ thực | Nhảy khi NTP chỉnh đồng hồ |
| `high_resolution_clock` | Tránh dùng | Chỉ là bí danh của một trong hai clock trên, tuỳ nền tảng |

Latency là một **phân phối**: ghi lại mọi mẫu đo và báo cáo **percentile** — p50 (trung vị), p99 (1 trong 100 lần chậm hơn mức này), p99.9, max. Dưới đây ta đo một lần cập nhật EWMA nhỏ xíu theo ba cách:

```cpp
#include <algorithm>
#include <chrono>
#include <cstdio>
#include <vector>

using Clock = std::chrono::steady_clock;

struct Ewma {                                 // the "hot path": an EWMA of mid prices
    double value = 0, alpha = 0.1;
    void update(double x) { value += alpha * (x - value); }
};

double ns(Clock::duration d) { return std::chrono::duration<double, std::nano>(d).count(); }

int main() {
    const int N = 1'000'000;
    std::vector<double> s;
    s.reserve(N);                             // no allocation while measuring
    Ewma e;

    for (int i = 0; i < N; ++i) {             // 1) time each call
        auto t0 = Clock::now();
        e.update(65000.0 + (i % 100) * 0.5);
        s.push_back(ns(Clock::now() - t0));
    }

    std::sort(s.begin(), s.end());
    std::printf("per-call: p50=%.0f p99=%.0f p99.9=%.0f max=%.0f ns\n",
                s[N / 2], s[N * 99 / 100], s[N * 999 / 1000], s.back());

    auto t0 = Clock::now();                   // 2) time the batch and divide

    for (int i = 0; i < N; ++i) e.update(65000.0 + (i % 100) * 0.5);

    std::printf("batch: %.2f ns per update\n", ns(Clock::now() - t0) / N);

    long long acc = 0;                        // 3) what does now() itself cost?
    t0 = Clock::now();

    for (int i = 0; i < N; ++i) acc += Clock::now().time_since_epoch().count() & 1;

    std::printf("Clock::now(): %.1f ns per call (%.1f %lld)\n", ns(Clock::now() - t0) / N, e.value, acc % 2);
}
```

```text
per-call: p50=41 p99=42 p99.9=42 max=10250 ns
batch: 2.87 ns per update
Clock::now(): 20.9 ns per call (65045.0 1)
```

Bản thân kết quả này đã là một bài học:

- Phép cập nhật thực ra tốn **~3 ns** (đo theo lô), nhưng đo từng lần lại ra 41 ns. Trên máy này, bộ đếm phía sau `steady_clock` chạy ở 24 MHz, nên thời gian nhảy theo bước 1/24.000.000 s ≈ **41,7 ns**: mọi mẫu đo đều là 0 hoặc ~42 ns. Ta đã đo cái đồng hồ, không phải đo code. (Những lần chạy khác in p99.9 = 84: hai bước.)
- Bản thân `now()` tốn ~21 ns. Kẹp 3 ns công việc giữa hai lần gọi như vậy là vô nghĩa.
- **Max** ~10 µs là thật: một interrupt, một lần context switch hay page fault — đúng loại giá trị ngoại lai mà việc tối ưu tail latency săn lùng.

Quy tắc: đo **những khúc có ý nghĩa** (cả một message handler, cả tick-to-trade); benchmark hàm tí hon theo lô (hoặc dùng Google Benchmark); biết độ phân giải và chi phí của clock (các team trên x86 thường đọc bộ đếm **TSC** bằng `rdtsc`: vài ns, độ phân giải mịn); **warm up** trước khi đo; lưu mẫu trong buffer đã reserve; không bao giờ `printf` bên trong vùng đang đo.

---

## 11. Ví dụ hoàn chỉnh: một phía của order book theo mức giá

Giờ ghép mọi thứ thành **phía bid** của một order book gộp theo mức giá (bài 24 giải thích order book, bài 39 xây hẳn một matching engine): giá là tick nguyên, một **mảng cố định** đánh chỉ số bằng `tick - base` (cập nhật O(1), không heap, bộ nhớ liền mạch — bài 07), kích thước là tham số template, không virtual call, không chuỗi.

```cpp
#include <array>
#include <cstdint>
#include <cstdio>

constexpr double kTick = 0.25;
constexpr std::int64_t to_ticks(double p) { return static_cast<std::int64_t>(p / kTick + 0.5); }
constexpr double to_price(std::int64_t t) { return t * kTick; }

struct PriceLevel {
    std::int64_t price_ticks = 0;   // 8 B
    std::int64_t total_qty = 0;     // 8 B
    std::uint32_t order_count = 0;  // 4 B (+4 B padding)
};

template <std::size_t N>
class BidSide {
public:
    explicit BidSide(std::int64_t lo) : base_(lo) {
        for (std::size_t i = 0; i < N; ++i) lv_[i].price_ticks = lo + std::int64_t(i);
    }

    bool add(std::int64_t tick, std::int64_t qty) {
        std::int64_t i = tick - base_;

        if (i < 0 || i >= std::int64_t(N)) return false;   // outside our window

        lv_[i].total_qty += qty;
        lv_[i].order_count += 1;

        if (tick > best_) best_ = tick;

        return true;
    }

    void remove(std::int64_t tick, std::int64_t qty) {
        lv_[tick - base_].total_qty -= qty;
        lv_[tick - base_].order_count -= 1;

        while (best_ >= base_ && lv_[best_ - base_].total_qty == 0) --best_;   // walk down to next level
    }

    const PriceLevel* best() const { return best_ >= base_ ? &lv_[best_ - base_] : nullptr; }

private:
    std::int64_t base_, best_ = -1;
    std::array<PriceLevel, N> lv_{};
};

int main() {
    BidSide<4096> bids(to_ticks(4990.00));   // 4096 levels inside the object: no heap
    std::printf("sizeof(PriceLevel)=%zu, sizeof(BidSide<4096>)=%zu\n", sizeof(PriceLevel), sizeof(bids));

    bids.add(to_ticks(5000.00), 3);
    bids.add(to_ticks(5000.25), 2);
    bids.add(to_ticks(5000.25), 4);
    bids.add(to_ticks(4999.75), 10);

    auto show = [&](const char* what) {
        const PriceLevel* b = bids.best();
        std::printf("%-20s best bid %.2f qty %lld orders %u\n", what, to_price(b->price_ticks),
                    (long long)b->total_qty, b->order_count);
    };

    show("after 4 adds:");
    bids.remove(to_ticks(5000.25), 2);
    show("cancel 2 @ 5000.25:");
    bids.remove(to_ticks(5000.25), 4);
    show("cancel 4 @ 5000.25:");
}
```

```text
sizeof(PriceLevel)=24, sizeof(BidSide<4096>)=98320
after 4 adds:        best bid 5000.25 qty 6 orders 2
cancel 2 @ 5000.25:  best bid 5000.25 qty 4 orders 1
cancel 4 @ 5000.25:  best bid 5000.00 qty 3 orders 1
```

Lần theo bằng tay:

1. Các mức: 5000,00 → 3; 5000,25 → 2 + 4 = 6 (hai lệnh); 4999,75 → 10. Best bid = mức giá cao nhất còn khối lượng = **5000,25, qty 6**.
2. Huỷ 2 ở 5000,25 → còn 4, một lệnh. Vẫn là best.
3. Huỷ 4 → còn 0; vòng `while` lùi xuống một tick tới 5000,00 (qty 3), thành best mới.

`sizeof(PriceLevel)` là 24 chứ không phải 20: compiler đệm (padding) cho tròn bội số của 8 để các trường `int64_t` của phần tử *kế tiếp* trong mảng vẫn được căn hàng (bài 07). 98.320 = 4096 × 24 + 16 byte cho `base_` và `best_`.

Bản production sẽ thêm việc dời cửa sổ khi giá đi ra ngoài, phía ask và hàng đợi theo từng lệnh (bài 39) — nhưng không bao giờ là `std::map<double, PriceLevel>`: mỗi mức giá một node trên heap, bộ nhớ rải rác, khoá kiểu `double`.

---

## 12. Checklist cho hot path và những lỗi thường gặp

| Kiểm tra khi review code | Vì sao |
|---|---|
| Không `new`, `make_shared`, container tự lớn hay dựng chuỗi sau warm-up | Cấp phát = latency không đoán trước được |
| Container được `reserve` tới mức tối đa lúc khởi động | Không có đỉnh do cấp phát lại, không pointer bị vô hiệu |
| Object lớn truyền bằng `const&`; không bao giờ truyền `shared_ptr` theo giá trị | Không copy, không refcount atomic |
| Range-for dùng `const auto&` / `auto&` | Không copy ngầm |
| Move constructor có `noexcept` (hoặc theo rule of zero) | Container move thay vì copy |
| Không virtual call trong vòng lặp trong cùng | Giữ được inlining và vector hoá |
| Giá/khối lượng là số nguyên (tick, lot, satoshi) | So sánh chính xác, không trôi số |
| Không dùng exception cho luồng điều khiển bình thường | Một lần throw tốn cỡ micro giây |
| Không log/định dạng chuỗi trên hot path | Đẩy giá trị thô sang một logger chạy nền |

Những cái bẫy hay gặp với người mới: **benchmark bản debug** (`-O0` có profile khác hẳn — hãy benchmark đúng bản bạn ship); **optimizer xoá mất benchmark** (kết quả không được dùng → 0 ns); **undefined behaviour** (tràn số nguyên có dấu, đọc ngoài mảng, dangling reference — optimizer giả định chúng không bao giờ xảy ra; hãy test với `-fsanitize=address,undefined`); và **dùng `std::map` theo thói quen** trong khi vector đã sắp xếp hoặc mảng đánh chỉ số theo tick nhanh hơn (bài 07).

> **Góc phỏng vấn:** Gặp đề "làm handler này nhanh hơn", hãy đi theo thứ tự: đo trước, rồi bỏ cấp phát, bỏ copy, bỏ các lớp gián tiếp trong vòng lặp, sau cùng sửa bố cục dữ liệu. Câu "tôi sẽ profile trước khi sửa gì" luôn được cộng điểm.

---

## 13. Bài tập thực hành

### Bài 1 — Đếm số lần cấp phát lại bằng tay

Một `std::vector<Order>` rỗng trên libc++ nhận 600 lần `push_back` mà không `reserve`. Có bao nhiêu lần cấp phát lại, capacity cuối cùng là bao nhiêu, tổng cộng bao nhiêu lần move phần tử (move constructor có `noexcept`)?

**Đáp án:** Capacity đi qua 1, 2, 4, …, 512, 1024: **11 lần cấp phát lại**, capacity cuối **1024** (lần push thứ 513 buộc 512 → 1024). Move xảy ra khi lớn lên từ 1, 2, 4, …, 512 phần tử: 1 + 2 + … + 512 = **1023**. Giống hệt các lần chạy 1000 push ở mục 5–6, vì 600 và 1000 đều nằm giữa 513 và 1024.

### Bài 2 — Gỡ lỗi đoạn reset phiên giao dịch

```cpp
#include <cstdio>
#include <vector>

struct PriceLevel { long price_ticks, total_qty; unsigned order_count; };

int main() {
    std::vector<PriceLevel> levels{{20000, 5, 1}, {20001, 7, 2}, {20002, 3, 1}};

    for (auto lvl : levels) {          // meant to reset every level for a new session
        lvl.total_qty = 0;
        lvl.order_count = 0;
    }

    std::printf("%ld %ld %ld\n", levels[0].total_qty, levels[1].total_qty, levels[2].total_qty);

    double qty = 0.0;                  // Exercise 3: ten fills of 0.1 BTC

    for (int i = 0; i < 10; ++i) qty += 0.1;

    std::printf("qty == 1.0 ? %s (qty = %.17g)\n", qty == 1.0 ? "yes" : "no", qty);
}
```

Dòng in đầu tiên ra gì, vì sao? Sửa lại.

**Đáp án:** Nó in `5 7 3`: `auto lvl` copy từng phần tử, nên các lệnh gán rơi vào một bản tạm rồi bị vứt đi. Viết `for (auto& lvl : levels)`; sau khi sửa, dòng đó in `0 0 0`.

### Bài 3 — Mười lần khớp 0,1 BTC

Cũng trong chương trình đó, vị thế có đúng bằng 1,0 không? Bộ phận giữ vị thế (position keeper) nên làm gì?

**Đáp án:** Không:

```text
qty == 1.0 ? no (qty = 0.99999999999999989)
```

0,1 không biểu diễn chính xác được ở hệ nhị phân và mỗi phép cộng lại làm tròn, nên `if (position == 1.0) close_out();` không bao giờ chạy. Hãy lưu khối lượng bằng số nguyên theo đơn vị nhỏ nhất (satoshi: 1 BTC = 100.000.000; hợp đồng; lot) và giá bằng tick nguyên; chỉ đổi sang `double` khi phân tích hoặc hiển thị.

### Bài 4 — Vì sao vector lại copy?

Một đồng nghiệp thêm move constructor tự viết cho `Order` (để log mỗi lần move) và giờ profile hiện ra copy constructor của `std::string` bên trong `push_back`. Nguyên nhân và hai cách sửa?

**Đáp án:** Move constructor tự viết thiếu `noexcept`, nên khi cấp phát lại `std::vector` chọn copy để giữ strong exception guarantee — mục 5 cho thấy 1023 lần copy thay cho 1023 lần move. Cách 1: thêm `noexcept`. Cách 2: xoá các constructor tự viết (rule of zero) và log ở chỗ khác. Dù chọn cách nào, cũng nên `reserve` để việc cấp phát lại không bao giờ xảy ra trên hot path.

### Bài 5 — Đếm số lần cấp phát

Một lần gọi hàm dưới đây cấp phát heap bao nhiêu lần trên libc++ (buffer chuỗi ngắn 22 ký tự)?

```cpp
std::string make_key(const std::string& venue, const std::string& symbol) {
    return venue + ":" + symbol;
}
// called as make_key("BINANCE", "BTCUSDT")
```

**Đáp án:** **Không lần nào.** Các chuỗi tạm "BINANCE" và "BTCUSDT" (mỗi chuỗi 7 ký tự) và kết quả "BINANCE:BTCUSDT" (15 ký tự) đều vừa buffer chuỗi ngắn. Với symbol "BTCUSDT-PERP-2026-12-26" (23 ký tự), đếm bằng `operator new` của mục 9 cho ra **2 lần cấp phát** mỗi lần gọi: chuỗi tạm 23 ký tự và kết quả 31 ký tự. Việc dựng chuỗi cấp phát *tuỳ theo dữ liệu* — loại bug latency khó chịu nhất. Hãy dùng một id số nguyên cho instrument làm khoá.

### Bài 6 — Thiết kế: plug-in cho strategy

Engine chạy 30 strategy được chọn bằng config lúc khởi động, mỗi strategy được gọi cho mọi tick của 2.000 instrument. Một đồng nghiệp đề xuất `std::vector<std::shared_ptr<IStrategy>>` với `on_tick` là hàm ảo. Hãy đề xuất thiết kế latency thấp hơn và cái giá phải trả.

**Đáp án:** Chốt kiểu một lần lúc khởi động rồi chạy vòng lặp dạng template: một `Engine<Strategy>` template cho mỗi loại strategy, hoặc một `std::variant` các kiểu cụ thể được dispatch bằng `std::visit`, giữ strategy **theo giá trị** trong vector liền mạch (không `shared_ptr`, không heap cho từng object). Vòng lặp nóng được inline và thân thiện với cache. Cái giá là tính linh hoạt: thêm một loại strategy mới phải biên dịch lại, thời gian build và kích thước binary tăng theo mỗi lần instantiate — thường là đáng với một tập strategy cố định chọn lúc khởi động.

### Bài 7 — Phỏng vấn: stack hay heap?

"`std::vector<int> v(1000);` khai báo trong một hàm thì nằm ở đâu?"

**Đáp án:** Cả hai. Bản thân object `vector` (ba con trỏ, 24 B) nằm trên stack; 1000 số `int` (4000 B) nằm trong một buffer trên heap mà nó sở hữu và được destructor giải phóng (RAII). Muốn các phần tử nằm trên stack thì dùng `std::array<int, 1000>`, với kích thước phải là hằng số lúc biên dịch.

---

## 14. Tóm tắt

- C++ nắm giữ đường đi nhạy cảm với latency vì cho latency **đoán trước được**: không GC, kiểm soát rõ bộ nhớ và bố cục, zero-cost abstraction.
- Object trên stack gần như miễn phí; cấp phát heap tốn một lần gọi bộ cấp phát (~30 ns ở đây, có khi hơn nhiều). **Đếm** số lần cấp phát và nhắm tới con số 0 trên hot path.
- **RAII** gắn tài nguyên với vòng đời; `unique_ptr` miễn phí, `shared_ptr` tốn refcount **atomic** — truyền nó bằng `const&`.
- Cảnh giác với copy (range-for, tham số truyền theo giá trị); move phải có **`noexcept`**; **`reserve`** vector lúc khởi động.
- Template và `constexpr` đẩy việc sang lúc biên dịch và mở đường cho inlining; **tick nguyên** tốt hơn giá `double`.
- Đo bằng `steady_clock`, báo cáo **percentile**, và biết độ phân giải cùng chi phí của clock.

### Thuật ngữ chính

| Thuật ngữ | Nghĩa dễ hiểu |
|---|---|
| Tick-to-trade | Thời gian từ lúc dữ liệu thị trường tới đến lúc lệnh của bạn rời máy |
| Hot path | Code chạy cho mọi message; phải nhanh và ổn định |
| RAII | Destructor trả tài nguyên khi chủ sở hữu ra khỏi scope |
| `unique_ptr` / `shared_ptr` | Một chủ, miễn phí / nhiều chủ, refcount atomic |
| Move semantics | Lấy ruột của object sắp bị huỷ thay vì copy |
| `noexcept` | Cam kết không ném exception; cho phép container move an toàn |
| `reserve` | Cấp phát capacity trước để các lần push sau không cấp phát lại |
| `constexpr` | Được compiler tính sẵn khi đầu vào đã biết |
| Virtual call / vtable | Gọi hàm qua bảng con trỏ hàm; không inline được |
| p99 | Giá trị mà 99% mẫu đo nằm dưới nó |

### Đọc thêm

- Scott Meyers, *Effective Modern C++* — move semantics, smart pointer, `noexcept`.
- Carl Cook, "When a Microsecond Is an Eternity: High Performance Trading Systems in C++" (CppCon 2017).
- cppreference.com — tài liệu tra cứu cho mọi kiểu thư viện chuẩn dùng trong bài.

Bài tiếp theo: **Rust cho trading** — cùng mức kiểm soát bộ nhớ, nhưng compiler kiểm tra quyền sở hữu giúp bạn.
