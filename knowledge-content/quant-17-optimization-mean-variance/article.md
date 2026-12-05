# Tối ưu hoá & danh mục Mean-Variance

## 1. Vì sao quant developer cần nắm chủ đề này

Sáng thứ Hai. Một portfolio manager (PM) đang chạy ba "sleeve" (mảng vốn): một chiến lược cổ phiếu, một chiến lược trái phiếu và một chiến lược vàng. Chị nhờ bạn "nối optimiser vào" để mỗi thứ Sáu hệ thống tự đề xuất tỷ trọng mới. Bạn chép công thức trong sách, đưa vào một năm lợi suất theo ngày, và lần chạy đầu tiên đề xuất **+300% trái phiếu và −210% cổ phiếu**. Tuần sau chạy lại, dấu đảo ngược hoàn toàn.

Code không "sai". Công thức được áp dụng đúng. Vấn đề là **tối ưu danh mục khuếch đại nhiễu trong dữ liệu đầu vào**, và quant developer chính là người phải hiểu điều đó, giải thích được, và xây một optimiser cư xử tử tế.

Bài này đi từ từ vựng của tối ưu hoá đến mô hình **mean-variance của Markowitz** (hai tài sản tính tay, rồi NumPy), **efficient frontier** (biên hiệu quả), danh mục **minimum-variance** và **maximum-Sharpe**, ràng buộc thực tế với `scipy.optimize`, và cuối cùng là vì sao optimiser "ngây thơ" lại bất ổn, cùng cách **shrinkage** và **risk parity** giúp đỡ. Bài dựa trên topic 15 (phương sai danh mục `wᵀΣw`). Mọi con số dưới đây là giả định minh hoạ, không phải dự báo cho tài sản thật nào. Đây là bài tập kỹ thuật và thống kê, không phải lời khuyên đầu tư.

---

## 2. Tối ưu hoá trong mười phút: hàm mục tiêu, biến, ràng buộc

Mọi bài toán tối ưu đều có ba phần.

| Phần | Nghĩa đơn giản | Ví dụ danh mục |
|---|---|---|
| **Decision variables** (biến quyết định) | Những núm vặn bạn được phép xoay | Tỷ trọng `w = (w1, w2, w3)` |
| **Objective function** (hàm mục tiêu) | Con số duy nhất cần làm nhỏ nhất hoặc lớn nhất | Phương sai danh mục, hoặc Sharpe ratio |
| **Constraints** (ràng buộc) | Luật mà mọi lời giải phải tuân theo | `w1 + w2 + w3 = 1`, `w_i ≥ 0`, `w_i ≤ 0.5` |

Một điểm thoả mọi ràng buộc gọi là **feasible** (khả thi). Điểm khả thi tốt nhất là **optimum** (tối ưu). Ràng buộc có hai loại:

- **Ràng buộc đẳng thức**: `sum(w) = 1` ("đầu tư hết vốn", fully invested).
- **Ràng buộc bất đẳng thức**: `w_i ≥ 0` ("không bán khống"), `sum(|w_i|) ≤ 1.5` ("gross leverage tối đa 150%").

Giới hạn trên/dưới đơn giản cho từng biến gọi là **bounds**; hầu hết solver xử lý riêng chúng vì rất rẻ để áp đặt.

> **Common misconception:** "Tối đa hoá lợi nhuận" tự nó không phải hàm mục tiêu hợp lý. Không có thành phần rủi ro thì đáp án luôn là "dồn hết vào tài sản có kỳ vọng lợi suất cao nhất", hoặc nếu được dùng đòn bẩy thì "vay vô hạn". Hàm mục tiêu phải cân đối lợi suất với rủi ro.

---

## 3. Bài toán lồi và trực giác về gradient

### Tính lồi

Một hàm là **convex** (lồi) nếu đoạn thẳng nối hai điểm bất kỳ trên đồ thị không bao giờ nằm dưới đồ thị — hình cái bát. Bài toán là **convex optimisation** khi bạn cực tiểu một hàm lồi trên một tập khả thi lồi (đẳng thức tuyến tính, bất đẳng thức tuyến tính, bounds đều lồi).

Vì sao quan trọng: **với bài toán lồi, mọi cực tiểu cục bộ đều là cực tiểu toàn cục.** Solver tìm thấy một "thung lũng" là đã tìm thấy *đúng* thung lũng. Phương sai danh mục `wᵀΣw` là hàm lồi khi `Σ` positive semi-definite (topic 15), còn "tỷ trọng cộng lại bằng 1" và long-only là ràng buộc tuyến tính. Vì vậy bài toán minimum-variance là bài toán lồi và solver giải rất ổn định.

Tối đa hoá Sharpe ratio thì *không* lồi trực tiếp (nó là một tỷ số), nhưng có thể viết lại thành bài toán lồi, và trên thực tế solver tổng quát xử lý tốt các bài nhỏ.

### Gradient descent tính tay

**Gradient** là vector các đạo hàm riêng: nó chỉ hướng lên dốc. Muốn cực tiểu thì bước xuống dốc:

```text
w_new = w_old − learning_rate × gradient(w_old)
```

Lấy `f(w) = (w − 3)²`, đạo hàm `2(w − 3)`, bắt đầu ở `w = 0`, learning rate `0.25`. Bước 1: gradient `2(0 − 3) = −6`, nên `w = 0 − 0.25 × (−6) = 1.5`. Bước 2: gradient `−3`, nên `w = 2.25`. Mỗi bước rút ngắn một nửa khoảng cách tới cực tiểu ở `w = 3`.

```python
# Gradient descent on f(w) = (w - 3)**2
def grad(w):
    return 2 * (w - 3)

w, lr = 0.0, 0.25
for step in range(1, 6):
    w = w - lr * grad(w)
    print(f"step {step}: w = {w:.4f}  f(w) = {(w - 3) ** 2:.4f}")
```

```text
step 1: w = 1.5000  f(w) = 2.2500
step 2: w = 2.2500  f(w) = 0.5625
step 3: w = 2.6250  f(w) = 0.1406
step 4: w = 2.8125  f(w) = 0.0352
step 5: w = 2.9062  f(w) = 0.0088
```

