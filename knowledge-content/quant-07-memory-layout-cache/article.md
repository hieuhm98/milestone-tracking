# Bố cục bộ nhớ và cache của CPU

## 1. Vì sao bố cục bộ nhớ quyết định latency

Một team profile handler market data của họ. Code C++ sạch sẽ: không cấp phát trên hot path, không virtual call, giá là số nguyên. Vậy mà cập nhật book vẫn mất hàng trăm nano giây vào những hôm xấu. Thủ phạm không phải các lệnh máy — mà là **dữ liệu nằm ở đâu trong bộ nhớ**. Book là một `std::map` các mức giá, mỗi mức là một node riêng trên heap, và mỗi lần tra cứu lại nhảy tới một vùng nhớ mới, "lạnh". Viết lại thành một mảng phẳng các mức giá đánh chỉ số theo tick (bài 05, mục 11) làm cùng logic đó nhanh hơn vài lần mà không đổi một công thức nào.

Lý do: một core CPU hiện đại làm được vài phép cộng mỗi nano giây, nhưng lấy một giá trị từ bộ nhớ chính mất cỡ **100 ns**. Hiệu năng phần lớn là chuyện **giữ dữ liệu CPU cần ở gần nó**. Bài này nói về:

- **hệ thống phân cấp bộ nhớ** (thanh ghi, cache L1/L2/L3, RAM) và mỗi tầng chậm cỡ nào,
- **cache line** và **tính cục bộ** (locality): vì sao đi qua bộ nhớ theo thứ tự thì nhanh,
- các lựa chọn bố cục: **AoS và SoA**, **padding và alignment**,
- bẫy đa lõi: **false sharing** và **NUMA**,
- và một hiệu ứng không thuộc bộ nhớ nhưng hành xử giống hệt: **branch prediction** (dự đoán rẽ nhánh).

Mọi chương trình C++ đều được biên dịch bằng `clang++ -std=c++20 -O2` và chạy trên một chiếc laptop (Apple M1 Pro). *Hình dạng* của kết quả đúng trên mọi CPU hiện đại; con số cụ thể sẽ khác trên máy bạn và trên server x86.

> **Góc phỏng vấn:** "Vì sao duyệt `std::vector` nhanh hơn `std::list` dù cả hai đều O(n)?" Big-O đếm số phép toán; nó bỏ qua việc mỗi node của list là một lần cấp phát riêng, nên mỗi bước nhiều khả năng là một cache miss, còn vector đọc một dải bộ nhớ liền mạch mà phần cứng prefetch sẵn. Hãy chờ câu hỏi này dưới dạng này hay dạng khác.

---

## 2. Hệ thống phân cấp bộ nhớ

CPU giữ bản sao của vùng nhớ vừa dùng trong các **cache** nhỏ và nhanh. Mỗi tầng lớn hơn và chậm hơn tầng trên:

```text
   core ── thanh ghi        ~ vài trăm byte           ~0,3 ns (1 chu kỳ)
     │
     ├── cache dữ liệu L1   32–128 KB mỗi core        ~1 ns    (3–5 chu kỳ)
     ├── cache L2           0,5–16 MB                 ~3–15 ns
     ├── L3 / tầng cuối     8–100+ MB, dùng chung     ~10–40 ns
     │
   DRAM (bộ nhớ chính)      vài GB                    ~60–120 ns
     │
   SSD NVMe / mạng          TB / máy ở xa             10–100 µs trở lên
```

Đây là khoảng giá trị điển hình, không phải số chính xác — chúng khác nhau theo từng chip. Trên server x86, mỗi core thường có L1 và L2 riêng và mọi core dùng chung L3. Chip Apple M1 Pro dùng ở đây có L1 lớn (128 KB dữ liệu mỗi performance core), một L2 dùng chung cho một cụm core (12 MB), và một system-level cache thay cho L3 kiểu cổ điển.

Mô hình tư duy hữu ích: một lần cache miss xuống tới RAM tốn thời gian bằng khoảng **vài trăm lệnh đơn giản**. Ngân sách tick-to-trade 1–2 µs chỉ đủ cho 10–20 lần miss xuống RAM.

Hai thuật ngữ nữa bạn sẽ gặp:

- **Cache hit** nghĩa là dữ liệu đã có sẵn ở tầng cache đó; **cache miss** nghĩa là CPU phải đi xuống sâu hơn.
- **Working set** là vùng nhớ mà vòng lặp nóng thật sự chạm tới. Nếu nó vừa L1/L2 thì mọi thứ đều nhanh; tràn ra ngoài là tốc độ rơi theo từng bậc.

---

## 3. Tự đo hệ thống phân cấp

Muốn thấy từng tầng, ta cần những lần load mà CPU **không thể chồng lên nhau**. Mẹo là **pointer chasing** (đuổi theo con trỏ): dựng một mảng mà mỗi phần tử giữ chỉ số của phần tử kế tiếp cần ghé, theo một vòng ngẫu nhiên. Mỗi lần load phụ thuộc lần trước, nên thời gian mỗi bước là latency thuần của tầng mà mảng vừa vặn nằm trong.

