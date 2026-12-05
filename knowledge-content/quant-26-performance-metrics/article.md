# Chỉ số hiệu suất: PnL, Sharpe, Drawdown

## 1. Vì sao chỉ số hiệu suất quan trọng với quant developer

Sáng thứ Hai, portfolio manager hỏi: "Sharpe của chiến lược BTC basis từ lúc chạy là bao nhiêu?" Ba người trả lời. Researcher nói 2.4 (lấy từ notebook backtest). Hệ thống risk nói 1.6. Dashboard của bạn nói 1.9. Không ai nói dối: researcher annualise bằng 252 ngày cho một thị trường chạy 24/7 và bỏ qua phí, hệ thống risk dùng return theo tuần và có trừ lãi suất phi rủi ro, còn dashboard của bạn gộp cả giai đoạn paper trading.

Quant developer thường sở hữu đoạn code biến các lần khớp và giá thành **PnL**, PnL thành **return**, và return thành các chỉ số quyết định một chiến lược được cấp thêm vốn hay bị tắt. Code đó phải đúng, nhất quán và có tài liệu, vì các con số được so sánh giữa các chiến lược, các desk và qua nhiều năm.

Học xong chủ đề này, bạn tính được PnL từ các lần khớp, annualise đúng (252 hay 365), tính Sharpe, Sortino, drawdown, Calmar, hit rate, profit factor và turnover bằng pandas, và giải thích được vì sao Sharpe từ một hai năm dữ liệu rất bất định.

> **Không phải lời khuyên đầu tư.** Mọi chiến lược ở đây đều là mô phỏng. Một chỉ số backtest đẹp không phải là lời hứa về lợi nhuận tương lai.

---

## 2. PnL: đã chốt, chưa chốt, mark-to-market, phí

**PnL** (profit and loss, lãi lỗ) là số tiền kiếm được hoặc mất đi. Nó có hai phần:

- **PnL đã chốt** (realised): được khoá lại khi đóng (một phần) vị thế.
- **PnL chưa chốt** (unrealised): lãi/lỗ trên vị thế còn đang giữ, định giá theo **mark price** hiện tại. Việc định giá lại vị thế mở theo giá hiện tại gọi là **mark-to-market** (MTM).

Tổng PnL = đã chốt + chưa chốt − phí (− funding, phí vay và các chi phí nắm giữ khác, nếu có).

Ví dụ tính tay. Bạn giao dịch một hợp đồng:

| Lần khớp | Chiều | SL | Giá |
|---|---|---|---|
| 1 | mua | 2 | 100 |
| 2 | mua | 1 | 106 |
| 3 | bán | 2 | 110 |

Mark price hiện là 104 và mỗi lần khớp trả phí 10 bps notional. Theo phương pháp **giá vốn bình quân** (average cost), giá vốn sau hai lần mua là (2 × 100 + 106) / 3 = 102. Bán 2 ở 110 chốt được 2 × (110 − 102) = 16. Đơn vị còn lại được mark ở 104: chưa chốt = 1 × (104 − 102) = 2. Phí = 0.001 × (200 + 106 + 220) = 0.526.

```python
# Average-cost PnL from a list of fills, with fees and a mark-to-market price
fills = [            # (side, qty, price)
    ("buy", 2, 100.0),
    ("buy", 1, 106.0),
    ("sell", 2, 110.0),
]
fee_rate = 0.001     # 10 bps of notional per fill
mark = 104.0         # current mark price

pos, avg_cost, realised, fees = 0, 0.0, 0.0, 0.0
for side, qty, px in fills:
    fees += qty * px * fee_rate
    if side == "buy":
        avg_cost = (avg_cost * pos + px * qty) / (pos + qty)
        pos += qty
    else:
        realised += qty * (px - avg_cost)
        pos -= qty

unrealised = pos * (mark - avg_cost)
print(f"position {pos} @ avg cost {avg_cost:.2f}")
print(f"realised   {realised:7.3f}")
print(f"unrealised {unrealised:7.3f}")
print(f"fees       {-fees:7.3f}")
print(f"total PnL  {realised + unrealised - fees:7.3f}")
```

```text
position 1 @ avg cost 102.00
realised    16.000
unrealised   2.000
fees        -0.526
total PnL   17.474
```

Vòng lặp đơn giản này chỉ xử lý vị thế long bị giảm bớt, không bao giờ đảo sang short; một PnL engine thật phải xử lý đảo chiều, short và nhiều sản phẩm. Để ý thêm: với **FIFO** (vào trước ra trước), lệnh bán đóng hai đơn vị mua ở 100: đã chốt = 20 và chưa chốt = 1 × (104 − 106) = −2. Cách chia thay đổi, **tổng vẫn như nhau** (18 trước phí). Kế toán và thuế quan tâm tới cách chia; hiệu suất chiến lược quan tâm tới tổng.

