# Giao thức giao dịch: FIX, WebSocket, gRPC và feed nhị phân

## 1. Vì sao quant developer cần nắm chủ đề này

Một desk đa tài sản nhỏ chạy một strategy, và nó đã phải nói năm giao thức: **FIX** với broker cổ phiếu để gửi lệnh và nhận khớp, feed nhị phân **ITCH** của Nasdaq cho sổ lệnh, các luồng JSON qua **WebSocket** từ một sàn crypto, lời gọi **REST** tới sàn đó để đặt lệnh, và **gRPC** giữa các service nội bộ (strategy → risk → order router).

3 giờ sáng, phiên FIX với broker bị rớt. Khi kết nối lại, log báo `MsgSeqNum too low` và yêu cầu đăng nhập bị từ chối. Không ai biết sequence reset là gì, và các lệnh nằm treo tới sáng.

Giao thức là nơi hệ thống giao dịch chạm vào thế giới bên ngoài, và phần lớn sự cố xảy ra ở chính những ranh giới đó. Bài này dạy bạn dựng và đọc các message, xử lý quy tắc phiên (logon, heartbeat, sequence number, gửi lại) và chọn đúng giao thức cho từng việc.

---

## 2. Bản đồ giao thức

| Giao thức | Tầng vận chuyển | Mã hoá | Dùng điển hình |
|---|---|---|---|
| **FIX** (tag=value) | TCP | Văn bản: các trường `tag=value` ngăn cách bằng byte 0x01 | Lệnh và khớp lệnh với broker và nhiều sàn; drop copy |
| **ITCH** / **OUCH** (Nasdaq) | UDP multicast (MoldUDP64) / TCP (SoupBinTCP) | Nhị phân bố cục cố định | ITCH: market data từng lệnh một. OUCH: gửi lệnh |
| **SBE** (Simple Binary Encoding) | Bất kỳ (thường UDP cho dữ liệu, TCP cho lệnh) | Nhị phân bố cục cố định từ schema XML | Market data (MDP 3.0) và gửi lệnh (iLink 3) của CME, và nơi khác |
| **WebSocket** | TCP (+TLS), nâng cấp từ HTTP | Thường là JSON, đôi khi nhị phân | Market data crypto và luồng tài khoản riêng |
| **REST** (HTTPS) | TCP + TLS | JSON | Gửi lệnh crypto, truy vấn tài khoản, snapshot |
| **gRPC** | HTTP/2 trên TCP | Protocol Buffers (nhị phân) | Service nội bộ: risk, vị thế, cấu hình, API research |

Giao thức **văn bản** (FIX, JSON) dễ đọc, dễ debug nhưng phân tích chậm; giao thức **nhị phân** (ITCH, OUCH, SBE, protobuf) gọn và nhanh nhưng phải có spec mới đọc được. Và có hai vai trò: **market data** (một-tới-nhiều, khối lượng lớn, mất gói thì khôi phục) và **gửi lệnh (order entry)** (một-một, đúng một lần, quy tắc phiên chặt chẽ).

---

## 3. FIX cơ bản: message dạng tag=value

**FIX** (Financial Information eXchange) ra đời đầu thập niên 1990 và do FIX Trading Community duy trì. Bản 4.2 và 4.4 vẫn có mặt khắp nơi; FIX 5.0 tách tầng phiên thành FIXT 1.1. Mỗi đối tác công bố **rules of engagement** (quy tắc kết nối): trường nào bắt buộc, giá trị nào được chấp nhận.

Một message FIX là danh sách các trường `tag=value` ngăn cách bằng ký tự **SOH** (byte 0x01, thường in ra thành `|`):

| Phần | Trường | Ghi chú |
|---|---|---|
| Header | `8` BeginString, `9` BodyLength, `35` MsgType, `49` SenderCompID, `56` TargetCompID, `34` MsgSeqNum, `52` SendingTime | `8`, `9`, `35` phải đứng đầu, đúng thứ tự đó |
| Body | Tuỳ MsgType | ví dụ `55` Symbol, `54` Side, `38` OrderQty |
| Trailer | `10` CheckSum | Luôn ở cuối, luôn ba chữ số |

Hai trường kiểm tra toàn vẹn được tính ra, không gõ tay:

- **BodyLength (9)** = số byte sau trường `9=...|` cho tới hết SOH ngay trước `10=`.
- **CheckSum (10)** = tổng mọi byte đứng trước `10=`, lấy modulo 256, viết thành ba chữ số.

Đây là hàm dựng một **NewOrderSingle** (`35=D`), lệnh giới hạn mua 100 cổ AAPL giá 189,25:

```python
SOH = "\x01"   # FIX field separator (byte 0x01), shown as | when printed


def fix_message(msg_type, fields, seq, sender="CLIENT1", target="EXCH"):
    """Build a FIX 4.4 message: header + body, then BodyLength(9) and CheckSum(10)."""
    header = [("35", msg_type), ("49", sender), ("56", target), ("34", str(seq)),
              ("52", "20261205-14:30:00.123")]
    body = "".join(f"{tag}={val}{SOH}" for tag, val in header + fields)
    head = f"8=FIX.4.4{SOH}9={len(body)}{SOH}"            # BodyLength = bytes after 9=..| up to 10=
    checksum = sum((head + body).encode()) % 256           # sum of all bytes before 10=, mod 256

    return f"{head}{body}10={checksum:03d}{SOH}"


def parse(raw):
    """Split a FIX message into a dict tag -> value (fine for messages without repeating groups)."""
    return dict(f.split("=", 1) for f in raw.strip(SOH).split(SOH))


new_order = fix_message("D", [
    ("11", "ORD-0001"),            # ClOrdID: OUR id for this order (must be unique)
    ("55", "AAPL"),                # Symbol
    ("54", "1"),                   # Side: 1 = Buy, 2 = Sell
    ("60", "20261205-14:30:00.123"),  # TransactTime
    ("38", "100"),                 # OrderQty
    ("40", "2"),                   # OrdType: 1 = Market, 2 = Limit
    ("44", "189.25"),              # Price (limit orders only)
    ("59", "0"),                   # TimeInForce: 0 = Day, 3 = IOC, 4 = FOK
], seq=2)

print(new_order.replace(SOH, "|"))
print("length in bytes:", len(new_order))

msg = parse(new_order)
print("BodyLength:", msg["9"], " CheckSum:", msg["10"], " Side:", msg["54"])
```

```text
8=FIX.4.4|9=131|35=D|49=CLIENT1|56=EXCH|34=2|52=20261205-14:30:00.123|11=ORD-0001|55=AAPL|54=1|60=20261205-14:30:00.123|38=100|40=2|44=189.25|59=0|10=185|
length in bytes: 154
BodyLength: 131  CheckSum: 185  Side: 1
```

Một lệnh 100 cổ tốn 154 byte văn bản, không có tên trường: ý nghĩa nằm ở số tag, vì thế dân FIX ai rồi cũng thuộc lòng `35`, `11`, `54`, `38`, `44`.

> **Hiểu lầm thường gặp:** "Hàm parse bằng dict ở trên là một FIX parser." FIX thật có **repeating group** (nhóm lặp: nhiều bên hoặc nhiều leg trong một message, cùng một tag lặp lại theo thứ tự quy định). Ở production hãy dùng một engine đàng hoàng (QuickFIX, QuickFIX/J hoặc bản thương mại).

---

## 4. Tầng phiên của FIX: logon, heartbeat và sequence number

FIX có hai tầng. **Tầng ứng dụng** chở message nghiệp vụ (lệnh, khớp lệnh). **Tầng phiên (session)** bảo đảm chúng tới đúng thứ tự, đúng một lần, trên một kết nối TCP có thể rớt bất cứ lúc nào.

| MsgType (35) | Tên | Mục đích |
|---|---|---|
| `A` | Logon | Mở phiên: `98=0` (không mã hoá), `108=30` (HeartBtInt, giây) |
| `0` | Heartbeat | "Tôi còn sống", gửi khi không có gì khác được gửi trong HeartBtInt giây |
| `1` | TestRequest | "Bạn còn sống không?", buộc bên kia trả Heartbeat có `112` TestReqID |
| `2` | ResendRequest | "Gửi lại từ `7` BeginSeqNo tới `16` EndSeqNo" (`16=0` nghĩa là "mọi thứ sau đó") |
| `4` | SequenceReset | Kèm `123=Y` (GapFill): "nhảy tới `36` NewSeqNo", dùng thay cho gửi lại các message quản trị cũ |
| `3` | Reject | Từ chối ở tầng phiên một message sai định dạng |
| `5` | Logout | Kết thúc phiên có trật tự |

### Sequence number là trái tim của FIX

Mỗi bên đánh số mọi message mình gửi bằng `34` MsgSeqNum, bắt đầu từ 1 cho một phiên mới (thường là mỗi ngày giao dịch), và **cả hai bên lưu lại số này qua các lần kết nối lại**. Với mỗi message đến, bên nhận so 34 với số mình đang chờ:

```python
def on_inbound(expected, seq, poss_dup=False):
    """FIX session rule for an incoming MsgSeqNum(34). Returns (new_expected, action)."""
    if seq == expected:
        return expected + 1, "process"

    if seq > expected:                           # we missed messages: ask for them again
        return expected, f"queue it, send ResendRequest 35=2 7={expected} 16=0"

    if poss_dup:                                 # lower seq with PossDupFlag 43=Y: a resend we already have
        return expected, "ignore duplicate"

    return expected, "seq too low without 43=Y: serious error, Logout and alert"


expected = 57

for seq, dup in [(57, False), (58, False), (61, False), (59, True), (40, False)]:
    expected_before = expected
    expected, action = on_inbound(expected, seq, dup)
    print(f"expected {expected_before:>2}, got 34={seq:<2} 43={'Y' if dup else 'N'} -> {action}")
```

