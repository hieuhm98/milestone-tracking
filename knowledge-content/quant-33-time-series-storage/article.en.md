# Time-Series Storage: Parquet, Arrow, DuckDB, ClickHouse, TimescaleDB and kdb+

## 1. Why storage is a quant developer's problem

Your collector from topic 32 has been running for a year, writing every BTC, ETH and SOL perp trade and top-of-book quote from two exchanges. A researcher asks: "For every trade last quarter, what was the mid price just before it, and how far was the fill from that mid?"

From hourly gzipped CSV files the answer takes an afternoon of decompressing, parsing and joining. From a well-laid-out Parquet lake on S3, DuckDB answers in seconds; ClickHouse or kdb+ answer before the coffee is ready.

Storage decides three things for a quant team:

- **Research speed.** A query that takes 4 hours gets run twice a week; one that takes 4 seconds gets run 200 times a day.
- **Correctness.** Timestamps with the right precision and zone, no duplicate trades after a reconnect, joins that never borrow a quote from the future.
- **Cost.** A busy symbol can print millions of trades and many more book updates a day; storing that as text is a waste.

This topic goes from file formats (Parquet, Arrow) to a query engine (DuckDB) to databases (ClickHouse, TimescaleDB, kdb+), then how to choose. You will build a small partitioned data lake and query it; every output shown comes from a real run (pandas 2.3, pyarrow 21, DuckDB 1.4).

---

## 2. Row storage vs column storage

The same trades table can be laid out two ways:

```text
ROW layout (CSV, Postgres, most OLTP databases)
[ts1 SPY 500.02 100 buy][ts2 SPY 500.05 200 sell][ts3 ...]

COLUMN layout (Parquet, Arrow, ClickHouse, kdb+)
ts:     [ts1 ts2 ts3 ...]
symbol: [SPY SPY SPY ...]
price:  [500.02 500.05 ...]
qty:    [100 200 ...]
```

Quant queries look like "average `price` over 2 billion rows" or "sum `qty` by symbol per minute": **few columns, very many rows**. That is an analytical (**OLAP**) workload, and columns win for three reasons:

1. **Read only what you need.** A query on `ts` and `price` skips the other columns entirely — **projection pushdown**.
2. **Better compression.** One column has one type and its values repeat or change slowly (`symbol` is the same value millions of times; timestamps rise by small steps).
3. **CPU-friendly.** A column of `float64` is a contiguous array — exactly what caches and SIMD (topics 07–08) want.

Row storage wins the opposite workload (**OLTP**): "insert one order", "update this order's status". Your order management system belongs in Postgres; your tick history does not.

> **Common misconception:** "Columnar means slow inserts, so it cannot hold live data." Columnar engines ingest fast by **batching** rows into column chunks. What they dislike is many single-row inserts and updates of old rows. Batch your writes.

---

## 3. Inside a Parquet file

**Apache Parquet** is an open columnar **file** format — not a database, but how data rests on disk or S3. pandas, Polars, DuckDB, Spark, Athena, ClickHouse and Snowflake all read it.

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

- A **row group** is a horizontal slice of rows; inside it each column is a **column chunk** split into **pages**.
- The **footer** stores min/max **statistics** per column chunk. A reader opens the footer first and skips row groups that cannot match a filter: **predicate pushdown**.
- **Encodings** shrink data before compression: **dictionary** (store `BTCUSDT` once, then small integer codes), **RLE** (run-length: "the next 40,000 values are code 2"), **delta** (store differences between neighbouring timestamps).
- **Codecs** then compress each page: Snappy (fast), ZSTD (better ratio, still fast to decode), gzip (slow, legacy).

Use real types: timestamps as `timestamp[ns, tz=UTC]`, not strings; prices as `float64` or as integer ticks (topic 02 explained why some teams avoid floats for prices).

---

## 4. Hands-on: CSV vs Parquet, codecs and metadata

Simulate one million trades for three symbols over three days and save them several ways:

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

Even **uncompressed** Parquet is about 5× smaller than CSV: binary types (8 bytes for a timestamp instead of ~35 characters) and dictionary encoding do most of the work. The codecs add less than usual because our simulated prices are pure noise; real tick data, with prices moving one tick at a time, compresses much better.

Printing the footer metadata (`pq.ParquetFile(...).metadata.row_group(0).column(i).total_compressed_size`) shows the timestamp column is about two thirds of this file while `symbol` is tiny thanks to the dictionary — so tune the timestamps.

### Tuning: sort, row-group size and delta encoding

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

