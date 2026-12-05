# Quản trị rủi ro: VaR, Expected Shortfall & Kelly

## 1. Vì sao quản trị rủi ro là việc của quant developer

Ba giờ sáng, Bitcoin giảm 12% trong bốn mươi phút. Công ty bạn chạy sáu chiến lược "chẳng liên quan gì tới nhau": một chiến lược trend-following BTC, một lệnh basis ETH, một sổ mean-reversion altcoin, và ba chiến lược cổ phiếu không giữ vị thế qua đêm. Tới 3:40 cả ba sổ crypto cùng lỗ một lúc, sàn nâng yêu cầu ký quỹ, và câu hỏi trên cuộc gọi rất đơn giản: **từ giờ có thể mất bao nhiêu nữa, và cắt cái gì trước?**

Câu trả lời đến từ code: dịch vụ vị thế và exposure, VaR engine, giới hạn trước giao dịch (pre-trade limit), và logic tính kích thước vị thế bên trong từng chiến lược. Quant developer xây và vận hành phần code đó. Researcher quyết định giao dịch *cái gì*; quản trị rủi ro quyết định *bao nhiêu*, và *khi nào dừng*.

Chủ đề này gồm exposure và giới hạn, **Value at Risk** và **Expected Shortfall**, stress test, xác định kích thước vị thế (position sizing), **tiêu chuẩn Kelly**, và cái giá thật của stop-loss.

> **Không phải lời khuyên đầu tư.** Mọi thứ ở đây đều là mô phỏng và đã được đơn giản hoá. Giao dịch tiền thật cần giới hạn rủi ro cứng, kill switch đã được kiểm thử và những người dám nói "không".

---

## 2. Exposure, đòn bẩy và giới hạn vị thế

Bắt đầu với những con số đơn giản nhất, tính từ vị thế và giá hiện tại:

- **Exposure** của một vị thế = giá trị thị trường (notional) của nó, có dấu: long dương, short âm.
- **Gross exposure** = tổng trị tuyệt đối các exposure. **Net exposure** = tổng có dấu.
- **Đòn bẩy gộp** (gross leverage) = gross exposure / equity. **Đòn bẩy ròng** (net leverage) = net exposure / equity.

Ví dụ. Equity là $1M:

| Vị thế | Exposure |
|---|---|
| Long một cổ phiếu công nghệ | +$800k |
| Long QQQ | +$500k |
| Short SPY | −$600k |
| Long BTC perp | +$200k |

Gross = 0.8 + 0.5 + 0.6 + 0.2 = **$2.1M** → đòn bẩy gộp 2.1×. Net = 0.8 + 0.5 − 0.6 + 0.2 = **$0.9M** → đòn bẩy ròng 0.9×. Sổ trông như "đã hedge gần hết", nhưng short SPY chỉ hedge được một phần cho sổ long nặng về công nghệ, còn vị thế BTC thì không được hedge chút nào.

Các giới hạn điển hình mà module rủi ro áp dụng, cả **trước giao dịch** (từ chối lệnh) lẫn **sau giao dịch** (cảnh báo, giảm vị thế):

| Giới hạn | Ví dụ | Chống lại |
|---|---|---|
| Vị thế tối đa mỗi sản phẩm | $500k hoặc 5% ADV | Tập trung quá mức, khó thoát lệnh |
| Đòn bẩy gộp tối đa | 3× | Tổng quy mô sổ |
| Net exposure tối đa | ±50% equity | Biến động có hướng của thị trường |
| Trần theo ngành / loại tài sản | crypto ≤ 25% gross | Các yếu tố chung bị ẩn |
| Size lệnh tối đa và price collar | ≤ $100k, trong phạm vi 2% quanh mid | Gõ nhầm (fat-finger) và thuật toán chạy mất kiểm soát |
| Giới hạn lỗ trong ngày | −2% equity → ngừng giao dịch | Một ngày xấu biến thành thảm hoạ |

Giới hạn rẻ và chắc chắn, là tuyến phòng thủ đầu tiên, nhưng chúng không cho biết danh mục có thể mất bao nhiêu. Đó là việc của VaR.

---

## 3. Value at Risk: ý tưởng

**Value at Risk (VaR)** trả lời: "Mức lỗ nào sẽ không bị vượt quá với độ tin cậy X% trong khoảng thời gian H?"

> VaR 99% 1 ngày = $1M nghĩa là: trong 99 ngày trên 100 (theo mô hình), lỗ trong ngày sẽ nhỏ hơn $1M. Ở 1 ngày còn lại trong 100, nó có thể lớn hơn, lớn hơn bao nhiêu thì VaR không nói.

Ba lựa chọn định nghĩa một con số VaR: **độ tin cậy** (95%, 99%), **khoảng thời gian** (1 ngày, 10 ngày) và **phương pháp** (lịch sử, tham số, Monte Carlo). Đổi bất kỳ cái nào thì con số cũng đổi, nên báo cáo VaR luôn ghi cả ba.

