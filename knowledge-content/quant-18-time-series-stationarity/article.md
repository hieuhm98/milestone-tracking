# Chuỗi thời gian & tính dừng (stationarity)

## 1. Vì sao quant developer cần nắm chủ đề này

Một researcher gửi bạn notebook: "Giá BTC và ETH có R² 0.9 trong hai năm, nên mình sẽ hedge ETH bằng BTC theo hệ số góc của hồi quy." Notebook thứ hai tính z-score của *giá* SPY so với trung bình mọi thời đại và bán khống khi z-score trên 2. Notebook thứ ba dùng moving average 20 bar với `center=True` và khoe một đường equity tuyệt đẹp.

Cả ba đều hỏng vì cùng một họ nguyên nhân: coi một chuỗi **non-stationary** (không dừng) như thể thống kê của nó ổn định, hoặc lén nhìn tương lai khi làm mượt. Là kỹ sư xây công cụ nghiên cứu và pipeline feature, bạn thường là người phát hiện ra — và là người viết các hàm thư viện mà mọi người khác gọi.

Bài này đi qua giá và lợi suất, simple return và log return, **stationarity** (tính dừng), white noise và random walk, **spurious regression** (hồi quy giả), **autocorrelation** (tự tương quan, ACF/PACF), kiểm định **ADF**, lấy sai phân, moving average như bộ làm mượt và như tín hiệu, và tính mùa vụ (seasonality). Nó chuẩn bị cho ARIMA/GARCH (topic 19) và cointegration (topic 29). Mọi dữ liệu đều mô phỏng; không có gì ở đây là khuyến nghị giao dịch.

---

## 2. Giá và lợi suất: simple return và log return

Chuỗi giá là một mức (level): 100, 110, 99, 102. Phần lớn mô hình làm việc với **lợi suất** (return) — thay đổi tương đối giữa hai quan sát.

```text
simple return   R_t = P_t / P_{t-1} − 1
log return      r_t = ln(P_t / P_{t-1}) = ln(P_t) − ln(P_{t-1})
```

Tính tay cho 100 → 110 → 99:

```text
simple: 110/100 − 1 = +10%     99/110 − 1 = −10%
log:    ln(1.1) = +0.09531     ln(0.9) = −0.10536
```

Hai simple return +10% và −10% **không** triệt tiêu nhau: bạn kết thúc ở 99, lỗ 1%. Log return cho thấy điều đó trực tiếp: `0.09531 − 0.10536 = −0.01005 = ln(0.99)`.

| Tính chất | Simple return | Log return |
|---|---|---|
| Gộp theo **thời gian** | Nhân: `(1+R1)(1+R2) − 1` | **Cộng**: `r1 + r2` |
| Gộp giữa các **tài sản** trong danh mục | **Tổng có trọng số** `Σ w_i R_i` | Không chính xác |
| Cận dưới | −100% | −∞ (không sao với mô hình) |
| Biến động nhỏ | ≈ log return | ≈ simple return |

Quy tắc ngón tay cái: log return để gộp theo thời gian và cho mô hình thống kê, simple return cho PnL danh mục.

```python
import numpy as np
import pandas as pd

prices = pd.Series([100.0, 110.0, 99.0, 102.0])
simple = prices.pct_change()
log_ret = np.log(prices).diff()
print(pd.DataFrame({"price": prices, "simple": simple.round(5), "log": log_ret.round(5)}))
print("product of (1 + simple) - 1 :", round((1 + simple.dropna()).prod() - 1, 5))
print("sum of log returns          :", round(log_ret.sum(), 5))
print("log(last / first)           :", round(np.log(prices.iloc[-1] / prices.iloc[0]), 5))
```

```text
   price  simple      log
0  100.0     NaN      NaN
1  110.0  0.1000  0.09531
2   99.0 -0.1000 -0.10536
3  102.0  0.0303  0.02985
product of (1 + simple) - 1 : 0.02
sum of log returns          : 0.0198
log(last / first)           : 0.0198
```

Lợi suất đầu tiên là `NaN` — không có giá trước đó. Hãy bỏ nó một cách tường minh; đừng điền 0, vì như thế là bịa ra một ngày đi ngang.

---

## 3. Stationarity là gì và vì sao quan trọng

Một chuỗi là **(weakly) stationary** — dừng theo nghĩa yếu — khi các thống kê cơ bản không phụ thuộc vào *thời điểm* bạn nhìn:

1. trung bình không đổi `E[x_t] = μ`;
2. phương sai không đổi `Var(x_t) = σ²`;
3. tự hiệp phương sai chỉ phụ thuộc độ trễ (lag): `Cov(x_t, x_{t−k})` như nhau với mọi `t`.

**Strict stationarity** (dừng chặt) đòi hỏi toàn bộ phân phối bất biến theo thời gian; trên thực tế "stationary" thường hiểu theo nghĩa yếu.

Vì sao quan trọng: mọi thống kê bạn ước lượng từ lịch sử — trung bình, volatility, tương quan, hệ số hồi quy — chỉ hữu ích cho tương lai nếu quá trình sinh ra nó ổn định. Nếu trung bình trôi dạt, "trung bình hai năm qua" không ước lượng cho cái gì cả.

| Chuỗi | Dừng? | Vì sao |
|---|---|---|
| Giá cổ phiếu hoặc BTC | Không | Trôi dạt không có trung bình cố định; phương sai tăng theo thời gian |
| Log return theo ngày | Xấp xỉ | Trung bình gần 0, nhưng volatility co cụm (topic 19) |
| Spread của một cặp cointegrated | Hy vọng là có | Đó chính là toàn bộ ý tưởng của pairs trading (topic 29) |
| Khối lượng giao dịch | Thường không | Có xu hướng, đổi regime và mùa vụ trong ngày rất mạnh |