- **Sorting by `(symbol, ts)`** turns each symbol's timestamps into a smooth rising sequence, so delta encoding stores small numbers: 10.6 MB → 9.1 MB.
- **Row-group stats became useful.** Each of the 10 row groups now covers one or two symbols, so `symbol = 'SOLUSDT'` skips the first six from the footer alone. Unsorted, every row group spans `BTC..SOL` and nothing can be skipped.

> **Try it yourself:** Write the *unsorted* table with `row_group_size=100_000` and print the same min..max list. Every entry is `BTC..SOL`: predicate pushdown has nothing to skip.

---

## 5. Partitioning a Parquet lake on S3

A year of ticks for hundreds of symbols needs many files, organised so a query opens only the ones it needs. The standard is **Hive-style partitioning** — folder names carry column values:

```text
s3://acme-md/trades/
  date=2026-03-02/symbol=BTCUSDT/part-0.parquet
  date=2026-03-02/symbol=ETHUSDT/part-0.parquet
  date=2026-03-03/symbol=BTCUSDT/part-0.parquet
  ...
```

`WHERE date = '2026-03-03' AND symbol = 'BTCUSDT'` opens **one** file, decided from folder names before any footer is read. This is **partition pruning**.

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

### Choosing partition keys

- Partition by what nearly every query filters on — usually **date**, sometimes venue or symbol.
- Keep files large (tens of MB to ~1 GB). Each file costs an S3 request and a footer read; thousands of 50 KB files — the **small-file problem** — can be slower than one big file.
- Never partition by a high-cardinality column (order id, second).
- Inside each file, sort by the next filter (often `symbol, ts`) so row-group stats skip a second level.

Three symbols: `date/symbol` is fine. Five thousand US equities: `date/symbol` creates 5,000 small files a day — partition by `date` only and sort by `(symbol, ts)` inside.

### Files are not a database

Plain Parquet folders have no transactions: a crashed writer leaves half a partition, two writers can clash, and fixing yesterday's gap means rewriting files carefully. **Table formats** — **Apache Iceberg**, **Delta Lake** — add a metadata layer over Parquet: atomic commits, **snapshots** (query the table as it was last Tuesday, great for reproducing a backtest), schema evolution and compaction. On AWS, Athena, Glue and S3 Tables support Iceberg. Start with plain Parquet; adopt Iceberg when corrections and multiple writers appear.

---

## 6. Apache Arrow: the same columns in memory

Parquet is columnar **on disk**; **Apache Arrow** is columnar **in memory**, with a fixed, language-independent layout (a contiguous value buffer plus a null bitmap per column). Tools that speak Arrow — pyarrow, Polars, DuckDB, pandas with Arrow types, Spark, many C++/Rust libraries — can share data **zero-copy**, with no conversion.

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

- **Arrow IPC / Feather** — Arrow's file/stream format. Loads almost like a memory map but is bigger than Parquet; good as a local cache of today's data.
- **Arrow Flight** — gRPC-based transport for Arrow batches between services, no JSON in between.

> **Common misconception:** "Arrow and Parquet compete." They are partners: Parquet is optimised for size and skipping on storage, Arrow for computing in RAM. The usual path is S3 Parquet → Arrow → Polars/DuckDB/NumPy.

---

## 7. DuckDB: SQL straight on Parquet

**DuckDB** is an in-process analytical database: a library like SQLite, but columnar and vectorized, with no server. It queries Parquet files directly, locally or on S3 — the fastest way to make a lake useful.

Hourly OHLCV bars from our lake:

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

`arg_min(price, ts)` is "the price at the smallest timestamp" — the open; `arg_max(price, ts)` is the close. Without the `SET TimeZone` line, DuckDB displayed these bars in the laptop's zone (`07:00:00+07`): the data was right, the display misleading. Store and show UTC.

Did pruning happen? Ask the planner:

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

One file out of nine. On S3 the same query reads one object instead of thousands.

### DuckDB on S3

```sql
INSTALL httpfs; LOAD httpfs;
CREATE SECRET (TYPE s3, PROVIDER credential_chain);   -- AWS profile or IAM role
SELECT symbol, count(*)
FROM read_parquet('s3://acme-md/trades/date=2026-03-*/*/*.parquet', hive_partitioning = true)
GROUP BY symbol;
```

Run it from EC2 in the bucket's region: fast, and no transfer charge for same-region reads (route through an S3 gateway endpoint — a NAT gateway charges per GB). From a laptop you pay internet egress and latency. Keep compute next to data (topic 36 returns to this).

---

## 8. As-of joins: the quote at the time of the trade

