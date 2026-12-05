# Numba, Cython và profiling: làm Python nhanh đúng chỗ cần nhanh

## 1. Vì sao quan trọng: bài backtest không thể vector hoá

Researcher muốn một **trailing stop**: vào lệnh mua khi có tín hiệu, theo dõi giá cao nhất kể từ lúc vào, thoát khi giá giảm 1% dưới đỉnh đó. Với một năm dữ liệu theo giây (khoảng 31 triệu dòng) và 200 mức stop, vòng lặp Python thuần chạy hàng giờ. NumPy (topic 2) bế tắc: ở bước *i* có đang giữ vị thế hay không phụ thuộc vào đỉnh kể từ **lần vào lệnh của chính bạn**, mà lần vào đó lại phụ thuộc vào **lần thoát gần nhất**. Mỗi bước phụ thuộc vào trạng thái bước trước để lại: **phụ thuộc đường đi** (path dependence), thứ mà phép toán trên cả mảng không diễn đạt gọn được.

Bộ đồ nghề cho lúc đó: **profile trước**; biên dịch chính vòng lặp đó bằng **Numba** (thường nhanh hơn 100 lần trở lên) hoặc **Cython**; biết khi nào rời Python sang **C++ hoặc Rust**, và **GIL** giới hạn thread ra sao.

Mọi số đo thời gian là một lần chạy trên laptop (Apple M1 Pro, 8 nhân) với Python 3.9, NumPy 2.0 và Numba 0.60; máy bạn sẽ ra số khác, nhưng tỉ lệ thường ít đổi hơn.

---

## 2. Profile trước: cProfile và timeit

Lập trình viên đoán chỗ chậm rất tệ. **`timeit`** trả lời "riêng việc này mất bao lâu?" (lấy giá trị nhỏ nhất của nhiều lần lặp, topic 2); **`cProfile`** trả lời "thời gian của cả pipeline đi đâu?" bằng cách ghi lại mọi lời gọi hàm.

Pipeline của chúng ta tạo giá và tín hiệu vào lệnh, chạy trailing stop rồi tính PnL. Chiến lược nằm trong `strategy.py`:

```python
import numpy as np


def trailing_stop_positions(price, entry_signal, trail):
    """1 while long, 0 while flat. Exit when price falls `trail` below the peak since entry."""
    n = len(price)
    pos = np.zeros(n, dtype=np.int8)
    in_pos = False
    peak = 0.0

    for i in range(n):
        if in_pos:
            peak = max(peak, price[i])

            if price[i] <= peak * (1.0 - trail):
                in_pos = False
        elif entry_signal[i]:
            in_pos = True
            peak = price[i]

        pos[i] = 1 if in_pos else 0

    return pos
```

Giờ profile cả pipeline với một triệu giá:

```python
import cProfile
import io
import pstats
import numpy as np
from strategy import trailing_stop_positions


def make_data(n):
    rng = np.random.default_rng(42)
    price = 100 * np.exp(np.cumsum(rng.normal(0, 0.001, n)))
    fast = np.convolve(price, np.ones(20) / 20, mode="same")
    entry = price > fast

    return price, entry


def pnl(price, pos):
    ret = np.diff(price) / price[:-1]

    return float((pos[:-1] * ret).sum())


def pipeline(n=1_000_000):
    price, entry = make_data(n)
    pos = trailing_stop_positions(price, entry, trail=0.01)

    return pnl(price, pos)


prof = cProfile.Profile()
prof.enable()
pipeline()
prof.disable()

buf = io.StringIO()
pstats.Stats(prof, stream=buf).strip_dirs().sort_stats("cumulative").print_stats(4)
lines = [ln for ln in buf.getvalue().splitlines() if ln.strip()]
print("\n".join(lines))
```

```text
         959365 function calls (959190 primitive calls) in 0.494 seconds
   Ordered by: cumulative time
   List reduced from 249 to 4 due to restriction <4>
   ncalls  tottime  percall  cumtime  percall filename:lineno(function)
        1    0.000    0.000    0.494    0.494 b_profile.py:23(pipeline)
        1    0.342    0.342    0.447    0.447 strategy.py:4(trailing_stop_positions)
   954334    0.105    0.000    0.105    0.000 {built-in method builtins.max}
        1    0.011    0.011    0.044    0.044 b_profile.py:8(make_data)
```

Cách đọc:

- **`tottime`**: thời gian bên trong chính hàm đó. **`cumtime`**: tính cả mọi hàm nó gọi.
- Trailing stop chiếm 0.447 s trên 0.494 s (khoảng 90%). Phần tạo dữ liệu và PnL, vốn đã vector hoá, không đáng kể. Tối ưu vòng lặp, không gì khác.
- `builtins.max` được gọi 954,334 lần; mỗi lời gọi hàm Python tốn chi phí của trình thông dịch.
- cProfile tự thêm chi phí cho mỗi lời gọi, nên hãy tin **thứ hạng** hơn là con số tuyệt đối.

