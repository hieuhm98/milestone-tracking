# Hồi quy, Ridge & Lasso – Beta, hedge ratio và overfitting

## 1. Vì sao quant developer cần nắm chắc phần này

Một portfolio manager đang nắm $1M cổ phiếu công nghệ và muốn loại bỏ rủi ro thị trường của nó. Desk nên bán khống bao nhiêu SPY? Câu trả lời là **beta** của cổ phiếu, và beta là một hệ số **hồi quy** (regression). Cùng công cụ đó cho ra **hedge ratio** (tỉ lệ phòng hộ) của một giao dịch cặp (topic 29), **exposure theo yếu tố** của một quỹ, và mô hình nền đầu tiên cho mọi bài toán dự báo lợi suất.

Hồi quy cũng là nơi nghiên cứu định lượng hay tự lừa mình nhất: hai chuỗi giá không liên quan có R² = 0.79, mô hình toả sáng in-sample rồi thất bại out-of-sample, và cross-validation khiến nhiễu trông như kỹ năng. Topic này bao gồm bình phương tối thiểu thông thường (**OLS**) bằng tay và bằng code, beta và mô hình yếu tố, **R²** và phần dư, những gì hỏng trên dữ liệu tài chính, **overfitting**, hai cách điều chuẩn (regularisation) tiêu chuẩn **Ridge** và **Lasso**, và **cross-validation** làm đúng cách cho chuỗi thời gian.

> **Không phải lời khuyên đầu tư.** Các mô hình ở đây là bài tập thống kê trên dữ liệu mô phỏng. Một hồi quy đã fit chỉ mô tả mẫu quá khứ; nó không bảo đảm quan hệ đó còn đúng vào ngày mai.

---

## 2. Hồi quy tuyến tính đơn (OLS) bằng tay

Hồi quy tuyến tính đơn fit một đường thẳng qua các điểm `(x, y)`:

```text
y = α + β·x + ε
```

`β` (độ dốc) là **beta**, `α` (hệ số chặn) là **alpha**, và `ε` là **phần dư** (residual) mà đường thẳng không giải thích được.

**Bình phương tối thiểu thông thường** (ordinary least squares) chọn α và β để tổng bình phương phần dư nhỏ nhất. Nghiệm có dạng đóng:

```text
β = Cov(x, y) / Var(x) = Sxy / Sxx      where Sxy = Σ(x - x̄)(y - ȳ), Sxx = Σ(x - x̄)²
α = ȳ - β·x̄
```

### Ví dụ tính tay

Năm ngày lợi suất (%): thị trường `x = [-2, -1, 0, 1, 2]`, cổ phiếu `y = [-3, -1, 1, 1, 4]`.

1. Trung bình: `x̄ = 0`, `ȳ = 2/5 = 0.4`.
2. `Sxy = (-2)(-3.4) + (-1)(-1.4) + 0 + (1)(0.6) + (2)(3.6) = 6.8 + 1.4 + 0.6 + 7.2 = 16`.
3. `Sxx = 4 + 1 + 0 + 1 + 4 = 10`.
4. `β = 16 / 10 = 1.6`, `α = 0.4 - 1.6 × 0 = 0.4`.

Cổ phiếu chạy 1.6% cho mỗi 1% thị trường chạy.

```python
import numpy as np

# Five days of returns (%): market x, stock y
x = np.array([-2.0, -1.0, 0.0, 1.0, 2.0])
y = np.array([-3.0, -1.0, 1.0, 1.0, 4.0])

beta = np.cov(x, y, ddof=1)[0, 1] / np.var(x, ddof=1)
alpha = y.mean() - beta * x.mean()
print(f"beta = {beta:.3f}   alpha = {alpha:.3f}")

fitted = alpha + beta * x
resid = y - fitted
print("fitted   :", fitted)
print("residuals:", resid)

r2 = 1 - np.sum(resid**2) / np.sum((y - y.mean())**2)
print(f"R^2 = {r2:.4f}")

# The same with np.polyfit (degree 1 returns [slope, intercept])
print("polyfit:", np.round(np.polyfit(x, y, 1), 3))
```

```text
beta = 1.600   alpha = 0.400
fitted   : [-2.8 -1.2  0.4  2.   3.6]
residuals: [-0.2  0.2  0.6 -1.   0.4]
R^2 = 0.9412
polyfit: [1.6 0.4]
```

Tổng các phần dư bằng 0 — OLS có hệ số chặn luôn như vậy. R² được giải thích ở mục 5.

---

## 3. Beta và hedge ratio trong thực tế

Ước lượng beta thật dùng hàng trăm ngày, và bạn cần **sai số chuẩn** cùng **khoảng tin cậy** đi kèm ước lượng (topic 14). `statsmodels` cho cả bảng:

