# Thống kê & kiểm định giả thuyết – Kỹ năng hay may mắn?

## 1. Vì sao quant developer cần nắm chắc phần này

Một researcher đưa bạn kết quả backtest: một năm, lợi suất ngày trung bình +0.08%, Sharpe ratio khoảng 1. "Đưa lên production được chưa?" Trước khi bàn về hạ tầng, có một câu hỏi thống kê: **edge (lợi thế) này có thật không, hay nhiễu ngẫu nhiên cũng thường xuyên tạo ra kết quả đẹp như vậy?**

Câu hỏi đó xuất hiện ở khắp nơi trong công việc của quant developer:

- Một **parameter sweep** (quét tham số) trên hệ thống backtest phân tán của bạn (topic 36) đã thử 400 tổ hợp. Tổ hợp tốt nhất trông rất ấn tượng. Có thật không?
- Một thuật toán execution mới tiết kiệm 0.3 bp mỗi lệnh trong 2 tuần. Cải thiện thật hay nhiễu?
- Tương quan giữa BTC và ETH tháng trước là 0.9. Mô hình rủi ro có dựa vào nó được không?

Topic này cho bạn bộ công cụ: **giá trị kỳ vọng**, **phương sai**, **hiệp phương sai** (covariance) và **tương quan** (correlation), **định lý Bayes**, **sai số chuẩn** (standard error) và **khoảng tin cậy**, **kiểm định giả thuyết** và **p-value**, cái bẫy **kiểm định nhiều lần** (multiple testing), và **bootstrap**. Mọi thứ đều được tính tay trên số nhỏ trước, rồi mới viết bằng Python.

> **Không phải lời khuyên đầu tư.** Một backtest có ý nghĩa thống kê vẫn không phải lời hứa về lợi nhuận tương lai. Thị trường thay đổi, và chi phí cùng sức chứa (capacity) (topic 25 và 35) có thể xoá sạch một edge có thật.

---

## 2. Giá trị kỳ vọng, phương sai và độ lệch chuẩn

**Giá trị kỳ vọng** (expected value) `E[X]` là trung bình các kết quả có trọng số theo xác suất: bạn kiếm được bao nhiêu *trung bình mỗi giao dịch* nếu lặp lại mãi mãi.

```text
E[X]   = sum of p_i · x_i
Var(X) = E[(X - E[X])²] = sum of p_i · (x_i - E[X])²
Std(X) = sqrt(Var(X))
```

### Ví dụ tính tay

Một quy tắc giao dịch thắng `+1R` với xác suất 0.55 và thua `-1R` với xác suất 0.45 (R = số tiền chấp nhận rủi ro mỗi lệnh).

- `E[X] = 0.55 × 1 + 0.45 × (-1) = 0.10R` mỗi lệnh.
- `Var(X) = 0.55 × (1 - 0.1)² + 0.45 × (-1 - 0.1)² = 0.55 × 0.81 + 0.45 × 1.21 = 0.4455 + 0.5445 = 0.99`.
- `Std(X) = sqrt(0.99) = 0.995R`.

Edge (0.1R) nhỏ hơn nhiễu của một lệnh (khoảng 1R) mười lần. Qua 100 lệnh độc lập, trung bình cộng dồn (`100 × 0.1 = 10R`) nhưng std chỉ tăng theo căn bậc hai (`sqrt(100) × 0.995 = 9.95R`). Vì vậy sau 100 lệnh bạn vẫn lỗ khoảng một lần trong bảy.

```python
import numpy as np

# A trade: 55% chance of +1R, 45% chance of -1R (R = amount risked)
outcomes = np.array([1.0, -1.0])
probs = np.array([0.55, 0.45])

ev = np.sum(probs * outcomes)
var = np.sum(probs * (outcomes - ev) ** 2)
print(f"EV = {ev:.2f} R   variance = {var:.4f}   std = {np.sqrt(var):.4f} R")

# Check by simulation: 100,000 trades
rng = np.random.default_rng(42)
trades = rng.choice(outcomes, p=probs, size=100_000)
print(f"simulated mean = {trades.mean():.4f}   std = {trades.std():.4f}")

# After 100 trades: mean 10 R, std sqrt(100) * 0.995 = 9.95 R
pnl_100 = rng.choice(outcomes, p=probs, size=(50_000, 100)).sum(axis=1)
print(f"100-trade PnL: mean {pnl_100.mean():.2f} R, std {pnl_100.std():.2f} R, "
      f"P(loss) = {(pnl_100 < 0).mean():.3f}")
```

```text
EV = 0.10 R   variance = 0.9900   std = 0.9950 R
simulated mean = 0.0970   std = 0.9953
100-trade PnL: mean 10.06 R, std 9.94 R, P(loss) = 0.134
```

Hai quy tắc cần nhớ:

| Quy tắc | Công thức | Ý nghĩa trong trading |
|---|---|---|
| Kỳ vọng cộng được | `E[X + Y] = E[X] + E[Y]` | PnL kỳ vọng của cả book = tổng PnL kỳ vọng từng vị thế |
| Phương sai chỉ cộng thẳng khi độc lập | `Var(X + Y) = Var(X) + Var(Y) + 2·Cov(X, Y)` | Rủi ro của book phụ thuộc cách các vị thế biến động cùng nhau |

