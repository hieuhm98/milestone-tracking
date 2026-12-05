# Market making và mô hình Avellaneda–Stoikov

## 1. Vì sao chủ đề này quan trọng với quant developer

3 giờ sáng, bot báo giá BTC-perpetual của bạn vẫn treo một lệnh bid và một lệnh ask quanh giá giữa (mid-price), ăn phần chênh mỗi khi cả hai phía cùng khớp. Rồi thị trường bắt đầu rơi. Người bán liên tục "đập" vào bid của bạn, người mua thôi không "nhấc" ask, và sau hai mươi phút bot đang ôm long 40 BTC mất giá từng giây. Phần spread kiếm được cả đêm bay sạch trong một cú.

Một **market maker** (nhà tạo lập thị trường) được trả tiền vì cung cấp thanh khoản, nhưng kiếm từng chút một và mất từng mảng lớn. Quant developer là người xây quoting engine (bộ báo giá) quyết định, nhiều lần mỗi giây, đặt bid và ask *ở đâu* và *nghiêng* chúng *bao nhiêu* khi tồn kho (inventory) tăng lên — cộng với các giới hạn và kill switch bao quanh.

Mô hình **Avellaneda–Stoikov** (Marco Avellaneda và Sasha Stoikov, *High-frequency trading in a limit order book*, Quantitative Finance, 2008) là điểm khởi đầu chuẩn. Nó cho hai công thức ngắn: một **giá bảo lưu** (reservation price) dịch chuyển theo inventory, và một **spread tối ưu** quanh giá đó. Trong topic này bạn sẽ hiểu trực giác, tính giá báo bằng tay, tái hiện mô phỏng của bài báo bằng Python và xem mô hình bỏ sót những gì.

> **Không phải lời khuyên đầu tư.** Các mô phỏng ở đây là bài tập kỹ thuật và thống kê. Backtest không phải lời hứa, và market making bằng tiền thật cần giới hạn rủi ro cứng.

## 2. Market maker kiếm gì và chịu rủi ro gì

Market maker báo giá cả hai phía: **bid** (giá sẵn sàng mua) và **ask** (giá sẵn sàng bán). Khi một người mua chủ động khớp vào ask và một người bán chủ động khớp vào bid, maker đã mua thấp bán cao.

### Một vòng giao dịch tính tay

Mid-price 100.00. Bạn báo bid 99.30 / ask 100.70 (spread 1.40).

```text
10:00:01  a seller hits your bid  -> you buy 1 @ 99.30     inventory +1
10:00:04  a buyer lifts your ask  -> you sell 1 @ 100.70   inventory  0
          spread captured = 100.70 - 99.30 = 1.40
```

Giờ đổi kết thúc: sau khi mua ở 99.30, không ai mua ask của bạn và mid rơi xuống 98.00. Bạn đang long 1 đơn vị định giá ở 98.00: lỗ chưa thực hiện 1.30, gần bằng cả một spread.

Ba lực quyết định PnL của maker:

| Lực | Là gì | Dấu |
|---|---|---|
| **Spread capture** (ăn spread) | Kiếm (ask − bid) trên các cặp mua–bán khớp nhau | + |
| **Inventory risk** (rủi ro tồn kho) | Giữ vị thế trong khi mid biến động | ± (phương sai) |
| **Adverse selection** (lựa chọn bất lợi) | Bị khớp chủ yếu bởi người biết giá sắp đi đâu | − |

Adverse selection là lực tinh vi nhất: nếu người bán đập vào bid của bạn *vì* họ biết giá sắp giảm, lệnh khớp của bạn xấu một cách có hệ thống.

Ngoài ra còn **phí và rebate**: nhiều sàn trả rebate (hoàn phí) cho maker hoặc thu phí maker thấp hơn taker (mức cụ thể tuỳ sàn và khối lượng — hãy xem biểu phí hiện hành), nên dòng phí có thể là lãi hoặc chi phí.

## 3. Báo giá hai phía, và vì sao báo giá ngây thơ thất bại

Bot đơn giản nhất báo giá đối xứng quanh mid:

```text
bid = mid − spread / 2
ask = mid + spread / 2
```

Nó bỏ qua inventory. Các lệnh khớp là ngẫu nhiên, nên inventory đi theo một random walk với độ lớn điển hình tăng theo căn bậc hai số lần khớp; không có gì kéo nó về 0 — đúng câu chuyện lúc 3 giờ sáng.

Cách sửa là **skew** (nghiêng) giá báo: khi đang long, dời *cả hai* giá xuống (ask gần mid hơn nên dễ bán; bid xa hơn nên khó mua thêm); khi đang short, dời cả hai lên.

```text
            flat (q = 0)          long (q > 0)            short (q < 0)
ask  ----   mid + h               closer to mid           further from mid
mid  ====   ===============       ===============         ===============
bid  ----   mid − h               further from mid        closer to mid
```