Solver thực tế như SLSQP (Sequential Least Squares Programming) dùng gradient cộng thông tin độ cong và xử lý được ràng buộc, nhưng ý tưởng giống hệt: đi theo độ dốc tới khi mặt phẳng, trong khi vẫn giữ khả thi.

> **Try it yourself:** đặt `lr = 1.0` rồi chạy lại. Giá trị nhảy qua lại giữa 0 và 6 mãi mãi. Đặt `lr = 1.1` thì nó phân kỳ. Kích thước bước rất quan trọng, vì thế solver production tự chọn giúp bạn.

---

## 4. Lợi suất và rủi ro danh mục dạng ma trận

Ôn nhanh từ topic 15. Với tỷ trọng `w`, lợi suất kỳ vọng `μ` và ma trận hiệp phương sai (covariance matrix) `Σ`:

```text
lợi suất kỳ vọng danh mục   μ_p  = wᵀμ   = Σ_i w_i μ_i
phương sai danh mục          σ²_p = wᵀΣw  = Σ_i Σ_j w_i w_j Σ_ij
độ biến động (volatility)    σ_p  = sqrt(wᵀΣw)
```

Với hai tài sản, phương sai khai triển thành:

```text
σ²_p = w1² σ1² + w2² σ2² + 2 w1 w2 ρ σ1 σ2
```

Số hạng cuối là nơi **đa dạng hoá** (diversification) phát huy. Với tương quan `ρ = 1`, volatility chỉ là trung bình có trọng số `w1 σ1 + w2 σ2`. Với `ρ < 1` (và hai vị thế long) nó nhỏ hơn hẳn.

**Sharpe ratio** đo lợi suất trên mỗi đơn vị rủi ro:

```text
Sharpe = (μ_p − r_f) / σ_p
```

`r_f` là **risk-free rate** (lãi suất phi rủi ro, ví dụ lãi suất tín phiếu chính phủ ngắn hạn). Đơn vị rất quan trọng: nếu `μ` và `σ` tính theo năm thì Sharpe ratio là theo năm. Topic 26 bàn kỹ về annualisation (quy đổi theo năm).

---

## 5. Hai tài sản, tính bằng tay

Dùng một ví dụ xuyên suốt (số giả định):

| Tài sản | Lợi suất kỳ vọng μ | Volatility σ |
|---|---|---|
| A (chiến lược cổ phiếu) | 10% | 20% |
| B (chiến lược trái phiếu) | 4% | 10% |

Tương quan `ρ = 0.3`, nên hiệp phương sai `σ12 = 0.3 × 0.20 × 0.10 = 0.006`. Phương sai `σ1² = 0.04` và `σ2² = 0.01`.

### Danh mục 50/50

```text
return   = 0.5 × 0.10 + 0.5 × 0.04 = 0.07
variance = 0.25 × 0.04 + 0.25 × 0.01 + 2 × 0.5 × 0.5 × 0.006
         = 0.0100 + 0.0025 + 0.0030 = 0.0155
vol      = sqrt(0.0155) = 0.1245
```

Một nửa số tiền nằm trong tài sản vol 20%, vậy mà vol danh mục là 12.45%, không phải 15%. Khoảng chênh đó chính là đa dạng hoá.

### Tỷ trọng minimum-variance

Cho đạo hàm của `σ²_p` theo `w1` (với `w2 = 1 − w1`) bằng 0, ta được:

```text
w1* = (σ2² − σ12) / (σ1² + σ2² − 2 σ12)
    = (0.01 − 0.006) / (0.04 + 0.01 − 0.012)
    = 0.004 / 0.038 = 0.1053
```

Tức 10.5% vào A và 89.5% vào B. Volatility của nó là **9.79%** — *thấp hơn cả khi chỉ giữ B (10%)*, dù A biến động gấp đôi. Thêm một chút tài sản rủi ro nhưng tương quan không hoàn hảo lại làm giảm rủi ro.

### Tỷ trọng maximum-Sharpe (r_f = 2%)

Danh mục tangency (tiếp tuyến, mục 7) tỷ lệ với `Σ⁻¹(μ − r_f)`. Với hai tài sản bạn nghịch đảo được bằng tay:

```text
μ − r_f  = (0.08, 0.02)
det Σ    = 0.04 × 0.01 − 0.006² = 0.000364
Σ⁻¹      = (1 / 0.000364) × [[ 0.01, −0.006],
                             [−0.006,  0.04]]
Σ⁻¹(μ − r_f) ∝ (0.01×0.08 − 0.006×0.02,  −0.006×0.08 + 0.04×0.02)
             = (0.00068, 0.00032)
chuẩn hoá để tổng tỷ trọng bằng 1:  (0.68, 0.32)
```

Lợi suất `0.68 × 0.10 + 0.32 × 0.04 = 8.08%`, vol `14.88%`, Sharpe `(0.0808 − 0.02) / 0.1488 = 0.409`. Riêng A có Sharpe `0.08 / 0.20 = 0.40`, riêng B `0.02 / 0.10 = 0.20`; danh mục kết hợp thắng cả hai.

```python
import numpy as np

mu = np.array([0.10, 0.04])        # expected annual returns: A, B
vol = np.array([0.20, 0.10])       # annual volatilities
rho = 0.3
cov = np.array([[vol[0]**2, rho * vol[0] * vol[1]],
                [rho * vol[0] * vol[1], vol[1]**2]])

def stats(w):
    ret = w @ mu
    sd = np.sqrt(w @ cov @ w)
    return ret, sd

r, s = stats(np.array([0.5, 0.5]))
print(f"50/50:   return={r:.4f}  vol={s:.4f}")

# minimum-variance weight, closed form
s1, s2, s12 = cov[0, 0], cov[1, 1], cov[0, 1]
wa_min = (s2 - s12) / (s1 + s2 - 2 * s12)
r, s = stats(np.array([wa_min, 1 - wa_min]))
print(f"min-var: w_A={wa_min:.4f}  return={r:.4f}  vol={s:.4f}")

# tangency (max-Sharpe) portfolio with rf = 2%
rf = 0.02
raw = np.linalg.solve(cov, mu - rf)
w_tan = raw / raw.sum()
r, s = stats(w_tan)
print("tangency weights:", w_tan.round(4), f"return={r:.4f} vol={s:.4f} sharpe={(r - rf) / s:.4f}")
```

