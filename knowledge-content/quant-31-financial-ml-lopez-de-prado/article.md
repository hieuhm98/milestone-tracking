# Financial Machine Learning – Các ý tưởng của López de Prado

## 1. Vì sao chủ đề này quan trọng với quant developer

Một researcher cho bạn xem mô hình gradient boosting dự đoán hướng đi 20 bar tới của một ETF với độ chính xác cross-validation 68%. Hai tháng sau khi chạy live, tỷ lệ đúng của nó chỉ như tung đồng xu. Không ai sửa code. Thứ hỏng gần như chắc chắn nằm trong *pipeline*: bar được dựng thế nào, nhãn (label) được định nghĩa ra sao, fold được chia thế nào và đã thử bao nhiêu biến thể trước khi chọn biến thể này.

Cuốn *Advances in Financial Machine Learning* (Wiley, 2018) của Marcos López de Prado liệt kê đúng những lỗi pipeline đó cùng công cụ để sửa. Phần lớn cách sửa là **kỹ thuật** — bộ dựng bar, bộ gán nhãn, bộ chia CV, nhật ký các lần thử — nên chúng rơi vào bàn của quant developer. Mỗi ý tưởng dưới đây đi kèm một demo nhỏ trên dữ liệu mô phỏng; code được viết riêng cho khoá học, không chép từ sách.

> **Không phải lời khuyên đầu tư.** Đây là các bài tập thống kê và kỹ thuật trên dữ liệu mô phỏng. Backtest không phải lời hứa, và giao dịch tiền thật cần giới hạn rủi ro.

## 2. Vì sao dữ liệu tài chính làm hỏng ML chuẩn

ML sách giáo khoa giả định mẫu là **IID** (độc lập và cùng phân phối), dữ liệu dồi dào và tín hiệu mạnh. Thị trường vi phạm cả ba.

| Giả định sách giáo khoa | Thực tế tài chính | Hệ quả |
|---|---|---|
| Mẫu độc lập | Nhãn từ các cửa sổ tương lai chồng lấn dùng chung lợi suất | CV bị rò rỉ; số mẫu hiệu dụng ít hơn nhiều |
| Cùng phân phối | Chế độ thị trường thay đổi (biến động, thanh khoản, chính sách) | Mô hình fit ở chế độ này hỏng ở chế độ sau |
| Tín hiệu mạnh | Tỷ lệ tín hiệu/nhiễu cực nhỏ; phần lớn thứ fit được là nhiễu | Dễ overfit, khó phát hiện |
| Thử nghiệm miễn phí | Mỗi backtest là thêm một lần rút từ cùng một lịch sử | Lần thử tốt nhất trông tuyệt vời nhờ may mắn |

Mỗi công cụ dưới đây nhắm vào một dòng của bảng này.

## 3. Bar thay thế: lấy mẫu theo mức hoạt động

**Time bar** (một bar mỗi phút hoặc mỗi ngày) coi một phút trưa vắng vẻ và phút ngay sau thông báo của ngân hàng trung ương là như nhau, nên lợi suất của chúng trộn giai đoạn yên ả với giai đoạn dữ dội và có **đuôi dày** (fat tails). Cách thay thế là lấy mẫu khi *mức hoạt động* chạm một ngưỡng:

| Loại bar | Một bar mới đóng khi… | Ghi chú |
|---|---|---|
| **Tick bar** | Đã có N giao dịch | Nhạy với việc chia nhỏ lệnh |
| **Volume bar** | Đã giao dịch N đơn vị | Bỏ qua mức giá |
| **Dollar bar** | Đã giao dịch N đô la giá trị | Bền với thay đổi giá và tách cổ phiếu |
| Imbalance / run bar | Mất cân bằng dòng lệnh vượt mức kỳ vọng | Nâng cao |

Hãy kiểm chứng trên dữ liệu giao dịch mô phỏng, trong đó hoạt động đến theo các chế độ bận rộn kéo dài cỡ một giờ, và mỗi giao dịch làm giá dịch một chút:

```python
import numpy as np
import pandas as pd
from scipy import stats

rng = np.random.default_rng(42)

# 20 days x 390 minutes of simulated trades. Activity comes in regimes that last
# about an hour: busy minutes have 20x more trades, and every trade moves the price.
minutes = 20 * 390
busy = np.zeros(minutes, dtype=bool)
for m in range(1, minutes):
    switch = rng.random() < (1 / 60 if busy[m - 1] else 1 / 240)
    busy[m] = busy[m - 1] != switch
n_trades = rng.poisson(np.where(busy, 200, 10))          # trades per minute
n = n_trades.sum()
minute = np.repeat(np.arange(minutes), n_trades)
price = 100 * np.exp(np.cumsum(rng.normal(0, 0.0004, n)))  # each trade moves price
qty = rng.integers(1, 50, n)
df = pd.DataFrame({"minute": minute, "price": price, "dollar": price * qty})
print(f"trades: {n:,}  busy minutes: {busy.mean():.0%}")

# Time bars: last price every 15 minutes
time_close = df.groupby(df["minute"] // 15)["price"].last()

# Dollar bars: close a bar whenever cumulative traded value crosses a threshold
threshold = df["dollar"].sum() / len(time_close)          # same bar count on average
bar_id = (df["dollar"].cumsum() // threshold).astype(int)
dollar_close = df.groupby(bar_id)["price"].last()

for name, close in [("time bars", time_close), ("dollar bars", dollar_close)]:
    r = np.log(close).diff().dropna()
    print(f"{name:<12} n={len(r):4d}  excess kurtosis={stats.kurtosis(r):5.2f}  "
          f"Jarque-Bera={stats.jarque_bera(r).statistic:8.1f}")
```
```text
trades: 443,250  busy minutes: 25%
time bars    n= 519  excess kurtosis= 5.48  Jarque-Bera=   650.0
dollar bars  n= 519  excess kurtosis= 0.28  Jarque-Bera=     1.8
```

Cùng số bar, hình dạng rất khác: bar 15 phút có excess kurtosis 5.5 (phân phối chuẩn là 0) vì 15 phút bận rộn chứa số giao dịch làm dịch giá nhiều gấp 20 lần 15 phút yên ắng. Mỗi dollar bar chứa lượng giao dịch xấp xỉ nhau, nên lợi suất gần chuẩn.

> **Common misconception:** "Dollar bar làm dữ liệu thành phân phối chuẩn." Nó làm dữ liệu *gần* IID hơn bằng cách lấy mẫu theo nhịp thông tin đều hơn. Dữ liệu thật vẫn có những cú nhảy, và ngưỡng (thường đặt theo số bar mục tiêu mỗi ngày) rất quan trọng.

## 4. Gán nhãn: horizon cố định và triple barrier

Muốn huấn luyện bộ phân loại thì cần nhãn. Lối tắt thường dùng là nhãn **horizon cố định** `y = sign(lợi suất trong h bar tới)`. Nó bỏ qua **đường đi** (một lệnh bị cắt lỗ ở −5% trước khi hồi lên +1% vẫn được nhãn +1) và, với vùng chết cố định, bỏ qua **độ biến động** (1% là rất lớn trong ngày yên ả, chẳng là gì trong ngày dữ dội).

**Phương pháp triple barrier** (ba rào chắn) gán nhãn mỗi sự kiện theo rào nào bị giá chạm trước:

```text
 upper: entry · (1 + pt · σ)  ─────────────────────────  touched first -> +1
 entry *~~/\~~/\/\~~~>                                  |
 lower: entry · (1 − sl · σ)  ─────────────────────────  touched first -> −1
                                     vertical: t0 + h bars ┘ touched first -> 0
```

Rào trên = chốt lời (`pt · σ`), rào dưới = cắt lỗ (`sl · σ`), rào dọc = thời gian nắm giữ tối đa (ở đây nhãn 0; sách cũng bàn phương án dùng dấu của lợi suất). Các rào co giãn theo độ biến động hiện tại σ, và nhãn phản ánh đúng cách một lệnh thật có stop và take-profit sẽ kết thúc.

### Tính tay

Giá 100, 101, 99.5, 102.5 … với σ = 1% và `pt = sl = 2`: rào cho lệnh vào ở 100 là 102 và 98. Bar 1 là +1%, bar 2 là −0.5%, bar 3 là +2.5% ≥ +2% → chạm rào trên trước: **nhãn +1, t1 = bar 3**.

## 5. Triple barrier bằng code

```python
import numpy as np
import pandas as pd


def triple_barrier(close, events, vol, pt=2.0, sl=2.0, horizon=10):
    """For each event time t0: upper barrier close*(1+pt*vol), lower close*(1-sl*vol),
    vertical barrier `horizon` bars later. Returns end time t1, return and label."""
    out = []
    px = close.to_numpy()
    for t0 in events:
        i0 = close.index.get_loc(t0)
        i_end = min(i0 + horizon, len(px) - 1)
        path = px[i0:i_end + 1] / px[i0] - 1                 # returns from t0
        up, dn = pt * vol[t0], -sl * vol[t0]
        hit_up = np.argmax(path >= up) if (path >= up).any() else None
        hit_dn = np.argmax(path <= dn) if (path <= dn).any() else None
        first = min(h for h in (hit_up, hit_dn, i_end - i0) if h is not None)
        if first == hit_up:
            label = 1
        elif first == hit_dn:
            label = -1
        else:
            label = 0                                        # vertical barrier
        out.append((t0, close.index[i0 + first], path[first], label))
    return pd.DataFrame(out, columns=["t0", "t1", "ret", "label"]).set_index("t0")


if __name__ == "__main__":
    close = pd.Series([100, 101, 99.5, 102.5, 103, 101, 98, 97, 99, 100.5])
    vol = pd.Series(0.01, index=close.index)                 # 1% per-bar volatility
    print(triple_barrier(close, events=[0, 4], vol=vol, horizon=4))
```
```text
    t1       ret  label
t0                     
0    3  0.025000      1
4    6 -0.048544     -1
```