```text
 frequency of daily PnL
        |            ****
        |          ********
        |        ************
        |      ****************
        |  ..********************
        |..  |                     *****....
        +----+-----------------+-------------> PnL
           -VaR(99%)           0
        <-1%->
        worst 1% of days: VaR says where it starts, not how bad it gets
```

VaR hữu ích như một con số so sánh được giữa các desk và để đặt, theo dõi ngân sách rủi ro. Nó không phải kịch bản xấu nhất; mục 7 bổ sung Expected Shortfall để nhìn vào bên trong cái đuôi.

---

## 4. VaR lịch sử

**VaR lịch sử** (historical VaR) lấy các return thật trong quá khứ (ví dụ 1,000 ngày gần nhất), áp chúng lên vị thế *hôm nay*, rồi đọc mức lỗ ở phân vị đã chọn. Không giả định phân phối nào: đuôi dày và độ lệch có trong lịch sử đều được giữ lại.

Code dưới tạo bốn năm return ngày có đuôi dày cho danh mục $10M (Student-t với 3 bậc tự do, chuẩn hoá về std ngày 1.2%) rồi so VaR lịch sử với VaR tham số. Expected Shortfall (ES) cũng được tính; mục 7 sẽ giải thích.

```python
import numpy as np
from scipy import stats

rng = np.random.default_rng(42)
value = 10_000_000                                   # $10M portfolio
daily_vol = 0.012
# 4 years of fat-tailed daily returns (Student-t, 3 dof, scaled to 1.2% std)
r = daily_vol * rng.standard_t(3, 1000) / np.sqrt(3)
pnl = value * r

for conf in [0.95, 0.99]:
    q = np.quantile(pnl, 1 - conf)                   # loss threshold (negative)
    hist_var = -q
    es = -pnl[pnl <= q].mean()                       # average loss beyond VaR
    z = stats.norm.ppf(conf)
    param_var = z * pnl.std()
    print(f"{conf:.0%}  historical VaR ${hist_var:9,.0f}  ES ${es:9,.0f}  "
          f"parametric VaR ${param_var:9,.0f}  (z = {z:.3f})")
print(f"worst day in sample: ${-pnl.min():,.0f}")
```

```text
95%  historical VaR $  182,778  ES $  288,051  parametric VaR $  192,148  (z = 1.645)
99%  historical VaR $  341,193  ES $  463,588  parametric VaR $  271,759  (z = 2.326)
worst day in sample: $633,344
```

Ở mức 95% hai phương pháp khá khớp. Ở mức 99%, VaR tham số dựa trên phân phối chuẩn thấp hơn khoảng 20%, vì phân phối thật (ở đây là mô phỏng đuôi dày) có nhiều ngày cực đoan hơn phân phối chuẩn. Và ngày tệ nhất trong mẫu gần gấp đôi VaR 99%.

Điểm yếu của VaR lịch sử:

- Nó chỉ biết cửa sổ của nó: bốn năm yên ả không có cú sập nào, nên VaR thấp đúng ngay trước một cú sập.
- Với 1,000 ngày, phân vị 99% chỉ dựa trên khoảng 10 quan sát; nó nhảy khi một ngày xấu cũ rơi khỏi cửa sổ.
- Mỗi sản phẩm đều cần có lịch sử; sản phẩm mới niêm yết thì không có.

---

## 5. VaR tham số (variance–covariance)

**VaR tham số** (parametric VaR) giả định return phân phối chuẩn với ma trận hiệp phương sai đã biết. Khi đó:

`VaR = z × σ_portfolio`, với `σ_portfolio = sqrt(xᵀ Σ x)`

trong đó `x` là vector vị thế tính bằng đô, `Σ` là hiệp phương sai của return ngày, và `z` là phân vị chuẩn: **1.645** ở 95%, **2.326** ở 99%.

Một vị thế, tính tay: $5M với vol ngày 2% ở 95%: VaR = 1.645 × 0.02 × 5,000,000 = **$164,500**.

Hai vị thế: $6M ở tài sản A (vol ngày 1.5%) và $4M ở tài sản B (2.5%), tương quan 0.3.

`σ² = 6² × 0.015² + 4² × 0.025² + 2 × 6 × 4 × 0.3 × 0.015 × 0.025` (đơn vị $M²) = 0.0081 + 0.0100 + 0.0054 = 0.0235, nên σ = $0.1533M.

