# Dự án: Order book và matching engine bằng C++

## 1. Vì sao nên làm dự án này

**Limit order book** (sổ lệnh giới hạn) và **matching engine** (bộ khớp lệnh) là trái tim của mọi sàn giao dịch: chúng quyết định ai giao dịch với ai, ở giá nào, theo thứ tự nào. Tự xây một cái là dự án portfolio kinh điển của quant developer, vì chỉ trong một codebase nhỏ nó chạm vào mọi thứ mà người phỏng vấn ở công ty trading muốn thăm dò:

- **Vi cấu trúc thị trường** (chủ đề 24): ưu tiên giá–thời gian, maker và taker, khớp một phần.
- **Cấu trúc dữ liệu**: chọn cây, mảng hay hash map thể hiện trực tiếp ra latency.
- **C++ hiện đại** (chủ đề 5 và 7): kiểu giá trị, không cấp phát bộ nhớ trên hot path, bố cục thân thiện với cache.
- **Kỷ luật kỹ thuật**: test chốt chặt luật khớp lệnh, benchmark báo percentile trung thực, README giải thích các đánh đổi.

Hình dung buổi phỏng vấn: "Bạn đã viết matching engine? Sau khi lệnh cuối cùng ở mức giá tốt nhất bị huỷ, bạn tìm best ask mới thế nào? Latency p99 khi thêm lệnh là bao nhiêu, và bạn đo nó ra sao?" Chủ đề này cho bạn câu trả lời chạy được cho từng câu — mọi đoạn code dưới đây đều lấy từ một header biên dịch được bằng `clang++ -std=c++20 -O2 -Wall -Wextra` và qua hết test.

> **Lưu ý phạm vi.** Đây là dự án để học và làm portfolio, không phải phần mềm của sàn thật. Một sàn thật còn có lưu trữ bền vững, nhân bản, kiểm tra rủi ro, phiên đấu giá, rất nhiều loại lệnh và nhiều năm kiểm thử.

---

## 2. Yêu cầu và phạm vi

Hãy viết yêu cầu ra trước; chúng sẽ trở thành test của bạn.

| Mảng | Trong phạm vi (v1) | Ngoài phạm vi |
|---|---|---|
| Công cụ | Một symbol cho mỗi book | Định tuyến nhiều symbol |
| Loại lệnh | Limit (good-till-cancel), market | Stop, iceberg, post-only, đấu giá |
| Thao tác | Thêm, huỷ, giảm khối lượng | Sửa giá mà vẫn giữ ưu tiên |
| Ưu tiên | **Giá–thời gian**: giá tốt nhất trước, rồi lệnh cũ nhất trước | Khớp theo tỉ lệ (pro-rata) |
| Giá | **Tick** số nguyên trong một khoảng cố định | Giá số thực |
| Đầu ra | Danh sách trade cho mỗi lệnh tới | Feed market data, lưu trữ |
| Luồng | Lõi đơn luồng | Đầu vào lock-free nhiều producer |

Hai định nghĩa bạn sẽ dùng liên tục:

- **Maker** là lệnh đang nằm sẵn trên book; **taker** là lệnh mới tới, vượt qua spread và khớp với nó. Trade được in ở **giá của maker**.
- **Tick** là bước giá nhỏ nhất. Lưu giá dưới dạng tick số nguyên (10000 = 100.00 USD với tick 0.01 USD) giúp tránh lỗi làm tròn số thực — `0.1 + 0.2 != 0.3` không có chỗ trong matching engine.

Vì sao đơn luồng? Matching engine thật thường xử lý các sự kiện của một symbol **tuần tự** trên một core: thứ tự sự kiện *chính là* luật công bằng, và một luồng không lock vừa tất định vừa nhanh. Song song hoá đến từ việc chạy nhiều symbol trên nhiều core, mỗi symbol có một hàng đợi phía trước (ring buffer ở chủ đề 9).

---

## 3. Khớp lệnh bằng tay

Trước khi viết code, hãy chạy luật trên giấy. Giá tính bằng tick (0.01 USD).

```text
 ASKS (sell)                 BIDS (buy)
 10010: [A1 qty 4]           9990: [B1 qty 5]
 10000: [A2 qty 4, A3 qty 6] <- A2 arrived before A3
```

Lệnh tới: **BUY 12 @ 10010** (limit), id 5.