Skew đánh đổi một phần thu nhập từ spread (bạn bán rẻ hơn chút) lấy rủi ro inventory thấp hơn. Avellaneda–Stoikov cho biết *nên* skew *bao nhiêu*, dựa trên mức ngại rủi ro, độ biến động và tốc độ lệnh tới.

## 4. Thiết lập mô hình Avellaneda–Stoikov

Mô hình đưa ra ba lựa chọn.

**1. Mid-price là random walk không drift** (chuyển động Brown số học):

```text
dS_t = σ dW_t
```

Không drift, không tự tương quan: maker không có quan điểm về hướng đi. (Bài báo chọn mô hình này thay vì chuyển động Brown hình học để các đại lượng toán học bị chặn; vì vậy σ có đơn vị **giá trên căn bậc hai thời gian**, không phải phần trăm.)

**2. Maker tối đa hoá kỳ vọng của hàm hữu dụng mũ (CARA) theo tài sản cuối kỳ** tại thời điểm T:

```text
maximise  E[ −exp( −γ · (X_T + q_T · S_T) ) ]
```

`X_T` là tiền mặt, `q_T` là inventory, `S_T` là mid cuối kỳ. `γ` là **mức ngại rủi ro** (risk aversion): γ → 0 là maker trung tính rủi ro chỉ quan tâm lợi nhuận kỳ vọng; γ lớn là maker rất ghét phương sai.

**3. Lệnh khớp tới theo quá trình Poisson với cường độ giảm dần theo khoảng cách tới mid:**

```text
λ(δ) = A · exp(−k · δ)
δ_b = s − bid      (distance of our bid below mid)
δ_a = ask − s      (distance of our ask above mid)
```

Báo giá gần mid thì khớp thường xuyên hơn nhưng lãi mỗi lần ít hơn. Bài báo lập luận cho dạng hàm mũ dựa trên các kết quả thực nghiệm về kích thước market order và tác động giá.

### Từng ký hiệu

| Ký hiệu | Ý nghĩa | Đơn vị / vai trò |
|---|---|---|
| `s` | Mid-price hiện tại | giá |
| `q` | Inventory hiện tại (dương = long) | số đơn vị tài sản |
| `t`, `T` | Thời điểm hiện tại và cuối khung thời gian | thời gian; `T − t` = thời gian còn lại |
| `σ` | Độ biến động của mid | giá trên √thời gian |
| `γ` | Mức ngại rủi ro | 1 / giá; càng lớn càng thận trọng |
| `A` | Cường độ lệnh tới ngay tại mid (δ = 0) | số lần khớp mỗi đơn vị thời gian |
| `k` | Tốc độ cường độ khớp giảm theo khoảng cách (hay viết là κ) | 1 / giá |
| `r` | Giá bảo lưu (giá bàng quan) | giá |
| `δ_a + δ_b` | Tổng spread báo giá | giá |

## 5. Giá bảo lưu (reservation price)

Giả sử maker không được giao dịch thêm và phải giữ `q` đơn vị tới T. Mức giá nào khiến họ bàng quan giữa mua hay bán thêm một đơn vị? Bài báo giải bài toán "inventory đóng băng" này và lấy trung bình giá bàng quan mua và bán để có **giá bảo lưu**:

```text
r(s, q, t) = s − q · γ · σ² · (T − t)
```

Đọc từng thành phần:

- `s` — xuất phát từ mid.
- `q` — độ dịch tỷ lệ với inventory. Long (q > 0) → r thấp hơn mid: bạn định giá tài sản *thấp hơn* vì đã ôm quá nhiều. Short → r cao hơn mid.
- `γ` — maker càng ngại rủi ro thì dịch càng nhiều.
- `σ²` — tài sản càng biến động thì giữ càng rủi ro → dịch càng lớn.
- `(T − t)` — càng còn nhiều thời gian thì càng phải ôm inventory lâu, nên dịch càng lớn. Gần cuối kỳ nó co về 0.

### Tính tay

Tham số của bài báo: `s = 100`, `σ = 2`, `γ = 0.1`, `T = 1`. Tại `t = 0.5` với `q = +3`:

```text
γ · σ² · (T − t) = 0.1 · 4 · 0.5 = 0.2
r = 100 − 3 · 0.2 = 99.40
```

Mỗi đơn vị inventory long hạ định giá riêng của bạn xuống 0.20 tại thời điểm này của phiên.

> **Common misconception:** "Giá bảo lưu là dự báo rằng thị trường sẽ giảm." Không phải. Mid được giả định không drift; r thấp hơn chỉ vì inventory của *bạn* khiến tài sản rủi ro hơn *đối với bạn*.