To measure the spread a trade paid or slippage against mid, you need for each trade **the most recent quote at or before its timestamp**. Timestamps rarely match exactly, so an equality join fails. This is an **as-of join**. Check it by hand first:

```text
quotes (SPY)                         trades (SPY)
ts            bid     ask            ts            price
14:30:00.000  500.00  500.02         14:30:00.250  500.02
14:30:00.400  500.01  500.03         14:30:01.100  500.05
14:30:01.100  500.03  500.05         14:30:01.900  500.03
14:30:02.000  500.02  500.04
```

- Trade 00.250 → latest quote at or before is 00.000: 500.00/500.02.
- Trade 01.100 → a quote has the same timestamp: 500.03/500.05.
- Trade 01.900 → latest is 01.100: 500.03/500.05. The 02.000 quote is in the future.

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

### The equal-timestamp question

The 01.100 trade matched a quote with the **same** timestamp. Often the trade *caused* that quote (it ate the ask) and both carry one exchange timestamp, so using it peeks at the trade's own effect. A stricter join excludes exact matches:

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

Now the 01.100 trade sees the 00.400 quote. Which is right depends on sequence numbers and which timestamp (exchange or receive, topic 32) you join on — decide deliberately and document it.

Every engine here has an as-of join: DuckDB and ClickHouse `ASOF JOIN`, pandas `merge_asof`, Polars `join_asof`, kdb+ `aj`. In Postgres/TimescaleDB, write a `LATERAL` subquery with `ORDER BY ts DESC LIMIT 1`.

> **Interview angle:** "Join each trade to the prevailing quote" is a classic. Say: as-of join, backward direction, by symbol, both sides sorted by time; mention the equal-timestamp ambiguity, and that `nearest` or `forward` leaks future information into a backtest.

---

## 9. ClickHouse: a columnar database server

Files plus DuckDB are excellent for batch research. For **many concurrent users, continuous ingestion and live dashboards** (Grafana showing cross-venue spreads), you want a server. **ClickHouse** is an open-source columnar OLAP database widely used for tick data, logs and metrics.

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

- Each insert batch becomes an immutable, sorted **part**; background **merges** combine parts (hence MergeTree). Insert thousands of rows per batch, not one.
- The **primary index is sparse**: one entry per **granule** (8,192 rows by default). `WHERE symbol = 'BTCUSDT' AND ts >= …` binary-searches it and reads only matching granules.
- **`ORDER BY` is the key design decision**: equality-filter columns first (`symbol`), then time. `ORDER BY (ts, symbol)` would scatter one symbol across every granule of the time range.
- **`PARTITION BY`** is for data management (drop an old month), not mainly speed; keep partitions few — monthly is common.
- **`LowCardinality`** dictionary-encodes strings; **codecs** like `Delta` (rising timestamps) and `Gorilla` (slowly changing floats) shrink columns before ZSTD.

```sql
-- prevailing quote for every trade
SELECT t.ts, t.price, q.bid, q.ask
FROM trades AS t
ASOF LEFT JOIN quotes AS q ON t.symbol = q.symbol AND t.ts >= q.ts;
```

Bars use `toStartOfMinute(ts)` with `argMin(price, ts)`/`argMax(price, ts)` for open/close, just like DuckDB. Also useful: **materialized views** that maintain bars as trades arrive; **`ReplacingMergeTree`**, which keeps one row per sorting key after merges — handy when a reconnect replays trades, but deduplication is *eventual*, so exact queries use `FINAL` or `GROUP BY`; and the `s3()` table function to read your Parquet lake. ClickHouse is not for frequent single-row updates or cross-table transactions — keep orders and positions in Postgres.

---

## 10. TimescaleDB: time series inside Postgres

**TimescaleDB** is a PostgreSQL extension (its company renamed itself TigerData in 2025). The pitch: keep all of Postgres — SQL, joins with reference tables, transactions, drivers — and add time-series features.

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

- A **hypertable** looks like one table but is split into time **chunks** (here one per day). Recent chunks are normal row-store tables: fast inserts and point lookups.
- Older chunks convert to **compressed columnar** form (newer releases call it the columnstore / "hypercore", and option names changed across versions — check the docs for yours).
- **Continuous aggregates** refresh incrementally — ideal for bars.

As of 2026: the core is Apache-2, while compression and continuous aggregates are under the Timescale License (free to use, not to resell as a hosted service). Amazon RDS for PostgreSQL does not offer the extension, so on AWS you self-host on EC2 or use the vendor's cloud — re-check the RDS extension list before planning.

