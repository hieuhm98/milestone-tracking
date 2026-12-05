# SIMD và code CPU được vector hoá

## 1. Vì sao SIMD quan trọng với quant developer

4 giờ chiều, team risk cần tính lại Greeks cuối ngày cho 50.000 vị thế quyền chọn dưới 200 kịch bản thị trường. Một notebook nghiên cứu cần z-score trượt trên 3 tỷ dòng dữ liệu tick. Một market maker tính lại fair value cho mọi mã mỗi lần book thay đổi. Cả ba có chung một dạng: **cùng một phép tính áp lên một mảng số rất dài**.

CPU hiện đại có những lệnh làm đúng việc đó: một lệnh cộng 2, 4, 8 hoặc 16 số cùng lúc. Đó là **SIMD** — *Single Instruction, Multiple Data* (một lệnh, nhiều dữ liệu). Dùng đúng cách, nó biến một vòng lặp xử lý một giá trị mỗi bước thành vòng lặp xử lý nhiều giá trị, thường nhanh hơn 2–8 lần trên cùng một core, không cần thêm thread nào.

Bạn dùng SIMD hằng ngày mà không thấy: NumPy, pandas, Polars, Arrow và các thư viện BLAS chứa đầy SIMD. Là quant developer, bạn cần biết:

- SIMD là gì và có những tập lệnh nào (SSE, AVX2, AVX-512, ARM NEON/SVE),
- compiler **tự vector hoá** (auto-vectorise) vòng lặp của bạn ra sao và giúp nó thế nào,
- vì sao **bố cục dữ liệu** (SoA ở bài 07) quyết định SIMD có dùng được hay không,
- **intrinsics** viết tay trông như thế nào,
- và khi nào SIMD **không** giúp gì.

Mọi đoạn C++ ở đây được biên dịch bằng `clang++ -std=c++20 -O2` và chạy trên một laptop (Apple M1 Pro, ARM). Nhánh AVX2 cũng được biên dịch cho x86-64 và chạy qua trình dịch Rosetta của Apple, để kiểm tra rằng nó cho cùng kết quả — *tốc độ* của nó khi chạy qua trình dịch không có ý nghĩa gì. Hãy coi các con số thời gian là ví dụ trên một máy.

> **Góc phỏng vấn:** "Vector hoá là gì?" có hai nghĩa. Trong Python, nó nghĩa là "thay vòng lặp bằng phép toán mảng NumPy" (bài 02). Ở tầng CPU, nó nghĩa là SIMD. Câu trả lời tốt nhắc cả hai và mối liên hệ giữa chúng: vòng lặp bên trong NumPy là code C đã biên dịch, dùng lệnh SIMD.

---

## 2. Lane, thanh ghi và tập lệnh

Một **thanh ghi** SIMD là thanh ghi rộng được chia thành các **lane** (làn) bằng nhau. Một lệnh tác động lên mọi lane song song:

```text
 Thanh ghi 128-bit, 2 lane kiểu double:
   a = [ 1.5 | 2.0 ]
   b = [ 0.5 | 4.0 ]
 add  -> [ 2.0 | 6.0 ]          một lệnh, hai phép cộng

 Thanh ghi 256-bit (AVX2), 4 lane kiểu double:
   [ x0 | x1 | x2 | x3 ] + [ y0 | y1 | y2 | y3 ] = [ x0+y0 | x1+y1 | x2+y2 | x3+y3 ]
```

Số lane = độ rộng thanh ghi / kích thước phần tử:

| Độ rộng thanh ghi | `double` (8 B) | `float` / `int32` (4 B) | `int8` (1 B) |
|---|---|---|---|
| 128-bit (SSE, NEON) | 2 | 4 | 16 |
| 256-bit (AVX, AVX2) | 4 | 8 | 32 |
| 512-bit (AVX-512) | 8 | 16 | 64 |

Các họ tập lệnh bạn sẽ gặp:

| Họ | Nền tảng | Độ rộng | Ghi chú |
|---|---|---|---|
| SSE2 … SSE4.2 | x86 | 128-bit | Mọi CPU x86-64 đều có ít nhất SSE2 |
| AVX / **AVX2** (+FMA) | x86 | 256-bit | Mức nền an toàn hiện nay cho server x86 |
| **AVX-512** | x86 | 512-bit | Server Intel Xeon và AMD Zen 4/Zen 5; thiếu trên nhiều chip Intel đời mới cho người dùng phổ thông — hãy kiểm tra máy đích |
| **NEON** (ASIMD) | ARM | 128-bit | Mọi chip ARM 64-bit: Apple M-series, AWS Graviton |
| **SVE / SVE2** | ARM | 128–2048-bit, do phần cứng chọn | Một số server ARM (ví dụ các thế hệ AWS Graviton gần đây) — hãy kiểm tra instance |

Thêm hai thuật ngữ:

- **FMA** (fused multiply-add): `a * b + c` trong một lệnh với một lần làm tròn. Phần lớn tích vô hướng, tính đa thức và công thức định giá quyền chọn đều được lợi.
- **Vectorization width** trong thông báo của compiler = số lane được dùng. Trên laptop ARM này, vòng lặp trên `double` hiện width 2 (NEON rộng 128-bit).

---

## 3. Auto-vectorisation: để compiler làm

Bạn hiếm khi tự viết SIMD. Ở `-O2`/`-O3`, **bộ tự vector hoá** của clang và GCC biến các vòng lặp đơn giản thành code SIMD. Kỹ năng quan trọng là **kiểm tra** xem nó đã làm chưa. Clang báo cho bạn qua optimisation remark:

```text
clang++ -O2 -Rpass=loop-vectorize -Rpass-missed=loop-vectorize -c file.cpp
```

