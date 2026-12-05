# Chi phí khớp lệnh & tác động thị trường

## 1. Vì sao chi phí giao dịch quan trọng với quant developer

Một researcher đưa bạn một chiến lược giao dịch hằng ngày, backtest mười năm cho Sharpe ratio 1.3. Bạn chạy live với size nhỏ, ba tháng sau PnL đi ngang, thậm chí hơi âm. Không có gì "hỏng": tín hiệu vẫn đúng. Thứ backtest đã bỏ qua là **chi phí giao dịch**: phí trên mỗi lần khớp, spread phải trả mỗi khi đặt lệnh market, và việc giá chạy ngược lại bạn ngay trong lúc bạn đang mua.

Đây là một trong những cách phổ biến nhất khiến một chiến lược "đẹp trên giấy" chết. Ở mục 11 bạn sẽ thấy một chiến lược mô phỏng có lợi nhuận năm rơi từ 30% xuống 5% khi mỗi đơn vị turnover tốn 10 basis point, và âm khi tốn 20.

Là quant developer, bạn sở hữu những mảnh ghép biến chi phí thành con số thật:

- **fill model** trong backtester (lệnh mô phỏng được khớp ở giá nào?),
- **mô hình chi phí giao dịch** (transaction cost model) mà research dùng để quyết định một tín hiệu có đáng giao dịch không,
- các **thuật toán khớp lệnh** (execution algorithm) chia lệnh lớn thành nhiều lệnh con nhỏ,
- **phân tích sau giao dịch (TCA)** đo xem các lần khớp thực sự tốn bao nhiêu.

> **Không phải lời khuyên đầu tư.** Mọi con số ở đây là minh hoạ hoặc lấy từ dữ liệu mô phỏng. Chi phí thật phụ thuộc vào sàn, sản phẩm, bậc phí của bạn và thị trường hôm đó; hãy đo trên chính các lần khớp của bạn.

---

## 2. Giải phẫu chi phí của một giao dịch

Theo dõi một lệnh mua từ ý tưởng tới lúc khớp:

```text
 time --->
 signal fires        order reaches       child orders         order done
 (decision price)    market (arrival)    fill (avg fill)      (final price)
      |                    |                   |                    |
   50.00   --delay-->   50.05  --trading-->  50.12   ...unfilled... 50.40
      \____ delay cost ___/\__ spread + impact _/\__ opportunity cost __/
                                 + fees on every fill
```

Mỗi khoảng chênh có một cái tên:

| Chi phí | Nguyên nhân | Biết trước được không? |
|---|---|---|
| **Phí / hoa hồng** (fee, commission) | Sàn hoặc broker thu trên mỗi lần khớp | Có, chính xác |
| **Chi phí spread** | Bạn mua ở giá ask và bán ở giá bid, không phải ở giá mid | Có, nhìn quote là biết |
| **Slippage** (trượt giá) | Giá khớp tệ hơn giá bạn kỳ vọng (ăn sâu vào sổ lệnh, latency) | Một phần |
| **Market impact** (tác động thị trường) | Chính lực mua của bạn đẩy giá lên | Chỉ ước lượng được |
| **Chi phí trễ** (delay cost) | Giá đã chạy trong khoảng từ lúc quyết định tới lúc lệnh tới sàn | Không |
| **Chi phí cơ hội** (opportunity cost) | Một phần lệnh không khớp và giá chạy mất | Không |

Hai thói quen giúp ích. Đo chi phí bằng **basis point** (bps): 1 bp = 0.01% giá trị danh nghĩa (notional), so sánh được giữa cổ phiếu $8 và Bitcoin $60,000. Và luôn nói rõ **so với cái gì**: mid lúc lệnh tới, giá lúc quyết định hay VWAP cả ngày cho ra những con số khác nhau với cùng một lần khớp.

---

## 3. Phí, maker và taker, và rebate

Phần lớn sàn hiện đại dùng mô hình phí **maker–taker**:

- **Maker** bổ sung thanh khoản: một lệnh limit nằm chờ trong sổ lệnh và được người khác khớp sau.
- **Taker** lấy đi thanh khoản: lệnh market, hoặc lệnh limit vượt qua spread và khớp ngay.

Taker thường trả phí cao hơn. Maker trả ít hơn, không trả, hoặc được nhận **rebate** (phí âm) vì sàn muốn có thanh khoản nằm chờ. Phí thường phụ thuộc vào **bậc phí** (tier) theo khối lượng 30 ngày của bạn. Biểu phí thay đổi: hãy đọc trang phí hiện hành của sàn và để tier trong config, đừng hard-code.

Tính tay: bạn mua 2,000 cổ phiếu giá $50, notional $100,000. Giả sử (số minh hoạ) phí taker là 3 bps và rebate maker là 1 bp.

