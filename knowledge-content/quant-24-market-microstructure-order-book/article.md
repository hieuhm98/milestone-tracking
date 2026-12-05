# Vi cấu trúc thị trường và Order Book

## 1. Vì sao quant developer cần hiểu vi cấu trúc thị trường

Backtest của một researcher trên BTC perpetual giả định mọi giao dịch đều khớp ở **giá mid**. Kết quả là 40% mỗi năm, đường vốn rất mượt. Khi paper trading, cùng chiến lược đó lại lỗ. Buổi post-mortem tìm ra những thủ phạm quen thuộc: lệnh mua khớp ở giá **ask**, lệnh bán ở giá **bid**, nên mỗi vòng mua-bán đều trả một lần **spread**; lệnh lớn **ăn sâu vào sổ** (walk the book) và khớp ở giá tệ hơn; còn các lệnh limit *thực sự* khớp thì phần lớn là những lệnh mà thị trường sắp chạy xuyên qua.

Không thứ nào trong đó nhìn thấy được trên nến ngày OHLC. Chúng nằm trong **vi cấu trúc thị trường** (market microstructure): lệnh được gửi, xếp hàng, khớp và báo cáo thế nào. Quant developer cần nó để:

- dựng **order book** từ feed dữ liệu thị trường và giữ nó đúng (bài 32);
- viết **mô hình khớp lệnh** (fill model) của backtester sao cho thực tế (bài 34);
- chọn đúng **loại lệnh** trong hệ thống thực thi (bài 25);
- thiết kế **matching engine** cho dự án portfolio (bài 39).