(GCC: `-fopt-info-vec-optimized -fopt-info-vec-missed`.) Hoặc xem assembly trên Compiler Explorer (godbolt.org): thanh ghi vector của NEON hiện là `q0`, `v0.2d`; của x86 là `xmm`, `ymm`, `zmm`.

Dưới đây là ba cách tính tổng cùng 64K giá trị — đủ nhỏ để nằm trong L1/L2, nên ta đo CPU chứ không đo RAM (bài 07):

```cpp
#include <chrono>
#include <cstdint>
#include <cstdio>
#include <vector>

// Sum the same values three ways and time each.
__attribute__((noinline)) std::int64_t sum_i64(const std::int64_t* x, std::size_t n) {
    std::int64_t s = 0;

    for (std::size_t i = 0; i < n; ++i) s += x[i];   // integer + is associative: vectorised

    return s;
}

__attribute__((noinline)) double sum_f64(const double* x, std::size_t n) {
    double s = 0;

    for (std::size_t i = 0; i < n; ++i) s += x[i];   // FP order must be kept: one long chain

    return s;
}

__attribute__((noinline)) double sum_f64_4acc(const double* x, std::size_t n) {
    double s0 = 0, s1 = 0, s2 = 0, s3 = 0;           // we choose a different summation order
    std::size_t i = 0;

    for (; i + 4 <= n; i += 4) {
        s0 += x[i];
        s1 += x[i + 1];
        s2 += x[i + 2];
        s3 += x[i + 3];
    }

    for (; i < n; ++i) s0 += x[i];

    return (s0 + s1) + (s2 + s3);
}

template <typename F>
double ns_per_elem(F&& f, std::size_t n) {
    double best = 1e9;

    for (int rep = 0; rep < 5; ++rep) {
        auto t0 = std::chrono::steady_clock::now();
        f();
        double ns = std::chrono::duration<double, std::nano>(std::chrono::steady_clock::now() - t0).count() / n;

        if (ns < best) best = ns;
    }

    return best;
}

int main() {
    const std::size_t n = 1 << 16;                    // 64K values: fits in L1/L2, so we time the CPU, not RAM
    std::vector<std::int64_t> qi(n);
    std::vector<double> qd(n);

    for (std::size_t i = 0; i < n; ++i) {
        qi[i] = static_cast<std::int64_t>(i % 100);
        qd[i] = (i % 100) * 0.01;
    }

    volatile std::int64_t si = 0;
    volatile double sd = 0, sd4 = 0;
    std::printf("int64 sum        : %.3f ns/elem\n", ns_per_elem([&] { si = sum_i64(qi.data(), n); }, n));
    std::printf("double sum       : %.3f ns/elem\n", ns_per_elem([&] { sd = sum_f64(qd.data(), n); }, n));
    std::printf("double sum, 4 acc: %.3f ns/elem\n", ns_per_elem([&] { sd4 = sum_f64_4acc(qd.data(), n); }, n));
    std::printf("results: %lld %.6f %.6f\n", (long long)si, (double)sd, (double)sd4);
}
```

Một lần chạy với `-O2` thông thường:

```text
int64 sum        : 0.121 ns/elem
double sum       : 1.223 ns/elem
double sum, 4 acc: 0.306 ns/elem
results: 3242880 32428.800000 32428.800000
```

Tổng số nguyên chạy ở **0,12 ns mỗi phần tử** — vài phần tử mỗi chu kỳ xung nhịp, chỉ có thể nhờ SIMD. Tổng `double` **chậm hơn 10 lần** dù là cùng một vòng lặp. Mục 4 giải thích vì sao — đây là điểm tinh tế quan trọng nhất của bài này.

> **Tự thử:** biên dịch chương trình với `-Rpass=loop-vectorize -Rpass-missed=loop-vectorize` và đọc xem clang báo những vòng lặp nào. Sau đó build lại với `-O2 -ffast-math` và đoán trước xem con số thời gian nào trong ba con số sẽ thay đổi rồi mới chạy.

---

## 4. Phép rút gọn số thực: vì sao tổng double vẫn chậm

Một **phép rút gọn** (reduction) gộp cả mảng thành một giá trị (tổng, max, tích vô hướng). Để vector hoá một phép tổng với 2 lane, compiler phải tính `(x0 + x2 + x4 + …) + (x1 + x3 + x5 + …)` — một **thứ tự cộng khác**.

Với số nguyên, thứ tự không quan trọng: phép cộng số nguyên có tính kết hợp. Với số thực dấu phẩy động thì **có**, vì mỗi phép cộng đều làm tròn:

```text
x = [1e16, 1.0, -1e16, 1.0]

theo thứ tự:     ((1e16 + 1) + -1e16) + 1  = 1.0     (số 1 đầu tiên mất do làm tròn)
hai lane:        (1e16 + -1e16) + (1 + 1)  = 2.0     (ở đây là đáp án chính xác)
```

(Đã kiểm tra bằng Python: hai biểu thức in ra `1.0` và `2.0`.) C++ cam kết giữ thứ tự bạn viết, nên mặc định compiler phải giữ một chuỗi cộng tuần tự: mỗi `fadd` chờ phép trước xong (~4 chu kỳ). Đó là 1,2 ns mỗi phần tử. Clang thậm chí báo vòng lặp là "vectorized" — nó nạp dữ liệu bằng lệnh vector — nhưng assembly cho thấy các phép cộng vẫn làm từng cái một, theo thứ tự.

Ba lối thoát:

| Cách làm | Tác dụng ở đây | Cái giá |
|---|---|---|
| **Nhiều biến tích luỹ** trong code (`sum_f64_4acc`) | 0,31 ns: bốn chuỗi độc lập chồng lên nhau trong pipeline | Bạn tự chọn thứ tự mới; kết quả có thể khác ở vài bit cuối |
| **`-ffast-math`** (hoặc cờ hẹp hơn `-fassociative-math`) | 0,154 ns với `-ffast-math`: compiler vector hoá được phép rút gọn | Áp cho cả file: còn giả định không có NaN/Inf và có thể đổi kết quả ở chỗ khác |
| **SIMD viết tay** (mục 7) | Lane cộng thêm nhiều biến tích luỹ | Nhiều code hơn, mỗi nền tảng một bản |

