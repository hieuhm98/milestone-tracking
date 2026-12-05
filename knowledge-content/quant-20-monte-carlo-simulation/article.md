# Mô phỏng Monte Carlo

## 1. Vì sao quant developer cần nắm chủ đề này

Trưởng bộ phận risk hỏi ba câu trước khi duyệt một chiến lược mới: "Khả năng năm nay lỗ là bao nhiêu? Trong một năm xấu, drawdown có thể sâu đến đâu? Và bạn định giá được quyền chọn exotic mà desk muốn dùng để hedge không?" Không câu nào có công thức gọn gàng khi các yếu tố thực tế xuất hiện — phụ thuộc đường đi (path dependence), đuôi dày, phí, lệnh stop. Cả ba có chung một câu trả lời thực tế: **mô phỏng thật nhiều tương lai có thể xảy ra rồi đếm**.

Đó là **Monte Carlo**. Là quant developer, bạn sẽ xây engine Monte Carlo cho định giá quyền chọn, risk (Monte Carlo VaR ở topic 27), stress test chiến lược và lập kế hoạch năng lực. Phần toán ngắn; phần kỹ thuật — luồng số ngẫu nhiên, vector hoá, bộ nhớ, hội tụ, khả năng tái lập — mới là nơi chứa phần lớn bug.

Bài này đi qua ý tưởng Monte Carlo, sinh số ngẫu nhiên và seed, **geometric Brownian motion** (GBM), định giá quyền chọn châu Âu bằng mô phỏng và đối chiếu với **Black–Scholes**, sự hội tụ (`sai số ∝ 1/sqrt(N)`), **giảm phương sai** (antithetic và control variates), mô phỏng PnL và drawdown của chiến lược, và **bootstrap** lợi suất lịch sử. Mọi con số đến từ dữ liệu mô phỏng. Không có gì ở đây là lời khuyên đầu tư, và một mô phỏng chỉ tốt bằng mô hình đứng sau nó.

---

## 2. Ý tưởng Monte Carlo

Để ước lượng một kỳ vọng `E[f(X)]`, rút thật nhiều mẫu độc lập `X_1 … X_N`, tính `f` cho từng mẫu rồi lấy trung bình:

```text
ước lượng = (1/N) · Σ f(X_i)          → E[f(X)] khi N tăng (luật số lớn, topic 13)
sai số chuẩn ≈ s / sqrt(N)            s = độ lệch chuẩn mẫu của f(X_i)
```

Một xác suất chỉ là kỳ vọng của một biến chỉ thị (1 nếu sự kiện xảy ra, 0 nếu không). Kiểm tra bằng một ví dụ tính tay được: **xác suất tổng hai con xúc xắc từ 10 trở lên**. Các kết quả thắng là (4,6), (5,5), (6,4), (5,6), (6,5), (6,6): 6 trên 36, nên `p = 0.1667`.

```python
import numpy as np

rng = np.random.default_rng(42)
for n in [100, 10_000, 1_000_000]:
    dice = rng.integers(1, 7, size=(n, 2))           # two fair dice per trial
    p_hat = (dice.sum(axis=1) >= 10).mean()
    print(f"n={n:>9,}  estimate={p_hat:.4f}  error={p_hat - 6 / 36:+.4f}")
print("exact   =", round(6 / 36, 4))
```

```text
n=      100  estimate=0.1400  error=-0.0267
n=   10,000  estimate=0.1650  error=-0.0017
n=1,000,000  estimate=0.1666  error=-0.0001
exact   = 0.1667
```

Ước lượng hội tụ, nhưng chậm: gấp 100 lần số lần thử chỉ mua được sai số nhỏ đi khoảng 10 lần. Mục 6 làm rõ điều này.

Monte Carlo toả sáng khi đại lượng dễ *mô phỏng* nhưng khó *tính*: payoff phụ thuộc cả đường đi, danh mục nhiều tài sản tương quan, chiến lược có stop và phí. Chi phí của nó tăng theo độ chính xác bạn muốn, không theo số chiều — vì thế nó thắng các phương pháp lưới khi có nhiều hơn vài yếu tố rủi ro.

---

## 3. Số ngẫu nhiên và seed

Máy tính tạo ra **số giả ngẫu nhiên** (pseudo-random): một thuật toán tất định (PRNG) mà từ một **seed** ban đầu sinh ra dãy số vượt qua các kiểm định thống kê về tính ngẫu nhiên. API hiện đại của NumPy là `np.random.default_rng(seed)`, trả về một `Generator` dùng thuật toán PCG64.

Vì sao seed quan trọng với kỹ sư:

- **Tái lập**: cùng seed cho cùng dãy số, nên một báo cáo risk hay một test lỗi có thể chạy lại y hệt.
- **Độc lập giữa các worker**: nếu tám worker song song đều dùng seed 42, chúng mô phỏng *cùng* các đường đi tám lần và "8 triệu đường" của bạn thực chất chỉ là một triệu. Hãy spawn các luồng con độc lập từ một `SeedSequence`.
- **Tránh trạng thái toàn cục kiểu cũ** (`np.random.seed(...)` + `np.random.normal(...)`): bất kỳ lời gọi thư viện nào cũng có thể làm nó tiến lên, âm thầm phá khả năng tái lập.