Sự kiện thứ hai, vào ở 103, cho thấy vì sao đường đi quan trọng: bar 5 ở −1.94%, vừa trong rào cắt lỗ 2%; bar 6 lao xuyên qua tới −4.85%. Nhãn là −1 với thời điểm kết thúc `t1 = 6`. **Thời điểm kết thúc** đó quan trọng ngang với nhãn — mục 7 và 8 sẽ dùng nó.

Ghi chú kỹ thuật: σ chỉ được dùng **dữ liệu tới t0** (ví dụ EWM std của lợi suất quá khứ); các sự kiện thường được lọc (bộ lọc CUSUM trong sách, hoặc đơn giản "mỗi 5 bar"); và trong production bộ gán nhãn là một batch job ghi `(t0, t1, ret, label)` ra Parquet — một bảng duy nhất nuôi việc huấn luyện, trọng số mẫu và chia CV.

## 6. Meta-labelling

Thường bạn đã có một **mô hình chính** (primary model) quyết định *chiều* (long hay short): giao cắt đường trung bình, một luật của researcher, một quan điểm cơ bản. **Meta-labelling** huấn luyện một mô hình *thứ hai* trả lời câu hỏi hẹp hơn: **"lệnh cụ thể này của mô hình chính có thắng không?"** Đầu ra của nó — một xác suất — được dùng để bỏ qua lệnh xấu hoặc định cỡ lệnh tốt.

Mô hình phụ không phải học chiều đi (khó); nó học *khi nào mô hình chính hoạt động* (dễ hơn), nâng **precision** (độ chính xác của các lệnh được chọn) đổi lại ít lệnh hơn. Dưới đây, mô hình chính đi theo xu hướng chỉ hiệu quả trong chế độ yên ả, và độ biến động là đặc trưng (feature) để lộ ra chế độ đó. Lưu hàm ở mục 5 thành `tb.py`, rồi:

```python
import numpy as np
import pandas as pd
import statsmodels.api as sm
from tb import triple_barrier

rng = np.random.default_rng(42)
n = 4000
# Two regimes that last ~100 bars: calm (trend-following works) and wild (pure noise)
wild = np.zeros(n, dtype=bool)
for t in range(1, n):
    wild[t] = wild[t - 1] != (rng.random() < 0.01)
r, drift = np.zeros(n), 0.0
for t in range(1, n):
    drift = 0.97 * drift + rng.normal(0, 0.0008)          # a slowly changing trend
    if wild[t]:
        r[t] = rng.normal(0, 0.015)                       # wild regime: noise only
    else:
        r[t] = drift + rng.normal(0, 0.005)               # calm regime: trend shows
close = pd.Series(100 * np.exp(np.cumsum(r)))
vol = close.pct_change().ewm(span=50).std()

# Primary model: trade in the direction of the last 5-bar move, every 5th bar
events = close.index[60:-10:5]
side = np.sign(close.diff(5))[events]
bars = triple_barrier(close, events, vol, pt=2, sl=2, horizon=10)
pnl = side * bars["ret"]                                  # return of following the side
meta = (pnl > 0).astype(int)                              # 1 = the primary bet paid off

# Secondary model: P(primary is right | current volatility), fit on the first half
feat = np.log(vol[events])
half = len(events) // 2
X = sm.add_constant(feat)
logit = sm.Logit(meta.iloc[:half], X.iloc[:half]).fit(disp=0)
p = logit.predict(X.iloc[half:])
take = p > 0.5

test_pnl, test_meta = pnl.iloc[half:], meta.iloc[half:]
print(f"test bets: {len(test_pnl)}")
print(f"primary only   : hit rate {test_meta.mean():.1%}  mean ret/bet {test_pnl.mean():+.4f}")
print(f"primary + meta : hit rate {test_meta[take].mean():.1%}  mean ret/bet "
      f"{test_pnl[take].mean():+.4f}  bets taken {take.sum()}")
```
```text
test bets: 393
primary only   : hit rate 56.7%  mean ret/bet +0.0020
primary + meta : hit rate 68.3%  mean ret/bet +0.0060  bets taken 142
```

Ngoài mẫu, mô hình phụ giữ 142 trên 393 lệnh, nâng tỷ lệ thắng từ 56.7% lên 68.3% và gấp ba lợi suất trung bình mỗi lệnh. Nó chỉ được fit trên nửa đầu — fit trên toàn bộ sự kiện sẽ rò rỉ.

