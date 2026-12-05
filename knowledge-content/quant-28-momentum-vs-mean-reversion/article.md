# Momentum và mean reversion

## 1. Vì sao chủ đề này quan trọng với quant developer

Hai researcher cùng nhìn một lịch sử giá BTC. Người thứ nhất nói "BTC có xu hướng: hãy mua khi giá phá đỉnh". Người thứ hai nói "BTC hay đi quá đà: hãy đánh ngược những cú biến động lớn". Cả hai đều có backtest kiếm ra tiền. Cả hai có thể cùng đúng, ở những khung thời gian khác nhau, trong những giai đoạn khác nhau, sau những mức chi phí khác nhau, và cả hai cũng có thể đang tự lừa mình.

**Momentum** (thứ đang tăng sẽ còn tăng thêm một thời gian) và **mean reversion** (thứ đi quá xa sẽ quay lại) là hai họ chiến lược giao dịch cơ bản. Gần như mọi chiến lược hệ thống đều là phiên bản tinh chỉnh của một trong hai, hoặc kết hợp cả hai. Là quant developer, bạn sẽ cài đặt cả hai rất nhiều lần: dạng vector hoá cho research, dạng event-driven cho production, có chi phí, không look-ahead, trên dữ liệu mà researcher không vô tình "chọn khéo".

Chủ đề này gồm cả hai họ và lý do chúng có thể hoạt động, công cụ đo tính cách của một chuỗi giá (**variance ratio** và **số mũ Hurst**), và cài đặt dạng vector hoá cho từng chiến lược trên dữ liệu mô phỏng, kết thúc bằng một bảng cho thấy mỗi chiến lược thắng ở đâu và thua ở đâu.

> **Không phải lời khuyên đầu tư.** Toàn bộ dữ liệu là mô phỏng, được dựng có chủ đích để có (hoặc không có) từng tính chất. Thị trường thật chuyển qua lại giữa các hành vi và backtest không phải là lời hứa.

---

## 2. Hai họ chiến lược

**Momentum** đặt cược rằng kẻ thắng gần đây sẽ tiếp tục thắng và kẻ thua sẽ tiếp tục thua. **Mean reversion** (hồi quy về trung bình) đặt cược rằng giá bị kéo xa khỏi một mức "bình thường" sẽ quay lại.

Momentum có hai dạng:

- **Momentum chuỗi thời gian** (time-series momentum, còn gọi là **trend following**): xét từng tài sản riêng lẻ. Nếu return quá khứ của *chính nó* dương thì long; âm thì short. Ví dụ: long BTC khi đường trung bình 20 ngày nằm trên đường trung bình 100 ngày.
- **Momentum cắt ngang** (cross-sectional momentum): so sánh các tài sản với nhau. Xếp hạng một tập tài sản (ví dụ 50 cổ phiếu) theo return quá khứ, mua nhóm đầu, short nhóm cuối. Bạn có thể long một cổ phiếu đang giảm, miễn là nó giảm ít hơn những mã khác.

Mean reversion cũng chia như vậy: một tài sản quay về trung bình của chính nó (z-score, Bollinger Bands, RSI), hoặc phiên bản tương đối như pairs trading (chủ đề 29).

Họ nào xuất hiện phụ thuộc nhiều vào **khung thời gian**. Các phát hiện kinh điển trong nghiên cứu tài chính (mô tả ở mức khái quát):

| Khung thời gian | Hành vi điển hình trong nghiên cứu | Tham khảo |
|---|---|---|
| Trong ngày tới khoảng 1 tháng | **Đảo chiều** ngắn hạn ở từng cổ phiếu | Jegadeesh (1990), Lehmann (1990) |
| Khoảng 3 tới 12 tháng | **Momentum** cắt ngang ở cổ phiếu | Jegadeesh & Titman (1993) |
| 1 tới 12 tháng, nhiều thị trường futures | **Momentum** chuỗi thời gian | Moskowitz, Ooi & Pedersen (2012) |
| 3 tới 5 năm | **Đảo chiều** dài hạn | De Bondt & Thaler (1985) |

Các hiệu ứng này là trung bình trên rất nhiều tài sản và nhiều thập kỷ. Chúng khác nhau theo thị trường và giai đoạn, có cái đã yếu đi sau khi được công bố, và không nói gì về tháng tới của một tài sản cụ thể.

---

## 3. Vì sao chúng có thể hoạt động, và chúng thất bại thế nào

Có hai kiểu giải thích lớn cho một hiệu ứng bền bỉ: **hành vi** (con người mắc những sai lầm có thể dự đoán) và **rủi ro** (lợi nhuận là tiền công cho việc gánh một rủi ro người khác né tránh).