```cpp
#include <chrono>
#include <cstdio>
#include <numeric>
#include <random>
#include <vector>

// Walk a random cycle through an array: every load depends on the previous one,
// so the CPU cannot overlap them and we see the true latency of each cache level.
double ns_per_load(std::size_t bytes) {
    std::size_t n = bytes / sizeof(std::size_t);
    std::vector<std::size_t> order(n), next(n);
    std::iota(order.begin(), order.end(), 0);
    std::shuffle(order.begin() + 1, order.end(), std::mt19937_64(42));

    for (std::size_t i = 0; i < n; ++i) next[order[i]] = order[(i + 1) % n];

    const std::size_t steps = 20'000'000;
    std::size_t p = 0;
    auto t0 = std::chrono::steady_clock::now();

    for (std::size_t i = 0; i < steps; ++i) p = next[p];

    auto t1 = std::chrono::steady_clock::now();

    if (p == n) std::printf("impossible\n");   // use p so the loop is kept

    return std::chrono::duration<double, std::nano>(t1 - t0).count() / steps;
}

int main() {
    for (std::size_t kb : {16, 64, 256, 1024, 4096, 16384, 65536, 262144}) {
        std::printf("%8zu KB : %6.2f ns per load\n", kb, ns_per_load(kb * 1024));
    }
}
```

Một lần chạy trên laptop:

```text
      16 KB :   1.65 ns per load
      64 KB :   1.65 ns per load
     256 KB :   4.80 ns per load
    1024 KB :   6.94 ns per load
    4096 KB :  11.84 ns per load
   16384 KB :  71.61 ns per load
   65536 KB : 136.05 ns per load
  262144 KB : 126.56 ns per load
```

Đọc nó như một cầu thang:

| Working set | ns mỗi load | Dữ liệu nằm ở đâu |
|---|---|---|
| 16–64 KB | ~1,7 | L1 (128 KB trên core này) |
| 256 KB – 4 MB | ~5–12 | L2 (12 MB) |
| 16 MB | ~72 (39 ở một lần chạy khác) | Nằm ở mép L2: system cache và DRAM; dao động mạnh |
| 64–256 MB | ~130 | DRAM, cộng thêm TLB miss (mục 10) |

Từ bậc nhanh nhất tới bậc chậm nhất chênh khoảng **80 lần**. Cùng thuật toán, cùng số lệnh — chỉ kích thước dữ liệu thay đổi.

> **Tự thử:** thêm các kích thước giữa 4 MB và 16 MB (6, 8, 12 MB) và tìm xem bậc L2 thật sự nằm ở đâu trên máy bạn.

---

## 4. Cache line và tính cục bộ

Cache không chuyển từng byte lẻ. Chúng chuyển những khối kích thước cố định gọi là **cache line** — **64 byte** trên x86 và hầu hết chip ARM cho server. (Chip Apple dòng M báo 128 byte: `sysctl hw.cachelinesize` in ra `128` trên laptop này.) Khi bạn đọc một `double`, CPU lấy cả line chứa nó; 7 `double` bên cạnh đi kèm miễn phí.

Từ đó có hai kiểu **locality** để khai thác:

- **Spatial locality** (cục bộ không gian): dùng một địa chỉ xong, bạn sớm dùng các địa chỉ cạnh nó. Mảng duyệt theo thứ tự là lý tưởng.
- **Temporal locality** (cục bộ thời gian): dùng một địa chỉ xong, bạn sớm dùng lại nó. Dữ liệu nóng nhỏ thì ở lại L1.

Ví dụ kinh điển: một ma trận lợi nhuận, 4096 instrument × 4096 bước thời gian, lưu theo **row-major** (hàng nối hàng trong một vector, phần tử `(r, c)` ở vị trí `r * N + c`). Cộng theo hàng là đi qua bộ nhớ theo thứ tự; cộng theo cột là nhảy `N * 8 = 32 KB` mỗi bước.

```cpp
#include <chrono>
#include <cstdio>
#include <vector>

// A matrix of returns: 4096 instruments (rows) x 4096 time steps (columns),
// stored row-major in one contiguous vector: element (r, c) is at r * N + c.
constexpr std::size_t N = 4096;

template <typename F>
double time_ms(F&& f) {
    auto t0 = std::chrono::steady_clock::now();
    f();

    return std::chrono::duration<double, std::milli>(std::chrono::steady_clock::now() - t0).count();
}

int main() {
    std::vector<double> m(N * N);

    for (std::size_t i = 0; i < m.size(); ++i) m[i] = (i % 7) * 0.001;

    double s1 = 0, s2 = 0;

    double row_ms = time_ms([&] {                 // walk memory in order
        for (std::size_t r = 0; r < N; ++r)
            for (std::size_t c = 0; c < N; ++c) s1 += m[r * N + c];
    });

    double col_ms = time_ms([&] {                 // jump N * 8 = 32 KB every step
        for (std::size_t c = 0; c < N; ++c)
            for (std::size_t r = 0; r < N; ++r) s2 += m[r * N + c];
    });

    std::printf("matrix: %zu MB\n", m.size() * sizeof(double) >> 20);
    std::printf("row-by-row:       %7.1f ms (sum %.3f)\n", row_ms, s1);
    std::printf("column-by-column: %7.1f ms (sum %.3f)\n", col_ms, s2);
    std::printf("slowdown: %.1fx\n", col_ms / row_ms);
}
```

```text
matrix: 128 MB
row-by-row:          20.7 ms (sum 50331.645)
column-by-column:    78.9 ms (sum 50331.645)
slowdown: 3.8x
```

Cùng 16,8 triệu phép cộng, cùng đáp số, chậm hơn ~3,8 lần. Cộng theo hàng dùng hết mọi byte của mỗi line đã lấy về; cộng theo cột chỉ dùng 8 byte mỗi line và phải quay lại lấy phần còn lại rất lâu sau, khi line đã bị đẩy ra khỏi cache. (Khoảng cách "chỉ" ~4 lần vì vòng theo hàng tự nó bị giới hạn bởi chuỗi các phép cộng số thực phụ thuộc nhau — bài 08 chỉ cách phá chuỗi đó.)

