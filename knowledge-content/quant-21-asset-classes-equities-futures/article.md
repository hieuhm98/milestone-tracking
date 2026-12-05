# Các lớp tài sản – Cổ phiếu, Futures, FX và Lãi suất

## 1. Vì sao quant developer cần hiểu các lớp tài sản

Tuần đầu tiên của bạn trong một team quant. Một researcher nhắn: "Backtest momentum trên AAPL của mình thấy cú sập 75% vào tháng 8/2020, và chiến lược đã short ngay trước đó. Có thật không?" Không có thật. Apple **chia tách cổ phiếu 4-cho-1** (stock split) ngày 31/8/2020: mỗi cổ phiếu thành bốn cổ phiếu, giá mỗi cái bằng một phần tư. Tài sản của cổ đông không đổi, nhưng chuỗi giá thô rơi từ khoảng $500 xuống khoảng $125 sau một đêm, và backtest hiểu đó là một cú sập.

Một tuần sau, tin nhắn thứ hai: "Chiến lược trend dầu thô của mình tháng nào cũng có lãi vào đúng một ngày." Đó là **roll hợp đồng futures**: dữ liệu nối hợp đồng sắp đáo hạn với hợp đồng kế tiếp mà không điều chỉnh khoảng chênh giá giữa chúng, nên chiến lược đang "giao dịch" một khoảng chênh mà không ai có thể kiếm được.

Cả hai đều là bug của data engineering, và ngăn chúng là việc của quant developer. Muốn làm được, bạn phải hiểu từng **lớp tài sản** (asset class) vận hành thế nào:

| Lớp tài sản | Bạn sở hữu hoặc cam kết gì | Cái bẫy dữ liệu developer phải xử lý |
|---|---|---|
| Cổ phiếu (equities) | Một phần công ty | Split, cổ tức, huỷ niêm yết, đổi mã |
| Futures | Hợp đồng chuẩn hoá để mua/bán trong tương lai | Đáo hạn, roll, mark-to-market hằng ngày, hệ số nhân |
| FX | Một đồng tiền so với đồng tiền khác | Quy ước yết giá, pip, phiên 24 giờ |
| Lãi suất (rates) | Trái phiếu và hợp đồng lãi suất | Giá vs lợi suất, quy ước đếm ngày, lãi dồn tích |

Quyền chọn (bài 22) và hợp đồng perpetual crypto (bài 23) xây trên các ý tưởng về futures ở bài này.

> **Không phải lời khuyên đầu tư.** Mọi ví dụ là bài tập kỹ thuật và số học. Giao dịch thật cần giới hạn rủi ro và đặc tả hợp đồng thật từ sàn.

---

## 2. Cổ phiếu: cổ phần, sàn giao dịch và cái giá bạn nhìn thấy

Một **cổ phiếu** (share, stock, equity) là một phần quyền sở hữu công ty: 100 trên 1.000.000 cổ phiếu đang lưu hành là 0,01% lợi nhuận tương lai của nó. Cổ phiếu giao dịch trên **sàn** (NYSE, Nasdaq, HOSE ở Việt Nam) và ở các nơi ngoài sàn. Ba con số mô tả một cổ phiếu tại mỗi thời điểm:

- **Giá khớp gần nhất** (last price) — giá của giao dịch mới nhất.
- **Bid / ask** — giá tốt nhất mà ai đó sẵn sàng mua / bán ngay lúc này (bài 24 đi sâu phần này).
- **Giá đóng cửa** (close) — giá đóng cửa chính thức, thường do phiên đấu giá đóng cửa xác định.

Dữ liệu nến ngày (open, high, low, close, volume = **OHLCV**) là điểm xuất phát của phần lớn nghiên cứu tần suất thấp.

### Long và short

- **Long**: bạn mua và có lãi nếu giá tăng. Lỗ tối đa là số tiền đã bỏ ra (giá không xuống dưới 0).
- **Short**: bạn mượn cổ phiếu, bán đi, rồi mua lại sau. Bạn lãi nếu giá giảm; về lý thuyết lỗ không giới hạn, vì giá có thể tăng mãi. Mục 10 nói về cơ chế và chi phí.

### Vốn hoá thị trường

**Vốn hoá** (market cap) = giá × số cổ phiếu đang lưu hành. Cổ phiếu $100 với 1.000 cổ phiếu có vốn hoá $100.000. Trọng số của chỉ số được xây từ vốn hoá, nên nó quan trọng ở mục sau.

> **Hiểu lầm thường gặp:** "Cổ phiếu $500 đắt hơn cổ phiếu $50." Giá mỗi cổ phiếu tự nó không nói gì về giá trị — công ty có thể split 10-cho-1 và chẳng có gì thay đổi ngoài con số trên màn hình. Hãy so định giá (vốn hoá, lợi nhuận), đừng so giá cổ phiếu.

---

## 3. Chỉ số và ETF

Một **chỉ số** (index) là con số theo dõi một rổ cổ phiếu: S&P 500, Nasdaq-100, VN30. Phần lớn chỉ số hiện đại **gia quyền theo vốn hoá** (capitalisation-weighted): trọng số mỗi cổ phiếu là vốn hoá của nó chia tổng vốn hoá.

### Ví dụ tính tay

| Cổ phiếu | Giá | Số cổ phiếu | Vốn hoá | Trọng số |
|---|---|---|---|---|
| AAA | 100 | 1.000 | 100.000 | 25% |
| BBB | 50 | 4.000 | 200.000 | 50% |
| CCC | 20 | 5.000 | 100.000 | 25% |
| **Tổng** | | | **400.000** | 100% |