| | Momentum | Mean reversion |
|---|---|---|
| Giải thích hành vi | **Phản ứng thiếu** (under-reaction): tin tức được hấp thụ chậm; sau đó **tâm lý bầy đàn** và đu theo xu hướng kéo dài biến động | **Phản ứng thái quá** (over-reaction): hoảng loạn và hưng phấn đẩy giá đi quá xa; nhu cầu thanh khoản tạo ra lệch giá tạm thời |
| Giải thích rủi ro / cấu trúc | Gánh rủi ro sập; vốn di chuyển chậm; dòng tiền hedge (ví dụ quỹ tái cân bằng sau một biến động) | Bạn là **người cung cấp thanh khoản**: mua khi người khác buộc phải bán và được trả công cho việc đó |
| Thất bại thế nào | **Momentum crash**: đảo chiều đột ngột sau một xu hướng dài, thường khi thị trường đang giảm bật tăng mạnh (Daniel & Moskowitz, "Momentum Crashes", 2016, lấy năm 2009 làm ví dụ) | **Đổi chế độ** (regime change): biến động "tạm thời" hoá ra là vĩnh viễn (vỡ nợ, huỷ niêm yết, một xu hướng mới); lỗ cứ lớn dần trong khi bạn mua thêm |

Hai hệ quả thực tế:

- **Hình dạng PnL khác nhau.** Trend following thường lỗ nhỏ nhiều lần và thắng lớn thỉnh thoảng (skew dương). Mean reversion thường thắng nhỏ nhiều lần và thua lớn thỉnh thoảng (skew âm, chủ đề 26). Hit rate trong backtest sẽ cho thấy điều đó.
- **Chúng thường hedge cho nhau.** Khi thị trường có xu hướng, mean reversion lỗ còn momentum lãi; khi thị trường đi ngang giật cục thì ngược lại. Nhiều quỹ chạy cả hai.

---

## 4. Đo tính cách của chuỗi giá: autocorrelation và variance ratio

Trước khi chọn họ chiến lược, hãy đo xem chuỗi giá cư xử thế nào. Ý tưởng: với một **bước ngẫu nhiên** (random walk), return hôm nay không cho biết gì về ngày mai, nên các return không tương quan và phương sai tăng đúng tỉ lệ với thời gian.

- **Autocorrelation bậc 1 của return**: dương gợi ý momentum, âm gợi ý mean reversion. Ở tần suất ngày nó thường rất nhỏ và nhiễu.
- **Variance ratio** (Lo & MacKinlay, 1988): so phương sai của return q ngày với q lần phương sai return 1 ngày:

`VR(q) = Var(r_q) / (q × Var(r_1))`

`VR = 1` với random walk. `VR > 1` nghĩa là các bước cộng dồn (có xu hướng): biến động q ngày lớn hơn mức mà các bước độc lập tạo ra. `VR < 1` nghĩa là các bước triệt tiêu nhau (mean reverting).

Tính tay: return ngày có std 1%, nên q × Var(r_1) trong 5 ngày = 5 × 1 = 5 (đơn vị %²). Nếu return 5 ngày quan sát được có std 2%, phương sai của nó là 4 và VR(5) = 4 / 5 = **0.8**: biến động theo tuần nhỏ hơn mức random walk tạo ra, một dấu hiệu của mean reversion.

Đoạn code mô phỏng ba chuỗi log-giá dài 2,520 ngày (mười năm): một **random walk** thuần, một chuỗi **có xu hướng** với drift thay đổi chậm, và một chuỗi **mean reverting** Ornstein–Uhlenbeck (mỗi ngày nó khép lại 5% khoảng cách tới trung bình, half-life là ln 2 / 0.05 ≈ 14 ngày). Rồi nó đo cả ba (cột Hurst được giải thích ở mục sau).

```python
import numpy as np
import pandas as pd

def make_series(n=2520, seed=42):
    """Three simulated log-price series: random walk, trending, mean-reverting."""
    rng = np.random.default_rng(seed)
    eps = rng.normal(0, 0.01, (3, n))
    # 1) random walk: independent daily returns
    rw = np.cumsum(eps[0])
    # 2) trending: the drift itself wanders slowly (persistent AR(1) drift)
    mu = np.zeros(n)
    shocks = rng.normal(0, 0.0003, n)
    for t in range(1, n):
        mu[t] = 0.99 * mu[t - 1] + shocks[t]
    trend = np.cumsum(mu + eps[1])
    # 3) mean-reverting: Ornstein-Uhlenbeck around 0 (theta = 0.05 per day)
    mr = np.zeros(n)
    for t in range(1, n):
        mr[t] = mr[t - 1] - 0.05 * mr[t - 1] + eps[2, t]
    idx = pd.bdate_range("2015-01-01", periods=n)
    return pd.DataFrame({"random_walk": rw, "trending": trend, "mean_rev": mr}, index=idx)

def variance_ratio(logp, q):
    """VR(q) = Var(q-day returns) / (q * Var(1-day returns)); 1 for a random walk."""
    r1 = logp.diff().dropna()
    rq = logp.diff(q).dropna()
    return rq.var() / (q * r1.var())

def hurst(logp, lags=range(2, 100)):
    """Hurst exponent from how the std of lagged differences grows: std ~ lag^H."""
    tau = [np.std(logp.values[lag:] - logp.values[:-lag]) for lag in lags]
    return np.polyfit(np.log(list(lags)), np.log(tau), 1)[0]

px = make_series()
print("series        ac1(ret)  VR(5)  VR(20)  Hurst")
for col in px:
    s = px[col]
    ac1 = s.diff().autocorr()
    print(f"{col:12s}  {ac1:8.3f}  {variance_ratio(s, 5):5.2f}  "
          f"{variance_ratio(s, 20):6.2f}  {hurst(s):5.2f}")
```

