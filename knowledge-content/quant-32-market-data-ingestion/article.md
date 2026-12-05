# Thu thập dữ liệu thị trường (Market Data Ingestion)

## 1. Vì sao chủ đề này quan trọng với quant developer

Mọi chiến lược, mọi backtest và mọi con số rủi ro đều bắt đầu từ dữ liệu thị trường, và dữ liệu sai hiếm khi làm chương trình sập. Một bản cập nhật order book bị lỡ để lại một mức giá không còn tồn tại; một đồng hồ chậm 3 ms khiến lệnh khớp trông nhanh hơn thực tế. Mỗi lỗi lặng lẽ đầu độc mọi thứ xây trên nó.

Thu thập dữ liệu (ingestion) phần lớn là việc của quant developer: kết nối tới các feed, giữ order book đồng bộ, gắn thời gian, chuẩn hoá định dạng và lưu tất cả mà không mất một message nào. Mọi ví dụ trong bài chạy offline trên một feed mô phỏng.

> **Không phải lời khuyên đầu tư.** Đây là bài kỹ thuật dữ liệu trên dữ liệu mô phỏng. Không có gì ở đây bảo bạn nên giao dịch gì.

## 2. Các loại dữ liệu: từ bar đến từng lệnh

Dữ liệu thị trường có nhiều mức chi tiết rất khác nhau:

| Loại | Một bản ghi là… | Dùng điển hình |
|---|---|---|
| **Bar OHLCV** | giá mở, cao, thấp, đóng, khối lượng mỗi khoảng | research theo ngày/phút, biểu đồ |
| **Trades** (time & sales) | một lần khớp: thời gian, giá, khối lượng, phía chủ động | khối lượng, VWAP, tín hiệu dòng lệnh |
| **Quotes / L1 / top of book** | giá bid và ask tốt nhất kèm khối lượng | spread, giá giữa, mô phỏng khớp lệnh |
| **L2 / market by price (MBP)** | tổng khối lượng ở mỗi mức giá | độ sâu, mất cân bằng sổ lệnh, market impact |
| **L3 / market by order (MBO)** | mọi lệnh được thêm, sửa, huỷ, khớp | vị trí trong hàng đợi, nghiên cứu vi cấu trúc |

Dữ liệu **tick-by-tick** là mọi sự kiện đúng như khi nó xảy ra, không gộp thành bar. Bar là bản tóm tắt mất thông tin: bạn luôn dựng được bar từ tick (mục 8), nhưng không bao giờ làm ngược lại. Vì vậy các công ty nghiêm túc lưu dữ liệu chi tiết nhất mà họ đủ tiền lưu, rồi suy ra mọi thứ khác. Sàn chứng khoán phát feed kiểu L3 (ví dụ Nasdaq TotalView-ITCH); nhiều sàn crypto phát độ sâu L2 cùng một luồng trade riêng.

## 3. Order book: snapshot và cập nhật tăng dần

Sàn có thể gửi sổ lệnh cho bạn theo hai cách:

- **Snapshot**: toàn bộ sổ lệnh (hoặc N mức trên cùng) tại một thời điểm. Dễ dùng nhưng nặng, nên được gửi thưa hoặc theo yêu cầu.
- **Cập nhật tăng dần (delta)**: chỉ phần thay đổi — "bid 100.0 giờ là 2.5", "ask 100.3 giờ là 0" (xoá mức giá). Nhỏ và nhanh, nhưng chỉ có nghĩa nếu bạn áp dụng *mọi* delta, đúng thứ tự, lên một sổ lệnh khởi đầu đúng.

Nên sổ lệnh live luôn là *snapshot + mọi delta kể từ đó*. Phần lớn feed delta gửi **khối lượng tuyệt đối** mới ở một mức giá, không phải thay đổi kiểu "+0.3". Điều này quan trọng: áp dụng cùng một cập nhật tuyệt đối hai lần thì vô hại, còn áp dụng một thay đổi tương đối hai lần làm hỏng sổ lệnh. Khối lượng 0 nghĩa là "xoá mức giá này". Bạn phải luôn biết delta của mình bắt đầu từ snapshot *nào* — đó là việc của sequence number.

## 4. Sequence number, khoảng trống và đồng bộ lại

Mỗi message từ một feed có đánh số mang một **sequence number** (hay update ID) tăng dần. Nó biến câu hỏi "mình có lỡ gì không?" từ phỏng đoán thành phép kiểm tra: nếu message cuối bạn áp dụng là 1020 và message tiếp theo bắt đầu từ 1022, cập nhật 1021 đã mất và sổ lệnh của bạn sai từ giờ trở đi.