- Phí taker: 100,000 × 3 / 10,000 = $30.
- Rebate maker: 100,000 × (−1) / 10,000 = −$10, tức là bạn được nhận tiền.
- Nửa spread (bid 49.98, ask 50.02, mục 4): 0.02 × 2,000 = $40 = 4 bps.

Một **vòng giao dịch** (round trip: mở rồi sau đó đóng vị thế) bằng lệnh taker trả nửa spread và phí hai lần: 2 × (4 + 3) = 14 bps. Một chiến lược có lợi nhuận gộp trung bình 10 bps mỗi vòng sẽ lỗ, dù tín hiệu "đúng" nhiều hơn sai.

> **Hiểu lầm thường gặp:** "Làm maker là tiền miễn phí vì được rebate." Lệnh nằm chờ được khớp đúng lúc có người muốn giao dịch ngược với bạn, thường vì giá sắp chạy xuyên qua mức giá của bạn. **Adverse selection** (lựa chọn bất lợi) này có thể tốn hơn rebate rất nhiều (chủ đề 30).

---

## 4. Chi phí spread: trả tiền để băng qua

**Bid–ask spread** là khoảng cách giữa giá tốt nhất có người sẵn sàng mua (bid) và giá tốt nhất có người sẵn sàng bán (ask). **Mid** là trung bình của hai giá đó. Nếu giá hợp lý là mid thì:

- lệnh market mua trả giá ask: chi phí = ask − mid = **nửa spread**,
- lệnh market bán nhận giá bid: chi phí = mid − bid = cũng là nửa spread.

Tính theo bps: nửa spread (bps) = (spread / 2) / mid × 10,000. Với cổ phiếu ở trên, bid 49.98 và ask 50.02: spread $0.04, nửa spread $0.02, tức 4 bps của mid $50.

| Sản phẩm (minh hoạ) | Giá | Spread | Nửa spread |
|---|---|---|---|
| Cổ phiếu Mỹ vốn hoá lớn | $400 | $0.01 | 0.125 bps |
| Cổ phiếu vốn hoá vừa | $50 | $0.04 | 4 bps |
| Cổ phiếu vốn hoá nhỏ | $8 | $0.03 | 18.75 bps |
| BTC perpetual trên sàn lớn | $60,000 | $0.10 | khoảng 0.008 bps |

Spread không cố định: nó giãn ra lúc mở cửa, quanh tin tức và khi thị trường sập. Backtest tính spread trung bình sẽ tính thiếu đúng vào những lúc các chiến lược breakout hay giao dịch nhất.

> **Tự làm thử:** lấy bộ mô phỏng snapshot sổ lệnh (chủ đề 24), tính nửa spread theo bps mỗi giây trong một giờ. Vẽ phân phối của nó. Trung bình có gần trung vị không?

---

## 5. Slippage: ăn sâu vào sổ lệnh

Quote chỉ cho bạn biết giá của khối lượng đang hiện ở đỉnh sổ lệnh. Nếu lệnh của bạn lớn hơn mức giá tốt nhất, phần còn lại khớp ở các mức tệ hơn: bạn **ăn sâu vào sổ lệnh** (walk the book). Chênh lệch giữa giá bạn kỳ vọng (thường là mid hoặc quote tốt nhất) và giá khớp trung bình gọi là **slippage**.

Đây là phía ask của một cổ phiếu vốn hoá vừa, mức tốt nhất ở dưới cùng. Bid tốt nhất là 49.98 nên mid là 50.00.

```text
  ASK price   size
  50.12      3,000
  50.08      2,000
  50.05      1,200
  50.03        800
  50.02        500   <- best ask
  ------------------
  49.98        ...   <- best bid
```

Mua tay 2,000 cổ phiếu: 500 ở 50.02 + 800 ở 50.03 + 700 ở 50.05 = 25,010 + 40,024 + 35,035 = $100,069, nên giá trung bình là 50.0345. So với mid 50.00 là 6.9 bps, trong đó 4.0 bps là nửa spread và 2.9 bps là do độ sâu.

```python
import numpy as np

# Ask side of the book: (price, size), best first
asks = np.array([
    [50.02,  500],
    [50.03,  800],
    [50.05, 1200],
    [50.08, 2000],
    [50.12, 3000],
])
best_bid = 49.98
mid = (best_bid + asks[0, 0]) / 2

def market_buy(asks, qty):
    """Walk the ask side; return (avg_price, filled, levels_used)."""
    remaining, cost, used = qty, 0.0, 0
    for price, size in asks:
        take = min(remaining, size)
        cost += take * price
        remaining -= take
        used += 1
        if remaining == 0:
            break
    filled = qty - remaining
    return cost / filled, filled, used

for qty in [300, 2_000, 5_000]:
    avg, filled, used = market_buy(asks, qty)
    cost_bps = (avg - mid) / mid * 1e4
    print(f"buy {qty:>5}: avg {avg:.4f}  levels {used}  "
          f"cost vs mid {cost_bps:5.1f} bps  (half-spread 4.0)")
```