Với `-ffast-math`, cùng chương trình in ra:

```text
int64 sum        : 0.121 ns/elem
double sum       : 0.154 ns/elem
double sum, 4 acc: 0.306 ns/elem
results: 3242880 32428.800000 32428.800000
```

(Để ý bản 4 biến tích luỹ nhanh mà hoàn toàn không phải SIMD — assembly cho thấy bốn chuỗi `fadd` vô hướng. Đó là **song song ở mức lệnh** (instruction-level parallelism): các phép toán độc lập chồng lên nhau ngay cả trên một lane.)

Trong code trading, hãy cẩn thận với `-ffast-math`: nó cho phép compiler giả định NaN và vô cực không tồn tại, nên một phép kiểm tra `if (std::isnan(px))` để chặn giá trị hỏng từ feed có thể bị tối ưu bỏ đi. Hãy ưu tiên sửa cục bộ — nhiều biến tích luỹ, hoặc SIMD viết tay trong một hàm — hơn là một cờ toàn cục. Và lưu ý thứ tự cộng khác không có nghĩa là "sai": tổng theo cặp hoặc theo lane thường *chính xác hơn* vòng lặp trái-sang-phải ngây thơ. `sum` của NumPy dùng tổng theo cặp (pairwise summation) vì lý do đó.

> **Hiểu lầm thường gặp:** "Compiler không vector hoá vòng lặp của tôi thì đó là bug của compiler." Thường thì compiler đang bảo vệ một cam kết mà bạn không biết mình đã yêu cầu: thứ tự số thực, khả năng aliasing, hoặc một exception khi truy cập ngoài phạm vi.

---

## 5. Giúp compiler: liền mạch, đơn giản, không aliasing

Bộ tự vector hoá thành công khi vòng lặp trông giống "với i từ 0 đến n: out[i] = f(in[i], …)". Danh sách kiểm tra:

1. **Dữ liệu liền mạch, cùng kiểu** — mảng `double` hoặc `int64_t`, duyệt với bước 1.
2. **Vòng lặp đếm đơn giản** — số lần lặp biết trước khi vòng lặp bắt đầu; không `break`, không `return` sớm.
3. **Không nghi ngờ aliasing** — compiler phải biết việc ghi `out[i]` không thể thay đổi `in[j]`.
4. **Không gọi hàm "mờ"** bên trong — inline các hàm nhỏ, tránh virtual call (bài 05).
5. **Không có phụ thuộc giữa các vòng lặp** (loop-carried dependency), trừ phép rút gọn được nhận diện (tổng, min, max).

**Aliasing** nghĩa là hai con trỏ có thể trỏ vào vùng nhớ chồng nhau. Nếu `mid` chồng lên `bid`, thì ghi `mid[0]` có thể đổi `bid[1]`, và xử lý hai phần tử một lúc sẽ sai. Compiler xử lý bằng cách chứng minh không chồng nhau, chèn một **phép kiểm tra chồng lấn lúc chạy** (hai phiên bản của vòng lặp), hoặc bỏ cuộc. Compiler C và C++ chấp nhận `__restrict` (`restrict` của C) như lời hứa của bạn rằng các con trỏ không chồng nhau. `&mut` của Rust tự mang sẵn bảo đảm đó (bài 06).

Giờ tính giá mid theo ba cách:

```cpp
#include <chrono>
#include <cstdint>
#include <cstdio>
#include <vector>

struct Quote {                 // AoS: what a feed handler naturally produces
    double bid, ask;
    std::int64_t ts_ns;
    std::int32_t bid_sz, ask_sz;
};

// SoA input, separate output: contiguous, same-typed data
__attribute__((noinline)) void mids_soa(const double* __restrict bid, const double* __restrict ask,
                                        double* __restrict mid, std::size_t n) {
    for (std::size_t i = 0; i < n; ++i) mid[i] = 0.5 * (bid[i] + ask[i]);
}

// AoS input: the loads are strided (every 32 bytes)
__attribute__((noinline)) void mids_aos(const Quote* __restrict q, double* __restrict mid, std::size_t n) {
    for (std::size_t i = 0; i < n; ++i) mid[i] = 0.5 * (q[i].bid + q[i].ask);
}

// Same SoA loop, but without __restrict: out may overlap the inputs
__attribute__((noinline)) void mids_alias(const double* bid, const double* ask, double* mid, std::size_t n) {
    for (std::size_t i = 0; i < n; ++i) mid[i] = 0.5 * (bid[i] + ask[i]);
}

template <typename F>
double best_ns(F&& f, std::size_t n) {
    double best = 1e9;

    for (int rep = 0; rep < 20; ++rep) {
        auto t0 = std::chrono::steady_clock::now();
        f();
        double ns = std::chrono::duration<double, std::nano>(std::chrono::steady_clock::now() - t0).count() / n;

        if (ns < best) best = ns;
    }

    return best;
}

int main() {
    const std::size_t n = 4096;                         // small enough to stay in L1
    std::vector<Quote> q(n);
    std::vector<double> bid(n), ask(n), mid(n);

    for (std::size_t i = 0; i < n; ++i) {
        bid[i] = q[i].bid = 65000.0 + (i % 50) * 0.5;
        ask[i] = q[i].ask = bid[i] + 0.5;
    }

    std::printf("SoA + restrict : %.3f ns/quote\n", best_ns([&] { mids_soa(bid.data(), ask.data(), mid.data(), n); }, n));
    std::printf("SoA, no restrict: %.3f ns/quote\n", best_ns([&] { mids_alias(bid.data(), ask.data(), mid.data(), n); }, n));
    std::printf("AoS            : %.3f ns/quote\n", best_ns([&] { mids_aos(q.data(), mid.data(), n); }, n));
    std::printf("mid[7] = %.2f\n", mid[7]);
}
```