Từ dòng lệnh: `python -m cProfile -s cumtime my_backtest.py` (hoặc `-o prof.out` rồi xem bằng **snakeviz**).

> **Hiểu lầm thường gặp:** "Viết lại mọi thứ bằng C++ thì sẽ nhanh." Thường 90% thời gian nằm ở 1–2 hàm. Sửa những hàm đó, phần còn lại cứ để Python dễ đọc.

---

## 3. Profiler theo dòng và profiler lấy mẫu

cProfile chỉ dừng ở mức hàm. Bên trong một hàm lớn bạn cần chi tiết hơn:

- **line_profiler** (`pip install line_profiler`): gắn `@profile` cho hàm, chạy `kernprof -l -v script.py`, nhận về từng dòng với số lần chạy, thời gian và % của hàm. Chi phí cao, nhưng trả lời được "dòng nào chậm?".
- **py-spy**: profiler **lấy mẫu** (sampling), nhìn vào một tiến trình đang chạy từ bên ngoài nhiều lần mỗi giây, không cần sửa code, chi phí thấp: `py-spy top --pid 12345`, hoặc `py-spy record -o profile.svg -- python run.py` để có flame graph. Hợp với job đang chạy thật.
- **Đồng hồ thủ công**: `time.perf_counter()` quanh các bước của pipeline. Thô sơ, nhưng đằng nào cũng nên có trong log production.

> **Góc phỏng vấn:** "Job này chậm đi 3 lần sau một bản release. Bạn làm gì?" — Tái hiện trên dữ liệu cố định, profile bản cũ và bản mới, so phần đầu danh sách cumtime, rồi đào vào hàm thay đổi bằng line profiler. Đừng bắt đầu bằng phỏng đoán.

---

## 4. Vòng lặp phụ thuộc đường đi: trailing stop tính tay

Kiểm tra logic trên bảy mức giá với trail 5% trước khi tin vào bất kỳ cải thiện tốc độ nào:

| i | giá | tín hiệu vào | trạng thái sau bước |
|---|---|---|---|
| 0 | 100 | có | vào lệnh, đỉnh 100 |
| 1 | 104 | | đỉnh 104, stop 98.8, giữ |
| 2 | 110 | | đỉnh 110, stop 104.5, giữ |
| 3 | 107 | | 107 > 104.5, giữ |
| 4 | 104 | | 104 ≤ 104.5, **thoát** |
| 5 | 103 | có | vào lại, đỉnh 103 |
| 6 | 108 | | đỉnh 108, giữ |

Vị thế mong đợi: `1 1 1 1 0 1 1`. Code cho kết quả khớp:

```python
import numpy as np
from strategy import trailing_stop_positions

price = np.array([100.0, 104.0, 110.0, 107.0, 104.0, 103.0, 108.0])
entry = np.array([True, False, False, False, False, True, False])
print(trailing_stop_positions(price, entry, trail=0.05))
```

```text
[1 1 1 1 0 1 1]
```

Mức stop ở bước 4 phụ thuộc vào đỉnh kể từ lần vào ở bước 0, và lần vào lại ở bước 5 chỉ xảy ra vì có lần thoát ở bước 4. Bạn có thể dùng `np.maximum.accumulate` cho từng đoạn, nhưng điểm bắt đầu của mỗi đoạn lại phụ thuộc vào điểm kết thúc của đoạn trước. Cặp stop-loss/take-profit, giới hạn vị thế và replay order book đều có cùng dạng này. **Vòng lặp được biên dịch** là lời giải gọn gàng.

---

## 5. Numba @njit: biên dịch chính vòng lặp bạn đã viết

**Numba** là trình biên dịch just-in-time (JIT). Ở lần gọi đầu, nó suy ra kiểu của mọi biến từ kiểu của tham số và sinh mã máy qua **LLVM** (backend đứng sau clang). Các lần gọi sau với cùng kiểu chạy thẳng mã máy đó. `@njit` nghĩa là **chế độ nopython**: toàn bộ hàm phải biên dịch được mà không cần trình thông dịch, nếu không Numba báo lỗi thay vì lặng lẽ chạy code chậm.