Lợi suất "đủ dừng" cho nhiều mô hình, nhưng phương sai của chúng thay đổi theo thời gian (giai đoạn yên ả và giai đoạn bão tố). Hãy nhớ lưu ý này.

---

## 4. White noise và random walk

**White noise** (nhiễu trắng) `ε_t`: các giá trị độc lập (hoặc ít nhất không tương quan) có trung bình 0 và phương sai không đổi `σ²`. Đây là chuỗi dừng đơn giản nhất và là viên gạch xây mọi thứ khác.

**Random walk** (bước ngẫu nhiên) cộng dồn white noise:

```text
P_t = P_{t−1} + ε_t      so      P_t = P_0 + ε_1 + ε_2 + … + ε_t
```

Vì các cú sốc cộng dồn và không bao giờ phai đi, phương sai tăng tuyến tính theo thời gian:

```text
Var(P_t − P_0) = t · σ²        sd = σ · sqrt(t)
σ = 1:  t = 100 → sd = 10      t = 400 → sd = 20
```

Căn `sqrt(t)` đó chính là quy tắc bạn dùng để quy đổi volatility: vol ngày 1% → khoảng `1% × sqrt(252) ≈ 15.9%` mỗi năm. Random walk *có drift* cộng thêm một hằng số mỗi bước: `P_t = P_{t−1} + c + ε_t`. Log giá thường được mô hình hoá theo cách này.

```python
import numpy as np

rng = np.random.default_rng(42)
n_paths, n_steps = 10_000, 400
eps = rng.normal(0.0, 1.0, size=(n_paths, n_steps))   # white noise, sigma = 1
walk = eps.cumsum(axis=1)                              # random walk: P_t = P_{t-1} + eps_t

for t in [25, 100, 400]:
    print(f"t={t:>3}  var(white noise)={eps[:, t - 1].var():.2f}  "
          f"var(random walk)={walk[:, t - 1].var():7.1f}  sd={walk[:, t - 1].std():5.2f}")
```

```text
t= 25  var(white noise)=1.01  var(random walk)=   24.7  sd= 4.97
t=100  var(white noise)=0.99  var(random walk)=  101.4  sd=10.07
t=400  var(white noise)=1.02  var(random walk)=  397.4  sd=19.94
```

White noise có phương sai ≈ 1 ở mọi thời điểm; phương sai của random walk bám theo `t`. Random walk là chuỗi **non-stationary** kinh điển, và là lý do "z-score giá so với trung bình dài hạn" vô nghĩa: không có trung bình dài hạn nào cả.

> **Common misconception:** "Giá này giảm nhiều rồi, sắp quay về mức trung bình." Với random walk, dự báo tốt nhất cho giá ngày mai là giá hôm nay. Những lần giảm trong quá khứ không nói gì về hướng đi tương lai.

---

## 5. Spurious regression: cái bẫy khi hồi quy trên mức giá

Hồi quy một random walk lên một random walk *độc lập* khác, và OLS (topic 16) rất thường báo một hệ số góc "có ý nghĩa thống kê" cùng R² khá. Granger và Newbold đã mô tả hiện tượng này năm 1974. Kiểm định t thông thường giả định phần dư dừng; với hai chuỗi có xu hướng, phần dư tự nó là một random walk và sai số chuẩn bị tính nhỏ hơn thực tế rất nhiều.

```python
import numpy as np
import statsmodels.api as sm

rng = np.random.default_rng(42)
n, trials = 500, 1000
hits_levels, hits_diffs, r2_levels = 0, 0, []

for _ in range(trials):
    x = rng.normal(size=n).cumsum()          # two INDEPENDENT random walks
    y = rng.normal(size=n).cumsum()
    fit = sm.OLS(y, sm.add_constant(x)).fit()
    r2_levels.append(fit.rsquared)
    hits_levels += fit.pvalues[1] < 0.05
    fit_d = sm.OLS(np.diff(y), sm.add_constant(np.diff(x))).fit()
    hits_diffs += fit_d.pvalues[1] < 0.05

print(f"levels:      'significant' slope in {hits_levels / trials:.1%} of trials, "
      f"median R^2 = {np.median(r2_levels):.2f}")
print(f"differences: 'significant' slope in {hits_diffs / trials:.1%} of trials")
```

```text
levels:      'significant' slope in 90.6% of trials, median R^2 = 0.18
differences: 'significant' slope in 4.9% of trials
```

Hai chuỗi **không hề** liên quan đến nhau, vậy mà hồi quy trên mức giá "có ý nghĩa ở mức 5%" trong 90.6% số lần thử. Trên sai phân (lợi suất) tỷ lệ dương tính giả là 4.9% — đúng như một kiểm định 5% phải cho.

Vì vậy R² 0.9 trong notebook BTC/ETH tự nó chứng minh rất ít. Hoặc làm việc với lợi suất, hoặc kiểm định đúng cách xem hai mức giá có một tổ hợp dừng chung hay không — **cointegration**, topic 29.

> **Góc phỏng vấn:** "Hai chuỗi giá có tương quan 0.95. Có trade spread được không?" Tương quan của mức giá không phải bằng chứng về một quan hệ ổn định. Hãy hỏi spread có dừng không (kiểm định cointegration), nó hành xử ra sao ngoài mẫu, và tương quan của *lợi suất* là bao nhiêu.

---

## 6. Autocorrelation: chuỗi liên hệ với chính quá khứ của nó

**Autocorrelation ở lag k** là tương quan giữa `x_t` và `x_{t−k}`:

```text
ρ_k = Σ_t (x_t − x̄)(x_{t−k} − x̄) / Σ_t (x_t − x̄)²
```

Tính tay với `x = [2, 4, 3, 5, 6]`: trung bình là 4, độ lệch `d = [−2, 0, −1, 1, 2]`.

```text
tử số (lag 1) = (0)(−2) + (−1)(0) + (1)(−1) + (2)(1) = 0 + 0 − 1 + 2 = 1
mẫu số        = 4 + 0 + 1 + 1 + 4 = 10
ρ_1 = 1 / 10 = 0.1
```

```python
import numpy as np
from statsmodels.tsa.stattools import acf

x = np.array([2.0, 4.0, 3.0, 5.0, 6.0])
d = x - x.mean()
r1 = (d[1:] * d[:-1]).sum() / (d * d).sum()
print("mean =", x.mean(), " deviations =", d)
print("lag-1 autocorrelation by hand :", round(r1, 4))
print("statsmodels acf               :", np.round(acf(x, nlags=1), 4))
```

```text
mean = 4.0  deviations = [-2.  0. -1.  1.  2.]
lag-1 autocorrelation by hand : 0.1
statsmodels acf               : [1.  0.1]
```

`acf` luôn trả về lag 0 (bằng 1) đầu tiên. **ACF** (autocorrelation function) là danh sách `ρ_1, ρ_2, …`, thường vẽ thành biểu đồ cột.

ACF nói gì với một quant:

- **Lợi suất có ρ_1 > 0**: momentum ở khung thời gian đó; **ρ_1 < 0**: đảo chiều ngắn hạn. Với tài sản thanh khoản ở tần suất ngày, tự tương quan của lợi suất thường rất nhỏ.
- **Bid–ask bounce**: giá khớp nhảy qua lại giữa bid và ask, tạo ra tự tương quan lag 1 *âm* trong lợi suất tick dù không có tín hiệu thật nào.
- **Lợi suất bình phương hoặc trị tuyệt đối** tự tương quan rất mạnh: đó là volatility clustering, chủ đề của topic 19.

Với white noise độ dài `n`, mỗi autocorrelation mẫu xấp xỉ phân phối chuẩn với độ lệch chuẩn `1/sqrt(n)`, nên **dải 95% thông thường là ±1.96/sqrt(n)**. Với 2000 quan sát là ±0.044. Cột nào vượt dải đáng để xem — nhưng với 40 lag bạn kỳ vọng khoảng hai cột vượt ra chỉ do may rủi.

**Kiểm định Ljung–Box** kiểm tra nhiều lag cùng lúc. Giả thuyết không (null hypothesis): "không có tự tương quan tới lag m". p-value nhỏ nghĩa là chuỗi không phải white noise.

---

## 7. PACF và cách đọc mẫu hình ACF/PACF

**PACF** (partial autocorrelation function — tự tương quan riêng phần) ở lag k là tương quan giữa `x_t` và `x_{t−k}` *sau khi loại bỏ ảnh hưởng của các lag ở giữa*. Nếu `x_t` chỉ phụ thuộc `x_{t−1}`, thì khi đã biết `x_{t−1}`, `x_{t−2}` không mang thêm thông tin, nên PACF ở lag 2 xấp xỉ 0 dù ACF ở lag 2 thì không.

Hai quá trình để so sánh (cả hai đều dùng ở topic 19):

```text
AR(1):  x_t = 0.6·x_{t−1} + ε_t       ACF giảm dần 0.6, 0.36, 0.216, …   PACF tắt sau lag 1
MA(1):  x_t = ε_t + 0.6·ε_{t−1}       ACF tắt sau lag 1                   PACF giảm dần (đổi dấu)
```

```python
import numpy as np
from statsmodels.tsa.stattools import acf, pacf
from statsmodels.stats.diagnostic import acorr_ljungbox

rng = np.random.default_rng(42)
n = 2000
eps = rng.normal(size=n)

ar1 = np.zeros(n)                       # AR(1): x_t = 0.6 x_{t-1} + eps_t
for t in range(1, n):
    ar1[t] = 0.6 * ar1[t - 1] + eps[t]

ma1 = eps.copy()                        # MA(1): x_t = eps_t + 0.6 eps_{t-1}
ma1[1:] += 0.6 * eps[:-1]

print(f"95% band for white noise: +/-{1.96 / np.sqrt(n):.3f}")
for name, s in [("white", eps), ("AR(1)", ar1), ("MA(1)", ma1)]:
    print(f"{name:<6} ACF  lags1-4: {np.round(acf(s, nlags=4)[1:], 3)}")
    print(f"{name:<6} PACF lags1-4: {np.round(pacf(s, nlags=4)[1:], 3)}")

lb = acorr_ljungbox(eps, lags=[10])
print("Ljung-Box white noise p-value:", round(float(lb["lb_pvalue"].iloc[0]), 3))
lb = acorr_ljungbox(ar1, lags=[10])
print(f"Ljung-Box AR(1)       p-value: {float(lb['lb_pvalue'].iloc[0]):.1e}")
```

```text
95% band for white noise: +/-0.044
white  ACF  lags1-4: [ 0.037  0.005 -0.009  0.008]
white  PACF lags1-4: [ 0.037  0.004 -0.009  0.009]
AR(1)  ACF  lags1-4: [0.621 0.372 0.217 0.128]
AR(1)  PACF lags1-4: [ 0.622 -0.023 -0.009  0.004]
MA(1)  ACF  lags1-4: [ 0.465  0.017 -0.003  0.008]
MA(1)  PACF lags1-4: [ 0.465 -0.254  0.143 -0.071]
Ljung-Box white noise p-value: 0.411
Ljung-Box AR(1)       p-value: 1.4e-249
```