> **Hiểu lầm thường gặp:** "Chúng tôi chỉ tính PnL đã chốt, nên không cần giá cho vị thế mở." Khi đó một chiến lược không bao giờ đóng lệnh lỗ sẽ trông như lãi mãi mãi. Hiệu suất luôn được đo trên PnL **tổng, đã mark-to-market**.

---

## 3. Return: đơn giản, log và lãi kép

PnL tính bằng đô khó so sánh giữa các chiến lược có quy mô khác nhau, nên ta đổi nó thành **return** (tỉ suất lợi nhuận) trên vốn:

`r_t = PnL_t / capital_(t−1)`   hoặc, từ đường equity, `r_t = equity_t / equity_(t−1) − 1`

Hai loại return:

| | Return đơn giản | Log return |
|---|---|---|
| Công thức | `P_t / P_(t−1) − 1` | `ln(P_t / P_(t−1))` |
| Theo thời gian | **nhân dồn** (lãi kép): `(1+r1)(1+r2)… − 1` | **cộng dồn**: `l1 + l2 + …` |
| Giữa các tài sản trong danh mục | cộng có trọng số | không cộng được |

Ví dụ tính tay: +10% rồi −10% không bằng không. 1.10 × 0.90 = 0.99, tức lỗ 1%.

```python
import numpy as np

r = np.array([0.10, -0.10])                  # +10% then -10%
print("arithmetic mean   :", r.mean())
print("compounded total  :", round(np.prod(1 + r) - 1, 4))
log_r = np.log1p(r)
print("sum of log returns:", round(log_r.sum(), 4),
      "-> total", round(np.expm1(log_r.sum()), 4))

# Volatility drag: same average daily return, different volatility
rng = np.random.default_rng(42)
z = rng.standard_normal(252 * 10)
z = (z - z.mean()) / z.std()                  # exact mean 0, std 1
for vol in [0.01, 0.02, 0.03]:
    daily = 0.0005 + vol * z
    growth = np.prod(1 + daily) ** (252 / len(daily)) - 1
    print(f"daily vol {vol:.0%}: mean*252 = {daily.mean() * 252:5.1%}, "
          f"compound growth/yr = {growth:5.1%}")
```

```text
arithmetic mean   : 0.0
compounded total  : -0.01
sum of log returns: -0.0101 -> total -0.01
daily vol 1%: mean*252 = 12.6%, compound growth/yr = 12.0%
daily vol 2%: mean*252 = 12.6%, compound growth/yr =  7.8%
daily vol 3%: mean*252 = 12.6%, compound growth/yr =  1.2%
```

Phần thứ hai cho thấy **volatility drag** (lực kéo của biến động): ba chuỗi return có cùng return trung bình ngày nhưng tăng trưởng rất khác nhau. Tăng trưởng kép xấp xỉ `mean − σ²/2` mỗi kỳ, nên trung bình cộng phóng đại số tiền nhà đầu tư thực sự kiếm được, và khoảng chênh tăng theo volatility. Vì vậy báo cáo thường có cả trung bình annualise (dùng trong Sharpe) lẫn **CAGR** (tốc độ tăng trưởng kép hằng năm, thứ tiền thực sự đã làm được).

---

## 4. Annualise: chọn đúng số kỳ

Chỉ số được quy ra theo năm để so sánh các chiến lược có tần suất dữ liệu khác nhau. Nếu return giữa các kỳ độc lập với nhau:

- trung bình năm ≈ trung bình mỗi kỳ × N
- volatility năm ≈ độ lệch chuẩn mỗi kỳ × sqrt(N)
- Sharpe năm ≈ Sharpe mỗi kỳ × sqrt(N)

trong đó N là số kỳ **trong một năm của thị trường đó**:

| Dữ liệu | N | Ghi chú |
|---|---|---|
| Ngày, cổ phiếu/futures | 252 | Ngày giao dịch, không phải ngày lịch |
| Ngày, crypto | 365 | Giao dịch mọi ngày, kể cả cuối tuần |
| Tuần | 52 | |
| Tháng | 12 | |
| Giờ, crypto | 24 × 365 = 8,760 | |
| Giờ, phiên chính cổ phiếu Mỹ | khoảng 6.5 × 252 ≈ 1,638 | Tuỳ cách xử lý nến mở/đóng cửa |

Phương sai tăng theo thời gian (`σ²·N`), nên volatility tăng theo `sqrt(N)`. Ví dụ: std ngày 1% → volatility năm ≈ 1% × sqrt(252) ≈ 15.9%.