```python
import numpy as np
import statsmodels.api as sm

rng = np.random.default_rng(42)
n = 500                                         # two years of daily returns

spy = rng.normal(0.0004, 0.010, n)
stock = 0.0002 + 1.3 * spy + rng.normal(0, 0.012, n)   # true beta 1.3

X = sm.add_constant(spy)                        # adds the intercept column
model = sm.OLS(stock, X).fit()

print(f"alpha = {model.params[0]:.5f}  (t = {model.tvalues[0]:.2f})")
print(f"beta  = {model.params[1]:.3f}    (SE = {model.bse[1]:.3f}, t = {model.tvalues[1]:.1f})")
print(f"R^2   = {model.rsquared:.3f}")
lo, hi = model.conf_int()[1]
print(f"95% CI for beta: [{lo:.3f}, {hi:.3f}]")

# Hedge: for $1,000,000 of the stock, short beta * $1,000,000 of SPY
notional = 1_000_000
print(f"hedge: short ${model.params[1] * notional:,.0f} of SPY")
```

```text
alpha = -0.00033  (t = -0.61)
beta  = 1.289    (SE = 0.057, t = 22.6)
R^2   = 0.506
95% CI for beta: [1.177, 1.401]
hedge: short $1,288,843 of SPY
```

**Beta chính xác** (t = 22.6, khoảng ±0.11). **Alpha thì không** (t = -0.61): alpha thật là +0.02% mỗi ngày, vậy mà ước lượng lại âm — trung bình khó ước lượng hơn độ dốc rất nhiều (topic 14). **R² = 0.51**: thị trường giải thích một nửa phương sai ngày; phần còn lại là rủi ro riêng của cổ phiếu mà hedge bằng SPY không loại được.

**Hedge ratio** chính là beta: bán khống khoảng $1.29M SPY cho mỗi $1M cổ phiếu. Với giao dịch cặp (topic 29), bạn hồi quy *giá* của chân này theo chân kia để có tỉ lệ — nhưng chỉ sau khi kiểm tra hai chuỗi đồng tích hợp (cointegrated), vì lý do mục 6 sẽ làm rõ.

> **Góc phỏng vấn:** "Bạn hedge rủi ro thị trường của một cổ phiếu thế nào?" Hồi quy lợi suất của nó theo lợi suất chỉ số, bán khống `beta × notional` của chỉ số, và nói thêm rằng beta trôi theo thời gian nên phải ước lượng lại trên cửa sổ cuộn và tái cân bằng hedge.

---

## 4. Hồi quy bội và mô hình yếu tố

Với nhiều biến giải thích, mô hình trở thành một phương trình ma trận:

```text
y = X·b + ε          X has shape (n, k+1): a column of 1s plus k factors
b = (XᵀX)⁻¹ Xᵀy      the "normal equations"
```

`XᵀX` (sai khác một hệ số) là ma trận hiệp phương sai của các yếu tố, nên các yếu tố gần trùng lặp làm nó có điều kiện kém (topic 15).

**Mô hình yếu tố** (factor model) giải thích lợi suất của một quỹ hay cổ phiếu bằng lợi suất của vài yếu tố chung: thị trường, quy mô (size — nhỏ trừ lớn), giá trị (value), momentum, v.v. Mỗi hệ số là một **exposure** (beta theo yếu tố); hệ số chặn là phần lợi suất mà các yếu tố không giải thích được.

```python
import numpy as np
np.set_printoptions(suppress=True)

rng = np.random.default_rng(42)
n = 750                                             # three years of daily data

# Three factor return series: market, size (small minus big), value
F = rng.normal(0, [0.010, 0.005, 0.005], size=(n, 3))
true_b = np.array([1.1, 0.4, -0.3])
y = 0.0001 + F @ true_b + rng.normal(0, 0.008, n)   # a fund's daily returns

X = np.column_stack([np.ones(n), F])                # intercept + 3 factors

# Normal equations (for teaching) vs least squares (for production)
b_normal = np.linalg.solve(X.T @ X, X.T @ y)
b_lstsq, *_ = np.linalg.lstsq(X, y, rcond=None)

print("true      :", np.r_[0.0001, true_b])
print("normal eq :", np.round(b_normal, 4))
print("lstsq     :", np.round(b_lstsq, 4))
```

```text
true      : [ 0.0001  1.1     0.4    -0.3   ]
normal eq : [ 0.0005  1.1204  0.399  -0.2685]
lstsq     : [ 0.0005  1.1204  0.399  -0.2685]
```

Ba beta theo yếu tố được khôi phục tốt; hệ số chặn thì lại không (0.0005 so với 0.0001). Trong production hãy dùng `np.linalg.lstsq` hoặc `statsmodels` (dựa trên QR/SVD, an toàn hơn về số học) thay vì tự tạo `XᵀX`.

---

## 5. R² và phần dư

**R²** (hệ số xác định) là tỉ lệ phương sai của y mà mô hình giải thích được:

```text
R² = 1 - SS_res / SS_tot      SS_res = Σ(y - ŷ)²,  SS_tot = Σ(y - ȳ)²
```

Từ mục 2: `SS_res = 0.04 + 0.04 + 0.36 + 1.00 + 0.16 = 1.6`, `SS_tot = 11.56 + 1.96 + 0.36 + 0.36 + 12.96 = 27.2`, nên `R² = 1 - 1.6/27.2 = 0.941`. Với hồi quy đơn, `R² = Corr(x, y)²`.