> **Góc phỏng vấn:** "Meta-labelling là gì và vì sao dùng nó?" Mô hình chính quyết định chiều; một bộ phân loại phụ dự đoán từng lệnh của mô hình chính có chạm rào chốt lời không; xác suất đó dùng để lọc hoặc định cỡ vị thế. Nó tách bạch chiều đi với việc định cỡ lệnh, và cho phép một luật chính đơn giản, dễ giải thích hưởng lợi từ ML mà không để ML chọn chiều.

## 7. Nhãn chồng lấn và độ độc nhất của mẫu

Nhãn dựng từ 20 bar tới tại thời điểm t dùng chung 19 bar với nhãn tại t+1. Các mẫu **không độc lập**: mô hình học cả hai là đang thấy cùng một thông tin hai lần, và một mẫu test có cửa sổ nhãn chồng lên cửa sổ của mẫu train thì không phải phép thử công bằng.

López de Prado đo điều này bằng **concurrency** (độ đồng thời) và **uniqueness** (độ độc nhất):

- **Concurrency** `c_t` = số nhãn đang "sống" (cửa sổ `[t0, t1]` phủ bar t).
- **Uniqueness** của một nhãn tại bar t là `1 / c_t`; **uniqueness trung bình** là trung bình trên suốt vòng đời của nhãn.

```python
import numpy as np

# Three labels on bars 0..5, each with a start t0 and an end t1 (inclusive)
t0 = np.array([0, 1, 4])
t1 = np.array([2, 3, 5])
n_bars = 6

concurrency = np.zeros(n_bars)
for a, b in zip(t0, t1):
    concurrency[a:b + 1] += 1                 # how many labels are "alive" at each bar
print("concurrency per bar:", concurrency)

for i, (a, b) in enumerate(zip(t0, t1), 1):
    u = (1 / concurrency[a:b + 1]).mean()     # average uniqueness over the label's life
    print(f"label {i}: bars {a}-{b}  average uniqueness = {u:.3f}")
```
```text
concurrency per bar: [1. 2. 2. 1. 1. 1.]
label 1: bars 0-2  average uniqueness = 0.667
label 2: bars 1-3  average uniqueness = 0.667
label 3: bars 4-5  average uniqueness = 1.000
```

Nhãn 1 và 2 dùng chung bar 1–2, nên mỗi nhãn chỉ "của riêng mình" hai phần ba; nhãn 3 không chồng với ai. Ứng dụng: **trọng số mẫu** (để 20 mẫu chồng lấn không được tính như 20 bằng chứng độc lập), ước lượng thô **số mẫu hiệu dụng** (tổng uniqueness), và **sequential bootstrap** khi bagging, ưu tiên rút những mẫu ít chồng lấn nhất với các mẫu đã rút.

## 8. K-fold cross-validation có purging và embargo

K-fold thông thường **xáo trộn** mẫu vào các fold. Khi nhãn chồng lấn, các "hàng xóm" của một mẫu test — dùng chung phần lớn lợi suất tương lai với nó — nằm trong tập train, và bất kỳ mô hình nào nhận ra được "hàng xóm" đều đạt điểm cao mà chẳng học được gì thật.

Cách sửa gồm hai phần:

- **Purging** (thanh lọc): loại khỏi tập train mọi mẫu có cửa sổ nhãn `[t0, t1]` chồng lên bất kỳ cửa sổ nhãn test nào.
- **Embargo** (cấm vận): loại thêm vài mẫu *ngay sau* khối test, vì các feature như trung bình trượt mang thông tin của giai đoạn test sang các bar kế tiếp.

```text
 time ──────────────────────────────────────────────────────────────>
 [ train ............ ][purge][====== test fold ======][purge][embargo][ train ...... ]
```

Demo dưới đây làm lộ rò rỉ. Feature là hai chuỗi ngẫu nhiên trôi chậm, **không** có khả năng dự báo; nhãn là dấu của tổng 20 lợi suất tới; mô hình là bộ phân loại 1-nearest-neighbour, rất giỏi nhận ra các mẫu "gần nhau".

