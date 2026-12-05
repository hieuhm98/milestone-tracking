# ARIMA, GARCH & volatility

## 1. Vì sao quant developer cần nắm chủ đề này

Team risk muốn mọi chiến lược được định cỡ (sizing) để chạy ở khoảng 10% volatility theo năm. Nghĩa là mỗi sáng, trước giờ mở cửa, một job phải trả lời một câu hỏi cho từng công cụ: **ngày mai nó sẽ biến động đến mức nào?** Nếu job dùng trung bình một năm, nó vẫn sẽ định cỡ vị thế cho một thị trường yên ả khi cú sập đã diễn ra được hai tuần. Nếu nó phản ứng với từng tick, vị thế sẽ bị xoay vòng liên tục và chi phí sẽ ăn hết chiến lược.

Dự báo *trung bình* của lợi suất rất khó — topic 18 cho thấy lợi suất gần như white noise. Dự báo *volatility* của chúng thì khả thi hơn nhiều, vì volatility **co cụm** (clustering): ngày yên theo sau ngày yên, ngày dữ dội theo sau ngày dữ dội. Bài này đi qua cả hai nửa:

- **trung bình**: các mô hình AR, MA, ARMA và **ARIMA**, cách fit và dự báo bằng `statsmodels`, và cách chọn bậc bằng tiêu chí thông tin;
- **phương sai**: volatility lịch sử và realised volatility, quy đổi theo năm (annualisation), **EWMA** (RiskMetrics) và **GARCH(1,1)** với thư viện `arch`, và implied volatility khác realised ra sao.

Mọi dữ liệu đều mô phỏng với tham số đã biết để bạn kiểm tra mô hình có tìm lại được sự thật không. Không có gì ở đây là lời khuyên đầu tư.

---

## 2. Mô hình tự hồi quy: AR(1) tính tay

Mô hình **AR(1)** (autoregressive bậc 1) nói giá trị hôm nay bằng một hằng số cộng một phần giá trị hôm qua cộng một cú sốc:

```text
x_t = c + φ·x_{t−1} + ε_t          dừng nếu |φ| < 1
trung bình dài hạn  μ = c / (1 − φ)
dự báo              E[x_{t+1} | x_t] = c + φ·x_t
khoảng cách tới μ   co lại theo hệ số φ mỗi bước
half-life           ln(0.5) / ln(φ)
```

Tính tay với `c = 0.5`, `φ = 0.6`, bắt đầu từ `x = 3`:

```text
μ   = 0.5 / 0.4 = 1.25
h=1 : 0.5 + 0.6 × 3     = 2.30     cách μ 1.05
h=2 : 0.5 + 0.6 × 2.30  = 1.88     cách μ 0.63   (= 0.6 × 1.05)
h=3 : 0.5 + 0.6 × 1.88  = 1.628    cách μ 0.378
```

Dự báo suy giảm theo cấp số nhân về trung bình dài hạn. Đây chính là "mean reversion" (hồi quy về trung bình) mà một pairs trader mong thấy ở spread (topic 29); half-life cho biết một giao dịch thường kéo dài bao lâu.

```python
import numpy as np

c, phi = 0.5, 0.6                      # x_t = c + phi * x_{t-1} + eps_t
mean = c / (1 - phi)
x = 3.0
print(f"long-run mean = {mean:.4f}, half-life = {np.log(0.5) / np.log(phi):.2f} steps")
for h in range(1, 6):
    x = c + phi * x                    # forecast: E[eps] = 0
    print(f"h={h}: forecast = {x:.4f}  gap to mean = {x - mean:.4f}")
```

```text
long-run mean = 1.2500, half-life = 1.36 steps
h=1: forecast = 2.3000  gap to mean = 1.0500
h=2: forecast = 1.8800  gap to mean = 0.6300
h=3: forecast = 1.6280  gap to mean = 0.3780
h=4: forecast = 1.4768  gap to mean = 0.2268
h=5: forecast = 1.3861  gap to mean = 0.1361
```

Mô hình **AR(p)** dùng `p` lag: `x_t = c + φ1·x_{t−1} + … + φp·x_{t−p} + ε_t`. PACF của nó tắt sau lag `p` (topic 18).

---

## 3. Mô hình moving-average và ARMA

Mô hình **MA(q)** (moving-average — khác với moving average dùng để *làm mượt*) viết giá trị hôm nay thành tổ hợp của các *cú sốc* gần đây:

```text
MA(1):      x_t = μ + ε_t + θ·ε_{t−1}
ARMA(1,1):  x_t = c + φ·x_{t−1} + ε_t + θ·ε_{t−1}
```

MA(1) chỉ nhớ đúng một cú sốc, nên dự báo xa hơn một bước chỉ còn là trung bình `μ`, và ACF của nó tắt sau lag 1. Trên thị trường, số hạng MA đến từ đâu? Một nguồn kinh điển là **bid–ask bounce**: giá khớp nhảy qua lại giữa bid và ask, khiến lợi suất tick trông như MA(1) với `θ` âm. Sai phân thừa (topic 18) cũng tạo ra MA(1) với `θ = −1`.

**ARMA(p, q)** kết hợp cả hai: mô hình gọn cho chuỗi có cả hai kiểu trí nhớ. Quy tắc chọn bậc đến từ bảng ACF/PACF ở topic 18, nhưng trên thực tế bạn so vài ứng viên bằng tiêu chí thông tin (mục 5).

