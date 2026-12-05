# Kiến trúc hướng sự kiện cho hệ thống giao dịch

## 1. Vì sao quant developer cần biết điều này

Một nhóm backtest chiến lược trong notebook, bằng vòng lặp chạy qua một DataFrame. Khi đưa lên production, một kỹ sư khác viết lại nó thành service phản ứng với message WebSocket. Ba tuần sau, PnL thật thấp hơn hẳn backtest: hai bộ code hiểu khác nhau về lúc nào tín hiệu bật, chuyện gì xảy ra khi lệnh đang trên đường đi, và cách tính các lần khớp một phần.

Cùng tuần đó, gateway kết nối lại sau một sự cố mạng ngắn, sàn gửi lại vài lần khớp cuối, và service vị thế cộng chúng hai lần.

Cả hai sự cố có chung một cách chữa: xây hệ thống quanh **sự kiện** (event). Mọi đầu vào đều thành sự kiện, một vòng lặp duy nhất xử lý sự kiện theo thứ tự xác định, và cùng một code chiến lược chạy trên sự kiện đã ghi lại khi backtest và trên sự kiện thật khi chạy live. Bài này đi qua từng mảnh ghép và kết thúc bằng bản phác thảo một hệ thống hoàn chỉnh.

---

## 2. Sự kiện: bộ từ vựng của hệ thống giao dịch

Một **sự kiện** là bản ghi bất biến rằng một việc đã xảy ra tại một thời điểm. Bốn loại chính:

| Sự kiện | Ai sinh ra | Ai dùng | Ví dụ trường |
|---|---|---|---|
| **Market data** (quote, trade, cập nhật sổ lệnh) | Feed handler | Chiến lược, risk, PnL | symbol, bid, ask, giờ sàn |
| **Tín hiệu** (signal) | Chiến lược | Portfolio / risk | symbol, hướng, độ mạnh |
| **Lệnh** (mới, huỷ, sửa) | Risk / order manager | Gateway hoặc bộ mô phỏng | client order id, chiều, khối lượng, giá |
| **Khớp lệnh** (fill, execution report) | Gateway hoặc bộ mô phỏng | Portfolio, risk, PnL | exec id, khối lượng, giá, phí |

Các loại phụ trợ: ack và reject của lệnh, timer và sự kiện điều khiển ("dừng giao dịch").

Hai quy tắc làm sự kiện trở nên hữu ích:

- **Bất biến.** Handler không bao giờ sửa sự kiện; nó phát ra sự kiện mới. Đính chính một lần khớp cũng là một sự kiện mới.
- **Gắn thời gian sự kiện.** Mang theo thời điểm việc đó xảy ra (giờ sàn, hoặc lúc nó tới rìa hệ thống của bạn): đó là **event time**. Giờ đồng hồ thật lúc code của bạn xử lý nó là **processing time**. Logic chiến lược phải dùng event time, nếu không khi replay nó sẽ ra quyết định khác.

> **Hiểu lầm thường gặp:** "Tín hiệu và lệnh là một." Tín hiệu là một nhận định ("ETH đang rẻ"); lệnh là thứ đã qua bước tính khối lượng và kiểm tra rủi ro. Tách riêng hai thứ cho phép bạn đổi luật rủi ro mà không đụng vào code alpha.

---

## 3. Vòng lặp sự kiện

**Vòng lặp sự kiện** (event loop) lấy sự kiện kế tiếp từ hàng đợi, giao nó cho mọi handler đã đăng ký loại đó, rồi lặp lại. Handler có thể phát sự kiện mới vào chính hàng đợi ấy. Dưới đây là một hệ thống đồ chơi đầy đủ: một chiến lược, một bước kiểm tra rủi ro trước giao dịch, một sàn mô phỏng và một portfolio, nối với nhau qua một vòng lặp. Hàng đợi là một heap sắp theo `(timestamp, sequence number)`, nên sự kiện chạy theo thứ tự thời gian, và khi trùng thời gian thì theo thứ tự được phát.

