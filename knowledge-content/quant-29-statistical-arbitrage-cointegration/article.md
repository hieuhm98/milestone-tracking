# Statistical Arbitrage & Cointegration – Giao dịch cặp (Pairs Trading)

## 1. Vì sao chủ đề này quan trọng với quant developer

Một researcher trong team mang tới một biểu đồ: hai cổ phiếu nước giải khát có giá đi cùng nhau suốt năm năm. "Khi khoảng cách giãn rộng, mình bán con đắt, mua con rẻ. Em build được không?" Hai tuần sau cặp này chạy live, và đến ngày thứ ba một trong hai công ty công bố thương vụ sáp nhập. Khoảng cách không thu hẹp lại. Nó tiếp tục giãn ra, còn chiến lược thì tiếp tục nhồi thêm vào lệnh đang lỗ vì "z-score giờ còn đẹp hơn".

Câu chuyện đó là toàn bộ chủ đề này thu nhỏ. **Statistical arbitrage** (stat arb, "kinh doanh chênh lệch thống kê") là họ chiến lược đặt cược rằng một quan hệ *thống kê* giữa các mức giá sẽ quay về bình thường — không phải một khoản chênh lệch giá phi rủi ro. Thành viên kinh điển nhất là **pairs trading** (giao dịch cặp). Là quant developer, bạn viết bộ quét (scanner) kiểm định hàng nghìn cặp mà không tự lừa mình, tính hedge ratio và z-score không dính look-ahead, backtest với chi phí thực tế, và lắp các "lan can" (stop, lockout, kiểm định lại) để một cặp đã gãy không ăn mòn cả danh mục.

> **Không phải lời khuyên đầu tư.** Mọi thứ ở đây chạy trên dữ liệu mô phỏng và được dạy như một bài tập kỹ thuật và thống kê. Backtest không phải lời hứa, và giao dịch tiền thật cần giới hạn rủi ro.

## 2. Ý tưởng: giao dịch spread, không giao dịch hướng đi

Một lệnh pairs trade là **long** (mua) một tài sản và **short** (bán khống) một tài sản khác, với khối lượng được chọn để biến động chung của cả thị trường gần như triệt tiêu nhau. Bạn không cược thị trường lên hay xuống, mà cược rằng *chênh lệch* giữa hai mức giá liên quan — gọi là **spread** — sẽ quay về mức thường thấy.

Ứng viên tốt thường chung một động lực kinh tế:

| Loại cặp | Ví dụ | Vì sao có thể đi cùng nhau |
|---|---|---|
| Cổ phiếu cùng ngành | Hai hãng nước ngọt lớn | Cùng khách hàng, chi phí, quy định |
| ETF với ETF | Các quỹ chỉ số kiểu SPY và QQQ | Danh mục nắm giữ trùng nhau |
| Lịch hợp đồng futures | Tháng gần với tháng kế tiếp | Cùng tài sản cơ sở, chi phí nắm giữ (cost of carry) |
| Crypto | BTC spot với BTC perpetual | Cơ chế funding kéo hai giá về gần nhau |

Stat arb theo nghĩa rộng nhân bản ý tưởng này: hàng trăm cặp hoặc rổ cùng lúc, hoặc phần dư (residual) của một mô hình nhân tố (topic 15). Cặp là viên gạch nền móng.

## 3. Correlation và cointegration

Đây là chỗ hay nhầm nhất của chủ đề, nên ta làm rõ bằng hình ảnh trước.

- **Correlation** (tương quan) của lợi suất nói: *trong cùng một ngày*, chúng có xu hướng đi cùng chiều. Nó không nói gì về việc sau một năm hai mức giá nằm ở đâu.
- **Cointegration** (đồng liên kết) nói: mỗi giá lang thang như một bước ngẫu nhiên (random walk), nhưng một **tổ hợp tuyến tính** nhất định của chúng lại dừng (stationary) — nó cứ quay về một giá trị trung bình.

Hình ảnh kinh điển: một người say dắt chó bằng dây xích. Mỗi đường đi đều ngẫu nhiên, nhưng sợi dây giới hạn khoảng cách giữa hai bên — khoảng cách đó chính là spread dừng.

Hãy xem cả hai trường hợp trên dữ liệu mô phỏng. Cổ phiếu `Y` được dựng từ `X` cộng một spread hồi quy về trung bình (mean-reverting); `A` và `B` là hai random walk không liên quan.

