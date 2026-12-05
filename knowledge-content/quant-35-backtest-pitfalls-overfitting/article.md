# Cạm bẫy backtest và overfitting

## 1. Vì sao phần lớn backtest nói dối

Một nhân viên mới hào hứng khoe backtest: Sharpe 2,1, đường equity mượt, kiểm tra trên hai năm dữ liệu ngày. Quy tắc là giao cắt đường trung bình động "chỉ giao dịch vào thứ Hai và thứ Sáu". Sáu tháng chạy live, nó đi ngang và hơi âm. Không ai gian lận. Backtest đó đơn giản là cái tốt nhất trong vài nghìn lần thử trên dữ liệu nhiễu — và mục 5 tái hiện đúng điều đó.

Backtest là một ước lượng xây từ một đường đi lịch sử duy nhất. Nó bị lệch theo những hướng có thể đoán trước:

| Cạm bẫy | Tác động lên kết quả |
|---|---|
| **Look-ahead bias** | Dùng thông tin chưa có → lợi nhuận bị thổi phồng |
| **Survivorship bias** | Chỉ test trên tài sản còn sống sót → lợi nhuận bị thổi phồng |
| **Data snooping / overfitting** | Chọn biến thể may mắn nhất trong rất nhiều → Sharpe bị thổi phồng |
| **Bỏ qua chi phí, khớp lệnh phi thực tế** | Bỏ phí, spread, impact → lợi nhuận bị thổi phồng, nhất là khi turnover cao |
| **Capacity** | Giả định khối lượng nào cũng khớp cùng giá → lợi nhuận biến mất khi tăng quy mô |
| **Regime change** | Giả định chế độ thị trường cũ còn tiếp diễn → bất ngờ khi live |

Gần như mọi lỗi đều chỉ cùng một hướng: **lên trên**. Sự bất đối xứng đó là lý do quant có kinh nghiệm coi mọi backtest đẹp là có tội cho tới khi chứng minh được vô tội. Bài này minh hoạ từng cạm bẫy bằng code, rồi tới các cách phòng thủ: test out-of-sample, walk-forward analysis, độ ổn định tham số và một checklist. Như mọi khi: backtest là bằng chứng, không phải lời hứa, và không gì ở đây là lời khuyên đầu tư.

---

## 2. Look-ahead bias

**Look-ahead bias** (thiên lệch nhìn trước) nghĩa là quyết định được mô phỏng đã dùng thông tin chưa tồn tại tại thời điểm ra quyết định. Bài 34 đã cho thấy dạng hiển nhiên (thiếu `shift(1)`). Các dạng nguy hiểm thì trông vô hại:

- **Thống kê trên toàn mẫu**: chuẩn hoá bằng trung bình và độ lệch chuẩn của toàn bộ dữ liệu, vốn bao gồm cả tương lai.
- **Cửa sổ căn giữa**: `rolling(100, center=True)` lấy trung bình cả 50 bar ở tương lai.
- **Dữ liệu bị sửa lại hoặc công bố muộn**: dùng lợi nhuận doanh nghiệp vào ngày kết thúc kỳ trong khi nó được công bố vài tuần sau, hoặc số liệu vĩ mô đã điều chỉnh thay vì bản công bố đầu tiên. Bạn cần dữ liệu **point-in-time**: những gì đã biết vào mỗi ngày.
- **Timestamp**: bar ngày đóng dấu lúc nửa đêm nhưng dựng từ giá close; tín hiệu "lúc 00:00" thật ra cần giá close 16:00 của chính ngày đó.
- **Chọn universe**: chọn 100 coin vốn hoá lớn nhất hôm nay rồi test chúng từ 2019.

Một minh hoạ trên dữ liệu nhiễu thuần. Cả ba phiên bản đều giao dịch vào ngày **hôm sau**, nên thoạt nhìn đều có vẻ đúng:

```python
import numpy as np, pandas as pd

rng = np.random.default_rng(42)
r = pd.Series(rng.normal(0, 0.01, 2_000))
price = 100 * np.exp(r.cumsum())

def sharpe(x):
    return np.sqrt(252) * x.mean() / x.std()

def mean_reversion(z):
    pos = -np.sign(z).fillna(0)                  # short above the mean, long below
    return pos.shift(1).fillna(0) * r           # traded the next day: looks innocent

z_full = (price - price.mean()) / price.std()                          # full-sample stats
z_roll = (price - price.rolling(100).mean()) / price.rolling(100).std()
z_centered = (price - price.rolling(100, center=True).mean()) / price.rolling(100, center=True).std()

print("full-sample z-score  :", round(sharpe(mean_reversion(z_full)), 2))
print("centered rolling z   :", round(sharpe(mean_reversion(z_centered)), 2))
print("trailing rolling z   :", round(sharpe(mean_reversion(z_roll)), 2))
```

```text
full-sample z-score  : 0.2
centered rolling z   : 2.08
trailing rolling z   : -0.32
```

Cửa sổ căn giữa biến nhiễu thành Sharpe 2,08: "trung bình" của nó đã chứa 50 giá tiếp theo, nên đang nằm dưới nó là dự báo giá sẽ tăng. Bản trailing trung thực thì lỗ nhẹ, đúng như phải thế trên nhiễu. Rò rỉ toàn mẫu ở đây nhỏ hơn, nhưng nó thay đổi theo đường giá — bạn không thể trông cậy rằng nó luôn nhỏ.