| Mô hình | Trí nhớ | Dự báo xa | ACF | PACF |
|---|---|---|---|---|
| AR(1) | Về các *giá trị* quá khứ, phai dần | Suy giảm về trung bình theo cấp số nhân | Giảm dần | Tắt ở lag 1 |
| MA(1) | Về một *cú sốc* quá khứ | Bằng trung bình sau 1 bước | Tắt ở lag 1 | Giảm dần |
| ARMA(1,1) | Cả hai | Suy giảm về trung bình | Giảm dần | Giảm dần |

---

## 4. ARIMA: fit và dự báo với statsmodels

**ARIMA(p, d, q)** = lấy sai phân chuỗi `d` lần, rồi fit ARMA(p, q). Chữ "I" là **integrated** (tích hợp). Giá là I(1), nên ARIMA(p, 1, q) trên log giá chính là ARMA(p, q) trên log return.

Hãy mô phỏng một ARMA(1,1) với `φ = 0.6` và `θ = 0.3`, fit nó, và xem tham số có quay về không.

```python
import numpy as np
from statsmodels.tsa.arima.model import ARIMA

rng = np.random.default_rng(42)
n = 1000
eps = rng.normal(0, 1, n)
x = np.zeros(n)
for t in range(1, n):                  # ARMA(1,1): x_t = 0.6 x_{t-1} + eps_t + 0.3 eps_{t-1}
    x[t] = 0.6 * x[t - 1] + eps[t] + 0.3 * eps[t - 1]

res = ARIMA(x, order=(1, 0, 1)).fit()
print(res.params.round(3))             # const, ar.L1, ma.L1, sigma2

fc = res.get_forecast(steps=3)
print("forecast:", fc.predicted_mean.round(3))
print("95% interval:\n", fc.conf_int(alpha=0.05).round(3))
print("last value:", round(x[-1], 3))
print("std errors:", np.round(res.bse, 3))
```

```text
[-0.094  0.587  0.401  0.968]
forecast: [1.193 0.663 0.351]
95% interval:
 [[-0.735  3.122]
 [-2.048  3.373]
 [-2.582  3.283]]
last value: 1.522
std errors: [0.106 0.032 0.035 0.042]
```

Đọc kết quả:

- `ar.L1 = 0.587` gần với giá trị thật 0.6. `ma.L1 = 0.401` xa 0.3 hơn mức sai số chuẩn gợi ý; ước lượng AR và MA tương quan với nhau và một mẫu 1000 điểm có thể lệch. `sigma2 = 0.968` ước lượng phương sai cú sốc (thật là 1).
- Dự báo bắt đầu ở 1.193 và suy giảm về trung bình (khoảng 0). **Khoảng tin cậy 95% nở rộng** theo horizon và nhanh chóng tiến tới độ phân tán vô điều kiện của chuỗi. Với lợi suất, đây là thông điệp trung thực: quá một hai bước, dự báo trung bình gần như không mang thông tin.

> **Common misconception:** "ARIMA dự báo được giá." ARIMA trên log giá với `d = 1` dự báo *lợi suất* như một ARMA, rồi cộng dồn lại. Nếu lợi suất là white noise, dự báo giá chỉ đơn giản là giá hôm nay — với khoảng tin cậy nở rộng theo `sqrt(h)`.

---

## 5. Chọn bậc: AIC, BIC và kiểm tra phần dư

Nhiều tham số hơn luôn fit mẫu tốt hơn, nên bạn cần một khoản phạt. Hai **tiêu chí thông tin** chuẩn, với `k` là số tham số, `n` số quan sát và `L` là likelihood cực đại:

```text
AIC = 2k − 2·ln(L)
BIC = k·ln(n) − 2·ln(L)          lower is better for both
```

Khoản phạt `ln(n)` của BIC lớn hơn `2` của AIC khi `n > 7`, nên BIC ưa mô hình nhỏ hơn. Ví dụ tính tay với hai fit tốt nhất từ lần chạy bên dưới (`n = 1000`, `ln(1000) = 6.908`): mô hình A, ARMA(1,1), có `ln L = −1403.17` với 4 tham số; mô hình B, ARMA(2,2), có `ln L = −1400.31` với 6:

```text
AIC_A = 8 − 2(−1403.17)  = 2814.3        AIC_B = 12 − 2(−1400.31)  = 2812.6   → AIC picks B
BIC_A = 27.63 + 2806.34  = 2834.0        BIC_B = 41.45 + 2800.62  = 2842.1   → BIC picks A
```

Sau khi chọn, kiểm tra **phần dư (residual) trông như white noise** bằng Ljung–Box (topic 18). Nếu phần dư vẫn còn tự tương quan, mô hình đã bỏ sót cấu trúc.