```text
buy   300: avg 50.0200  levels 1  cost vs mid   4.0 bps  (half-spread 4.0)
buy  2000: avg 50.0345  levels 3  cost vs mid   6.9 bps  (half-spread 4.0)
buy  5000: avg 50.0628  levels 5  cost vs mid  12.6 bps  (half-spread 4.0)
```

Chi phí trên mỗi cổ phiếu tăng theo size. Phép tính tĩnh này là **trường hợp tốt nhất**: sổ lệnh bạn thấy đã cũ vài mili giây, người khác phản ứng với những lần khớp đầu tiên của bạn, và lệnh bị huỷ. **Latency** cũng gây slippage: quote 50.02 có thể đã biến mất khi lệnh của bạn tới nơi.

> **Góc phỏng vấn:** "Viết hàm trả về giá khớp trung bình của một lệnh market trên sổ lệnh, xử lý cả trường hợp sổ lệnh không đủ sâu." Hãy trả về cả khối lượng đã khớp, và quyết định rõ phần còn lại bị huỷ (IOC) hay nằm chờ.

---

## 6. Market impact: tạm thời và vĩnh viễn

**Market impact** là biến động giá do chính giao dịch của bạn gây ra. Khi bạn mua nhiều, bạn tiêu thụ thanh khoản ở phía ask, người khác thấy áp lực mua và nâng quote lên. Impact có hai phần:

- **Impact tạm thời** (temporary): phần giá trả thêm vì bạn đòi thanh khoản nhanh. Khi bạn dừng, thanh khoản được bổ sung lại và phần này phai đi.
- **Impact vĩnh viễn** (permanent): phần ở lại, vì giao dịch của bạn mang thông tin (hoặc bị coi là mang thông tin) và nhận định của thị trường về giá hợp lý đã dịch chuyển.

```text
 price
   |                 *  *            <- peak while you buy
   |              *        *
   |           *              * * * * * *   <- level after: permanent impact
   |        *                               ^
   |     *                                  | temporary part decays
   | * *                                    | after you stop
   +----------------------------------------------> time
     start buying        stop buying
```

Vì sao kỹ sư cần quan tâm:

- Impact **vô hình trong dữ liệu lịch sử**: backtest phát lại những mức giá tồn tại *khi không có* lệnh của bạn, nên nó cần một mô hình impact.
- Impact khiến **capacity** (sức chứa vốn) có giới hạn: 20 bps mỗi lệnh ở $1M có thể thành con số không ở $50M.
- Impact mang thông tin: market maker dịch quote ngược lại dòng lệnh mà họ nghĩ là có thông tin. Mô hình của Kyle (1985) hình thức hoá điều này; hệ số giá trên mỗi đơn vị dòng lệnh của nó được gọi là **Kyle's lambda**.

---

## 7. Luật căn bậc hai (một quy tắc kinh nghiệm)

Nhiều nghiên cứu thực nghiệm trên cổ phiếu, futures và các thị trường khác cho thấy impact trung bình của một lệnh lớn (một **metaorder**, được thực hiện bằng nhiều lệnh con) tăng xấp xỉ theo **căn bậc hai** của kích thước so với khối lượng ngày:

`impact ≈ Y × σ_daily × sqrt(Q / ADV)`

- `σ_daily` là độ biến động (volatility) ngày của sản phẩm (dạng tỉ lệ, ví dụ 0.02 cho 2%),
- `Q` là kích thước lệnh và `ADV` là khối lượng giao dịch trung bình ngày, cùng đơn vị,
- `Y` là hằng số không thứ nguyên cỡ 1, bạn ước lượng từ chính các lần khớp của mình.

Ví dụ nhỏ tính tay: cổ phiếu có volatility ngày 2%. Mua 1% ADV cho sqrt(0.01) = 0.1, nên impact ≈ 1 × 0.02 × 0.1 = 0.002 = **20 bps**. Mua 4% ADV làm căn bậc hai gấp đôi (0.2), nên impact ≈ 40 bps: size gấp bốn, chi phí mỗi cổ phiếu gấp đôi.

```python
import numpy as np

sigma_daily = 0.02      # 2% daily volatility
adv = 1_000_000         # average daily volume, shares
price = 50.0
Y = 1.0                 # dimensionless constant, order of 1 in studies

print(" Q/ADV   shares   impact_bps   impact_$")
for frac in [0.001, 0.01, 0.05, 0.10, 0.25]:
    q = frac * adv
    impact = Y * sigma_daily * np.sqrt(q / adv)      # fraction of price
    dollars = impact * price * q
    print(f"{frac:6.1%} {q:8,.0f} {impact * 1e4:11.1f} {dollars:11,.0f}")
```