Nếu AAA tăng 10% (lên 110) và các mã khác đứng yên, chỉ số tăng `0,25 × 10% = 2,5%` (tổng vốn hoá mới 410.000 / 400.000).

Chỉ số **gia quyền theo giá** (price-weighted, như Dow Jones Industrial Average) chỉ lấy trung bình giá. Cùng biến động đó cho `(110+50+20)/(100+50+20) − 1 = 5,88%`, vì AAA có giá cao nhất chứ không phải công ty lớn nhất. Biết benchmark của bạn dùng cách gia quyền nào sẽ làm thay đổi hedge ratio.

Trong chỉ số thật, "số cổ phiếu" thường là cổ phiếu **free-float** (phần thực sự giao dịch được), và tổng được chia cho một **divisor** mà đơn vị tính chỉ số điều chỉnh để các corporate action và việc thay đổi thành phần không làm chỉ số nhảy.

### ETF

**ETF** (quỹ hoán đổi danh mục) là quỹ có chứng chỉ giao dịch như cổ phiếu. SPY theo dõi S&P 500, QQQ theo dõi Nasdaq-100. Các dealer lớn gọi là **thành viên lập quỹ** (authorised participants) có thể tạo thêm chứng chỉ ETF bằng cách giao rổ cổ phiếu cơ sở, hoặc hoàn lại chứng chỉ để nhận rổ. Cơ chế arbitrage **tạo lập/mua lại** (creation/redemption) này giữ giá ETF sát với **NAV** (giá trị tài sản ròng).

Với quant developer, ETF là cách rẻ để giao dịch (hoặc hedge) cả một chỉ số, là "vũ trụ" kinh điển cho pairs trading (SPY/QQQ, bài 29), và cũng là một cái bẫy dữ liệu riêng: chúng trả cổ tức, còn ETF đòn bẩy thì hay gộp cổ phiếu (reverse split).

> **Góc phỏng vấn:** "Bạn hedge rủi ro thị trường của danh mục 50 cổ phiếu công nghệ Mỹ thế nào?" Câu trả lời tốt: ước lượng beta của danh mục so với một chỉ số (hồi quy, bài 16), rồi short lượng bằng beta × giá trị danh mục bằng index future (ES/NQ) hoặc ETF (SPY/QQQ). Nhắc đến chi phí: futures phải roll, short ETF phải đi mượn.

---

## 4. Corporate action và giá điều chỉnh

**Corporate action** (sự kiện doanh nghiệp) là sự kiện làm thay đổi số cổ phiếu hoặc trả giá trị ra ngoài: **split**, **reverse split** (gộp cổ phiếu), **cổ tức tiền mặt**, tách công ty (spin-off), sáp nhập, đổi mã. Chúng tạo ra các bước nhảy trong giá thô mà không phải là lợi nhuận.

### Split

Với split N-cho-1, mỗi cổ phiếu thành N cổ phiếu và giá chia N. Split 2-cho-1 trên cổ phiếu $404 cho hai cổ phiếu khoảng $202 mỗi cái. Tài sản người nắm giữ: không đổi.

### Cổ tức tiền mặt

Vào **ngày giao dịch không hưởng quyền** (ex-dividend date, ex-date), cổ phiếu bắt đầu giao dịch mà không còn quyền nhận cổ tức kỳ tới, nên giá giảm xấp xỉ bằng cổ tức. Nếu cổ phiếu đóng cửa $203 và trả $1,99, nó mở cửa "ex" quanh $201. Người nắm giữ mất $1,99 giá nhưng nhận $1,99 tiền mặt: tổng tài sản gần như không đổi.

### Hệ số điều chỉnh

Cách sửa chuẩn là **điều chỉnh lùi** (backward adjustment): giữ nguyên giá hôm nay và nhân mọi giá *trước đó* với một hệ số, để lợi nhuận qua sự kiện là đúng.

- Split N-cho-1 ở ngày t: hệ số cho các ngày trước = `1 / N`.
- Cổ tức D ở ex-date t, giá đóng cửa hôm trước P: hệ số cho các ngày trước = `1 − D / P`.
- Nhiều sự kiện: nhân hệ số của mọi sự kiện xảy ra *sau* ngày đang xét.

Tính tay: giá đóng cửa hôm trước 203, cổ tức 1,99 → hệ số `1 − 1,99/203 = 0,990197`. Mọi giá trước ex-date được nhân 0,990197; giá trước ngày split còn được nhân thêm 0,5.

### Code: dựng giá đóng cửa điều chỉnh

```python
import pandas as pd

raw = pd.DataFrame(
    {
        "close": [402.0, 398.0, 404.0, 201.0, 203.0, 199.0, 200.0],
        "split": [1, 1, 1, 2, 1, 1, 1],          # 2-for-1 split effective on day 4
        "dividend": [0, 0, 0, 0, 0, 1.99, 0],    # $1.99 cash dividend, ex-date day 6
    },
    index=pd.date_range("2026-03-02", periods=7, freq="B"),
)

# Factor for each day = product of all FUTURE events' adjustments.
prev_close = raw["close"].shift(1)
event_factor = (1 / raw["split"]) * (1 - raw["dividend"] / prev_close)
event_factor = event_factor.fillna(1.0)

# An event on day t adjusts every price BEFORE day t.
adj_factor = event_factor[::-1].cumprod()[::-1].shift(-1).fillna(1.0)
raw["adj_close"] = (raw["close"] * adj_factor).round(4)

raw["raw_ret"] = raw["close"].pct_change().round(4)
raw["adj_ret"] = raw["adj_close"].pct_change().round(4)
print(raw)
```

