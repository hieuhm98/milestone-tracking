# Monitoring, kiểm soát rủi ro và kill switch

## 1. Vì sao điều này quan trọng: con bot mất kiểm soát

Một bug nhỏ trong vòng lặp requote khiến market maker của bạn huỷ rồi gửi lại cùng một lệnh mỗi khi order book cập nhật. Không có gì crash. CPU ổn. Theo mọi tiêu chuẩn của web service, tiến trình vẫn "khoẻ". Trong khi đó nó gửi 400 lệnh mỗi phút, đốt hết rate limit của sàn, bị từ chối một nửa số lệnh, và những lệnh khớp được dựng lên một vị thế lớn gấp năm lần dự định.

Phiên bản nổi tiếng nhất của chuyện này xảy ra ngày 1/8/2012. Theo văn bản xử lý sau đó của SEC, Knight Capital deploy code mới cho bộ định tuyến lệnh cổ phiếu nhưng bỏ sót **một trong tám server**. Một cờ (flag) được dùng lại đã đánh thức đoạn code cũ, "chết", trên server đó — đoạn code cứ gửi lệnh con mà không đếm số lượng đã khớp. Trong khoảng **45 phút**, nó gửi hàng triệu lệnh và Knight lỗ **hơn 460 triệu USD**. SEC cũng chỉ ra quy trình deploy yếu và việc thiếu kiểm soát tự động gắn luồng lệnh với giới hạn vốn.

Bài học không phải là "viết ít bug hơn" mà là **giả định bug sẽ lọt lên production và xây các lớp bắt được nó trong vài giây**:

```text
 strategy bug ──> pre-trade risk ──> rate limits ──> monitoring/alerts ──> kill switch ──> human runbook
                  (per order)        (per second)    (per minute)          (stop all)       (diagnose)
```

> **Không phải lời khuyên đầu tư.** Đây là các biện pháp bảo vệ về kỹ thuật. Giao dịch tiền thật còn có yêu cầu pháp lý; ví dụ ở Mỹ, broker-dealer có quyền truy cập thị trường phải duy trì kiểm soát rủi ro trước giao dịch theo SEC Rule 15c3-5.

---

## 2. Theo dõi gì: bốn lớp

Một hệ thống giao dịch có thể "đang chạy" mà vẫn đang mất tiền. Hãy theo dõi bốn lớp, không chỉ lớp đầu tiên:

| Lớp | Metric ví dụ | Sự cố trông như thế nào |
|---|---|---|
| **Hạ tầng** | CPU, memory, disk, network, số lần container restart | Máy quá tải, bị OOM kill |
| **Market data** | Message/giây, số giây từ lần cập nhật cuối, sequence gap, book bị cắt chéo (crossed) | Feed stale âm thầm, lỡ delta |
| **Giao dịch** | Lệnh/giây, reject rate, tỉ lệ huỷ/khớp, latency tick-to-trade và ack | Vòng lặp mất kiểm soát, sàn đang throttle bạn |
| **Kinh doanh / rủi ro** | Vị thế và exposure theo symbol, PnL đã/chưa thực hiện, drawdown, mức dùng margin | Đang mất tiền, vị thế vượt giới hạn |

**Latency tick-to-trade** là thời gian từ lúc một message market data tới cho tới lúc lệnh tương ứng rời hệ thống; **latency ack** là từ lúc gửi lệnh tới khi sàn xác nhận. **Reject rate** (tỉ lệ lệnh bị từ chối) tăng vọt thường nghĩa là có bug hoặc chạm rate limit. **Tỉ lệ huỷ/khớp** đếm số lệnh gửi cho mỗi lần khớp (một số sàn phạt tỉ lệ quá cao). **Exposure** là giá trị tiền của vị thế, `position × price`, cộng qua các symbol.

> **Hiểu lầm phổ biến:** "Health check của container pass thì bot ổn." Health check chỉ chứng minh tiến trình trả lời HTTP. Nó không chứng minh feed còn tươi, lệnh được ack hay PnL hợp lý. Health check cho giao dịch phải nhìn vào metric giao dịch.

---

## 3. Đo latency: dùng percentile, không dùng trung bình

Latency trong giao dịch có **đuôi dài**: đa số message nhanh, một số ít rơi vào đường chậm (garbage collection, page fault, lock, gửi lại gói tin). Giá trị trung bình che mất cái đuôi, mà cái đuôi lại là lúc bạn mất tiền — nó thường trùng với lúc thị trường bận rộn, biến động mạnh.