## 6. Spread tối ưu

Tiếp theo maker chọn báo giá cách r bao xa. Giải trọn bài toán điều khiển (một phương trình Hamilton–Jacobi–Bellman) rất khó, nên bài báo dùng khai triển tiệm cận theo q và xấp xỉ tuyến tính cho thành phần lệnh tới. Kết quả là tổng spread

```text
δ_a + δ_b = γ · σ² · (T − t) + (2 / γ) · ln(1 + γ / k)
```

được báo đối xứng **quanh r** (không phải quanh s):

```text
bid = r − (δ_a + δ_b) / 2
ask = r + (δ_a + δ_b) / 2
```

Hai phần:

| Thành phần | Bù đắp cho điều gì | Hành vi |
|---|---|---|
| `γ · σ² · (T − t)` | Rủi ro inventory trong phần thời gian còn lại | Tăng theo mức ngại rủi ro, độ biến động và thời gian còn lại; → 0 tại T |
| `(2 / γ) · ln(1 + γ / k)` | Đánh đổi giữa tần suất khớp và lãi mỗi lần khớp | Chỉ phụ thuộc γ và k; khi γ → 0 nó tiến tới `2 / k` |

Hãy để ý thứ bị thiếu: **q**. Trong xấp xỉ này độ rộng spread không phụ thuộc inventory; inventory chỉ dời *tâm* của giá báo.

### Tính tay (t = 0, q = 0)

```text
inventory term   = 0.1 · 4 · 1             = 0.400
order-flow term  = (2 / 0.1) · ln(1 + 0.1 / 1.5)
                 = 20 · ln(1.0667) = 20 · 0.06454 = 1.291
total spread     = 1.691
bid = 100 − 0.8454 = 99.155      ask = 100 + 0.8454 = 100.845
```

Trong phiên, `T − t` giảm từ 1 về 0, nên thành phần inventory trung bình là 0.2 và spread trung bình khoảng `0.2 + 1.291 = 1.49` — đúng bằng spread trung bình bài báo báo cáo với γ = 0.1.

> **Góc phỏng vấn:** "Vì sao k lớn hơn cho spread hẹp hơn?" k lớn nghĩa là xác suất khớp sụp nhanh khi bạn rời xa mid — sổ lệnh cạnh tranh và thanh khoản — nên báo giá rộng gần như không được khớp. Thành phần `(2/γ)·ln(1+γ/k)` co lại khi k tăng.

## 7. Tính giá báo bằng code

```python
import math


def as_quotes(s, q, t, T=1.0, sigma=2.0, gamma=0.1, k=1.5):
    tau = T - t
    r = s - q * gamma * sigma**2 * tau                       # reservation price
    spread = gamma * sigma**2 * tau + (2 / gamma) * math.log(1 + gamma / k)
    return r, spread, r - spread / 2, r + spread / 2


for q, t in [(0, 0.0), (3, 0.5), (-3, 0.5), (3, 0.99)]:
    r, spr, bid, ask = as_quotes(100.0, q, t)
    print(f"q={q:+d} t={t:.2f}: r={r:.3f} spread={spr:.3f} bid={bid:.3f} ask={ask:.3f}")
```
```text
q=+0 t=0.00: r=100.000 spread=1.691 bid=99.155 ask=100.845
q=+3 t=0.50: r=99.400 spread=1.491 bid=98.655 ask=100.145
q=-3 t=0.50: r=100.600 spread=1.491 bid=99.855 ask=101.345
q=+3 t=0.99: r=99.988 spread=1.295 bid=99.341 ask=100.635
```

Điều cần để ý:

- Với `q = +3` tại `t = 0.5`, ask (100.145) chỉ cao hơn mid 0.145 trong khi bid thấp hơn mid 1.345: bot háo hức bán, ngại mua.
- `q = −3` là ảnh phản chiếu.
- Gần cuối kỳ (`t = 0.99`), cùng mức inventory gần như không dịch giá báo, và spread tiến về mức sàn 1.291.

> **Try it yourself:** gọi `as_quotes(100.0, 10, 0.0)`. Ask nằm ở đâu? (r = 100 − 10 · 0.4 = 96.0, nên ask = 96.845 — *thấp hơn* mid. Công thức sẵn sàng báo giá cắt qua thị trường; bot thật phải kẹp giá báo để không vô tình gửi lệnh bán thấp hơn best bid.)

## 8. Mô phỏng market maker AS so với bot báo giá đối xứng

Bài báo kiểm tra chiến lược bằng mô phỏng: `s = 100`, `T = 1`, `σ = 2`, `dt = 0.005`, `q₀ = 0`, `γ = 0.1`, `k = 1.5`, `A = 140`, 1,000 đường giá. Ở mỗi bước maker treo giá; mỗi phía khớp với xác suất `λ(δ)·dt`; mid đi `±σ√dt`. Chiến lược đối chứng "symmetric" dùng spread *trung bình* của chiến lược AS nhưng đặt tâm tại mid.

