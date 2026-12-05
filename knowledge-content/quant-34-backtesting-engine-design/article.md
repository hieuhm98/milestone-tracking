# Thiết kế backtesting engine: vectorized và event-driven

## 1. Vì sao engine quan trọng

Một researcher cho bạn xem notebook: chiến lược đường trung bình động trên SPY với Sharpe ratio 2,4. Bạn chạy paper trading một tháng và nó lỗ. Không ai đổi ý tưởng cả. Thứ thay đổi là **cách quá khứ được mô phỏng**: notebook giao dịch ngay tại giá close đã sinh ra tín hiệu, không trả spread, và giả định mọi lệnh khớp tức thì ở đúng giá in ra.

**Backtest** là mô phỏng những gì một chiến lược *lẽ ra đã làm* trên dữ liệu lịch sử. **Backtesting engine** là code chạy mô phỏng đó. Là quant developer, bạn thường sở hữu nó, và thiết kế của nó quyết định:

- **Kết quả có tin được không.** Look-ahead (nhìn trước tương lai), những lần khớp lệnh không thể xảy ra, thiếu phí.
- **Nghiên cứu nhanh tới đâu.** Thử 10.000 bộ tham số mất vài giây hay vài ngày.
- **Bao nhiêu code được dùng lại trong production.** Engine tốt nhất chạy *cùng một* object strategy trên dữ liệu lịch sử và trên sàn thật.

Trong bài này bạn sẽ dựng cả hai loại backtester bằng Python trên cùng dữ liệu giả lập, kiểm tra rằng chúng khớp nhau tới từng xu, rồi thêm tính thực tế: phí, slippage, latency, khớp lệnh theo order book và vị trí trong hàng đợi. Mọi thứ in ra đều từ lần chạy thật. Không có gì ở đây là lời khuyên đầu tư — backtest là bằng chứng, không bao giờ là lời hứa.

---

## 2. Hai trường phái: vectorized và event-driven

| | Vectorized | Event-driven |
|---|---|---|
| Ý tưởng | Tính trên cả mảng: tín hiệu, vị thế và PnL là các cột | Một vòng lặp đưa từng event (bar, tick, fill) vào lần lượt |
| Tốc độ | Rất nhanh (NumPy/pandas, hàng nghìn lần chạy mỗi phút) | Chậm hơn (vòng lặp Python cho mỗi event), nhanh hơn nếu viết C++/Rust |
| Tính thực tế | Khó mô hình lệnh, khớp một phần, latency, quy tắc phụ thuộc đường đi | Tự nhiên: lệnh, fill, hàng đợi, stop, kiểm tra rủi ro |
| Rủi ro look-ahead | Cao — thiếu một `shift(1)` là rò rỉ tương lai | Thấp nhờ thiết kế — strategy chỉ thấy event quá khứ |
| Dùng lại khi chạy live | Không, đó là code nghiên cứu | Cao, cùng class strategy chạy live |
| Dùng điển hình | Sàng lọc ý tưởng, quét tham số | Kiểm định ứng viên cuối, chiến lược intraday và nhạy với khớp lệnh |

Quy trình thường dùng cả hai: **sàng lọc bằng vectorized, xác nhận bằng event-driven**, và bắt hai cái khớp nhau trên một ca đơn giản để tin được cả hai.

> **Common misconception:** "Event-driven lúc nào cũng chính xác hơn." Nó chỉ chính xác bằng fill model (mô hình khớp lệnh) của nó. Một engine event-driven khớp lệnh market ở giá mid và không tính phí chỉ là một đáp án sai chạy chậm hơn.

---

## 3. Dữ liệu và quy ước thời điểm

Ta giả lập 750 bar ngày (khoảng ba năm) với seed cố định:

```python
import numpy as np, pandas as pd

def make_bars(n=750, seed=42):
    rng = np.random.default_rng(seed)
    idx = pd.bdate_range("2023-01-02", periods=n)
    close = 100 * np.exp(np.cumsum(rng.normal(0.0003, 0.012, n)))
    open_ = np.r_[100.0, close[:-1]] * np.exp(rng.normal(0, 0.003, n))   # gap vs prior close
    high = np.maximum(open_, close) * (1 + rng.uniform(0, 0.004, n))
    low = np.minimum(open_, close) * (1 - rng.uniform(0, 0.004, n))
    return pd.DataFrame({"open": open_, "high": high, "low": low, "close": close}, index=idx)

bars = make_bars()
print(bars.head(3).round(2))
```