```python
import hashlib
import heapq
from dataclasses import dataclass, field

import numpy as np


@dataclass(frozen=True, order=True)
class Event:
    ts: int                                   # event time in microseconds, NOT wall-clock
    seq: int                                  # tie-breaker: global publish order
    kind: str = field(compare=False)          # "quote", "order", "fill"
    data: dict = field(compare=False, default_factory=dict)


class Engine:
    """Single-threaded loop: events handled strictly in (ts, seq) order."""

    def __init__(self):
        self.queue, self.seq, self.handlers, self.log = [], 0, {}, []

    def subscribe(self, kind, handler):
        self.handlers.setdefault(kind, []).append(handler)

    def publish(self, ts, kind, **data):
        self.seq += 1
        heapq.heappush(self.queue, Event(ts, self.seq, kind, data))

    def run(self):
        while self.queue:
            ev = heapq.heappop(self.queue)
            self.log.append(ev)

            for handler in self.handlers.get(ev.kind, []):
                handler(ev)


class Strategy:
    """Buy when the mid is 1.5+ ticks below its 5-quote average, sell when 1.5+ above."""

    def __init__(self, engine, risk):
        self.risk, self.mids = risk, []
        engine.subscribe("quote", self.on_quote)

    def on_quote(self, ev):
        mid = (ev.data["bid"] + ev.data["ask"]) / 2
        self.mids = (self.mids + [mid])[-5:]
        avg = sum(self.mids) / len(self.mids)

        if mid <= avg - 1.5:
            self.risk.submit(ev.ts, side=+1, px=ev.data["ask"])
        elif mid >= avg + 1.5:
            self.risk.submit(ev.ts, side=-1, px=ev.data["bid"])


class Risk:
    """Pre-trade check: the position must stay within [-2, +2]."""

    def __init__(self, engine, portfolio):
        self.engine, self.portfolio = engine, portfolio

    def submit(self, ts, side, px):
        if abs(self.portfolio.position + side) > 2:
            return

        self.engine.publish(ts, "order", side=side, px=px)


class SimExchange:
    """Fills every order 50 us later at its limit price."""

    def __init__(self, engine):
        self.engine = engine
        engine.subscribe("order", self.on_order)

    def on_order(self, ev):
        self.engine.publish(ev.ts + 50, "fill", side=ev.data["side"], px=ev.data["px"])


class Portfolio:
    def __init__(self, engine):
        self.position, self.cash = 0, 0
        engine.subscribe("fill", self.on_fill)

    def on_fill(self, ev):
        self.position += ev.data["side"]
        self.cash -= ev.data["side"] * ev.data["px"]


def build(with_exchange=True):
    engine = Engine()
    portfolio = Portfolio(engine)
    Strategy(engine, Risk(engine, portfolio))

    if with_exchange:
        SimExchange(engine)

    return engine, portfolio


def make_quotes(n=40):
    steps = np.random.default_rng(42).choice([-2, -1, 0, 1, 2], size=n)

    return [(1_000 * i, int(m) - 1, int(m) + 1) for i, m in enumerate(64_000 + np.cumsum(steps))]


def state_hash(engine, portfolio):
    text = repr([(e.ts, e.kind, sorted(e.data.items())) for e in engine.log])

    return hashlib.sha256((text + repr((portfolio.position, portfolio.cash))).encode()).hexdigest()[:16]
```

Chạy với 40 quote tổng hợp:

```python
engine, portfolio = build()

for ts, bid, ask in make_quotes():
    engine.publish(ts, "quote", bid=bid, ask=ask)

engine.run()
trades = [ev for ev in engine.log if ev.kind != "quote"]

for ev in trades[:4]:
    print(f"t={ev.ts:>6} us  {ev.kind:5s} side={ev.data['side']:+d} px={ev.data['px']}")

print("events:", len(engine.log), " orders+fills:", len(trades))
print("position:", portfolio.position, " cash:", portfolio.cash, " hash:", state_hash(engine, portfolio))
```

Kết quả (tất định, nên bạn sẽ thấy đúng các con số này):

```text
t=  5000 us  order side=-1 px=64001
t=  5050 us  fill  side=-1 px=64001
t=  9000 us  order side=+1 px=63999
t=  9050 us  fill  side=+1 px=63999
events: 58  orders+fills: 18
position: -1  cash: 64002  hash: b48a4b801101fed1
```

Điểm cần để ý:

- **Các thành phần nói chuyện qua sự kiện.** Sàn phát `fill` mà không hề biết portfolio tồn tại. Lời gọi trực tiếp duy nhất, từ `Strategy` sang `Risk`, là cố ý: risk phải duyệt trước khi lệnh được sinh ra.
- **Thời gian là dữ liệu.** Sàn "chờ" 50 µs bằng cách phát sự kiện tại `ts + 50`. Không có gì phải sleep, nên cả một ngày replay xong trong vài mili-giây.
- **Trường hợp trùng giờ được định nghĩa rõ.** Quote tại t=5000 chạy trước lệnh mà nó kích hoạt, vì lệnh nhận sequence number lớn hơn.

---

## 4. Message bus và pub-sub