```python
import numpy as np

# same seed -> same numbers: reproducible runs
a = np.random.default_rng(42).normal(size=3)
b = np.random.default_rng(42).normal(size=3)
print("same seed, same draws:", np.allclose(a, b), a.round(4))

# independent streams for parallel workers: spawn children from one SeedSequence
children = np.random.SeedSequence(42).spawn(3)
streams = [np.random.default_rng(s) for s in children]
print("worker first draws:", [round(float(g.normal()), 4) for g in streams])
```

```text
same seed, same draws: True [ 0.3047 -1.04    0.7505]
worker first draws: [0.4183, 1.2545, -1.6494]
```

Log seed (hoặc entropy của `SeedSequence` gốc) cùng mọi lần chạy production, cạnh version code và version dữ liệu đầu vào (topic 36). Bộ sinh giả ngẫu nhiên ổn cho mô phỏng; chúng **không** dùng cho bí mật — hãy dùng `secrets` hoặc nguồn ngẫu nhiên của hệ điều hành cho API key và nonce.

---

## 4. Geometric Brownian motion: mô phỏng giá

Mô hình giá "ngựa thồ" là **geometric Brownian motion (GBM)**: log return có phân phối chuẩn với drift và volatility không đổi.

```text
dS = μ·S·dt + σ·S·dW                                    (continuous-time form)
S_T = S_0 · exp( (μ − σ²/2)·T + σ·sqrt(T)·Z )          Z ~ N(0, 1)   (exact solution)
```

Với một đường đi, áp cùng công thức từng bước với `dt = T / n_steps` và một `Z` mới mỗi bước. Vì bước nhảy là chính xác, GBM không có sai số rời rạc hoá.

### Vì sao có −σ²/2?

Vì `E[exp(X)] = exp(E[X] + Var[X]/2)` với `X` chuẩn. Trừ `σ²/2` trong số mũ khiến **trung bình** của `S_T` bằng `S_0·e^{μT}`. **Trung vị** (median) thấp hơn, `S_0·e^{(μ − σ²/2)T}`: phần lớn đường đi kết thúc dưới mức trung bình vì một vài đường vọt lên rất xa.

Tính tay, `S_0 = 100`, `μ = 8%`, `σ = 20%`, `T = 1`:

```text
mean   = 100 · e^{0.08}          = 108.33
median = 100 · e^{0.08 − 0.02}   = 100 · e^{0.06} = 106.18
P(S_T < 100) = P(Z < −0.06 / 0.20) = N(−0.3) = 0.382
```

```python
import numpy as np

rng = np.random.default_rng(42)
s0, mu, sigma, T = 100.0, 0.08, 0.20, 1.0
n_paths, n_steps = 100_000, 252
dt = T / n_steps

# exact GBM step: S_{t+dt} = S_t * exp((mu - sigma^2/2) dt + sigma sqrt(dt) Z)
z = rng.standard_normal((n_paths, n_steps))
log_paths = np.log(s0) + np.cumsum((mu - 0.5 * sigma**2) * dt + sigma * np.sqrt(dt) * z, axis=1)
s_T = np.exp(log_paths[:, -1])

print(f"mean   S_T: {s_T.mean():.2f}   theory s0*exp(mu*T)              = {s0 * np.exp(mu * T):.2f}")
print(f"median S_T: {np.median(s_T):.2f}   theory s0*exp((mu-sigma^2/2)*T) = {s0 * np.exp((mu - 0.5 * sigma**2) * T):.2f}")
print(f"P(S_T < 100) = {(s_T < 100).mean():.3f}")
```

```text
mean   S_T: 108.37   theory s0*exp(mu*T)              = 108.33
median S_T: 106.26   theory s0*exp((mu-sigma^2/2)*T) = 106.18
P(S_T < 100) = 0.382
```

Dù lợi suất kỳ vọng 8%, 38% đường đi một năm vẫn kết thúc dưới điểm xuất phát. Hãy mô phỏng trong **không gian log** rồi lấy mũ ở cuối: cách này chính xác với GBM và tránh tích luỹ sai số làm tròn khi nhân 252 thừa số.

> **Common misconception:** "GBM là cách giá vận động." GBM là một baseline tiện lợi. Lợi suất thật có đuôi dày, volatility co cụm (topic 19) và các cú nhảy. Dùng GBM để test engine và để có trực giác; dùng mô hình phong phú hơn hoặc dữ liệu bootstrap (mục 10) cho risk.

---

## 5. Định giá quyền chọn châu Âu: Monte Carlo và Black–Scholes

Quyền chọn mua (call) châu Âu trả `max(S_T − K, 0)` khi đáo hạn `T`. Lý thuyết định giá quyền chọn (topic 22) nói giá hôm nay là **kỳ vọng payoff đã chiết khấu dưới độ đo risk-neutral** — trên thực tế, mô phỏng GBM với drift bằng lãi suất phi rủi ro `r` thay vì `μ`:

```text
C = e^{−rT} · E[ max(S_T − K, 0) ]      with  S_T = S_0·exp((r − σ²/2)T + σ·sqrt(T)·Z)
```

Với GBM, kỳ vọng này có lời giải đóng, chính là công thức **Black–Scholes**:

```text
d1 = [ ln(S_0/K) + (r + σ²/2)·T ] / (σ·sqrt(T))        d2 = d1 − σ·sqrt(T)
C  = S_0·N(d1) − K·e^{−rT}·N(d2)                         N = standard normal CDF
```