> **Hiểu lầm thường gặp:** "Annualise chỉ là nhân với 252." Trung bình tăng theo N, volatility tăng theo sqrt(N). Nhân Sharpe ngày với 252 thay vì sqrt(252) là bạn thổi phồng nó gần 16 lần.

Quy tắc `sqrt(N)` giả định return không tự tương quan (autocorrelation). Nếu có (giá cũ, làm mượt, xu hướng chậm), annualise từ dữ liệu ngày sẽ cho kết quả sai, như mục 12 cho thấy.

---

## 5. Sharpe ratio

**Sharpe ratio** đo lợi nhuận trên mỗi đơn vị rủi ro tổng:

`Sharpe = mean(r − r_f) / std(r − r_f) × sqrt(N)`

trong đó `r_f` là lãi suất phi rủi ro mỗi kỳ. Với chiến lược long/short tự tài trợ hoặc futures, người ta thường đặt `r_f` = 0; với quỹ long-only dùng đủ vốn, trừ lãi suất T-bill hoặc tương đương. Luôn ghi rõ bạn chọn cách nào.

Tính tay năm return ngày: 1%, −0.5%, 0.5%, 2%, −1%.

- Trung bình = (1 − 0.5 + 0.5 + 2 − 1) / 5 = 0.4%
- Độ lệch so với trung bình: 0.6, −0.9, 0.1, 1.6, −1.4; tổng bình phương là 5.7
- Phương sai mẫu = 5.7 / 4 = 1.425, std = 1.194%
- Sharpe ngày = 0.4 / 1.194 = 0.335; annualise = 0.335 × sqrt(252) = 5.32

Sharpe 5.32 từ năm ngày chẳng có ý nghĩa gì (mục 12 cho thấy độ bất định rộng thế nào), nhưng phép tính thì như nhau với mọi độ dài.

Cách đọc thô Sharpe năm của một chiến lược sau chi phí, theo cách người làm nghề hay nói: dưới 0.5 là yếu, quanh 1 là ổn, từ 2 trở lên là mạnh và nên khiến bạn đi tìm bug và look-ahead trước đã. Đây là quy ước, không phải định luật; một market maker tần suất cao và một danh mục factor tái cân bằng hằng tháng sống trên những thang đo rất khác nhau.

Điều Sharpe **không** cho bạn biết:

- Nó coi biến động chiều lên và chiều xuống như nhau.
- Nó bỏ qua **hình dạng** phân phối: một chiến lược thỉnh thoảng lỗ rất lớn có thể có Sharpe đẹp cho tới khi cú lỗ tới.
- Nó không nói gì về **drawdown** hay bạn sẽ "chìm" bao lâu.

> **Góc phỏng vấn:** "Hai chiến lược cùng Sharpe 1.5. Một cái lãi 30%/năm với vol 20%, cái kia lãi 3% với vol 2%. Cái nào tốt hơn?" Có đòn bẩy thì bạn có thể phóng to cái thứ hai, nên Sharpe là phép so sánh công bằng hơn, *nếu* có đòn bẩy và chi phí, capacity, rủi ro đuôi tương đương. Hãy nêu các điều kiện đó.

---

## 6. Sortino ratio: chỉ phạt phần đi xuống

**Sortino ratio** thay độ lệch chuẩn bằng **downside deviation** (độ lệch phía dưới), chỉ tính các return thấp hơn một ngưỡng (thường là 0):

`downside_dev = sqrt( mean( min(r − target, 0)² ) )`
`Sortino = mean(r − target) / downside_dev × sqrt(N)`

Với năm return ở trên và ngưỡng 0: phần hụt là 0, −0.5, 0, 0, −1. Bình phương: 0.25 + 1 = 1.25; chia cho cả 5 quan sát = 0.25; căn bậc hai = 0.5%. Sortino ngày = 0.4 / 0.5 = 0.8, annualise là 12.7.

```python
import numpy as np
import pandas as pd

r = pd.Series([0.01, -0.005, 0.005, 0.02, -0.01])
sr_d = r.mean() / r.std()                      # pandas std uses ddof=1
down = np.sqrt((np.minimum(r, 0) ** 2).mean())
print(f"mean {r.mean():.4f}  std {r.std():.5f}  daily Sharpe {sr_d:.3f}  "
      f"annualised {sr_d * np.sqrt(252):.2f}")
print(f"downside dev {down:.4f}  daily Sortino {r.mean() / down:.2f}  "
      f"annualised {r.mean() / down * np.sqrt(252):.1f}")
```

```text
mean 0.0040  std 0.01194  daily Sharpe 0.335  annualised 5.32
downside dev 0.0050  daily Sortino 0.80  annualised 12.7
```

