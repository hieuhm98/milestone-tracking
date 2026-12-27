# AWS Databases – Chọn đúng loại database

Trong kỳ thi SAA-C03, một trong những dạng câu hỏi phổ biến nhất là "một công ty cần lưu trữ dữ liệu kiểu X với access pattern Y, database nào là **phù hợp nhất**?". Bí quyết không phải là thuộc lòng từng dịch vụ, mà là **khớp database với access pattern**: dữ liệu có cấu trúc hay phi cấu trúc, đọc/ghi giao dịch (OLTP) hay phân tích (OLAP), yêu cầu độ trễ, và quy mô.

## 1. Tổng quan – Khung quyết định chọn database

AWS cung cấp **purpose-built databases** (database chuyên dụng): mỗi loại được tối ưu cho một access pattern cụ thể. Không có một database "làm được tất cả". Đề thi luôn có các từ khóa gợi ý (cue words) để bạn chọn đúng dịch vụ.

Các trục quyết định chính:

- **Structured vs unstructured**: Dữ liệu quan hệ có schema cố định (bảng, khóa ngoại, JOIN) → `RDS`/`Aurora`. Dữ liệu linh hoạt, schema thay đổi → NoSQL như `DynamoDB`.
- **OLTP vs OLAP**: OLTP là giao dịch nhỏ, nhiều read/write đồng thời (app, đơn hàng) → `RDS`/`Aurora`/`DynamoDB`. OLAP là truy vấn phân tích tổng hợp trên khối lượng lớn (data warehouse, BI) → `Redshift`.
- **Latency (độ trễ)**: Cần dưới mili-giây, in-memory → `ElastiCache`/`MemoryDB`. Vài mili-giây đơn con số → `DynamoDB`.
- **Scale (quy mô)**: Cần scale ngang gần như vô hạn, serverless → `DynamoDB`. Scale dọc/read replica → `RDS`.
- **Access pattern đặc thù**: Quan hệ đồ thị → `Neptune`. Chuỗi thời gian → `Timestream`. Sổ cái bất biến → `QLDB`. (Đã ngừng từ 2025.)

Nắm chắc khung này giúp bạn loại nhanh 2-3 phương án sai và chọn đáp án đúng trong vài giây.

## 2. Relational – RDS & Aurora (OLTP)

`RDS` (Relational Database Service) là database quan hệ **được quản lý** hỗ trợ nhiều engine: PostgreSQL, MySQL, MariaDB, Oracle, SQL Server. Phù hợp cho workload OLTP truyền thống với schema cố định, transaction ACID, JOIN phức tạp.

- **Multi-AZ**: bản sao đồng bộ ở AZ khác để **high availability** (tự động failover). Đây là giải pháp DR/HA, không phải để scale đọc.
- **Read Replicas**: bản sao bất đồng bộ để **scale đọc** (offload báo cáo, read-heavy).
- `Aurora`: engine tương thích MySQL/PostgreSQL do AWS xây dựng, hiệu năng cao hơn (gấp 3-5 lần), storage tự mở rộng tới 256 TiB (128 TiB ở các phiên bản engine cũ), 6 bản sao trên 3 AZ. `Aurora Serverless v2` tự scale theo tải. Chọn `Aurora` khi cần hiệu năng và HA cao hơn RDS thường mà vẫn giữ tính quan hệ.

> **Lưu ý khi thi:** đề cũ ghi giới hạn storage của Aurora là 128 TB.

Cue words: "relational", "SQL", "JOIN", "ACID transactions", "MySQL/PostgreSQL/Oracle" → `RDS`/`Aurora`.

Thử một câu kiểu đề thi:

```scenario
{
  "situation": "App đặt hàng chạy trên RDS PostgreSQL. Các báo cáo nặng phần đọc làm giao dịch chậm; báo cáo chấp nhận dữ liệu trễ vài giây. Cần thay đổi ít nhất.",
  "choices": [
    {
      "label": "Tạo Read Replica cho báo cáo",
      "outcome": "Truy vấn đọc rời khỏi primary, chỉ cần đổi endpoint của công cụ báo cáo.",
      "tradeoff": "Replica bất đồng bộ nên có độ trễ, và trả thêm một instance.",
      "verdict": "best"
    },
    {
      "label": "Nâng instance primary lên cỡ lớn hơn",
      "outcome": "Bớt nghẽn trong một thời gian.",
      "tradeoff": "Báo cáo vẫn tranh tài nguyên với giao dịch; đổi cỡ gây gián đoạn.",
      "verdict": "ok"
    },
    {
      "label": "Bật Multi-AZ instance và đọc từ standby",
      "outcome": "Không có endpoint đọc cho standby.",
      "tradeoff": "Standby của Multi-AZ DB instance chỉ để failover, không scale đọc.",
      "verdict": "bad"
    },
    {
      "label": "Chuyển toàn bộ sang DynamoDB",
      "outcome": "Phải thiết kế lại data model và viết lại truy vấn.",
      "tradeoff": "Báo cáo nhiều JOIN và aggregate không hợp với key-value.",
      "verdict": "bad"
    }
  ]
}
```

