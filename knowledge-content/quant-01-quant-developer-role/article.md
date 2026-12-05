# Vai trò Quant Developer và lộ trình phía trước

## 1. Vì sao điều này quan trọng: notebook làm mất tiền

Một quant researcher cho bạn xem một Jupyter notebook. Một chiến lược đơn giản trên BTC perpetual, năm năm dữ liệu theo giờ, **Sharpe ratio** (lợi nhuận chia cho độ biến động — một kiểu "điểm chất lượng" của lợi nhuận) bằng 2,1. Đội cấp cho nó một ít vốn. Ba tuần sau, tuần nào nó cũng lỗ.

Không ai mắc lỗi hiển nhiên. Nhưng bạn tìm ra những khe hở nhỏ giữa notebook và thế giới thật:

- Notebook khớp mọi lệnh ở **giá mid** (điểm giữa giá mua tốt nhất và giá bán tốt nhất). Thực tế, chiến lược phải trả **spread** và **phí taker** cho mỗi giao dịch.
- Notebook dùng giá đóng cửa của mỗi nến để vừa ra quyết định *vừa* giao dịch tại chính giá đó. Khi chạy thật, quyết định đến sau giá đóng cửa vài trăm mili giây, ở một mức giá khác.
- Notebook bỏ qua **funding payment** (khoản thanh toán định kỳ giữa bên long và bên short của hợp đồng perpetual swap).
- Lúc 3 giờ sáng, WebSocket của sàn rớt 40 giây; tiến trình live vẫn tiếp tục giao dịch dựa trên order book đã cũ.

Mọi mục trong danh sách đó đều là bài toán *kỹ thuật*. Lấp những khe hở này — làm cho nghiên cứu trung thực, backtest sát thực tế, giao dịch thật vững vàng — chính là công việc của một **quant developer**.

Khoá học này đưa bạn, một kỹ sư phần mềm đã biết API, AWS và DevOps, tới chỗ làm được công việc đó. Bài này giải thích vai trò là gì, nằm ở đâu, bạn đã có sẵn gì và khoá học được sắp xếp ra sao.

> **Không phải lời khuyên đầu tư.** Toàn bộ khoá học xem chiến lược là bài tập kỹ thuật và thống kê. Backtest là một giả thuyết, không phải lời hứa, và giao dịch bằng tiền thật cần giới hạn rủi ro chặt chẽ.

---

## 2. Ai làm gì trong một đội quant

Chức danh mỗi nơi một khác, nhưng phần lớn các đội giao dịch hệ thống (systematic trading) có bốn hay năm vai trò giống nhau. Hãy hình dung chúng như những vòng tròn chồng lên nhau, không phải những chiếc hộp tách biệt.

| Vai trò | Câu hỏi chính họ trả lời | Đầu ra điển hình |
|---|---|---|
| **Quant researcher** | "Có quy luật dự đoán được không, và mạnh đến đâu?" | Tín hiệu (signal), mô hình, ghi chú nghiên cứu nội bộ |
| **Trader** (hoặc portfolio manager, PM) | "Chấp nhận bao nhiêu rủi ro, và khi nào dừng?" | Vị thế, quyết định rủi ro, chịu trách nhiệm PnL |
| **Quant developer** | "Chạy việc này đúng, nhanh và an toàn mỗi ngày bằng cách nào?" | Data pipeline, backtester, hệ thống giao dịch, thư viện nghiên cứu |
| **Platform engineer** | "Hạ tầng chung có ổn định không?" | CI/CD, cluster, mạng, công cụ nội bộ |
| **Risk / operations** | "Có nằm trong giới hạn không? Mọi giao dịch đã thanh toán xong chưa?" | Kiểm tra giới hạn, đối soát, báo cáo |

Vài điều đáng chú ý:

- **Quant developer đứng giữa nghiên cứu và production**: researcher muốn lặp nhanh, production muốn đúng đắn. Bạn làm cho cả hai cùng khả thi.
- **Ranh giới thay đổi theo công ty.** Ở một quỹ crypto nhỏ, một người có thể vừa nghiên cứu, vừa code, vừa giao dịch; ở ngân hàng, vai trò này có thể là viết thư viện định giá bằng C++; ở một công ty HFT, đó là cắt từng micro giây khỏi feed handler.
- **PnL** (profit and loss — lãi và lỗ) là ngôn ngữ chung: "việc này thay đổi PnL hay rủi ro thế nào?"

> **Hiểu lầm thường gặp:** "Quant developer là quant researcher hạng junior." Không hẳn. Đây là một con đường sự nghiệp kỹ thuật riêng. Quant developer giỏi được trọng dụng chính vì họ là kỹ sư giỏi hơn phần lớn researcher, đồng thời hiểu đủ thống kê và thị trường để bắt được lỗi nghiên cứu.