```python
import time
import timeit
import numpy as np
from numba import njit
from strategy import trailing_stop_positions

trailing_stop_nb = njit(trailing_stop_positions)   # same source, compiled

rng = np.random.default_rng(42)
n = 1_000_000
price = 100 * np.exp(np.cumsum(rng.normal(0, 0.001, n)))
entry = price > np.convolve(price, np.ones(20) / 20, mode="same")

t0 = time.perf_counter()
pos_nb = trailing_stop_nb(price, entry, 0.01)       # first call: compile + run
t_first = time.perf_counter() - t0

t_py = min(timeit.repeat(lambda: trailing_stop_positions(price, entry, 0.01), number=1, repeat=3))
t_nb = min(timeit.repeat(lambda: trailing_stop_nb(price, entry, 0.01), number=1, repeat=5))
pos_py = trailing_stop_positions(price, entry, 0.01)

print("same result:", np.array_equal(pos_py, pos_nb))
print(f"python loop      : {t_py * 1e3:8.1f} ms")
print(f"numba first call : {t_first * 1e3:8.1f} ms  (includes compilation)")
print(f"numba warm call  : {t_nb * 1e3:8.1f} ms")
print(f"speed-up (warm)  : {t_py / t_nb:8.0f}x")
print("signatures:", trailing_stop_nb.signatures)
```

```text
same result: True
python loop      :    396.1 ms
numba first call :    538.8 ms  (includes compilation)
numba warm call  :      2.0 ms
speed-up (warm)  :      202x
signatures: [(Array(float64, 1, 'C', False, aligned=True), Array(bool, 1, 'C', False, aligned=True), float64)]
```

- Cùng một code, **nhanh hơn ~200 lần** sau khi biên dịch: khoảng 2 ns mỗi bước.
- **Lần gọi đầu tốn khoảng nửa giây** để biên dịch; `cache=True` lưu mã máy xuống đĩa để những lần chạy chương trình sau bỏ qua bước này.
- Numba đã biên dịch một **signature** (mảng float64, mảng bool, float64); kiểu tham số khác sẽ kích hoạt một lần biên dịch nữa.

Numba xử lý được vòng lặp, toán vô hướng, mảng NumPy và phần lớn hàm NumPy, tuple, typed list/dict và `@jitclass`. Nó không xử lý object pandas, object Python tuỳ ý hay phần lớn thư viện chuẩn.

> **Tự thử:** Gọi `trailing_stop_nb(price.astype(np.float32), entry, 0.01)` rồi in lại `trailing_stop_nb.signatures`: xuất hiện signature thứ hai, và lời gọi đó đã trả giá cho lần biên dịch thứ hai.

---

## 6. Những cạm bẫy Numba bạn sẽ gặp

```python
import numpy as np
import pandas as pd
from numba import njit
from numba.core.errors import TypingError


@njit(cache=True)
def total(x):
    s = 0.0

    for v in x:
        s += v

    return s


prices = pd.Series([100.0, 101.0, 102.0])

try:
    total(prices)
except TypingError as e:
    print("Series ->", type(e).__name__ + ":", str(e).splitlines()[0][:60])

print("to_numpy ->", total(prices.to_numpy()))

try:
    total(np.array(["BTC", 1.0], dtype=object))
except TypingError as e:
    print("object array ->", type(e).__name__)

total(np.array([1, 2, 3]))                         # int64 array: second compile
print("compiled versions:", len(total.signatures))
```

```text
Series -> TypingError: Failed in nopython mode pipeline (step: nopython frontend)
to_numpy -> 303.0
object array -> TypingError
compiled versions: 2
```

1. **pandas không vào được.** Series bị gán kiểu `pyobject` và bị từ chối. Truyền `series.to_numpy()` (thời gian dạng nano giây `int64`); để pandas bên ngoài kernel.
2. **Mảng object cũng hỏng**: đổi mã chứng khoán thành mã số nguyên (như `category` ở topic 3).
3. **Mỗi signature kiểu mới lại biên dịch thêm lần nữa** (`total` giờ có hai). Chuẩn hoá dtype ngay tại ranh giới.
4. **`fastmath=True`** cho LLVM sắp xếp lại phép toán số thực (để dùng SIMD, topic 8): nhanh hơn, nhưng các chữ số cuối có thể đổi và kiểm tra NaN có thể biến mất. Tránh dùng ở nơi kết quả phải khớp chính xác với bản tham chiếu.
5. **Debug bằng Python**: `NUMBA_DISABLE_JIT=1` chạy các hàm như Python thường để dùng debugger.

> **Hiểu lầm thường gặp:** "Numba tăng tốc mọi code Python." Nó tăng tốc vòng lặp số trên mảng. Bọc code nặng pandas hay dict chứa object bằng `@njit` chỉ đơn giản là không biên dịch được. (Trước Numba 0.59, `@jit` trơn có thể lặng lẽ lùi về "object mode" chậm; từ 0.59 nó biên dịch ở chế độ nopython như `@njit`.)

---

## 7. Phương sai trượt ổn định bằng Numba (Welford)

Topic 2 cho thấy công thức cumsum cho phương sai trượt mất gần hết độ chính xác trên giá kiểu BTC (catastrophic cancellation — triệt tiêu thảm khốc). Cách sửa ổn định là cập nhật **online**, theo dõi trực tiếp **trung bình** của cửa sổ và **M2** (tổng bình phương độ lệch so với trung bình) — phương pháp Welford, mở rộng cho cửa sổ trượt:

- Cửa sổ đang đầy dần, thêm `x`: `d = x − mean`, `mean += d / n`, `M2 += d × (x − mean_mới)`.
- Cửa sổ đã đầy, thay `old` bằng `new`: `mean_mới = mean + (new − old) / k`, `M2 += (new − old) × (new − mean_mới + old − mean_cũ)`.
- Phương sai mẫu = `M2 / (k − 1)`.

Mỗi bước cập nhật trạng thái, nên đây là một kernel Numba tự nhiên:

```python
import numpy as np
from numba import njit
from numpy.lib.stride_tricks import sliding_window_view


@njit(cache=True)
def rolling_std_welford(x, k):
    n = len(x)
    out = np.full(n, np.nan)
    mean = 0.0
    m2 = 0.0                                   # sum of squared deviations

    for i in range(n):
        if i < k:                              # window still filling: add x[i]
            d = x[i] - mean
            mean += d / (i + 1)
            m2 += d * (x[i] - mean)
        else:                                  # full window: swap x[i-k] for x[i]
            old, new = x[i - k], x[i]
            old_mean = mean
            mean += (new - old) / k
            m2 += (new - old) * (new - mean + old - old_mean)

        if i >= k - 1:
            out[i] = np.sqrt(max(m2, 0.0) / (k - 1))

    return out


def rolling_std_cumsum(x, k):                  # topic 2's fast but fragile version
    c1 = np.cumsum(np.insert(x, 0, 0.0))
    c2 = np.cumsum(np.insert(x * x, 0, 0.0))
    s1 = c1[k:] - c1[:-k]
    s2 = c2[k:] - c2[:-k]

    return np.sqrt(np.maximum((s2 - s1 * s1 / k) / (k - 1), 0.0))


print(rolling_std_welford(np.array([1.0, 2.0, 3.0, 4.0, 10.0]), 3))

rng = np.random.default_rng(42)
n, k = 1_000_000, 20
btc = 60_000 + np.cumsum(rng.normal(0, 0.5, n))
exact = sliding_window_view(btc, k).std(axis=1, ddof=1)
welford = rolling_std_welford(btc, k)[k - 1:]
print(f"max error, cumsum : {np.abs(rolling_std_cumsum(btc, k) - exact).max():.3e}")
print(f"max error, welford: {np.abs(welford - exact).max():.3e}")
```

```text
[      nan       nan 1.        1.        3.7859389]
max error, cumsum : 4.855e-01
max error, welford: 5.339e-06
```

Kiểm tra trường hợp nhỏ bằng tay: cửa sổ `[3, 4, 10]` có trung bình 17/3 ≈ 5.667, bình phương độ lệch 7.111 + 2.778 + 18.778 = 28.667, phương sai 14.333, độ lệch chuẩn **3.786**. Trên một triệu điểm, cumsum sai tới 0.49, Welford chỉ 5e-6: một lượt, O(1) mỗi tick, đúng cách bạn tính volatility **trực tiếp** trên luồng dữ liệu. Sai số nhỏ vẫn tích luỹ trên luồng rất dài, nên code production thỉnh thoảng tính lại từ đầu (ví dụ mỗi phiên).

---

## 8. parallel=True và prange

Quét tham số là bài toán **song song hiển nhiên** (embarrassingly parallel): 64 mức stop là 64 backtest độc lập. Với `@njit(parallel=True)`, vòng lặp viết bằng **`prange`** được chia ra nhiều thread:

```python
import timeit
import numpy as np
from numba import njit, prange, set_num_threads


@njit(cache=True)
def stop_pnl(price, entry, trail):
    in_pos = False
    peak = 0.0
    pnl = 0.0

    for i in range(1, len(price)):
        if in_pos:
            pnl += price[i] / price[i - 1] - 1.0
            peak = max(peak, price[i])

            if price[i] <= peak * (1.0 - trail):
                in_pos = False
        elif entry[i]:
            in_pos = True
            peak = price[i]

    return pnl


@njit(parallel=True, cache=True)
def sweep_parallel(price, entry, trails):
    out = np.empty(len(trails))

    for j in prange(len(trails)):              # iterations split across threads
        out[j] = stop_pnl(price, entry, trails[j])

    return out


rng = np.random.default_rng(42)
price = 100 * np.exp(np.cumsum(rng.normal(0, 0.001, 1_000_000)))
entry = price > np.convolve(price, np.ones(20) / 20, mode="same")
trails = np.linspace(0.002, 0.05, 64)

set_num_threads(1)
a = sweep_parallel(price, entry, trails)       # first call compiles
t_1 = min(timeit.repeat(lambda: sweep_parallel(price, entry, trails), number=1, repeat=5))
set_num_threads(8)
b = sweep_parallel(price, entry, trails)
t_8 = min(timeit.repeat(lambda: sweep_parallel(price, entry, trails), number=1, repeat=5))
print("same result:", np.array_equal(a, b))
print(f"1 thread : {t_1 * 1e3:6.1f} ms for {len(trails)} backtests")
print(f"8 threads: {t_8 * 1e3:6.1f} ms  ({t_1 / t_8:.1f}x)")
```