Trong tài chính R² dao động cực lớn: một cổ phiếu hồi quy theo chỉ số của nó có thể giải thích phần lớn phương sai ngày, trong khi một mô hình dự báo lợi suất ngày mai có thể chỉ đạt dưới 1% out-of-sample mà vẫn hữu ích cho một chiến lược có vòng quay cao.

**R² out-of-sample** — tính trên dữ liệu không dùng để fit — mới là con số trung thực. Nó có thể **âm**: mô hình dự báo tệ hơn cả việc dùng trung bình.

**R² hiệu chỉnh** (adjusted R²) phạt thêm biến giải thích, nhưng là hàng rào yếu (mục 7). Hãy nhìn cả **phần dư**: các cụm phần dư lớn theo thời gian nghĩa là volatility thay đổi, và những phần dư lớn nhất thường là lỗi dữ liệu hoặc sự kiện doanh nghiệp (corporate action).

---

## 6. Các giả định và những gì hỏng trên dữ liệu tài chính

Ước lượng OLS đáng tin (không chệch, sai số chuẩn đúng) dưới những giả định mà dữ liệu thị trường thường xuyên vi phạm:

| Giả định | Thị trường làm gì | Cách sửa |
|---|---|---|
| Phương sai phần dư không đổi (**homoskedasticity**) | Volatility co cụm: SE sai | SE robust (HC) hoặc HAC |
| Phần dư không tương quan | Lợi suất chồng lấn: t bị thổi phồng | SE dạng HAC (Newey–West) |
| **Tính dừng** (stationarity) | Giá có xu hướng, beta trôi: fit giả | Hồi quy lợi suất; cửa sổ cuộn |
| Không có ngoại lai cực đoan | Đuôi dày, tick lỗi chi phối | Làm sạch dữ liệu, winsorise |
| Không đa cộng tuyến | Yếu tố gần trùng lặp: beta bất ổn | Bỏ/gộp yếu tố, Ridge |

### Hồi quy giả: hai chuỗi giá không liên quan

```python
import numpy as np
import statsmodels.api as sm

rng = np.random.default_rng(42)
n = 1000

# Two INDEPENDENT random-walk price series (no relationship at all)
p1 = 100 + np.cumsum(rng.normal(0, 1, n))
p2 = 50 + np.cumsum(rng.normal(0, 1, n))

levels = sm.OLS(p2, sm.add_constant(p1)).fit()
print(f"prices : beta = {levels.params[1]:+.3f}  t = {levels.tvalues[1]:+.1f}  R^2 = {levels.rsquared:.3f}")

r1, r2 = np.diff(p1), np.diff(p2)               # changes (returns-like)
changes = sm.OLS(r2, sm.add_constant(r1)).fit()
print(f"changes: beta = {changes.params[1]:+.3f}  t = {changes.tvalues[1]:+.1f}  R^2 = {changes.rsquared:.3f}")
```

```text
prices : beta = +1.870  t = +61.0  R^2 = 0.789
changes: beta = -0.008  t = -0.2  R^2 = 0.000
```

Hai bước ngẫu nhiên (random walk) độc lập cho `t = 61` và `R² = 0.79` trên mức giá, vì hai chuỗi lang thang bất kỳ đều trông như có liên quan trong một cửa sổ hữu hạn; còn phần thay đổi của chúng cho thấy đúng là không có gì. Đây là **hồi quy giả** (spurious regression, được Granger và Newbold mô tả năm 1974). Ngoại lệ hợp lệ, **đồng tích hợp**, phải được kiểm định riêng (topic 29).

### Lợi suất chồng lấn: vì sao cần HAC

```python
import numpy as np
import statsmodels.api as sm

rng = np.random.default_rng(42)
n = 1000

# Daily returns with NO relationship, but we regress OVERLAPPING 20-day sums
x_daily = rng.normal(0, 0.01, n + 20)
y_daily = rng.normal(0, 0.01, n + 20)
x20 = np.convolve(x_daily, np.ones(20), "valid")[:n]   # rolling 20-day sums
y20 = np.convolve(y_daily, np.ones(20), "valid")[:n]

X = sm.add_constant(x20)
naive = sm.OLS(y20, X).fit()
hac = sm.OLS(y20, X).fit(cov_type="HAC", cov_kwds={"maxlags": 20})

print(f"beta = {naive.params[1]:+.3f}")
print(f"naive SE = {naive.bse[1]:.3f}   t = {naive.tvalues[1]:+.2f}")
print(f"HAC   SE = {hac.bse[1]:.3f}   t = {hac.tvalues[1]:+.2f}")
```

```text
beta = +0.083
naive SE = 0.033   t = +2.52
HAC   SE = 0.098   t = +0.85
```

Dữ liệu không liên quan, vậy mà t-stat ngây thơ 2.52 nói "có ý nghĩa". Hai cửa sổ 20 ngày liền kề chung 19 ngày, nên phần dư tự tương quan mạnh; sai số chuẩn HAC lớn gấp ba và hiệu ứng biến mất.

---

## 7. Overfitting

