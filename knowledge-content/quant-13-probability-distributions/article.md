# Xác suất & phân phối – Đuôi dày trong lợi suất thị trường

## 1. Vì sao quant developer cần nắm chắc phần này

3 giờ sáng, BTC-perp vừa giảm 10% trong một ngày. Dashboard rủi ro bạn xây báo volatility (độ biến động) theo ngày là 2%, nên cú giảm này là "sự kiện 5-sigma". Theo **phân phối chuẩn** (normal distribution), chuyện đó chỉ xảy ra khoảng một lần trong vài nghìn năm. Vậy mà ai trên desk cũng đã thấy những cú như vậy vài lần.

Phép tính không sai. **Mô hình** mới sai: lợi suất thật không có phân phối chuẩn. Chúng có **đuôi dày** (fat tails): những ngày cực đoan xảy ra thường xuyên hơn nhiều so với đường hình chuông dự đoán.

Là quant developer, bạn sẽ gặp phân phối ở khắp nơi:

- **Hệ thống rủi ro** biến "volatility 2%" thành "ngày mai tệ nhất có thể ra sao?" (VaR, topic 27). Câu trả lời phụ thuộc vào phân phối bạn giả định.
- **Bộ mô phỏng** sinh lợi suất ngẫu nhiên (Monte Carlo, topic 20). Sai phân phối thì stress test quá "hiền".
- **Code thống kê** (t-test, topic 14) ngầm chứa giả định về phân phối.
- **Phỏng vấn** gần như luôn có câu đố xác suất.

> **Không phải lời khuyên đầu tư.** Mọi thứ ở đây là thống kê và thực hành kỹ thuật. Không phân phối nào, dù fit tốt đến đâu, cho bạn biết thị trường ngày mai sẽ làm gì.

---

## 2. Biến ngẫu nhiên, PMF, PDF và CDF

**Biến ngẫu nhiên** (random variable) là một con số được quyết định bởi một kết quả ngẫu nhiên: mặt xúc xắc, lợi suất SPY ngày mai, số lệnh được khớp (fill) trong phút tới.

- Biến ngẫu nhiên **rời rạc** (discrete) nhận các giá trị đếm được (mặt xúc xắc, số giao dịch).
- Biến ngẫu nhiên **liên tục** (continuous) nhận bất kỳ giá trị nào trong một khoảng (lợi suất -0.0137...).

Ba hàm mô tả chúng:

| Hàm | Dùng cho | Ý nghĩa |
|---|---|---|
| **PMF** (probability mass function – hàm khối xác suất) | rời rạc | `P(X = x)`, xác suất của từng giá trị cụ thể |
| **PDF** (probability density function – hàm mật độ) | liên tục | mật độ `f(x)`; xác suất = diện tích dưới đường cong |
| **CDF** (cumulative distribution function – hàm phân phối tích luỹ) | cả hai | `F(x) = P(X <= x)`, tăng từ 0 lên 1 |

Với biến liên tục, `P(X = đúng 0.01)` bằng 0. Chỉ các khoảng mới có xác suất: `P(a < X <= b) = F(b) - F(a)`. Giá trị PDF có thể lớn hơn 1 (đó là mật độ, không phải xác suất); tổng diện tích luôn bằng 1.

### Ví dụ tính tay: tổng hai con xúc xắc

Có 6 × 6 = 36 kết quả đồng khả năng. Tổng 7 có 6 cách (1+6, 2+5, 3+4, 4+3, 5+2, 6+1), nên `P(tổng = 7) = 6/36 = 0.1667`. Tổng 2 chỉ có (1,1): `1/36 = 0.0278`.

CDF cộng dồn PMF: `P(tổng <= 4) = (1 + 2 + 3)/36 = 6/36 = 0.1667`.

```python
import numpy as np

# PMF of the sum of two fair dice, built by counting all 36 outcomes
faces = np.arange(1, 7)
sums = (faces[:, None] + faces[None, :]).ravel()
values, counts = np.unique(sums, return_counts=True)
pmf = counts / 36
cdf = np.cumsum(pmf)

print("counts:", dict(zip(values.tolist(), counts.tolist())))
print("P(sum = 7)  =", round(pmf[values == 7][0], 4))
print("P(sum <= 4) =", round(cdf[values == 4][0], 4))
print("P(sum > 9)  =", round(1 - cdf[values == 9][0], 4))
```

```text
counts: {2: 1, 3: 2, 4: 3, 5: 4, 6: 5, 7: 6, 8: 5, 9: 4, 10: 3, 11: 2, 12: 1}
P(sum = 7)  = 0.1667
P(sum <= 4) = 0.1667
P(sum > 9)  = 0.1667
```

`P(X > x) = 1 - F(x)` gọi là **survival function** (`sf` trong SciPy, chính xác hơn `1 - cdf` khi xác suất đuôi rất nhỏ). Hàm ngược của CDF là **hàm phân vị** (quantile function, `ppf`): "lợi suất nào tệ hơn 99% số ngày?" — đó là lõi của VaR tham số.

---

## 3. Phân phối chuẩn

**Phân phối chuẩn** (normal, Gaussian) `N(μ, σ²)` là đường hình chuông, mô tả bằng hai con số: trung bình `μ` (tâm) và độ lệch chuẩn `σ` (độ rộng). **Phân phối chuẩn tắc** `Z` có `μ = 0`, `σ = 1`.