---

## 3. Quant developer thực sự xây những gì

Đây là vòng đời của một giao dịch, và các hệ thống mà quant developer có thể phụ trách dọc đường đi.

```text
 Exchanges / vendors
        |
        v
 [1] Market data ingestion  --->  [2] Storage (Parquet on S3, ClickHouse, kdb+)
        |                                   |
        |                                   v
        |                          [3] Research tooling (Python libraries, notebooks)
        |                                   |
        |                                   v
        |                          [4] Backtester (vectorized + event-driven)
        |                                   |
        v                                   v
 [5] Live strategy engine  <---- same strategy code, same parameters
        |
        v
 [6] Pre-trade risk checks ---> [7] Order management / execution ---> Exchange
        |                                   |
        v                                   v
 [8] Monitoring, PnL, alerts, kill switch   [9] Reconciliation with the exchange
```

| # | Một việc điển hình |
|---|---|
| 1 | Phát hiện **sequence gap** (đứt số thứ tự) trong feed order book và đồng bộ lại từ snapshot |
| 2 | Chia partition hàng tỷ giao dịch theo ngày và mã để truy vấn chỉ mất vài giây |
| 3 | Cung cấp cho researcher một **as-of join** quote với trade đã được kiểm thử |
| 4 | Thêm phí, spread và độ trễ vào mô hình khớp lệnh để backtest bớt lạc quan |
| 5 | Chạy tín hiệu live qua đúng đường code mà backtest dùng |
| 6 | Từ chối mọi lệnh vượt khối lượng tối đa hoặc nằm ngoài dải giá cho phép |
| 7 | Chia nhỏ một lệnh lớn để giảm **market impact** (tự đẩy giá đi ngược mình) |
| 8 | Cảnh báo khi latency p99 hay vị thế vượt ngưỡng; xây **kill switch** (nút ngắt khẩn cấp) |
| 9 | Sau khi khởi động lại, so vị thế và lệnh đang mở với dữ liệu của sàn |

Phần lớn những việc này là backend thông thường: queue, database, retry, idempotency, dashboard. Khác biệt nằm ở cái giá của một bug: bug web hiện trang lỗi; bug trên đường đặt lệnh có thể gửi hàng nghìn lệnh trong vài giây.

---

## 4. Quant developer làm việc ở đâu: các loại công ty

| Loại công ty | Họ làm gì | Khung thời gian điển hình | Stack điển hình |
|---|---|---|---|
| **Prop trading firm** (giao dịch tự doanh) | Giao dịch bằng tiền của chính mình, không có khách hàng bên ngoài | Micro giây đến vài ngày | C++ (hoặc Rust) cho độ trễ, Python cho nghiên cứu |
| **Market maker** (nhà tạo lập thị trường) | Báo giá cả hai chiều mua và bán, ăn spread, quản lý tồn kho | Micro giây đến vài giây | C++, FPGA ở mức cực hạn, mạng rất nặng |
| **Systematic hedge fund** | Quản lý vốn bên ngoài bằng mô hình; thường nhiều chiến lược | Vài phút đến vài tháng | Python, C++, cụm nghiên cứu lớn |
| **Multi-manager platform** | Nhiều đội bán độc lập ("pod") dưới một khung rủi ro chung | Tuỳ từng pod | Tuỳ pod; đội rủi ro và dữ liệu trung tâm mạnh |
| **Ngân hàng (sell-side)** | Tạo lập thị trường cho khách, định giá phái sinh, quản lý rủi ro | Trong ngày đến nhiều năm | Thư viện định giá C++, Python, Java, kdb+/q |
| **Quỹ / công ty giao dịch crypto** | Giao dịch spot, perpetual, option crypto trên nhiều sàn | Mili giây đến vài tuần | Python, Rust, C++, Go; rất nhiều WebSocket và REST API |
| **Sàn giao dịch crypto** | Tự vận hành matching engine và market data | Micro giây (engine) | C++, Rust, Java, Go |

Bạn sẽ gặp những cái tên như Jane Street, Citadel Securities, Optiver và IMC (market maker) hay Two Sigma và D. E. Shaw (quỹ systematic). Điều quan trọng là khớp thế mạnh *của bạn* với loại công ty:

- **Cloud, dữ liệu và hệ thống phân tán** → quỹ systematic và công ty crypto; nền tảng dữ liệu của họ giống data engineering hiện đại trên AWS.
- **Hiệu năng tầng thấp** → market maker và prop firm HFT: C++, cache CPU, kernel-bypass networking (bài 5–10).
- **Tính đúng đắn, toán định giá, codebase lớn** → ngân hàng, nơi thường dùng kdb+/q cho dữ liệu tick.