**Overfitting** (quá khớp) là khi mô hình học nhiễu trong mẫu huấn luyện thay vì tín hiệu. Mỗi tham số thêm vào cho OLS thêm tự do để uốn theo nhiễu, nên R² in-sample chỉ có thể tăng. Điều quan trọng là hiệu quả out-of-sample.

Ở đây một feature thật nhưng yếu được ghép với ngày càng nhiều feature thuần nhiễu; mô hình fit trên 250 ngày và kiểm tra trên 250 ngày tiếp theo:

```python
import numpy as np

rng = np.random.default_rng(42)
n_train, n_test, max_noise = 250, 250, 200

signal = rng.normal(0, 1, n_train + n_test)                 # one real feature
noise = rng.normal(0, 1, (n_train + n_test, max_noise))     # useless features
y = 0.1 * signal + rng.normal(0, 1, n_train + n_test)       # weak true effect

def r2(y_true, y_pred):
    return 1 - np.sum((y_true - y_pred) ** 2) / np.sum((y_true - y_true.mean()) ** 2)

print("noise features   in-sample R^2   out-of-sample R^2")
for k in (0, 10, 50, 100, 200):
    X = np.column_stack([np.ones(n_train + n_test), signal, noise[:, :k]])
    b, *_ = np.linalg.lstsq(X[:n_train], y[:n_train], rcond=None)
    print(f"{k:14d}   {r2(y[:n_train], X[:n_train] @ b):13.3f}   "
          f"{r2(y[n_train:], X[n_train:] @ b):17.3f}")
```

```text
noise features   in-sample R^2   out-of-sample R^2
             0           0.001               0.006
            10           0.109              -0.128
            50           0.276              -0.374
           100           0.544              -0.776
           200           0.841              -3.565
```

Với 200 feature nhiễu và 250 quan sát, R² in-sample là **0.84** — một "mô hình tuyệt vời" — còn R² out-of-sample là **-3.6**, tệ hơn rất nhiều so với dự báo bằng trung bình. Tín hiệu thật yếu ớt thì vô hình trong cả hai trường hợp.

Cách sửa: ít feature hơn và có lý do rõ ràng hơn, **điều chuẩn** (mục 8–9) và kiểm định trung thực (mục 10).

---

## 8. Hồi quy Ridge (L2)

**Ridge** thêm một khoản phạt vào độ lớn của các hệ số:

```text
minimise  Σ(y - Xb)² + λ·Σ b_j²          solution  b = (XᵀX + λI)⁻¹ Xᵀy
```

`λ` (lambda) điều khiển độ mạnh: `λ = 0` là OLS thường; λ lớn đẩy mọi hệ số về gần 0. Cộng thêm `λI` cũng nâng các trị riêng nhỏ của `XᵀX`, sửa được vấn đề điều kiện kém ở topic 15. Ridge đánh đổi một chút **độ chệch** (bias) để giảm mạnh **phương sai** (variance).

### Ví dụ tính tay

Một feature đã trừ trung bình: `b_ridge = Sxy / (Sxx + λ)`. Với dữ liệu mục 2 (`Sxy = 16`, `Sxx = 10`):

- `λ = 0`: `16/10 = 1.6` (OLS)
- `λ = 10`: `16/20 = 0.8`
- `λ = 40`: `16/50 = 0.32`

Hệ số co lại mượt mà nhưng không bao giờ về đúng 0.

Ridge cần **feature đã chuẩn hoá** (cùng thang đo), nếu không khoản phạt sẽ tác động không đều, và hệ số chặn không nên bị phạt (trừ trung bình X và y trước). Ở đây có 50 feature chuẩn hoá, trong đó chỉ 3 cái thực sự có tác dụng:

```python
import numpy as np

rng = np.random.default_rng(42)
n_train, n_test, k = 250, 250, 50

X = rng.normal(0, 1, (n_train + n_test, k))     # 50 standardised features
true_b = np.zeros(k)
true_b[:3] = 0.3                                # only the first 3 matter
y = X @ true_b + rng.normal(0, 1, n_train + n_test)

def ridge(X, y, lam):
    # Centre so the intercept is not penalised, then solve (X'X + lam I) b = X'y
    xm, ym = X.mean(axis=0), y.mean()
    Xc, yc = X - xm, y - ym
    b = np.linalg.solve(Xc.T @ Xc + lam * np.eye(X.shape[1]), Xc.T @ yc)
    return b, ym - xm @ b

def r2(y_true, y_pred):
    return 1 - np.sum((y_true - y_pred) ** 2) / np.sum((y_true - y_true.mean()) ** 2)

Xtr, ytr, Xte, yte = X[:n_train], y[:n_train], X[n_train:], y[n_train:]
print("   lambda   in-sample R^2   out-of-sample R^2   sum |b|")
for lam in (0, 10, 100, 300, 1000, 10000):
    b, a = ridge(Xtr, ytr, lam)
    print(f"{lam:9d}   {r2(ytr, a + Xtr @ b):13.3f}   {r2(yte, a + Xte @ b):17.3f}"
          f"   {np.abs(b).sum():7.3f}")
```