```text
series        ac1(ret)  VR(5)  VR(20)  Hurst
random_walk      0.047   1.08    1.05   0.49
trending         0.058   1.19    1.94   0.74
mean_rev        -0.027   0.89    0.63   0.24
```

Các chỉ số khớp với cách dữ liệu được dựng: VR(20) là 1.05 với random walk, 1.94 với chuỗi có xu hướng và 0.63 với chuỗi mean reverting. Để ý rằng **autocorrelation bậc 1 gần như vô dụng**: 0.047 của random walk (thuần nhiễu) gần với 0.058 của chuỗi có xu hướng. Xu hướng lộ ra ở khung dài hơn, vì vậy VR(20) phân biệt chúng tốt hơn hẳn VR(5).

Lệch bao nhiêu thì có ý nghĩa? Với return q ngày chồng lấn và dữ liệu độc lập, sai số chuẩn của VR(q) xấp xỉ `sqrt(2(2q − 1)(q − 1) / (3qT))`. Với q = 20 và T = 2,520 nó là 0.099, nên VR = 1.94 cao hơn 1 khoảng 9.5 lần sai số chuẩn, 0.63 thấp hơn 3.7 lần, còn 1.05 của random walk chỉ cao hơn 0.5 lần: không có ý nghĩa, đúng như mong đợi. (Lo và MacKinlay còn đưa ra một phiên bản chịu được volatility thay đổi, nên ưu tiên dùng trên dữ liệu thật.)

---

## 5. Số mũ Hurst

**Số mũ Hurst** `H` (đặt theo tên nhà thuỷ văn học H. E. Hurst, người nghiên cứu lũ sông Nile) mô tả độ lớn điển hình của một biến động tăng thế nào theo khung thời gian:

`std(price change over lag τ) ∝ τ^H`

| H | Ý nghĩa | Biến động theo thời gian |
|---|---|---|
| 0.5 | Random walk | Tăng như sqrt(τ) |
| > 0.5 | Bền bỉ, có xu hướng | Tăng nhanh hơn sqrt(τ) |
| < 0.5 | Phản bền bỉ, mean reverting | Tăng chậm hơn sqrt(τ) |

Tính tay: nếu thay đổi 1 ngày có std 1% và thay đổi 100 ngày có std 10%, thì 100^H = 10 → H = log(10) / log(100) = **0.5**. Nếu thay đổi 100 ngày chỉ có std 5%: H = log(5) / log(100) ≈ **0.35**, mean reverting.

Hàm `hurst` ở trên làm đúng việc này với các lag từ 2 tới 99: tính std của các hiệu theo lag rồi fit một đường thẳng trong không gian log–log; hệ số góc là H. Kết quả: 0.49 (random walk), 0.74 (có xu hướng), 0.24 (mean reverting).

Dùng H cẩn thận:

- Nó **nhiễu** với cỡ mẫu thực tế và phụ thuộc vào dải lag bạn fit. Bài 7 cho thấy random walk thuần dài năm năm cho H ở bất kỳ đâu từ khoảng 0.38 tới 0.56.
- Các cách ước lượng khác nhau (rescaled range R/S, phương pháp phương sai ở trên, detrended fluctuation analysis) cho giá trị khác nhau trên cùng dữ liệu.
- Một chuỗi có thể có xu hướng ở khung này và hồi quy ở khung khác; một con số duy nhất che mất điều đó.

> **Hiểu lầm thường gặp:** "H = 0.55 trên BTC chứng minh nó có xu hướng, nên trend following sẽ kiếm tiền." Một giá trị sát 0.5 như vậy nằm trong vùng nhiễu của phép ước lượng, và ngay cả hiệu ứng thật cũng có thể quá nhỏ để sống sót qua chi phí.

---

## 6. Trend following: giao cắt đường trung bình và breakout

Hai quy tắc momentum chuỗi thời gian kinh điển:

- **Giao cắt đường trung bình** (moving-average crossover): long khi đường trung bình nhanh (20 ngày) nằm trên đường chậm (100 ngày), ngược lại thì short. Đường trung bình làm mượt nhiễu; điểm giao cắt là tín hiệu.
- **Breakout** (kênh **Donchian**, theo tên Richard Donchian): long khi giá lập đỉnh mới 50 ngày, short khi lập đáy mới 50 ngày, còn lại giữ nguyên vị thế hiện tại.