1. Best ask là 10000 ≤ 10010, nên lệnh cắt qua spread. Trong mức 10000, A2 tới trước: khớp **4 @ 10000** (A2 hết). Rồi tới A3: khớp **6 @ 10000** (A3 hết). Mức 10000 trống, nên best ask chuyển lên 10010.
2. 10010 ≤ 10010 vẫn cắt qua. A1 có 4; taker còn cần 2: khớp **2 @ 10010**. A1 còn lại 2.
3. Taker đã khớp đủ, nên không có gì nằm lại trên book.

Giá trung bình của taker là (4×10000 + 6×10000 + 2×10010) / 12 = 10001.67 tick ≈ 100.0167 USD — tốt hơn giới hạn 10010, vì trade xảy ra ở giá của maker. Book sau đó: best bid 9990, best ask 10010 còn 2. Chạy đúng chuỗi này qua engine ở mục 5–7 in ra:

```text
maker 2  4 @ 10000
maker 3  6 @ 10000
maker 1  2 @ 10010
best bid 9990, best ask 10010, ask depth 2
```

> **Hiểu lầm phổ biến:** "Lệnh mua limit 10010 sẽ khớp ở 10010." Nó khớp ở giá của các lệnh đang chờ, từ tốt tới kém, cho tới mức giới hạn. Giá limit là mức giá tệ nhất chấp nhận được, không phải giá khớp.

---

## 4. Chọn cấu trúc dữ liệu

Engine cần bốn thao tác nhanh: tìm giá tốt nhất, thêm vào cuối một mức giá, lấy lệnh cũ nhất ra khỏi một mức, và tìm bất kỳ lệnh nào theo id (để huỷ).

| Nhu cầu | Lựa chọn sách giáo khoa | Lựa chọn low-latency (dự án này) |
|---|---|---|
| Các mức giá, có thứ tự | `std::map<Price, Level>` — O(log n), mỗi mức một node trên heap | `std::vector<Level>` đánh chỉ số bằng `price − min_price` — O(1) |
| Lệnh trong một mức (FIFO) | `std::list<Order>` — mỗi lệnh một lần cấp phát | Danh sách liên kết đôi **intrusive**: `prev`/`next` nằm ngay trong lệnh |
| Lưu lệnh | `new` cho mỗi lệnh | **Pool cấp phát trước** + free list — không `malloc` nào sau khi khởi động |
| Order id → lệnh | `std::unordered_map` | `std::vector<int32_t>` đánh chỉ số bằng id (id dày đặc) |
| Best bid / ask | `map.begin()` | Lưu sẵn `best_bid_` / `best_ask_`, chỉ quét lại khi mức tốt nhất trống |

```text
 asks_ (vector, one Level per tick)          pool_ (vector<Order>, pre-allocated)
 index: ... 10000 10001 ... 10010 ...        slot 7: {id 2, qty 4, prev -1, next 9}
             |                   |           slot 9: {id 3, qty 6, prev  7, next -1}
             v                   v           slot 4: {id 1, qty 4, prev -1, next -1}
       {head 7, tail 9}    {head 4, tail 4}
                                             slot_of_[id] -> slot   (cancel in O(1))
```

**Intrusive list** nghĩa là liên kết của danh sách nằm bên trong phần tử, nên thêm một lệnh vào một mức không cấp phát gì: bạn chỉ ghi hai số nguyên. Dùng **chỉ số thay cho con trỏ** giữ các node trong một mảng liên tục (tốt cho cache, chủ đề 7) và khiến cấu trúc có thể sao chép đơn giản.

Cái giá phải trả: mảng các mức giá cần một **khoảng giá giới hạn**. Với cổ phiếu 100 USD, tick 1 cent và biên ±10%, đó là khoảng 2,000 mức mỗi bên — rất nhỏ. Với BTC tick 0.10 USD trên khoảng 0–200,000 USD thì là hai triệu mức (xem bài tập 2), nên engine thật giữ một cửa sổ quanh giá hiện tại và dời tâm khi cần, hoặc dùng cây cho các mức giá ở xa.

---

## 5. Code 1: các kiểu và bố cục bộ nhớ

Các kiểu cốt lõi là struct thuần với trường số nguyên: không hàm ảo, không con trỏ, không thứ gì cấp phát bộ nhớ.

```cpp
using Price = int32_t;    // integer ticks, never floating point
using Qty = int32_t;
using OrderId = uint32_t;

enum class Side : uint8_t { Buy, Sell };

struct Trade {
    OrderId maker, taker;
    Price price;
    Qty qty;
};

struct Order {            // a node of an intrusive doubly linked list
    OrderId id = 0;
    Side side = Side::Buy;
    Price price = 0;
    Qty qty = 0;
    int32_t prev = -1;    // pool index of the previous order, -1 = none
    int32_t next = -1;
};

struct Level {            // all resting orders at one price, oldest first
    int32_t head = -1;
    int32_t tail = -1;
    Qty total = 0;
};
```