Một bug hay gặp là tính downside deviation bằng `r[r < 0].std()`: nó chỉ chia cho số ngày lỗ và đo độ phân tán của các khoản lỗ quanh trung bình *của chính chúng*, không phải khoảng cách dưới 0. Các thư viện cũng khác nhau ở điểm này, nên khi so Sortino với hệ thống khác, hãy kiểm tra công thức chính xác.

---

## 7. Drawdown: sâu bao nhiêu và kéo dài bao lâu

**Drawdown** là mức sụt của đường equity so với đỉnh trước đó:

`drawdown_t = equity_t / max(equity_0..t) − 1`

- **Max drawdown** (MDD) là drawdown âm nhất trong giai đoạn.
- **Thời gian drawdown** (drawdown duration) là khoảng thời gian equity nằm dưới một đỉnh cũ (thời gian **chìm dưới nước**, under water); thời gian hồi phục là một phần của nó.

Tính tay, equity: 100, 110, 99, 105, 120, 90, 95.

```text
equity   100   110    99   105   120    90    95
peak     100   110   110   110   120   120   120
dd        0%    0%  -10%  -4.5%   0%  -25%  -20.8%
```

Max drawdown là −25% (từ 120 xuống 90). Để ý rằng muốn gỡ khoản lỗ 25% bạn cần lãi +33% (1 / 0.75 − 1): lỗ và hồi phục không đối xứng.

Trong pandas chỉ cần hai dòng: `peak = equity.cummax()` và `dd = equity / peak - 1`. Thời gian drawdown cần thêm chút công: đánh dấu những ngày `dd < 0`, gom các chuỗi liên tiếp và lấy chuỗi dài nhất (xem hàm `perf_metrics` ở mục 11).

Drawdown là chỉ số người ta *cảm nhận* được. Nhà đầu tư và risk manager đặt giới hạn trên nó ("giảm rủi ro một nửa ở −10%, dừng ở −20%"), và thời gian chìm dài thường là thứ khiến một chiến lược bị tắt, dù Sharpe vẫn ổn.

> **Tự làm thử:** mô phỏng 1,000 đường return ngày dài ba năm với Sharpe năm thật là 1.0 và xem phân phối của max drawdown. Với vol năm 15%, bao nhiêu phần trăm số đường tệ hơn −20%?

---

## 8. CAGR và Calmar ratio

**CAGR** (compound annual growth rate) là mức tăng trưởng cố định mỗi năm biến equity đầu kỳ thành equity cuối kỳ:

`CAGR = (equity_end / equity_start)^(1 / years) − 1`

Ví dụ: 100 tăng lên 133.8 trong 3 năm → 1.338^(1/3) − 1 ≈ 10.2% một năm.

**Calmar ratio** so tăng trưởng với nỗi đau:

`Calmar = CAGR / |max drawdown|`

Định nghĩa gốc của Terry Young dùng cửa sổ 36 tháng; nhiều công cụ tính trên toàn bộ backtest. Cùng tên, khác số: hãy ghi rõ cửa sổ. Calmar 0.5 nghĩa là drawdown tệ nhất gấp đôi mức lãi một năm điển hình, tức là nói với nhà đầu tư "hãy chuẩn bị có lúc trả lại hai năm lợi nhuận".

Max drawdown có một điểm yếu thống kê: nó là một sự kiện tệ nhất duy nhất, và nó **tăng theo độ dài mẫu** (càng nhiều thời gian, càng nhiều cơ hội gặp chuỗi xấu). Chỉ so Calmar giữa các giai đoạn dài bằng nhau.

---

## 9. Thống kê theo lệnh: hit rate, profit factor, expectancy

Chỉ số trên chuỗi return trả lời "dòng PnL tốt tới đâu". Chỉ số trên từng **lệnh** (từ lúc vào tới lúc ra) trả lời "chiến lược kiếm tiền bằng cách nào":

- **Hit rate** (tỉ lệ thắng): tỉ lệ lệnh có PnL dương.
- **Lãi trung bình / lỗ trung bình**, và tỉ số giữa chúng (**payoff ratio**).
- **Profit factor** = tổng lãi / tổng lỗ (tổng các lệnh thắng / trị tuyệt đối tổng các lệnh thua). Lớn hơn 1 nghĩa là có lãi trước mọi thứ khác.
- **Expectancy** (kỳ vọng) = PnL trung bình mỗi lệnh = hit rate × lãi TB − (1 − hit rate) × lỗ TB.

Mười lệnh: +120, −80, +45, −60, +200, −30, −90, +60, +15, −50.

```python
import pandas as pd

trades = pd.Series([120, -80, 45, -60, 200, -30, -90, 60, 15, -50])
wins, losses = trades[trades > 0], trades[trades < 0]
print(f"hit rate {len(wins) / len(trades):.0%}  avg win {wins.mean():.0f}  "
      f"avg loss {losses.mean():.0f}  profit factor {wins.sum() / -losses.sum():.2f}  "
      f"expectancy {trades.mean():.0f}")
```