```text
SoA + restrict : 0.163 ns/quote
SoA, no restrict: 0.163 ns/quote
AoS            : 0.519 ns/quote
mid[7] = 65003.75
```

Kiểm tra `mid[7]` bằng tay: bid = 65000 + 7 × 0,5 = 65003,5, ask = 65004,0, mid = 65003,75.

Hai bài học:

- **Không có `__restrict` vẫn nhanh y như vậy** — remark cho thấy clang cũng vector hoá `mids_alias`, bằng cách thêm phép kiểm tra chồng lấn lúc chạy trước vòng lặp. Compiler hiện đại làm việc này tốt với vòng lặp đơn giản. `__restrict` vẫn quan trọng khi phép kiểm tra không làm được hoặc quá tốn (nhiều con trỏ, con trỏ nằm trong struct), và nó nói rõ ý định.
- **AoS chậm hơn ~3 lần.** Cả ba vòng lặp đều được vector hoá, nhưng ở AoS các `bid` cách nhau 32 byte, nên CPU phải nạp cả bản ghi rồi nhặt trường ra; SoA cho phép một lần nạp lấp đầy thanh ghi bằng hai bid liên tiếp. Đó là mục tiếp theo.

---

## 6. Bố cục dữ liệu cho SIMD

SIMD cần **cùng một trường của các bản ghi liên tiếp nằm cạnh nhau** — đúng bố cục Struct-of-Arrays ở bài 07:

```text
AoS (Quote 32 byte):  [bid0 ask0 ts0 sz0][bid1 ask1 ts1 sz1][bid2 ...
                       một lần nạp 128-bit lấy được bid0+ask0, không phải bid0+bid1

SoA:  bid: [bid0 bid1][bid2 bid3][bid4 bid5] ...   một lần nạp = hai bid, sẵn sàng cộng
      ask: [ask0 ask1][ask2 ask3][ask4 ask5] ...
```

Quy tắc bố cục thực tế cho code quant tính toán số:

- Giữ **chuỗi thời gian dạng cột**: mỗi trường một mảng (timestamp, giá, khối lượng). Đó là lý do Arrow, Parquet, Polars và kdb+ đều lưu theo cột (bài 03 và 33).
- Dùng **kiểu hẹp nhất mà vẫn chính xác**: giá `int32` tính theo tick chứa được gấp đôi số lane so với `int64`; `float` gấp đôi `double` (nhưng chỉ có ~7 chữ số có nghĩa — ổn cho vài tín hiệu, không ổn cho PnL).
- Với một lát cắt ngang cập nhật mỗi tick (ví dụ fair value của 5.000 mã), giữ mỗi đại lượng thành một mảng **theo các mã** và vector hoá theo các mã, không theo thời gian (Bài 7).
- **Alignment** 32 hoặc 64 byte (`alignas`, `std::aligned_alloc`) giúp chút ít trên một số CPU và tránh các lần nạp vắt qua hai cache line; x86 và ARM hiện đại xử lý lệnh nạp vector không thẳng hàng khá tốt, nên đừng quá ám ảnh.
- Nếu buộc phải giữ AoS, ARM có lệnh nạp tách xen kẽ (`vld2q_f64` tách `[bid0 ask0 bid1 ask1]` thành một thanh ghi bid và một thanh ghi ask); x86 cần các phép shuffle. Chuyển sang SoA một lần thường đơn giản hơn.

---

## 7. Sơ lược về intrinsics

Khi compiler không chịu vector hoá một chỗ quan trọng, bạn có thể tự viết SIMD bằng **intrinsics**: các hàm C ánh xạ một-một vào lệnh SIMD. Đây là tổng các số double với **bốn biến tích luỹ dạng vector**, cho cả AVX2 lẫn NEON, chọn nhánh lúc biên dịch:

```cpp
#include <cstdio>
#include <vector>

#if defined(__AVX2__)
#include <immintrin.h>
#elif defined(__ARM_NEON)
#include <arm_neon.h>
#endif

// Sum of doubles with explicit SIMD: 4 independent vector accumulators.
double simd_sum(const double* x, std::size_t n) {
    std::size_t i = 0;
    double total = 0;

#if defined(__AVX2__)                                   // x86: 4 doubles per 256-bit register
    __m256d a0 = _mm256_setzero_pd(), a1 = a0, a2 = a0, a3 = a0;

    for (; i + 16 <= n; i += 16) {
        a0 = _mm256_add_pd(a0, _mm256_loadu_pd(x + i));
        a1 = _mm256_add_pd(a1, _mm256_loadu_pd(x + i + 4));
        a2 = _mm256_add_pd(a2, _mm256_loadu_pd(x + i + 8));
        a3 = _mm256_add_pd(a3, _mm256_loadu_pd(x + i + 12));
    }

    alignas(32) double lanes[4];
    _mm256_store_pd(lanes, _mm256_add_pd(_mm256_add_pd(a0, a1), _mm256_add_pd(a2, a3)));
    total = (lanes[0] + lanes[1]) + (lanes[2] + lanes[3]);
    std::printf("[AVX2 path] ");
#elif defined(__ARM_NEON)                               // ARM: 2 doubles per 128-bit register
    float64x2_t a0 = vdupq_n_f64(0), a1 = a0, a2 = a0, a3 = a0;

    for (; i + 8 <= n; i += 8) {
        a0 = vaddq_f64(a0, vld1q_f64(x + i));
        a1 = vaddq_f64(a1, vld1q_f64(x + i + 2));
        a2 = vaddq_f64(a2, vld1q_f64(x + i + 4));
        a3 = vaddq_f64(a3, vld1q_f64(x + i + 6));
    }

    total = vaddvq_f64(vaddq_f64(vaddq_f64(a0, a1), vaddq_f64(a2, a3)));   // add the lanes
    std::printf("[NEON path] ");
#endif

    for (; i < n; ++i) total += x[i];                   // leftover elements

    return total;
}

int main() {
    std::vector<double> px(1003);

    for (std::size_t i = 0; i < px.size(); ++i) px[i] = 100.0 + (i % 10) * 0.25;

    double scalar = 0;

    for (double v : px) scalar += v;

    double simd = simd_sum(px.data(), px.size());
    std::printf("simd=%.2f scalar=%.2f\n", simd, scalar);
}
```