```text
50/50:   return=0.0700  vol=0.1245
min-var: w_A=0.1053  return=0.0463  vol=0.0979
tangency weights: [0.68 0.32] return=0.0808 vol=0.1488 sharpe=0.4087
```

Để ý `np.linalg.solve(cov, x)` thay vì `np.linalg.inv(cov) @ x`: giải hệ nhanh hơn và an toàn số học hơn so với tạo ma trận nghịch đảo.

---

## 6. Efficient frontier (biên hiệu quả)

Harry **Markowitz** (1952, "Portfolio Selection") đặt bài toán: trong mọi danh mục có cùng lợi suất kỳ vọng, chọn danh mục có phương sai thấp nhất. Viết hình thức, với lợi suất mục tiêu `m`:

```text
minimise    wᵀΣw
subject to  wᵀμ = m
            wᵀ1 = 1
```

Giải cho nhiều mục tiêu `m` rồi vẽ volatility (trục x) theo lợi suất (trục y). Đường cong thu được có dạng parabol nằm ngang; nửa trên của nó là **efficient frontier**.

```text
 lợi suất
   ^                         . hiệu quả: thêm lợi suất
   |                      .     cho mỗi đơn vị rủi ro thêm
   |                  .
   |              .
   |  min-var ->*              (điểm ngoài cùng bên trái)
   |              .
   |                  .      không hiệu quả: cùng vol, lợi suất THẤP hơn
   |                      .
   +-----------------------------------> volatility
```

Mọi danh mục nằm *dưới* điểm minimum-variance đều **không hiệu quả**: luôn có danh mục khác cùng volatility mà lợi suất cao hơn.

Khi được phép bán khống, bài toán có lời giải đóng (closed form) nhờ **nhân tử Lagrange**. Định nghĩa các số vô hướng:

```text
A = 1ᵀ Σ⁻¹ 1      B = 1ᵀ Σ⁻¹ μ      C = μᵀ Σ⁻¹ μ      D = A·C − B²
w(m) = Σ⁻¹ (λ·1 + γ·μ)   with  λ = (C − B·m)/D,  γ = (A·m − B)/D
```

Dưới đây là ví dụ ba tài sản (số giả định: một sleeve chỉ số cổ phiếu EQ, một sleeve trái phiếu BOND và GOLD). Các khối code sau trong bài tiếp tục dùng phần thiết lập này.

```python
import numpy as np

mu = np.array([0.08, 0.04, 0.05])          # assumed annual expected returns: EQ, BOND, GOLD
vol = np.array([0.16, 0.12, 0.15])         # assumed annual volatilities
corr = np.array([[1.0, -0.2, 0.1],
                 [-0.2, 1.0, 0.3],
                 [0.1, 0.3, 1.0]])
cov = np.outer(vol, vol) * corr
ones = np.ones(3)

inv = np.linalg.inv(cov)
A = ones @ inv @ ones
B = ones @ inv @ mu
C = mu @ inv @ mu
D = A * C - B**2

def frontier_weights(target):
    # minimise w'Sw  s.t.  w'mu = target, w'1 = 1  (shorting allowed)
    lam = (C - B * target) / D
    gam = (A * target - B) / D
    return inv @ (lam * ones + gam * mu)

for target in [0.04, 0.05, 0.06, 0.07, 0.08, 0.10]:
    w = frontier_weights(target)
    sd = np.sqrt(w @ cov @ w)
    print(f"target={target:.2f}  vol={sd:.4f}  w={np.round(w, 3)}")
```

```text
target=0.04  vol=0.1161  w=[-0.052  0.845  0.207]
target=0.05  vol=0.0875  w=[0.208 0.624 0.168]
target=0.06  vol=0.0879  w=[0.468 0.403 0.13 ]
target=0.07  vol=0.1170  w=[0.727 0.182 0.091]
target=0.08  vol=0.1598  w=[ 0.987 -0.039  0.052]
target=0.10  vol=0.2587  w=[ 1.506 -0.481 -0.025]
```

Đọc kỹ kết quả:

- Mục tiêu 4% là **không hiệu quả**: vol 11.6%, trong khi mục tiêu 6% chỉ có vol 8.8%.
- Để đạt 10% — cao hơn tài sản tốt nhất (8%) — optimiser **bán khống** trái phiếu và dùng 150% cổ phiếu. Frontier không ràng buộc sẵn sàng dùng đòn bẩy.

`np.cov`, `np.linalg.inv` và công thức này ổn cho việc học. Khi thêm ràng buộc thực tế thì không còn lời giải đóng và bạn phải dùng solver số (mục 8).

---

## 7. Danh mục minimum-variance và maximum-Sharpe

Hai điểm trên frontier quan trọng nhất.

### Global minimum-variance (GMV)

```text
w_mv = Σ⁻¹ 1 / (1ᵀ Σ⁻¹ 1)
```

Nó **không cần lợi suất kỳ vọng**, chỉ cần `Σ`. Đó là lợi thế thực tế rất lớn, như mục 9 sẽ cho thấy.

### Danh mục maximum-Sharpe (tangency)

Nếu bạn còn có thể cho vay hoặc đi vay ở mức `r_f`, mọi nhà đầu tư nên giữ danh mục có Sharpe cao nhất rồi phóng to hoặc thu nhỏ nó bằng tiền mặt. Đường thẳng xuất phát từ `r_f` vừa chạm frontier gọi là **capital market line**, và điểm chạm là **tangency portfolio**:

```text
w_tan = Σ⁻¹ (μ − r_f·1) / (1ᵀ Σ⁻¹ (μ − r_f·1))
```