Đối chiếu lý thuyết: ACF của AR(1) phải là `0.6, 0.36, 0.216, 0.13` — mẫu cho `0.621, 0.372, 0.217, 0.128`. ACF lag 1 của MA(1) phải là `θ / (1 + θ²) = 0.6 / 1.36 = 0.441`; mẫu cho 0.465, nằm trong mức nhiễu. Ljung–Box không bác bỏ với white noise (p = 0.411) và bác bỏ áp đảo với AR(1).

| Mẫu hình | ACF | PACF | Gợi ý |
|---|---|---|---|
| White noise | Tất cả trong dải | Tất cả trong dải | Không có gì để mô hình hoá ở trung bình |
| AR(p) | Giảm dần | Tắt sau lag p | Mô hình tự hồi quy |
| MA(q) | Tắt sau lag q | Giảm dần | Mô hình trung bình trượt |
| Random walk (mức giá) | Giảm rất chậm, gần tuyến tính từ ~1 | Cột lớn ở lag 1 | Lấy sai phân trước |

---

## 8. Kiểm định unit root: ADF

Random walk được gọi là có **unit root** (nghiệm đơn vị): trong `x_t = φ·x_{t−1} + ε_t`, hệ số `φ = 1`. Với `|φ| < 1` chuỗi dừng và cú sốc phai dần; với `φ = 1` cú sốc tồn tại vĩnh viễn.

Kiểm định **Augmented Dickey–Fuller (ADF)** viết lại mô hình thành

```text
Δx_t = α + γ·x_{t−1} + (các số hạng Δx trễ) + ε_t        với γ = φ − 1
H0: γ = 0  (unit root, không dừng)     H1: γ < 0  (dừng)
```

Phần "augmented" thêm các sai phân trễ để hấp thụ tự tương quan; `autolag="AIC"` chọn số lượng. Thống kê kiểm định được so với giá trị tới hạn Dickey–Fuller đặc biệt (không phải bảng t thông thường). **Càng âm = càng nhiều bằng chứng chuỗi dừng.**

Kiểm định **KPSS** đảo ngược giả thuyết: null của nó là "dừng". Dùng cả hai là cách kiểm tra chéo tốt.

| Kết quả ADF | Kết quả KPSS | Cách đọc |
|---|---|---|
| Bác bỏ unit root (p < 0.05) | Không bác bỏ tính dừng | Dừng |
| Không bác bỏ | Bác bỏ tính dừng | Unit root — lấy sai phân |
| Bác bỏ | Bác bỏ | Mơ hồ: gần unit root, có break, hoặc phương sai thay đổi |
| Không bác bỏ | Không bác bỏ | Quá ít dữ liệu để kết luận |

```python
import warnings
import numpy as np
from statsmodels.tsa.stattools import adfuller, kpss

warnings.filterwarnings("ignore")        # kpss warns when its p-value hits the table edge
rng = np.random.default_rng(42)
n = 1000

log_price = np.log(100) + rng.normal(0.0003, 0.01, size=n).cumsum()   # random walk with drift
returns = np.diff(log_price)
slow_ar = np.zeros(250)                   # stationary but slow: x_t = 0.95 x_{t-1} + eps_t
for t in range(1, 250):
    slow_ar[t] = 0.95 * slow_ar[t - 1] + rng.normal()

for name, s in [("log price", log_price), ("log returns", returns), ("AR(0.95), n=250", slow_ar)]:
    stat, pvalue, usedlag, nobs, crit, _ = adfuller(s, autolag="AIC")
    k_stat, k_p, _, _ = kpss(s, regression="c", nlags="auto")
    print(f"{name:<16} ADF stat={stat:6.2f} p={pvalue:.3f} (5% crit {crit['5%']:.2f}) | KPSS p={k_p:.3f}")
```

```text
log price        ADF stat= -2.84 p=0.053 (5% crit -2.86) | KPSS p=0.010
log returns      ADF stat=-28.91 p=0.000 (5% crit -2.86) | KPSS p=0.100
AR(0.95), n=250  ADF stat= -3.59 p=0.006 (5% crit -2.87) | KPSS p=0.023
```

Đọc trung thực:

- **Log giá**: ADF p = 0.053 — không bác bỏ, nhưng sát nút. Một random walk đơn lẻ có thể trông lưng chừng do ngẫu nhiên. KPSS bác bỏ tính dừng (p = 0.010). Gộp lại: coi nó có unit root.
- **Log return**: ADF âm rất sâu và KPSS không bác bỏ (statsmodels chặn p-value của KPSS ở 0.10 kèm cảnh báo, nên "0.100" nghĩa là "từ 0.10 trở lên"). Dừng.
- **AR(0.95)**: thật sự dừng, ADF đồng ý, nhưng KPSS bác bỏ. Với `φ = 0.95` half-life (chu kỳ bán rã) của một cú sốc là `ln(0.5) / ln(0.95) ≈ 13.5` bước, và 250 điểm không phải nhiều dữ liệu. Đây là hàng "mơ hồ" trong bảng.

### Power: ADF bắt được chuỗi dừng thường xuyên đến đâu?

Lặp kiểm định 300 lần cho mỗi ô trên các đường AR(1) và đếm tỷ lệ bác bỏ ở mức 5%:

```python
import numpy as np
from statsmodels.tsa.stattools import adfuller

rng = np.random.default_rng(42)

def ar_path(phi, n):
    x = np.zeros(n)
    e = rng.normal(size=n)
    for t in range(1, n):
        x[t] = phi * x[t - 1] + e[t]
    return x

trials = 300
for phi in [1.0, 0.99, 0.95, 0.8]:
    row = []
    for n in [100, 250, 1000]:
        rejected = sum(adfuller(ar_path(phi, n), autolag="AIC")[1] < 0.05 for _ in range(trials))
        row.append(f"n={n:<5}{rejected / trials:6.1%}")
    print(f"phi={phi:<5}", "   ".join(row))
```

```text
phi=1.0   n=100    6.0%   n=250    5.0%   n=1000   6.0%
phi=0.99  n=100    7.7%   n=250    6.0%   n=1000  33.3%
phi=0.95  n=100   15.3%   n=250   53.0%   n=1000 100.0%
phi=0.8   n=100   82.0%   n=250   98.7%   n=1000 100.0%
```

- Với `φ = 1` (unit root thật) ADF bác bỏ khoảng 5% số lần — đúng tỷ lệ dương tính giả nó được thiết kế để có.
- Với `φ = 0.95` và 100 quan sát, nó chỉ phát hiện tính dừng 15% số lần. **Không bác bỏ không phải bằng chứng có unit root**; thường chỉ có nghĩa là "chưa đủ dữ liệu".
- Một spread hồi quy về trung bình chậm (`φ = 0.99`) gần như không phân biệt được với random walk, kể cả với 1000 điểm.

> **Common misconception:** "p-value của ADF là 0.20, vậy chuỗi là random walk." ADF chỉ có thể *bác bỏ* unit root. p-value lớn nghĩa là "không có bằng chứng nghiêng về bên nào ở cỡ mẫu này".

---

## 9. Lấy sai phân và bậc tích hợp

Nếu chuỗi có unit root, hãy lấy **sai phân bậc một** `Δx_t = x_t − x_{t−1}`. Với log giá, đó chính là log return. Chuỗi trở nên dừng sau một lần sai phân là **integrated of order 1** (tích hợp bậc 1), viết **I(1)**; chuỗi dừng là I(0). Giá thường là I(1), lợi suất là I(0).

Các biến đổi khác:

- **Lấy log trước, rồi sai phân**: biến tăng trưởng nhân thành các bước cộng và ổn định phương sai.
- **Sai phân mùa vụ** `x_t − x_{t−s}`: loại bỏ mẫu hình lặp lại mỗi `s` bước (ví dụ cùng phút đó của hôm qua).
- **Fractional differencing** (sai phân phân số, topic 31): sai phân với bậc `d` nằm giữa 0 và 1, làm chuỗi dừng mà giữ được nhiều "trí nhớ" hơn sai phân đầy đủ.

### Đừng sai phân quá tay

Sai phân một chuỗi vốn đã dừng sẽ thêm vào cấu trúc vốn không có. Nếu `x_t` là white noise, thì `Δx_t = ε_t − ε_{t−1}` là MA(1) với tự tương quan lag 1 bằng `−1/2` và **phương sai gấp đôi**:

```text
Var(ε_t − ε_{t−1}) = σ² + σ² = 2σ²
Cov(Δx_t, Δx_{t−1}) = Cov(ε_t − ε_{t−1}, ε_{t−1} − ε_{t−2}) = −σ²
ρ_1 = −σ² / 2σ² = −0.5
```

```python
import numpy as np
from statsmodels.tsa.stattools import acf

rng = np.random.default_rng(42)
returns = rng.normal(0, 0.01, size=5000)        # already stationary, no autocorrelation
over = np.diff(returns)                         # differencing it AGAIN

print("ACF lag 1, returns            :", round(acf(returns, nlags=1)[1], 3))
print("ACF lag 1, differenced returns:", round(acf(over, nlags=1)[1], 3))
print("variance ratio diff/original  :", round(over.var() / returns.var(), 3))
```

```text
ACF lag 1, returns            : 0.027
ACF lag 1, differenced returns: -0.479
variance ratio diff/original  : 1.946
```

Tự tương quan lag 1 âm mạnh, gần −0.5 sau khi sai phân là dấu hiệu kinh điển cho thấy bạn đã sai phân thừa một lần.

---

## 10. Moving average: bộ làm mượt hay tín hiệu

Hai loại moving average bạn sẽ cài đặt liên tục:

```text
SMA_n(t) = (x_t + x_{t−1} + … + x_{t−n+1}) / n
EMA(t)   = α·x_t + (1 − α)·EMA(t−1)          α = 2 / (span + 1)
```

**SMA** (simple moving average) đặt trọng số bằng nhau cho `n` điểm cuối và quên đột ngột các điểm cũ hơn. **EMA** (exponential moving average) đặt trọng số lớn hơn cho điểm gần đây và giảm mượt; nó chỉ cần EMA trước đó, nên mỗi lần cập nhật là O(1) — lý tưởng cho dữ liệu thị trường dạng streaming.

Tính tay, giá `10, 11, 12, 13, 20`, cửa sổ/span 3, nên `α = 2/4 = 0.5`:

```text
SMA3 at t=4: (12 + 13 + 20) / 3 = 15
EMA:  10 → 0.5·11 + 0.5·10 = 10.5 → 11.25 → 12.125 → 0.5·20 + 0.5·12.125 = 16.0625
```

```python
import pandas as pd

px = pd.Series([10.0, 11.0, 12.0, 13.0, 20.0])
out = pd.DataFrame({
    "price": px,
    "sma3": px.rolling(3).mean(),                       # trailing window: t-2, t-1, t
    "ema3": px.ewm(span=3, adjust=False).mean(),        # alpha = 2 / (3 + 1) = 0.5
    "centered3": px.rolling(3, center=True).mean(),     # uses t+1: LOOK-AHEAD
})
print(out.round(4))
```