> **Tự thử:** So sánh ba tin tuyển quant developer ở ba loại công ty khác nhau: ngôn ngữ lập trình và các từ về độ trễ ("microsecond", "real-time") cho bạn biết đó là loại công ty nào.

---

## 5. Khung thời gian: HFT, mid-frequency và low-frequency

"Bạn giữ vị thế trong bao lâu?" — câu hỏi này thay đổi toàn bộ phần kỹ thuật.

| | **High-frequency (HFT)** | **Mid-frequency** | **Low-frequency** |
|---|---|---|---|
| Thời gian giữ vị thế | Micro giây đến vài giây | Vài phút đến vài ngày | Vài ngày đến vài tháng |
| Lợi thế (edge) đến từ | Tốc độ, vị trí trong hàng đợi, vi cấu trúc thị trường | Quy luật thống kê ngắn hạn, dòng lệnh | Factor, xu hướng, cơ bản doanh nghiệp, phần bù rủi ro |
| Ngân sách độ trễ | Micro giây (đôi khi ít hơn) | Mili giây đến vài giây | Vài giây đến vài phút là ổn |
| Chạy ở đâu | Server **colocation** đặt ngay trong data centre của sàn | Colocation hoặc cloud gần sàn | Cloud thường là đủ |
| Ngôn ngữ | C++, Rust, FPGA | Python + hot path bằng C++/Rust | Chủ yếu Python |

Quy tắc nhớ nhanh: **khung thời gian càng ngắn, edge càng nằm ở kỹ thuật; càng dài, edge càng nằm ở nghiên cứu.** Một chiến lược theo ngày chẳng quan tâm 50 micro giây hay 500 mili giây. Một market maker chậm hơn đối thủ 50 micro giây sẽ bị "picked off" (bị bắt bài): nó khớp lệnh đúng vào lúc báo giá của nó đã cũ.

> **Hiểu lầm thường gặp:** "Quant trading nghĩa là HFT." HFT chỉ là một mảng nhỏ, chuyên biệt. Phần lớn vốn quant chạy ở mid và low frequency, nơi hạ tầng cloud, data engineering và Python đóng vai trò trung tâm — đúng thế mạnh hiện tại của bạn.

---

## 6. Vòng đời chiến lược: research → backtest → paper → live

Mọi chiến lược đi qua cùng một cái phễu. Mỗi cửa tồn tại để bắt một loại lỗi khác nhau.

```text
  Idea  -->  Research  -->  Backtest  -->  Paper trading  -->  Live (small)  -->  Live (scaled)
   |           |               |                |                   |                 |
   |      "is there a     "would it have    "does the live     "does it make      "does it still
   |       pattern?"       made money,       pipeline match     money with real    work at size?
   |                       after costs?"     the backtest?"     fills?"            is it decaying?"
   v
 Most ideas die here, and that is healthy.
```

| Giai đoạn | Diễn ra gì | Lỗi điển hình nó bắt được |
|---|---|---|
| **Research** | Hiệu ứng có lớn hơn nhiễu không, có ổn định qua các giai đoạn không? | Quy luật hoàn toàn do may mắn (data snooping) |
| **Backtest** | Mô phỏng giao dịch với chi phí, khớp lệnh và thời điểm sát thực tế | Look-ahead bias, bỏ quên phí, khớp lệnh phi thực tế |
| **Paper trading** | Code live chạy trên dữ liệu live nhưng không đặt lệnh thật (hoặc dùng **testnet** của sàn) | Bug trên đường dữ liệu live, chênh lệch về thời điểm |
| **Live, nhỏ** | Lệnh thật, khối lượng nhỏ, giới hạn chặt | Slippage thật, lệnh bị từ chối, rate limit |
| **Live, mở rộng** | Thêm vốn, theo dõi sự suy giảm | Market impact, giới hạn **capacity** (sức chứa vốn), đám đông cùng làm |
| **Cho nghỉ hưu** | Edge đã mất; chủ động tắt | Chiến lược cứ chạy tiếp theo quán tính |

Việc của bạn là làm cho từng giai đoạn *đáng tin*: công cụ nghiên cứu khiến việc làm sai trở nên khó (một phép join không thể nhìn vào tương lai), backtester chạy **cùng code chiến lược** với production, môi trường paper và live chỉ khác nhau ở credential và khối lượng (giống staging và production), và monitoring so kết quả live với backtest để phát hiện suy giảm sau vài tuần chứ không phải vài quý.

> **Góc phỏng vấn:** "Hãy kể cách một chiến lược đi từ ý tưởng tới production" là câu hỏi phổ biến. Câu trả lời tốt nêu tên các cửa ở trên, mỗi cửa bắt lỗi gì, và nhấn mạnh rằng backtest và engine live nên dùng chung code.

---

