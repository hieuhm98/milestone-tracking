# Mạng độ trễ thấp

## 1. Vì sao quant developer cần nắm chủ đề này

Một market maker đang báo giá BTC-perp. Giá nhảy; sàn phát bản tin giao dịch; ba công ty cùng thấy và cùng gửi lệnh huỷ cho lệnh bán (ask) đã lỗi thời. Sàn xử lý message theo thứ tự đến. Lệnh huỷ đến đầu tiên an toàn. Hai công ty còn lại bị **"bắn tỉa" (picked off)**: lệnh ask của họ khớp ở mức giá cũ, giờ đã quá rẻ.

Người thứ nhất và người thứ ba có thể chỉ cách nhau vài micro-giây, và phần lớn số micro-giây đó dùng để **di chuyển byte**: qua cáp quang, qua switch, qua card mạng, qua network stack của hệ điều hành, vào process của bạn rồi lại đi ra. Logic strategy có thể chỉ mất 2 µs; quãng đường vào và ra có thể tốn hơn nhiều.

Bài này bàn về TCP và UDP, Nagle và `TCP_NODELAY`, feed **multicast** và **khoảng trống sequence (sequence gap)**, chi phí của **kernel** cùng **kernel bypass / zero-copy**, **colocation** và **hardware timestamping**, và cách **đo** latency cho trung thực (p50/p99/p99.9, coordinated omission).

Từ AWS bạn biết "vài mili-giây" là nhanh với một web API. Trong trading, vài mili-giây là cả thế kỷ với một số strategy và chẳng đáng kể với số khác; một phần công việc là biết strategy của mình sống ở thế giới nào.

---

## 2. Thời gian đi đâu: ngân sách latency

**Tick-to-trade** là thời gian từ lúc gói market data tới card mạng (NIC) của bạn tới lúc lệnh của bạn rời khỏi nó. **Wire-to-wire** là cùng ý tưởng nhưng đo trên dây cáp bên ngoài máy. Đường đi đơn giản hoá:

```text
 exchange matching engine
   |  (1) propagation: fibre / microwave, ~5 us per km of fibre
   v
 switch(es) in the data centre          (2) switching: sub-microsecond to a few us each
   v
 NIC: receive, DMA into memory          (3) NIC + PCIe: around a microsecond
   v
 kernel: interrupt, IP/UDP processing,  (4) kernel stack: several us, with a long tail
         copy to socket buffer, wake-up
   v
 your process: decode, book update,     (5) application: what YOU control directly
         strategy, risk check, encode
   v
 kernel send path -> NIC -> wire -> exchange (the same costs in reverse)
```

Các con số trong ngoặc chỉ là bậc độ lớn thô; giá trị thật phụ thuộc phần cứng, cấu hình và tải. Hai sự thật vật lý đáng nhớ:

- Ánh sáng trong cáp quang đi với tốc độ khoảng c / 1,47 ≈ 204.000 km/s, tức khoảng **4,9 µs mỗi km**. Trong không khí (vi ba – microwave) khoảng **3,3 µs mỗi km**.
- **Serialization delay** (độ trễ tuần tự hoá): đẩy các bit lên dây cũng tốn thời gian. Ở 10 Gb/s, một gói 1.500 byte mất 1.500 × 8 / 10e9 = **1,2 µs**; gói 100 byte mất **80 ns**. Gói nhỏ và đường truyền nhanh đều có ích.

Ví dụ: hai data centre cách nhau 1.200 km. Cáp quang theo đường thẳng mất 1.200 × 4,9 µs ≈ 5,9 ms một chiều; vi ba khoảng 1.200 × 3,34 µs ≈ 4,0 ms. Tuyến cáp thật dài hơn đường thẳng nên chênh lệch còn lớn hơn — đó là lý do các công ty xây mạng vi ba giữa các trung tâm giao dịch như Chicago và New Jersey.

> **Góc phỏng vấn:** "Latency trong hệ thống giao dịch đến từ đâu?" Đi hết đường: lan truyền, switch, serialization, NIC, kernel, ứng dụng, rồi chiều về. Sau đó nói phần nào phần mềm thay đổi được (kernel, ứng dụng) và phần nào cần tiền (colocation, NIC, vi ba).

---

## 3. TCP và UDP