```python
import numpy as np
import pandas as pd
from statsmodels.tsa.stattools import coint

rng = np.random.default_rng(42)
n = 1000                                  # trading days

# Stock X: log price is a random walk (non-stationary)
log_x = np.log(100) + np.cumsum(rng.normal(0, 0.01, n))

# Spread: an OU / AR(1) process that keeps pulling back to 0
phi = 0.95                                # daily persistence
spread = np.zeros(n)
for t in range(1, n):
    spread[t] = phi * spread[t - 1] + rng.normal(0, 0.01)

# Stock Y = 0.2 + 1.5 * log X + stationary spread  -> cointegrated with X
log_y = 0.2 + 1.5 * log_x + spread

# Two independent random walks for comparison
log_a = np.log(50) + np.cumsum(rng.normal(0, 0.01, n))
log_b = np.log(80) + np.cumsum(rng.normal(0, 0.01, n))

px = pd.DataFrame({"X": np.exp(log_x), "Y": np.exp(log_y),
                   "A": np.exp(log_a), "B": np.exp(log_b)})
px.to_csv("prices.csv", index=False)
lp = np.log(px)
r = lp.diff().dropna()

print("corr of daily returns  X,Y:", round(r["X"].corr(r["Y"]), 3))
print("corr of daily returns  A,B:", round(r["A"].corr(r["B"]), 3))
print("corr of price levels   A,B:", round(px["A"].corr(px["B"]), 3))

for a, b in [("Y", "X"), ("B", "A")]:
    t_stat, p_value, crit = coint(lp[a], lp[b])
    print(f"Engle-Granger {a}~{b}: t={t_stat:.2f}  p={p_value:.4f}  5% crit={crit[1]:.2f}")
```
```text
corr of daily returns  X,Y: 0.817
corr of daily returns  A,B: 0.039
corr of price levels   A,B: 0.537
Engle-Granger Y~X: t=-5.53  p=0.0000  5% crit=-3.34
Engle-Granger B~A: t=-1.16  p=0.8686  5% crit=-3.34
```

Nhìn dòng thứ ba: hai random walk *độc lập* vẫn cho tương quan mức giá 0.54 — đó là **tương quan giả** (spurious correlation) của các chuỗi có xu hướng. Kiểm định Engle–Granger (mục 5) nói đúng rằng `A` và `B` không gắn với nhau (p ≈ 0.87).

Chiều ngược lại cũng xảy ra: lợi suất tương quan cao nhưng **không** cointegration. Dựng `Z` bằng `X` cộng một random walk nhỏ của riêng nó:

```python
rng = np.random.default_rng(7)
log_z = lp["X"] + np.cumsum(rng.normal(0, 0.004, len(lp)))
print("corr returns X,Z:", round(lp["X"].diff().corr(log_z.diff()), 3),
      " EG p (Z~X):", round(coint(log_z, lp["X"])[1], 3))
```
```text
corr returns X,Z: 0.934  EG p (Z~X): 0.334
```

Lợi suất tương quan 0.93, vậy mà khoảng cách cứ trôi đi không giới hạn — pairs trade trên `X`/`Z` sẽ chờ một sự hồi quy chẳng có gì bắt buộc phải tới.

| | Correlation (của lợi suất) | Cointegration (của giá) |
|---|---|---|
| Trả lời câu hỏi | Hôm nay chúng có đi cùng nhau? | Theo thời gian khoảng cách có quay về? |
| Áp dụng cho | Lợi suất (dừng) | Mức giá (không dừng) |
| Cần cho pairs trading? | Có ích, nhưng chưa đủ | Đây chính là tính chất bạn giao dịch |

> **Common misconception:** "Correlation 0.95 nghĩa là một cặp tuyệt vời." Tương quan lợi suất có thể cao trong khi spread trôi đi mãi mãi, còn tương quan mức giá có thể cao giữa hai chuỗi chẳng liên quan gì tới nhau.

## 4. Cointegration chính xác là gì

Nhắc lại từ topic 18: một chuỗi là **I(1)** ("tích hợp bậc một") nếu nó không dừng nhưng sai phân bậc một của nó thì dừng. Log giá xấp xỉ I(1); log return xấp xỉ I(0).

Hai chuỗi I(1) `y` và `x` **cointegrated** nếu tồn tại một số `β` sao cho

```text
spread_t = y_t − β · x_t        is I(0), i.e. stationary
```

Vector `(1, −β)` là **vector đồng liên kết** (cointegrating vector). Nói nôm na: từng chuỗi thì lang thang, nhưng hiệu có trọng số đúng thì không.

Vậy bạn phải **ước lượng β** (hedge ratio), **kiểm định** spread có dừng không, và đo tốc độ nó quay về — **half-life** (chu kỳ bán rã). Engle và Granger chính thức hoá điều này năm 1987 (giải Nobel 2003 của Granger được trao cho công trình về cointegration).

## 5. Kiểm định hai bước Engle–Granger

Phương pháp **Engle–Granger** là kiểm định đơn giản nhất, và đó là thứ `statsmodels.tsa.stattools.coint` chạy.

```text
Step 1  Regress   log Y_t = α + β · log X_t + e_t        (OLS)
Step 2  Test the residual e_t for a unit root           (ADF-style test)
        H0: e_t has a unit root  -> NOT cointegrated
        Reject H0 (very negative statistic) -> cointegrated
```

Cái bẫy nằm ở bước 2. Vì β được fit để phần dư trông dừng nhất có thể, các giá trị tới hạn (critical value) ADF thông thường quá dễ dãi. Engle–Granger dùng giá trị tới hạn chặt hơn (từ bảng của MacKinnon). Hãy làm cả hai bước bằng tay và so sánh.