## 7. Ví dụ nhỏ: từ notebook tới backtest trung thực

Hãy làm vòng đời này cụ thể bằng vài dòng Python. Ta mô phỏng bốn năm giá theo ngày dưới dạng **random walk** (bước ngẫu nhiên — lợi nhuận mỗi ngày là ngẫu nhiên, nên chẳng có quy luật thật nào để tìm), rồi kiểm tra một quy tắc kinh điển: nắm giữ tài sản khi trung bình 10 ngày nằm trên trung bình 50 ngày.

Hai chi tiết khiến backtest này *trung thực* dù rất nhỏ:

1. `shift(1)`: tín hiệu hôm nay chỉ được dùng cho lợi nhuận **ngày mai**. Thiếu nó, ta sẽ giao dịch bằng thông tin chưa có — đó là **look-ahead bias** (thiên lệch nhìn trước).
2. Chi phí 10 **basis point** (1 bp = 0,01%, nên 10 bp = 0,10%) bị trừ mỗi lần vị thế thay đổi, đại diện cho phí, spread và slippage.

```python
import numpy as np
import pandas as pd

rng = np.random.default_rng(42)

# 1) "Research": 4 years of simulated daily prices (a random walk: no real edge).
n = 252 * 4
returns = pd.Series(rng.normal(0.0002, 0.01, n))
price = 100 * (1 + returns).cumprod()

# 2) "Backtest": long when the 10-day average is above the 50-day average.
fast = price.rolling(10).mean()
slow = price.rolling(50).mean()
position = (fast > slow).astype(float).shift(1).fillna(0)  # trade on the NEXT bar

gross = position * returns
trades = position.diff().abs().fillna(0)  # 1 every time we enter or exit
cost_per_trade = 0.0010  # 10 bps: fee + half spread + slippage, a rough guess
net = gross - trades * cost_per_trade

def sharpe(r):
    return np.sqrt(252) * r.mean() / r.std()

print(f"trades:          {int(trades.sum())}")
print(f"gross Sharpe:    {sharpe(gross):.2f}")
print(f"net Sharpe:      {sharpe(net):.2f}")
print(f"gross total ret: {(1 + gross).prod() - 1:.2%}")
print(f"net total ret:   {(1 + net).prod() - 1:.2%}")
```

```text
trades:          31
gross Sharpe:    -0.79
net Sharpe:      -0.87
gross total ret: -28.15%
net total ret:   -30.35%
```

Điều cần rút ra:

- Trên dữ liệu không có quy luật, một quy tắc nghe hợp lý vẫn lỗ. Với seed khác, nó có thể lãi — nhờ may mắn. Đó là lý do có bài 14 (kiểm định giả thuyết) và bài 35 (overfitting).
- Chi phí chỉ làm kết quả tệ đi; chiến lược giao dịch dày cần edge lớn trên mỗi lệnh.
- `sqrt(252)` dùng để **annualise** (quy về năm) Sharpe theo ngày (một năm chứng khoán Mỹ có khoảng 252 ngày giao dịch). Crypto giao dịch mọi ngày, nên Sharpe theo ngày của crypto thường được quy năm bằng `sqrt(365)`. Bài 26 sẽ nói kỹ.

> **Tự thử:** Bỏ `.shift(1)` rồi chạy lại. Gross Sharpe tăng từ -0.79 lên -0.47 dù quy tắc chẳng thông minh hơn: các đường trung bình giờ chứa cả giá đóng cửa hôm nay, nên vị thế phần nào "biết trước" lợi nhuận hôm nay. Đó là look-ahead bias chỉ trong một dòng.

---

## 8. Những gì bạn đã mang theo từ web, AWS và DevOps

Bạn không bắt đầu từ số không. Rất nhiều phần của quant development là kỹ thuật tốt thông thường, áp dụng dưới ràng buộc khắt khe hơn.

| Bạn đã biết | Xuất hiện ở đâu trong quant development |
|---|---|
| REST API, WebSocket, xác thực | API của sàn: REST để đặt lệnh, WebSocket stream cho market data, API key có chữ ký |
| Queue, Kafka, SQS | Hệ thống giao dịch event-driven, phân phối market data (bài 12) |
| Database, index, SQL | Database tick, as-of join, lưu trữ dạng cột (bài 3 và 33) |
| Docker, ECS/EKS, CI/CD | Triển khai chiến lược và bộ thu dữ liệu, môi trường nghiên cứu tái lập được |
| S3, Athena, Glue | Data lake Parquet chứa nhiều năm market data |
| AWS Batch, Step Functions, Spot | Quét tham số và backtest phân tán (bài 36) |
| Monitoring, alerting, on-call | Dashboard latency, gap, PnL và vị thế; runbook sự cố; kill switch (bài 38) |
| Idempotency, retry, backoff | Client order ID, logic kết nối lại, đối soát trạng thái sau khi khởi động lại (bài 37) |