**Phòng thủ:** tính mọi feature bằng cửa sổ trailing; viết feature như hàm của "dữ liệu tới thời điểm t" (thiết kế event-driven ở bài 34 ép điều này); lưu timestamp `available_at` cho dữ liệu chậm như báo cáo tài chính; và kiểm tra pipeline bằng cách **cắt ngắn** dữ liệu (truncation test) — feature tính trên dữ liệu tới ngày D không được thay đổi khi bạn nối thêm dữ liệu sau D.

> **Try it yourself:** Tính `z_roll` trên `price.iloc[:1000]` và trên toàn bộ `price`, rồi so 1.000 giá trị đầu. Chúng giống hệt nhau. Làm tương tự với `z_centered` thì 49 giá trị cuối khác nhau (trong một lần chạy) — truncation test bắt được lỗi.

---

## 3. Survivorship bias

**Survivorship bias** (thiên lệch sống sót) đến từ việc chỉ test trên tài sản vẫn còn tồn tại hôm nay. Cổ phiếu bị huỷ niêm yết, công ty phá sản, coin "chết" và hợp đồng futures đã đáo hạn biến mất khỏi nhiều bộ dữ liệu miễn phí — và chúng chính là những thứ lỗ nặng nhất.

Giả lập 500 cổ phiếu trong 10 năm; cổ phiếu nào giảm 80% thì bị huỷ niêm yết và người nắm giữ mất trắng:

```python
import numpy as np

rng = np.random.default_rng(42)
n_stocks, years = 500, 10
mu, sigma, dt = 0.05, 0.50, 1 / 252                       # annual drift, volatility; daily steps
steps = rng.normal((mu - 0.5 * sigma**2) * dt, sigma * np.sqrt(dt), size=(252 * years, n_stocks))
paths = np.exp(np.cumsum(steps, axis=0))                  # every stock starts at 1.0

dead = (paths < 0.20).any(axis=0)                         # fell 80%: delisted, holders get ~0
final = np.where(dead, 0.0, paths[-1])

def cagr(growth):
    return growth ** (1 / years) - 1

print(f"stocks delisted         : {dead.sum()} of {n_stocks}")
print(f"all stocks (true)       : {cagr(final.mean()):6.2%} a year")
print(f"survivors only (biased) : {cagr(final[~dead].mean()):6.2%} a year")
```

```text
stocks delisted         : 238 of 500
all stocks (true)       :  8.83% a year
survivors only (biased) : 16.10% a year
```

Cùng cổ phiếu, cùng chiến lược (mua và giữ chia đều tỷ trọng), nhưng bộ dữ liệu chỉ có người sống sót làm lợi nhuận hằng năm gần gấp đôi. Chiến lược mua tài sản bị bán tháo chịu ảnh hưởng nặng nhất: trong universe chỉ toàn người sống sót, mọi cổ phiếu thua lỗ bạn mua rốt cuộc đều hồi phục, vì những cái không hồi phục đã biến mất.

Nó ẩn ở đâu trong thực tế:

- Thành phần chỉ số: backtest "cổ phiếu S&P 500" bằng danh sách thành viên **hôm nay**. Bạn cần **thành phần point-in-time**, gồm cả công ty sau này bị loại.
- Crypto: test trên các coin đang niêm yết trên sàn hôm nay là bỏ qua hàng trăm coin đã bị huỷ niêm yết.
- Quỹ và chiến lược: cơ sở dữ liệu lợi nhuận hedge fund bỏ quỹ ra khi quỹ đóng cửa.

**Phòng thủ:** mua hoặc tự xây bộ dữ liệu có cả tài sản đã huỷ niêm yết (kèm giá cuối và lợi nhuận lúc huỷ niêm yết), lưu thành phần chỉ số theo ngày, và coi "dữ liệu miễn phí từ API hôm nay" là có survivorship bias cho tới khi chứng minh điều ngược lại.

---

## 4. Data snooping và overfitting

**Overfitting** (quá khớp) nghĩa là khớp với nhiễu trong mẫu thay vì một quy luật sẽ lặp lại. **Data snooping** (soi dữ liệu) là cách nó thường xảy ra trong trading: bạn (hoặc team, hoặc cả ngành) thử rất nhiều ý tưởng trên cùng một dữ liệu và giữ lại cái trông tốt nhất.

Cái bẫy là nó không có cảm giác gian lận. Từng bước đều hợp lý:

1. Thử giao cắt đường trung bình. Sharpe 0,4.
2. Thêm bộ lọc biến động. 0,7.
3. Chỉ giao dịch thứ Hai–thứ Năm "vì thứ Sáu nhiễu". 1,1.
4. Tinh chỉnh hai lookback. 1,6.
5. Bỏ năm 2020 "vì COVID là đặc biệt". 2,1.

Mỗi lựa chọn dùng **cùng một** lịch sử để tự chấm điểm. Sau đủ nhiều lựa chọn, bạn đã mô tả quá khứ chứ không phát hiện ra quy tắc nào. Điều này đôi khi được gọi là **garden of forking paths** (khu vườn lối rẽ): kể cả khi bạn chỉ chạy bản cuối cùng một lần, các lựa chọn đằng sau nó đã được định hình bởi việc nhìn vào dữ liệu.