```text
 Q/ADV   shares   impact_bps   impact_$
  0.1%    1,000         6.3          32
  1.0%   10,000        20.0       1,000
  5.0%   50,000        44.7      11,180
 10.0%  100,000        63.2      31,623
 25.0%  250,000       100.0     125,000
```

Đọc cột cuối: impact mỗi cổ phiếu tăng như `sqrt(Q)`, nên **tổng impact tính bằng đô tăng như `Q^1.5`**. Size gấp mười tốn khoảng 31.6 lần số đô. Tính lồi này là lý do quỹ lớn chia lệnh ra nhiều giờ hoặc nhiều ngày, và vì sao capacity của chiến lược có giới hạn.

Dùng luật này cẩn thận:

- Nó mô tả **trung bình** trên nhiều metaorder; impact của một lệnh đơn lẻ rất nhiễu.
- Nó nói rất ít về lệnh rất nhỏ (spread chiếm phần lớn) hay về việc xả 50% ADV trong một giây.
- `Y`, và cả số mũ, khác nhau theo thị trường và giai đoạn: hãy fit trên chính dữ liệu khớp của bạn.

> **Hiểu lầm thường gặp:** "Impact chỉ phụ thuộc tổng size, nên chia nhỏ lệnh chẳng có tác dụng." Luật này mô tả một metaorder trải ra theo thời gian. Xả cùng size đó trong một giây thì bạn ăn sâu vào sổ lệnh hơn nhiều; tốc độ có ý nghĩa (mục 10).

---

## 8. Implementation shortfall: một con số cho cả giao dịch

Làm sao đo tổng chi phí của một lệnh được quyết định ở một mức giá, khớp từng phần về sau, và có thể không bao giờ xong? Bài báo năm 1988 của André Perold, "The Implementation Shortfall: Paper versus Reality", đưa ra câu trả lời chuẩn. So danh mục thật với một **danh mục trên giấy** (paper portfolio) đã giao dịch toàn bộ size, tức thì, ở **giá quyết định** (decision price) và không tốn phí. Phần chênh lệch là **implementation shortfall (IS)**.

Với lệnh mua, nó tách thành các phần, mỗi phần chỉ tới một cách khắc phục khác nhau:

| Thành phần | Công thức (lệnh mua) | Ai sửa |
|---|---|---|
| Trễ (delay) | đã khớp × (arrival − decision) | Pipeline nhanh hơn, ít latency hơn |
| Giao dịch (spread + impact) | đã khớp × (giá khớp TB − arrival) | Thuật toán khớp lệnh |
| Phí | tổng hoa hồng | Chọn sàn, bậc phí |
| Cơ hội | chưa khớp × (final − decision) | Bớt thụ động, hoàn tất tốt hơn |

Với lệnh bán, đảo dấu (giá thấp hơn mới là chi phí).

Ví dụ: quyết định mua 10,000 cổ phiếu ở 50.00. Lệnh tới sàn khi mid là 50.05. Bạn khớp 8,000 ở giá trung bình 50.12, huỷ phần còn lại, và giá kết thúc ở 50.40. Hoa hồng $0.005 mỗi cổ phiếu. Trễ = 8,000 × 0.05, giao dịch = 8,000 × 0.07, phí = 8,000 × 0.005, cơ hội = 2,000 × 0.40:

| Thành phần | Đô la | bps trên notional giấy $500,000 |
|---|---|---|
| Trễ | $400 | 8.0 |
| Giao dịch (spread + impact) | $560 | 11.2 |
| Phí | $40 | 0.8 |
| Cơ hội | $800 | 16.0 |
| **Tổng** | **$1,800** | **36.0** |

Kiểm tra từ phía ngược lại: danh mục giấy lãi 10,000 × 0.40 = $4,000. Danh mục thật lãi 8,000 × (50.40 − 50.12) − 40 = $2,200. Chênh lệch là $1,800. Khoản lớn nhất ở đây là **không hoàn tất lệnh**: một cách khớp trông rẻ vì thụ động có thể lại đắt nhất khi tính cả chi phí cơ hội.

> **Góc phỏng vấn:** "Báo cáo TCA nói slippage so với VWAP gần bằng không, nhưng PM nói khớp lệnh tệ. Sao cả hai cùng đúng được?" Benchmark VWAP dịch chuyển theo chính impact của bạn và bỏ qua phần trễ lẫn phần chưa khớp; implementation shortfall so với giá quyết định bắt được cả hai.

---

## 9. Thuật toán khớp lệnh: TWAP, VWAP, POV

Một **lệnh mẹ** (parent order, "mua 13,000 cổ phiếu hôm nay") được thuật toán khớp lệnh chia thành nhiều **lệnh con** (child order). Ba lịch kinh điển:

| Thuật toán | Quy tắc | Hợp với | Điểm yếu |
|---|---|---|---|
| **TWAP** (theo thời gian) | Mỗi lát thời gian một lượng bằng nhau | Đơn giản; khi không có profile khối lượng đáng tin | Giao dịch lúc vắng nhiều như lúc đông; dễ bị phát hiện |
| **VWAP** (theo khối lượng) | Bám theo đường cong khối lượng trong ngày dự kiến | Benchmark VWAP; ít impact lúc vắng | Phụ thuộc vào profile dự báo |
| **POV** (tỉ lệ khối lượng) | Giao dịch một tỉ lệ cố định, ví dụ 10%, của khối lượng thực sự khớp | Giữ mình là phần nhỏ của thị trường | Không biết khi nào xong; có thể không xong |

Khối lượng cổ phiếu Mỹ thường có dạng chữ U: đông lúc mở cửa, vắng giữa trưa, đông nhất lúc gần đóng cửa. Đoạn code dưới dựng cả ba lịch cho 13,000 cổ phiếu trên 13 khung nửa giờ, dùng một profile chữ U tự đặt và khối lượng thật được mô phỏng.

```python
import numpy as np

parent = 13_000                       # shares to buy over the day
bins = 13                             # 13 half-hour bins, 09:30-16:00

# TWAP: equal slices in time
twap = np.full(bins, parent / bins)

# VWAP: follow a typical U-shaped intraday volume profile
profile = np.array([12, 9, 7, 6, 5, 5, 5, 5, 6, 7, 8, 10, 15], dtype=float)
profile /= profile.sum()
vwap = parent * profile

# POV: trade 10% of whatever volume actually prints in each bin
rng = np.random.default_rng(42)
market_vol = 200_000 * profile * rng.lognormal(0.0, 0.3, bins)
pov = 0.10 * market_vol
pov_cum = np.cumsum(pov)
pov = np.where(pov_cum <= parent, pov,
               np.clip(parent - (pov_cum - pov), 0, None))   # stop at parent

for name, sched in [("TWAP", twap), ("VWAP", vwap), ("POV ", pov)]:
    print(name, sched.round().astype(int), int(sched.sum()))
```

```text
TWAP [1000 1000 1000 1000 1000 1000 1000 1000 1000 1000 1000 1000 1000] 13000
VWAP [1560 1170  910  780  650  650  650  650  780  910 1040 1300 1950] 13000
POV  [2630 1318 1753 1591  557  677 1039  909 1194 1084  248    0    0] 13000
```

POV bám theo khối lượng thật (khung 5 vắng hơn dự báo) và xong sớm vì hôm đó thị trường đông. Thuật toán thật còn ngẫu nhiên hoá kích thước và thời điểm từng lát để người khác không nhận ra mẫu hình, chọn giữa lệnh con thụ động và chủ động, và định tuyến qua nhiều sàn.

---

## 10. Đánh đổi về độ gấp: impact và rủi ro

Giao dịch chậm giảm impact, nhưng trong lúc chờ giá trôi đi: đó là **rủi ro thời điểm** (timing risk). Almgren và Chriss (2000) đặt bài toán khớp lệnh là tối thiểu hoá chi phí kỳ vọng cộng một trọng số ngại rủi ro nhân với phương sai, tạo ra một **đường biên hiệu quả** (efficient frontier) các lịch, từ "xả ngay" tới "trải đều cả ngày".

Bạn có thể thấy sự đánh đổi bằng một Monte Carlo nhỏ. Mua 50,000 cổ phiếu (5% ADV) của cổ phiếu $50 có volatility ngày 2%. Mô hình impact tạm thời tuyến tính theo tỉ lệ tham gia (participation): một lệnh con giao dịch bằng 100% khối lượng thị trường trả cao hơn mid 50 bps. Giá là một bước ngẫu nhiên (random walk), mỗi phút một bước.

```python
import numpy as np

rng = np.random.default_rng(42)
S0, X = 50.0, 50_000                 # arrival price, shares to buy (5% of ADV)
adv, minutes = 1_000_000, 390
mkt_per_min = adv / minutes          # ~2,564 shares trade per minute
sigma_min = 0.02 / np.sqrt(minutes)  # 2% daily vol -> per-minute vol
c = 0.005                            # temporary impact: 50 bps at 100% participation
n_paths = 20_000

print("horizon  particip  mean_cost  std_cost  (bps vs arrival)")
for T in [5, 30, 120, 390]:
    part = (X / T) / mkt_per_min                       # our share of volume
    impact = c * part                                  # fraction of price
    # mid seen by each child order: S0, then a random walk, one step per minute
    steps = rng.normal(0.0, sigma_min * S0, size=(n_paths, T))
    mids = S0 + np.cumsum(steps, axis=1) - steps       # child k sees moves 1..k-1
    fills = mids * (1 + impact)
    cost_bps = (fills.mean(axis=1) - S0) / S0 * 1e4
    print(f"{T:5d}m  {part:8.2f}  {cost_bps.mean():9.1f}  {cost_bps.std():8.1f}")
```