```python
import warnings
import numpy as np
from statsmodels.tsa.arima.model import ARIMA
from statsmodels.stats.diagnostic import acorr_ljungbox

warnings.filterwarnings("ignore")
rng = np.random.default_rng(42)
n = 1000
eps = rng.normal(0, 1, n)
x = np.zeros(n)
for t in range(1, n):
    x[t] = 0.6 * x[t - 1] + eps[t] + 0.3 * eps[t - 1]

print("order       AIC      BIC   Ljung-Box p (resid, 10 lags)")
for order in [(1, 0, 0), (0, 0, 1), (1, 0, 1), (2, 0, 2)]:
    r = ARIMA(x, order=order).fit()
    lb_p = acorr_ljungbox(r.resid, lags=[10])["lb_pvalue"].iloc[0]
    print(f"{str(order):<10} {r.aic:8.1f} {r.bic:8.1f}   {lb_p:.3f}")

price_like = x.cumsum()                       # integrate once: now it needs d = 1
r = ARIMA(price_like, order=(1, 1, 1)).fit()
print("ARIMA(1,1,1) on the integrated series:", np.round(r.params[:2], 3))
```

```text
order       AIC      BIC   Ljung-Box p (resid, 10 lags)
(1, 0, 0)    2906.3   2921.0   0.000
(0, 0, 1)    3037.2   3051.9   0.000
(1, 0, 1)    2814.3   2834.0   0.980
(2, 0, 2)    2812.6   2842.1   0.986
ARIMA(1,1,1) on the integrated series: [0.59  0.399]
```

- Riêng AR(1) và riêng MA(1) để lại tự tương quan trong phần dư (Ljung–Box p = 0.000): loại.
- AIC hơi nghiêng về ARMA(2,2) (2812.6 so với 2814.3); BIC rõ ràng chọn ARMA(1,1) đúng. Với chênh lệch nhỏ như vậy, hãy chọn mô hình đơn giản hơn — thêm tham số là thêm cơ hội overfit.
- Tích hợp chuỗi rồi fit với `d = 1` cho lại đúng các hệ số ARMA.

---

## 6. Volatility clustering: mẫu hình *dự báo được*

Chuỗi lợi suất thật có một bộ **stylised facts** (đặc điểm điển hình): lợi suất ít tự tương quan, nhưng **độ lớn** của chúng thì có; phân phối có đuôi dày (topic 13); và các biến động lớn đến thành cụm. Dưới đây lợi suất được mô phỏng từ một quá trình GARCH (mục 9) để ta biết sự thật.

```python
import numpy as np
from statsmodels.tsa.stattools import acf

rng = np.random.default_rng(42)
n = 3000
omega, alpha, beta = 0.02, 0.08, 0.90       # returns in PERCENT; long-run var = 0.02 / 0.02 = 1.0
r = np.zeros(n)
var = np.full(n, omega / (1 - alpha - beta))
for t in range(1, n):
    var[t] = omega + alpha * r[t - 1] ** 2 + beta * var[t - 1]
    r[t] = np.sqrt(var[t]) * rng.standard_normal()

print("ACF of returns   lags 1-5:", np.round(acf(r, nlags=5)[1:], 3))
print("ACF of returns^2 lags 1-5:", np.round(acf(r**2, nlags=5)[1:], 3))
print(f"daily vol: min {np.sqrt(var).min():.2f}%  max {np.sqrt(var).max():.2f}%  sample sd {r.std():.2f}%")
np.save("garch_returns.npy", r)             # reused in sections 10 and 13
```

```text
ACF of returns   lags 1-5: [ 0.035 -0.004  0.006  0.04   0.001]
ACF of returns^2 lags 1-5: [0.091 0.133 0.107 0.135 0.095]
daily vol: min 0.53%  max 1.83%  sample sd 0.99%
```

Với 3000 điểm, dải white noise là ±0.036. Lợi suất nằm trong dải — không có tín hiệu trung bình dùng được. Lợi suất bình phương vượt xa dải ở mọi lag — phụ thuộc mạnh và dai dẳng về *độ lớn*. Bản thân volatility ngày dao động từ 0.53% đến 1.83%: một con số "vol 1%" duy nhất che giấu chênh lệch hơn ba lần.

```text
 |lợi suất|
   ^      yên ả            bão tố              yên ả trở lại
   |  . . .  . .     ! ! !! ! !!!  ! !     . .  . . .  .
   +-----------------------------------------------------> thời gian
          volatility dai dẳng: độ lớn hôm nay dự báo độ lớn ngày mai
```

---

## 7. Đo volatility: lịch sử, realised, quy đổi theo năm

### Volatility lịch sử (close-to-close)

Độ lệch chuẩn mẫu của lợi suất ngày trong một cửa sổ. Tính tay cho log return ngày `1%, −2%, 0.5%, 1.5%, −1%` (trung bình đúng bằng 0):

```text
tổng bình phương = 1 + 4 + 0.25 + 2.25 + 1 = 8.5
phương sai mẫu = 8.5 / (5 − 1) = 2.125      sd ngày = sqrt(2.125) = 1.458%
```

### Quy đổi theo năm

Volatility tăng theo căn bậc hai của thời gian (topic 18, random walk): `σ_năm = σ_kỳ × sqrt(số kỳ mỗi năm)`.

| Thị trường / bar | Số kỳ mỗi năm | Hệ số |
|---|---|---|
| Cổ phiếu, ngày | ~252 ngày giao dịch | `sqrt(252) ≈ 15.87` |
| Crypto, ngày (24/7) | 365 | `sqrt(365) ≈ 19.10` |
| Crypto, giờ | 8760 | `sqrt(8760) ≈ 93.6` |