```text
expected 57, got 34=57 43=N -> process
expected 58, got 34=58 43=N -> process
expected 59, got 34=61 43=N -> queue it, send ResendRequest 35=2 7=59 16=0
expected 59, got 34=59 43=Y -> process
expected 60, got 34=40 43=N -> seq too low without 43=Y: serious error, Logout and alert
```

- Một **khoảng trống** (nhận 61 khi đang chờ 59) kích hoạt ResendRequest; bên kia gửi lại kèm `43=Y` (**PossDupFlag**) hoặc gửi SequenceReset-GapFill cho các message quản trị không đáng gửi lại.
- Một số **quá thấp** mà không có PossDupFlag nghĩa là hai bên bất đồng về lịch sử: chính sự cố lúc 3 giờ sáng. Thường là kho lưu sequence của engine bị xoá khi khởi động lại nên nó đăng nhập với `34=1`. Cách sửa là thống nhất reset với đối tác, ví dụ `141=Y` (ResetSeqNumFlag) khi Logon nếu rules of engagement cho phép.

**Heartbeat** phát hiện kết nối chết mà TCP chưa nhận ra: nếu không nhận được gì trong khoảng HeartBtInt cộng một biên độ, gửi TestRequest; không ai trả lời nghĩa là phiên đã chết.

> **Góc phỏng vấn:** "Chuyện gì xảy ra khi phiên FIX kết nối lại sau một lần crash?" Đăng nhập với sequence number đã lưu; bên nào thấy khoảng trống thì gửi ResendRequest; message được gửi lại kèm PossDupFlag hoặc bị bỏ qua bằng GapFill. Đừng bao giờ gửi lại *lệnh* một cách mù quáng: một lệnh bị gửi lại như lệnh mới là một lệnh kép.

---

## 5. Message ứng dụng của FIX: lệnh và execution report

Vòng đời lệnh: bạn gửi **NewOrderSingle** (`35=D`, `11=ORD-0001`); sàn trả lời bằng các **ExecutionReport** (`35=8`): chấp nhận, khớp một phần, khớp hết. Muốn đổi giá hoặc khối lượng, bạn gửi Cancel/Replace (`35=G`, `11=ORD-0002` mới, `41=ORD-0001`); muốn huỷ, gửi `35=F` với ClOrdID mới nhất trong `41`. Lệnh huỷ hay sửa bị từ chối sẽ trả về dạng `35=9` OrderCancelReject.

Các trường chính trên **ExecutionReport** (`35=8`):

| Tag | Tên | Ý nghĩa |
|---|---|---|
| `11` / `41` | ClOrdID / OrigClOrdID | Id của bạn cho yêu cầu này / lệnh mà nó sửa |
| `37` | OrderID | Id do sàn đặt cho lệnh |
| `17` | ExecID | Id duy nhất của report này: dùng để bỏ bản lặp |
| `150` | ExecType | Điều vừa xảy ra: `0` New, `F` Trade, `4` Canceled, `5` Replaced, `8` Rejected |
| `39` | OrdStatus | Trạng thái hiện tại: `0` New, `1` PartiallyFilled, `2` Filled, `4` Canceled, `8` Rejected |
| `32` / `31` | LastQty / LastPx | Khối lượng và giá của lần khớp *này* |
| `14` / `151` / `6` | CumQty / LeavesQty / AvgPx | Tổng đã khớp, phần còn mở, giá khớp trung bình |

Xử lý ba report cho một lệnh 100 cổ:

```python
# Uses SOH and parse() from section 3.
# Three ExecutionReports (35=8) the exchange sends back for our order ORD-0001 (100 shares).
# Header/trailer fields are omitted to keep the example short.
reports = [
    "35=8|37=X9001|11=ORD-0001|17=E1|150=0|39=0|55=AAPL|54=1|38=100|14=0|151=100|6=0",
    "35=8|37=X9001|11=ORD-0001|17=E2|150=F|39=1|55=AAPL|54=1|38=100|32=40|31=189.25|14=40|151=60|6=189.25",
    "35=8|37=X9001|11=ORD-0001|17=E3|150=F|39=2|55=AAPL|54=1|38=100|32=60|31=189.20|14=100|151=0|6=189.22",
]
STATUS = {"0": "New", "1": "PartiallyFilled", "2": "Filled", "4": "Canceled", "8": "Rejected"}

position, cash, seen_exec_ids = 0, 0.0, set()

for raw in reports:
    m = parse(raw.replace("|", SOH))

    if m["17"] in seen_exec_ids:          # ExecID already processed (e.g. a resent duplicate)
        continue

    seen_exec_ids.add(m["17"])

    if m["150"] == "F":                    # ExecType F = Trade: a fill happened
        qty, px = int(m["32"]), float(m["31"])
        position += qty
        cash -= qty * px

    print(f"{STATUS[m['39']]:16s} cum={m['14']:>3s} leaves={m['151']:>3s} avg={m['6']}")

print("position:", position, " cash:", round(cash, 2), " check avg:", round(-cash / position, 4))
```