> **Góc phỏng vấn:** "Bạn có nhận một ván cược trả +100 với xác suất 0.5 và -90 nếu thua không?" EV là +5, nhưng hãy nói thêm điều gì cũng quan trọng: quy mô cược so với vốn, và bạn được lặp lại bao nhiêu lần. Điều đó dẫn tới Kelly sizing (topic 27).

---

## 3. Hiệp phương sai và tương quan — và vì sao tương quan không ổn định

**Hiệp phương sai** (covariance) đo xem hai biến có cùng chiều biến động không:

```text
Cov(X, Y) = average of (x - mean_x) · (y - mean_y)      (divide by n - 1 for a sample)
Corr(X, Y) = Cov(X, Y) / (Std(X) · Std(Y))               always between -1 and +1
```

Tương quan là hiệp phương sai đã bỏ đơn vị: +1 là cùng chiều tuyến tính hoàn hảo, -1 là ngược chiều hoàn hảo, 0 là không có quan hệ *tuyến tính*.

### Ví dụ tính tay

Bốn ngày lợi suất (%): `x = [1, -1, 2, 0]`, `y = [2, -1, 3, 0]`.

1. Trung bình: `x̄ = 0.5`, `ȳ = 1`.
2. Độ lệch: x → `[0.5, -1.5, 1.5, -0.5]`, y → `[1, -2, 2, -1]`.
3. Tích: `0.5, 3, 3, 0.5`, tổng = 7. Hiệp phương sai mẫu `= 7 / 3 = 2.333`.
4. Phương sai: `(0.25 + 2.25 + 2.25 + 0.25)/3 = 1.667` và `(1 + 4 + 4 + 1)/3 = 3.333`.
5. Tương quan `= 2.333 / sqrt(1.667 × 3.333) = 2.333 / 2.357 = 0.990`.

```python
import numpy as np

# Four days of returns (%) for two assets
x = np.array([1.0, -1.0, 2.0, 0.0])
y = np.array([2.0, -1.0, 3.0, 0.0])

cov = np.cov(x, y, ddof=1)[0, 1]
corr = np.corrcoef(x, y)[0, 1]
print(f"cov = {cov:.4f}   corr = {corr:.4f}")
```

```text
cov = 2.3333   corr = 0.9899
```

### Tương quan không phải hằng số

Mô hình rủi ro rất thích một con số tương quan duy nhất. Thị trường thì không hợp tác: tương quan thường **tăng vọt khi thị trường bán tháo**, đúng lúc bạn cần đa dạng hoá nhất. Dưới đây, hai năm yên ả với tương quan thật 0.3 được nối tiếp bởi ba tháng khủng hoảng với tương quan 0.8 và volatility gấp ba:

```python
import numpy as np
import pandas as pd

rng = np.random.default_rng(42)

def correlated(n, rho, vol):
    # Two return series with true correlation rho and daily volatility vol
    z1 = rng.standard_normal(n)
    z2 = rho * z1 + np.sqrt(1 - rho**2) * rng.standard_normal(n)
    return np.column_stack([z1, z2]) * vol

calm = correlated(500, rho=0.3, vol=0.01)      # two calm years
crisis = correlated(60, rho=0.8, vol=0.03)     # a three-month sell-off
df = pd.DataFrame(np.vstack([calm, crisis]), columns=["A", "B"])

print(f"calm-period corr   : {df.iloc[:500].corr().iloc[0, 1]:.2f}")
print(f"crisis-period corr : {df.iloc[500:].corr().iloc[0, 1]:.2f}")
print(f"full-sample corr   : {df.corr().iloc[0, 1]:.2f}")

rolling = df["A"].rolling(60).corr(df["B"])
print(f"60-day rolling corr in calm years: min {rolling.iloc[:500].min():.2f}, "
      f"max {rolling.iloc[:500].max():.2f}")
```

```text
calm-period corr   : 0.28
crisis-period corr : 0.80
full-sample corr   : 0.52
```

```text
60-day rolling corr in calm years: min 0.08, max 0.47
```

Ba bài học:

- Con số trên **toàn mẫu** (0.52) không mô tả regime nào cả. 60 ngày khủng hoảng chiếm ưu thế vì biến động lớn gấp ba.
- Kể cả khi tương quan thật *không đổi* ở 0.3, cửa sổ 60 ngày vẫn dao động từ 0.08 đến 0.47 chỉ vì **nhiễu lấy mẫu**.
- Tương quan chỉ bắt được đồng biến *tuyến tính*. Bài tập 7 cho thấy hai biến phụ thuộc hoàn toàn nhưng có tương quan bằng 0.

> **Hiểu lầm thường gặp:** "Hai chân có tương quan 0.9 nên giao dịch cặp (pair trade) an toàn." Tương quan cao của lợi suất không nói gì về việc *giá* có đi cùng nhau theo thời gian hay không. Đó là đồng tích hợp (cointegration, topic 29).