Tính tay với `S_0 = K = 100`, `r = 5%`, `σ = 20%`, `T = 1`:

```text
d1 = (0 + 0.07) / 0.20 = 0.35          N(0.35) = 0.6368
d2 = 0.35 − 0.20       = 0.15          N(0.15) = 0.5596
C  = 100 × 0.6368 − 100 × e^{−0.05} × 0.5596 = 63.68 − 95.12 × 0.5596 = 63.68 − 53.23 = 10.45
```

```python
import numpy as np
from scipy.stats import norm

s0, k, r, sigma, T = 100.0, 100.0, 0.05, 0.20, 1.0

def bs_call(s0, k, r, sigma, T):
    d1 = (np.log(s0 / k) + (r + 0.5 * sigma**2) * T) / (sigma * np.sqrt(T))
    d2 = d1 - sigma * np.sqrt(T)
    return s0 * norm.cdf(d1) - k * np.exp(-r * T) * norm.cdf(d2)

rng = np.random.default_rng(42)
n = 100_000
z = rng.standard_normal(n)
s_T = s0 * np.exp((r - 0.5 * sigma**2) * T + sigma * np.sqrt(T) * z)   # risk-neutral: drift r
payoff = np.exp(-r * T) * np.maximum(s_T - k, 0.0)
price, se = payoff.mean(), payoff.std(ddof=1) / np.sqrt(n)

print(f"Black-Scholes : {bs_call(s0, k, r, sigma, T):.4f}")
print(f"Monte Carlo   : {price:.4f}  (std error {se:.4f}, 95% CI {price - 1.96 * se:.3f} .. {price + 1.96 * se:.3f})")
```

```text
Black-Scholes : 10.4506
Monte Carlo   : 10.4205  (std error 0.0468, 95% CI 10.329 .. 10.512)
```

Giá Monte Carlo thấp hơn giá chính xác 0.03 — nằm gọn trong khoảng tin cậy 95%. **Luôn báo cáo sai số chuẩn cùng con số Monte Carlo**; một mức giá không có thanh sai số thì không kiểm chứng được.

Tại sao phải dùng Monte Carlo khi đã có công thức? Vì công thức chính là bài test. Hãy kiểm chứng engine trên trường hợp đã biết đáp án, rồi dùng nó cho những gì không có công thức: quyền chọn Asian (giá trung bình), barrier, basket, hay bất kỳ payoff nào desk nghĩ ra.

> **Góc phỏng vấn:** "Bạn định giá call với 100.000 đường và ra 10.42; Black–Scholes nói 10.45. Code của bạn sai à?" Chưa chắc: hãy tính sai số chuẩn (ở đây 0.047). Chênh 0.03 là 0.6 sai số chuẩn — nhiễu bình thường. Chênh 5 sai số chuẩn mới gợi ý bug (sai drift, thiếu `−σ²/2`, quên chiết khấu).

---

## 6. Hội tụ: sai số giảm theo 1/sqrt(N)

Sai số chuẩn của trung bình Monte Carlo là `s / sqrt(N)`. Hệ quả:

- **Gấp 4 số đường thì sai số giảm một nửa**; gấp 100 số đường thì sai số nhỏ đi 10 lần.
- Thêm một chữ số thập phân chính xác tốn gấp 100 lần tính toán.

```python
import numpy as np

s0, k, r, sigma, T = 100.0, 100.0, 0.05, 0.20, 1.0
bs = 10.4506                                   # Black-Scholes price from the previous block
rng = np.random.default_rng(42)

def mc_call(n):
    z = rng.standard_normal(n)
    s_T = s0 * np.exp((r - 0.5 * sigma**2) * T + sigma * np.sqrt(T) * z)
    pay = np.exp(-r * T) * np.maximum(s_T - k, 0.0)
    return pay.mean(), pay.std(ddof=1) / np.sqrt(n)

print("       N     price   std error   |error|")
for n in [1_000, 4_000, 16_000, 64_000, 256_000, 1_024_000]:
    p, se = mc_call(n)
    print(f"{n:>9,}  {p:8.4f}  {se:9.4f}  {abs(p - bs):8.4f}")
```

```text
       N     price   std error   |error|
    1,000    9.9120     0.4483    0.5386
    4,000   10.2332     0.2316    0.2174
   16,000   10.6586     0.1184    0.2080
   64,000   10.4092     0.0585    0.0414
  256,000   10.4572     0.0291    0.0066
1,024,000   10.4627     0.0145    0.0121
```

Mỗi hàng có số đường gấp 4 hàng trước và sai số chuẩn giảm một nửa gần như chính xác: 0.448, 0.232, 0.118, 0.059, 0.029, 0.015. Sai số *thực tế* nhảy lung tung (nó là một lần rút ngẫu nhiên), nhưng vẫn nằm trong khoảng hai sai số chuẩn.

Cần bao nhiêu đường? Đảo công thức: `N = (s / SE_mục_tiêu)²`. Ở đây `s ≈ 0.0145 × sqrt(1,024,000) ≈ 14.7`, nên muốn sai số chuẩn 0.01 cần khoảng `(14.7 / 0.01)² ≈ 2.2 triệu` đường. Giảm phương sai (hai mục tiếp theo) làm nhỏ `s`, rẻ hơn nhiều so với mua thêm đường đi.