```python
import numpy as np

# Parameters from the simulation section of Avellaneda & Stoikov (2008)
s0, T, sigma, dt = 100.0, 1.0, 2.0, 0.005
gamma, k, A = 0.1, 1.5, 140.0
n_steps, n_paths = int(T / dt), 1000


def simulate(strategy, spread_sym=None, seed=42):
    rng = np.random.default_rng(seed)
    s = np.full(n_paths, s0)                 # mid-price per path
    q = np.zeros(n_paths)                    # inventory
    cash = np.zeros(n_paths)
    spreads = []
    for i in range(n_steps):
        tau = T - i * dt                     # time left, T - t
        if strategy == "inventory":
            r = s - q * gamma * sigma**2 * tau                    # reservation price
            spread = gamma * sigma**2 * tau + (2 / gamma) * np.log(1 + gamma / k)
            bid, ask = r - spread / 2, r + spread / 2
        else:                                                     # symmetric around mid
            spread = spread_sym
            bid, ask = s - spread / 2, s + spread / 2
        spreads.append(np.mean(ask - bid))
        delta_b, delta_a = s - bid, ask - s
        p_bid = np.clip(A * np.exp(-k * delta_b) * dt, 0, 1)    # P(our bid is hit)
        p_ask = np.clip(A * np.exp(-k * delta_a) * dt, 0, 1)    # P(our ask is lifted)
        hit_b = rng.random(n_paths) < p_bid
        hit_a = rng.random(n_paths) < p_ask
        q += hit_b.astype(float) - hit_a
        cash += np.where(hit_a, ask, 0.0) - np.where(hit_b, bid, 0.0)
        s += sigma * np.sqrt(dt) * np.where(rng.random(n_paths) < 0.5, 1, -1)
    pnl = cash + q * s                       # mark the final inventory at the mid
    return np.mean(spreads), pnl, q


avg_spread, pnl_inv, q_inv = simulate("inventory")
_, pnl_sym, q_sym = simulate("symmetric", spread_sym=avg_spread)
print(f"{'strategy':<10}{'avg spread':>11}{'mean PnL':>10}{'std PnL':>9}{'mean q_T':>10}{'std q_T':>9}")
for name, pnl, q in [("inventory", pnl_inv, q_inv), ("symmetric", pnl_sym, q_sym)]:
    print(f"{name:<10}{avg_spread:>11.2f}{pnl.mean():>10.1f}{pnl.std():>9.1f}"
          f"{q.mean():>10.2f}{q.std():>9.1f}")
```
```text
strategy   avg spread  mean PnL  std PnL  mean q_T  std q_T
inventory        1.49      64.9      6.5     -0.09      2.9
symmetric        1.49      68.2     13.8     -0.20      8.6
```

Để so sánh, bảng của chính bài báo với γ = 0.1 báo cáo lợi nhuận 65.0 (std 6.6) và std inventory cuối kỳ 2.9 cho chiến lược inventory, so với 68.4 (std 12.7) và 8.4 cho chiến lược đối xứng. Lần chạy độc lập của chúng ta ra rất sát.

Tóm lại một dòng: **bot AS bỏ khoảng 5% lợi nhuận trung bình để giảm độ biến động PnL khoảng một nửa và giữ inventory chặt gấp ba.** Bot đối xứng lãi nhỉnh hơn vì báo giá quanh mid được khớp nhiều hơn, nhưng inventory của nó trôi dạt.

Ghi chú kỹ thuật: simulator được **vector hoá theo các đường giá** và chỉ lặp theo thời gian (khoảng một phần mười giây trên một lần chạy laptop); `np.clip(..., 0, 1)` quan trọng vì giá báo bị skew mạnh có thể có δ *âm*, khiến `A·exp(−kδ)·dt` vượt 1; và lệnh khớp được rút độc lập với biến động mid — một giả định lớn mà mục 10 sẽ phá.

## 9. Tham số: γ, σ, k và cách ước lượng

### Mức ngại rủi ro γ

Chạy cùng simulator với ba giá trị γ (mỗi lần chạy AS đi kèm bot đối xứng có cùng spread trung bình):

```text
case                         spread     mean     std max|q|   fills
AS gamma=0.01                  1.35     68.7     8.8     18     102
  symmetric, same spread       1.35     68.9    13.5     35     102
AS gamma=0.1                   1.49     65.0     6.4     10      97
  symmetric, same spread       1.49     68.3    13.4     33      91
AS gamma=1.0                   3.03     31.3     4.7      5      56
  symmetric, same spread       3.03     43.1    10.5     16      29
```