---

## 4. Xác suất có điều kiện và định lý Bayes

**Xác suất có điều kiện** `P(A | B)` là xác suất của A *khi biết* B đã xảy ra: `P(A | B) = P(A và B) / P(B)`.

**Định lý Bayes** lật ngược điều kiện:

```text
P(A | B) = P(B | A) · P(A) / P(B)
P(B)     = P(B | A) · P(A) + P(B | not A) · P(not A)
```

### Ví dụ trading: chuông báo sập giá

Team bạn xây một chuông báo sập giá (crash alarm). Trên dữ liệu lịch sử:

- 2% số ngày là ngày sập (xác suất **tiên nghiệm** – prior, `P(crash) = 0.02`).
- Chuông kêu vào 90% số ngày sập (`P(alarm | crash) = 0.90`).
- Nó cũng kêu vào 10% số ngày bình thường (`P(alarm | calm) = 0.10`).

Chuông vừa kêu. Xác suất hôm nay là ngày sập là bao nhiêu?

Tính tay, hình dung 10.000 ngày:

| | Chuông kêu | Không kêu | Tổng |
|---|---|---|---|
| Sập | 180 | 20 | 200 |
| Bình thường | 980 | 8.820 | 9.800 |
| Tổng | 1.160 | 8.840 | 10.000 |

`P(crash | alarm) = 180 / 1.160 = 0.155`. Chỉ khoảng **15.5%**, không phải 90%. Ngày sập hiếm, nên báo động giả từ số ngày bình thường khổng lồ nhiều gấp hơn năm lần báo động thật.

```python
import numpy as np

# Bayes: P(crash | alarm) = P(alarm | crash) * P(crash) / P(alarm)
p_crash = 0.02            # prior: 2% of days are crash days
p_alarm_crash = 0.90      # the alarm fires on 90% of crash days
p_alarm_calm = 0.10       # ...and on 10% of calm days (false alarms)

p_alarm = p_alarm_crash * p_crash + p_alarm_calm * (1 - p_crash)
posterior = p_alarm_crash * p_crash / p_alarm
print(f"P(alarm)         = {p_alarm:.4f}")
print(f"P(crash | alarm) = {posterior:.4f}")

# Check by simulating one million days
rng = np.random.default_rng(42)
crash = rng.random(1_000_000) < p_crash
alarm = np.where(crash, rng.random(crash.size) < p_alarm_crash,
                        rng.random(crash.size) < p_alarm_calm)
print(f"simulated        = {crash[alarm].mean():.4f}")
```

```text
P(alarm)         = 0.1160
P(crash | alarm) = 0.1552
simulated        = 0.1543
```

Nhầm `P(alarm | crash)` với `P(crash | alarm)` gọi là **ngụy biện tỉ lệ nền** (base-rate fallacy). Nó ảnh hưởng mọi cảnh báo bạn xây: một trigger kill switch (topic 38) có tỉ lệ báo động giả cao cho một sự kiện hiếm sẽ chủ yếu kêu vì báo động giả.

> **Góc phỏng vấn:** Câu hỏi Bayes là kinh điển khi phỏng vấn (xét nghiệm bệnh, đồng xu lệch, "con xúc xắc nào đã được tung"). Hãy vẽ bảng 10.000 trường hợp; nhanh hơn và ít sai hơn dùng công thức.

---

## 5. Mẫu, ước lượng và sai số chuẩn

Trong trading bạn không bao giờ thấy **tổng thể** (population — mọi ngày có thể xảy ra trong tương lai); bạn chỉ thấy **mẫu** (sample — những ngày đã ghi lại). Mọi thống kê bạn tính — lợi suất trung bình, volatility, Sharpe ratio, tương quan — đều là **ước lượng** có nhiễu riêng.

| Khái niệm | Tổng thể (không biết) | Mẫu (tính được) |
|---|---|---|
| Trung bình | `μ` | `x̄ = sum(x) / n` |
| Phương sai | `σ²` | `s² = sum((x - x̄)²) / (n - 1)` |

Việc chia cho `n - 1` (**hiệu chỉnh Bessel**, `ddof=1`) sửa chuyện độ lệch so với trung bình *mẫu* luôn hơi nhỏ hơn thực tế. `np.std` của NumPy mặc định `ddof=0`; `.std()` của pandas mặc định `ddof=1`. Với 1.000 ngày, khác biệt rất nhỏ; với 20 lệnh thì không.

Đại lượng then chốt là **sai số chuẩn** (standard error) của trung bình:

```text
SE = s / sqrt(n)
```

Đó là độ lệch chuẩn của trung bình mẫu qua rất nhiều mẫu giả định (CLT ở topic 13). Nó chỉ giảm theo căn bậc hai của n: **gấp bốn dữ liệu mới giảm được một nửa sai số**.

### Ví dụ tính tay

250 ngày lợi suất với std mẫu 1%: `SE = 1% / sqrt(250) = 1% / 15.81 = 0.063%` mỗi ngày. Nếu edge thật là 0.05% mỗi ngày, nhiễu trong ước lượng còn lớn hơn chính edge. Một năm dữ liệu ngày không đủ để xác định một lợi suất trung bình ngày cỡ này.