Hàm backtest là trái tim của mọi phép thử dạng vector hoá, và nó chứa hai quy tắc ngăn những bug phổ biến nhất:

1. **Dịch vị thế đi một ngày.** Tín hiệu tính từ giá đóng cửa hôm nay chỉ có thể kiếm return của *ngày mai*.
2. **Tính chi phí trên turnover**, tức trị tuyệt đối của thay đổi vị thế (chủ đề 25). Ở đây là 2 bps mỗi đơn vị.

Đoạn code này nối tiếp script ở mục 4 (dùng lại `px`, `np` và `pd`); mục 7 và 8 tiếp tục nối vào nó.

Kênh giá trong `breakout` cũng dùng `.shift(1)`: giá hôm nay được so với đỉnh của 50 ngày *trước đó*. Nếu không, giá hôm nay không bao giờ vượt được một mức max đã bao gồm chính nó.

```python
def backtest(logp, pos, cost_bps=2.0):
    """Daily strategy returns: yesterday's position times today's return, minus costs."""
    ret = np.expm1(logp.diff())
    held = pos.shift(1).fillna(0.0)                # decided at today's close, earns tomorrow
    turnover = held.diff().abs().fillna(held.abs())
    return (held * ret - turnover * cost_bps / 1e4).dropna()

def sharpe(x):
    return x.mean() / x.std() * np.sqrt(252)

def ma_crossover(logp, fast=20, slow=100):
    """+1 when the fast moving average is above the slow one, else -1."""
    p = np.exp(logp)
    return np.sign(p.rolling(fast).mean() - p.rolling(slow).mean())

def breakout(logp, n=50):
    """Donchian breakout: long at a new n-day high, short at a new n-day low, else hold."""
    hi = logp.rolling(n).max().shift(1)            # channel from PAST days only
    lo = logp.rolling(n).min().shift(1)
    sig = pd.Series(np.where(logp > hi, 1.0, np.where(logp < lo, -1.0, np.nan)),
                    index=logp.index)
    return sig.ffill().fillna(0.0)

def report(name, rule):
    row = [sharpe(backtest(px[c], rule(px[c]))) for c in px.columns]
    print(f"{name:12s}" + "".join(f"{v:13.2f}" for v in row))

print("Sharpe, net " + "".join(f"{c:>13s}" for c in px.columns))
report("MA 20/100", ma_crossover)
report("breakout 50", breakout)
```

```text
Sharpe, net   random_walk     trending     mean_rev
MA 20/100           -0.10         1.91        -1.14
breakout 50          0.25         2.32        -1.36
```

Cả hai quy tắc xu hướng đạt Sharpe khoảng 2 trên chuỗi có xu hướng, lỗ rõ trên chuỗi mean reverting, và lảng vảng quanh 0 trên random walk (0.25 và −0.10 nằm trong vùng nhiễu với mười năm dữ liệu). Chuỗi có xu hướng được mô phỏng mạnh có chủ đích; Sharpe của trend following thật thường thấp hơn nhiều.

> **Tự làm thử:** đổi `fast`/`slow` thành 10/50 và 50/200 rồi nhìn cột trending. Sharpe có ổn định tương đối không? Một quy tắc chỉ chạy được với đúng một cặp tham số thì nhiều khả năng đã bị overfit (chủ đề 35).

---

## 7. Mean reversion: z-score và Bollinger Bands

Phiên bản mean reversion tương ứng: đo giá đang cách trung bình gần đây bao xa, tính bằng đơn vị volatility gần đây. Đó là **z-score**:

`z_t = (price_t − mean of last n) / std of last n`

**Bollinger Bands** là cùng ý tưởng vẽ lên biểu đồ: hai dải ở trung bình động ± 2 độ lệch chuẩn. Z-score trên +2 nghĩa là giá đóng cửa trên dải trên.

Quy tắc: short khi z > +1 (bị kéo lên), long khi z < −1 (bị kéo xuống), đứng ngoài khi ở giữa. Tính tay: trung bình 20 ngày là 100, std 20 ngày là 2, giá hôm nay 103 → z = (103 − 100) / 2 = **1.5** → short.

```python
def zscore_revert(logp, n=20, entry=1.0):
    """Fade stretched moves: short when z > entry, long when z < -entry, else flat."""
    z = (logp - logp.rolling(n).mean()) / logp.rolling(n).std()
    return pd.Series(np.where(z > entry, -1.0, np.where(z < -entry, 1.0, 0.0)),
                     index=logp.index)

report("z-score 20", zscore_revert)
```

```text
z-score 20          -0.47        -2.18         1.06
```

Hình ảnh phản chiếu của mục 6: Sharpe khoảng 1 trên chuỗi mean reverting, lỗ nặng trên chuỗi có xu hướng (−2.18: nó cứ short một thị trường cứ tăng mãi), và nhiễu trên random walk.