```text
same result: True
1 thread :  125.8 ms for 64 backtests
8 threads:   20.2 ms  (6.2x)
```

Nhanh 6.2 lần trên 8 nhân chỉ nhờ một từ khoá (`set_num_threads` giới hạn số thread, ví dụ khi nhiều tiến trình dùng chung máy). Quy tắc:

- **Song song hoá vòng ngoài, độc lập** (tham số, mã, ngày), không bao giờ song song vòng trong phụ thuộc đường đi: bước *i* của một backtest cần bước *i − 1*.
- Mỗi vòng lặp phải ghi vào ô output **của riêng nó**. Ghi chung là **data race** (tranh chấp dữ liệu):

```python
import numpy as np
from numba import njit, prange


@njit(parallel=True)
def count_up_moves_racy(ret, counts):
    for i in prange(len(ret)):
        if ret[i] > 0:
            counts[0] += 1                     # many threads write one slot: data race


@njit(parallel=True)
def count_up_moves(ret):
    total = 0

    for i in prange(len(ret)):
        if ret[i] > 0:
            total += 1                         # scalar reduction: Numba makes it safe

    return total


ret = np.random.default_rng(42).normal(0, 1, 10_000_000)
counts = np.zeros(1, dtype=np.int64)
count_up_moves_racy(ret, counts)
print("exact  :", int((ret > 0).sum()))
print("racy   :", int(counts[0]))
print("reduce :", count_up_moves(ret))
```

```text
exact  : 5000542
racy   : 962973
reduce : 5000542
```

Bản racy mất khoảng 80% số đếm, mỗi lần chạy sai một kiểu: các thread đọc `counts[0]`, cộng một rồi ghi đè lên cập nhật của nhau. **Phép rút gọn vô hướng** (scalar reduction) như `total += 1` trong `prange` được Numba nhận ra và gộp an toàn; mảng dùng chung thì không.

---

## 9. Cython cơ bản

**Cython** là một tập mở rộng của Python, biên dịch sang C. Bạn thêm kiểu C (`cdef`) và nó sinh ra một module mở rộng C. Cùng trailing stop, viết trong file `.pyx`:

```python
# cython: boundscheck=False, wraparound=False
import numpy as np


def trailing_stop_cy(const double[:] price, const unsigned char[:] entry, double trail):
    cdef Py_ssize_t i, n = price.shape[0]
    cdef double peak = 0.0
    cdef bint in_pos = False
    pos_arr = np.zeros(n, dtype=np.int8)
    cdef signed char[:] pos = pos_arr

    for i in range(n):
        if in_pos:
            if price[i] > peak:
                peak = price[i]

            if price[i] <= peak * (1.0 - trail):
                in_pos = False
        elif entry[i]:
            in_pos = True
            peak = price[i]

        pos[i] = 1 if in_pos else 0

    return pos_arr
```

- `cdef double peak` và `cdef Py_ssize_t i` là biến C: không có object Python nào trong vòng lặp.
- `const double[:] price` là **typed memoryview**: truy cập trực tiếp buffer của NumPy. Bool của NumPy không khớp kiểu memoryview nào, nên bên gọi truyền `entry.view(np.uint8)` (cùng các byte, không copy).
- `boundscheck=False, wraparound=False` bỏ kiểm tra chỉ số. Nhanh hơn, nhưng chỉ số vượt biên giờ là hỏng bộ nhớ chứ không còn là `IndexError`. Chỉ tắt sau khi đã test.

Biên dịch trước bằng một `setup.py` ba dòng gọi `cythonize("stop_cy.pyx", annotate=True)` và `python setup.py build_ext --inplace`, rồi import `trailing_stop_cy` như mọi module. Đo bằng `timeit` so với bản Numba trên cùng một triệu giá:

```text
same result: True
cython: 2.0 ms | numba: 2.0 ms
```

Cùng tốc độ: cả hai đều thành vòng lặp native. `annotate=True` xuất báo cáo HTML tô sáng từng dòng còn đụng tới trình thông dịch Python; hãy nhắm tới một vòng lặp trong sạch sẽ.

Numba và Cython trong thực tế:

| | Numba | Cython |
|---|---|---|
| Build | không cần (JIT, tốn ở lần gọi đầu) | biên dịch trước, mỗi nền tảng một binary |
| Ngôn ngữ | tập con Python + NumPy | Python + kiểu C, gọi được C/C++ |
| Phù hợp nhất cho | kernel nghiên cứu | thư viện, bọc C/C++ |

