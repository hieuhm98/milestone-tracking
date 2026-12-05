# Dự án: Backtester hướng sự kiện và Paper Trading trên AWS

## 1. Bạn sẽ xây gì và vì sao

Dự án cuối khoá này gom cả khoá học lại: một **backtester hướng sự kiện** (event-driven) nhỏ, mà code chiến lược, rủi ro và danh mục chạy **không cần sửa** trong một dịch vụ **paper trading** (giao dịch giả lập, không dùng tiền thật) trên AWS. Người phỏng vấn thích dự án này vì nó đi trọn vòng: thu thập dữ liệu, kiểm tra ý tưởng một cách trung thực, thêm kiểm soát rủi ro, triển khai, giám sát, và giải thích vì sao kết quả paper khác backtest.

Hãy chờ những câu như "Bạn chặn look-ahead bias thế nào? Làm sao biết paper trading khớp với backtest?" Các đoạn code ở mục 4–9 ghép lại thành **một file Python**, chạy từ trên xuống (khoảng 6 giây trên laptop), trên dữ liệu mô phỏng từ `np.random.default_rng(42)`, không gọi mạng.

Đây là **hướng dẫn dự án**, không phải một codebase hoàn chỉnh: kiến trúc, các mốc, các lớp lõi và bài test chứng minh chúng chạy đúng. Phần "keo dán" (client WebSocket, Dockerfile, dashboard) là phần bạn tự viết.

> **Không phải lời khuyên đầu tư.** Chiến lược ở đây là bài tập kỹ thuật và thống kê trên giá mô phỏng. Backtest không phải lời hứa; tiền thật cần giới hạn rủi ro, khối lượng nhỏ và kill switch.

---

## 2. Kiến trúc trên AWS

```text
 exchange WS --> collector (ECS) --> S3 Parquet lake --> backtests (laptop or AWS Batch)

 exchange WS --> paper trader (ECS):
                 feed -> strategy -> risk -> paper broker --> testnet / paper API
                  |                                ^               |
                  | metrics                        +---- fills ----+
                  v
                 Prometheus -> Grafana,  CloudWatch heartbeat alarm

 (everything in one AWS region, close to the venue)
```

| Thành phần | Nhiệm vụ | Liên quan trong khoá |
|---|---|---|
| Collector | WebSocket của sàn → bar và trade, kết nối lại có backoff | Chủ đề 11, 37 |
| Data lake | Parquet trên S3 chia theo ngày và mã; DuckDB, có thể thêm ClickHouse | Chủ đề 33 |
| Backtester | Phát lại dữ liệu trong lake qua lõi sự kiện | Chủ đề 34–36 |
| Paper trader | Dữ liệu live đi vào **cùng** code chiến lược, rủi ro và danh mục | Chủ đề 37 |
| Giám sát | Metric, dashboard, cảnh báo, kill switch | Chủ đề 38 |

**Paper trade ở đâu (tính tới cuối 2026; các sàn thay đổi điều này thường xuyên, hãy kiểm tra tài liệu của họ):**

- **Binance**: Spot Testnet (`testnet.binance.vision`), Spot Demo Mode (`demo-api.binance.com`) và demo cho USDⓈ-M futures (`demo-fapi.binance.com`).
- **Bybit**: testnet (`api-testnet.bybit.com`) và Demo Trading (`api-demo.bybit.com`), mỗi nơi có khoá API riêng.
- **Alpaca** (cổ phiếu Mỹ): `https://paper-api.alpaca.markets`, cùng API với tài khoản thật nhưng khoá riêng.

Sổ lệnh trên testnet mỏng và giá có thể khác thị trường thật, nên khớp lệnh trên testnet kiểm tra **đường ống** của bạn, không kiểm tra khả năng sinh lời.

---

## 3. Các mốc và "định nghĩa hoàn thành"

Xây theo từng lát mỏng xuyên suốt; mỗi mốc kết thúc bằng một bản demo.

| # | Mốc | Xong khi |
|---|---|---|
| M0 | Repo, công cụ | `make test` chạy trong CI; README ghi mục tiêu và những gì không làm |
| M1 | Lõi sự kiện | Unit test qua; một lần replay là **tất định** |
| M2 | Dữ liệu | Collector ghi Parquet; đếm số dòng mỗi ngày; ghi log các khoảng trống |
| M3 | Backtest | Khớp ở bar sau, phí, trượt giá; báo cáo PnL, Sharpe, drawdown |
| M4 | Rủi ro | Các giới hạn và kill switch theo drawdown, mỗi quy tắc một test |
| M5 | Paper | Cùng đường code trên testnet; so sánh backtest với paper mỗi ngày |
| M6 | Vận hành | Deploy ECS từ CI, Grafana, cảnh báo heartbeat, runbook |