```python
import numpy as np
import pandas as pd
import statsmodels.api as sm
from statsmodels.tsa.stattools import adfuller, coint

px = pd.read_csv("prices.csv")
lp = np.log(px)

# Step 1: OLS  log Y = alpha + beta * log X + residual
X = sm.add_constant(lp["X"])
ols = sm.OLS(lp["Y"], X).fit()
alpha, beta = ols.params
print(f"alpha={alpha:.4f}  beta={beta:.4f}  R2={ols.rsquared:.4f}")

# Step 2: unit-root test on the residual (the spread)
spread = lp["Y"] - alpha - beta * lp["X"]
adf_stat, adf_p, *_ = adfuller(spread, maxlag=1, autolag=None)
print(f"ADF on residual: stat={adf_stat:.2f}  naive ADF p={adf_p:.6f}")
t_stat, eg_p, crit = coint(lp["Y"], lp["X"], maxlag=1, autolag=None)
print(f"coint(): stat={t_stat:.2f}  EG p={eg_p:.6f}  crit 1/5/10% = {np.round(crit, 2)}")

# Half-life:  d(spread)_t = a + b * spread_{t-1} + e
ds = spread.diff().dropna()
lag = sm.add_constant(spread.shift(1).dropna())
b = sm.OLS(ds, lag).fit().params.iloc[1]
print(f"b={b:.4f}  half-life={-np.log(2) / b:.1f} days")
```
```text
alpha=-0.3759  beta=1.6254  R2=0.9767
ADF on residual: stat=-5.43  naive ADF p=0.000003
coint(): stat=-5.43  EG p=0.000025  crit 1/5/10% = [-3.91 -3.34 -3.05]
b=-0.0597  half-life=11.6 days
```

Cùng một thống kê (−5.43), nhưng p-value Engle–Granger lớn gấp khoảng 8 lần p-value ADF "ngây thơ". Ở đây cả hai đều rất nhỏ nên kết luận vẫn đứng. Với một cặp sát ngưỡng (thống kê quanh −3.0), bảng ADF thường sẽ nói "dừng ở mức 5%" (giá trị 5% của nó khoảng −2.86), còn giá trị tới hạn EG đúng là −3.34 thì nói "chưa chứng minh được". Luôn dùng `coint()` hoặc giá trị tới hạn EG cho phần dư.

Chi tiết thực tế:

- **Thứ tự có ý nghĩa.** Hồi quy Y theo X và X theo Y cho β và kết quả kiểm định khác nhau; nhiều team yêu cầu cả hai chiều đều qua, hoặc dùng Johansen (mục 10).
- **Log hay giá gốc?** Dùng log thì β là tỷ lệ giữa các biến động phần trăm; dùng giá gốc thì β là "số cổ phiếu X cho mỗi cổ phiếu Y". Hãy nhất quán giữa research và live.
- **Kiểm định cần dữ liệu.** Với 250 điểm ngày và spread chậm, kiểm định thường không bác bỏ được ngay cả với cặp thật sự cointegrated (độ mạnh — **power** — thấp).

> **Góc phỏng vấn:** "Bạn chạy `adfuller` trên phần dư hồi quy và được p = 0.03. Cặp này có cointegrated ở mức 5% không?" Câu trả lời mong đợi: chưa chắc — phần dư từ một hồi quy đã fit cần giá trị tới hạn Engle–Granger (MacKinnon), chặt hơn; chạy lại bằng `coint()`.

## 6. Hedge ratio

β cho biết cần giữ bao nhiêu X để đối ứng một đơn vị Y. Theo log, giữ $1 Y và short $β X khiến vị thế không nhạy với động lực chung.

### Ví dụ nhỏ tính tay

Giả sử `log Y` và `log X` trong năm ngày là:

| Ngày | log X | log Y |
|---|---|---|
| 1 | 4.60 | 7.10 |
| 2 | 4.62 | 7.13 |
| 3 | 4.61 | 7.12 |
| 4 | 4.64 | 7.16 |
| 5 | 4.63 | 7.14 |

Trung bình: `x̄ = 4.62`, `ȳ = 7.13`. Độ lệch của x: −0.02, 0, −0.01, 0.02, 0.01. Độ lệch của y: −0.03, 0, −0.01, 0.03, 0.01.

```text
β = Σ(dx·dy) / Σ(dx²)
  = (0.0006 + 0 + 0.0001 + 0.0006 + 0.0001) / (0.0004 + 0 + 0.0001 + 0.0004 + 0.0001)
  = 0.0014 / 0.0010 = 1.4
α = ȳ − β·x̄ = 7.13 − 1.4 · 4.62 = 0.662
```

Vậy cứ long $1,000 Y thì short khoảng $1,400 X.

### β là ước lượng, và nó thay đổi