Cặp `subscribe`/`publish` ở trên là một **message bus** tí hon. Trong **publish-subscribe** (pub-sub), bên sản xuất gửi sự kiện tới một **topic** (ở đây là loại sự kiện) và bus giao nó cho mọi bên đăng ký. Bên sản xuất và bên tiêu thụ không biết về nhau.

Lợi ích:

- **Thêm consumer và fan-out miễn phí.** Một bộ ghi dữ liệu đăng ký `fill` và `quote` mà không cần sửa gateway hay feed.
- **Thay được nguồn phát.** Portfolio không quan tâm `fill` đến từ bộ mô phỏng hay từ ExecutionReport của FIX (bài 11).

Cái giá phải trả: luồng điều khiển khó theo dõi hơn, vì câu hỏi "ai xử lý cái này?" được quyết định lúc chạy. Một handler ném exception có thể làm hỏng vòng lặp của tất cả. Và thứ tự chỉ chắc chắn tới mức bus hứa: trong một process bạn có thứ tự toàn phần; qua nhiều máy, thường chỉ có thứ tự **theo topic hoặc theo key**.

Bus có nhiều cỡ: từ ring buffer trong process (nano-giây, bài 9), qua bộ nhớ chia sẻ giữa các process (Aeron IPC, Chronicle Queue), tới mạng (Aeron qua UDP, multicast, Kafka, NATS), từ micro-giây tới mili-giây.

---

## 5. Lõi đơn luồng, tất định

Mẫu thiết kế mạnh nhất trong giao dịch độ trễ thấp là **lõi đơn luồng** (single-threaded core). Một thread sở hữu toàn bộ trạng thái giao dịch (sổ lệnh, vị thế, lệnh đang mở, hạn mức) và xử lý từng sự kiện một. Các thread khác chỉ làm I/O: giải mã gói tin rồi đẩy sự kiện vào qua hàng đợi, hoặc lấy lệnh ra và gửi đi.

Vì sao chỉ một thread:

- **Không có lock trên hot path.** Một chủ sở hữu nghĩa là không data race, không tranh chấp (bài 9).
- **Tất định.** Cùng sự kiện đầu vào, cùng thứ tự, cho ra đúng cùng một kết quả, nên mọi bug đều thành test case tái hiện được.
- **Đủ nhanh.** Bài viết năm 2011 của Martin Fowler về kiến trúc LMAX ghi nhận bộ xử lý business logic đơn luồng của họ đạt khoảng 6 triệu lệnh mỗi giây.

Tính tất định rất dễ mất. Các chỗ rò rỉ thường gặp:

| Chỗ rò rỉ | Cách sửa |
|---|---|
| Đọc đồng hồ thật (`time.time()`, `datetime.now()`) trong logic | Dùng timestamp của sự kiện, hoặc một đồng hồ do vòng lặp đẩy tới |
| Số ngẫu nhiên không seed | Lấy seed từ cấu hình và ghi log seed |
| Thứ tự duyệt của container dựa trên hash | Sắp xếp, hoặc dùng container giữ thứ tự chèn |
| Nhiều thread tranh nhau đẩy vào lõi | Gắn sequence cho mọi đầu vào ngay tại rìa |
| Gọi database hoặc REST API trong lúc xử lý | Biến phản hồi thành một sự kiện được ghi journal |

Rò rỉ do thứ tự hash hay làm người dùng Python bất ngờ. Hash của chuỗi được ngẫu nhiên hoá theo từng process (`PYTHONHASHSEED`), nên một `set` các mã có thể duyệt theo thứ tự khác nhau ở mỗi process:

```python
import os
import subprocess
import sys

code = 'print(list({"BTCUSDT", "ETHUSDT", "SOLUSDT", "XRPUSDT"}))'

for seed in ["1", "2"]:
    env = dict(os.environ, PYTHONHASHSEED=seed)   # each new process normally gets a random seed
    out = subprocess.run([sys.executable, "-c", code], env=env, capture_output=True, text=True)
    print(f"process with seed {seed}:", out.stdout.strip())

print("sorted, any process:", sorted({"BTCUSDT", "ETHUSDT", "SOLUSDT", "XRPUSDT"}))
```

```text
process with seed 1: ['BTCUSDT', 'XRPUSDT', 'ETHUSDT', 'SOLUSDT']
process with seed 2: ['XRPUSDT', 'ETHUSDT', 'SOLUSDT', 'BTCUSDT']
sorted, any process: ['BTCUSDT', 'ETHUSDT', 'SOLUSDT', 'XRPUSDT']
```

Chiến lược gửi lệnh trong lúc duyệt một set có thể gửi theo thứ tự khác khi replay, làm đổi vị trí trong hàng đợi của sàn và kết quả khớp. Hãy sắp xếp trước.