---

## 7. Giảm phương sai I: antithetic variates

Nếu `Z` chuẩn tắc thì `−Z` cũng vậy. **Antithetic variates** ghép mỗi lần rút với "ảnh gương" của nó và lấy trung bình hai payoff. Với payoff tăng theo `Z` (như call), một `Z` cao và một `−Z` thấp bù trừ một phần, nên trung bình của cặp ít biến động hơn hai lần rút độc lập.

```text
ước lượng theo cặp = ( f(Z) + f(−Z) ) / 2
có ích khi f đơn điệu theo Z; vô dụng khi f(Z) = f(−Z) (ví dụ payoff Z²)
```

## 8. Giảm phương sai II: control variates

**Control variate** là một đại lượng `Y` bạn mô phỏng song song với payoff `X` *và biết chính xác kỳ vọng của nó*. Hiệu chỉnh ước lượng theo mức `Y` mô phỏng lệch khỏi kỳ vọng đã biết:

```text
X_adj = X − b · (Y − E[Y])          best b = Cov(X, Y) / Var(Y)
```

Dưới định giá risk-neutral, giá cuối kỳ đã chiết khấu có kỳ vọng đã biết: `E[e^{−rT}·S_T] = S_0`. Payoff của call tương quan rất mạnh với `S_T`, nên đây là control tuyệt vời. Khi các đường mô phỏng tình cờ kết thúc cao hơn trung bình, control vượt `S_0` và phần hiệu chỉnh kéo ước lượng xuống.

Cả hai phương pháp, so sánh ở **cùng chi phí** (mỗi cách 100.000 lần tính payoff):

```python
import numpy as np

s0, k, r, sigma, T = 100.0, 100.0, 0.05, 0.20, 1.0
disc = np.exp(-r * T)
rng = np.random.default_rng(42)
n = 50_000                                     # payoff evaluations per method: 100,000

def payoff(z):
    s_T = s0 * np.exp((r - 0.5 * sigma**2) * T + sigma * np.sqrt(T) * z)
    return disc * np.maximum(s_T - k, 0.0), s_T

# plain: 100,000 independent draws
p_plain, _ = payoff(rng.standard_normal(2 * n))
se_plain = p_plain.std(ddof=1) / np.sqrt(2 * n)

# antithetic: 50,000 draws z and their mirrors -z, averaged in pairs
z = rng.standard_normal(n)
pair = 0.5 * (payoff(z)[0] + payoff(-z)[0])
se_anti = pair.std(ddof=1) / np.sqrt(n)

# control variate: discounted S_T has a known mean (= s0 under risk-neutral pricing)
pay, s_T = payoff(rng.standard_normal(2 * n))
control = disc * s_T
b = np.cov(pay, control)[0, 1] / control.var(ddof=1)
adjusted = pay - b * (control - s0)
se_cv = adjusted.std(ddof=1) / np.sqrt(2 * n)

print(f"plain       price {p_plain.mean():.4f}  se {se_plain:.4f}")
print(f"antithetic  price {pair.mean():.4f}  se {se_anti:.4f}  variance ratio {(se_plain / se_anti) ** 2:.1f}x")
print(f"control var price {adjusted.mean():.4f}  se {se_cv:.4f}  variance ratio {(se_plain / se_cv) ** 2:.1f}x  (b = {b:.3f})")
```

```text
plain       price 10.4205  se 0.0468
antithetic  price 10.4977  se 0.0331  variance ratio 2.0x
control var price 10.4232  se 0.0177  variance ratio 7.0x  (b = 0.676)
```

- Antithetic giảm một nửa phương sai: độ chính xác bằng 200.000 đường thường với giá của 100.000.
- Control variate giảm phương sai 7 lần: tương đương 700.000 đường thường. Hệ số fit `b = 0.676` có độ lớn tương tự delta của quyền chọn `N(d1) = 0.637` — cả hai đều đo payoff biến động theo tài sản cơ sở thế nào (topic 22).
- Mỗi ước lượng nằm trong phạm vi hai sai số chuẩn của chính nó quanh 10.4506.

Lưu ý về các cặp: với antithetic variates, sai số chuẩn phải tính từ **trung bình các cặp** (50.000 giá trị), không phải từ 100.000 payoff riêng lẻ, vì chúng không độc lập.

| Kỹ thuật | Ý tưởng | Lợi ích điển hình | Chi phí / rủi ro |
|---|---|---|---|
| Antithetic variates | Ghép `Z` với `−Z` | Tới vài lần với payoff đơn điệu | Vô dụng với payoff đối xứng; phải tính SE trên cặp |
| Control variates | Hiệu chỉnh bằng đại lượng tương quan có kỳ vọng đã biết | Lớn khi tương quan cao | Cần control có kỳ vọng chính xác |
| Common random numbers | Dùng cùng các lần rút để so hai kịch bản | Lớn với *hiệu số* | Chỉ giúp khi so sánh (mục 12) |

---

## 9. Mô phỏng đường PnL và drawdown của chiến lược