β thật trong mô phỏng là 1.5, nhưng OLS trả về **1.625** trên 1,000 ngày và 1.562 trên 500 ngày đầu (mục 9): trong mẫu hữu hạn, một spread dai dẳng có thể tình cờ tương quan với X. Vì thế:

- Ước lượng lại β trên **cửa sổ trượt** (rolling window) và ghi log mọi giá trị — khi β nhảy, phải có người xem.
- Fit β trên chính dữ liệu bạn backtest là look-ahead; hãy fit trên **cửa sổ hình thành** (formation window), giao dịch ở cửa sổ kế tiếp.
- Phương án khác: **total least squares**, hoặc **Kalman filter** cho phép β trôi chậm — cuốn *Algorithmic Trading* của Ernest Chan có ví dụ Kalman cho cặp ETF.

## 7. Spread, z-score và luật giao dịch

Có α và β rồi, spread là một chuỗi dừng duy nhất. Để ngưỡng so sánh được giữa các cặp, ta chuẩn hoá nó thành **z-score**:

```text
spread_t = log Y_t − α − β · log X_t
z_t      = (spread_t − mean) / std         mean and std from PAST data only
```

Một bộ luật kinh điển:

| Điều kiện | Hành động | Ý nghĩa |
|---|---|---|
| `z > +2` và đang flat | **Short spread**: bán Y, mua β·X | Y đắt so với X |
| `z < −2` và đang flat | **Long spread**: mua Y, bán β·X | Y rẻ so với X |
| `|z| < 0.5` và đang có vị thế | Đóng cả hai chân | Spread đã về gần bình thường |
| `|z| > 4` và đang có vị thế | Cắt lỗ, rồi khoá (lockout) | Quan hệ có thể đã gãy |

### Tính tay

Thống kê cửa sổ hình thành: α = 0.20, β = 1.5, spread trung bình 0, độ lệch chuẩn 0.03. Hôm nay `log X = 4.70`, `log Y = 7.32`.

```text
spread = 7.32 − 0.20 − 1.5 · 4.70 = 7.32 − 0.20 − 7.05 = 0.07
z      = (0.07 − 0) / 0.03 = 2.33   -> above +2: short the spread
```

Với ngân sách gross $100,000 chia theo tỷ lệ 1 : 1.5, bạn bán $40,000 Y và mua $60,000 X (40,000 · 1.5 = 60,000).

> **Try it yourself:** hôm sau `log X = 4.71` và `log Y = 7.29`. Tính z-score mới và quyết định có thoát lệnh không. (Spread = 7.29 − 0.20 − 7.065 = 0.025, z ≈ 0.83: vẫn giữ lệnh, vì ngưỡng thoát là |z| < 0.5.)

### Bẫy look-ahead

Lỗi phổ biến nhất trong backtest pairs là tính `mean`, `std` và β trên **toàn bộ** mẫu rồi giao dịch ngay trong mẫu đó — z-score khi ấy "biết trước" tương lai. Hãy fit trên cửa sổ hình thành và giao dịch ở cửa sổ sau (mục 9), hoặc dùng thống kê trượt dịch đi một bar: `spread.rolling(60).mean().shift(1)`.

## 8. Half-life và trực giác Ornstein–Uhlenbeck

Spread quay về nhanh cỡ nào? Mô hình chuẩn cho một đại lượng hồi quy về trung bình là **quá trình Ornstein–Uhlenbeck (OU)**:

```text
dS = θ · (μ − S) dt + σ dW        μ = long-run mean, θ = speed of reversion, σ dW = shocks
half-life = ln(2) / θ              (the expected gap decays like e^(−θt))

Discrete version on daily data (an AR(1) regression):
ΔS_t = a + b · S_{t−1} + ε_t       b < 0 means mean reversion
half-life ≈ −ln(2) / b
```

### Tính tay

Spread mô phỏng dùng `φ = 0.95`, nên `b = φ − 1 = −0.05`.

```text
approximate half-life = 0.693 / 0.05      = 13.9 days
exact (discrete)      = −ln 2 / ln(0.95)  = 0.693 / 0.0513 = 13.5 days
```

Mục 5 ước lượng được `b = −0.0597` (11.6 ngày) — gần đúng, nhưng có nhiễu. Kỹ sư dùng half-life cho:

| Mục đích | Quy tắc ngón tay cái |
|---|---|
| Lookback cho mean/std trượt | Vài lần half-life (ví dụ 3–5×) |
| Time stop (dừng theo thời gian) | Thoát nếu vẫn mở sau ~2–3 half-life |
| Lọc cặp | Bỏ cặp có half-life dài hơn khung nắm giữ của bạn |

> **Common misconception:** "b = −0.05 nghĩa là mỗi ngày đóng 5% khoảng cách, nên 20 ngày là hết." Hồi quy diễn ra theo cấp số nhân: 0.95²⁰ ≈ 0.36, tức sau 20 ngày vẫn còn khoảng 36% khoảng cách.

## 9. Một backtest hoàn chỉnh trên dữ liệu mô phỏng