```text
            close  split  dividend  adj_close  raw_ret  adj_ret
2026-03-02  402.0      1      0.00   199.0296      NaN      NaN
2026-03-03  398.0      1      0.00   197.0492  -0.0100  -0.0100
2026-03-04  404.0      1      0.00   200.0198   0.0151   0.0151
2026-03-05  201.0      2      0.00   199.0296  -0.5025  -0.0050
2026-03-06  203.0      1      0.00   201.0100   0.0100   0.0100
2026-03-09  199.0      1      1.99   199.0000  -0.0197  -0.0100
2026-03-10  200.0      1      0.00   200.0000   0.0050   0.0050
```

Lợi nhuận thô ngày split là −50,25%; lợi nhuận điều chỉnh là −0,50%, đúng biến động thật (201 so với 404/2 = 202). Ở ex-date, lợi nhuận thô là −1,97% nhưng lợi nhuận điều chỉnh là −1,00%, sát với tổng lợi nhuận `(199 + 1,99)/203 − 1 = −0,99%`.

### Quy tắc giữ pipeline đúng

- **Lưu giá thô và corporate action riêng**; tính chuỗi điều chỉnh khi đọc. Lịch sử điều chỉnh thay đổi mỗi khi có cổ tức mới, nên một cột "adjusted close" lưu sẵn sẽ lỗi thời.
- **Giá điều chỉnh cho lợi nhuận và tín hiệu**, **giá thô cho lệnh** — bạn không thể đặt lệnh ở giá điều chỉnh.
- Kiểm tra "adjusted close" của nhà cung cấp dữ liệu gồm những gì: chỉ split, hay cả cổ tức.
- Giữ lại **cổ phiếu đã huỷ niêm yết**, nếu không backtest chỉ thấy kẻ thắng (**survivorship bias**, bài 35).

> **Tự thử:** thêm một split 3-cho-1 vào ngày cuối và kiểm tra rằng mọi giá điều chỉnh trước đó chia 3 trong khi lợi nhuận điều chỉnh giữ nguyên.

---

## 5. Futures: hợp đồng chuẩn hoá

**Hợp đồng tương lai** (futures) là thoả thuận mua hoặc bán một tài sản ở giá định trước vào một ngày trong tương lai, giao dịch trên sàn (CME, ICE, Eurex, HNX với futures VN30). **Trung tâm thanh toán bù trừ** (clearing house) của sàn trở thành đối tác của cả hai bên, nên bạn không cần quan tâm ai đứng phía bên kia.

Mọi thứ về hợp đồng được chuẩn hoá trong **đặc tả hợp đồng** (contract specification). Ví dụ: **E-mini S&P 500** của CME (mã ES), theo CME công bố tại thời điểm viết — luôn kiểm tra đặc tả hiện hành:

| Trường | Giá trị ES | Ý nghĩa |
|---|---|---|
| Tài sản cơ sở | Chỉ số S&P 500 | Giá theo dõi cái gì |
| Hệ số nhân (multiplier) | $50 × chỉ số | Giá trị đô la của 1 điểm chỉ số |
| Bước giá (tick size) | 0,25 điểm | Bước giá nhỏ nhất |
| Giá trị tick | 0,25 × $50 = $12,50 | PnL của một tick mỗi hợp đồng |
| Tháng đáo hạn | 3, 6, 9, 12 (H, M, U, Z) | Chu kỳ quý |
| Thanh toán | Tiền mặt | Không giao cổ phiếu |

Hợp đồng nhỏ hơn **Micro E-mini** (MES) có hệ số nhân $5: cùng chỉ số, mức phơi nhiễm bằng một phần mười.

### Giá trị danh nghĩa và PnL

**Giá trị danh nghĩa** (notional) = giá × hệ số nhân. Một ES ở 5.000 = `5.000 × 50 = $250.000` phơi nhiễm S&P 500.

**PnL** = (giá thoát − giá vào) × hệ số nhân × số hợp đồng. Long 2 ES từ 5.000,00 xuống 4.955,75: `−44,25 × 50 × 2 = −$4.425`.

### Mã tháng và ký hiệu

Ký hiệu gồm gốc + mã tháng + năm: `ESZ6` = ES tháng 12/2026 (F tháng 1, G tháng 2, H tháng 3, J tháng 4, K tháng 5, M tháng 6, N tháng 7, Q tháng 8, U tháng 9, V tháng 10, X tháng 11, Z tháng 12). Năm một chữ số thì mơ hồ giữa các thập kỷ — hãy lưu đầy đủ ngày đáo hạn.

### Thanh toán tiền mặt vs giao nhận vật chất

- **Thanh toán bằng tiền** (futures chỉ số cổ phiếu): lần mark-to-market cuối được trả bằng tiền.
- **Giao nhận vật chất** (dầu thô CL, nhiều futures trái phiếu và nông sản): giữ qua đáo hạn là bạn phải giao hoặc nhận hàng. Một bot quên roll loại này là một sự cố vận hành.

> **Hiểu lầm thường gặp:** "Mua một hợp đồng ES tốn $250.000." Bạn không trả giá trị danh nghĩa. Bạn nộp **ký quỹ** (margin) — một phần nhỏ của nó — và thanh toán lãi lỗ hằng ngày. Đòn bẩy đến từ đó.

---

## 6. Ký quỹ và mark-to-market hằng ngày

Futures dùng **ký quỹ** như một khoản bảo đảm thực hiện, không phải tiền trả trước:

- **Ký quỹ ban đầu** (initial margin) — khoản đặt cọc để mở vị thế.
- **Ký quỹ duy trì** (maintenance margin) — số dư tối thiểu phải giữ. Xuống dưới mức này, bạn nhận **lệnh gọi ký quỹ** (margin call) và phải nộp thêm để đưa tài khoản về mức *ban đầu* (hoặc broker cắt bớt vị thế).
- **Ký quỹ biến động** (variation margin) — mỗi ngày, clearing house **đánh giá lại mọi vị thế theo giá thị trường** (mark-to-market) ở **giá thanh toán** chính thức, và lãi/lỗ của ngày được chuyển bằng tiền giữa các tài khoản.

Mức ký quỹ do sàn và broker đặt, thay đổi theo biến động thị trường. Với ES, những năm gần đây nó ở mức vài chục nghìn đô la mỗi hợp đồng; các con số bên dưới **chỉ để minh hoạ**.

### Ví dụ có lời giải

Long 2 ES ở 5.000,00, ký quỹ ban đầu minh hoạ $20.000 và duy trì $18.000 mỗi hợp đồng. Nộp $40.000.

Ngày 1 giá thanh toán 4.987,50: ký quỹ biến động = `(4.987,50 − 5.000,00) × 50 × 2 = −$1.250`. Số dư $38.750 — vẫn trên mức duy trì $36.000.

```python
MULT = 50            # ES: $50 per index point
INITIAL = 20_000     # illustrative initial margin per contract
MAINT = 18_000       # illustrative maintenance margin per contract

settles = [5000.00, 4987.50, 4962.25, 4931.00, 4955.75]
contracts = 2
balance = contracts * INITIAL   # deposit exactly the initial margin

print(f"{'day':>3} {'settle':>8} {'var_margin':>11} {'balance':>9}  note")
print(f"{0:>3} {settles[0]:>8.2f} {'':>11} {balance:>9,.0f}  opened long {contracts} @ {settles[0]:.2f}")

for day in range(1, len(settles)):
    vm = (settles[day] - settles[day - 1]) * MULT * contracts
    balance += vm
    note = ""

    if balance < contracts * MAINT:
        top_up = contracts * INITIAL - balance
        note = f"MARGIN CALL: deposit {top_up:,.0f}"
        balance += top_up

    print(f"{day:>3} {settles[day]:>8.2f} {vm:>11,.0f} {balance:>9,.0f}  {note}")

total = (settles[-1] - settles[0]) * MULT * contracts
print(f"total PnL = {total:,.0f}")
```

```text
day   settle  var_margin   balance  note
  0  5000.00                40,000  opened long 2 @ 5000.00
  1  4987.50      -1,250    38,750  
  2  4962.25      -2,525    36,225  
  3  4931.00      -3,125    40,000  MARGIN CALL: deposit 6,900
  4  4955.75       2,475    42,475  
total PnL = -4,425
```

Ngày 3 số dư rơi xuống $33.100, dưới $36.000, nên bạn phải nộp $6.900 để quay về $40.000 (số dư hiển thị là sau khi nộp). Tổng PnL vẫn là −$4.425 như khi chỉ tính giá vào và giá ra — mark-to-market thay đổi *lúc nào* tiền di chuyển, không thay đổi *bao nhiêu*.

Với hệ thống bạn xây: backtest bỏ qua thanh toán hằng ngày có thể "sống sót" qua một đợt drawdown mà ngoài đời đã bị buộc thanh lý, và hệ thống rủi ro phải theo dõi **mức sử dụng ký quỹ** trong ngày, không chỉ cuối ngày.

> **Góc phỏng vấn:** "Vì sao futures thanh toán hằng ngày?" Nó giới hạn lượng lỗ có thể tích luỹ trước khi clearing house thu về, nên một vụ vỡ nợ chỉ tốn cỡ một ngày biến động. Nhờ vậy clearing house mới đứng giữa được mọi người mua và người bán.

---

## 7. Định giá futures: cost of carry, contango và backwardation

Vì sao giá futures khác giá **giao ngay** (spot — giá giao hàng ngay)? Vì giữ tài sản đến ngày giao hàng có chi phí và lợi ích. Mô hình **chi phí nắm giữ** (cost of carry), với lãi kép liên tục:

```text
F = S × exp((r + u − q − y) × T)

S  spot price          r  risk-free interest rate
T  years to expiry     q  income from the asset (dividend yield)
u  storage cost        y  convenience yield (benefit of holding the physical asset)
```

Trực giác: mua futures thay vì mua tài sản giúp bạn để tiền trong ngân hàng (hưởng r) nhưng mất cổ tức (q). Nếu giá futures cao hơn hẳn "giá trị hợp lý" này, bạn có thể mua rổ cổ phiếu, bán futures và khoá lợi nhuận — **index arbitrage** giữ hai giá này sát nhau.

### Tính tay

S&P 500 ở 5.000, r = 4,5%, tỷ suất cổ tức q = 1,5%, 3 tháng (T = 0,25): `F = 5000 × exp(0,03 × 0,25) = 5037,64`. Hiệu `F − S` là **basis** (có desk định nghĩa basis là `S − F`; hãy kiểm tra quy ước của team).

```python
import math

S, r, q = 5000.0, 0.045, 0.015
for months in (1, 3, 6, 12):
    T = months / 12
    F = S * math.exp((r - q) * T)
    print(f"T={months:>2}m  fair F = {F:,.2f}  basis F-S = {F - S:6.2f}")
```