```python
import numpy as np

rng = np.random.default_rng(42)

# Simulated tick-to-trade latency in microseconds: mostly fast, 1% hit a slow path
fast = rng.lognormal(mean=np.log(40), sigma=0.25, size=99_000)
slow = rng.lognormal(mean=np.log(900), sigma=0.5, size=1_000)
lat = np.concatenate([fast, slow])

print(f"mean   {lat.mean():7.1f} us")

for p in (50, 90, 99, 99.9):
    print(f"p{p:<5} {np.percentile(lat, p):7.1f} us")

print(f"max    {lat.max():7.1f} us")
```

```text
mean      51.0 us
p50       40.0 us
p90       55.9 us
p99      133.1 us
p99.9   1767.2 us
max     4717.3 us
```

Trung bình (51 µs) nói "mọi thứ ổn". **p99.9** nói cứ một nghìn message thì có một cái mất gần 1.8 ms — hơn 40 lần trung vị. Hãy báo cáo và cảnh báo theo **p50, p99 và p99.9** (chủ đề 10), theo từng sàn và từng loại message.

Đo khoảng thời gian bằng **đồng hồ đơn điệu** (monotonic clock: `time.perf_counter_ns()`, `std::chrono::steady_clock`); giờ hệ thống có thể nhảy khi NTP chỉnh. Latency một chiều so với **timestamp của sàn** cần đồng hồ được đồng bộ (NTP, hoặc PTP nếu cần độ chính xác micro giây). Và đừng bao giờ lấy trung bình percentile giữa các máy: hãy cộng **bucket của histogram** gốc rồi mới tính percentile.

---

## 4. Prometheus và Grafana

**Prometheus** là hệ thống monitoring mã nguồn mở: tiến trình của bạn xuất metric dạng text qua một endpoint HTTP (thường là `/metrics`), và server Prometheus **scrape** (kéo) nó vài giây một lần vào một cơ sở dữ liệu chuỗi thời gian. **Grafana** vẽ dashboard từ đó. Trên AWS bạn có thể tự host cả hai, hoặc dùng dịch vụ được quản lý (Amazon Managed Service for Prometheus và Amazon Managed Grafana).

Ba loại metric đủ cho gần như mọi thứ:

| Loại | Hành vi | Ví dụ trong giao dịch |
|---|---|---|
| **Counter** | Chỉ tăng (về 0 khi restart) | `orders_sent_total`, `rejects_total` |
| **Gauge** | Tăng và giảm | `position`, `unrealised_pnl_usd`, `seconds_since_last_tick` |
| **Histogram** | Đếm các quan sát vào bucket | `order_ack_seconds` (để tính percentile) |

Đây là những gì một lần scrape trả về, sinh bằng tay từ thời gian ack giả lập (bot thật sẽ dùng thư viện `prometheus_client`):

```python
import numpy as np

rng = np.random.default_rng(42)
acks = rng.lognormal(np.log(0.012), 0.6, size=1000)   # 1000 order-ack times (s)
buckets = [0.005, 0.01, 0.025, 0.05, 0.1]

print(f"orders_sent_total {len(acks)}")
print('position{symbol="BTCUSDT"} 0.42')

for le in buckets:                                     # cumulative: count of acks <= le
    print(f'order_ack_seconds_bucket{{le="{le}"}} {(acks <= le).sum()}')

print(f'order_ack_seconds_bucket{{le="+Inf"}} {len(acks)}')
print(f"order_ack_seconds_sum {acks.sum():.4f}")
print(f"order_ack_seconds_count {len(acks)}")
```

```text
orders_sent_total 1000
position{symbol="BTCUSDT"} 0.42
order_ack_seconds_bucket{le="0.005"} 77
order_ack_seconds_bucket{le="0.01"} 381
order_ack_seconds_bucket{le="0.025"} 896
order_ack_seconds_bucket{le="0.05"} 992
order_ack_seconds_bucket{le="0.1"} 1000
order_ack_seconds_bucket{le="+Inf"} 1000
order_ack_seconds_sum 14.0471
order_ack_seconds_count 1000
```

Bucket là **luỹ kế**: `le="0.025"` nghĩa là "số ack mất 25 ms trở xuống" — 896 trên 1000. Hãy đặt biên bucket quanh những mức latency bạn quan tâm; percentile chỉ chính xác tới mức bucket cho phép.

Các truy vấn **PromQL** điển hình phía sau một dashboard giao dịch:

```text
rate(orders_sent_total[1m])                                    # orders per second
rate(rejects_total[5m]) / rate(orders_sent_total[5m])          # reject ratio
histogram_quantile(0.99, sum by (le) (rate(order_ack_seconds_bucket[5m])))   # p99 ack
time() - last_trade_timestamp_seconds                          # feed staleness
```