Biên dịch native cho ARM, và cho x86-64 với `-arch x86_64 -mavx2` (chạy qua Rosetta, chỉ để kiểm tra tính đúng):

```text
[NEON path] simd=101425.75 scalar=101425.75
[AVX2 path] simd=101425.75 scalar=101425.75
```

Kiểm tra bằng tay: 1003 giá = 100 chu kỳ đầy đủ `100.00, 100.25, …, 102.25` cộng thêm 3. Một chu kỳ có tổng 10 × 100 + 0,25 × 45 = 1011,25; 100 chu kỳ = 101.125; ba giá còn lại là 100 + 100,25 + 100,5 = 300,75; tổng **101.425,75**.

Đọc tên intrinsic:

| Thành phần | Ví dụ AVX2 | Ví dụ NEON | Ý nghĩa |
|---|---|---|---|
| Kiểu vector | `__m256d` | `float64x2_t` | 4 double / 2 double |
| Nạp | `_mm256_loadu_pd` | `vld1q_f64` | đọc một vector từ bộ nhớ (`u` = không cần thẳng hàng) |
| Cộng | `_mm256_add_pd` | `vaddq_f64` | cộng theo từng lane (`pd` = packed double, `q` = 128-bit) |
| Broadcast | `_mm256_set1_pd` | `vdupq_n_f64` | cùng một giá trị ở mọi lane |
| Cộng ngang | store + cộng vô hướng | `vaddvq_f64` | cộng các lane lại với nhau |

Để ý cấu trúc mà mọi vòng lặp SIMD đều có: một **vòng lặp chính** trên các vector đầy, một bước **gộp các lane** ở cuối, và một **phần đuôi vô hướng** cho các phần tử còn dư (ở đây 1003 = 125 × 8 + 3 trên NEON).

Intrinsics mạnh nhưng tốn công bảo trì: mỗi tập lệnh một phiên bản, dễ sai một cách tinh vi. Có các lớp bọc khả chuyển — **Highway** của Google, **xsimd**, và **`std::simd`** của C++26 (chuẩn C++26 đã hoàn tất về mặt kỹ thuật trong năm 2026; hỗ trợ từ compiler vẫn đang dần đến). Chỉ dùng intrinsics sau khi profile cho thấy một vòng lặp nóng mà compiler không chịu vector hoá.

---

## 8. Khi SIMD không giúp gì

SIMD làm cùng một việc cho mọi lane. Bất cứ thứ gì khiến các lane cần luồng điều khiển *khác nhau*, hoặc phụ thuộc lẫn nhau, đều cản đường. Đây là remark của compiler cho bốn vòng lặp trading điển hình:

```cpp
#include <cstddef>
#include <cstdint>

// 1) Branch inside the loop: becomes a vector compare + select
void cap_qty(std::int64_t* qty, std::size_t n, std::int64_t limit) {
    for (std::size_t i = 0; i < n; ++i) {
        if (qty[i] > limit) qty[i] = limit;
    }
}

// 2) Early exit: find the first tick that breaches a stop level
std::size_t first_breach(const double* px, std::size_t n, double stop) {
    for (std::size_t i = 0; i < n; ++i) {
        if (px[i] < stop) return i;
    }

    return n;
}

// 3) Scatter through an index: per-instrument position update
void apply_fills(std::int64_t* pos, const std::int32_t* instr, const std::int64_t* qty, std::size_t n) {
    for (std::size_t i = 0; i < n; ++i) pos[instr[i]] += qty[i];
}

// 4) Loop-carried dependency: an EWMA needs the previous output
void ewma(const double* x, double* out, std::size_t n, double a) {
    double s = x[0];

    for (std::size_t i = 0; i < n; ++i) {
        s = a * x[i] + (1 - a) * s;
        out[i] = s;
    }
}
```

```text
when_not.cpp:6:5: remark: vectorized loop (vectorization width: 2, interleaved count: 4) [-Rpass=loop-vectorize]
when_not.cpp:13:5: remark: loop not vectorized [-Rpass-missed=loop-vectorize]
when_not.cpp:22:5: remark: loop not vectorized [-Rpass-missed=loop-vectorize]
when_not.cpp:29:5: remark: loop not vectorized [-Rpass-missed=loop-vectorize]
```

| Vòng lặp | Vector hoá? | Vì sao |
|---|---|---|
| 1. Chặn khối lượng (`if` bên trong) | **Có** | Một `if` đơn giản trở thành **so sánh → mask → select**: tính cả hai kết quả ở mọi lane, giữ kết quả đúng cho từng lane |
| 2. Lần vượt ngưỡng đầu tiên (thoát sớm) | Không | Số lần lặp không biết trước; các lane sau điểm thoát không được tính |
| 3. Fill theo chỉ số mã | Không | Một phép **scatter** vào `pos[instr[i]]`: hai fill của cùng một mã trong một vector sẽ va chạm |
| 4. EWMA | Không | Mỗi đầu ra cần đầu ra trước: một **phụ thuộc giữa các vòng lặp**, giống tổng số thực tuần tự |