```python
import numpy as np
from scipy import stats

pos = np.array([6_000_000, 4_000_000])          # $ in asset A and asset B
vol = np.array([0.015, 0.025])                  # daily volatilities
corr = np.array([[1.0, 0.3],
                 [0.3, 1.0]])
cov = np.outer(vol, vol) * corr                  # covariance of daily returns

sigma_p = np.sqrt(pos @ cov @ pos)              # $ std of daily portfolio PnL
z = stats.norm.ppf(0.99)
print(f"portfolio daily std   ${sigma_p:,.0f}")
print(f"99% 1-day VaR         ${z * sigma_p:,.0f}")
print(f"sum of single VaRs    ${z * (pos * vol).sum():,.0f}  (no diversification)")
print(f"99% 10-day VaR (sqrt) ${z * sigma_p * np.sqrt(10):,.0f}")

# Monte Carlo: normal vs fat-tailed (multivariate t, 4 dof) with the same covariance
rng = np.random.default_rng(42)
n = 200_000
L = np.linalg.cholesky(cov)
z_norm = rng.standard_normal((n, 2)) @ L.T
w = np.sqrt(rng.chisquare(4, n) / 4)[:, None]    # common scale -> joint fat tails
z_t = (rng.standard_normal((n, 2)) @ L.T) / w * np.sqrt(2 / 4)   # t(4) var = 2
for name, sims in [("MC normal", z_norm), ("MC t(4)", z_t)]:
    pnl = sims @ pos
    var = -np.quantile(pnl, 0.01)
    es = -pnl[pnl <= -var].mean()
    print(f"{name:9s}  99% VaR ${var:,.0f}  ES ${es:,.0f}")
```

```text
portfolio daily std   $153,297
99% 1-day VaR         $356,622
sum of single VaRs    $442,006  (no diversification)
99% 10-day VaR (sqrt) $1,127,739
MC normal  99% VaR $355,035  ES $406,751
MC t(4)    99% VaR $404,617  ES $561,966
```

Ở khối đầu, đa dạng hoá (tương quan 0.3) giảm VaR từ $442k (tổng của hai vị thế) xuống $357k. **Quy tắc căn bậc hai của thời gian** đổi VaR 1 ngày sang 10 ngày bằng cách nhân sqrt(10) ≈ 3.16, với giả định return độc lập và vị thế không đổi: chỉ là xấp xỉ.

VaR tham số nhanh (một phép nhân ma trận) và tách gọn thành phần đóng góp của từng vị thế, nhưng nó giả định phân phối chuẩn và xử lý option kém, vì PnL của option không tuyến tính.

---

## 6. VaR Monte Carlo

**VaR Monte Carlo** mô phỏng rất nhiều kịch bản có thể xảy ra ngày mai từ một mô hình, định giá lại danh mục trong từng kịch bản, rồi đọc phân vị của PnL mô phỏng. Đây là phương pháp linh hoạt nhất: phân phối nào cũng được, cấu trúc tương quan nào cũng được, và định giá lại đầy đủ các sản phẩm phi tuyến như option.

Khối thứ hai trong code ở trên là VaR Monte Carlo cho cùng danh mục hai tài sản:

- Với kịch bản **phân phối chuẩn** (tạo tương quan bằng nhân tử Cholesky `L` của ma trận hiệp phương sai, sao cho `L @ Lᵀ = Σ`), nó cho lại đáp án tham số: $355k so với $357k.
- Với **Student-t nhiều chiều** 4 bậc tự do và *cùng* ma trận hiệp phương sai, VaR 99% tăng lên $405k và ES lên $562k. Chia cả hai tài sản cho cùng một hệ số ngẫu nhiên `w` khiến chúng sập cùng lúc, gần với cách thị trường thật vận hành hơn.

Cạm bẫy của nó: chỉ tốt bằng mô hình (rác vào thì ra rác rất chính xác); cần nhiều đường mô phỏng để đuôi ổn định (đuôi 1% của 200,000 đường có 2,000 điểm, của 1,000 đường chỉ có 10); và định giá lại đầy đủ một sổ option lớn rất tốn kém, một bài toán kinh điển cho tính toán phân tán (chủ đề 36).

| Phương pháp | Giả định | Tốc độ | Đuôi dày | Option |
|---|---|---|---|---|
| Lịch sử | Cửa sổ quá khứ lặp lại | Nhanh | Có, nếu nằm trong cửa sổ | Có, khi định giá lại |
| Tham số | Return chuẩn, vị thế tuyến tính | Nhanh nhất | Không | Kém |
| Monte Carlo | Mô hình mô phỏng của bạn | Chậm nhất | Nếu mô hình có | Có |

---

## 7. Expected Shortfall (CVaR)

**Expected Shortfall (ES)**, còn gọi là **CVaR** (conditional VaR), là **mức lỗ trung bình của những ngày tệ hơn VaR**:

`ES_99% = mean(loss | loss ≥ VaR_99%)`

Trong ví dụ lịch sử, VaR 99% là $341k nhưng ES là $464k: một khi đã rơi vào 1% xấu nhất, mức lỗ trung bình lớn hơn ngưỡng tới một phần ba.

Vì sao risk manager và cơ quan quản lý thích ES:

- Nó nhìn **vào bên trong đuôi**, nên một chiến lược bán bảo hiểm sập thị trường không thể giấu cú lỗ hiếm mà khổng lồ sau một VaR nhỏ.
- Nó có tính **dưới cộng** (subadditive): ES của hai sổ gộp lại không bao giờ lớn hơn tổng ES của từng sổ. VaR có thể vi phạm điều này, nên gộp hai sổ lại có thể *làm tăng* VaR, tức là phạt việc đa dạng hoá.