Bài học tổng quát: **lưu dữ liệu theo đúng thứ tự bạn sẽ đọc nó**. Mảng NumPy (bài 02) mặc định là row-major (`order='C'`); pandas lưu mỗi cột thành một mảng riêng, nên thao tác theo cột nhanh còn `apply` theo hàng thì chậm.

---

## 5. Prefetching và song song ở tầng bộ nhớ

Nếu RAM cách ~130 ns, sao vòng theo hàng lại đạt ~1,2 ns mỗi phần tử? Nhờ hai cơ chế:

1. **Hardware prefetching.** CPU theo dõi các địa chỉ bạn load. Khi thấy một quy luật — tuần tự, hoặc bước nhảy cố định — nó bắt đầu lấy các line tiếp theo *trước khi* bạn hỏi. Truy cập tuần tự là quy luật dễ nhất.
2. **Memory-level parallelism** (song song ở tầng bộ nhớ). Một core out-of-order có thể có nhiều cache miss độc lập cùng lúc (thường 10–20+ mỗi core). Nếu địa chỉ kế tiếp không phụ thuộc vào lần load trước, các lần chờ sẽ chồng lên nhau.

Pointer chasing (mục 3) đánh bại cả hai: địa chỉ kế tiếp chưa biết cho tới khi lần load hiện tại trả về. Các lần load ngẫu nhiên nhưng *độc lập* chỉ đánh bại prefetcher:

```cpp
#include <algorithm>
#include <chrono>
#include <cstdint>
#include <cstdio>
#include <numeric>
#include <random>
#include <vector>

int main() {
    const std::size_t n = 16'000'000;                 // 16M prices * 8 B = 128 MB
    std::vector<std::int64_t> px(n);
    std::vector<std::uint32_t> seq_idx(n), rnd_idx(n);

    for (std::size_t i = 0; i < n; ++i) px[i] = 650'000 + static_cast<std::int64_t>(i % 50);

    std::iota(seq_idx.begin(), seq_idx.end(), 0u);
    rnd_idx = seq_idx;
    std::shuffle(rnd_idx.begin(), rnd_idx.end(), std::mt19937(42));

    auto run = [&](const std::vector<std::uint32_t>& idx, const char* label) {
        auto t0 = std::chrono::steady_clock::now();
        std::int64_t sum = 0;

        for (std::uint32_t i : idx) sum += px[i];      // same elements, different order

        auto t1 = std::chrono::steady_clock::now();
        std::printf("%-11s %6.2f ns per element (sum %lld)\n", label,
                    std::chrono::duration<double, std::nano>(t1 - t0).count() / n, (long long)sum);
    };

    run(seq_idx, "sequential:");
    run(rnd_idx, "random:");
}
```

```text
sequential:   0.36 ns per element (sum 10400392000000)
random:       4.06 ns per element (sum 10400392000000)
```

Ba kiểu truy cập trên vùng nhớ lớn hơn cache rất nhiều:

| Kiểu truy cập | ns mỗi phần tử | Vì sao |
|---|---|---|
| Tuần tự | ~0,4 | Prefetcher lấy trước các line; dùng hết cả line |
| Ngẫu nhiên, độc lập | ~4 | Không prefetch được, nhưng nhiều miss chồng lên nhau |
| Ngẫu nhiên, phụ thuộc (pointer chase) | ~130 | Mỗi lần chỉ một miss |

Dòng cuối chính là thứ một linked list, một cây (`std::map`) hay một hash table với node xâu chuỗi làm ở mỗi lần tra cứu khi nó không vừa cache. Trong hệ thống trading, order book, bảng tra order-id → lệnh và bảng instrument đúng là những cấu trúc như vậy — hãy thiết kế chúng **phẳng và liền mạch**.

Compiler cũng cung cấp `__builtin_prefetch(addr)` để yêu cầu lấy trước một line. Thỉnh thoảng nó có ích (ví dụ prefetch mức giá cho message kế tiếp trong lúc xử lý nốt message hiện tại), nhưng hãy đo: với quy luật đều đặn, prefetcher phần cứng thường làm tốt hơn.

---

## 6. AoS và SoA: bố trí dữ liệu theo câu truy vấn

Giả sử bạn giữ 4 triệu lệnh đang sống và thường xuyên hỏi "còn bao nhiêu khối lượng chưa khớp?". Hai cách bố trí:

- **Array of Structs (AoS)**: `std::vector<Order>`, mỗi lệnh một bản ghi 64 byte. Tự nhiên với code hướng đối tượng.
- **Struct of Arrays (SoA)**: mỗi trường một mảng — mọi qty nằm cạnh nhau, mọi khối lượng đã khớp nằm cạnh nhau. Đây là bố cục **dạng cột** (columnar), như pandas, Arrow và Parquet (bài 03).

```text
AoS  [id|px|qty|filled|ts|trader|venue|symbol][id|px|qty|filled|ts|...]...
       mỗi line 64 byte chứa MỘT lệnh; truy vấn chỉ cần 16 trong 64 byte đó

SoA  qty:    [q0|q1|q2|q3|q4|q5|q6|q7][q8|...]      8 lệnh mỗi line 64 byte
     filled: [f0|f1|f2|f3|f4|f5|f6|f7][f8|...]
```