```text
hit rate 50%  avg win 88  avg loss -62  profit factor 1.42  expectancy 13
```

Tính tay: tổng thắng 440, tổng thua 310; 440 / 310 = 1.42; expectancy = (440 − 310) / 10 = 13.

Riêng hit rate thì vô nghĩa. Chiến lược trend-following thường thắng chưa tới một nửa số lệnh nhưng vẫn lãi vì lãi trung bình lớn hơn nhiều so với lỗ trung bình; chiến lược mean-reversion thường thắng phần lớn số lệnh nhưng có thể bị vài lệnh lỗ lớn làm tổn thương nặng. Luôn đọc hit rate cùng với payoff ratio.

---

## 10. Turnover, thời gian nắm giữ và capacity

**Turnover** đo lượng giao dịch so với vốn. Có hai quy ước, nên luôn nói rõ bạn dùng cái nào:

- **Hai chiều** (two-sided): `sum(|trade notional|) / capital` (đếm cả mua lẫn bán).
- **Một chiều** (one-sided): một nửa con số trên, đại khái "bao nhiêu phần danh mục đã được thay mới".

Ví dụ: với vốn $10M, chiến lược giao dịch $4M notional mỗi ngày (mua + bán). Turnover hai chiều mỗi ngày = 0.4; một chiều = 0.2, nên **thời gian nắm giữ** trung bình khoảng 1 / 0.2 = 5 ngày.

Turnover biến chi phí mỗi lệnh thành chi phí mỗi năm. Với chi phí 5 bps mỗi chiều (chủ đề 25): 0.4 × 5 bps × 252 = 504 bps, tức **5% chi phí kéo lùi mỗi năm**. Một chiến lược lãi gộp 6% khi đó gần như hoà.

**Capacity** là lượng vốn chiến lược chạy được trước khi chi phí (chủ yếu là market impact) ăn hết lợi thế. Turnover cao và thị trường mỏng nghĩa là capacity thấp. Hãy báo cáo nó dưới dạng một đường cong (Sharpe ròng ở $1M, $10M, $100M) từ mô hình chi phí có tính size, không phải một con số.

---

## 11. Mọi chỉ số từ một chuỗi return trong pandas

Đây là một hàm gọn tính mọi thứ ở trên từ một chuỗi return **ròng** theo kỳ. Dữ liệu là ba năm return ngày mô phỏng có đuôi dày (Student-t) với Sharpe năm thật khoảng 1.27 (trung bình 0.08% và std 1% mỗi ngày).

```python
import numpy as np
import pandas as pd

def perf_metrics(r: pd.Series, periods: int = 252, rf: float = 0.0) -> dict:
    """Performance metrics from a series of periodic simple returns (net of fees)."""
    ex = r - rf / periods                                  # excess return per period
    equity = (1 + r).cumprod()
    years = len(r) / periods
    cagr = equity.iloc[-1] ** (1 / years) - 1
    vol = r.std() * np.sqrt(periods)
    sharpe = ex.mean() / ex.std() * np.sqrt(periods)
    downside = np.sqrt((np.minimum(ex, 0) ** 2).mean()) * np.sqrt(periods)
    sortino = ex.mean() * periods / downside
    peak = equity.cummax()
    dd = equity / peak - 1
    max_dd = dd.min()
    underwater = dd < 0                                    # longest run below a peak
    runs = underwater.groupby((~underwater).cumsum()).sum()
    gains, losses = r[r > 0].sum(), -r[r < 0].sum()
    return {
        "total_return": equity.iloc[-1] - 1,
        "cagr": cagr,
        "ann_vol": vol,
        "sharpe": sharpe,
        "sortino": sortino,
        "max_drawdown": max_dd,
        "max_dd_days": int(runs.max()),
        "calmar": cagr / abs(max_dd),
        "hit_rate": (r > 0).mean(),
        "profit_factor": gains / losses,
    }

rng = np.random.default_rng(42)
days = pd.bdate_range("2023-01-02", periods=756)          # ~3 years of weekdays
r = pd.Series(0.0008 + 0.01 * rng.standard_t(4, len(days)) / np.sqrt(2), index=days)

for k, v in perf_metrics(r).items():
    print(f"{k:14s} {v:8.3f}")
```

```text
total_return      0.338
cagr              0.102
ann_vol           0.166
sharpe            0.666
sortino           0.952
max_drawdown     -0.213
max_dd_days     130.000
calmar            0.477
hit_rate          0.538
profit_factor     1.128
```

Ghi chú:

- Sharpe *thật* của mô phỏng khoảng 1.27, vậy mà ba năm dữ liệu đo được **0.67**. Cùng code, cùng chiến lược, khác vận may. Mục 12 lượng hoá điều này.
- `max_dd_days` đếm số ngày giao dịch bị chìm: 130 ngày, khoảng nửa năm.
- Hit rate và profit factor ở đây tính trên **return ngày**, không phải trên lệnh. Cả hai quy ước đều tồn tại; hãy ghi nhãn.
- `t(4) / sqrt(2)` cho phương sai bằng 1 (Student-t với 4 bậc tự do có phương sai 2), nên std ngày là 1% với đuôi dày hơn phân phối chuẩn.

Trong production, một hàm như vậy nên cấp số cho cả dashboard lẫn báo cáo research, với các quy ước (N, `r_f`, ngưỡng Sortino, hit rate theo ngày hay theo lệnh) ghi trong docstring.

---

## 12. Cạm bẫy: chỉ số bị thổi phồng thế nào

```python
import numpy as np
import pandas as pd

rng = np.random.default_rng(42)

# 1) Crypto trades every day: 365 periods, not 252
r = pd.Series(rng.normal(0.002, 0.03, 365 * 3))           # 3 years of daily crypto returns
sr = r.mean() / r.std()
print(f"crypto Sharpe with sqrt(252): {sr * np.sqrt(252):.2f}  "
      f"with sqrt(365): {sr * np.sqrt(365):.2f}")

# 2) Stale, smoothed marks (e.g. an illiquid asset priced as a 3-day average)
true = pd.Series(rng.normal(0.0004, 0.01, 2520))
smooth = true.rolling(3).mean().dropna()                  # reported returns
for name, x in [("true", true), ("smoothed", smooth)]:
    d = x.mean() / x.std() * np.sqrt(252)
    m = x.groupby(np.arange(len(x)) // 21).sum()          # ~monthly sums
    mo = m.mean() / m.std() * np.sqrt(12)
    print(f"{name:8s} Sharpe from daily: {d:5.2f}   from monthly: {mo:5.2f}   "
          f"lag-1 autocorr: {x.autocorr():5.2f}")

# 3) How noisy is a Sharpe ratio? Lo (2002) approximation for iid returns
for years, sr_ann in [(1, 1.0), (3, 1.0), (10, 1.0)]:
    T = 252 * years
    sr_d = sr_ann / np.sqrt(252)
    se_ann = np.sqrt((1 + 0.5 * sr_d ** 2) / T) * np.sqrt(252)
    print(f"{years:2d} years, Sharpe {sr_ann}: standard error {se_ann:.2f} "
          f"-> 95% CI {sr_ann - 1.96 * se_ann:5.2f} to {sr_ann + 1.96 * se_ann:4.2f}")
```

```text
crypto Sharpe with sqrt(252): 0.65  with sqrt(365): 0.78
true     Sharpe from daily:  0.47   from monthly:  0.45   lag-1 autocorr:  0.02
smoothed Sharpe from daily:  0.81   from monthly:  0.46   lag-1 autocorr:  0.67
 1 years, Sharpe 1.0: standard error 1.00 -> 95% CI -0.96 to 2.96
 3 years, Sharpe 1.0: standard error 0.58 -> 95% CI -0.13 to 2.13
10 years, Sharpe 1.0: standard error 0.32 -> 95% CI  0.38 to 1.62
```

Ba khối code cho thấy:

1. **Sai N.** Cùng một chuỗi crypto cho 0.65 hay 0.78 tuỳ dùng 252 hay 365; tỉ lệ luôn là sqrt(365/252) ≈ 1.20. Chọn N theo thị trường và tần suất return, và giữ nó ở một chỗ duy nhất.
2. **Return bị làm mượt.** Báo cáo giá trung bình 3 ngày (giá cũ, tài sản kém thanh khoản, NAV của một số quỹ) tạo ra autocorrelation dương (0.67) và gần như nhân đôi Sharpe tính từ dữ liệu ngày (0.47 → 0.81). Tính trên return tháng loại bỏ phần lớn hiệu ứng. Hãy kiểm tra autocorrelation bậc 1 của mọi chuỗi return trước khi tin vào `sqrt(N)`.
3. **Mẫu ngắn.** Với một năm dữ liệu, Sharpe đo được 1.0 tương thích về mặt thống kê với mọi giá trị từ khoảng −1 tới 3. Bài báo năm 2002 của Andrew Lo, "The Statistics of Sharpe Ratios", đưa ra xấp xỉ này cho return độc lập; autocorrelation và đuôi dày làm nó tệ hơn.

Và một cái nữa, nguy hiểm nhất: **độ lệch âm (negative skew) ẩn sau một Sharpe đẹp**. Một chiến lược ngày nào cũng kiếm chút ít và thỉnh thoảng mất 10% (giống như bán bảo hiểm sập thị trường):