| | **TCP** | **UDP** |
|---|---|---|
| Kết nối | Bắt tay, có trạng thái cho từng kết nối | Không: cứ gửi datagram |
| Giao nhận | Dòng byte tin cậy, đúng thứ tự; tự gửi lại dữ liệu mất | Best effort: gói có thể mất, lặp hoặc đảo thứ tự |
| Ranh giới message | Không có (dòng byte; bạn tự đóng khung message) | Mỗi datagram là một message |
| Kiểm soát luồng / tắc nghẽn | Có (có thể làm bạn chậm lại) | Không |
| Một-tới-nhiều | Không: mỗi bên nhận một kết nối | Có, nhờ **multicast** |
| Head-of-line blocking | Có: một segment mất làm kẹt mọi thứ phía sau | Không: các gói sau vẫn được giao ngay |
| Dùng điển hình trong trading | **Gửi lệnh** (FIX, giao thức lệnh nhị phân), REST, WebSocket | **Market data** từ sàn |

Vì sao chia như vậy? **Lệnh** không được mất hay lặp, và cuộc hội thoại là một-một, nên độ tin cậy của TCP đáng giá (giao thức lệnh còn thêm sequence number riêng, bài 11). **Market data** đi tới hàng trăm bên nhận cùng lúc và cần công bằng, nên multicast UDP để mạng tự nhân bản một gói cho mọi người. Nếu mất một gói, tốt hơn là cứ xử lý dữ liệu mới và **khôi phục** chỗ trống riêng, thay vì làm kẹt cả feed như TCP.

Sàn crypto thì khác: market data công khai thường là **WebSocket chạy trên TCP** qua internet, chịu head-of-line blocking và jitter của internet — một lý do latency crypto tính bằng mili-giây.

Bẫy đóng khung TCP: một lần `recv()` có thể trả về nửa message, hoặc hai message rưỡi. Luôn lặp cho tới khi có đủ một khung (`read_exact` ở mục sau).

---

## 4. Thuật toán Nagle, delayed ACK và `TCP_NODELAY`

**Thuật toán Nagle** (RFC 896, 1984) được thiết kế cho mạng chậm đầy gói tí hon, như từng phím gõ của telnet. Quy tắc: nếu bạn đã gửi dữ liệu mà chưa được xác nhận (ACK), hãy **giữ lại** các lần ghi nhỏ tiếp theo và gửi gộp sau, khi ACK tới.

**Delayed ACK** là phần tương ứng ở bên nhận: bên nhận chờ một chút rồi mới ACK, mong gửi kèm ACK vào câu trả lời.

Riêng từng cái thì hợp lý. Gộp lại chúng có thể tạm thời "khoá chết" nhau:

```text
 client: send(header)  ----------------------------> server receives header, waits for body
 client: send(body)    -> HELD by Nagle (header not ACKed yet)
 server: delays its ACK, hoping to send a reply with it ... but it can't reply without the body
         ... delayed-ACK timer fires (Linux: tens of ms) ... ACK -> client
 client: Nagle releases body -------------------------> server replies
```

Nguyên nhân là mẫu **write-write-read**: hai lần ghi nhỏ rồi chờ phản hồi. Trong gửi lệnh, điều này có thể biến round trip 30 µs thành hàng chục mili-giây. Cách sửa trong hệ thống giao dịch là phổ quát: bật **`TCP_NODELAY`** trên mọi socket nhạy latency, và dựng mỗi message trong một buffer để nó đi ra bằng một lần `send()`.

Đây là phép đo trên giao diện loopback. Client gửi header 16 byte và body 16 byte bằng hai lần `send()`, rồi chờ câu trả lời 8 byte; ta đo 50 round trip khi bật và tắt Nagle. Phần lõi của client:

```cpp
    int fd = socket(AF_INET, SOCK_STREAM, 0);
    connect(fd, reinterpret_cast<sockaddr*>(&addr), sizeof(addr));
    int flag = nodelay ? 1 : 0;
    setsockopt(fd, IPPROTO_TCP, TCP_NODELAY, &flag, sizeof(flag));

    char header[16] = "HDR", body[16] = "BODY", ack[8];
    std::vector<double> us;

    for (int i = 0; i < 50; ++i) {
        auto t0 = std::chrono::steady_clock::now();
        send(fd, header, sizeof(header), 0);   // write #1: small header
        send(fd, body, sizeof(body), 0);       // write #2: small body (write-write-read)
        read_exact(fd, ack, sizeof(ack));      // wait for the reply
        auto t1 = std::chrono::steady_clock::now();
        us.push_back(std::chrono::duration<double, std::micro>(t1 - t0).count());
    }
```

`read_exact` gọi `recv()` lặp lại cho tới khi đủ 8 byte. Trên một lần chạy laptop (macOS, loopback):

```text
Nagle ON  (default)    : median round trip     140.2 us
TCP_NODELAY (Nagle OFF): median round trip      97.9 us
```