Các đội quant thường mặc định dùng Numba cho nghiên cứu; pandas, scikit-learn và SciPy dùng Cython bên trong.

---

## 10. Khi nào chuyển sang C++ (hoặc Rust)

Numba và Cython làm một **kernel** nhanh lên. Một số code cần nhiều hơn một kernel:

- **Đường live nhạy độ trễ**: bộ xử lý market data hay order gateway phải phản hồi trong vài micro giây với độ trễ **dự đoán được**; trình thông dịch, garbage collector và GIL thêm những khoảng dừng bạn không kiểm soát được. Những hệ thống này được viết bằng C++ (topic 5) hoặc Rust (topic 6) ngay từ đầu.
- **Cấu trúc dữ liệu phức tạp trong vòng nóng**: order book với các mức giá, hàng đợi và hash map (topic 24). Numba hỗ trợ cấu trúc tự định nghĩa hạn chế; C++ cho toàn quyền kiểm soát bố cục bộ nhớ (topic 7).
- **Dùng chung code giữa backtest và live**: viết phần lõi (book, mô phỏng khớp lệnh, tín hiệu) một lần bằng C++ và đưa sang Python bằng **pybind11** (hoặc **nanobind**); với Rust là **PyO3**. Nghiên cứu và production chạy cùng một code, tránh lỗi "backtest và live ra kết quả khác nhau".

Bậc thang: **NumPy/Polars vector hoá → Numba → Cython hoặc extension C++ → dịch vụ C++/Rust hoàn chỉnh**. Chỉ leo tới đâu profile bảo; mỗi bậc đều tốn thêm độ phức tạp build.

> **Góc phỏng vấn:** "Dùng Python hay C++ cho việc này?" là câu hỏi bẫy. Câu trả lời tốt chia theo đường đi: nghiên cứu và điều phối bằng Python, kernel nóng được biên dịch (Numba/extension C++), đường live nhạy độ trễ viết native — với cùng logic lõi được test ở cả hai phía.

---

## 11. GIL, thread và process

**Global Interpreter Lock (GIL)** của CPython chỉ cho một thread chạy bytecode Python tại một thời điểm. Thread vẫn có ích cho **I/O** (chờ mạng thì nhả GIL), nhưng không giúp gì cho việc tính toán bằng Python thuần. Code chạy ngoài trình thông dịch (các phép toán lớn của NumPy, Numba với **`nogil=True`**, khối `with nogil:` của Cython) có thể nhả GIL và chạy song song trên nhiều thread.

Bốn backtest độc lập bằng Python thuần, rồi 200 backtest bằng Numba:

```python
import time
import numpy as np
from concurrent.futures import ProcessPoolExecutor, ThreadPoolExecutor
from numba import njit
from strategy import trailing_stop_positions

trail_nb = njit(nogil=True, cache=True)(trailing_stop_positions)


def make(seed):
    p = 100 * np.exp(np.cumsum(np.random.default_rng(seed).normal(0, 0.001, 500_000)))

    return p, p > np.convolve(p, np.ones(20) / 20, mode="same")


def run_py(seed):
    return trailing_stop_positions(*make(seed), 0.01).sum()


def timed(label, fn):
    t0 = time.perf_counter()
    fn()
    print(f"{label:<28}{time.perf_counter() - t0:6.2f} s")


if __name__ == "__main__":
    seeds = [42, 43, 44, 45]
    timed("python, 1 thread", lambda: [run_py(s) for s in seeds])

    with ThreadPoolExecutor(4) as ex:
        timed("python, 4 threads", lambda: list(ex.map(run_py, seeds)))

    with ProcessPoolExecutor(4) as ex:
        list(ex.map(run_py, seeds))            # start the workers first
        timed("python, 4 processes", lambda: list(ex.map(run_py, seeds)))

    data = [make(s) for s in seeds * 50]       # 200 series for the fast version
    trail_nb(*data[0], 0.01)                   # compile before timing
    timed("numba nogil, 1 thread x200", lambda: [trail_nb(p, e, 0.01) for p, e in data])

    with ThreadPoolExecutor(4) as ex:
        timed("numba nogil, 4 threads x200", lambda: list(ex.map(lambda d: trail_nb(*d, 0.01), data)))
```

```text
python, 1 thread              0.81 s
python, 4 threads             0.76 s
python, 4 processes           0.21 s
numba nogil, 1 thread x200    0.29 s
numba nogil, 4 threads x200   0.06 s
```

- **4 thread, Python thuần: không nhanh hơn** (0.81 → 0.76 s). GIL bắt các vòng lặp chạy lần lượt.
- **4 process: nhanh 3.9 lần.** Mỗi process có trình thông dịch và GIL riêng. Cái giá: khởi động process và **pickle** dữ liệu qua lại, nên hãy gửi seed hoặc đường dẫn file, đừng gửi hàng gigabyte.
- **Numba với `nogil=True` trên 4 thread: khoảng 5 lần** (0.29 → 0.06 s), không copy gì: hàm đã biên dịch nhả GIL trong lúc chạy.