Những thứ được tính là "lần thử", dù bạn chưa từng ghi lại:

- Mỗi giá trị tham số trong grid search.
- Mỗi feature bạn đã thêm rồi bỏ.
- Mỗi giai đoạn hay tài sản bạn loại ra sau khi đã xem kết quả.
- Mỗi ý tưởng đồng nghiệp đã thử trên cùng dữ liệu (tài liệu học thuật đã công bố là một cuộc data snooping khổng lồ).

Bài 14 đã nói về thống kê (multiple testing, p-value); bài 31 về công cụ của López de Prado (purged cross-validation, deflated Sharpe ratio). Ở đây ta xem nó làm gì với một backtest.

---

## 5. Minh hoạ: vét cạn tham số trên dữ liệu ngẫu nhiên

Dựng một chuỗi giá là **nhiễu thuần** — theo cấu tạo, không chiến lược nào có lợi thế. Rồi tìm trong 3.689 biến thể của giao cắt trung bình động long/short kèm bộ lọc "chỉ giao dịch vào các thứ này":

```python
import itertools, time
import numpy as np, pandas as pd

rng = np.random.default_rng(42)
n = 2_000                                          # ~8 years of daily bars
r = pd.Series(rng.normal(0, 0.01, n))              # log returns of pure noise: no edge exists
price = 100 * np.exp(r.cumsum())
weekday = np.arange(n) % 5                         # Mon=0 ... Fri=4

def strat_returns(fast, slow, days):
    sig = np.sign(price.rolling(fast).mean() - price.rolling(slow).mean()).fillna(0)
    sig = sig.where(np.isin(weekday, days), 0)     # "only trade on these weekdays"
    return sig.shift(1).fillna(0) * r              # decided yesterday, earns today

def sharpe(x):
    return np.sqrt(252) * x.mean() / x.std()

ins, oos = slice(200, 704), slice(704, None)     # 2 years in-sample after warm-up, ~5 years out
day_sets = [d for k in range(1, 6) for d in itertools.combinations(range(5), k)]

t0 = time.perf_counter()
rows = []
for fast in range(2, 51, 4):
    for slow in range(20, 201, 20):
        if fast >= slow:
            continue
        for days in day_sets:
            x = strat_returns(fast, slow, days)
            rows.append((fast, slow, days, sharpe(x[ins]), sharpe(x[oos])))
res = pd.DataFrame(rows, columns=["fast", "slow", "days", "sharpe_in", "sharpe_out"])
print(f"tried {len(res)} variants in {time.perf_counter() - t0:.0f} s")
print(res.nlargest(5, "sharpe_in").round(2).to_string(index=False))
print("best in-sample   :", round(res.sharpe_in.max(), 2))
print("its out-of-sample:", round(res.loc[res.sharpe_in.idxmax(), "sharpe_out"], 2))
print("median out-of-sample, top 50 :", round(res.nlargest(50, "sharpe_in").sharpe_out.median(), 2))
print("median out-of-sample, all    :", round(res.sharpe_out.median(), 2))
print("corr(in, out) over all variants:", round(res.sharpe_in.corr(res.sharpe_out), 2))
```

```text
tried 3689 variants in 2 s
 fast  slow         days  sharpe_in  sharpe_out
   26    60       (0, 4)       1.49        0.53
    2    20         (4,)       1.48        0.61
   26    60    (0, 3, 4)       1.48        0.51
   26    60 (0, 2, 3, 4)       1.33        0.74
   26    60         (4,)       1.31        0.57
best in-sample   : 1.49
its out-of-sample: 0.53
median out-of-sample, top 50 : 0.22
median out-of-sample, all    : 0.26
corr(in, out) over all variants: 0.08
```

Cách đọc:

- Người thắng cuộc "chỉ giao dịch thứ Hai và thứ Sáu" với giao cắt 26/60 và Sharpe in-sample 1,49. Nó có sẵn một câu chuyện để đưa lên slide. Nó là nhiễu.
- Ở out-of-sample, 50 biến thể in-sample tốt nhất **không hơn biến thể trung bình** (0,22 so với 0,26). Xếp hạng theo Sharpe in-sample không mang thông tin gì; tương quan giữa Sharpe in-sample và out-of-sample trên mọi biến thể là 0,08.
- Sao Sharpe out-of-sample lại dương? Đoạn 5 năm đó của đường ngẫu nhiên này tình cờ có xu hướng, và mọi quy tắc theo xu hướng đều lời chút ít. So với "mọi biến thể" giúp loại bỏ may mắn của giai đoạn đó — luôn so chiến lược được chọn với **tập không được chọn**, không phải với số 0.

> **Common misconception:** "Có test out-of-sample bảo vệ rồi, nên tôi thử bao nhiêu biến thể cũng được." Chỉ đúng nếu bạn nhìn dữ liệu out-of-sample **một lần**. Kiểm tra nó sau mỗi lần chỉnh sửa thì nó lặng lẽ biến thành dữ liệu in-sample.

---

## 6. May mắn tăng theo số lần thử thế nào

Sharpe tốt nhất có thể cao tới đâu khi **không có gì hoạt động**? Giả lập N chiến lược không có lợi thế thật, mỗi cái hai năm lợi nhuận ngày, ghi lại cái tốt nhất; lặp lại 200 lần:

```python
import numpy as np

rng = np.random.default_rng(42)
T, trials = 504, 200                       # 2 years of daily returns, 200 repetitions
for N in (1, 10, 100, 1_000):
    best = []
    for _ in range(trials):
        x = rng.normal(0, 0.01, size=(T, N))          # N strategies with zero true edge
        sr = np.sqrt(252) * x.mean(axis=0) / x.std(axis=0, ddof=1)
        best.append(sr.max())
    approx = np.sqrt(252 / T) * np.sqrt(2 * np.log(N)) if N > 1 else 0.0
    print(f"N = {N:>5}: average best Sharpe {np.mean(best):4.2f}   rule of thumb {approx:4.2f}")
```

```text
N =     1: average best Sharpe -0.07   rule of thumb 0.00
N =    10: average best Sharpe 1.08   rule of thumb 1.52
N =   100: average best Sharpe 1.78   rule of thumb 2.15
N =  1000: average best Sharpe 2.34   rule of thumb 2.63
```

Với 1.000 lần thử độc lập trên hai năm dữ liệu, chiến lược **vô giá trị** tốt nhất trung bình cho Sharpe năm khoảng 2,3. Lập luận đằng sau quy tắc kinh nghiệm, từng bước:

1. Sharpe năm ước lượng từ `T` lợi nhuận ngày có sai số chuẩn khoảng `sqrt(252 / T)` khi Sharpe thật gần 0. Với hai năm, `sqrt(252/504) = 0.71`.
2. Giá trị lớn nhất của `N` mẫu chuẩn tắc độc lập tăng xấp xỉ như `sqrt(2·ln N)`: 2,15 khi N = 10, 3,72 khi N = 1.000.
3. Nhân lại: với N = 1.000, `0.71 × 3.72 ≈ 2.63`. Nó phóng đại khi N nhỏ, nhưng hình dạng thì đúng: may mắn tăng chậm nhưng không có giới hạn khi bạn thử nhiều hơn.

Hai hệ quả thực tế:

- **Đếm số lần thử** và báo cáo cùng kết quả. "Sharpe 1,5, tốt nhất trong 3.689 biến thể trên 2 năm" là một khẳng định rất khác với "Sharpe 1,5, thứ duy nhất chúng tôi thử".
- **Dữ liệu dài hơn làm may mắn co lại** theo `1/sqrt(T)`: tám năm thay vì hai năm giảm một nửa nhiễu trong ước lượng Sharpe.

**Deflated Sharpe ratio** (López de Prado và Bailey, bài 31) biến điều này thành một phép kiểm định chính thức, điều chỉnh theo số lần thử, độ dài mẫu và đuôi dày.

---

## 7. Chi phí, slippage và khớp lệnh phi thực tế

Một chiến lược có thể có lợi thế **thật** mà vẫn vô dụng sau chi phí. Cho lợi nhuận một chút tự tương quan dương thật sự và giao dịch theo hướng của hôm qua — một quy tắc turnover cao:

```python
import numpy as np, pandas as pd

rng = np.random.default_rng(42)
n, phi = 2_000, 0.10                               # small real edge: returns slightly autocorrelated
e = rng.normal(0, 0.01, n)
r = np.zeros(n)
for t in range(1, n):
    r[t] = phi * r[t - 1] + e[t]
r = pd.Series(r)

pos = np.sign(r).shift(1).fillna(0)                # follow yesterday's direction
turnover = pos.diff().abs().fillna(0)              # 2.0 when flipping long <-> short
print(f"position changes per year: {turnover.gt(0).mean() * 252:.0f}")

for bps in (0, 2, 5, 10):
    net = pos * r - turnover * bps / 1e4
    print(f"cost {bps:>2} bps per unit traded: Sharpe {np.sqrt(252) * net.mean() / net.std():5.2f}")
```

```text
position changes per year: 114
cost  0 bps per unit traded: Sharpe  1.76
cost  2 bps per unit traded: Sharpe  1.47
cost  5 bps per unit traded: Sharpe  1.04
cost 10 bps per unit traded: Sharpe  0.33
```

Lợi thế là thật (ta tự cài nó vào), nhưng ở 10 bps cho mỗi đơn vị giao dịch, phần lớn đã mất. Quy tắc kinh nghiệm: **chi phí năm ≈ turnover × chi phí mỗi đơn vị giao dịch**. 114 lần đảo chiều mỗi năm, mỗi lần giao dịch 2 đơn vị vốn, ở 10 bps là khoảng 23% vốn mỗi năm — so với lợi nhuận gộp cùng cỡ đó.

Những lỗi về chi phí và khớp lệnh cần soi trong mọi backtest:

- Không có phí, hoặc dùng hạng phí VIP tốt nhất thay vì hạng bạn sẽ có.
- Khớp ở giá mid hoặc giá cuối thay vì vượt spread.
- Lệnh limit khớp ngay khi chạm giá (bài 34).
- Không tính phí vay để bán khống, không tính funding trên perpetual (bài 23).
- Khớp lệnh ở bar mà tài sản bị tạm ngừng giao dịch hoặc không có khối lượng.

---

## 8. Capacity và market impact