Qua nhiều lần chạy trên cùng chiếc laptop đang bận, trung vị dao động (khoảng 90–220 µs khi có Nagle, 35–100 µs khi không), nhưng lần nào Nagle cũng chậm hơn. macOS ACK lưu lượng loopback khá nhanh nên khoản phạt ở đây là vài chục micro-giây; trên Linux, nơi thời gian delayed ACK tối thiểu khoảng 40 ms, cùng mẫu đó có thể làm một round trip kẹt tới chừng ấy.

> **Hiểu lầm thường gặp:** "`TCP_NODELAY` làm TCP nhanh hơn." Nó chỉ ngăn kernel *giữ lại* các lần ghi nhỏ. Nếu code của bạn gọi năm lần `send()` tí hon cho mỗi lệnh, giờ bạn gửi năm gói: latency tốt hơn nhưng tốn overhead hơn. Hãy dựng cả message rồi gửi một lần.

---

## 5. Feed market data multicast

**IP multicast** gửi một gói tới một **địa chỉ nhóm (group address)** (224.0.0.0–239.255.255.255); switch sẽ nhân bản nó tới mọi cổng có bên nhận đã **tham gia (join)** nhóm (qua IGMP, kích hoạt từ code bằng `IP_ADD_MEMBERSHIP`). Bên gửi không biết có bao nhiêu bên nhận.

Các sàn thường phát mỗi feed trên **hai đường multicast giống hệt nhau, A và B**, qua hai đường mạng riêng. Nếu đường A rớt một gói, bản sao trên B thường vẫn còn. Lấy bản nào tới trước gọi là **line arbitration** (phân xử đường truyền, mục 6).

Một publisher và subscriber multicast nhỏ trên cùng một máy (chương trình đầy đủ đã biên dịch và chạy; các dòng khởi tạo socket được lược bớt ở đây). Bên gửi cố tình "làm mất" sequence 3; bên nhận phát hiện khoảng trống:

```cpp
constexpr const char* GROUP = "239.1.1.1";   // administratively scoped multicast group
constexpr uint16_t PORT = 30001;

struct Packet {                // a toy market data packet
    uint64_t seq;              // sequence number: detects gaps
    int64_t price_ticks;       // price in integer ticks
};

// Receiver (after socket() + bind() on PORT): JOIN the group.
ip_mreq mreq{};
inet_pton(AF_INET, GROUP, &mreq.imr_multiaddr);
mreq.imr_interface.s_addr = htonl(INADDR_ANY);

if (setsockopt(rx, IPPROTO_IP, IP_ADD_MEMBERSHIP, &mreq, sizeof(mreq)) != 0) {
    std::perror("IP_ADD_MEMBERSHIP");
    return 1;
}

// Sender thread: plain UDP sendto() to GROUP:PORT, no connection, no handshake.
for (uint64_t seq = 1; seq <= 5; ++seq) {
    if (seq == 3) continue;   // simulate a lost packet

    Packet p{seq, 6400000 + static_cast<int64_t>(seq)};
    sendto(tx, &p, sizeof(p), 0, reinterpret_cast<sockaddr*>(&dst), sizeof(dst));
}

// Receiver loop: compare each sequence number with the one we expect.
uint64_t expected = 1;
Packet p{};

while (recv(rx, &p, sizeof(p), 0) == static_cast<ssize_t>(sizeof(p))) {
    if (p.seq != expected) {
        std::printf("GAP: expected seq %llu, got %llu -> request retransmit / resync\n",
                    (unsigned long long)expected, (unsigned long long)p.seq);
    }

    std::printf("seq %llu price_ticks %lld\n", (unsigned long long)p.seq, (long long)p.price_ticks);
    expected = p.seq + 1;
}
```

```text
seq 1 price_ticks 6400001
seq 2 price_ticks 6400002
GAP: expected seq 3, got 4 -> request retransmit / resync
seq 4 price_ticks 6400004
seq 5 price_ticks 6400005
```

Lưu ý với feed thật:

- Gói thật là bố cục nhị phân do spec của sàn quy định, thường nhiều message trong một gói (bài 11 nói về ITCH và SBE). Chép nguyên một struct C lên dây chỉ chấp nhận được trong ví dụ đồ chơi.
- Giá là **số nguyên tick**, không phải `double`, để so sánh chính xác.
- Multicast không đi qua internet công cộng và không có trong một AWS VPC thông thường (AWS chỉ hỗ trợ qua multicast domain của Transit Gateway). Multicast của sàn được nhận trong colocation hoặc qua đường truyền riêng.

---

## 6. Mất gói và khoảng trống sequence

Mọi feed nghiêm túc đều gắn **sequence number** cho từng message (hoặc cho từng gói kèm số message, như khung **MoldUDP64** của Nasdaq). Bên nhận giữ `expected_seq`:

| Nhận được | Ý nghĩa | Hành động |
|---|---|---|
| `seq == expected` | Bình thường | Xử lý, `expected += 1` |
| `seq < expected` | Bản lặp (ví dụ bản sao từ đường B) | Bỏ |
| `seq > expected` | **Khoảng trống (gap)**: đã mất message | Đối chiếu với đường kia; nếu mất cả hai thì khôi phục |

### Phân xử đường A và B

Feed mô phỏng: 30 gói, mỗi đường mất khoảng 15% một cách độc lập, và mỗi đường có độ trễ và jitter riêng. Bộ phân xử xử lý gói theo thứ tự thời gian tới và giữ bản đầu tiên của mỗi sequence number.

```python
import numpy as np

rng = np.random.default_rng(42)
N = 30

# The exchange publishes seq 1..N on two multicast lines, A and B (identical packets).
# Each line loses ~15% of packets independently and arrives with its own jitter (microseconds).
arrivals = []

for line, base_delay in (("A", 5.0), ("B", 6.0)):
    for seq in range(1, N + 1):
        if rng.random() < 0.15:
            continue                                   # lost on this line

        t = seq * 10.0 + base_delay + rng.normal(0, 1.0)
        arrivals.append((t, seq, line))

arrivals.sort()                                        # process in arrival-time order
lost_a = sorted(set(range(1, N + 1)) - {s for _, s, l in arrivals if l == "A"})
lost_b = sorted(set(range(1, N + 1)) - {s for _, s, l in arrivals if l == "B"})
print("lost on A:", lost_a)
print("lost on B:", lost_b)

# Arbitration: take the first copy of each seq from either line, drop the late duplicate.
next_seq, gaps, used = 1, [], {"A": 0, "B": 0}

for t, seq, line in arrivals:
    if seq < next_seq:
        continue                                       # duplicate: already handled

    if seq > next_seq:
        gaps.append((next_seq, seq - 1))               # missing on BOTH lines -> recover

    used[line] += 1
    next_seq = seq + 1

print("first copy came from:", used)
print("gaps after arbitration:", gaps)
```

```text
lost on A: [3, 10, 20, 27]
lost on B: [2, 3, 8, 17, 24]
first copy came from: {'A': 22, 'B': 7}
gaps after arbitration: [(3, 3)]
```

Riêng đường A mất 4 gói và đường B mất 5, nhưng sau phân xử chỉ còn sequence 3 — mất trên **cả hai** — là khoảng trống thật. Đường B cung cấp 7 bản đầu tiên: những gói A làm mất, cộng vài gói mà jitter khiến B tới trước. (Đơn giản hoá: bộ phân xử này coi mọi sequence cũ hơn là bản lặp; bộ phân xử production còn giữ một cửa sổ ngắn cho gói tới hơi lệch thứ tự.)

### Khôi phục một khoảng trống thật

Khi cả hai đường cùng thiếu một message, sàn cung cấp một vài cách sau (xem spec từng sàn): **yêu cầu gửi lại (retransmission request)** tới một recovery server cho đoạn bị thiếu, trong lúc đó đệm các message mới hơn; hoặc một **feed snapshot / recovery** định kỳ phát toàn bộ trạng thái sổ lệnh, từ đó bạn dựng lại sổ rồi phát lại các bản cập nhật sau đó. Trong lúc chờ, **đánh dấu sổ lệnh là cũ (stale)**: đừng bao giờ giao dịch trên một sổ lệnh mà bạn biết là sai; rút báo giá trong lúc khôi phục là chuyện thường.

> **Hiểu lầm thường gặp:** "Chỉ thiếu một message, bỏ qua là được." Nếu message bị thiếu là "huỷ lệnh 123 ở giá 64.000", sổ lệnh của bạn giờ hiển thị thanh khoản không hề tồn tại. Có gap nghĩa là sổ lệnh ở trạng thái **không xác định** cho tới khi khôi phục xong.

---

## 7. Kernel tốn bao nhiêu

Trên đường nhận thông thường của Linux: NIC ghi gói vào bộ nhớ bằng DMA và phát **interrupt**; driver và **softirq** chạy các tầng IP và UDP/TCP; dữ liệu nằm trong buffer của socket; thread của bạn, đang chặn ở `recv()` hoặc `epoll_wait()`, được bộ lập lịch **đánh thức**; và `recv()`, một **system call**, **chép** byte sang buffer của bạn.

Từng bước đều nhanh, nhưng cộng lại tốn vài micro-giây, và những lần chậm (đánh thức bị trễ, interrupt rơi vào core đang bận) tạo ra phần **tail** dài. Đường gửi có chi phí đối xứng.