```python
import numpy as np

rng = np.random.default_rng(42)
n, h = 2000, 20                                   # samples, label horizon in bars

# Features: two slowly drifting series with NO predictive power
x = np.cumsum(rng.normal(0, 1, (n + h, 2)), axis=0)[:n]
# Label: sign of the NEXT h returns -> labels of neighbouring samples overlap
r = rng.normal(0, 1, n + h)
y = np.sign(np.array([r[i + 1:i + 1 + h].sum() for i in range(n)]))


def one_nn_accuracy(train, test):
    d = ((x[test, None, :] - x[None, train, :]) ** 2).sum(axis=2)
    pred = y[train][d.argmin(axis=1)]             # label of the nearest training point
    return (pred == y[test]).mean()


def cv(kind, k=5, embargo=20):
    idx = np.arange(n)
    if kind == "shuffled":
        folds = np.array_split(rng.permutation(idx), k)
    else:
        folds = np.array_split(idx, k)            # contiguous blocks in time
    scores = []
    for test in folds:
        train = np.setdiff1d(idx, test)
        if kind == "purged":
            a, b = test.min(), test.max()
            # purge: drop training labels whose window [j, j+h] overlaps [a, b+h]
            overlap = (train + h >= a) & (train <= b + h)
            # embargo: also drop the next `embargo` samples after the test block
            after = (train > b + h) & (train <= b + h + embargo)
            train = train[~overlap & ~after]
        scores.append(one_nn_accuracy(train, test))
    return np.mean(scores)


for kind in ["shuffled", "contiguous", "purged"]:
    print(f"{kind:<11} k-fold accuracy: {cv(kind):.1%}")
```
```text
shuffled    k-fold accuracy: 68.5%
contiguous  k-fold accuracy: 50.6%
purged      k-fold accuracy: 46.8%
```

Sự thật là 50%: không có gì dự báo được. K-fold xáo trộn báo **68.5%** — hoàn toàn là rò rỉ từ nhãn chồng lấn cộng feature tự tương quan. Fold liền khối đã loại phần lớn; purging và embargo loại nốt. Kết quả purged rơi dưới 50% do ngẫu nhiên: với nhãn 20 bar chồng lấn, 2,000 dự đoán test chỉ chứa khoảng 100 kết quả độc lập, nên nhiễu ±5% là bình thường — lại đúng ý của mục 7.

> **Try it yourself:** đặt `h = 1` (nhãn không còn chồng lấn) và chạy lại. Ở một lần chạy, ba điểm số thành 47.6%, 50.8% và 51.3% — "kỹ năng" của k-fold xáo trộn biến mất, chứng tỏ nó đến từ chồng lấn chứ không từ feature.

Sách mở rộng ý này thành **combinatorial purged CV (CPCV)**: test trên mọi tổ hợp k trong N nhóm thời gian và ghép các mảnh thành nhiều đường backtest — một phân phối hiệu suất thay vì một con số.

> **Common misconception:** "Dùng `TimeSeriesSplit` là hết rò rỉ." Chia walk-forward sửa được thứ tự, nhưng nếu nhãn nhìn trước 20 bar thì 20 mẫu train cuối vẫn chồng lên các nhãn test đầu tiên. Bạn vẫn phải purge (và thường cả embargo) ở mọi ranh giới.

## 9. Độ quan trọng của feature: MDI, MDA, SFI

Trước khi tin một mô hình, hãy hỏi nó thực sự dùng feature nào. Sách so sánh ba phương pháp:

| Phương pháp | Cách hoạt động | Điểm mạnh | Điểm yếu |
|---|---|---|---|
| **MDI** (mean decrease impurity) | Với cây: mức giảm impurity từ các lần chia theo từng feature, trong mẫu | Nhanh, có sẵn với random forest | Trong mẫu; không phân biệt tín hiệu với nhiễu đã fit |
| **MDA** (mean decrease accuracy) | Chấm điểm ngoài mẫu, rồi **hoán vị** một feature và đo mức giảm | Mọi mô hình, mọi metric, ngoài mẫu | Chậm; các feature tương quan che lấp nhau |
| **SFI** (single feature importance) | Điểm ngoài mẫu của mô hình chỉ dùng từng feature | Không có hiệu ứng thay thế | Bỏ sót tương tác |

Hai quy tắc: dùng **purged CV** bên trong MDA/SFI, nếu không độ quan trọng sẽ thừa hưởng rò rỉ của mục 8; và coi chừng **hiệu ứng thay thế** (substitution effect) — nếu hai feature mang cùng thông tin, hoán vị một cái hầu như không hại gì, nên cả hai trông như không quan trọng (hãy gom cụm hoặc trực giao hoá các feature tương quan trước). Triết lý: dùng độ quan trọng để tìm *vì sao* điều gì đó hoạt động, rồi backtest lời giải thích — chứ không làm ngược lại.

## 10. Vi phân phân số (fractional differentiation)

Mức giá không dừng; sai phân nguyên thành lợi suất (`d = 1`) làm chuỗi dừng nhưng vứt bỏ **trí nhớ** về việc mức giá đang ở đâu.

**Vi phân phân số** áp dụng `(1 − B)^d` với `d` không nguyên trong khoảng 0 đến 1 (B là toán tử lùi, `B·x_t = x_{t−1}`). Khai triển ra các trọng số:

```text
w_0 = 1,    w_k = −w_{k−1} · (d − k + 1) / k
y_t = Σ_k w_k · x_{t−k}
d = 0.5: 1, −0.5, −0.125, −0.0625, −0.0391, …   (slowly decaying: long memory)
d = 1:   1, −1, 0, 0, …                        (plain first difference)
```

Biến thể **cửa sổ cố định (FFD)** bỏ các trọng số nhỏ hơn một ngưỡng để mọi đầu ra dùng cùng số giá trị quá khứ. Mục tiêu: **d nhỏ nhất** vượt qua kiểm định tính dừng, giữ lại nhiều trí nhớ nhất.

```python
import numpy as np
from statsmodels.tsa.stattools import adfuller


def ffd_weights(d, threshold=1e-4):
    """Weights of (1 - B)^d, cut off once they become smaller than `threshold`."""
    w = [1.0]
    k = 1
    while True:
        w_k = -w[-1] * (d - k + 1) / k
        if abs(w_k) < threshold:
            break
        w.append(w_k)
        k += 1
    return np.array(w)


def frac_diff(x, d, threshold=1e-4):
    w = ffd_weights(d, threshold)
    # y_t = sum_k w_k * x_{t-k}, using a fixed window of len(w) past values
    return np.convolve(x, w, mode="valid"), len(w)


print("first weights for d=0.5:", np.round(ffd_weights(0.5)[:5], 4))

# A log-price with a slowly mean-reverting component on top of a random walk
rng = np.random.default_rng(42)
n = 3000
rw = np.cumsum(rng.normal(0, 0.01, n))
ou = np.zeros(n)
for t in range(1, n):
    ou[t] = 0.995 * ou[t - 1] + rng.normal(0, 0.01)
log_p = np.log(100) + rw + ou

for d in [0.0, 0.2, 0.4, 0.6, 0.8, 1.0]:
    y, width = frac_diff(log_p, d)
    corr = np.corrcoef(y, log_p[width - 1:])[0, 1]
    p = adfuller(y, maxlag=1, autolag=None)[1]
    print(f"d={d:.1f}  window={width:4d}  ADF p={p:.3f}  corr with log price={corr:.3f}")
```
```text
first weights for d=0.5: [ 1.     -0.5    -0.125  -0.0625 -0.0391]
d=0.0  window=   1  ADF p=0.576  corr with log price=1.000
d=0.2  window= 497  ADF p=0.014  corr with log price=0.946
d=0.4  window= 282  ADF p=0.000  corr with log price=0.787
d=0.6  window= 140  ADF p=0.000  corr with log price=0.511
d=0.8  window=  64  ADF p=0.000  corr with log price=0.229
d=1.0  window=   2  ADF p=0.000  corr with log price=0.009
```

Ở đây `d = 0.2` đã qua ADF ở mức 5% mà vẫn tương quan 0.95 với log giá, trong khi `d = 1` (lợi suất) gần như không giữ gì. d nhỏ cần cửa sổ dài (497 giá trị), nên bạn mất những bar đầu tiên; và ADF chỉ là thước đo, không phải bằng chứng — hãy kiểm tra độ ổn định qua các giai đoạn.

## 11. Backtest overfitting và deflated Sharpe ratio

Mỗi biến thể bạn thử là thêm một lần rút từ cùng một lịch sử; chỉ báo cáo cái tốt nhất là bạn đang báo cáo **giá trị lớn nhất của nhiều con số nhiễu**, vốn bị lệch lên. Đó là **backtest overfitting**.

**Deflated Sharpe ratio** (Bailey & López de Prado, 2014) hiệu chỉnh điều này theo hai bước:

1. Ước lượng Sharpe ratio kỳ vọng của **lần thử tốt nhất trong N lần thử không có kỹ năng**, dựa trên phương sai của Sharpe ratio giữa các lần thử:

```text
SR_0 = sqrt(V[SR_n]) · ( (1 − γ_e) · Φ⁻¹(1 − 1/N) + γ_e · Φ⁻¹(1 − 1/(N·e)) )
γ_e ≈ 0.5772 (Euler–Mascheroni constant),  Φ⁻¹ = inverse standard normal CDF
```

2. Tính **probabilistic Sharpe ratio** của chiến lược tốt nhất so với `SR_0` thay vì so với 0. Nó tính tới độ dài mẫu T, độ lệch γ₃ và độ nhọn γ₄ của lợi suất (SR ở đây tính theo từng kỳ, chưa annualise):