```python
# continues from the section 6 setup (mu, cov, ones)
rf = 0.02

def report(label, w):
    ret, sd = w @ mu, np.sqrt(w @ cov @ w)
    print(f"{label:<10} w={np.round(w, 3)}  ret={ret:.4f}  vol={sd:.4f}  sharpe={(ret - rf) / sd:.3f}")

# minimum variance: w = inv(S) 1 / (1' inv(S) 1)
x = np.linalg.solve(cov, ones)
w_mv = x / x.sum()
report("min-var", w_mv)

# tangency: w proportional to inv(S) (mu - rf)
y = np.linalg.solve(cov, mu - rf)
w_tan = y / y.sum()
report("tangency", w_tan)
report("equal", ones / 3)
```

```text
min-var    w=[0.335 0.516 0.149]  ret=0.0549  vol=0.0834  sharpe=0.418
tangency   w=[0.51  0.367 0.123]  ret=0.0616  vol=0.0911  sharpe=0.457
equal      w=[0.333 0.333 0.333]  ret=0.0567  vol=0.0885  sharpe=0.415
```

Danh mục tangency thắng về Sharpe — **nếu đầu vào là đúng**. Để ý equal weight (1/N) đơn giản đã rất gần: 0.415 so với 0.457. Hãy nhớ khoảng cách này; mục 9 cho thấy nhiễu ước lượng dễ dàng lớn hơn nó.

> **Góc phỏng vấn:** "Vì sao danh mục min-variance không phụ thuộc lợi suất kỳ vọng, và điều đó có ích gì?" Vì hàm mục tiêu chỉ chứa `Σ`. Hiệp phương sai được ước lượng chính xác hơn nhiều so với trung bình, nên tỷ trọng GMV ổn định hơn hẳn ngoài mẫu (out of sample).

---

## 8. Ràng buộc thực tế với `scipy.optimize`

Một mandate thật sẽ nói: long-only, đầu tư hết vốn, không sleeve nào quá 50%, gross leverage tối đa 1.5×. Không lời giải đóng nào xử lý hết được, nên bạn gọi solver. `scipy.optimize.minimize` với `method="SLSQP"` hỗ trợ bounds, ràng buộc đẳng thức và bất đẳng thức.

```python
from scipy.optimize import minimize

def neg_sharpe(w):
    return -(w @ mu - rf) / np.sqrt(w @ cov @ w)

constraints = [{"type": "eq", "fun": lambda w: w.sum() - 1.0}]   # fully invested
bounds = [(0.0, 0.5)] * 3                                          # long-only, max 50% each
w0 = np.ones(3) / 3

res = minimize(neg_sharpe, w0, method="SLSQP", bounds=bounds, constraints=constraints)
w = res.x
print("success:", res.success, "|", res.message)
print("weights:", np.round(w, 4), "sum =", round(w.sum(), 6))
print(f"return={w @ mu:.4f}  vol={np.sqrt(w @ cov @ w):.4f}  sharpe={-res.fun:.4f}")
```

```text
success: True | Optimization terminated successfully
weights: [0.5   0.372 0.128] sum = 1.0
return=0.0613  vol=0.0903  sharpe=0.4571
```

Tangency không ràng buộc có 51% EQ; trần 50% bị chạm (binding) và solver phân bổ lại 1% cuối. Sharpe gần như không đổi (0.4571 so với 0.457): một ràng buộc bị chạm luôn có giá, nhưng ở đây rất nhỏ.

Những điều cần biết về giao diện scipy:

| Mục | Ý nghĩa |
|---|---|
| `minimize` chỉ cực tiểu | Muốn tối đa Sharpe thì cực tiểu `-Sharpe` |
| `{"type": "eq", "fun": f}` | Yêu cầu `f(w) == 0` |
| `{"type": "ineq", "fun": f}` | Yêu cầu `f(w) >= 0` (không phải `<= 0`!) |
| `res.success` | **Luôn kiểm tra**; solve thất bại vẫn trả về một `x` |

Trần gross leverage `sum(|w|) ≤ L` viết là `{"type": "ineq", "fun": lambda w: L - np.abs(w).sum()}`. Hàm `abs` có điểm gãy ở 0 mà phương pháp gradient không thích; cách chuẩn là tách mỗi tỷ trọng thành phần long và short `w = w⁺ − w⁻` với cả hai ≥ 0 và ràng buộc `sum(w⁺ + w⁻) ≤ L`, là ràng buộc tuyến tính. Với bài lớn hơn, các team dùng công cụ mô hình hoá lồi chuyên dụng (ví dụ CVXPY với một solver quadratic programming) thay vì SLSQP tổng quát.

> **Common misconception:** "Solver báo hội tụ nên đáp án đúng." Hội tụ nghĩa là solver tìm được điểm mà luật dừng của nó kích hoạt, với *đầu vào của bạn*. Đầu vào rác cho ra một danh mục rác tối ưu một cách chính xác.

---

## 9. Sai số ước lượng: vì sao optimiser ngây thơ bất ổn

Bạn không bao giờ biết `μ` và `Σ`. Bạn ước lượng chúng từ lịch sử, và ước lượng thì nhiễu — đặc biệt là trung bình.

### Trung bình nhiễu đến mức nào? Tính tay

Sai số chuẩn (standard error) của trung bình mẫu là `σ / sqrt(n)`. Theo đơn vị năm, với `T` năm dữ liệu:

```text
SE(trung bình năm) ≈ vol năm / sqrt(T năm)
EQ: vol 16%, 1 năm dữ liệu   -> SE ≈ 16% / 1     = 16%
EQ: vol 16%, 10 năm dữ liệu  -> SE ≈ 16% / 3.16  ≈ 5.1%
```

Lấy mẫu theo ngày không giúp gì: 252 quan sát ngày vẫn chỉ trải một năm, và độ chính xác của trung bình phụ thuộc vào độ dài thời gian. Với một năm dữ liệu, tài sản có lợi suất kỳ vọng thật 8% hoàn toàn có thể hiện ra −8% hoặc +24%. Optimiser coi con số đó là sự thật.

### Một mô phỏng

Rút một năm lợi suất ngày từ phân phối *thật* của mục 7, ước lượng `μ` và `Σ`, rồi tính tỷ trọng. Lặp lại 1000 lần.

