# Quyền chọn và các Greeks

## 1. Vì sao quant developer cần hiểu quyền chọn

9 giờ 35 sáng, dashboard rủi ro bạn xây cho thấy **delta** của book quyền chọn nhảy từ +200 lên +1.400 cổ phiếu qua một đêm, dù không ai giao dịch. Trader hỏi: "Bộ hedge hỏng, hay thị trường chạy?" Thị trường chạy: cổ phiếu mở cửa tăng vọt 4%, và book đang long **gamma**, nên delta tự lớn lên. Bộ hedge giờ cần bán khoảng 1.200 cổ phiếu. Bạn có trả lời được trong một phút hay không tuỳ vào việc bạn có hiểu **các Greeks** hay không.

Quyền chọn có mặt khắp nơi trong công việc quant:

- **Market maker** yết giá hàng nghìn quyền chọn và hedge liên tục (ý tưởng của bài 30, áp cho cả một bề mặt biến động).
- **Trader biến động** mua hoặc bán quyền chọn để đặt cược giá sẽ chạy *bao nhiêu*, không phải chạy theo hướng nào.
- **Hệ thống rủi ro** cộng Greeks của mọi vị thế thành vài con số mà con người hành động được.
- Ngay cả team chỉ làm cổ phiếu hay crypto cũng đọc **biến động ngầm định** (implied volatility) như dự báo rủi ro của thị trường.

Là quant developer, bạn sẽ viết bộ định giá (pricer), bộ giải implied volatility, phần cộng Greeks và bộ hedge. Bài này cho bạn cơ chế, công thức Black–Scholes tính bằng code, và ý nghĩa của từng Greek đối với một book.

> **Không phải lời khuyên đầu tư.** Quyền chọn có thể mất 100% phí rất nhanh, còn bán quyền chọn có thể lỗ nhiều hơn thế rất nhiều. Mọi thứ ở đây là bài tập kỹ thuật.

---

## 2. Call và put: payoff khi đáo hạn

Một **quyền chọn** (option) là *quyền chứ không phải nghĩa vụ* giao dịch một tài sản ở mức giá cố định.

- **Quyền chọn mua** (call) cho quyền **mua** ở **giá thực hiện** (strike) K.
- **Quyền chọn bán** (put) cho quyền **bán** ở K.
- Người mua trả **phí quyền chọn** (premium) trước; người bán (**writer**) nhận phí và gánh nghĩa vụ.
- **Đáo hạn** (T) là lúc quyền hết hiệu lực. Quyền chọn **kiểu châu Âu** chỉ thực hiện được lúc đáo hạn; **kiểu Mỹ** thì bất cứ lúc nào trước đó. Phần lớn quyền chọn cổ phiếu đơn lẻ ở Mỹ là kiểu Mỹ; quyền chọn chỉ số như SPX là kiểu châu Âu. Phần định giá trong bài này dành cho quyền chọn kiểu châu Âu.

Một hợp đồng quyền chọn cổ phiếu chuẩn ở Mỹ tương ứng **100 cổ phiếu**, nên phí yết 6,63 nghĩa là $663 mỗi hợp đồng.

### Payoff khi đáo hạn

```text
call payoff = max(S_T − K, 0)        put payoff = max(K − S_T, 0)
profit      = payoff − premium paid  (for the buyer)
```

Mua call K = 100 với phí 6,63:

| S lúc đáo hạn | 80 | 90 | 100 | 110 | 120 |
|---|---|---|---|---|---|
| Payoff của call | 0 | 0 | 0 | 10 | 20 |
| Lãi/lỗ người mua | −6,63 | −6,63 | −6,63 | +3,37 | +13,37 |

**Điểm hoà vốn** khi đáo hạn là `K + phí = 106,63`.

```text
profit
   ^
   |                          /
   |                        /     long call: loss capped at
 0 +----------------------/-----> S_T   the premium, upside unlimited
   |                    / ^
   |                  /   106.63 breakeven
-6.63 ------------+
                  K=100
```

Lãi/lỗ của người bán là hình phản chiếu: **tối đa +6,63, lỗ không giới hạn** với short call. Sự bất đối xứng đó là lý do các Greeks và giới hạn rủi ro tồn tại.

---

## 3. Moneyness, giá trị nội tại và giá trị thời gian

**Moneyness** so sánh strike với giá hiện tại S:

| | Call | Put |
|---|---|---|
| **Trong tiền** (ITM) | S > K | S < K |
| **Ngang tiền** (ATM) | S ≈ K | S ≈ K |
| **Ngoài tiền** (OTM) | S < K | S > K |

Giá quyền chọn tách thành hai phần:

- **Giá trị nội tại** (intrinsic value) — số tiền nhận được nếu thực hiện ngay: `max(S − K, 0)` với call, `max(K − S, 0)` với put.
- **Giá trị thời gian** (time value) — phần còn lại: `giá − nội tại`. Nó trả cho *cơ hội* có kết quả tốt hơn trước đáo hạn.

Tính tay: S = 100, call 3 tháng K = 90 giá 12,90. Nội tại = 10, giá trị thời gian = 2,90. Call OTM K = 110 giá 1,70 thì **toàn bộ là giá trị thời gian**.

Giá trị thời gian lớn nhất khi **ngang tiền** (kết quả bất định nhất) và co về 0 lúc đáo hạn. Sự co lại đó chính là **theta** (mục 9).

> **Hiểu lầm thường gặp:** "Quyền chọn OTM rẻ, nên là món hời." Chúng rẻ vì thường hết hạn vô giá trị. Giá phản ánh xác suất; giá thấp không phải là giảm giá.

---

## 4. Put–call parity

Long call cộng short put cùng strike, cùng đáo hạn trả `S_T − K` trong mọi kịch bản — y hệt một hợp đồng forward. Vì vậy giá của chúng phải liên kết với nhau (quyền chọn châu Âu, không cổ tức):

```text
C − P = S − K × exp(−r × T)
```

Tính tay: S = 100, K = 100, r = 4%, T = 0,5. `K × exp(−0,02) = 98,0199`, nên `C − P = 1,9801`. Nếu call giá 6,6271 thì put phải giá `6,6271 − 1,9801 = 4,6470` (4,6469 trong code bên dưới, do làm tròn).

### Arbitrage

Giả sử thị trường cho C = 7,20 và P = 4,65, tức `C − P = 2,55`, lớn hơn 1,98. Call đang đắt so với put:

1. Bán call (+7,20), mua put (−4,65), mua cổ phiếu (−100), vay `98,02` (giá trị hiện tại của K).
2. Tiền ròng hôm nay: `7,20 − 4,65 − 100 + 98,02 = +0,57`.
3. Lúc đáo hạn, dù S_T là bao nhiêu, cổ phiếu + long put − short call luôn đáng đúng K = 100, đủ trả khoản vay.

Bạn giữ 0,57 mỗi cổ phiếu mà không chịu rủi ro thị trường (chưa tính chi phí, phí mượn và hiệu ứng thực hiện sớm). Thực tế các khoảng chênh như vậy rất nhỏ và đóng nhanh, nhưng parity là một **phép kiểm tra chất lượng dữ liệu** bạn nên chạy trên mọi feed quyền chọn: vi phạm parity lớn thường nghĩa là quote cũ hoặc map nhầm strike, chứ không phải tiền miễn phí.

> **Góc phỏng vấn:** "Chứng minh put–call parity." Dựng hai danh mục — {call + K × exp(−rT) tiền mặt} và {put + cổ phiếu} — chỉ ra cả hai trả `max(S_T, K)` trong mọi trạng thái, nên hôm nay phải cùng giá.

---

## 5. Black–Scholes: trực giác và công thức

Fischer Black, Myron Scholes và Robert Merton (1973) chỉ ra rằng nếu cổ phiếu đi theo **chuyển động Brown hình học** (lợi nhuận log có phân phối chuẩn, biến động σ không đổi), bạn có thể **sao chép** (replicate) quyền chọn bằng cách liên tục giao dịch cổ phiếu và tiền mặt. Vì danh mục sao chép có chi phí xác định, quyền chọn phải có cùng giá — không cần dự báo lợi nhuận kỳ vọng của cổ phiếu. Đó là ý tưởng cốt lõi: quyền chọn được định giá bằng **hedge**, không phải bằng đoán hướng.

### Công thức (châu Âu, không cổ tức)

```text
d1 = [ ln(S/K) + (r + σ²/2) × T ] / (σ × √T)
d2 = d1 − σ × √T

Call = S × N(d1) − K × exp(−rT) × N(d2)
Put  = K × exp(−rT) × N(−d2) − S × N(−d1)

N(x) = standard normal CDF
```

Cách đọc: `N(d2)` là xác suất (risk-neutral) call kết thúc trong tiền, còn `S × N(d1)` là giá trị hiện tại của cổ phiếu bạn nhận được khi điều đó xảy ra. Với tỷ suất cổ tức liên tục q, thay S bằng `S × exp(−qT)` (mở rộng của Merton).

### Tính tay từng bước

S = 100, K = 100, T = 0,5, r = 4%, σ = 20%:

```text
ln(S/K)          = 0
(r + σ²/2) × T   = (0.04 + 0.02) × 0.5 = 0.03
σ × √T           = 0.2 × 0.7071 = 0.1414
d1 = 0.03 / 0.1414 = 0.2121       d2 = 0.2121 − 0.1414 = 0.0707
N(d1) = 0.5840                    N(d2) = 0.5282
Call = 100 × 0.5840 − 98.0199 × 0.5282 ≈ 6.63
```