```text
New              cum=  0 leaves=100 avg=0
PartiallyFilled  cum= 40 leaves= 60 avg=189.25
Filled           cum=100 leaves=  0 avg=189.22
position: 100  cash: -18922.0  check avg: 189.22
```

Tính tay: (40 × 189,25 + 60 × 189,20) / 100 = 189,22. Đẳng thức `CumQty + LeavesQty = OrderQty` đúng trên mọi report của lệnh còn sống (0+100, 40+60, 100+0): một phép kiểm tra rẻ. (Code production dùng tick nguyên hoặc số thập phân, không dùng float.)

Hai quy tắc chặn được thua lỗ thật: **ClOrdID phải duy nhất** trong phiên (nó ghép phản hồi với yêu cầu và chỉ định mục tiêu của lệnh huỷ), và **vị thế chỉ thay đổi khi có khớp (150=F), đã lọc trùng bằng ExecID**, không bao giờ thay đổi theo lệnh bạn *đã gửi*.

---

## 6. Giao thức nhị phân của sàn: ITCH và OUCH

FIX quá dài dòng cho một feed đầy đủ của sàn. **TotalView-ITCH** của Nasdaq phát mọi sự kiện thêm, khớp, huỷ, xoá lệnh dưới dạng message nhị phân gọn, qua UDP multicast trong các gói **MoldUDP64** (có sequence number và dịch vụ gửi lại; bài 10). **OUCH** là giao thức gửi lệnh của Nasdaq qua TCP (**SoupBinTCP**).

Mỗi message ITCH có một byte loại, rồi các trường ở offset cố định, **big-endian**, giá là số nguyên với 4 chữ số thập phân ngầm định. "Add Order" (loại `A`) dài 36 byte:

```python
import struct

# Nasdaq TotalView-ITCH 5.0 "Add Order - No MPID Attribution" (message type 'A'), 36 bytes, big-endian:
#   type c | stock locate H | tracking H | timestamp 6 bytes (ns since midnight) | order ref Q |
#   side c ('B'/'S') | shares I | stock 8s (space padded) | price I (4 implied decimals)
def encode_add_order(locate, ts_ns, ref, side, shares, stock, price):
    ts6 = ts_ns.to_bytes(6, "big")

    return (struct.pack(">cHH", b"A", locate, 0) + ts6 +
            struct.pack(">QcI8sI", ref, side, shares, stock.ljust(8).encode(), round(price * 10_000)))


def decode_add_order(buf):
    msg_type, locate, _tracking = struct.unpack_from(">cHH", buf, 0)
    ts_ns = int.from_bytes(buf[5:11], "big")
    ref, side, shares, stock, price = struct.unpack_from(">QcI8sI", buf, 11)

    return {"type": msg_type.decode(), "locate": locate, "ts_ns": ts_ns, "ref": ref,
            "side": side.decode(), "shares": shares, "stock": stock.decode().strip(),
            "price": price / 10_000}


# 14:30:00.000123456 after midnight, in nanoseconds
ts = ((14 * 60 + 30) * 60) * 1_000_000_000 + 123_456
raw = encode_add_order(locate=13, ts_ns=ts, ref=88_001, side=b"B", shares=100, stock="AAPL", price=189.25)

print("bytes on the wire:", len(raw))
print(raw.hex(" "))
print(decode_add_order(raw))
```

```text
bytes on the wire: 36
41 00 0d 00 00 2f 79 c2 76 f2 40 00 00 00 00 00 01 57 c1 42 00 00 00 64 41 41 50 4c 20 20 20 20 00 1c e0 94
{'type': 'A', 'locate': 13, 'ts_ns': 52200000123456, 'ref': 88001, 'side': 'B', 'shares': 100, 'stock': 'AAPL', 'price': 189.25}
```

`41` là mã ASCII của `A`; bốn byte cuối `00 1c e0 94` là 1.892.500, tức 189,25. ITCH là dữ liệu **từng lệnh một** (L3): các message sau tham chiếu order ref 88001 để khớp, huỷ hay xoá nó, và bạn tự dựng sổ lệnh (bài 24 và 39).

---

## 7. SBE và chi phí thật của việc phân tích message

**SBE** (Simple Binary Encoding) là chuẩn message nhị phân của FIX Trading Community, được CME dùng cho market data (MDP 3.0) và gửi lệnh (iLink 3), và các sàn khác cũng cung cấp (ví dụ Binance có tài liệu cho luồng market data SBE, tính tới 2026). Nguyên tắc thiết kế:

- Một **schema XML** định nghĩa từng message; bộ sinh code tạo codec cho C++/Java/v.v.
- Trường kích thước cố định nằm ở **offset cố định**: decoder đọc ngay tại chỗ, không cần quét (**zero-copy**).
- Một header nhỏ (block length, template id, schema id, version) cho phép decoder cũ bỏ qua trường mới; dữ liệu độ dài thay đổi và group nằm sau khối cố định.