Luồng diff-depth spot của Binance là một ví dụ được mô tả kỹ (theo tài liệu spot API, kiểm tra tháng 12/2026). Mỗi sự kiện mang `U` (update ID đầu tiên trong sự kiện) và `u` (update ID cuối cùng). Quy trình được tài liệu mô tả để dựng sổ lệnh cục bộ đại khái như sau:

1. Mở luồng `<symbol>@depth` và **đệm (buffer)** các sự kiện; ghi lại `U` của sự kiện đầu tiên.
2. Lấy snapshot qua REST (`/api/v3/depth?limit=5000`). Nếu `lastUpdateId` của nó nhỏ hơn `U` đầu tiên đó, lấy lại.
3. Bỏ các sự kiện đã đệm có `u` ≤ `lastUpdateId` — snapshot đã chứa chúng.
4. Áp dụng phần còn lại theo thứ tự. Bỏ qua sự kiện có `u` nhỏ hơn update ID của sổ lệnh. Nếu `U` của một sự kiện lớn hơn update ID của sổ lệnh + 1, **bạn đã lỡ dữ liệu: vứt sổ lệnh đi và làm lại từ bước 2**.
5. Sau mỗi sự kiện, đặt update ID của sổ lệnh bằng `u` của nó. Khối lượng 0 xoá mức giá.

Các feed của sàn qua UDP multicast, như MDP 3.0 của CME, hoạt động giống vậy: gói tin có đánh số, gửi trên hai đường giống hệt nhau (A và B) để gói mất trên đường này lấy được từ đường kia, cùng một kênh snapshot để khôi phục. Quy tắc luôn là: **phát hiện khoảng trống, không bao giờ lấp liếm, dựng lại từ một trạng thái chắc chắn đúng.**

## 5. Dựng sổ lệnh cục bộ bằng code

Script dưới đây mô phỏng một sàn phát sự kiện diff kiểu Binance, rồi dựng sổ lệnh cục bộ từ snapshot. Nó cố ý xoá một sự kiện để minh hoạ phát hiện khoảng trống và đồng bộ lại. Giá ở đây là float cho ngắn gọn; mục 7 giải thích vì sao code production dùng số tick nguyên.

```python
import numpy as np

rng = np.random.default_rng(42)

# a fake venue: a true book that emits diff events with U/u ids
class FakeVenue:
    def __init__(self):
        self.bids = {100.0 - 0.1 * i: 1.0 for i in range(1, 6)}
        self.asks = {100.0 + 0.1 * i: 1.0 for i in range(1, 6)}
        self.update_id = 1000

    def step(self):
        n = int(rng.integers(1, 4))
        U = self.update_id + 1
        b, a = [], []
        for _ in range(n):
            side, out = (self.bids, b) if rng.random() < 0.5 else (self.asks, a)
            px = round(float(rng.choice(list(side))), 1)
            qty = 0.0 if rng.random() < 0.2 else round(float(rng.uniform(0.1, 3)), 2)
            if qty == 0.0 and len(side) > 2:
                del side[px]
            else:
                side[px] = qty or 0.5
            out.append((px, side.get(px, 0.0)))
            self.update_id += 1
        return {"U": U, "u": self.update_id, "b": b, "a": a}

    def snapshot(self):
        return {"lastUpdateId": self.update_id,
                "bids": dict(self.bids), "asks": dict(self.asks)}

# the client: a local book from snapshot + diffs
class GapError(Exception):
    pass

class LocalBook:
    def __init__(self, snap):
        self.bids, self.asks = dict(snap["bids"]), dict(snap["asks"])
        self.last_id = snap["lastUpdateId"]

    def apply(self, ev):
        if ev["u"] <= self.last_id:
            return "stale"                       # already in the snapshot
        if ev["U"] > self.last_id + 1:
            raise GapError(f"expected {self.last_id + 1}, got U={ev['U']}")
        for side, levels in ((self.bids, ev["b"]), (self.asks, ev["a"])):
            for px, qty in levels:
                if qty == 0.0:
                    side.pop(px, None)          # qty 0 removes the level
                else:
                    side[px] = qty
        self.last_id = ev["u"]
        return "applied"

venue = FakeVenue()
buffer = [venue.step() for _ in range(3)]   # events arrive before the snapshot
snap = venue.snapshot()
buffer += [venue.step() for _ in range(5)]

book = LocalBook(snap)
print("snapshot id:", snap["lastUpdateId"])
print("buffered:", [r for r in (book.apply(e) for e in buffer)])

events = [venue.step() for _ in range(6)]
del events[2]                                # simulate a lost message
resyncs = 0
for ev in events:
    try:
        book.apply(ev)
    except GapError as e:
        print("gap detected:", e)
        book, resyncs = LocalBook(venue.snapshot()), resyncs + 1
print("resyncs:", resyncs)
print("book matches venue:", book.bids == venue.bids and book.asks == venue.asks)
```