```text
   lambda   in-sample R^2   out-of-sample R^2   sum |b|
        0           0.409              -0.046     3.956
       10           0.408              -0.022     3.744
      100           0.369               0.063     2.608
      300           0.283               0.076     1.629
     1000           0.151               0.042     0.738
    10000           0.022              -0.007     0.095
```

R² in-sample giảm khi λ tăng, còn R² out-of-sample tăng từ -0.046 (OLS) lên 0.076 ở λ = 300, rồi giảm khi shrinkage giết luôn cả tín hiệu thật. Hình chữ U ngược đó là lý do λ phải được **tinh chỉnh** (tune) trên dữ liệu validation (mục 10). Trong scikit-learn đây là `Ridge(alpha=...)`.

---

## 9. Hồi quy Lasso (L1) và chọn feature

**Lasso** phạt trị tuyệt đối thay vì bình phương:

```text
minimise  ½·Σ(y - Xb)² + λ·Σ |b_j|
```

Hàm trị tuyệt đối có một góc nhọn tại 0, nên Lasso đưa nhiều hệ số về **đúng bằng 0**: nó thực hiện **chọn feature** (feature selection).

### Ví dụ tính tay

Với một feature đã trừ trung bình, nghiệm là **soft-thresholding** (ngưỡng mềm):

```text
b_lasso = sign(Sxy) · max(|Sxy| - λ, 0) / Sxx
```

Với `Sxy = 16`, `Sxx = 10`: `λ = 10` cho `(16 - 10)/10 = 0.6`; `λ = 16` trở lên cho đúng `0`.

```python
import numpy as np

x = np.array([-2.0, -1.0, 0.0, 1.0, 2.0])      # the section 2 data
y = np.array([-3.0, -1.0, 1.0, 1.0, 4.0])
xc, yc = x - x.mean(), y - y.mean()
Sxy, Sxx = xc @ yc, xc @ xc
print(f"Sxy = {Sxy}, Sxx = {Sxx}")

for lam in (0, 10, 40):
    print(f"ridge lambda={lam:3d}: beta = {Sxy / (Sxx + lam):.3f}")

for lam in (0, 10, 16, 20):
    beta = np.sign(Sxy) * max(abs(Sxy) - lam, 0) / Sxx     # soft-thresholding
    print(f"lasso lambda={lam:3d}: beta = {beta:.3f}")
```

```text
Sxy = 16.0, Sxx = 10.0
ridge lambda=  0: beta = 1.600
ridge lambda= 10: beta = 0.800
ridge lambda= 40: beta = 0.320
lasso lambda=  0: beta = 1.600
lasso lambda= 10: beta = 0.600
lasso lambda= 16: beta = 0.000
lasso lambda= 20: beta = 0.000
```

Với nhiều feature, Lasso được giải bằng **coordinate descent** (hạ theo từng toạ độ): lần lượt đi qua từng feature, áp soft-thresholding cho nó dựa trên phần dư của các feature còn lại. Trên cùng dữ liệu 50 feature như ví dụ Ridge:

```python
import numpy as np

rng = np.random.default_rng(42)
n_train, n_test, k = 250, 250, 50
X = rng.normal(0, 1, (n_train + n_test, k))     # same data as the Ridge example
true_b = np.zeros(k)
true_b[:3] = 0.3
y = X @ true_b + rng.normal(0, 1, n_train + n_test)

def soft(z, lam):
    return np.sign(z) * max(abs(z) - lam, 0.0)

def lasso(X, y, lam, n_iter=200):
    # Coordinate descent for 0.5 * ||y - a - X b||^2 + lam * sum|b|
    xm, ym = X.mean(axis=0), y.mean()
    Xc, yc = X - xm, y - ym
    b = np.zeros(X.shape[1])
    col_ss = (Xc ** 2).sum(axis=0)
    for _ in range(n_iter):
        for j in range(X.shape[1]):
            r_j = yc - Xc @ b + Xc[:, j] * b[j]          # residual without feature j
            b[j] = soft(Xc[:, j] @ r_j, lam) / col_ss[j]
    return b, ym - xm @ b

def r2(y_true, y_pred):
    return 1 - np.sum((y_true - y_pred) ** 2) / np.sum((y_true - y_true.mean()) ** 2)

Xtr, ytr, Xte, yte = X[:n_train], y[:n_train], X[n_train:], y[n_train:]
print("lambda  non-zero  out-of-sample R^2  selected features")
for lam in (5, 20, 40, 60, 100):
    b, a = lasso(Xtr, ytr, lam)
    nz = np.flatnonzero(b)
    shown = nz[:8].tolist() + (["..."] if len(nz) > 8 else [])
    print(f"{lam:6d}  {len(nz):8d}  {r2(yte, a + Xte @ b):17.3f}  {shown}")

# Lasso shrinks the survivors too: refit plain OLS on the selected features
b, a = lasso(Xtr, ytr, 60)
sel = np.flatnonzero(b)
Z = np.column_stack([np.ones(n_train + n_test), X[:, sel]])
coef, *_ = np.linalg.lstsq(Z[:n_train], ytr, rcond=None)
print(f"lasso coefs at lambda=60: {np.round(b[sel], 3)}")
print(f"OLS refit on {sel.tolist()}: coefs {np.round(coef[1:], 3)}, "
      f"out-of-sample R^2 = {r2(yte, Z[n_train:] @ coef):.3f}")
```