```text
PSR(SR*) = Φ( (SR − SR*) · sqrt(T − 1) / sqrt(1 − γ₃·SR + (γ₄ − 1)/4 · SR²) )
DSR = PSR(SR_0)
```
```python
import numpy as np
from scipy import stats

rng = np.random.default_rng(42)
n_trials, T = 100, 1000                       # 100 strategy variants, 1000 daily returns
# Every variant is pure noise: true Sharpe = 0
rets = rng.normal(0, 0.01, (n_trials, T))
sr = rets.mean(axis=1) / rets.std(axis=1, ddof=1)        # per-day Sharpe ratios
best = sr.argmax()
sr_best = sr[best]
print(f"best of {n_trials}: daily SR={sr_best:.4f}  annualised={sr_best * np.sqrt(252):.2f}")

# Expected maximum Sharpe among N trials with zero true skill (Bailey & Lopez de Prado)
euler = 0.5772156649
sr_var = sr.var(ddof=1)
sr0 = np.sqrt(sr_var) * ((1 - euler) * stats.norm.ppf(1 - 1 / n_trials)
                         + euler * stats.norm.ppf(1 - 1 / (n_trials * np.e)))
print(f"expected max SR from luck alone: daily={sr0:.4f}  annualised={sr0 * np.sqrt(252):.2f}")


def psr(sr_hat, sr_ref, T, skew, kurt):
    """Probabilistic Sharpe ratio: P(true SR > sr_ref) given T observations."""
    z = (sr_hat - sr_ref) * np.sqrt(T - 1) / np.sqrt(
        1 - skew * sr_hat + (kurt - 1) / 4 * sr_hat**2)
    return stats.norm.cdf(z)


x = rets[best]
skew, kurt = stats.skew(x), stats.kurtosis(x, fisher=False)   # kurt = 3 for normal
print(f"PSR vs 0 (ignores the 100 trials): {psr(sr_best, 0.0, T, skew, kurt):.3f}")
print(f"Deflated SR (benchmark = expected max): {psr(sr_best, sr0, T, skew, kurt):.3f}")
```
```text
best of 100: daily SR=0.1014  annualised=1.61
expected max SR from luck alone: daily=0.0862  annualised=1.37
PSR vs 0 (ignores the 100 trials): 0.999
Deflated SR (benchmark = expected max): 0.683
```

Cả 100 biến thể đều là nhiễu, vậy mà cái tốt nhất có Sharpe annualise 1.61 — "có ý nghĩa" 99.9% nếu so với 0. So với mức tốt nhất kỳ vọng từ 100 lần thử may mắn (1.37), deflated Sharpe ratio chỉ là 0.68, thấp xa ngưỡng thường dùng 0.95. Bài học kỹ thuật: **ghi log mọi lần thử** (cấu hình, khoảng dữ liệu, kết quả) để biết N, không để nó bị quên.

> **Góc phỏng vấn:** "Đồng nghiệp thử 200 tổ hợp tham số và cái tốt nhất có Sharpe 2. Bạn có tin không?" Hỏi đã thử bao nhiêu lần, các lần thử tương quan thế nào, độ dài mẫu và phân phối lợi suất; deflate Sharpe theo số lần thử; xác nhận trên dữ liệu chưa từng đụng tới.

## 12. Bài tập thực hành

### Bài 1 — Triple barrier bằng tay

Vào lệnh ở 50 với σ = 2% và `pt = sl = 1.5`, rào dọc sau 5 bar. Các giá đóng cửa tiếp theo là 50.4, 49.6, 48.9, 48.3, 49.0. Nhãn, bar kết thúc và lợi suất là gì?

**Đáp án:** các rào là 50 · 1.03 = 51.5 và 50 · 0.97 = 48.5. Lợi suất: +0.8%, −0.8%, −2.2%, **−3.4%** (48.3 ≤ 48.5). Nhãn **−1**, kết thúc ở bar 4, lợi suất −3.4%. Chạy `triple_barrier` trên đường giá này in ra `t1 = 4, ret = -0.034, label = -1`.

### Bài 2 — Uniqueness bằng tay

Ba nhãn trên bar 0–5 phủ `[0, 3]`, `[2, 5]` và `[2, 3]`. Tính concurrency từng bar và uniqueness trung bình của mỗi nhãn.

**Đáp án:** concurrency = `[1, 1, 3, 3, 1, 1]`. Nhãn 1: (1 + 1 + ⅓ + ⅓) / 4 = **0.667**. Nhãn 2: (⅓ + ⅓ + 1 + 1) / 4 = **0.667**. Nhãn 3: (⅓ + ⅓) / 2 = **0.333** — nó nằm trọn trong các bar đông đúc nên phải có trọng số thấp nhất. Code uniqueness ở mục 7 xác nhận `[0.667, 0.667, 0.333]`.

### Bài 3 — Mẫu nào bị purge?

2,000 mẫu, nhãn nhìn trước `h = 20` bar, embargo 20. Fold test là mẫu 400–599. Những mẫu train nào bị loại?