## 3. Key-value / NoSQL – DynamoDB

`DynamoDB` là NoSQL key-value / document **fully serverless**, không cần quản lý server. Độ trễ đọc/ghi ở mức mili-giây đơn con số (single-digit ms) ở mọi quy mô.

- Scale ngang tự động, throughput gần như vô hạn; phù hợp workload có traffic bùng nổ hoặc không dự đoán được.
- `DynamoDB Accelerator (DAX)`: cache in-memory tích hợp, đưa độ trễ đọc xuống micro-giây.
- `Global Tables`: multi-region, multi-active replication cho ứng dụng toàn cầu.
- Không hỗ trợ JOIN phức tạp; bạn phải thiết kế theo access pattern (single-table design).

Cue words: "serverless database", "key-value", "single-digit millisecond", "massive scale", "no server management", "flexible schema" → `DynamoDB`.

## 4. In-memory – ElastiCache vs MemoryDB (durable Redis)

Đoán trước khi đọc so sánh:

```predict
{
  "question": "`MemoryDB` giữ dữ liệu bền vững nhờ transaction log Multi-AZ. So với một cache in-memory, cái giá chính về độ trễ nằm ở đâu?",
  "options": [
    "Mỗi lần đọc phải đọc log nên lên tới mili giây",
    "Lần ghi mất vài mili giây, lần đọc vẫn ở mức micro giây",
    "Không có giá nào: cả đọc và ghi đều micro giây"
  ],
  "answer": 1,
  "explanation": "Ghi chỉ được xác nhận sau khi đã vào transaction log trên nhiều AZ, nên độ trễ ghi là vài mili giây. Đọc được phục vụ từ bộ nhớ nên vẫn ở mức micro giây."
}
```

`ElastiCache` là cache **in-memory được quản lý** (Valkey, Redis OSS hoặc Memcached), dùng để giảm tải database và tăng tốc đọc. Điển hình: cache kết quả truy vấn, session store, leaderboard.

`Amazon MemoryDB` (tên cũ MemoryDB for Redis, tương thích Valkey và Redis OSS) cũng là in-memory, nhưng **bền vững (durable)**: dữ liệu được ghi bền qua Multi-AZ transaction log, có thể dùng làm **primary database** chứ không chỉ là cache. Cho độ trễ đọc micro-giây và ghi single-digit ms.

| Tiêu chí | `ElastiCache` | `MemoryDB` |
|---|---|---|
| Vai trò | Cache (bên cạnh DB chính) | Primary database bền vững |
| Độ bền dữ liệu | Mặc định không bền (cache) | Bền qua Multi-AZ transaction log |
| Độ trễ đọc | Micro-giây | Micro-giây |
| Độ trễ ghi | Micro-giây | Single-digit mili-giây |
| Khi nào dùng | Tăng tốc DB có sẵn, giảm tải | Cần tốc độ Redis + độ bền như DB chính |

Một thay đổi cần biết: **ElastiCache for Valkey** loại node-based nay có thể bật durability qua transaction log Multi-AZ. Ghi đồng bộ mất vài mili-giây; ghi bất đồng bộ vẫn ở mức micro-giây nhưng khi có sự cố có thể mất tới 10 giây dữ liệu.

> **Lưu ý khi thi:** đề cũ mặc định ElastiCache không bao giờ bền và mong đợi `MemoryDB` khi cần database chính bền dữ liệu.

Cue words: "in-memory cache", "reduce database load", "session store", "leaderboard" → `ElastiCache`. "in-memory + durable", "Redis as primary database" → `MemoryDB`.

Còn khi dùng `ElastiCache` cạnh database chính, mẫu cache-aside chạy như sau:

```flow
{
  "title": "Cache-aside: miss rồi hit",
  "actors": [
    "App",
    "ElastiCache",
    "RDS"
  ],
  "steps": [
    {
      "from": 0,
      "to": 1,
      "label": "GET product:42",
      "note": "App hỏi cache trước."
    },
    {
      "from": 1,
      "to": 0,
      "label": "Miss",
      "note": "Chưa ai nạp key này."
    },
    {
      "from": 0,
      "to": 2,
      "label": "SELECT sản phẩm 42",
      "note": "App tự đọc từ database; cache không tự làm việc này."
    },
    {
      "from": 2,
      "to": 0,
      "label": "Trả dữ liệu",
      "note": "Database là nguồn dữ liệu gốc."
    },
    {
      "from": 0,
      "to": 1,
      "label": "SET kèm TTL",
      "note": "TTL giới hạn thời gian dữ liệu cũ tồn tại."
    },
    {
      "from": 0,
      "to": 1,
      "label": "GET product:42 lần sau",
      "note": "Lần này hit, database không bị đụng tới."
    }
  ]
}
```

## 5. Data warehouse – Redshift (OLAP)

`Redshift` là **data warehouse** columnar cho phân tích OLAP quy mô petabyte. Tối ưu cho các truy vấn tổng hợp phức tạp (SUM, GROUP BY, JOIN nhiều bảng lớn) phục vụ BI và reporting — **không** dùng cho OLTP giao dịch.

- Lưu trữ dạng cột (columnar) + nén dữ liệu → truy vấn phân tích cực nhanh.
- Tích hợp `Redshift Spectrum` để truy vấn trực tiếp dữ liệu trong S3.
- Chuẩn SQL, tích hợp công cụ BI (QuickSight, Tableau).

Cue words: "OLAP", "data warehouse", "analytics over petabytes", "business intelligence", "complex aggregation queries" → `Redshift`.

## 6. Specialized databases – Neptune, DocumentDB, Keyspaces, QLDB, Timestream

Nhóm database chuyên dụng, mỗi cái giải một bài toán rất cụ thể:

- `Neptune` – **Graph database**. Lưu và truy vấn quan hệ phức tạp (social network, recommendation engine, fraud detection, knowledge graph). Hỗ trợ Gremlin, SPARQL, openCypher. Cue: "relationships between entities", "social graph".
- `DocumentDB` – **tương thích MongoDB**. Database document được quản lý cho workload JSON kiểu MongoDB. Cue: "MongoDB-compatible", "migrate MongoDB".
- `Keyspaces` – **tương thích Apache Cassandra**. Serverless, wide-column. Cue: "Cassandra-compatible", "CQL".
- `QLDB` (Quantum Ledger Database) – **sổ cái bất biến**, có thể xác minh bằng mật mã (cryptographically verifiable). Lịch sử thay đổi không thể sửa. Cue: "immutable", "ledger", "cryptographically verifiable", "complete history of changes". **Đã ngừng:** hết hỗ trợ từ 31/7/2025; AWS hướng người dùng sang Aurora PostgreSQL.
- `Timestream` – **time-series database**. Tối ưu cho dữ liệu chuỗi thời gian từ IoT, metrics, telemetry. Cue: "time-series", "IoT sensor data", "metrics over time". Có hai dạng: **Timestream for LiveAnalytics** (bản serverless gốc, không nhận khách hàng mới từ 20/6/2025) và **Timestream for InfluxDB** (khách hàng mới dùng bản này).

> **Lưu ý khi thi:** đề cũ vẫn mong đợi `QLDB` cho sổ cái xác minh được và `Timestream` cho dữ liệu chuỗi thời gian.

## 7. Tham chiếu nhanh – Một dòng cho mỗi dịch vụ

- `RDS` – relational OLTP được quản lý, nhiều engine SQL.
- `Aurora` – relational hiệu năng cao, tương thích MySQL/PostgreSQL.
- `DynamoDB` – NoSQL key-value serverless, độ trễ mili-giây, scale lớn.
- `ElastiCache` – cache in-memory (Valkey/Redis OSS/Memcached) để giảm tải DB.
- `MemoryDB` – in-memory tương thích Redis nhưng bền, làm primary DB.
- `Redshift` – data warehouse OLAP quy mô petabyte cho analytics.
- `Neptune` – graph database cho quan hệ phức tạp.
- `DocumentDB` – document DB tương thích MongoDB.
- `Keyspaces` – wide-column tương thích Cassandra, serverless.
- `QLDB` – sổ cái bất biến, xác minh bằng mật mã (đã ngừng từ 7/2025).
- `Timestream` – database chuỗi thời gian cho IoT/metrics.

