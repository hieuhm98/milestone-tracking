# NumPy và vector hoá: Python số học tốc độ cao cho dữ liệu thị trường

## 1. Vì sao điều này quan trọng: backtest chạy cả đêm

Một researcher có dữ liệu giao dịch BTC-USDT trong một năm: khoảng 300 triệu dòng. Notebook của họ lặp qua từng giao dịch bằng Python để tính lợi nhuận, volatility trượt (rolling volatility) và một tín hiệu. Mỗi lần chạy mất gần hết một đêm, nên mỗi ngày họ chỉ thử được hai ý tưởng thay vì năm mươi.

Bạn viết lại đúng logic đó bằng mảng **NumPy**: không còn vòng lặp Python qua từng dòng, chỉ còn các phép toán trên cả mảng. Thời gian chạy giảm từ vài giờ xuống vài phút. Nghiên cứu không đổi gì; chỉ có cách ta yêu cầu máy tính làm việc là khác.

Bài học đầu tiên của quant development: **tốc độ nghiên cứu là một lợi thế (edge)** — thử một ý tưởng trong 30 giây tốt hơn chờ qua đêm. Và pandas, Polars, scikit-learn, statsmodels đều dùng chung ý tưởng của NumPy: mảng có kiểu, gọn gàng, vòng lặp chạy trong code đã biên dịch.

---

## 2. Vì sao vòng lặp Python chậm

Xét `returns = [p[i] / p[i-1] - 1 for i in range(1, n)]`. Với **mỗi** phần tử, CPython phải:

1. lấy `p[i]` — một con trỏ tới một **object float của Python** nằm riêng lẻ đâu đó trên heap;
2. kiểm tra kiểu lúc chạy (**dynamic typing**: nó có thể là int, float, string…);
3. tra xem phép `/` hoạt động thế nào với hai kiểu này, gọi nó, rồi **cấp phát một object float mới** cho kết quả;
4. làm lại như vậy cho `- 1`, rồi append vào list (thêm một con trỏ).

Bản thân phép chia mất khoảng một nano giây; việc kiểm tra kiểu, dispatch, cấp phát và đếm tham chiếu (reference counting) xung quanh nó tốn hàng chục nano giây — cho mỗi phần tử.

```text
Python list of floats                    NumPy float64 array
+-----+-----+-----+-----+                +---------------------------------+
| ptr | ptr | ptr | ptr |                | 100.0 | 100.5 |  99.8 | 101.2   |
+--|--+--|--+--|--+--|--+                +---------------------------------+
   v     v     v     v                     8 bytes each, side by side,
 [obj] [obj] [obj] [obj]   <- each a       one dtype for the whole array
 24-byte object scattered on the heap
```

Mảng NumPy lưu các số 8 byte thô **liền nhau (contiguous)** với **một** kiểu duy nhất. `p[1:] / p[:-1]` chỉ kiểm tra kiểu một lần, rồi chạy một vòng lặp C đã biên dịch trên cả vùng nhớ — thân thiện với cache (bài 7) và có thể dùng lệnh **SIMD** xử lý nhiều số cùng lúc (bài 8).

Một lần chạy trên laptop (Apple M1 Pro), tính lợi nhuận đơn giản cho một triệu mức giá:

```python
import timeit
import numpy as np

rng = np.random.default_rng(42)
n = 1_000_000
prices = 100 * np.exp(np.cumsum(rng.normal(0, 0.001, n)))
price_list = prices.tolist()

def returns_loop(p):
    out = []
    for i in range(1, len(p)):
        out.append(p[i] / p[i - 1] - 1)
    return out

def returns_numpy(p):
    return p[1:] / p[:-1] - 1

t_loop = min(timeit.repeat(lambda: returns_loop(price_list), number=1, repeat=5))
t_np = min(timeit.repeat(lambda: returns_numpy(prices), number=1, repeat=5))
print(f"python loop: {t_loop * 1000:8.1f} ms")
print(f"numpy:       {t_np * 1000:8.1f} ms")
print(f"speed-up:    {t_loop / t_np:8.0f}x")
print(np.allclose(returns_loop(price_list), returns_numpy(prices)))
```

```text
python loop:    140.5 ms
numpy:            0.4 ms
speed-up:         330x
True
```

Con số trên máy bạn sẽ khác, nhưng bậc độ lớn — nhanh hơn hàng chục đến hàng trăm lần — là điển hình.

> **Hiểu lầm thường gặp:** "NumPy nhanh vì dùng nhiều core." Phần lớn phép toán từng phần tử của NumPy chạy trên **một** core. Tốc độ đến từ việc bỏ chi phí của trình thông dịch cho từng phần tử và từ bộ nhớ gọn. (Một số phép đại số tuyến tính, như `@` trên ma trận lớn, có dùng thư viện BLAS đa luồng.)

---

## 3. ndarray trong bộ nhớ: dtype, shape, strides

Một `ndarray` là một header nhỏ cộng một con trỏ tới một khối bộ nhớ. Header cho biết cách đọc khối đó:

| Thuộc tính | Ý nghĩa | Ví dụ với 4 mức giá |
|---|---|---|
| `dtype` | Kiểu của mọi phần tử | `float64` |
| `itemsize` | Số byte mỗi phần tử | `8` |
| `shape` | Kích thước theo từng trục | `(4,)` |
| `strides` | Số byte phải nhảy để tới phần tử kế tiếp theo từng trục | `(8,)` |
| `nbytes` | Tổng kích thước dữ liệu | `32` |

Với mảng 2 chiều **3 ngày × 4 tài sản** lưu theo **C order** mặc định (row-major: hết một hàng rồi mới tới hàng sau), sang phải một cột là 8 byte; xuống một hàng là 4 × 8 = 32 byte.

```text
memory:  [d0a0 d0a1 d0a2 d0a3 | d1a0 d1a1 d1a2 d1a3 | d2a0 d2a1 d2a2 d2a3]
          <-- row 0 (32 B) -->  <-- row 1 -------->   <-- row 2 -------->
strides = (32, 8): +32 bytes = next day, +8 bytes = next asset
```

```python
import sys
import numpy as np

prices = np.array([100.0, 100.5, 99.8, 101.2], dtype=np.float64)
print(prices.dtype, prices.itemsize, prices.nbytes, prices.strides)

# 3 days x 4 assets, row-major (C order)
m = np.arange(12, dtype=np.float64).reshape(3, 4)
print(m.shape, m.strides, m.flags["C_CONTIGUOUS"])
col = m[:, 1]          # one asset across all days
print(col.strides, col.flags["C_CONTIGUOUS"])
print(m.T.strides, m.T.flags["C_CONTIGUOUS"], m.T.flags["F_CONTIGUOUS"])

as_list = [100.0, 100.5, 99.8, 101.2]
print(sys.getsizeof(as_list[0]), "bytes per Python float object")
```

```text
float64 8 32 (8,)
(3, 4) (32, 8) True
(32,) False
(8, 32) False True
24 bytes per Python float object
```

Để ý:

- `m[:, 1]` (một tài sản theo thời gian) có stride 32: các phần tử của nó **không** nằm cạnh nhau. Khi hàng dài, mỗi phần tử cần một cache line mới. Nếu bạn chủ yếu xử lý từng tài sản một, hãy lưu **tài sản × ngày** hoặc dùng **F order** (column-major).
- `m.T` không sao chép gì: NumPy chỉ hoán đổi strides.
- Một float của Python là object 24 byte cộng con trỏ 8 byte trong list — gấp 4 lần một phần tử float64.

> **Góc phỏng vấn:** "Strides là gì?" — số byte phải bước để đi thêm một vị trí theo mỗi trục. Nhờ strides, transpose và slice là **view** không cần sao chép, và nó giải thích vì sao vòng lặp theo hàng và theo cột có tốc độ khác nhau.

---

## 4. Vector hoá và ufunc

**Vectorization** (vector hoá) là diễn đạt phép tính thành các phép toán trên cả mảng thay vì vòng lặp qua từng phần tử. Các khối xây dựng của NumPy:

| Loại | Ví dụ |
|---|---|
| **ufunc** (universal function): từng phần tử, đã biên dịch | `np.log`, `np.exp`, `+`, `*`, `np.maximum` |
| Reduction: gộp một trục | `sum`, `mean`, `std`, `max`, `argmax` |
| Accumulation: tổng chạy | `np.cumsum`, `np.cumprod`, `np.maximum.accumulate` |
| Dịch và hiệu | `np.diff`, `x[1:]`, `x[:-1]` |
| Chọn lọc không cần `if` | boolean mask, `np.where`, `np.clip` |

Hai thói quen giúp code vector hoá đúng:

- **Nghĩ theo cả cột.** "Lợi nhuận tại t = giá tại t / giá tại t−1 − 1" thành `p[1:] / p[:-1] - 1`: mảng "hôm nay" chia cho mảng "hôm qua".
- **Dùng `axis` có chủ đích.** Với ma trận `ngày × tài sản`, `r.mean(axis=0)` lấy trung bình theo ngày (mỗi tài sản một số); `r.mean(axis=1)` lấy trung bình theo tài sản (mỗi ngày một số).

Cũng tiện: `np.maximum.accumulate(p)` (giá trị lớn nhất tính tới hiện tại, dùng cho drawdown) và `np.log1p(x)` (tính `log(1 + x)` chính xác khi `x` rất nhỏ).

---

## 5. Broadcasting: kết hợp các mảng khác shape

**Broadcasting** là cách NumPy kết hợp các mảng khác shape mà không sao chép dữ liệu. Quy tắc, áp dụng từ trục **cuối cùng** ngược lên:

> Hai chiều tương thích nếu bằng nhau, hoặc một trong hai bằng 1. Chiều bị thiếu được tính là 1.