### Các giả định mà thị trường thật phá vỡ

| Giả định | Thực tế |
|---|---|
| Biến động không đổi | Biến động thay đổi và tụ cụm (bài 19) |
| Giá phân phối log-normal | Đuôi dày và bước nhảy (bài 13) |
| Hedge liên tục, miễn phí | Tái cân bằng rời rạc, có spread và phí |
| Lãi suất không đổi, không cổ tức | Cả hai đều thay đổi; cổ tức phải được mô hình hoá |

Mô hình vẫn là ngôn ngữ chung của ngành: trader yết giá quyền chọn bằng **implied volatility** theo Black–Scholes, dù không ai tin mô hình đúng theo nghĩa đen.

---

## 6. Black–Scholes bằng code

```python
import math
from scipy.stats import norm


def bs_price(S, K, T, r, sigma, kind="call"):
    d1 = (math.log(S / K) + (r + 0.5 * sigma**2) * T) / (sigma * math.sqrt(T))
    d2 = d1 - sigma * math.sqrt(T)

    if kind == "call":
        return S * norm.cdf(d1) - K * math.exp(-r * T) * norm.cdf(d2)

    return K * math.exp(-r * T) * norm.cdf(-d2) - S * norm.cdf(-d1)


S, K, T, r, sigma = 100.0, 100.0, 0.5, 0.04, 0.20
d1 = (math.log(S / K) + (r + 0.5 * sigma**2) * T) / (sigma * math.sqrt(T))
d2 = d1 - sigma * math.sqrt(T)
call = bs_price(S, K, T, r, sigma, "call")
put = bs_price(S, K, T, r, sigma, "put")

print(f"d1 = {d1:.4f}, d2 = {d2:.4f}")
print(f"N(d1) = {norm.cdf(d1):.4f}, N(d2) = {norm.cdf(d2):.4f}")
print(f"call = {call:.4f}, put = {put:.4f}")
print(f"parity check C - P = {call - put:.4f}, S - K*exp(-rT) = {S - K * math.exp(-r * T):.4f}")
```

```text
d1 = 0.2121, d2 = 0.0707
N(d1) = 0.5840, N(d2) = 0.5282
call = 6.6271, put = 4.6469
parity check C - P = 1.9801, S - K*exp(-rT) = 1.9801
```

Kết quả tính tay khớp, và code vượt qua phép kiểm tra parity của chính nó — một unit test rẻ đáng giữ lại.

### Ghi chú kỹ thuật

- **Trường hợp biên**: `T = 0` hoặc `sigma = 0` gây chia cho 0. Trả về giá trị nội tại khi đáo hạn; chặn T rất nhỏ một cách tường minh.
- **Tốc độ**: market maker định giá lại hàng nghìn quyền chọn mỗi tick. Vector hoá bằng mảng NumPy (`scipy.special.ndtr` là hàm CDF chuẩn nhanh), hoặc biên dịch bằng Numba (bài 4).
- **Đơn vị**: T tính bằng năm (ngày lịch hay ngày giao dịch — chọn một quy ước và dùng ở mọi nơi), σ và r ở dạng thập phân, không phải phần trăm.
- Mẹo kiểm tra: với quyền chọn ATM và r nhỏ, `giá ≈ 0,4 × σ × S × √T`. Với S = 100, σ = 20%, T = 0,25 cho ra 4,00; giá Black–Scholes chính xác với r = 0 là 3,99.

> **Tự thử:** định giá cùng call đó với T = 1 ngày. Bạn sẽ được khoảng 0,42 — gần như toàn bộ giá trị thời gian đã mất.

---

## 7. Implied volatility và nụ cười biến động

Mọi đầu vào của Black–Scholes đều quan sát được, trừ σ. Vì vậy thị trường lật ngược công thức: cho **giá thị trường** của quyền chọn, giải ra σ tái tạo được giá đó. Con số đó là **biến động ngầm định** (implied volatility, IV). Trader yết và so sánh quyền chọn bằng IV chứ không bằng đô la, vì IV so sánh được giữa các strike và kỳ hạn.

Giá call tăng đơn điệu theo σ, nên dùng bộ tìm nghiệm có khoảng kẹp (bracketing) là an toàn:

```python
import math
from scipy.optimize import brentq
from scipy.stats import norm


def bs_call(S, K, T, r, sigma):
    d1 = (math.log(S / K) + (r + 0.5 * sigma**2) * T) / (sigma * math.sqrt(T))
    d2 = d1 - sigma * math.sqrt(T)

    return S * norm.cdf(d1) - K * math.exp(-r * T) * norm.cdf(d2)


def implied_vol(price, S, K, T, r):
    intrinsic = max(S - K * math.exp(-r * T), 0.0)

    if not (intrinsic < price < S):
        raise ValueError("price outside no-arbitrage bounds")

    return brentq(lambda s: bs_call(S, K, T, r, s) - price, 1e-4, 5.0)


S, T, r = 100.0, 0.25, 0.04
quotes = {80: 21.60, 90: 12.90, 100: 5.60, 110: 1.70, 120: 0.45}   # made-up mid prices

for K, px in quotes.items():
    print(f"K={K:>3}  price={px:5.2f}  IV={implied_vol(px, S, K, T, r):.2%}")
```

```text
K= 80  price=21.60  IV=36.89%
K= 90  price=12.90  IV=31.49%
K=100  price= 5.60  IV=25.65%
K=110  price= 1.70  IV=23.66%
K=120  price= 0.45  IV=24.10%
```

Nếu Black–Scholes đúng hoàn toàn, cả năm IV sẽ bằng nhau. Nhưng không: strike thấp có IV cao hơn nhiều. Vẽ IV theo strike cho ra **nụ cười biến động** (volatility smile) — với chỉ số cổ phiếu thường là một **độ lệch** (skew, "smirk") dốc xuống, vì nhà đầu tư trả giá cao để mua bảo hiểm sập (put OTM) và lợi nhuận thật có đuôi trái dày. Thêm chiều kỳ hạn sẽ có **bề mặt biến động** (volatility surface), thứ mà hệ thống định giá lưu và nội suy.

### Implied vs realised

**Biến động thực tế** (realised volatility) là những gì giá thực sự đã làm (bài 19). **Implied volatility** là giá thị trường của biến động tương lai. Khoảng chênh giữa chúng — trung bình IV thường cao hơn realised, gọi là **phần bù rủi ro biến động** (volatility risk premium) — là thứ nhiều chiến lược bán quyền chọn cố kiếm, và cũng là thứ thổi bay họ trong một cú sập.

### Bẫy của bộ giải

- Kiểm tra **biên không-arbitrage** trước (giá trên nội tại, dưới S với call); nếu không bộ giải sẽ thất bại hoặc trả rác. Quote cũ hoặc quote bị chéo (crossed) gặp chuyện này liên tục.
- Quyền chọn OTM sâu có **vega** rất nhỏ, nên sai một cent về giá cũng làm IV lệch nhiều — hãy giảm trọng số của chúng khi fit bề mặt.
- Phương pháp Newton nhanh hơn (dùng vega làm đạo hàm) nhưng có thể phân kỳ; code production thường thử Newton rồi lùi về phương pháp có khoảng kẹp.

---

## 8. Delta và gamma

**Các Greeks** là độ nhạy của giá quyền chọn theo từng đầu vào. Chúng biến một đống vị thế thành một báo cáo rủi ro.

### Delta (Δ)

**Delta** = thay đổi giá quyền chọn khi tài sản cơ sở đổi $1, `∂V/∂S`. Theo Black–Scholes: delta của call = `N(d1)`, của put = `N(d1) − 1`.

- Call ATM của chúng ta: delta 0,584. Nếu S đi từ 100 lên 101, call tăng khoảng 0,58.
- Delta của call chạy từ 0 (OTM sâu) đến 1 (ITM sâu); của put từ −1 đến 0.
- **Delta quy đổi ra cổ phiếu** của một vị thế = delta × số hợp đồng × 100. Long 10 call này ≈ rủi ro của long 584 cổ phiếu.

**Delta hedging** nghĩa là giữ lượng cổ phiếu ngược dấu để các biến động nhỏ không làm đổi giá trị book: long 10 call → short 584 cổ phiếu.

### Gamma (Γ)

**Gamma** = thay đổi của delta khi S đổi $1, `∂²V/∂S²`. Giống nhau cho call và put: `N'(d1) / (S × σ × √T)` = 0,0276 với quyền chọn của chúng ta.

- **Long quyền chọn = long gamma**: delta tăng khi S tăng và giảm khi S giảm — phơi nhiễm lớn dần theo hướng có lợi cho bạn.
- **Short quyền chọn = short gamma**: ngược lại; hedge nghĩa là mua cao bán thấp.
- Gamma lớn nhất ở quyền chọn ATM gần đáo hạn, đó là lý do ngày đáo hạn rất "loạn" với người hedge.

### Xấp xỉ delta–gamma

Với biến động ΔS, `ΔV ≈ Δ × ΔS + ½ × Γ × ΔS²`. Cho S: 100 → 102: `0,584 × 2 + 0,5 × 0,0276 × 4 = 1,2232`. Định giá lại chính xác cho 1,2222. Hệ thống rủi ro dùng xấp xỉ này cho lưới kịch bản nhanh, rồi định giá lại đầy đủ với các biến động lớn.

