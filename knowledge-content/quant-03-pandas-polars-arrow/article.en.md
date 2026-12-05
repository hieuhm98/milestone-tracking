# pandas, Polars and Arrow: Working with Tick Data

## 1. Why this matters: 50 million rows and a quiet look-ahead bug

A researcher sends you a CSV of one month of BTC-USDT trades and quotes: 50 million rows. Loading it in pandas takes minutes and most of your RAM. Worse, to label each trade as buyer- or seller-initiated they joined trades to quotes by "nearest timestamp" — which sometimes picks a quote from **after** the trade. The signal looks great because it peeks at the future.

Both problems are the daily bread of a quant developer:

- **Time-indexed data** must be aligned in a way that never uses the future: **as-of joins**.
- **Tick data** (every trade and quote) is big: dtypes, columnar formats and lazy engines decide whether your research runs in seconds or not at all.

Every benchmark below is one laptop run (Apple M1 Pro, 8 cores) on simulated data; your numbers will differ.

---

## 2. Time-indexed data in pandas

A pandas **DatetimeIndex** turns a table into a time series: you can slice by time, resample and roll windows by duration. Three rules save a lot of pain:

1. **Store time in UTC**, tz-aware. Convert once at ingestion; use local time (say Ho Chi Minh City, UTC+7) only for display.
2. **Keep the resolution.** pandas timestamps are `int64` nanoseconds since 1970 UTC; do not round away the venue's micro- or milliseconds.
3. **Know which clock it is.** **Exchange time** (matching engine) and **receive time** (your server) differ by network latency; research often needs both (topic 32).

The toolkit: `pd.to_datetime(..., utc=True)` to parse, `.tz_convert(...)` to display, `df.loc["09:01":"09:01:59"]`-style slicing, `.resample("1min")` for bars, `.rolling("60s")` for time windows, `pd.merge_asof` to align.

> **Common misconception:** "Naive timestamps are fine if everyone knows they are UTC." Sooner or later someone localises them to the wrong zone, or daylight saving shifts US equity data by an hour. Make the zone part of the type.

---

## 3. From ticks to OHLCV bars with resample

An **OHLCV bar** summarises all trades in an interval: **O**pen (first price), **H**igh, **L**ow, **C**lose (last price) and **V**olume (sum of sizes). Adding the bar's **VWAP** (Σ price·size / Σ size) is cheap and useful.

Seven BTC-USDT trades; work out the first bar by hand before running the code:

- 09:00 bar: trades at 67000 (0.1), 67010 (0.5), 66990 (0.2). O = 67000, H = 67010, L = 66990, C = 66990, V = 0.8. VWAP = (6700 + 33505 + 13398) / 0.8 = 53603 / 0.8 = **67003.75**.

```python
import numpy as np
import pandas as pd

# Seven BTC-USDT trades (UTC). Prices in USDT, sizes in BTC.
trades = pd.DataFrame({
    "ts": pd.to_datetime([
        "2026-03-02 09:00:05", "2026-03-02 09:00:31", "2026-03-02 09:00:58",
        "2026-03-02 09:01:10", "2026-03-02 09:01:45",
        "2026-03-02 09:03:02", "2026-03-02 09:03:40",
    ], utc=True),
    "price": [67000.0, 67010.0, 66990.0, 67020.0, 67005.0, 67030.0, 67040.0],
    "size": [0.10, 0.50, 0.20, 0.30, 0.10, 0.40, 0.10],
}).set_index("ts")

bars = trades["price"].resample("1min").ohlc()
bars["volume"] = trades["size"].resample("1min").sum()
notional = (trades["price"] * trades["size"]).resample("1min").sum()
bars["vwap"] = notional / bars["volume"]
print(bars)
print(trades.tz_convert("Asia/Ho_Chi_Minh").index[0])   # display in Vietnam time

# Empty bar: no trades. Carry the last close forward; OHLC of an empty bar = that close.
bars["close"] = bars["close"].ffill()

for col in ["open", "high", "low"]:
    bars[col] = bars[col].fillna(bars["close"])

print(bars.loc["2026-03-02 09:02", ["open", "close", "volume"]].to_dict())
```