---

## 6. Khoảng tin cậy

**Khoảng tin cậy 95%** (confidence interval) là một khoảng được dựng bằng một quy trình mà, qua nhiều mẫu lặp lại, bắt được giá trị thật 95% số lần:

```text
CI = x̄ ± t_crit · SE        (t_crit ≈ 1.97 for n = 250; ≈ 1.96 for large n)
```

Ta dùng giá trị tới hạn của **Student-t** (topic 13) vì bản thân std cũng là ước lượng; với n lớn nó gần bằng 1.96 của phân phối chuẩn.

```python
import numpy as np
from scipy import stats

rng = np.random.default_rng(42)

# One year (250 days) of daily strategy returns: true mean 0.05%, vol 1%
r = rng.normal(0.0005, 0.01, size=250)

n = r.size
mean = r.mean()
sd = r.std(ddof=1)                 # sample std: divide by n - 1
se = sd / np.sqrt(n)               # standard error of the mean
t_crit = stats.t.ppf(0.975, df=n - 1)

print(f"mean = {mean:.4%}   sd = {sd:.4%}   se = {se:.4%}")
print(f"t critical (95%, df={n-1}) = {t_crit:.3f}")
print(f"95% CI for the mean: [{mean - t_crit * se:.4%}, {mean + t_crit * se:.4%}]")

# The same interval from scipy
lo, hi = stats.t.interval(0.95, df=n - 1, loc=mean, scale=se)
print(f"scipy interval     : [{lo:.4%}, {hi:.4%}]")
```

```text
mean = 0.0013%   sd = 0.9408%   se = 0.0595%
t critical (95%, df=249) = 1.970
95% CI for the mean: [-0.1158%, 0.1185%]
scipy interval     : [-0.1158%, 0.1185%]
```

Trung bình thật là 0.05% mỗi ngày (khoảng 12.6% một năm), vậy mà trung bình mẫu của năm cụ thể này gần như đúng bằng 0. Khoảng tin cậy chạy từ khoảng -0.12% đến +0.12% mỗi ngày: từ "lỗ 29% một năm" đến "lãi 30% một năm". Đó là tất cả những gì một năm dữ liệu ngày nói được một cách trung thực.

> **Hiểu lầm thường gặp:** "Có 95% xác suất trung bình thật nằm trong [-0.116%, 0.119%]." Nói chặt chẽ, con số 95% mô tả *quy trình*: các khoảng dựng theo cách này bao được trung bình thật 95% số lần. Với một khoảng cụ thể đã tính, trung bình thật hoặc nằm trong, hoặc không.

---

## 7. Kiểm định giả thuyết và p-value

**Kiểm định giả thuyết** (hypothesis test) hỏi: *nếu không có hiệu ứng gì, dữ liệu của tôi đáng ngạc nhiên đến mức nào?*

| Thuật ngữ | Ý nghĩa | Ví dụ với chiến lược |
|---|---|---|
| **Giả thuyết không** `H0` | Lời giải thích nhàm chán | Lợi suất trung bình thật = 0 (không có edge) |
| **Giả thuyết đối** `H1` | Điều bạn hy vọng chứng minh | Lợi suất trung bình thật > 0 |
| **Thống kê kiểm định** | Một con số đo bằng chứng | `t = x̄ / SE` |
| **p-value** | P(dữ liệu cực đoan ít nhất như vậy, *nếu H0 đúng*) | 0.16 = chỉ nhiễu thôi cũng thường cho kết quả này |
| **Mức ý nghĩa** `α` | Ngưỡng chọn trước | 0.05 |
| **Sai lầm loại I** | Bác bỏ H0 khi H0 đúng (phát hiện giả) | Triển khai một chiến lược không có edge |
| **Sai lầm loại II** | Bỏ lỡ một hiệu ứng có thật | Loại bỏ một chiến lược thật sự hiệu quả |
| **Power** (lực kiểm định) | P(phát hiện hiệu ứng khi nó có thật) | Tăng theo n và độ lớn edge |

Quy trình luôn giống nhau:

```text
choose H0, H1, alpha  ->  compute statistic  ->  p-value
      p < alpha : reject H0 ("statistically significant")
      p >= alpha: fail to reject H0 (NOT the same as "H0 is true")
```

p-value **không phải** là:

- Xác suất H0 đúng.
- Xác suất chiến lược sẽ kiếm ra tiền.
- Một hiệu ứng lớn: với đủ dữ liệu, một edge 0.001 bp vẫn "có ý nghĩa thống kê" mà sau chi phí thì vô dụng.

> **Hiểu lầm thường gặp:** "p = 0.16, vậy có 84% khả năng chiến lược hiệu quả." p-value được tính *giả định* không có edge; không thể đổi nó thành xác suất có edge nếu không có prior — tức phép tính Bayes ở mục 4.

---

## 8. t-test trên lợi suất chiến lược

**t-test một mẫu** (one-sample t-test) kiểm tra xem trung bình có khác một giá trị (ở đây là 0) không:

```text
t = x̄ / (s / sqrt(n))       with n - 1 degrees of freedom
```

### Ví dụ tính tay

250 ngày, lợi suất ngày trung bình 0.08%, std 1.2%.

- `SE = 1.2% / sqrt(250) = 1.2% / 15.81 = 0.0759%`
- `t = 0.08 / 0.0759 = 1.054`
- p-value một phía (`H1`: trung bình > 0) tra bảng t với 249 bậc tự do: khoảng **0.146**. Không có ý nghĩa ở mức 5%.

### Mối liên hệ với Sharpe ratio

Vì `t = x̄ / s × sqrt(n)` và Sharpe ratio theo ngày là `x̄ / s`:

```text
t ≈ annualised Sharpe × sqrt(years of data)
```

Vậy một chiến lược có Sharpe năm thật bằng 1 cần khoảng **4 năm** dữ liệu ngày để đạt `t ≈ 2`. Sharpe 0.5 cần `(2 / 0.5)² = 16` năm. Đó là lý do backtest một năm gần như không chứng minh được gì về các chiến lược khiêm tốn.

```python
import numpy as np
from scipy import stats

rng = np.random.default_rng(42)

# Four years of daily returns: true mean 0.06%/day, vol 1% (Sharpe ~0.95)
r = rng.normal(0.0006, 0.01, size=1000)

res = stats.ttest_1samp(r, popmean=0.0, alternative="greater")
t_manual = r.mean() / (r.std(ddof=1) / np.sqrt(r.size))
sharpe_ann = r.mean() / r.std(ddof=1) * np.sqrt(252)

print(f"t (manual) = {t_manual:.3f}   t (scipy) = {res.statistic:.3f}")
print(f"one-sided p-value = {res.pvalue:.4f}")
print(f"annualised Sharpe = {sharpe_ann:.2f}   years = {r.size / 252:.2f}")
print(f"Sharpe * sqrt(years) = {sharpe_ann * np.sqrt(r.size / 252):.3f}")
```

```text
t (manual) = 0.994   t (scipy) = 0.994
one-sided p-value = 0.1601
annualised Sharpe = 0.50   years = 3.97
Sharpe * sqrt(years) = 0.994
```

Đọc kỹ: chiến lược **có edge thật** (Sharpe thật khoảng 0.95), vậy mà mẫu 4 năm này chỉ cho Sharpe 0.50 và p = 0.16. Đây là **sai lầm loại II**: kiểm định thiếu power. Nhiễu tác động cả hai chiều — nó tạo ra kẻ thắng giả *và* che giấu kẻ thắng thật.

### Các giả định cần kiểm tra

t-test giả định các quan sát gần như độc lập và có phương sai hữu hạn. Lợi suất ngày vi phạm điều này theo những cách quan trọng:

- **Tự tương quan** (autocorrelation — ví dụ chiến lược giữ vị thế nhiều ngày, hoặc lợi suất chồng lấn) làm SE ngây thơ quá nhỏ. Dùng sai số chuẩn Newey–West (HAC), có trong `statsmodels`.
- **Đuôi dày** làm CLT hội tụ chậm (topic 13); với vài trăm quan sát, t-test trên *trung bình* thường vẫn tạm ổn.
- **Không dừng** (non-stationarity): một trung bình thay đổi theo thời gian thì không có "giá trị thật" duy nhất để kiểm định.

---

## 9. Kiểm định nhiều lần và data snooping

Đây là sai lầm đắt giá nhất trong nghiên cứu định lượng. Nếu bạn kiểm định **một** chiến lược không có edge ở `α = 0.05`, bạn nhận dương tính giả 5% số lần. Kiểm định **100** chiến lược độc lập:

```text
P(at least one p < 0.05) = 1 - 0.95^100 = 0.994
```

Gần như chắc chắn có một chiến lược "có ý nghĩa", kể cả khi tất cả đều là nhiễu. Đây là **data snooping** (hay p-hacking): tìm qua rất nhiều biến thể rồi báo cáo cái tốt nhất.

```python
import numpy as np
from scipy import stats

rng = np.random.default_rng(42)
n_strategies, n_days = 100, 250

# 100 strategies with ZERO true edge: pure noise, 1% daily vol
returns = rng.normal(0.0, 0.01, size=(n_strategies, n_days))

res = stats.ttest_1samp(returns, popmean=0.0, axis=1, alternative="greater")
sharpe = returns.mean(axis=1) / returns.std(axis=1, ddof=1) * np.sqrt(252)

best = np.argmax(sharpe)
print(f"strategies with p < 0.05 : {np.sum(res.pvalue < 0.05)}")
print(f"best strategy            : #{best}, Sharpe {sharpe[best]:.2f}, p = {res.pvalue[best]:.4f}")
print(f"Bonferroni threshold     : {0.05 / n_strategies}")
print(f"survive Bonferroni       : {np.sum(res.pvalue < 0.05 / n_strategies)}")
print(f"P(at least one p<0.05)   : {1 - 0.95 ** n_strategies:.3f}  (if independent)")
```