```text
   price  sma3     ema3  centered3
0   10.0   NaN  10.0000        NaN
1   11.0   NaN  10.5000       11.0
2   12.0  11.0  11.2500       12.0
3   13.0  12.0  12.1250       15.0
4   20.0  15.0  16.0625        NaN
```

Nhìn hàng 3 của `centered3`: giá trị là 15, vì nó đã bao gồm cú nhảy lên 20 xảy ra ở hàng 4. Cửa sổ căn giữa thì ổn khi *mô tả* lịch sử trên biểu đồ, nhưng là thảm hoạ khi dùng làm feature hay tín hiệu: đó là **look-ahead bias** (topic 35).

Thêm hai chi tiết: `adjust=False` cho công thức đệ quy ở trên; mặc định của pandas `adjust=True` đánh lại trọng số các giá trị đầu nên vài điểm EMA đầu tiên sẽ khác. Và mọi trung bình trượt kiểu trailing đều **trễ** so với dữ liệu: SMA độ dài `n` có tâm nằm khoảng `(n − 1)/2` bar trong quá khứ.

### Bộ làm mượt hay tín hiệu

- Như một **bộ làm mượt**, moving average ước lượng mức hay xu hướng cục bộ, ví dụ để khử xu hướng một chuỗi, hoặc ước lượng trung bình thay đổi chậm để tính z-score cho một spread *dừng*.
- Như một **tín hiệu**, điểm cắt nhau của moving average nhanh và chậm là quy tắc trend-following kinh điển (topic 28). Làm mượt một random walk không khiến nó dự đoán được; tín hiệu chỉ hiệu quả nếu chuỗi thật sự có xu hướng.

---

## 11. Tính mùa vụ và mẫu hình trong ngày

**Seasonality** (tính mùa vụ) là mẫu hình lặp lại theo lịch: giờ trong ngày, ngày trong tuần, tháng, ngày đáo hạn hợp đồng. Trong dữ liệu thị trường, mạnh nhất là mẫu hình trong ngày:

- Khối lượng và volatility cổ phiếu thường có **hình chữ U** trong phiên: cao sau khi mở cửa, trầm lắng quanh trưa, cao trở lại về cuối phiên và phiên đấu giá đóng cửa.
- Crypto giao dịch 24/7 nhưng vẫn có mẫu hình quanh phiên châu Âu và Mỹ, và quanh các sự kiện định kỳ như thanh toán funding của perpetual swap (topic 23; chu kỳ tuỳ sàn và tuỳ hợp đồng — hãy kiểm tra contract spec).
- Các bản tin vĩ mô (công bố vào giờ cố định) gây ra những đỉnh volatility có thể đoán trước.

Bỏ qua tính mùa vụ khiến ước lượng volatility hay cảnh báo bất thường sai vào những giờ cụ thể: một "cú tăng vọt" lúc 09:31 có thể hoàn toàn bình thường.

Mô phỏng dưới đây cho lợi suất một phút một profile volatility hình chữ U, rồi khôi phục nó bằng `groupby` theo giờ trong ngày.

```python
import numpy as np
import pandas as pd

rng = np.random.default_rng(42)
days = pd.bdate_range("2026-03-02", periods=40)
minutes = pd.timedelta_range("09:30:00", "15:59:00", freq="1min")   # 390 one-minute bars
idx = pd.DatetimeIndex([d + m for d in days for m in minutes])

# U-shaped intraday volatility: high at the open and close, quiet at lunch
u = np.linspace(-1, 1, len(minutes))
vol_profile = 0.0004 * (1 + 2 * u**2)
ret = pd.Series(rng.normal(0, np.tile(vol_profile, len(days))), index=idx)

by_half_hour = ret.abs().groupby(ret.index.floor("30min").time).mean()
print((by_half_hour * 1e4).round(2).to_string())       # mean |return| in basis points

# remove the pattern: estimate the time-of-day profile on the FIRST 20 days only,
# then divide the LAST 20 days by it (no look-ahead)
train, test = ret[ret.index < days[20]], ret[ret.index >= days[20]]
profile = train.abs().groupby(train.index.time).mean()
scaled = test / profile.reindex(test.index.time).to_numpy()
check = scaled.abs().groupby(scaled.index.floor("30min").time).mean()
print("test days after scaling, by half hour: min", round(check.min(), 2), "max", round(check.max(), 2))
```

```text
09:30:00    8.43
10:00:00    6.89
10:30:00    5.54
11:00:00    4.74
11:30:00    3.80
12:00:00    3.24
12:30:00    3.13
13:00:00    3.43
13:30:00    3.79
14:00:00    4.67
14:30:00    5.72
15:00:00    7.20
15:30:00    8.65
test days after scaling, by half hour: min 0.99 max 1.08
```

Trung bình trị tuyệt đối lợi suất thô chênh gần 3 lần giữa giờ trưa và cuối phiên. Sau khi chia cho profile ước lượng trên các ngày *trước đó*, mọi nửa giờ đều xấp xỉ 1. Dữ liệu thật còn cần xử lý múi giờ cẩn thận (giờ địa phương của sàn, đổi giờ mùa hè) và loại các phiên nửa ngày.

> **Try it yourself:** thay profile bằng profile ước lượng trên cả 40 ngày rồi áp vào 20 ngày cuối. Con số trông đẹp hơn một chút — vì bạn đã làm rò rỉ giai đoạn test vào ước lượng.

---

## 12. Checklist tính dừng cho pipeline feature

Trước khi một chuỗi trở thành đầu vào của mô hình hay tín hiệu, hãy đi qua danh sách này. Nó thuộc về thư viện nghiên cứu dùng chung, không phải từng notebook riêng lẻ.