```text
                              open     high      low    close  volume      vwap
ts                                                                             
2026-03-02 09:00:00+00:00  67000.0  67010.0  66990.0  66990.0     0.8  67003.75
2026-03-02 09:01:00+00:00  67020.0  67020.0  67005.0  67005.0     0.4  67016.25
2026-03-02 09:02:00+00:00      NaN      NaN      NaN      NaN     0.0       NaN
2026-03-02 09:03:00+00:00  67030.0  67040.0  67030.0  67040.0     0.5  67032.00
2026-03-02 16:00:05+07:00
{'open': 67005.0, 'close': 67005.0, 'volume': 0.0}
```

Things to notice:

- **Empty bars.** No trade at 09:02: OHLC is NaN, volume 0. Convention: carry the last close forward as O = H = L = C, volume 0. Dropping empty bars silently changes what "the last 20 bars" means.
- **Bar labels.** For intraday frequencies pandas labels each bar by its **start** (09:00 covers 09:00:00 ≤ t < 09:01:00). Some vendors label by the end. If you join bars from two sources and one uses end labels, you have a one-bar look-ahead.

---

## 4. Rolling windows and groupby per symbol

Two kinds of rolling windows:

- **Count-based** `rolling(20)`: the last 20 rows. On tick data, 20 trades can be 50 ms in a busy market or 10 minutes in a quiet one.
- **Time-based** `rolling("60s")`: everything in the last 60 seconds. Usually what you mean with irregular ticks.

With several symbols in one table, every per-symbol computation must stay inside its symbol. `groupby("symbol")` + `transform` (same length as input) or `pct_change` within groups does that.

```python
import pandas as pd

ts = pd.to_datetime(["2026-03-02 09:00:00", "2026-03-02 09:00:10", "2026-03-02 09:00:20",
                     "2026-03-02 09:01:30", "2026-03-02 09:01:40"])
df = pd.DataFrame({
    "symbol": ["BTC", "ETH", "BTC", "BTC", "ETH"],
    "price": [100.0, 50.0, 102.0, 101.0, 51.0],
}, index=ts)

# Time-based window: "all trades in the last 60 seconds", per symbol
df["avg_60s"] = df.groupby("symbol")["price"].transform(lambda s: s.rolling("60s").mean())
# Return per symbol: pct_change inside each group, never across symbols
df["ret"] = df.groupby("symbol")["price"].pct_change()
print(df)
```

```text
                    symbol  price  avg_60s       ret
2026-03-02 09:00:00    BTC  100.0    100.0       NaN
2026-03-02 09:00:10    ETH   50.0     50.0       NaN
2026-03-02 09:00:20    BTC  102.0    101.0  0.020000
2026-03-02 09:01:30    BTC  101.0    101.0 -0.009804
2026-03-02 09:01:40    ETH   51.0     51.0  0.020000
```

Check the BTC row at 09:01:30 by hand: the 60-second window covers 09:00:30–09:01:30, so it contains only the 101.0 trade → average 101.0 (a count window of the last 2 BTC trades would give 101.5). The return −0.009804 = 101/102 − 1 compares BTC with BTC; a plain `df["price"].pct_change()` compares each row with the previous row, whatever its symbol.

> **Try it yourself:** Use `df["price"].pct_change()` without the groupby: the ETH row at 09:00:10 gets a −50% "return" (BTC 100 → ETH 50) — one of the most common tick-research bugs.

---

## 5. Aligning quotes and trades with merge_asof

Trades and quotes arrive at different times. To ask "what was the best bid/ask when this trade happened?" you need, for each trade, **the last quote at or before the trade time**. That is an **as-of join**, `pd.merge_asof`. Both tables must be sorted by the key.

By hand first: the trade at 0.200 s sees the quote from 0.000 (99/100, mid 99.5); it printed at 100, above mid, so a buyer paid up: sign +1. The trade at 2.500 sees the 1.000 quote (mid 100.5) and prints 101: +1. The trade at 6.000 has only a 3-second-old quote, beyond the 2 s tolerance: unknown.