Giờ ghép các mảnh lại: fit trên 500 ngày đầu, giao dịch 500 ngày sau với `entry = 2`, `exit = 0.5`, và tính phí 5 basis point (bps) cho mỗi chân được giao dịch.

```python
import numpy as np
import pandas as pd
import statsmodels.api as sm

px = pd.read_csv("prices.csv")
lp = np.log(px)
form, trade = lp.iloc[:500], lp.iloc[500:]       # formation / trading split

# Fit hedge ratio and spread stats on the formation window ONLY
ols = sm.OLS(form["Y"], sm.add_constant(form["X"])).fit()
alpha, beta = ols.params
s_form = form["Y"] - alpha - beta * form["X"]
mu, sd = s_form.mean(), s_form.std()

spread = trade["Y"] - alpha - beta * trade["X"]
z = (spread - mu) / sd

# Position in the spread: +1 = long Y / short beta*X, -1 = the opposite
entry, exit_ = 2.0, 0.5
pos = np.zeros(len(z))
for t in range(1, len(z)):
    p = pos[t - 1]
    if p == 0:
        if z.iloc[t] > entry:
            p = -1
        elif z.iloc[t] < -entry:
            p = 1
    elif abs(z.iloc[t]) < exit_:
        p = 0
    pos[t] = p

# PnL: yesterday's position times today's spread change
d_spread = spread.diff().fillna(0).to_numpy()
gross = np.r_[0, pos[:-1]] * d_spread
cost_rate = 0.0005                                  # 5 bps per leg traded
turnover = np.abs(np.diff(np.r_[0, pos])) * (1 + abs(beta))
net = gross - turnover * cost_rate

def sharpe(x):
    return np.sqrt(252) * x.mean() / x.std()

print(f"beta={beta:.3f}  mu={mu:.4f}  sd={sd:.4f}")
print(f"round trips: {int((np.diff(np.r_[0, pos]) != 0).sum() / 2)}  "
      f"days in market: {(pos != 0).mean():.0%}")
print(f"gross PnL: {gross.sum():.4f}  costs: {(turnover * cost_rate).sum():.4f}  "
      f"net PnL: {net.sum():.4f}")
print(f"net Sharpe (annualised): {sharpe(net):.2f}")
```
```text
beta=1.562  mu=0.0000  sd=0.0297
round trips: 3  days in market: 23%
gross PnL: 0.1624  costs: 0.0077  net PnL: 0.1547
net Sharpe (annualised): 1.00
```

Cách đọc:

- PnL tính theo **đơn vị log-return trên mỗi $1 Y** (đối ứng với $β X): khoảng +15% trên notional Y sau hai năm mô phỏng.
- Sharpe 1.00 từ **ba** vòng giao dịch (round trip) gần như không có ý nghĩa thống kê (topic 14); desk thật chạy nhiều cặp để có độ rộng (breadth).
- Hai chi tiết giữ cho kết quả trung thực: PnL ngày t dùng vị thế quyết định lúc đóng cửa ngày t−1 (`pos[:-1]`), và phí được tính trên **cả hai** chân (`1 + |β|`) ở mỗi lần đổi vị thế.

## 10. Rổ tài sản và kiểm định Johansen

Cặp chỉ là một trường hợp đặc biệt. Đôi khi ba tài sản trở lên chia sẻ ít xu hướng chung hơn số tài sản — ví dụ ba ETF cùng bám các biến thể của một chỉ số. **Kiểm định Johansen** xử lý nhiều chuỗi một lúc và trả lời: có *bao nhiêu* vector đồng liên kết độc lập (**hạng đồng liên kết** — cointegration rank)?

Với `n` chuỗi được dẫn dắt bởi `k` xu hướng random walk chung, có `n − k` vector đồng liên kết. Kiểm định chạy lần lượt các giả thuyết "rank ≤ 0", "rank ≤ 1", … và dừng ở giả thuyết đầu tiên không bác bỏ được.

```python
import numpy as np
from statsmodels.tsa.vector_ar.vecm import coint_johansen

rng = np.random.default_rng(42)
n = 1000
trend = np.cumsum(rng.normal(0, 0.01, n))        # one shared random walk


def ar1(phi=0.9, sd=0.01):
    s = np.zeros(n)
    for t in range(1, n):
        s[t] = phi * s[t - 1] + rng.normal(0, sd)
    return s


# Three stocks driven by ONE common trend -> 3 - 1 = 2 cointegrating vectors
data = np.column_stack([
    4.6 + 1.0 * trend + ar1(),
    4.0 + 0.8 * trend + ar1(),
    3.5 + 1.3 * trend + ar1(),
])
res = coint_johansen(data, det_order=0, k_ar_diff=1)
for r, (stat, cv) in enumerate(zip(res.lr1, res.cvt[:, 1])):
    verdict = "reject" if stat > cv else "cannot reject"
    print(f"H0: rank <= {r}: trace={stat:7.2f}  95% crit={cv:6.2f}  -> {verdict}")
w = res.evec[:, 0] / res.evec[0, 0]
print("first cointegrating vector (normalised):", np.round(w, 3))
```
```text
H0: rank <= 0: trace= 107.79  95% crit= 29.80  -> reject
H0: rank <= 1: trace=  42.85  95% crit= 15.49  -> reject
H0: rank <= 2: trace=   2.57  95% crit=  3.84  -> cannot reject
first cointegrating vector (normalised): [ 1.     3.033 -2.619]
```