Việc Monte Carlo phổ biến nhất của quant developer không phải định giá quyền chọn — mà là trả lời "tệ nhất có thể đến đâu?" cho một chiến lược. Giả sử chiến lược có lợi suất kỳ vọng 10% và volatility 10% mỗi năm (Sharpe 1.0, lãi suất phi rủi ro bằng 0 cho đơn giản). Giả định lợi suất ngày i.i.d. chuẩn và mô phỏng 10.000 đường equity một năm.

Kiểm tra tay trước: lợi suất năm xấp xỉ chuẩn với trung bình 10% và độ lệch chuẩn 10%, nên `P(năm lỗ) ≈ N(−1) = 0.159`.

```python
import numpy as np

rng = np.random.default_rng(42)
n_paths, days = 10_000, 252
ann_ret, ann_vol = 0.10, 0.10                      # a strategy with Sharpe 1.0 (rf = 0 for simplicity)
daily = rng.normal(ann_ret / days, ann_vol / np.sqrt(days), size=(n_paths, days))

equity = np.cumprod(1 + daily, axis=1)
peak = np.maximum.accumulate(equity, axis=1)
max_dd = (1 - equity / peak).max(axis=1)           # max drawdown of each path, as a positive fraction
final = equity[:, -1] - 1

print(f"P(losing year)        = {(final < 0).mean():.3f}")
print(f"median max drawdown   = {np.median(max_dd):.3f}")
print(f"95th pct max drawdown = {np.percentile(max_dd, 95):.3f}")
print(f"P(max drawdown > 10%) = {(max_dd > 0.10).mean():.3f}")
```

```text
P(losing year)        = 0.167
median max drawdown   = 0.075
95th pct max drawdown = 0.143
P(max drawdown > 10%) = 0.233
```

Con số mô phỏng 16.7% gần với ước lượng tay 15.9% (lãi kép và volatility drag giải thích phần chênh nhỏ). Những con số hữu ích hơn là drawdown: ngay cả một chiến lược Sharpe 1 thật sự tốt cũng có **xác suất một phần tư bị drawdown trên 10%** trong một năm, và 5% khả năng sâu hơn 14%. Cho PM xem phân phối này *trước* khi chạy giúp đặt mức stop-loss và kill-switch thực tế (topic 27 và 38) — và ngăn mọi người tắt một chiến lược đang hoạt động sau một đợt drawdown bình thường.

`np.maximum.accumulate` cho đỉnh chạy (running peak); drawdown là `1 − equity / peak`. Topic 26 bàn chi tiết các định nghĩa drawdown.

---

## 10. Bootstrap lợi suất lịch sử

Lợi suất chuẩn đánh giá thấp phần đuôi. Một lựa chọn không cần giả định phân phối: **bootstrap** — dựng đường mô phỏng bằng cách lấy mẫu lại lợi suất lịch sử *thật* có hoàn lại (bootstrap của Efron, áp dụng cho chuỗi thời gian).

- **Bootstrap i.i.d.**: rút từng ngày ngẫu nhiên. Giữ được đuôi dày của lịch sử, nhưng phá huỷ mọi cấu trúc thời gian (tự tương quan, volatility clustering).
- **Block bootstrap**: rút các khối liên tiếp (ví dụ 20 ngày) rồi ghép lại. Giữ được phụ thuộc ngắn hạn bên trong mỗi khối.

Khác biệt quan trọng khi lợi suất có trí nhớ. Dưới đây, "lịch sử" có momentum (`r_t = 0.2·r_{t−1} + nhiễu`). Kiểm tra tay: với AR(1), phương sai của một tổng dài lớn hơn trường hợp i.i.d. theo hệ số `(1 + φ)/(1 − φ) = 1.2/0.8 = 1.5`, nên độ lệch chuẩn năm phải lớn hơn khoảng `sqrt(1.5) ≈ 1.22` lần.

```python
import numpy as np

rng = np.random.default_rng(42)

# a 6-year "history" whose daily returns have momentum: r_t = 0.2 r_{t-1} + noise
n_hist = 1500
eps = rng.normal(0, 0.01, n_hist)
hist = np.zeros(n_hist)
for t in range(1, n_hist):
    hist[t] = 0.2 * hist[t - 1] + eps[t]
hist += 0.0004                                      # small positive drift

def max_drawdown(paths):
    equity = np.cumprod(1 + paths, axis=1)
    return (1 - equity / np.maximum.accumulate(equity, axis=1)).max(axis=1)

def block_bootstrap(block, n_paths=5_000, days=252):
    # block = 1 is the ordinary iid bootstrap
    starts = rng.integers(0, n_hist - block, size=(n_paths, days // block + 1))
    idx = (starts[:, :, None] + np.arange(block)).reshape(n_paths, -1)[:, :days]
    return hist[idx]

for block in [1, 20]:
    paths = block_bootstrap(block)
    dd = max_drawdown(paths)
    print(f"block={block:>2}: sd of 1-year sum {paths.sum(axis=1).std():.3f}   "
          f"median max DD {np.median(dd):.3f}   95th pct max DD {np.percentile(dd, 95):.3f}")
```

```text
block= 1: sd of 1-year sum 0.165   median max DD 0.153   95th pct max DD 0.289
block=20: sd of 1-year sum 0.194   median max DD 0.179   95th pct max DD 0.323
```

Độ lệch chuẩn năm của block bootstrap bằng `0.194 / 0.165 = 1.18` lần bản i.i.d., gần với lý thuyết 1.22. Drawdown của nó sâu hơn: bootstrap i.i.d., khi xáo trộn các ngày, đã phá vỡ các chuỗi biến động cùng chiều và **đánh giá thấp rủi ro**.