Mọi giá trị chuẩn đều đổi được sang **z-score**: `z = (x - μ) / σ`, tức "cách trung bình bao nhiêu độ lệch chuẩn". Đây chính là chữ "sigma" trong "cú biến động 5-sigma".

Quy tắc ai cũng thuộc:

| Khoảng | Xác suất nằm trong | Nằm ngoài (hai đuôi) |
|---|---|---|
| ±1σ | 68.27% | khoảng 1 ngày trong 3 |
| ±2σ | 95.45% | khoảng 1 ngày trong 22 |
| ±3σ | 99.73% | khoảng 1 ngày trong 370 |

### Ví dụ tính tay

Một cổ phiếu có lợi suất ngày trung bình 0, volatility 2%. Nếu lợi suất có phân phối chuẩn, khả năng có một ngày -5% là bao nhiêu?

- `z = (-0.05 - 0) / 0.02 = -2.5`
- Tra bảng z: `P(Z <= -2.5) ≈ 0.0062`
- Trong 252 ngày giao dịch: `252 × 0.0062 ≈ 1.56` ngày như vậy mỗi năm.

```python
from scipy.stats import norm

# Daily return model: mean 0, volatility 2% per day
mu, sigma = 0.0, 0.02

x = -0.05                       # a -5% day
z = (x - mu) / sigma
print(f"z-score of a -5% day : {z:.2f}")
print(f"P(return <= -5%)     : {norm.cdf(x, loc=mu, scale=sigma):.5f}")
print(f"expected per 252 days: {252 * norm.cdf(z):.2f}")

# The 68-95-99.7 rule
for k in (1, 2, 3):
    print(f"P(|Z| < {k}) = {norm.cdf(k) - norm.cdf(-k):.4f}")

# The other direction: the 1% worst day (a quantile, via the inverse CDF)
print(f"1% quantile of daily return: {norm.ppf(0.01, loc=mu, scale=sigma):.4%}")
```

```text
z-score of a -5% day : -2.50
P(return <= -5%)     : 0.00621
expected per 252 days: 1.56
P(|Z| < 1) = 0.6827
P(|Z| < 2) = 0.9545
P(|Z| < 3) = 0.9973
1% quantile of daily return: -4.6527%
```

Phân vị 1% là `-4.65%` = `-2.326 × 2%`: VaR tham số chỉ đơn giản là "phân vị chuẩn × volatility".

### Vì sao phân phối chuẩn vẫn có mặt khắp nơi

Nó chỉ có hai tham số, tổng các biến chuẩn vẫn là chuẩn, và định lý giới hạn trung tâm (mục 9) đẩy các giá trị trung bình về phía nó. Tốt cho **giá trị trung bình** như lợi suất trung bình của một chiến lược; kém cho **lợi suất từng ngày ở vùng đuôi**.

> **Hiểu lầm thường gặp:** "Volatility 2% nghĩa là giá sẽ không chạy quá 2%." Volatility là một độ lệch chuẩn. Theo mô hình chuẩn, khoảng một ngày trong ba sẽ chạy quá 1σ, và với đuôi dày thật sự thì ngày 5σ chẳng hiếm chút nào.

---

## 4. Phân phối log-normal và giá

Giá không thể xuống dưới 0, nhưng phân phối chuẩn cho phép mọi số âm. Cách sửa chuẩn mực: mô hình hoá **lợi suất log** (log return) `r = ln(P1 / P0)` là phân phối chuẩn. Khi đó

```text
P1 = P0 × exp(r),   r ~ N(μ, σ²)
```

và `P1` có phân phối **log-normal**: luôn dương, lệch phải (đuôi dài về phía lãi lớn, lỗ tối đa -100%). Đây là giả định nằm sau chuyển động Brown hình học và Black–Scholes (topic 20 và 22).

Hai sự thật hay làm người ta vấp:

| Đại lượng | Công thức | Ví dụ: P0 = 100, μ = 0, σ = 0.20 |
|---|---|---|
| Trung vị của P1 | `P0 × exp(μ)` | 100.00 |
| Trung bình của P1 | `P0 × exp(μ + σ²/2)` | `100 × exp(0.02)` = 102.02 |

Trung bình cao hơn trung vị vì đuôi phải dài hơn. Một nửa số đường giá kết thúc dưới 100, nhưng giá trung bình lại là 102.

### Lợi suất log cộng được, lợi suất đơn thì không

Nếu giá tăng +10% rồi giảm -10%, tổng lợi suất đơn (simple return) bằng 0, nhưng bạn đã lỗ: `1.10 × 0.90 = 0.99`, tổng cộng -1%. Lợi suất log cộng đúng: `ln(1.10) + ln(0.90) = 0.0953 - 0.1054 = -0.0101`, và `exp(-0.0101) - 1 = -1%`.