> **Góc phỏng vấn:** "Vì sao lại làm engine giao dịch đơn luồng trên máy 32 nhân?" Logic nhỏ và nằm sẵn trong cache, nên một thread là nhanh; lock và việc cache line bị chuyền qua lại giữa các nhân tốn hơn cái được; tính tất định cho phép replay. Song song hoá nằm quanh lõi (feed, gateway, logging) hoặc qua nhiều lõi độc lập (mỗi lõi một nhóm mã).

---

## 6. Event sourcing và replay

**Event sourcing** lưu chuỗi sự kiện chứ không chỉ trạng thái hiện tại. Trạng thái (vị thế, tiền mặt, lệnh đang mở) là một hàm của log sự kiện: cho các sự kiện chạy lại qua cùng các handler là dựng lại được nó. Log này gọi là **journal**.

Cái gì phải vào journal? Mọi thứ đi qua ranh giới **vào** lõi tất định: market data, ack và reject của lệnh, khớp lệnh, timer, thay đổi cấu hình, lệnh của người vận hành. Lệnh gửi đi thì không cần cho replay, vì lõi tự sinh lại chúng (bạn vẫn lưu chúng để kiểm toán).

Demo dưới đây chạy hệ thống ở chế độ "live" và ghi quote cùng fill thành các dòng JSON. Sau đó nó dựng một lõi mới với cùng code strategy, risk và portfolio nhưng **không có sàn**, rồi cho nó đọc journal. Lúc này fill đến từ journal, giống hệt sau một phiên thật. Nối đoạn này vào file ở mục 3:

```python
import json

# Live run: SimExchange stands in for the venue. Every event that crosses the
# boundary INTO the core (quotes from the feed, fills from the venue) is journaled.
journal = []
engine, portfolio = build()

for kind in ("quote", "fill"):
    engine.subscribe(kind, lambda ev: journal.append(json.dumps([ev.ts, ev.kind, ev.data])))

for ts, bid, ask in make_quotes():
    engine.publish(ts, "quote", bid=bid, ask=ask)

engine.run()

# Replay: same Strategy, Risk and Portfolio code, NO exchange. Fills come from the journal.
replay, replay_portfolio = build(with_exchange=False)

for line in journal:
    ts, kind, data = json.loads(line)
    replay.publish(ts, kind, **data)

replay.run()
print("journal lines:", len(journal))
print("live  :", state_hash(engine, portfolio), (portfolio.position, portfolio.cash))
print("replay:", state_hash(replay, replay_portfolio), (replay_portfolio.position, replay_portfolio.cash))
```

```text
journal lines: 49
live  : b48a4b801101fed1 (-1, 64002)
replay: b48a4b801101fed1 (-1, 64002)
```

Hash giống nhau nghĩa là bản replay ra cùng quyết định, cùng thứ tự và tới cùng trạng thái. Điều đó cho bạn:

- **Debug:** replay tới sự kiện ngay trước sự cố rồi đi từng bước.
- **Khôi phục:** dựng lại trạng thái sau khi crash; **snapshot** định kỳ giúp việc này nhanh (nạp snapshot gần nhất, chỉ replay các sự kiện sau đó).
- **Kiểm toán và phát hành an toàn:** chỉ ra chính xác đầu vào đứng sau mọi lệnh, và so đầu ra của bản build mới trên cùng journal trước khi deploy.

> **Tự thử:** Trong `Strategy.on_quote`, return sớm khi `time.time_ns() // 1000 % 2 == 1` (micro-giây lẻ). Chạy replay vài lần. Hash sẽ khác nhau: bản replay gửi những lệnh khác, dù vị thế cuối vẫn khớp vì fill lấy từ journal. Logic đọc đồng hồ thật thì không replay được.

LMAX đã làm thiết kế này trở nên phổ biến: sự kiện đầu vào được ghi journal và nhân bản sang máy dự phòng **trước khi** business logic nhìn thấy chúng, nên máy dự phòng replay cùng journal, giữ cùng trạng thái và có thể tiếp quản.

---

## 7. Cùng một code cho backtest và live

Khi chiến lược chỉ phản ứng với sự kiện, backtest và live chỉ khác nhau ở **sự kiện đến từ đâu và lệnh đi đâu**. Đặt những khác biệt đó sau các adapter nhỏ:

| Mối quan tâm | Adapter backtest | Adapter live |
|---|---|---|
| Market data | Đọc file lịch sử, phát thành sự kiện | Feed handler giải mã WebSocket/ITCH, phát sự kiện |
| Đồng hồ | Nhảy tới timestamp của từng sự kiện | Giờ thật, gắn tại rìa |
| Khớp lệnh | Bộ mô phỏng với fill model (độ trễ, vị trí hàng đợi, phí) | Gateway nói FIX/REST, biến report thành fill |