```text
              open    high    low   close
2023-01-02  100.00  100.73  99.61  100.40
2023-01-03  100.31  100.40  98.90   99.18
2023-01-04   98.88  100.25  98.64  100.11
```

Trước khi viết engine, hãy chốt **quy ước thời điểm** (timing convention) — quyết định thiết kế quan trọng nhất:

```text
bar t-1                         bar t
open ... close(t-1)   |  open(t) ............. close(t)
          ^            |    ^
  signal computed here |  order fills here (next bar's open)
  using data <= close(t-1)
```

Tín hiệu tính từ giá close của bar `t-1` chỉ có thể giao dịch ở **giá kế tiếp có được**, tức giá open của bar `t`. Giao dịch ngay tại `close(t-1)` nghĩa là giả định bạn vừa tính xong tín hiệu vừa khớp lệnh trong cùng một khoảnh khắc — lạc quan, nói nhẹ nhất. Hãy viết quy ước này ra; cả hai engine dưới đây đều theo nó.

---

## 4. Backtest vectorized làm cho đúng

Chiến lược: giữ 100 đơn vị khi trung bình close 10 bar cao hơn trung bình 30 bar, ngược lại không giữ gì. Chi phí: phí 5 bps trên giá trị giao dịch và slippage 5 bps trên giá khớp.

```python
def vectorized(bars, fast=10, slow=30, units=100, fee_rate=0.0005, slippage=0.0005, cash=100_000.0):
    c, o = bars["close"], bars["open"]
    signal = (c.rolling(fast).mean() > c.rolling(slow).mean()).astype(int) * units
    signal[c.rolling(slow).mean().isna()] = 0
    pos = signal.shift(1).fillna(0)                 # decided at close t-1, filled at open t
    trade = pos.diff().fillna(pos)
    fill = o * (1 + slippage * np.sign(trade))
    pnl = pos.shift(1).fillna(0) * (o - c.shift(1)).fillna(0) \
        + pos * (c - o) + trade * (o - fill) \
        - trade.abs() * fill * fee_rate
    return cash + pnl.cumsum(), int((trade != 0).sum())

eq, n = vectorized(bars)
print("trades:", n, " final equity:", round(eq.iloc[-1], 2))
```

```text
trades: 26  final equity: 96455.65
```

Đọc dòng PnL thật chậm, vì mỗi số hạng là một mảnh của sơ đồ thời điểm:

- `pos.shift(1) * (open - prev close)` — khoảng gap qua đêm mà vị thế hôm qua hưởng.
- `pos * (close - open)` — biến động trong ngày mà vị thế hôm nay hưởng (vào lệnh lúc open).
- `trade * (open - fill)` — slippage: mua cao hơn open, bán thấp hơn open.
- `|trade| * fill * fee_rate` — phí.

Chiến lược lỗ khoảng 3,5% trên một random walk sau chi phí. Đó là câu trả lời trung thực: trên dữ liệu không có quy luật thật, một quy tắc theo xu hướng cộng chi phí thì phải lỗ nhẹ.

### Bug chỉ một ký tự

Đây là lỗi vectorized kinh điển, trên một quy tắc đơn giản hơn ("long khi close nằm trên trung bình 5 ngày"):

```python
c = bars["close"]
signal = (c > c.rolling(5).mean()).astype(int) * 100      # long when above the 5-day average
leaky = (signal * c.diff()).sum()            # uses today's close to trade today's move
honest = (signal.shift(1) * c.diff()).sum()  # decided yesterday, earns today's move
print(f"leaky PnL: {leaky:9.2f}   honest PnL: {honest:9.2f}")
```

```text
leaky PnL:  25092.30   honest PnL:   -294.12
```

Bản leaky giữ vị thế *trong chính* biến động đã tạo ra tín hiệu: nếu close hôm nay nhảy lên, close nằm trên trung bình, nên nó "đã long" trong cú nhảy đó. Thiếu một `.shift(1)` đã biến một quy tắc lỗ thành lãi 25%. Đây là **look-ahead bias**, và code vectorized biến nó thành lỗi chỉ một ký tự.

---

## 5. Kiến trúc event-driven

Engine event-driven thay phép tính mảng bằng **một vòng lặp qua các event** và vài thành phần chỉ nói chuyện với nhau qua event:

```text
  Data handler --BarEvent--> Strategy --SignalEvent--> Portfolio
       ^                                                   |
       |                                              OrderEvent
       |                                                   v
  (next bar)   Portfolio <--FillEvent-- Simulated broker (fill model)

  All arrows go through one event queue, processed in time order.
```

| Thành phần | Trách nhiệm |
|---|---|
| **Data handler** | Phát bar/tick lịch sử theo thứ tự thời gian; không bao giờ để lộ tương lai |
| **Strategy** | Biến event thị trường thành tín hiệu (vị thế mong muốn); giữ trạng thái nhỏ của riêng nó |
| **Portfolio** | Biến tín hiệu thành lệnh, áp dụng sizing và giới hạn rủi ro, theo dõi vị thế, tiền mặt và equity |
| **Execution handler / broker giả lập** | Biến lệnh thành fill bằng một **fill model**: giá, phí, slippage, latency, khớp một phần |
| **Event queue / vòng lặp** | Giao event đúng thứ tự; là "đồng hồ" duy nhất của hệ thống |

Vì sao tách như vậy: strategy không biết fill đến từ trình giả lập hay từ Binance; portfolio không quan tâm bar đến từ Parquet hay WebSocket. Thay hai thành phần là cùng strategy đó chạy live (mục 11).

### Tránh look-ahead nhờ thiết kế

Ở bản vectorized, tính đúng phụ thuộc vào việc nhớ `shift(1)`. Ở bản event-driven, strategy được *đưa* từng bar một và tự lưu thứ nó cần. Không có DataFrame nào để index vào tương lai; lệnh tạo ra ở bar `t` chỉ được broker khớp khi bar `t+1` tới. Thiết kế khiến bug này khó viết ra.

---

## 6. Dựng engine: event, dữ liệu, strategy

```python
from collections import deque
from dataclasses import dataclass
import numpy as np, pandas as pd

@dataclass
class BarEvent:
    ts: pd.Timestamp
    open: float
    high: float
    low: float
    close: float

@dataclass
class SignalEvent:
    ts: pd.Timestamp
    target: int          # desired position in units

@dataclass
class OrderEvent:
    ts: pd.Timestamp
    qty: int             # +buy, -sell

@dataclass
class FillEvent:
    ts: pd.Timestamp
    qty: int
    price: float
    fee: float

def bar_stream(df):
    for row in df.itertuples():
        yield BarEvent(row.Index, row.open, row.high, row.low, row.close)

class SmaCross:
    def __init__(self, fast=10, slow=30, units=100):
        self.fast, self.slow, self.units = fast, slow, units
        self.closes = deque(maxlen=slow)

    def on_bar(self, bar):
        self.closes.append(bar.close)

        if len(self.closes) < self.slow:
            return None

        c = np.fromiter(self.closes, float)
        long = c[-self.fast:].mean() > c.mean()

        return SignalEvent(bar.ts, self.units if long else 0)
```

Ghi chú thiết kế:

- Event là các bản ghi nhỏ, gần như bất biến, có timestamp. Trong engine production chúng còn mang sequence number để các event trùng thời điểm được xếp thứ tự một cách tất định.
- Strategy phát ra **vị thế mục tiêu**, không phải lệnh. "Tôi muốn 100 đơn vị" dễ suy luận hơn "mua 100", và sống sót qua restart: sau crash, so mục tiêu với thực tế rồi giao dịch phần chênh lệch.
- `deque(maxlen=slow)` chỉ giữ 30 giá close gần nhất — bộ nhớ cố định, giống nhau khi backtest và khi live.

---

## 7. Portfolio, broker giả lập và vòng lặp