Các cách tinh chỉnh vẫn nằm trong kernel, từ rẻ tới can thiệp sâu hơn:

| Nút chỉnh | Tác dụng |
|---|---|
| `TCP_NODELAY` | Tắt Nagle trên socket TCP nhạy latency |
| Busy polling (`SO_BUSY_POLL`, `net.core.busy_poll`) | Thread nhận tự thăm dò hàng đợi của thiết bị thay vì ngủ chờ interrupt |
| Interrupt coalescing (`ethtool -C`) | Gộp interrupt tiết kiệm CPU nhưng thêm độ trễ; hệ low-latency giảm nó xuống |
| IRQ và thread affinity | Đặt interrupt của NIC và thread feed lên các core chọn sẵn trên cùng NUMA node (bài 9) |
| Socket buffer lớn hơn (`SO_RCVBUF`) | Chịu được đợt bùng nổ mà kernel không phải bỏ gói |
| `recvmmsg()` / `sendmmsg()` | Nhiều gói cho mỗi system call |

Bước tiếp theo là bỏ qua kernel hoàn toàn.

---

## 8. Kernel bypass và zero-copy

**Kernel bypass** nghĩa là process của bạn nói chuyện trực tiếp với card mạng từ user space: không interrupt, không system call, không chép vào buffer của socket. Một thread được pin sẽ busy-poll vòng nhận của NIC (đúng ý tưởng busy-spin ở bài 9).

| Công nghệ | Cách hoạt động | Thay đổi code |
|---|---|---|
| **OpenOnload** (Solarflare, nay thuộc AMD) | Network stack TCP/UDP ở user space, chặn các lời gọi socket thông thường | Thường không cần: chạy bằng `onload ./feed_handler` |
| **ef_vi** (cùng hãng) | API cấp thấp, thấy frame Ethernet thô | Nhiều |
| **DPDK** (mã nguồn mở) | Driver chế độ poll giành NIC khỏi tay kernel | Nhiều: không còn socket |
| **NVIDIA (Mellanox) VMA** | Tăng tốc tương thích socket cho NIC NVIDIA | Ít hoặc không |
| **FPGA / SmartNIC** | Giải mã feed, thậm chí gửi lệnh, bằng phần cứng | Kỹ thuật phần cứng |

Quy tắc ngón tay cái: bypass bớt được vài micro-giây mỗi chiều và, quan trọng hơn, làm phần tail gọn lại. Benchmark của nhà cung cấp là trường hợp tốt nhất; hãy đo trên phần cứng của chính bạn. Cái giá: core quay 100%, NIC chuyên dụng, debug khó hơn (`tcpdump` không thấy lưu lượng đã bypass nếu không có công cụ thêm), phụ thuộc nhà cung cấp.

### Zero-copy, `sendfile` và `io_uring`

"Zero-copy" nghĩa là byte không bị chép qua lại giữa buffer của kernel và của user:

- **`sendfile()`** gửi một file ra socket hoàn toàn bên trong kernel. Rất hợp để phục vụ file market data đã ghi; không liên quan tới các lệnh tí hon.
- **`MSG_ZEROCOPY`** (Linux) tránh việc chép cho các lần `send()` lớn; với message nhỏ, chi phí quản lý của nó còn lớn hơn phần tiết kiệm.
- **`io_uring`** (Linux 5.1+, 2019) chia sẻ một vòng submission và một vòng completion giữa process và kernel, nên bạn xếp nhiều thao tác I/O và nhận kết quả với rất ít hoặc không có system call. Nó **không** phải bypass (network stack của kernel vẫn chạy), nhưng hợp với bộ thu dữ liệu và lưu trữ throughput cao.
- Các stack bypass vốn zero-copy: NIC ghi thẳng vào bộ nhớ mà process của bạn đọc.
- Bên trong process, zero-copy nghĩa là **phân tích tại chỗ (parse in place)** thay vì chép sang các object trung gian (SBE, bài 11).

```text
 normal path:    NIC -> kernel buffer --copy--> your buffer -> parse -> copy into objects
 bypass + in-place parse:   NIC -> ring your process owns -> read fields where they lie
```

> **Góc phỏng vấn:** "Kernel bypass là gì và bạn phải trả giá gì?" Cơ chế (thăm dò hàng đợi NIC từ user space, không syscall, không chép), lợi ích (vài micro-giây và phần tail gọn hơn), chi phí (đốt core, phần cứng đặc biệt, phụ thuộc nhà cung cấp, khó quan sát hơn).

---

## 9. Colocation và địa lý

Phần mềm không thắng được tốc độ ánh sáng, nên các công ty nhạy latency đặt server **ngay cạnh matching engine** (bộ khớp lệnh).

