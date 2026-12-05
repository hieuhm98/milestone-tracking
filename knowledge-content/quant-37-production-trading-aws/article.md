# Hệ thống giao dịch production trên AWS

## 1. Vì sao điều này quan trọng: mất kết nối lúc 3 giờ sáng

Bot mean-reversion của bạn đã chạy paper được một tháng. Bạn chuyển sang live, đi ngủ, và lúc 3:07 sáng sàn đóng WebSocket của bạn trong một lần bảo trì ngắn. Chuyện gì xảy ra tiếp theo phụ thuộc vào kỹ thuật, không phải vào chiến lược:

- Bot có nhận ra feed đã chết, hay vẫn giao dịch theo một mức giá cũ từ hai phút trước?
- Khi kết nối lại, nó có biết một lệnh mua đang chờ đã khớp trong lúc nó "mù" không?
- Khi một request đặt lệnh bị timeout, nó có retry và lỡ tay mua **hai lần** không?
- Khi ECS khởi động lại container, bản mới có bắt đầu giao dịch trước khi bản cũ dừng hẳn không?

Backtest không bao giờ hỏi những câu này; production thì hỏi tất cả. Bạn đã biết Docker, ECS, IAM và Secrets Manager từ các khoá AWS và DevOps — chủ đề này nói về những gì **khác đi** khi service bạn deploy có thể mất tiền với mỗi con bug.

> **Không phải lời khuyên đầu tư.** Mọi thứ ở đây là kỹ thuật. Đừng bao giờ chạy tiền thật khi chưa có giới hạn rủi ro và kill switch (chủ đề tiếp theo).

---

## 2. Pipeline giao dịch live

Mọi hệ thống giao dịch live, từ một bot crypto của một người tới bàn cổ phiếu của ngân hàng, đều có cùng một chuỗi:

```text
 Exchange WebSocket / multicast
            |
            v
 +---------------------+  normalised book/trades  +-------------------+
 | Market data handler |------------------------->| Strategy          |
 | (parse, gap check)  |                          | (signal -> orders)|
 +---------------------+                          +---------+---------+
                                                            | order intents
                                                            v
                                                  +-------------------+
                                                  | Pre-trade risk    |
                                                  | (limits, collars) |
                                                  +---------+---------+
                                                            v
 +---------------------+   execution reports      +-------------------+
 | Positions & PnL     |<-------------------------| OMS / EMS         |
 +---------------------+                          +---------+---------+
                                                            | REST / WS / FIX
                                                            v
                                                        Exchange
```

| Thành phần | Nhiệm vụ | Lỗi điển hình |
|---|---|---|
| **Market data handler** | Kết nối, parse, phát hiện sequence gap, dựng lại order book | Feed bị stale (cũ) mà không ai biết |
| **Strategy** | Biến trạng thái thị trường thành lệnh mong muốn | Ra quyết định trên dữ liệu cũ |
| **Pre-trade risk** | Kiểm tra mọi lệnh theo giới hạn trước khi gửi đi | Bị bỏ qua "chỉ cho lần deploy này" |
| **OMS** (Order Management System — hệ thống quản lý lệnh) | Nắm trạng thái từng lệnh: đã gửi, đã ack, đã khớp, đã huỷ | Mất dấu một lệnh sau timeout |
| **EMS** (Execution Management System — hệ thống thực thi) | Quyết định thực thi *thế nào*: sàn, loại lệnh, chia nhỏ | Gửi sai sàn hoặc sai khối lượng |
| **Position keeper** | Vị thế, tiền mặt và PnL tính từ các lần khớp (fill) | Lệch khỏi số liệu của sàn |

Trong hệ thống nhỏ, OMS và EMS là một module. Quy tắc then chốt: strategy không bao giờ nói chuyện trực tiếp với sàn; mọi lệnh đi qua risk, mọi fill chảy ngược về position keeper — chính là các event của chủ đề 12, giờ đi qua mạng thật.

> **Góc phỏng vấn:** "Vẽ kiến trúc một hệ thống giao dịch" là câu mở đầu kinh điển. Vẽ chuỗi này, rồi giải thích chuyện gì xảy ra ở từng mũi tên khi mạng rớt.

---

## 3. OMS và máy trạng thái của lệnh

Một lệnh không chỉ đơn giản là "đã đặt". Nó đi qua nhiều trạng thái, có những trạng thái bạn chỉ biết sau đó từ sàn:

```text
            ack                  fill (part)            fill (rest)
 PENDING_NEW ----> NEW ----------> PARTIALLY_FILLED -----------> FILLED
     |              |                    |
     | reject       | cancel req         | cancel req
     v              v                    v
  REJECTED     PENDING_CANCEL --------> CANCELED
                    |  (a fill can still arrive here!)
                    +------------------> FILLED
```

Hai điều gây bất ngờ: **lệnh huỷ là một yêu cầu, không phải sự thật** (trước khi được xác nhận lệnh vẫn có thể khớp, nên `PENDING_CANCEL -> FILLED` là hợp lệ), và **`PENDING_NEW` là trạng thái nguy hiểm** — đã gửi, nhưng bạn không biết sàn đã nhận chưa (mục 8–9).

Mã hoá các chuyển trạng thái hợp lệ giúp những sự kiện "không thể xảy ra" lộ ra ngay:

```python
ALLOWED = {
    "PENDING_NEW": {"NEW", "REJECTED", "PARTIALLY_FILLED", "FILLED"},
    "NEW": {"PARTIALLY_FILLED", "FILLED", "PENDING_CANCEL"},
    "PARTIALLY_FILLED": {"PARTIALLY_FILLED", "FILLED", "PENDING_CANCEL"},
    "PENDING_CANCEL": {"CANCELED", "PARTIALLY_FILLED", "FILLED"},
}  # FILLED, CANCELED, REJECTED are terminal: nothing may follow


def apply(state: str, event: str) -> str:
    if event not in ALLOWED.get(state, set()):
        raise ValueError(f"illegal transition {state} -> {event}")

    return event


st = "PENDING_NEW"

for ev in ["NEW", "PARTIALLY_FILLED", "PENDING_CANCEL", "FILLED"]:
    st = apply(st, ev)

print("final:", st)

try:
    apply("FILLED", "CANCELED")
except ValueError as e:
    print("rejected:", e)
```

```text
final: FILLED
rejected: illegal transition FILLED -> CANCELED
```

Một chuyển trạng thái bất hợp lệ nghĩa là góc nhìn của bạn và của sàn đã tách nhau: ghi log, cảnh báo và reconcile (mục 9). Và HTTP 200 cho một lệnh huỷ thường chỉ có nghĩa "đã nhận để xử lý" — trạng thái cuối cùng đến qua luồng execution report.

---

## 4. Đóng gói bot vào container: Docker, ECS hay EKS

Một tiến trình giao dịch là service chạy lâu, giữ trạng thái trong bộ nhớ và một kết nối cho mỗi tài khoản sàn. Container cho bạn bản build tái lập được (đúng phiên bản thư viện như lúc backtest) và một cách chuẩn để khởi động lại.

```dockerfile
FROM python:3.12-slim
WORKDIR /app
COPY requirements.lock .
RUN pip install --no-cache-dir -r requirements.lock
COPY src/ ./src/
RUN useradd --uid 10001 bot
USER bot
# exec form: Python is PID 1 and receives SIGTERM directly
CMD ["python", "-m", "src.main"]
```

Những điểm quan trọng với giao dịch hơn là với web app:

- **Pin mọi phiên bản**: một lần nâng cấp thư viện có thể lặng lẽ thay đổi tín hiệu của bạn.
- **`CMD` dạng exec** để `SIGTERM` tới được code của bạn — code phải ngừng gửi lệnh (mục 10).
- **Mỗi task một cặp chiến lược–tài khoản**, để một lần crash không kéo sập hai chiến lược.
- **Image tag = git commit SHA**, ghi vào mọi dòng log, để mọi fill truy ngược được về đúng phiên bản code.

**ECS hay EKS**: ECS hợp với vài bot do một team nhỏ vận hành; EKS hợp lý khi đã có sẵn team platform Kubernetes. Với phần lõi nhạy latency, nhiều team chọn **ECS trên EC2** (hoặc EC2 thuần) thay vì **Fargate**: bạn chọn được loại instance, pin CPU và dùng placement group. Với chiến lược vài phút mới giao dịch một lần, Fargate hoàn toàn ổn và đơn giản hơn. Chọn theo ngân sách latency, đừng chọn theo trào lưu.

---

## 5. Vị trí đặt máy và latency: chọn region

Ánh sáng trong cáp quang đi khoảng 200 km mỗi mili giây, nên vượt Thái Bình Dương tốn hàng chục mili giây mỗi chiều trước khi phần mềm nào kịp chạy. Quy tắc: **chạy ở nơi đặt matching engine** (bộ khớp lệnh của sàn).