Những gì thực sự mới: Python số học tốc độ cao (bài 2–4), C++/Rust và hệ thống low-latency (5–12), xác suất và thống kê để phân biệt edge với nhiễu (13–20), cấu trúc thị trường và sản phẩm (21–27), các họ chiến lược (28–31) và hạ tầng giao dịch (32–38).

> **Hiểu lầm thường gặp:** "Phải có bằng tiến sĩ toán trước đã." Một quant *developer* cần thống kê dùng được — kỳ vọng, phương sai, tương quan, hồi quy, kiểm định giả thuyết — và thói quen kiểm tra con số. Đó chính là nội dung phần 2.

---

## 9. Lộ trình của khoá học

Khoá học có 40 bài chia thành sáu phần. Thứ tự là có chủ đích: bắt đầu từ những gì gần với kỹ năng hiện tại của bạn, để bước sau luôn có nền vững.

```text
Phase 1  Systems & language foundation      topics 01-12
         Python speed (NumPy, pandas/Polars, Numba) -> C++ -> Rust -> memory & cache
         -> SIMD -> concurrency & lock-free -> networking -> protocols -> event-driven design

Phase 2  Applied mathematics & statistics   topics 13-20
         probability -> statistics & tests -> linear algebra -> regression
         -> optimisation -> time series -> ARIMA/GARCH -> Monte Carlo

Phase 3  Markets & quantitative finance     topics 21-27
         equities & futures -> options & Greeks -> crypto perpetuals -> order book
         -> execution costs -> performance metrics -> risk (VaR, Kelly)

Phase 4  Strategies & financial ML          topics 28-31
         momentum vs mean reversion -> stat arb & cointegration
         -> market making (Avellaneda-Stoikov) -> ML ideas from Lopez de Prado

Phase 5  Infrastructure & operations on AWS topics 32-38
         market data -> storage -> backtester design -> pitfalls -> distributed backtests
         -> production trading -> monitoring & kill switch

Phase 6  Portfolio projects                 topics 39-40
         C++ order book + matching engine; event-driven backtester + paper trading on AWS
```

Mỗi bài đi theo một khuôn: tình huống thật, trực giác, định nghĩa, ví dụ tính tay, code chạy được, cạm bẫy, góc phỏng vấn, bài tập. Hai dự án cuối được thiết kế để bạn đưa lên GitHub.

---

## 10. Học thế nào: sách, trang web và nhịp học hằng tuần

### Tài liệu cốt lõi

| Tài liệu | Hữu ích cho việc gì |
|---|---|
| Ernest Chan, *Quantitative Trading* | Khởi đầu dễ đọc: backtest và định cỡ vị thế cho chiến lược đơn giản (phần 3–4) |
| Ernest Chan, *Algorithmic Trading* | Mean reversion, momentum, pairs, và những gì hay hỏng (phần 4) |
| Marcos López de Prado, *Advances in Financial Machine Learning* | Gán nhãn, cross-validation, overfitting trong backtest (bài 31) |
| **QuantStart** (website) | Kiến trúc backtest, thiết kế event-driven, chuỗi thời gian |
| **QuantConnect** và engine mã nguồn mở **LEAN** | Một engine backtest và live event-driven thật, đọc và chạy được (bài 34) |

Đọc chương khớp với bài bạn đang học, và tự tái hiện ít nhất một kết quả bằng code của mình.

### Một nhịp học hiệu quả

- **1–2 bài mỗi tuần** song song với công việc toàn thời gian (40 bài ≈ 5–9 tháng).
- Tự chạy mọi đoạn code và làm bài tập *trước khi* đọc đáp án.
- Giữ một **nhật ký nghiên cứu** (một Git repo chứa notebook và ghi chú): "Tôi thử X, nó hỏng vì Y, nên tôi làm Z" là chất liệu phỏng vấn tuyệt vời.
- Từ phần 3 trở đi, nuôi một **dự án phụ**: bộ thu dữ liệu, rồi backtester, rồi paper trading. Tới bài 40 nó thành dự án portfolio của bạn.

> **Tự thử:** Tạo ngay hôm nay một repository tên `quant-lab` với ba thư mục: `data/`, `research/`, `engine/`. Mọi đoạn code trong khoá học đều có thể đặt ở đó.

---

## 11. Phỏng vấn cần gì và hai câu đố giải sẵn

Phỏng vấn quant developer thường trộn bốn mảng. Trọng số tuỳ loại công ty ở mục 4.