Python 3.13 thêm một bản build **free-threaded** (không GIL) dạng thử nghiệm; từ **Python 3.14** (tháng 10/2025, PEP 779) nó được hỗ trợ chính thức nhưng vẫn là bản build tuỳ chọn, tách riêng, và các extension C còn đang theo kịp: kiểm tra mọi thư viện phụ thuộc trước khi dựa vào nó.

> **Hiểu lầm thường gặp:** "Python không dùng được nhiều nhân." Thread Python thuần thì không, với việc tính toán; nhưng process thì được, và thread chạy code NumPy, Numba `nogil` hay Cython `nogil` cũng được.

---

## 12. Bài tập thực hành

### Bài 1 — Đọc một profile

Trong báo cáo cProfile, `load_data` có `tottime` 0.1 s và `cumtime` 6.0 s; `parse_row` (được `load_data` gọi) có `ncalls` 2,000,000 và `tottime` 5.5 s. Nên tối ưu ở đâu?

**Đáp án:** Ở `parse_row`: bản thân `load_data` rẻ (tottime 0.1 s); cumtime của nó là 2 triệu lời gọi `parse_row`. Tốt hơn nữa, đừng gọi Python cho từng dòng: dùng trình đọc vector hoá (`pd.read_csv`, Polars, Parquet ở topic 3).

### Bài 2 — Trailing stop tính tay

Giá `50, 52, 55, 53, 52, 54`, tín hiệu vào lệnh chỉ ở bước 0, trail 5%. Cho biết vị thế.

**Đáp án:** `1 1 1 1 0 0`. Đỉnh 55 ở bước 2 đặt stop ở 52.25; 53 giữ, 52 thoát; bước 5 không có tín hiệu vào, nên vẫn đứng ngoài.

### Bài 3 — EWMA bằng Numba

Trung bình động hàm mũ (EWMA) là `out[i] = α·x[i] + (1 − α)·out[i−1]`. Viết nó bằng `@njit`, tính cho `[10, 12, 11, 13]` với α = 0.5 và đối chiếu với pandas. Sau đó viết max drawdown thành một vòng lặp Numba một lượt.

**Đáp án:** Cả hai đều là vòng lặp mang trạng thái (pandas cũng tính EWMA bằng một vòng lặp đã biên dịch):

```python
import numpy as np
import pandas as pd
from numba import njit


@njit(cache=True)
def ewma(x, alpha):
    out = np.empty_like(x)
    out[0] = x[0]

    for i in range(1, len(x)):
        out[i] = alpha * x[i] + (1.0 - alpha) * out[i - 1]

    return out


@njit(cache=True)
def max_drawdown(equity):
    peak = equity[0]
    worst = 0.0

    for v in equity:
        peak = max(peak, v)
        worst = min(worst, v / peak - 1.0)

    return worst


x = np.array([10.0, 12.0, 11.0, 13.0])
print("ewma:", ewma(x, 0.5))
print("pandas agrees:", np.allclose(ewma(x, 0.5), pd.Series(x).ewm(alpha=0.5, adjust=False).mean()))
eq = np.array([100.0, 120.0, 90.0, 130.0, 104.0])
print("max drawdown:", max_drawdown(eq))
print("numpy check :", (eq / np.maximum.accumulate(eq) - 1).min())
```

```text
ewma: [10. 11. 11. 12.]
pandas agrees: True
max drawdown: -0.25
numpy check : -0.25
```

Tính tay: 10, rồi 0.5·12 + 0.5·10 = 11, rồi 0.5·11 + 0.5·11 = 11, rồi 0.5·13 + 0.5·11 = 12. `adjust=False` là dạng đệ quy. Drawdown: đỉnh 120 → 90 là −25%, sâu nhất, khớp với bản kiểm tra vector hoá.

### Bài 4 — Vì sao lần gọi đầu chậm?

Một đồng nghiệp đo hàm Numba đúng một lần và báo nó "chậm hơn Python". Chuyện gì đã xảy ra và nên đo thế nào?

**Đáp án:** Lần gọi đầu bao gồm cả biên dịch JIT (khoảng 0.5 s ở mục 5). Gọi khởi động một lần, rồi đo các lần gọi lặp lại bằng `timeit`; `cache=True` tránh biên dịch lại mỗi lần chạy chương trình, và dtype nhất quán tránh sinh thêm signature.

### Bài 5 — Tìm race

```python
@njit(parallel=True)
def pnl_by_symbol(sym_id, pnl, out):
    for i in prange(len(pnl)):
        out[sym_id[i]] += pnl[i]
```