Lưu ý khi bootstrap: nó chỉ phát lại những gì đã xảy ra trong mẫu (không có cú sập nào lớn hơn ngày tệ nhất bạn có); độ dài khối là một phán đoán; và sáu năm lịch sử vẫn là mẫu nhỏ về các regime.

---

## 11. Kỹ thuật Monte Carlo: vector hoá, bộ nhớ, song song

### Vector hoá, rồi chia chunk

Một mảng NumPy shape `(n_paths, n_steps)` cho phép một lệnh `cumsum` dựng mọi đường cùng lúc. Nhưng bộ nhớ tăng rất nhanh: một triệu đường × 252 bước ngày × 8 byte = 2 GB cho mỗi mảng, và các mảng trung gian nhân con số đó lên. Hãy xử lý đường đi theo **chunk** và giữ các tổng chạy.

```python
import numpy as np

s0, k, r, sigma, T, n_steps = 100.0, 100.0, 0.05, 0.20, 1.0, 252
dt = T / n_steps
n_paths, chunk = 1_000_000, 100_000
print(f"all paths at once: {n_paths * n_steps * 8 / 1e9:.2f} GB of float64; one chunk: {chunk * n_steps * 8 / 1e9:.2f} GB")

def asian_chunk(seed_seq, n):
    # arithmetic-average Asian call: path-dependent, no simple closed form
    rng = np.random.default_rng(seed_seq)
    z = rng.standard_normal((n, n_steps))
    log_s = np.log(s0) + np.cumsum((r - 0.5 * sigma**2) * dt + sigma * np.sqrt(dt) * z, axis=1)
    avg = np.exp(log_s).mean(axis=1)
    return np.exp(-r * T) * np.maximum(avg - k, 0.0)

seeds = np.random.SeedSequence(42).spawn(n_paths // chunk)    # one independent stream per chunk
total, total_sq = 0.0, 0.0
for s in seeds:
    pay = asian_chunk(s, chunk)
    total += pay.sum()
    total_sq += (pay ** 2).sum()

mean = total / n_paths
se = np.sqrt((total_sq / n_paths - mean**2) / (n_paths - 1))
print(f"Asian call price {mean:.4f}  (std error {se:.4f})")
```

```text
all paths at once: 2.02 GB of float64; one chunk: 0.20 GB
Asian call price 5.7741  (std error 0.0080)
```

Quyền chọn Asian rẻ hơn quyền chọn châu Âu (5.77 so với 10.45) vì lấy trung bình giá dọc đường đi làm giảm volatility của nó. Cho mỗi chunk một seed spawn riêng giúp kết quả giống hệt nhau dù các chunk chạy trong vòng lặp, trong process pool hay trên mười node AWS Batch (topic 36).

### Checklist mở rộng quy mô

| Mối quan tâm | Thực hành |
|---|---|
| Tốc độ | Vector hoá theo đường đi; dùng Numba (topic 4) cho logic đường đi có rẽ nhánh (stop, barrier) |
| Bộ nhớ | Chia chunk; chỉ giữ thứ cần (giá trị cuối, max chạy) thay vì toàn bộ đường |
| Độ chính xác | Dùng float64 cho giá và tổng; float32 giảm nửa bộ nhớ nhưng mất chữ số trong tổng dài |
| Song song | Một `SeedSequence` → `spawn` một con cho mỗi worker; không bao giờ dùng lại seed |
| Tái lập | Log seed, version code, tham số và N cùng mọi kết quả |
| Kiểm chứng | Unit test engine với lời giải đóng (Black–Scholes, mean/median của GBM) |

---

## 12. Cạm bẫy và rủi ro mô hình

**Mô hình là sai số lớn nhất.** Ước lượng Monte Carlo hội tụ về đáp án *của mô hình*, không phải của thị trường. GBM giả định volatility không đổi và log return chuẩn; thị trường thật có đuôi dày, volatility co cụm và các cú nhảy. Các đại lượng ở đuôi (VaR 99%, drawdown tệ nhất) chính là nơi những khác biệt đó cắn đau nhất.

**Ước lượng đuôi cần nhiều đường hơn nhiều.** Phân vị 99 được ước lượng từ 1% đường tệ nhất: với 10.000 đường chỉ có 100 điểm. Hãy bootstrap ước lượng phân vị hoặc tăng N tới khi nó ổn định.

**So sánh kịch bản bằng common random numbers.** Để ước lượng *hiệu số* giữa hai quyền chọn, hai chiến lược hay hai bộ tham số, chạy cả hai trên **cùng** các lần rút ngẫu nhiên. Khi đó nhiễu được chia sẻ và phần lớn triệt tiêu:

```python
import numpy as np

s0, r, sigma, T = 100.0, 0.05, 0.20, 1.0
n = 20_000
rng = np.random.default_rng(42)

def call_payoffs(z, k):
    s_T = s0 * np.exp((r - 0.5 * sigma**2) * T + sigma * np.sqrt(T) * z)
    return np.exp(-r * T) * np.maximum(s_T - k, 0.0)

# independent draws for each strike
diff_ind = call_payoffs(rng.standard_normal(n), 100) - call_payoffs(rng.standard_normal(n), 105)
# common random numbers: the SAME draws for both strikes
z = rng.standard_normal(n)
diff_crn = call_payoffs(z, 100) - call_payoffs(z, 105)

for name, d in [("independent", diff_ind), ("common     ", diff_crn)]:
    print(f"{name}: C(100) - C(105) = {d.mean():.4f}  std error {d.std(ddof=1) / np.sqrt(n):.4f}")
```