```python
class Portfolio:
    def __init__(self, cash=100_000.0):
        self.cash, self.pos = cash, 0
        self.equity, self.fills = [], []

    def on_signal(self, sig):
        delta = sig.target - self.pos

        return OrderEvent(sig.ts, delta) if delta != 0 else None

    def on_fill(self, f):
        self.pos += f.qty
        self.cash -= f.qty * f.price + f.fee
        self.fills.append(f)

    def mark(self, bar):
        self.equity.append((bar.ts, self.cash + self.pos * bar.close))

class SimBroker:
    def __init__(self, fee_rate=0.0005, slippage=0.0005):
        self.fee_rate, self.slippage = fee_rate, slippage
        self.pending = []

    def submit(self, order):
        self.pending.append(order)

    def on_bar(self, bar):
        fills = []

        for o in self.pending:
            price = bar.open * (1 + self.slippage * np.sign(o.qty))
            fee = abs(o.qty) * price * self.fee_rate
            fills.append(FillEvent(bar.ts, o.qty, price, fee))

        self.pending = []

        return fills

def run_backtest(df, strategy, portfolio, broker):
    events = deque()

    for bar in bar_stream(df):
        events.append(bar)

        while events:
            ev = events.popleft()

            if isinstance(ev, BarEvent):
                events.extend(broker.on_bar(ev))      # old orders fill at this open
                sig = strategy.on_bar(ev)             # then the strategy sees the close

                if sig:
                    events.append(sig)
            elif isinstance(ev, SignalEvent):
                order = portfolio.on_signal(ev)

                if order:
                    events.append(order)
            elif isinstance(ev, OrderEvent):
                broker.submit(ev)
            elif isinstance(ev, FillEvent):
                portfolio.on_fill(ev)

        portfolio.mark(bar)                          # equity at this bar's close

    return pd.Series(dict(portfolio.equity))
```

Thứ tự thao tác trong một bar chính là sơ đồ thời điểm viết bằng code: (1) lệnh từ bar trước khớp ở giá **open** của bar này; (2) strategy thấy giá **close** của bar này và phát tín hiệu; (3) portfolio đổi tín hiệu thành lệnh, lệnh chờ trong broker tới bar sau; (4) equity được định giá theo close.

---

## 8. Chạy thử — và bắt hai engine khớp nhau

```python
pf = Portfolio()
eq_event = run_backtest(bars, SmaCross(10, 30), pf, SimBroker())
print("fills:", len(pf.fills), " final equity:", round(eq_event.iloc[-1], 2))
for f in pf.fills[:3]:
    print(f.ts.date(), f.qty, round(f.price, 4), round(f.fee, 4))

eq_vec, _ = vectorized(bars)
print("max abs difference:", float((eq_event - eq_vec).abs().max()))
```

```text
fills: 26  final equity: 96455.65
2023-02-13 100 101.5519 5.0776
2023-04-14 -100 103.0703 5.1535
2023-06-29 100 97.8268 4.8913
max abs difference: 1.4551915228366852e-11
```

Hai engine khớp nhau ở mọi bar tới cỡ 1e-11 đô la — chỉ là nhiễu dấu phẩy động. **Reconciliation test** (kiểm tra đối chiếu) này là một trong những thứ đáng xây nhất:

- Nếu kết quả vectorized và event-driven lệch nhau, một trong hai có bug về thời điểm hoặc chi phí, và chỗ lệch chỉ cho bạn ngày cần xem.
- Đưa nó vào CI. Khi ai đó "tối ưu" code vectorized và quên một `shift`, test sẽ đỏ.

Kiểm tra fill đầu tiên bằng tay: tín hiệu bật lúc close ngày 2023-02-10; lệnh khớp ở open kế tiếp với slippage 5 bps, `101.5519 = open × 1.0005`, và phí là `100 × 101.5519 × 0.0005 = 5.0776`.

> **Try it yourself:** Đặt `slippage` bằng `0` và `fee_rate` bằng `0` ở cả hai engine. Chúng vẫn khớp nhau — và equity cuối tăng lên. Khoảng chênh giữa hai lần chạy là những gì chi phí đã làm với chiến lược này.

---

## 9. Fill model: phí, slippage và latency

**Fill model** trả lời câu hỏi "lệnh này lẽ ra khớp ở giá nào, bao nhiêu, và khi nào?" Các lựa chọn từ đơn giản tới thực tế:

| Mô hình | Giá khớp | Hợp cho | Nguy hiểm |
|---|---|---|---|
| Close của cùng bar | Close của bar sinh tín hiệu | Không gì nghiêm túc | Look-ahead: giao dịch ở chính giá tạo ra tín hiệu |
| Open bar kế tiếp + bps cố định | Open × (1 ± slippage) | Chiến lược theo ngày/giờ | Bỏ qua kích thước lệnh và thanh khoản |
| Spread + mô hình impact | Mid ± nửa spread ± k·√(size/volume) | Lệnh lớn hơn (bài 25) | Cần hiệu chỉnh tham số |
| Đi qua order book | Bình quân gia quyền qua các mức L2 | Intraday, crypto | Cần dữ liệu L2; bỏ qua cách book phản ứng |
| Giả lập hàng đợi cho lệnh limit | Giá limit của bạn, chỉ sau khi hàng đợi phía trước đã khớp | Market making | Cần L3 hoặc giả định L2 cẩn thận |