- **Colocation (colo)**: thuê chỗ đặt rack ngay trong data centre của sàn (ví dụ nổi tiếng ở Mỹ: NYSE ở Mahwah, NJ; Nasdaq ở Carteret, NJ; CME ở Aurora, IL). Server của bạn nối với sàn qua một sợi cáp **cross-connect**.
- **Quy tắc công bằng**: các sàn thường cấp cho mọi khách colo cùng một độ dài cáp tới matching engine (equidistant cabling), nên vị trí trong toà nhà không quan trọng.
- **Giữa các sàn** (ví dụ futures chỉ số ở Chicago so với ETF ở New Jersey): tuyến cáp quang ngắn nhất hoặc đường **vi ba**, vì sóng radio trong không khí nhanh hơn ánh sáng trong thuỷ tinh.
- **Crypto**: đa số sàn chạy trên cloud công cộng. Tìm xem endpoint API của sàn nằm ở region nào (AWS Tokyo thường được nhắc tới với một số sàn lớn, nhưng hãy kiểm tra vì điều này thay đổi) và chạy bot ở cùng region, thậm chí cùng availability zone.

Trong colo, đường mạng ngắn và ổn định, nên **kernel và code của bạn** trở thành phần chính của latency — đó là lúc các mục trước phát huy tác dụng.

---

## 10. Đồng hồ và hardware timestamping

Muốn đo micro-giây, bạn cần đồng hồ đáng tin.

- **Timestamp phần mềm** (`clock_gettime()`, `std::chrono`): lấy khi code của bạn chạy tới đó, đã bao gồm độ trễ của kernel và bộ lập lịch.
- **Timestamp của kernel** (`SO_TIMESTAMPNS`): lúc kernel xử lý gói.
- **Timestamp phần cứng** (`SO_TIMESTAMPING` với NIC hỗ trợ): lúc gói chạm cổng mạng. Đây là chuẩn tham chiếu cho tick-to-trade và bản ghi gói (packet capture).

Đồng hồ trên các máy khác nhau còn trôi lệch nhau, nên phải đồng bộ:

| Phương pháp | Độ chính xác điển hình | Ghi chú |
|---|---|---|
| **NTP** qua internet | Cỡ mili-giây | Ổn cho log, không đủ để đo latency |
| NTP trên mạng nội bộ tốt | Xuống tới vài chục micro-giây | Phụ thuộc nhiều vào cấu hình |
| **PTP** (IEEE 1588) với hardware timestamping | Dưới micro-giây | Chuẩn trong colo; cần NIC và switch hỗ trợ PTP |

Quy định pháp lý cũng quan tâm: ở EU, MiFID II (RTS 25) yêu cầu công ty giao dịch tần suất cao giữ đồng hồ lệch không quá **100 µs so với UTC** và ghi timestamp với **độ mịn 1 µs hoặc tốt hơn**.

Quy tắc thực tế: chỉ so sánh các timestamp đến từ **cùng một đồng hồ**. "Giờ sàn gửi so với giờ tôi nhận" trộn hai đồng hồ và chỉ tốt bằng mức đồng bộ giữa chúng; "NIC tôi nhận so với NIC tôi gửi" (tick-to-trade trong một máy) chỉ dùng một đồng hồ.

---

## 11. Đo latency: percentile, tail và coordinated omission

Latency là một **phân phối**, không phải một con số. Luôn báo cáo:

- **p50** (trung vị): trường hợp điển hình.
- **p99, p99.9**: phần **tail**, các trường hợp 1/100 và 1/1.000.
- **max**: thường chỉ xảy ra một lần, nhưng phải giải thích được.

Vì sao tail quan trọng hơn trung bình:

- Một lệnh trễ một lần mỗi 1.000 message nghĩa là trễ **nhiều lần mỗi giây** trên một feed bận.
- **Khuếch đại do fan-out**: nếu một quyết định phải chờ 10 message độc lập, mỗi cái có 1% khả năng chậm hơn p99, thì xác suất ít nhất một cái chậm là 1 − 0,99^10 ≈ **9,6%**. "Vấn đề 1%" của bạn giờ ảnh hưởng gần một trong mười quyết định.

### Coordinated omission

Một lỗi benchmark phổ biến, được Gil Tene đặt tên: bộ test **vòng kín (closed-loop)** gửi một request, chờ trả lời, rồi mới gửi cái tiếp theo. Nếu hệ thống khựng 200 ms, bộ test cũng ngừng gửi 200 ms và chỉ ghi **một** mẫu chậm. Thực tế thị trường vẫn gửi message trong lúc khựng, và từng cái đều phải xếp hàng phía sau.