Làm một bản thô cho mọi mốc trước khi đánh bóng một mốc nào; thất bại kinh điển là không bao giờ tới được M5.

> **Tự thử:** Trước khi code, viết mục README "Dự án này không làm gì" (không tiền thật, một sàn, bar 1 phút). Phạm vi đã viết ra là phạm vi bạn không trôi ra ngoài.

---

## 4. Code 1: sự kiện và bus

Một backtester **hướng sự kiện** xử lý từng sự kiện một, theo thứ tự thời gian, giống hệt hệ thống live. Một backtest **vector hoá** (một biểu thức pandas trên toàn bộ lịch sử) nhanh hơn cho nghiên cứu, nhưng dễ rò dữ liệu tương lai và không dùng lại được khi chạy live.

```python
from collections import deque
from dataclasses import dataclass


@dataclass(frozen=True)
class Bar:                 # market data event: one closed bar for one symbol
    ts: int                # minute index (a real system uses epoch ns)
    symbol: str
    close: float


@dataclass(frozen=True)
class Order:               # an order intent from the strategy
    ts: int
    symbol: str
    qty: float             # signed: + buy, - sell
    client_id: str


@dataclass(frozen=True)
class Fill:
    ts: int
    symbol: str
    qty: float
    price: float
    fee: float
    client_id: str


@dataclass(frozen=True)
class Reject:
    order: Order
    reason: str


class EventBus:
    """Single-threaded, deterministic: events are handled in publish order."""

    def __init__(self):
        self.queue, self.handlers = deque(), {}

    def subscribe(self, event_type, handler):
        self.handlers.setdefault(event_type, []).append(handler)

    def publish(self, event):
        self.queue.append(event)

    def run(self):
        while self.queue:
            event = self.queue.popleft()

            for handler in self.handlers.get(type(event), []):
                handler(event)


bus = EventBus()
bus.subscribe(Bar, lambda e: print("strategy saw", e))
bus.publish(Bar(0, "ETHUSDT", 3150.0))
bus.run()
```

```text
strategy saw Bar(ts=0, symbol='ETHUSDT', close=3150.0)
```

Dataclass **frozen** nghĩa là không handler nào sửa được sự kiện mà handler sau sẽ thấy. Một hàng đợi trên một luồng nghĩa là cùng đầu vào luôn cho cùng đầu ra: chính **tính tất định** đó làm backtest dễ debug và so sánh được với paper trading. Mỗi lệnh mang khối lượng có dấu và một **client id**, dùng để đối soát với sàn và làm cho việc gửi lại an toàn (idempotent, chủ đề 37).

---

## 5. Code 2: nạp dữ liệu vào lake Parquet

Trong production, collector ghi các bar 1 phút đã đóng từ WebSocket. Ở đây ta mô phỏng mười ngày của hai tài sản: `AAA` là bước ngẫu nhiên, còn `BBB` đi theo `1.2 × AAA` trên giá log cộng một **spread hồi quy về trung bình**, đúng thứ mà chiến lược pairs mong tìm thấy. Dữ liệu được ghi vào dataset Parquet **chia partition kiểu hive** (thư mục `date=.../symbol=...`), đúng bố cục bạn sẽ dùng trên S3.

```python
import duckdb
import numpy as np
import pandas as pd
import pyarrow as pa
import pyarrow.dataset as ds

rng = np.random.default_rng(42)
n = 10 * 1440                                     # 10 days of 1-minute bars

log_x = np.log(100) + np.cumsum(rng.normal(0, 0.0007, n))
spread = np.zeros(n)

for t in range(1, n):                             # mean-reverting spread (OU-like)
    spread[t] = 0.995 * spread[t - 1] + rng.normal(0, 0.0004)

log_y = np.log(50) + 1.2 * (log_x - np.log(100)) + spread
ts = pd.date_range("2026-11-02", periods=n, freq="min", tz="UTC")
bars = pd.concat([
    pd.DataFrame({"ts": ts, "symbol": "AAA", "close": np.exp(log_x)}),
    pd.DataFrame({"ts": ts, "symbol": "BBB", "close": np.exp(log_y)}),
])
bars["date"] = bars["ts"].dt.strftime("%Y-%m-%d")

ds.write_dataset(pa.Table.from_pandas(bars, preserve_index=False), "lake/bars",
                 format="parquet", partitioning=["date", "symbol"],
                 partitioning_flavor="hive", existing_data_behavior="overwrite_or_ignore")

print(duckdb.sql("""
    SELECT symbol, count(*) AS bars, round(min(close), 2) AS lo, round(max(close), 2) AS hi
    FROM read_parquet('lake/bars/*/*/*.parquet', hive_partitioning = true)
    GROUP BY symbol ORDER BY symbol
""").fetchall())
```