| Shape trái | Shape phải | Kết quả | Vì sao |
|---|---|---|---|
| `(3, 4)` | `(4,)` | `(3, 4)` | `(4,)` được coi là `(1, 4)` và kéo giãn qua 3 hàng |
| `(3, 4)` | `(3, 1)` | `(3, 4)` | Cột kích thước 1 được kéo giãn qua 4 cột |
| `(3, 4)` | `(3,)` | lỗi | Trục cuối 4 và 3 không khớp |

Đây là ba cách dùng hằng ngày trên một ma trận lợi nhuận nhỏ (3 ngày × 4 tài sản, đơn vị %): lợi nhuận danh mục, trừ trung bình của từng tài sản, và **cross-sectional z-score** (lợi nhuận của mỗi tài sản bất thường đến đâu so với các tài sản khác trong cùng ngày).

```python
import numpy as np

# 3 days x 4 assets of daily returns (in %, to keep numbers readable)
r = np.array([
    [ 1.0, -0.5,  2.0,  0.5],
    [-1.0,  0.5,  1.0,  1.5],
    [ 0.0,  1.0, -3.0,  2.0],
])
w = np.array([0.4, 0.3, 0.2, 0.1])          # portfolio weights, sum to 1

port = r @ w                                  # one number per day
print("portfolio % per day:", port)

asset_mean = r.mean(axis=0)                   # shape (4,)  -> per asset
print("per-asset mean:", asset_mean)
print("demeaned:\n", r - asset_mean)          # (3,4) - (4,) broadcasts over rows

day_mean = r.mean(axis=1, keepdims=True)      # shape (3,1) -> per day
day_std = r.std(axis=1, keepdims=True)
z = (r - day_mean) / day_std                  # cross-sectional z-score each day
print("z-scores:\n", z.round(2))

try:
    r - r.mean(axis=1)                        # shape (3,) vs (3,4): fails
except ValueError as e:
    print("ValueError:", e)
```

```text
portfolio % per day: [ 0.7  0.1 -0.1]
per-asset mean: [0.         0.33333333 0.         1.33333333]
demeaned:
 [[ 1.         -0.83333333  2.         -0.83333333]
 [-1.          0.16666667  1.          0.16666667]
 [ 0.          0.66666667 -3.          0.66666667]]
z-scores:
 [[ 0.28 -1.39  1.39 -0.28]
 [-1.6   0.    0.53  1.07]
 [ 0.    0.53 -1.6   1.07]]
ValueError: operands could not be broadcast together with shapes (3,4) (3,)
```

Kiểm tra ngày 1 bằng tay: `0.4·1.0 + 0.3·(−0.5) + 0.2·2.0 + 0.1·0.5 = 0.4 − 0.15 + 0.4 + 0.05 = 0.7`. Toán tử `@` là phép nhân ma trận: mỗi hàng (một ngày) nhân vô hướng với vector trọng số.

Dòng bị lỗi là bug kinh điển: `r.mean(axis=1)` có shape `(3,)`, và broadcasting xếp nó thẳng hàng với trục **cuối** (4 tài sản), không phải trục ngày. `keepdims=True` (hoặc `[:, None]`) giữ nó ở dạng cột `(3, 1)`.

> **Hiểu lầm thường gặp:** "Code chạy được thì broadcast đúng." Với ma trận vuông `(4, 4)`, trừ một vector `(4,)` chứa trung bình theo ngày vẫn *chạy* — nhưng theo sai trục. Hãy dùng `keepdims=True`.

---

## 6. Boolean mask và np.where: điều kiện không cần vòng lặp

Phép so sánh trên mảng trả về một **boolean mask**, dùng được để chọn, đếm hoặc kết hợp. Đây là một đoạn băng giao dịch nhỏ với giá, khối lượng và **phía chủ động (aggressor side)** (+1 nếu bên mua chấp nhận vượt spread, −1 nếu bên bán làm vậy).

```python
import numpy as np

price = np.array([100.0, 100.2, 100.1, 99.9, 100.4, 100.3])
size = np.array([  5,     120,     8,    300,    2,     50])
side = np.array([  1,     -1,      1,    -1,     1,     1])   # +1 buy, -1 sell (aggressor)

big = size >= 100                       # boolean mask
print(big)
print("big trades:", price[big], size[big])

vwap = (price * size).sum() / size.sum()
print(f"VWAP: {vwap:.4f}")

buy_volume = size[side == 1].sum()
sell_volume = size[side == -1].sum()
imbalance = (buy_volume - sell_volume) / (buy_volume + sell_volume)
print(f"buy {buy_volume}, sell {sell_volume}, imbalance {imbalance:.3f}")

z = np.array([-2.5, -0.8, 0.3, 1.7, 2.2])
signal = np.where(z > 2, -1, np.where(z < -2, 1, 0))   # fade extremes
print("signal:", signal)
print("clipped:", np.clip(z, -2, 2))
```