Những chi tiết thực tế quan trọng khi cài đặt thật:

- **Quy tắc thoát**: quy tắc này đứng ngoài ngay khi |z| < 1. Cách khác là giữ tới khi z cắt 0, hoặc dùng stop theo thời gian.
- **Cửa sổ nhìn lại**: cửa sổ 20 ngày nên xấp xỉ half-life của quá trình hồi quy (ở đây khoảng 14 ngày). Chủ đề 29 sẽ ước lượng half-life đúng cách.
- **Không có stop cho lệnh thua** là cách kinh điển khiến mean reversion cháy tài khoản: một mức giá "bị kéo xa" có thể là một chế độ mới.

---

## 8. RSI như một tín hiệu mean reversion

**Relative Strength Index (RSI)**, do J. Welles Wilder giới thiệu năm 1978, là một trong những chỉ báo kỹ thuật được nhắc tới nhiều nhất. Nó so độ lớn của các nhịp tăng gần đây với các nhịp giảm trên thang 0–100:

`RS = average gain / average loss`, `RSI = 100 − 100 / (1 + RS)`

Tính tay với trung bình đơn giản trên sáu thay đổi giá: +1, −0.5, +0.8, +0.2, −0.3, +0.6. Tổng tăng là 2.6, tổng giảm là 0.8 (cả hai được chia trung bình cho cùng 6 kỳ nên tỉ số không đổi): RS = 2.6 / 0.8 = 3.25, RSI = 100 − 100 / 4.25 ≈ **76.5**. Cách đọc kinh điển: trên 70 là "quá mua", dưới 30 là "quá bán". Phiên bản của Wilder làm mượt các trung bình theo hàm mũ với α = 1/n, đúng như code làm.

```python
def rsi(price, n=14):
    """Wilder's RSI: 100 - 100 / (1 + avg_gain / avg_loss), smoothed with alpha = 1/n."""
    d = price.diff()
    gain = d.clip(lower=0).ewm(alpha=1 / n, adjust=False).mean()
    loss = (-d).clip(lower=0).ewm(alpha=1 / n, adjust=False).mean()
    return 100 - 100 / (1 + gain / loss)

def rsi_revert(logp):
    r = rsi(np.exp(logp))
    return pd.Series(np.where(r < 30, 1.0, np.where(r > 70, -1.0, 0.0)), index=logp.index)

report("RSI 30/70", rsi_revert)
print("days in market:", {c: f"{(rsi_revert(px[c]) != 0).mean():.0%}" for c in px.columns})
```

```text
RSI 30/70            0.23        -2.08         0.49
days in market: {'random_walk': '11%', 'trending': '32%', 'mean_rev': '4%'}
```

Ở đây RSI cư xử như một z-score thô hơn: kiếm tiền trên chuỗi mean reverting (0.49), lỗ nặng trên chuỗi có xu hướng, và là nhiễu trên random walk. Để ý dòng cuối: với RSI 14 ngày và ngưỡng 30/70, chiến lược chỉ ở trong thị trường **4%** số ngày trên chuỗi mean reverting, nên Sharpe của nó dựa trên rất ít lệnh. Luôn báo cáo một quy tắc hoạt động thường xuyên tới mức nào.

Bài học không phải "RSI hiệu quả" hay "RSI vô dụng". Một chỉ báo chỉ là một phép biến đổi của giá quá khứ. Nó có kiếm ra tiền hay không phụ thuộc vào hành vi của chuỗi ở khung thời gian mà chỉ báo nhìn vào.

---

## 9. Momentum cắt ngang

Momentum cắt ngang xếp hạng các tài sản với nhau. Phiên bản giáo khoa trên cổ phiếu là **momentum 12-1**: xếp hạng theo return 12 tháng qua **bỏ qua tháng gần nhất**, mua nhóm đầu, short nhóm cuối, tái cân bằng hằng tháng. Bỏ qua tháng cuối để tránh hiệu ứng đảo chiều ngắn hạn ở mục 2 (và hiện tượng bid–ask bounce ở các giá gần nhất).

Mô phỏng dưới đây dựng 50 tài sản có return kỳ vọng trôi chậm và độc lập với nhau, cộng một yếu tố thị trường chung tác động lên tất cả. Cứ 21 ngày, nó long 10 mã đầu và short 10 mã cuối theo return 12-1, với trọng số ±10%.