```python
# continues from the section 6 setup (mu, cov, rf = 0.02)
rng = np.random.default_rng(42)
days = 252

def tangency(m, c):
    y = np.linalg.solve(c, m - rf)
    return y / y.sum()

def min_var(c):
    x = np.linalg.solve(c, np.ones(len(c)))
    return x / x.sum()

w_tan, w_mv = [], []
for trial in range(1000):
    # one year of daily returns drawn from the TRUE distribution
    r = rng.multivariate_normal(mu / days, cov / days, size=days)
    m_hat = r.mean(axis=0) * days
    c_hat = np.cov(r, rowvar=False) * days
    w_tan.append(tangency(m_hat, c_hat))
    w_mv.append(min_var(c_hat))
    if trial < 3:
        print(f"trial {trial}: mu_hat={np.round(m_hat, 3)}  tangency w={np.round(w_tan[-1], 2)}")

w_tan, w_mv = np.array(w_tan), np.array(w_mv)
print("true tangency :", np.round(tangency(mu, cov), 3))
print("tangency EQ weight 5th..95th pct:", np.round(np.percentile(w_tan[:, 0], [5, 50, 95]), 2))
print("true min-var  :", np.round(min_var(cov), 3))
print("min-var  EQ weight 5th..95th pct:", np.round(np.percentile(w_mv[:, 0], [5, 50, 95]), 2))
```

```text
trial 0: mu_hat=[ 0.168 -0.088 -0.007]  tangency w=[-2.11  3.26 -0.16]
trial 1: mu_hat=[0.009 0.018 0.026]  tangency w=[ 0.97  0.92 -0.89]
trial 2: mu_hat=[ 0.346 -0.291  0.069]  tangency w=[-5.65  8.36 -1.71]
true tangency : [0.51  0.367 0.123]
tangency EQ weight 5th..95th pct: [-2.65  0.36  2.32]
true min-var  : [0.335 0.516 0.149]
min-var  EQ weight 5th..95th pct: [0.29 0.33 0.38]
```

Đây chính là kịch bản mở đầu, được tái hiện:

- Trung bình ước lượng của EQ dao động từ 0.9% đến 34.6% chỉ trong ba lần thử. Giá trị thật là 8%.
- Tỷ trọng EQ của tangency nhảy từ −265% đến +232% giữa các lần thử. Ở lần 2, tổng lợi suất vượt trội ước lượng là số âm, nên việc chuẩn hoá "tổng bằng 1" đảo dấu và kết quả vô nghĩa.
- Tỷ trọng **minimum-variance** nằm gọn trong khoảng 29% đến 38%. Cùng dữ liệu, cùng code — nhưng không dùng trung bình.

Ngay cả khi không có nhiễu, tỷ trọng tangency vẫn rất nhạy. Với đầu vào *thật*, chỉ cần tăng lợi suất kỳ vọng của GOLD thêm một điểm phần trăm (5% → 6%, nhỏ hơn nhiều so với sai số ước lượng của nó) là tỷ trọng GOLD tăng từ 12.3% lên 21.4%.

Richard Michaud gọi optimiser mean-variance là "error maximiser" (cỗ máy phóng đại sai số): chúng dồn tỷ trọng vào tài sản có lợi suất bị ước lượng *quá cao* và giảm tài sản bị ước lượng thấp, vì đó đúng là những gì trông hấp dẫn.

> **Góc phỏng vấn:** "Tỷ trọng optimiser của bạn nhảy lung tung mỗi lần rebalance. Liệt kê cách sửa." Thêm ràng buộc (long-only, trần tỷ trọng, giới hạn turnover); shrink đầu vào (covariance shrinkage, kéo trung bình về một giá trị chung hoặc dùng mô hình như Black–Litterman); bỏ trung bình (min-variance, risk parity); lấy trung bình trên nhiều đầu vào resample; phạt turnover trong hàm mục tiêu.

---

## 10. Shrinkage: làm đầu vào bớt nhiễu

**Shrinkage** (co rút) trộn một ước lượng nhiễu với một **target** (mục tiêu) đơn giản và ổn định:

```text
Σ_shrunk = δ · F + (1 − δ) · S          0 ≤ δ ≤ 1
```

`S` là covariance mẫu, `F` là target, `δ` là **shrinkage intensity** (cường độ co rút). Các target thường dùng: đường chéo của `S` (giữ phương sai, cho tương quan bằng 0), ma trận tương quan hằng số, hoặc mô hình một nhân tố (thị trường). Bạn đổi một chút **bias** (độ lệch) lấy mức giảm lớn về **variance** của ước lượng — đúng kiểu đánh đổi của Ridge regression ở topic 16.

Ledoit và Wolf (2004) đưa ra công thức chọn `δ` từ chính dữ liệu; `sklearn.covariance.LedoitWolf` cài đặt một phiên bản. Ở đây ta cố định `δ` để thấy tác động của nó.

Tình huống tệ nhất: **nhiều tài sản, ít quan sát**. Dưới đây là 20 tài sản và chỉ 60 ngày lợi suất, với covariance thật dựng từ mô hình một nhân tố.

```python
import numpy as np

rng = np.random.default_rng(42)
n_assets, n_obs = 20, 60

# true daily covariance from a one-factor model: beta * beta' * var_m + diagonal noise
beta = rng.uniform(0.5, 1.5, n_assets)
true_cov = np.outer(beta, beta) * 0.01**2 + np.diag(rng.uniform(0.01, 0.02, n_assets) ** 2)

def min_var(c):
    x = np.linalg.solve(c, np.ones(len(c)))
    return x / x.sum()

def true_vol(w):
    return np.sqrt(w @ true_cov @ w) * np.sqrt(252)   # annualised, using the TRUE covariance

r = rng.multivariate_normal(np.zeros(n_assets), true_cov, size=n_obs)
S = np.cov(r, rowvar=False)
F = np.diag(np.diag(S))                     # target: keep variances, zero correlations

print(f"condition number  true={np.linalg.cond(true_cov):8.1f}  sample={np.linalg.cond(S):8.1f}")
for delta in [0.0, 0.25, 0.5, 0.75]:
    shrunk = delta * F + (1 - delta) * S
    w = min_var(shrunk)
    print(f"delta={delta:.2f}  cond={np.linalg.cond(shrunk):7.1f}  "
          f"max|w|={np.abs(w).max():.3f}  true vol={true_vol(w):.4f}")
print(f"oracle (true cov)                        true vol={true_vol(min_var(true_cov)):.4f}")
print(f"equal weight                             true vol={true_vol(np.ones(n_assets) / n_assets):.4f}")
```