```python
import numpy as np

rng = np.random.default_rng(42)

# One year of log returns: mu = 0, sigma = 20% per year, start at 100
P0, mu, sigma = 100.0, 0.0, 0.20
log_ret = rng.normal(mu, sigma, size=1_000_000)
P1 = P0 * np.exp(log_ret)       # log-normal prices: never below zero

print(f"min price      : {P1.min():.2f}")
print(f"median price   : {np.median(P1):.2f}   theory {P0 * np.exp(mu):.2f}")
print(f"mean price     : {P1.mean():.2f}   theory {P0 * np.exp(mu + sigma**2 / 2):.2f}")
print(f"P(price < 100) : {(P1 < 100).mean():.4f}")

# Log returns add across days; simple returns do not
daily = np.array([0.10, -0.10])             # +10% then -10% (simple)
print("sum of simple returns :", daily.sum())
print("true 2-day return     :", round(np.prod(1 + daily) - 1, 4))
log_daily = np.log1p(daily)
print("sum of log returns    :", round(log_daily.sum(), 4),
      "-> exp(sum) - 1 =", round(np.expm1(log_daily.sum()), 4))
```

```text
min price      : 37.32
median price   : 99.98   theory 100.00
mean price     : 102.02   theory 102.02
P(price < 100) : 0.5003
sum of simple returns : 0.0
true 2-day return     : -0.01
sum of log returns    : -0.0101 -> exp(sum) - 1 = -0.01
```

Nên dùng `np.log1p(x)` / `np.expm1(x)` thay cho `np.log(1 + x)` / `np.exp(x) - 1`: chúng giữ được độ chính xác với lợi suất cực nhỏ ở mức tick.

> **Góc phỏng vấn:** "Lợi suất log của một cổ phiếu là N(0, σ²). Giá kỳ vọng cao hơn, thấp hơn hay bằng giá hôm nay?" Cao hơn: `E[P1] = P0 × exp(σ²/2)`, trong khi trung vị không đổi.

---

## 5. Moment: trung bình, phương sai, độ lệch (skewness) và độ nhọn (kurtosis)

**Moment** tóm tắt hình dạng một phân phối bằng vài con số. Với `m` là trung bình và `mk = trung bình của (x - m)^k`:

| Moment | Công thức | Nói gì về lợi suất |
|---|---|---|
| Trung bình | `m` | xu hướng (drift) điển hình — rất nhỏ và nhiễu với lợi suất ngày |
| Phương sai | `m2` (std = `sqrt(m2)`) | độ lớn của biến động thường gặp, tức volatility |
| **Skewness** | `m3 / m2^1.5` | độ bất đối xứng: âm = đuôi trái dài (sập giá) |
| **Kurtosis** | `m4 / m2^2` | độ nặng của đuôi: phân phối chuẩn = 3 |
| **Excess kurtosis** | `m4 / m2^2 - 3` | 0 với phân phối chuẩn; > 0 = **đuôi dày** (leptokurtic) |

### Ví dụ tính tay: "nhặt từng đồng xu"

Một chiến lược bán option kiểu "bán bảo hiểm" lãi +1% trong sáu ngày và lỗ -6% vào ngày thứ bảy. Lợi suất: `[1, 1, 1, 1, 1, 1, -6]` (đơn vị %).

1. Trung bình: `(6 - 6) / 7 = 0`.
2. `m2 = (6 × 1² + 6²) / 7 = (6 + 36) / 7 = 6`.
3. `m3 = (6 × 1³ + (-6)³) / 7 = (6 - 216) / 7 = -30`.
4. `m4 = (6 × 1⁴ + 6⁴) / 7 = (6 + 1296) / 7 = 186`.
5. Skewness `= -30 / 6^1.5 = -30 / 14.70 = -2.04`.
6. Kurtosis `= 186 / 36 = 5.17`, excess kurtosis `= 2.17`.

Skew âm mạnh cộng đuôi dày: lãi nhỏ đều đặn, thỉnh thoảng lỗ lớn. Chỉ nhìn Sharpe ratio thì hoàn toàn không thấy hình dạng này.

```python
import numpy as np
from scipy.stats import skew, kurtosis

# Six small wins, one big loss (in %): a "picking up pennies" profile
r = np.array([1, 1, 1, 1, 1, 1, -6], dtype=float)

m = r.mean()
m2 = np.mean((r - m) ** 2)      # population variance
m3 = np.mean((r - m) ** 3)
m4 = np.mean((r - m) ** 4)

print(f"mean={m:.3f}  m2={m2:.3f}  m3={m3:.3f}  m4={m4:.3f}")
print(f"skew (by hand)   = {m3 / m2**1.5:.4f}")
print(f"kurtosis (hand)  = {m4 / m2**2:.4f}")
print(f"scipy skew       = {skew(r):.4f}")
print(f"scipy kurtosis   = {kurtosis(r):.4f}   <- EXCESS kurtosis (Fisher)")
print(f"scipy fisher=False = {kurtosis(r, fisher=False):.4f}")
```

```text
mean=0.000  m2=6.000  m3=-30.000  m4=186.000
skew (by hand)   = -2.0412
kurtosis (hand)  = 5.1667
scipy skew       = -2.0412
scipy kurtosis   = 2.1667   <- EXCESS kurtosis (Fisher)
scipy fisher=False = 5.1667
```

`scipy.stats.kurtosis` mặc định trả về **excess** kurtosis (`fisher=True`), còn pandas `Series.kurt()` trả về excess kurtosis đã hiệu chỉnh độ chệch. So kết quả của công cụ này với "3" và công cụ kia với "0" là một bug kinh điển.