Thêm ba thành phần nữa:

- **Phí**: phí maker/taker và rebate theo sàn và theo hạng (bài 25). Dùng hạng bạn thật sự có, đừng dùng hạng tốt nhất.
- **Latency**: độ trễ giữa dữ liệu bạn phản ứng và lúc lệnh tới sàn. Với chiến lược theo ngày, một bar là quá đủ; với market maker, từng micro giây đều quan trọng và bạn giả lập chúng một cách tường minh.
- **Khớp một phần và bị từ chối**: lệnh limit có thể khớp một phần hoặc không khớp; sàn từ chối lệnh khi sự cố hoặc khi vượt giới hạn.

Sai số của fill model **không đối xứng**: khớp lệnh lạc quan luôn làm chiến lược đẹp hơn. Khi phân vân, hãy bi quan.

---

## 10. Khớp lệnh theo order book

Với chiến lược intraday và crypto, hãy dùng book. Một **lệnh market** ăn thanh khoản từng mức một ("walk the book"):

```python
def walk_book(levels, qty):
    """Fill a market order against (price, size) levels; return avg price and filled qty."""
    left, cost = qty, 0.0

    for price, size in levels:
        take = min(left, size)
        cost += take * price
        left -= take

        if left == 0:
            break

    filled = qty - left

    return cost / filled, filled

asks = [(65_000.0, 0.8), (65_000.5, 1.5), (65_001.0, 2.0), (65_002.5, 4.0)]
bids = [(64_999.5, 1.2), (64_999.0, 2.5)]
mid = (asks[0][0] + bids[0][0]) / 2

for q in (0.5, 3.0, 9.0):
    avg, filled = walk_book(asks, q)
    print(f"buy {q:>4} BTC: filled {filled:.1f} at avg {avg:,.2f}  "
          f"slippage vs mid {(avg - mid) / mid * 1e4:.2f} bps")
```

```text
buy  0.5 BTC: filled 0.5 at avg 65,000.00  slippage vs mid 0.04 bps
buy  3.0 BTC: filled 3.0 at avg 65,000.48  slippage vs mid 0.11 bps
buy  9.0 BTC: filled 8.3 at avg 65,001.54  slippage vs mid 0.27 bps
```

Lệnh càng lớn càng trả nhiều, và lệnh 9 BTC đã cạn độ sâu nhìn thấy được ở 8,3 BTC. Sàn thật sẽ tiếp tục khớp với bất cứ gì tới thêm, hoặc huỷ phần còn lại; trình giả lập phải chọn một quy tắc và nói rõ. Đi qua một *snapshot* cũng là lạc quan: thực tế các trader khác phản ứng, và book bạn thấy đã cũ vài mili giây.

### Lệnh limit và vị trí trong hàng đợi

**Lệnh limit** nằm chờ ở giá bid chỉ khớp sau khi mọi người đứng trước ở cùng mức giá đã khớp (**price-time priority** — ưu tiên giá rồi thời gian, bài 24). Một trình giả lập đơn giản, thận trọng theo dõi **khối lượng đứng trước** (queue ahead):

```python
class RestingBid:
    """A limit buy that fills only after the queue ahead of it has traded away."""

    def __init__(self, price, qty, queue_ahead):
        self.price, self.qty, self.queue_ahead, self.filled = price, qty, queue_ahead, 0.0

    def on_trade(self, price, size):
        if price > self.price:
            return                                   # trade above our price: not our level

        if price < self.price:                       # price traded through us: we are filled
            self.filled = self.qty
            return

        eat = min(size, self.queue_ahead)           # trade at our price: eat the queue first
        self.queue_ahead -= eat
        self.filled = min(self.qty, self.filled + size - eat)

order = RestingBid(64_999.5, qty=0.5, queue_ahead=1.2)
for p, s in [(64_999.5, 0.4), (65_000.0, 1.0), (64_999.5, 0.6), (64_999.5, 0.5)]:
    order.on_trade(p, s)
    print(f"trade {s} @ {p:,.1f} -> queue ahead {order.queue_ahead:.1f}, filled {order.filled:.1f}")
```

```text
trade 0.4 @ 64,999.5 -> queue ahead 0.8, filled 0.0
trade 1.0 @ 65,000.0 -> queue ahead 0.8, filled 0.0
trade 0.6 @ 64,999.5 -> queue ahead 0.2, filled 0.0
trade 0.5 @ 64,999.5 -> queue ahead 0.0, filled 0.3
```