```text
snapshot id: 1004
buffered: ['stale', 'stale', 'stale', 'applied', 'applied', 'applied', 'applied', 'applied']
gap detected: expected 1021, got U=1022
resyncs: 1
book matches venue: True
```

Các sự kiện gửi *trước* snapshot bị bỏ qua vì đã cũ (stale); sổ lệnh áp dụng năm sự kiện, phát hiện lỗ hổng ở 1021, đồng bộ lại và sau đó khớp với sàn. Trong client thật, "đồng bộ lại" nghĩa là lặp lại toàn bộ quy trình đệm-và-snapshot.

> **Tự thử:** comment dòng `raise GapError(...)` để khoảng trống bị bỏ qua trong im lặng, rồi chạy lại. Dòng cuối thường sẽ in `False`. Sổ lệnh giờ đã sai, và bản thân luồng dữ liệu sẽ không bao giờ báo cho bạn biết.

## 6. Timestamp: thời gian sàn và thời gian nhận

Một bản ghi tốt mang ít nhất hai mốc thời gian:

- **Thời gian sàn (sự kiện)**: lúc matching engine của sàn thực hiện nó. Binance spot gửi mili giây theo mặc định, hoặc micro giây nếu bạn yêu cầu `timeUnit=MICROSECOND`.
- **Thời gian nhận**: lúc tiến trình *của bạn* nhận được nó, gắn bằng đồng hồ của bạn càng sớm càng tốt.

Hiệu của chúng là độ trễ feed cộng **sai số đồng hồ của bạn**, và chỉ một đồng hồ tốt mới tách được hai thứ này. Mô phỏng cho mỗi message một độ trễ mạng (trung vị khoảng 2 ms) và đo độ trễ với đồng hồ đúng và đồng hồ chậm 3 ms:

```python
import numpy as np
import pandas as pd

rng = np.random.default_rng(42)
n = 10_000
exch_us = np.cumsum(rng.exponential(5_000, n)).astype(np.int64)   # exchange time, µs
net_us = rng.lognormal(mean=np.log(2_000), sigma=0.5, size=n)     # true one-way delay

def receive_times(offset_us):
    """Local clock = true time + offset (a wrong clock)."""
    return (exch_us + net_us + offset_us).astype(np.int64)

for name, offset in [("synced", 0), ("clock 3 ms slow", -3_000)]:
    lat_ms = (receive_times(offset) - exch_us) / 1_000
    s = pd.Series(lat_ms)
    print(f"{name:16s} p50={s.median():6.2f} ms  p99={s.quantile(.99):6.2f} ms  "
          f"negative={(s < 0).mean():.1%}")
```

```text
synced           p50=  2.01 ms  p99=  6.41 ms  negative=0.0%
clock 3 ms slow  p50= -0.99 ms  p99=  3.41 ms  negative=78.2%
```

Với đồng hồ chậm, 78% message có vẻ đến *trước* khi được gửi — dấu hiệu dễ thấy. Đồng hồ *nhanh* 3 ms còn tệ hơn: mọi thứ chỉ trông chậm hơn, và không có gì trông vô lý.

Vì thế đồng bộ đồng hồ là một phần của pipeline dữ liệu:

- **NTP** qua internet thường cho độ chính xác cỡ mili giây.
- **PTP** (Precision Time Protocol, IEEE 1588) với timestamp phần cứng đạt micro giây hoặc tốt hơn.
- **Quy định:** ở EU, MiFID II RTS 25 yêu cầu các công ty giao dịch tần suất cao giữ đồng hồ nghiệp vụ lệch không quá 100 µs so với UTC, với timestamp có độ chi tiết 1 µs.
- **AWS:** Amazon Time Sync Service có trên mọi instance EC2 tại `169.254.169.123`. AWS cho biết các instance được hỗ trợ đạt độ chính xác cỡ micro giây, kèm lựa chọn đồng hồ phần cứng PTP (tình trạng tháng 12/2026; xem tài liệu EC2 để biết loại instance nào đủ điều kiện).

> **Hiểu lầm phổ biến:** "Có timestamp của sàn là đủ, đồng hồ của mình không quan trọng." Bạn vẫn cần thời gian nhận để đo độ trễ, để phát lại dữ liệu theo đúng thứ tự chiến lược *thực sự* nhìn thấy, và để biết khi nào feed bị trễ. Backtest chỉ dùng thời gian sàn mặc định rằng bạn thấy mọi cập nhật ngay khoảnh khắc nó xảy ra.

## 7. Chuẩn hoá dữ liệu giữa các sàn