Xử lý từng trường hợp:

- **Rẽ nhánh**: giữ chúng đơn giản (min/max/select) thì sẽ vector hoá được; nếu cả hai nhánh đều nặng, bản vector làm *cả hai* nhánh cho mọi lane, nên có thể thua khi một nhánh hiếm mà tốn.
- **Thoát sớm**: xử lý từng khối, chẳng hạn 8 phần tử, bằng một phép so sánh vector, rồi kiểm tra xem có lane nào trúng không; các thư viện như `memchr` và simdjson làm theo cách này. Một số compiler mới hơn có thể vector hoá vòng lặp thoát sớm đơn giản — hãy xem remark của phiên bản bạn dùng.
- **Gather/scatter** (truy cập qua chỉ số): AVX2 có lệnh gather và AVX-512 có scatter, nhưng chúng chậm hơn nhiều so với nạp liền mạch. Tốt hơn: sắp xếp hoặc gom fill theo mã trước, hoặc vector hoá trên một mảng đặc.
- **Đệ quy** (EWMA, bộ lọc GARCH, PnL luỹ kế): vector hoá **theo các mã** thay vì theo thời gian — 5.000 EWMA cập nhật mỗi tick hoàn toàn song song được. Tổng tiền tố (prefix sum) có thể dùng thuật toán scan đặc biệt.
- **Vòng lặp bị giới hạn bởi bộ nhớ**: nếu dữ liệu đến từ RAM (bài 07), CPU vốn đã đang chờ bộ nhớ; SIMD làm phần tính toán nhanh hơn nhưng không làm bộ nhớ nhanh hơn.

---

## 9. SIMD bên trong NumPy, pandas và Polars

Trong Python, bạn có SIMD bằng cách gọi đúng hàm thư viện. NumPy biên dịch các vòng lặp bên trong cho nhiều tập lệnh và **chọn lúc chạy** (runtime dispatch) bản tốt nhất mà CPU hỗ trợ. Bạn có thể hỏi nó tìm được những gì:

```python
import timeit

import numpy as np
from numpy._core._multiarray_umath import __cpu_baseline__, __cpu_dispatch__, __cpu_features__

print("baseline :", __cpu_baseline__)
print("dispatch :", [f for f in __cpu_dispatch__ if __cpu_features__.get(f)])

rng = np.random.default_rng(42)
bid = 65000 + rng.integers(0, 100, 1_000_000) * 0.5
ask = bid + 0.5

t_np = min(timeit.repeat(lambda: (bid + ask) * 0.5, number=20, repeat=5)) / 20
bid_l, ask_l = bid.tolist(), ask.tolist()      # plain Python floats, converted once
t_py = min(timeit.repeat(lambda: [(b + a) * 0.5 for b, a in zip(bid_l, ask_l)], number=1, repeat=3))
print(f"numpy mid : {t_np * 1e3:.2f} ms for 1M quotes ({t_np / 1e6 * 1e9:.2f} ns/quote)")
print(f"python mid: {t_py * 1e3:.2f} ms for 1M quotes ({t_py / 1e6 * 1e9:.2f} ns/quote)")
```

```text
baseline : ['NEON', 'NEON_FP16', 'NEON_VFPV4', 'ASIMD']
dispatch : ['ASIMDHP']
numpy mid : 0.55 ms for 1M quotes (0.55 ns/quote)
python mid: 72.05 ms for 1M quotes (72.05 ns/quote)
```

(`numpy._core` là module nội bộ của NumPy 2.x — xem cho biết thì được, đừng xây dựng dựa trên nó. `np.show_runtime()` in cùng thông tin trong một báo cáo dài hơn.) Trên server x86 bạn sẽ thấy các mục như `AVX2` và `AVX512_SKX` thay vì NEON.

So các con số với C++: tính mid bằng NumPy tốn 0,55 ns/quote, vòng lặp SoA của C++ 0,16 ns/quote (mục 5), Python thuần 72 ns. NumPy nhanh hơn Python ~130 lần, nhưng chậm hơn ~3 lần so với một vòng lặp C++ gộp, vì `(bid + ask) * 0.5` chạy **hai** lượt qua bộ nhớ và cấp phát một mảng tạm 1 triệu phần tử ở giữa. Khi khoảng cách đó quan trọng:

- Dùng thao tác tại chỗ và tham số `out=`: `np.add(bid, ask, out=mid); mid *= 0.5`.
- **Numba** (bài 04) biên dịch một vòng lặp gộp mà LLVM có thể vector hoá như bản C++.
- **Polars** và **DuckDB** lập kế hoạch cho cả biểu thức và chạy từng cột theo lô với các kernel thân thiện với SIMD (bài 03).

---

## 10. Tính khả chuyển và các lưu ý khi chạy production

Code SIMD đặt ra một câu hỏi triển khai: **máy đích có những lệnh nào?**

- `-march=native` bảo compiler dùng mọi thứ mà máy *build* hỗ trợ. Nếu bạn build trên server có AVX-512 và triển khai lên máy không có, chương trình chết với lỗi **illegal instruction** (`SIGILL`) ngay lần đầu chạy tới đoạn code đó. Ở production, hãy đặt đích rõ ràng (`-march=x86-64-v3` = mức AVX2, `-march=x86-64-v4` = mức AVX-512) khớp với dàn máy của bạn.
- **Runtime dispatch**: build vài phiên bản của hàm nóng và chọn một lúc khởi động dựa trên kiểm tra tính năng CPU (đúng cách NumPy làm). GCC/clang có `__attribute__((target_clones("avx2","default")))` để tự động hoá việc này.
- **Cloud và colocation**: các họ instance AWS khác nhau (Intel, AMD, Graviton/ARM). Một Docker image build cho `x86-64-v4` sẽ không chạy trên loại instance cũ hơn; bản build ARM hoàn toàn không chạy trên x86.
- **Ảnh hưởng tới xung nhịp**: một số chip server Intel đời cũ hạ xung nhịp khi chạy code AVX-512 nặng, có thể làm chậm cả code *khác* trên cùng core. Hãy đo trên phần cứng thật của bạn trước khi mặc định rằng rộng hơn là nhanh hơn.
- **Khả năng tái lập**: các nhánh lệnh khác nhau có thể cho kết quả khác nhau ở vài bit cuối (thứ tự cộng khác, FMA so với nhân rồi cộng riêng). Với nghiên cứu thì thường ổn; với báo cáo pháp lý hoặc đối soát chính xác, hãy cố định bản build và tập lệnh, và so sánh với một dung sai.
- **Rust** có cùng bộ công cụ: tự vector hoá qua LLVM, intrinsics trong `std::arch`, và `#[target_feature]` (bài 06).