```cpp
#include <chrono>
#include <cstdint>
#include <cstdio>
#include <vector>

// Array of Structs: one 64-byte record per order
struct Order {
    std::int64_t id;
    std::int64_t price_ticks;
    std::int64_t qty;
    std::int64_t filled;
    std::int64_t ts_ns;
    std::int32_t trader;
    std::int32_t venue;
    char symbol[16];
};
static_assert(sizeof(Order) == 64);

// Struct of Arrays: one array per field
struct Orders {
    std::vector<std::int64_t> id, price_ticks, qty, filled, ts_ns;
};

int main() {
    const std::size_t n = 4'000'000;
    std::vector<Order> aos(n);
    Orders soa;

    for (auto* v : {&soa.id, &soa.price_ticks, &soa.qty, &soa.filled, &soa.ts_ns}) v->resize(n);

    for (std::size_t i = 0; i < n; ++i) {
        aos[i].qty = soa.qty[i] = static_cast<std::int64_t>(i % 100);
        aos[i].filled = soa.filled[i] = static_cast<std::int64_t>(i % 30);
    }

    // Question: how much quantity is still open (qty - filled) across all orders?
    for (int rep = 0; rep < 3; ++rep) {
        auto t0 = std::chrono::steady_clock::now();
        std::int64_t open_aos = 0;

        for (const Order& o : aos) open_aos += o.qty - o.filled;

        auto t1 = std::chrono::steady_clock::now();
        std::int64_t open_soa = 0;

        for (std::size_t i = 0; i < n; ++i) open_soa += soa.qty[i] - soa.filled[i];

        auto t2 = std::chrono::steady_clock::now();
        auto ms = [](auto d) { return std::chrono::duration<double, std::milli>(d).count(); };
        std::printf("AoS %.2f ms, SoA %.2f ms (open %lld == %lld)\n",
                    ms(t1 - t0), ms(t2 - t1), (long long)open_aos, (long long)open_soa);
    }
}
```

```text
AoS 18.58 ms, SoA 1.09 ms (open 140000100 == 140000100)
AoS 6.16 ms, SoA 1.57 ms (open 140000100 == 140000100)
AoS 5.55 ms, SoA 1.45 ms (open 140000100 == 140000100)
```

Lần lặp đầu có thể chậm hơn (page và cache còn lạnh; một lần chạy khác không thấy hiện tượng này). Khi đã "ấm", SoA nhanh hơn ~3,8 lần — và phép tính giải thích được: AoS kéo 4M × 64 B = **256 MB** qua cache; SoA đọc hai mảng 4M × 8 B = **64 MB**, chỉ bằng một phần tư. Mảng số thuần kiểu SoA cũng đúng là thứ SIMD cần (bài 08).

Khi nào AoS thắng: khi bạn dùng **hầu hết các trường của một bản ghi cùng lúc** — ví dụ matching engine xử lý từng lệnh một (id, giá, qty, chiều, timestamp). Hệ thống thật trộn cả hai, và một thoả hiệp phổ biến là **tách nóng/lạnh** (hot/cold splitting): giữ các trường hot path chạm tới trong một struct gọn, chuyển những trường ít dùng (tag của client, text, thông tin audit) sang một mảng riêng đánh chỉ số theo cùng id.

---

## 7. Padding và alignment

Mỗi kiểu có một **alignment** (căn lề): `int64_t` hay `double` phải nằm ở địa chỉ chia hết cho 8, `int32_t` cho 4. Compiler chèn các byte **padding** vô hình giữa các trường để tôn trọng điều đó, và làm tròn kích thước struct lên bội số của alignment lớn nhất (để mảng các struct vẫn được căn lề).

```cpp
#include <cstddef>
#include <cstdint>
#include <cstdio>

struct FillBad {            // fields in "natural" order
    char side;              // 'B' or 'S'
    std::int64_t price_ticks;
    std::int32_t qty;
    bool is_maker;
    std::int64_t ts_ns;
};

struct FillGood {           // same fields, largest first
    std::int64_t price_ticks;
    std::int64_t ts_ns;
    std::int32_t qty;
    char side;
    bool is_maker;
};

int main() {
    std::printf("FillBad : size %zu, align %zu | offsets side=%zu price=%zu qty=%zu maker=%zu ts=%zu\n",
                sizeof(FillBad), alignof(FillBad), offsetof(FillBad, side), offsetof(FillBad, price_ticks),
                offsetof(FillBad, qty), offsetof(FillBad, is_maker), offsetof(FillBad, ts_ns));
    std::printf("FillGood: size %zu, align %zu | offsets price=%zu ts=%zu qty=%zu side=%zu maker=%zu\n",
                sizeof(FillGood), alignof(FillGood), offsetof(FillGood, price_ticks), offsetof(FillGood, ts_ns),
                offsetof(FillGood, qty), offsetof(FillGood, side), offsetof(FillGood, is_maker));
    std::printf("1M fills: %zu MB vs %zu MB\n", sizeof(FillBad), sizeof(FillGood));   // N bytes x 1e6 = N MB
}
```

```text
FillBad : size 32, align 8 | offsets side=0 price=8 qty=16 maker=20 ts=24
FillGood: size 24, align 8 | offsets price=0 ts=8 qty=16 side=20 maker=21
1M fills: 32 MB vs 24 MB
```

Vẽ `FillBad` bằng tay:

```text
offset: 0    1 ........ 7  8 ............ 15  16 .. 19  20  21 .. 23  24 ........... 31
        side [7 B padding]  price_ticks        qty       mkr [3 B pad]  ts_ns
```

11 trong 32 byte của nó là padding. Sắp các trường từ alignment lớn tới nhỏ loại bỏ gần hết: 24 byte, ít hơn 25% bộ nhớ và thêm 25% số fill trong mỗi cache line, hoàn toàn miễn phí. Quy tắc kinh nghiệm: **xếp trường theo kích thước giảm dần**, rồi kiểm tra bằng `sizeof` và một `static_assert`.

Các công cụ liên quan:

- `alignas(64)` buộc object bắt đầu ở ranh giới 64 byte — dùng để đặt một struct nóng ở đầu cache line, hoặc giữ hai object trên hai line khác nhau (mục sau).
- `#pragma pack` / `__attribute__((packed))` bỏ padding, ví dụ để ánh xạ từng byte của một message nhị phân từ sàn. Khi đó các trường có thể lệch căn lề, chậm hơn trên một số CPU và nguy hiểm nếu bạn lấy địa chỉ của chúng; hãy copy chúng ra bằng `memcpy`.
- Các định dạng wire (ITCH, SBE — bài 11) được thiết kế với offset cố định để việc decode chỉ là đọc trường ở vị trí đã biết.

---

## 8. False sharing

Các cache giữ cho các core nhất quán bằng một **coherence protocol** (giao thức nhất quán — MESI và các biến thể): một cache line có thể nằm trong cache của nhiều core để đọc, nhưng core nào muốn *ghi* thì phải độc chiếm line đó, khiến các bản sao khác bị vô hiệu. Quyền sở hữu chuyển theo từng **line**, không theo từng biến.

**False sharing** xảy ra khi hai thread ghi vào hai biến *khác nhau* nhưng tình cờ nằm trên *cùng* một cache line. Về logic chúng không chia sẻ gì; về vật lý line đó bị đá qua đá lại giữa các core sau mỗi lần ghi.

```cpp
#include <atomic>
#include <chrono>
#include <cstdio>
#include <thread>

// Two threads, each updating ITS OWN counter (e.g. messages handled per feed).
struct Packed {
    std::atomic<long> a{0};
    std::atomic<long> b{0};            // 8 bytes after `a`: same cache line
};

struct Padded {
    alignas(128) std::atomic<long> a{0};
    alignas(128) std::atomic<long> b{0};   // its own 128-byte block
};

template <typename T>
double run_ms() {
    T c;
    const long iters = 50'000'000;
    auto t0 = std::chrono::steady_clock::now();
    std::thread t1([&] { for (long i = 0; i < iters; ++i) c.a.fetch_add(1, std::memory_order_relaxed); });
    std::thread t2([&] { for (long i = 0; i < iters; ++i) c.b.fetch_add(1, std::memory_order_relaxed); });
    t1.join();
    t2.join();
    auto t3 = std::chrono::steady_clock::now();

    if (c.a + c.b != 2 * iters) std::printf("lost updates!\n");

    return std::chrono::duration<double, std::milli>(t3 - t0).count();
}

int main() {
    std::printf("sizeof(Packed)=%zu sizeof(Padded)=%zu\n", sizeof(Packed), sizeof(Padded));

    for (int rep = 0; rep < 3; ++rep) {
        std::printf("packed %.0f ms, padded %.0f ms\n", run_ms<Packed>(), run_ms<Padded>());
    }
}
```

```text
sizeof(Packed)=16 sizeof(Padded)=256
packed 842 ms, padded 168 ms
packed 658 ms, padded 216 ms
packed 977 ms, padded 143 ms
```

Cùng khối lượng công việc, không có biến chung nào, vậy mà bản packed **chậm hơn 3–7 lần** và dao động giữa các lần chạy. Những chỗ hay gặp trong hệ thống trading:

- thống kê theo từng thread nằm chung một mảng (`long msgs[NUM_THREADS]`),
- **chỉ số head và tail của một ring buffer** (producer ghi một cái, consumer ghi cái kia — bài 09 tách chúng ra bằng padding),
- một "giá mới nhất" do thread feed ghi nằm cạnh một cờ do thread strategy ghi.

Cách sửa là padding: `alignas(64)` trên x86; 128 là lựa chọn an toàn hơn trên Apple Silicon và một số chip khác. C++17 có `std::hardware_destructive_interference_size` cho việc này, nhưng compiler chọn giá trị thận trọng — clang trên laptop này báo 256 — nên nhiều team hard-code luôn 64 hoặc 128 cho phần cứng đích của họ.

> **Hiểu lầm thường gặp:** "`std::atomic` nhanh vì không có lock." Atomic đảm bảo tính đúng, không đảm bảo tốc độ. Hai thread liên tục ghi atomic trên cùng một cache line vẫn phải xếp hàng trên line đó, dù hai biến có giống nhau hay không.

---

## 9. Branch prediction

CPU hiện đại chạy vượt rất xa lệnh hiện tại. Tại mỗi `if`, nó **đoán** nhánh nào sẽ được chọn và tiếp tục thực thi theo suy đoán. Đoán đúng thì không tốn gì; **đoán sai** (misprediction) thì phải vứt bỏ phần việc đã làm, thường 10–20 chu kỳ (vài ns). Bộ dự đoán học được quy luật: một nhánh luôn đúng, hoặc luân phiên đều đặn, được đoán gần như hoàn hảo; một nhánh phụ thuộc dữ liệu ngẫu nhiên thì sai khoảng một nửa số lần.

```cpp
#include <algorithm>
#include <chrono>
#include <cstdio>
#include <random>
#include <vector>

struct Tick { int price_change; int qty; };

// Upticks and downticks take different code paths. The empty asm stands in for
// real work on one path and stops the compiler from turning the `if` into a
// branch-free select, so the CPU really has to predict the branch.
long long process(const std::vector<Tick>& ticks) {
    long long up_volume = 0, other_volume = 0;

    for (const Tick& t : ticks) {
        if (t.price_change > 0) {
            asm volatile("");
            up_volume += t.qty;
        } else {
            other_volume += t.qty;
        }
    }

    return up_volume - other_volume;          // net uptick volume
}

int main() {
    std::mt19937 rng(42);
    std::uniform_int_distribution<int> chg(-5, 5), q(1, 100);
    std::vector<Tick> ticks(20'000'000);

    for (Tick& t : ticks) t = {chg(rng), q(rng)};

    auto run = [&](const char* label) {
        auto t0 = std::chrono::steady_clock::now();
        long long r = process(ticks);
        auto t1 = std::chrono::steady_clock::now();
        std::printf("%-9s %.2f ns per tick (result %lld)\n", label,
                    std::chrono::duration<double, std::nano>(t1 - t0).count() / ticks.size(), r);
    };

    run("random:");
    std::sort(ticks.begin(), ticks.end(), [](const Tick& a, const Tick& b) { return a.price_change < b.price_change; });
    run("sorted:");
}
```