Strategy, risk và portfolio là cùng các class ở cả hai bên, nên loại bỏ được nguồn chênh lệch backtest-live lớn nhất: hai bản cài đặt cho cùng một ý tưởng. Phần còn lại là sai số của mô hình (fill quá lạc quan, độ trễ sai), và cái đó đo được: cho market data trong journal live chạy qua bộ mô phỏng, rồi so fill mô phỏng với fill thật.

> **Hiểu lầm thường gặp:** "Backtest hướng sự kiện chỉ là backtest vector hoá chạy chậm." Backtest NumPy vector hoá có thể nhanh hơn 100 lần, nhưng nó khó diễn tả tự nhiên lệnh đang trên đường đi, khớp một phần hay hạn mức phụ thuộc vị thế. Hãy sàng lọc ý tưởng bằng vector hoá, rồi kiểm chứng những ý tưởng còn lại trong engine cũng dùng để chạy live (bài 34).

---

## 8. Idempotency: sống sót qua bản trùng

Hệ thống truyền message có ba mức bảo đảm giao nhận:

- **At most once:** có thể mất, không bao giờ trùng.
- **At least once:** không mất, nhưng có thể trùng (gửi lại sau khi kết nối lại, thử lại sau timeout).
- **Exactly once:** nói chung không đạt được ở tầng truyền tải. Cái đạt được là **hiệu ứng exactly-once**: giao nhận at-least-once cộng với handler **idempotent**.

Handler **idempotent** nếu áp dụng một sự kiện hai lần cho kết quả như áp dụng một lần. Mẹo thường dùng là mỗi sự kiện có một id duy nhất, kèm bản ghi các id đã áp dụng. Fill có sẵn id đó: execution id (tag FIX 17, ExecID, ở bài 11).

```python
class Portfolio:
    def __init__(self, idempotent):
        self.position, self.seen, self.idempotent = 0, set(), idempotent

    def on_fill(self, fill):
        if self.idempotent and fill["exec_id"] in self.seen:
            return                                  # already applied: ignore the redelivery

        self.seen.add(fill["exec_id"])
        self.position += fill["side"] * fill["qty"]


fills = [{"exec_id": "E1", "side": +1, "qty": 100}, {"exec_id": "E2", "side": +1, "qty": 50},
         {"exec_id": "E3", "side": -1, "qty": 30}]
delivered = fills[:2] + fills + fills[2:]   # reconnect after E2, venue replays from E1

for idempotent in (False, True):
    portfolio = Portfolio(idempotent)

    for f in delivered:
        portfolio.on_fill(f)

    print(f"idempotent={idempotent!s:5s} position = {portfolio.position}")

print("true position            =", sum(f["side"] * f["qty"] for f in fills))
```

```text
idempotent=False position = 240
idempotent=True  position = 120
true position            = 120
```

Không lọc trùng thì vị thế là 240 thay vì 120, và từ đó risk, hedge và PnL đều sai.

Chiều ngược lại cũng vậy: một lệnh cần **client order id** giữ nguyên qua các lần thử lại, để sàn nào đã nhận rồi sẽ từ chối bản trùng thay vì mở lệnh thứ hai. Giữ tập id đã thấy có giới hạn (theo ngày giao dịch hoặc theo phiên), dựng lại nó từ journal sau khi khởi động lại, và chịu được thứ tự lạ, ví dụ ack huỷ lệnh đến trước ack lệnh mới.

---

## 9. Back-pressure: khi sự kiện đến nhanh hơn khả năng xử lý

Market data đến theo từng đợt: lúc mở cửa hoặc sau một tin nóng, tốc độ có thể tăng 10 đến 100 lần. Nếu lõi chậm hơn feed, hàng đợi đầu vào phình ra, và mọi sự kiện phải chờ sau phần tồn đọng.

**Back-pressure** là cách hệ thống xử lý một consumer chậm hơn producer:

| Chính sách | Điều gì xảy ra | Hợp với |
|---|---|---|
| **Chặn** producer | Producer chờ tới khi có chỗ | Các tầng nội bộ bạn kiểm soát; không bao giờ dùng cho feed handler UDP, vì sẽ mất gói |
| **Bỏ** | Sự kiện mới hoặc cũ nhất bị vứt | Telemetry, không bao giờ cho fill |
| **Gộp** (conflate) | Chỉ giữ giá trị mới nhất theo key | Quote và top of book: chỉ cái mới nhất có ý nghĩa |
| **Cắt tải / dừng** | Ngừng giao dịch, huỷ lệnh đang treo | Phương án cuối: không có dữ liệu còn hơn dữ liệu cũ |