```python
import numpy as np

r = np.array([1.0, -2.0, 0.5, 1.5, -1.0])          # daily log returns in percent
sd = r.std(ddof=1)
print(f"daily sd = {sd:.4f}%   annualised (x sqrt 252) = {sd * np.sqrt(252):.2f}%   "
      f"(x sqrt 365, crypto) = {sd * np.sqrt(365):.2f}%")
```

```text
daily sd = 1.4577%   annualised (x sqrt 252) = 23.14%   (x sqrt 365, crypto) = 27.85%
```

Quy tắc `sqrt(thời gian)` giả định lợi suất không tương quan. Khi có tự tương quan (ví dụ giá bị làm mượt hoặc cũ), nó đánh giá thấp hoặc cao rủi ro dài hạn thật. Ngoài ra, `np.std` mặc định `ddof=0`; `.std()` của pandas mặc định `ddof=1`. Hãy chọn một quy ước cho toàn bộ codebase.

### Realised volatility từ dữ liệu trong ngày

Một lợi suất ngày là phép đo rất nhiễu cho volatility của ngày đó. **Realised volatility** cộng bình phương các lợi suất trong ngày — nhiều phép đo nhỏ thay vì một:

```text
RV_ngày = sqrt( Σ r_i² )     trên, ví dụ, 78 lợi suất 5 phút trong phiên 6.5 giờ
```

```python
import numpy as np

rng = np.random.default_rng(42)
days, bars = 250, 78                                # 78 five-minute bars in a 6.5-hour session
true_daily_vol = 1.2                                # percent
intraday = rng.normal(0, true_daily_vol / np.sqrt(bars), size=(days, bars))

daily_ret = intraday.sum(axis=1)                    # close-to-close return of each day
rv = np.sqrt((intraday ** 2).sum(axis=1))           # realised vol of each day

print(f"|close-to-close return| as a daily vol estimate: mean {np.abs(daily_ret).mean():.3f}, "
      f"sd {np.abs(daily_ret).std():.3f}")
print(f"realised vol from 5-min returns               : mean {rv.mean():.3f}, sd {rv.std():.3f}")
```

```text
|close-to-close return| as a daily vol estimate: mean 1.052, sd 0.749
realised vol from 5-min returns               : mean 1.202, sd 0.089
```

Với vol ngày thật 1.2%, trị tuyệt đối lợi suất ngày vừa bị lệch (kỳ vọng của nó là `σ·sqrt(2/π) ≈ 0.80σ` với lợi suất chuẩn) vừa nhiễu khủng khiếp; realised vol có tâm ở 1.2 với độ phân tán nhỏ hơn khoảng tám lần. Với dữ liệu thật, lấy mẫu quá dày sẽ thêm **microstructure noise** (nhiễu vi cấu trúc, như bid–ask bounce), vì thế bar 5 phút là một thoả hiệp phổ biến.

---

## 8. Volatility EWMA (RiskMetrics)

Cửa sổ rolling cho mọi ngày trong cửa sổ trọng số bằng nhau rồi bỏ nó đột ngột — một ngày biến động lớn gây một cú nhảy khi vào cửa sổ và một cú nhảy nữa khi rời đi 60 ngày sau. Phương sai **EWMA** (exponentially weighted moving average) sửa điều này:

```text
σ²_t = λ·σ²_{t−1} + (1 − λ)·r²_{t−1}
```

Phương pháp RiskMetrics của J.P. Morgan (thập niên 1990) phổ biến `λ = 0.94` cho dữ liệu ngày. Tính tay: phương sai hôm qua `1.0` (%², tức vol 1%) và lợi suất hôm qua `3%`:

```text
σ² = 0.94 × 1.0 + 0.06 × 9 = 0.94 + 0.54 = 1.48      vol = sqrt(1.48) = 1.217%
```

Một ngày 3% đẩy ước lượng vol từ 1.00% lên 1.22% ngay lập tức, rồi tác động phai dần theo hệ số 0.94 mỗi ngày. EWMA không cần fit và chỉ cần một số trạng thái — dễ chạy trong hệ thống streaming. Điểm yếu: nó không có mức dài hạn, nên dự báo cho *mọi* horizon tương lai đều bằng ước lượng hôm nay.

```python
import numpy as np

lam = 0.94
var_prev, r_prev = 1.0, 3.0                          # percent^2 and percent
var_new = lam * var_prev + (1 - lam) * r_prev ** 2
print(f"EWMA: var {var_prev} -> {var_new:.4f}, vol 1.00% -> {np.sqrt(var_new):.4f}%")

omega, alpha, beta = 0.02, 0.08, 0.90
g_new = omega + alpha * r_prev ** 2 + beta * var_prev
v_long = omega / (1 - alpha - beta)
print(f"GARCH: var -> {g_new:.4f}, vol -> {np.sqrt(g_new):.4f}%, long-run vol {np.sqrt(v_long):.2f}%")
for h in [1, 10, 50, 250]:
    v_h = v_long + (alpha + beta) ** (h - 1) * (g_new - v_long)
    print(f"  h={h:>3}: expected var {v_h:.4f}  vol {np.sqrt(v_h):.4f}%")
print(f"half-life of a vol shock = {np.log(0.5) / np.log(alpha + beta):.1f} days")
```