```text
strategies with p < 0.05 : 9
best strategy            : #79, Sharpe 3.31, p = 0.0006
Bonferroni threshold     : 0.0005
survive Bonferroni       : 0
P(at least one p<0.05)   : 0.994  (if independent)
```

Nhiễu thuần tuý tạo ra chín chiến lược "có ý nghĩa" và Sharpe tốt nhất là **3.31** với p = 0.0006. Chỉ trình bày riêng cái đó thì nó trông như một phát hiện đổi đời.

### Cách phòng vệ

| Cách phòng vệ | Ý tưởng | Cái giá |
|---|---|---|
| **Bonferroni** | Dùng `α / m` cho m kiểm định (ở đây 0.0005) | Rất chặt; mất power |
| **Holm**, **Benjamini–Hochberg** | Hiệu chỉnh từng bước / kiểm soát tỉ lệ phát hiện giả (FDR) | Ít chặt hơn; có trong `statsmodels.stats.multitest` |
| **Dữ liệu out-of-sample** | Kiểm tra chiến lược thắng trên dữ liệu chưa hề đụng tới khi tìm kiếm | Cần dữ liệu bạn chưa dùng (topic 35) |
| **Đếm số lần thử** | Ghi lại mọi biến thể đã thử; hiệu chỉnh theo số đó | Là kỷ luật, không phải code |
| **Deflated Sharpe ratio** | Điều chỉnh Sharpe tốt nhất theo số lần thử và độ phi chuẩn | Topic 31 |

Hạ tầng của bạn có thể giúp: một nền tảng nghiên cứu **ghi lại mọi lần chạy backtest** (tham số, khoảng dữ liệu, kết quả) khiến số lần thử hiện rõ thay vì bị quên.

> **Góc phỏng vấn:** "Bạn thử 20 bộ tham số và bộ tốt nhất có p = 0.03. Có ý nghĩa không?" Không: với 20 lần thử, xác suất ít nhất một p < 0.05 do may mắn là `1 - 0.95^20 = 64%`. Bonferroni đòi p < 0.0025.

---

## 10. Bootstrap

Một số thống kê (Sharpe ratio, max drawdown, trung vị) có công thức sai số chuẩn rất rắc rối. **Bootstrap** né phần toán đó: coi mẫu của bạn như đại diện cho tổng thể, **lấy mẫu lại có hoàn lại** (resample with replacement) nhiều lần, và tính lại thống kê mỗi lần. Độ phân tán của kết quả ước lượng độ bất định do lấy mẫu.

```text
original sample (n days)
   -> resample n days WITH replacement  -> statistic #1
   -> resample n days WITH replacement  -> statistic #2
   ...  (B = 10,000 times)
   -> 2.5% and 97.5% percentiles = 95% bootstrap interval
```

```python
import numpy as np

rng = np.random.default_rng(42)
r = rng.normal(0.0006, 0.01, size=1000)        # same 4 years as before

def sharpe(x):
    return x.mean() / x.std(ddof=1) * np.sqrt(252)

# Bootstrap: resample days WITH replacement, recompute the statistic
B = 10_000
idx = rng.integers(0, r.size, size=(B, r.size))
boot = np.array([sharpe(r[i]) for i in idx])

lo, hi = np.percentile(boot, [2.5, 97.5])
print(f"sample Sharpe          : {sharpe(r):.2f}")
print(f"bootstrap 95% interval : [{lo:.2f}, {hi:.2f}]")
print(f"share of resamples <= 0: {(boot <= 0).mean():.3f}")
```

```text
sample Sharpe          : 0.50
bootstrap 95% interval : [-0.50, 1.48]
share of resamples <= 0: 0.164
```

Sharpe 0.50 thực ra có thể là bất cứ giá trị nào từ khoảng -0.5 đến 1.5. Tỉ lệ mẫu lặp có Sharpe ≤ 0 (0.164) rất gần p-value của t-test (0.160): hai con đường, cùng một kết luận.

**Lưu ý:** lấy mẫu lại từng ngày riêng lẻ phá huỷ cấu trúc thời gian (tự tương quan, volatility co cụm). Với chuỗi thời gian hãy dùng **block bootstrap** — lấy mẫu lại các khối, ví dụ 20 ngày liên tiếp — để các mẫu hình cục bộ được giữ lại. Bootstrap cũng là nền tảng của các đường PnL lấy mẫu lại trong Monte Carlo (topic 20).

> **Tự thử:** Chạy lại với `size=250` thay vì 1000 (một năm). Khoảng tin cậy của Sharpe rộng ra bao nhiêu?

---

## 11. Những cạm bẫy thường gặp