```python
import numpy as np
import pandas as pd

rng = np.random.default_rng(42)
n_days, n_assets = 2520, 50
# Each asset's expected return drifts slowly (persistent), plus a common market factor
mu = np.zeros((n_days, n_assets))
for t in range(1, n_days):
    mu[t] = 0.995 * mu[t - 1] + rng.normal(0, 0.00004, n_assets)
market = rng.normal(0.0003, 0.01, (n_days, 1))
rets = pd.DataFrame(mu + market + rng.normal(0, 0.015, (n_days, n_assets)))

# 12-1 momentum: return over the past 252 days, skipping the most recent 21
lookback = (1 + rets).rolling(231).apply(np.prod, raw=True).shift(21) - 1
rebal = np.arange(252, n_days, 21)                      # rebalance every ~month
weights = pd.DataFrame(np.nan, index=rets.index, columns=rets.columns)
for t in rebal:
    rank = lookback.iloc[t].rank()
    w = np.where(rank > n_assets - 10, 0.1, np.where(rank <= 10, -0.1, 0.0))
    weights.iloc[t] = w                                 # long top 10, short bottom 10
weights = weights.ffill().fillna(0.0)
strat = (weights.shift(1) * rets).sum(axis=1).iloc[253:]   # decided at t, earned from t+1

print(f"long-short momentum: ann return {strat.mean() * 252:.1%}, "
      f"vol {strat.std() * np.sqrt(252):.1%}, Sharpe {strat.mean() / strat.std() * np.sqrt(252):.2f}")
print(f"correlation with the market factor: {np.corrcoef(strat, market[253:, 0])[0, 1]:.2f}")
```

```text
long-short momentum: ann return 5.0%, vol 10.8%, Sharpe 0.46
correlation with the market factor: -0.01
```

Ba điều cần để ý:

- Sổ long-short **trung tính với thị trường theo cấu trúc**: tương quan với yếu tố thị trường là −0.01. Momentum cắt ngang kiếm tiền từ *khác biệt* giữa các tài sản, không phải từ hướng đi của thị trường.
- Lợi thế **khiêm tốn** (Sharpe 0.46 trước chi phí), gần thực tế hơn các xu hướng mạnh của từng tài sản ở trên, và tái cân bằng hằng tháng 20 mã có turnover thật.
- `.shift(21)` trên lookback và `weights.shift(1)` trên PnL là hai chốt chặn look-ahead. Bỏ một trong hai là backtest âm thầm đẹp lên.

Cài đặt thật còn thêm nhiều thứ: tập tài sản không bị survivorship bias (chủ đề 35), trung tính theo ngành hoặc beta, điều chỉnh volatility cho từng chân, và chi phí vay cho phần short.

---

## 10. Phụ thuộc vào chế độ thị trường

Gom các Sharpe ratio từ mục 6–8 (tất cả đã trừ 2 bps mỗi đơn vị turnover):

| Quy tắc | Random walk | Có xu hướng | Mean reverting |
|---|---|---|---|
| Giao cắt MA 20/100 | −0.10 | **1.91** | −1.14 |
| Breakout 50 | 0.25 | **2.32** | −1.36 |
| Z-score 20, ngưỡng 1 | −0.47 | −2.18 | **1.06** |
| RSI 14, 30/70 | 0.23 | −2.08 | **0.49** |

Bảng này là toàn bộ chủ đề trong một hình: **không quy tắc nào tự nó tốt hay xấu; nó tốt hay xấu đối với một chế độ** (regime). Thị trường thật chuyển chế độ, ví dụ một thị trường crypto chạy xu hướng mạnh nhiều tháng rồi đi ngang giật cục cả năm. Cách người làm nghề xử lý:

- Chạy **cả hai họ** và xác định kích thước sao cho không họ nào áp đảo (chủ đề 27).
- Dùng **bộ lọc chế độ**: chỉ chạy quy tắc xu hướng khi variance ratio cuốn chiếu hoặc một chỉ số đo sức mạnh xu hướng kiểu ADX cao, chỉ chạy mean reversion khi nó thấp. Mỗi bộ lọc thêm tham số, nên hãy kiểm tra ngoài mẫu.
- Khớp **khung thời gian**: một chuỗi có thể hồi quy trong ngày và có xu hướng theo tháng. Đo VR ở đúng khung bạn giao dịch.
- Chấp nhận **những giai đoạn dài đi ngang hoặc lỗ**. Một chiến lược trend following trong năm thị trường đi ngang không hỏng; nó chỉ đang ở sai chế độ.

> **Góc phỏng vấn:** "Chiến lược mean reversion của bạn lỗ 15% tháng này trong khi tài sản tăng 40%. Bạn kiểm tra gì?" Đây có phải đổi chế độ không (VR và Hurst trên dữ liệu gần đây)? Kích thước vị thế có đang tăng dần theo khoản lỗ không (bình quân giá xuống)? Có stop hay giới hạn thời gian không? Chi phí hay phí vay có thay đổi không? Rồi mới quyết định có cắt giảm size hay không, chứ không chỉ hỏi "mô hình có sai không".

---

## 11. Cạm bẫy trong backtest momentum và mean reversion