> **Góc phỏng vấn:** "Bạn đang short một straddle ATM (short call cộng short put) và đã delta-hedge. Cổ phiếu nhảy 5%. Chuyện gì xảy ra?" Bạn short gamma: biến động tạo khoản lỗ khoảng `½ × Γ × ΔS²` trên mỗi đơn vị quy đổi, và hedge giờ đã sai — bạn phải mua cổ phiếu sau khi giá đã tăng.

---

## 9. Vega, theta và rho

### Vega (ν)

**Vega** = thay đổi giá khi biến động tăng 1 **điểm** (σ từ 20% lên 21%). Với quyền chọn của chúng ta: 0,2758, tức $27,58 mỗi hợp đồng. Vega giống nhau cho call và put, lớn nhất khi ATM, và lớn hơn với kỳ hạn **dài** hơn. Trader quyền chọn nghĩ về book của mình chủ yếu theo câu "tôi đang có bao nhiêu vega".

### Theta (Θ)

**Theta** = thay đổi giá sau mỗi ngày trôi qua, các yếu tố khác giữ nguyên. Call của chúng ta: −0,0208 mỗi ngày (−$2,08 mỗi hợp đồng mỗi ngày); put: −0,0100. Long quyền chọn mất giá trị thời gian mỗi ngày — đó là tiền thuê trả cho gamma.

Quan hệ then chốt, với r ≈ 0 và book đã delta-hedge:

```text
daily PnL ≈ ½ × Γ × (ΔS)²   +   Θ × (1 day)
            gain from moves      cost of waiting
```

Long gamma thắng nếu cổ phiếu chạy nhiều hơn mức implied volatility đã định giá; short gamma thắng nếu nó chạy ít hơn. Đó là trái tim của giao dịch quyền chọn.

### Rho (ρ)

**Rho** = thay đổi giá khi lãi suất đổi 1 điểm phần trăm: +0,2589 với call, −0,2312 với put. Thường là Greek nhỏ nhất với quyền chọn cổ phiếu kỳ hạn ngắn, nhưng quan trọng với kỳ hạn dài và khi lãi suất biến động nhanh.

### Greeks bằng code

```python
import math
from scipy.stats import norm


def greeks(S, K, T, r, sigma, kind="call"):
    sqrtT = math.sqrt(T)
    d1 = (math.log(S / K) + (r + 0.5 * sigma**2) * T) / (sigma * sqrtT)
    d2 = d1 - sigma * sqrtT
    pdf = norm.pdf(d1)
    disc = K * math.exp(-r * T)

    gamma = pdf / (S * sigma * sqrtT)
    vega = S * pdf * sqrtT / 100                  # per 1 vol point

    if kind == "call":
        delta = norm.cdf(d1)
        theta = (-S * pdf * sigma / (2 * sqrtT) - r * disc * norm.cdf(d2)) / 365
        rho = disc * T * norm.cdf(d2) / 100       # per 1% rate move
    else:
        delta = norm.cdf(d1) - 1
        theta = (-S * pdf * sigma / (2 * sqrtT) + r * disc * norm.cdf(-d2)) / 365
        rho = -disc * T * norm.cdf(-d2) / 100

    return {"delta": delta, "gamma": gamma, "vega": vega, "theta": theta, "rho": rho}


for kind in ("call", "put"):
    g = greeks(100, 100, 0.5, 0.04, 0.20, kind)
    print(kind, {k: round(float(v), 4) for k, v in g.items()})
```

```text
call {'delta': 0.584, 'gamma': 0.0276, 'vega': 0.2758, 'theta': -0.0208, 'rho': 0.2589}
put {'delta': -0.416, 'gamma': 0.0276, 'vega': 0.2758, 'theta': -0.01, 'rho': -0.2312}
```

Ý tưởng unit test: so mỗi Greek giải tích với **sai phân hữu hạn** (định giá lại với S ± 0,01, σ + 0,01, T − 1/365). Với quyền chọn này, delta theo kiểu bump-and-reprice là 0,5840 và theta một ngày là −0,0208, khớp. Khi chúng lệch nhau, thường là bug đơn vị (theo năm hay theo ngày, theo 1,0 hay theo 1% của vol).

| Greek | Nhạy theo | Long call | Long put | Lớn nhất khi |
|---|---|---|---|---|
| Delta | Giá tài sản cơ sở | + | − | ITM sâu (trị tuyệt đối) |
| Gamma | Thay đổi của delta | + | + | ATM, gần đáo hạn |
| Vega | Implied vol | + | + | ATM, kỳ hạn dài |
| Theta | Thời gian trôi | − (thường) | − (thường) | ATM, gần đáo hạn |
| Rho | Lãi suất | + | − | Kỳ hạn dài, ITM |

---

## 10. Greeks của cả một book