```text
EWMA: var 1.0 -> 1.4800, vol 1.00% -> 1.2166%
GARCH: var -> 1.6400, vol -> 1.2806%, long-run vol 1.00%
  h=  1: expected var 1.6400  vol 1.2806%
  h= 10: expected var 1.5336  vol 1.2384%
  h= 50: expected var 1.2378  vol 1.1126%
  h=250: expected var 1.0042  vol 1.0021%
half-life of a vol shock = 34.3 days
```

Các dòng GARCH được giải thích ở mục kế tiếp; chúng được tính ở đây để bạn so hai cách cập nhật trên cùng đầu vào.

---

## 9. GARCH(1,1): trực giác và dự báo

**GARCH(1,1)** (Generalised AutoRegressive Conditional Heteroskedasticity; Engle giới thiệu ARCH năm 1982 và Bollerslev tổng quát hoá năm 1986) thêm một hằng số vào EWMA:

```text
r_t  = μ + σ_t·z_t              z_t ~ i.i.d. with mean 0, variance 1
σ²_t = ω + α·(r_{t−1} − μ)² + β·σ²_{t−1}
```

| Tham số | Ý nghĩa | Fit điển hình cho cổ phiếu theo ngày |
|---|---|---|
| `ω` | Mức sàn kéo phương sai về một mức dài hạn | Nhỏ, dương |
| `α` | Phản ứng với cú sốc hôm qua | Khoảng 0.05–0.15 |
| `β` | Độ dai dẳng của phương sai hôm qua | Khoảng 0.80–0.95 |
| `α + β` | **Persistence** (độ dai dẳng); phải < 1 để có phương sai dài hạn hữu hạn | Thường gần 1 |

Các công thức chính:

```text
phương sai dài hạn       V_L = ω / (1 − α − β)
dự báo h bước            E[σ²_{t+h}] = V_L + (α + β)^(h−1) · (σ²_{t+1} − V_L)
half-life của cú sốc     ln(0.5) / ln(α + β)
```

EWMA là trường hợp đặc biệt `ω = 0`, `α = 1 − λ`, `β = λ`, nên `α + β = 1`: volatility không hồi quy về trung bình.

Ví dụ tính tay với `ω = 0.02`, `α = 0.08`, `β = 0.90` (lợi suất tính bằng %): `V_L = 0.02 / 0.02 = 1.0`, nên vol ngày dài hạn là 1%. Sau một ngày 3% với phương sai hôm qua 1.0:

```text
σ² = 0.02 + 0.08 × 9 + 0.90 × 1.0 = 0.02 + 0.72 + 0.90 = 1.64       vol 1.281%
10 ngày tới:  1.0 + 0.98^9 × 0.64 = 1.0 + 0.8337 × 0.64 = 1.534    vol 1.238%
half-life:    ln(0.5) / ln(0.98) = 34.3 ngày
```

Nhìn lại kết quả ở mục 8: dự báo giảm dần từ 1.28% về 1.00% và gần như trở lại hẳn sau 250 ngày. Ở đây GARCH phản ứng mạnh hơn EWMA (α = 0.08 so với 0.06) và, khác với EWMA, nó biết volatility có xu hướng quay về đâu.

> **Góc phỏng vấn:** "Vì sao α + β gần 1 trong hầu hết các fit, và chuyện gì xảy ra nếu nó bằng 1?" Cú sốc volatility rất dai dẳng trong dữ liệu thật, nên persistence fit được thường là 0.97–0.99. Khi đúng bằng 1 (IGARCH, giống EWMA), phương sai dài hạn không xác định và cú sốc không bao giờ phai khỏi dự báo.

---

## 10. Fit GARCH bằng `arch`

Package `arch` (Kevin Sheppard) fit mô hình GARCH bằng maximum likelihood. Fit chuỗi mô phỏng ở mục 6, có tham số thật đã biết:

```python
import numpy as np
from arch import arch_model

r = np.load("garch_returns.npy")                    # simulated with omega=0.02, alpha=0.08, beta=0.90

model = arch_model(r, mean="Constant", vol="GARCH", p=1, q=1, dist="normal")
res = model.fit(disp="off")
print(res.params.round(4))
a, b = res.params["alpha[1]"], res.params["beta[1]"]
print(f"persistence alpha+beta = {a + b:.4f}, long-run daily vol = {np.sqrt(res.params['omega'] / (1 - a - b)):.3f}%")

fc = res.forecast(horizon=5)
daily_vol = np.sqrt(fc.variance.values[-1])
print("next 5 days vol forecast (%):", daily_vol.round(3))
print(f"annualised 1-day-ahead vol: {daily_vol[0] * np.sqrt(252):.1f}%")
```

```text
mu         -0.0208
omega       0.0177
alpha[1]    0.0685
beta[1]     0.9147
Name: params, dtype: float64
persistence alpha+beta = 0.9832, long-run daily vol = 1.025%
next 5 days vol forecast (%): [1.365 1.36  1.355 1.351 1.346]
annualised 1-day-ahead vol: 21.7%
```

Fit tìm lại persistence 0.983 so với giá trị thật 0.98 và vol dài hạn 1.025% so với 1%. Volatility hiện đang trên mức dài hạn, nên dự báo giảm chậm trong năm ngày.

Lưu ý thực tế:

- **Đổi lợi suất sang đơn vị phần trăm.** `arch` tối ưu tốt hơn khi các con số quanh mức 1; với lợi suất thập phân (0.01) nó phát `DataScaleWarning` và fit có thể kẹt (bài 5).
- `dist="t"` dùng cú sốc Student-t, thường fit lợi suất đuôi dày tốt hơn; `vol="GARCH", o=1` thêm số hạng bất đối xứng (GJR-GARCH) vì ở cổ phiếu, giá giảm thường làm volatility tăng nhiều hơn giá tăng.
- **Fit lại trên cửa sổ rolling hoặc expanding** chỉ dùng dữ liệu quá khứ khi backtest. Một mô hình fit trên toàn bộ lịch sử rồi "dự báo" bên trong nó là đã thấy tương lai.

### Ước lượng nào bám sát sự thật?

Vì dữ liệu mô phỏng, ta có thể so mỗi cách ước lượng với volatility có điều kiện thật:

```python
import numpy as np
import pandas as pd
from arch import arch_model

rng = np.random.default_rng(42)
n = 3000
omega, alpha, beta = 0.02, 0.08, 0.90
r = np.zeros(n)
true_var = np.full(n, omega / (1 - alpha - beta))
for t in range(1, n):
    true_var[t] = omega + alpha * r[t - 1] ** 2 + beta * true_var[t - 1]
    r[t] = np.sqrt(true_var[t]) * rng.standard_normal()

s = pd.Series(r)
hist = s.rolling(60).std().shift(1)                 # 60-day historical vol, known at the start of day t
ewma_var = (s ** 2).ewm(alpha=0.06, adjust=False).mean().shift(1)   # lambda = 0.94
ewma = np.sqrt(ewma_var)
garch = pd.Series(arch_model(r, vol="GARCH", p=1, q=1).fit(disp="off").conditional_volatility)

true_vol = pd.Series(np.sqrt(true_var))
for name, est in [("60-day historical", hist), ("EWMA 0.94", ewma), ("GARCH(1,1)", garch)]:
    err = (est - true_vol).abs()[100:].mean()
    print(f"{name:<18} mean abs error vs true vol: {err:.3f} percentage points")
```

```text
60-day historical  mean abs error vs true vol: 0.115 percentage points
EWMA 0.94          mean abs error vs true vol: 0.045 percentage points
GARCH(1,1)         mean abs error vs true vol: 0.015 percentage points
```

Phép so sánh này ưu ái GARCH: dữ liệu *chính là* GARCH(1,1) và mô hình được fit trên toàn bộ mẫu. Với dữ liệu thật, khoảng cách giữa EWMA và GARCH thường nhỏ hơn nhiều, nhưng bài học vẫn đúng — cửa sổ 60 ngày trọng số đều trễ rất nặng sau khi volatility thay đổi.

---

## 11. Implied volatility và realised volatility

Mọi thứ từ đầu tới giờ đo hoặc dự báo **realised volatility**: giá đã thật sự biến động bao nhiêu. **Implied volatility** thì khác: đó là con số volatility mà khi đưa vào mô hình định giá quyền chọn như Black–Scholes (topic 22) sẽ tái tạo đúng giá thị trường của quyền chọn. Đó là *giá* thị trường trả cho volatility tương lai.

| | Realised volatility | Implied volatility |
|---|---|---|
| Nguồn | Lợi suất lịch sử của tài sản cơ sở | Giá quyền chọn |
| Hướng nhìn | Quá khứ (hoặc dự báo từ mô hình) | Tương lai, trong vòng đời quyền chọn |
| Ví dụ | Vol close-to-close 20 ngày của SPY | Chỉ số VIX (implied vol khoảng 30 ngày của quyền chọn S&P 500) |
| Khác nhau theo strike? | Không | Có — volatility smile/skew |

Hai xu hướng thực nghiệm nổi tiếng, phát biểu cẩn thận:

- Với chỉ số cổ phiếu, implied volatility **tính trung bình** cao hơn realised volatility diễn ra sau đó. Khoảng chênh gọi là **variance risk premium**: người bán quyền chọn được trả công cho việc gánh rủi ro sập. Đó là trung bình, không phải quy luật — trong các cú sập đột ngột, realised vol vượt implied.
- Implied volatility thường tăng *trước* các sự kiện định kỳ (báo cáo lợi nhuận, quyết định của ngân hàng trung ương) và giảm ngay sau đó.

Với quant developer, điều này nghĩa là hai pipeline dữ liệu riêng: một tính realised volatility từ trade và quote, một suy ra implied volatility từ quote quyền chọn (một bài toán tìm nghiệm cho từng quyền chọn, topic 22). So sánh hai con số là một đầu vào tín hiệu phổ biến.

> **Common misconception:** "Implied vol 25% còn realised 18%, vậy quyền chọn đang đắt — bán đi là tiền miễn phí." Khoảng chênh một phần là bù đắp cho rủi ro đuôi. Chiến lược short volatility thường kiếm khoản nhỏ thường xuyên và mất khoản lớn hiếm hoi; hãy định cỡ vị thế với điều đó trong đầu.

---

## 12. Dùng dự báo volatility trong thực tế

### Volatility targeting

Ứng dụng phổ biến nhất: co giãn vị thế để volatility kỳ vọng khớp một mục tiêu.

```text
position size = capital × (target vol / forecast vol)
```

Với mục tiêu 10% năm và dự báo 20% năm, chạy 0.5× vốn; nếu dự báo giảm còn 8%, chạy 1.25× — thường bị giới hạn bởi trần đòn bẩy. Dùng dự báo GARCH ở mục 10 (21.7% năm), mục tiêu 10% cho `10 / 21.7 ≈ 0.46×`.