```text
chuỗi thô ──> log? ──> sai phân / tỷ số / spread ──> kiểm tra ADF + KPSS ──> kiểm tra ACF
     │                                                                          │
     └── không bao giờ đưa mức giá thô vào mô hình giả định tính dừng ──────────┘
```

1. **Mức hay thay đổi?** Dùng lợi suất, log return, spread, tỷ số hoặc z-score của đại lượng dừng — không dùng giá thô.
2. **Kiểm định, đừng giả định:** ADF và KPSS cùng nhau; nhớ power thấp với chuỗi ngắn hoặc hồi quy chậm.
3. **Xem ACF** của chuỗi đã biến đổi và của bình phương nó.
4. **Chỉ dùng cửa sổ trailing** cho thống kê rolling; dịch tín hiệu một bar trước khi nhân với lợi suất.
5. **Loại bỏ mùa vụ đã biết** bằng profile ước lượng từ dữ liệu quá khứ.
6. **Để ý thay đổi regime:** chuỗi có thể dừng trong từng regime mà vẫn dịch chuyển giữa các regime (topic 35).

| Câu hỏi từ researcher | Bạn kiểm tra gì |
|---|---|
| "Z-score cái này được không?" | Chuỗi có dừng không? Nếu không, z-score thay đổi của nó hoặc một spread cointegrated |
| "Sao R² hồi quy của mình cao thế?" | Hai vế có phải mức giá có xu hướng không? Spurious regression |
| "Tự tương quan này có thật không?" | Có vượt ±1.96/sqrt(n) không? Ljung–Box? Bid–ask bounce? |
| "Sao feature của mình hết hiệu quả khi chạy live?" | Look-ahead trong cửa sổ, hoặc quá trình đã thay đổi |

---

## 13. Bài tập thực hành

### Bài 1 — Simple return và log return tính tay

Giá: 50 → 55 → 44. Tính cả hai simple return, cả hai log return, và tổng lợi suất theo mỗi cách.

**Đáp án:** Simple: `55/50 − 1 = +10%`, `44/55 − 1 = −20%`; tổng `44/50 − 1 = −12%` (kiểm tra: `1.1 × 0.8 − 1 = −0.12`). Log: `ln(1.1) = 0.09531`, `ln(0.8) = −0.22314`; tổng `−0.12783 = ln(0.88)`. Chạy bằng pandas in ra `simple: [0.1, -0.2]`, `log: [0.09531, -0.22314]`, `total simple: -0.12  total log: -0.12783`.

### Bài 2 — Random walk đi xa đến đâu?

Một log giá hành xử như random walk với volatility ngày 2%. Độ lệch chuẩn của log return 25 ngày và 100 ngày là bao nhiêu?

**Đáp án:** `sd = σ·sqrt(t)`: `2% × sqrt(25) = 10%` và `2% × sqrt(100) = 20%`. Gấp bốn khung thời gian, gấp đôi độ phân tán — đúng quy luật `sqrt(t)` trong mô phỏng 10.000 đường (sd 10.07 ở t = 100, 19.94 ở t = 400 với σ = 1).

### Bài 3 — Tự tương quan lag 1 tính tay

Tính `ρ_1` cho `x = [1, 3, 2, 4]`.

**Đáp án:** Trung bình 2.5, độ lệch `[−1.5, 0.5, −0.5, 1.5]`. Tử số: `(0.5)(−1.5) + (−0.5)(0.5) + (1.5)(−0.5) = −0.75 − 0.25 − 0.75 = −1.75`. Mẫu số: `2.25 + 0.25 + 0.25 + 2.25 = 5`. `ρ_1 = −0.35`; `acf(np.array([1.0, 3.0, 2.0, 4.0]), nlags=1)[1]` in ra `-0.35`.

### Bài 4 — Đọc kết quả kiểm định

Một chuỗi spread cho thống kê ADF −1.2 (p = 0.67) và KPSS p = 0.01. Bạn kết luận gì và làm gì tiếp?

**Đáp án:** ADF không bác bỏ được unit root và KPSS bác bỏ tính dừng — cả hai cùng chỉ ra không dừng. Đừng trade hồi quy về trung bình trên spread này như hiện tại. Tiếp theo: lấy sai phân (nếu bạn chỉ cần một feature dừng), hoặc xem lại hedge ratio và kiểm định cointegration đúng cách (topic 29). Cũng kiểm tra xem có structural break nào giải thích được không.

### Bài 5 — Debug tín hiệu moving average

```python
df["ma"] = df["close"].rolling(20, center=True).mean()
df["signal"] = (df["close"] > df["ma"]).astype(int)
df["pnl"] = df["signal"] * df["ret"]
```

Tìm hai bug và cho thấy tác động của chúng trên một random walk.

**Đáp án:** (1) `center=True` dùng 10 bar tiếp theo để tính trung bình hôm nay. (2) Tín hiệu ở bar `t` được nhân với lợi suất *của chính bar t*, vốn đã xảy ra trong lúc tín hiệu được hình thành; hãy giao dịch ở bar kế tiếp với `signal.shift(1)`. Trên một random walk mô phỏng (nơi không chiến lược nào có lợi thế):

```python
import numpy as np
import pandas as pd

rng = np.random.default_rng(42)
close = pd.Series(100 * np.exp(rng.normal(0, 0.01, 5000).cumsum()))
df = pd.DataFrame({"close": close, "ret": close.pct_change()})

# buggy: centered window + same-bar return
ma_bad = df["close"].rolling(20, center=True).mean()
pnl_bad = ((df["close"] > ma_bad).astype(int) * df["ret"]).sum()

# fixed: trailing window, trade on the NEXT bar's return
ma = df["close"].rolling(20).mean()
signal = (df["close"] > ma).astype(int)
pnl_ok = (signal.shift(1) * df["ret"]).sum()

print(f"buggy total return (sum): {pnl_bad:.3f}")
print(f"fixed total return (sum): {pnl_ok:.3f}")
```