Kiểm định tìm ra rank 2, đúng bằng `3 − 1`. Kiểm tra tay vector đầu tiên với hệ số xu hướng (1.0, 0.8, 1.3): `1 + 3.033 · 0.8 − 2.619 · 1.3 = 1 + 2.426 − 3.405 ≈ 0.02` — xu hướng chung gần như triệt tiêu, đó là lý do rổ này dừng.

Dùng Johansen cho rổ (một ETF với các mã nắm giữ lớn nhất, các hợp đồng futures liên quan) hoặc khi kết quả không được phụ thuộc vào chuỗi nào đặt bên trái. Cái giá: nhạy với cách chọn độ trễ và `det_order`, và trọng số có thể khó giao dịch (một chân rất nhỏ vẫn phải trả nguyên một spread).

## 11. Điều gì làm cặp gãy

### Thay đổi chế độ (regime change)

Cointegration là phát biểu về quá khứ. Sáp nhập, thay đổi mô hình kinh doanh, phân loại lại chỉ số, cú sốc pháp lý hay một stablecoin mất neo đều có thể biến spread dừng thành random walk chỉ sau một đêm. Đây là một cặp mô phỏng hồi quy về trung bình trong 500 ngày rồi gãy:

```python
import numpy as np
from statsmodels.tsa.stattools import coint

rng = np.random.default_rng(42)
n = 1000
log_x = np.log(100) + np.cumsum(rng.normal(0, 0.01, n))
spread = np.zeros(n)
for t in range(1, n):
    # days 0-499: mean-reverting spread; from day 500 it becomes a random walk
    phi = 0.9 if t < 500 else 1.0
    spread[t] = phi * spread[t - 1] + rng.normal(0, 0.01)
log_y = 0.2 + 1.5 * log_x + spread

for start in range(0, 1000, 250):
    w = slice(start, start + 250)
    p = coint(log_y[w], log_x[w])[1]
    print(f"days {start:3d}-{start + 249:3d}: EG p-value = {p:.3f}")
```
```text
days   0-249: EG p-value = 0.000
days 250-499: EG p-value = 0.022
days 500-749: EG p-value = 0.143
days 750-999: EG p-value = 0.907
```

Mô hình fit trên ngày 0–499 trông tuyệt vời; đem giao dịch ngày 500–999 mà không có bảo vệ thì lỗ nặng (bài 5: khoảng −0.79 đơn vị log). Vì vậy: kiểm định lại theo lịch và **tạm dừng** cặp không đạt, dùng **stop-loss** theo z-score kèm **lockout**, thêm **time stop** theo half-life, và theo dõi tin tức corporate action cho các mã bạn giao dịch.

### Chi phí và chân short

Một round trip giao dịch cả hai chân hai lần: với 5 bps mỗi chân và β = 1.5 là `2 × (1 + 1.5) × 5 = 25 bps` trên notional Y. Lợi nhuận kỳ vọng mỗi lệnh xấp xỉ `(entry z − exit z) × σ_spread`: ~450 bps trên dữ liệu ngày với σ ≈ 3%, nhưng chỉ `1.5 × 20 = 30 bps` trên dữ liệu phút với σ ≈ 0.2% — vừa đủ hơn chi phí. Chân short còn cần **đi vay cổ phiếu** (borrow: phí vay, rủi ro bị gọi lại) hoặc, trong crypto, trả/nhận **funding** trên perpetual.

### Kiểm định bội (multiple testing)

Vũ trụ 500 cổ phiếu có `500 × 499 / 2 = 124,750` cặp. Ở mức ý nghĩa 5%, **khoảng 6,200 cặp qua kiểm định chỉ nhờ may mắn** dù không cặp nào thật sự cointegrated. Phòng vệ: mỗi cặp phải có lý do kinh tế, ngưỡng chặt hơn hoặc kiểm soát false discovery rate, và xác nhận ngoài mẫu (topic 14 và 35).

> **Common misconception:** "Nó qua kiểm định với p = 0.01, nên nó sẽ tiếp tục hồi quy." Kiểm định mô tả cửa sổ bạn đã kiểm tra, không phải cửa sổ tiếp theo.

## 12. Xây dựng pipeline pairs trading

Phiên bản production:

```text
 adjusted closes (S3/Parquet) -> universe filter (liquidity, borrow, sector)
   -> pair scanner (EG both ways / Johansen, half-life, β stability; batch, topic 36)
   -> candidate list (versioned) -> signal engine (rolling β, shifted z, stop + lockout)
   -> risk (per-pair caps, sector, gross/net) -> execution (both legs, legging checks)
   -> monitoring (z, β drift, re-test p-values, PnL by pair)
```