Phản ví dụ kinh điển (bài 7 tính chi tiết): hai trái phiếu độc lập, mỗi cái có 4% khả năng mất $100. Mỗi cái có VaR 95% bằng $0, vì xác suất lỗ dưới 5%. Gộp lại, xác suất có ít nhất một vụ vỡ nợ là 7.84%, nên VaR 95% của danh mục là $100 > $0 + $0.

Khung rủi ro thị trường của Uỷ ban Basel cho ngân hàng (Fundamental Review of the Trading Book, FRTB) đã chuyển từ VaR 99% sang **Expected Shortfall 97.5%** cho cách tiếp cận mô hình nội bộ, một phần vì những lý do này. Nếu bạn làm về vốn theo quy định, hãy kiểm tra quy định hiện hành tại nơi bạn làm việc.

> **Hiểu lầm thường gặp:** "VaR là mức lỗ tối đa." VaR là nơi cái đuôi xấu *bắt đầu*. Vào những ngày tệ nhất mức lỗ có thể lớn hơn vài lần, như ngày tệ nhất ở mục 4 ($633k so với VaR $341k) cho thấy.

---

## 8. Stress test và tương quan khi thị trường sập

VaR được dựng từ lịch sử "bình thường" và một ma trận hiệp phương sai. Cú sập phá vỡ cả hai: volatility tăng vọt và **tương quan tiến về 1**, nên sự đa dạng hoá mà VaR dựa vào biến mất đúng lúc bạn cần nó nhất.

Với danh mục chia đều `n` tài sản, mỗi tài sản có vol `σ` và tương quan từng cặp `ρ`, vol danh mục là `σ × sqrt(ρ + (1 − ρ) / n)`.

```python
import numpy as np

def port_vol(vol, rho, n):
    """Daily vol of an equal-weight portfolio of n assets with equal vol and correlation."""
    return vol * np.sqrt(rho + (1 - rho) / n)

n = 10
calm = port_vol(0.01, 0.2, n)
crisis = port_vol(0.03, 0.8, n)
print(f"calm   (vol 1%, corr 0.2): portfolio vol {calm:.3%}")
print(f"crisis (vol 3%, corr 0.8): portfolio vol {crisis:.3%}  -> x{crisis / calm:.1f}")

# Check by simulation: VaR estimated in calm times vs losses in a crisis
rng = np.random.default_rng(42)
def simulate(vol, rho, days):
    cov = vol ** 2 * (rho * np.ones((n, n)) + (1 - rho) * np.eye(n))
    return rng.multivariate_normal(np.zeros(n), cov, days).mean(axis=1)

calm_r = simulate(0.01, 0.2, 750)
crisis_r = simulate(0.03, 0.8, 20)
var99 = -np.quantile(calm_r, 0.01)
print(f"99% VaR from calm history: {var99:.2%} of portfolio")
print(f"crisis days worse than that VaR: {(crisis_r < -var99).sum()} of 20")
```

```text
calm   (vol 1%, corr 0.2): portfolio vol 0.529%
crisis (vol 3%, corr 0.8): portfolio vol 2.717%  -> x5.1
99% VaR from calm history: 1.13% of portfolio
crisis days worse than that VaR: 5 of 20
```

Volatility tăng gấp ba, nhưng rủi ro danh mục tăng **5.1 lần**, vì tương quan cũng tăng. Một VaR "100 ngày mới có 1 lần" bị vượt ở 5 trong 20 ngày khủng hoảng.

Vì vậy VaR luôn đi cùng **stress test**: các kịch bản "PnL sẽ thế nào nếu…" áp lên vị thế hôm nay:

| Loại kịch bản | Ví dụ |
|---|---|
| Phát lại lịch sử | Chạy lại một ngày hoặc tuần sập trong quá khứ trên sổ hôm nay |
| Cú sốc giả định | BTC −25%, ETH −35%, altcoin −50%, funding tăng vọt, trong một giờ |
| Sốc theo yếu tố | Cổ phiếu −10% với mọi tương quan từng cặp đặt bằng 0.9 |
| Sốc thanh khoản | Spread ×5 và một nửa độ sâu sổ lệnh biến mất trong lúc bạn thoát vị thế |
| Vận hành | Sàn chính không truy cập được trong 30 phút khi đang có vị thế mở |

Kết quả stress test không đi kèm xác suất. Nó trả lời "ta có sống sót qua chuyện này không?", và phản ứng là một giới hạn: "không kịch bản nào được lỗ quá 15% equity".

---

## 9. Xác định kích thước vị thế: fixed fractional và volatility targeting

Tín hiệu tốt mà kích thước vị thế tệ thì vẫn cháy tài khoản. Hai phương pháp đơn giản, được dùng rộng rãi:

### Fixed fractional (rủi ro mỗi lệnh)

Mỗi lệnh chỉ rủi ro một tỉ lệ cố định của equity, đo từ giá vào tới mức stop-loss:

`shares = (equity × risk_fraction) / (entry − stop)`