Đo thử: một chương trình C++ giải mã một lệnh (giá, khối lượng, chiều) 2 triệu lần từ văn bản kiểu FIX và từ một bố cục nhị phân 13 byte, xoay vòng 1.024 message khác nhau để không gì được cache. Phía văn bản, `parse_fix`, đi qua từng trường: `std::from_chars` cho số tag, `memchr` tìm SOH kế tiếp, và đổi từng chữ số của `44=189.25` thành 1.892.500 tick. Phía nhị phân đọc ở offset cố định:

```cpp
// Binary: fixed offsets, like SBE or ITCH. Read each field directly where it lies.
#pragma pack(push, 1)
struct WireOrder {
    int64_t price_ticks;
    uint32_t qty;
    char side;
};
#pragma pack(pop)

Order parse_binary(const char* buf) {
    WireOrder w;
    std::memcpy(&w, buf, sizeof(w));                     // safe unaligned read; compiles to loads

    return Order{w.price_ticks, w.qty, w.side};
}
```

Trên một lần chạy laptop (`-O2`, Apple M1 Pro; giá viết với bốn chữ số thập phân nên mỗi message 156 byte):

```text
text  : 156 bytes/msg,  369.5 ns/msg
binary: 13 bytes/msg,    0.9 ns/msg
same result: yes
```

Hai lần chạy nữa cho 405 và 353 ns với văn bản, 0,8 ns với nhị phân. Một FIX engine được tối ưu sẽ nhanh hơn parser đơn giản này, nhưng khoảng cách vẫn còn: văn bản phải quét từng byte và đổi từng chữ số, còn nhị phân chỉ là vài lệnh load. Ở hàng triệu message mỗi giây, điều đó quyết định một core có theo kịp hay không.

> **Hiểu lầm thường gặp:** "Nhị phân nghĩa là tôi cứ `memcpy` struct C++ lên dây." Chỉ khi hai bên thống nhất padding, alignment, thứ tự byte và phiên bản — đúng những thứ schema và code sinh ra của SBE lo giúp. ITCH là big-endian; CPU x86 và ARM là little-endian.

---

## 8. Market data qua WebSocket (kiểu crypto)

Các sàn crypto stream market data qua **WebSocket** (RFC 6455): một kết nối TCP (+TLS) bắt đầu bằng request HTTP có `Upgrade: websocket`, sau đó chở frame văn bản hoặc nhị phân theo cả hai chiều, cùng các frame **ping/pong** để kiểm tra còn sống. Bạn kết nối, có thể gửi một message JSON để subscribe, rồi nhận các sự kiện JSON. Chi tiết hay thay đổi, nên hãy đọc tài liệu hiện hành: tính tới 2026, luồng spot của Binance phục vụ từ `wss://stream.binance.com:9443` (hoặc 443), server của họ gửi ping và chờ pong, và đóng mỗi kết nối sau 24 giờ, nên bộ thu dữ liệu phải chủ động kết nối lại chứ không chỉ khi có lỗi.

### Dựng sổ lệnh cục bộ từ snapshot + diff

Đa số sàn phát các **diff** (thay đổi) của sổ lệnh qua WebSocket và một **snapshot** qua REST. Mỗi diff mang update id (Binance: `U` là id đầu, `u` là id cuối). Quy trình: đệm các diff, lấy snapshot có `lastUpdateId`, bỏ các diff đã nằm trong snapshot, áp phần còn lại theo thứ tự, đồng bộ lại nếu id nhảy cóc.

```python
# Local order book from a REST snapshot + WebSocket diffs (Binance-style U/u update ids).
# Quantities are absolute; 0 removes the level.

snapshot = {"lastUpdateId": 1002,
            "bids": {64000.0: 1.5, 63999.5: 2.0},
            "asks": {64000.5: 0.8, 64001.0: 1.2}}

# Events buffered from the WebSocket while we fetched the snapshot, then live ones.
events = [
    {"U": 998,  "u": 1001, "b": [[64000.0, 1.0]], "a": []},              # older than snapshot
    {"U": 1002, "u": 1004, "b": [[64000.0, 1.7]], "a": [[64000.5, 0.0]]}, # straddles 1002 -> first to apply
    {"U": 1005, "u": 1005, "b": [], "a": [[64001.0, 0.9]]},
    {"U": 1008, "u": 1009, "b": [[63999.5, 0.0]], "a": []},              # 1006-1007 missing!
]

book = {"bids": dict(snapshot["bids"]), "asks": dict(snapshot["asks"])}
last_id = snapshot["lastUpdateId"]


def apply(side, levels):
    for price, qty in levels:
        if qty == 0:
            book[side].pop(price, None)
        else:
            book[side][price] = qty


for ev in events:
    if ev["u"] <= last_id:
        print(f"skip  U={ev['U']} u={ev['u']} (already in snapshot)")
        continue

    if ev["U"] > last_id + 1:
        print(f"GAP   U={ev['U']} but expected {last_id + 1} -> drop book, fetch new snapshot")
        break

    apply("bids", ev["b"])
    apply("asks", ev["a"])
    last_id = ev["u"]
    best_bid, best_ask = max(book["bids"]), min(book["asks"])
    print(f"apply U={ev['U']} u={ev['u']} -> best bid {best_bid} / best ask {best_ask}, last_id={last_id}")
```