> **Hiểu lầm thường gặp:** "Kurtosis cao nghĩa là phân phối nhọn." Luỹ thừa bậc bốn khiến các độ lệch lớn chiếm ưu thế: hãy nghĩ "độ nặng của đuôi", không phải "độ nhọn".

---

## 6. Student-t và đuôi dày

Phân phối **Student-t** có thêm một tham số, **bậc tự do** (degrees of freedom) `ν` (nu). `ν` nhỏ nghĩa là đuôi nặng; khi `ν → ∞` nó trở thành phân phối chuẩn. Đây là "con ngựa thồ" đơn giản nhất cho lợi suất đuôi dày.

Các sự thật chính (với t chuẩn):

| ν | Phương sai `ν/(ν-2)` | Excess kurtosis `6/(ν-4)` |
|---|---|---|
| 3 | 3.000 | vô cùng (moment bậc 4 không tồn tại) |
| 5 | 1.667 | 6.00 |
| 10 | 1.250 | 1.00 |
| 30 | 1.071 | 0.23 |

Phương sai chỉ tồn tại khi `ν > 2`, kurtosis chỉ khi `ν > 4`; ở `ν = 1` (phân phối **Cauchy**) đến trung bình cũng không tồn tại.

Để so công bằng với phân phối chuẩn, hãy co giãn t sao cho phương sai bằng 1: nhân các mẫu với `sqrt((ν-2)/ν)`. Lúc này hai phân phối có cùng volatility, chỉ khác hình dạng:

```python
import numpy as np
from scipy.stats import norm, t

# Two-sided probability of a k-sigma move: normal vs Student-t
# rescaled to the same variance (std = 1)
print(" k   normal     t(nu=5)    t(nu=3)")
for k in (2, 3, 4, 5, 6):
    row = [2 * norm.sf(k)]
    for nu in (5, 3):
        scale = np.sqrt((nu - 2) / nu)      # makes the t variance exactly 1
        row.append(2 * t.sf(k / scale, df=nu))
    print(f" {k}   " + "   ".join(f"{p:.2e}" for p in row))
```

```text
 k   normal     t(nu=5)    t(nu=3)
 2   4.55e-02   4.93e-02   4.05e-02
 3   2.70e-03   1.17e-02   1.38e-02
 4   6.33e-05   3.57e-03   6.17e-03
 5   5.73e-07   1.33e-03   3.24e-03
 6   1.97e-09   5.73e-04   1.90e-03
```

Đọc dòng 5σ: phân phối chuẩn cho `5.7e-7` (khoảng một lần trong 7.000 năm), t(3) cùng phương sai cho `3.2e-3` (khoảng mỗi năm một lần): tần suất cao gấp hơn 5.000 lần. Ở 2σ, t(3) lại *ít* khả năng hơn phân phối chuẩn: phân phối đuôi dày dồn nhiều khối lượng hơn vào phần giữa và phần đuôi xa, và ít hơn ở phần "vai".

---

## 7. Lợi suất thật so với phân phối chuẩn: mô phỏng và so đuôi

Ở đây ta không tải dữ liệu thật (không gọi mạng), nên ta mô phỏng mười năm lợi suất ngày "giống thị trường" từ t(3) co giãn về volatility 2% một ngày, rồi so với một phân phối chuẩn cùng volatility. Các nghiên cứu thực nghiệm về lợi suất cổ phiếu và crypto thường thấy hành vi đuôi kiểu này; giá trị ν cụ thể thay đổi theo tài sản và giai đoạn.

```python
import numpy as np
from scipy.stats import norm, kurtosis, skew, jarque_bera

rng = np.random.default_rng(42)
n_days, vol, nu = 2520, 0.02, 3          # ~10 years of daily returns

# "Market-like" returns: Student-t(3) rescaled to 2% daily volatility
fat = rng.standard_t(nu, size=n_days) * vol * np.sqrt((nu - 2) / nu)
# What a normal model assumes: same volatility, thin tails
thin = rng.normal(0, vol, size=n_days)

for name, r in (("normal", thin), ("t(3)", fat)):
    s = r.std(ddof=1)
    z = (r - r.mean()) / s
    jb = jarque_bera(r)
    print(f"{name:7s} std={s:.4f} skew={skew(r):+.2f} "
          f"excess kurt={kurtosis(r):6.2f} worst={r.min():+.2%} "
          f"days |z|>4: {np.sum(np.abs(z) > 4):3d}  JB p={jb.pvalue:.3g}")

print(f"normal model expects {n_days * 2 * norm.sf(4):.2f} days beyond 4 sigma")

# Compare quantiles: empirical (fat) vs normal with the same std
s = fat.std(ddof=1)
print("\nquantile   empirical   normal")
for q in (0.001, 0.01, 0.05, 0.5, 0.95, 0.99, 0.999):
    print(f"{q:7.3f}   {np.quantile(fat, q):+.4f}    {norm.ppf(q, 0, s):+.4f}")
```