Equity $100k, rủi ro 1% mỗi lệnh = $1,000. Giá vào $50, stop $47.50 (thấp hơn 5%): rủi ro mỗi cổ phiếu $2.50 → **400 cổ phiếu**, vị thế $20,000. Nếu stop được khớp gọn, bạn mất $1,000. Để ý chữ "gọn": gap giá có thể làm khoản lỗ lớn hơn (mục 11).

### Volatility targeting

Điều chỉnh vị thế để chiến lược chạy ở một mức volatility mục tiêu cố định:

`weight_t = target_vol / estimated_vol_(t−1)`

Tài sản vol 40% với mục tiêu 10% có trọng số 0.25. Ước lượng chỉ được dùng **dữ liệu quá khứ** (`shift(1)` ở dưới) và trọng số bị chặn trên để giới hạn đòn bẩy.

```python
import numpy as np
import pandas as pd

rng = np.random.default_rng(42)
# Asset whose daily vol switches between calm (1%) and stormy (3%) regimes
vol = np.repeat([0.01, 0.03, 0.01, 0.03], 250)
r = pd.Series(rng.normal(0.0003, vol))

target = 0.10                                         # 10% annual vol target
est = r.ewm(span=20).std().shift(1) * np.sqrt(252)    # yesterday's estimate only
weight = (target / est).clip(upper=2.0)               # cap leverage at 2x
scaled = weight * r

regime = pd.Series(np.repeat(["calm", "storm", "calm", "storm"], 250))
out = pd.DataFrame({"unscaled": r, "vol_targeted": scaled, "regime": regime}).iloc[40:]
print((out.groupby("regime")[["unscaled", "vol_targeted"]].std() * np.sqrt(252)).round(3))
print(f"average weight: calm {weight[regime == 'calm'].mean():.2f}, "
      f"storm {weight[regime == 'storm'].mean():.2f}")
```

```text
        unscaled  vol_targeted
regime                        
calm       0.159         0.103
storm      0.472         0.111
average weight: calm 0.66, storm 0.23
```

Không điều chỉnh, volatility thực tế dao động từ 16% tới 47%. Có volatility targeting, nó ở quanh 10–11% trong cả hai chế độ: trọng số trung bình tự động giảm từ 0.66 lúc êm xuống 0.23 lúc bão. EWMA cần vài tuần để thích nghi sau mỗi lần đổi chế độ, nên rủi ro vọt lên trong chốc lát; độ trễ đó là cái giá của việc chỉ dùng dữ liệu quá khứ.

---

## 10. Tiêu chuẩn Kelly

Fixed fractional và volatility targeting cho biết *cách* điều chỉnh, không cho biết *bao lớn* là tối ưu. **Tiêu chuẩn Kelly** (Kelly criterion) trả lời: đặt cược bao nhiêu phần tài sản để **tối đa hoá tăng trưởng dài hạn** của tài sản (kỳ vọng của log tài sản).

### Chứng minh cho một ván cược đơn giản

Bạn thắng `b` trên mỗi $1 đặt cược với xác suất `p`, và mất $1 đó với xác suất `q = 1 − p`. Đặt cược tỉ lệ `f` của tài sản, mỗi ván nhân tài sản với `(1 + b·f)` hoặc `(1 − f)`. Tăng trưởng log kỳ vọng mỗi ván là:

`g(f) = p × ln(1 + b·f) + q × ln(1 − f)`

Cho đạo hàm bằng không:

`p·b / (1 + b·f) − q / (1 − f) = 0`  →  `p·b·(1 − f) = q·(1 + b·f)`  →  **`f* = p − q / b`**

Ví dụ: một đồng xu thắng 60% số lần với tỉ lệ ăn 1:1 (`b = 1`): f* = 0.6 − 0.4 = **0.20**, mỗi lần cược 20% tài sản.

```python
import numpy as np

p, b = 0.6, 1.0                       # win probability, net odds (win b per 1 risked)
q = 1 - p
f_star = p - q / b                    # Kelly fraction
print(f"Kelly fraction f* = {f_star:.2f}")

def growth(f):
    """Expected log growth per bet when betting fraction f of wealth."""
    return p * np.log(1 + b * f) + q * np.log(1 - f)

for f in [0.05, 0.10, 0.20, 0.30, 0.40]:
    print(f"f = {f:.2f}: growth per bet {growth(f):+.4f}  "
          f"({growth(f) / growth(f_star):5.0%} of Kelly)")

# Simulate 1,000 gamblers making 500 bets each
rng = np.random.default_rng(42)
wins = rng.random((1000, 500)) < p
for f in [0.10, 0.20, 0.40]:
    mult = np.where(wins, 1 + b * f, 1 - f)
    wealth = mult.cumprod(axis=1)
    final = wealth[:, -1]
    hit_half = (wealth.min(axis=1) <= 0.5).mean()
    print(f"f = {f:.2f}: median final x{np.median(final):10,.1f}   "
          f"paths that fell to half: {hit_half:5.1%}")
```