TimescaleDB shines with **moderate tick volume plus lots of relational data** (instruments, accounts, fills, PnL) in one SQL database. At billions of rows a day, ClickHouse or kdb+ scale with less effort.

---

## 11. kdb+/q: the incumbent in banks and HFT

**kdb+** (by KX) is a column-store time-series database with its own vector language, **q**. Since the 2000s it has been a standard tick database at many banks, HFT firms and market makers, because:

- Columns live in memory as vectors and q operates on whole vectors; the runtime is tiny and very fast.
- Time-series primitives built in: as-of join `aj`, window join `wj`, `xbar` bucketing, `wavg`.
- The classic **tick architecture**: a **tickerplant** logs and publishes updates, a **real-time database (RDB)** holds today in memory, a **historical database (HDB)** holds past days on disk; at end of day the RDB writes to the HDB.

q reads **right to left**:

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

By hand: AAPL VWAP = (100·10 + 300·12) / (100 + 300) = 4,600 / 400 = **11.5**; MSFT = 300.

### The licensing caveat

kdb+ is commercial. Commercial use has traditionally needed a paid licence (priced on request, known to be expensive). KX has offered free non-commercial editions (the "Personal Edition", a 12-month licence needing an internet connection), and in late 2025 released **KDB-X Community Edition**, described in its terms as free for personal and commercial use with limits (for example a 16 GB memory cap for q, per the 2026 terms). These terms have changed several times — read the current licence on kx.com before using kdb+ beyond learning. Also weigh hiring: q skills are rare and q code is dense, so teams often give researchers Python access through PyKX.

> **Interview angle:** Most quant-dev roles will not expect fluent q, but you should explain why banks use kdb+ (in-memory columns, built-in as-of joins, tickerplant/RDB/HDB) and what open-source stacks replace it with (Parquet + DuckDB/Polars for research, ClickHouse as a shared server).

---

## 12. Choosing a storage stack

Most teams combine a **cheap open lake** for history with a **fast engine** for interactive work.

| | Parquet on S3 + DuckDB/Polars | ClickHouse | TimescaleDB | kdb+/q |
|---|---|---|---|---|
| What | Files + in-process engine | Columnar DB server | Postgres extension | Columnar DB + language |
| Best for | Research, backtests, archives | Shared fast analytics, dashboards | Moderate volume + relational data | Ultra-fast tick analytics |
| Cost | Very low | Servers or cloud service | Postgres servers | Licence + servers |
| Watch out | Small files, no transactions | ORDER BY design, too many parts | Scale ceiling | Licence, rare skills |

A common layout for a small crypto fund on AWS:

```text
exchange WS -> collector (ECS) -+-> S3 raw (JSON.gz, as received, for replay)
                                +-> hourly job -> S3 Parquet lake (date/venue)
                                |                   +-> DuckDB/Polars on EC2, Athena
                                |                   +-> backtests (topics 34-36)
                                +-> ClickHouse (last 30 days) -> Grafana
```

Rules of thumb:

1. **Keep the raw feed** as received, so a normaliser bug can be fixed by rebuilding.
2. **The Parquet lake is the research source of truth**: open, cheap, readable by every tool.
3. **Add a server** when people need concurrent interactive queries on recent data.
4. **Store UTC** at ns/µs precision with exchange *and* receive timestamps and sequence numbers.
5. **Make writes idempotent**: rewriting a partition or deduplicating on `(venue, trade_id)` must be safe.

> **Common misconception:** "Serious firms use kdb+, so we need it." For a small team the licence, rare skills and operations often outweigh the gain; Parquet + DuckDB on one large EC2 instance handles billions of rows for research.

---

## 13. Practice exercises

### Exercise 1 — Size a year of trades by hand

A venue prints 50 million trades a day. Each stores a timestamp (8 bytes), price (8), quantity (8), side (1) and symbol id (4). Estimate the raw size per day and per year, and per year at 4× Parquet compression.

**Answer:** 8 + 8 + 8 + 1 + 4 = 29 bytes a row. Per day 29 × 50,000,000 = 1.45 GB; per year 1.45 × 365 ≈ 529 GB; at 4× ≈ 132 GB — a few dollars a month in S3 Standard. As CSV text it would be several times larger than the raw binary.

### Exercise 2 — Fix the partition layout

A teammate stores 5,000 US equities as `date=…/symbol=…/part-0.parquet`. Each day creates 5,000 files of ~200 KB, and a one-month query over all symbols is slow. What would you change?