Bài này nói về cơ chế: các loại lệnh, **sổ lệnh giới hạn** (limit order book), **ưu tiên giá-thời gian** (price-time priority), bid/ask/spread/mid/**microprice**, độ sâu, vị trí trong hàng đợi, dữ liệu L1/L2/L3, bước giá và phiên đấu giá — và cách đọc một ảnh chụp order book.

> **Không phải lời khuyên đầu tư.** Các con số là ví dụ mô phỏng để luyện cơ chế.

---

## 2. Một sàn giao dịch hoạt động thế nào

Về bản chất, sàn giao dịch là một chương trình — **matching engine** — nhận lệnh, giữ một sổ các lệnh chưa khớp được, và ghép người mua với người bán theo quy tắc đã công bố.

```text
 traders / algos ──orders──> gateway ──> risk checks ──> MATCHING ENGINE ──> trades
                                                            │    ▲
                                                            v    │
                                                     limit order book
                                                            │
                 market data feed <──── book updates + trades
```

Hai kiểu người tham gia, phân biệt theo việc lệnh của họ làm gì:

- **Maker** (người tạo thanh khoản) đặt lệnh limit nằm chờ trong sổ.
- **Taker** (người lấy thanh khoản) gửi lệnh khớp ngay với các lệnh đang chờ.

Sàn thường thu phí taker cao hơn maker, và có sàn còn trả **rebate** cho maker (mô hình phí **maker-taker**, bài 25). Cùng một công ty có thể là maker ở lệnh này và taker ở lệnh tiếp theo.

Phần lớn giao dịch diễn ra trong **khớp lệnh liên tục**: mỗi lệnh đến được khớp ngay lúc nó tới. Lúc mở cửa và đóng cửa, nhiều sàn thay vào đó tổ chức **phiên đấu giá** (mục 10). Sàn crypto khớp liên tục 24/7; phần lớn sàn chứng khoán giao dịch theo phiên.

---

## 3. Các loại lệnh

| Loại lệnh | Làm gì | Dùng khi |
|---|---|---|
| **Limit** | Mua ở giá bằng hoặc thấp hơn / bán ở giá bằng hoặc cao hơn một mức; nằm chờ nếu chưa khớp được | Kiểm soát giá; tạo thanh khoản |
| **Market** | Khớp ngay ở các mức giá tốt nhất đang có | Cần gấp; chắc chắn khớp, không chắc giá |
| **IOC** (immediate-or-cancel) | Khớp được bao nhiêu thì khớp ngay, huỷ phần còn lại | Lấy thanh khoản mà không để lại lệnh chờ |
| **FOK** (fill-or-kill) | Khớp toàn bộ ngay lập tức, hoặc không khớp gì | Hedge kiểu tất-cả-hoặc-không, các chân arbitrage |
| **Post-only** | Chỉ nằm chờ như maker; bị từ chối (hoặc đổi giá) nếu sẽ khớp ngay | Market making; đảm bảo phí maker |
| **Stop / stop-limit** | Thành lệnh market / limit khi có giao dịch chạm giá kích hoạt | Cắt lỗ, breakout |

Thêm **hiệu lực lệnh** (time in force): **GTC** (đến khi huỷ), **Day** (hết hạn cuối phiên), **GTD** (đến một ngày định trước). Và các loại riêng của từng sàn: lệnh **iceberg** chỉ hiện một phần khối lượng; lệnh **ẩn** (hidden) không hiện gì; **reduce-only** (crypto) chỉ được làm giảm vị thế.

Một lệnh limit có giá vượt sang phía bên kia — lệnh mua limit bằng hoặc cao hơn best ask — là lệnh **marketable**: nó khớp ngay như taker trong phạm vi giá giới hạn, phần còn lại nằm chờ trong sổ.

> **Hiểu lầm thường gặp:** "Lệnh market khớp ở giá tôi thấy trên màn hình." Nó khớp ở bất cứ thứ gì đang có trong sổ lúc lệnh tới. Nếu sổ mỏng hoặc đang chạy, lệnh market có thể khớp rất xa — vì vậy nhiều hệ thống giao dịch không bao giờ gửi lệnh market trần mà dùng **marketable limit** hoặc IOC có trần giá.

> **Góc phỏng vấn:** "Khi nào dùng FOK thay vì IOC?" FOK khi khớp một phần còn tệ hơn không khớp — ví dụ một chân của giao dịch arbitrage, khớp nửa chừng là bạn ôm rủi ro chưa hedge. IOC khi khớp được chút nào cũng có ích và bạn chỉ không muốn để lại lệnh chờ.

---

## 4. Sổ lệnh giới hạn

**Sổ lệnh giới hạn** (limit order book, LOB) là tập hợp mọi lệnh limit đang chờ, sắp theo phía và theo giá:

- **Bid** — lệnh mua, giá tốt nhất (cao nhất) đứng đầu.
- **Ask** (offer) — lệnh bán, giá tốt nhất (thấp nhất) đứng đầu.
- Mỗi **mức giá** (price level) giữ một hàng đợi các lệnh; sổ thường hiển thị tổng khối lượng mỗi mức.

Một ảnh chụp (snapshot) BTC-USDT perpetual (mô phỏng, bước giá 0,5):

```text
            price      size (BTC)
  ASKS   60,015.0        6.0
         60,012.0        3.0
         60,011.0        1.5
         60,010.5        0.8   <- best ask (lowest sell)
         -----------------------  spread = 0.5
         60,010.0        2.4   <- best bid (highest buy)
         60,009.5        1.1
         60,008.0        4.0
  BIDS   60,005.0        7.5
```

Cách đọc:

- Bất kỳ ai cũng mua được ngay 0,8 BTC ở 60.010,5, hoặc bán 2,4 BTC ở 60.010,0.
- Khoảng trống giữa các mức (không có lệnh ở 60.011,5 hay 60.013,0) là bình thường; mức trống đơn giản là không được hiển thị.
- Sổ là một **ảnh chụp**: trên một perp sôi động nó đổi nhiều lần mỗi giây, chủ yếu do **huỷ lệnh**, không phải do khớp lệnh.

Trên một sàn, sổ không bao giờ bị **chéo** (crossed: best bid ≥ best ask), vì các lệnh như vậy sẽ khớp ngay. Nếu sổ *bạn tự dựng lại* bị chéo, bạn có bug dữ liệu — sót một cập nhật hoặc message đến sai thứ tự.

---

## 5. Bid, ask, spread, mid và microprice

Từ đỉnh sổ:

| Đại lượng | Công thức | Giá trị trong snapshot |
|---|---|---|
| Best bid / ask | đầu mỗi phía | 60.010,0 / 60.010,5 |
| **Spread** | ask − bid | 0,5 (một tick) |
| Spread theo bps | spread / mid × 10.000 | 0,083 bps |
| **Mid** | (bid + ask) / 2 | 60.010,25 |
| **Microprice** | (ask × bid_size + bid × ask_size) / (bid_size + ask_size) | 60.010,375 |
| Mất cân bằng đỉnh sổ | bid_size / (bid_size + ask_size) | 0,75 |

**Spread** là cái giá của sự tức thời: mua ở ask rồi bán ngay ở bid là mất một spread. Với một cổ phiếu vốn hoá lớn thanh khoản cao yết 99,98 / 100,02, đó là 0,04 trên 100, tức 4 bps mỗi vòng — chưa tính phí.

**Mid** là mốc "giá hợp lý" thông dụng. Nhưng khi phía bid có 2,4 BTC còn phía ask chỉ 0,8, phía ask dễ bị ăn hết trước, nên bước giá tiếp theo dễ là đi lên. **Microprice** gán cho giá mỗi phía trọng số bằng khối lượng của *phía đối diện*, nghiêng về phía mỏng hơn: 60.010,375 nằm gần ask hơn. Đây là ước lượng giá hợp lý ngắn hạn đơn giản, được dùng rộng rãi trong market making (bài 30).

```python
bids = [(60_010.0, 2.4), (60_009.5, 1.1), (60_008.0, 4.0), (60_005.0, 7.5)]  # best first
asks = [(60_010.5, 0.8), (60_011.0, 1.5), (60_012.0, 3.0), (60_015.0, 6.0)]  # best first

(bid, bid_sz), (ask, ask_sz) = bids[0], asks[0]
spread = ask - bid
mid = (bid + ask) / 2
micro = (ask * bid_sz + bid * ask_sz) / (bid_sz + ask_sz)
imbalance = bid_sz / (bid_sz + ask_sz)

print(f"best bid {bid} x {bid_sz} | best ask {ask} x {ask_sz}")
print(f"spread {spread:.1f} = {spread / mid * 1e4:.3f} bps, mid {mid:.2f}")
print(f"microprice {micro:.3f}, top-of-book imbalance {imbalance:.2f}")
```

```text
best bid 60010.0 x 2.4 | best ask 60010.5 x 0.8
spread 0.5 = 0.083 bps, mid 60010.25
microprice 60010.375, top-of-book imbalance 0.75
```

Tính tay: `(60.010,5 × 2,4 + 60.010,0 × 0,8) / 3,2 = 60.010,375`.

> **Hiểu lầm thường gặp:** "Giá khớp gần nhất là giá hiện tại." Giao dịch cuối có thể đã cũ vài giây và nằm ở bất kỳ phía nào của spread. Để định giá và làm tín hiệu, dùng mid hoặc microprice từ sổ *hiện tại*; để mô phỏng khớp lệnh, dùng phía bạn thực sự sẽ giao dịch.

---

## 6. Độ sâu, thanh khoản và ăn sâu vào sổ

**Độ sâu** (depth) là lượng khối lượng nằm ở và gần đỉnh sổ. **Thanh khoản** (liquidity) là khả năng giao dịch khối lượng lớn nhanh mà không làm giá chạy nhiều: spread hẹp + sổ sâu = thanh khoản tốt.

Lệnh mua market lớn hơn khối lượng ở best ask sẽ **ăn sâu vào sổ**: lấy 0,8 BTC ở 60.010,5, rồi 1,5 ở 60.011,0, rồi thêm ở 60.012,0, cứ thế. Giá trung bình tệ dần theo khối lượng.

```python
# continues from the snapshot code above (asks, mid)
def walk_book(levels, qty):
    """Fill a market order against price levels; return (avg price, levels used)."""
    filled, cost, used = 0.0, 0.0, 0

    for price, size in levels:
        take = min(size, qty - filled)
        filled += take
        cost += take * price
        used += 1

        if filled >= qty:
            break

    if filled < qty:
        raise ValueError("not enough liquidity in the snapshot")

    return cost / filled, used


for qty in (0.5, 4.0, 10.0):
    avg, used = walk_book(asks, qty)
    slip_bps = (avg - mid) / mid * 1e4
    print(f"market buy {qty:>4} BTC: avg {avg:,.3f} over {used} level(s), "
          f"cost vs mid {slip_bps:.3f} bps = {(avg - mid) * qty:,.3f} USDT")
```

```text
market buy  0.5 BTC: avg 60,010.500 over 1 level(s), cost vs mid 0.042 bps = 0.125 USDT
market buy  4.0 BTC: avg 60,011.325 over 3 level(s), cost vs mid 0.179 bps = 4.300 USDT
market buy 10.0 BTC: avg 60,013.140 over 4 level(s), cost vs mid 0.482 bps = 28.900 USDT
```

Tính tay cho 4 BTC: `0,8 × 60.010,5 + 1,5 × 60.011,0 + 1,7 × 60.012,0 = 240.045,3`, chia 4 = 60.011,325. Chi phí so với mid tăng nhanh hơn tuyến tính theo khối lượng — khởi đầu của **tác động thị trường** (market impact, bài 25).

Những lưu ý backtest phải tôn trọng:

- Snapshot chỉ là phần **được hiển thị**. Lệnh ẩn và iceberg có thể cho bạn giá tốt hơn; lệnh huỷ chạy đua với lệnh của bạn có thể cho giá tệ hơn.
- Sau khi bạn lấy thanh khoản, sổ được **lấp lại** — nhưng thường ở giá tệ hơn, và các thuật toán khác phản ứng với giao dịch của bạn.
- Độ sâu biến mất nhanh khi thị trường chạy: trong một đợt bán tháo, lệnh bid bị huỷ nhanh hơn bị khớp.

---

## 7. Ưu tiên giá-thời gian và vị trí trong hàng đợi

Phần lớn sàn khớp theo **ưu tiên giá-thời gian** (FIFO):

1. **Giá trước**: giá tốt hơn luôn khớp trước (bid cao hơn, ask thấp hơn).
2. **Thời gian sau**: cùng giá thì lệnh đến **sớm hơn** khớp trước.

Một số sàn dùng quy tắc khác — khớp **pro-rata** (chia khớp theo khối lượng trong cùng mức giá) có ở một số thị trường futures — nên hãy kiểm tra rulebook của từng sàn. Với FIFO, **vị trí trong hàng đợi** (queue position) rất có giá: đến sớm ở một mức giá nghĩa là bạn khớp trước người khác khi giá giao dịch tới đó.

Một matcher nhỏ minh hoạ quy tắc. Ba lệnh bán đang chờ; một lệnh mua limit 100,02 khối lượng 450 đến:

```python
from collections import deque


class Book:
    """Tiny price-time priority book: one side only (asks), for illustration."""

    def __init__(self):
        self.asks = {}                      # price -> deque of [order_id, qty]

    def add_ask(self, oid, price, qty):
        self.asks.setdefault(price, deque()).append([oid, qty])

    def buy_limit(self, price, qty):
        fills = []

        for level in sorted(p for p in self.asks if p <= price):   # best price first
            queue = self.asks[level]

            while queue and qty > 0:                                # oldest order first
                oid, avail = queue[0]
                take = min(avail, qty)
                fills.append((oid, level, take))
                qty -= take
                queue[0][1] -= take

                if queue[0][1] == 0:
                    queue.popleft()

            if not queue:
                del self.asks[level]

            if qty == 0:
                break

        return fills, qty                   # leftover would rest as a bid


book = Book()
book.add_ask("A1", 100.02, 300)   # arrived first at 100.02
book.add_ask("B7", 100.02, 200)   # same price, arrived later
book.add_ask("C3", 100.01, 100)   # better price, arrived last
book.add_ask("D9", 100.05, 500)

fills, rest = book.buy_limit(100.02, 450)
for oid, px, q in fills:
    print(f"fill {q:>3} @ {px} against {oid}")
print("unfilled:", rest, "| remaining asks:", {p: list(q) for p, q in book.asks.items()})
```

```text
fill 100 @ 100.01 against C3
fill 300 @ 100.02 against A1
fill  50 @ 100.02 against B7
unfilled: 0 | remaining asks: {100.02: [['B7', 150]], 100.05: [['D9', 500]]}
```

C3 đến cuối cùng nhưng có giá tốt nhất, nên khớp trước. Ở 100,02, A1 thắng B7 vì đến sớm hơn. D9 ở 100,05 cao hơn giá giới hạn của lệnh mua nên không bị đụng tới.

Ví dụ đồ chơi này dùng float làm khoá dict cho dễ đọc. Engine thật lưu giá dưới dạng **số nguyên tick** (ví dụ 10002 cho 100,02) để tránh bug so sánh bằng của số thực dấu phẩy động, và dùng cấu trúc dữ liệu nhanh hơn việc sort mỗi lần có lệnh — bài 39 sẽ xây một engine như vậy bằng C++.

### Vị trí trong hàng đợi ngoài thực tế

Nếu bạn vào phía bid ở 100,00 sau 5.000 cổ phiếu, bạn chỉ khớp sau khi 5.000 cổ phiếu đó khớp hoặc bị huỷ. Ước lượng thô thời gian chờ: `khối lượng phía trước / (tốc độ khớp tại mức giá đó + tốc độ huỷ của lệnh phía trước)`. Vài hệ quả quan trọng:

- **Sửa** giá lệnh (và ở nhiều sàn, tăng khối lượng) sẽ đẩy lệnh về **cuối hàng**. Giảm khối lượng thường giữ được ưu tiên — hãy kiểm tra quy tắc của sàn.
- **Lựa chọn bất lợi** (adverse selection): lệnh bị động của bạn dễ khớp nhất đúng lúc có người hiểu biết hơn đang giao dịch xuyên qua mức giá đó. Trung bình, những lệnh bạn khớp được hơi tệ hơn những lệnh bạn không khớp.
- Backtest giả định lệnh limit khớp **mỗi khi giá chạm tới** là lạc quan một cách nghiêm trọng: nhiều khả năng bạn đang đứng cuối hàng. Một quy tắc thận trọng chỉ cho khớp khi giá **giao dịch xuyên qua** mức của bạn, hoặc mô hình hoá hàng đợi.

---

## 8. Dữ liệu thị trường L1, L2 và L3

Dữ liệu thị trường có nhiều mức chi tiết:

| Mức | Nội dung | Dùng điển hình | Khối lượng dữ liệu |
|---|---|---|---|
| **L1** (đỉnh sổ) | Best bid, best ask, khối lượng của chúng; giao dịch cuối | Màn hình yết giá, tín hiệu đơn giản, TCA | Thấp |
| **L2** (market by price) | Tổng khối lượng mỗi mức giá, sâu N mức | Phần lớn thuật toán, đặc trưng độ sâu, mô hình slippage | Trung bình |
| **L3** (market by order) | Từng lệnh riêng lẻ: thêm, sửa, huỷ, khớp, kèm order ID | Mô hình vị trí hàng đợi, bộ mô phỏng cấp độ sàn | Cao |

Bên cạnh dữ liệu sổ lệnh, bạn thường nhận thêm **feed giao dịch** (trade print: giá, khối lượng, phía chủ động, timestamp).

Feed được gửi dưới dạng **snapshot** cộng **cập nhật gia tăng** (delta) có **số thứ tự** (sequence number). Bạn áp delta theo thứ tự; nếu thiếu một số thứ tự, sổ của bạn đã sai và phải đồng bộ lại từ snapshot mới. Pipeline đó là bài 32. Một delta L2 tối giản trông như sau:

```text
seq=1048577  side=ask  price=60010.5  size=0.0   # level removed (filled or cancelled)
seq=1048578  side=ask  price=60011.0  size=1.2   # level size now 1.2
seq=1048579  side=bid  price=60010.5  size=0.3   # new best bid; best ask is now 60011.0
```

Dòng thứ ba đặt một bid ở 60.010,5 — đúng bằng giá ask tốt nhất cũ. Điều đó chỉ hợp lệ vì dòng đầu đã xoá mức ask đó. Áp sai thứ tự là sổ của bạn bị chéo: một cách nhanh để phát hiện bug thứ tự.

> **Tự thử:** viết hàm áp một danh sách delta L2 vào snapshot ở mục 4 và assert sau mỗi bước rằng best bid < best ask.

---

## 9. Bước giá (tick size)

**Bước giá** (tick size) là bước thay đổi giá nhỏ nhất được phép. Nó định hình toàn bộ sổ lệnh:

| Thị trường | Tick (tại thời điểm viết; kiểm tra với sàn) | Giá | Tick theo bps |
|---|---|---|---|
| Cổ phiếu Mỹ trên $1 | $0,01 | $5,00 | 20 bps |
| Cổ phiếu Mỹ trên $1 | $0,01 | $500,00 | 0,2 bps |
| Futures ES | 0,25 điểm chỉ số | 5.000 | 0,5 bps |
| BTC perp (ví dụ ở trên) | 0,5 USDT | 60.000 | 0,08 bps |

Ở Mỹ, Rule 612 của Regulation NMS từ lâu đặt bước yết giá tối thiểu $0,01 cho cổ phiếu giá từ $1 trở lên; năm 2024 SEC thông qua sửa đổi đưa vào tick $0,005 cho một số cổ phiếu giao dịch rất nhiều, dự kiến áp dụng từ tháng 11/2025 — hãy kiểm tra tình trạng hiện tại trước khi dựa vào nó. Sàn crypto tự đặt và tự đổi tick theo từng mã.

### Công cụ tick lớn và tick nhỏ

- **Tick lớn** (tick lớn so với giá, ví dụ cổ phiếu $5): spread thường đúng một tick, hàng đợi ở các mức tốt nhất rất dài, và **vị trí trong hàng đợi** quyết định ai ăn được spread. Giá chạy theo bước rời rạc và "dính".
- **Tick nhỏ** (tick rất nhỏ so với giá, ví dụ BTC ở 60.000 với tick 0,1): spread có thể rộng nhiều tick, hàng đợi ngắn, và lệnh cạnh tranh bằng **cải thiện giá** — nhích lên trước một tick rất rẻ.

Bẫy cho developer: mọi giá lệnh phải là bội số của tick (`round(price / tick) * tick`, làm bằng số nguyên tick); tick có thể khác nhau theo dải giá; và tick thay đổi, nên đọc từ security master (bài 21), đừng hard-code.

---

## 10. Phiên đấu giá

Nhiều sàn mở cửa và đóng cửa bằng **phiên khớp lệnh định kỳ** (call auction) thay vì khớp liên tục. Lệnh được gom trong một khoảng thời gian mà không khớp, rồi tất cả được khớp **ở một mức giá duy nhất** — mức giá khớp được **nhiều khối lượng nhất**. Phiên đóng cửa xác định giá đóng cửa chính thức dùng cho chỉ số, NAV quỹ và nhiều benchmark, nên ở nhiều thị trường cổ phiếu một phần lớn khối lượng trong ngày khớp tại đó. Ở Việt Nam, phiên ATO và ATC của HOSE chính là phiên khớp lệnh định kỳ mở cửa và đóng cửa.

Tìm giá khớp: với mỗi mức giá ứng viên, tính **cầu** (khối lượng mua sẵn sàng trả ít nhất mức đó) và **cung** (khối lượng bán sẵn sàng bán ở mức đó hoặc thấp hơn); khối lượng khớp là số nhỏ hơn trong hai số.

```python
buys = [(101.0, 300), (100.5, 200), (100.0, 400), (99.5, 500)]    # (limit, qty)
sells = [(99.0, 200), (99.5, 300), (100.0, 300), (100.5, 400)]

prices = sorted({p for p, _ in buys + sells})
best = None

print(" price  demand  supply  matched  imbalance")
for p in prices:
    demand = sum(q for lim, q in buys if lim >= p)
    supply = sum(q for lim, q in sells if lim <= p)
    matched = min(demand, supply)
    imbalance = demand - supply
    print(f"{p:6.1f} {demand:7} {supply:7} {matched:8} {imbalance:+10}")
    key = (matched, -abs(imbalance))

    if best is None or key > best[0]:
        best = (key, p)

print("clearing price:", best[1])
```

```text
 price  demand  supply  matched  imbalance
  99.0    1400     200      200      +1200
  99.5    1400     500      500       +900
 100.0     900     800      800       +100
 100.5     500    1200      500       -700
 101.0     300    1200      300       -900
clearing price: 100.0
```

Ở 100,0 có 800 cổ phiếu được khớp. Người mua đặt 101,0 chỉ phải trả 100,0 — mọi người nhận **cùng một giá**. Còn 100 cổ phiếu phía mua ở 100,0 chưa khớp (phần **mất cân bằng**, imbalance); sàn thật có quy tắc phá thế hoà (mất cân bằng nhỏ nhất, gần giá tham chiếu nhất) và công bố giá dự kiến cùng mức mất cân bằng trước phiên để người tham gia phản ứng.

Các cơ chế ngắt khi biến động mạnh — **circuit breaker** và dải **limit up/limit down** — cũng có thể dừng khớp liên tục rồi khởi động lại bằng một phiên đấu giá.

---

## 11. Đọc sổ lệnh: tín hiệu và cạm bẫy

### Các đặc trưng ngắn hạn hữu ích

- **Spread**: spread nới rộng báo hiệu bất định; nhiều chiến lược ngừng giao dịch khi vượt ngưỡng.
- **Mất cân bằng sổ lệnh** (order book imbalance): phía bid nhiều khối lượng hơn phía ask (ví dụ 0,75 ở đỉnh sổ trong snapshot) thường đi trước những bước tăng nhỏ trong khung thời gian rất ngắn. Đây là tín hiệu yếu, bị arbitrage nhanh, nhưng là đặc trưng tiêu chuẩn.
- **Độ lệch microprice**: khoảng cách giữa microprice và mid.
- **Dòng lệnh** (trade flow): ai đang chủ động — tỷ lệ khối lượng từ giao dịch do bên mua và bên bán khởi xướng.

### Cạm bẫy

- **Hiển thị ≠ có sẵn**: lệnh ẩn và iceberg thêm thanh khoản bạn không thấy; huỷ lệnh nhanh lấy mất thanh khoản bạn thấy.
- **Spoofing** — đặt lệnh với ý định huỷ để tạo ấn tượng giả về cung hoặc cầu — là bất hợp pháp ở Mỹ (được quy định rõ trong Đạo luật Dodd-Frank năm 2010) và ở nhiều nơi khác. Thuật toán của bạn không bao giờ được hành xử như vậy, và kiểm tra rủi ro nên cảnh báo khi tỷ lệ huỷ/khớp cao.
- **Phân mảnh**: cổ phiếu Mỹ giao dịch trên nhiều sàn cùng lúc; giá tốt nhất trên tất cả là **NBBO**. Sổ của một sàn chỉ là một phần bức tranh. Crypto phân mảnh giữa các sàn mà không có feed hợp nhất.
- **Timestamp**: timestamp của sàn và timestamp lúc bạn nhận có thể lệch vài mili giây; sắp đúng thứ tự sự kiện là tối quan trọng (bài 32).
- **Sổ cũ hoặc bị chéo**: một sổ lâu chưa cập nhật, hoặc bị chéo, là vấn đề dữ liệu — hãy ngừng giao dịch dựa trên nó.

> **Góc phỏng vấn:** "Backtest của bạn cho lệnh limit khớp mỗi khi giá chạm mức giới hạn. Vì sao như vậy là lạc quan, và sửa thế nào?" Vì vị trí hàng đợi và lựa chọn bất lợi: giá chạm mức của bạn không có nghĩa lệnh của bạn đã khớp, và những lần khớp bạn có thường dồn vào ngay trước khi giá đi ngược bạn. Sửa: chỉ khớp khi giá giao dịch xuyên qua, hoặc mô phỏng hàng đợi từ dữ liệu L3, và so tỷ lệ khớp của backtest với tỷ lệ khớp thật.

---

## 12. Bài tập thực hành

### Bài 1 — Đọc đỉnh sổ

Một cổ phiếu có bid 49,98 × 1.200 và ask 50,00 × 300. Tính spread (theo cent và bps), mid và microprice.

**Đáp án:** Spread `0,02` = 2 cent; mid `49,99`; spread theo bps `0,02 / 49,99 × 10.000 ≈ 4,0 bps`. Microprice `(50,00 × 1.200 + 49,98 × 300) / 1.500 = (60.000 + 14.994) / 1.500 = 49,996`, sát ask vì phía ask mỏng.

### Bài 2 — Ăn sâu vào sổ

Dùng snapshot BTC ở mục 4, một **lệnh bán market** 5 BTC nhận giá trung bình bao nhiêu và dùng bao nhiêu mức giá?

**Đáp án:** `2,4 × 60.010,0 + 1,1 × 60.009,5 + 1,5 × 60.008,0 = 144.024,0 + 66.010,45 + 90.012,0 = 300.046,45`; chia 5 = **60.009,29**, qua 3 mức. So với mid 60.010,25 là tệ hơn 0,96 USDT mỗi BTC, khoảng 0,16 bps.

### Bài 3 — Chọn loại lệnh

Với mỗi trường hợp, chọn loại lệnh: (a) market maker đặt quote không bao giờ được trả phí taker; (b) chân thứ hai của một giao dịch arbitrage, không chấp nhận khớp một phần; (c) lấy hết thanh khoản đang có ở best ask mà không để lại lệnh chờ.

**Đáp án:** (a) **Post-only**. (b) **FOK**. (c) **IOC** (dạng marketable limit ở best ask).

### Bài 4 — Thứ tự ưu tiên

Các lệnh bid đang chờ ở 20,10: lệnh P (500 cổ phiếu, 09:30:01), Q (300, 09:30:03). Ở 20,11: R (200, 09:30:05). Một lệnh bán market 600 đến. Lệnh nào khớp, bao nhiêu?

**Đáp án:** Giá trước: **R khớp 200 @ 20,11**. Rồi đến thời gian ở 20,10: **P khớp 400 @ 20,10**. Q không khớp gì; P còn 100 nằm chờ.

### Bài 5 — Giá khớp phiên đấu giá

Mua: 200 @ 10,2, 300 @ 10,1, 400 @ 10,0. Bán: 300 @ 9,9, 300 @ 10,0, 300 @ 10,1. Tìm giá tối đa hoá khối lượng khớp.

**Đáp án:** Ở 10,0: cầu 900, cung 600 → 600. Ở 10,1: cầu 500, cung 900 → 500. Ở 9,9: cầu 900, cung 300 → 300. Ở 10,2: cầu 200 → 200. **Giá khớp 10,0**, khớp 600 cổ phiếu.

### Bài 6 — Tick size theo bps

Spread một tick bằng bao nhiêu bps với cổ phiếu $2,50 tick $0,01, và với ES ở 5.000 tick 0,25? Công cụ nào là "tick lớn"?

**Đáp án:** `0,01 / 2,50 = 40 bps`; `0,25 / 5.000 = 0,5 bps`. Cổ phiếu $2,50 là tick lớn: spread bị ghim ở một tick và vị trí hàng đợi quan trọng nhất.

### Bài 7 — Tìm bug

Một bộ dựng sổ dùng `float` làm khoá cho mức giá và áp cập nhật `price = 0.1 + 0.2` vào mức đang lưu là `0.3`. Sổ cuối cùng có hai mức trông như 0,3. Vì sao, và sửa thế nào?

**Đáp án:** Trong số thực dấu phẩy động `0.1 + 0.2 == 0.30000000000000004`, là một khoá dict khác với `0.3`. Lưu giá dạng số nguyên tick (`round(price / tick)`), chỉ đổi ra số thực khi hiển thị.

### Bài 8 — Câu hỏi thiết kế

Bạn phải viết fill model cho backtester giao dịch bằng lệnh limit bị động trên BTC perp, chỉ có dữ liệu L2. Mô tả một quy tắc thận trọng và cách bạn kiểm chứng nó.

**Đáp án:** Chỉ cho lệnh mua đang chờ khớp khi feed giao dịch cho thấy có giao dịch **thấp hơn** giá của bạn (trade-through), hoặc ở đúng giá của bạn với khối lượng cộng dồn tại mức đó vượt khối lượng đứng trước bạn lúc bạn vào hàng (ước lượng từ khối lượng L2 lúc vào). Không bao giờ khớp chỉ vì giá chạm. Kiểm chứng bằng cách chạy mô hình trên giai đoạn paper trading và so tỷ lệ khớp mô phỏng với thực tế, cùng biến động giá sau khi khớp (adverse selection).

---

## 13. Tóm tắt

- **Matching engine** của sàn giữ một **sổ lệnh giới hạn** và khớp lệnh theo quy tắc công bố; **maker** đặt lệnh chờ, **taker** khớp vào chúng.
- **Loại lệnh**: limit, market, IOC, FOK, post-only, stop, cộng hiệu lực lệnh; ưu tiên marketable limit hơn lệnh market trần.
- **Bid**, **ask**, **spread** (giá của sự tức thời), **mid** (mốc tham chiếu) và **microprice** (giá hợp lý theo khối lượng) lấy từ đỉnh sổ.
- Lệnh lớn **ăn sâu vào sổ**; giá trung bình tệ dần theo khối lượng — gốc rễ của slippage và market impact.
- **Ưu tiên giá-thời gian**: giá tốt hơn trước, rồi lệnh đến sớm hơn; **vị trí hàng đợi** và **lựa chọn bất lợi** quyết định việc khớp lệnh bị động.
- Dữ liệu **L1** (đỉnh sổ), **L2** (theo mức giá), **L3** (theo từng lệnh); feed gồm snapshot + delta có số thứ tự.
- **Tick size** định hình spread và hàng đợi; lưu giá dạng số nguyên tick.
- **Phiên đấu giá** khớp mọi lệnh ở một giá tối đa hoá khối lượng; phiên đóng cửa xác định giá đóng cửa chính thức.

### Thuật ngữ chính

| Thuật ngữ | Nghĩa dễ hiểu |
|---|---|
| Matching engine | Chương trình của sàn ghép lệnh mua và lệnh bán |
| Sổ lệnh giới hạn | Mọi lệnh limit đang chờ, theo phía và theo giá |
| Maker / taker | Đặt lệnh chờ / khớp vào lệnh đang chờ |
| Bid / ask | Giá tốt nhất để bán vào / mua vào ngay lúc này |
| Spread | Ask trừ bid; chi phí của việc giao dịch ngay |
| Giá mid | Trung bình của best bid và best ask |
| Microprice | Mid được kéo về phía mỏng hơn theo khối lượng đỉnh sổ |
| Độ sâu (depth) | Khối lượng có sẵn ở và gần các mức giá tốt nhất |
| Ưu tiên giá-thời gian | Giá tốt hơn trước, rồi lệnh sớm hơn trước |
| Vị trí hàng đợi | Lượng khối lượng đứng trước lệnh của bạn ở cùng mức giá |
| IOC / FOK | Khớp ngay rồi huỷ phần còn lại / khớp hết ngay hoặc không khớp |
| Post-only | Lệnh buộc phải nằm chờ như maker |
| L1 / L2 / L3 | Đỉnh sổ / độ sâu theo mức / dữ liệu từng lệnh |
| Tick size | Bước giá nhỏ nhất được phép |
| Phiên khớp lệnh định kỳ | Gom lệnh rồi khớp tất cả ở một giá |

### Đọc thêm

- Larry Harris, *Trading and Exchanges: Market Microstructure for Practitioners* — nhập môn chuẩn mực.
- Álvaro Cartea, Sebastian Jaimungal và José Penalva, *Algorithmic and High-Frequency Trading* — vi cấu trúc kèm mô hình và dữ liệu.
- Rulebook và đặc tả dữ liệu thị trường của bất kỳ sàn nào bạn giao dịch (quy tắc khớp, loại lệnh, bảng tick).

**Tiếp theo:** bài 25 biến các cơ chế này thành tiền: slippage, phí, market impact và các thuật toán thực thi.