Trạng thái của book là vài vector, tất cả được định kích thước một lần trong constructor:

```cpp
    Price min_px_, max_px_;
    std::vector<Level> bids_, asks_;   // one slot per tick: O(1) level lookup
    std::vector<Order> pool_;          // pre-allocated order nodes
    std::vector<int32_t> free_;        // free pool slots (stack)
    std::vector<int32_t> slot_of_;     // order id -> pool slot, -1 if not resting
    Price best_bid_, best_ask_;
```

```cpp
    OrderBook(Price min_px, Price max_px, uint32_t max_ids)
        : min_px_(min_px), max_px_(max_px),
          bids_(max_px - min_px + 1), asks_(max_px - min_px + 1),
          pool_(max_ids), slot_of_(max_ids, -1),
          best_bid_(min_px - 1), best_ask_(max_px + 1) {
        free_.reserve(max_ids);

        for (int32_t i = static_cast<int32_t>(max_ids) - 1; i >= 0; --i) free_.push_back(i);
    }
```

Free list là một stack các slot trong pool. Lấy một slot là `back()` + `pop_back()`; trả lại là `push_back()` vào dung lượng đã reserve từ trước — không cấp phát trên hot path. `slot_of_` ánh xạ thẳng order id sang slot; điều này giả định id là số nguyên dày đặc nhỏ hơn `max_ids`, đúng khi engine tự cấp id. Nếu id do client chọn, hãy dùng hash map đã `reserve()` dung lượng.

---

## 6. Code 2: khớp lệnh và đặt lệnh chờ

Các hàm public kiểm tra đầu vào rồi dùng chung một vòng lặp khớp:

```cpp
    // Limit order: match what crosses, rest the remainder. False = rejected.
    bool add_limit(OrderId id, Side side, Price px, Qty qty, std::vector<Trade>& out) {
        if (px < min_px_ || px > max_px_ || qty <= 0) return false;
        if (id >= slot_of_.size() || slot_of_[id] >= 0) return false;  // unknown or live id

        qty = match(id, side, px, qty, out);

        if (qty > 0) rest(id, side, px, qty);

        return true;
    }

    // Market order: match at any price, never rests (unfilled part is dropped).
    void add_market(OrderId id, Side side, Qty qty, std::vector<Trade>& out) {
        match(id, side, side == Side::Buy ? max_px_ : min_px_, qty, out);
    }
```

`match` duyệt phía đối diện từ giá tốt nhất vào trong, và trong mỗi mức thì từ lệnh cũ nhất (`head`) trở đi — đó là ưu tiên giá–thời gian trong tám dòng:

```cpp
    Qty match(OrderId taker, Side side, Price limit, Qty qty, std::vector<Trade>& out) {
        const Side maker_side = side == Side::Buy ? Side::Sell : Side::Buy;

        while (qty > 0) {
            Price px = side == Side::Buy ? best_ask_ : best_bid_;
            bool crosses = side == Side::Buy ? (has_ask() && px <= limit)
                                             : (has_bid() && px >= limit);

            if (!crosses) break;

            Level& lvl = level(maker_side, px);

            while (qty > 0 && lvl.head != -1) {     // oldest order first
                int32_t s = lvl.head;
                Order& m = pool_[s];
                Qty fill = m.qty < qty ? m.qty : qty;
                out.push_back({m.id, taker, px, fill});  // trade at the maker's price
                qty -= fill;

                if (fill == m.qty) {
                    remove(s);                       // may move best_ask_/best_bid_
                } else {
                    m.qty -= fill;
                    lvl.total -= fill;
                }
            }
        }

        return qty;
    }
```

Phần còn lại của lệnh limit được nối vào **cuối** (tail) mức giá của nó, nên những lệnh tới sau ở cùng giá sẽ xếp hàng phía sau:

```cpp
    void rest(OrderId id, Side side, Price px, Qty qty) {
        int32_t s = free_.back();
        free_.pop_back();
        pool_[s] = Order{id, side, px, qty, -1, -1};
        slot_of_[id] = s;

        Level& lvl = level(side, px);
        pool_[s].prev = lvl.tail;                    // append at the tail: time priority

        if (lvl.tail != -1) {
            pool_[lvl.tail].next = s;
        } else {
            lvl.head = s;
        }

        lvl.tail = s;
        lvl.total += qty;

        if (side == Side::Buy && px > best_bid_) best_bid_ = px;
        if (side == Side::Sell && px < best_ask_) best_ask_ = px;
    }
```