Các sàn truyền thống (CME, Nasdaq) chạy trong data center riêng, nơi bạn thuê rack **colocation** (đặt máy cùng toà nhà); nhiều sàn crypto chạy trên một region cloud công cộng, khi đó "gần" nghĩa là cùng region hoặc cùng AZ. Với crypto, nhiều hạ tầng sàn thường được cho là đặt ở **AWS Tokyo (`ap-northeast-1`)**, nhưng sàn hiếm khi xác nhận chính thức và điều này có thể thay đổi. Hãy coi đó là giả thuyết: chạy một probe nhỏ ở hai ba region ứng viên, đo thời gian một request có xác thực rẻ hàng nghìn lần, và so **p50 và p99** (chủ đề 10), không so trung bình.

Các đòn bẩy khác: instance tối ưu tính toán có enhanced networking (không dùng dòng `t` burstable, vì CPU credit có thể cạn giữa phiên), **cluster placement group** nếu các service của chính bạn gọi nhau trên hot path, và để notebook, dashboard, các lần ghi S3 khối lớn ra khỏi máy giao dịch.

Nếu bạn giữ vị thế hàng giờ, 150 ms chỉ là nhiễu so với slippage; tối ưu latency chỉ thật sự đáng giá với market making và arbitrage.

---

## 6. Secret: quản lý API key cho đúng

API key của sàn là **tiền**. Ai cầm nó có thể giao dịch trên tài khoản của bạn — và nếu bật quyền rút, có thể rút sạch.

| Nên | Không nên |
|---|---|
| Lưu key trong **AWS Secrets Manager** | Nhúng key vào image hoặc file `.env` trong git |
| Chỉ cho **task role** của ECS gọi `secretsmanager:GetSecretValue` trên đúng ARN đó | Dùng chung một IAM role cho research và trading |
| Tạo key sàn **bật giao dịch, tắt rút tiền** | Bật quyền rút "phòng khi cần" |
| **Whitelist IP** cho key, chỉ Elastic IP của NAT gateway | Để key dùng được từ bất cứ đâu |
| Key riêng cho paper và live; xoay vòng khi có thay đổi nhân sự | `print(config)` lúc khởi động |

ECS có thể bơm secret vào biến môi trường qua trường `secrets` của task definition, hoặc code của bạn tự lấy và kiểm tra lúc khởi động:

```python
import json


def load_exchange_keys(sm_client, secret_id: str) -> dict:
    """sm_client is boto3.client("secretsmanager") in production."""
    keys = json.loads(sm_client.get_secret_value(SecretId=secret_id)["SecretString"])
    missing = {"api_key", "api_secret"} - keys.keys()

    if missing:
        raise KeyError(f"secret {secret_id} lacks {sorted(missing)}")

    return keys


class StubSecretsManager:
    def get_secret_value(self, SecretId):
        return {"SecretString": json.dumps({"api_key": "AKxxxx", "api_secret": "s3cr3t"})}


keys = load_exchange_keys(StubSecretsManager(), "prod/mr-bot/binance")
print("loaded:", sorted(keys), "| key prefix:", keys["api_key"][:2] + "***")
```

```text
loaded: ['api_key', 'api_secret'] | key prefix: AK***
```

Stub đứng thay AWS để ví dụ chạy được offline, và việc truyền client vào giúp hàm dễ test.

> **Tự thử:** Viết IAM policy cho task role: một câu `Allow` cho `secretsmanager:GetSecretValue` trên đúng ARN của secret (thêm `kms:Decrypt` nếu dùng KMS key do bạn quản lý). Không dùng wildcard.

---

## 7. Logic kết nối lại với backoff và jitter

Kết nối **chắc chắn** sẽ rớt: sàn bảo trì, idle timeout, ngắt kết nối định kỳ hằng ngày, chính NAT gateway của bạn. Hãy coi mất kết nối là một sự kiện bình thường có đường xử lý đã được test.

**Phát hiện nó.** Một kết nối TCP có thể đã chết mà không báo cho bạn. Hãy theo dõi **heartbeat timeout** (không có message hoặc pong trong N giây), **độ cũ** (BTC-perp 30 giây không có giao dịch nào là đáng ngờ) và **sequence gap** trong các bản cập nhật order book (chủ đề 32). Khi feed bị stale, strategy phải **ngừng quote** hoặc huỷ lệnh đang chờ — giao dịch trên order book cũ là cách nhanh nhất để bán ở giá cũ.