**Đáp án:** purge mọi `j` có `j + 20 ≥ 400` và `j ≤ 599 + 20`, tức **380–399** (nhãn của chúng chạm vào khối test) và **600–619** (cửa sổ của chúng chồng lên cửa sổ nhãn test). Embargo loại tiếp **620–639**. Tập train giữ 0–379 và 640–1999.

### Bài 4 — Trọng số FFD

Tính bốn trọng số đầu tiên với `d = 0.4`.

**Đáp án:** `w_0 = 1`, `w_1 = −1 · (0.4 − 0) / 1 = −0.4`, `w_2 = 0.4 · (0.4 − 1) / 2 = −0.12`, `w_3 = 0.12 · (0.4 − 2) / 3 = −0.064`. `ffd_weights(0.4)[:4]` in ra `[1, -0.4, -0.12, -0.064]`.

### Bài 5 — Lần thử tốt nhất phải tốt cỡ nào?

Bạn đã thử N = 50 biến thể; độ lệch chuẩn Sharpe ratio theo ngày của chúng là 0.03. Biến thể tốt nhất sẽ đạt Sharpe theo ngày bao nhiêu chỉ nhờ may mắn?

**Đáp án:** `SR_0 = 0.03 · (0.4228 · Φ⁻¹(0.98) + 0.5772 · Φ⁻¹(1 − 1/(50e)))`. Chạy công thức cho **0.068 mỗi ngày ≈ 1.08 annualise** (× √252). Một biến thể tốt nhất có Sharpe annualise 1.1 không hơn gì may mắn.

### Bài 6 — Tìm chỗ rò rỉ

```python
vol = close.pct_change().rolling(50, center=True).std()
bars = triple_barrier(close, events, vol)
```

**Đáp án:** `center=True` dùng 25 bar *sau* mỗi điểm, nên độ rộng rào (và mọi feature dựng từ `vol`) biết trước độ biến động tương lai. Dùng cửa sổ lùi — `rolling(50).std()` hoặc `ewm(span=50).std()` — và nếu giá trị tại t phải biết trước khi hành động tại t thì thêm `.shift(1)`.

## 13. Tóm tắt

- **Dollar bar** (hoặc volume bar) lấy mẫu theo mức hoạt động; lợi suất của chúng gần chuẩn hơn time bar.
- **Triple barrier** gán nhãn theo rào chạm trước — chốt lời, cắt lỗ hay hết giờ — với rào co giãn theo độ biến động, và ghi lại thời điểm kết thúc của từng nhãn.
- **Meta-labelling** giữ chiều từ mô hình chính và học *khi nào* nên đặt cược, nâng precision.
- **Uniqueness** đo mức chồng lấn của nhãn; dùng cho trọng số mẫu và sequential bootstrap.
- **Purged và embargoed CV** loại các mẫu train có nhãn chồng lên tập test; k-fold xáo trộn có thể báo 68% trên dữ liệu thuần nhiễu.
- **MDA/SFI** với purged CV tốt hơn MDI trong mẫu.
- **Vi phân phân số** tìm d nhỏ nhất làm chuỗi dừng mà vẫn giữ trí nhớ.
- **Deflated Sharpe ratio** so kết quả tốt nhất của bạn với mức tốt nhất kỳ vọng từ N lần thử may mắn — nên hãy ghi log mọi lần thử.

### Thuật ngữ chính

| Thuật ngữ | Nghĩa dễ hiểu |
|---|---|
| Dollar bar | Bar đóng sau khi giao dịch đủ một lượng giá trị cố định |
| Triple-barrier method | Gán nhãn theo rào chạm trước: chốt lời, cắt lỗ hay hết giờ |
| Meta-labelling | Mô hình thứ hai dự đoán lệnh của mô hình chính có thắng không |
| Concurrency | Số nhãn có cửa sổ phủ một bar nhất định |
| Average uniqueness | Phần cửa sổ mà một nhãn "có riêng" cho mình |
| Purging | Loại các mẫu train có nhãn chồng lên nhãn test |
| Embargo | Loại các mẫu train ngay sau khối test |
| MDA | Độ quan trọng theo hoán vị, đo ngoài mẫu |
| Fractional differentiation | Sai phân với d không nguyên để giữ trí nhớ |
| Deflated Sharpe ratio | Mức ý nghĩa của Sharpe đã hiệu chỉnh theo số lần thử và phân phối không chuẩn |

### Đọc thêm

- Marcos López de Prado, *Advances in Financial Machine Learning* (Wiley, 2018).
- D. Bailey & M. López de Prado, "The Deflated Sharpe Ratio: Correcting for Selection Bias, Backtest Overfitting and Non-Normality", *Journal of Portfolio Management*, 2014.

Tiếp theo: topic 32 mở đầu Phase 5 — dữ liệu thị trường thực sự đi vào hệ thống của bạn thế nào: tick, delta của order book, sequence number và một WebSocket collector trên AWS.