(Bảng này đến từ simulator mở rộng ở mục 10; các lần rút ngẫu nhiên thêm của nó khiến số liệu γ = 0.1 lệch nhẹ so với mục 8.)

- **γ → 0**: hai chiến lược hội tụ (bài báo ghi nhận chúng trùng nhau ở giới hạn); spread tiến tới `2/k = 1.33`.
- **γ = 1**: maker rất thận trọng — inventory rất nhỏ (tối đa 5), phương sai thấp nhất, nhưng lợi nhuận thấp hơn nhiều.
- Chọn γ là quyết định kinh doanh: đổi bao nhiêu PnL trung bình lấy phương sai thấp hơn và inventory xấu nhất nhỏ hơn.

### Độ biến động σ

Ước lượng từ các biến động mid gần đây, **cùng đơn vị** với mô hình: nếu giá tính bằng đô la và thời gian tính bằng giờ thì σ là đô la trên √giờ. Dùng cửa sổ trượt ngắn hoặc EWMA (topic 19) để giá báo nới rộng khi thị trường giật mạnh.

### Tham số dòng lệnh A và k

Ước lượng từ lịch sử khớp lệnh của chính bạn: khi treo ở khoảng cách δ, bạn được khớp thường xuyên cỡ nào? Vì `log λ(δ) = log A − k·δ`, một đường thẳng fit log tần suất khớp theo δ cho ra cả hai.

```python
import numpy as np

rng = np.random.default_rng(42)
A_true, k_true = 140.0, 1.5
deltas = np.array([0.2, 0.4, 0.6, 0.8, 1.0, 1.2])   # quote distance from mid
obs_time = 50.0                                      # time units resting at each distance

# Count fills observed while resting at each distance (Poisson arrivals)
counts = rng.poisson(A_true * np.exp(-k_true * deltas) * obs_time)
rate = counts / obs_time
for d, c, lam in zip(deltas, counts, rate):
    print(f"delta={d:.1f}  fills={c:5d}  rate={lam:7.2f} per unit time")

# log(rate) = log(A) - k * delta  -> straight-line fit
slope, intercept = np.polyfit(deltas, np.log(rate), 1)
print(f"estimated k={-slope:.3f}  A={np.exp(intercept):.1f}")
```
```text
delta=0.2  fills= 5247  rate= 104.94 per unit time
delta=0.4  fills= 3918  rate=  78.36 per unit time
delta=0.6  fills= 2762  rate=  55.24 per unit time
delta=0.8  fills= 2145  rate=  42.90 per unit time
delta=1.0  fills= 1510  rate=  30.20 per unit time
delta=1.2  fills= 1144  rate=  22.88 per unit time
estimated k=1.533  A=142.6
```

Dữ liệu thật lộn xộn hơn: vị trí trong hàng đợi, bước giá (tick size) và giá báo thay đổi liên tục khiến bạn phải gom nhóm lệnh khớp theo khoảng cách thật cẩn thận.

> **Common misconception:** "γ = 0.1 là thiết lập tốt cho mọi thứ." γ có đơn vị 1/giá, nên giá trị hợp lý cho cổ phiếu $100 là vô nghĩa với hợp đồng BTC $60,000. Các team thường chỉnh nó gián tiếp, ví dụ "mỗi đơn vị inventory nên dời giá báo X tick".

## 10. Mô hình bỏ sót gì, và các bổ sung thực tế

### Adverse selection

AS giả định lệnh khớp không nói gì về mid tương lai. Hãy phá giả định đó: sau 30% số lần khớp, mid nhảy 0.5 *ngược* với maker (bán vào bid của ta xong thì giá giảm).