```python
import numpy as np
import pandas as pd

day = "2026-03-02 "
quotes = pd.DataFrame({
    "ts": pd.to_datetime([day + t for t in ["09:00:00.000", "09:00:00.400", "09:00:01.000", "09:00:03.000"]]),
    "bid": [99.0, 99.5, 100.0, 100.5],
    "ask": [100.0, 100.5, 101.0, 101.5],
})
trades = pd.DataFrame({
    "ts": pd.to_datetime([day + t for t in ["09:00:00.200", "09:00:00.400", "09:00:02.500", "09:00:06.000"]]),
    "price": [100.0, 99.5, 101.0, 101.5],
})

# For each trade: the LAST quote at or before the trade time (never a later one)
aligned = pd.merge_asof(trades, quotes, on="ts", direction="backward",
                        tolerance=pd.Timedelta("2s"))
aligned["mid"] = (aligned["bid"] + aligned["ask"]) / 2
aligned["sign"] = np.sign(aligned["price"] - aligned["mid"])   # +1 buyer-initiated
print(aligned)

leaky = pd.merge_asof(trades, quotes, on="ts", direction="forward")
print(leaky[["ts", "price", "bid", "ask"]])
```

```text
                       ts  price    bid    ask    mid  sign
0 2026-03-02 09:00:00.200  100.0   99.0  100.0   99.5   1.0
1 2026-03-02 09:00:00.400   99.5   99.5  100.5  100.0  -1.0
2 2026-03-02 09:00:02.500  101.0  100.0  101.0  100.5   1.0
3 2026-03-02 09:00:06.000  101.5    NaN    NaN    NaN   NaN
                       ts  price    bid    ask
0 2026-03-02 09:00:00.200  100.0   99.5  100.5
1 2026-03-02 09:00:00.400   99.5   99.5  100.5
2 2026-03-02 09:00:02.500  101.0  100.5  101.5
3 2026-03-02 09:00:06.000  101.5    NaN    NaN
```

- `direction="backward"` (the default) is the only safe choice for features. `"forward"` attaches the **next** quote — the 0.200 trade sees 99.5/100.5, which did not exist yet: section 1's look-ahead bug. `"nearest"` is as bad.
- `tolerance` stops stale quotes from being used.
- **Same timestamp.** A quote stamped exactly at the trade time may be the *result* of that trade. `allow_exact_matches=False` uses the quote strictly before (the 0.400 trade would then see 99/100). Which is right depends on how your venue sequences messages — check, do not guess.
- Use `by="symbol"` when the tables hold several instruments.

Classifying trades by comparing price with the prevailing mid is the core of the classic Lee–Ready algorithm; crypto venues usually also publish an explicit aggressor side.

> **Interview angle:** "How do you join quotes to trades without look-ahead?" — sort both, as-of join backward on time per symbol, add a staleness tolerance, and decide explicitly how same-timestamp events are ordered.

---

## 6. Memory and dtypes: from 750 MB to 110 MB

A DataFrame's memory is the sum of its columns. Numbers cost their dtype size; **Python strings** stored as `object` cost a pointer plus a full Python object each. Here is the simulated tick generator used for the rest of this topic (5 million trades, 4 symbols, one day), then the memory before and after choosing dtypes:

```python
import numpy as np
import pandas as pd

def make_ticks(n=5_000_000, seed=42):
    """Simulated trades for 4 symbols over one day (UTC)."""
    rng = np.random.default_rng(seed)
    symbols = np.array(["BTC-USDT", "ETH-USDT", "SOL-USDT", "XRP-USDT"])
    base = np.array([67_000.0, 3_500.0, 150.0, 0.6])
    sym_id = rng.integers(0, 4, n)
    start = pd.Timestamp("2026-03-02", tz="UTC").value
    ts = np.sort(rng.integers(start, start + 86_400 * 10**9, n))
    noise = rng.normal(0, 0.0005, n)

    return pd.DataFrame({
        "ts": pd.to_datetime(ts, utc=True),
        "symbol": symbols[sym_id],
        "price": base[sym_id] * (1 + noise),
        "size": rng.exponential(0.5, n),
        "side": np.where(rng.random(n) < 0.5, "buy", "sell"),
    })
```