```text
independent: C(100) - C(105) = 2.4465  std error 0.1417
common     : C(100) - C(105) = 2.4005  std error 0.0162
```

Hiệu số Black–Scholes chính xác là 2.4292. Common random numbers giảm sai số chuẩn gần 9 lần với cùng 20.000 đường. Mẹo tương tự áp dụng khi so hai phiên bản của một chiến lược trong thị trường mô phỏng.

**Những cái bẫy khác:**

- Dùng drift thực tế `μ` khi định giá (phải là `r`), hoặc quên `−σ²/2`.
- Tính sai số chuẩn trên các mẫu tương quan (cặp antithetic, các khối bootstrap chồng lấn) như thể chúng độc lập.
- Báo cáo một con số đơn lẻ. Luôn kèm sai số chuẩn hoặc khoảng tin cậy, cùng N và seed.

---

## 13. Bài tập thực hành

### Bài 1 — Cần bao nhiêu đường?

Với 10.000 đường, ước lượng của bạn có sai số chuẩn 0.15. Cần bao nhiêu đường để sai số chuẩn còn 0.01?

**Đáp án:** `SE ∝ 1/sqrt(N)`, nên `N = 10,000 × (0.15 / 0.01)² = 10,000 × 225 = 2,250,000`. Sai số nhỏ đi 15 lần tốn gấp 225 lần số đường — đó là lý do giảm phương sai quan trọng.

### Bài 2 — Trung bình và trung vị dưới GBM

`S_0 = 50`, `μ = 10%`, `σ = 40%`, `T = 1`. Tính trung bình và trung vị của `S_T`.

**Đáp án:** Trung bình `= 50·e^{0.10} = 55.26`. Trung vị `= 50·e^{0.10 − 0.08} = 50·e^{0.02} = 51.01` (`σ²/2 = 0.16/2 = 0.08`). Khi volatility cao, trung vị nằm thấp hơn trung bình nhiều: phần lớn đường đi kém hơn mức trung bình, vốn bị vài người thắng lớn kéo lên.

### Bài 3 — Định giá put và kiểm tra put–call parity

Định giá quyền chọn bán (put) châu Âu (`S_0 = K = 100`, `r = 5%`, `σ = 20%`, `T = 1`) bằng Monte Carlo và đối chiếu với put–call parity, `P = C − S_0 + K·e^{−rT}`.

**Đáp án:**

```python
import numpy as np

s0, k, r, sigma, T = 100.0, 100.0, 0.05, 0.20, 1.0
rng = np.random.default_rng(42)
n = 200_000
s_T = s0 * np.exp((r - 0.5 * sigma**2) * T + sigma * np.sqrt(T) * rng.standard_normal(n))
put = np.exp(-r * T) * np.maximum(k - s_T, 0.0)
print(f"MC put       : {put.mean():.4f}  (std error {put.std(ddof=1) / np.sqrt(n):.4f})")
print(f"parity value : {10.4506 - s0 + k * np.exp(-r * T):.4f}")
```

```text
MC put       : 5.5889  (std error 0.0194)
parity value : 5.5735
```

Parity cho `10.4506 − 100 + 95.1229 = 5.5735`. Put Monte Carlo lệch 0.015, dưới một sai số chuẩn. Các phép kiểm tra parity như vậy là unit test rẻ cho engine định giá.

### Bài 4 — Debug lần chạy song song

Một đồng nghiệp chạy Monte Carlo trên 4 worker và báo cáo "4 × 10.000 đường". Mỗi worker khởi tạo bằng `np.random.default_rng(42)`. Sai ở đâu?

**Đáp án:** Mọi worker sinh cùng dãy số, nên bốn ước lượng giống hệt nhau và lần chạy thực chất chỉ có 10.000 đường:

```python
import numpy as np

def worker(rng, n=10_000):
    return rng.standard_normal(n).mean()        # stands in for one worker's MC estimate

bad = [worker(np.random.default_rng(42)) for _ in range(4)]          # every worker seeded 42
good = [worker(np.random.default_rng(s)) for s in np.random.SeedSequence(42).spawn(4)]
print("same seed    :", np.round(bad, 5))
print("spawned seeds:", np.round(good, 5))
```

```text
same seed    : [-0.01025 -0.01025 -0.01025 -0.01025]
spawned seeds: [ 0.00182 -0.00031 -0.0056   0.00708]
```

Sửa: tạo một `SeedSequence` gốc, `spawn` một con cho mỗi worker, và log seed gốc.

### Bài 5 — Khả năng một năm thua lỗ

Một chiến lược có lợi suất năm kỳ vọng 6% và volatility năm 12%. Giả định lợi suất năm chuẩn, xác suất một năm lỗ khoảng bao nhiêu?