**Kết nối lại một cách lịch sự.** Retry liên tục trong vòng lặp chặt sẽ dội vào một sàn đang quá tải và khiến IP hoặc key của bạn bị rate-limit. Dùng **exponential backoff** (lùi theo cấp số nhân) — chờ tối đa `base * 2**n` trước lần thử `n`, có giới hạn trên — kèm **jitter** (độ ngẫu nhiên), để một nghìn client không cùng kết nối lại trong một mili giây. "Full jitter" ngủ một khoảng ngẫu nhiên đều từ 0 tới mức trần:

```python
import numpy as np

rng = np.random.default_rng(42)


def connect_with_backoff(connect, base=0.5, cap=30.0, max_attempts=10, sleep=lambda s: None):
    waited = 0.0

    for n in range(max_attempts):
        try:
            result = connect()
            print(f"attempt {n}: {result} after {waited:.2f}s of waiting")

            return result
        except ConnectionError as e:
            delay = rng.uniform(0, min(cap, base * 2 ** n))  # full jitter
            waited += delay
            print(f"attempt {n}: {e}, retry in {delay:.2f}s")
            sleep(delay)

    raise RuntimeError("giving up: page a human, strategy stays flat")


calls = {"n": 0}


def flaky_connect():  # fails 4 times, then works
    calls["n"] += 1

    if calls["n"] <= 4:
        raise ConnectionError("exchange unreachable")

    return "connected"


connect_with_backoff(flaky_connect)
```

```text
attempt 0: exchange unreachable, retry in 0.39s
attempt 1: exchange unreachable, retry in 0.44s
attempt 2: exchange unreachable, retry in 1.72s
attempt 3: exchange unreachable, retry in 2.79s
attempt 4: connected after 5.33s of waiting
```

`sleep` được truyền vào để test chạy tức thì; ở production bạn truyền `time.sleep` (hoặc `await asyncio.sleep` trong code async).

**Kết nối lại xong, đừng chạy tiếp luôn.** Kết nối lại chỉ khôi phục đường ống, không khôi phục trạng thái:

```text
reconnect -> resubscribe -> book snapshot -> replay buffered deltas
          -> query open orders, recent fills, positions (REST)
          -> reconcile (section 9) -> only then re-enable the strategy
```

> **Hiểu lầm phổ biến:** "Đã kết nối lại, vậy là ổn." Mọi fill trong khoảng gián đoạn được gửi trên một luồng mà bạn không nghe. Nếu không chủ động truy vấn, vị thế của bạn đang sai.

---

## 8. Lệnh idempotent: client order id

Bug thường ngày khó chịu nhất: bạn gửi "BUY 0.5 BTC" và request **timeout**. Sàn đã nhận chưa? Nếu chưa mà bạn không retry, bạn lỡ giao dịch. Nếu rồi mà bạn retry, bạn đang giữ **1.0 BTC** — gấp đôi rủi ro dự định.

Cách sửa là làm mỗi lệnh **idempotent** (làm hai lần có tác dụng như làm một lần). Gán cho mỗi ý định đặt lệnh một **client order id** duy nhất — `newClientOrderId` trên Binance, `orderLinkId` trên Bybit, tag 11 `ClOrdID` trong FIX — sinh ra *trước* lần gửi đầu tiên và dùng lại ở mọi lần retry. Sàn cho phép **truy vấn theo** id đó, nên sau timeout bạn có thể hỏi "anh có lệnh X không?", và thường từ chối id trùng với một lệnh đang mở.

```python
import itertools


class FakeExchange:
    """Stores the order, but 'loses' the first reply (simulated timeout)."""

    def __init__(self):
        self.orders, self.drop_reply = {}, True

    def place(self, cid, side, qty):
        if cid not in self.orders:
            self.orders[cid] = (side, qty)

        if self.drop_reply:
            self.drop_reply = False
            raise TimeoutError("no response within 2s")

        return "NEW"

    def query(self, cid):
        return self.orders.get(cid)


_seq = itertools.count(1)


def new_cid(strategy: str, run_id: str) -> str:
    return f"{strategy}-{run_id}-{next(_seq):06d}"  # unique per order intent


def place_safely(ex, cid, side, qty):
    for attempt in range(3):
        try:
            return ex.place(cid, side, qty)
        except TimeoutError as e:
            print(f"attempt {attempt}: {e}; querying {cid}")

            if ex.query(cid) is not None:
                return "FOUND_AFTER_TIMEOUT"

    raise RuntimeError("order state unknown: halt and reconcile")


ex = FakeExchange()  # wrong: a fresh id on every retry

for attempt in range(2):
    try:
        ex.place(new_cid("mr", "r7"), "BUY", 0.5)
        break
    except TimeoutError:
        pass

print("naive retry -> orders on exchange:", len(ex.orders))

ex = FakeExchange()  # right: one id per intent, reused
print(place_safely(ex, new_cid("mr", "r7"), "BUY", 0.5))
print("safe retry -> orders on exchange:", len(ex.orders))
```