### Checklist kỹ thuật

```text
lợi suất (%, sạch) ──> fit lại rolling (chỉ dữ liệu quá khứ) ──> dự báo σ_{t+1} ──> kiểm tra ──> sizing / giới hạn rủi ro
                              │ fit lỗi / persistence ≥ 1?                          │
                              └──────────> quay về EWMA ────────────────────────────┘
```

- **Đơn vị**: phần trăm hay thập phân; ngày hay năm; `sqrt(252)` hay `sqrt(365)` cho thị trường 24/7.
- **Không look-ahead**: dự báo dùng lúc mở cửa ngày `t` phải dựng từ dữ liệu tới giá đóng cửa ngày `t − 1`.
- **Nhịp fit lại**: fit lại hằng tuần hoặc hằng tháng trên cửa sổ rolling; cập nhật đệ quy phương sai mỗi ngày với tham số đã lưu.
- **Rào chắn**: loại các fit có `α + β ≥ 1` hoặc optimiser không hội tụ; giới hạn mức thay đổi theo ngày của dự báo; đặt sàn cho dự báo để một giai đoạn yên ả không kích hoạt đòn bẩy khổng lồ.
- **Giám sát**: vẽ dự báo so với realised vol diễn ra sau đó; log mọi đầu vào và bộ tham số để tái tạo được từng dự báo.

---

## 13. Bài tập thực hành

### Bài 1 — Dự báo AR(1) tính tay

`x_t = 1 + 0.8·x_{t−1} + ε_t`, giá trị hiện tại là 9. Tìm trung bình dài hạn, dự báo 1 và 2 bước, và half-life.

**Đáp án:** Trung bình `1 / (1 − 0.8) = 5`. `h=1: 1 + 0.8 × 9 = 8.2`; `h=2: 1 + 0.8 × 8.2 = 7.56` (khoảng cách 4 → 3.2 → 2.56). Half-life `ln(0.5) / ln(0.8) = 3.11` bước (Python tính ra `3.1062837195053903`).

### Bài 2 — Quy đổi ba mức volatility theo năm

Vol ngày 0.9% của một cổ phiếu; vol ngày 4% của một đồng crypto; vol giờ 0.5% của một hợp đồng perp crypto.

**Đáp án:** `0.9 × sqrt(252) = 14.29%`; `4 × sqrt(365) = 76.42%`; `0.5 × sqrt(8760) = 46.80%` (Python in `14.287…`, `76.419…`, `46.797…`). Dùng `sqrt(252)` cho thị trường 24/7 sẽ đánh giá thấp volatility năm khoảng 17%.

### Bài 3 — Cập nhật EWMA sau một cú sốc

`λ = 0.94`, ước lượng vol hôm qua 2% (phương sai 4 tính theo %²), lợi suất hôm qua −5%. Vol mới là bao nhiêu?

**Đáp án:** `σ² = 0.94 × 4 + 0.06 × 25 = 3.76 + 1.50 = 5.26`, vol `= sqrt(5.26) = 2.293%`. Dấu của lợi suất không quan trọng; chỉ bình phương của nó.

### Bài 4 — Mức dài hạn và dự báo GARCH

`ω = 0.05`, `α = 0.10`, `β = 0.85`, lợi suất tính bằng %. Phương sai ngày kế tiếp hiện là 2.0. Tính vol dài hạn, half-life và phương sai kỳ vọng 5 ngày tới.

**Đáp án:** Persistence `0.95`; `V_L = 0.05 / 0.05 = 1.0` → vol dài hạn 1%. Half-life `ln(0.5) / ln(0.95) = 13.5` ngày. `E[σ²_{t+5}] = 1 + 0.95^4 × (2 − 1) = 1 + 0.8145 = 1.8145`, vol `1.347%`.

### Bài 5 — Debug một fit GARCH

Một đồng nghiệp fit `arch_model(returns)` với `returns` ở dạng thập phân (0.01 = 1%) và nhận được các tham số tròn trịa đáng ngờ. Tái hiện và sửa.

**Đáp án:**

```python
import warnings
import numpy as np
from arch import arch_model

r_pct = np.load("garch_returns.npy")
r_dec = r_pct / 100                                 # the same returns as decimals (0.01 = 1%)

with warnings.catch_warnings(record=True) as caught:
    warnings.simplefilter("always")
    res_dec = arch_model(r_dec, vol="GARCH", p=1, q=1).fit(disp="off")
print("warnings:", [type(w.message).__name__ for w in caught])
print("decimal fit :", res_dec.params.round(6).to_dict())
res_pct = arch_model(r_pct, vol="GARCH", p=1, q=1).fit(disp="off")
print("percent fit :", res_pct.params.round(4).to_dict())
```

```text
warnings: ['DataScaleWarning']
decimal fit : {'mu': -0.000212, 'omega': 2e-06, 'alpha[1]': 0.05, 'beta[1]': 0.93}
percent fit : {'mu': -0.0208, 'omega': 0.0177, 'alpha[1]': 0.0685, 'beta[1]': 0.9147}
```

Fit thập phân trả về các số tròn (0.05, 0.93) trông như optimiser gần như chưa rời điểm xuất phát. Nhân lợi suất với 100 (đúng như chính `arch` gợi ý trong cảnh báo) và fit tìm lại được tham số hợp lý. Luôn log cảnh báo của optimiser trong job production.

