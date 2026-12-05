# Lưu trữ dữ liệu chuỗi thời gian: Parquet, Arrow, DuckDB, ClickHouse, TimescaleDB và kdb+

## 1. Vì sao lưu trữ là bài toán của quant developer

Bộ collector ở bài 32 đã chạy được một năm, ghi lại mọi trade và quote tốt nhất (top-of-book) của BTC, ETH, SOL perp từ hai sàn. Một researcher hỏi: "Với mỗi trade trong quý trước, giá mid ngay trước nó là bao nhiêu, và giá khớp lệch khỏi mid đó bao xa?"

Nếu dữ liệu nằm trong các file CSV nén gzip theo từng giờ, câu trả lời mất cả buổi chiều để giải nén, parse text và join. Nếu nằm trong một Parquet lake trên S3 được tổ chức tốt, DuckDB trả lời trong vài giây; ClickHouse hay kdb+ trả lời trước khi kịp pha xong ly cà phê.

Cách lưu trữ quyết định ba điều cho một team quant:

- **Tốc độ nghiên cứu.** Query mất 4 giờ thì được chạy hai lần một tuần; query mất 4 giây thì được chạy 200 lần một ngày.
- **Tính đúng đắn.** Timestamp đúng độ chính xác và múi giờ, không trùng trade sau khi reconnect, join không bao giờ "mượn" quote từ tương lai.
- **Chi phí.** Một symbol sôi động có thể có hàng triệu trade và nhiều hơn thế các cập nhật order book mỗi ngày; lưu chúng dạng text là lãng phí.

Bài này đi từ định dạng file (Parquet, Arrow) đến query engine (DuckDB) rồi đến database (ClickHouse, TimescaleDB, kdb+), cuối cùng là cách chọn. Bạn sẽ dựng một data lake nhỏ có phân vùng và query nó; mọi output trong bài đều lấy từ lần chạy thật (pandas 2.3, pyarrow 21, DuckDB 1.4).

---

## 2. Lưu theo hàng và lưu theo cột

Cùng một bảng trades có thể được xếp theo hai cách:

```text
ROW layout (CSV, Postgres, most OLTP databases)
[ts1 SPY 500.02 100 buy][ts2 SPY 500.05 200 sell][ts3 ...]

COLUMN layout (Parquet, Arrow, ClickHouse, kdb+)
ts:     [ts1 ts2 ts3 ...]
symbol: [SPY SPY SPY ...]
price:  [500.02 500.05 ...]
qty:    [100 200 ...]
```

Query của quant thường có dạng "trung bình `price` trên 2 tỷ dòng" hay "tổng `qty` theo symbol mỗi phút": **ít cột, rất nhiều dòng**. Đó là workload phân tích (**OLAP** — xử lý phân tích trực tuyến), và lưu theo cột thắng vì ba lý do:

1. **Chỉ đọc thứ cần.** Query trên `ts` và `price` bỏ qua hoàn toàn các cột khác — gọi là **projection pushdown** (đẩy phép chọn cột xuống tầng lưu trữ).
2. **Nén tốt hơn.** Một cột chỉ có một kiểu dữ liệu, giá trị hay lặp lại hoặc thay đổi chậm (`symbol` lặp cùng một giá trị hàng triệu lần; timestamp tăng từng bước nhỏ).
3. **Hợp với CPU.** Một cột `float64` là một mảng liên tục — đúng thứ mà cache và SIMD (bài 07–08) cần.

Lưu theo hàng thắng ở workload ngược lại (**OLTP** — xử lý giao dịch): "thêm một lệnh", "cập nhật trạng thái lệnh này". Hệ thống quản lý lệnh nên nằm trong Postgres; lịch sử tick thì không.

> **Common misconception:** "Columnar nghĩa là insert chậm, nên không chứa được dữ liệu live." Engine dạng cột ingest rất nhanh nhờ **gom batch** các dòng thành từng khối cột. Thứ chúng không thích là insert từng dòng một và update dòng cũ. Hãy ghi theo batch.

---

## 3. Bên trong một file Parquet

**Apache Parquet** là một định dạng **file** dạng cột, mở — không phải database, mà là cách dữ liệu nằm trên đĩa hay trên S3. pandas, Polars, DuckDB, Spark, Athena, ClickHouse và Snowflake đều đọc được.

```text
trades.parquet
+-----------------------------------------------+
| Row group 0  (rows 0 .. 99,999)               |
|   column chunk: ts     -> pages (encoded, compressed)
|   column chunk: symbol -> pages               |
|   column chunk: price  -> pages ...           |
+-----------------------------------------------+
| Row group 1  (rows 100,000 .. 199,999) ...    |
+-----------------------------------------------+
| Footer: schema, offsets, per-column-chunk     |
|         statistics (min, max, null count)     |
+-----------------------------------------------+
```

- **Row group** là một lát cắt ngang gồm nhiều dòng; bên trong, mỗi cột là một **column chunk**, chia tiếp thành các **page**.
- **Footer** lưu **thống kê** min/max cho từng column chunk. Trình đọc mở footer trước và bỏ qua các row group không thể khớp bộ lọc: **predicate pushdown** (đẩy điều kiện lọc xuống tầng lưu trữ).
- **Encoding** thu nhỏ dữ liệu trước khi nén: **dictionary** (lưu `BTCUSDT` một lần, sau đó chỉ là mã số nguyên nhỏ), **RLE** (run-length: "40.000 giá trị tiếp theo đều là mã 2"), **delta** (lưu hiệu số giữa các timestamp liền nhau).
- **Codec** sau đó nén từng page: Snappy (nhanh), ZSTD (tỉ lệ nén tốt hơn, giải nén vẫn nhanh), gzip (chậm, chủ yếu là di sản cũ).