```text
lambda  non-zero  out-of-sample R^2  selected features
     5        39              0.058  [0, 1, 2, 4, 6, 8, 9, 10, '...']
    20        16              0.159  [0, 1, 2, 8, 15, 17, 19, 20, '...']
    40         4              0.123  [0, 1, 2, 8]
    60         3              0.040  [0, 1, 2]
   100         0             -0.016  []
lasso coefs at lambda=60: [0.085 0.004 0.042]
OLS refit on [0, 1, 2]: coefs [0.369 0.234 0.267], out-of-sample R^2 = 0.195
```

Ở λ = 60, Lasso giữ đúng ba feature thật nhưng co chúng rất mạnh (0.085, 0.004, 0.042 so với giá trị thật 0.3). Fit lại OLS trên ba feature đó cho R² out-of-sample tốt nhất (0.195): Lasso để **chọn**, OLS hoặc Ridge để **ước lượng** (một dạng "relaxed Lasso"). Ở đây λ được so sánh trên tập test chỉ để minh hoạ hình dạng; trong thực tế hãy chọn nó trên dữ liệu validation.

| | Ridge (L2) | Lasso (L1) |
|---|---|---|
| Khoản phạt | `λ·Σ b²` | `λ·Σ abs(b)` |
| Hệ số | Co lại, không bao giờ đúng 0 | Nhiều hệ số đúng bằng 0 |
| Feature tương quan nhau | Chia trọng số cho chúng | Có xu hướng chọn một cái, khá tuỳ ý |
| Phù hợp khi | Nhiều hiệu ứng thật nhỏ, đa cộng tuyến | Vài hiệu ứng thật giữa rất nhiều ứng viên |

**Elastic Net** trộn cả hai khoản phạt. scikit-learn có `Ridge`, `Lasso` và `ElasticNet`; `statsmodels` có `OLS(...).fit_regularized()`.

---

## 10. Cross-validation — và vì sao k-fold thường bị rò rỉ trên chuỗi thời gian

λ (và mọi lựa chọn mô hình khác) phải được chọn trên dữ liệu mà mô hình không được huấn luyện. **k-fold cross-validation** chia dữ liệu thành k phần (fold), huấn luyện trên k-1 phần và chấm điểm trên phần giữ lại, xoay vòng qua cả k.

Cách đó ổn với quan sát độc lập, nhưng nhãn "lợi suất 20 ngày tới" của thứ Hai chung 19 ngày với nhãn của thứ Ba, và các feature đã làm mượt hầu như không đổi từ ngày này sang ngày khác. Xáo trộn (shuffle) đặt thứ Hai vào tập huấn luyện và thứ Ba vào tập test: mô hình coi như đã thấy đáp án.

Ví dụ dưới đây **không có quan hệ thật nào** giữa feature và mục tiêu:

```python
import numpy as np

rng = np.random.default_rng(42)
n, k, h = 1000, 10, 20

# Slow-moving features (e.g. smoothed indicators): AR(1) with phi = 0.98
X = np.zeros((n, k))
for t in range(1, n):
    X[t] = 0.98 * X[t - 1] + rng.normal(0, 1, k)

# Target: the NEXT 20 days of returns, overlapping, independent of X
daily = rng.normal(0, 0.01, n + h)
y = np.array([daily[t + 1:t + 1 + h].sum() for t in range(n)])

def fit_predict(Xtr, ytr, Xte):
    A = np.column_stack([np.ones(len(Xtr)), Xtr])
    b, *_ = np.linalg.lstsq(A, ytr, rcond=None)
    return np.column_stack([np.ones(len(Xte)), Xte]) @ b

def r2(y_true, y_pred):
    return 1 - np.sum((y_true - y_pred) ** 2) / np.sum((y_true - y_true.mean()) ** 2)

# 1) Plain k-fold on shuffled rows: neighbours of every test day sit in training
idx = rng.permutation(n)
folds = np.array_split(idx, 5)
pred = np.empty(n)
for f in folds:
    train = np.setdiff1d(idx, f)
    pred[f] = fit_predict(X[train], y[train], X[f])
print(f"shuffled 5-fold CV R^2 : {r2(y, pred):+.3f}")

# 2) Walk-forward: train on the past only, with a 20-day gap, test the next block
scores = []
for start in range(500, n, 100):
    train = np.arange(0, start - h)               # gap of h days avoids overlap
    test = np.arange(start, min(start + 100, n))
    scores.append(r2(y[test], fit_predict(X[train], y[train], X[test])))
print(f"walk-forward CV R^2    : {np.mean(scores):+.3f}")
```

```text
shuffled 5-fold CV R^2 : +0.161
walk-forward CV R^2    : -1.274
```