```text
horizon  particip  mean_cost  std_cost  (bps vs arrival)
    5m      3.90      194.9      11.4
   30m      0.65       32.3      31.1
  120m      0.16        8.7      63.3
  390m      0.05        1.9     115.1
```

Đi từ 5 phút lên cả ngày giảm chi phí kỳ vọng từ khoảng 195 bps xuống 2 bps, nhưng độ phân tán kết quả tăng gấp mười. Lịch nào "tốt nhất" phụ thuộc vào mức desk ngại rủi ro, và vào **alpha decay** (tín hiệu phai dần): nếu tín hiệu dự báo một biến động trong giờ tới, chờ cả ngày là để mất biến động đó, trông như một xu hướng ngược bạn mà mô phỏng không-xu-hướng này không có.

Mô hình cố tình thô (ở mức participation 3.9 thì công thức tuyến tính không còn đáng tin); điều cần học là hình dạng của sự đánh đổi.

---

## 11. Đưa chi phí vào backtest

Mô hình đơn giản mà hữu dụng nhất tính chi phí theo bps trên mỗi đơn vị **turnover**, tức trị tuyệt đối của thay đổi vị thế:

`net_return_t = position_t × return_t − |position_t − position_(t−1)| × cost_bps / 10,000`

Mô hình chi tiết hơn cho chi phí mỗi lệnh phụ thuộc vào chính lệnh đó, để lệnh lớn ở mã kém thanh khoản tốn hơn:

`cost_bps(order) = fee_bps + half_spread_bps + Y × σ_daily × sqrt(shares / ADV) × 10,000`

Với phí 1 bp và `Y = 1`, đây là cùng một lệnh mua $500,000 trên ba cổ phiếu minh hoạ:

| Cổ phiếu | Giá | Spread | ADV (cổ phiếu) | Vol ngày | Lệnh / ADV | Phí + nửa spread + impact |
|---|---|---|---|---|---|---|
| LARGE | $400 | $0.01 | 50,000,000 | 1.2% | 0.003% | 1 + 0.125 + 0.6 = **1.7 bps** |
| MID | $50 | $0.04 | 1,000,000 | 2.0% | 1.0% | 1 + 4 + 20 = **25.0 bps** |
| SMALL | $8 | $0.03 | 150,000 | 3.5% | 41.7% | 1 + 18.75 + 225.9 = **245.7 bps** |

Cùng một lệnh tốn 1.7 bps ở cổ phiếu vốn hoá lớn và gần 2.5% ở cổ phiếu nhỏ, nơi nó bằng 42% khối lượng một ngày. Backtest dùng một con số chi phí cố định sẽ coi hai trường hợp này như nhau.

Giờ áp mô hình cố định lên một chiến lược long/short hằng ngày mô phỏng. Tín hiệu được cố tình dựng có sức dự báo thật để có lợi nhuận gộp mà mất:

```python
import numpy as np
import pandas as pd

rng = np.random.default_rng(42)
n = 2_520                                         # ten years of trading days
ret = rng.normal(0.0003, 0.015, n)                # asset daily returns
noise = rng.normal(0.0, 0.015, n)
forecast = 0.12 * ret + noise                     # weak, noisy signal of tomorrow
pos = np.sign(forecast)                           # +1 long / -1 short, decided before ret
df = pd.DataFrame({"ret": ret, "pos": pos})
df["turnover"] = df["pos"].diff().abs().fillna(df["pos"].abs())
df["gross"] = df["pos"] * df["ret"]

def sharpe(x):
    return x.mean() / x.std() * np.sqrt(252)

print(f"avg daily turnover: {df['turnover'].mean():.2f} (x notional)")
print("cost_bps  ann_return  sharpe")
for cost_bps in [0, 2, 5, 10, 20]:
    net = df["gross"] - df["turnover"] * cost_bps / 1e4
    print(f"{cost_bps:8d}  {net.mean() * 252:10.1%}  {sharpe(net):6.2f}")

breakeven = df["gross"].mean() / df["turnover"].mean() * 1e4
print(f"break-even cost: {breakeven:.1f} bps per unit of turnover")
```

```text
avg daily turnover: 1.00 (x notional)
cost_bps  ann_return  sharpe
       0       30.4%    1.27
       2       25.4%    1.06
       5       17.9%    0.75
      10        5.3%    0.22
      20      -19.8%   -0.82
break-even cost: 12.1 bps per unit of turnover
```

**Chi phí hoà vốn** (break-even cost: lợi nhuận gộp chia cho turnover) là con số hữu ích nhất để báo cáo cạnh mọi backtest. Nếu nó là 12 bps mà chi phí thực tế là 9, chiến lược rất mong manh; nếu chi phí thực tế là 1, bạn còn nhiều dư địa.