```python
import numpy as np

rng = np.random.default_rng(42)

INTERVAL_US = 100.0        # a market data message arrives every 100 us
N = 100_000                # 10 seconds of messages
STALL_US = 200_000.0       # one 200 ms hiccup in the middle (GC pause, swapping, ...)

service = rng.lognormal(mean=np.log(20.0), sigma=0.3, size=N)   # normal cost ~20 us
service[N // 2] += STALL_US

# Naive closed-loop tester: send, wait for the reply, record, send the next one.
# It records the stall ONCE, and sends nothing while it waits.
naive = service

# Open-loop view: messages keep arriving on schedule and queue up behind the stall.
# Latency = finish time - arrival time.
arrival = np.arange(N) * INTERVAL_US
real = np.empty(N)
free_at = 0.0

for i in range(N):
    start = max(arrival[i], free_at)
    free_at = start + service[i]
    real[i] = free_at - arrival[i]

for name, x in (("naive (closed loop)", naive), ("on schedule (open loop)", real)):
    p50, p99, p999 = np.percentile(x, [50, 99, 99.9])
    print(f"{name:24s} p50 {p50:6.1f}  p99 {p99:9.1f}  p99.9 {p999:9.1f}  max {x.max():9.1f}  (us)")

print("messages that waited > 1 ms:", int((real > 1000).sum()))
```

```text
naive (closed loop)      p50   19.9  p99      40.4  p99.9      50.7  max  200025.2  (us)
on schedule (open loop)  p50   20.1  p99  120936.9  p99.9  192074.3  max  200025.2  (us)
messages that waited > 1 ms: 2520
```

Cùng hệ thống, cùng cú khựng: báo cáo ngây thơ nói p99 = 40 µs, báo cáo trung thực nói 121 ms, vì 2.520 message bị kẹt phía sau cú khựng. **HdrHistogram** ghi phân phối gọn nhẹ và có thể hiệu chỉnh coordinated omission; ở production, hardware timestamp trên một network tap thấy mọi gói dù process của bạn có đang thức hay không.

> **Tự thử:** đổi `INTERVAL_US` thành 1000 (thị trường yên ắng hơn) rồi chạy lại. Cú khựng vẫn vậy, nhưng ít message xếp hàng phía sau hơn, nên p99 vòng mở giảm xuống. Tail latency phụ thuộc vào tải, không chỉ vào code.

---

## 12. Bài tập thực hành

### Bài 1 — Ngân sách tốc độ ánh sáng

Server colo của bạn cách matching engine 300 m cáp quang. Của đối thủ là 150 m. Đoạn cáp thừa làm bạn mất bao nhiêu latency một chiều?

**Đáp án:** thừa 150 m × 4,9 µs/km = 0,15 km × 4,9 µs/km ≈ **0,74 µs**, khoảng 735 ns. Nhỏ, nhưng trong cuộc đua phân thắng bại bằng vài trăm nano-giây thì đáng kể — đó là lý do các sàn cân bằng độ dài cáp.

### Bài 2 — Serialization

Mất bao lâu để đưa một message lệnh 64 byte lên dây ở 10 Gb/s, và một gói 1.500 byte ở 1 Gb/s?

**Đáp án:** 64 × 8 / 10e9 = **51,2 ns**. 1.500 × 8 / 1e9 = **12 µs**. Trên đường truyền chậm, riêng kích thước gói đã tốn vài micro-giây.

### Bài 3 — Tìm bug Nagle

Một order gateway ghi header FIX 20 byte rồi body 60 byte bằng hai lần `send()`, rồi chờ xác nhận của sàn. p50 round trip ở production khoảng 40 ms trên Linux, trong khi sàn nói họ trả lời trong 50 µs. Bạn sửa gì?

**Đáp án:** Đây là mẫu write-write-read: Nagle giữ body lại tới khi header được ACK, còn bên kia trì hoãn ACK (delayed ACK tối thiểu trên Linux ≈ 40 ms). Bật `TCP_NODELAY` trên socket **và** ghép header + body vào một buffer để đi ra bằng một lần `send()`.

### Bài 4 — Tự phân xử

Đường A giao sequence 1, 2, 4, 5, 7. Đường B giao 1, 3, 4, 6. Message nào đến từ B, và còn khoảng trống không?

**Đáp án:** A cung cấp 1, 2, 4, 5, 7; B lấp **3** và **6**. Hợp lại = 1–7, nên **không có gap**. Nếu cả hai đường cùng thiếu 6, bạn sẽ đánh dấu sổ lệnh stale và yêu cầu gửi lại hoặc dựng lại từ feed snapshot.