```python
import numpy as np
import pandas as pd
from make_ticks import make_ticks

df = make_ticks()

def mb(frame):
    return frame.memory_usage(deep=True).sum() / 1e6

print(f"rows: {len(df):,}")
print(f"as loaded:            {mb(df):7.1f} MB")

slim = df.assign(
    symbol=df["symbol"].astype("category"),
    side=np.where(df["side"] == "buy", 1, -1).astype(np.int8),
    size=df["size"].astype(np.float32),        # sizes tolerate float32; prices do not
)
print(f"category + int8 side: {mb(slim):7.1f} MB")

arrow_str = df.assign(symbol=df["symbol"].astype("string[pyarrow]"),
                      side=df["side"].astype("string[pyarrow]"))
print(f"pyarrow strings:      {mb(arrow_str):7.1f} MB")
```

```text
rows: 5,000,000
as loaded:              747.5 MB
category + int8 side:   110.0 MB
pyarrow strings:        257.5 MB
```

`symbol` has 4 distinct values, so `category` stores int8 codes plus 4 labels; `side` becomes `int8` ±1 (also handy for arithmetic); `size` tolerates float32's ~7 digits. `price` stays float64 (topic 2: float32 loses BTC cents). A 7× cut in three lines: on 50 million rows, 7.5 GB vs 1.1 GB.

**Versions (as of late 2026):** pandas 3.0 (January 2026) gives strings a dedicated `str` dtype (PyArrow-backed when installed) and always-on Copy-on-Write; these runs use pandas 2.3. Code testing `dtype == object` to find strings breaks on 3.0 — use `pd.api.types.is_string_dtype`.

---

## 7. Polars: a DataFrame engine built for speed

**Polars** is a DataFrame library written in Rust. Compared with pandas it stores columns in **Apache Arrow** format, uses all cores by default, has no row index (time is just a column), and is built around **expressions** (`pl.col("price").max()`) that run eagerly or **lazily** through a query optimiser, with a streaming engine for data bigger than RAM.

Here are 1-minute OHLCV bars for 5 million trades and 4 symbols, three ways:

```python
import timeit
import pandas as pd
import polars as pl
from make_ticks import make_ticks

pdf = make_ticks()                 # 5M trades, already sorted by ts
pldf = pl.from_pandas(pdf)

def bars_pandas_slow(df):          # a common but slow idiom
    g = df.set_index("ts").groupby("symbol").resample("1min")
    out = g["price"].ohlc()
    out["volume"] = g["size"].sum()

    return out

def bars_pandas(df):               # one groupby with a time Grouper
    g = df.groupby(["symbol", pd.Grouper(key="ts", freq="1min")])

    return g.agg(open=("price", "first"), high=("price", "max"),
                 low=("price", "min"), close=("price", "last"),
                 volume=("size", "sum"))

def bars_polars(df):
    return (
        df.group_by_dynamic("ts", every="1m", group_by="symbol")
        .agg(
            pl.col("price").first().alias("open"),
            pl.col("price").max().alias("high"),
            pl.col("price").min().alias("low"),
            pl.col("price").last().alias("close"),
            pl.col("size").sum().alias("volume"),
        )
    )

for name, fn, data in [("pandas groupby+resample", bars_pandas_slow, pdf),
                       ("pandas Grouper agg", bars_pandas, pdf),
                       ("polars group_by_dynamic", bars_polars, pldf)]:
    t = min(timeit.repeat(lambda: fn(data), number=1, repeat=3))
    print(f"{name:24s} {t:5.2f} s  {len(fn(data)):,} bars")
```

```text
pandas groupby+resample   4.33 s  5,760 bars
pandas Grouper agg        0.27 s  5,760 bars
polars group_by_dynamic   0.24 s  5,760 bars
```

The honest lesson: for one aggregation, **how you write pandas matters more than the library**. `groupby().resample()` is ~15× slower than a single `groupby` with `pd.Grouper`, which is about as fast as Polars here. Polars pulls ahead on long pipelines the optimiser can fuse, on files it can read selectively (sections 8 and 10), and with all cores. `group_by_dynamic` is Polars' time bucketing (`every="1m"` per `symbol`); the time column must be sorted.

---

## 8. The Polars lazy API and join_asof