Đưa tham số chi phí vào **config**, chạy backtest ở 1×, 2× và 3× ước lượng của bạn, và khi đã live thì so chi phí dự đoán với IS thực tế của từng lệnh rồi fit lại.

---

## 12. Những cái bẫy che giấu chi phí

- **Khớp ở mid hoặc ở nến tín hiệu.** Khớp ở mid, hay ở giá đóng cửa đã dùng để tính tín hiệu, xoá mất spread; với chiến lược turnover cao, riêng điều này đủ tạo ra lợi nhuận giả. Lệnh mua khớp ở ask, lệnh bán ở bid.
- **Giả định lệnh maker luôn khớp.** Backtest kiểu "đặt lệnh limit và được khớp mỗi khi giá chạm" bỏ qua vị trí trong hàng đợi và adverse selection: bạn được khớp ở những lệnh đi ngược bạn và lỡ những lệnh đi thuận.
- **Một mức chi phí cho mọi size và mọi mã.** Chi phí tăng theo size so với ADV; capacity là điểm mà lợi nhuận ròng của chiến lược về không.
- **Sai bậc phí.** Research ngầm giả định bậc VIP tốt nhất; tài khoản mới bắt đầu ở bậc cơ bản.
- **Bỏ qua chi phí khác.** Phí vay để short, funding trên perpetual (chủ đề 23), chi phí roll futures và chi phí vốn đều là chi phí của việc *nắm giữ*, không phải giao dịch, và cũng phải có trong backtest.
- **Sai dấu.** Chi phí thành số âm khi bán, như bài tập debug bên dưới cho thấy.
- **Dùng trung bình lúc thị trường êm.** Spread và impact nhảy vọt lúc căng thẳng, đúng lúc quản trị rủi ro buộc bạn phải giao dịch.

> **Hiểu lầm thường gặp:** "Chi phí nhỏ thôi, để sau tính." Chi phí tỉ lệ với turnover; với chiến lược intraday chúng thường lớn hơn cả lợi thế gộp. Hãy đưa chúng vào ngay từ backtest đầu tiên.

---

## 13. Bài tập thực hành

### Bài 1 — Giao dịch này có đáng không?

Một cổ phiếu giá $40.00 với spread hai cent (bid 39.99, ask 40.01). Chiến lược của bạn kỳ vọng lợi nhuận gộp 8 bps mỗi vòng, vào và ra bằng lệnh market. Phí taker 2 bps mỗi chiều. Chiến lược có lãi không?

**Đáp án:** Không. Nửa spread = 0.01 / 40 = 2.5 bps, trả khi vào và khi ra: 5 bps. Phí: 2 × 2 = 4 bps. Tổng 9 bps > 8 bps lợi thế, nên mỗi vòng lỗ khoảng 1 bp trước cả impact. Cần khớp lệnh rẻ hơn hoặc tín hiệu mạnh hơn.

### Bài 2 — Ăn sâu vào sổ lệnh

Dùng sổ lệnh ở mục 5 (mid 50.00), tính tay giá khớp trung bình và chi phí so với mid của lệnh market mua 4,000 cổ phiếu. Kiểm tra bằng `market_buy`.

**Đáp án:** 500 × 50.02 + 800 × 50.03 + 1,200 × 50.05 + 1,500 × 50.08 = 25,010 + 40,024 + 60,060 + 75,120 = 200,214, nên giá trung bình là 200,214 / 4,000 = 50.0535 qua 4 mức giá. Chi phí so với mid = 0.0535 / 50 × 10,000 = 10.7 bps. `market_buy(asks, 4_000)` cho cùng kết quả: 50.0535, 4 mức, 10.7 bps.

### Bài 3 — Implementation shortfall của lệnh bán

Bạn quyết định bán 20,000 cổ phiếu khi giá là 100.00. Lệnh tới sàn lúc giá 99.90, khớp đủ 20,000 ở giá trung bình 99.70, hoa hồng $0.002 mỗi cổ phiếu. Tính từng thành phần IS và tổng theo bps.

**Đáp án:** Trễ = 20,000 × (100.00 − 99.90) = $2,000. Giao dịch = 20,000 × (99.90 − 99.70) = $4,000. Phí = 20,000 × 0.002 = $40. Cơ hội = 0 (khớp hết). Tổng $6,040 trên notional giấy $2,000,000 = **30.2 bps**.

### Bài 4 — Tìm bug

Một đồng nghiệp thêm chi phí vào backtest ở mục 11 như sau:

```python
cost = 10 / 1e4
net = df["gross"] - df["pos"].diff().fillna(0) * cost
```

Lợi nhuận năm với chi phí 10 bps ra 30.4%, y như khi không có chi phí. Sai ở đâu?