Các sàn gọi cùng một thứ theo cách khác nhau. Binance gọi Bitcoin so với Tether là `BTCUSDT`, Coinbase niêm yết `BTC-USD`, còn hợp đồng perpetual Bitcoin của BitMEX là `XBTUSD`. Đây là ba *sản phẩm khác nhau*: USDT không phải USD, và perpetual không phải spot. Chuẩn hoá (normalisation) ánh xạ message của từng sàn vào **một schema nội bộ duy nhất**, dùng bảng dữ liệu tham chiếu (reference data) do bạn kiểm soát. Nó không được gộp những thứ chỉ trông giống nhau.

```python
from dataclasses import dataclass
from datetime import datetime
from decimal import Decimal

@dataclass(frozen=True)
class Trade:
    venue: str
    instrument: str      # our own canonical id
    ts_exch_ns: int      # exchange time, ns since epoch (UTC)
    ts_recv_ns: int      # our receive time
    price_ticks: int     # price as an integer number of ticks
    qty: Decimal
    taker_side: str      # "buy" or "sell": who crossed the spread
    trade_id: str

# reference data: venue symbol -> (canonical id, tick size)
REF = {
    ("binance", "BTCUSDT"): ("BTC/USDT:spot", Decimal("0.01")),
    ("coinbase", "BTC-USD"): ("BTC/USD:spot", Decimal("0.01")),
}

def to_ticks(px: str, tick: Decimal) -> int:
    q = Decimal(px) / tick
    if q != q.to_integral_value():
        raise ValueError(f"{px} is not on the {tick} grid")
    return int(q)

def from_binance(m, recv_ns):
    inst, tick = REF[("binance", m["s"])]
    return Trade("binance", inst, m["T"] * 1_000_000, recv_ns,
                 to_ticks(m["p"], tick), Decimal(m["q"]),
                 "sell" if m["m"] else "buy",   # m = buyer is maker
                 str(m["t"]))

def from_coinbase(m, recv_ns):
    inst, tick = REF[("coinbase", m["product_id"])]
    ts = datetime.fromisoformat(m["time"].replace("Z", "+00:00"))
    ts_ns = int(ts.timestamp()) * 1_000_000_000 + ts.microsecond * 1_000
    return Trade("coinbase", inst, ts_ns, recv_ns,
                 to_ticks(m["price"], tick), Decimal(m["size"]),
                 "buy" if m["side"] == "sell" else "sell",  # side = maker side
                 str(m["trade_id"]))

b = {"e": "trade", "s": "BTCUSDT", "t": 12345, "p": "97000.10",
     "q": "0.00500", "T": 1764932400123, "m": True}
c = {"type": "match", "product_id": "BTC-USD", "trade_id": 678,
     "price": "97010.25", "size": "0.01", "side": "sell",
     "time": "2025-12-05T11:00:00.123456Z"}
for t in (from_binance(b, 0), from_coinbase(c, 0)):
    print(t.instrument, t.ts_exch_ns, t.price_ticks, t.qty, t.taker_side)
print(0.1 + 0.2 == 0.3, Decimal("0.1") + Decimal("0.2") == Decimal("0.3"))
```

```text
BTC/USDT:spot 1764932400123000000 9700010 0.00500 sell
BTC/USD:spot 1764932400123456000 9701025 0.01 buy
False True
```

Các quyết định đáng học theo:

- **ID sản phẩm chuẩn** lấy từ dữ liệu tham chiếu của bạn (đồng cơ sở, đồng định giá, loại sản phẩm), không lấy từ symbol của sàn.
- **Giá dưới dạng số tick nguyên** hoặc `Decimal`, không bao giờ dùng float nhị phân: `0.1 + 0.2 == 0.3` là `False` với số thực dấu phẩy động. Kiểm tra giá nằm trên lưới tick còn bắt được lỗi parse.
- **Một đơn vị thời gian**: nano giây kể từ epoch theo UTC, dạng số nguyên. Binance gửi mili giây; Coinbase gửi chuỗi ISO có micro giây.
- **Một quy ước phía lệnh.** Cờ `m` của Binance cho biết người mua có phải maker không. `side` trong message match của Coinbase là phía của *maker*, theo tài liệu của họ. Hãy lưu rõ **phía taker (chủ động)** và test từng ánh xạ, vì một dấu bị lật sẽ âm thầm đảo ngược mọi tín hiệu dòng lệnh.
- **Giữ message gốc** (hoặc ít nhất ID của sàn và sequence number), để parse lại sau khi sửa lỗi.

## 8. Từ trade đến bar OHLCV

Khi trade đã sạch, bar chỉ cách một lệnh `resample`. Demo tạo mười phút trade với một phút hoàn toàn không có giao dịch:

```python
import numpy as np
import pandas as pd

rng = np.random.default_rng(42)
n = 2_000
ts = pd.Timestamp("2025-12-05", tz="UTC") + pd.to_timedelta(
    np.sort(rng.uniform(0, 600, n)), unit="s")          # 10 minutes of trades
ts = ts[(ts.minute != 4)]                                 # a quiet minute: no trades
px = 97_000 + np.cumsum(rng.normal(0, 2, len(ts)))
qty = rng.exponential(0.05, len(ts))
trades = pd.DataFrame({"price": px, "qty": qty}, index=ts)

bars = trades["price"].resample("1min").ohlc()
bars["volume"] = trades["qty"].resample("1min").sum()
bars["vwap"] = (trades["price"] * trades["qty"]).resample("1min").sum() / bars["volume"]
bars["trades"] = trades["price"].resample("1min").count()
print(bars.round(2).iloc[2:6].to_string())

# an empty bar should carry the last close forward, with zero volume
bars["close"] = bars["close"].ffill()
for c in ("open", "high", "low"):
    bars[c] = bars[c].fillna(bars["close"])
print(bars.loc["2025-12-05 00:04"].round(2).to_dict())
```

```text
                               open      high       low     close  volume      vwap  trades
2025-12-05 00:02:00+00:00  97022.61  97032.87  96983.98  97015.77    8.89  97008.48     192
2025-12-05 00:03:00+00:00  97015.01  97051.81  97010.81  97026.46    8.83  97037.01     189
2025-12-05 00:04:00+00:00       NaN       NaN       NaN       NaN    0.00       NaN       0
2025-12-05 00:05:00+00:00  97028.50  97060.77  97025.04  97043.34    8.52  97044.60     187
{'open': 97026.46, 'high': 97026.46, 'low': 97026.46, 'close': 97026.46, 'volume': 0.0, 'vwap': nan, 'trades': 0.0}
```

Ba chi tiết quan trọng. **Nhãn:** pandas gắn nhãn bar theo thời điểm *bắt đầu* (00:04 bao phủ 00:04:00–00:04:59.999); một số nhà cung cấp gắn theo thời điểm kết thúc, và trộn hai kiểu là lỗi nhìn trước tương lai (look-ahead) một bar. **Bar rỗng:** mang giá đóng cửa trước đó sang với khối lượng bằng 0, và giữ cột đếm `trades` để code phân biệt "đi ngang" với "rỗng". **VWAP** cần khối lượng — thêm một lý do để giữ dữ liệu trade.

## 9. Mua hay tự thu? Nhà cung cấp dữ liệu lịch sử và collector của riêng bạn

Để research, bạn thường cần **dữ liệu lịch sử**, và bạn không thể ghi lại quá khứ. Các lựa chọn:

- **Nhà cung cấp** như Databento, LSEG Tick History hoặc, với crypto, Tardis.dev và Kaiko bán dữ liệu trade, quote và độ sâu lịch sử đã chuẩn hoá. Bạn có ngay nhiều năm dữ liệu; bạn trả tiền, chấp nhận schema và giấy phép của họ, và tin vào cách họ thu thập.
- **Tải từ sàn.** Một số sàn công bố file tải hàng loạt miễn phí (Binance có kho trade và kline tại `data.binance.vision`), thường không có độ sâu sổ lệnh đầy đủ.
- **Tự thu thập.** Miễn phí ngoài chi phí hạ tầng, với đúng các trường và timestamp mà *bạn* nhìn thấy (gồm cả thời gian nhận của bạn). Nhưng lịch sử chỉ bắt đầu từ ngày bạn bật nó, và mọi sự cố đều để lại lỗ hổng vĩnh viễn.

Phần lớn đội mua dữ liệu lịch sử cho research và tự chạy collector cho giao dịch live và để đối chiếu dữ liệu của nhà cung cấp. Hãy đọc điều khoản giấy phép: nhiều feed cấm phân phối lại, và dữ liệu cổ phiếu, hợp đồng tương lai thường tính phí theo người dùng.

## 10. Collector WebSocket với asyncio

Collector không bao giờ được mất message trong im lặng. Cấu trúc thường gặp là hai task nối với nhau bằng một hàng đợi (queue):

- một **reader** giữ kết nối sống, gắn thời gian nhận và đưa message vào queue, kết nối lại với backoff khi kết nối rớt;
- một **writer** lấy message khỏi queue và ghi theo **lô (batch)**, theo số dòng hoặc theo tuổi, ra file Parquet (hoặc lên S3).

Demo thay socket thật bằng `FakeFeed`, thất bại 30% lần bắt tay và thỉnh thoảng rớt kết nối:

```python
import asyncio, random, tempfile, time
from pathlib import Path
import pyarrow as pa
import pyarrow.parquet as pq

random.seed(42)

class Disconnected(Exception):
    pass

class FakeFeed:
    """Stands in for a WebSocket: yields messages, sometimes drops."""
    def __init__(self):
        self.seq = 0

    async def connect(self):
        if random.random() < 0.3:
            raise ConnectionError("handshake failed")
        return self

    async def recv(self):
        await asyncio.sleep(0.0005)
        if random.random() < 0.002:
            raise Disconnected("socket closed")
        self.seq += 1
        return {"seq": self.seq, "price": 97_000 + random.gauss(0, 5),
                "qty": random.expovariate(20), "ts_exch_ns": time.time_ns()}

def backoff(attempt, base=0.01, cap=0.5):
    return random.uniform(0, min(cap, base * 2 ** attempt))   # "full jitter"

async def reader(feed, queue, stats, stop):
    attempt = 0
    while not stop.is_set():
        try:
            ws = await feed.connect()
            attempt = 0
            stats["connects"] += 1
            while not stop.is_set():
                msg = await ws.recv()
                msg["ts_recv_ns"] = time.time_ns()      # stamp on arrival
                await queue.put(msg)
        except (ConnectionError, Disconnected):
            stats["drops"] += 1
            await asyncio.sleep(backoff(attempt))
            attempt += 1

async def writer(queue, out_dir, stats, max_rows=500, max_wait=0.2):
    batch, last_flush = [], time.monotonic()
    while True:
        try:
            batch.append(await asyncio.wait_for(queue.get(), timeout=0.05))
        except asyncio.TimeoutError:
            pass
        full = len(batch) >= max_rows
        old = batch and time.monotonic() - last_flush > max_wait
        if full or old:
            path = out_dir / f"part-{stats['files']:05d}.parquet"
            pq.write_table(pa.Table.from_pylist(batch), path)  # S3 upload would go here
            stats["files"] += 1
            stats["rows"] += len(batch)
            batch, last_flush = [], time.monotonic()

async def main(seconds=3.0):
    out_dir = Path(tempfile.mkdtemp())
    stats = dict(connects=0, drops=0, files=0, rows=0)
    queue, stop = asyncio.Queue(maxsize=10_000), asyncio.Event()
    tasks = [asyncio.create_task(reader(FakeFeed(), queue, stats, stop)),
             asyncio.create_task(writer(queue, out_dir, stats))]
    await asyncio.sleep(seconds)
    stop.set()
    await asyncio.sleep(0.5)                 # let the writer drain
    for t in tasks:
        t.cancel()
    table = pq.read_table(out_dir)
    seqs = table.column("seq").to_pylist()
    print(stats)
    print("rows on disk:", table.num_rows, "| seq strictly increasing:",
          all(b > a for a, b in zip(seqs, seqs[1:])))

asyncio.run(main())
```

Một lần chạy in ra:

```text
{'connects': 8, 'drops': 14, 'files': 13, 'rows': 3567}
rows on disk: 3567 | seq strictly increasing: True
```

Các con số thay đổi giữa các lần chạy (demo dùng đồng hồ thật). Các điểm thiết kế:

- **Backoff luỹ thừa có jitter.** Chờ một khoảng ngẫu nhiên tối đa `base·2^attempt` (có giới hạn trên) giúp hàng trăm client không kết nối lại đồng loạt sau sự cố. Đặt lại bộ đếm sau khi kết nối thành công.
- **Gắn `ts_recv_ns` trong reader**, trước mọi độ trễ do xếp hàng.
- **Tách đọc khỏi ghi.** Ổ đĩa hay S3 bị nghẽn không được chặn socket, nếu không sàn sẽ ngắt kết nối consumer chậm. Queue có giới hạn (`maxsize`) biến một writer quá chậm thành vấn đề nhìn thấy được thay vì bộ nhớ tăng vô hạn.
- **Ghi theo kích thước hoặc tuổi**, để thị trường yên ắng vẫn được ghi xuống đĩa trong một độ trễ đã biết.
- **Sau khi kết nối lại, hãy giả định có khoảng trống.** Feed giả giữ sequence qua các lần kết nối lại; feed thật thì không. Ghi một dấu "mất kết nối từ … đến …" và, với sổ lệnh, chạy quy trình đồng bộ lại bằng snapshot ở mục 4.

Các sàn thật có thêm quy tắc riêng. Ví dụ, tài liệu WebSocket spot của Binance (kiểm tra tháng 12/2026) cho biết một kết nối chỉ có hiệu lực 24 giờ, server ping mỗi 20 giây và ngắt kết nối nếu không có pong trong vòng một phút, và client chỉ được gửi tối đa 5 message mỗi giây. Vì thế reader phải lường trước các lần ngắt kết nối định kỳ và không được dội message subscribe vào sàn.

> **Góc phỏng vấn:** "Thiết kế hệ thống ghi dữ liệu order book từ ba sàn." Hãy nói về một tiến trình cho mỗi sàn (hoặc mỗi nhóm symbol), kiểm tra sequence kèm đồng bộ lại bằng snapshot, gắn thời gian nhận trên đồng hồ đã đồng bộ, lưu cả bản gốc lẫn bản chuẩn hoá, ghi theo lô ra Parquet trên S3 phân vùng theo ngày và symbol, và giám sát khoảng trống, độ trễ và tốc độ message. Thêm một collector thứ hai ở availability zone khác.