In **lazy** mode you build a query plan; nothing runs until `.collect()`. The optimiser then rewrites the plan: it pushes filters into the scan (**predicate pushdown**), reads only the needed columns (**projection pushdown**) and drops work whose result is never used. You can print the optimised plan with `.explain()` — section 10 shows one reading 2 of 5 columns from a Parquet file.

`join_asof` is the Polars version of `merge_asof`, with `by="symbol"` so a BTC trade never matches an ETH quote:

```python
import polars as pl

pl.Config.set_tbl_formatting("ASCII_MARKDOWN")
pl.Config.set_tbl_hide_column_data_types(True)
pl.Config.set_tbl_hide_dataframe_shape(True)

quotes = pl.DataFrame({
    "ts": pl.Series(["2026-03-02 09:00:00.000", "2026-03-02 09:00:00.400",
                     "2026-03-02 09:00:01.000", "2026-03-02 09:00:00.300"]).str.to_datetime(),
    "symbol": ["BTC", "BTC", "BTC", "ETH"],
    "bid": [99.0, 99.5, 100.0, 49.9],
    "ask": [100.0, 100.5, 101.0, 50.1],
}).sort("ts")
trades = pl.DataFrame({
    "ts": pl.Series(["2026-03-02 09:00:00.200", "2026-03-02 09:00:00.500",
                     "2026-03-02 09:00:02.500"]).str.to_datetime(),
    "symbol": ["BTC", "ETH", "BTC"],
    "price": [100.0, 50.1, 101.0],
}).sort("ts")

aligned = trades.join_asof(quotes, on="ts", by="symbol", strategy="backward",
                           tolerance="2s", check_sortedness=False)  # sorted above
print(aligned)
```

```text
| ts                      | symbol | price | bid   | ask   |
|-------------------------|--------|-------|-------|-------|
| 2026-03-02 09:00:00.200 | BTC    | 100.0 | 99.0  | 100.0 |
| 2026-03-02 09:00:00.500 | ETH    | 50.1  | 49.9  | 50.1  |
| 2026-03-02 09:00:02.500 | BTC    | 101.0 | 100.0 | 101.0 |
```

The ETH trade at 09:00:00.500 correctly gets the ETH quote from 0.300, although a BTC quote arrived later, at 0.400.

---

## 9. Apache Arrow: one columnar memory format for every tool

**Apache Arrow** is a standard for how columnar data is laid out **in memory**. Each column is one or more contiguous buffers:

```text
column "size" (float64, 4 rows, 1 null)
  validity bitmap : 1 0 1 1        <- 1 bit per row: is the value present?
  data buffer     : 0.1 | ?? | 0.2 | 0.3   <- 8 bytes per row, contiguous

column "symbol" (dictionary-encoded)
  indices : 0 0 1 0                <- small ints per row
  dictionary : ["BTC", "ETH"]      <- each distinct string once
```

Because the layout is a standard, two Arrow-speaking libraries can hand each other a column by **passing a pointer** instead of converting and copying: **zero-copy**. Polars, DuckDB, pandas (Arrow-backed dtypes) and Spark all speak Arrow.

```python
import duckdb
import numpy as np
import polars as pl
import pyarrow as pa

prices = np.array([67000.0, 67010.0, 66990.0, 67020.0])
ticks = pa.table({
    "symbol": pa.array(["BTC", "BTC", "ETH", "BTC"]).dictionary_encode(),
    "price": prices,
    "size": pa.array([0.1, None, 0.2, 0.3]),        # one missing value
})

col = ticks.column("price").chunk(0)
validity, data = col.buffers()                 # price has no nulls -> no bitmap
print("price bitmap:", validity, "| size bitmap:", ticks.column("size").chunk(0).buffers()[0] is not None)

# Zero-copy: Arrow -> NumPy (numeric, no nulls) shares the same memory
view = col.to_numpy(zero_copy_only=True)
print("numpy shares Arrow buffer:", view.ctypes.data == data.address)

# Zero-copy: Arrow -> Polars
pl_df = pl.from_arrow(ticks)
pl_buf = pl_df["price"].to_arrow().buffers()[1]
print("polars shares Arrow buffer:", pl_buf.address == data.address)

# DuckDB scans the in-memory Arrow table directly (no import step)
print(duckdb.sql("SELECT symbol, avg(price) AS avg_px FROM ticks GROUP BY symbol ORDER BY symbol").fetchall())
```