Những chi tiết kỹ thuật hay "cắn":

| Vấn đề | Điều gì sai | Cách sửa |
|---|---|---|
| Giá chưa điều chỉnh | Tách cổ phiếu 2-cho-1 trông như spread nhảy 50% | Dùng giá đã điều chỉnh split/cổ tức cho research (topic 21) |
| Survivorship bias | Vũ trụ lấy từ thành phần chỉ số hôm nay | Thành phần theo đúng thời điểm (point-in-time, topic 35) |
| **Legging risk** | Một chân khớp, chân kia không — vị thế trần trụi | Gửi hai chân cùng lúc, giới hạn và hedge nhanh phần chưa được phòng vệ |

> **Góc phỏng vấn:** "Thiết kế hệ thống giao dịch 200 cặp." Hãy nói về scanner chạy batch, signal engine hướng sự kiện dùng chung code với backtest, netting theo từng mã, legging risk, và monitoring tự tạm dừng cặp khi kiểm định lại thất bại.

## 13. Bài tập thực hành

### Bài 1 — Tính z-score bằng tay

Thống kê hình thành: α = 5.0, β = 1.5 (giá gốc), spread trung bình 0, độ lệch chuẩn 0.25. Hôm nay Y = 50.60, X = 30.00. Tính spread, z-score và quyết định làm gì với `entry = 2`.

**Đáp án:** spread = 50.60 − 5.0 − 1.5 · 30.00 = 50.60 − 50.00 = 0.60. z = 0.60 / 0.25 = 2.4 > 2, nên **short spread**: bán 1 đơn vị Y, mua 1.5 đơn vị X (tính theo số cổ phiếu, vì β được fit trên giá gốc).

### Bài 2 — Half-life

Hồi quy `ΔS_t = a + b·S_{t−1}` trên một spread theo giờ cho `b = −0.10`. Half-life xấp xỉ và chính xác là bao nhiêu?

**Đáp án:** xấp xỉ = ln 2 / 0.10 = 0.693 / 0.10 ≈ **6.9 giờ**. Chính xác = −ln 2 / ln(1 − 0.10) = 0.693 / 0.1054 ≈ **6.6 giờ**. Time stop 2–3 half-life sẽ vào khoảng 14–20 giờ.

### Bài 3 — Đọc kết quả kiểm định

Trên hai năm dữ liệu ngày, `coint(log_y, log_x)` trả về thống kê −2.95 và p = 0.12. Một đồng nghiệp chỉ ra rằng `adfuller` trên phần dư cho p = 0.04 và muốn giao dịch. Bạn nói gì?

**Đáp án:** phần dư đến từ một hồi quy đã fit, nên p-value ADF thông thường quá lạc quan. p-value Engle–Granger (0.12) mới đúng: −2.95 nằm trên giá trị tới hạn EG 5% (khoảng −3.34), nên **không bác bỏ được giả thuyết "không cointegration"**. Hãy thu thêm bằng chứng (lịch sử dài hơn, lý do kinh tế, kiểm tra ngoài mẫu) hoặc đừng giao dịch.

### Bài 4 — Tìm lỗi

```python
beta = sm.OLS(lp["Y"], sm.add_constant(lp["X"])).fit().params.iloc[1]
spread = lp["Y"] - beta * lp["X"]
z = (spread - spread.mean()) / spread.std()
signal = np.where(z > 2, -1, np.where(z < -2, 1, 0))
pnl = signal * spread.diff()
```

**Đáp án:** (1) β, mean và std dùng **toàn bộ** mẫu — look-ahead; hãy fit trên cửa sổ hình thành hoặc dùng thống kê trượt đã shift. (2) Tín hiệu hôm nay nhân với biến động spread hôm nay; phải là tín hiệu hôm qua: `pd.Series(signal, index=spread.index).shift(1) * spread.diff()`. (3) Không có vùng thoát (nó về flat ngay khi |z| < 2) và không tính phí.

### Bài 5 — Stop-loss trên một cặp đã gãy

Lấy mô phỏng regime break ở mục 11: fit trên ngày 0–499, giao dịch ngày 500–999. So sánh: không stop, stop ở |z| > 4, và stop ở |z| > 4 kèm **lockout** (giữ flat tới khi |z| < 0.5). Hãy dự đoán thứ hạng trước khi chạy.