```text
Kelly fraction f* = 0.20
f = 0.05: growth per bet +0.0088  (  43% of Kelly)
f = 0.10: growth per bet +0.0150  (  75% of Kelly)
f = 0.20: growth per bet +0.0201  ( 100% of Kelly)
f = 0.30: growth per bet +0.0147  (  73% of Kelly)
f = 0.40: growth per bet -0.0024  ( -12% of Kelly)
f = 0.10: median final x   2,256.6   paths that fell to half: 11.2%
f = 0.20: median final x  35,355.9   paths that fell to half: 46.7%
f = 0.40: median final x       0.7   paths that fell to half: 93.6%
```

Hai bài học:

1. **Cược quá tay tệ hơn cược quá ít.** Ở mức gấp đôi Kelly (0.40) tăng trưởng *âm*: người chơi trung vị thua tiền dù ván cược có lợi thế dương.
2. **Half-Kelly giữ được 75% tăng trưởng** (0.0150 so với 0.0201) trong khi tỉ lệ đường từng bị mất một nửa giảm từ 47% xuống 11%.

### Phiên bản liên tục cho một chiến lược

Với chiến lược có lợi nhuận vượt trội năm `μ` và volatility `σ` (return gần chuẩn), đòn bẩy Kelly là `f* = μ / σ²`, và tốc độ tăng trưởng ở đòn bẩy `f` xấp xỉ `f·μ − f²σ²/2`. Với μ = 8% và σ = 20%: f* = 0.08 / 0.04 = **2.0** (đòn bẩy 2×), tăng trưởng 0.16 − 0.08 = 8% một năm; ở half-Kelly (1×): 0.08 − 0.02 = 6%, lại là 75%.

Thực tế `μ` được ước lượng với sai số lớn (chủ đề 26: Sharpe từ ba năm dữ liệu rất bất định), và ước lượng quá cao đẩy bạn vào vùng cược quá tay. Đó là lý do chính người làm nghề dùng **half-Kelly hoặc thấp hơn**, cộng thêm trần đòn bẩy cứng.

> **Góc phỏng vấn:** "Bạn được cược 100 lần vào một đồng xu ra mặt ngửa 60% số lần, tỉ lệ ăn 1:1. Mỗi lần cược bao nhiêu?" Chứng minh f* = p − q = 20%, giải thích tăng trưởng log, rồi nói bạn sẽ cược ít hơn (ví dụ 10%) vì sai số ước lượng và khả năng chịu drawdown.

---

## 11. Stop-loss và cái giá của nó

**Stop-loss** đóng vị thế khi khoản lỗ chạm một ngưỡng. Nghe như chỉ toàn bảo vệ. Mô phỏng dưới đây thử nó trên các lệnh **không có lợi thế** (return ngày không xu hướng, đuôi dày, giữ 20 ngày), có và không có stop −5% thoát lệnh ở giá đóng cửa của ngày vượt ngưỡng:

```python
import numpy as np

rng = np.random.default_rng(42)
n_trades, hold = 100_000, 20
# Driftless daily returns with fat tails (2% daily vol): no edge either way
r = 0.02 * rng.standard_t(4, (n_trades, hold)) / np.sqrt(2)
path = np.cumprod(1 + r, axis=1) - 1                  # trade return after each day

no_stop = path[:, -1]
stop = -0.05
hit = path <= stop
first = np.where(hit.any(axis=1), hit.argmax(axis=1), hold - 1)
with_stop = path[np.arange(n_trades), first]          # exit at that day's close
cost = 0.001 * hit.any(axis=1)                        # 10 bps extra to exit on a stop

for name, x in [("no stop", no_stop), ("stop -5%", with_stop),
                ("stop -5% + cost", with_stop - cost)]:
    print(f"{name:16s} mean {x.mean():+.4f}  std {x.std():.4f}  "
          f"1% worst {np.quantile(x, 0.01):+.3f}  worst {x.min():+.3f}")
print(f"stopped out: {hit.any(axis=1).mean():.1%} of trades")
```

```text
no stop          mean +0.0002  std 0.0893  1% worst -0.200  worst -0.845
stop -5%         mean +0.0001  std 0.0786  1% worst -0.115  worst -0.844
stop -5% + cost  mean -0.0004  std 0.0790  1% worst -0.116  worst -0.845
stopped out: 46.5% of trades
```

Điều này cho thấy:

- **Stop không tạo ra lợi thế.** Trên chuỗi không xu hướng, trung bình vẫn quanh 0; sau chi phí thoát lệnh thêm thì hơi âm.
- **Nó thay đổi hình dạng phân phối**: lệnh tệ nhất ở mức 1% cải thiện từ −20% lên −11.5%, và độ lệch chuẩn giảm.
- **Nó không phải bảo đảm**: lỗ vượt xa −5% vẫn xảy ra vì giá **gap** xuyên qua mức stop giữa hai lần kiểm tra (lệnh tệ nhất là −84% dù có hay không có stop, do một ngày cực đoan duy nhất). Gap cuối tuần, sàn sập và sổ lệnh mỏng làm điều này ngoài đời thật.
- **Nó giao dịch nhiều**: 46.5% số lệnh bị stop, trả phí và thường thoát ngay trước khi giá hồi lại.