```text
price bitmap: None | size bitmap: True
numpy shares Arrow buffer: True
polars shares Arrow buffer: True
[('BTC', 67010.0), ('ETH', 66990.0)]
```

- `price` has no nulls, so it needs no validity bitmap; `size` has one.
- NumPy and Polars point at the **same** buffer address: no copy. pandas does the same with Arrow-backed columns (`to_pandas(types_mapper=pd.ArrowDtype)`).
- DuckDB queried the in-memory Arrow table by its Python variable name, `ticks`, without importing it.

Zero-copy silently becomes a copy when bytes must change: nulls going to NumPy (NaNs must be written), strings becoming Python objects, chunks to concatenate, a dtype change. `zero_copy_only=True` makes that fail loudly.

---

## 10. Parquet: columnar files for tick data

Arrow is the in-memory format; **Parquet** is the matching **on-disk** format. A Parquet file is split into **row groups** (for example 500,000 rows); inside each row group every column is stored separately, encoded (dictionary, run-length) and compressed (Snappy, Zstd). The footer keeps **statistics** per column per row group — min, max, null count — so a reader can skip row groups that cannot match a filter.

```python
import os
import time
import duckdb
import pandas as pd
import polars as pl
import pyarrow.parquet as pq
from make_ticks import make_ticks

df = make_ticks()
df["symbol"] = df["symbol"].astype("category")
df.to_csv("ticks.csv", index=False)
df.to_parquet("ticks.parquet", compression="zstd", row_group_size=500_000)

for f in ["ticks.csv", "ticks.parquet"]:
    print(f"{f:14s} {os.path.getsize(f) / 1e6:6.1f} MB")

stats = pq.ParquetFile("ticks.parquet").metadata.row_group(0).column(0).statistics
print("row group 0 of 10, ts min/max:", stats.min, "->", stats.max)

def btc_volume_pandas(d):
    return d.loc[d.symbol == "BTC-USDT", "size"].sum()

lazy = (pl.scan_parquet("ticks.parquet")
        .filter(pl.col("symbol") == "BTC-USDT")
        .select(pl.col("size").sum()))
jobs = {
    "pandas read_csv + filter": lambda: btc_volume_pandas(pd.read_csv("ticks.csv")),
    "pandas read_parquet + filter": lambda: btc_volume_pandas(pd.read_parquet("ticks.parquet")),
    "polars lazy scan_parquet": lambda: lazy.collect().item(),
    "duckdb SQL on parquet": lambda: duckdb.sql(
        "SELECT sum(size) FROM 'ticks.parquet' WHERE symbol = 'BTC-USDT'").fetchone()[0],
}
for label, job in jobs.items():
    t0 = time.perf_counter()
    out = job()
    print(f"{label:30s} {time.perf_counter() - t0:5.2f} s  -> {out:,.1f}")
print(lazy.explain())
```

```text
ticks.csv       436.9 MB
ticks.parquet   113.3 MB
row group 0 of 10, ts min/max: 2026-03-02 00:00:00.021465653+00:00 -> 2026-03-02 02:23:58.805646341+00:00
pandas read_csv + filter        4.92 s  -> 625,816.0
pandas read_parquet + filter    0.22 s  -> 625,816.0
polars lazy scan_parquet        0.07 s  -> 625,816.0
duckdb SQL on parquet           0.02 s  -> 625,816.0
SELECT [col("size").sum()]
  Parquet SCAN [ticks.parquet]
  PROJECT 2/5 COLUMNS
  SELECTION: [(col("symbol")) == ("BTC-USDT")]
  ESTIMATED ROWS: 5000000
```

- **Size**: 437 MB of CSV → 113 MB of Parquet (random floats compress poorly; real ticks with repeated prices compress better).
- **Speed**: parsing CSV text dominates; Parquet holds typed binary columns.
- **Reading less**: the plan reads 2 of 5 columns and pushes the filter into the scan. Since the file is sorted by `ts`, each row group covers a narrow time range, so time filters skip most row groups.