| Cạm bẫy | Vì sao gây hiểu nhầm | Cách làm tốt hơn |
|---|---|---|
| Thử nhiều biến thể, báo cáo một | Chắc chắn có phát hiện giả | Ghi lại số lần thử, hiệu chỉnh, giữ một tập holdout sạch |
| Đọc "không có ý nghĩa" thành "không có edge" | Power thấp che giấu hiệu ứng thật | Báo cáo CI; ước lượng cần bao nhiêu dữ liệu |
| Ý nghĩa thống kê khác ý nghĩa kinh tế | Edge nhỏ có thể có ý nghĩa nhưng lỗ sau chi phí | Kiểm định lợi suất *sau* phí và slippage |
| Bỏ qua tự tương quan | SE ngây thơ quá nhỏ, t-stat bị thổi phồng | SE dạng HAC (Newey–West), block bootstrap |
| Lợi suất chồng lấn (ví dụ lợi suất 20 ngày tính mỗi ngày) | Các quan sát không độc lập | Dùng dữ liệu không chồng lấn hoặc SE dạng HAC |
| Coi tương quan là nhân quả | Hai chuỗi bị chi phối bởi một yếu tố thứ ba | Suy nghĩ về cơ chế; kiểm tra out-of-sample |
| Dùng `ddof=0` với mẫu rất nhỏ | Đánh giá thấp phương sai | `ddof=1` cho thống kê mẫu |
| Chọn α sau khi thấy p-value | Biến kiểm định thành kể chuyện | Cố định α và kiểm định trước khi xem dữ liệu |

---

## 12. Bài tập thực hành

### Bài 1 — Giá trị kỳ vọng của một lệnh khớp khi làm market making

Một market maker kiếm spread +2 tick ở 60% số lệnh khớp, nhưng ở 40% số lệnh giá chạy ngược (adverse selection — bị chọn lọc bất lợi) làm lỗ -3 tick. Tính giá trị kỳ vọng và std mỗi lệnh khớp.

**Đáp án:** `EV = 0.6 × 2 + 0.4 × (-3) = 1.2 - 1.2 = 0` tick. `Var = 0.6 × 2² + 0.4 × 3² = 2.4 + 3.6 = 6`, `Std = sqrt(6) = 2.449` tick. Chạy bằng NumPy cho `EV = -2.2e-16` (bằng 0, sai khác do làm tròn số thực) và `std = 2.449`. Toàn rủi ro, không có edge: phần spread thu được bị adverse selection triệt tiêu đúng bằng (topic 30).

### Bài 2 — Bayes cho backtest

Giả sử 5% ý tưởng chiến lược team bạn kiểm tra có edge thật. Quy trình kiểm định của bạn cho qua 80% chiến lược thật (power) và 5% chiến lược giả (`α`). Một chiến lược vừa qua. Xác suất nó có thật là bao nhiêu?

**Đáp án:** `P(real | pass) = 0.05 × 0.8 / (0.05 × 0.8 + 0.95 × 0.05) = 0.04 / 0.0875 = 0.457`. Chưa tới một nửa số chiến lược vượt qua là thật, dù "tỉ lệ dương tính giả 5%". Prior thấp khiến việc vượt qua kiểm định chỉ là bằng chứng yếu.

### Bài 3 — Tính tay t-statistic

500 ngày, lợi suất ngày trung bình 0.04%, std 0.8%. Tính t-statistic và p-value một phía.

**Đáp án:** `SE = 0.8% / sqrt(500) = 0.8% / 22.36 = 0.0358%`. `t = 0.04 / 0.0358 = 1.118`. `stats.t.sf(1.118, 499)` cho `p = 0.132`. Không có ý nghĩa ở mức 5%.

### Bài 4 — Cần bao nhiêu dữ liệu?

Sharpe năm thật của một chiến lược là 0.5. Cần khoảng bao nhiêu năm dữ liệu ngày để kỳ vọng t-statistic bằng 2?

**Đáp án:** `t ≈ Sharpe × sqrt(years)`, nên `years = (2 / 0.5)² = 16`. Với Sharpe 1 là 4 năm, Sharpe 2 chỉ cần 1 năm. Các edge khiêm tốn gần như vô hình về mặt thống kê trong lịch sử ngắn.

### Bài 5 — Debug khoảng tin cậy

Báo cáo của một đồng nghiệp cho khoảng tin cậy hẹp đáng ngờ. Đoạn code:

```python
import numpy as np

rng = np.random.default_rng(42)
r = rng.normal(0.0005, 0.01, size=250)

se_bug = r.std() / r.size                      # the teammate's version
se_fix = r.std(ddof=1) / np.sqrt(r.size)       # standard error of the mean
print(f"buggy se = {se_bug:.6f}   correct se = {se_fix:.6f}   ratio = {se_fix / se_bug:.1f}")
```

```text
buggy se = 0.000038   correct se = 0.000595   ratio = 15.8
```

Sai ở đâu?

**Đáp án:** SE chia cho `n` thay vì `sqrt(n)`, làm nó nhỏ đi `sqrt(250) ≈ 15.8` lần. Mọi khoảng tin cậy hẹp đi 15.8 lần và mọi t-statistic to lên 15.8 lần: nhiễu sẽ trông cực kỳ có ý nghĩa. Vấn đề nhỏ hơn: `r.std()` dùng `ddof=0`. Cách sửa: `r.std(ddof=1) / np.sqrt(r.size)`.

### Bài 6 — Kiểm định nhiều lần trên lưới tham số