```text
random:   4.28 ns per tick (result -91819937)
sorted:   0.52 ns per tick (result -91819937)
```

Cùng các tick, cùng kết quả, **nhanh hơn ~8 lần** sau khi sắp xếp, vì nhánh trở thành "sai, sai, …, sai, đúng, đúng, …" — dễ đoán vô cùng. Với thay đổi giá ngẫu nhiên, nhánh được chọn 5 trên 11 lần và bị đoán sai liên tục.

Một ghi chú thật lòng: phiên bản đầu tiên của benchmark này, khi chưa có dòng `asm volatile("")`, **không cho thấy khác biệt nào**. Ở `-O2`, compiler đã biến `if` thành code **không rẽ nhánh** (một phép chọn có điều kiện), nên chẳng có nhánh nào để đoán sai. Đó là bài học thực tế:

- Những `if` đơn giản trên dữ liệu thường được compiler biến thành code không rẽ nhánh; hãy xem assembly (Compiler Explorer, godbolt.org) trước khi "tối ưu".
- Bạn có thể tự viết code không rẽ nhánh: `up_volume += (t.price_change > 0) * t.qty;`.
- Với những nhánh thật sự khó đoán trên hot path (ví dụ kiểm tra chiều lệnh trên dòng lệnh ngẫu nhiên), hãy sắp dữ liệu để kết quả gom cụm, hoặc đưa các trường hợp hiếm (lỗi, risk reject) ra khỏi đường chính. `[[likely]]` / `[[unlikely]]` của C++20 gợi ý cho compiler về bố trí code; chúng không huấn luyện bộ dự đoán phần cứng.

---

## 10. TLB, page và NUMA

Còn hai tầng nữa nằm giữa con trỏ của bạn và dữ liệu.

**Bộ nhớ ảo và TLB.** Chương trình dùng địa chỉ ảo, CPU dịch chúng sang địa chỉ vật lý theo đơn vị **page** (4 KB trên Linux x86; 16 KB trên macOS chạy Apple Silicon). Các bản dịch gần đây được cache trong **TLB** (translation lookaside buffer), vốn chỉ chứa một số lượng mục giới hạn. Working set trải trên quá nhiều page gây ra **TLB miss**, mỗi lần phải đi qua bảng page trong bộ nhớ — một phần lý do các dòng 64–256 MB ở mục 3 tốn ~130 ns. Hệ thống low-latency thường dùng **huge page** (2 MB hoặc 1 GB trên Linux x86) cho các bảng lớn như order book hay ring buffer, để ít mục TLB hơn phủ được cùng lượng bộ nhớ.

Thực hành liên quan từ bài 05: **pre-fault** bộ nhớ lúc khởi động (chạm vào mọi page) để message thật đầu tiên không phải trả giá cho việc hệ điều hành ánh xạ page.

**NUMA (Non-Uniform Memory Access).** Server có hai socket CPU trở lên gắn một phần RAM vào mỗi socket. Một core đọc bộ nhớ gắn với *chính socket của nó* thì nhanh hơn đọc bộ nhớ của socket kia qua đường liên kết.

```text
  Socket 0                          Socket 1
  [core 0-15]  <-- đường liên kết -->  [core 16-31]
  [RAM cục bộ 0]                     [RAM cục bộ 1]

  core 3 đọc RAM 0 : cục bộ (nhanh)
  core 3 đọc RAM 1 : từ xa  (chậm hơn, và chia băng thông đường liên kết)
```

Mặc định Linux đặt một page vào node của thread **chạm vào nó đầu tiên** (first touch). Quy tắc thực tế cho một máy trading:

- **Ghim** mỗi thread nóng vào một core (`taskset`, `pthread_setaffinity_np`) và giữ các thread của cùng một pipeline trên cùng một socket.
- Cấp phát và chạm lần đầu dữ liệu của mỗi thread **từ chính thread đó**, hoặc bind tường minh (`numactl --cpunodebind=0 --membind=0 ./engine`).
- Đặt interrupt của card mạng và thread đọc nó trên socket mà NIC gắn vào.
- Kiểm tra cấu trúc bằng `lscpu` và `numactl --hardware`.

Laptop (kể cả M1 Pro này) chỉ có một node, nên ở đây bạn không đo được hiệu ứng NUMA; trên một server colocation hai socket thì chúng có thật và đáng để test.

---

## 11. Áp dụng vào cấu trúc dữ liệu trading

Một checklist biến bài này thành quyết định thiết kế:

| Cấu trúc | Phiên bản không thân thiện với cache | Phiên bản thân thiện với cache |
|---|---|---|
| Các mức giá của order book | `std::map<price, Level>`: mỗi mức một node, pointer chasing | Mảng đánh chỉ số theo `tick - base` (bài 05), hoặc vector các mức đã sắp xếp |
| Các lệnh ở một mức giá | `std::list<Order>` gồm các node trên heap | Intrusive list trên một pool cấp phát sẵn (dùng chỉ số, không dùng con trỏ) |
| Tra cứu theo order-id | `std::unordered_map` với node xâu chuỗi | Hash table open addressing trong một mảng phẳng, hoặc id *chính là* chỉ số mảng |
| Lịch sử tick cho research | Vector các object tick 100 byte | Mảng dạng cột (SoA): timestamp, giá, size — Arrow/Parquet trên đĩa |
| Bộ đếm theo thread | `long stats[threads]` | Mỗi thread một struct `alignas(64/128)` |
| Hàng đợi giữa các thread | Mutex + `std::deque` | Ring buffer cấp phát sẵn, head/tail nằm trên các line khác nhau (bài 09) |