### Partitioning a data lake by date and symbol

For months of data, write many files in a **Hive-style** layout, for example with `pyarrow.dataset.write_dataset(..., partitioning=["date", "symbol"], partitioning_flavor="hive")`:

```text
lake/date=2026-03-02/symbol=BTC-USDT/part-0.parquet
lake/date=2026-03-02/symbol=ETH-USDT/part-0.parquet
lake/date=2026-03-03/symbol=BTC-USDT/part-0.parquet
...
```

Engines turn folder names into columns and **skip whole folders** a filter excludes (**partition pruning**): DuckDB's `read_parquet('lake/*/*/*.parquet', hive_partitioning = true)` with `WHERE symbol = 'ETH-USDT' AND date >= '2026-03-03'` opens only the matching files. The same layout works on S3 with Athena, DuckDB or Polars (topic 33). Partition by what you filter on most (usually date, then symbol), and avoid thousands of tiny files: aim for tens to hundreds of MB per file.

---

## 11. Handling millions (and billions) of ticks

When data no longer fits in RAM, process it in **batches** (for example `pyarrow.parquet.ParquetFile.iter_batches`, keeping running sums) or let an engine stream it for you:

```python
import polars as pl

# Polars streaming engine: you write the query, it processes the file in batches
vwap = (
    pl.scan_parquet("ticks.parquet")
    .filter(pl.col("symbol") == "BTC-USDT")
    .select((pl.col("price") * pl.col("size")).sum() / pl.col("size").sum())
    .collect(engine="streaming")
    .item()
)
print(f"BTC VWAP (streaming): {vwap:,.2f}")
```

```text
BTC VWAP (streaming): 67,000.02
```

A checklist for tick-scale research: convert CSV to Parquet once; read only needed columns; pick dtypes; sort by time once and as-of join per symbol; use Polars lazy or DuckDB for multi-step pipelines; check any "optimised" version against a slow, simple reference on a small sample.

Which tool when? **pandas**: the ecosystem default with the richest time-series API, fine up to a few GB. **Polars**: large data, long pipelines, all cores. **DuckDB**: SQL over Parquet/Arrow with no setup, superb for ad-hoc questions. They share Arrow, so mixing them is cheap.

> **Interview angle:** "2 TB of trades on S3, daily VWAP per symbol?" — Parquet partitioned by date/symbol, a columnar engine (DuckDB, Polars, Athena/Spark) reading only `price` and `size`, per-partition aggregation in parallel; never one giant pandas DataFrame.

---

## 12. Practice exercises

### Exercise 1 — A bar by hand

Trades in one minute: 10:00:05 100 × 2, 10:00:20 102 × 1, 10:00:40 99 × 3, 10:00:55 101 × 2. Give O, H, L, C, V and VWAP.

**Answer:** O = 100, H = 102, L = 99, C = 101, V = 8. VWAP = (200 + 102 + 297 + 202) / 8 = 801 / 8 = 100.125. The same trades through `resample("1min")` print `100.0 102.0 99.0 101.0 8 100.125`.

### Exercise 2 — As-of by hand

Quotes: t = 0 s bid 10.0 / ask 10.2; t = 3 s bid 10.1 / ask 10.3. A trade at t = 2 s at 10.2. What mid and sign does a backward as-of join give? What would a forward join give, and why is it wrong?

**Answer:** Backward uses the t = 0 quote: mid 10.1, trade above mid → +1 (buyer-initiated). Forward uses the t = 3 quote: mid 10.2, sign 0. The forward version uses a quote published one second **after** the trade — information you could not have had.

### Exercise 3 — Spot the bug

```python
df = df.sort_values("ts")                 # BTC and ETH trades interleaved
df["ret"] = df["price"].pct_change()
df["vol_20"] = df["ret"].rolling(20).std()
```

**Answer:** `pct_change` runs across symbols, so a BTC row's "return" may be computed from an ETH price (3500/67000 − 1 ≈ −95%). The rolling volatility then mixes both. Fix: `df["ret"] = df.groupby("symbol")["price"].pct_change()`, and compute the rolling std inside the group too: `df.groupby("symbol")["ret"].transform(lambda s: s.rolling(20).std())`.