```text
skip  U=998 u=1001 (already in snapshot)
apply U=1002 u=1004 -> best bid 64000.0 / best ask 64001.0, last_id=1004
apply U=1005 u=1005 -> best bid 64000.0 / best ask 64001.0, last_id=1005
GAP   U=1008 but expected 1006 -> drop book, fetch new snapshot
```

Mức ask 64000.5 bị xoá (khối lượng 0), nên best ask chuyển lên 64001.0. Đây chính là ý tưởng gap của multicast (bài 10) nhưng trên TCP: ngay cả một luồng tin cậy cũng nhảy id khi sàn ngắt một consumer chậm hoặc khi bạn kết nối lại. Sàn gửi giá dưới dạng **chuỗi** trong JSON để bạn parse thành số thập phân chính xác; dùng float ở đây chỉ để demo cho gọn.

---

## 9. REST cho việc đặt lệnh

Trên đa số sàn crypto, bạn đặt lệnh bằng request HTTPS có chữ ký (nhiều sàn còn cho đặt lệnh qua WebSocket, đỡ phải dựng kết nối và TLS cho từng request). Một request ký theo kiểu Binance:

```python
import hashlib
import hmac
from urllib.parse import urlencode

API_SECRET = b"demo-secret-never-hardcode-a-real-one"    # real keys live in a secrets manager

params = {
    "symbol": "BTCUSDT",
    "side": "BUY",
    "type": "LIMIT",
    "timeInForce": "GTC",
    "quantity": "0.010",
    "price": "64000.50",
    "newClientOrderId": "mm-20261205-000042",   # OUR idempotency key: safe to retry
    "recvWindow": 5000,                          # reject if it arrives > 5 s after timestamp
    "timestamp": 1796481000123,                  # ms since epoch, from a synced clock
}
query = urlencode(params)
signature = hmac.new(API_SECRET, query.encode(), hashlib.sha256).hexdigest()

print("POST /api/v3/order")
print(query + "&signature=" + signature)
```

```text
POST /api/v3/order
symbol=BTCUSDT&side=BUY&type=LIMIT&timeInForce=GTC&quantity=0.010&price=64000.50&newClientOrderId=mm-20261205-000042&recvWindow=5000&timestamp=1796481000123&signature=8a4ed0f832d24f5fe979ff13f2aea61df0850f3006f119f6272e7cbf22044942
```

Code đặt lệnh REST ở production phải xử lý:

- **Ký**: HMAC-SHA256 trên đúng chuỗi query (một số sàn dùng khoá Ed25519 hoặc RSA). API key đi trong header; secret không bao giờ rời khỏi máy của bạn.
- **Đồng hồ**: `timestamp` + `recvWindow` từ chối request cũ, nên đồng hồ phải được đồng bộ NTP.
- **Timeout**: sau một lần timeout, bạn không biết lệnh đã tồn tại hay chưa. Hãy truy vấn bằng **client order id**, hoặc thử lại với **cùng** id để sàn từ chối bản trùng (ý tưởng ClOrdID của FIX khoác áo HTTP). Đừng bao giờ thử lại với id mới.
- **Rate limit**: vượt giới hạn là bị bóp băng thông hoặc bị cấm; hãy theo dõi các header giới hạn.

---

## 10. gRPC và Protocol Buffers cho service nội bộ

Bên trong hệ thống của mình, bạn kiểm soát cả hai đầu. **gRPC** (mã nguồn mở, từ Google) định nghĩa service trong file `.proto`, sinh code cho từng ngôn ngữ, và gửi lời gọi qua **HTTP/2** được mã hoá bằng **Protocol Buffers** (protobuf).

```protobuf
syntax = "proto3";

package risk.v1;

message OrderIntent {
  string client_order_id = 1;
  string symbol = 2;
  int64 price_ticks = 3;
  int64 qty = 4;
  bool is_buy = 5;
}

message RiskDecision {
  bool approved = 1;
  string reason = 2;
}

service RiskService {
  rpc Check(OrderIntent) returns (RiskDecision);   // unary call
}
```

gRPC hỗ trợ lời gọi **unary**, **server streaming**, **client streaming** và **bidirectional streaming**, cùng **deadline** (hãy đặt cho mọi lời gọi), tất cả ghép kênh trên một kết nối HTTP/2.

Protobuf gọn vì mỗi trường là một khoá (`field_number << 3 | wire_type`) cộng giá trị, và số nguyên là **varint** (7 bit mỗi byte, bit cao = "còn byte nữa"):