- **Look-ahead**: quên `shift(1)` trên vị thế hoặc trên kênh giá. Bài 4 cho thấy backtest breakout trên random walk thuần nhảy từ Sharpe 0.25 lên 0.71 chỉ vì lỗi này.
- **Chi phí**: mean reversion giao dịch thường xuyên (ra vào quanh trung bình); lợi nhuận đảo chiều ngắn hạn thường nhỏ hơn cả spread. Trend following giao dịch ít hơn nhưng trả phí cho mỗi lần bị giật ngược.
- **Đào bới tham số**: thử 20 cửa sổ × 10 ngưỡng trên một chuỗi sẽ tình cờ tìm ra một tổ hợp trông đẹp (kiểm định nhiều lần ở chủ đề 14, overfitting ở chủ đề 35).
- **Thời gian trong thị trường ngắn**: quy tắc RSI 30/70 hoạt động 4% số ngày có Sharpe dựa trên vài chục lệnh.
- **Survivorship bias** trong phép thử cắt ngang: tập tài sản gồm các mã đang nằm trong chỉ số hôm nay sẽ loại mất những mã thua đã bị huỷ niêm yết, thổi phồng cả kết quả momentum lẫn đảo chiều.
- **Khớp lệnh close-to-close**: tín hiệu từ giá đóng cửa được khớp ở chính giá đóng cửa đó là giả định bạn giao dịch trong phiên đóng cửa đúng mức giá ấy.
- **Skew âm bị Sharpe che giấu**: mean reversion không có stop có thể cho Sharpe đẹp cho tới khi gặp một lần đổi chế độ (chủ đề 26).

---

## 12. Bài tập thực hành

### Bài 1 — Variance ratio tính tay

Return ngày có std 1.2%. Return 5 ngày không chồng lấn có std 2.0%. Tính VR(5) và diễn giải.

**Đáp án:** VR(5) = 2.0² / (5 × 1.2²) = 4 / 7.2 ≈ **0.56**. Biến động theo tuần nhỏ hơn nhiều so với mức các bước ngày độc lập tạo ra, nên các bước triệt tiêu nhau một phần: dấu hiệu **mean reversion** ở khung tuần (hãy kiểm tra ý nghĩa thống kê trước khi giao dịch).

### Bài 2 — Hurst tính tay

Std của thay đổi giá 1 ngày là 1% và của thay đổi 64 ngày là 16%. Ước lượng H.

**Đáp án:** 64^H = 16 → H = log(16) / log(64) = 4/6 ≈ **0.67** > 0.5: hành vi bền bỉ, có xu hướng (random walk sẽ cho 8%, tức sqrt(64) × 1%).

### Bài 3 — RSI tính tay

Dùng sáu thay đổi ở mục 8 (+1, −0.5, +0.8, +0.2, −0.3, +0.6), tính RSI trung bình đơn giản và cho biết quy tắc 30/70 sẽ làm gì.

**Đáp án:** Tăng 2.6, giảm 0.8, RS = 3.25, RSI = 100 − 100 / 4.25 ≈ **76.5** > 70: "quá mua", nên quy tắc sẽ **short**. Có kiếm được tiền hay không phụ thuộc vào chế độ của chuỗi.

### Bài 4 — Tìm bug look-ahead

Backtest của một đồng nghiệp dùng `held = pos.fillna(0.0)` thay vì `held = pos.shift(1).fillna(0.0)`. Trên chuỗi random walk, Sharpe của quy tắc breakout tăng từ 0.25 lên 0.71. Vì sao một chiến lược trên random walk thuần lại "tốt lên"?

**Đáp án:** Không có shift, vị thế quyết định ở giá đóng cửa hôm nay ăn return **của hôm nay**. Breakout long đúng vào những ngày giá đóng cửa ở đỉnh mới, tức những ngày có return dương, nên nó "kiếm" một biến động đã xảy ra rồi. Trên random walk mọi lợi thế thật đều bằng 0; con số 0.71 hoàn toàn là look-ahead. Chạy cả hai phiên bản trên dữ liệu mô phỏng cho 0.71 (lỗi) và 0.25 (đúng).

### Bài 5 — Chỉnh ngưỡng z-score

Đổi `entry` từ 1.0 thành 2.0 trong `zscore_revert` và chạy lại trên chuỗi mean reverting. Sharpe và thời gian trong thị trường thay đổi thế nào?

**Đáp án:** Với ngưỡng 1.0: Sharpe **1.06**, trong thị trường **50%** số ngày. Với ngưỡng 2.0: Sharpe **0.70**, trong thị trường **10%** số ngày. Ngưỡng cao hơn chỉ giao dịch các độ lệch cực đoan (và hiếm) hơn; ở đây sự kén chọn không bù được số lệnh bị mất. Không nên chọn kết quả nào chỉ bằng cách tối đa hoá Sharpe trong mẫu.

### Bài 6 — Vì sao là "12-1"?

Giải thích vì sao momentum cắt ngang trên cổ phiếu thường bỏ qua tháng gần nhất.