```text
[False  True False  True False False]
big trades: [100.2  99.9] [120 300]
VWAP: 100.0219
buy 65, sell 420, imbalance -0.732
signal: [ 1  0  0  0 -1]
clipped: [-2.  -0.8  0.3  1.7  2. ]
```

- **VWAP** (giá trung bình gia quyền theo khối lượng) = `Σ(price·size) / Σ size` = `48520.6 / 485 = 100.0219`.
- **Order-flow imbalance** (mất cân bằng dòng lệnh) = `(buy − sell) / (buy + sell)`, từ −1 tới +1; ở đây bên bán áp đảo.
- `np.where(cond, a, b)` là `if/else` dạng vector. Kết hợp mask bằng `&`, `|`, `~` và **dấu ngoặc**: `(z > 1) & (size > 10)` — `and`/`or` của Python sẽ lỗi trên mảng.

---

## 7. Lợi nhuận: simple và log, bằng tay và bằng code

Hai cách đo thay đổi giá từ `p0` sang `p1`:

- **Simple return** (lợi nhuận đơn giản): `R = p1 / p0 − 1`.
- **Log return** (lợi nhuận log): `r = ln(p1 / p0)`.

Lấy chuỗi giá 100 → 110 → 99.

| Bước | Simple | Log |
|---|---|---|
| 100 → 110 | `110/100 − 1 = +10%` | `ln(1.1) = +0.09531` |
| 110 → 99 | `99/110 − 1 = −10%` | `ln(0.9) = −0.10536` |
| Cả giai đoạn | `(1.1 × 0.9) − 1 = −1%` | `0.09531 − 0.10536 = −0.01005` → `e^−0.01005 − 1 = −1%` |

Tăng 10% rồi giảm 10% **không** phải hoà vốn: bạn mất 1%. Cộng hai simple return cho ra 0, và điều đó sai. Đây là tính chất then chốt:

- **Log return cộng được theo thời gian**: tổng log return = tổng các log return. Rất tiện cho toán nhiều kỳ và nhiều mô hình thống kê.
- **Simple return cộng được theo tài sản**: lợi nhuận danh mục = Σ trọng sốᵢ × Rᵢ trong một kỳ. Log return **không** gộp theo danh mục theo cách đó.

```python
import numpy as np

p = np.array([100.0, 110.0, 99.0])

simple = p[1:] / p[:-1] - 1            # same as np.diff(p) / p[:-1]
log_r = np.diff(np.log(p))             # same as np.log(p[1:] / p[:-1])

print("simple:", simple)
print("log:   ", log_r.round(5))
print("total from simple:", np.prod(1 + simple) - 1)
print("total from log:   ", np.exp(log_r.sum()) - 1)
print("naive sum of simple:", simple.sum())

# Two assets, equal weights, one day: average SIMPLE returns, not log returns
r_a, r_b = 0.50, -0.50
print("portfolio simple:", 0.5 * r_a + 0.5 * r_b)
print("wrong (avg of logs):", np.exp(0.5 * np.log1p(r_a) + 0.5 * np.log1p(r_b)) - 1)
```

```text
simple: [ 0.1 -0.1]
log:    [ 0.09531 -0.10536]
total from simple: -0.009999999999999898
total from log:    -0.010000000000000564
naive sum of simple: 1.1102230246251565e-16
portfolio simple: 0.0
wrong (avg of logs): -0.1339745962155613
```

Để ý hai điều. Thứ nhất, những chênh lệch nhỏ ở các chữ số cuối (`...898`, `...564`, `1.1e-16` thay vì 0) là sai số làm tròn dấu phẩy động — mục 10 sẽ giải thích. Thứ hai, lấy trung bình log return của hai tài sản cho ra −13,4% cho một danh mục thực tế lời 0%: nửa số tiền lãi 50%, nửa kia lỗ 50%.

> **Tự thử:** Tính cả hai loại lợi nhuận cho `p = [100, 100.5]`: 0,5% so với 0,4988%. Với biến động nhỏ chúng gần như bằng nhau; khoảng cách tăng theo độ lớn biến động — vì thế nó quan trọng với crypto.

---

## 8. Thống kê trượt bằng mẹo cumsum

Trung bình trượt và volatility trượt có ở khắp nơi: tín hiệu moving average, volatility để định cỡ vị thế, z-score cho mean reversion. Cách ngây thơ tính lại tổng `k` phần tử ở mỗi bước: **O(n·k)**. **Mẹo cumsum** làm việc đó trong **O(n)**:

```text
c = cumsum([0, x0, x1, x2, x3, x4])  = [0, x0, x0+x1, x0+x1+x2, ...]
sum of window ending at i (size k)   = c[i+1] - c[i+1-k]
```

Bằng tay, `x = [1, 2, 3, 4, 5]`, `k = 3`: `c = [0, 1, 3, 6, 10, 15]`, tổng các cửa sổ `= [6−0, 10−1, 15−3] = [6, 9, 12]`, trung bình `[2, 3, 4]`.