### Bài 6 — Phỏng vấn: implied cao hơn realised

"Implied vol một tháng của một chỉ số là 25%, realised tháng vừa rồi là 18%. Bán quyền chọn có phải tiền miễn phí không?"

**Đáp án:** Không. Implied vol định giá volatility *tương lai* cộng một khoản premium cho rủi ro sập; realised trong tháng tới hoàn toàn có thể vượt 25%, nhất là quanh các sự kiện. Bán quyền chọn kiếm được premium đó tính trung bình nhưng có những khoản lỗ lớn và hiếm. Phân tích đúng phải so implied với realised vol *diễn ra sau đó* qua nhiều giai đoạn, tính cả chi phí và hedge, và định cỡ cho phần đuôi.

### Bài 7 — Thiết kế: job dự báo vol buổi sáng

Thiết kế một job tạo dự báo vol ngày kế tiếp cho 500 công cụ trước giờ mở cửa, phục vụ volatility targeting.

**Đáp án:** Đầu vào: lợi suất ngày (hoặc 5 phút) đã làm sạch, đơn vị phần trăm, tới giá đóng cửa hôm qua. Hằng tuần: fit lại GARCH(1,1) với cú sốc Student-t cho từng công cụ trên cửa sổ rolling 3–5 năm; lưu tham số kèm version. Hằng ngày: chạy đệ quy phương sai với tham số đã lưu để có `σ_{t+1}`; quy đổi theo năm với hệ số đúng cho từng thị trường. Rào chắn: nếu fit lỗi hoặc `α + β ≥ 1`, quay về EWMA(0.94); đặt sàn và trần cho dự báo; gắn cờ các thay đổi theo ngày vượt ngưỡng. Đầu ra: bảng dự báo cùng hệ số vị thế `target / forecast`, bị giới hạn bởi trần đòn bẩy. Giám sát dự báo so với realised và cảnh báo khi thiếu đầu vào. Song song hoá theo từng công cụ (topic 36).

---

## 14. Tóm tắt

- Mô hình **AR(p)** phụ thuộc giá trị quá khứ, **MA(q)** phụ thuộc cú sốc quá khứ; **ARMA** kết hợp cả hai và **ARIMA** lấy sai phân trước. Dự báo suy giảm về trung bình; khoảng tin cậy nở rộng theo horizon.
- Chọn bậc bằng **AIC/BIC** (BIC khắt khe hơn) và xác nhận phần dư vượt qua Ljung–Box.
- *Trung bình* lợi suất gần như không dự báo được; *độ lớn* lợi suất thì được, nhờ **volatility clustering**.
- Vol lịch sử là độ lệch chuẩn rolling; quy đổi theo năm với `sqrt(252)` cho cổ phiếu, `sqrt(365)` cho crypto 24/7; **realised vol** từ lợi suất trong ngày ít nhiễu hơn nhiều so với một lợi suất ngày.
- **EWMA** (`λ = 0.94`) phản ứng mượt, không cần fit nhưng không có mức dài hạn; **GARCH(1,1)** thêm `ω`, cho volatility hồi quy về `V_L = ω/(1 − α − β)` với half-life `ln(0.5)/ln(α + β)`.
- Fit GARCH bằng `arch` trên lợi suất **phần trăm**, fit lại chỉ với dữ liệu quá khứ, và có rào chắn cho fit lỗi.
- **Implied vol** đến từ giá quyền chọn và nhìn về tương lai; tính trung bình nó cao hơn realised vol diễn ra sau đó với chỉ số cổ phiếu (variance risk premium), nhưng không phải lúc nào cũng vậy.

### Thuật ngữ chính

| Thuật ngữ | Nghĩa đơn giản |
|---|---|
| AR(p) | Hôm nay phụ thuộc p giá trị gần nhất |
| MA(q) | Hôm nay phụ thuộc q cú sốc gần nhất |
| ARIMA(p,d,q) | Sai phân d lần, rồi fit ARMA(p,q) |
| AIC / BIC | Điểm cân đối độ fit và độ phức tạp; càng thấp càng tốt |
| Volatility clustering | Biến động lớn theo sau biến động lớn, yên ả theo sau yên ả |
| Realised volatility | Volatility đo từ lợi suất (thường là trong ngày) |
| EWMA | Phương sai trọng số mũ, `σ² = λσ² + (1−λ)r²` |
| GARCH(1,1) | `σ² = ω + αr² + βσ²`; volatility hồi quy về trung bình |
| Persistence | `α + β`; cú sốc vol phai chậm đến mức nào |
| Implied volatility | Volatility suy ra từ giá thị trường của quyền chọn |

### Đọc thêm

- Ruey S. Tsay, *Analysis of Financial Time Series* — ARMA, GARCH và ứng dụng tài chính.
- John C. Hull, *Options, Futures, and Other Derivatives* — các chương về ước lượng volatility (EWMA, GARCH) và implied volatility.
- Tài liệu package `arch` (Kevin Sheppard) — mô hình hoá volatility đơn biến.

**Tiếp theo:** topic 20 chuyển từ mô hình hoá quá khứ sang mô phỏng rất nhiều tương lai có thể xảy ra — Monte Carlo.