Cách làm ngây thơ — "bid của tôi khớp hễ giá chạm tới" — là một trong những lý do phổ biến nhất khiến backtest market making trông xuất sắc rồi lỗ khi live. Giá chạm mà không đủ khối lượng phía sau thì không khớp được lệnh của bạn, và những lần bạn *có* khớp thường là ngay trước khi giá đi ngược bạn (**adverse selection** — lựa chọn bất lợi). Trình giả lập này vẫn bỏ qua việc lệnh phía trước bị huỷ (điều sẽ đẩy bạn lên) — thêm một lựa chọn cần ghi rõ.

---

## 11. Dùng chung code giữa backtest và live

Phần thưởng của thiết kế event-driven là strategy không quan tâm event đến từ đâu:

```text
            BACKTEST                               LIVE
  ParquetBarStream  --BarEvent-->           ExchangeWebSocket --BarEvent-->
                         Strategy (same class, same parameters)
                         Portfolio + risk checks (same code)
  SimBroker (fill model) <--Order--         ExchangeBroker (REST/FIX) <--Order--
  simulated clock (event time)              wall clock + timers
```

Những quy tắc giúp điều này chạy được:

- **Interface chung.** `DataSource.events()`, `Broker.submit(order)` và `Broker.on_fill` có một bản giả lập và một bản live.
- **Không bao giờ đọc đồng hồ hệ thống trong code strategy.** Dùng timestamp của event (hoặc một clock được truyền vào). `datetime.now()` trong strategy sẽ cư xử khác hẳn khi backtest đang replay năm 2023.
- **Tính tất định.** Cùng event vào thì cùng lệnh ra — không có ngẫu nhiên không seed, không duyệt qua set không thứ tự. Khi đó một phiên live có thể được **replay** từ event log của nó (bài 12) và so từng lệnh với những gì đã thật sự xảy ra.
- **Theo dõi lệnh đang bay (in-flight).** Khi live, lệnh cần thời gian để khớp. Portfolio phải đếm cả lệnh đã gửi mà chưa khớp, nếu không nó sẽ gửi lại cùng lệnh ở tín hiệu kế tiếp (bài tập 2 cho thấy hậu quả).
- **Order ID idempotent.** Mỗi lệnh có một client order id để việc retry sau timeout không giao dịch hai lần (bài 37).

---

## 12. Các framework nên biết

Bạn thường sẽ mở rộng một engine có sẵn hơn là tự viết. Tính đến 2026 (hãy kiểm tra tình trạng từng dự án trước khi phụ thuộc vào nó):

| Framework | Kiểu | Ghi chú |
|---|---|---|
| **QuantConnect LEAN** | Event-driven, lõi C#, strategy viết bằng Python được | Mã nguồn mở; cùng thuật toán chạy backtest và live qua các plug-in brokerage; thư viện dữ liệu lớn trên nền tảng hosted |
| **NautilusTrader** | Event-driven, lõi Rust, API Python | Thiết kế để cùng code chạy backtest và live, có giả lập ở mức order book |
| **backtrader** | Event-driven, Python thuần | Phổ biến, tài liệu tốt, nhưng phát triển chậm lại nhiều năm nay |
| **Zipline** (zipline-reloaded) | Event-driven, cổ phiếu theo ngày | Vốn là engine của Quantopian; bản fork cộng đồng giữ nó tiếp tục chạy |
| **vectorbt** | Vectorized, NumPy + Numba | Quét tham số rất nhanh; có bản mã nguồn mở và bản thương mại PRO |

Đọc source của chúng là cách học thiết kế engine rất tốt: xem LEAN mô hình fill và phí ra sao, hay NautilusTrader dùng chung execution engine giữa backtest và live thế nào. Loạt bài của QuantStart về backtest event-driven bằng Python mô tả về cơ bản đúng kiến trúc mà bài này dựng.

> **Góc phỏng vấn:** "Thiết kế một backtester" là câu hỏi system design quen thuộc cho quant dev. Hãy nói về: quy ước thời điểm, các loại event và thành phần, cách chặn look-ahead, fill model (phí, slippage, latency, khớp một phần, vị trí hàng đợi), đối chiếu với bản vectorized, tính tất định và replay, và cách cùng strategy chạy live.