| Mảng | Trông như thế nào | Bài liên quan |
|---|---|---|
| **Coding** | DSA bằng C++ hoặc Python; đôi khi "hãy cài đặt một order book" | Khoá DSA, bài 5, 39 |
| **C++/hệ thống** | Bộ nhớ, cache, move semantics, concurrency, lock-free queue, mạng | Bài 5–12 |
| **Xác suất & thống kê** | Kỳ vọng, xác suất có điều kiện, trò chơi đơn giản | Bài 13–14 |
| **Thị trường & thiết kế** | "Thiết kế hệ thống market data", "khi chạy live có thể hỏng gì" | Phần 3 và 5 |

Phần lớn câu đố xác suất chịu thua hai công cụ: **expected value** (giá trị kỳ vọng — trung bình có trọng số theo xác suất của các kết cục) và **xét điều kiện theo bước đầu tiên**. Hai câu kinh điển:

### Câu đố 1 — HT và HH

*Bạn tung một đồng xu cân đối cho tới khi thấy hai mặt ngửa liên tiếp (HH). Trung bình cần bao nhiêu lần tung? Còn ngửa rồi sấp (HT) thì sao?*

Trực giác bảo hai số bằng nhau. Không phải vậy.

**HT.** Trước hết chờ một H: trung bình 2 lần tung (mỗi lần ra H với xác suất 1/2, và chờ một sự kiện xác suất p cần trung bình 1/p lần thử). Sau khi có H, mỗi lần tung tiếp theo hoặc ra T (xong) hoặc ra H (vẫn "đang có H", không mất gì). Vậy lại chờ trung bình 2 lần nữa để ra T. Tổng: `2 + 2 = 4`.

**HH.** Gọi `E` là số lần tung kỳ vọng tính từ đầu, `E_H` là số lần kỳ vọng khi lần tung trước là H.

- Từ đầu: tung một lần, rồi ở trạng thái H (xác suất 1/2) hoặc quay về đầu (xác suất 1/2): `E = 1 + 0.5·E_H + 0.5·E`.
- Từ trạng thái H: tung một lần, rồi xong (xác suất 1/2) hoặc quay về đầu (xác suất 1/2): `E_H = 1 + 0.5·0 + 0.5·E`.

Thế vào: `E = 1 + 0.5·(1 + 0.5·E) + 0.5·E = 1.5 + 0.75·E`, nên `0.25·E = 1.5` và `E = 6`.

Khác biệt nằm ở đây: khi chờ HH mà ra T, bạn mất toàn bộ tiến độ. Khi chờ HT mà ra H, bạn vẫn giữ tiến độ.

### Câu đố 2 — Trò tung lại

*Bạn tung một con xúc xắc cân đối và được trả số đô la bằng mặt xuất hiện. Sau lần tung đầu, bạn được chọn tung lại một lần, và phải nhận kết quả lần hai. Giá công bằng của trò chơi là bao nhiêu?*

Một lần tung thứ hai trung bình đáng `(1+2+3+4+5+6)/6 = 3.5`. Vậy giữ lần đầu nếu nó lớn hơn 3,5 (tức 4, 5 hoặc 6), và tung lại nếu ra 1, 2 hoặc 3.

`EV = P(giữ)·E[mặt | giữ] + P(tung lại)·3.5 = (3/6)·(4+5+6)/3 + (3/6)·3.5 = 0.5·5 + 0.5·3.5 = 4.25`.

Ý tưởng "so với giá trị của việc đi tiếp" này chính là logic của bài toán dừng tối ưu (optimal stopping) và của định giá option kiểu Mỹ.

### Kiểm tra cả hai bằng mô phỏng

Nói được "và đây là cách tôi kiểm tra lại" luôn gây ấn tượng với người phỏng vấn. Mô phỏng là siêu năng lực của quant developer.

```python
import numpy as np

rng = np.random.default_rng(42)

def flips_until(pattern, rng):
    last2 = ""
    n = 0
    while True:
        n += 1
        last2 = (last2 + ("H" if rng.random() < 0.5 else "T"))[-2:]
        if last2 == pattern:
            return n

for pattern in ["HT", "HH"]:
    trials = [flips_until(pattern, rng) for _ in range(100_000)]
    print(f"{pattern}: average flips = {np.mean(trials):.3f}")

# Dice game: roll once, you may re-roll once; you are paid the final face value.
first = rng.integers(1, 7, size=1_000_000)
second = rng.integers(1, 7, size=1_000_000)
final = np.where(first >= 4, first, second)  # keep 4, 5, 6; re-roll 1, 2, 3
print(f"dice game: simulated EV = {final.mean():.4f}  (exact 4.25)")
```

```text
HT: average flips = 4.000
HH: average flips = 5.979
dice game: simulated EV = 4.2503  (exact 4.25)
```

Để ý hai phong cách: vòng lặp Python thuần cho đồng xu (dễ hiểu nhưng chậm) và một biểu thức NumPy vector hoá cho một triệu ván xúc xắc (nhanh). Bài 2 sẽ giải thích sự khác biệt.