```python
import numpy as np
import pandas as pd

rng = np.random.default_rng(42)
n = 252 * 5
# "Picking up pennies": small steady gain, rare large loss (like selling crash insurance)
crash = rng.random(n) < 0.003
r = pd.Series(np.where(crash, -0.10, 0.001) + rng.normal(0, 0.002, n))

equity = (1 + r).cumprod()
by_year = r.groupby(np.arange(n) // 252)
print("year  sharpe  worst_day")
for y, x in by_year:
    print(f"{y + 1:4d}  {x.mean() / x.std() * np.sqrt(252):6.2f}  {x.min():8.1%}")
print(f"all   {r.mean() / r.std() * np.sqrt(252):6.2f}  skew {r.skew():.1f}  "
      f"max DD {(equity / equity.cummax() - 1).min():.1%}")
```

```text
year  sharpe  worst_day
   1    7.86     -0.5%
   2    5.51     -0.4%
   3   -0.27    -10.1%
   4    1.49    -10.2%
   5    0.23     -9.8%
all     1.12  skew -13.6  max DD -19.1%
```

Hai năm yên ả cho Sharpe 7.9 và 5.5. Hãy báo cáo **skew**, **ngày tệ nhất** và **max drawdown** bên cạnh mọi con số Sharpe.

Những nguồn thổi phồng khác cần kiểm tra: chỉ số **trước phí** (chủ đề 25), gộp giai đoạn backtest và live vào một con số, vốn gốc thay đổi (tính return trên vốn ban đầu khi tài khoản đã gấp đôi), và chỉ tính trên giai đoạn "đẹp" được chọn sau khi đã xem kết quả.

---

## 13. Bài tập thực hành

### Bài 1 — Đã chốt và chưa chốt

Mua 3 ở giá 50, bán 1 ở 55; mark hiện là 48; mỗi lần khớp tốn $1 phí. Dùng giá vốn bình quân, tính PnL đã chốt, chưa chốt và tổng.

**Đáp án:** Giá vốn 50. Đã chốt = 1 × (55 − 50) = 5. Chưa chốt = 2 × (48 − 50) = −4. Phí = 2 lần khớp × $1 = −2. Tổng = 5 − 4 − 2 = **−1**. Trader chỉ báo "đã chốt +5" đang che giấu việc sổ đang lỗ.

### Bài 2 — Annualise một chiến lược crypto

Return ngày của một chiến lược BTC có trung bình 0.05% và std 0.8%. Tính trung bình, volatility và Sharpe theo năm (r_f = 0).

**Đáp án:** Crypto giao dịch mọi ngày nên N = 365. Trung bình = 0.0005 × 365 = **18.25%**. Vol = 0.008 × sqrt(365) = **15.3%**. Sharpe = 0.0005 / 0.008 × sqrt(365) = **1.19**. Nếu nhầm dùng 252 bạn sẽ báo 0.99.

### Bài 3 — Tính drawdown bằng tay

Equity: 100, 104, 101, 97, 103, 106, 99, 108. Tìm max drawdown và đoạn chìm dài nhất (theo số kỳ).

**Đáp án:** Đỉnh: 100, 104, 104, 104, 104, 106, 106, 108. Drawdown (%): 0, 0, −2.88, −6.73, −0.96, 0, −6.60, 0. Max drawdown **−6.73%** (104 → 97). Chìm lâu nhất: kỳ 3–5, **3 kỳ**, trước khi lập đỉnh mới ở 106. Chạy `equity / equity.cummax() - 1` trong pandas cho đúng danh sách này.

### Bài 4 — Tìm bug

Một dashboard tính Sharpe từ return **tháng** như sau:

```python
sharpe = monthly.mean() / monthly.std() * np.sqrt(252)
```

Sai ở đâu, và lệch bao nhiêu?

**Đáp án:** Return tháng cần `sqrt(12)`, không phải `sqrt(252)`. Kết quả bị thổi phồng sqrt(252 / 12) = sqrt(21) ≈ **4.6 lần**: Sharpe thật 0.8 sẽ hiện ra khoảng 3.7. Hãy để N đi cùng tần suất dữ liệu (ví dụ tham số `periods` không có giá trị mặc định) để lỗi này không xảy ra âm thầm.

### Bài 5 — Hit rate cao, chiến lược vẫn lỗ

Một chiến lược thắng 70% số lệnh. Lãi trung bình $50, lỗ trung bình $150. Tính expectancy và profit factor. Nó có lãi không?

**Đáp án:** Expectancy = 0.7 × 50 − 0.3 × 150 = 35 − 45 = **−$10 mỗi lệnh**. Profit factor = 35 / 45 = **0.78** (mỗi 10 lệnh: thắng 350, thua 450). Nó lỗ dù "thắng phần lớn thời gian", điển hình của mean-reversion không có stop-loss.