Một dashboard đầu tiên tốt có mỗi hàng cho một lớp — sức khoẻ feed, luồng lệnh, rủi ro, PnL — với **giới hạn được vẽ trên cùng biểu đồ** với giá trị.

> **Hiểu lầm phổ biến:** "Label nhiều giá trị (high cardinality) thì không tốn gì." Một label như `order_id` tạo một chuỗi thời gian mới cho mỗi lệnh và có thể làm quá tải Prometheus. Hãy gắn label theo `symbol`, `venue`, `strategy`; còn order id thì để trong log.

---

## 5. CloudWatch và heartbeat bị thiếu

**Amazon CloudWatch** là lựa chọn "thuần AWS": metric của ECS và EC2 tự động có, log đi vào CloudWatch Logs, và bot có thể đẩy **custom metric** (qua API `PutMetricData` hoặc ghi log có cấu trúc theo Embedded Metric Format). **Alarm** theo dõi một metric và báo vào một SNS topic, từ đó có thể gọi người trực qua email, SMS, chat hoặc công cụ quản lý sự cố.

Custom metric bị tính phí theo từng metric, nên nhiều team dùng CloudWatch cho tài nguyên AWS và một góc nhìn "từ bên ngoài", còn Prometheus cho metric giao dịch chi tiết.

Alarm quan trọng nhất là alarm kêu khi **không có gì tới**: bot crash hoặc treo sẽ ngừng đẩy metric, nên "alarm nếu PnL < giới hạn" không bao giờ kêu. Hãy đẩy một heartbeat vài giây một lần và alarm khi nó vắng mặt:

```yaml
# CloudFormation snippet: alarm when the bot stops sending its heartbeat
BotHeartbeatAlarm:
  Type: AWS::CloudWatch::Alarm
  Properties:
    AlarmName: mr-btc-heartbeat-missing
    Namespace: Trading/mr-btc
    MetricName: Heartbeat
    Statistic: SampleCount
    Period: 60
    EvaluationPeriods: 2
    Threshold: 1
    ComparisonOperator: LessThanThreshold
    TreatMissingData: breaching        # no data = something is wrong
    AlarmActions:
      - !Ref OnCallTopic
```

`TreatMissingData: breaching` là dòng then chốt: im lặng được tính là lỗi. Mẫu này gọi là **dead man's switch** — alarm sẽ kêu trừ khi có thứ gì đó liên tục chứng minh nó còn sống.

---

## 6. Cảnh báo mà mọi người tin được

Một cảnh báo chỉ nên đánh thức ai đó khi con người phải hành động ngay. Quá nhiều cảnh báo sẽ dạy mọi người phớt lờ chúng (**alert fatigue** — mệt mỏi vì cảnh báo), và cái cảnh báo thật sự quan trọng bị bỏ lỡ.

| Cảnh báo | Điều kiện (ví dụ) | Mức độ | Hành động đầu tiên |
|---|---|---|---|
| Feed stale | Không có cập nhật trong 10 giây trong giờ giao dịch | Page | Xác nhận strategy đã ngừng quote |
| Reject tăng vọt | Tỉ lệ reject > 10% trong 2 phút | Page | Kiểm tra giá sai hoặc bị throttle |
| Chạm giới hạn lỗ ngày | Kill switch đã kích hoạt | Page | Làm theo runbook kill switch |
| Mất heartbeat | Không có heartbeat trong 2 phút | Page | Kiểm tra trạng thái task, reconcile |

Một luật cảnh báo Prometheus cho trường hợp reject tăng vọt:

```yaml
groups:
  - name: trading
    rules:
      - alert: RejectRateHigh
        expr: rate(rejects_total[2m]) / rate(orders_sent_total[2m]) > 0.10
        for: 1m
        labels:
          severity: page
        annotations:
          summary: "{{ $labels.strategy }} reject ratio above 10%"
          runbook: "https://wiki.example.internal/runbooks/reject-spike"
```

Mỗi cảnh báo đều trỏ tới một **runbook** (mục 10); `for:` giúp một mẫu nhiễu đơn lẻ không gọi ai dậy; hãy cảnh báo theo **triệu chứng gây mất tiền**, không phải mọi nguyên nhân nội bộ. Và cảnh báo là dành cho con người — **kiểm soát tự động** (risk check, kill switch) không bao giờ được chờ ai đó đọc tin nhắn lúc 3 giờ sáng.

---

## 7. Kiểm tra rủi ro trước giao dịch (pre-trade risk)

**Pre-trade risk** chạy trên mọi lệnh trước khi lệnh rời hệ thống. Đây là chỗ rẻ nhất để chặn bug, vì một lệnh bị từ chối không tốn đồng nào. Các kiểm tra chuẩn:

- **Khối lượng tối đa mỗi lệnh** — gõ nhầm số lượng (fat finger), bug đơn vị (hợp đồng hay coin).
- **Giá trị tối đa mỗi lệnh** (`qty × price`) — giá trị tiền lớn dù khối lượng nhỏ.
- **Price collar** (biên giá) — gõ nhầm, sai số thập phân, giá tham chiếu bị cũ.
- **Giới hạn vị thế** — vị thế phình ra vượt kế hoạch.
- **Giới hạn tốc độ đặt lệnh** — vòng lặp mất kiểm soát, bị sàn cấm.
- **Danh sách symbol được phép** — giao dịch thứ mà strategy không bao giờ được động vào.

Một bộ kiểm tra gọn với **token bucket** cho giới hạn tốc độ: "xô" chứa tối đa `burst` token, được nạp lại `rate` token mỗi giây, và mỗi lệnh tiêu một token.

```python
from dataclasses import dataclass


@dataclass
class Limits:
    max_qty: float = 2.0             # BTC per order
    max_notional: float = 100_000    # USD per order
    collar_pct: float = 0.02         # price must be within 2% of reference mid
    max_position: float = 5.0        # absolute BTC position
    max_orders_per_sec: float = 5    # token bucket rate
    burst: int = 10                  # token bucket size


class TokenBucket:
    def __init__(self, rate, burst):
        self.rate, self.burst = rate, burst
        self.tokens, self.last = float(burst), 0.0

    def allow(self, now):
        self.tokens = min(self.burst, self.tokens + (now - self.last) * self.rate)
        self.last = now

        if self.tokens >= 1:
            self.tokens -= 1

            return True

        return False


class PreTradeRisk:
    def __init__(self, limits: Limits):
        self.lim = limits
        self.bucket = TokenBucket(limits.max_orders_per_sec, limits.burst)

    def check(self, side, qty, price, mid, position, now):
        lim, errors = self.lim, []

        if qty <= 0 or qty > lim.max_qty:
            errors.append(f"qty {qty} outside (0, {lim.max_qty}]")

        if qty * price > lim.max_notional:
            errors.append(f"notional {qty * price:,.0f} > {lim.max_notional:,.0f}")

        if abs(price / mid - 1) > lim.collar_pct:
            errors.append(f"price {price} is {abs(price / mid - 1):.1%} from mid {mid}")

        new_pos = position + (qty if side == "BUY" else -qty)

        if abs(new_pos) > lim.max_position:
            errors.append(f"position would be {new_pos} (limit {lim.max_position})")

        if not errors and not self.bucket.allow(now):
            errors.append("order rate limit")

        return errors


risk = PreTradeRisk(Limits())
mid = 64_000.0
tests = [
    ("normal", "BUY", 0.5, 64_010, 1.0),
    ("fat finger qty", "BUY", 20.0, 64_010, 1.0),
    ("price typo", "SELL", 0.5, 6_400, 1.0),
    ("position limit", "BUY", 1.5, 64_000, 4.0),
]

for name, side, qty, px, pos in tests:
    errs = risk.check(side, qty, px, mid, pos, now=0.0)
    print(f"{name:15s} -> {'OK' if not errs else 'REJECT: ' + '; '.join(errs)}")

# A runaway loop: 30 orders in the same second
accepted = sum(not risk.check("BUY", 0.01, 64_000, mid, 0.0, now=1.0) for _ in range(30))
print("runaway loop: accepted", accepted, "of 30 in one second")
```

```text
normal          -> OK
fat finger qty  -> REJECT: qty 20.0 outside (0, 2.0]; notional 1,280,200 > 100,000; position would be 21.0 (limit 5.0)
price typo      -> REJECT: price 6400 is 90.0% from mid 64000.0
position limit  -> REJECT: position would be 5.5 (limit 5.0)
runaway loop: accepted 10 of 30 in one second
```

Vì sao vòng lặp mất kiểm soát được đúng 10 lệnh? Lệnh "normal" ở `t=0` tiêu một token (còn 9). Tới `t=1` xô được nạp thêm `1 s × 5/s = 5` token nhưng bị giới hạn ở kích thước burst, nên còn 10. Mười lệnh lọt qua, hai mươi lệnh bị chặn.

Những chi tiết thiết kế quan trọng:

- **Tính cả lệnh đang mở vào kiểm tra vị thế.** Code trên kiểm tra vị thế sau *lệnh này*, nhưng nếu đã có ba lệnh mua 2 BTC đang chờ, lệnh thứ tư có thể làm kịch bản xấu nhất lớn hơn nhiều. Bản production dùng `position + open buys` và `position − open sells`.
- **Giá tham chiếu cho collar cũng phải tươi.** Collar so với một giá mid đã cũ sẽ duyệt cả những giá cũ.
- **Giới hạn nằm trong config có audit**, không phải hằng số mà dev viết strategy sửa luôn trong cùng pull request.
- **Risk chạy đồng bộ trong đường đi của lệnh.** Một kiểm tra chạy "lúc nào đó" là monitoring, không phải kiểm soát rủi ro.

---

## 8. Kiểm soát sau giao dịch: giới hạn lỗ và drawdown

Kiểm tra trước giao dịch chỉ nhìn từng lệnh. Một strategy có thể qua mọi kiểm tra mà vẫn đều đặn mất tiền vì logic sai hoặc thị trường đã đổi trạng thái (regime). **Kiểm soát sau giao dịch** theo dõi kết quả:

- **Giới hạn lỗ trong ngày**: dừng khi PnL hôm nay (đã thực hiện + chưa thực hiện) xuống dưới một ngưỡng.
- **Max drawdown**: dừng khi equity rơi một khoảng nhất định so với đỉnh gần nhất.
- **Lệch vị thế hoặc margin**: dừng khi reconcile (chủ đề 37) phát hiện chênh lệch không giải thích được.

```python
import numpy as np

rng = np.random.default_rng(42)

# Minute-by-minute PnL (USD) of a strategy that breaks at minute 300
pnl_per_min = rng.normal(6.0, 40.0, size=600)
pnl_per_min[300:] += -30.0          # a bug or regime change bleeds money
equity = np.cumsum(pnl_per_min)

DAILY_LOSS_LIMIT = -2_000.0          # stop if today's PnL falls below this
MAX_DRAWDOWN = 2_500.0               # stop if equity falls this far from its peak

peak = np.maximum.accumulate(equity)
drawdown = peak - equity

loss_hit = np.argmax(equity <= DAILY_LOSS_LIMIT) if (equity <= DAILY_LOSS_LIMIT).any() else None
dd_hit = np.argmax(drawdown >= MAX_DRAWDOWN) if (drawdown >= MAX_DRAWDOWN).any() else None

print(f"peak equity {peak.max():8.0f} at minute {equity.argmax()}")
print(f"daily-loss stop at minute {loss_hit}, equity {equity[loss_hit]:8.0f}")
print(f"drawdown  stop at minute {dd_hit}, equity {equity[dd_hit]:8.0f}, drawdown {drawdown[dd_hit]:6.0f}")
print(f"without any stop, end-of-day equity {equity[-1]:8.0f}")
```

```text
peak equity     1430 at minute 292
daily-loss stop at minute 440, equity    -2018
drawdown  stop at minute 410, equity    -1081, drawdown   2512
without any stop, end-of-day equity    -6028
```

Strategy lãi 1,430 USD tới phút 292 rồi hỏng. Giới hạn drawdown kích hoạt trước (phút 410, equity −1,081 USD); giới hạn lỗ ngày lẽ ra kích hoạt ở phút 440; không có điểm dừng nào thì ngày kết thúc ở −6,028 USD. Giới hạn drawdown bảo vệ phần lãi đã có, giới hạn ngày chặn ngày tệ nhất — đa số bàn giao dịch dùng cả hai.

Hai lưu ý: các giới hạn này dùng PnL **mark-to-market** (định giá theo thị trường), nên feed stale nghĩa là PnL cũng stale; và điểm dừng **không miễn phí** — nó có thể dừng strategy đúng đáy của một nhịp giảm bình thường. Hãy đặt giới hạn từ phân phối drawdown của backtest và paper trading (chủ đề 20 và 26), đừng dùng một con số tròn cho đẹp.

---

## 9. Kill switch

**Kill switch** là phanh khẩn cấp: một thao tác duy nhất dừng giao dịch của một strategy, một tài khoản hoặc cả công ty. Nó phải hoạt động được khi mọi thứ khác đã hỏng.

### Nó làm gì

1. **Chặn lệnh mới** trong phạm vi bị ảnh hưởng.
2. **Huỷ mọi lệnh đang mở**, tốt nhất bằng endpoint cancel-all của sàn.
3. **Tuỳ chọn đóng vị thế** (flatten) — một quyết định chính sách, vì đóng vị thế trong hoảng loạn có thể tốn hơn là giữ.
4. **Giữ trạng thái đã kích hoạt cho tới khi con người reset**, kèm lý do và ticket sự cố.

### Cái gì kích hoạt nó