> **Góc phỏng vấn:** Khi giải câu đố, hãy nói to kế hoạch ("tôi sẽ định nghĩa số lần tung kỳ vọng từ mỗi trạng thái"), kiểm tra đáp án bằng một chặn hợp lý (HH cần ít nhất 2 lần tung), và đề nghị mô phỏng. Người phỏng vấn chấm cách làm không kém gì con số.

---

## 12. Bài tập thực hành

### Bài 1 — Gọi tên vai trò

Với mỗi việc, vai trò nào trong đội quant nhiều khả năng phụ trách: (a) quyết định giảm một nửa rủi ro của một chiến lược sau một tháng tệ; (b) kiểm tra xem mất cân bằng dòng lệnh (order-flow imbalance) có dự đoán lợi nhuận 5 giây tới không; (c) làm cho backtester tính phí maker/taker theo từng sàn; (d) nâng cấp cluster Kubernetes chạy notebook nghiên cứu.

**Đáp án:** (a) Trader / portfolio manager — quyết định về rủi ro và vốn. (b) Quant researcher — câu hỏi thống kê về một tín hiệu. (c) Quant developer — làm cho mô phỏng sát thực tế. (d) Platform engineer — hạ tầng chung (ở công ty nhỏ, quant developer có thể kiêm luôn).

### Bài 2 — Khớp khung thời gian với kỹ thuật

Một chiến lược cân bằng lại danh mục 300 cổ phiếu mỗi ngày một lần, ngay trước giờ đóng cửa. Một đồng đội đề xuất viết lại đường đặt lệnh bằng C++ với kernel-bypass networking. Có đáng thời gian không? Bạn sẽ cải thiện gì thay vào đó?

**Đáp án:** Có lẽ không. Edge của chiến lược theo ngày không phụ thuộc vào micro giây; vài trăm mili giây độ trễ gần như không thay đổi gì. Đầu tư tốt hơn: chất lượng dữ liệu (sự kiện doanh nghiệp, tập mã không bị survivorship bias), mô hình chi phí sát thực tế, chất lượng khớp lệnh (ví dụ dùng phiên đấu giá đóng cửa hoặc thuật toán kiểu VWAP), và theo dõi kết quả live so với backtest.

### Bài 3 — Cửa nào bắt được lỗi?

Với mỗi vấn đề, giai đoạn nào trong vòng đời nhiều khả năng bắt được nó đầu tiên: (a) chiến lược dùng giá đóng cửa ngày mai để quyết định giao dịch hôm nay; (b) tiến trình live phân tích một trường timestamp khác với bộ nạp dữ liệu lịch sử; (c) lệnh khớp thật kém hơn 3 bp so với giả định của backtest; (d) quy luật chỉ tồn tại trong 2020–2021.

**Đáp án:** (a) Backtest (do thiết kế hoặc review code). (b) Paper trading — lần đầu đường dữ liệu live được chạy. (c) Live, nhỏ — khớp lệnh trên paper vẫn là mô phỏng, chỉ khớp thật mới lộ slippage thật. (d) Research — kiểm tra độ ổn định qua các giai đoạn con.

### Bài 4 — Tính kỳ vọng bằng tay

Bạn được tung một con xúc xắc cân đối tối đa **ba** lần; sau mỗi lần trong hai lần đầu, bạn có thể dừng và nhận mặt vừa ra. Trò chơi đáng giá bao nhiêu? (Gợi ý: bạn đã biết giá trị của trò hai lần tung.)

**Đáp án:** Khi còn hai lần tung, trò chơi đáng 4,25 (câu đố 2). Vậy ở lần tung đầu tiên trong ba lần, chỉ giữ nếu mặt lớn hơn 4,25: giữ 5 hoặc 6, còn lại thì đi tiếp. `EV = (2/6)·(5+6)/2 + (4/6)·4.25 = (1/3)·5.5 + (2/3)·4.25 = 1.8333 + 2.8333 = 4.6667`, tức 14/3 ≈ 4,67.

### Bài 5 — Mô phỏng nó

Viết mô phỏng NumPy cho Bài 4 với `default_rng(42)` và một triệu ván. Bạn được bao nhiêu?

**Đáp án:**

```python
import numpy as np

rng = np.random.default_rng(42)
n = 1_000_000
r1, r2, r3 = (rng.integers(1, 7, size=n) for _ in range(3))
two_roll = np.where(r2 >= 4, r2, r3)       # optimal play with two rolls left
three_roll = np.where(r1 >= 5, r1, two_roll)
print(f"{three_roll.mean():.4f}  exact {14/3:.4f}")
```

```text
4.6661  exact 4.6667
```