Greeks của một danh mục **cộng được với nhau** (nhân theo quy mô vị thế và hệ số hợp đồng) vì chúng là đạo hàm của một tổng. Đó là điều khiến báo cáo rủi ro khả thi.

```python
# uses greeks() from section 9
S, T, r, sigma, MULT = 100.0, 0.5, 0.04, 0.20, 100

book = [
    # (kind, strike, contracts)  positive = long, negative = short
    ("call", 100, +10),
    ("put", 95, -5),
]
stock_shares = -300

totals = {"delta": stock_shares, "gamma": 0.0, "vega": 0.0, "theta": 0.0}

for kind, K, n in book:
    g = greeks(S, K, T, r, sigma, kind)

    for name in ("delta", "gamma", "vega", "theta"):
        totals[name] += g[name] * n * MULT

print("delta (shares)   :", round(totals["delta"], 1))
print("gamma (shares/$) :", round(totals["gamma"], 2))
print("vega ($/vol pt)  :", round(totals["vega"], 2))
print("theta ($/day)    :", round(totals["theta"], 2))
```

```text
delta (shares)   : 425.3
gamma (shares/$) : 15.63
vega ($/vol pt)  : 156.25
theta ($/day)    : -15.93
```

Trader đọc như sau:

- **Delta +425 cổ phiếu**: book lãi khoảng $425 nếu cổ phiếu tăng $1. Hedge −300 cổ phiếu là chưa đủ; bán thêm khoảng 425 cổ phiếu sẽ đưa về delta-neutral.
- **Gamma +15,6**: sau khi tăng $1, delta thành khoảng +441; book càng long hơn khi cổ phiếu tăng.
- **Vega +$156**: IV tăng 1 điểm thì lãi $156.
- **Theta −$15,93**: giữ tất cả những thứ này tốn khoảng $16 mỗi ngày.

Hệ thống thật thêm nhiều chiều: Greeks **theo từng tài sản cơ sở và từng nhóm kỳ hạn**, vega theo strike (bề mặt vol hiếm khi dịch chuyển song song), và **dollar delta** (delta × S) để cộng được vị thế trên các cổ phiếu khác nhau. Lưu ý: Greeks của quyền chọn trên các tài sản cơ sở *khác nhau* không cộng được theo đơn vị cổ phiếu.

> **Hiểu lầm thường gặp:** "Book delta-neutral thì không có rủi ro." Nó không có rủi ro với biến động giá *nhỏ* ngay lúc này. Nó vẫn có gamma (biến động lớn), vega (IV thay đổi) và theta (thời gian), và delta của nó trôi đi ngay khi có gì đó thay đổi.

---

## 11. Delta hedging trong thực tế

Market maker bán một call, thu phí, và hedge bằng cách giữ delta cổ phiếu, tái cân bằng khi delta thay đổi. Nếu Black–Scholes đúng hoàn toàn và hedge liên tục, miễn phí, phí thu được sẽ trả vừa đúng chi phí hedge. Trên thực tế, kết quả phụ thuộc vào **realised volatility so với implied volatility lúc bán quyền chọn**.

Mô phỏng dưới đây bán một call ATM 3 tháng ở IV 20% (phí 3,99), hedge mỗi ngày một lần trong 63 ngày giao dịch, và đo PnL cuối cùng trên 10.000 đường giá mô phỏng cho ba mức realised volatility:

```python
import numpy as np
from scipy.stats import norm


def call_price_delta(S, K, T, r, sigma):
    d1 = (np.log(S / K) + (r + 0.5 * sigma**2) * T) / (sigma * np.sqrt(T))
    d2 = d1 - sigma * np.sqrt(T)
    price = S * norm.cdf(d1) - K * np.exp(-r * T) * norm.cdf(d2)

    return price, norm.cdf(d1)


def hedge_short_call(realised_vol, implied_vol=0.20, n_paths=10_000, seed=42):
    """Sell 1 call at implied vol, delta-hedge daily, return final PnL per path."""
    rng = np.random.default_rng(seed)
    S0, K, T, r, steps = 100.0, 100.0, 0.25, 0.0, 63
    dt = T / steps

    S = np.full(n_paths, S0)
    premium, delta = call_price_delta(S, K, T, r, implied_vol)
    cash = premium - delta * S              # sell call, buy delta shares

    for i in range(1, steps + 1):
        z = rng.standard_normal(n_paths)
        S = S * np.exp(-0.5 * realised_vol**2 * dt + realised_vol * np.sqrt(dt) * z)
        tau = T - i * dt

        if tau > 1e-12:
            _, new_delta = call_price_delta(S, K, tau, r, implied_vol)
        else:
            new_delta = (S > K).astype(float)

        cash -= (new_delta - delta) * S     # rebalance the hedge
        delta = new_delta

    payoff = np.maximum(S - K, 0.0)

    return cash + delta * S - payoff        # unwind shares, pay the option


for rv in (0.20, 0.30, 0.10):
    pnl = hedge_short_call(rv)
    print(f"realised {rv:.0%} vs implied 20%: mean PnL {pnl.mean():+.3f}, std {pnl.std():.3f}")
```