```text
normal  std=0.0204 skew=+0.03 excess kurt=  0.02 worst=-7.06% days |z|>4:   0  JB p=0.798
t(3)    std=0.0185 skew=+0.20 excess kurt=  7.28 worst=-10.56% days |z|>4:  17  JB p=0

normal model expects 0.16 days beyond 4 sigma

quantile   empirical   normal
  0.001   -0.0949    -0.0573
  0.010   -0.0545    -0.0431
  0.050   -0.0293    -0.0305
  0.500   +0.0001    +0.0000
  0.950   +0.0263    +0.0305
  0.990   +0.0501    +0.0431
  0.999   +0.0956    +0.0573
```

Đọc kết quả thế nào:

- **17 ngày vượt 4σ**, trong khi mô hình chuẩn chỉ kỳ vọng 0.16. Một hệ thống rủi ro dựa trên phân phối chuẩn sẽ gọi mỗi ngày đó là "cả đời mới gặp một lần".
- Ở **phân vị 5%** hai bên gần như khớp (-2.9% so với -3.1%); ở **phân vị 0.1%** mức lỗ của phân phối đuôi dày lớn hơn hai phần ba (-9.5% so với -5.7%). Rủi ro ở mức 95% có thể trông ổn trong khi rủi ro 99.9% bị đánh giá thấp nghiêm trọng.
- Kiểm định **Jarque–Bera** (skewness và kurtosis có khớp phân phối chuẩn không?) cho p ≈ 0: bác bỏ tính chuẩn. P-value là chủ đề của topic 14.
- Excess kurtosis của mẫu (7.28) rất nhiễu: giá trị thật của t(3) là vô cùng, và đổi seed sẽ ra một con số rất khác. Hãy coi ước lượng kurtosis là "lớn" hay "nhỏ", đừng coi là con số chính xác.

**Q-Q plot** (vẽ phân vị thực nghiệm so với phân vị chuẩn) cho thấy cùng điều này: dữ liệu chuẩn nằm trên một đường thẳng, đuôi dày uốn thành hình chữ S. Bảng phân vị ở trên chính là một Q-Q plot dạng chữ.

> **Tự thử:** Đổi `nu` thành 5 rồi 30 và chạy lại. Quan sát số ngày vượt 4σ và phân vị 0.1% co dần về giá trị của phân phối chuẩn.

---

## 8. Luật số lớn

**Luật số lớn** (law of large numbers, LLN) nói: trung bình của nhiều mẫu độc lập lấy từ cùng một phân phối sẽ hội tụ về trung bình thật, **nếu trung bình thật tồn tại**.

Đó là lý do Monte Carlo hoạt động (topic 20), và lý do một lợi thế (edge) nhỏ cần *rất nhiều* giao dịch mới lộ ra một cách đáng tin.

```python
import numpy as np

rng = np.random.default_rng(42)
n = 1_000_000

dice = rng.integers(1, 7, size=n)               # true mean 3.5
cauchy = rng.standard_cauchy(size=n)            # has NO mean at all

run_dice = np.cumsum(dice) / np.arange(1, n + 1)
run_cauchy = np.cumsum(cauchy) / np.arange(1, n + 1)

print("     N    dice mean   cauchy mean")
for k in (10, 100, 1_000, 10_000, 100_000, 1_000_000):
    print(f"{k:8d}   {run_dice[k-1]:.4f}     {run_cauchy[k-1]:+.4f}")
```

```text
     N    dice mean   cauchy mean
      10   3.1000     -2.8689
     100   3.6400     -0.1793
    1000   3.4880     +2.8556
   10000   3.4752     +0.6317
  100000   3.4998     +6.8763
 1000000   3.4981     +2.4559
```

Trung bình của xúc xắc ổn định quanh 3.5. Trung bình Cauchy không bao giờ ổn định: thỉnh thoảng một mẫu khổng lồ lại kéo nó đi chỗ khác. Lợi suất thật không phải Cauchy, nhưng bài học vẫn đúng: **đuôi càng dày, càng cần nhiều dữ liệu** thì trung bình mới đáng tin, và một ngày cực đoan có thể làm trung bình mẫu dịch đi rất nhiều.