**Đáp án:** `P(R < 0) = N((0 − 0.06) / 0.12) = N(−0.5) ≈ 0.31`. Gần một năm trong ba lỗ tiền dù chiến lược có lợi thế dương (Sharpe 0.5). Mô phỏng đường đi có phí và lợi suất thực tế sẽ tinh chỉnh con số; ước lượng tay cho bạn biết mức độ cần kỳ vọng.

### Bài 6 — Khi antithetic variates thất bại

Vì sao antithetic variates không giúp gì khi ước lượng `E[Z²]` (hoặc một straddle định giá với drift 0 và `K = S_0`, gần như đối xứng)?

**Đáp án:** Với `f(Z) = Z²`, `f(−Z) = f(Z)`: mỗi cặp antithetic chứa cùng một giá trị hai lần, nên trung bình cặp có phương sai bằng một lần rút đơn, mà tốn hai lần tính. Antithetic variates chỉ có ích khi `f(Z)` và `f(−Z)` tương quan âm, như với payoff đơn điệu kiểu call hay put.

### Bài 7 — Thiết kế: job Monte Carlo risk hằng đêm

Thiết kế một job hằng đêm mô phỏng phân phối drawdown một năm cho 50 chiến lược, để team risk đặt mức kill-switch.

**Đáp án:** Đầu vào: lịch sử lợi suất ngày của từng chiến lược (từ kho PnL) và config (N = 100.000 đường, độ dài khối 20, horizon 252 ngày, seed gốc). Phương pháp: block bootstrap từ lịch sử của từng chiến lược, có thể co giãn theo dự báo volatility hiện tại (topic 19). Kỹ thuật: mỗi chiến lược một task với `SeedSequence` con riêng; chia chunk để giới hạn bộ nhớ; chỉ lưu max drawdown và lợi suất cuối của mỗi đường. Đầu ra: các phân vị (50/95/99) của max drawdown, `P(lỗ)`, kèm khoảng tin cậy bootstrap cho phân vị 99. Kiểm chứng: một chiến lược test theo GBM có phân phối drawdown được đối chiếu với tham chiếu đã biết. Log seed, version code và đầu vào; cảnh báo nếu phân vị nào thay đổi vượt ngưỡng so với đêm trước.

---

## 14. Tóm tắt

- Monte Carlo ước lượng một kỳ vọng bằng trung bình các mẫu mô phỏng; báo cáo **sai số chuẩn** `s / sqrt(N)` cùng mọi con số.
- Dùng `np.random.default_rng(seed)` để tái lập và `SeedSequence.spawn` cho các luồng song song độc lập; không bao giờ cho các worker cùng seed.
- **GBM**: `S_T = S_0·exp((μ − σ²/2)T + σ·sqrt(T)·Z)`; trung bình là `S_0·e^{μT}`, trung vị thấp hơn.
- Định giá quyền chọn với drift risk-neutral `r`, chiết khấu payoff, và kiểm chứng với **Black–Scholes** (10.45 cho ví dụ at-the-money).
- Sai số giảm theo `1/sqrt(N)`: gấp 4 đường để giảm nửa sai số. **Antithetic** (2 lần ở đây) và **control variates** (7 lần ở đây) giảm phương sai rẻ hơn.
- Đường PnL mô phỏng biến Sharpe ratio thành xác suất drawdown; **block bootstrap** giữ được tự tương quan mà bootstrap i.i.d. phá huỷ.
- Thiết kế cho quy mô lớn: vector hoá, chia chunk bộ nhớ, dùng **common random numbers** khi so sánh — và nhớ rằng mô hình, chứ không phải N, thường là sai số lớn nhất.

### Thuật ngữ chính

| Thuật ngữ | Nghĩa đơn giản |
|---|---|
| Monte Carlo | Ước lượng một đại lượng bằng cách mô phỏng nhiều kịch bản ngẫu nhiên rồi lấy trung bình |
| Seed / PRNG | Giá trị khởi đầu / thuật toán cho số giả ngẫu nhiên tái lập được |
| GBM | Mô hình giá với log return chuẩn, drift và volatility không đổi |
| Risk-neutral pricing | Mô phỏng với drift `r` và chiết khấu theo `r` để định giá phái sinh |
| Standard error | `s / sqrt(N)`: độ bất định của trung bình Monte Carlo |
| Antithetic variates | Ghép mỗi lần rút `Z` với `−Z` để giảm phương sai |
| Control variate | Hiệu chỉnh ước lượng bằng một đại lượng tương quan có kỳ vọng đã biết |
| Common random numbers | Cùng các lần rút cho hai kịch bản để hiệu số chính xác |
| Bootstrap | Lấy mẫu lại dữ liệu lịch sử có hoàn lại để dựng kịch bản |
| Block bootstrap | Lấy mẫu lại các khối liên tiếp để giữ phụ thuộc thời gian |

### Đọc thêm

- Paul Glasserman, *Monte Carlo Methods in Financial Engineering* — tài liệu tham khảo chuẩn, gồm cả giảm phương sai.
- John C. Hull, *Options, Futures, and Other Derivatives* — các chương Black–Scholes và định giá bằng Monte Carlo.
- Tài liệu NumPy, "Random Generator" và "Parallel random number generation" (`SeedSequence`).

**Tiếp theo:** topic 21 rời phần toán và mở đầu giai đoạn thị trường — cổ phiếu, hợp đồng tương lai và các lớp tài sản khác mà bạn sẽ mô phỏng.