Dùng kiểu dữ liệu thật: timestamp là `timestamp[ns, tz=UTC]` chứ không phải chuỗi; giá là `float64` hoặc số nguyên tính theo tick (bài 02 đã giải thích vì sao có team tránh dùng float cho giá).

---

## 4. Thực hành: CSV vs Parquet, codec và metadata

Giả lập một triệu trade cho ba symbol trong ba ngày rồi lưu theo nhiều cách:

```python
import numpy as np, pandas as pd, pyarrow as pa, pyarrow.parquet as pq, os

rng = np.random.default_rng(42)
n = 1_000_000
symbols = np.array(["BTCUSDT", "ETHUSDT", "SOLUSDT"])
start = pd.Timestamp("2026-03-02", tz="UTC").value
# 3 days of trades, random arrival times (nanoseconds)
ts = np.sort(rng.integers(start, start + 3 * 86_400 * 10**9, n))
sym = symbols[rng.integers(0, 3, n)]
base = np.select([sym == "BTCUSDT", sym == "ETHUSDT"], [65_000.0, 3_200.0], 140.0)
price = np.round(base * np.exp(rng.normal(0, 0.0005, n)), 2)
qty = np.round(rng.exponential(0.05, n), 4)
side = rng.choice(np.array(["buy", "sell"]), n)
df = pd.DataFrame({
    "ts": pd.to_datetime(ts, utc=True),
    "symbol": sym, "price": price, "qty": qty, "side": side,
})

df.to_csv("trades.csv", index=False)
table = pa.Table.from_pandas(df, preserve_index=False)
for codec in ["none", "snappy", "zstd"]:
    pq.write_table(table, f"trades_{codec}.parquet", compression=codec)
for f in ["trades.csv", "trades_none.parquet", "trades_snappy.parquet", "trades_zstd.parquet"]:
    print(f"{f:24s} {os.path.getsize(f)/1e6:7.1f} MB")
```

```text
trades.csv                  63.3 MB
trades_none.parquet         12.2 MB
trades_snappy.parquet       11.2 MB
trades_zstd.parquet         10.6 MB
```

Ngay cả Parquet **không nén** cũng nhỏ hơn CSV khoảng 5 lần: kiểu nhị phân (8 byte cho một timestamp thay vì ~35 ký tự) và dictionary encoding đã làm phần lớn công việc. Codec giúp ít hơn bình thường vì giá giả lập ở đây là nhiễu thuần tuý; dữ liệu tick thật, với giá nhảy từng tick một, nén tốt hơn nhiều.

In metadata trong footer (`pq.ParquetFile(...).metadata.row_group(0).column(i).total_compressed_size`) cho thấy cột timestamp chiếm khoảng hai phần ba file, còn `symbol` rất nhỏ nhờ dictionary — vậy nên hãy tối ưu timestamp.

### Tối ưu: sắp xếp, kích thước row group và delta encoding

```python
table = pq.read_table("trades_zstd.parquet")
sorted_t = table.sort_by([("symbol", "ascending"), ("ts", "ascending")])
pq.write_table(
    sorted_t, "trades_tuned.parquet", compression="zstd",
    row_group_size=100_000,
    use_dictionary=["symbol", "side"],
    column_encoding={"ts": "DELTA_BINARY_PACKED"},
)
print("tuned file:", round(os.path.getsize("trades_tuned.parquet") / 1e6, 1), "MB")

md = pq.ParquetFile("trades_tuned.parquet").metadata
print([f"{md.row_group(i).column(1).statistics.min[:3]}..{md.row_group(i).column(1).statistics.max[:3]}"
       for i in range(md.num_row_groups)])

t = pq.read_table("trades_tuned.parquet", filters=[("symbol", "=", "SOLUSDT")])
print("SOLUSDT rows:", t.num_rows)
```

```text
tuned file: 9.1 MB
['BTC..BTC', 'BTC..BTC', 'BTC..BTC', 'BTC..ETH', 'ETH..ETH', 'ETH..ETH', 'ETH..SOL', 'SOL..SOL', 'SOL..SOL', 'SOL..SOL']
SOLUSDT rows: 333335
```

- **Sắp xếp theo `(symbol, ts)`** biến timestamp của mỗi symbol thành một dãy tăng đều, nên delta encoding chỉ phải lưu số nhỏ: 10,6 MB → 9,1 MB.
- **Thống kê của row group trở nên hữu ích.** Mỗi row group trong 10 cái giờ chỉ chứa một hoặc hai symbol, nên `symbol = 'SOLUSDT'` bỏ qua sáu row group đầu chỉ nhờ đọc footer. Nếu không sắp xếp, row group nào cũng trải từ `BTC..SOL` và không bỏ qua được gì.

> **Try it yourself:** Ghi bảng *chưa sắp xếp* với `row_group_size=100_000` rồi in cùng danh sách min..max. Mục nào cũng là `BTC..SOL`: predicate pushdown không có gì để bỏ qua.

---

## 5. Phân vùng một Parquet lake trên S3