### Bài 6 — Sharpe cuốn chiếu

Thêm Sharpe cuốn chiếu (rolling) 252 ngày vào chuỗi ở mục 11 và tìm giá trị nhỏ nhất và lớn nhất.

**Đáp án:**

```python
roll = r.rolling(252).apply(lambda x: x.mean() / x.std() * np.sqrt(252), raw=True)
print(round(roll.min(), 2), round(roll.max(), 2))
```

Trên chuỗi đó, Sharpe một năm cuốn chiếu dao động từ **−0.62 tới 1.78**, với một chiến lược có Sharpe thật khoảng 1.27. Một năm tệ không chứng minh chiến lược đã hỏng, và một năm tốt không chứng minh nó hoạt động.

### Bài 7 — Phỏng vấn: "Sharpe 3 trong sáu tháng"

Chiến lược của một ứng viên có Sharpe 3.0 trên 6 tháng dữ liệu ngày. Ước lượng khoảng tin cậy 95% và nêu thêm ba câu hỏi bạn sẽ hỏi.

**Đáp án:** T = 126 ngày; SR ngày = 3 / sqrt(252) = 0.189; SE ≈ sqrt((1 + 0.5 × 0.189²) / 126) × sqrt(252) ≈ **1.43**, nên khoảng tin cậy xấp xỉ **0.2 tới 5.8**. Câu hỏi: Đã trừ phí và khớp lệnh thực tế chưa? Skew, ngày tệ nhất và max drawdown thế nào (có đang bán rủi ro đuôi không)? Giai đoạn hay bộ tham số có được chọn sau khi xem kết quả không? Return có tự tương quan không (giá cũ)?

---

## 14. Tóm tắt

- **PnL** = đã chốt + chưa chốt (mark-to-market) − phí − chi phí nắm giữ. Giá vốn bình quân và FIFO chia khác nhau; tổng như nhau.
- **Return** nhân dồn; log return cộng dồn theo thời gian. Volatility drag khiến tăng trưởng kép (**CAGR**) thấp hơn trung bình cộng.
- **Annualise** trung bình bằng N, còn volatility và Sharpe bằng sqrt(N); N = 252 cho cổ phiếu theo ngày, 365 cho crypto theo ngày.
- **Sharpe** = trung bình vượt trội / std × sqrt(N); **Sortino** dùng downside deviation; cả hai đều nhiễu trên mẫu ngắn.
- **Max drawdown** và **thời gian drawdown** đo nỗi đau; **Calmar** = CAGR / |MDD| (ghi rõ cửa sổ).
- **Hit rate** phải đọc cùng **payoff ratio**; **profit factor** và **expectancy** tóm tắt các lệnh.
- **Turnover** biến chi phí mỗi lệnh thành chi phí kéo lùi mỗi năm và giới hạn **capacity**.
- Cảnh giác với sai N, autocorrelation, mẫu ngắn, skew âm và chỉ số trước phí.

### Thuật ngữ chính

| Thuật ngữ | Nghĩa đơn giản |
|---|---|
| PnL đã chốt / chưa chốt | Lãi đã khoá lại khi đóng vị thế / lãi trên vị thế còn mở |
| Mark-to-market | Định giá vị thế mở theo giá hiện tại |
| CAGR | Mức tăng trưởng cố định mỗi năm khớp equity đầu và cuối |
| Annualise | Quy trung bình theo N và volatility theo sqrt(N) |
| Sharpe ratio | Lợi nhuận vượt trội trung bình trên mỗi đơn vị volatility |
| Sortino ratio | Giống Sharpe, nhưng chỉ tính volatility chiều xuống |
| Max drawdown | Mức sụt lớn nhất từ một đỉnh của đường equity |
| Thời gian drawdown | Thời gian nằm dưới một đỉnh cũ |
| Calmar ratio | CAGR chia cho trị tuyệt đối của max drawdown |
| Hit rate / profit factor | Tỉ lệ lệnh thắng / tổng lãi chia tổng lỗ |
| Turnover | Lượng giao dịch so với vốn |
| Volatility drag | Phần tăng trưởng kép bị mất vì biến động |

### Đọc thêm

- William F. Sharpe, "The Sharpe Ratio" (Journal of Portfolio Management, 1994).
- Andrew W. Lo, "The Statistics of Sharpe Ratios" (Financial Analysts Journal, 2002).
- Ernest Chan, *Quantitative Trading* — phần về Sharpe ratio và drawdown trong chương backtest.

Tiếp theo: **chủ đề 27 — Quản trị rủi ro, VaR và Kelly**, nơi các chuỗi return này trở thành giới hạn vị thế, ngân sách rủi ro và kích thước vị thế.