Trên chuỗi mean-reverting, stop thường gây hại (bạn bán ở đáy của một nhịp sắp hồi); trên chuỗi có xu hướng nó có thể giúp ích. Hãy quyết định bằng backtest có tính chi phí và gap. Các kiểm soát ở cấp danh mục (volatility targeting, giới hạn lỗ trong ngày, kill switch) thường là chỗ đặt logic "dừng" tốt hơn.

---

## 12. Ghép lại, và những cạm bẫy

Báo cáo rủi ro hằng ngày cho một sổ đa chiến lược nhỏ thường gồm:

```text
 RISK REPORT  2026-12-04  (equity $10.0M)
 exposure   gross $21.4M (2.14x)   net $3.1M (0.31x)   crypto 18% of gross
 VaR 99% 1d historical $356k   parametric $331k   ES 97.5% $498k
 stress     BTC -25% in 1h: -$1.42M   equities -10% corr 0.9: -$0.88M
 limits     2 soft breaches (ETH basis gross, alt book concentration)
 sizing     vol target 10%; current realised 30d vol 12.4% -> scale 0.81
```

(Báo cáo trên là bố cục minh hoạ, không phải output của đoạn code nào ở trên.)

Những cạm bẫy cần tránh:

- **Coi VaR là trần**: luôn đặt ES và lỗ stress cạnh nó.
- **VaR từ cửa sổ yên ả**: lịch sử êm đềm cho VaR thấp ngay trước cơn bão; hãy thêm các giai đoạn căng thẳng.
- **Tương quan tĩnh**: đa dạng hoá đo lúc thị trường êm sẽ biến mất khi sập.
- **Bỏ qua thanh khoản**: VaR giả định bạn thoát được ở giá hôm nay; vị thế bằng 30% ADV thì không.
- **Sai dấu** ở phân vị VaR (bài 5) và quy ước dấu lỗ/PnL lẫn lộn giữa các hệ thống.
- **Full Kelly trên lợi thế ước lượng**, và **stop không tính chi phí hay gap** trong backtest.

---

## 13. Bài tập thực hành

### Bài 1 — Đòn bẩy gộp và ròng

Equity $2M. Vị thế: long $3M notional futures chỉ số cổ phiếu, short $1M futures chỉ số công nghệ, long $0.5M BTC. Tính đòn bẩy gộp và ròng.

**Đáp án:** Gross = 3 + 1 + 0.5 = $4.5M → **2.25×**. Net = 3 − 1 + 0.5 = $2.5M → **1.25×**. Notional futures được tính đủ dù tiền ký quỹ nộp vào nhỏ.

### Bài 2 — VaR tham số tính tay

Một vị thế $5M có vol ngày 2%. Tính VaR 95% 1 ngày và đổi sang 10 ngày.

**Đáp án:** 1.645 × 0.02 × 5,000,000 = **$164,500**. 10 ngày ≈ 164,500 × sqrt(10) ≈ **$520,195**, với giả định các ngày độc lập và vị thế không đổi.

### Bài 3 — VaR lịch sử và ES từ mẫu nhỏ

Hai mươi PnL ngày (đơn vị $k): 12, −5, 8, −50, 3, 15, −20, 7, −38, 4, 9, −12, 6, −3, 20, −15, 2, 11, −8, 5. Dùng quy ước "VaR 90% = khoản lỗ tệ thứ hai" (`np.quantile(pnl, 0.10, method="lower")`) và "ES = trung bình hai ngày tệ nhất", tính cả hai.

**Đáp án:** Các giá trị tệ nhất sau khi sắp xếp: −50, −38, −20, −15. VaR 90% = **$38k**; ES = (50 + 38) / 2 = **$44k**. Lệnh quantile trả về −38, khớp quy ước. Với chỉ 20 điểm, thêm một ngày xấu là cả hai con số thay đổi nhiều.

### Bài 4 — Tỉ lệ Kelly

Tính Kelly cho: (a) p = 0.55, b = 1; (b) p = 0.40, b = 2; (c) một chiến lược có μ = 5% và σ = 25% một năm.

**Đáp án:** (a) 0.55 − 0.45 = **0.10**. (b) 0.40 − 0.60 / 2 = **0.10**: tỉ lệ thắng 40% vẫn ổn khi thắng được gấp đôi. (c) 0.05 / 0.0625 = **0.8**, tức 80% equity, không dùng đòn bẩy; half-Kelly là 40%.

### Bài 5 — Tìm bug

```python
var_99 = np.quantile(pnl, 0.99)
```

Trên chuỗi PnL ở mục 4, dòng này in ra khoảng $306,959, trông rất hợp lý. Sai ở đâu?