Và thứ tự gỡ lỗi khi có thứ gì đó chậm:

1. **Đo working set**: vòng lặp nóng chạm bao nhiêu byte mỗi message? Có vừa L1/L2 không?
2. **Đếm số lớp gián tiếp**: mỗi `->` vào một object cấp phát riêng là một lần miss tiềm năng.
3. **Kiểm tra kích thước**: `sizeof` các struct nóng; sắp lại trường; tách nóng khỏi lạnh.
4. **Tìm chỗ chia sẻ**: có line nào bị hai thread cùng ghi không?
5. **Dùng hardware counter** để xác nhận: `perf stat -e cache-misses,branch-misses` trên Linux, Instruments trên macOS, Intel VTune.

> **Góc phỏng vấn:** "Thiết kế một order book cho feed sàn tốc độ cao." Người phỏng vấn chờ nghe: giá số nguyên, mảng phẳng các mức giá quanh mid, pool lệnh cấp phát sẵn với list dựa trên chỉ số, bảng id → slot, không `std::map` hay `new` cho từng lệnh trên hot path, và lời giải thích bằng ngôn ngữ cache line.

---

## 12. Bài tập thực hành

### Bài 1 — Đếm số byte

Bạn cộng `qty` trên 1 triệu lệnh. Ở AoS mỗi `Order` là 64 byte; ở SoA `qty` là một mảng `int64_t`. Với cache line 64 byte, mỗi phiên bản kéo về bao nhiêu line và bao nhiêu byte?

**Đáp án:** AoS: mỗi lệnh chiếm trọn một line, nên **1.000.000 line = 64 MB**, mà mỗi line chỉ dùng 8 byte. SoA: 1.000.000 × 8 B = 8 MB = **125.000 line**. Lưu lượng bộ nhớ ít hơn 8 lần, và mảng SoA là một dòng tuần tự hoàn hảo cho prefetcher. (Mục 6 đo được ~4 lần cho một truy vấn đọc hai trường.)

### Bài 2 — Tính padding bằng tay

```cpp
struct QuoteState {
    bool active;
    double fair_value;
    std::int32_t qty;
    bool is_bid;
};
```

`sizeof(QuoteState)` bằng bao nhiêu? Sắp xếp lại để nó nhỏ nhất có thể.

**Đáp án:** `active` ở 0, 7 byte padding, `fair_value` ở 8–15, `qty` ở 16–19, `is_bid` ở 20, rồi 3 byte padding cuối để tròn bội số của 8: **24 byte**. Sắp lại thành `double fair_value; int32_t qty; bool active; bool is_bid;` thì được 8 + 4 + 1 + 1 = 14, làm tròn lên **16 byte**. Biên dịch và in trên máy này: `24 16`.

### Bài 3 — Sửa thứ tự vòng lặp

Một routine cho volatility surface lưu implied vol theo row-major dạng `vol[expiry * n_strikes + strike]` và tính trung bình cho từng strike như sau:

```cpp
for (std::size_t k = 0; k < n_strikes; ++k)
    for (std::size_t e = 0; e < n_expiries; ++e)
        avg[k] += vol[e * n_strikes + k] / n_expiries;
```

Vì sao nó chậm với surface lớn, và sửa thế nào mà không đổi kết quả?

**Đáp án:** Vòng trong đi dọc theo một cột, nhảy `n_strikes * 8` byte mỗi bước: mỗi phần tử một cache line. Đổi chỗ hai vòng để vòng trong đi dọc theo hàng (`for e … for k … avg[k] += vol[e * n_strikes + k] / n_expiries;`). Mỗi `avg[k]` vẫn nhận đúng các số hạng đó (theo cùng thứ tự `e`), nhưng bộ nhớ giờ được đọc tuần tự, như ở mục 4 (ở đó là 3,8 lần).

### Bài 4 — Tìm false sharing

```cpp
struct Stats { long msgs; long gaps; };
Stats per_feed[4];   // feed thread i updates per_feed[i] millions of times per second
```

Bốn thread feed chạy trên bốn core và hệ thống với bốn feed chậm hơn dự kiến. Sai ở đâu và sửa thế nào?

**Đáp án:** `Stats` có 16 byte, nên cả bốn phần tử nằm gọn trong một line 64 byte (càng chắc chắn trong một line 128 byte). Mỗi lần một thread cập nhật lại làm vô hiệu line đó ở ba core kia: false sharing. Sửa: `struct alignas(128) Stats { long msgs; long gaps; };` (hoặc 64 trên x86) để thống kê của mỗi feed chiếm trọn một line; hoặc giữ bộ đếm cục bộ theo thread và công bố định kỳ. Mục 8 đo được mức chậm 3–7 lần từ đúng mẫu này.

### Bài 5 — Ngân sách latency cho một lần tra book

Một book dựa trên `std::map` cần khoảng 6 lần ghé node phụ thuộc nhau mỗi lần cập nhật (độ sâu cây) và, khi tải cao, phần lớn trong số đó miss xuống DRAM. Dùng cầu thang ở mục 3 (~130 ns cho một miss DRAM, ~1,7 ns cho L1), ước lượng chi phí bộ nhớ mỗi lần cập nhật cho book này và cho một mảng phẳng đánh chỉ số theo tick chỉ cần 1 lần load nằm trong L1.