Mô phỏng dưới đây đẩy quote của ba mã với trung bình 3 quote mỗi tick vào một lõi xử lý được 2 quote mỗi tick, trong 2.000 tick, rồi báo độ dài hàng đợi lớn nhất và **tuổi** ở phân vị 99 của các quote mà lõi thực sự xử lý:

```python
from collections import OrderedDict, deque

import numpy as np

arrivals = np.random.default_rng(42).poisson(3, size=2_000)   # quotes per tick; the core handles 2


def simulate(policy, cap=50):
    q = OrderedDict() if policy == "conflate" else deque()
    ages, max_len, lost = [], 0, 0

    for t, n in enumerate(arrivals):
        for i in range(n):
            sym = ("BTC", "ETH", "SOL")[i % 3]

            if policy == "conflate":
                lost += sym in q
                q[sym] = t                    # overwrite the stale quote, keep its queue slot
            elif policy == "drop" and len(q) >= cap:
                lost += 1                     # drop the newest arrival
            else:
                q.append(t)

        max_len = max(max_len, len(q))

        for _ in range(min(2, len(q))):
            born = q.popitem(last=False)[1] if policy == "conflate" else q.popleft()
            ages.append(t - born)

    return max_len, np.percentile(ages, 99), lost


for policy in ["unbounded", "drop", "conflate"]:
    max_len, p99_age, lost = simulate(policy)
    print(f"{policy:9s} max queue {max_len:5d}  p99 age {p99_age:4.0f} ticks  dropped/merged {lost}")
```

```text
unbounded max queue  1932  p99 age  645 ticks  dropped/merged 0
drop      max queue    50  p99 age   24 ticks  dropped/merged 1882
conflate  max queue     3  p99 age    1 ticks  dropped/merged 2183
```

Hàng đợi không giới hạn không mất gì, nhưng lõi giao dịch trên quote đã cũ hàng trăm tick. Bỏ bớt thì giới hạn được tuổi nhưng lại vứt đi dữ liệu mới nhất. Gộp chỉ giữ một quote đang chờ cho mỗi mã: hàng đợi không bao giờ quá 3 và dữ liệu chỉ cũ khoảng một tick. Chỉ dữ liệu dạng snapshot mới gộp được; fill, ack và trade phải đến đầy đủ, và nếu hàng đợi của chúng tràn thì hãy dừng giao dịch.

> **Góc phỏng vấn:** "Chiến lược của bạn bị tụt lại sau feed lúc mở cửa. Bạn làm gì?" Đo trước: tuổi của sự kiện lúc xử lý, độ sâu hàng đợi, thời gian của handler. Sau đó gộp market data theo mã, để lệnh và fill đi một đường riêng không mất mát, làm handler rẻ hơn, chia mã ra nhiều nhân, và thêm kill switch khi tuổi sự kiện vượt ngưỡng.

---

## 10. Kafka so với hàng đợi trong process

**Apache Kafka** là một log phân tán, có nhân bản, chỉ ghi nối thêm. Bản ghi đi vào các **topic** chia thành **partition**; thứ tự được giữ trong một partition, và một key (ví dụ account id) giữ mọi sự kiện của key đó trong cùng một partition. Các consumer trong một **consumer group** chia nhau partition và theo dõi **offset**, nên có thể đọc lại từ bất kỳ điểm nào trong thời gian lưu giữ. Kafka 4.0 (tháng 3/2025) chỉ chạy ở chế độ KRaft, không còn ZooKeeper. Từ Kafka 3.0, producer mặc định là idempotent, và transaction cho hiệu ứng exactly-once với vòng consume-process-produce nằm trong Kafka.

| | Hàng đợi trong process | Kafka |
|---|---|---|
| Độ trễ | Nano-giây tới khoảng một micro-giây | Thường vài mili-giây đầu-cuối, đuôi cao hơn |
| Độ bền | Mất theo process, trừ khi ghi journal | Nhân bản, giữ trong thời gian lưu giữ |
| Replay | Chỉ từ journal của bạn | Có sẵn: đặt lại offset |
| Thứ tự | Toàn phần | Theo partition |
| Vận hành | Không có gì | Một cluster phải chạy và nâng cấp |

Quy tắc kinh nghiệm:

- **Hot path** (feed, chiến lược, risk, gateway): hàng đợi trong process hoặc bộ nhớ chia sẻ, không bao giờ là Kafka. Một mili-giây dài hơn tuổi thọ của nhiều cơ hội giao dịch.
- **Phát ra phần còn lại của công ty** (fill tới PnL, vị thế tới dashboard, dữ liệu tới kho lưu trữ, kiểm toán): Kafka rất hợp; độ bền và replay quan trọng hơn micro-giây.
- **Truyền nhanh giữa các máy:** Aeron (UDP unicast/multicast) hoặc multicast của chính sàn.

> **Hiểu lầm thường gặp:** "Kafka cho exactly-once rồi, nên handler không cần idempotent." Bảo đảm của Kafka chỉ phủ việc đọc và ghi vào Kafka bên trong một transaction. Hiệu ứng bên ngoài, như gửi lệnh hay cập nhật database, vẫn xảy ra at-least-once trừ khi các handler đó idempotent.

---

## 11. Phác thảo một hệ thống giao dịch hướng sự kiện

Một thiết kế bạn có thể vẽ trong buổi phỏng vấn system design:

```text
  venue feeds (UDP multicast / WebSocket)
          |
   [feed handlers]  decode, normalise, stamp receive time, sequence
          |  (ring buffer, conflated per symbol)
          v
  +-------------------- deterministic core (1 thread) -------------------+
  |  journal-in --> book builder --> strategy --> risk --> order manager |
  |                     ^                                       |        |
  |                     +------------ fills, acks --------------+        |
  +----------------------------------------------------------------------+
          |  (ring buffer, lossless)                ^
          v                                         | fills, acks (journaled)
   [order gateways]  FIX / REST / OUCH  ------------+
          |
     venues
   side outputs --> [publisher] --> Kafka --> PnL, risk dashboard, storage, audit
```

Đi qua sơ đồ:

1. **Rìa là các thread; lõi là một thread** nắm toàn bộ trạng thái. Feed handler và gateway lo I/O và giao thức (bài 10, 11).
2. **Mọi đầu vào đều được gắn sequence và ghi journal** để replay, nhân bản sang máy dự phòng và kiểm toán.
3. **Market data có thể gộp; fill và ack phải không mất mát.**
4. **Risk chạy đồng bộ bên trong lõi.** Hạn mức cứng (vị thế tối đa, cỡ lệnh, khung giá, tốc độ gửi lệnh) không thể bị bỏ qua.
5. **Idempotency ở cả hai rìa:** client order id cho lệnh đi, exec id cho fill về.
6. **Consumer chậm nằm ngoài hot path;** một publisher chuyển đầu ra sang Kafka.
7. **Kế hoạch khi hỏng:** nạp snapshot gần nhất, replay journal, đối chiếu lệnh đang mở với từng sàn, rồi mới chạy tiếp. Một watchdog huỷ lệnh đang treo nếu lõi ngừng gửi heartbeat.
8. **Mở rộng bằng cách chia shard:** mỗi lõi một nhóm mã, với risk toàn công ty nằm phía trên.

---

## 12. Bài tập thực hành

### Bài 1 — Đếm thiệt hại

Fill đến lần lượt: E1 mua 100, E2 bán 40. Sau khi kết nối lại, sàn gửi lại E1 và E2. Portfolio ngây thơ hiển thị bao nhiêu, và con số đúng là gì?

**Đáp án:** Ngây thơ: 100 − 40 + 100 − 40 = 120. Đúng: 100 − 40 = 60. Lọc trùng theo exec id để ra 60.

### Bài 2 — Cũ đến mức nào?

Quote đến đúng 3 cái mỗi tick, lõi xử lý đúng 2 cái mỗi tick, hàng đợi FIFO không giới hạn và bắt đầu rỗng. Quote được xử lý ở tick 1.500 cũ khoảng bao nhiêu?

**Đáp án:** Khoảng 500 tick. Tới tick t, lõi đã xử lý khoảng 2t quote: chính là các quote đến trước tick 2t/3. Vậy quote hiện tại cũ khoảng t/3 = 500 tick, và tuổi còn tiếp tục tăng chừng nào quá tải còn kéo dài.

### Bài 3 — Tìm chỗ rò rỉ

Một handler chiến lược (a) lưu `datetime.now()` cho mỗi tín hiệu, (b) tính khối lượng lệnh bằng `random.random()` không seed, (c) duyệt `self.symbols`, một `set` của Python, để gửi lệnh, (d) đọc giá từ `ev.data["ask"]`. Cái nào làm hỏng replay?

**Đáp án:** (a), (b) và (c). Dùng `ev.ts` thay cho đồng hồ thật; seed bộ sinh số từ cấu hình và ghi log seed; duyệt `sorted(self.symbols)`. (d) thì ổn: sự kiện mang sẵn dữ liệu.