## 11. Chạy collector trên AWS

Một cách triển khai đầu tiên hợp lý:

- **Tính toán:** một instance EC2 nhỏ hoặc service ECS/Fargate cho mỗi sàn, ở region gần server của sàn nhất, chạy dưới một supervisor (systemd hoặc ECS) tự khởi động lại khi crash.
- **Đồng hồ:** bật chrony với Amazon Time Sync Service, và cảnh báo khi đồng hồ lệch.
- **Lưu trữ:** chỉ upload file Parquet *đã đóng* lên S3, với key kiểu `venue=binance/type=depth/date=2026-12-05/symbol=BTCUSDT/part-00042.parquet`, để người đọc không bao giờ thấy file ghi dở (chủ đề 33).
- **Dự phòng:** hai collector ở hai availability zone khác nhau; gộp theo sequence number như bài tập 3.
- **Giám sát:** tốc độ message, số giây kể từ message cuối, số khoảng trống, số lần đồng bộ lại, độ sâu queue và p99 của `ts_recv − ts_exch` (chủ đề 38).

## 12. Bài tập thực hành

**1.** Update ID của sổ lệnh là 5000. Sự kiện tiếp theo có `U = 4998, u = 5003`. Áp dụng, bỏ qua hay đồng bộ lại?

**Đáp án:** Áp dụng. `u` (5003) lớn hơn 5000 nên nó chứa cập nhật mới, và `U` (4998) ≤ 5001 nghĩa là không thiếu gì. Nó chồng lên các cập nhật bạn đã có, điều này an toàn vì các mức giá mang khối lượng tuyệt đối. Sau đó ID của sổ lệnh là 5003.

**2.** Một đồng nghiệp tính độ trễ feed bằng `ts_recv − ts_exch` và báo trung vị −0.8 ms. Bạn kiểm tra gì đầu tiên?

**Đáp án:** Đồng hồ máy. Độ trễ âm là không thể, nên đồng hồ nhận đang chậm (hoặc đơn vị bị trộn, ví dụ ms với µs). Kiểm tra trạng thái chrony/PTP và độ lệch, và xác nhận cả hai timestamp dùng cùng đơn vị và cùng epoch.

**3.** Bạn nhận cùng một feed có đánh số trên hai đường A và B. Đường A lỡ số 3, đường B lỡ số 4. Gộp chúng để mỗi sequence number xuất hiện đúng một lần, đúng thứ tự.

```python
def arbitrate(feed_a, feed_b):
    """Merge two copies of one sequenced feed; keep each seq once, in order."""
    out, next_seq, pending = [], None, {}
    for msg in sorted(feed_a + feed_b, key=lambda m: m["t_recv"]):
        s = msg["seq"]
        if next_seq is None:
            next_seq = s
        if s < next_seq or s in pending:
            continue                          # duplicate from the slower line
        pending[s] = msg
        while next_seq in pending:
            out.append(pending.pop(next_seq))
            next_seq += 1
    return out, sorted(pending)               # leftovers = a real gap

a = [{"seq": s, "t_recv": s * 10} for s in (1, 2, 4, 5)]          # A lost 3
b = [{"seq": s, "t_recv": s * 10 + 3} for s in (1, 2, 3, 5)]      # B lost 4
merged, gap = arbitrate(a, b)
print([m["seq"] for m in merged], "unresolved:", gap)
```

```text
[1, 2, 3, 4, 5] unresolved: []
```

**Đáp án:** Lấy mỗi sequence number từ đường nào giao nó trước, bỏ các bản trùng đến sau, và chỉ phát message theo đúng thứ tự sequence. Ở đây mọi khoảng trống đều được đường kia lấp. Thứ gì còn trong `pending` ở cuối là khoảng trống thật, cần snapshot hoặc replay.

**4.** Vì sao đoạn code xử lý mức giá này là một lỗi chờ xảy ra?

```python
px = 0.0
for _ in range(10):
    px += 0.1                 # ten tick moves of 0.1
print(px, px == 1.0, round(px / 0.1))
```

```text
0.9999999999999999 False 10
```

**Đáp án:** Float nhị phân không biểu diễn chính xác 0.1, nên mười bước 0.1 cho ra `0.9999999999999999`. Dùng làm key dictionary cho mức giá, nó tạo ra một mức giá "mới" cạnh 1.0. Hãy lưu giá dưới dạng số tick nguyên (`round(px / tick)` ngay ở biên) hoặc `Decimal` parse từ chuỗi gốc.