## 8. Bảng so sánh tổng hợp

| Database | Loại | Use case tốt nhất | Access pattern |
|---|---|---|---|
| `RDS` | Relational (OLTP) | App truyền thống, schema cố định, SQL | Read/write giao dịch, JOIN, ACID |
| `Aurora` | Relational (OLTP) | Như RDS nhưng cần hiệu năng & HA cao | Read/write giao dịch quy mô lớn |
| `DynamoDB` | NoSQL key-value | App serverless, scale lớn, độ trễ thấp | Key-based, single-digit ms |
| `ElastiCache` | In-memory cache | Tăng tốc đọc, session, leaderboard | Read cực nhanh, dữ liệu tạm |
| `MemoryDB` | In-memory bền | Redis làm primary DB có độ bền | Read micro-giây, ghi bền |
| `Redshift` | Data warehouse (OLAP) | Analytics/BI trên petabyte | Truy vấn tổng hợp, columnar |
| `Neptune` | Graph | Social graph, recommendation, fraud | Duyệt quan hệ (traversal) |
| `DocumentDB` | Document | Workload MongoDB (JSON) | Truy vấn document linh hoạt |
| `Keyspaces` | Wide-column | Workload Cassandra (CQL) | Wide-column, high write |
| `QLDB` | Ledger (đã ngừng) | Sổ cái bất biến, audit trail | Append-only, verifiable |
| `Timestream` | Time-series | IoT, metrics, telemetry | Ghi theo thời gian, truy vấn theo khoảng |

### Bảng RDS vs DynamoDB vs Redshift

| Tiêu chí | `RDS`/`Aurora` | `DynamoDB` | `Redshift` |
|---|---|---|---|
| Mô hình dữ liệu | Relational (SQL) | NoSQL key-value | Relational columnar |
| Loại workload | OLTP | OLTP / key-value | OLAP (analytics) |
| Schema | Cố định | Linh hoạt | Cố định |
| Scale | Vertical + read replica | Horizontal, serverless | Cluster petabyte |
| Độ trễ | Mili-giây | Single-digit ms | Giây (truy vấn phân tích) |
| Ví dụ | App đặt hàng | App di động scale lớn | Dashboard BI |

## Điểm thi quan trọng

- "Relational / SQL / JOIN / ACID transactions" → chọn `RDS`; cần hiệu năng & HA cao hơn → `Aurora`.
- "Serverless NoSQL / key-value / single-digit millisecond / massive scale" → chọn `DynamoDB`.
- "Reduce read load on database / cache / session store" → `ElastiCache`. "In-memory nhưng cần durable, làm primary DB" → `MemoryDB`.
- "OLAP / data warehouse / analytics over petabytes / BI" → chọn `Redshift` (KHÔNG dùng cho OLTP).
- "Relationships between entities / social graph / recommendation / fraud detection" → `Neptune`.
- "MongoDB-compatible" → `DocumentDB`; "Cassandra-compatible / CQL" → `Keyspaces`.
- "Immutable / cryptographically verifiable ledger / complete change history" → `QLDB` (đáp án khi thi; dịch vụ đã ngừng từ 7/2025).
- "Time-series / IoT sensor data / metrics over time" → `Timestream`.
- "Sub-millisecond / micro-second in-memory" → `ElastiCache` hoặc `MemoryDB` (durable → `MemoryDB`).
- Multi-AZ = HA/failover; Read Replica = scale đọc — đừng nhầm hai cái này trong câu hỏi RDS.

## Tóm tắt

- AWS dùng **purpose-built databases**: chọn theo access pattern, không có DB "làm tất cả".
- Trục quyết định: structured vs unstructured, OLTP vs OLAP, latency, scale.
- Relational OLTP → `RDS`/`Aurora`; NoSQL scale lớn → `DynamoDB`; analytics → `Redshift`.
- In-memory: `ElastiCache` (cache) vs `MemoryDB` (in-memory nhưng durable, làm primary DB).
- Database chuyên dụng: `Neptune` (graph), `DocumentDB` (MongoDB), `Keyspaces` (Cassandra), `QLDB` (ledger, đã ngừng), `Timestream` (time-series).
- Học thuộc các **cue words** để loại nhanh phương án sai và chọn đúng trong đề thi.