Với độ lệch chuẩn trượt, giữ thêm một cumsum của `x²` và dùng `var = (Σx² − (Σx)²/k) / (k − 1)`. Công thức này ẩn một cái bẫy. Hãy xem một mức giá kiểu BTC quanh 60.000, mỗi bước dao động khoảng 0,5:

```python
import numpy as np
from numpy.lib.stride_tricks import sliding_window_view

def rolling_mean(x, k):
    c = np.cumsum(np.insert(x, 0, 0.0))
    return (c[k:] - c[:-k]) / k

def rolling_std_cumsum(x, k):
    c1 = np.cumsum(np.insert(x, 0, 0.0))
    c2 = np.cumsum(np.insert(x * x, 0, 0.0))
    s1 = c1[k:] - c1[:-k]
    s2 = c2[k:] - c2[:-k]
    var = (s2 - s1 * s1 / k) / (k - 1)        # sample variance
    return np.sqrt(np.maximum(var, 0.0))

x = np.array([1.0, 2.0, 3.0, 4.0, 5.0])
print("rolling mean k=3:", rolling_mean(x, 3))

rng = np.random.default_rng(42)
n, k = 1_000_000, 20
btc = 60_000 + np.cumsum(rng.normal(0, 0.5, n))   # BTC-like level, tiny moves

exact = sliding_window_view(btc, k).std(axis=1, ddof=1)
fast = rolling_std_cumsum(btc, k)
shifted = rolling_std_cumsum(btc - btc[0], k)     # remove the big level first
print(f"max error, cumsum on raw prices: {np.abs(fast - exact).max():.3e}")
print(f"max error, cumsum after shift:   {np.abs(shifted - exact).max():.3e}")
```

```text
rolling mean k=3: [2. 3. 4.]
max error, cumsum on raw prices: 4.855e-01
max error, cumsum after shift:   8.567e-06
```

Volatility tính bằng cumsum trên giá thô sai tới **0,49** trên một giá trị chỉ khoảng 1–2 — vô dụng. Tổng chạy của `x²` lên tới `60,000² × 1,000,000 ≈ 3.6·10¹⁵`; float64 chỉ giữ khoảng 16 chữ số có nghĩa, nên trừ hai số khổng lồ gần bằng nhau sẽ xoá sạch phần chênh lệch nhỏ bạn cần: hiện tượng **catastrophic cancellation** (triệt tiêu thảm hoạ). Trừ đi một mức tham chiếu trước sẽ giảm sai số xuống `~1e-5`.

Hướng dẫn thực tế:

- `sliding_window_view(x, k)` là một **view** shape `(n−k+1, k)` của mọi cửa sổ (không sao chép); reduce theo `axis=1`. Chính xác, nhưng O(n·k).
- `pandas.Series.rolling` dùng các bước cập nhật online cẩn thận về số học — lựa chọn an toàn mặc định cho rolling variance.
- Mẹo cumsum ổn cho trung bình và đếm; với phương sai, hãy dịch dữ liệu về gần 0 trước hoặc dùng cập nhật online ổn định (bài 4 sẽ viết một cái bằng Numba).

---

## 9. View và copy: bug sửa luôn dữ liệu gốc

Slicing cơ bản (`a[2:]`, `a[::2]`, `a[:, 1]`), `reshape` dữ liệu liền mạch và `.T` trả về **view**: header mới trỏ vào **cùng** vùng nhớ. Fancy indexing (list chỉ số nguyên) và boolean mask trả về **copy**.

```python
import numpy as np

prices = np.array([100.0, 101.0, 102.0, 103.0, 104.0])

last3 = prices[2:]          # basic slice -> VIEW
last3[0] = -1.0             # "clean" a bad tick... in the view
print(prices)               # the original changed too!
print(np.shares_memory(prices, last3))

prices = np.array([100.0, 101.0, 102.0, 103.0, 104.0])
picked = prices[[2, 3, 4]]  # fancy (integer-list) index -> COPY
picked[0] = -1.0
print(prices)
print(np.shares_memory(prices, picked))

masked = prices[prices > 101]   # boolean mask -> COPY
safe = prices[2:].copy()        # explicit copy when you plan to modify
print(np.shares_memory(prices, masked), np.shares_memory(prices, safe))

r = prices.reshape(5, 1)        # reshape of contiguous data -> usually a view
print(r.base is prices)
```

```text
[100. 101.  -1. 103. 104.]
True
[100. 101. 102. 103. 104.]
False
False False
True
```

Trong codebase quant, một hàm "làm sạch" sửa tại chỗ một slice sẽ âm thầm làm hỏng dữ liệu gốc dùng chung, và bug sau đó trông như lỗi của chiến lược. Quy tắc: coi mảng nhận vào là **chỉ đọc** (cưỡng chế bằng `raw.flags.writeable = False`), gọi `.copy()` trước khi sửa một slice, và tận dụng view để đọc — slice một mảng 10 GB không tốn gì.