**5.** Cả 300 instance collector của bạn kết nối lại ngay sau khi sàn gặp sự cố rồi thử lại mỗi giây. Chuyện gì xảy ra, và sửa thế nào?

**Đáp án:** Hiệu ứng "đàn gia súc" (thundering herd): các lần thử lại đồng loạt chạm giới hạn kết nối của sàn (Binance công bố 300 kết nối mỗi 5 phút cho mỗi IP, tính đến tháng 12/2026), khiến bạn bị giới hạn tốc độ hoặc bị chặn, và làm chậm khôi phục. Dùng backoff luỹ thừa với jitter ngẫu nhiên và giới hạn trên, và đặt lại sau khi kết nối thành công.

**6.** Writer của bạn upload từng message lên S3 thành một object riêng. Nêu hai vấn đề và một thiết kế tốt hơn.

**Đáp án:** S3 tính phí theo request và tốn hàng chục mili giây mỗi lần ghi, nên thông lượng sụp đổ và chi phí bùng nổ; hàng triệu object nhỏ cũng truy vấn rất chậm. Gom lô trong bộ nhớ, ghi một file Parquet mỗi N dòng hoặc T giây, và upload các file đã đóng.

**7.** Bar một phút của nhà cung cấp được gắn nhãn ở *cuối* mỗi phút; bar của bạn gắn nhãn ở *đầu*. Bạn join chúng theo timestamp. Chuyện gì xảy ra?

**Đáp án:** Mỗi bar bị ghép với bar lệch một phút, nên một bộ dữ liệu thực chất nhìn thấy tương lai của bộ kia. Chuyển cả hai về một quy ước (và ghi rõ trong tài liệu) trước khi join.

## 13. Tóm tắt

- Dữ liệu có dạng **bar, trade, quote, L2 (theo giá) và L3 (theo lệnh)**; giữ dữ liệu chi tiết nhất có thể và suy ra phần còn lại.
- **Sổ lệnh live là snapshot + mọi delta**; delta thường mang khối lượng tuyệt đối, và 0 xoá mức giá.
- **Sequence number** giúp phát hiện khoảng trống: khi có khoảng trống, bỏ sổ lệnh và **đồng bộ lại từ snapshot**.
- Lưu **thời gian sàn và thời gian nhận**; độ trễ âm nghĩa là đồng hồ sai. Đồng bộ bằng NTP/PTP (MiFID II RTS 25: 100 µs cho HFT).
- **Chuẩn hoá** vào một schema với ID sản phẩm chuẩn, giá dạng số tick nguyên, một đơn vị thời gian và **phía chủ động** ghi rõ.
- Dựng **bar từ trade** cẩn thận: quy ước nhãn, bar rỗng, VWAP.
- **Mua lịch sử, tự thu hiện tại**, và đọc kỹ giấy phép.
- Collector là **reader → queue có giới hạn → writer ghi theo lô**, với backoff có jitter, dấu khoảng trống sau khi kết nối lại, file Parquet đã đóng trên S3, dự phòng và giám sát.

### Thuật ngữ chính

| Thuật ngữ | Nghĩa đơn giản |
|---|---|
| Dữ liệu tick-by-tick | Mọi sự kiện thị trường đúng như khi xảy ra, không gộp thành bar |
| L2 / market by price | Tổng khối lượng ở mỗi mức giá |
| L3 / market by order | Từng sự kiện của từng lệnh |
| Snapshot | Toàn bộ sổ lệnh tại một thời điểm |
| Cập nhật tăng dần (delta) | Chỉ các mức giá thay đổi kể từ message trước |
| Sequence number | ID tăng dần giúp phát hiện message bị mất |
| Đồng bộ lại (resync) | Bỏ sổ lệnh và dựng lại từ một snapshot mới |
| Timestamp nhận | Lúc hệ thống của bạn nhận message, theo đồng hồ của bạn |
| PTP | Precision Time Protocol, đồng bộ đồng hồ dưới micro giây |
| Phía chủ động (taker) | Phía của lệnh đã vượt qua spread |
| Backoff luỹ thừa có jitter | Thời gian chờ ngẫu nhiên, tăng dần giữa các lần kết nối lại |

### Đọc thêm

- Binance, "WebSocket Streams" và "How to manage a local order book correctly", trong repository công khai `binance-spot-api-docs` trên GitHub.
- Commission Delegated Regulation (EU) 2017/574 (MiFID II RTS 25) về đồng bộ đồng hồ.
- AWS, "Precision clock and time synchronization on your EC2 instance" (EC2 User Guide).
- Marc Brooker, "Exponential Backoff And Jitter", AWS Architecture Blog (2015).

Tiếp theo: chủ đề 33 quyết định nơi lưu toàn bộ dữ liệu này — Parquet trên S3, Arrow, DuckDB, ClickHouse, TimescaleDB và kdb+.