**Đáp án:** `diff()` có dấu: khi vị thế đi từ +1 xuống −1 thì "chi phí" là −2 × cost, tức là tiền trả *cho* bạn. Mua và bán triệt tiêu nhau nên tổng chi phí gần bằng không. Hãy lấy trị tuyệt đối (và tính cả giao dịch đầu tiên):

```python
fixed = df["gross"] - df["pos"].diff().abs().fillna(df["pos"].abs()) * cost
```

Trên dữ liệu mô phỏng, bản lỗi báo 30.4% một năm còn bản đã sửa là 5.3%.

### Bài 5 — Chọn thuật toán

Chọn cách khớp và giải thích: (a) một quỹ hưu trí mua 2% ADV, benchmark là VWAP cả ngày; (b) một tín hiệu dự báo biến động trong 10 phút tới; (c) một quỹ không bao giờ được vượt 5% khối lượng ở một cổ phiếu nhỏ kém thanh khoản, không có hạn chót.

**Đáp án:** (a) **VWAP**: không gấp và benchmark là VWAP. (b) **Chủ động, thời gian ngắn** (lệnh market hoặc lệnh limit vượt spread): alpha phai nhanh, nên chi phí trễ và cơ hội lớn hơn impact. (c) **POV ở mức 5%** hoặc thấp hơn: nó giới hạn trực tiếp tỉ lệ tham gia và chấp nhận không biết khi nào xong.

### Bài 6 — Phỏng vấn: chọn khung thời gian

Dùng bảng ở mục 10, một trader tối thiểu hoá `mean_cost + 0.5 × std_cost`. Cô ấy chọn khung nào?

**Đáp án:** 5m: 194.9 + 5.7 = 200.6. 30m: 32.3 + 15.55 = 47.85. 120m: 8.7 + 31.65 = **40.35**. 390m: 1.9 + 57.55 = 59.45. Cô ấy chọn **120 phút**. Trader ngại rủi ro hơn (trọng số lớn hơn cho std) sẽ dời sang khung ngắn hơn; người trung tính với rủi ro chọn cả ngày.

---

## 14. Tóm tắt

- Mỗi giao dịch trả **phí**, **nửa spread**, **slippage** và **market impact**; lệnh chậm hoặc chưa xong còn cộng **chi phí trễ** và **chi phí cơ hội**. Đo bằng **bps** so với một benchmark được gọi tên.
- **Maker** trả ít hơn hoặc nhận rebate nhưng chịu **adverse selection**; **taker** trả spread và phí cao hơn.
- Impact = **tạm thời** + **vĩnh viễn**. **Luật căn bậc hai** `impact ≈ Y·σ·sqrt(Q/ADV)`: chi phí mỗi cổ phiếu tăng theo sqrt(size), tổng đô tăng theo size^1.5.
- **Implementation shortfall** = danh mục giấy ở giá quyết định trừ danh mục thật, tách thành trễ, giao dịch, phí và cơ hội.
- **TWAP**, **VWAP** và **POV** chia lệnh mẹ; độ gấp đánh đổi impact lấy rủi ro thời điểm (Almgren–Chriss).
- Trong backtest, tính chi phí trên **turnover** với đúng dấu và báo cáo **chi phí hoà vốn**.

### Thuật ngữ chính

| Thuật ngữ | Nghĩa đơn giản |
|---|---|
| Basis point (bp) | 0.01% giá trị danh nghĩa |
| Maker / taker | Thêm thanh khoản bằng lệnh nằm chờ / lấy thanh khoản bằng lệnh vượt spread |
| Rebate | Phí âm mà một số sàn trả cho maker |
| Nửa spread (half-spread) | Khoảng cách từ mid tới giá bạn trả khi băng qua spread |
| Slippage | Giá khớp trung bình tệ hơn giá kỳ vọng |
| Market impact | Biến động giá do chính giao dịch của bạn gây ra |
| Luật căn bậc hai | Impact tăng theo căn bậc hai của size so với khối lượng |
| Implementation shortfall | Danh mục giấy ở giá quyết định trừ danh mục thật |
| TWAP / VWAP / POV | Chia đều theo thời gian / theo đường cong khối lượng / theo tỉ lệ khối lượng thực |
| Turnover | Trị tuyệt đối thay đổi vị thế, cơ sở để tính chi phí |
| Chi phí hoà vốn | Chi phí trên mỗi đơn vị turnover khiến lợi nhuận ròng bằng không |

### Đọc thêm

- André Perold, "The Implementation Shortfall: Paper versus Reality" (1988).
- Robert Almgren và Neil Chriss, "Optimal execution of portfolio transactions" (2000).
- Ernest Chan, *Quantitative Trading* — chương backtest, gồm cả chi phí giao dịch.

Tiếp theo: **chủ đề 26 — Các chỉ số hiệu suất**, nơi bạn biến một chuỗi PnL ròng thành Sharpe, Sortino, drawdown và những con số khác mà risk manager sẽ hỏi.