> **Góc phỏng vấn:** "`b = a[1:]` có sao chép không?" — Không, đó là view; `b[0] = 5` sẽ đổi `a[1]`. "`a[[1, 2]]` thì sao?" — Có, fancy indexing sao chép. Nhắc tới `np.shares_memory` cho thấy bạn có kinh nghiệm thực tế.

---

## 10. float64 và giá: các cạm bẫy về độ chính xác

Giá như 64,13 không lưu chính xác được ở dạng dấu phẩy động nhị phân, cũng như 1/3 không viết chính xác được ở hệ thập phân. Thường sai số nhỏ hơn một cent rất nhiều. Nó thành bug khi code của bạn **so sánh**, **cắt bỏ phần thập phân** hoặc **trừ hai số gần bằng nhau**.

```python
import numpy as np

print(0.1 + 0.2 == 0.3, 0.1 + 0.2)

tick = 0.01
bid = 64.13
print(bid / tick, int(bid / tick), round(bid / tick))   # int() truncates!

# Represent prices as integer ticks: exact comparison and arithmetic
bid_ticks = np.int64(round(bid / tick))
ask_ticks = bid_ticks + 3
print(bid_ticks, ask_ticks, ask_ticks - bid_ticks)

# Comparing float prices: use a tolerance far smaller than a tick
print(np.isclose(0.1 + 0.2, 0.3, rtol=0, atol=tick / 10))

# float32 has ~7 significant digits: a BTC price cannot hold its cents
btc32 = np.float32(67_123.45)
print(float(btc32), np.spacing(btc32))
print(np.finfo(np.float32).eps, np.finfo(np.float64).eps)

# Summing many small numbers: a naive loop drifts, np.sum uses pairwise summation
x = np.full(1_000_000, 0.1)
total_loop = 0.0
for v in x:
    total_loop += v
print(f"{total_loop:.10f}  {x.sum():.10f}")
```

```text
False 0.30000000000000004
6412.999999999999 6412 6413
6413 6416 3
True
67123.453125 0.0078125
1.1920929e-07 2.220446049250313e-16
100000.0000013329  99999.9999999998
```

| Cạm bẫy | Cách sửa |
|---|---|
| `==` trên giá float (`0.1 + 0.2 == 0.3` là `False`) | So sánh số tick nguyên, hoặc dùng sai số cho phép nhỏ hơn hẳn một tick |
| `int(64.13 / 0.01)` = 6412: lệnh lệch một tick | `round()` trước, hoặc lưu số tick nguyên ngay từ đầu |
| `float32` lưu 67.123,45 thành 67.123,453125 (khoảng cách ~0,008) | Dùng float64 cho giá |
| Tổng chạy dài bị trôi trong vòng lặp ngây thơ | `np.sum` (pairwise), `math.fsum`, đơn vị nguyên |
| Trừ hai số khổng lồ gần bằng nhau (mục 8) | Dịch dữ liệu về gần 0; thuật toán ổn định |

Nhiều sàn và matching engine lưu giá dạng **số nguyên** (số tick, hoặc đơn vị 1e-8 với crypto); order book của bạn (bài 39) cũng sẽ vậy.

> **Hiểu lầm thường gặp:** "Cứ dùng `Decimal` ở mọi nơi cho an toàn." `Decimal` chính xác nhưng chậm hơn nhiều và không vector hoá được. Cách chia thường gặp: số tick nguyên cho logic lệnh và order book, float64 cho phân tích.

---

## 11. Benchmark trung thực với timeit

Nói về tốc độ mà không đo là đoán mò. Dùng `timeit.repeat(..., number=1, repeat=5)` và lấy giá trị **nhỏ nhất** (tiến trình khác chỉ làm lần chạy chậm đi; `%timeit` trong Jupyter làm đúng việc này). Benchmark ở **kích thước thực tế**, kiểm tra đầu ra khớp nhau (`np.allclose`) trước, và chạy khởi động (warm up) những gì có chi phí lần gọi đầu (trình biên dịch JIT ở bài 4).

Một lần chạy trên laptop (Apple M1 Pro), log return bằng list comprehension so với `np.diff(np.log(p))`:

```python
import math
import timeit
import numpy as np

rng = np.random.default_rng(42)

def log_returns_loop(p):
    return [math.log(p[i] / p[i - 1]) for i in range(1, len(p))]

def log_returns_np(p):
    return np.diff(np.log(p))

print(f"{'n':>10} {'loop ms':>10} {'numpy ms':>10} {'speed-up':>9}")
for n in [10, 1_000, 100_000, 10_000_000]:
    p = 100 * np.exp(np.cumsum(rng.normal(0, 0.001, n)))
    lst = p.tolist()
    reps = 5 if n >= 100_000 else 200
    t_loop = min(timeit.repeat(lambda: log_returns_loop(lst), number=1, repeat=reps if n < 10_000_000 else 2))
    t_np = min(timeit.repeat(lambda: log_returns_np(p), number=1, repeat=reps))
    print(f"{n:>10,} {t_loop*1000:>10.3f} {t_np*1000:>10.3f} {t_loop/t_np:>8.0f}x")
```