k-fold xáo trộn báo R² = **+0.16** cho các feature hoàn toàn là nhiễu. Walk-forward validation, chỉ huấn luyện trên quá khứ, nói sự thật: mô hình vô dụng (-1.27).

```text
walk-forward (expanding window) with a gap:

 fold 1: [==== train ====]  gap  [test]
 fold 2: [====== train ======]  gap  [test]
 fold 3: [======== train ========]  gap  [test]
         ------------------------------------------> time
```

Quy tắc kiểm định cho chuỗi thời gian:

- **Không bao giờ xáo trộn** theo thời gian: huấn luyện trên quá khứ, kiểm tra trên tương lai (`TimeSeriesSplit` của scikit-learn là phiên bản cơ bản).
- **Chừa một khoảng trống** ít nhất bằng độ dài nhãn (**purging**), cộng thêm một vùng đệm sau khối test nếu cần (**embargo**). Topic 31 trình bày purged k-fold của López de Prado.
- Giữ một **tập holdout cuối cùng** chỉ chạm đúng một lần, và fit các bước tiền xử lý (chuẩn hoá, chọn feature) **bên trong** từng fold huấn luyện.

> **Góc phỏng vấn:** "R² cross-validation 0.16 trên dữ liệu ngày với nhãn lợi suất 20 ngày tới — bạn kiểm tra gì đầu tiên?" Cách chia fold. k-fold xáo trộn với nhãn chồng lấn sẽ rò rỉ; chạy lại bằng walk-forward có khoảng purge.

---

## 11. Những cạm bẫy thường gặp

| Cạm bẫy | Triệu chứng | Cách sửa |
|---|---|---|
| Hồi quy trên mức giá | t-stat khổng lồ, R² cao giữa các tài sản không liên quan | Dùng lợi suất; kiểm định đồng tích hợp riêng (topic 29) |
| SE ngây thơ trên dữ liệu chồng lấn hoặc co cụm | Nhiễu trông "có ý nghĩa" | SE dạng HAC / robust |
| Nhiều feature, ít dữ liệu | R² in-sample vọt lên, out-of-sample âm | Ít feature hơn, Ridge/Lasso, thêm dữ liệu |
| Tinh chỉnh λ trên tập test | Điểm cuối cùng lạc quan quá mức | Validation lồng nhau / walk-forward, holdout chưa đụng tới |
| k-fold xáo trộn trên chuỗi thời gian | Rò rỉ, kỹ năng giả | Walk-forward với khoảng purge và embargo |
| Beta tĩnh | Hedge dần lệch cân bằng | Ước lượng lại theo cửa sổ cuộn hoặc EWMA |

---

## 12. Bài tập thực hành

### Bài 1 — OLS bằng tay

`x = [1, 2, 3, 4]`, `y = [2, 3, 5, 6]`. Tính β, α và R².

**Đáp án:** `x̄ = 2.5`, `ȳ = 4`. Độ lệch: x → `[-1.5, -0.5, 0.5, 1.5]`, y → `[-2, -1, 1, 2]`. `Sxy = 3 + 0.5 + 0.5 + 3 = 7`, `Sxx = 2.25 + 0.25 + 0.25 + 2.25 = 5`. `β = 1.4`, `α = 4 - 1.4 × 2.5 = 0.5`. Giá trị fit `[1.9, 3.3, 4.7, 6.1]`, phần dư `[0.1, -0.3, 0.3, -0.1]`, `SS_res = 0.2`, `SS_tot = 10`, `R² = 0.98`. `np.polyfit(x, y, 1)` trả về `[1.4, 0.5]`.

### Bài 2 — Xác định quy mô hedge

Một cổ phiếu có beta ước lượng 0.8 so với SPY, khoảng tin cậy 95% là [0.6, 1.0]. Bạn nắm $2M cổ phiếu này. Bán khống bao nhiêu SPY, và còn lại bao nhiêu rủi ro thị trường?

**Đáp án:** Bán khống `0.8 × $2M = $1.6M` SPY. Nếu beta thật nằm đâu đó trong [0.6, 1.0], exposure thật là $1.2M–$2.0M, nên book đã hedge vẫn có thể mang từ -$0.4M đến +$0.4M exposure thị trường. Bất định về beta chính là bất định về hedge.

### Bài 3 — R² từ tương quan

Lợi suất ngày của một cổ phiếu và ETF ngành của nó có tương quan 0.3. Hồi quy đơn cái này theo cái kia cho R² bao nhiêu?

**Đáp án:** Với hồi quy đơn `R² = ρ² = 0.09`: chỉ 9% phương sai được giải thích. 100.000 điểm mô phỏng có tương quan 0.3 (`default_rng(42)`) cho `0.0899`.

### Bài 4 — Ridge bằng tay

Với `Sxy = 16` và `Sxx = 10`, hệ số Ridge là bao nhiêu khi λ = 10 và λ = 40? Với λ nào thì nó đúng bằng 0?

**Đáp án:** `16/(10 + 10) = 0.8` và `16/(10 + 40) = 0.32`. Ridge không bao giờ về đúng 0 với λ hữu hạn; nó chỉ tiến dần về 0.

### Bài 5 — Lasso bằng tay