---

## 13. Bài tập thực hành

### Bài 1 — Một lần khớp lệnh tính bằng tay

Lệnh mua 100 đơn vị khớp ở open kế tiếp, 50.00, với slippage 5 bps và phí 5 bps trên giá trị khớp. Giá khớp, giá trị giao dịch và phí là bao nhiêu?

**Đáp án:** Giá khớp = 50.00 × 1.0005 = **50.025**. Giá trị = 100 × 50.025 = **5,002.50**. Phí = 5,002.50 × 0.0005 = **2.50125**. Tổng tiền ra ≈ 5,005.00 thay vì 5,000 — 10 bps chỉ riêng lúc vào lệnh, và lúc thoát lại thêm chừng đó.

### Bài 2 — Debug bản nâng cấp latency

Một đồng nghiệp thêm một broker mà lệnh chỉ khớp sau `delay` bar, giữ nguyên `Portfolio`. Kết quả:

```text
delay 1 bar(s): fills 26, final equity 96,455.65
delay 2 bar(s): fills 606, final equity 73,691.63
delay 5 bar(s): fills 715, final equity -49,000,803,273,261,220,513,704,487,597,036,192,785,746,878,531,935,141,888.00
```

Sai ở đâu, và sửa thế nào?

**Đáp án:** `Portfolio.on_signal` chỉ so mục tiêu với vị thế **đã khớp**. Khi một lệnh đang bay, tín hiệu ở mỗi bar mới vẫn thấy vị thế cũ và gửi lại cùng lệnh, nên lệnh chồng chất và vị thế bùng nổ. Hãy theo dõi khối lượng đang làm việc (đã gửi, chưa khớp):

```python
class SafePortfolio(Portfolio):
    """Counts orders already sent but not yet filled."""

    def __init__(self, cash=100_000.0):
        super().__init__(cash)
        self.working = 0

    def on_signal(self, sig):
        delta = sig.target - self.pos - self.working

        if delta == 0:
            return None

        self.working += delta

        return OrderEvent(sig.ts, delta)

    def on_fill(self, f):
        super().on_fill(f)
        self.working -= f.qty
```

```text
delay 1 bar(s): fills 26, final equity 96,455.65
delay 2 bar(s): fills 26, final equity 95,715.49
delay 5 bar(s): fills 26, final equity 96,990.36
```

Bug này cũng tồn tại khi live — sàn xác nhận chậm cộng một phép kiểm tra vị thế ngây thơ là gửi lệnh trùng. (Việc delay 5 cho kết quả cao hơn delay 1 ở đây chỉ là nhiễu trên dữ liệu ngẫu nhiên, không phải lý do để thêm latency.)

### Bài 3 — Tìm chỗ look-ahead

Dòng nào rò rỉ tương lai, và vì sao? `pnl = (signal * close.diff()).sum()` với `signal = (close > close.rolling(5).mean())`.

**Đáp án:** `signal[t]` dùng `close[t]`, còn `close.diff()[t]` là biến động *đi tới* `close[t]`. Nhân chúng với nhau là ghi công cho chiến lược một biến động mà nó phải biết trước. Hãy dùng `signal.shift(1)`. Trên dữ liệu của ta: PnL leaky 25,092.30 so với trung thực −294.12.

### Bài 4 — Đi qua book bằng tay

Phía ask: 0.8 BTC @ 65,000.0, 1.5 @ 65,000.5, 2.0 @ 65,001.0. Giá trung bình của lệnh market mua 2.0 BTC là bao nhiêu?

**Đáp án:** 0.8 ở 65,000.0 = 52,000.0, rồi 1.2 ở 65,000.5 = 78,000.6. Tổng 130,000.6 / 2.0 = **65,000.30**. `walk_book(asks, 2.0)` trả về `(65000.299999999996, 2.0)` — mấy chữ số cuối là sai số làm tròn của float.

### Bài 5 — Vị trí hàng đợi bằng tay

Bạn đặt bid 1.0 BTC ở 64,999.5 với 2.0 BTC đứng trước. Các trade: 1.5 ở 64,999.5, 0.3 ở 65,000.0, 1.0 ở 64,999.5. Bạn khớp được bao nhiêu?