Những chi tiết nên nói ra trong buổi phỏng vấn:

- Giá trade là giá của mức `px`, tức là giá của **maker**.
- Lệnh market chỉ là một lần khớp với giới hạn đặt ở biên của khoảng giá, phần chưa khớp bị bỏ.
- Vector đầu ra do bên gọi sở hữu và được dùng lại, nên việc xuất trade cũng không cấp phát (sau vài lần gọi đầu làm tăng capacity).

---

## 7. Code 3: huỷ, giảm khối lượng và giá tốt nhất

Huỷ và giảm khối lượng tìm lệnh qua `slot_of_` trong O(1):

```cpp
    bool cancel(OrderId id) {
        if (id >= slot_of_.size() || slot_of_[id] < 0) return false;

        remove(slot_of_[id]);

        return true;
    }

    // Reduce quantity in place: keeps time priority. (Price change = cancel + new.)
    bool reduce(OrderId id, Qty new_qty) {
        if (id >= slot_of_.size() || slot_of_[id] < 0) return false;

        Order& o = pool_[slot_of_[id]];

        if (new_qty <= 0 || new_qty >= o.qty) return false;

        level(o.side, o.price).total -= o.qty - new_qty;
        o.qty = new_qty;

        return true;
    }
```

Việc gỡ lệnh tháo node trong O(1) và, chỉ khi nó làm trống mức **tốt nhất**, mới quét ra ngoài để tìm mức không trống tiếp theo:

```cpp
    void remove(int32_t s) {
        Order& o = pool_[s];
        Level& lvl = level(o.side, o.price);

        if (o.prev != -1) pool_[o.prev].next = o.next; else lvl.head = o.next;
        if (o.next != -1) pool_[o.next].prev = o.prev; else lvl.tail = o.prev;

        lvl.total -= o.qty;
        slot_of_[o.id] = -1;
        free_.push_back(s);

        if (lvl.head == -1) {                        // level emptied: maybe move best
            if (o.side == Side::Buy && o.price == best_bid_) {
                while (best_bid_ >= min_px_ && bids_[best_bid_ - min_px_].head == -1) --best_bid_;
            } else if (o.side == Side::Sell && o.price == best_ask_) {
                while (best_ask_ <= max_px_ && asks_[best_ask_ - min_px_].head == -1) ++best_ask_;
            }
        }
    }
```

Phép quét tốn O(khoảng cách tới mức kế tiếp), thường chỉ vài tick vì thanh khoản tập trung gần giá tốt nhất. Nếu book có thể có khoảng trống rộng, hãy giữ một **bitmap các mức không trống** và tìm bit bật tiếp theo bằng lệnh đếm số 0 đầu/cuối (count leading/trailing zeros) — 64 mức trong một word.

Vì sao `reduce` từ chối *tăng* khối lượng? Sàn cấp ưu tiên thời gian cho khối lượng bạn đã xếp hàng. Tăng khối lượng tại chỗ sẽ cho phép chen hàng với khối lượng mới, nên tăng khối lượng (hay đổi giá) phải là huỷ cộng lệnh mới ở cuối hàng.

> **Góc phỏng vấn:** "Sau khi huỷ lệnh, bạn tìm giá tốt nhất tiếp theo thế nào?" Hãy nói về best được lưu sẵn, phép quét ra ngoài, trường hợp xấu nhất của nó, và cải tiến bằng bitmap. Rồi nói `std::map` cho bạn miễn phí điều gì (duyệt có thứ tự) và tốn gì (một node heap cho mỗi mức và việc lần theo con trỏ).

---

## 8. Test chốt chặt luật khớp lệnh

Test mã hoá các yêu cầu ở mục 2. Một harness tối giản với macro `CHECK` là đủ cho dự án portfolio (dùng GoogleTest hay Catch2 nếu bạn thích). Trích đoạn file test (các nhóm còn lại và phần cuối `main` được lược bớt):