### Bài 4 — Chọn cách truyền

Chọn hàng đợi trong process, Kafka, hay Aeron/multicast cho: (1) feed handler tới chiến lược trong cùng process, (2) fill tới PnL, kho dữ liệu và bộ phận tuân thủ, (3) quote giữa hai server colo trong vài micro-giây.

**Đáp án:** (1) Hàng đợi trong process hoặc ring buffer. (2) Kafka: bền, replay được, nhiều consumer, và mili-giây không quan trọng. (3) Aeron qua UDP hoặc multicast; Kafka quá chậm.

### Bài 5 — Cái gì vào journal?

Để replay một ngày live, cái nào phải ghi journal: quote, ack lệnh, fill, lệnh mà lõi đã gửi, timer, một thay đổi hạn mức rủi ro do người vận hành làm lúc trưa?

**Đáp án:** Tất cả trừ các lệnh mà lõi đã gửi: đó là đầu ra mà lõi tự sinh lại (vẫn giữ chúng để kiểm toán và để kiểm tra bản replay).

### Bài 6 — Tần suất snapshot

Một ngày có 50 triệu sự kiện trong journal trải trên 6,5 giờ, và replay chạy với tốc độ 2 triệu sự kiện mỗi giây. Thời gian khởi động lại tệ nhất là bao lâu nếu không có snapshot? Nếu snapshot mỗi giờ?

**Đáp án:** Không snapshot: 50 triệu / 2 triệu = 25 giây. Mỗi giờ: tối đa một giờ sự kiện, 50 triệu / 6,5 ≈ 7,7 triệu, tức khoảng 3,8 giây cộng thời gian nạp snapshot.

---

## 13. Tóm tắt

- Hệ thống hướng sự kiện biến mọi đầu vào (market data, tín hiệu, lệnh, fill, timer) thành sự kiện bất biến có timestamp, được một vòng lặp xử lý theo thứ tự xác định.
- Pub-sub tách producer khỏi consumer, đổi lại luồng điều khiển khó theo dõi hơn và thứ tự yếu hơn khi qua nhiều máy.
- Lõi đơn luồng tất định nắm toàn bộ trạng thái giao dịch: không lock, hành vi tái hiện được, đủ nhanh. Giữ tính tất định bằng event time, số ngẫu nhiên có seed, duyệt có sắp xếp và gắn sequence tại rìa.
- Event sourcing ghi journal mọi đầu vào, nên replay dựng lại đúng trạng thái; adapter giúp backtest và live dùng chung code chiến lược.
- Giao nhận là at-least-once: làm handler idempotent bằng exec id cho fill và client order id ổn định cho lệnh.
- Xử lý quá tải có chủ đích: gộp quote, giữ fill không mất mát, dừng khi dữ liệu quá cũ.
- Kafka là log bền, replay được, dùng để phát ra toàn công ty, đo bằng mili-giây; hot path dùng hàng đợi trong process hoặc bộ nhớ chia sẻ.

### Thuật ngữ chính

| Thuật ngữ | Ý nghĩa |
|---|---|
| Sự kiện (event) | Bản ghi bất biến rằng một việc đã xảy ra tại một thời điểm |
| Event time / processing time | Lúc việc xảy ra so với lúc code của bạn xử lý nó |
| Pub-sub | Producer phát vào topic; mọi subscriber đều nhận được sự kiện |
| Lõi tất định | Một thread nắm trạng thái; cùng đầu vào cho cùng đầu ra |
| Event sourcing / journal | Lưu log sự kiện; dựng lại trạng thái bằng cách replay |
| Handler idempotent | Áp dụng một sự kiện hai lần bằng áp dụng một lần |
| Back-pressure | Cách xử lý consumer chậm hơn producer |
| Gộp (conflation) | Chỉ giữ giá trị đang chờ mới nhất cho mỗi key |
| Partition / offset (Kafka) | Phân mảnh có thứ tự của một topic / vị trí của consumer trong đó |

### Đọc thêm

- Martin Fowler, "The LMAX Architecture" (2011).
- Martin Kleppmann, *Designing Data-Intensive Applications*: log, event sourcing và các bảo đảm giao nhận.
- Aeron (github.com/real-logic/aeron) và NautilusTrader, một engine mã nguồn mở chạy cùng code chiến lược cho cả backtest lẫn live.

**Bài tiếp theo:** Giai đoạn 2 bắt đầu với xác suất và phân phối (bài 13): phần toán để suy luận về lợi nhuận, đuôi dày và rủi ro.