**Capacity** (sức chứa) là lượng vốn một chiến lược chạy được trước khi chính giao dịch của nó ăn hết lợi thế. Một backtest giao dịch 10 triệu đô một cổ phiếu chỉ có 5 triệu đô giao dịch mỗi ngày là chuyện hư cấu.

Market impact tăng theo kích thước lệnh. Một quy tắc kinh nghiệm phổ biến (bài 25) là **luật căn bậc hai**: `impact ≈ Y · σ_daily · sqrt(Q / V)`, với `Q` là kích thước lệnh, `V` là khối lượng giao dịch ngày, `σ_daily` là biến động ngày và `Y` là hằng số cỡ 1.

Ví dụ tính, `Y = 1`, biến động ngày 2%, khối lượng ngày 50 triệu đô:

| Kích thước lệnh Q | Q / V | sqrt(Q / V) | Impact ≈ 0.02 × sqrt | Theo bps |
|---|---|---|---|---|
| 1 triệu đô | 0.02 | 0.141 | 0.00283 | **28 bps** |
| 5 triệu đô | 0.10 | 0.316 | 0.00632 | **63 bps** |

Nếu lợi nhuận kỳ vọng mỗi giao dịch là 30 bps, lệnh 1 triệu đô đã hoà vốn và lệnh 5 triệu đô thì lỗ: capacity ở mã này dưới 1 triệu đô mỗi giao dịch. Dấu hiệu backtest bỏ qua capacity: giao dịch mạnh cổ phiếu vốn hoá nhỏ hoặc coin kém thanh khoản, PnL đến từ vài ngày thanh khoản kém, hoặc vị thế chiếm tỉ lệ lớn của khối lượng ngày.

---

## 9. Regime change

Thị trường thay đổi: chế độ biến động, lãi suất, cấu trúc thị trường, người tham gia, quy định của sàn. Một backtest chỉ bao một regime (chế độ thị trường) chỉ cho bạn biết chiến lược cư xử thế nào trong regime đó.

Các mẫu hình có thật, mô tả khái quát:

- **Chiến lược bán biến động** (short volatility) lãi đều đặn nhiều năm, rồi mất phần lớn vốn trong vài ngày khi biến động bùng lên (ví dụ tháng 2/2018, khi một số sản phẩm inverse-VIX sụp đổ chỉ trong một phiên).
- **Pairs và stat-arb**: quan hệ giữ vững nhiều năm rồi gãy khi một công ty đổi mảng kinh doanh, sáp nhập hoặc gặp cú sốc (bài 29).
- **Funding và basis crypto** cư xử khác nhau trong thị trường tăng (funding dương cao) và thị trường giảm (funding thấp hoặc âm).
- **Thay đổi cấu trúc thị trường**: chuyển sang giá thập phân, biểu phí mới, tick size mới hay đối thủ nhanh hơn xuất hiện có thể xoá một lợi thế intraday chỉ sau một đêm.

Phòng thủ:

- Test qua **nhiều regime** (yên ả và biến động, lãi suất tăng và giảm, thị trường tăng và giảm), và báo cáo kết quả **theo từng regime**, không chỉ tổng.
- Ưu tiên chiến lược có **lý do kinh tế** để hoạt động (một phần bù rủi ro, một thiên lệch hành vi, một dòng tiền mang tính cấu trúc). Mẫu hình không có câu chuyện thì nhiều khả năng là nhiễu.
- Dự trù suy giảm: khi một lợi thế được biết tới, người khác sẽ giao dịch nó. Theo dõi hiệu suất live so với backtest và có tiêu chí dừng (bài 38).

---

## 10. In-sample, out-of-sample và walk-forward analysis

Cách phòng thủ cơ bản là **giữ lại dữ liệu**:

- Dữ liệu **in-sample (IS)** dùng để phát triển và tinh chỉnh.
- Dữ liệu **out-of-sample (OOS)** dùng một lần, ở cuối, để kiểm tra.

Chia một lần thì phí dữ liệu và phụ thuộc vào chỗ cắt. **Walk-forward analysis** lặp lại việc chia theo thời gian, đúng như cách bạn sẽ giao dịch thật: fit trên cửa sổ quá khứ, giao dịch cửa sổ kế tiếp mà không đụng vào, rồi trượt lên.

```text
time ------------------------------------------------------------->
[ train 2y ][test 6m]
      [ train 2y ][test 6m]
            [ train 2y ][test 6m]
                  ...            OOS = all test windows stitched together
```

Chạy trên hai chuỗi: nhiễu thuần, và lợi nhuận có một lợi thế thật nhỏ. Họ chiến lược là "đi theo dấu của tổng L ngày gần nhất", chọn L từ một lưới, chi phí 2 bps:

```python
import numpy as np, pandas as pd

def make_returns(phi, n=2_000, seed=42):
    rng = np.random.default_rng(seed)
    e = rng.normal(0, 0.01, n)
    r = np.zeros(n)
    for t in range(1, n):
        r[t] = phi * r[t - 1] + e[t]
    return pd.Series(r)

def momentum(r, lookback, bps=2):
    pos = np.sign(r.rolling(lookback).sum()).shift(1).fillna(0)
    return pos * r - pos.diff().abs().fillna(0) * bps / 1e4

def sharpe(x):
    return np.sqrt(252) * x.mean() / x.std()

def walk_forward(r, grid, train=504, test=126):
    oos, chosen = [], []
    for start in range(train, len(r) - test + 1, test):
        fit = slice(start - train, start)                 # past 2 years only
        best = max(grid, key=lambda L: sharpe(momentum(r, L)[fit]))
        chosen.append(best)
        oos.append(momentum(r, best).iloc[start:start + test])   # next 6 months, untouched
    return pd.concat(oos), chosen

grid = [1, 2, 3, 5, 10, 20, 40, 60]
for name, phi in (("pure noise", 0.0), ("small real edge", 0.10)):
    r = make_returns(phi)
    oos, chosen = walk_forward(r, grid)
    best_full = max(sharpe(momentum(r, L)) for L in grid)
    print(f"{name:16s} best full-sample Sharpe {best_full:5.2f} | "
          f"walk-forward OOS Sharpe {sharpe(oos):5.2f} | lookbacks chosen {chosen}")
```

```text
pure noise       best full-sample Sharpe  0.55 | walk-forward OOS Sharpe  0.04 | lookbacks chosen [1, 1, 1, 1, 40, 1, 3, 3, 3, 5, 10]
small real edge  best full-sample Sharpe  1.47 | walk-forward OOS Sharpe  0.95 | lookbacks chosen [1, 1, 1, 1, 1, 1, 2, 2, 3, 3, 10]
```

Trên nhiễu, Sharpe toàn mẫu tốt nhất (0,55) sụp xuống 0,04 khi walk-forward. Với lợi thế thật, walk-forward giữ được 0,95 — thấp hơn mức 1,47 toàn mẫu, điều bình thường, vì chọn trên toàn mẫu luôn làm đẹp kết quả. Con số walk-forward mới là con số nên tin.

Quy tắc thực hành:

- **Toàn bộ pipeline** phải nằm trong vòng lặp: chọn feature, tinh chỉnh tham số, thậm chí chọn họ chiến lược. Tinh chỉnh bất cứ thứ gì trên toàn mẫu trước là rò rỉ.
- Để dành một **holdout cuối cùng** (ví dụ năm gần nhất) mà không ai nhìn tới cho đến tận cuối.
- Với mô hình ML có nhãn chồng lấn, dùng cách chia **purged và embargoed** (bài 31); k-fold thường bị rò rỉ trên chuỗi thời gian.

---

## 11. Độ ổn định tham số

Một hiệu ứng thật thường hoạt động trên cả một **dải** tham số lân cận — một cao nguyên (plateau). Một hiệu ứng overfit chỉ hoạt động ở một đỉnh nhọn và thất bại ngay bên cạnh. So hai nửa của mỗi chuỗi qua các lookback (dùng lại các hàm ở trên):

```python
noise, edge = make_returns(0.0), make_returns(0.10)
print("lookback  " + "  ".join(f"{L:>5}" for L in grid))
for name, r in (("noise", noise), ("edge", edge)):
    halves = [r.iloc[:1000], r.iloc[1000:]]
    for i, h in enumerate(halves, 1):
        print(f"{name:5s} H{i}  " + "  ".join(f"{sharpe(momentum(h, L)):5.2f}" for L in grid))
```

```text
lookback      1      2      3      5     10     20     40     60
noise H1   0.84  -0.00  -0.07  -0.16  -0.20  -0.18   0.19  -0.39
noise H2  -0.36   0.07   0.25   0.33   0.53   0.67   1.00   0.89
edge  H1   2.22   1.05   0.42   0.38   0.16   0.09   0.29  -0.17
edge  H2   0.75   1.07   1.20   0.78   0.87   0.77   1.27   1.13
```

- **Nhiễu:** lookback tốt nhất của nửa đầu (1 ngày, Sharpe 0,84) là lookback **tệ nhất** của nửa sau (−0,36). Thứ hạng đảo ngược. Overfitting trông như vậy.
- **Lợi thế thật:** lookback ngắn (1–3 ngày, nơi ta cài hiệu ứng) dương ở **cả hai** nửa, và các giá trị lân cận cũng dương. Nửa sau còn thưởng cho lookback dài — nửa đó của đường giá tình cờ có xu hướng, nhắc rằng một nửa tốt chẳng chứng minh được mấy.

Thói quen rút ra: nhìn toàn bộ bề mặt tham số (heatmap khi có hai tham số), ưu tiên tâm của cao nguyên hơn là đỉnh cao nhất, và nghi ngờ khi giá trị tốt nhất đứng trơ trọi ở rìa lưới.

---

## 12. Checklist "đẹp quá hoá đáng ngờ"

Trước khi ai đó rót tiền, hãy cho backtest đi qua các câu hỏi sau:

| Kiểm tra | Dấu hiệu đỏ |
|---|---|
| Sharpe ratio | Trên ~2 với chiến lược theo ngày, hoặc trên ~3 ở bất cứ đâu ngoài market making/HFT |
| Đường equity | Gần như không có drawdown, hoặc là một đường thẳng |
| Số lần thử | Không ai nói được đã thử bao nhiêu biến thể |
| Look-ahead | Cửa sổ căn giữa, chuẩn hoá toàn mẫu, khớp trong cùng bar, không có truncation test |
| Universe | Thành phần chỉ số hôm nay hoặc coin đang niêm yết hôm nay |
| Chi phí | Không phí, khớp ở mid, không phí vay hay funding, lệnh limit chạm là khớp |
| Capacity | Vị thế lớn so với khối lượng ngày, PnL tập trung ở mã kém thanh khoản |
| Ổn định | Điểm tối ưu nhọn và cô lập; kết quả đảo chiều giữa hai nửa |
| Out-of-sample | Không có walk-forward, hoặc dữ liệu OOS đã bị xem nhiều lần |
| Regime | Chỉ bao một chế độ thị trường; kết quả không chia theo năm |
| Kinh tế | Không giải thích được ai mất tiền cho chiến lược này, và vì sao |
| Tập trung | Phần lớn PnL đến từ vài ngày hoặc vài giao dịch |

> **Góc phỏng vấn:** "Backtest của một ứng viên cho Sharpe 4 trên cổ phiếu Mỹ theo ngày. Bạn kiểm tra gì?" Hãy đi qua checklist thành tiếng: look-ahead (truncation test), survivorship (universe point-in-time), số lần thử và Sharpe tốt nhất kỳ vọng dưới giả thuyết không, chi phí và capacity, kết quả walk-forward và độ ổn định tham số, rồi chia theo năm và theo regime. Người phỏng vấn muốn thấy sự hoài nghi, không phải một phán quyết.

---

## 13. Bài tập thực hành

### Bài 1 — Ước lượng may mắn bằng tay

Bạn đã thử 200 tổ hợp tham số trên 3 năm (756 ngày) dữ liệu ngày. Theo quy tắc kinh nghiệm, Sharpe tốt nhất do may mắn thuần tuý vào khoảng bao nhiêu?

**Đáp án:** `sqrt(252/756) = 0.577`, `sqrt(2·ln 200) = sqrt(10.60) = 3.26`. Tích ≈ **1,88**. Sharpe 1,9 tốt nhất trong 200 lần thử là thứ nhiễu tạo ra được; tự nó không phải bằng chứng của lợi thế.

### Bài 2 — Tìm chỗ look-ahead

```python
df["ma"] = df["close"].rolling(20, center=True).mean()
df["pos"] = np.where(df["close"] < df["ma"], 1, -1)
df["pnl"] = df["pos"].shift(1) * df["close"].pct_change()
```

Đã có `shift(1)`. Chỗ rò rỉ ở đâu?

**Đáp án:** `center=True` khiến trung bình 20 bar dùng cả 10 bar kế tiếp. Shift chỉ làm trễ giao dịch một bar; bản thân tín hiệu đã biết tương lai. Dùng cửa sổ trailing (`center=False`, mặc định). Ở mục 2, cùng lỗi này biến nhiễu thành Sharpe 2,08.

### Bài 3 — Survivorship trong universe

Một researcher tải danh sách thành viên S&P 500 hiện tại và backtest chiến lược "mua 50 cổ phiếu tệ nhất năm trước" từ 2010 đến 2025. Sai ở đâu, sửa thế nào?

**Đáp án:** Universe chỉ có các công ty là thành viên **hôm nay** — những người sống sót, nhiều trong số đó đã hồi phục sau năm tệ. Những công ty tiếp tục giảm đã bị loại khỏi chỉ số hoặc phá sản và bị thiếu, nên "mua cổ phiếu thua lỗ" trông tốt hơn nhiều so với thực tế. Hãy dùng thành phần chỉ số point-in-time cho từng ngày và đưa vào cả cổ phiếu đã huỷ niêm yết cùng lợi nhuận lúc huỷ niêm yết.

### Bài 4 — Chi phí bằng tay

Một chiến lược lãi 12% mỗi năm trước chi phí. Nó giao dịch 100 lần vốn mỗi năm (giá trị một chiều), mỗi đơn vị giao dịch tốn 5 bps. Lợi nhuận ròng là bao nhiêu?

**Đáp án:** Chi phí ≈ 100 × 0.0005 = **5%** vốn mỗi năm. Ròng ≈ 12% − 5% = **7%**. Giảm turnover một nửa xuống 50 lần sẽ tiết kiệm 2,5% mỗi năm — thường là thứ "alpha" rẻ nhất có được.

### Bài 5 — Capacity bằng tay

Với `impact ≈ σ_daily · sqrt(Q/V)`, biến động ngày 2% và khối lượng ngày 50 triệu đô, lệnh 5 triệu đô có impact bao nhiêu? Nếu chiến lược kỳ vọng 40 bps mỗi giao dịch, 5 triệu đô có khả thi không?

**Đáp án:** `Q/V = 0.1`, `sqrt(0.1) = 0.316`, impact ≈ 0.02 × 0.316 = 0.0063 ≈ **63 bps**. Vượt mức lời kỳ vọng 40 bps, nên không: trung bình giao dịch này lỗ. Ở 1 triệu đô, impact khoảng 28 bps, còn lại chừng 12 bps.

### Bài 6 — Cửa sổ huấn luyện ngắn hơn

Đổi `walk_forward` sang huấn luyện trên 1 năm (`train=252`) thay vì 2. Chuyện gì xảy ra với cả hai chuỗi?

**Đáp án:**