**Đáp án:** Ở khung tới khoảng một tháng, từng cổ phiếu có xu hướng **đảo chiều** (mục 2), một phần do hiệu ứng thanh khoản và bid–ask bounce. Gộp tháng cuối vào là trộn tín hiệu đảo chiều vào tín hiệu momentum và làm nó yếu đi. Bỏ qua tháng đó cũng tạo một khoảng đệm giữa tín hiệu và lệnh, giảm độ nhạy với những giá gần nhất vốn nhiều nhiễu.

### Bài 7 — Phỏng vấn: H = 0.58 có phải bằng chứng của xu hướng?

Một đồng nghiệp tính được H = 0.58 trên năm năm (1,260 ngày) log-giá BTC theo ngày và đề xuất một chiến lược trend following. Dùng mô phỏng, 0.58 bất thường tới mức nào với một random walk thuần?

**Đáp án:** Chạy hàm `hurst` trên 200 random walk mô phỏng dài 1,260 ngày (seed 0–199) cho trung bình **0.48** và khoảng 90% từ **0.38 tới 0.56**. Vậy 0.58 chỉ vừa nhỉnh ra ngoài vùng mà nhiễu thuần tạo ra, và đó là một ước lượng từ một mẫu duy nhất. Trước khi xây gì: kiểm tra variance ratio kèm sai số chuẩn, kiểm tra ở khung bạn sẽ giao dịch, xem từng giai đoạn con, và chạy quy tắc xu hướng có chi phí trên dữ liệu ngoài mẫu.

---

## 13. Tóm tắt

- **Momentum** cược vào sự tiếp diễn, **mean reversion** cược vào việc quay về bình thường. Momentum chuỗi thời gian xét từng tài sản riêng; momentum cắt ngang xếp hạng các tài sản với nhau.
- Họ nào xuất hiện phụ thuộc vào **khung thời gian**: đảo chiều ngắn hạn (tới ~1 tháng), momentum (~3–12 tháng), đảo chiều dài hạn (3–5 năm) trong nghiên cứu cổ phiếu kinh điển.
- Giải thích theo **hành vi** (phản ứng thiếu và thái quá, bầy đàn) hoặc theo **rủi ro** (rủi ro sập, cung cấp thanh khoản). Momentum thất bại trong **cú sập đảo chiều**; mean reversion thất bại khi **đổi chế độ**.
- Đo một chuỗi bằng **variance ratio** (1 với random walk, >1 có xu hướng, <1 hồi quy) và **số mũ Hurst** (0.5, >0.5, <0.5); cả hai đều nhiễu.
- Quy tắc xu hướng (giao cắt MA, breakout) và quy tắc hồi quy (z-score, Bollinger, RSI) chỉ vài dòng pandas; những dòng quan trọng là `shift(1)` và chi phí trên turnover.
- Mọi quy tắc đều **phụ thuộc chế độ**: trong mô phỏng, quy tắc tốt nhất của mỗi họ đạt Sharpe khoảng 1–2 ở chế độ của mình và lỗ nặng ở chế độ kia.

### Thuật ngữ chính

| Thuật ngữ | Nghĩa đơn giản |
|---|---|
| Momentum chuỗi thời gian | Long một tài sản sau khi nó tăng, short sau khi nó giảm |
| Momentum cắt ngang | Long những mã thắng tương đối, short những mã thua tương đối |
| Trend following | Giao dịch theo hướng của một biến động đã hình thành |
| Mean reversion | Cược rằng giá bị kéo xa sẽ quay về trung bình |
| Variance ratio | Phương sai return q ngày chia cho q lần phương sai 1 ngày |
| Số mũ Hurst | Biến động tăng nhanh thế nào theo khung thời gian; 0.5 là random walk |
| Giao cắt đường trung bình | Tín hiệu khi trung bình nhanh cắt trung bình chậm |
| Breakout (kênh Donchian) | Giao dịch đỉnh và đáy mới của n ngày |
| Z-score / Bollinger Bands | Khoảng cách tới trung bình động tính bằng độ lệch chuẩn |
| RSI | Tỉ lệ giữa các nhịp tăng và giảm gần đây trên thang 0–100 |
| Momentum crash | Cú đảo chiều đột ngột, mạnh, đánh vào chiến lược xu hướng |
| Chế độ (regime) | Một giai đoạn thị trường cư xử theo một kiểu nhất quán |

### Đọc thêm

- Ernest Chan, *Algorithmic Trading: Winning Strategies and Their Rationale* — các chương về mean reversion và momentum.
- Narasimhan Jegadeesh và Sheridan Titman, "Returns to Buying Winners and Selling Losers" (1993).
- Tobias Moskowitz, Yao Hua Ooi và Lasse Heje Pedersen, "Time Series Momentum" (2012).

Tiếp theo: **chủ đề 29 — Statistical arbitrage và cointegration**, nơi mean reversion được áp dụng cho *spread* giữa hai tài sản có liên quan.