Dữ liệu tick một năm cho hàng trăm symbol cần rất nhiều file, tổ chức sao cho query chỉ mở đúng những file cần. Chuẩn phổ biến là **phân vùng kiểu Hive** (Hive-style partitioning) — tên thư mục mang giá trị của cột:

```text
s3://acme-md/trades/
  date=2026-03-02/symbol=BTCUSDT/part-0.parquet
  date=2026-03-02/symbol=ETHUSDT/part-0.parquet
  date=2026-03-03/symbol=BTCUSDT/part-0.parquet
  ...
```

`WHERE date = '2026-03-03' AND symbol = 'BTCUSDT'` chỉ mở **một** file, quyết định hoàn toàn từ tên thư mục trước khi đọc bất kỳ footer nào. Đây là **partition pruning** (cắt tỉa phân vùng).

```python
import shutil
import pyarrow.compute as pc, pyarrow.dataset as ds

table = pq.read_table("trades_tuned.parquet")
table = table.append_column("date", pc.strftime(table["ts"], format="%Y-%m-%d"))

shutil.rmtree("lake", ignore_errors=True)
pq.write_to_dataset(table, root_path="lake/trades",
                    partition_cols=["date", "symbol"], compression="zstd",
                    basename_template="part-{i}.parquet")

dset = ds.dataset("lake/trades", format="parquet", partitioning="hive")
one = dset.to_table(filter=(ds.field("symbol") == "ETHUSDT") & (ds.field("date") == "2026-03-03"))
print("ETHUSDT on 2026-03-03:", one.num_rows, "rows")
```

```text
ETHUSDT on 2026-03-03: 111245 rows
```

### Chọn khoá phân vùng

- Phân vùng theo cột mà gần như mọi query đều lọc — thường là **ngày**, đôi khi là sàn hoặc symbol.
- Giữ file đủ lớn (vài chục MB đến ~1 GB). Mỗi file tốn một request S3 và một lần đọc footer; hàng nghìn file 50 KB — **small-file problem** (vấn đề file nhỏ) — có thể chậm hơn một file lớn.
- Không bao giờ phân vùng theo cột có quá nhiều giá trị khác nhau (order id, từng giây).
- Trong mỗi file, sắp xếp theo bộ lọc tiếp theo (thường là `symbol, ts`) để thống kê row group bỏ qua thêm một tầng nữa.

Ba symbol: `date/symbol` là ổn. Năm nghìn cổ phiếu Mỹ: `date/symbol` tạo 5.000 file nhỏ mỗi ngày — chỉ phân vùng theo `date` và sắp xếp theo `(symbol, ts)` bên trong.

### File không phải là database

Thư mục Parquet thuần không có transaction: writer bị crash để lại nửa phân vùng, hai writer có thể giẫm lên nhau, và sửa lỗ hổng dữ liệu hôm qua nghĩa là phải ghi lại file cẩn thận. **Table format** như **Apache Iceberg** và **Delta Lake** thêm một lớp metadata lên trên Parquet: commit nguyên tử, **snapshot** (query bảng như nó từng ở thứ Ba tuần trước — rất hợp để tái hiện một backtest), thay đổi schema và gộp file nhỏ. Trên AWS, Athena, Glue và S3 Tables hỗ trợ Iceberg. Bắt đầu với Parquet thuần; chuyển sang Iceberg khi xuất hiện việc sửa dữ liệu và nhiều writer.

---

## 6. Apache Arrow: cùng các cột đó, nhưng trong bộ nhớ

Parquet là dạng cột **trên đĩa**; **Apache Arrow** là dạng cột **trong bộ nhớ**, với layout cố định, không phụ thuộc ngôn ngữ (mỗi cột là một buffer giá trị liên tục cộng một bitmap đánh dấu null). Các công cụ "nói" Arrow — pyarrow, Polars, DuckDB, pandas với kiểu Arrow, Spark, nhiều thư viện C++/Rust — có thể chia sẻ dữ liệu **zero-copy** (không sao chép), không cần chuyển đổi.

```python
import numpy as np, pyarrow as pa, polars as pl, duckdb

prices = np.array([65000.5, 65001.0, 64999.5, 65002.0])
arr = pa.array(prices)                       # wraps the NumPy buffer, no copy
back = arr.to_numpy(zero_copy_only=True)     # and back again, still no copy
print("same memory:", np.shares_memory(prices, back))

tbl = pa.table({"symbol": ["BTCUSDT"] * 4, "price": prices})
pldf = pl.from_arrow(tbl)                     # Polars reuses the Arrow buffers
print(pldf.select(pl.col("price").mean()).item())
print(duckdb.sql("SELECT max(price) FROM tbl").fetchone()[0])  # DuckDB scans the Arrow table in place
```

```text
same memory: True
65000.75
65002.0
```

- **Arrow IPC / Feather** — định dạng file/stream của chính Arrow. Load gần như memory map nhưng lớn hơn Parquet; hợp làm cache cục bộ cho dữ liệu hôm nay.
- **Arrow Flight** — giao thức truyền batch Arrow giữa các service dựa trên gRPC, không có JSON ở giữa.

> **Common misconception:** "Arrow và Parquet cạnh tranh nhau." Chúng là đôi bạn: Parquet tối ưu cho kích thước và khả năng bỏ qua dữ liệu khi lưu trữ, Arrow tối ưu cho tính toán trong RAM. Đường đi quen thuộc là Parquet trên S3 → Arrow → Polars/DuckDB/NumPy.