**Đáp án:** Cây: 6 × 130 ns ≈ **780 ns** chỉ để chờ, vì địa chỉ mỗi node đến từ node trước (phụ thuộc, như pointer chasing). Mảng: 1 × 1,7 ns ≈ **2 ns**. Con số thật cho cây sẽ tốt hơn khi các tầng trên còn nằm trong cache, nhưng khoảng cách hai bậc độ lớn là lý do các book nhanh đều là mảng.

### Bài 6 — Phỏng vấn: vector hay list

"Bạn cần giữ 10.000 lệnh đang chờ và duyệt qua chúng ở mỗi lần cập nhật giá; việc chèn và xoá xảy ra ở giữa. `std::list` cho chèn/xoá O(1), `std::vector` là O(n). Bạn chọn cái nào?"

**Đáp án:** Thường là vector (hoặc một pool cấp phát sẵn với liên kết dựa trên chỉ số). Duyệt 10.000 phần tử liền mạch 32–64 byte là đọc tuần tự vài trăm KB có prefetch; list thì ghé 10.000 node cấp phát riêng, mỗi node nhiều khả năng là một cache miss. Xoá ở giữa vector trung bình dịch 5.000 phần tử nhỏ — một lần `memmove` nhanh. Tốt hơn nữa: đánh dấu rồi nén (mark-and-compact), hoặc một pool mà thao tác xoá đổi chỗ với phần tử cuối (nếu không cần giữ thứ tự) hay dùng free list. Hãy nhắc tới việc đo với tốc độ message thật.

### Bài 7 — Thiết kế: tách nóng/lạnh

Struct `Order` trong matching engine của bạn có 160 byte: id, giá, qty, chiều, timestamp, cộng một tag client 64 byte, một chuỗi tài khoản 32 byte và các trường audit. Vòng matching đọc id, giá, qty, chiều và timestamp. Hãy đề xuất bố cục.

**Đáp án:** Tách ra. Một struct **nóng** `{ int64 id; int64 price_ticks; int64 qty; int64 ts_ns; uint8 side; }` có padding thành 40 byte (hoặc gộp thêm chỉ số lệnh kế tiếp trong hàng đợi thành 48 hay 64 byte), nằm trong một pool cấp phát sẵn. Một mảng **lạnh** đánh chỉ số theo cùng slot giữ tag client, tài khoản và dữ liệu audit, chỉ bị chạm khi gửi báo cáo hoặc ghi log. Vòng matching giờ kéo một hai cache line mỗi lệnh thay vì ba, và nhiều lệnh hơn vừa trong L1/L2.

---

## 13. Tóm tắt

- CPU nhanh; bộ nhớ chậm. Hit ở L1 tốn ~1–2 ns, miss xuống DRAM ~100+ ns (đo được: 1,65 ns → ~130 ns trên một laptop).
- Cache chuyển dữ liệu theo **cache line** (64 B trên x86, Apple dòng M báo 128 B). Hãy dùng trọn line: **spatial** và **temporal locality**.
- Đi qua bộ nhớ theo thứ tự lưu trữ: cộng theo hàng và theo cột chênh nhau 3,8 lần.
- **Prefetching** thích truy cập tuần tự; các lần load **phụ thuộc** (list, cây) trả đủ latency, mỗi lần một miss.
- **SoA** cho việc quét qua vài trường (3,8 lần trong bài test), **AoS** khi dùng cả bản ghi; tách nóng khỏi lạnh.
- Xếp trường struct theo kích thước để bỏ **padding**; kiểm tra bằng `sizeof` và `static_assert`.
- **False sharing**: tách các biến do các thread khác nhau ghi sang các line khác nhau (`alignas`).
- **Branch prediction**: nhánh khó đoán tốn gấp ~8 lần trong bài test; compiler thường tự làm code không rẽ nhánh giúp bạn.
- **TLB** miss và **NUMA** quan trọng với working set lớn và server nhiều socket: huge page, ghim thread, first touch.

### Thuật ngữ chính

| Thuật ngữ | Nghĩa dễ hiểu |
|---|---|
| Cache (L1/L2/L3) | Bộ nhớ nhỏ, nhanh gần core, giữ dữ liệu vừa dùng |
| Cache line | Khối bộ nhớ được chuyển như một đơn vị (64 B trên x86) |
| Cache miss | Dữ liệu không có ở tầng cache đó; phải lấy từ tầng chậm hơn |
| Spatial / temporal locality | Sớm dùng dữ liệu nằm gần / sớm dùng lại cùng dữ liệu |
| Working set | Vùng nhớ một vòng lặp nóng thật sự chạm tới |
| Hardware prefetcher | Bộ phận CPU lấy trước các line theo quy luật nó phát hiện |
| AoS / SoA | Bản ghi nằm cạnh nhau / mỗi trường một mảng riêng |
| Padding / alignment | Byte độn / bội số địa chỉ bắt buộc của một kiểu |
| False sharing | Các thread ghi những biến khác nhau trên cùng một cache line |
| Branch misprediction | CPU đoán sai một `if` và phải bỏ phần việc đã làm |
| TLB | Cache các bản dịch page từ địa chỉ ảo sang vật lý |
| NUMA | Bộ nhớ gắn với các socket khác nhau có tốc độ khác nhau |

### Đọc thêm

- Ulrich Drepper, "What Every Programmer Should Know About Memory" (2007) — vẫn là tài liệu đào sâu kinh điển.
- Scott Meyers, "CPU Caches and Why You Care" (bài nói).
- Các sổ tay tối ưu của Agner Fog (agner.org/optimize) — chi tiết vi kiến trúc x86.

Bài tiếp theo: **SIMD** — khi dữ liệu đã nằm trong các mảng liền mạch, hãy xử lý 2, 4 hay 8 giá trị trong một lệnh.