```text
realised 20% vs implied 20%: mean PnL +0.001, std 0.436
realised 30% vs implied 20%: mean PnL -1.989, std 1.107
realised 10% vs implied 20%: mean PnL +1.993, std 0.541
```

Điều nó cho thấy:

- **Realised = implied**: người bán đã hedge hoà vốn trung bình. Độ phân tán 0,436 đến từ việc chỉ hedge mỗi ngày chứ không liên tục — **sai số hedge rời rạc**.
- **Realised 30% > implied 20%**: người bán lỗ khoảng 1,99 mỗi cổ phiếu. Con số này sát với vega × khoảng chênh 10 điểm: vega của quyền chọn này khoảng 0,199 mỗi điểm vol, × 10 = 1,99. Người hedge short gamma liên tục mua cao bán thấp.
- **Realised 10% < implied**: người bán lãi khoảng cùng số đó.

Vậy một quyền chọn đã delta-hedge là một **cược vào biến động**, không phải vào hướng.

### Các lựa chọn hedge trong thực tế

- **Tái cân bằng bao lâu một lần**: càng thường xuyên thì sai số hedge càng nhỏ nhưng trả càng nhiều spread và phí. Quy tắc hay gặp: theo lưới thời gian, hoặc khi delta trôi quá một **dải** (ví dụ hedge khi |delta của book| > 500 cổ phiếu).
- **Dùng delta nào**: delta Black–Scholes ở IV của chính quyền chọn, hoặc delta "điều chỉnh theo smile" có tính tới việc IV thay đổi theo S.
- **Hedge bằng gì**: cổ phiếu, futures (rẻ hơn, không cần mượn) hoặc quyền chọn khác (để hedge cả gamma và vega — chỉ quyền chọn mới mang gamma).

> **Tự thử:** đổi `steps` thành 252 (hedge bốn lần mỗi ngày) với realised = implied và kiểm tra độ lệch chuẩn của PnL co lại — khoảng một nửa, vì sai số hedge tỷ lệ với `1/√(số lần tái cân bằng)`.

---

## 12. Bài tập thực hành

### Bài 1 — Tính tay payoff của put

Bạn mua put K = 50 với phí 3. Lúc đáo hạn cổ phiếu ở 44. Payoff, lãi/lỗ và điểm hoà vốn là bao nhiêu?

**Đáp án:** Payoff `max(50 − 44, 0) = 6`. Lãi `6 − 3 = +3` mỗi cổ phiếu (+$300 mỗi hợp đồng). Hoà vốn `K − phí = 47`.

### Bài 2 — Put–call parity

S = 50, K = 55, T = 1 năm, r = 5%, không cổ tức. Call châu Âu giá 5,01. Put phải có giá bao nhiêu?

**Đáp án:** `P = C − S + K × exp(−rT) = 5,01 − 50 + 55 × exp(−0,05) = 5,01 − 50 + 52,3176 = 7,33`. Black–Scholes ở σ = 30% cho call 5,0100 và put 7,3277, nhất quán.

### Bài 3 — Ước lượng nhanh ATM

Ước lượng call ATM 3 tháng trên cổ phiếu $100, biến động 20%, không dùng máy tính. Sai bao nhiêu?

**Đáp án:** `0,4 × σ × S × √T = 0,4 × 0,2 × 100 × 0,5 = 4,00`. Black–Scholes với r = 0 cho 3,99. Quy tắc đến từ `N'(0) = 1/√(2π) ≈ 0,4`.

### Bài 4 — Tỷ lệ hedge

Bạn long 20 hợp đồng call ở mục 6 (delta 0,584, mỗi hợp đồng 100 cổ phiếu). Phải giao dịch bao nhiêu cổ phiếu để delta-neutral?

**Đáp án:** Delta vị thế `= 0,584 × 20 × 100 = 1.168` cổ phiếu. **Bán 1.168 cổ phiếu.**

### Bài 5 — PnL theo delta–gamma

Một book có delta +500 cổ phiếu và gamma +40 cổ phiếu mỗi $1. Cổ phiếu giảm $3. Ước lượng PnL.

**Đáp án:** `ΔV ≈ 500 × (−3) + ½ × 40 × 9 = −1.500 + 180 = −$1.320`. Long gamma làm khoản lỗ khi giảm nhẹ đi.

### Bài 6 — Tìm bug

Unit test của một pricer (tất cả với T = 1) đều qua, nhưng giá production cho quyền chọn 6 tháng trông quá thấp. Code có dòng `d2 = d1 - sigma * T`. Sai ở đâu, và vì sao test không bắt được?