---

## 7. DuckDB: chạy SQL thẳng trên Parquet

**DuckDB** là một database phân tích chạy trong tiến trình (in-process): một thư viện giống SQLite nhưng dạng cột và vectorized, không cần server. Nó query trực tiếp file Parquet, ở máy local hay trên S3 — cách nhanh nhất để biến một lake thành thứ dùng được.

Bar OHLCV theo giờ từ lake của chúng ta:

```python
import duckdb

con = duckdb.connect()
con.sql("SET TimeZone = 'UTC'")   # show timestamps in UTC, not the laptop zone
bars = con.sql("""
    SELECT time_bucket(INTERVAL '1 hour', ts) AS bar,
           arg_min(price, ts) AS open, max(price) AS high,
           min(price) AS low, arg_max(price, ts) AS close,
           round(sum(qty), 1) AS volume
    FROM read_parquet('lake/trades/*/*/*.parquet', hive_partitioning = true)
    WHERE symbol = 'BTCUSDT' AND date = '2026-03-03'
    GROUP BY ALL ORDER BY bar LIMIT 3
""").df()
print(bars.to_string(index=False))
```

```text
                      bar     open     high      low    close  volume
2026-03-03 00:00:00+00:00 64963.87 65116.54 64881.98 65027.98   221.9
2026-03-03 01:00:00+00:00 65039.46 65129.27 64863.35 64988.47   223.0
2026-03-03 02:00:00+00:00 64917.18 65135.11 64885.51 65031.18   228.1
```

`arg_min(price, ts)` là "giá tại timestamp nhỏ nhất" — tức giá mở cửa (open); `arg_max(price, ts)` là giá đóng cửa (close). Nếu thiếu dòng `SET TimeZone`, DuckDB hiển thị các bar này theo múi giờ của laptop (`07:00:00+07`): dữ liệu đúng nhưng cách hiển thị gây hiểu nhầm. Hãy lưu và hiển thị theo UTC.

Có thật sự pruning không? Hỏi planner:

```python
plan = con.sql("""
    EXPLAIN ANALYZE
    SELECT count(*) FROM read_parquet('lake/trades/*/*/*.parquet', hive_partitioning = true)
    WHERE symbol = 'BTCUSDT' AND date = '2026-03-03'
""").fetchall()[0][1]
print([line.strip(" │") for line in plan.splitlines() if "Files" in line])
```

```text
['Scanning Files: 1/9', 'Total Files Read: 1']
```

Một file trên chín. Trên S3, cùng query đó đọc một object thay vì hàng nghìn.

### DuckDB trên S3

```sql
INSTALL httpfs; LOAD httpfs;
CREATE SECRET (TYPE s3, PROVIDER credential_chain);   -- AWS profile or IAM role
SELECT symbol, count(*)
FROM read_parquet('s3://acme-md/trades/date=2026-03-*/*/*.parquet', hive_partitioning = true)
GROUP BY symbol;
```

Chạy từ EC2 cùng region với bucket: nhanh, và không mất phí truyền dữ liệu khi đọc cùng region (đi qua S3 gateway endpoint — NAT gateway tính phí theo từng GB). Từ laptop ở nhà thì bạn trả phí egress internet và chịu độ trễ. Đặt compute cạnh dữ liệu (bài 36 sẽ quay lại ý này).

---

## 8. As-of join: quote tại thời điểm của trade

Để đo spread mà một trade phải trả hay slippage so với mid, với mỗi trade bạn cần **quote gần nhất tại hoặc trước timestamp của nó**. Timestamp hiếm khi trùng khớp hoàn toàn, nên join bằng dấu bằng thất bại. Đây là **as-of join**. Kiểm tra bằng tay trước:

```text
quotes (SPY)                         trades (SPY)
ts            bid     ask            ts            price
14:30:00.000  500.00  500.02         14:30:00.250  500.02
14:30:00.400  500.01  500.03         14:30:01.100  500.05
14:30:01.100  500.03  500.05         14:30:01.900  500.03
14:30:02.000  500.02  500.04
```

- Trade 00.250 → quote gần nhất tại hoặc trước nó là 00.000: 500.00/500.02.
- Trade 01.100 → có một quote cùng timestamp: 500.03/500.05.
- Trade 01.900 → gần nhất là 01.100: 500.03/500.05. Quote 02.000 nằm ở tương lai.

```python
import duckdb, pandas as pd

d = "2026-03-02 "
quotes = pd.DataFrame({
    "ts": pd.to_datetime([d + t for t in ["14:30:00.000", "14:30:00.400", "14:30:01.100", "14:30:02.000"]]),
    "symbol": ["SPY"] * 4,
    "bid": [500.00, 500.01, 500.03, 500.02],
    "ask": [500.02, 500.03, 500.05, 500.04],
})
trades = pd.DataFrame({
    "ts": pd.to_datetime([d + t for t in ["14:30:00.250", "14:30:01.100", "14:30:01.900"]]),
    "symbol": ["SPY"] * 3,
    "price": [500.02, 500.05, 500.03],
})

sql = duckdb.sql("""
    SELECT t.ts, t.price, q.bid, q.ask
    FROM trades t ASOF JOIN quotes q
      ON t.symbol = q.symbol AND t.ts >= q.ts
    ORDER BY t.ts
""").df()
pd_res = pd.merge_asof(trades, quotes, on="ts", by="symbol", direction="backward")
print(pd_res[["ts", "price", "bid", "ask"]])
print("DuckDB agrees:", sql[["bid", "ask"]].equals(pd_res[["bid", "ask"]]))
```