```python
import json


def varint(n):
    """Protobuf base-128 varint: 7 bits per byte, high bit = 'more bytes follow'."""
    out = bytearray()

    while True:
        byte = n & 0x7F
        n >>= 7

        if n:
            out.append(byte | 0x80)
        else:
            out.append(byte)
            return bytes(out)


def field_varint(number, value):          # wire type 0
    return varint(number << 3 | 0) + varint(value)


def field_string(number, text):           # wire type 2 = length-delimited
    data = text.encode()

    return varint(number << 3 | 2) + varint(len(data)) + data


# message Quote { string symbol = 1; int64 bid_ticks = 2; int64 ask_ticks = 3; uint32 bid_qty = 4; }
quote = (field_string(1, "BTCUSDT") + field_varint(2, 6_400_050) +
         field_varint(3, 6_400_060) + field_varint(4, 3))
as_json = json.dumps({"symbol": "BTCUSDT", "bid_ticks": 6400050, "ask_ticks": 6400060, "bid_qty": 3})

print("varint(300)  :", varint(300).hex(" "))
print("protobuf     :", len(quote), "bytes ->", quote.hex(" "))
print("JSON         :", len(as_json), "bytes ->", as_json)
```

```text
varint(300)  : ac 02
protobuf     : 21 bytes -> 0a 07 42 54 43 55 53 44 54 10 b2 d0 86 03 18 bc d0 86 03 20 03
JSON         : 79 bytes -> {"symbol": "BTCUSDT", "bid_ticks": 6400050, "ask_ticks": 6400060, "bid_qty": 3}
```

21 byte thay vì 79, không có tên trường trên dây. **Tiến hoá schema** là lợi ích còn lại: không bao giờ dùng lại số hiệu trường, thêm trường mới với số mới, và service cũ lẫn mới vẫn nói chuyện được với nhau.

gRPC hợp với các service risk, vị thế và PnL, cấu hình và API research giữa các service của chính bạn (trên AWS là ECS/EKS). Nó không hợp với hot path cỡ micro-giây bên trong một process (dùng hàng đợi, bài 9) hay kết nối tới sàn (hãy nói giao thức của sàn). Giải mã varint nhanh nhưng vẫn chậm hơn offset cố định của SBE.

---

## 11. Chọn giao thức

| Nhu cầu | Lựa chọn tốt | Vì sao |
|---|---|---|
| Lệnh tới broker / sàn truyền thống | FIX, hoặc giao thức nhị phân của sàn (OUCH, iLink 3) | Phiên chuẩn, sequence number, khôi phục |
| Market data đầy đủ trong colo | Feed nhị phân của sàn (ITCH, MDP 3.0/SBE) | Gọn, nhanh, một-tới-nhiều |
| Dữ liệu / lệnh crypto | WebSocket của sàn / API REST hoặc WebSocket có ký | Đó là thứ sàn cung cấp |
| Giữa các service của bạn | gRPC/protobuf (hoặc message bus, bài 12) | Hợp đồng có kiểu, streaming, tiến hoá schema |
| Bên trong một process, hot path | Không giao thức: struct trong ring buffer | Mã hoá là phí thời gian |
| Bản sao khớp lệnh cho back office | FIX drop copy | Bản ghi độc lập của mọi lần khớp |

Quy tắc ngón tay cái:

- **Chuẩn hoá ở biên**: mỗi adapter của sàn đổi sang kiểu sự kiện *của bạn* (tick nguyên, một enum cho chiều mua/bán, một quy ước timestamp); strategy không bao giờ thấy tag FIX hay JSON của sàn.
- **Giao thức nào cũng có sequence number ở đâu đó** (FIX `34`, MoldUDP64, update id): hãy kiểm tra chúng.
- **Mọi đường gửi lệnh đều cần một khoá idempotency** và một cách để hỏi "lệnh này có tồn tại không?" sau khi mất kết nối.

---

## 12. Bài tập thực hành

### Bài 1 — Tính BodyLength bằng tay

Một heartbeat là `8=FIX.4.4|9=??|35=0|49=CLIENT1|56=EXCH|34=7|52=20261205-14:30:00.123|10=...|`. BodyLength bằng bao nhiêu?

**Đáp án:** Đếm từ `35=` tới hết SOH trước `10=`: 5 (`35=0|`) + 11 (`49=CLIENT1|`) + 8 (`56=EXCH|`) + 5 (`34=7|`) + 25 (`52=...123|`) = **54**. Gọi `fix_message("0", [], seq=7)` đúng là cho ra `9=54` (và `10=227`).

### Bài 2 — Đọc các lần khớp

Một lệnh mua 500 cổ khớp 100 @ 50,10, 200 @ 50,20 và 200 @ 50,00. CumQty, LeavesQty, OrdStatus và AvgPx trên ExecutionReport cuối cùng?

**Đáp án:** CumQty 500, LeavesQty 0, `39=2` (Filled), AvgPx = (5.010 + 10.040 + 10.000) / 500 = **50,10**.