Sai ở đâu và sửa thế nào?

**Đáp án:** Các vòng lặp trên những thread khác nhau cùng cộng vào một `out[s]`: data race làm mất cập nhật ngẫu nhiên. Song song theo **mã** thay vào đó (mỗi vòng lặp sở hữu một `out[s]`), cho mỗi thread một mảng riêng rồi cộng lại ở cuối, hoặc đơn giản chạy tuần tự — một lượt đã đủ nhanh.

### Bài 6 — Thread hay process?

Bạn phải chạy 32 mô phỏng Python thuần độc lập, mỗi cái 30 s, trên máy 8 nhân. Thread hay process? Điều gì thay đổi nếu hàm bên trong là kernel Numba với `nogil=True`?

**Đáp án:** Process (`ProcessPoolExecutor`), nhanh khoảng 8 lần; thread gần như không được gì vì GIL. Gửi seed hoặc đường dẫn, đừng gửi dữ liệu lớn. Với kernel Numba `nogil`, thread cũng chạy được và khỏi phải pickle.

### Bài 7 — Chọn công cụ

Với mỗi trường hợp, chọn NumPy vector hoá, Numba hay C++: (a) lợi suất ngày cho 3,000 cổ phiếu; (b) bộ mô phỏng khớp lệnh theo vị trí hàng đợi, replay 2 tỉ sự kiện order book trong nghiên cứu; (c) một exchange gateway phải phản ứng trong vòng 10 micro giây.

**Đáp án:** (a) NumPy/pandas vector hoá: phép toán mảng đơn giản. (b) Numba hoặc extension C++: phụ thuộc đường đi và dữ liệu khổng lồ, nhưng là nghiên cứu. (c) C++ hoặc Rust: độ trễ micro giây dự đoán được loại trình thông dịch khỏi đường đó.

---

## 13. Tóm tắt

- **Profile trước khi tối ưu**: `timeit` cho một câu lệnh, `cProfile` cho pipeline (tottime và cumtime), `line_profiler` cho từng dòng, `py-spy` cho tiến trình đang chạy.
- **Logic phụ thuộc đường đi** (trailing stop, khớp lệnh, order book) không vector hoá gọn; hãy viết vòng lặp và **biên dịch nó**.
- **Numba `@njit`**: chế độ nopython, nhận mảng NumPy, nhanh hơn vòng lặp Python ~200 lần ở đây; lần gọi đầu biên dịch (`cache=True`), mỗi signature kiểu biên dịch riêng; không đưa pandas vào trong.
- **Cập nhật online kiểu Welford** cho phương sai trượt ổn định trong một lượt: sai số 5e-6 so với 0.49 của cumsum.
- **`parallel=True` + `prange`** trên phần việc độc lập (nhanh 6.2 lần trên 8 nhân); không bao giờ để các vòng lặp ghi chung một ô.
- **Cython**: kiểu C và typed memoryview, biên dịch trước; cùng tốc độ với Numba cho vòng lặp này.
- **C++/Rust** cho đường live nhạy độ trễ và cấu trúc phức tạp, thường đưa sang Python qua pybind11/PyO3.
- **GIL**: thread không tăng tốc tính toán Python thuần; process thì có; code đã biên dịch có `nogil` cho phép thread chạy song song.

### Thuật ngữ chính

| Thuật ngữ | Nghĩa đơn giản |
|---|---|
| Profiler | Công cụ đo chương trình tiêu thời gian ở đâu |
| tottime / cumtime | Thời gian trong chính hàm / tính cả các hàm nó gọi |
| Phụ thuộc đường đi (path dependence) | Mỗi bước phụ thuộc trạng thái các bước trước để lại |
| Biên dịch JIT | Biên dịch code lúc chạy, ở lần gọi đầu, theo kiểu thực tế |
| Chế độ nopython | Numba biên dịch cả hàm mà không cần trình thông dịch Python |
| prange | range song song của Numba: các vòng lặp chia cho nhiều thread |
| Data race | Các thread ghi cùng vùng nhớ không phối hợp, làm mất cập nhật |
| Typed memoryview | Cách Cython nhìn trực tiếp, có kiểu, vào buffer của mảng |
| GIL | Khoá chỉ cho một thread chạy bytecode Python tại một thời điểm |

### Đọc thêm

- Tài liệu Numba: "A ~5 minute guide to Numba" và "Automatic parallelization with @jit".
- Kurt Smith, *Cython: A Guide for Python Programmers* (O'Reilly).
- Micha Gorelick và Ian Ozsvald, *High Performance Python* (tái bản lần 2) — các chương về profiling, trình biên dịch và multiprocessing.

**Tiếp theo:** topic 5, *C++ hiện đại cho độ trễ thấp* — điều gì thay đổi khi cả hệ thống, không chỉ một kernel, phải nhanh và dự đoán được.