```text
                       ts   price     bid     ask
0 2026-03-02 14:30:00.250  500.02  500.00  500.02
1 2026-03-02 14:30:01.100  500.05  500.03  500.05
2 2026-03-02 14:30:01.900  500.03  500.03  500.05
DuckDB agrees: True
```

### Câu hỏi về timestamp bằng nhau

Trade 01.100 khớp với một quote có **cùng** timestamp. Thường thì chính trade đã *gây ra* quote đó (nó ăn hết mức ask) và cả hai mang cùng một timestamp của sàn, nên dùng quote đó là nhìn trộm tác động của chính trade. Một join chặt hơn loại bỏ trường hợp khớp đúng bằng:

```python
strict = pd.merge_asof(trades, quotes, on="ts", by="symbol", allow_exact_matches=False)
print(strict[["ts", "price", "bid", "ask"]])
```

```text
                       ts   price     bid     ask
0 2026-03-02 14:30:00.250  500.02  500.00  500.02
1 2026-03-02 14:30:01.100  500.05  500.01  500.03
2 2026-03-02 14:30:01.900  500.03  500.03  500.05
```

Giờ trade 01.100 thấy quote 00.400. Cách nào đúng phụ thuộc vào sequence number và timestamp nào (của sàn hay lúc nhận, bài 32) mà bạn dùng để join — hãy quyết định có chủ đích và ghi lại.

Engine nào trong bài cũng có as-of join: DuckDB và ClickHouse `ASOF JOIN`, pandas `merge_asof`, Polars `join_asof`, kdb+ `aj`. Với Postgres/TimescaleDB, viết subquery `LATERAL` với `ORDER BY ts DESC LIMIT 1`.

> **Góc phỏng vấn:** "Join mỗi trade với quote đang hiệu lực" là câu hỏi kinh điển. Hãy nói: as-of join, hướng backward, theo symbol, cả hai bên sắp theo thời gian; nhắc tới sự mơ hồ khi timestamp bằng nhau, và rằng `nearest` hay `forward` sẽ rò rỉ thông tin tương lai vào backtest.

---

## 9. ClickHouse: một database server dạng cột

File cộng DuckDB rất tuyệt cho nghiên cứu theo batch. Khi cần **nhiều người dùng đồng thời, ingest liên tục và dashboard live** (Grafana hiển thị spread giữa các sàn), bạn cần một server. **ClickHouse** là database OLAP dạng cột mã nguồn mở, được dùng rộng rãi cho dữ liệu tick, log và metric.

```sql
CREATE TABLE trades
(
    ts       DateTime64(9, 'UTC') CODEC(Delta, ZSTD),
    venue    LowCardinality(String),
    symbol   LowCardinality(String),
    price    Float64 CODEC(Gorilla, ZSTD),
    qty      Float64,
    side     Enum8('buy' = 1, 'sell' = 2),
    trade_id UInt64
)
ENGINE = MergeTree
PARTITION BY toYYYYMM(ts)
ORDER BY (symbol, ts);
```

- Mỗi batch insert trở thành một **part** bất biến, đã sắp xếp; các **merge** chạy nền gộp các part lại (vì thế mới gọi là MergeTree). Hãy insert hàng nghìn dòng mỗi batch, đừng insert từng dòng.
- **Primary index là sparse** (thưa): mỗi **granule** (mặc định 8.192 dòng) có một mục, chứ không phải mỗi dòng một mục. `WHERE symbol = 'BTCUSDT' AND ts >= …` tìm nhị phân trên index và chỉ đọc các granule có thể khớp.
- **`ORDER BY` là quyết định thiết kế quan trọng nhất**: cột lọc bằng dấu bằng đứng trước (`symbol`), rồi đến thời gian. `ORDER BY (ts, symbol)` sẽ rải một symbol ra mọi granule trong khoảng thời gian.
- **`PARTITION BY`** dùng để quản lý dữ liệu (xoá một tháng cũ), không chủ yếu vì tốc độ; giữ số partition ít — theo tháng là phổ biến.
- **`LowCardinality`** mã hoá dictionary cho chuỗi; các **codec** như `Delta` (timestamp tăng dần) và `Gorilla` (float thay đổi chậm) thu nhỏ cột trước khi ZSTD nén.

```sql
-- prevailing quote for every trade
SELECT t.ts, t.price, q.bid, q.ask
FROM trades AS t
ASOF LEFT JOIN quotes AS q ON t.symbol = q.symbol AND t.ts >= q.ts;
```

Bar dùng `toStartOfMinute(ts)` với `argMin(price, ts)`/`argMax(price, ts)` cho open/close, y như DuckDB. Cũng hữu ích: **materialized view** tự duy trì bar khi trade đổ về; **`ReplacingMergeTree`** chỉ giữ một dòng cho mỗi khoá sắp xếp sau khi merge — tiện khi reconnect làm gửi lại trade cũ, nhưng việc khử trùng là *dần dần* (eventual), nên query cần chính xác phải dùng `FINAL` hoặc `GROUP BY`; và table function `s3()` để đọc Parquet lake. ClickHouse không dành cho update từng dòng thường xuyên hay transaction xuyên bảng — giữ lệnh và vị thế trong Postgres.

---