```text
[('AAA', 14400, 87.05, 100.38), ('BBB', 14400, 42.27, 50.46)]
```

Lake có 20 file (10 ngày × 2 mã). DuckDB chỉ đọc những partition mà truy vấn cần, và cùng câu SQL đó chạy được trên đường dẫn `s3://` với extension `httpfs`. Trong production, ghi file theo giờ hoặc ngày (không phải theo từng message), giữ cả trade thô, và ghi log các **khoảng trống** sau khi kết nối lại thay vì lặng lẽ điền giá trước vào.

> **Hiểu lầm thường gặp:** "Bar 1 phút từ sàn là sạch." Collector mất message khi kết nối lại, sàn có giờ bảo trì, và timestamp có thể là thời điểm sự kiện hoặc thời điểm nhận. Hãy lưu thời điểm sự kiện của sàn kèm thời điểm nhận bên cạnh, và kiểm tra số dòng mỗi ngày.

---

## 6. Code 3: chiến lược — pairs trading

Ý tưởng lấy từ chủ đề 29: nếu `log(BBB) - beta × log(AAA)` hồi quy về trung bình, hãy bán spread khi nó bị kéo căng lên cao và mua khi nó bị kéo xuống thấp.

```python
import numpy as np


class PairsStrategy:
    """Trade the spread log(y) - beta*log(x) - alpha when its z-score is stretched."""

    def __init__(self, bus, y, x, lookback=600, entry_z=2.0, exit_z=0.5, notional=10_000):
        self.bus, self.y, self.x = bus, y, x
        self.lookback, self.entry_z, self.exit_z, self.notional = lookback, entry_z, exit_z, notional
        self.logp = {y: [], x: []}
        self.last = {}
        self.target = 0                  # +1 long spread, -1 short spread, 0 flat
        self.pos = {y: 0.0, x: 0.0}      # what we have asked for so far
        self.seq = 0
        bus.subscribe(Bar, self.on_bar)
        bus.subscribe(Reject, self.on_reject)

    def on_reject(self, rej):                                # risk said no: undo our belief
        self.pos[rej.order.symbol] -= rej.order.qty

    def on_bar(self, bar):
        self.last[bar.symbol] = bar.close
        self.logp[bar.symbol].append(np.log(bar.close))
        ly, lx = self.logp[self.y], self.logp[self.x]

        if len(ly) != len(lx) or len(ly) < self.lookback:   # wait for both legs + history
            return

        wy, wx = np.array(ly[-self.lookback:]), np.array(lx[-self.lookback:])
        beta, alpha = np.polyfit(wx, wy, 1)                  # hedge ratio by OLS
        spread = wy - beta * wx - alpha
        z = (spread[-1] - spread.mean()) / spread.std()

        if self.target == 0 and abs(z) > self.entry_z:
            self.target = -1 if z > 0 else 1                 # sell the rich leg
        elif self.target != 0 and abs(z) < self.exit_z:
            self.target = 0

        want_y = self.target * self.notional / self.last[self.y]
        want_x = -self.target * beta * self.notional / self.last[self.x]

        for sym, want in ((self.y, want_y), (self.x, want_x)):
            delta = want - self.pos[sym]

            if abs(delta) * self.last[sym] > 50:             # skip tiny rebalances
                self.seq += 1
                self.pos[sym] = want
                self.bus.publish(Order(bar.ts, sym, delta, f"pairs-{self.seq:05d}"))
```

Trên mỗi bar `BBB`, khi cả hai chân đã có đủ `lookback` phút lịch sử, chiến lược ước lượng `log(y) = alpha + beta × log(x)` bằng bình phương tối thiểu (`beta` là **tỉ lệ phòng hộ** — hedge ratio), tính **z-score** của spread, vào lệnh khi `|z| > entry_z` (bán spread nếu `z > 0`) và thoát khi `|z| < exit_z`. Mục tiêu được đổi thành `notional` đô la của `y` và `beta × notional` của `x` ở phía ngược lại, với một `Order` cho mỗi thay đổi trên $50.

Chiến lược chỉ biết những gì nó đã **yêu cầu** (`self.pos`); vị thế thật nằm trong danh mục, được dựng từ các lệnh khớp. Khi nhận sự kiện `Reject`, nó hoàn tác niềm tin của mình.