**Đáp án:** Nó lấy phân vị 99% của PnL, tức 1% ngày **tốt nhất** (một khoản lãi), chứ không phải tệ nhất. Đúng phải là: `var_99 = -np.quantile(pnl, 0.01)`, cho **$341,193**. Con số lỗi tình cờ có độ lớn tương tự nên không ai để ý; với return bị lệch nó có thể sai rất xa. Một unit test với phân phối đã biết (ví dụ phân phối chuẩn, nơi VaR 99% = 2.326σ) sẽ bắt được lỗi này.

### Bài 6 — Fixed fractional sizing

Equity $250k, rủi ro 0.5% mỗi lệnh, giá vào $80, stop $76. Mua bao nhiêu cổ phiếu, notional bao nhiêu?

**Đáp án:** Ngân sách rủi ro = 250,000 × 0.005 = $1,250. Rủi ro mỗi cổ phiếu = $4. Số cổ phiếu = 1,250 / 4 = 312.5 → **312 cổ phiếu** (làm tròn xuống), notional 312 × 80 = **$24,960**.

### Bài 7 — Phỏng vấn: VaR không có tính dưới cộng

Hai trái phiếu độc lập, mỗi cái mất $100 với xác suất 4% (còn lại là 0). Tính VaR 95% của từng trái phiếu và của cặp. Điều này cho thấy gì?

**Đáp án:** Mỗi trái phiếu: P(lỗ) = 4% < 5%, nên VaR 95% = **$0**. Cặp: P(ít nhất một vụ vỡ nợ) = 1 − 0.96² = **7.84%** > 5%, nên VaR 95% là **$100**. VaR(A + B) = 100 > VaR(A) + VaR(B) = 0: VaR không có tính dưới cộng, nên nó có thể phạt việc đa dạng hoá. Expected Shortfall không mắc lỗi này, một lý do cơ quan quản lý chuyển sang dùng nó.

---

## 14. Tóm tắt

- **Giới hạn** về vị thế, gross/net exposure, đòn bẩy, size lệnh và lỗ trong ngày là tuyến phòng thủ đầu tiên, áp dụng trước và sau giao dịch.
- **VaR** = mức lỗ không bị vượt với độ tin cậy X% trong khoảng H; luôn ghi rõ độ tin cậy, khoảng thời gian và phương pháp.
- VaR **lịch sử** giữ đuôi thật nhưng chỉ biết cửa sổ của nó; **tham số** nhanh nhưng giả định phân phối chuẩn; **Monte Carlo** linh hoạt và chỉ tốt bằng mô hình.
- **Expected Shortfall** lấy trung bình phần đuôi sau VaR và có tính dưới cộng; FRTB của Basel dùng ES ở 97.5%.
- Khi sập, **vol và tương quan cùng tăng**; luôn kèm VaR với **stress test**.
- **Fixed fractional** chặn mức lỗ mỗi lệnh; **volatility targeting** giữ rủi ro ổn định qua các chế độ.
- **Kelly** `f* = p − q/b` (hoặc `μ/σ²`) tối đa hoá tăng trưởng dài hạn; cược quá tay tệ hơn cược quá ít; **half-Kelly** giữ 75% tăng trưởng với drawdown nhỏ hơn nhiều.
- **Stop-loss** thay đổi hình dạng kết quả nhưng không tạo lợi thế, tốn phí giao dịch và có thể bị gap xuyên qua.

### Thuật ngữ chính

| Thuật ngữ | Nghĩa đơn giản |
|---|---|
| Gross / net exposure | Tổng trị tuyệt đối / tổng có dấu của giá trị các vị thế |
| Đòn bẩy (leverage) | Exposure chia cho equity |
| Value at Risk (VaR) | Ngưỡng lỗ không bị vượt với độ tin cậy cho trước trong một khoảng thời gian |
| VaR lịch sử | VaR đọc từ return quá khứ áp lên vị thế hôm nay |
| VaR tham số | VaR từ mô hình chuẩn: z × std danh mục |
| VaR Monte Carlo | VaR từ các kịch bản mô phỏng |
| Expected Shortfall (CVaR) | Lỗ trung bình của những ngày tệ hơn VaR |
| Tính dưới cộng (subadditivity) | Rủi ro của sổ gộp ≤ tổng rủi ro các phần |
| Stress test | PnL dưới một kịch bản cực đoan được chọn |
| Volatility targeting | Điều chỉnh vị thế để giữ mức rủi ro cố định |
| Tiêu chuẩn Kelly | Tỉ lệ cược tối đa hoá tăng trưởng dài hạn |
| Half-Kelly | Cược một nửa tỉ lệ Kelly để đường đi êm hơn |
| Rủi ro gap | Giá nhảy qua mức stop mà không có giao dịch ở giữa |

### Đọc thêm

- Philippe Jorion, *Value at Risk: The New Benchmark for Managing Financial Risk*.
- Edward O. Thorp, "The Kelly Criterion in Blackjack, Sports Betting, and the Stock Market".
- Ernest Chan, *Quantitative Trading* — chương về quản lý vốn và rủi ro (công thức Kelly).

Tiếp theo: **chủ đề 28 — Momentum và mean reversion**, hai họ chiến lược giao dịch cơ bản mà các công cụ rủi ro này sẽ xác định kích thước.