Kích hoạt **tự động**: vượt giới hạn lỗ hoặc drawdown; tốc độ reject, lệnh hoặc message cao bất thường; reconcile có chênh lệch không giải thích được; feed stale trong khi còn lệnh đang chờ (tự động huỷ, để con người quyết định có đóng vị thế không). **Thủ công**: người vận hành bấm nút, chạy lệnh CLI hoặc lệnh chat.

```python
class FakeVenue:
    def __init__(self):
        self.open_orders = {"a1": 0.2, "a2": -0.1, "a3": 0.3}
        self.position = 0.8

    def cancel_all(self):
        n, self.open_orders = len(self.open_orders), {}

        return n

    def market_close(self):
        qty, self.position = -self.position, 0.0

        return qty


class KillSwitch:
    def __init__(self, venue, flatten=False):
        self.venue, self.flatten, self.tripped, self.reason = venue, flatten, False, None

    def allow_new_orders(self):
        return not self.tripped

    def trip(self, reason):
        if self.tripped:
            return  # idempotent: a second trigger changes nothing

        self.tripped, self.reason = True, reason
        print(f"KILL SWITCH: {reason}")
        print(f"  blocked new orders; cancelled {self.venue.cancel_all()} open orders")

        if self.flatten:
            print(f"  flatten: sent market order for {self.venue.market_close():+.1f} BTC")

    def reset(self, operator, ticket):
        # deliberately manual: a human must sign off with an incident ticket
        print(f"reset by {operator} ({ticket}); previous reason: {self.reason}")
        self.tripped, self.reason = False, None


ks = KillSwitch(FakeVenue(), flatten=True)
ks.trip("daily loss -2018 USD below limit -2000 USD")
ks.trip("order reject rate 40% > 10%")
print("new orders allowed?", ks.allow_new_orders())
ks.reset("alice", "INC-512")
print("new orders allowed?", ks.allow_new_orders())
```

```text
KILL SWITCH: daily loss -2018 USD below limit -2000 USD
  blocked new orders; cancelled 3 open orders
  flatten: sent market order for -0.8 BTC
new orders allowed? False
reset by alice (INC-512); previous reason: daily loss -2018 USD below limit -2000 USD
new orders allowed? True
```

### Làm cho nó sống sót khi có sự cố

Kill switch bên trong tiến trình strategy là lớp **đầu tiên**, không phải lớp duy nhất. Nếu tiến trình bị treo, nó không tự kích hoạt được. Hãy thêm các lớp không phụ thuộc vào nó:

```text
 Layer 1  in-process switch          fastest; dies with the process
 Layer 2  separate risk/ops service  own credentials; can call cancel-all on the venue
 Layer 3  venue-side dead man's switch   orders auto-cancel if your heartbeats stop
 Layer 4  exchange web UI / phone    a human with a separate login
```

**Lớp 3** là tính năng của sàn: bạn gửi heartbeat hoặc đặt đồng hồ đếm ngược, và nếu không được gia hạn thì sàn huỷ lệnh của bạn. Tính đến cuối năm 2026, ví dụ có đồng hồ tự huỷ lệnh của Binance futures (`countdownCancelAll`), tính năng huỷ lệnh khi mất kết nối (DCP) của Bybit và cancel-on-disconnect của Deribit. Mức độ hỗ trợ, phạm vi (sản phẩm nào, tài khoản nào) và tham số khác nhau — hãy đọc tài liệu của sàn và **test trên testnet**.

**Test kill switch định kỳ**, ví dụ mỗi tuần trên paper và vào lúc yên tĩnh trên live với khối lượng rất nhỏ. Một kill switch chưa từng được kéo chỉ là một giả thuyết.

> **Góc phỏng vấn:** "Thiết kế một kill switch." Hãy nói về phạm vi (strategy/tài khoản/công ty), hành động (chặn, huỷ, tuỳ chọn đóng vị thế), điều kiện kích hoạt (tự động và thủ công), độc lập với tiến trình đang lỗi, tính idempotent, reset thủ công, và việc test.

---

## 10. Runbook sự cố và postmortem

Khi cảnh báo kêu lúc 3 giờ sáng, không ai nên phải thiết kế cách phản ứng ngay lúc đó. **Runbook** là một checklist ngắn, đã được test, cho một cảnh báo cụ thể:

```text
RUNBOOK: Kill switch tripped (daily loss limit)
1. Confirm switch TRIPPED and 0 open orders on the venue UI.
2. Check the position; decide hold vs close with the risk owner.
3. Attach the last 2 h of logs and metrics to the incident ticket.
4. Find the cause: stale feed? reject spike? deploy in last 24 h?
5. Reset only with risk-owner sign-off; restart at reduced size.
```