### Exercise 4 — Memory estimate

You will hold 100 million trades with columns `ts` (datetime64), `price` (float64), `size` (float32), `side` (int8), `symbol` (category with < 128 symbols). About how much RAM?

**Answer:** 8 + 8 + 4 + 1 + 1 = 22 bytes per row → about 2.2 GB. With `object` strings for symbol and side (≈150 B per row in total in section 6: 747.5 MB / 5M rows), roughly 15 GB.

### Exercise 5 — Predict the plan

A Parquet file has columns `ts, symbol, price, size, side` in 10 row groups sorted by `ts`. Which columns and row groups can `pl.scan_parquet(f).filter(pl.col("ts") < cutoff).select("price")` skip, if `cutoff` falls inside row group 2?

**Answer:** Projection pushdown reads only `ts` (needed by the filter) and `price`: `symbol`, `size` and `side` are never read. Predicate pushdown compares `cutoff` with each row group's `ts` min/max: row groups 3–9 have a minimum ≥ cutoff, so they are skipped entirely; groups 0–2 are read and group 2 is filtered row by row.

### Exercise 6 — Time zones

A US equity trade is stamped `2026-03-02 14:30:00` New York time. What is it in UTC and in Vietnam time? What changes for the same clock time on 2026-07-01?

**Answer:** On 2 March New York is on standard time (UTC−5): 19:30 UTC, and 02:30 on 3 March in Vietnam (UTC+7). On 1 July it is on daylight time (UTC−4): 18:30 UTC. `pd.Timestamp("2026-03-02 14:30", tz="America/New_York").tz_convert("UTC")` prints `2026-03-02 19:30:00+00:00`. Never hard-code a fixed offset.

### Exercise 7 — Design a store

Two years of trades for 300 crypto pairs; most queries are "symbol X between dates A and B". Propose a format and layout.

**Answer:** Parquet (Zstd) on S3, Hive-partitioned by `date` (and `symbol`), files sorted by `ts` so row-group min/max statistics prune time ranges; query with DuckDB, Polars lazy or Athena. Keep the raw feed as an immutable archive to rebuild from.

---

## 13. Summary

- Timestamps: **UTC, tz-aware, full resolution**; local zones only for display.
- `resample` → **OHLCV + VWAP** bars; handle **empty bars** and know whether labels mark start or end.
- **Time-based** rolling windows for irregular ticks; per-symbol maths inside `groupby("symbol")`.
- **`merge_asof` / `join_asof` backward** (with `by` and a tolerance) aligns quotes to trades without look-ahead; forward or nearest joins leak the future.
- **Dtypes**: category, int8, float32 (never for prices) cut 747.5 MB to 110 MB.
- **Polars** (Rust, Arrow, all cores, lazy optimiser) shines on files and long pipelines; good pandas matches it on simple aggregations.
- **Arrow** = shared in-memory columns → **zero-copy** between pandas, Polars, DuckDB; **Parquet** = its on-disk partner (row groups, statistics, compression).

### Key terms

| Term | Plain meaning |
|---|---|
| DatetimeIndex | A pandas index of timestamps enabling time slicing and resampling |
| OHLCV bar | Open, high, low, close and volume of trades in one interval |
| VWAP | Volume-weighted average price |
| As-of join | Join each row to the last row of another table at or before its time |
| Lazy evaluation | Building a query plan that runs, optimised, only on `collect()` |
| Predicate pushdown | Applying filters while reading so less data is loaded |
| Apache Arrow | A standard columnar in-memory data format |
| Zero-copy | Sharing a buffer by pointer instead of converting and copying |
| Parquet | A compressed columnar file format with row groups and statistics |

### Further reading

- Wes McKinney, *Python for Data Analysis* (3rd ed.) — the time series chapter.
- The Polars user guide — "Lazy API" and "Time series".
- The Apache Arrow columnar format specification (overview pages) and the Parquet documentation on row groups and statistics.

**Next:** topic 4, *Numba, Cython and profiling* — what to do when logic is path-dependent and cannot be vectorized, and how to find out where the time actually goes.