## 10. TimescaleDB: chuỗi thời gian bên trong Postgres

**TimescaleDB** là một extension của PostgreSQL (công ty đứng sau đã đổi tên thành TigerData năm 2025). Ý tưởng: giữ trọn Postgres — SQL, join với bảng tham chiếu, transaction, driver — và thêm tính năng chuỗi thời gian.

```sql
CREATE TABLE trades (
    ts     TIMESTAMPTZ      NOT NULL,
    symbol TEXT             NOT NULL,
    price  DOUBLE PRECISION NOT NULL,
    qty    DOUBLE PRECISION NOT NULL
);
SELECT create_hypertable('trades', by_range('ts', INTERVAL '1 day'));
CREATE INDEX ON trades (symbol, ts DESC);

-- compress chunks older than 7 days, grouped by symbol
ALTER TABLE trades SET (timescaledb.compress, timescaledb.compress_segmentby = 'symbol');
SELECT add_compression_policy('trades', INTERVAL '7 days');

-- 1-minute bars maintained incrementally
CREATE MATERIALIZED VIEW bars_1m WITH (timescaledb.continuous) AS
SELECT time_bucket('1 minute', ts) AS bucket, symbol,
       first(price, ts) AS open, max(price) AS high,
       min(price) AS low, last(price, ts) AS close, sum(qty) AS volume
FROM trades GROUP BY bucket, symbol;
```

- **Hypertable** trông như một bảng nhưng được chia thành các **chunk** theo thời gian (ở đây mỗi ngày một chunk). Chunk gần đây là bảng lưu theo hàng bình thường: insert nhanh, tra cứu điểm nhanh.
- Chunk cũ được chuyển sang dạng **cột có nén** (các bản mới gọi là columnstore / "hypercore", tên option đã đổi qua các phiên bản — hãy xem tài liệu đúng phiên bản bạn dùng).
- **Continuous aggregate** làm mới tăng dần — lý tưởng cho bar.

Tính đến 2026: phần lõi theo giấy phép Apache-2, còn nén và continuous aggregate thuộc Timescale License (dùng miễn phí, nhưng không được bán lại dưới dạng dịch vụ database host sẵn). Amazon RDS for PostgreSQL không cung cấp extension này, nên trên AWS bạn tự host trên EC2 hoặc dùng cloud của chính hãng — hãy kiểm tra lại danh sách extension của RDS trước khi lên kế hoạch.

TimescaleDB toả sáng khi **lượng tick vừa phải và có nhiều dữ liệu quan hệ** (instrument, tài khoản, fill, PnL) trong cùng một database SQL. Ở mức hàng tỷ dòng mỗi ngày, ClickHouse hay kdb+ mở rộng nhẹ nhàng hơn.

---

## 11. kdb+/q: "ông lớn" ở ngân hàng và HFT

**kdb+** (của KX) là database chuỗi thời gian dạng cột với ngôn ngữ vector riêng, **q**. Từ những năm 2000 nó đã là database tick tiêu chuẩn ở nhiều ngân hàng, công ty HFT và market maker, vì:

- Cột nằm trong bộ nhớ dưới dạng vector và q thao tác trên cả vector; runtime rất nhỏ và rất nhanh.
- Có sẵn các phép toán chuỗi thời gian: as-of join `aj`, window join `wj`, gom nhóm `xbar`, `wavg`.
- **Kiến trúc tick** kinh điển: **tickerplant** ghi log và phát các cập nhật, **real-time database (RDB)** giữ dữ liệu hôm nay trong bộ nhớ, **historical database (HDB)** giữ các ngày trước trên đĩa; cuối ngày RDB ghi xuống HDB.

q đọc **từ phải sang trái**:

```q
/ a small in-memory trade table
trade:([] time:09:30:00.000 09:30:00.500 09:30:01.000; sym:`AAPL`AAPL`MSFT; price:10 12 300f; size:100 300 50)

/ VWAP per symbol: size-weighted average of price
select vwap:size wavg price by sym from trade

/ 1-minute OHLC bars
select open:first price, high:max price, low:min price, close:last price by sym, bar:1 xbar time.minute from trade