```python
for name, phi in (("pure noise", 0.0), ("small real edge", 0.10)):
    oos, chosen = walk_forward(make_returns(phi), grid, train=252)
    print(f"{name:16s} 1-year training: walk-forward OOS Sharpe {sharpe(oos):5.2f}, chosen {chosen}")
```

```text
pure noise       1-year training: walk-forward OOS Sharpe -0.21, chosen [1, 1, 1, 3, 60, 10, 3, 2, 2, 3, 5, 5, 20]
small real edge  1-year training: walk-forward OOS Sharpe  0.74, chosen [1, 1, 1, 5, 60, 1, 3, 2, 2, 3, 5, 5, 60]
```

Cả hai đều tệ đi (0,04 → −0,21 và 0,95 → 0,74). Cửa sổ ngắn hơn cho lựa chọn tham số nhiễu hơn — để ý những cú nhảy lên 60 ngay cả trên chuỗi có lợi thế ngắn hạn. Độ dài cửa sổ tự nó cũng là một tham số, và chọn nó bằng cách nhìn các con số này sẽ là thêm một lần thử nữa.

### Bài 7 — Phỏng vấn: Sharpe 4

"Backtest một chiến lược long/short cổ phiếu theo ngày cho Sharpe 4,0 trong 2015–2024 với max drawdown 3%. Bạn hỏi gì?"

**Đáp án (dàn ý):** Đã thử bao nhiêu biến thể, và với chừng đó lần thử trên 10 năm thì Sharpe tốt nhất kỳ vọng dưới giả thuyết không là bao nhiêu? Universe có point-in-time, có các mã đã huỷ niêm yết không? Feature có chỉ dùng trailing không, truncation test có qua không? Khớp ở giá nào (close của ngày tín hiệu?), chi phí, phí vay và ràng buộc bán khống ra sao? Turnover và capacity so với khối lượng ngày thế nào? Walk-forward cho thấy gì, điểm tối ưu có phải cao nguyên không? Kết quả theo từng năm, và bao nhiêu PnL đến từ 10 ngày tốt nhất? Cuối cùng, câu chuyện kinh tế là gì — ai đứng ở phía bên kia?

---

## 14. Tóm tắt

- Lỗi backtest là **bất đối xứng**: gần như tất cả đều làm kết quả đẹp hơn.
- **Look-ahead** ẩn trong cửa sổ căn giữa, thống kê toàn mẫu, dữ liệu công bố muộn và cách chọn universe; dùng feature trailing, dữ liệu point-in-time và truncation test.
- **Survivorship**: trong mô phỏng của ta, bỏ 238 cổ phiếu bị huỷ niêm yết đẩy lợi nhuận năm từ 8,83% lên 16,10%. Dùng bộ dữ liệu có cả tài sản đã chết và thành phần chỉ số point-in-time.
- **Overfitting**: trên nhiễu thuần, biến thể tốt nhất trong 3.689 đạt Sharpe 1,49 in-sample, và các biến thể đứng đầu không hơn trung bình khi out-of-sample. Tốt nhất trong 1.000 chiến lược không lợi thế trung bình đạt Sharpe ≈ 2,3 trên hai năm. Hãy đếm và báo cáo số lần thử.
- **Chi phí và capacity** có thể xoá một lợi thế thật: Sharpe 1,76 còn 0,33 ở 10 bps; luật căn bậc hai giới hạn quy mô.
- **Regime thay đổi**: test qua nhiều regime, ưu tiên lợi thế có lý do kinh tế, dự trù suy giảm.
- Phòng thủ bằng **walk-forward analysis**, một holdout cuối cùng, **cao nguyên tham số** và checklist "đẹp quá hoá đáng ngờ".

### Thuật ngữ chính

| Thuật ngữ | Nghĩa đơn giản |
|---|---|
| Look-ahead bias | Dùng thông tin chưa có tại thời điểm ra quyết định |
| Point-in-time data | Dữ liệu đúng như những gì đã biết vào mỗi ngày trong quá khứ |
| Survivorship bias | Chỉ test trên tài sản vẫn còn tồn tại |
| Data snooping | Thử nhiều ý tưởng trên cùng dữ liệu rồi giữ cái tốt nhất |
| Overfitting | Khớp với nhiễu trong mẫu thay vì một quy luật lặp lại được |
| In-sample / out-of-sample | Dữ liệu dùng để xây chiến lược / dữ liệu giữ lại để kiểm tra |
| Walk-forward analysis | Lặp lại fit trên quá khứ, test trên cửa sổ kế tiếp, theo dòng thời gian |
| Parameter stability | Kết quả vẫn tốt với các giá trị tham số lân cận |
| Capacity | Lượng vốn chiến lược chạy được trước khi impact ăn hết lợi thế |
| Regime change | Thay đổi hành vi thị trường làm gãy các quan hệ cũ |

### Đọc thêm

- Marcos López de Prado, *Advances in Financial Machine Learning* — các chương về overfitting trong backtest và deflated Sharpe ratio.
- Bailey, Borwein, López de Prado và Zhu, "Pseudo-Mathematics and Financial Charlatanism" (2014), về overfitting trong backtest.
- Ernest Chan, *Quantitative Trading* — chương về các cạm bẫy khi backtest.

Bài tiếp theo: **36 — Backtest phân tán**, nơi ta chạy song song hàng nghìn backtest — và phải đếm từng cái một.