```text
T= 1m  fair F = 5,012.52  basis F-S =  12.52
T= 3m  fair F = 5,037.64  basis F-S =  37.64
T= 6m  fair F = 5,075.57  basis F-S =  75.57
T=12m  fair F = 5,152.27  basis F-S = 152.27
```

### Contango và backwardation

- **Contango**: hợp đồng kỳ hạn xa giao dịch *cao hơn* kỳ hạn gần (và cao hơn spot). Bình thường khi carry dương: lãi suất + lưu kho > thu nhập.
- **Backwardation**: hợp đồng kỳ hạn xa giao dịch *thấp hơn*. Xảy ra khi giữ tài sản vật chất ngay lúc này có giá trị (thiếu hụt nguồn cung làm convenience yield cao).

```text
price
  ^                         contango: curve slopes up
  |                  * Jun
  |           * Mar
  |    * spot
  |
  |    * spot
  |           * Mar
  |                  * Jun  backwardation: curve slopes down
  +---------------------------------> expiry
```

### Hội tụ

Khi gần đáo hạn, T → 0 và giá futures **hội tụ** về spot. Basis co về 0 lúc đáo hạn. Đây là động cơ của giao dịch cash-and-carry crypto ở bài 23.

> **Hiểu lầm thường gặp:** "Contango nghĩa là thị trường kỳ vọng giá tăng." Không hẳn. Contango chủ yếu phản ánh chi phí nắm giữ (lãi suất, lưu kho). Vị thế long futures trong thị trường contango mất phần basis khi nó hội tụ, kể cả khi spot đứng yên — **roll yield** âm này là lý do các quỹ hàng hoá chỉ-long có thể thua giá spot nhiều năm liền.

---

## 8. Đáo hạn, roll và hợp đồng liên tục

Vị thế futures chết khi đáo hạn. Muốn giữ phơi nhiễm, trader phải **roll**: bán hợp đồng sắp đáo hạn (front) và mua hợp đồng kế tiếp. Phần lớn khối lượng chuyển sang hợp đồng kế tiếp vài ngày trước đáo hạn; **ngày roll** là quy tắc team bạn chọn (một số ngày cố định trước đáo hạn, hoặc khi khối lượng hay open interest của hợp đồng sau vượt hợp đồng trước).

### Vấn đề của nghiên cứu

Researcher muốn một lịch sử giá dài cho "dầu thô", nhưng mỗi hợp đồng chỉ sống vài tháng. Nối chúng một cách ngây thơ tạo ra bước nhảy ở mỗi ngày roll đúng bằng chênh giá giữa hai hợp đồng — một lợi nhuận giả.

Các cách sửa:

| Phương pháp | Cách làm | Giữ đúng | Làm sai |
|---|---|---|---|
| Nối ngây thơ (naive splice) | Chỉ đổi hợp đồng | Mức giá thật | Lợi nhuận ngày roll (bước nhảy giả) |
| **Back-adjusted** (cộng chênh lệch, "Panama") | Cộng khoảng chênh roll vào mọi giá trước đó | Thay đổi theo điểm (đô la) | Giá cũ có thể âm; % lợi nhuận lệch nhẹ |
| **Ratio-adjusted** | Nhân giá trước đó với tỷ lệ back/front | % lợi nhuận | PnL đô la theo điểm |

### Code: nối ngây thơ vs back-adjusted

```python
import numpy as np
import pandas as pd

rng = np.random.default_rng(42)
days = pd.date_range("2026-02-02", periods=10, freq="B")
spot = 80 + np.cumsum(rng.normal(0, 0.5, len(days)))

# Two oil contracts in contango: the March one ~1.2 below the April one.
front = pd.Series(spot + 0.4, index=days).round(2)   # CLH (March)
back = pd.Series(spot + 1.6, index=days).round(2)    # CLJ (April)
roll_day = days[5]                                   # switch to April here

naive = pd.concat([front[:roll_day].iloc[:-1], back[roll_day:]])

gap = back[roll_day] - front[roll_day]               # price gap on roll day
back_adj = naive.copy()
back_adj.loc[back_adj.index < roll_day] += gap       # shift history up by the gap
# ratio-adjusted: multiply instead, by back[roll_day] / front[roll_day]

out = pd.DataFrame({"front": front, "back": back, "naive": naive,
                    "back_adj": back_adj.round(2)})
print(out.iloc[3:8])
print(f"gap on roll day = {gap:.2f}")
print("naive return on roll day   :", round(naive.pct_change()[roll_day], 4))
print("true April return that day :", round(back.pct_change()[roll_day], 4))
print("back_adj return on roll day:", round(back_adj.pct_change()[roll_day], 4))
```

```text
            front   back  naive  back_adj
2026-02-05  80.88  82.08  80.88     82.08
2026-02-06  79.90  81.10  79.90     81.10
2026-02-09  79.25  80.45  80.45     80.45
2026-02-10  79.32  80.52  80.52     80.52
2026-02-11  79.16  80.36  80.36     80.36
gap on roll day = 1.20
naive return on roll day   : 0.0069
true April return that day : -0.008
back_adj return on roll day: -0.008
```

Ngày roll, dầu thực ra *giảm* 0,8%, nhưng chuỗi nối ngây thơ cho thấy +0,69% vì nó nhảy từ giá tháng 3 rẻ hơn sang giá tháng 4 đắt hơn. Trong contango, mỗi lần roll lại thêm một khoản lãi giả như vậy — đúng cái bug "tháng nào cũng lãi vào một ngày" ở mục 1.

### Quy tắc