```cpp
static int failures = 0;
#define CHECK(cond) \
    do { if (!(cond)) { std::printf("FAIL line %d: %s\n", __LINE__, #cond); ++failures; } } while (0)

int main() {
    std::vector<Trade> t;

    {   // 2. time priority: the older order at the same price fills first
        OrderBook b(9000, 11000, 100);
        t.clear();
        b.add_limit(1, Side::Sell, 10000, 10, t);
        b.add_limit(2, Side::Sell, 10000, 10, t);
        b.add_limit(3, Side::Buy, 10000, 15, t);
        CHECK(t.size() == 2 && t[0].maker == 1 && t[0].qty == 10);
        CHECK(t[1].maker == 2 && t[1].qty == 5 && b.depth(Side::Sell, 10000) == 5);
    }

    {   // 3. price priority, and the trade prints at the maker's price
        OrderBook b(9000, 11000, 100);
        t.clear();
        b.add_limit(1, Side::Sell, 10010, 4, t);
        b.add_limit(2, Side::Sell, 10000, 4, t);
        b.add_limit(3, Side::Buy, 10010, 6, t);
        CHECK(t.size() == 2 && t[0].maker == 2 && t[0].price == 10000);
        CHECK(t[1].maker == 1 && t[1].price == 10010 && t[1].qty == 2);
    }

    {   // 6. reducing quantity keeps time priority
        OrderBook b(9000, 11000, 100);
        t.clear();
        b.add_limit(1, Side::Sell, 10000, 10, t);
        b.add_limit(2, Side::Sell, 10000, 10, t);
        CHECK(b.reduce(1, 3));
        b.add_limit(3, Side::Buy, 10000, 3, t);
        CHECK(t.size() == 1 && t[0].maker == 1 && t[0].qty == 3);
    }
```

File đầy đủ có tám nhóm: giá tốt nhất, ưu tiên thời gian, ưu tiên giá và giá của maker, phần còn lại nằm chờ, huỷ và cập nhật giá tốt nhất, giảm khối lượng giữ ưu tiên, lệnh market không bao giờ nằm chờ, và đầu vào không hợp lệ (giá ngoài khoảng, khối lượng 0, trùng id đang sống). Biên dịch và chạy:

```text
$ clang++ -std=c++20 -O2 -Wall -Wextra -pthread tests.cpp -o tests && ./tests
all 8 test groups passed
```

Hãy biên dịch test cả với `-fsanitize=address,undefined`: lỗi chỉ số trong intrusive list im lặng ở `-O2` nhưng lộ ngay dưới AddressSanitizer. Bộ test trên chạy sạch dưới cả hai sanitizer.

Hai ý tưởng test nữa gây ấn tượng với người review:

- **Differential testing** (kiểm thử đối chiếu): cho cùng một chuỗi thao tác ngẫu nhiên chạy qua hai cài đặt độc lập và so từng trade. Benchmark ở mục 9 làm đúng điều này với một phiên bản `std::map`.
- **Bất biến sau mỗi thao tác** (trong bản debug): best bid < best ask, `total` của mỗi mức bằng tổng các lệnh trong đó, mọi id đang nằm chờ đều trỏ về đúng slot của nó.

---

## 9. Harness benchmark

Một benchmark cần **workload thực tế, tái lập được** và **cách đo trung thực**.

Workload (sinh một lần bằng `std::mt19937_64` với seed 42, để cả hai engine thấy cùng một chuỗi 2,000,000 thao tác): 55% lệnh limit cách giá mid vài tick, mid trôi chậm (một số lệnh cắt qua spread và khớp), 40% lệnh huỷ id ngẫu nhiên trước đó (nhiều id đã không còn, giống luồng lệnh thật), 5% lệnh market nhỏ.

Baseline là thiết kế sách giáo khoa:

```cpp
// Baseline: the "textbook" design with node-based standard containers.
class MapBook {
    struct Node { OrderId id; Qty qty; };
    using Queue = std::list<Node>;
    struct Loc { Side side; Price px; Queue::iterator it; };

    std::map<Price, Queue, std::greater<Price>> bids_;   // best (highest) first
    std::map<Price, Queue> asks_;                        // best (lowest) first
    std::unordered_map<OrderId, Loc> where_;
```

Vòng lặp đo gọi cùng ba hàm trên mỗi engine:

```cpp
    for (const Op& op : ops) {
        trades.clear();
        auto a = time_each ? clock::now() : clock::time_point{};

        if (op.kind == Kind::Limit) {
            book.add_limit(op.id, op.side, op.px, op.qty, trades);
        } else if (op.kind == Kind::Cancel) {
            book.cancel(op.id);
        } else {
            book.add_market(op.id, op.side, op.qty, trades);
        }

        if (time_each) ns.push_back((clock::now() - a).count());

        n_trades += static_cast<int64_t>(trades.size());

        for (const Trade& t : trades) traded += t.qty;
    }
```