```python
import numpy as np

s0, T, sigma, dt = 100.0, 1.0, 2.0, 0.005
k, A = 1.5, 140.0
n_steps, n_paths = int(T / dt), 1000


def run(gamma, symmetric_spread=None, informed=0.0, jump=0.0,
        q_max=None, fee=0.0, seed=42):
    """Inventory (AS) quoter, or a symmetric quoter if symmetric_spread is set.
    informed: probability that a fill is followed by a mid jump of `jump` against us.
    fee: cost per fill in price units (negative = maker rebate)."""
    rng = np.random.default_rng(seed)
    s = np.full(n_paths, s0)
    q = np.zeros(n_paths)
    cash = np.zeros(n_paths)
    fills = np.zeros(n_paths)
    spreads = []
    for i in range(n_steps):
        tau = T - i * dt
        if symmetric_spread is None:
            r = s - q * gamma * sigma**2 * tau
            half = (gamma * sigma**2 * tau + (2 / gamma) * np.log(1 + gamma / k)) / 2
        else:
            r, half = s, symmetric_spread / 2
        bid, ask = r - half, r + half
        spreads.append(np.mean(ask - bid))
        p_bid = np.clip(A * np.exp(-k * (s - bid)) * dt, 0, 1)
        p_ask = np.clip(A * np.exp(-k * (ask - s)) * dt, 0, 1)
        if q_max is not None:                      # stop quoting the side that adds risk
            p_bid = np.where(q >= q_max, 0.0, p_bid)
            p_ask = np.where(q <= -q_max, 0.0, p_ask)
        hit_b = rng.random(n_paths) < p_bid
        hit_a = rng.random(n_paths) < p_ask
        q += hit_b.astype(float) - hit_a
        cash += np.where(hit_a, ask, 0.0) - np.where(hit_b, bid, 0.0)
        n_fill = hit_b.astype(float) + hit_a
        fills += n_fill
        cash -= fee * n_fill
        # adverse selection: an informed seller hit our bid -> price drops, and vice versa
        informed_move = (rng.random(n_paths) < informed) * jump
        s += informed_move * (hit_a.astype(float) - hit_b)
        s += sigma * np.sqrt(dt) * np.where(rng.random(n_paths) < 0.5, 1, -1)
    pnl = cash + q * s
    return np.mean(spreads), pnl, q, fills


def row(name, out):
    spr, pnl, q, fills = out
    print(f"{name:<28}{spr:>7.2f}{pnl.mean():>9.1f}{pnl.std():>8.1f}"
          f"{np.abs(q).max():>7.0f}{fills.mean():>8.0f}")


print(f"{'case':<28}{'spread':>7}{'mean':>9}{'std':>8}{'max|q|':>7}{'fills':>8}")
for g in (0.01, 0.1, 1.0):                      # the gamma table in section 9
    out = run(g)
    row(f"AS gamma={g}", out)
    row(f"  symmetric, same spread", run(g, symmetric_spread=out[0]))
print("-- adverse selection: 30% of fills followed by a 0.5 move against us")
row("AS gamma=0.1", run(0.1, informed=0.3, jump=0.5))
row("  symmetric 1.49", run(0.1, symmetric_spread=1.49, informed=0.3, jump=0.5))
print("-- inventory cap and fees (gamma=0.1)")
row("AS, |q| <= 5", run(0.1, q_max=5))
row("AS, fee 0.02 per fill", run(0.1, fee=0.02))
row("AS, rebate 0.02 per fill", run(0.1, fee=-0.02))
```
```text
(gamma table: see section 9)
-- adverse selection: 30% of fills followed by a 0.5 move against us
AS gamma=0.1                   1.49     58.8     6.8     10      97
  symmetric 1.49               1.49     57.7    18.9     33      92
-- inventory cap and fees (gamma=0.1)
AS, |q| <= 5                   1.49     64.8     6.4      5      97
AS, fee 0.02 per fill          1.49     63.0     6.3     10      97
AS, rebate 0.02 per fill       1.49     66.9     6.6     10      97
```

Lợi nhuận trung bình giảm khoảng 6 với maker AS và hơn 10 với bot đối xứng, còn độ lệch chuẩn PnL của bot đối xứng vọt lên 18.9 — dòng lệnh có thông tin đẩy nó vào đúng những vị thế sau đó bị lỗ. Maker thật chống lại bằng tín hiệu ngắn hạn (mất cân bằng sổ lệnh, microprice ở topic 24, biến động trên các sàn tương quan) để dời giá báo *trước khi* dòng lệnh có thông tin tới, và rút giá báo quanh thời điểm có tin.

### Giới hạn inventory

Giới hạn cứng `|q| ≤ q_max` (ngừng báo phía làm tăng rủi ro) ở đây gần như không tốn gì: giới hạn ở 5 hầu như không đổi PnL trung bình. Trong production nó là bắt buộc, cùng với giới hạn notional và giới hạn lỗ (topic 38).

### Phí, rebate và tick size

Mỗi lần khớp trả hoặc nhận phí. Với ~97 lần khớp mỗi phiên, phí 0.02 mỗi lần tốn khoảng 1.9 PnL (65.0 → 63.0) và rebate cùng mức thì cộng lại chừng ấy. Sổ lệnh thật còn có **tick size**: giá báo phải làm tròn theo lưới, và một spread lý thuyết "hẹp" có thể bị làm tròn thành một tick, nơi bạn xếp hàng sau tất cả mọi người.

### Độ trễ và vị trí trong hàng đợi

Mô hình giả định bạn cập nhật giá báo liên tục miễn phí. Bot thật gửi lệnh cancel/replace mất thời gian; một giá báo cũ sau cú nhảy giá sẽ bị **picked off** (bị người khác "nhặt"). Đứng đầu hàng đợi ở một mức giá quan trọng ngang với chính mức giá (topic 24). Sàn cũng áp giới hạn tốc độ gửi message.