> **Góc phỏng vấn:** "Backtest của chúng tôi cho PnL hơi khác nhau trên hai máy với cùng code và dữ liệu. Vì sao?" Ứng viên tốt sẽ nhắc tới tính không kết hợp của phép cộng số thực: độ rộng SIMD khác, FMA, `-ffast-math` hoặc số thread khác đều đổi thứ tự cộng. Rồi: cố định thứ tự ở chỗ cần chính xác tuyệt đối, hoặc so sánh với dung sai.

---

## 11. Bài tập thực hành

### Bài 1 — Đếm lane và phần đuôi bằng tay

Bạn cộng 1003 số double bằng hàm NEON ở mục 7 (2 lane, 4 biến tích luỹ, 8 double mỗi vòng). Có bao nhiêu vòng lặp chính và bao nhiêu phần tử dư cho phần vô hướng? Với nhánh AVX2 (16 double mỗi vòng) thì sao?

**Đáp án:** NEON: 1003 / 8 = 125 vòng, xử lý 1000 giá trị, **dư 3**. AVX2: 1003 / 16 = 62 vòng, xử lý 992 giá trị, **dư 11** cho phần đuôi vô hướng. Mọi vòng lặp SIMD đều cần phần đuôi đó, nếu không nó sẽ âm thầm bỏ sót dữ liệu hoặc đọc vượt quá cuối mảng.

### Bài 2 — Có vector hoá được không?

Đoán trước, rồi giải thích:

```cpp
// (a)
for (std::size_t i = 0; i < n; ++i) ret[i] = px[i + 1] / px[i] - 1.0;
// (b)
for (std::size_t i = 1; i < n; ++i) cum[i] = cum[i - 1] + pnl[i];
// (c)
for (std::size_t i = 0; i < n; ++i) notional += px[i] * qty[i];   // int64 px and qty
```

**Đáp án:** (a) Có: mỗi `ret[i]` chỉ phụ thuộc vào đầu vào; các lần *đọc* chồng nhau trên `px` không sao (compiler có thể thêm kiểm tra chồng lấn giữa `ret` và `px`). (b) Không: PnL luỹ kế là phụ thuộc giữa các vòng lặp — `cum[i]` cần `cum[i - 1]`. (c) Có: nhân-cộng số nguyên là phép rút gọn mà compiler được tự do đổi thứ tự; với `double` nó sẽ vẫn là một chuỗi tuần tự trừ khi bạn cho phép đổi thứ tự.

### Bài 3 — Bỏ rẽ nhánh

Viết lại để nó chắc chắn vector hoá được và giải thích phần cứng sẽ làm gì:

```cpp
for (std::size_t i = 0; i < n; ++i) {
    if (qty[i] > limit) qty[i] = limit;
}
```

**Đáp án:** `for (…) qty[i] = std::min(qty[i], limit);`. Mục 8 cho thấy clang đã vector hoá được dạng `if`, nhưng `std::min` nói thẳng ý định. Trong phần cứng: nạp 2 (NEON) hoặc 4 (AVX2) khối lượng, so sánh từng lane với `limit` (hoặc dùng lệnh min dạng vector), rồi ghi kết quả — không rẽ nhánh, nên không có gì để đoán sai.

### Bài 4 — Câu đố tổng double

Một đồng nghiệp thay vòng lặp tổng `double` bằng bản 4 biến tích luỹ và tổng PnL của backtest đổi từ `1253.4100000000001` thành `1253.41`. Code mới có sai không?

**Đáp án:** Không. Phép cộng số thực không có tính kết hợp, nên thứ tự khác cho kết quả khác ở vài bit cuối; mục 4 cho thấy `[1e16, 1, -1e16, 1]` cộng theo thứ tự ra 1.0 nhưng với hai lane ra 2.0 (đáp án chính xác). Không thứ tự nào là "chân lý"; tổng theo cặp và tổng nhiều biến tích luỹ thường có sai số làm tròn *nhỏ hơn*. Hãy so sánh PnL với dung sai, và cố định thứ tự cộng một cách tường minh ở chỗ kết quả phải tái lập từng bit.

### Bài 5 — Quyết định bố cục

Feed handler của bạn lưu `std::vector<Quote>` (mỗi phần tử 32 byte: bid, ask, ts, khối lượng). Một tín hiệu mới cần `mid = 0.5 * (bid + ask)` cho 10 triệu quote mỗi lô. Dùng số đo ở mục 5 (AoS 0,52 ns/quote, SoA 0,16 ns/quote, dữ liệu trong L1), ước lượng thời gian mỗi lô cho từng bố cục và nói bạn sẽ thay đổi gì.