/ as-of join: the prevailing quote for each trade, matched on sym then time
aj[`sym`time; trade; quote]
```

Tính tay: VWAP của AAPL = (100·10 + 300·12) / (100 + 300) = 4.600 / 400 = **11,5**; MSFT = 300.

### Lưu ý về giấy phép

kdb+ là phần mềm thương mại. Dùng thương mại xưa nay cần giấy phép trả phí (giá theo báo giá, nổi tiếng là đắt). KX từng có các bản miễn phí phi thương mại ("Personal Edition", giấy phép 12 tháng, cần kết nối internet), và cuối năm 2025 ra mắt **KDB-X Community Edition**, được mô tả trong điều khoản là miễn phí cho cả mục đích cá nhân lẫn thương mại kèm giới hạn (ví dụ giới hạn 16 GB bộ nhớ cho q, theo điều khoản năm 2026). Các điều khoản này đã thay đổi nhiều lần — hãy đọc giấy phép hiện hành trên kx.com trước khi dùng kdb+ cho việc gì ngoài học tập. Cũng cần tính đến tuyển dụng: người giỏi q rất hiếm và code q rất "đặc", nên các team thường cho researcher truy cập qua Python bằng PyKX.

> **Góc phỏng vấn:** Hầu hết vị trí quant dev không đòi bạn viết q thành thạo, nhưng bạn nên giải thích được vì sao ngân hàng dùng kdb+ (cột trong bộ nhớ, as-of join có sẵn, tickerplant/RDB/HDB) và stack mã nguồn mở nào thay thế nó (Parquet + DuckDB/Polars cho nghiên cứu, ClickHouse làm server dùng chung).

---

## 12. Chọn stack lưu trữ

Phần lớn team kết hợp một **lake mở, rẻ** cho lịch sử với một **engine nhanh** cho làm việc tương tác.

| | Parquet trên S3 + DuckDB/Polars | ClickHouse | TimescaleDB | kdb+/q |
|---|---|---|---|---|
| Là gì | File + engine in-process | Database server dạng cột | Extension của Postgres | Database dạng cột + ngôn ngữ |
| Hợp nhất cho | Nghiên cứu, backtest, lưu trữ dài hạn | Phân tích nhanh dùng chung, dashboard | Lượng vừa + dữ liệu quan hệ | Phân tích tick cực nhanh |
| Chi phí | Rất thấp | Server hoặc dịch vụ cloud | Server Postgres | Giấy phép + server |
| Cần để ý | File nhỏ, không có transaction | Thiết kế ORDER BY, quá nhiều part | Trần mở rộng | Giấy phép, người giỏi hiếm |

Một layout phổ biến cho một quỹ crypto nhỏ trên AWS:

```text
exchange WS -> collector (ECS) -+-> S3 raw (JSON.gz, as received, for replay)
                                +-> hourly job -> S3 Parquet lake (date/venue)
                                |                   +-> DuckDB/Polars on EC2, Athena
                                |                   +-> backtests (topics 34-36)
                                +-> ClickHouse (last 30 days) -> Grafana
```

Nguyên tắc kinh nghiệm:

1. **Giữ nguyên feed thô** như lúc nhận, để khi bộ chuẩn hoá có bug thì dựng lại được.
2. **Parquet lake là nguồn sự thật cho nghiên cứu**: mở, rẻ, công cụ nào cũng đọc được.
3. **Thêm một server** khi nhiều người cần query tương tác đồng thời trên dữ liệu gần đây.
4. **Lưu theo UTC** với độ chính xác ns/µs, kèm cả timestamp của sàn *lẫn* lúc nhận và sequence number.
5. **Ghi idempotent**: ghi lại một phân vùng hay khử trùng theo `(venue, trade_id)` phải an toàn.

> **Common misconception:** "Các công ty nghiêm túc dùng kdb+, nên mình cũng cần." Với team nhỏ, giấy phép, kỹ năng hiếm và gánh nặng vận hành thường lớn hơn lợi ích; Parquet + DuckDB trên một EC2 lớn xử lý được hàng tỷ dòng cho nghiên cứu.

---

## 13. Bài tập thực hành

### Bài 1 — Ước lượng bằng tay dung lượng một năm trade

Một sàn có 50 triệu trade mỗi ngày. Mỗi trade lưu timestamp (8 byte), giá (8), khối lượng (8), chiều mua/bán (1) và id symbol (4). Ước lượng dung lượng thô mỗi ngày, mỗi năm, và mỗi năm nếu Parquet nén được 4 lần.

**Đáp án:** 8 + 8 + 8 + 1 + 4 = 29 byte một dòng. Mỗi ngày 29 × 50.000.000 = 1,45 GB; mỗi năm 1,45 × 365 ≈ 529 GB; nén 4 lần ≈ 132 GB — chỉ vài đô la mỗi tháng trên S3 Standard. Dưới dạng text CSV thì lớn hơn bản nhị phân thô vài lần.

### Bài 2 — Sửa cách phân vùng

Một đồng nghiệp lưu 5.000 cổ phiếu Mỹ dạng `date=…/symbol=…/part-0.parquet`. Mỗi ngày tạo 5.000 file ~200 KB, và query một tháng trên mọi symbol rất chậm. Bạn sẽ đổi gì?

**Đáp án:** Đây là small-file problem: ~21 ngày giao dịch × 5.000 ≈ 105.000 object mỗi tháng, mỗi object một request cộng một lần đọc footer. Chỉ phân vùng theo `date` (vài file hàng trăm MB mỗi ngày) và sắp xếp theo `(symbol, ts)` bên trong, để thống kê min/max của row group vẫn cho phép query một symbol bỏ qua phần lớn mỗi file.

### Bài 3 — VWAP theo ngày từ lake

Viết query DuckDB tính VWAP của từng symbol ngày 2026-03-02 từ lake ở mục 5.

**Đáp án:**

```python
import duckdb
print(duckdb.sql("""
    SELECT symbol, round(sum(price * qty) / sum(qty), 2) AS vwap, count(*) AS trades
    FROM read_parquet('lake/trades/*/*/*.parquet', hive_partitioning = true)
    WHERE date = '2026-03-02'
    GROUP BY symbol ORDER BY symbol
""").df().to_string(index=False))
```

```text
 symbol     vwap  trades