Mỗi engine chạy hai lượt: một lượt không đo từng thao tác, để lấy throughput; một lượt đo từng thao tác bằng `std::chrono::steady_clock`, để lấy percentile. Trên một lần chạy ở một chiếc laptop (Apple M1 Pro, clang 21, `-O2`):

```text
array+pool  46.4 M ops/s   trades 924375  volume 22362803
std::map     9.9 M ops/s   trades 924375  volume 22362803
array+pool p50   41 ns  p99   166 ns  p99.9    250 ns  max   33458 ns
std::map   p50   84 ns  p99   542 ns  p99.9    875 ns  max 1614375 ns
```

Đọc kết quả này một cách trung thực:

- Cả hai engine tạo ra **đúng cùng 924,375 trade và cùng tổng khối lượng** — differential test đã qua, nên so sánh tốc độ là so cùng một việc.
- Throughput: nhanh hơn khoảng **4.7 lần** trên máy và workload này. Số của bạn sẽ khác theo CPU, compiler và workload; hãy ghi là "trên máy của tôi", kèm cấu hình.
- Số đo từng thao tác đi theo bậc khoảng 42 ns (41, 84, 166, 250…). Đó là **độ phân giải của timer** `steady_clock` trên máy này, không phải của engine. "p50 bằng 41 ns" thật ra nghĩa là "dưới một tick đồng hồ"; với thao tác rất ngắn, con số throughput (46.4 triệu thao tác/giây ≈ trung bình 22 ns mỗi thao tác) là thước đo tốt hơn. Trên Linux x86 bạn sẽ có độ phân giải mịn hơn.
- Các giá trị **max** (33 µs, 1.6 ms) chủ yếu do hệ điều hành ngắt luồng, cộng với việc cấp phát của `std::map`. Những cái đuôi như vậy là lý do hệ thống giao dịch pin luồng vào core riêng (chủ đề 9).
- Đo từng thao tác cộng thêm chi phí hai lần đọc đồng hồ vào mỗi số đo; hãy ghi rõ harness có overhead.

---

## 10. Các bước tối ưu, theo thứ tự

Thứ tự tối ưu quan trọng không kém bản thân các mẹo. Một trình tự hợp lý cho dự án này:

1. **Đúng trước đã**: bản `std::map`, có test. Giữ nó mãi làm "oracle" cho differential test.
2. **Tick số nguyên**: không có số thực trong giá hay khối lượng.
3. **Mảng các mức giá**: tra cứu giá O(1), bộ nhớ liên tục.
4. **Pool + intrusive list**: không cấp phát cho mỗi lệnh; các node nằm trong một mảng.
5. **Vector id → slot dày đặc** thay cho hash map, khi id cho phép.
6. **Dùng lại buffer đầu ra** (vector `trades`) thay vì trả về vector mới.
7. **Đo sau mỗi bước** với cùng workload có seed; giữ một bảng trong README.

Các bước tiếp theo, chỉ khi profiler bảo cần: bitmap cho việc tìm giá tốt nhất; tách trường nóng (price, qty, next) khỏi trường nguội (client id, timestamp); `[[likely]]`/`[[unlikely]]` cho các nhánh kiểm tra; pin luồng và pre-fault bộ nhớ lúc khởi động; một hàng đợi SPSC lock-free phía trước engine. Hãy profile bằng `perf` (Linux) hoặc Instruments (macOS) thay vì đoán.

> **Hiểu lầm phổ biến:** "`std::map` là O(log n), vậy là ổn." Big-O giấu hằng số. Mỗi node của map và của list là một lần cấp phát heap riêng, nằm rải rác trong bộ nhớ; lần theo con trỏ giữa chúng tốn cache miss (chủ đề 7). Bản dùng mảng thắng chủ yếu nhờ bố cục bộ nhớ, không phải nhờ độ phức tạp tiệm cận.

---

## 11. Phiên bản Rust và cách trình bày trên GitHub

### Ghi chú khi port sang Rust

Cùng thiết kế này chuyển sang Rust (chủ đề 6) rất tự nhiên. Dùng chỉ số thay cho con trỏ đặc biệt hợp với Rust, vì nó tránh được những phản đối của borrow checker với danh sách liên kết tự tham chiếu:

```rust
#[derive(Clone, Copy, PartialEq, Eq)]
enum Side { Buy, Sell }

#[derive(Clone, Copy)]
struct Order { id: u32, side: Side, price: i32, qty: i32, prev: Option<u32>, next: Option<u32> }

#[derive(Clone, Copy, Default)]
struct Level { head: Option<u32>, tail: Option<u32>, total: i32 }

struct OrderBook {
    bids: Vec<Level>,
    asks: Vec<Level>,
    pool: Vec<Order>,          // pre-allocated, like the C++ pool
    free: Vec<u32>,
    slot_of: Vec<Option<u32>>, // order id -> pool slot
    best_bid: i32,
    best_ask: i32,
}
```