```text
condition number  true=    23.8  sample=    70.4
delta=0.00  cond=   70.4  max|w|=0.290  true vol=0.1671
delta=0.25  cond=   23.5  max|w|=0.205  true vol=0.1508
delta=0.50  cond=   12.1  max|w|=0.156  true vol=0.1511
delta=0.75  cond=    6.1  max|w|=0.110  true vol=0.1575
oracle (true cov)                        true vol=0.1367
equal weight                             true vol=0.1788
```

"True vol" là volatility danh mục *thực sự* sẽ có — con số ngoài mẫu mới là thứ quan trọng. Covariance mẫu thô có condition number tệ (70 so với 24): nó tin vào những cặp hedge giả, dựng vị thế 29% và cho ra vol 16.7%. Shrink 25–50% kéo con số xuống khoảng 15.1%, gần hơn với oracle 13.7%. Shrink quá tay (75%) vứt bỏ cả tương quan thật và lại tệ đi. Equal weight thua ở đây vì có cấu trúc nhân tố thật để khai thác.

Con số chính xác phụ thuộc seed; hình dạng (có một điểm ngọt ở giữa) mới là bài học vững. Nếu `n_obs < n_assets`, covariance mẫu **suy biến** (rank tối đa `n_obs − 1`) và `solve` sẽ lỗi hoặc trả về rác; khi đó shrinkage là bắt buộc chứ không còn là tuỳ chọn.

Trung bình cũng có thể shrink: kéo trung bình ước lượng của mỗi tài sản về trung bình chung của các tài sản, hoặc thay bằng lợi suất cân bằng suy ra từ tỷ trọng thị trường (điểm xuất phát của mô hình Black–Litterman).

---

## 11. Risk parity: phân bổ rủi ro thay vì phân bổ vốn

Danh mục 60/40 cổ phiếu/trái phiếu trông cân bằng về tiền, nhưng cổ phiếu biến động mạnh hơn nhiều, nên phần lớn *rủi ro* đến từ cổ phiếu. **Risk parity** chọn tỷ trọng để mỗi tài sản đóng góp cùng một phần rủi ro danh mục, và không cần lợi suất kỳ vọng.

### Risk contribution (đóng góp rủi ro)

```text
RC_i = w_i · (Σw)_i            tổng các RC_i = wᵀΣw = σ²_p
share_i = RC_i / σ²_p
```

`(Σw)_i` cho biết phương sai danh mục phản ứng thế nào khi thêm một chút tài sản `i`. Nhân với lượng đang giữ là ra phần đóng góp của nó.

### Hai tài sản tính tay: inverse volatility

Với hai tài sản, đóng góp rủi ro bằng nhau đạt được chính xác khi tỷ trọng tỷ lệ với `1/σ`, bất kể tương quan. Với A (σ 20%) và B (σ 10%): `1/0.2 = 5`, `1/0.1 = 10`, nên `w = (5/15, 10/15) = (1/3, 2/3)`. Kiểm tra với `Σ = [[0.04, 0.006], [0.006, 0.01]]`:

```text
Σw  = (0.04/3 + 0.006×2/3,  0.006/3 + 0.01×2/3) = (0.017333, 0.008667)
RC  = (1/3 × 0.017333,  2/3 × 0.008667)        = (0.005778, 0.005778)   bằng nhau
```

Từ ba tài sản trở lên, inverse volatility bỏ qua tương quan nên chỉ là xấp xỉ. Giải bằng số:

```python
# continues from the section 6 setup (vol, cov); minimize imported in section 8
def risk_contrib(w):
    # share of portfolio variance coming from each asset; the shares sum to 1
    return w * (cov @ w) / (w @ cov @ w)

def objective(w):
    return np.sum((risk_contrib(w) - 1 / len(w)) ** 2)

res = minimize(objective, np.ones(3) / 3, method="SLSQP",
               bounds=[(0.0, 1.0)] * 3,
               constraints=[{"type": "eq", "fun": lambda w: w.sum() - 1}],
               options={"ftol": 1e-12})
w_rp = res.x
inv_vol = (1 / vol) / (1 / vol).sum()

print("risk parity  w =", np.round(w_rp, 3), " contrib =", np.round(risk_contrib(w_rp), 3))
print("inverse vol  w =", np.round(inv_vol, 3), " contrib =", np.round(risk_contrib(inv_vol), 3))
print("equal weight w =", np.round(np.ones(3) / 3, 3), " contrib =", np.round(risk_contrib(np.ones(3) / 3), 3))
```

```text
risk parity  w = [0.326 0.404 0.269]  contrib = [0.333 0.333 0.333]
inverse vol  w = [0.294 0.392 0.314]  contrib = [0.265 0.324 0.412]
equal weight w = [0.333 0.333 0.333]  contrib = [0.343 0.227 0.43 ]
```

GOLD tương quan dương với BOND nên đóng góp rủi ro lớn hơn mức volatility của riêng nó gợi ý, vì vậy risk parity thật giữ ít GOLD hơn inverse vol.

| Phương pháp | Cần μ? | Cần Σ? | Hành vi điển hình |
|---|---|---|---|
| Equal weight (1/N) | Không | Không | Bền vững, bỏ qua khác biệt rủi ro |
| Inverse volatility | Không | Chỉ phương sai | Đơn giản, bỏ qua tương quan |
| Risk parity (ERC) | Không | Có | Rủi ro cân bằng, tài sản vol thấp nhận tỷ trọng lớn |
| Minimum variance | Không | Có | Tập trung vào tài sản vol thấp, tương quan thấp |
| Max Sharpe | Có | Có | Tốt nhất trên giấy, nhạy nhất với sai số |

Các quỹ risk parity thường **dùng đòn bẩy** lên kết quả, vì danh mục nặng trái phiếu có volatility thấp. Đòn bẩy mang rủi ro riêng (chi phí vốn vay, margin call, trường hợp cổ phiếu và trái phiếu cùng giảm).