### Bài 5 — Khuếch đại tail

Mỗi feed trong 5 feed độc lập của các sàn có 1% khả năng mỗi quyết định gặp một message chậm hơn p99 của nó. Xác suất một quyết định cần cả 5 feed gặp ít nhất một message chậm là bao nhiêu? Còn với 100 message, mỗi cái 0,1%?

**Đáp án:** 1 − 0,99^5 ≈ **4,9%**. 1 − 0,999^100 ≈ **9,5%**. Quyết định càng phải chờ nhiều thứ, tail của từng thứ càng quan trọng.

### Bài 6 — Chọn stack

Bạn đang xây (a) một bộ thu market data crypto lưu 40 luồng WebSocket từ endpoint cloud của các sàn vào S3, và (b) một market maker futures CME trong colo ở Aurora. Dùng kernel bypass cho cái nào?

**Đáp án:** (a) Không: jitter của internet tính bằng mili-giây; một bộ thu async I/O trên kernel thường là quá đủ, và độ tin cậy quan trọng hơn. (b) Có: trong colo đường đi ngắn nên kernel chiếm phần lớn latency; dùng OpenOnload hoặc tương tự trên một core được pin và cô lập, và hardware timestamp để đo.

### Bài 7 — Đọc benchmark

Một nhà cung cấp nói feed handler của họ có "latency trung bình 1,8 µs". Bạn hỏi ba câu gì?

**Đáp án:** (1) p99, p99.9 và max là bao nhiêu? (2) Đo vòng mở ở tốc độ thực tế có cả đợt bùng nổ, hay vòng kín che giấu các cú khựng? (3) Đồng hồ nào: hardware timestamp trên dây, hay timestamp phần mềm bỏ qua NIC và kernel?

---

## 13. Tóm tắt

- Latency = lan truyền (~4,9 µs/km cáp quang) + switch + serialization + NIC + kernel + code của bạn, cả hai chiều.
- **TCP** cho gửi lệnh, **UDP multicast** cho market data của sàn; market data công khai của crypto thường là WebSocket trên TCP.
- **Nagle + delayed ACK** làm kẹt mẫu write-write-read: bật `TCP_NODELAY` và gửi mỗi message bằng một lần `send()`.
- **Sequence number** làm lộ khoảng trống; **phân xử A/B** che được phần lớn việc mất gói; mất trên cả hai đường nghĩa là sổ lệnh không xác định cho tới khi **gửi lại** hoặc khôi phục từ **snapshot**.
- Kernel tốn vài micro-giây và một tail dài: tinh chỉnh nó hoặc **bypass** nó (OpenOnload, DPDK, FPGA). `io_uring`, `sendfile`, `MSG_ZEROCOPY` giảm syscall và việc chép nhưng không phải bypass.
- **Colocation** và vi ba thắng mọi mẹo phần mềm; với crypto, chạy trong cloud region của sàn.
- Chỉ so sánh timestamp **cùng đồng hồ**; dùng **hardware timestamp** và **PTP**.
- Báo cáo **p50/p99/p99.9/max**, đo vòng mở, cẩn thận với **coordinated omission** và fan-out.

### Thuật ngữ chính

| Thuật ngữ | Nghĩa dễ hiểu |
|---|---|
| Tick-to-trade | Thời gian từ lúc market data vào tới lúc lệnh ra |
| Serialization delay | Thời gian đẩy các bit của một gói lên dây |
| Thuật toán Nagle | Kernel giữ các lần ghi nhỏ tới khi dữ liệu trước được ACK |
| `TCP_NODELAY` | Tuỳ chọn socket tắt Nagle |
| Multicast | Một gói được giao tới mọi bên nhận đã join nhóm |
| Phân xử A/B (line arbitration) | Lấy bản đầu tiên của mỗi message từ hai feed giống nhau |
| Sequence gap | Thiếu sequence number: sổ lệnh không còn đáng tin |
| Kernel bypass | Dùng NIC từ user space, không syscall, không chép |
| Colocation | Server của bạn đặt trong data centre của sàn |
| PTP | Precision Time Protocol: đồng bộ đồng hồ dưới micro-giây |
| Coordinated omission | Benchmark ngừng đo đúng lúc hệ thống bị khựng |

### Đọc thêm

- Gil Tene, "How NOT to Measure Latency" (bài nói).
- Tài liệu kernel Linux, `Documentation/networking/timestamping.rst`.
- Một spec feed thật, ví dụ Nasdaq TotalView-ITCH trên MoldUDP64.

Tiếp theo: **bài 11 — FIX, WebSocket, gRPC và giao thức nhị phân**, các định dạng đi trên những đường mạng này.