- **Tín hiệu** lấy từ chuỗi liên tục đã điều chỉnh; **khớp lệnh và PnL** lấy từ hợp đồng thật bạn đang giữ.
- Roll tốn tiền thật: hai giao dịch, hai lần spread, và bạn trả hoặc nhận calendar spread. Backtest phải tính phí này.
- Lưu từng hợp đồng riêng kèm ngày đáo hạn; dựng chuỗi liên tục như một view, với quy tắc roll ghi lại thành tham số.

---

## 9. FX và lãi suất: nhìn nhanh

### FX (ngoại hối)

Một **cặp tiền** yết giá cần bao nhiêu đơn vị **đồng định giá** (quote) để mua một đơn vị **đồng cơ sở** (base): EUR/USD = 1,0850 nghĩa là 1 euro giá 1,0850 đô la. FX giao dịch gần 24 giờ mỗi ngày, năm ngày mỗi tuần, chủ yếu **phi tập trung** (OTC — giữa các ngân hàng và qua các sàn điện tử), không trên một sàn trung tâm.

- **Pip** là đơn vị nhỏ theo quy ước: 0,0001 với đa số cặp (0,01 với cặp JPY).
- Một **lot chuẩn** = 100.000 đơn vị đồng cơ sở. Một pip trên 1 lot EUR/USD = `100.000 × 0,0001 = $10`.
- Long 2 lot EUR/USD từ 1,0850 xuống 1,0812: `(1,0812 − 1,0850) × 200.000 = −$760`.

Bẫy cho developer: cặp được yết theo cả hai chiều (USD/VND vs VND/USD), quy đổi PnL sang đồng tiền của tài khoản, và **rollover/swap** — giữ vị thế FX giao ngay qua đêm sẽ nhận hoặc trả chênh lệch lãi suất giữa hai đồng tiền.

### Lãi suất (sản phẩm lãi suất)

**Trái phiếu** trả coupon và hoàn mệnh giá khi đáo hạn. Giá của nó là giá trị hiện tại của các dòng tiền đó, nên **giá và lợi suất đi ngược chiều nhau**. Trái phiếu 10 năm coupon 4%/năm, định giá ở lợi suất 5%, có giá 92,28 trên mệnh giá 100. Tăng lợi suất một basis point (0,01%) làm giá giảm khoảng 0,073 — độ nhạy đó là **DV01** (giá trị đô la của một basis point), con số rủi ro chính của desk lãi suất.

Phần lớn giao dịch lãi suất dùng **futures** (trái phiếu Kho bạc, SOFR) và **swap** (đổi dòng tiền cố định lấy thả nổi). Bẫy cho developer là quy ước: **quy tắc đếm ngày** (ACT/360, 30/360, ACT/ACT), lãi dồn tích (giá "sạch" vs giá "bẩn") và lịch ngày nghỉ.

---

## 10. Đòn bẩy, long/short và đi mượn để short

### Đòn bẩy

**Đòn bẩy** (leverage) = tổng phơi nhiễm / vốn chủ. Có $100.000 trong tài khoản và long 2 ES ở 5.000 (notional `2 × 5.000 × 50 = $500.000`), đòn bẩy là **5×**. Chỉ số giảm 1% làm mất $5.000, tức 5% vốn. Giảm 20% là cháy tài khoản.

Đòn bẩy có sẵn trong futures, FX và perpetual crypto. Với cổ phiếu, **tài khoản ký quỹ** (margin account) của broker cho vay dựa trên tài sản bạn nắm giữ (ở Mỹ, Regulation T đặt ký quỹ ban đầu 50% cho việc mua cổ phiếu; broker thêm quy định riêng).

### Cơ chế bán khống

Muốn short cổ phiếu, bạn phải **mượn** nó trước (qua bộ phận **cho vay chứng khoán** của prime broker):

1. Tìm cổ phiếu để mượn (một "**locate**").
2. Bán chúng; tiền bán được giữ làm tài sản đảm bảo.
3. Trả **phí mượn** (borrow fee — lãi suất năm, tính hằng ngày). Cổ phiếu dễ mượn tốn một phần nhỏ của 1%/năm; mã **khó mượn** có thể tốn hàng chục phần trăm.
4. Trả cho bên cho mượn mọi **cổ tức** cổ phiếu chi ra (bạn nợ họ, vì họ đã mất khoản đó).
5. Mua lại và trả cổ phiếu. Bên cho mượn cũng có thể **đòi lại** (recall), buộc bạn đóng vị thế.

### Tính tay

Short 1.000 cổ phiếu ở $50, mua lại ở $45 sau 30 ngày. Phí mượn 3%/năm trên $50.000, ACT/360: `0,03 × 50.000 × 30/360 = $125`. Cổ tức $0,50 chi trả trong kỳ tốn `$500`.

```text
gross PnL   = (50 − 45) × 1,000 = 5,000
borrow fee  = 125
dividend    = 500
net PnL     = 4,375
```

### Thay đổi gì trong code

- Vị thế short có **khối lượng âm**; khi đó `(price − entry) × qty` đúng cho cả hai chiều.
- Backtest long/short phải tính phí mượn và loại các cổ phiếu **không mượn được** — nếu không, phía short sẽ lãi từ những mã không ai short nổi (thường lại là những mã giảm mạnh nhất).
- Một số thị trường hạn chế bán khống (quy tắc khi giá giảm, cấm trong khủng hoảng, giới hạn với nhà đầu tư cá nhân). Kiểm tra trước khi mặc định là short được.

> **Hiểu lầm thường gặp:** "Short và long đối xứng nhau." Không: lỗ của long tối đa 100%, của short thì không; short phải trả phí mượn và cổ tức; và bên cho mượn có thể đòi cổ phiếu đúng lúc tệ nhất (một đợt **short squeeze**).