Sau đó, viết một **postmortem không đổ lỗi** (blameless): dòng thời gian, tác động, nguyên nhân gốc, thứ đã phát hiện ra sự cố, thứ làm chậm phản ứng, và các việc cần làm có người chịu trách nhiệm. "Không đổ lỗi" nghĩa là đi tìm kiểm soát còn thiếu, không đi tìm người để phạt.

### Bài học từ Knight Capital, nói khái quát

Từ mô tả của SEC về sự cố năm 2012, có vài bài học kỹ thuật áp dụng cho mọi team giao dịch:

| Điều đã xảy ra (theo văn bản của SEC) | Kiểm soát lẽ ra đã giúp |
|---|---|
| Code mới lên 7 trên 8 server; không ai kiểm tra server thứ tám | Deploy tự động có xác minh; mọi máy báo phiên bản đang chạy |
| Một cờ được dùng lại kích hoạt code cũ đã chết | Xoá code chết; không bao giờ tái sử dụng cờ hay khoá config |
| Lệnh cứ chảy ra mà không tính tới số đã khớp | Giới hạn vị thế và exposure ngay trong đường đi của lệnh |
| Email tự động báo lỗi trước giờ mở cửa nhưng không được coi là cảnh báo | Cảnh báo có mức độ, kèm runbook và người phụ trách |
| Mất khoảng 45 phút mới dừng được | Kill switch đã test, với thẩm quyền kéo nó rõ ràng |

---

## 11. Ghép tất cả lại trên AWS

Một sơ đồ tham chiếu gọn cho một strategy trên ECS:

```text
 +--------------- ECS task: mr-btc ----------------+
 | strategy -> risk -> OMS -> venue                |
 | kill switch    /metrics    heartbeat            |
 +------+-------------+-------------+--------------+
        |             | scrape      | EMF / PutMetricData
        v             v             v
  venue dead-man   Prometheus    CloudWatch alarms
  switch           + Grafana     (heartbeat missing)
                        \          /
                         v        v
                    SNS / on-call paging
                             |
                             v
       ops service (own role + own venue key): cancel-all
```

- **Ops service** giữ một key riêng chỉ có quyền huỷ lệnh, nên dừng được giao dịch ngay cả khi tiến trình hoặc credential của strategy hỏng.
- **Giới hạn rủi ro nằm trong config store** (SSM Parameter Store hoặc một git repo có review), mọi thay đổi đều được ghi log.
- **Log** dạng JSON có cấu trúc, mỗi dòng có strategy, symbol, client order id và image tag.
- Dashboard và cảnh báo là **code** trong git, được review như strategy.

---

## 12. Bài tập thực hành

### Bài 1 — Tính percentile từ bucket

Dùng histogram ở mục 4, ước lượng latency ack p90 theo cách `histogram_quantile` làm (nội suy tuyến tính trong một bucket).

**Đáp án:** Cần quan sát thứ 900 trên 1000. Số luỹ kế: 896 ở `le=0.025`, 992 ở `le=0.05`, nên nó nằm trong bucket (0.025, 0.05], chứa 96 quan sát. Tỉ lệ đi vào bucket: (900 − 896) / 96 = 0.0417. Ước lượng: 0.025 + 0.0417 × (0.05 − 0.025) ≈ **0.0260 giây (26 ms)**. Bucket hẹp hơn sẽ cho ước lượng chính xác hơn.

### Bài 2 — Token bucket bằng tay

Tốc độ 5 lệnh/giây, burst 10, xô đầy ở `t=0`. Một vòng lặp gửi 10 lệnh ở `t=0`, rồi thử thêm 10 lệnh ở `t=0.4`. Bao nhiêu lệnh của đợt hai lọt qua?

**Đáp án:** Đợt đầu làm cạn xô; trong 0.4 giây xô nạp lại 0.4 × 5 = **2** token, nên 2 lệnh lọt và 8 lệnh bị từ chối. Về dài hạn, vòng lặp không bao giờ vượt trung bình 5 lệnh/giây.

### Bài 3 — Tìm lỗ hổng trong kiểm tra rủi ro

Strategy có `max_position = 5 BTC`, vị thế hiện tại 1 BTC và ba lệnh mua 1.5 BTC đang chờ. Nó gửi lệnh mua thứ tư 1.5 BTC. Kiểm tra ở mục 7 so `position + qty`. Kết quả là gì, và kịch bản xấu nhất ra sao?

**Đáp án:** `1 + 1.5 = 2.5 ≤ 5`, nên nó **duyệt**. Nhưng nếu cả bốn lệnh khớp, vị thế là 1 + 4 × 1.5 = **7 BTC**, vượt giới hạn. Cách sửa: kiểm tra `position + open buys + qty = 1 + 4.5 + 1.5 = 7 > 5` và từ chối.