Các nghiên cứu sau lấp một số khoảng trống — Guéant, Lehalle và Fernandez-Tapia (2013) giải một phiên bản có giới hạn inventory — và các bot mã nguồn mở như Hummingbot có sẵn chiến lược kiểu AS để bạn đọc.

## 11. Xây dựng bot market making

```text
  market data (WS book + trades)        own orders & fills (private WS)
            |                                       |
            v                                       v
   [book builder] -> mid, microprice, σ̂     [position keeper] -> q, cash, PnL
            \                                       /
             v                                     v
              [quote engine]  r = s − q·γ·σ²·(T−t), spread, tick rounding
                     |
                     v
              [risk gate]  |q| ≤ q_max, notional, loss limit, price collar, stale-data check
                     |
                     v
              [order manager]  cancel/replace, client order ids, rate limits
                     |
                     v
                  exchange
```

Quy tắc thực tế:

| Quy tắc | Vì sao |
|---|---|
| Chỉ báo giá lại khi giá mục tiêu dịch ≥ 1 tick | Tiết kiệm quota message; tránh mất vị trí hàng đợi vô ích |
| Rút giá báo khi dữ liệu thị trường cũ hoặc bị hổng | Giá báo dựa trên mid cũ là quyền chọn miễn phí cho người khác (topic 32) |
| Vị thế lấy từ lệnh khớp, đối soát với sàn | Mất message khớp lệnh làm q sai, kéo theo mọi skew đều sai (topic 37) |
| Kill switch: huỷ hết khi chạm giới hạn lỗ hoặc mất kết nối | Kịch bản 3 giờ sáng (topic 38) |
| Coi `T` là khung thời gian cuốn chiếu (một phiên, hoặc một cửa sổ cố định) | Crypto giao dịch 24/7, không có điểm kết thúc phiên tự nhiên |

> **Góc phỏng vấn:** "Market maker của bạn lãi trong mô phỏng nhưng lỗ khi chạy live. Bạn kiểm tra gì?" Adverse selection (lệnh khớp có bị theo sau bởi biến động ngược không?), độ trễ (giá báo cũ bị nhặt), phí và làm tròn tick, vị trí hàng đợi, và liệu mô hình khớp lệnh của simulator có quá hào phóng không.

## 12. Bài tập thực hành

### Bài 1 — Tính giá báo bằng tay

`s = 50`, `q = −4`, `γ = 0.05`, `σ = 1`, `T − t = 0.5`, `k = 2`. Tính r, spread, bid và ask.

**Đáp án:**

```text
r      = 50 − (−4) · 0.05 · 1 · 0.5 = 50 + 0.1 = 50.1
spread = 0.05 · 1 · 0.5 + (2 / 0.05) · ln(1 + 0.05 / 2)
       = 0.025 + 40 · 0.024693 = 0.025 + 0.98772 = 1.0127
bid = 50.1 − 0.50636 = 49.5936      ask = 50.1 + 0.50636 = 50.6064
```

Chạy `as_quotes(50.0, -4, 0.5, T=1.0, sigma=1.0, gamma=0.05, k=2.0)` in ra `r=50.1000 spread=1.0127 bid=49.5936 ask=50.6064`. Inventory âm (short), nên giá báo dời lên và bid là phía háo hức.

### Bài 2 — Các giới hạn

Với `k = 1.5`, spread tiến tới đâu (a) khi γ → 0, (b) khi t → T với γ = 0.1?

**Đáp án:** (a) `(2/γ)·ln(1+γ/k) → 2/k = 1.333` và thành phần inventory biến mất; với γ = 0.01 thành phần dòng lệnh đã là 1.329. (b) thành phần inventory `γσ²(T−t)` → 0, còn lại `20 · ln(1.0667) = 1.291`.

### Bài 3 — Hạch toán PnL

Mid bắt đầu ở 100. Bạn mua 2 đơn vị ở 99.30 và bán 1 ở 100.70. Cuối kỳ mid là 98.00. PnL bao nhiêu, và chia thành ăn spread và lỗ inventory thế nào?

**Đáp án:** tiền mặt = −2 · 99.30 + 100.70 = −97.90; inventory 1 đơn vị định giá 98.00 → PnL = −97.90 + 98.00 = **+0.10**. Tách ra: một vòng khớp đủ hai chiều kiếm 1.40; đơn vị còn lại mua ở 99.30 nay định giá 98.00, lỗ 1.30. 1.40 − 1.30 = 0.10.

### Bài 4 — Dự đoán tác động của phí

Lần chạy AS khớp khoảng 97 lần mỗi đường với PnL trung bình 65.0. Dự đoán PnL trung bình khi có phí maker 0.02 mỗi lần khớp, rồi so với mô phỏng.