**Đáp án:** Trade đầu ăn 1.5 của hàng đợi (còn 0.5 phía trước). Trade ở 65,000.0 cao hơn giá bạn nên không ảnh hưởng. Trade cuối ăn nốt 0.5 và khớp cho bạn **0.5 BTC**. Class `RestingBid` trả về `queue_ahead 0.0, filled 0.5`. Một mô hình "chạm là khớp" sẽ báo 1.0 BTC ngay ở trade đầu.

### Bài 6 — Thiết kế để dùng lại khi live

Liệt kê các interface bạn sẽ định nghĩa để `SmaCross` chạy không đổi một dòng trên Binance testnet.

**Đáp án:** Một `DataSource` với `events()` (replay Parquet vs bar từ WebSocket), một `Broker` với `submit(order)` và callback khi khớp (`SimBroker` vs adapter REST/WebSocket đổi execution report của sàn thành `FillEvent`), và một `Clock` (thời gian của event vs đồng hồ thật cho timer). Portfolio và risk giữ nguyên. Thêm client order id, theo dõi lệnh đang bay, và một event log để replay phiên live trong backtester.

### Bài 7 — Câu hỏi phỏng vấn

"Cùng một chiến lược: backtest vectorized cho Sharpe 3,0, bản event-driven cho 0,8. Bạn tìm ở đâu?"

**Đáp án:** Trước hết là quy ước thời điểm (thiếu `shift`, khớp trong cùng bar), rồi chi phí (phí và slippage chỉ tính ở một engine, hoặc tính trên sai giá trị), rồi cách xử lý vị thế (vectorized giả định đạt vị thế mục tiêu tức thì; event-driven có lệnh đang bay, làm tròn theo lot, giới hạn tiền mặt), rồi căn chỉnh dữ liệu (bộ bar khác nhau, múi giờ, giá điều chỉnh vs chưa điều chỉnh). Bắt chúng khớp nhau ở ca không chi phí trước, rồi thêm từng loại chi phí, và so hai đường equity để tìm ngày đầu tiên chúng tách ra.

---

## 14. Tóm tắt

- Backtest mô phỏng quá khứ; **giả định của engine** (thời điểm, khớp lệnh, chi phí) quyết định nó có ý nghĩa hay không.
- **Vectorized**: nhanh, lý tưởng để sàng lọc và quét tham số, nhưng look-ahead chỉ cách một `shift(1)` bị thiếu.
- **Event-driven**: data handler → strategy → portfolio → broker giả lập qua một event queue; look-ahead khó viết ra, và cùng strategy có thể chạy live.
- Chốt **quy ước thời điểm** trước: tín hiệu ở close `t-1`, khớp ở open `t` (hoặc muộn hơn nếu có latency).
- Xây **reconciliation test**: hai engine phải khớp nhau trên một ca đơn giản (của ta khớp tới 1e-11).
- **Fill model** đi từ open-kế-tiếp-cộng-bps tới đi qua order book và giả lập hàng đợi; khớp lệnh lạc quan luôn làm kết quả đẹp hơn.
- Để dùng lại khi live: interface chung, thời gian của event chứ không phải đồng hồ hệ thống, tính tất định và replay, theo dõi lệnh đang bay, client order id.

### Thuật ngữ chính

| Thuật ngữ | Nghĩa đơn giản |
|---|---|
| Backtest | Mô phỏng những gì chiến lược lẽ ra đã làm trên dữ liệu lịch sử |
| Vectorized backtest | Tính tín hiệu, vị thế và PnL trên cả mảng một lần |
| Event-driven backtest | Vòng lặp đưa từng event tới strategy, portfolio và broker |
| Look-ahead bias | Dùng thông tin chưa có tại thời điểm ra quyết định |
| Fill model | Quy tắc về giá, khối lượng và thời điểm của lần khớp giả lập |
| Slippage | Chênh lệch giữa giá kỳ vọng và giá khớp thực tế |
| Queue position | Khối lượng đứng trước lệnh limit của bạn ở cùng mức giá |
| Reconciliation test | Kiểm tra hai cách cài đặt độc lập cho cùng kết quả |
| In-flight order | Lệnh đã gửi nhưng chưa khớp hoặc chưa huỷ |

### Đọc thêm

- QuantStart, loạt bài về backtest event-driven bằng Python.
- Tài liệu và mã nguồn QuantConnect LEAN (mô hình hoá thực tế: fill, phí, slippage).
- Ernest Chan, *Quantitative Trading* — chương về backtest và các cạm bẫy.

Bài tiếp theo: **35 — Cạm bẫy backtest và overfitting**, nơi ta cố tình phá các backtest.