### Bài 4 — Điểm dừng nào kích hoạt trước?

Đường equity tính bằng USD: bắt đầu từ 0, lên +3,000, rồi giảm đều xuống −1,000. Giới hạn: lỗ ngày −2,000, max drawdown 2,500. Cái nào kích hoạt, ở mức equity nào?

**Đáp án:** Drawdown đạt 2,500 khi equity chạm 3,000 − 2,500 = **+500**, nên điểm dừng drawdown kích hoạt trước, khi ngày vẫn đang lãi. Giới hạn lỗ ngày (−2,000) không bao giờ bị chạm: equity chỉ xuống thấp nhất −1,000.

### Bài 5 — Thiết kế alarm heartbeat

Bot đẩy `Heartbeat` mỗi 5 giây. Bạn muốn được gọi nếu nó im lặng 2 phút. Những thiết lập CloudWatch nào quan trọng, và lỗi phổ biến nhất là gì?

**Đáp án:** Period 60 giây, 2 evaluation period, `SampleCount < 1`, và **`TreatMissingData: breaching`**. Lỗi phổ biến là để dữ liệu thiếu ở mặc định (`missing`) hoặc `notBreaching`: khi bot chết thì không có dữ liệu, nên alarm im lặng đúng lúc cần nó nhất.

### Bài 6 — Review kill switch (phỏng vấn)

Kill switch của một đồng nghiệp là một hàm trong strategy, huỷ từng lệnh một rồi tự động reset sau 5 phút. Nêu ba vấn đề.

**Đáp án:** (1) Nó chỉ nằm trong tiến trình strategy — tiến trình treo thì nó không bao giờ chạy; thêm một ops service độc lập và dead man's switch của sàn. (2) Huỷ từng lệnh vừa chậm vừa đụng rate limit; dùng cancel-all. (3) Tự động reset sẽ giao dịch lại trước khi ai biết nguyên nhân; reset phải thủ công. Thêm nữa: nó phải chặn lệnh mới, không chỉ huỷ lệnh cũ.

---

## 13. Tóm tắt

- Giả định bug sẽ lên production; xếp chồng **pre-trade risk, rate limit, monitoring, kill switch và runbook** để lớp sau bắt được thứ lớp trước bỏ lọt.
- Theo dõi bốn lớp: hạ tầng, **độ tươi của market data**, **luồng lệnh** (tốc độ, reject, latency) và **rủi ro/PnL**.
- Latency có đuôi dài: báo cáo **p50/p99/p99.9**, không bao giờ dùng trung bình.
- **Prometheus + Grafana** cho metric giao dịch, **CloudWatch** cho tài nguyên AWS; alarm khi **im lặng** bằng heartbeat và `TreatMissingData: breaching`.
- Mỗi lần gọi người trực đều kèm **runbook**; kiểm soát tự động không bao giờ chờ con người.
- **Kiểm tra trước giao dịch**: khối lượng, giá trị, price collar, vị thế tính cả lệnh đang mở, rate limit, whitelist.
- **Kiểm soát sau giao dịch**: giới hạn lỗ ngày và drawdown trên PnL mark-to-market.
- **Kill switch** chặn, huỷ, tuỳ chọn đóng vị thế, giữ trạng thái cho tới khi con người reset, và có các lớp độc lập tới tận phía sàn.

### Thuật ngữ chính

| Thuật ngữ | Nghĩa đơn giản |
|---|---|
| Tick-to-trade | Thời gian từ lúc market data vào tới lúc lệnh ra |
| Reject rate | Tỉ lệ lệnh bị sàn từ chối |
| Pre-trade risk | Các kiểm tra mọi lệnh phải qua trước khi gửi |
| Price collar | Từ chối giá quá xa giá tham chiếu |
| Token bucket | Bộ giới hạn tốc độ cho phép bùng ngắn tới một mức trần |
| Giới hạn lỗ ngày | Dừng giao dịch khi PnL hôm nay xuống dưới một mức |
| Kill switch | Một thao tác dừng giao dịch và huỷ lệnh |
| Dead man's switch | Tự kích hoạt trừ khi liên tục được báo "vẫn còn sống" |
| Runbook | Các bước xử lý cho một cảnh báo cụ thể |

### Đọc thêm

- SEC, *In the Matter of Knight Capital Americas LLC* (văn bản năm 2013) — mô tả sự cố chi tiết, dễ đọc.
- Tài liệu Prometheus: *Metric types* và *Histograms and summaries*.
- Google, *Site Reliability Engineering* — các chương về monitoring và văn hoá postmortem.

Tiếp theo: **chủ đề 39 — dự án: xây order book và matching engine bằng C++**.