**Answer:** The small-file problem: ~21 trading days × 5,000 ≈ 105,000 objects a month, each a request plus a footer read. Partition by `date` only (a few files of hundreds of MB a day) and sort by `(symbol, ts)` inside, so row-group min/max stats still let a one-symbol query skip most of each file.

### Exercise 3 — Daily VWAP from the lake

Write a DuckDB query for each symbol's VWAP on 2026-03-02 from the lake in section 5.

**Answer:**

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

VWAP is `sum(price·qty) / sum(qty)`, not the plain mean of prices, and only the `date=2026-03-02` folders are read.

### Exercise 4 — Debug a leaky as-of join

A colleague builds "the quote at trade time" for a backtest. Trade at 00.250; quotes at 00.000 (500.00/500.02) and 00.400 (500.01/500.03). What is wrong?

```python
leaky = pd.merge_asof(trades.iloc[:1], quotes.iloc[:2], on="ts", direction="nearest")
print(leaky[["ts", "bid", "ask"]])
```

**Answer:** `nearest` takes the closest quote in either direction. The 00.400 quote is 150 ms away, the 00.000 quote 250 ms, so the trade gets the **future** quote:

```text
                       ts     bid     ask
0 2026-03-02 14:30:00.250  500.01  500.03
```

In live trading the 00.400 quote does not exist yet at 00.250 — a look-ahead bug. `direction="backward"` gives 500.00/500.02.

### Exercise 5 — Choose a ClickHouse ORDER BY

Nearly every query on `quotes` is `WHERE symbol = ? AND ts BETWEEN ? AND ?`. A teammate proposes `ORDER BY (ts, symbol)`. Agree?

**Answer:** No. With time first, one symbol's rows are spread through every granule of the window, so the sparse index narrows only by time and ClickHouse reads all symbols' data. `ORDER BY (symbol, ts)` keeps each symbol contiguous and time-sorted, so the index narrows to a small range. Equality filters first, range column last.

### Exercise 6 — Interview design question

"We collect trades and L2 updates from five crypto exchanges. Researchers want two years of history; traders want live spread dashboards for the last week. Design the storage."

**Answer (outline):** Raw messages to S3, compressed and immutable, for replay. A normaliser writes a Parquet lake partitioned by `date` (plus venue), sorted by `(symbol, ts)`, keeping both timestamps and sequence numbers; research reads it with DuckDB/Polars on same-region EC2 or Athena. Live: ClickHouse `ORDER BY (venue, symbol, ts)` with a ~30-day TTL and materialized views for spreads, Grafana on top. Deduplicate on `(venue, trade_id)` since reconnects replay. kdb+ fits too, at licence and hiring cost.

---

## 14. Summary

- Quant queries read **few columns over many rows**: use **columnar** storage for ticks, a row store for orders.
- **Parquet** = row groups + column chunks + encodings + codecs + footer stats for **predicate pushdown**; sort before writing.
- Partition S3 by date (**Hive** layout), avoid **small files**, add **Iceberg/Delta** for transactions.
- **Arrow** = in-memory columns shared **zero-copy**; **DuckDB** = SQL directly on Parquet.
- **As-of join**: backward, by symbol, with a deliberate equal-timestamp rule.
- **ClickHouse** for a shared server (`ORDER BY (symbol, ts)`), **TimescaleDB** for Postgres, **kdb+/q** for the incumbent — check its licence.

### Key terms

| Term | Plain meaning |
|---|---|
| Columnar storage | Each column's values stored together, so queries read only needed columns |
| Row group | Horizontal slice of a Parquet file; the unit statistics can skip |
| Predicate pushdown | Using min/max stats to skip data that cannot match a filter |
| Projection pushdown | Reading only the columns a query uses |
| Hive partitioning | Folder names like `date=2026-03-02/` carrying column values |
| Small-file problem | Too many tiny files make queries slow and costly |
| Apache Arrow | Standard in-memory columnar layout for zero-copy sharing |
| As-of join | Join each row to the latest row of another table at or before its time |
| MergeTree | ClickHouse engine: sorted immutable parts merged in the background |
| Hypertable | TimescaleDB table split automatically into time chunks |
| kdb+/q | KX's column-store database and vector language for tick data |

### Further reading

- Apache Parquet and Apache Arrow documentation (format specs, the pyarrow user guide).
- DuckDB documentation: "Reading Parquet files" and "ASOF JOIN".
- ClickHouse documentation: "MergeTree" and "Primary keys and sparse indexes".

Next: **34 — Backtesting engine design**, where this stored data feeds an event-driven backtester.