---

## 7. Code 4: danh mục, giới hạn rủi ro và kill switch

**Danh mục** (portfolio) biến các lệnh khớp thành vị thế, tiền mặt và phí. **Bộ quản lý rủi ro** nằm giữa chiến lược và broker, và là thành phần duy nhất được gọi `broker.submit`.

```python
class Portfolio:
    def __init__(self, bus):
        self.cash, self.pos, self.px, self.fees = 0.0, {}, {}, 0.0
        bus.subscribe(Bar, lambda b: self.px.__setitem__(b.symbol, b.close))
        bus.subscribe(Fill, self.on_fill)

    def on_fill(self, f):
        self.pos[f.symbol] = self.pos.get(f.symbol, 0.0) + f.qty
        self.cash -= f.qty * f.price + f.fee
        self.fees += f.fee

    def gross(self, extra_symbol=None, extra_qty=0.0):
        pos = dict(self.pos)
        pos[extra_symbol] = pos.get(extra_symbol, 0.0) + extra_qty

        return sum(abs(q) * self.px.get(s, 0.0) for s, q in pos.items() if s)

    def equity(self):
        return self.cash + sum(q * self.px[s] for s, q in self.pos.items())


class RiskManager:
    """Pre-trade checks plus a drawdown kill switch that leaves only reduce-only orders."""

    def __init__(self, bus, broker, portfolio, max_order=25_000, max_gross=40_000, max_dd=1_500):
        self.bus, self.broker, self.pf = bus, broker, portfolio
        self.max_order, self.max_gross, self.max_dd = max_order, max_gross, max_dd
        self.peak, self.killed, self.rejected = 0.0, False, 0
        bus.subscribe(Order, self.on_order)

    def on_order(self, o):
        px = self.pf.px[o.symbol]
        reduces = abs(self.pf.pos.get(o.symbol, 0.0) + o.qty) < abs(self.pf.pos.get(o.symbol, 0.0))
        too_big = abs(o.qty) * px > self.max_order
        too_gross = self.pf.gross(o.symbol, o.qty) > self.max_gross

        if (self.killed and not reduces) or too_big or too_gross:
            self.rejected += 1
            self.bus.publish(Reject(o, "kill switch" if self.killed else "limit"))
        else:
            self.broker.submit(o)

    def on_equity(self, equity):
        self.peak = max(self.peak, equity)

        if not self.killed and self.peak - equity > self.max_dd:
            self.killed = True


class StubBroker:
    def __init__(self):
        self.sent = []

    def submit(self, order):
        self.sent.append(order)


bus, broker = EventBus(), StubBroker()
pf = Portfolio(bus)
risk = RiskManager(bus, broker, pf, max_dd=1_000)
pf.px.update({"AAA": 100.0, "BBB": 50.0})
pf.pos.update({"BBB": 200.0})                        # long 200 BBB = 10,000 USD

risk.on_order(Order(1, "BBB", 600.0, "t1"))          # 30,000 USD order: too big
risk.on_equity(2_000)
risk.on_equity(900)                                  # drawdown 1,100 > 1,000: kill
risk.on_order(Order(2, "BBB", 50.0, "t2"))           # adds risk: blocked
risk.on_order(Order(3, "BBB", -200.0, "t3"))         # closes the position: allowed
print("sent:", [o.client_id for o in broker.sent], "| rejected:", risk.rejected, "| killed:", risk.killed)
```

```text
sent: ['t3'] | rejected: 2 | killed: True
```

Bài test kiểm tra từng quy tắc của chủ đề 38: lệnh $30,000 vượt `max_order`; equity rơi từ 2,000 xuống 900 kích hoạt kill switch; sau đó, lệnh làm tăng rủi ro bị chặn, nhưng lệnh **giảm** vị thế vẫn được gửi đi. Một kill switch chặn cả lệnh đóng vị thế có thể nhốt bạn trong một vị thế đang lỗ.