---

## 12. Đưa optimiser vào production

Phần toán chỉ một trang; một dịch vụ optimiser đáng tin cậy mới là công việc thật.

```text
 returns store --> estimator --------> optimiser ---------> checks -----------> orders
 (Parquet/DB)      mu, Sigma,          objective +          weights sum,        target - current
                   shrinkage,          constraints,         caps, turnover,     positions,
                   PSD repair          solver status        diff vs last run    cost estimate
```

Checklist:

- **Đơn vị:** ngày hay năm. Trong hàm mục tiêu kiểu `wᵀμ − λ·wᵀΣw`, hoặc khi có trần volatility, trộn `μ` theo năm với `Σ` theo ngày làm thành phần rủi ro nhỏ đi 252 lần và âm thầm cho ra đáp án hung hăng hơn nhiều. (Riêng Sharpe ratio không phụ thuộc thang đo, nên tỷ trọng tangency vẫn đúng dù có bug này — thêm một lý do khiến nó dễ lọt qua.)
- **Shape:** `np.cov(returns)` coi *hàng* là biến. Mảng `(252, 3)` cho ra ma trận `252 × 252`. Dùng `rowvar=False`.
- **Sửa PSD:** covariance dựng từ dữ liệu theo cặp có lỗ hổng có thể có eigenvalue hơi âm. Kẹp eigenvalue ở một ngưỡng dương nhỏ (topic 15) trước khi tối ưu.
- **Trạng thái solver:** báo lỗi rõ ràng khi `res.success == False`; quay về tỷ trọng tốt gần nhất.
- **Turnover:** thêm phạt `κ · sum(|w − w_prev|)` hoặc trần cứng. Ít giao dịch hơn nghĩa là chi phí thấp hơn (topic 25) và ít bất ngờ hơn.
- **So sánh hợp lý:** cảnh báo nếu tỷ trọng nào đổi quá X điểm phần trăm so với lần chạy trước; con người xem trước khi lệnh được gửi đi.
- **Tái lập:** log đầu vào, config, phiên bản thư viện và đầu ra để chạy lại được (topic 36).
- **Test:** các trường hợp hai tài sản có đáp án dạng đóng là unit test tuyệt vời.

> **Try it yourself:** thêm phạt turnover vào ví dụ SLSQP ở mục 8: cực tiểu `neg_sharpe(w) + k * np.abs(w - w_prev).sum()` với `w_prev = [0.4, 0.4, 0.2]`, bắt đầu từ `w_prev`. Với `k = 0.05` lời giải chỉ đi được một phần quãng đường tới tỷ trọng tangency; với `k = 0.5` giao dịch đắt tới mức nó không nhúc nhích.

---

## 13. Bài tập thực hành

### Bài 1 — Volatility của danh mục hai tài sản

Tỷ trọng `(0.6, 0.4)`, volatility 30% và 20%. Tính volatility danh mục khi tương quan bằng 0 và bằng 1.

**Đáp án:** Với `ρ = 0`: phương sai `= 0.36 × 0.09 + 0.16 × 0.04 = 0.0324 + 0.0064 = 0.0388`, vol `= sqrt(0.0388) = 19.70%`. Với `ρ = 1`: vol là trung bình có trọng số `0.6 × 0.30 + 0.4 × 0.20 = 26%`. Chạy bằng NumPy in ra `rho=0.0: vol=0.1970` và `rho=1.0: vol=0.2600`. Đa dạng hoá đã xoá hơn sáu điểm volatility.

### Bài 2 — Tỷ trọng minimum-variance khi tương quan bằng 0

Cùng hai tài sản (vol 30% và 20%), `ρ = 0`. Tỷ trọng tài sản thứ nhất bao nhiêu thì phương sai nhỏ nhất?

**Đáp án:** Với `σ12 = 0` công thức thành `w1 = σ2² / (σ1² + σ2²) = 0.04 / (0.09 + 0.04) = 0.3077`. Khoảng 31% vào tài sản rủi ro hơn, 69% vào tài sản an toàn hơn. Khi các tài sản không tương quan, mỗi tỷ trọng tỷ lệ với `1/σ²` (inverse variance).

### Bài 3 — Thêm trần gross leverage

Hai sleeve cổ phiếu gần giống nhau (μ 8% và 7%, vol đều 16%, tương quan 0.9) và một sleeve trái phiếu (μ 4%, vol 12%, tương quan −0.2 với cả hai). Tính danh mục tangency không ràng buộc (r_f = 2%) rồi giới hạn gross exposure `sum(|w|)` ở 1.1.

**Đáp án:**

```python
mu = np.array([0.08, 0.07, 0.04])           # two similar equity sleeves + bonds
vol = np.array([0.16, 0.16, 0.12])
corr = np.array([[1.0, 0.9, -0.2], [0.9, 1.0, -0.2], [-0.2, -0.2, 1.0]])
cov = np.outer(vol, vol) * corr             # neg_sharpe from section 8 reads these globals

y = np.linalg.solve(cov, mu - rf)
w_free = y / y.sum()
print("unconstrained:", np.round(w_free, 3), "gross =", round(np.abs(w_free).sum(), 3),
      "sharpe =", round(-neg_sharpe(w_free), 4))

cons = [{"type": "eq", "fun": lambda w: w.sum() - 1.0},
        {"type": "ineq", "fun": lambda w: 1.1 - np.abs(w).sum()}]   # 'ineq' means fun(w) >= 0
res = minimize(neg_sharpe, np.ones(3) / 3, method="SLSQP",
               bounds=[(-1.0, 1.0)] * 3, constraints=cons)
print("gross <= 1.1 :", np.round(res.x, 3), "gross =", round(np.abs(res.x).sum(), 3),
      "sharpe =", round(-res.fun, 4))
```

```text
unconstrained: [ 0.696 -0.141  0.445] gross = 1.282 sharpe = 0.4512
gross <= 1.1 : [ 0.607 -0.05   0.443] gross = 1.1 sharpe = 0.4502
```