```text
naive retry -> orders on exchange: 2
attempt 0: no response within 2s; querying mr-r7-000003
FOUND_AFTER_TIMEOUT
safe retry -> orders on exchange: 1
```

Quy tắc cho id:

- **Duy nhất qua các lần restart**: thêm run id (deploy id hoặc thời điểm khởi động) hoặc bộ đếm được lưu xuống đĩa. Bộ đếm quay về 1 sau crash sẽ trùng với id cũ.
- **Dễ đọc**: mã hoá chiến lược và lần chạy, để biết bot nào đã gửi.
- **Đúng định dạng của sàn**: độ dài và ký tự bị giới hạn (thường khoảng 36 ký tự) — xem tài liệu API của sàn bạn dùng.
- **Ghi journal trước khi gửi**: ghi "PENDING_NEW, id X" xuống local trước, để sau crash tiến trình mới biết cần truy vấn những id nào.

> **Góc phỏng vấn:** "Request đặt lệnh bị timeout. Bạn làm gì?" Câu trả lời tốt: không bao giờ gửi lại mù quáng; truy vấn theo client order id; nếu vẫn không rõ, dừng lệnh mới cho symbol đó và reconcile. Câu trả lời yếu: "retry ba lần".

---

## 9. Đối soát trạng thái (reconciliation) sau khi restart

Sau mỗi lần restart hay kết nối lại, tiến trình của bạn chỉ giữ một *niềm tin* về vị thế và lệnh đang mở; sàn mới giữ *sự thật*. **Reconciliation** (đối soát) so sánh hai bên và xử lý mọi chênh lệch trước khi strategy giao dịch tiếp. Sàn là nguồn sự thật cho vị thế, số dư và lệnh đang mở; journal của bạn giải thích *vì sao*.

```python
def reconcile(local_pos, exch_pos, local_orders, exch_orders, tol=1e-9):
    """Exchange is the source of truth. Return a list of findings."""
    findings = []

    for sym in sorted(set(local_pos) | set(exch_pos)):
        mine, theirs = local_pos.get(sym, 0.0), exch_pos.get(sym, 0.0)

        if abs(mine - theirs) > tol:
            findings.append(("POSITION_MISMATCH", sym, mine, theirs))

    for cid in sorted(set(exch_orders) - set(local_orders)):
        findings.append(("UNKNOWN_OPEN_ORDER", cid, exch_orders[cid]))

    for cid in sorted(set(local_orders) - set(exch_orders)):
        findings.append(("LOCAL_ORDER_NOT_OPEN", cid, local_orders[cid]))

    return findings


# Snapshot written to disk before the crash
local_pos = {"BTCUSDT": 0.50, "ETHUSDT": -2.0}
local_orders = {"mr-r7-000041": "BUY 0.1 @ 63900", "mr-r7-000042": "SELL 0.1 @ 64100"}

# What the exchange REST API says after restart
exch_pos = {"BTCUSDT": 0.60, "ETHUSDT": -2.0}
exch_orders = {"mr-r7-000042": "SELL 0.1 @ 64100", "manual-1": "SELL 1.0 @ 70000"}

for f in reconcile(local_pos, exch_pos, local_orders, exch_orders):
    print(f)
```

```text
('POSITION_MISMATCH', 'BTCUSDT', 0.5, 0.6)
('UNKNOWN_OPEN_ORDER', 'manual-1', 'SELL 1.0 @ 70000')
('LOCAL_ORDER_NOT_OPEN', 'mr-r7-000041', 'BUY 0.1 @ 63900')
```

Đọc câu chuyện: lệnh `000041` (BUY 0.1) không còn mở và BTC nhiều hơn ta nghĩ 0.1 — gần như chắc chắn nó **đã khớp trong lúc ta chết**. Xác nhận bằng cách lấy danh sách fill của id đó, rồi ghi nhận nó ở local. `manual-1` không khớp tiền tố của ta: một người đã đặt nó trên giao diện sàn.