> **Góc phỏng vấn:** "Rủi ro nằm ở đâu trong hệ thống của bạn?" Trả lời: trong một thành phần nằm trên con đường duy nhất tới broker, kiểm tra trước mọi lệnh, test từng quy tắc, với giới hạn về cỡ lệnh, tổng mức phơi nhiễm và drawdown. Nói thêm rằng production cần cả kiểm soát phía sàn (dead man's switch hoặc giới hạn tài khoản), vì tiến trình của bạn có thể sập.

---

## 8. Code 5: broker mô phỏng và backtest

**Broker mô phỏng** quyết định giá bạn nhận được, và đó là chỗ phần lớn backtest nói dối. Quy tắc ở đây: khớp ở giá đóng cửa của bar **kế tiếp** của mã đó, không bao giờ ở bar tạo tín hiệu, cộng trượt giá và phí.

```python
class SimBroker:
    """Fills each order at the NEXT bar's close of its symbol, plus slippage and fees."""

    def __init__(self, bus, fee_bps=2.0, slip_bps=1.0):
        self.bus, self.fee, self.slip, self.pending = bus, fee_bps / 1e4, slip_bps / 1e4, []
        bus.subscribe(Bar, self.on_bar)

    def submit(self, order):
        self.pending.append(order)

    def on_bar(self, bar):
        still = []

        for o in self.pending:
            if o.symbol != bar.symbol or o.ts >= bar.ts:     # never fill on the signal's bar
                still.append(o)
                continue

            price = bar.close * (1 + self.slip if o.qty > 0 else 1 - self.slip)
            self.bus.publish(Fill(bar.ts, o.symbol, o.qty, price, abs(o.qty) * price * self.fee, o.client_id))

        self.pending = still


def build_system(bus, broker, **strategy_args):      # shared by backtest AND live
    portfolio = Portfolio(bus)
    risk = RiskManager(bus, broker, portfolio)
    PairsStrategy(bus, "BBB", "AAA", **strategy_args)

    return portfolio, risk


def run_backtest(bars, fee_bps=2.0, slip_bps=1.0, **strategy_args):
    bus = EventBus()
    broker = SimBroker(bus, fee_bps, slip_bps)       # created first: fills before signals
    portfolio, risk = build_system(bus, broker, **strategy_args)
    equity = []

    for t, sym, close in zip(bars["t"], bars["symbol"], bars["close"]):
        bus.publish(Bar(t, sym, close))

        if sym == "BBB":                             # both legs of minute t are in
            bus.run()
            equity.append(portfolio.equity())
            risk.on_equity(equity[-1])

    return np.array(equity), portfolio, risk


def report(name, equity, pf, risk, capital=20_000):
    r = np.diff(equity) / capital
    sharpe = r.mean() / r.std() * np.sqrt(525_600)   # 1-minute bars, 24/7 market
    dd = (np.maximum.accumulate(equity) - equity).max()
    print(f"{name:12s} PnL {equity[-1]:8.0f}  fees {pf.fees:6.0f}  Sharpe {sharpe:5.2f}  "
          f"maxDD {dd:5.0f}  rejects {risk.rejected:3d}  killed {risk.killed}")


import pandas as pd

bars = pd.read_parquet("lake/bars").sort_values(["ts", "symbol"])
bars["t"] = (bars["ts"] - bars["ts"].min()) // pd.Timedelta("1min")

for name, fee, slip in [("no costs", 0.0, 0.0), ("2bp+1bp", 2.0, 1.0), ("5bp+3bp", 5.0, 3.0)]:
    report(name, *run_backtest(bars, fee, slip))
```

```text
no costs     PnL      765  fees      0  Sharpe 14.66  maxDD   187  rejects   0  killed False
2bp+1bp      PnL      -13  fees    519  Sharpe -0.25  maxDD   250  rejects   0  killed False
5bp+3bp      PnL    -1310  fees   1297  Sharpe -21.68  maxDD  1345  rejects   0  killed False
```

Không tính chi phí, chiến lược trông rất tốt (Sharpe 14.66). Với phí 2 basis point cộng 1 bp trượt giá mỗi chiều, PnL là −13; ở mức 5 + 3 bp nó lỗ 1,310. Lợi thế là có thật (dữ liệu có spread hồi quy về trung bình) nhưng nhỏ hơn chi phí của việc giao dịch dày như vậy. Đây là kết quả phổ biến nhất trong nghiên cứu; trình bày nó một cách trung thực là điểm mạnh.

Hai chi tiết thiết kế. `build_system` tạo danh mục, rủi ro và chiến lược, và **cả backtest lẫn bộ chạy live đều gọi nó**, nên logic giao dịch chỉ tồn tại một bản. Và broker đăng ký nhận `Bar` **trước** chiến lược, nên lệnh cũ khớp trước khi tín hiệu mới xuất hiện: thứ tự handler là một phần ngữ nghĩa, nên hãy test nó.

> **Hiểu lầm thường gặp:** "Sharpe 14 nghĩa là chiến lược tuyệt vời." Lợi nhuận theo phút được năm hoá bằng `sqrt(525,600)` biến những khoản lãi nhỏ, đều, không tính phí thành tỉ số khổng lồ. Luôn trình bày con số đã trừ chi phí và mức phí bên cạnh.

---

## 9. Code 6: từ backtest sang paper trading, một đường code

Paper trader chỉ thay hai thứ: **nguồn dữ liệu** (WebSocket thay cho Parquet) và **broker** (client testnet thay cho bộ mô phỏng).

```python
import asyncio


class PaperBroker(SimBroker):
    """Same fill rules here; in production this class wraps a testnet or paper-trading API."""


async def replay_feed(bars, minutes):                # stands in for the exchange WebSocket
    for row in bars.head(2 * minutes).itertuples():
        await asyncio.sleep(0)                       # yield to the event loop, like real I/O
        yield Bar(row.t, row.symbol, row.close)


async def run_live(bars, minutes):
    bus = EventBus()
    broker = PaperBroker(bus)
    portfolio, risk = build_system(bus, broker)

    async for bar in replay_feed(bars, minutes):
        bus.publish(bar)

        if bar.symbol == "BBB":
            bus.run()
            risk.on_equity(portfolio.equity())

    return portfolio


live = asyncio.run(run_live(bars, 3000))
bt_equity, bt_pf, _ = run_backtest(bars.head(6000))
print(f"live path: equity {live.equity():.4f}, fees {live.fees:.4f}")
print(f"backtest : equity {bt_equity[-1]:.4f}, fees {bt_pf.fees:.4f}")
```

```text
live path: equity 70.9289, fees 114.2740
backtest : equity 70.9289, fees 114.2740
```

Nguồn "live" ở đây là bản phát lại, nhường quyền cho vòng lặp asyncio giữa các bar giống một client WebSocket, và `PaperBroker` giữ nguyên quy tắc khớp của bộ mô phỏng. Trên cùng 3,000 phút, hai đường chạy cho equity và phí **giống hệt nhau**: bằng chứng rằng phần nối dây live không thêm logic nào. Hãy giữ nó làm test hồi quy trong CI.

Trong production, `PaperBroker.submit` gọi API testnet kèm `client_id`, và lệnh khớp quay về dưới dạng sự kiện từ user-data stream. Khi đó kết quả **sẽ** lệch, và đo độ lệch ấy chính là sản phẩm thật của M5: giá khớp so với mô hình tính bằng basis point, lệnh không khớp hoặc khớp một phần, độ trễ từ tín hiệu tới xác nhận, và chênh lệch PnL hằng ngày sau khi phát lại dữ liệu đã thu trong ngày.

---

## 10. Triển khai và giám sát trên AWS

Chạy paper trader thành một container trên **ECS** với đúng một task (chủ đề 37: `desiredCount` 1, `minimumHealthyPercent` 0, `maximumPercent` 100, để một lần deploy không bao giờ chạy hai trader).

- Image: base Python gọn nhẹ, file requirements đã khoá phiên bản, user không phải root, và đường dẫn config truyền qua tham số.
- Khoá của tài khoản paper nằm trong Secrets Manager, đọc qua task role. Trong dự án này không nên tồn tại khoá live nào.
- Tham số nằm trong file YAML có phiên bản, được ghi log lúc khởi động cùng git commit hash, để mỗi lệnh khớp truy ngược được về đúng code.
- Khi nhận `SIGTERM`: ngừng lệnh mới, huỷ lệnh đang mở, lưu trạng thái, thoát trong thời hạn stop timeout.

| Panel Grafana | Cảnh báo khi |
|---|---|
| Heartbeat: số giây từ bar cuối | quá 120 s (CloudWatch, thiếu dữ liệu = vi phạm) |
| Equity và drawdown | drawdown tiến gần giới hạn kill switch |
| Lệnh, khớp, bị từ chối theo lý do | tỉ lệ từ chối tăng vọt |
| Trượt giá paper so với backtest (bps) | ra ngoài dải bạn đặt |
| Trạng thái kill switch (0/1) | có bất kỳ thay đổi nào |

Giữ chi phí thấp: một task Fargate nhỏ, S3, và laptop cho backtest.

---

## 11. "Hoàn thành" trông thế nào và cách kể về nó

Hoàn thành nghĩa là một người lạ clone repo và trong mười phút chạy được test và một backtest mẫu. README có sơ đồ, `make test` / `make backtest` / `make paper`, bảng backtest **có tính chi phí**, các quy tắc rủi ro và test của chúng, ít nhất hai tuần so sánh backtest với paper, cùng các giới hạn và bước tiếp theo.

Các ý để nói, mỗi ý kèm một con số:

- "Backtest và live dùng chung `build_system`; một test CI chứng minh equity giống hệt trên cùng dữ liệu."
- "Khớp ở bar sau và chi phí được bật mặc định; 3 bp mỗi chiều đã biến một backtest Sharpe 14 thành lỗ."
- "Rủi ro là con đường duy nhất tới broker; kill switch vẫn cho lệnh chỉ-giảm-vị-thế đi qua."

> **Góc phỏng vấn:** "Bạn sẽ đổi gì trước khi dùng tiền thật?" Câu trả lời tốt: test walk-forward và out-of-sample, mô hình chi phí khớp với lệnh thật, giới hạn phía sàn, đối soát với sàn là nguồn sự thật, và bắt đầu với khối lượng nhỏ tới mức mất hết cũng chấp nhận được.

---

## 12. Bài tập thực hành

### Bài 1 — Tốt nhất trong chín

Bạn gọi `run_backtest` cho 9 bộ tham số (lookback, entry_z, exit_z) trên cùng 10 ngày, phí 2 bp và trượt giá 1 bp, rồi in `report` cho từng bộ:

```text
300 2.0 0.5  PnL     -511  fees    830  Sharpe -9.34  maxDD   560  rejects   0  killed False
300 2.5 0.25 PnL     -313  fees    459  Sharpe -6.27  maxDD   476  rejects   0  killed False
300 3.0 0.5  PnL     -171  fees    226  Sharpe -5.15  maxDD   237  rejects   0  killed False
600 2.0 0.5  PnL      -13  fees    519  Sharpe -0.25  maxDD   250  rejects   0  killed False
600 2.5 0.25 PnL      182  fees    297  Sharpe  3.85  maxDD   173  rejects   0  killed False
600 3.0 0.5  PnL       70  fees    138  Sharpe  2.04  maxDD   135  rejects   0  killed False
1440 2.0 0.5 PnL      284  fees    256  Sharpe  6.10  maxDD   136  rejects   0  killed False
1440 2.5 0.25 PnL      314  fees    120  Sharpe  8.46  maxDD    94  rejects   0  killed False
1440 3.0 0.5 PnL        0  fees     29  Sharpe  0.01  maxDD    96  rejects   0  killed False
```

Bạn có thể báo cáo "Sharpe 8.46" cho dòng tốt nhất không?

**Đáp án:** Không. Đó là giá trị lớn nhất của 9 ước lượng nhiễu trên cùng dữ liệu, nên bị lệch lên (**selection bias**, chủ đề 35). Hãy báo cáo số lần thử, chọn tham số trên một giai đoạn và đánh giá trên một giai đoạn sau, chưa đụng tới (**walk-forward**), và chờ đợi Sharpe ngoài mẫu thấp hơn nhiều. Để ý thêm: các dòng tốt nhất là các dòng giao dịch ít nhất (phí thấp nhất), tức chi phí quyết định thứ hạng.

### Bài 2 — Tiền đi đâu?

Không tính chi phí, PnL là 765. Với phí 2 bp và trượt giá 1 bp, phí là 519 và PnL là −13. Ước lượng tổng giá trị đã giao dịch và chi phí trượt giá, rồi kiểm tra các con số có khớp không.

**Đáp án:** Phí là 2 bp của giá trị giao dịch, nên giá trị ≈ 519 / 0.0002 ≈ **2.6 triệu đô** trong 10 ngày (gấp 130 lần vốn $20,000). Trượt giá 1 bp trên đó ≈ **$260**. Kiểm tra: 765 − 519 − 260 ≈ −14, khớp −13 trong sai số làm tròn. Vòng quay vốn, chứ không riêng mức phí, giết chết chiến lược.

### Bài 3 — Khớp ở bar tín hiệu

Một đồng đội sửa broker để khớp ở giá đóng cửa của chính bar tạo tín hiệu. Vì sao sai, và nó có luôn làm kết quả đẹp hơn không?

**Đáp án:** Z-score được tính từ giá đóng cửa đó, nên một lệnh gửi sau đó không thể giao dịch ở giá ấy; đây là **look-ahead**. Nó không phải lúc nào cũng làm đẹp kết quả: trên dữ liệu này, bản khớp cùng bar tình cờ cho PnL −57 so với −13 khi khớp ở bar sau (chúng tôi đã chạy thử). Dấu không phải điểm chính; con số đó là thứ bạn không bao giờ giao dịch được.

### Bài 4 — Một chân bị từ chối

Rủi ro chấp nhận lệnh `BBB` nhưng từ chối lệnh `AAA`. Bạn đang giữ gì, và code ở mục 6 còn thiếu gì?

**Đáp án:** Một vị thế `BBB` **không được phòng hộ**: rủi ro theo hướng giá, ngược hẳn với một giao dịch pairs. `on_reject` hoàn tác niềm tin về `AAA` nên chiến lược thử lại ở bar sau, nhưng không có gì gỡ chân đã khớp. Cách sửa: kiểm tra **cả hai chân cùng lúc** trước khi gửi chân nào, hoặc giảm chân kia khi một chân bị từ chối, và cảnh báo khi hai chân lệch nhau quá N phút. Đây là **leg risk** (rủi ro một chân).

### Bài 5 — Chiến lược không bao giờ thoát

Ai đó đặt `exit_z=0.0` để "giữ tới khi hồi hẳn", và backtest giữ một lệnh suốt nhiều ngày. Vì sao?

**Đáp án:** Điều kiện thoát là `abs(z) < self.exit_z`, mà giá trị tuyệt đối không bao giờ nhỏ hơn 0, nên chiến lược không bao giờ về trạng thái phẳng. Hãy dùng một dải dương nhỏ (0.25 hoặc 0.5) hoặc kiểm tra đổi dấu, và thêm một unit test với spread tự dựng bắt buộc phải tạo ra lệnh thoát.

### Bài 6 — Sharpe 3.85 trên 10 ngày có ý nghĩa không?

Dòng `600 2.5 0.25` có Sharpe 3.85 trên 14,400 lợi nhuận 1 phút. Con số này bất định cỡ nào?

**Đáp án:** Với Sharpe mỗi kỳ nhỏ, sai số chuẩn của Sharpe năm hoá xấp xỉ `sqrt(periods_per_year / N)` = `sqrt(525,600 / 14,400)` ≈ **6**. Vậy 3.85 cách 0 chưa tới một sai số chuẩn, và ngay cả 8.46 cũng chỉ khoảng 1.4. Mười ngày không thể tách kỹ năng khỏi may mắn.

---

## 13. Tóm tắt

- Dự án: một **backtester hướng sự kiện** mà code chiến lược, rủi ro và danh mục chạy không đổi trong một **paper trader** trên ECS.
- Xây theo **các mốc** M0–M6, mỗi mốc có định nghĩa hoàn thành; chạy thô từ đầu tới cuối trước khi đánh bóng.
- Lõi: sự kiện bất biến, bus đơn luồng **tất định**, khối lượng có dấu, client id.
- Dữ liệu: **Parquet chia partition kiểu hive** trên S3, truy vấn bằng DuckDB, ghi log khoảng trống.
- Backtest trung thực: **khớp ở bar sau**, phí và trượt giá; ở đây 3 bp mỗi chiều biến Sharpe 14.66 thành lỗ.
- **Rủi ro** là con đường duy nhất tới broker; kill switch vẫn cho lệnh **chỉ giảm vị thế** đi qua.
- Một đường code (`build_system`), với test CI chứng minh kết quả giống hệt.
- Paper trade trên **testnet hoặc tài khoản paper** (kiểm tra tài liệu của sàn) và đo độ lệch hằng ngày.

### Thuật ngữ chính

| Thuật ngữ | Nghĩa đơn giản |
|---|---|
| Event-driven backtest | Phát lại từng sự kiện qua chính code chạy live |
| Look-ahead bias | Dùng thông tin chưa có tại thời điểm ra quyết định |
| Next-bar fill | Khớp ở một giá sau bar tạo tín hiệu |
| Hedge ratio | Số đơn vị tài sản này bù cho một đơn vị tài sản kia |
| Leg risk | Giữ một chân của cặp mà thiếu chân còn lại |
| Paper trading | Giao dịch trên tài khoản giả lập, không tiền thật |
| Walk-forward test | Chọn tham số trên quá khứ, kiểm tra trên giai đoạn kế tiếp |
| Selection bias | Lần thử tốt nhất trong nhiều lần trông tốt hơn thực tế |

### Đọc thêm

- Ernest Chan, *Algorithmic Trading* — hồi quy về trung bình và pairs trading.
- Các bài viết của QuantStart về backtest hướng sự kiện bằng Python.
- Marcos López de Prado, *Advances in Financial Machine Learning* — overfitting trong backtest.

Đây là chủ đề cuối của khoá học. Bước tiếp theo: chọn dự án này hoặc dự án ở chủ đề 39, hoàn thành M0–M3 trong hai tuần, và viết README trước khi code phình to.