```text
buggy total return (sum): 7.466
fixed total return (sum): 0.002
```

Phiên bản lỗi "kiếm" được tổng lợi suất 7.47 (747%) từ nhiễu thuần tuý; phiên bản đã sửa gần như không kiếm được gì, đúng như phải thế.

### Bài 6 — Cập nhật EMA

Một EMA span 9 đang ở mức 100. Giá tiếp theo là 105. EMA mới bằng bao nhiêu?

**Đáp án:** `α = 2 / (9 + 1) = 0.2`, nên `EMA = 0.2 × 105 + 0.8 × 100 = 101`. `pd.Series([100.0, 105.0]).ewm(span=9, adjust=False).mean().iloc[-1]` in ra `101.0`.

### Bài 7 — Phỏng vấn: hedge với R² 0.9

"Mình hồi quy giá ETH theo giá BTC trong hai năm, được R² = 0.9 và hệ số góc 0.05. Dùng 0.05 làm hedge ratio được không?"

**Đáp án:** Với bằng chứng đó thì không. Hồi quy hai mức giá có xu hướng tạo ra fit giả (90.6% dương tính giả trong mô phỏng). Hãy ước lượng hedge ratio trên lợi suất nếu cần hedge rủi ro, hoặc chạy kiểm định cointegration (Engle–Granger: hồi quy mức giá, rồi ADF phần dư với giá trị tới hạn phù hợp) nếu bạn muốn một spread hồi quy về trung bình. Kiểm chứng ngoài mẫu và theo dõi hệ số theo thời gian.

### Bài 8 — Thiết kế: cảnh báo khối lượng có tính đến mùa vụ

Team vận hành muốn cảnh báo khi khối lượng một phút "cao bất thường". Thiết kế sao cho nó không kêu mỗi sáng lúc mở cửa.

**Đáp án:** Dựng profile theo giờ trong ngày: với mỗi phút của phiên, lấy median khối lượng của N ngày trước đó (chỉ trailing, loại phiên nửa ngày và ngày lễ). Tính `ratio = volume / profile[minute]` và cảnh báo khi ratio vượt ngưỡng trong vài phút liên tiếp. Lưu profile theo từng mã, làm mới mỗi đêm, xử lý múi giờ của sàn và đổi giờ mùa hè, và log ratio để tinh chỉnh ngưỡng.

---

## 14. Tóm tắt

- Mô hình hoá **lợi suất**, không phải giá: log return cộng được theo thời gian, simple return cộng được trong danh mục.
- **Stationary** = trung bình, phương sai và cấu trúc lag không đổi. Giá thì không; lợi suất thì xấp xỉ (nhưng volatility co cụm).
- **Random walk** là tổng dồn của white noise; phương sai tăng theo `t`, nên không có trung bình dài hạn để quay về.
- Hồi quy một mức giá có xu hướng lên một mức giá khác cho ý nghĩa thống kê **giả**; hãy dùng lợi suất hoặc kiểm định cointegration.
- **ACF/PACF** cho thấy cấu trúc tự tương quan; dải ±1.96/sqrt(n) và kiểm định Ljung–Box tách tín hiệu khỏi nhiễu.
- **ADF** (null: unit root) và **KPSS** (null: dừng) bổ sung cho nhau; ADF có power thấp với chuỗi ngắn hoặc hồi quy chậm.
- Sai phân một lần để loại unit root; ACF lag 1 gần −0.5 nghĩa là bạn đã sai phân thừa.
- Moving average là bộ làm mượt hoặc tín hiệu; dùng cửa sổ **trailing** và dịch tín hiệu để tránh look-ahead. Loại bỏ mùa vụ bằng profile ước lượng từ quá khứ.

### Thuật ngữ chính

| Thuật ngữ | Nghĩa đơn giản |
|---|---|
| Log return | `ln(P_t / P_{t−1})`; cộng dồn được theo thời gian |
| Stationarity | Thống kê (trung bình, phương sai, cấu trúc lag) không đổi theo thời gian |
| White noise | Các cú sốc không tương quan, trung bình 0, phương sai không đổi |
| Random walk | Tổng dồn của white noise; phương sai tăng theo thời gian |
| Unit root | `φ = 1` trong `x_t = φx_{t−1} + ε_t`; cú sốc không bao giờ phai |
| Spurious regression | Fit "có ý nghĩa" giữa các chuỗi có xu hướng không liên quan |
| ACF / PACF | Tương quan với lag của chính nó; PACF loại các lag ở giữa |
| ADF test | Kiểm định với null "unit root"; thống kê rất âm → dừng |
| I(1) | Trở nên dừng sau một lần sai phân |
| EMA | Trung bình trượt với trọng số giảm theo hàm mũ, `α = 2/(span+1)` |

### Đọc thêm

- Rob J Hyndman & George Athanasopoulos, *Forecasting: Principles and Practice* (miễn phí trực tuyến) — tính dừng, sai phân, ACF.
- Ruey S. Tsay, *Analysis of Financial Time Series* — lợi suất, unit root và ứng dụng tài chính.
- Tài liệu statsmodels cho `adfuller`, `kpss`, `acf` và `pacf`.

**Tiếp theo:** topic 19 xây mô hình trên chuỗi dừng — ARIMA cho trung bình và GARCH cho volatility.