| Phát hiện | Nguyên nhân có thể | Hành động |
|---|---|---|
| Vị thế lệch, giải thích được bằng fill | Có fill trong lúc downtime | Lấy fill, cập nhật trạng thái local, chạy tiếp |
| Vị thế lệch, không giải thích được | Bug, giao dịch tay, bị thanh lý | **Dừng strategy**, báo cho người |
| Lệnh mở lạ, đúng tiền tố của ta | Crash sau khi gửi, trước khi ghi journal | Tiếp quản (theo dõi tiếp) hoặc huỷ — chọn một chính sách |
| Lệnh mở lạ, tiền tố khác | Người hoặc bot khác trên cùng tài khoản | Cảnh báo; không tự động huỷ lệnh của người khác |
| Lệnh local không còn mở trên sàn | Đã khớp, đã huỷ hoặc hết hạn | Tra trạng thái cuối theo id |

Các hệ thống trưởng thành còn reconcile **định kỳ** (ví dụ mỗi phút) và cảnh báo khi có độ lệch không giải thích được.

> **Hiểu lầm phổ biến:** "Database của chúng tôi là sự thật vì đã lưu mọi fill." Nó chỉ lưu những gì *bạn đã nhận*. Message bị mất khi rớt kết nối; bạn được thanh toán theo sổ cái của sàn.

---

## 10. Deploy không downtime (và không có hai bot)

Web service dùng rolling update: chạy bản mới, chuyển traffic, tắt bản cũ. Với bot giao dịch, **hai bản chạy cùng lúc là thảm hoạ**: cả hai thấy cùng tín hiệu, cùng gửi lệnh, và vị thế nhân đôi. Vì vậy "không downtime" trong giao dịch nghĩa là **downtime ngắn, có kiểm soát, không chồng lấn** — đứng ngoài thị trường một phút rẻ hơn nhiều so với một lệnh trùng.

### Tiến trình cũ dừng sạch sẽ

ECS dừng một task bằng cách gửi `SIGTERM`, chờ `stopTimeout` (mặc định 30 giây), rồi gửi `SIGKILL`. Hãy tận dụng khoảng đó:

```python
import os
import signal

stopping = False


def on_sigterm(signum, frame):
    global stopping
    stopping = True


signal.signal(signal.SIGTERM, on_sigterm)
ticks = 0

while not stopping:
    ticks += 1  # one pass of the event loop

    if ticks == 3:
        os.kill(os.getpid(), signal.SIGTERM)  # simulate ECS stopping the task

print(f"SIGTERM after {ticks} ticks -> block new orders, cancel all, save state, exit 0")
```

```text
SIGTERM after 3 ticks -> block new orders, cancel all, save state, exit 0
```

Có **đóng hết vị thế** (flatten) hay không là lựa chọn của chiến lược: chiến lược theo ngày thường giữ vị thế qua một lần deploy.

### Tiến trình mới chờ tới lượt

1. **Cấu hình singleton cho ECS**: `desiredCount: 1`, `minimumHealthyPercent: 0`, `maximumPercent: 100`, để ECS dừng task cũ trước khi chạy task mới. Giá trị mặc định của rolling update (100% và 200%) sẽ chạy cả hai cùng lúc.
2. **Một lease (khoá leader)**, vì cấu hình có thể bị đặt sai và con người có thể tự tay chạy task. Bot phải giữ một lease gia hạn được — ví dụ một item DynamoDB ghi bằng conditional update — thì mới được giao dịch.

```python
class LeaseTable:
    """Stand-in for a DynamoDB item updated with a conditional write."""

    def __init__(self):
        self.item = None  # {"owner": str, "expires": float}

    def try_acquire(self, owner: str, now: float, ttl: float) -> bool:
        free = self.item is None or self.item["expires"] < now or self.item["owner"] == owner

        if free:
            self.item = {"owner": owner, "expires": now + ttl}

        return free


lease = LeaseTable()
print("t=0  old task  :", lease.try_acquire("task-old", now=0, ttl=10))
print("t=3  new task  :", lease.try_acquire("task-new", now=3, ttl=10))
print("t=8  old renews:", lease.try_acquire("task-old", now=8, ttl=10))
# old task is stopped at t=9 and stops renewing; its lease runs out at t=18
print("t=15 new task  :", lease.try_acquire("task-new", now=15, ttl=10))
print("t=19 new task  :", lease.try_acquire("task-new", now=19, ttl=10))
```

```text
t=0  old task  : True
t=3  new task  : False
t=8  old renews: True
t=15 new task  : False
t=19 new task  : True
```

Khi tắt sạch sẽ, bot có thể xoá lease để rút ngắn khoảng trống. Bên giữ lease cũng phải **ngừng giao dịch nếu gia hạn thất bại**, nếu không một lần chia cắt mạng (network partition) có thể tạo ra hai "leader".