**Đáp án:** 65.0 − 97 · 0.02 ≈ 65.0 − 1.94 = **63.1**; mô phỏng in ra 63.0. Phí tăng theo số lần khớp, không theo lợi nhuận — chiến lược có lãi mỏng mỗi lần khớp có thể bị một bậc phí xoá sạch.

### Bài 5 — Hiệu chỉnh k bằng tay

Treo cách mid 0.5 bạn được khớp 50 lần mỗi đơn vị thời gian; treo cách 1.0 thì được 25 lần. Tìm k và A.

**Đáp án:** `25 / 50 = exp(−k · 0.5)` → `k = ln 2 / 0.5 = 1.386`. Rồi `A = 50 · exp(1.386 · 0.5) = 50 · 2 = 100`.

### Bài 6 — Tìm lỗi

Bộ báo giá của một đồng đội tính `r = s + q * gamma * sigma**2 * tau`. Mọi thứ khác giống simulator ở mục 8. Dự đoán chuyện gì xảy ra, rồi chạy thử.

**Đáp án:** skew bị sai dấu: khi long, bot lại *nâng* giá báo, mua hăng hơn và bán ít hơn. Inventory chạy mất kiểm soát thay vì quay về 0:

```text
strategy   avg spread  mean PnL  std PnL  mean q_T  std q_T
inventory        1.49   -2283.9    290.2     12.91    192.7
symmetric        1.49      68.2     13.8     -0.20      8.6
```

PnL trung bình −2,284 với std inventory 193 so với 2.9 khi đúng dấu. Một unit test kiểu "khi q > 0, ask phải gần mid hơn bid" sẽ bắt được lỗi này trước khi ship.

### Bài 7 — Phỏng vấn: giải thích kết quả

"Trong mô phỏng bot đối xứng lãi nhiều hơn. Vậy sao ai đó lại dùng AS?"

**Đáp án:** khoảng 3 lợi nhuận trung bình nhiều hơn của bot đối xứng phải trả bằng độ lệch chuẩn PnL gấp đôi và độ phân tán inventory gấp ba. Tính trên mỗi đơn vị rủi ro, AS tốt hơn hẳn (65.0/6.5 ≈ 10 so với 68.2/13.8 ≈ 5) và cần ít vốn hơn; khi có adverse selection, bot đối xứng còn mất luôn lợi thế trung bình (57.7 so với 58.8).

## 13. Tóm tắt

- Market maker kiếm **spread capture** và chịu rủi ro **inventory** cùng **adverse selection**; phí có thể cộng hoặc trừ.
- Báo giá đối xứng ngây thơ để inventory đi random walk; **skew** giá báo ngược chiều inventory kéo nó về.
- Mô hình AS: mid `dS = σ dW`, hữu dụng CARA với mức ngại rủi ro **γ**, cường độ khớp `λ(δ) = A·exp(−kδ)`.
- **Giá bảo lưu** `r = s − q·γ·σ²·(T−t)`; **spread** `γ·σ²·(T−t) + (2/γ)·ln(1+γ/k)`, báo quanh r.
- Mô phỏng tái hiện bài báo: lợi nhuận trung bình hơi thấp hơn bot đối xứng, độ biến động PnL bằng một nửa, inventory chặt hơn nhiều.
- Bot thật bổ sung tín hiệu chống adverse selection, giới hạn inventory, phí và làm tròn tick, xử lý độ trễ và kill switch.

### Thuật ngữ chính

| Thuật ngữ | Nghĩa dễ hiểu |
|---|---|
| Market maker | Người liên tục báo cả giá mua lẫn giá bán |
| Spread capture | Lãi từ mua ở bid và bán ở ask |
| Inventory risk | Lỗ do giữ vị thế trong khi giá biến động |
| Adverse selection | Bị khớp chủ yếu bởi người biết nhiều hơn bạn |
| Reservation price | Định giá riêng của bạn cho tài sản, tính theo inventory đang giữ |
| Risk aversion (γ) | Mức bạn "phạt" phương sai của PnL |
| Order-arrival decay (k) | Tốc độ xác suất khớp giảm khi giá báo rời xa mid |
| Skew | Dời cả hai giá báo để nghiêng ngược chiều inventory |
| Picked off | Giá báo cũ bị khớp sau khi giá thị trường đã chạy |

### Đọc thêm

- M. Avellaneda & S. Stoikov, "High-frequency trading in a limit order book", *Quantitative Finance* 8(3), 2008.
- O. Guéant, C.-A. Lehalle & J. Fernandez-Tapia, "Dealing with the inventory risk: a solution to the market making problem", *Mathematics and Financial Economics*, 2013.

Tiếp theo: topic 31 chuyển sang các ý tưởng của Marcos López de Prado để làm machine learning trên dữ liệu tài chính mà không tự lừa mình.