---

## 11. Ghép lại: security master và các bẫy dữ liệu

Mọi hệ thống giao dịch nghiêm túc đều có một **security master**: bảng nói rõ mỗi công cụ là gì. Một bản tối thiểu:

| Trường | Ví dụ (cổ phiếu) | Ví dụ (futures) |
|---|---|---|
| internal_id | 100231 | 200877 |
| symbol | AAPL | ESZ6 |
| asset_class | equity | future |
| exchange | XNAS | XCME |
| currency | USD | USD |
| multiplier | 1 | 50 |
| tick_size | 0.01 | 0.25 |
| expiry | — | 2026-12-18 |
| valid_from / valid_to | niêm yết → huỷ niêm yết | niêm yết → đáo hạn |

Dùng **id nội bộ**, không dùng mã chứng khoán, làm khoá: mã bị dùng lại và đổi tên (mã FB của Facebook thành META năm 2022; một mã cũ có thể được cấp cho công ty khác nhiều năm sau).

### Checklist các bẫy

- **Bước nhảy do split** và **lợi nhuận roll giả** — điều chỉnh (mục 4 và 8).
- **Thiếu hệ số nhân** — PnL lệch 50× (ES) hoặc 1.000× (CL là 1.000 thùng).
- **Survivorship và thành phần theo thời điểm** (point-in-time) — "cổ phiếu S&P 500 năm 2015" là danh sách năm 2015, không phải hôm nay.
- **Múi giờ và phiên** — futures CME và cổ phiếu NYSE "đóng cửa" ở thời điểm khác nhau; FX không có một giờ đóng cửa duy nhất.
- **Tiền tệ** — quy mọi PnL về một đồng tiền báo cáo theo tỷ giá đúng, ở thời điểm đúng.

> **Góc phỏng vấn:** "Thiết kế bảng giúp backtest biết cổ phiếu nào giao dịch được ở một ngày bất kỳ trong quá khứ." Ý mong đợi: id nội bộ, khoảng valid-from/valid-to cho niêm yết và thành phần chỉ số, một bảng corporate action riêng, và truy vấn point-in-time (as-of join, bài 33).

---

## 12. Bài tập thực hành

### Bài 1 — Tính tay trọng số chỉ số

Một chỉ số có ba cổ phiếu: X (giá 40, 5.000 cổ phiếu), Y (giá 100, 1.000 cổ phiếu), Z (giá 25, 4.000 cổ phiếu). Tính trọng số theo vốn hoá. Nếu Y giảm 10%, chỉ số thay đổi bao nhiêu?

**Đáp án:** Vốn hoá: X 200.000, Y 100.000, Z 100.000, tổng 400.000 → trọng số 50%, 25%, 25%. Lợi nhuận chỉ số `= 0,25 × (−10%) = −2,5%` (tổng mới 390.000 / 400.000 − 1).

### Bài 2 — Hệ số điều chỉnh cổ tức

Cổ phiếu đóng cửa $80,00. Ngày hôm sau là ex-date của cổ tức $1,20. Hệ số nào nhân vào mọi giá trước ex-date? Giá điều chỉnh của mức đóng cửa $80,00 là bao nhiêu?

**Đáp án:** `1 − 1,20 / 80 = 0,985`, nên giá đóng cửa điều chỉnh là `80 × 0,985 = 78,80`. Nếu ex-date mở cửa ở $78,80 thì lợi nhuận điều chỉnh là 0%.

### Bài 3 — PnL futures và giá trị tick

Bạn short 3 hợp đồng Micro E-mini S&P 500 (MES, $5 mỗi điểm, tick 0,25) ở 5.120,50 và mua lại ở 5.101,25. Giá trị tick là bao nhiêu, bạn ăn bao nhiêu tick, PnL là bao nhiêu?

**Đáp án:** Giá trị tick `0,25 × 5 = $1,25`. Biến động `19,25` điểm = 77 tick. PnL `= 19,25 × 5 × 3 = +$288,75` (short có lãi khi giá giảm).

### Bài 4 — Margin call

Long 1 ES ở 5.000, ký quỹ ban đầu $20.000, duy trì $18.000 (minh hoạ). Ở giá thanh toán nào bạn nhận margin call đầu tiên?

**Đáp án:** Bạn bị gọi ký quỹ khi số dư xuống dưới $18.000, tức lỗ hơn $2.000 = 40 điểm. Vậy mọi giá thanh toán dưới **4.960,00** đều kích hoạt margin call (đúng 4.960 thì số dư là $18.000, chưa *dưới* mức duy trì). Sau đó bạn nộp đủ để quay về $20.000.

### Bài 5 — Giá trị hợp lý

Vàng giao ngay $2.000, lãi suất 4%, phí lưu kho 0,5%/năm, không có thu nhập hay convenience yield. Tính giá futures hợp lý kỳ hạn 6 tháng. Đường cong đang contango hay backwardation?

**Đáp án:** `F = 2000 × exp((0,04 + 0,005) × 0,5) = 2000 × exp(0,0225) ≈ 2045,51`. F > S, nên là **contango**.

```python
import math
print(round(2000 * math.exp((0.04 + 0.005) * 0.5), 2))   # 2045.51
```

### Bài 6 — Debug hợp đồng liên tục

Code của một đồng nghiệp dựng hợp đồng liên tục bằng cách nối giá front-month rồi gọi thẳng `pct_change()`. Chiến lược trend trên khí tự nhiên của họ lỗ đều đặn vào mỗi ngày roll, ngược với bug dầu thô. Thị trường nhiều khả năng đang ở trạng thái nào, và sửa code ra sao?