`Option<u32>` thay cho giá trị canh `-1` và khiến việc "không có lệnh kế tiếp" không thể bị quên. Môi trường của khoá học này không cài Rust, nên đoạn trên mới chỉ được kiểm tra bằng cách đọc; hãy viết phần còn lại với `cargo test` và benchmark bằng crate `criterion`. Với cùng bố cục, hiệu năng nên nằm cùng khoảng với C++.

### Trình bày dự án

Người review dành khoảng hai phút cho repository của bạn. Hãy làm hai phút đó có giá trị:

```text
orderbook/
  README.md          what it does, rules, design diagram, benchmark table, limitations
  include/orderbook.hpp
  tests/tests.cpp    + a sanitizer build
  bench/bench.cpp    seeded workload, std::map baseline, percentile output
  docs/design.md     data-structure choices and the optimisation log
  .github/workflows/ci.yml   build + tests + ASan/UBSan on every push
```

Trong README: luật khớp lệnh trong một bảng, bảng benchmark **kèm cấu hình máy và compiler**, một ghi chú rõ ràng "không phải phần mềm production", và danh sách "nếu làm tiếp tôi sẽ làm gì" (bitmap tìm giá tốt nhất, replay message kiểu ITCH, chia nhiều symbol). Danh sách đó cho thấy khả năng phán đoán — thứ mà buổi phỏng vấn thật sự kiểm tra.

---

## 12. Bài tập thực hành

### Bài 1 — Khớp lệnh bằng tay

Bid: 10000 `[B1 qty 3]`, 9995 `[B2 qty 2, B3 qty 5]` (B2 tới trước). Lệnh tới **SELL 7 @ 9990**. Liệt kê các trade và book sau đó.

**Đáp án:** Best bid 10000 ≥ 9990: **3 @ 10000** với B1. Mức kế tiếp 9995: **2 @ 9995** với B2, rồi **2 @ 9995** với B3 (B3 còn 3). Khớp đủ 7, không có gì nằm chờ. Chạy qua engine in ra:

```text
maker 1  3 @ 10000
maker 2  2 @ 9995
maker 3  2 @ 9995
best bid 9995, bid depth 3, has ask 0
```

### Bài 2 — Ước lượng kích thước mảng mức giá

Ở đây `sizeof(Level)` là 12 byte. Hai mảng mức giá cần bao nhiêu bộ nhớ cho BTC với tick 0.10 USD trên khoảng 0–200,000 USD?

**Đáp án:** 200,000 / 0.10 = 2,000,000 tick, cộng một = 2,000,001 mức mỗi bên. 2,000,001 × 12 B ≈ **24 MB mỗi bên, 48 MB cho cả hai** — phần lớn là bộ nhớ nguội. Tốt hơn: một cửa sổ, chẳng hạn ±5% quanh giá hiện tại (khoảng 64,000 mức ở giá 64,000 USD), dời tâm khi giá trôi, còn lệnh ở xa nằm trong một cây dự phòng.

### Bài 3 — Tìm vòng lặp vô hạn

Một đồng nghiệp xoá khối "level emptied: maybe move best" khỏi `remove()`. Test nào bị treo, và vì sao?

**Đáp án:** Sau khi lệnh cuối cùng ở best ask khớp hết hoặc bị huỷ, `best_ask_` vẫn trỏ vào mức trống. Trong `match`, `crosses` vẫn đúng, vòng trong không làm gì vì `head == -1`, và `while (qty > 0)` lặp mãi. Nhóm test 3 là nhóm đầu tiên bị treo: lệnh mua của nó làm trống mức 10000 rồi quay mãi trên đó (đã kiểm chứng bằng cách xoá khối này và chạy bộ test). Treo còn tệ hơn crash ở production: engine im lặng ngừng xử lý.

### Bài 4 — Thêm lệnh IOC

Thêm lệnh limit **immediate-or-cancel**: khớp ngay những gì cắt qua được, không bao giờ để phần còn lại nằm chờ.

**Đáp án:** Đó là `add_limit` bỏ đi lời gọi `rest`:

```cpp
    // Immediate-or-cancel: trade what crosses now, drop the rest.
    bool add_ioc(OrderId id, Side side, Price px, Qty qty, std::vector<Trade>& out) {
        if (px < min_px_ || px > max_px_ || qty <= 0) return false;

        match(id, side, px, qty, out);

        return true;
    }
```

Với một lệnh SELL 3 @ 10000 đang chờ, `add_ioc(2, Side::Buy, 10000, 5, t)` tạo một trade 3 và không để lại bid nào — 2 phần chưa khớp bị bỏ (kết quả: `IOC trades 1, filled 3, rests? no`).

### Bài 5 — Đọc benchmark

README của một người bạn ghi "p50 add-order latency: 41 ns", đo bằng vòng lặp `steady_clock` trên laptop M1. Bạn sẽ hỏi gì?

**Đáp án:** Độ phân giải timer là bao nhiêu? Ở đây khoảng 42 ns, nên 41 ns nghĩa là "dưới một tick", không phải một phép đo. Hãy hỏi số đo theo lô (tổng thời gian ÷ số thao tác: 1 / 46.4 triệu ≈ trung bình 22 ns ở đây), mô tả workload và seed, cấu hình máy và compiler, và percentile có tính cả overhead của timer không.

### Bài 6 — Sao không dùng `double`? (phỏng vấn)

"Vì sao lưu giá bằng số nguyên thay vì `double`?"

**Đáp án:** Số thực nhị phân không biểu diễn chính xác được phần lớn giá thập phân (`0.1 + 0.2 != 0.3`), nên hai lệnh ở "cùng" một giá có thể rơi vào hai mức khác nhau, và phép so sánh bằng trở nên mong manh. Tick số nguyên thì chính xác, so sánh bằng một lệnh máy, và dùng thẳng làm chỉ số cho mảng mức giá. Chỉ đổi sang số thập phân ở biên (parse đầu vào, xuất đầu ra).

---

## 13. Tóm tắt

- Matching engine áp dụng **ưu tiên giá–thời gian**: giá tốt nhất trước, trong cùng giá thì lệnh cũ nhất trước; trade in ở **giá của maker**.
- Viết yêu cầu trước; chúng trở thành **test**. Giữ lõi **đơn luồng** và tất định cho mỗi symbol.
- Bố cục low-latency: **tick số nguyên**, **mảng các mức giá**, **intrusive list** trong một **pool cấp phát trước**, ánh xạ **id → slot** dày đặc, giá tốt nhất được lưu sẵn.
- Huỷ lệnh là O(1); giá tốt nhất chỉ được quét lại khi mức tốt nhất trống (**bitmap** giúp ích cho book thưa).
- **Differential testing** với một engine `std::map` đơn giản bắt lỗi logic; sanitizer bắt lỗi chỉ số.
- Benchmark bằng **workload có seed**, báo **throughput và percentile**, ghi rõ cấu hình máy, và biết **độ phân giải timer**.
- Trên một lần chạy ở laptop, engine mảng+pool đạt khoảng 46 triệu thao tác/giây so với khoảng 10 triệu của `std::map`, với các trade giống hệt nhau.
- Trình bày như một sản phẩm: README có luật, sơ đồ, bảng benchmark, giới hạn và bước tiếp theo; CI có sanitizer.

### Thuật ngữ chính

| Thuật ngữ | Nghĩa đơn giản |
|---|---|
| Matching engine | Code ghép lệnh mới tới với lệnh đang chờ |
| Ưu tiên giá–thời gian | Giá tốt hơn trước; cùng giá thì lệnh sớm hơn trước |
| Maker / taker | Lệnh đang chờ / lệnh mới tới khớp với nó |
| Tick | Bước giá nhỏ nhất, lưu dưới dạng số nguyên |
| Intrusive list | Danh sách liên kết có liên kết nằm bên trong phần tử |
| Object pool | Bộ nhớ cho đối tượng được cấp một lần rồi dùng lại |
| Differential testing | So hai cài đặt trên cùng một đầu vào |
| Độ phân giải timer | Bước thời gian nhỏ nhất mà đồng hồ hiển thị được |

### Đọc thêm

- Chủ đề 24 của khoá học (vi cấu trúc thị trường) cho các loại lệnh và thuật ngữ order book.
- Đặc tả Nasdaq TotalView-ITCH — một định dạng message order book nhị phân thật để replay qua engine của bạn.
- *Trading and Exchanges* của Larry Harris — thị trường và luật khớp lệnh vận hành thế nào.

Tiếp theo: **chủ đề 40 — dự án: backtester hướng sự kiện và hệ thống paper trading trên AWS**.