Bạn thử 20 cửa sổ moving average trên cùng dữ liệu với `α = 0.05`. Nếu không cái nào có edge thật và các kiểm định độc lập, xác suất ít nhất một cái trông có ý nghĩa là bao nhiêu? Nên dùng ngưỡng Bonferroni nào?

**Đáp án:** `1 - 0.95^20 = 0.642`, tức 64%. Bonferroni: `0.05 / 20 = 0.0025`. Trên thực tế 20 cửa sổ tương quan cao với nhau, nên xác suất dương tính giả thật thấp hơn 64% nhưng vẫn cao hơn 5% rất nhiều, và Bonferroni khá bảo thủ.

### Bài 7 — Phỏng vấn: tương quan bằng 0, phụ thuộc hoàn toàn

Cho `Z` có phân phối chuẩn tắc và `Y = Z²`. Y được xác định hoàn toàn bởi Z. `Corr(Z, Y)` bằng bao nhiêu?

**Đáp án:** `Cov(Z, Z²) = E[Z³] - E[Z]·E[Z²] = 0 - 0 = 0`, vì phân phối chuẩn đối xứng. Vậy tương quan bằng 0 dù phụ thuộc hoàn toàn. Với một triệu mẫu và `default_rng(42)`, `np.corrcoef` in ra `-0.0006`. Tương quan chỉ đo quan hệ *tuyến tính*: một chiến lược có PnL phụ thuộc *độ lớn* biến động thị trường (như long straddle) có thể có tương quan 0 với thị trường mà vẫn chịu rủi ro rất lớn từ nó.

---

## 13. Tóm tắt

- **Giá trị kỳ vọng** là kết quả trung bình mỗi lệnh; **phương sai** và **std** đo nhiễu. Kỳ vọng cộng được; phương sai chỉ cộng thẳng khi hiệp phương sai bằng 0.
- **Hiệp phương sai** và **tương quan** đo đồng biến tuyến tính. Tương quan nhiễu trong cửa sổ ngắn, thay đổi theo regime và bỏ sót phụ thuộc phi tuyến.
- **Định lý Bayes** biến `P(tín hiệu | sự kiện)` thành `P(sự kiện | tín hiệu)`. Với sự kiện hiếm, đa số cảnh báo là báo động giả (ngụy biện tỉ lệ nền).
- **Sai số chuẩn** `s / sqrt(n)` đo nhiễu của trung bình mẫu. **Khoảng tin cậy** là `ước lượng ± t_crit × SE`.
- **p-value** là xác suất có dữ liệu cực đoan như vậy *nếu H0 đúng* — không phải xác suất H0 đúng. `t ≈ Sharpe × sqrt(số năm)`.
- **Kiểm định nhiều lần** chắc chắn sinh phát hiện giả; hiệu chỉnh bằng Bonferroni/FDR, ghi lại mọi lần thử và giữ dữ liệu out-of-sample chưa đụng tới.
- **Bootstrap** ước lượng độ bất định bằng cách lấy mẫu lại; dùng khối (block) cho chuỗi thời gian.

### Thuật ngữ chính

| Thuật ngữ | Nghĩa dễ hiểu |
|---|---|
| Expected value (giá trị kỳ vọng) | Trung bình các kết quả có trọng số xác suất |
| Covariance / correlation | Hai biến đi cùng nhau ra sao (correlation được chuẩn hoá về -1..+1) |
| Định lý Bayes | Quy tắc cập nhật xác suất sau khi thấy bằng chứng |
| Base-rate fallacy (ngụy biện tỉ lệ nền) | Quên mất sự kiện hiếm đến đâu khi đọc một tín hiệu |
| Standard error (sai số chuẩn) | Std của một ước lượng qua các mẫu giả định |
| Confidence interval (khoảng tin cậy) | Khoảng từ một quy trình bao được giá trị thật 95% số lần |
| Null hypothesis (giả thuyết không) | Lời giải thích "không có hiệu ứng" mà kiểm định cố bác bỏ |
| p-value | Xác suất có dữ liệu cực đoan như vậy nếu H0 đúng |
| Sai lầm loại I / loại II | Phát hiện giả / bỏ lỡ hiệu ứng thật |
| Power (lực kiểm định) | Xác suất phát hiện được một hiệu ứng có thật |
| Data snooping | Lục qua rất nhiều biến thể cho tới khi có cái trông có ý nghĩa |
| Bootstrap | Lấy mẫu lại dữ liệu để ước lượng độ bất định |

### Đọc thêm

- David Freedman, Robert Pisani & Roger Purves, *Statistics* — giải thích rõ nhất kiểm định và khoảng tin cậy thực sự nghĩa là gì.
- Campbell Harvey, Yan Liu & Heqing Zhu, "…and the Cross-Section of Expected Returns" (2016) — kiểm định nhiều lần trong nghiên cứu tài chính.
- Marcos López de Prado, *Advances in Financial Machine Learning* — overfitting trong backtest và deflated Sharpe ratio (topic 31).

**Tiếp theo:** topic 15 chuyển từ từng chuỗi lợi suất riêng lẻ sang cả danh mục với vector, ma trận, ma trận hiệp phương sai và PCA.