### Bài 3 — Khôi phục phiên

Engine của bạn đang chờ `34=120` và nhận được `34=125`. Bạn gửi gì, và đối tác có thể trả lời thế nào?

**Đáp án:** Xếp 125 vào hàng chờ và gửi `35=2` với `7=120`, `16=0`. Đối tác gửi lại 120–124 kèm `43=Y`, có thể thay các heartbeat bằng một `35=4` SequenceReset có `123=Y` và `36=` số kế tiếp. Sau đó bạn xử lý 125.

### Bài 4 — Giải mã giá ITCH

Trường giá ITCH chứa `00 12 d6 44`. Đó là giá bao nhiêu?

**Đáp án:** 0x0012D644 = 1.234.500; bốn chữ số thập phân ngầm định cho ra **123,45**.

### Bài 5 — Tìm bug

Một client đặt lệnh REST bị timeout sau 2 giây và thử lại với một `newClientOrderId` mới sinh. Điều gì có thể hỏng?

**Đáp án:** Request đầu có thể đã tới sàn, nên lần thử lại tạo ra **lệnh thứ hai** và nhân đôi vị thế. Hãy thử lại với **cùng** client order id (sàn sẽ từ chối bản trùng), hoặc truy vấn lệnh theo id đó trước.

### Bài 6 — Thiết kế

Một market maker crypto trên AWS có service risk riêng và cần một bản sao mọi lần khớp cho back office. Dùng giao thức nào cho từng kết nối?

**Đáp án:** Market data: WebSocket của sàn (hoặc luồng SBE nếu có), kèm kiểm tra snapshot + update id. Lệnh: API WebSocket hoặc REST có ký của sàn với client order id idempotent. Strategy → risk: kiểm tra từng lệnh ngay trong process trên hot path, gRPC có deadline cho hạn mức và vị thế. Khớp lệnh: luồng user-data riêng của sàn, được ghi lại và phát lại trên message bus của bạn (bài 12).

---

## 13. Tóm tắt

- Hệ thống giao dịch nói nhiều giao thức cùng lúc, và phần lớn sự cố xảy ra ở các ranh giới đó.
- **FIX**: văn bản `tag=value|`, header `8`/`9`/`35` đứng đầu, `10` CheckSum ở cuối; BodyLength và CheckSum được tính ra.
- **Tầng phiên** FIX (Logon `A`, Heartbeat `0`, TestRequest `1`, ResendRequest `2`, SequenceReset `4`, Logout `5`): **MsgSeqNum** (`34`) được lưu bền, PossDupFlag (`43`), gap fill.
- Lệnh: `35=D` đi, `35=8` về (ExecType `150`, OrdStatus `39`, CumQty/LeavesQty/AvgPx); **ClOrdID** duy nhất; vị thế tính từ các lần khớp, lọc trùng bằng **ExecID**.
- **ITCH/OUCH/SBE**: bố cục nhị phân cố định; giải mã mất khoảng 1 ns so với hàng trăm ns khi parse văn bản đơn giản trong lần đo của chúng ta.
- Dữ liệu qua **WebSocket**: snapshot + diff có update id, ping/pong, chủ động kết nối lại. Lệnh qua **REST**: ký, timestamp, rate limit, client order id idempotent.
- **gRPC/protobuf** giữa các service của bạn: hợp đồng có kiểu, streaming, varint, tiến hoá schema; không dùng trên hot path trong process.

### Thuật ngữ chính

| Thuật ngữ | Nghĩa dễ hiểu |
|---|---|
| FIX | Giao thức văn bản gồm các trường `tag=value` đánh số, cho lệnh và khớp lệnh |
| MsgSeqNum (34) | Bộ đếm message theo phiên để phát hiện khoảng trống |
| ResendRequest (35=2) | "Gửi lại cho tôi các message từ X tới Y" |
| ClOrdID (11) | Id duy nhất của bạn cho một yêu cầu đặt lệnh |
| ExecutionReport (35=8) | Báo cáo của sàn về trạng thái lệnh và các lần khớp |
| ITCH / OUCH | Giao thức nhị phân market data / gửi lệnh của Nasdaq |
| SBE | Mã hoá nhị phân theo schema với offset trường cố định |
| gRPC | Framework RPC trên HTTP/2 dùng Protocol Buffers |
| Varint | Cách mã hoá số nguyên dùng 7 bit mỗi byte |

### Đọc thêm

- Đặc tả FIX trực tuyến của FIX Trading Community (FIX 4.4, FIXT 1.1).
- Spec Nasdaq TotalView-ITCH 5.0 và OUCH; spec SBE (FIX Trading Community, GitHub).
- Tài liệu gRPC và Protocol Buffers (grpc.io, protobuf.dev).

Tiếp theo: **bài 12 — Kiến trúc hướng sự kiện**, nơi các message đã chuẩn hoá này trở thành sự kiện chảy qua một lõi tất định.