> **Hiểu lầm thường gặp (gambler's fallacy – ngộ nhận của con bạc):** "Ra đỏ mười lần rồi, sắp tới phải ra đen." LLN không *sửa* kết quả quá khứ; nó *pha loãng* chúng bằng rất nhiều kết quả tương lai.

---

## 9. Định lý giới hạn trung tâm và giới hạn của nó

**Định lý giới hạn trung tâm** (central limit theorem, CLT): nếu `X1, ..., Xn` độc lập, cùng phân phối, có trung bình `μ` và **phương sai hữu hạn** `σ²`, thì tổng (hoặc trung bình) của chúng xấp xỉ phân phối chuẩn khi n lớn:

```text
sum of n draws  ≈  N(n·μ, n·σ²)
mean of n draws ≈  N(μ, σ²/n)     ->  standard error = σ / sqrt(n)
```

Vì vậy lợi suất ngày *trung bình* của một chiến lược trên 500 ngày gần với phân phối chuẩn, kể cả khi từng ngày có đuôi dày. Topic 14 xây t-test chính trên điều này.

### Hội tụ nhanh đến đâu?

Với các mẫu độc lập cùng phân phối, excess kurtosis giảm theo `κ / n`: tổng của n mẫu có excess kurtosis bằng `1/n` của một mẫu. Kiểm tra tay với t(6) (excess kurtosis `6/(6-4) = 3`): 5 ngày → `3/5 = 0.6`, 21 ngày → `3/21 = 0.14`.

```python
import numpy as np
from scipy.stats import kurtosis

rng = np.random.default_rng(42)

# Daily returns from Student-t(6): fat tails, excess kurtosis 6/(nu-4) = 3
daily = rng.standard_t(6, size=(400_000, 63))

print("horizon   sample excess kurt   theory 3/n")
for days in (1, 5, 21, 63):
    summed = daily[:, :days].sum(axis=1)
    print(f"{days:4d} d        {kurtosis(summed):5.2f}            {3 / days:5.2f}")
```

```text
horizon   sample excess kurt   theory 3/n
   1 d         2.77             3.00
   5 d         0.59             0.60
  21 d         0.14             0.14
  63 d         0.06             0.05
```

Dù có 400.000 mẫu, ước lượng cho một ngày (2.77) vẫn thấp hơn giá trị thật 3: phần đuôi rất khó ước lượng.

### Khi nào CLT làm bạn thất vọng

| Giả định | Thị trường thật làm gì | Hệ quả |
|---|---|---|
| Phương sai hữu hạn | Thường có, nhưng đuôi có thể rất nặng | Hội tụ có thể chậm; dữ liệu kiểu Cauchy không bao giờ hội tụ |
| Độc lập | Volatility co cụm: tuần yên ả, tuần dữ dội (topic 19) | Lợi suất tháng vẫn đuôi dày hơn mức `κ/n` dự đoán |
| Cùng phân phối | Regime (chế độ thị trường) thay đổi (cú sập 2020, các chu kỳ crypto) | Dữ liệu cũ mô tả một thị trường khác |

Quy tắc thực tế: dùng CLT cho **giá trị trung bình** (lợi suất trung bình, Sharpe ratio ước lượng), hết sức cẩn thận khi dùng cho **phần đuôi** (ngày tệ nhất, tháng tệ nhất, rủi ro bị thanh lý).

---

## 10. Câu đố xác suất kinh điển khi phỏng vấn

Phỏng vấn quant rất thích các câu hỏi xác suất ngắn. Khuôn mẫu: định nghĩa biến ngẫu nhiên, tìm một lập luận gọn (đối xứng, phân phối hình học, hoặc phương trình "bước đầu tiên"), rồi kiểm tra lại bằng mô phỏng.

### Câu đố 1 — Số lần tung đến khi ra mặt sáu

Mỗi lần tung thành công với `p = 1/6`. Số lần tung đến lần thành công đầu tiên có **phân phối hình học** (geometric), trung bình `1/p = 6`.

### Câu đố 2 — Số lần tung đồng xu đến khi ra hai mặt ngửa liên tiếp (HH)

Dùng **phân tích bước đầu tiên** (first-step analysis). Gọi `E0` = số lần tung kỳ vọng từ đầu, `E1` = số lần tung kỳ vọng khi lần vừa rồi là H.

```text
E0 = 1 + 0.5·E1 + 0.5·E0        (toss: H -> state 1, T -> back to start)
E1 = 1 + 0.5·0  + 0.5·E0        (toss: H -> done,    T -> back to start)
```

Từ dòng thứ nhất `E0 = 2 + E1`. Thế vào dòng thứ hai: `E1 = 1 + 0.5(2 + E1)`, nên `0.5·E1 = 2`, `E1 = 4`, `E0 = 6`.

Với **HT** đáp án chỉ là 4: khi đã có H, một T là xong, còn thêm H thì vẫn ở nguyên trạng thái đó, nên bạn không bao giờ bị quay về vạch xuất phát. Cùng xác suất cho mỗi cặp, nhưng thời gian chờ khác nhau: câu hỏi mẹo rất được ưa chuộng.

### Câu đố 3 — Tung xúc xắc, được tung lại một lần

Bạn tung một con xúc xắc và được trả tiền bằng số chấm. Bạn được tung lại một lần, nhưng khi đó phải giữ kết quả lần hai. Chiến lược tốt nhất và giá trị của trò chơi?

Tung lại có giá trị trung bình `3.5`, nên giữ 4, 5, 6 và tung lại khi ra 1, 2, 3:

```text
Value = P(keep)·E[face | keep] + P(re-roll)·3.5
      = 0.5 × 5 + 0.5 × 3.5 = 4.25
```

```python
import numpy as np

rng = np.random.default_rng(42)
N = 200_000

# Puzzle 1: expected rolls until the first six
rolls = rng.geometric(1 / 6, size=N)
print(f"rolls until a six : {rolls.mean():.3f}   (theory 6)")

# Puzzle 2: expected coin tosses until two heads in a row (HH) vs HT
def tosses_until(pattern, rng):
    last, n = "", 0
    while True:
        last = (last + ("H" if rng.random() < 0.5 else "T"))[-2:]
        n += 1
        if last == pattern:
            return n

hh = np.mean([tosses_until("HH", rng) for _ in range(N)])
ht = np.mean([tosses_until("HT", rng) for _ in range(N)])
print(f"tosses until HH   : {hh:.3f}   (theory 6)")
print(f"tosses until HT   : {ht:.3f}   (theory 4)")

# Puzzle 3: roll a die, you may re-roll once; keep the first roll if >= 4
first = rng.integers(1, 7, size=N)
second = rng.integers(1, 7, size=N)
payout = np.where(first >= 4, first, second)
print(f"re-roll game value: {payout.mean():.3f}   (theory 4.25)")
```

```text
rolls until a six : 5.994   (theory 6)
tosses until HH   : 5.984   (theory 6)
tosses until HT   : 3.998   (theory 4)
re-roll game value: 4.246   (theory 4.25)
```

> **Góc phỏng vấn:** Phương pháp quan trọng hơn con số. Nói to định nghĩa các trạng thái, viết phương trình, và đề nghị kiểm chứng bằng một đoạn mô phỏng ngắn.

---

## 11. Bẫy thường gặp khi làm việc với phân phối trong code

| Bẫy | Triệu chứng | Cách sửa |
|---|---|---|
| Lẫn quy ước kurtosis | "Kurtosis là 2.5, vậy đuôi mỏng" (thực ra đó là excess kurtosis) | Hiểu công cụ: SciPy và pandas báo **excess** kurtosis |
| Dùng `1 - cdf(x)` cho đuôi rất nhỏ | Trả về đúng 0 với x cực đoan | Dùng `sf(x)`, hoặc `logsf` cho giá trị rất nhỏ |
| Cộng lợi suất đơn theo thời gian | Lợi suất nhiều ngày bị sai, nhất là khi biến động lớn | Cộng lợi suất log, hoặc gộp lãi `prod(1 + r) - 1` |
| Dùng mô hình chuẩn cho rủi ro đuôi | Mức lỗ 99.9% bị đánh giá thấp nghiêm trọng | Dùng mô hình đuôi dày, kịch bản lịch sử hoặc stress |
| Nhầm tham số `scale` | Dùng `t(df=3)` như thể std bằng 1 (thật ra là `sqrt(3)` ≈ 1.73) | Co giãn bằng `sqrt((ν-2)/ν)` để khớp volatility mục tiêu |

---

## 12. Bài tập thực hành

### Bài 1 — Tính tay một đuôi phân phối chuẩn

Lợi suất ngày được mô hình hoá là chuẩn với trung bình 0 và volatility 1.5%. Xác suất một ngày tệ hơn -3% là bao nhiêu, và mô hình kỳ vọng bao nhiêu ngày như vậy trong một năm 252 ngày?

**Đáp án:** `z = -0.03 / 0.015 = -2`. `P(Z <= -2) = 0.0228`, nên khoảng `252 × 0.0228 = 5.7` ngày mỗi năm. Trong SciPy: `norm.cdf(-0.03, 0, 0.015)` cho `0.022750`, và `252 * norm.cdf(-2)` cho `5.73`.

### Bài 2 — Trung vị và trung bình log-normal

Một cổ phiếu đang giá 50. Lợi suất log một năm được mô hình hoá là `N(0.05, 0.30²)`. Tính trung vị và trung bình của giá sau một năm.

**Đáp án:** Trung vị `= 50 × exp(0.05) = 52.56`. Trung bình `= 50 × exp(0.05 + 0.09/2) = 50 × exp(0.095) = 54.98`. Chạy `50*np.exp(0.05)` và `50*np.exp(0.05 + 0.3**2/2)` in ra `52.5636` và `54.9829`. Khoảng chênh đến từ `σ²/2 = 0.045`: volatility càng cao, trung bình càng nằm xa trên trung vị.

### Bài 3 — Tính tay skewness và kurtosis

Tính skewness và excess kurtosis của `[-1, -1, -1, 3]`.

**Đáp án:** Trung bình = 0. `m2 = (1 + 1 + 1 + 9)/4 = 3`, `m3 = (-1 - 1 - 1 + 27)/4 = 6`, `m4 = (1 + 1 + 1 + 81)/4 = 21`. Skewness `= 6 / 3^1.5 = 1.1547` (dương: một lần lãi lớn). Kurtosis `= 21/9 = 2.333`, excess `= -0.667`. SciPy in ra `skew = 1.1547`, `kurtosis = -0.6667`, `kurtosis(fisher=False) = 2.3333`.

### Bài 4 — Debug hàm kiểm tra đuôi

Job giám sát của một đồng nghiệp đánh dấu các tài sản có đuôi dày:

```python
from scipy.stats import kurtosis

def has_fat_tails(returns):
    return kurtosis(returns) > 3
```

Nó gần như không đánh dấu gì, kể cả những tài sản có cú sập rõ ràng. Vì sao?

**Đáp án:** `scipy.stats.kurtosis` mặc định trả về **excess** kurtosis (phân phối chuẩn = 0). Điều kiện `> 3` vì vậy đòi kurtosis *toàn phần* trên 6. Chuỗi "nhặt đồng xu" (excess 2.17) bị bỏ sót. Cách sửa: so excess kurtosis với 0 cộng một biên độ, hoặc dùng `fisher=False` và so với 3; tốt hơn nữa, đếm thêm số ngày vượt 4σ, vì kurtosis mẫu rất nhiễu.

### Bài 5 — Bài toán của Chevalier de Méré

Điều nào dễ xảy ra hơn: ít nhất một mặt sáu trong 4 lần tung một con xúc xắc, hay ít nhất một cặp sáu-sáu trong 24 lần tung hai con xúc xắc?

**Đáp án:** Dùng phần bù. `1 - (5/6)^4 = 1 - 0.4823 = 0.5177`. `1 - (35/36)^24 = 0.4914`. Cược thứ nhất tốt hơn 50/50, cược thứ hai kém hơn một chút. Mẹo "ít nhất một = 1 trừ không có lần nào" là nước đi hữu ích nhất trong xác suất phỏng vấn.

### Bài 6 — Một ngày -8% hiếm đến mức nào?

Một tài sản có volatility ngày 2%. Báo cáo rủi ro gọi ngày -8% là "sự kiện 4-sigma". Nó nên xảy ra thường xuyên đến đâu theo (a) phân phối chuẩn và (b) t(3) co giãn về cùng volatility?

**Đáp án:** Xác suất một phía: chuẩn `norm.sf(4) = 3.17e-5`, một lần mỗi 31.574 ngày giao dịch, khoảng 125 năm một lần. Với t(3): `t.sf(4 / sqrt(1/3), 3) = 3.08e-3`, một lần mỗi 324 ngày, khoảng 1.3 năm một lần. Cùng volatility, tần suất chênh gần 100 lần. Ai chọn phân phối thì người đó đang chọn con số rủi ro.

### Bài 7 — Phỏng vấn: giá trị lớn nhất của hai con xúc xắc

Bạn tung hai con xúc xắc và lấy giá trị lớn hơn. Giá trị kỳ vọng là bao nhiêu?

**Đáp án:** `P(max <= k) = (k/6)²`, nên `P(max = k) = (k² - (k-1)²)/36 = (2k - 1)/36`: 1, 3, 5, 7, 9, 11 trên 36. Kỳ vọng `= (1·1 + 2·3 + 3·5 + 4·7 + 5·9 + 6·11)/36 = 161/36 = 4.472`. Mô phỏng một triệu lần với `default_rng(42)` cho `4.4711`.

---

## 13. Tóm tắt

- **PMF**/**PDF** mô tả biến ngẫu nhiên; **CDF** cho `P(X <= x)`, và hàm ngược của nó cho **phân vị** (lõi của VaR tham số).
- Phân phối **chuẩn** hợp với giá trị trung bình và nhiễu, không hợp với rủi ro đuôi.
- **Lợi suất log** chuẩn khiến giá có phân phối **log-normal**: luôn dương, trung bình cao hơn trung vị một hệ số `exp(σ²/2)`. Lợi suất log cộng được; lợi suất đơn phải gộp lãi.
- **Skewness** = độ bất đối xứng, **kurtosis** = độ nặng của đuôi (chuẩn là 3, excess là 0). Đa số thư viện báo excess kurtosis.
- **Student-t** với ν nhỏ: cùng volatility, nhưng biến động cực đoan dễ xảy ra hơn nhiều bậc độ lớn.
- **LLN**: trung bình hội tụ nếu trung bình thật tồn tại. **CLT**: tổng trông giống chuẩn nếu phương sai hữu hạn. Đuôi nặng, sự phụ thuộc và thay đổi regime làm cả hai chậm lại hoặc sụp đổ.
- Câu đố: định nghĩa trạng thái, dùng phần bù và phương trình bước đầu tiên, kiểm chứng bằng mô phỏng có seed.

### Thuật ngữ chính

| Thuật ngữ | Nghĩa dễ hiểu |
|---|---|
| Random variable (biến ngẫu nhiên) | Con số được quyết định bởi một kết quả ngẫu nhiên |
| PMF / PDF | Xác suất của từng giá trị / mật độ mà diện tích là xác suất |
| CDF | Xác suất nhỏ hơn hoặc bằng x |
| Quantile (phân vị) | Giá trị mà một tỉ lệ cho trước các kết quả nằm dưới nó |
| z-score | Khoảng cách tới trung bình, đo bằng số độ lệch chuẩn |
| Log-normal | Phân phối của `exp(chuẩn)`; mô hình chuẩn mực cho giá |
| Skewness | Độ bất đối xứng; âm = đuôi trái dài |
| Excess kurtosis | Độ nặng của đuôi so với phân phối chuẩn (chuẩn = 0) |
| Fat tails (đuôi dày) | Giá trị cực đoan xuất hiện nhiều hơn hẳn mức phân phối chuẩn dự đoán |
| Student-t | Phân phối hình chuông với đuôi nặng hơn, điều khiển bởi ν |
| LLN (luật số lớn) | Trung bình hội tụ về trung bình thật khi n tăng |
| CLT (định lý giới hạn trung tâm) | Tổng nhiều mẫu độc lập có phương sai hữu hạn trông giống phân phối chuẩn |

### Đọc thêm

- Joseph Blitzstein & Jessica Hwang, *Introduction to Probability* — rõ ràng, nhiều bài tập kiểu câu đố.
- Xinfeng Zhou, *A Practical Guide to Quantitative Finance Interviews* — chương xác suất là tài liệu luyện phỏng vấn tiêu chuẩn.

**Tiếp theo:** topic 14 biến các phân phối này thành quyết định: giá trị kỳ vọng, tương quan, định lý Bayes, và kiểm định xem lợi suất của một chiến lược là kỹ năng hay may mắn.