Cùng `Sxy` và `Sxx`, với hàm mục tiêu Lasso `½Σ(y - bx)² + λ|b|`. Tính b với λ = 10 và tìm λ nhỏ nhất làm b bằng 0.

**Đáp án:** `(16 - 10)/10 = 0.6`. Soft-thresholding cho 0 khi `λ >= |Sxy| = 16`. Đoạn chạy ở mục 9 in ra `0.600` với λ = 10 và `0.000` với λ = 16.

### Bài 6 — Debug script tính hedge ratio

Một đồng nghiệp ước lượng hedge ratio BTC/ETH bằng:

```python
model = sm.OLS(eth_close, sm.add_constant(btc_close)).fit()
print(model.params[1], model.tvalues[1], model.rsquared)   # 0.061, 85.3, 0.88
```

Họ kết luận quan hệ này "cực kỳ có ý nghĩa". Sai ở đâu?

**Đáp án:** Nó hồi quy trên **mức giá**. Giá có xu hướng cho t-stat và R² khổng lồ kể cả giữa các chuỗi không liên quan (mục 6: t = 61, R² = 0.79 từ hai random walk độc lập). Muốn hedge ratio theo lợi suất, hãy hồi quy lợi suất ETH theo lợi suất BTC. Tỉ lệ trên mức giá chỉ có nghĩa khi spread phần dư là dừng (kiểm định đồng tích hợp Engle–Granger, topic 29).

### Bài 7 — Thiết kế: kiểm định một mô hình theo ngày

Bạn xây một mô hình Ridge trên feature theo ngày để dự báo lợi suất 5 ngày tới, với 6 năm dữ liệu. Mô tả cách thiết lập kiểm định.

**Đáp án:** Giữ năm cuối làm tập test cuối cùng, chỉ chạm một lần. Trên 5 năm đầu, dùng các fold walk-forward (huấn luyện đến tháng m, kiểm tra tháng m+1) với **khoảng purge ít nhất 5 ngày giao dịch** để không nhãn nào chồng lấn, cộng một embargo nhỏ. Chuẩn hoá và chọn λ chỉ bên trong từng cửa sổ huấn luyện. Báo cáo trung bình và độ phân tán của R² out-of-sample và Sharpe ròng qua các fold. Không bao giờ xáo trộn.

---

## 13. Tóm tắt

- OLS: `β = Cov(x, y)/Var(x)`; dạng ma trận `b = (XᵀX)⁻¹Xᵀy`, tính bằng `lstsq` hoặc `statsmodels`.
- Beta là hedge ratio cho rủi ro thị trường; mô hình yếu tố cho nhiều exposure. Độ dốc được ước lượng chính xác hơn alpha rất nhiều.
- R² out-of-sample là con số trung thực và có thể âm.
- Hồi quy lợi suất, không hồi quy giá; dùng SE dạng HAC với dữ liệu chồng lấn hoặc tự tương quan.
- **Ridge** (L2) co mọi hệ số; **Lasso** (L1) đưa nhiều hệ số về 0 và chọn feature. Chuẩn hoá và tinh chỉnh λ trên dữ liệu validation.
- Không bao giờ xáo trộn chuỗi thời gian khi cross-validation: đi walk-forward với khoảng purge và embargo (topic 31).

### Thuật ngữ chính

| Thuật ngữ | Nghĩa dễ hiểu |
|---|---|
| OLS | Đường (hoặc mặt phẳng) làm tổng bình phương sai số nhỏ nhất |
| Beta / hedge ratio | y chạy bao nhiêu khi x chạy một đơn vị; cần hedge bao nhiêu |
| Alpha | Hệ số chặn: phần lợi suất không được các yếu tố giải thích |
| Factor model (mô hình yếu tố) | Lợi suất được giải thích bằng vài yếu tố chung |
| R² | Tỉ lệ phương sai mô hình giải thích được |
| Spurious regression (hồi quy giả) | Quan hệ giả giữa các chuỗi có xu hướng |
| Overfitting | Khớp cả nhiễu; in-sample đẹp, out-of-sample tệ |
| Ridge (L2) | Phạt bình phương hệ số; co chúng lại |
| Lasso (L1) | Phạt trị tuyệt đối hệ số; đưa nhiều hệ số về 0 |
| Walk-forward CV | Kiểm định chỉ huấn luyện trên quá khứ và kiểm tra trên tương lai |
| Purging / embargo | Khoảng trống ngăn nhãn chồng lấn rò rỉ vào tập test |

### Đọc thêm

- Gareth James, Daniela Witten, Trevor Hastie & Robert Tibshirani, *An Introduction to Statistical Learning* — hồi quy, Ridge, Lasso và cross-validation với ví dụ rõ ràng.
- Marcos López de Prado, *Advances in Financial Machine Learning* — cross-validation có purge và embargo cho dữ liệu tài chính (topic 31).

**Tiếp theo:** topic 17 biến ma trận hiệp phương sai và các ước lượng thành danh mục bằng tối ưu mean-variance, và cho thấy vì sao các bộ tối ưu ngây thơ lại bất ổn.