```python
import statsmodels.api as sm

# continues the section 11 script: log_x and log_y are already defined
f = slice(0, 500)                       # fit where the pair still looks great
alpha, beta = sm.OLS(log_y[f], sm.add_constant(log_x[f])).fit().params
s_fit = log_y[f] - alpha - beta * log_x[f]
s = log_y[500:] - alpha - beta * log_x[500:]   # trade after the break
z = (s - s_fit.mean()) / s_fit.std()


def run(stop_z=np.inf, lockout=False):
    pos, locked = np.zeros(len(z)), False
    for t in range(1, len(z)):
        p = pos[t - 1]
        if locked and abs(z[t]) < 0.5:
            locked = False
        if p == 0 and not locked:
            p = -1 if z[t] > 2 else (1 if z[t] < -2 else 0)
        elif p != 0 and abs(z[t]) > stop_z:
            p, locked = 0, lockout
        elif p != 0 and abs(z[t]) < 0.5:
            p = 0
        pos[t] = p
    pnl = np.r_[0, pos[:-1]] * np.diff(np.r_[s[0], s])
    cost = np.abs(np.diff(np.r_[0, pos])) * (1 + beta) * 0.0005
    return (pnl - cost).sum()


print(f"no stop:                {run():+.4f}")
print(f"stop at |z|>4:          {run(4):+.4f}")
print(f"stop at |z|>4 + lockout: {run(4, lockout=True):+.4f}")
```
```text
no stop:                -0.7901
stop at |z|>4:          -1.2126
stop at |z|>4 + lockout: -0.0584
```

Vì sao stop thường lại *tệ hơn* cả không stop?

**Đáp án:** sau khi cắt lỗ ở |z| > 4, vị thế về flat, và ngay bar kế tiếp |z| vẫn trên 2, nên luật **vào lệnh lại ngay** — stop, vào lại, stop tiếp, mỗi lần đều trả phí và chịu lỗ mới. Lockout cắt vòng lặp đó và khoản lỗ giảm từ −0.79 xuống −0.06 (đơn vị log trên mỗi $1 Y). Hệ thống thật còn tạm dừng cặp ngay khi kiểm định lại theo lịch thất bại.

### Bài 6 — Kiểm định bội (phỏng vấn)

Bạn quét 300 cổ phiếu tìm cặp cointegrated ở mức 5% và thấy 2,300 cặp "có ý nghĩa". Có ấn tượng không?

**Đáp án:** 300 × 299 / 2 = **44,850** cặp; nếu không hề có cointegration thật, bạn vẫn kỳ vọng 0.05 × 44,850 ≈ **2,240** dương tính giả. 2,300 là đúng mức may mắn tạo ra — lọc theo liên hệ kinh tế, siết ngưỡng và xác nhận ngoài mẫu.

## 14. Tóm tắt

- **Pairs trading** cược rằng spread giữa hai tài sản liên quan quay về bình thường — trung tính thị trường, không phải phi rủi ro.
- **Correlation ≠ cointegration.** Lợi suất có thể tương quan cao trong khi khoảng cách giá trôi mãi; mức giá của các random walk không liên quan vẫn có thể trông như tương quan.
- **Engle–Granger**: hồi quy để có β, kiểm định phần dư bằng giá trị tới hạn EG (`coint`).
- **β** là ước lượng thay đổi theo thời gian; **z-score** chỉ dùng dữ liệu quá khứ, và vị thế áp dụng từ bar kế tiếp.
- **Half-life** = ln 2 / θ (OU) ≈ −ln 2 / b từ hồi quy AR(1); nó quyết định lookback và time stop.
- **Johansen** xử lý rổ và cho biết số vector đồng liên kết.
- Cặp có thể gãy: kiểm định lại, stop kèm lockout, time stop; tính phí cả hai chân cộng phí vay/funding.

### Thuật ngữ chính

| Thuật ngữ | Nghĩa dễ hiểu |
|---|---|
| Statistical arbitrage | Cược rằng một quan hệ giá mang tính thống kê sẽ quay về |
| Pairs trading | Long một tài sản, short một tài sản liên quan, giao dịch spread của chúng |
| Cointegration | Các chuỗi không dừng nhưng hiệu có trọng số của chúng thì dừng |
| Hedge ratio (β) | Cần giữ bao nhiêu X để đối ứng một đơn vị Y |
| Spread | `log Y − α − β · log X`, đại lượng bạn giao dịch |
| Z-score | Spread cách trung bình bao nhiêu độ lệch chuẩn |
| Kiểm định Engle–Granger | Hồi quy + kiểm định nghiệm đơn vị trên phần dư, với giá trị tới hạn chặt hơn |
| Kiểm định Johansen | Kiểm định nhiều chuỗi, cho biết số vector đồng liên kết |
| Half-life | Thời gian để khoảng cách kỳ vọng giảm một nửa |
| Quá trình Ornstein–Uhlenbeck | Mô hình thời gian liên tục cho đại lượng hồi quy về trung bình |
| Legging risk | Một chân khớp, chân kia chưa — vị thế không được phòng vệ |

### Đọc thêm

- Ernest Chan, *Algorithmic Trading: Winning Strategies and Their Rationale* — các chương về mean reversion (cointegration, half-life, hedge ratio bằng Kalman).
- Tài liệu `statsmodels` cho `coint` và `coint_johansen`.

Tiếp theo: topic 30 chuyển từ giao dịch spread giữa hai tài sản sang việc *báo giá* spread trên một tài sản — market making và mô hình Avellaneda–Stoikov.