**Đáp án:** Phải là `d2 = d1 - sigma * math.sqrt(T)`. Ở T = 1 thì `T = √T`, nên bug vô hình: cả hai phiên bản đều cho 9,9251 với S = K = 100, r = 4%, σ = 20%. Ở T = 0,5 code lỗi cho 5,0142 thay vì 6,6271. Bài học: test nhiều kỳ hạn, và thêm test put–call parity cùng test Greek bằng sai phân hữu hạn.

### Bài 7 — Rủi ro vega

Bạn short 50 hợp đồng call ATM 6 tháng (vega 0,2758 mỗi cổ phiếu mỗi điểm vol). Implied volatility nhảy 3 điểm sau một cú sốc thị trường. Ước lượng PnL.

**Đáp án:** Vega vị thế `= −0,2758 × 100 × 50 = −$1.379` mỗi điểm vol. PnL `≈ −1.379 × 3 = −$4.137`.

### Bài 8 — Câu hỏi phỏng vấn

"Bạn bán quyền chọn ở implied vol 20% và delta-hedge hằng ngày. Realised vol hoá ra là 30%. Giải thích vì sao bạn lỗ, dùng gamma và theta."

**Đáp án:** Short quyền chọn là short gamma: sau mỗi biến động hedge bị sai và bạn tái cân bằng bằng cách mua sau khi tăng, bán sau khi giảm, mất khoảng `½ × Γ × ΔS²` mỗi ngày. Theta (phí mất giá có lợi cho bạn) được định giá cho vol 20%; khi biến động có cỡ 30%, lỗ gamma vượt thu nhập theta. Mô phỏng ở mục 11 cho lỗ trung bình khoảng 1,99 mỗi cổ phiếu, sát với vega × 10 điểm.

---

## 13. Tóm tắt

- **Call** cho quyền mua, **put** cho quyền bán ở strike K; người mua trả **phí**; bán quyền chọn mang rủi ro lớn (với call là không giới hạn).
- Giá = **giá trị nội tại** + **giá trị thời gian**; giá trị thời gian lớn nhất khi ATM và về 0 lúc đáo hạn.
- **Put–call parity** `C − P = S − K × exp(−rT)` liên kết call và put; dùng nó để kiểm tra chất lượng dữ liệu.
- **Black–Scholes** định giá bằng sao chép; đầu vào S, K, T, r, σ; chỉ σ là không quan sát được.
- **Implied volatility** là σ khớp giá thị trường; **smile/skew** cho thấy giới hạn của mô hình.
- **Greeks**: delta (giá), gamma (thay đổi của delta), vega (IV), theta (thời gian), rho (lãi suất). Chúng cộng được trên cả book.
- **Delta hedging** loại rủi ro hướng; quyền chọn đã hedge trở thành cược vào **realised so với implied volatility**, lãi gamma đối đầu chi phí theta.

### Thuật ngữ chính

| Thuật ngữ | Nghĩa dễ hiểu |
|---|---|
| Call / put | Quyền mua / bán ở giá thực hiện |
| Strike (K) | Mức giá cố định trong hợp đồng quyền chọn |
| Premium | Giá trả để mua quyền chọn |
| Kiểu châu Âu / kiểu Mỹ | Chỉ thực hiện lúc đáo hạn / bất cứ lúc nào trước đó |
| Moneyness (ITM/ATM/OTM) | Vị trí của strike so với giá hiện tại |
| Giá trị nội tại | Giá trị nếu thực hiện ngay |
| Giá trị thời gian | Phần giá cao hơn giá trị nội tại |
| Put–call parity | Liên kết cố định giữa giá call và put châu Âu |
| Implied volatility | Mức biến động làm mô hình khớp giá thị trường |
| Volatility smile / skew | IV thay đổi theo strike |
| Delta | Thay đổi giá khi tài sản cơ sở đổi $1 |
| Gamma | Thay đổi của delta khi giá đổi $1 |
| Vega | Thay đổi giá khi vol đổi 1 điểm |
| Theta | Thay đổi giá sau mỗi ngày trôi qua |
| Delta hedging | Giao dịch tài sản cơ sở để triệt tiêu delta |

### Đọc thêm

- John C. Hull, *Options, Futures, and Other Derivatives* — các chương về Black–Scholes–Merton và Greeks.
- Sheldon Natenberg, *Option Volatility and Pricing* — góc nhìn của trader về biến động và hedge.
- Euan Sinclair, *Volatility Trading* — realised so với implied volatility trong thực tế.

**Tiếp theo:** bài 23 chuyển sang crypto, nơi phái sinh chủ đạo không phải quyền chọn mà là hợp đồng perpetual và funding rate của nó.