```text
         n    loop ms   numpy ms  speed-up
        10      0.002      0.002        1x
     1,000      0.174      0.006       27x
   100,000     18.041      0.394       46x
10,000,000   1884.226     39.566       48x
```

Với 10 phần tử, chi phí cố định khi gọi NumPy ăn hết lợi thế; từ một nghìn phần tử trở lên nó nhanh hơn hàng chục lần. Mức tăng tốc (≈48×) nhỏ hơn ở mục 2 (≈330×) vì `log` là việc tính toán thật: càng nhiều tính toán trên mỗi phần tử, chi phí trình thông dịch càng ít quan trọng.

Vector hoá **không** xử lý tốt logic **phụ thuộc đường đi (path-dependent)** — bước `t` phụ thuộc quyết định ở bước `t−1`: trailing stop, thời gian chờ (cooldown), order book cập nhật theo từng message. Những việc đó cần vòng lặp đã biên dịch (Numba, Cython, C++): bài 4.

---

## 12. Bài tập thực hành

### Bài 1 — Tính lợi nhuận bằng tay

Giá: 50 → 55 → 44. Tính hai simple return, hai log return (4 chữ số thập phân) và lợi nhuận tổng theo cả hai cách.

**Đáp án:** Simple: `55/50 − 1 = +10%`, `44/55 − 1 = −20%`. Log: `ln(1.1) = 0.0953`, `ln(0.8) = −0.2231`. Tổng: `1.1 × 0.8 − 1 = −12%`; từ log `e^(0.0953 − 0.2231) − 1 = e^−0.1278 − 1 = −12%`. Kiểm tra bằng code: `np.prod(1 + simple) - 1` in ra `-0.11999999999999988` và `np.exp(log_r.sum()) - 1` in ra `-0.12`.

### Bài 2 — Strides

`a = np.zeros((1000, 50))` (float64, C order). `a.strides`, `a[:, 3].strides` và strides của `a.astype(np.float32)` là bao nhiêu?

**Đáp án:** `(400, 8)` — một hàng là 50 × 8 byte. `a[:, 3]` là `(400,)`: các phần tử liên tiếp của một cột cách nhau 400 byte (view không liền mạch). float32 giảm một nửa mọi thứ: `(200, 4)`.

### Bài 3 — Shape khi broadcasting

`r` có shape `(252, 10)` (ngày × tài sản). Biểu thức nào chạy được, và nó làm gì? (a) `r - r.mean(axis=0)`; (b) `r - r.mean(axis=1)`; (c) `r - r.mean(axis=1)[:, None]`.

**Đáp án:** (a) chạy: trừ trung bình của từng tài sản theo thời gian. (b) lỗi: `(252,)` bị xếp thẳng hàng với trục cuối (10). (c) chạy: `(252, 1)` trừ trung bình của từng ngày qua các tài sản (cross-sectional).

### Bài 4 — Debug hàm làm sạch

```python
def clean(prices):
    p = prices[1:]
    p[p <= 0] = np.nan       # mark bad ticks
    return p
```

Sau khi gọi `clean(raw)`, backtest của đồng nghiệp trên `raw` bỗng chứa NaN. Vì sao, và sửa thế nào?

**Đáp án:** `prices[1:]` là view, nên phép gán theo mask ghi NaN thẳng vào `raw`. Sửa: `p = prices[1:].copy()` — hoặc tốt hơn, đừng bao giờ sửa đầu vào: `return np.where(prices[1:] <= 0, np.nan, prices[1:])`. Đặt `raw.flags.writeable = False` sẽ biến bug âm thầm này thành lỗi ngay lập tức.

### Bài 5 — Max drawdown dạng vector

**Drawdown** tại thời điểm t là mức giá đang thấp hơn đỉnh cao nhất từ trước tới giờ bao nhiêu: `p[t] / max(p[0..t]) − 1`. Tính max drawdown của `[100, 120, 90, 110, 80, 130]` bằng tay và bằng NumPy không dùng vòng lặp.

**Đáp án:** Đỉnh chạy: `100, 120, 120, 120, 120, 130`. Drawdown: `0, 0, −25%, −8.33%, −33.33%, 0`. Max drawdown −33,33%.

```python
p = np.array([100.0, 120.0, 90.0, 110.0, 80.0, 130.0])
running_max = np.maximum.accumulate(p)
dd = p / running_max - 1
print(running_max, dd.round(4), f"max drawdown = {dd.min():.2%}")
```

```text
[100. 120. 120. 120. 120. 130.] [ 0.      0.     -0.25   -0.0833 -0.3333  0.    ] max drawdown = -33.33%
```

### Bài 6 — Trung bình đệ quy

**EWMA** (trung bình trượt có trọng số mũ) là `y[t] = α·x[t] + (1 − α)·y[t−1]`. Tính bằng tay cho `x = [10, 12, 11, 13, 12]`, `α = 0.5`, `y[0] = x[0]`. Vì sao khó vector hoá bằng ufunc thông thường, và làm sao vẫn tránh được vòng lặp Python?