### Bài 6 — Tìm bug

Một đồng nghiệp viết `position = (fast > slow).astype(float)` rồi `pnl = position * returns`, trong đó `returns[t]` là lợi nhuận từ giá đóng cửa `t-1` tới giá đóng cửa `t`. Sai ở đâu, và sửa bằng một dòng nào?

**Đáp án:** Vị thế tại thời điểm `t` được tính từ chuỗi giá có chứa giá đóng cửa `t`, rồi lại được áp vào lợi nhuận *kết thúc* tại giá đóng cửa `t` — chiến lược ăn lời từ một biến động mà nó chỉ có thể biết sau khi đã xảy ra. Sửa: `position = (fast > slow).astype(float).shift(1)`, để vị thế quyết định tại đóng cửa `t-1` hưởng lợi nhuận từ `t-1` tới `t`.

### Bài 7 — Phỏng vấn: vì sao chúng tôi nên tuyển bạn?

Bạn đến từ web và AWS, không phải tài chính. Trong ba ý, hãy nói với một quỹ crypto systematic bạn mang lại gì.

**Đáp án (một phiên bản tốt):** (1) Hệ thống phân tán ổn định: bộ thu WebSocket có reconnect và backoff, API idempotent, queue — đúng thứ mà đường market data và đường đặt lệnh cần. (2) Nghiên cứu ở quy mô lớn trên AWS: Parquet trên S3, quét tham số bằng Batch/Spot, container tái lập được, kiểm soát chi phí. (3) Kỷ luật production — monitoring, runbook, deploy an toàn — cùng đủ thống kê và hiểu biết thị trường để bắt look-ahead bias và chi phí bị bỏ quên.

---

## 13. Tóm tắt

- **Quant developer** biến nghiên cứu thành hệ thống production đúng, nhanh và an toàn: data pipeline, lưu trữ, công cụ nghiên cứu, backtester, khớp lệnh, rủi ro và monitoring.
- Vai trò này nằm giữa **quant researcher** (tìm quy luật) và **trader/PM** (chịu trách nhiệm rủi ro và PnL); hình dạng cụ thể phụ thuộc **loại công ty**.
- **Khung thời gian nắm giữ** quyết định phần kỹ thuật: HFT là cuộc đua độ trễ bằng C++/Rust, mid-frequency kết hợp Python với hot path nhanh, low-frequency chủ yếu là nghiên cứu và chất lượng dữ liệu.
- Mọi chiến lược đi qua phễu **research → backtest → paper → live**; mỗi cửa bắt một loại lỗi, và dùng chung code giữa backtest và live loại bỏ cả một lớp bug.
- Nền tảng web/AWS/DevOps của bạn đã phủ API, queue, dữ liệu trên cloud, triển khai và monitoring.
- Phỏng vấn trộn coding, C++/hệ thống, câu đố xác suất và thiết kế; giải câu đố bằng kỳ vọng và xét điều kiện, rồi mô phỏng để kiểm tra.

### Thuật ngữ chính

| Thuật ngữ | Nghĩa dễ hiểu |
|---|---|
| Quant developer | Kỹ sư xây hệ thống nghiên cứu, dữ liệu và giao dịch cho đội quant |
| Quant researcher | Người tìm quy luật thống kê và biến chúng thành tín hiệu |
| PnL | Lãi và lỗ: chiến lược kiếm được hay mất bao nhiêu tiền |
| Sharpe ratio | Lợi nhuận trung bình chia cho độ biến động của nó, thường quy về năm |
| Basis point (bp) | 0,01%; 10 bp = 0,10% |
| Look-ahead bias | Dùng trong backtest thông tin chưa có tại thời điểm ra quyết định |
| Paper trading | Chạy hệ thống live trên dữ liệu live mà không dùng tiền thật (hoặc trên testnet) |
| HFT | Giao dịch tần suất cao: giữ vị thế từ micro giây tới vài giây |
| Colocation | Đặt server ngay trong data centre của sàn để giảm độ trễ |
| Expected value | Giá trị kỳ vọng: trung bình có trọng số theo xác suất của các kết cục |

### Đọc thêm

- Ernest Chan, *Quantitative Trading* — cuốn sách đầu tiên dễ tiếp cận nhất về cách xây và kiểm tra một chiến lược hệ thống.
- Các bài viết của QuantStart về event-driven backtesting — xem trước bài 34.
- Engine LEAN của QuantConnect (mã nguồn mở) — xem một engine thật tách dữ liệu, chiến lược, danh mục và khớp lệnh ra sao.

**Tiếp theo:** bài 2, *NumPy và vector hoá* — vì sao vòng lặp Python chậm và cách tính lợi nhuận, thống kê trượt trên hàng triệu mức giá chỉ trong vài mili giây.