Optimiser bán khống "người anh em" kém hơn một chút để tài trợ cho cái tốt hơn — mẫu hình kinh điển với các tài sản tương quan cao. Trần leverage thu nhỏ cú cược long/short đó và chỉ tốn 0.001 Sharpe, rất đáng khi đầu vào nhiễu.

### Bài 4 — Debug covariance

Optimiser của một đồng nghiệp lỗi shape. Code là `cov = np.cov(returns)` với `returns` có shape `(252, 3)`. Sai ở đâu?

**Đáp án:** `np.cov` mặc định coi mỗi **hàng** là một biến (`rowvar=True`), nên nó trả về covariance giữa 252 "biến" (ngày): `np.cov(returns).shape` in ra `(252, 252)`. Dùng `np.cov(returns, rowvar=False)`, in ra `(3, 3)`. Một guard tốt là `assert cov.shape == (n_assets, n_assets)`.

### Bài 5 — Đóng góp rủi ro của danh mục 50/50

Với `Σ = [[0.04, 0.006], [0.006, 0.01]]` và tỷ trọng `(0.5, 0.5)`, tính phần phương sai danh mục đến từ mỗi tài sản.

**Đáp án:** `Σw = (0.04×0.5 + 0.006×0.5, 0.006×0.5 + 0.01×0.5) = (0.023, 0.008)`. `RC = (0.5 × 0.023, 0.5 × 0.008) = (0.0115, 0.004)`, tổng `0.0155` (khớp mục 5). Tỷ phần: `0.0115 / 0.0155 = 74.2%` và `25.8%`. Một nửa vốn, ba phần tư rủi ro.

### Bài 6 — Cần bao nhiêu dữ liệu để chốt được trung bình?

Một tài sản có volatility năm 20%. 5 năm dữ liệu ước lượng trung bình năm chính xác đến đâu? Cần bao nhiêu năm để sai số chuẩn còn 1%?

**Đáp án:** `SE = 20% / sqrt(5) = 8.94%`. Để `SE = 1%`: `sqrt(T) = 20`, nên `T = 400` năm. Bạn sẽ không bao giờ có ngần ấy, vì thế optimiser nghiêm túc hoặc tránh dùng trung bình ước lượng, hoặc shrink chúng thật mạnh.

### Bài 7 — Phỏng vấn: vị thế trái phiếu 300%

"Optimiser của bạn đề xuất +300% trái phiếu, −210% cổ phiếu. PM hỏi có phải bug không. Bạn nói gì và làm gì?"

**Đáp án:** Nhiều khả năng không phải bug code mà là optimiser khuếch đại sai số ước lượng trong `μ` (và có thể `Σ` có condition number tệ). Các bước: kiểm tra đơn vị và shape; kiểm tra condition number của `Σ`; tính lại bằng min-variance để xem tỷ trọng cực đoan có đến từ trung bình không; thêm ràng buộc của mandate (long-only hoặc trần gross, trần từng tài sản, giới hạn turnover); shrink covariance và trung bình; so với baseline equal-weight và risk parity; và thêm cảnh báo tự động khi tỷ trọng đổi vượt ngưỡng.

---

## 14. Tóm tắt

- Bài toán tối ưu = biến quyết định + hàm mục tiêu + ràng buộc. Bài toán lồi (như minimum variance với ràng buộc tuyến tính) có một cực tiểu toàn cục duy nhất, nên solver đáng tin.
- Lợi suất danh mục là `wᵀμ`, phương sai là `wᵀΣw`. Đa dạng hoá đến từ số hạng hiệp phương sai: với `ρ < 1`, trộn tài sản làm rủi ro thấp hơn trung bình có trọng số.
- Efficient frontier là tập các danh mục phương sai nhỏ nhất cho mỗi mức lợi suất mục tiêu; dưới điểm minimum-variance là các danh mục không hiệu quả.
- Minimum-variance `Σ⁻¹1 / 1ᵀΣ⁻¹1` không cần trung bình; tangency `∝ Σ⁻¹(μ − r_f)` tối đa Sharpe nhưng cực kỳ nhạy với `μ`.
- Dùng `scipy.optimize.minimize(method="SLSQP")` cho ràng buộc; nhớ `ineq` nghĩa là `≥ 0` và luôn kiểm tra `res.success`.
- Trung bình được ước lượng rất kém chính xác (`SE ≈ σ / sqrt(số năm)`), khiến optimiser ngây thơ thành "error maximiser". Sửa bằng ràng buộc, shrinkage, phương pháp không cần trung bình (min-variance, risk parity) và kiểm soát turnover.

### Thuật ngữ chính

| Thuật ngữ | Nghĩa đơn giản |
|---|---|
| Objective function | Con số optimiser làm nhỏ nhất hoặc lớn nhất |
| Constraint / bound | Luật mọi lời giải hợp lệ phải tuân; bound giới hạn một biến |
| Convex problem | Bài toán hình cái bát, cực tiểu cục bộ nào cũng là toàn cục |
| Efficient frontier | Rủi ro thấp nhất có thể cho mỗi mức lợi suất kỳ vọng |
| Minimum-variance portfolio | Danh mục đầu tư hết vốn có rủi ro thấp nhất |
| Tangency (max-Sharpe) portfolio | Danh mục có lợi suất trên mỗi đơn vị rủi ro tốt nhất |
| Estimation error | Khoảng cách giữa `μ` / `Σ` ước lượng và thật |
| Shrinkage | Trộn ước lượng nhiễu với một target ổn định |
| Risk parity | Tỷ trọng sao cho mỗi tài sản đóng góp rủi ro bằng nhau |
| Risk contribution | `w_i · (Σw)_i`, phần phương sai danh mục của một tài sản |

### Đọc thêm

- Harry Markowitz, "Portfolio Selection", *Journal of Finance* (1952) — bài báo gốc.
- Olivier Ledoit & Michael Wolf, "Honey, I Shrunk the Sample Covariance Matrix" (2004) — shrinkage trong thực tế.
- Tài liệu SciPy cho `scipy.optimize.minimize` (phần SLSQP).

**Tiếp theo:** topic 18 chuyển từ lát cắt nhiều tài sản sang một chuỗi theo thời gian — giá, lợi suất và tính dừng (stationarity).