**Đáp án:** Mỗi lần roll nhảy sang hợp đồng kế tiếp *rẻ hơn*, nên đường cong đang **backwardation** và chuỗi nối ngây thơ cho ra một khoản lỗ giả. Sửa: back-adjust hoặc ratio-adjust trước khi tính lợi nhuận, và tính PnL từ hợp đồng thực sự đang giữ, có tính phí giao dịch của việc roll.

### Bài 7 — Short có chi phí

Short 2.000 cổ phiếu ở $30, mua lại ở $33 sau 60 ngày. Phí mượn 2%/năm (ACT/360) trên $60.000 ban đầu; không có cổ tức. PnL ròng là bao nhiêu?

**Đáp án:** Gộp `(30 − 33) × 2.000 = −$6.000`. Phí mượn `0,02 × 60.000 × 60/360 = $200`. Ròng **−$6.200**. Chi phí chỉ làm một lệnh short thua lỗ tệ hơn, không bao giờ tốt hơn.

### Bài 8 — Câu hỏi thiết kế

Một team backtest trên file CSV "adjusted close" tải về từ một năm trước. Nêu hai vấn đề và một thiết kế tốt hơn.

**Đáp án:** (1) Phần điều chỉnh bị đóng băng ở thời điểm tải, nên dữ liệu mới sẽ không khớp sau các đợt cổ tức và split sau đó. (2) Nhiều khả năng thiếu cổ phiếu đã huỷ niêm yết (survivorship bias) và thiếu giá thô để tính khối lượng lệnh. Tốt hơn: nến giá thô cộng một bảng corporate action theo id nội bộ, chuỗi điều chỉnh tính khi đọc, giữ các mã đã huỷ niêm yết, và một test kiểm tra lợi nhuận điều chỉnh qua mỗi lần split trông như một ngày bình thường.

---

## 13. Tóm tắt

- Mỗi **lớp tài sản** có cơ chế và bẫy dữ liệu riêng; quant developer là người làm cho dữ liệu trung thực.
- **Cổ phiếu**: long/short, vốn hoá, **chỉ số** gia quyền theo vốn hoá vs theo giá, **ETF** được giữ sát NAV nhờ tạo lập/mua lại.
- **Corporate action** (split, cổ tức) cần giá **điều chỉnh lùi** để tính lợi nhuận; dùng giá thô cho lệnh. Lưu giá thô + sự kiện, điều chỉnh khi đọc.
- **Futures**: **đặc tả hợp đồng** chuẩn hoá (hệ số nhân, tick, đáo hạn, cách thanh toán), **notional = giá × hệ số nhân**, ký quỹ thay vì trả đủ, **mark-to-market hằng ngày** với ký quỹ biến động và margin call.
- **Cost of carry** cho giá trị hợp lý; **contango** / **backwardation** mô tả độ dốc đường cong; futures **hội tụ** về spot khi đáo hạn.
- Phải **roll** để giữ vị thế; **hợp đồng liên tục** phải được back-adjust hoặc ratio-adjust, nếu không sẽ có lợi nhuận roll giả.
- **FX** (cặp tiền, pip, lot, swap) và **lãi suất** (giá vs lợi suất, DV01, quy ước đếm ngày) có quy ước riêng.
- **Đòn bẩy** = phơi nhiễm / vốn; **bán khống** cần đi mượn, trả phí, trả cổ tức và chịu rủi ro bị đòi lại.

### Thuật ngữ chính

| Thuật ngữ | Nghĩa dễ hiểu |
|---|---|
| Corporate action | Sự kiện doanh nghiệp (split, cổ tức) làm đổi số cổ phiếu hoặc trả giá trị ra ngoài |
| Giá điều chỉnh (adjusted price) | Giá quá khứ được co giãn để lợi nhuận qua corporate action là đúng |
| Ex-dividend date | Ngày đầu tiên cổ phiếu giao dịch không kèm quyền nhận cổ tức kỳ tới |
| Đặc tả hợp đồng | Quy định của sàn cho một hợp đồng futures: quy mô, tick, đáo hạn, thanh toán |
| Hệ số nhân (multiplier) | Số đô la cho mỗi điểm giá futures |
| Ký quỹ ban đầu / duy trì | Tiền cọc để mở / số dư tối thiểu để giữ vị thế |
| Mark-to-market | Định giá lại hằng ngày theo giá thanh toán, tiền chuyển mỗi ngày |
| Contango / backwardation | Futures kỳ hạn xa giá cao hơn / thấp hơn kỳ hạn gần |
| Basis | Chênh lệch giữa giá futures và giá spot |
| Hợp đồng liên tục | Một lịch sử giá được nối qua nhiều kỳ đáo hạn |
| DV01 | Thay đổi giá khi lợi suất đổi một basis point |
| Phí mượn (borrow fee) | Chi phí mượn cổ phiếu để short |

### Đọc thêm

- John C. Hull, *Options, Futures, and Other Derivatives* — các chương về thị trường futures và định giá forward/futures.
- Trang giáo dục và trang đặc tả hợp đồng của CME Group (luôn kiểm tra đặc tả hiện hành của sản phẩm bạn dùng).
- Ernest Chan, *Algorithmic Trading* — các chương về futures và calendar spread, kèm ghi chú xử lý dữ liệu.

**Tiếp theo:** bài 22 thêm sản phẩm phi tuyến quan trọng nhất — quyền chọn, Black–Scholes và các Greeks.