**Khi nào deploy:** trong khung giờ yên tĩnh (ngoài giờ giao dịch cổ phiếu; một giờ ít thanh khoản với crypto), không bao giờ vào ngày có tin lớn hay khi đang có sự cố; canary trên một tài khoản nhỏ trước; giữ sẵn image cũ để rollback.

> **Góc phỏng vấn:** "Bạn deploy bot giao dịch không downtime thế nào?" Hãy cho thấy bạn biết cái bẫy — rolling update gây giao dịch trùng — rồi mô tả: drain, huỷ lệnh, chuyển giao lease, khởi động.

---

## 11. Môi trường paper và live

Code phải **giống hệt nhau** giữa các môi trường; chỉ cấu hình và key thay đổi.

| Môi trường | Dữ liệu thị trường | Lệnh đi tới | Tiền | Mục đích |
|---|---|---|---|---|
| Backtest | File lịch sử | Mô hình khớp lệnh giả lập | Không | Nghiên cứu |
| **Paper** (simulator tự viết) | Feed live | Broker giả lập của bạn | Không | Test xử lý dữ liệu live |
| **Testnet / demo** | Thị trường thử của sàn | Engine thử của sàn | Giả | Test API thật, xác thực, lỗi |
| Live, nhỏ | Live | Sàn thật | Thật, có trần | Chứng minh khâu thực thi |
| Live, đầy đủ | Live | Sàn thật | Thật | Production |

Tính đến cuối năm 2026, ví dụ có **Alpaca** paper trading (`paper-api.alpaca.markets`, key tách riêng với live), **Binance** Spot Testnet cùng chế độ Demo Trading cho spot và futures, và **Bybit** testnet cùng một dịch vụ demo trading riêng. Hostname, số dư và tính năng có thể thay đổi — hãy xem tài liệu API hiện tại của sàn. Fill trên thị trường thử nói rất ít về slippage thật.

Làm cho các môi trường không thể bị nhầm:

- Tách AWS account (hoặc ít nhất tách secret và role), để task paper **không đọc được** key live.
- Tên môi trường có trong mọi dòng log, tiêu đề dashboard và cảnh báo.
- Kiểm tra lúc khởi động: với `env: live`, tiến trình từ chối chạy nếu chưa nạp giới hạn rủi ro và kill switch chưa phản hồi.

Thăng cấp là một pipeline: backtest → paper vài tuần → testnet → live khối lượng rất nhỏ → tăng dần, mỗi bước đều so với những gì backtest dự đoán cho cùng giai đoạn.

---

## 12. Bài tập thực hành

### Bài 1 — Tính backoff bằng tay

Với `base = 0.5 s`, `cap = 30 s` và full jitter, liệt kê mức trần cho các lần thử 0–7. Tổng thời gian chờ **dài nhất** qua 8 lần thất bại đó là bao nhiêu, và tổng kỳ vọng là bao nhiêu?

**Đáp án:** Mức trần `min(30, 0.5 * 2**n)`: 0.5, 1, 2, 4, 8, 16, 30, 30 giây. Mỗi lần ngủ phân phối đều từ 0 tới mức trần, nên tổng tối đa là 0.5 + 1 + 2 + 4 + 8 + 16 + 30 + 30 = **91.5 giây** và tổng kỳ vọng bằng một nửa, **45.75 giây**. Trong lần chạy ở mục 7, bốn lần ngủ đầu (0.39, 0.44, 1.72, 2.79 giây) đều nằm dưới mức trần tương ứng.

### Bài 2 — Tìm bug

```python
def place_with_retry(ex, side, qty):
    for attempt in range(3):
        try:
            return ex.place(new_cid("mr", "r7"), side, qty)
        except TimeoutError:
            continue
```

**Đáp án:** Id được sinh **bên trong** vòng lặp, nên mỗi lần retry là một lệnh mới — lần chạy "ngây thơ" ở mục 8 kết thúc với hai lệnh. Hãy sinh id một lần trước vòng lặp và truy vấn theo id đó sau timeout.

### Bài 3 — Đọc kết quả reconcile

Sau khi restart bạn thấy `('POSITION_MISMATCH', 'ETHUSDT', -2.0, -3.5)`, không có lệnh lạ, và không có fill gần đây nào của id của bạn trên ETH. Bạn làm gì?

**Đáp án:** Chênh lệch −1.5 ETH **không giải thích được** bằng fill của bạn: giao dịch tay, một tiến trình khác dùng cùng key, hoặc bị thanh lý. Dừng strategy (ít nhất cho ETH), báo cho người, và đừng "sửa" bằng cách tự động giao dịch 1.5 ETH — khi chưa rõ nguyên nhân, sửa tự động có thể nhân đôi thiệt hại.