BTCUSDT 65000.09  110765
ETHUSDT  3200.00  111228
SOLUSDT   140.00  111210
```

VWAP là `sum(price·qty) / sum(qty)`, không phải trung bình cộng của giá, và chỉ các thư mục `date=2026-03-02` được đọc.

### Bài 4 — Debug một as-of join bị rò rỉ

Một đồng nghiệp tạo "quote tại thời điểm trade" cho backtest. Trade lúc 00.250; quote lúc 00.000 (500.00/500.02) và 00.400 (500.01/500.03). Có gì sai?

```python
leaky = pd.merge_asof(trades.iloc[:1], quotes.iloc[:2], on="ts", direction="nearest")
print(leaky[["ts", "bid", "ask"]])
```

**Đáp án:** `nearest` lấy quote gần nhất theo cả hai chiều thời gian. Quote 00.400 cách 150 ms, quote 00.000 cách 250 ms, nên trade nhận quote **tương lai**:

```text
                       ts     bid     ask
0 2026-03-02 14:30:00.250  500.01  500.03
```

Khi giao dịch thật, lúc 00.250 quote 00.400 chưa hề tồn tại — đây là bug look-ahead (nhìn trước tương lai). `direction="backward"` cho ra 500.00/500.02.

### Bài 5 — Chọn ORDER BY cho ClickHouse

Gần như mọi query trên bảng `quotes` đều là `WHERE symbol = ? AND ts BETWEEN ? AND ?`. Một đồng nghiệp đề xuất `ORDER BY (ts, symbol)`. Bạn có đồng ý không?

**Đáp án:** Không. Khi thời gian đứng trước, các dòng của một symbol rải khắp mọi granule trong khoảng thời gian, nên sparse index chỉ thu hẹp được theo thời gian và ClickHouse đọc dữ liệu của mọi symbol. `ORDER BY (symbol, ts)` giữ mỗi symbol nằm liền nhau và đã sắp theo thời gian, nên index thu hẹp về một khoảng nhỏ. Cột lọc bằng dấu bằng đứng trước, cột lọc theo khoảng đứng sau.

### Bài 6 — Câu hỏi thiết kế khi phỏng vấn

"Chúng tôi thu trade và cập nhật L2 từ năm sàn crypto. Researcher muốn hai năm lịch sử; trader muốn dashboard spread live cho tuần gần nhất. Hãy thiết kế phần lưu trữ."

**Đáp án (dàn ý):** Message thô lên S3, nén và bất biến, để replay. Một bộ chuẩn hoá ghi Parquet lake phân vùng theo `date` (cộng venue), sắp theo `(symbol, ts)`, giữ cả hai timestamp và sequence number; nghiên cứu đọc bằng DuckDB/Polars trên EC2 cùng region hoặc Athena. Phần live: ClickHouse `ORDER BY (venue, symbol, ts)` với TTL ~30 ngày và materialized view cho spread, Grafana ở trên. Khử trùng theo `(venue, trade_id)` vì reconnect sẽ gửi lại. kdb+ cũng phù hợp, đổi lại chi phí giấy phép và tuyển người.

---

## 14. Tóm tắt

- Query quant đọc **ít cột trên rất nhiều dòng**: dùng lưu trữ **dạng cột** cho tick, lưu theo hàng cho lệnh.
- **Parquet** = row group + column chunk + encoding + codec + thống kê ở footer cho **predicate pushdown**; sắp xếp trước khi ghi.
- Phân vùng S3 theo ngày (**kiểu Hive**), tránh **file nhỏ**, thêm **Iceberg/Delta** khi cần transaction.
- **Arrow** = cột trong bộ nhớ, chia sẻ **zero-copy**; **DuckDB** = SQL chạy thẳng trên Parquet.
- **As-of join**: hướng backward, theo symbol, với quy tắc rõ ràng cho timestamp bằng nhau.
- **ClickHouse** làm server dùng chung (`ORDER BY (symbol, ts)`), **TimescaleDB** cho Postgres, **kdb+/q** là "ông lớn" — nhớ kiểm tra giấy phép.

### Thuật ngữ chính

| Thuật ngữ | Nghĩa đơn giản |
|---|---|
| Columnar storage | Giá trị của mỗi cột nằm cạnh nhau, query chỉ đọc cột cần |
| Row group | Lát cắt ngang của file Parquet; đơn vị mà thống kê có thể bỏ qua |
| Predicate pushdown | Dùng thống kê min/max để bỏ qua dữ liệu không thể khớp bộ lọc |
| Projection pushdown | Chỉ đọc các cột mà query dùng |
| Hive partitioning | Tên thư mục như `date=2026-03-02/` mang giá trị cột |
| Small-file problem | Quá nhiều file nhỏ làm query chậm và tốn kém |
| Apache Arrow | Layout dạng cột chuẩn trong bộ nhớ để chia sẻ zero-copy |
| As-of join | Ghép mỗi dòng với dòng mới nhất của bảng kia tại hoặc trước thời điểm của nó |
| MergeTree | Engine của ClickHouse: các part bất biến đã sắp xếp, được merge chạy nền |
| Hypertable | Bảng TimescaleDB tự chia thành các chunk theo thời gian |
| kdb+/q | Database dạng cột và ngôn ngữ vector của KX cho dữ liệu tick |

### Đọc thêm

- Tài liệu Apache Parquet và Apache Arrow (đặc tả định dạng, hướng dẫn sử dụng pyarrow).
- Tài liệu DuckDB: "Reading Parquet files" và "ASOF JOIN".
- Tài liệu ClickHouse: "MergeTree" và "Primary keys and sparse indexes".

Bài tiếp theo: **34 — Thiết kế backtesting engine**, nơi dữ liệu đã lưu trở thành đầu vào cho một backtester hướng sự kiện.