**Đáp án:** AoS: 10 triệu × 0,52 ns ≈ **5,2 ms**; SoA: 10 triệu × 0,16 ns ≈ **1,6 ms** — nếu dữ liệu nằm sẵn trong cache. Với 10 triệu quote (320 MB ở dạng AoS) dữ liệu đến từ RAM, nên cả hai đều chậm hơn và khoảng chênh của AoS còn lớn hơn, vì AoS kéo 32 byte mỗi quote qua bộ nhớ so với 16 byte cho hai cột của SoA (bài 07). Thay đổi: giữ các cột `bid[]`, `ask[]` (hoặc chuyển đổi mỗi lô một lần), rồi chạy vòng lặp gộp.

### Bài 6 — Phỏng vấn: sập sau khi triển khai

"Service định giá được build lại với `-O3 -march=native` trên một build server mới và giờ sập với lỗi `Illegal instruction` trên hai trong năm máy production. Chuyện gì đã xảy ra?"

**Đáp án:** `-march=native` cho phép compiler dùng mọi tập lệnh của build server (có lẽ là AVX-512). Các máy có CPU thiếu những lệnh đó sẽ phát `SIGILL` ngay lần đầu chạy tới code đã vector hoá. Cách sửa: build cho một mức nền tường minh mà mọi máy đều hỗ trợ (ví dụ `-march=x86-64-v3`), hoặc dùng runtime dispatch (`target_clones`, hoặc bản build riêng cho từng loại máy), và thêm một bước kiểm tra lúc khởi động để ghi log tính năng CPU.

### Bài 7 — Thiết kế: EWMA cho 5.000 mã

Mỗi lô tick bạn cập nhật EWMA của giá mid cho 5.000 mã: `s[k] = a * mid[k] + (1 - a) * s[k]`. Mục 8 nói EWMA không vector hoá được. Làm sao cho nhanh?

**Đáp án:** Phép đệ quy chạy theo **thời gian** của từng mã, nhưng 5.000 mã thì độc lập với nhau. Lưu `s[]` và `mid[]` thành mảng theo các mã (SoA) và lặp theo `k`: `for k in 0..5000: s[k] = a * mid[k] + (1 - a) * s[k];`. Vòng lặp đó không có phụ thuộc giữa các vòng, nên vector hoá được (2 lane trên NEON, 4 với AVX2, 8 với AVX-512) và 2 × 5.000 × 8 B = 80 KB trạng thái nằm gọn trong L1/L2. Hãy vector hoá theo lát cắt ngang, không theo chuỗi thời gian.

---

## 12. Tóm tắt

- **SIMD** = một lệnh trên nhiều **lane**: 2 double mỗi thanh ghi 128-bit (SSE, NEON), 4 với AVX2, 8 với AVX-512.
- Compiler **tự vector hoá** vòng lặp đơn giản; kiểm tra bằng `-Rpass=loop-vectorize` (clang) hoặc xem assembly.
- **Phép rút gọn số thực** mặc định vẫn tuần tự vì thứ tự cộng làm đổi kết quả; dùng nhiều biến tích luỹ, SIMD viết tay, hoặc (thận trọng) `-ffast-math`. Trong thử nghiệm của ta: 1,22 → 0,31 → 0,15 ns mỗi phần tử.
- Giúp compiler: dữ liệu liền mạch cùng kiểu, vòng lặp đếm đơn giản, không nghi ngờ aliasing (`__restrict`), không gọi hàm mờ.
- Bố cục **SoA** là thứ SIMD cần; AoS chậm hơn ~3 lần khi tính giá mid.
- **Intrinsics** (`_mm256_add_pd`, `vaddq_f64`) cho toàn quyền kiểm soát với cái giá bảo trì: vòng lặp chính, gộp lane, phần đuôi vô hướng.
- SIMD gặp khó với **thoát sớm, scatter/gather và đệ quy**; hãy vector hoá theo các mã thay vì theo thời gian.
- NumPy chọn SIMD lúc chạy, nhưng mảng tạm tốn thêm lượt qua bộ nhớ; vòng lặp gộp (Numba, C++, Polars) đi xa hơn.
- Production: chọn mức nền `-march` tường minh hoặc dùng runtime dispatch; chấp nhận khác biệt ở bit cuối giữa các nhánh lệnh.

### Thuật ngữ chính

| Thuật ngữ | Nghĩa đơn giản |
|---|---|
| SIMD | Một lệnh xử lý nhiều giá trị cùng lúc |
| Lane | Một ô của thanh ghi SIMD (ví dụ một `double` trong bốn) |
| SSE / AVX2 / AVX-512 | Các họ SIMD của x86: 128 / 256 / 512-bit |
| NEON / SVE | SIMD của ARM: cố định 128-bit / độ rộng do phần cứng chọn |
| Auto-vectorisation | Compiler biến vòng lặp vô hướng thành code SIMD |
| Reduction (rút gọn) | Gộp cả mảng thành một giá trị (tổng, max) |
| Aliasing / `__restrict` | Con trỏ có thể chồng nhau / lời hứa rằng chúng không chồng |
| Intrinsic | Hàm C ánh xạ thẳng vào một lệnh SIMD |
| Mask / select | Giá trị đúng/sai cho từng lane để chọn kết quả mà không rẽ nhánh |
| Gather / scatter | Nạp/ghi vector thông qua một mảng chỉ số |
| FMA | Nhân-cộng gộp: `a * b + c` với một lần làm tròn |
| Runtime dispatch | Chọn nhánh code đã biên dịch tốt nhất cho CPU lúc khởi động |

### Đọc thêm

- Intel Intrinsics Guide (trực tuyến) và Arm NEON Intrinsics Reference — danh sách tra cứu mọi intrinsic.
- Agner Fog, *Optimizing software in C++* (agner.org/optimize) — chương về vector hoá.
- Compiler Explorer của Matt Godbolt (godbolt.org) — xem vòng lặp của bạn biên dịch ra gì.

Bài tiếp theo: **đồng thời và lập trình lock-free** — dùng nhiều core cùng lúc, và ring buffer SPSC nối chúng với nhau.