### Bài 4 — Vị thế kỳ vọng

Snapshot: 0.50 BTC, lệnh mở `000041` BUY 0.1 và `000042` SELL 0.1. Trong lúc bot chết, `000041` khớp toàn bộ và `000042` khớp 0.04. Sàn phải hiển thị bao nhiêu?

**Đáp án:** 0.50 + 0.10 − 0.04 = **0.56 BTC**. `000041` cho ra `LOCAL_ORDER_NOT_OPEN` (trạng thái cuối FILLED). `000042` vẫn mở với 0.06 còn lại (PARTIALLY_FILLED); id khớp nhau, nhưng bạn phải cập nhật khối lượng đã khớp của nó từ sàn.

### Bài 5 — Cấu hình ECS

Một đồng nghiệp đặt `desiredCount: 1, minimumHealthyPercent: 100, maximumPercent: 200` cho bot. Chuyện gì xảy ra khi deploy?

**Đáp án:** ECS giữ task cũ (100% healthy) và chạy task mới bên cạnh (tới 200%), nên trong một khoảng thời gian **hai bot cùng giao dịch** một tài khoản. Hãy dùng `minimumHealthyPercent: 0, maximumPercent: 100`, và giữ lease làm lớp bảo vệ thứ hai.

### Bài 6 — Trình tự khởi động (phỏng vấn)

"Bot của bạn vừa restart lúc 3 giờ sáng. Nó làm gì trước lệnh đầu tiên?"

**Đáp án:** Nạp config và kiểm tra `env`; lấy secret qua task role; giành lease (thoát nếu đã có người giữ); kết nối market data và lấy snapshot order book; truy vấn lệnh mở, fill và vị thế; reconcile, dừng lại nếu có chênh lệch không giải thích được; xác nhận giới hạn rủi ro và kill switch; rồi mới bật strategy, tốt nhất với khối lượng giảm.

---

## 13. Tóm tắt

- Hệ thống live là một chuỗi: **market data → strategy → pre-trade risk → OMS/EMS → sàn**, với fill chảy ngược về. Thiết kế cho lỗi ở mọi mũi tên.
- **OMS** nắm máy trạng thái của từng lệnh; lệnh huỷ là một yêu cầu, không phải sự thật.
- Đóng container với dependency được pin và `CMD` dạng exec; **ECS** thường là đủ, dùng launch type EC2 khi latency quan trọng.
- Chạy **gần matching engine** và tự đo; latency quan trọng với market making, ít quan trọng với chiến lược chậm.
- API key nằm trong **Secrets Manager**, đọc bởi một **task role** hẹp, tắt quyền rút, whitelist IP.
- **Kết nối lại** với exponential backoff và jitter, phát hiện feed stale, đồng bộ lại sau mỗi lần kết nối lại.
- **Client order id** làm lệnh idempotent: sinh một lần, ghi journal, dùng lại, truy vấn sau timeout.
- **Reconcile** với sàn sau mỗi lần restart và định kỳ; dừng lại khi có chênh lệch không giải thích được.
- Không bao giờ chạy **hai bản**: cấu hình singleton cho ECS cộng một lease, và xử lý `SIGTERM`.
- Paper, testnet và live chạy **cùng một code**; chỉ config và key khác nhau.

### Thuật ngữ chính

| Thuật ngữ | Nghĩa đơn giản |
|---|---|
| OMS | Thành phần theo dõi vòng đời của mọi lệnh |
| EMS | Thành phần quyết định thực thi thế nào và ở đâu |
| Client order id | Id duy nhất do bạn tự đặt cho lệnh, dùng lại khi retry |
| Idempotent | Làm hai lần có tác dụng như làm một lần |
| Reconciliation | Đối soát trạng thái local với sàn và sửa chênh lệch |
| Exponential backoff | Chờ lâu dần sau mỗi lần retry thất bại |
| Lease / khoá leader | Khoá gia hạn được, chỉ cho một instance giao dịch |

### Đọc thêm

- Tài liệu AWS: *Amazon ECS deployment types* và *task definition parameters* (`stopTimeout`, `secrets`).
- Marc Brooker, *Exponential Backoff and Jitter* (AWS Architecture Blog).
- Đặc tả FIX 4.4, các phần về `ClOrdID` và thay đổi trạng thái lệnh.

Tiếp theo: **chủ đề 38 — monitoring, kiểm soát rủi ro và kill switch**, tấm lưới an toàn bao quanh mọi thứ đã xây ở đây.