**Đáp án:** `y = 10, 11, 11, 12, 12` (ví dụ `y[1] = 0.5·12 + 0.5·10 = 11`). Mỗi đầu ra phụ thuộc vào **đầu ra** trước đó, nên đây là phép đệ quy, không phải công thức từng phần tử. Lựa chọn: `pandas.Series.ewm(alpha=0.5, adjust=False).mean()` (đã biên dịch), hoặc coi nó là bộ lọc tuyến tính với `scipy.signal.lfilter([α], [1, −(1−α)], x, zi=[(1−α)·x[0]])`. Cả hai đều in `[10. 11. 11. 12. 12.]`. Với đệ quy tổng quát, dùng Numba (bài 4).

### Bài 7 — Tick

Đổi `[64.13, 1.15, 0.29]` với tick 0,01 sang số tick nguyên. `(px / 0.01).astype(np.int64)` cho ra gì, và kết quả đúng là gì?

**Đáp án:** `astype(int64)` cắt về phía 0: `[6412, 114, 28]` — giá trị nào cũng thấp một tick, vì `64.13/0.01 = 6412.999…`. Đúng: `np.round(px / 0.01).astype(np.int64)` cho `[6413, 115, 29]`.

### Bài 8 — Phỏng vấn: vì sao NumPy nhanh?

Trả lời trong vài câu.

**Đáp án:** Một dtype trong một vùng nhớ liền mạch thay vì các con trỏ tới object đóng hộp; kiểu được kiểm tra một lần, rồi một vòng lặp C đã biên dịch chạy trên cả vùng nhớ, không có chi phí trình thông dịch cho từng phần tử. Bộ nhớ liền mạch thân thiện với cache và nhiều vòng lặp dùng SIMD. Strides khiến slice và transpose là view miễn phí.

---

## 13. Tóm tắt

- Vòng lặp Python trả chi phí trình thông dịch cho từng phần tử; NumPy chạy vòng lặp đã biên dịch trên bộ nhớ liền mạch có kiểu — thường **nhanh hơn hàng chục tới hàng trăm lần**.
- Một `ndarray` = `dtype` + `shape` + `strides` trên một vùng nhớ; strides giải thích view, transpose và vì sao truy cập theo cột chậm.
- **Vector hoá** bằng ufunc, reduction với `axis` rõ ràng, **broadcasting** (khớp từ trục cuối; dùng `keepdims`) và **boolean mask** / `np.where`.
- **Log return cộng theo thời gian; simple return cộng theo tài sản.** +10% rồi −10% là −1%.
- **Mẹo cumsum** cho tổng trượt O(n), nhưng phương sai tính bằng cumsum trên giá thô bị **catastrophic cancellation** — dịch dữ liệu về gần 0 hoặc dùng pandas/phương pháp ổn định.
- Slice là **view**: sửa slice là sửa nguồn. Sao chép rõ ràng; đặt dữ liệu gốc ở chế độ chỉ đọc.
- Giá trong float64 là xấp xỉ: đừng `==` hay cắt phần thập phân; dùng số tick nguyên cho logic lệnh; đừng bao giờ dùng float32 cho giá.
- Benchmark với `timeit` (lấy min của nhiều lần lặp) ở kích thước thực tế. Logic phụ thuộc đường đi cần vòng lặp đã biên dịch (bài sau).

### Thuật ngữ chính

| Thuật ngữ | Nghĩa dễ hiểu |
|---|---|
| ndarray | Mảng n chiều có kiểu, liền mạch của NumPy |
| Strides | Số byte phải bước để tới phần tử kế tiếp theo mỗi trục |
| Vectorization | Thay vòng lặp từng phần tử bằng phép toán trên cả mảng |
| Broadcasting | Kết hợp các shape khác nhau bằng cách kéo giãn trục kích thước 1 |
| Boolean mask | Mảng True/False dùng để chọn phần tử |
| View | Header mảng mới dùng chung vùng nhớ |
| Log return | `ln(p1/p0)`; cộng được theo thời gian |
| Catastrophic cancellation | Mất độ chính xác khi trừ hai số lớn gần bằng nhau |
| Tick | Bước giá nhỏ nhất của một công cụ giao dịch |

### Đọc thêm

- NumPy user guide: các mục "The N-dimensional array", "Broadcasting" và "Copies and views".
- Jake VanderPlas, *Python Data Science Handbook* — các chương về NumPy.
- "What Every Computer Scientist Should Know About Floating-Point Arithmetic" (David Goldberg) — phiên bản chuyên sâu của mục 10.

**Tiếp theo:** bài 3, *pandas, Polars và Arrow* — dữ liệu theo thời gian, resample tick thành nến OHLCV, ghép quote với trade bằng as-of join, và định dạng dạng cột cho hàng triệu tick.
