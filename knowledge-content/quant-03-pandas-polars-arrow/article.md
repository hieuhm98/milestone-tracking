# pandas, Polars và Arrow: làm việc với dữ liệu tick

## 1. Vì sao điều này quan trọng: 50 triệu dòng và một bug look-ahead lặng lẽ

Một researcher gửi bạn file CSV chứa một tháng giao dịch (trade) và báo giá (quote) BTC-USDT: 50 triệu dòng. Nạp vào pandas mất vài phút và ngốn gần hết RAM. Tệ hơn, để gắn nhãn mỗi giao dịch là do bên mua hay bên bán chủ động, họ ghép trade với quote theo "timestamp gần nhất" — đôi khi chọn trúng một quote xuất hiện **sau** giao dịch. Tín hiệu trông rất đẹp vì nó nhìn trộm tương lai.

Cả hai vấn đề đều là việc thường ngày của quant developer:

- **Dữ liệu theo thời gian** phải được ghép sao cho không bao giờ dùng tới tương lai: **as-of join**.
- **Dữ liệu tick** (mọi trade và quote) rất lớn: dtype, định dạng dạng cột và engine lazy quyết định nghiên cứu của bạn chạy trong vài giây hay không chạy nổi.

Mọi benchmark dưới đây là một lần chạy trên laptop (Apple M1 Pro, 8 core) với dữ liệu mô phỏng; con số trên máy bạn sẽ khác.

---

## 2. Dữ liệu theo thời gian trong pandas

**DatetimeIndex** của pandas biến một bảng thành chuỗi thời gian: bạn có thể cắt theo thời gian, resample và tính cửa sổ trượt theo khoảng thời gian. Ba quy tắc giúp tránh rất nhiều rắc rối:

1. **Lưu thời gian theo UTC**, có múi giờ (tz-aware). Chuyển đổi một lần lúc nạp dữ liệu; chỉ dùng giờ địa phương (ví dụ TP.HCM, UTC+7) để hiển thị.
2. **Giữ nguyên độ phân giải.** Timestamp của pandas là số nano giây `int64` tính từ 1970 UTC; đừng làm tròn mất phần micro hay mili giây của sàn.
3. **Biết đó là đồng hồ nào.** **Exchange time** (giờ matching engine xử lý) và **receive time** (giờ server của bạn nhận) chênh nhau bằng độ trễ mạng; nghiên cứu thường cần cả hai (bài 32).

Bộ công cụ: `pd.to_datetime(..., utc=True)` để parse, `.tz_convert(...)` để hiển thị, cắt kiểu `df.loc["09:01":"09:01:59"]`, `.resample("1min")` để tạo nến, `.rolling("60s")` cho cửa sổ thời gian, `pd.merge_asof` để ghép.

> **Hiểu lầm thường gặp:** "Timestamp không có múi giờ cũng được, miễn ai cũng biết đó là UTC." Sớm muộn sẽ có người gán nhầm múi giờ, hoặc giờ mùa hè (daylight saving) làm dữ liệu chứng khoán Mỹ lệch một tiếng. Hãy đưa múi giờ vào chính kiểu dữ liệu.

---

## 3. Từ tick tới nến OHLCV bằng resample

Một **nến OHLCV** tóm tắt mọi giao dịch trong một khoảng: **O**pen (giá đầu), **H**igh (cao nhất), **L**ow (thấp nhất), **C**lose (giá cuối) và **V**olume (tổng khối lượng). Thêm **VWAP** của nến (Σ giá·khối lượng / Σ khối lượng) vừa rẻ vừa hữu ích.

Bảy giao dịch BTC-USDT; hãy tự tính nến đầu tiên trước khi chạy code:

- Nến 09:00: giao dịch ở 67000 (0.1), 67010 (0.5), 66990 (0.2). O = 67000, H = 67010, L = 66990, C = 66990, V = 0.8. VWAP = (6700 + 33505 + 13398) / 0.8 = 53603 / 0.8 = **67003.75**.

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

Điều cần để ý:

- **Nến rỗng.** Không có giao dịch lúc 09:02: OHLC là NaN, volume 0. Quy ước: mang giá đóng cửa trước đó sang làm O = H = L = C, volume 0. Bỏ nến rỗng sẽ âm thầm đổi nghĩa của "20 nến gần nhất".
- **Nhãn của nến.** Với tần suất trong ngày, pandas gắn nhãn nến theo thời điểm **bắt đầu** (09:00 bao 09:00:00 ≤ t < 09:01:00). Một số nhà cung cấp gắn nhãn theo thời điểm kết thúc. Ghép nến từ hai nguồn mà một nguồn dùng nhãn kết thúc là bạn đã có look-ahead một nến.

---

## 4. Cửa sổ trượt và groupby theo mã

Hai loại cửa sổ trượt:

- **Theo số dòng** `rolling(20)`: 20 dòng gần nhất. Với dữ liệu tick, 20 giao dịch có thể là 50 ms khi thị trường sôi động hoặc 10 phút khi trầm lắng.
- **Theo thời gian** `rolling("60s")`: mọi thứ trong 60 giây gần nhất. Thường là điều bạn thực sự muốn với tick không đều.

Khi một bảng chứa nhiều mã, mọi phép tính theo mã phải nằm trong chính mã đó. `groupby("symbol")` + `transform` (cùng độ dài với đầu vào) hoặc `pct_change` trong từng nhóm làm được việc này.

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

Kiểm tra bằng tay dòng BTC lúc 09:01:30: cửa sổ 60 giây bao 09:00:30–09:01:30, nên chỉ chứa giao dịch 101.0 → trung bình 101.0 (cửa sổ 2 giao dịch BTC gần nhất sẽ cho 101.5). Lợi nhuận −0.009804 = 101/102 − 1 so BTC với BTC; `df["price"].pct_change()` không có groupby sẽ so mỗi dòng với dòng ngay trước, bất kể mã nào.

> **Tự thử:** Dùng `df["price"].pct_change()` không có groupby: dòng ETH lúc 09:00:10 nhận "lợi nhuận" −50% (BTC 100 → ETH 50) — một trong những bug phổ biến nhất khi nghiên cứu dữ liệu tick.

---

## 5. Ghép quote với trade bằng merge_asof

Trade và quote đến vào những thời điểm khác nhau. Để hỏi "giá bid/ask tốt nhất lúc giao dịch này xảy ra là bao nhiêu?", với mỗi trade bạn cần **quote cuối cùng tại hoặc trước thời điểm giao dịch**. Đó là **as-of join**, `pd.merge_asof`. Cả hai bảng phải được sắp xếp theo khoá.

Tính tay trước: trade lúc 0.200 s thấy quote lúc 0.000 (99/100, mid 99.5); nó khớp ở 100, trên mid, nghĩa là bên mua chấp nhận trả giá cao: dấu +1. Trade lúc 2.500 thấy quote 1.000 (mid 100.5) và khớp ở 101: +1. Trade lúc 6.000 chỉ có quote đã cũ 3 giây, vượt tolerance 2 giây: không xác định.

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

- `direction="backward"` (mặc định) là lựa chọn an toàn duy nhất khi tạo feature. `"forward"` gắn quote **kế tiếp** — trade lúc 0.200 thấy 99.5/100.5, một quote khi đó chưa tồn tại: đúng bug look-ahead ở mục 1. `"nearest"` cũng tệ y như vậy.
- `tolerance` ngăn việc dùng quote đã cũ.
- **Cùng timestamp.** Một quote mang đúng timestamp của trade có thể là *kết quả* của chính trade đó. `allow_exact_matches=False` dùng quote trước đó hẳn (trade lúc 0.400 khi ấy sẽ thấy 99/100). Cách nào đúng tuỳ sàn sắp thứ tự message ra sao — hãy kiểm tra, đừng đoán.
- Dùng `by="symbol"` khi bảng chứa nhiều công cụ giao dịch.

Phân loại giao dịch bằng cách so giá với mid hiện hành là lõi của thuật toán Lee–Ready kinh điển; các sàn crypto thường còn công bố trực tiếp phía chủ động (aggressor side).

> **Góc phỏng vấn:** "Làm sao ghép quote với trade mà không bị look-ahead?" — sắp xếp cả hai, as-of join backward theo thời gian và theo từng mã, thêm tolerance chống dữ liệu cũ, và quyết định rõ ràng thứ tự các sự kiện cùng timestamp.

---

## 6. Bộ nhớ và dtype: từ 750 MB xuống 110 MB

Bộ nhớ của một DataFrame là tổng các cột. Số tốn đúng kích thước dtype; **chuỗi Python** lưu dạng `object` tốn một con trỏ cộng nguyên một object Python cho mỗi giá trị. Đây là bộ sinh tick mô phỏng dùng cho phần còn lại của bài (5 triệu giao dịch, 4 mã, một ngày), rồi đến bộ nhớ trước và sau khi chọn dtype:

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

`symbol` chỉ có 4 giá trị khác nhau, nên `category` lưu mã int8 cộng 4 nhãn; `side` thành `int8` ±1 (tiện cả cho tính toán); `size` chịu được ~7 chữ số của float32. `price` giữ float64 (bài 2: float32 làm mất hàng cent của BTC). Giảm 7 lần chỉ với ba dòng: với 50 triệu dòng là 7,5 GB so với 1,1 GB.

**Phiên bản (tính đến cuối 2026):** pandas 3.0 (tháng 1/2026) dùng dtype `str` riêng cho chuỗi (dựa trên PyArrow nếu đã cài) và bật Copy-on-Write vĩnh viễn; các lần chạy ở đây dùng pandas 2.3. Code kiểm tra `dtype == object` để tìm cột chuỗi sẽ hỏng trên 3.0 — hãy dùng `pd.api.types.is_string_dtype`.

---

## 7. Polars: engine DataFrame sinh ra để nhanh

**Polars** là thư viện DataFrame viết bằng Rust. So với pandas, nó lưu cột theo định dạng **Apache Arrow**, mặc định dùng mọi core, không có row index (thời gian chỉ là một cột), và xoay quanh **expression** (`pl.col("price").max()`) chạy eager hoặc **lazy** qua một bộ tối ưu truy vấn, kèm engine streaming cho dữ liệu lớn hơn RAM.

Đây là nến OHLCV 1 phút cho 5 triệu giao dịch và 4 mã, theo ba cách:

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

Bài học thật lòng: với một phép gộp đơn lẻ, **cách bạn viết pandas quan trọng hơn chọn thư viện nào**. `groupby().resample()` chậm hơn ~15 lần so với một `groupby` duy nhất dùng `pd.Grouper`, và cách sau nhanh ngang Polars ở đây. Polars vượt lên với pipeline dài mà bộ tối ưu gộp được các bước, với file mà nó đọc có chọn lọc (mục 8 và 10), và khi dùng hết các core. `group_by_dynamic` là cách chia bucket thời gian của Polars (`every="1m"` theo từng `symbol`); cột thời gian phải được sắp xếp.

---

## 8. Lazy API của Polars và join_asof

Ở chế độ **lazy**, bạn dựng một query plan; chưa có gì chạy cho tới `.collect()`. Bộ tối ưu khi đó viết lại plan: đẩy bộ lọc xuống bước đọc (**predicate pushdown**), chỉ đọc các cột cần (**projection pushdown**) và bỏ những phần việc không ai dùng kết quả. Bạn có thể in plan đã tối ưu bằng `.explain()` — mục 10 cho thấy một plan chỉ đọc 2 trên 5 cột của file Parquet.

`join_asof` là phiên bản Polars của `merge_asof`, với `by="symbol"` để trade BTC không bao giờ khớp quote ETH:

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

Trade ETH lúc 09:00:00.500 nhận đúng quote ETH lúc 0.300, dù có một quote BTC đến muộn hơn, lúc 0.400.

---

## 9. Apache Arrow: một định dạng bộ nhớ dạng cột cho mọi công cụ

**Apache Arrow** là một chuẩn quy định dữ liệu dạng cột được sắp xếp **trong bộ nhớ** ra sao. Mỗi cột là một hoặc vài buffer liền mạch:

```text
column "size" (float64, 4 rows, 1 null)
  validity bitmap : 1 0 1 1        <- 1 bit per row: is the value present?
  data buffer     : 0.1 | ?? | 0.2 | 0.3   <- 8 bytes per row, contiguous

column "symbol" (dictionary-encoded)
  indices : 0 0 1 0                <- small ints per row
  dictionary : ["BTC", "ETH"]      <- each distinct string once
```

Vì bố cục là một chuẩn chung, hai thư viện cùng "nói" Arrow có thể trao nhau một cột bằng cách **đưa con trỏ** thay vì chuyển đổi và sao chép: **zero-copy**. Polars, DuckDB, pandas (với dtype dựa trên Arrow) và Spark đều nói Arrow.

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

- `price` không có null nên không cần validity bitmap; `size` thì có.
- NumPy và Polars trỏ vào **cùng** một địa chỉ buffer: không sao chép. pandas cũng vậy với cột dựa trên Arrow (`to_pandas(types_mapper=pd.ArrowDtype)`).
- DuckDB truy vấn bảng Arrow trong bộ nhớ ngay bằng tên biến Python `ticks`, không cần import.

Zero-copy âm thầm biến thành copy khi phải thay đổi byte: null sang NumPy (phải ghi NaN), chuỗi thành object Python, nhiều chunk phải nối lại, đổi dtype. `zero_copy_only=True` khiến trường hợp đó báo lỗi rõ ràng.

---

## 10. Parquet: file dạng cột cho dữ liệu tick

Arrow là định dạng trong bộ nhớ; **Parquet** là định dạng **trên đĩa** đi kèm. Một file Parquet được chia thành các **row group** (ví dụ 500.000 dòng); trong mỗi row group, từng cột được lưu riêng, mã hoá (dictionary, run-length) và nén (Snappy, Zstd). Phần footer giữ **thống kê** cho từng cột của từng row group — min, max, số null — để trình đọc bỏ qua những row group không thể khớp bộ lọc.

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

- **Kích thước**: 437 MB CSV → 113 MB Parquet (số thực ngẫu nhiên nén kém; tick thật với giá lặp lại nén tốt hơn).
- **Tốc độ**: parse văn bản CSV chiếm phần lớn thời gian; Parquet chứa sẵn cột nhị phân có kiểu.
- **Đọc ít hơn**: plan chỉ đọc 2 trên 5 cột và đẩy bộ lọc xuống bước đọc. Vì file được sắp theo `ts`, mỗi row group bao một khoảng thời gian hẹp, nên bộ lọc thời gian bỏ qua được phần lớn row group.

### Chia partition data lake theo ngày và mã

Với dữ liệu nhiều tháng, hãy ghi thành nhiều file theo bố cục **kiểu Hive**, ví dụ bằng `pyarrow.dataset.write_dataset(..., partitioning=["date", "symbol"], partitioning_flavor="hive")`:

```text
lake/date=2026-03-02/symbol=BTC-USDT/part-0.parquet
lake/date=2026-03-02/symbol=ETH-USDT/part-0.parquet
lake/date=2026-03-03/symbol=BTC-USDT/part-0.parquet
...
```

Engine biến tên thư mục thành cột và **bỏ qua cả thư mục** mà bộ lọc loại trừ (**partition pruning**): `read_parquet('lake/*/*/*.parquet', hive_partitioning = true)` của DuckDB với `WHERE symbol = 'ETH-USDT' AND date >= '2026-03-03'` chỉ mở các file khớp. Cùng bố cục đó dùng được trên S3 với Athena, DuckDB hoặc Polars (bài 33). Hãy partition theo thứ bạn lọc nhiều nhất (thường là ngày, rồi tới mã), và tránh hàng nghìn file tí hon: nhắm tới vài chục đến vài trăm MB mỗi file.

---

## 11. Xử lý hàng triệu (và hàng tỷ) tick

Khi dữ liệu không còn vừa RAM, hãy xử lý theo **batch** (ví dụ `pyarrow.parquet.ParquetFile.iter_batches`, giữ các tổng chạy) hoặc để engine stream giúp bạn:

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

Checklist khi nghiên cứu ở quy mô tick: đổi CSV sang Parquet một lần; chỉ đọc cột cần; chọn dtype; sắp theo thời gian một lần rồi as-of join theo từng mã; dùng Polars lazy hoặc DuckDB cho pipeline nhiều bước; đối chiếu mọi phiên bản "đã tối ưu" với một bản tham chiếu chậm, đơn giản trên mẫu nhỏ.

Công cụ nào khi nào? **pandas**: mặc định của hệ sinh thái với API chuỗi thời gian phong phú nhất, ổn tới vài GB. **Polars**: dữ liệu lớn, pipeline dài, mọi core. **DuckDB**: SQL trên Parquet/Arrow không cần cài đặt gì, tuyệt vời cho câu hỏi đột xuất. Chúng dùng chung Arrow nên kết hợp rất rẻ.

> **Góc phỏng vấn:** "2 TB trade trên S3, cần VWAP theo ngày cho từng mã?" — Parquet partition theo ngày/mã, một engine dạng cột (DuckDB, Polars, Athena/Spark) chỉ đọc `price` và `size`, gộp song song theo partition; đừng bao giờ dồn vào một DataFrame pandas khổng lồ.

---

## 12. Bài tập thực hành

### Bài 1 — Một cây nến bằng tay

Giao dịch trong một phút: 10:00:05 100 × 2, 10:00:20 102 × 1, 10:00:40 99 × 3, 10:00:55 101 × 2. Tính O, H, L, C, V và VWAP.

**Đáp án:** O = 100, H = 102, L = 99, C = 101, V = 8. VWAP = (200 + 102 + 297 + 202) / 8 = 801 / 8 = 100.125. Cùng các giao dịch đó qua `resample("1min")` in ra `100.0 102.0 99.0 101.0 8 100.125`.

### Bài 2 — As-of bằng tay

Quote: t = 0 s bid 10.0 / ask 10.2; t = 3 s bid 10.1 / ask 10.3. Một trade lúc t = 2 s giá 10.2. As-of join backward cho mid và dấu bao nhiêu? Join forward cho ra gì, và vì sao sai?

**Đáp án:** Backward dùng quote t = 0: mid 10.1, giá trên mid → +1 (bên mua chủ động). Forward dùng quote t = 3: mid 10.2, dấu 0. Bản forward dùng một quote công bố một giây **sau** giao dịch — thông tin bạn không thể có lúc đó.

### Bài 3 — Tìm bug

```python
df = df.sort_values("ts")                 # BTC and ETH trades interleaved
df["ret"] = df["price"].pct_change()
df["vol_20"] = df["ret"].rolling(20).std()
```

**Đáp án:** `pct_change` chạy xuyên qua các mã, nên "lợi nhuận" của một dòng BTC có thể tính từ giá ETH (3500/67000 − 1 ≈ −95%). Volatility trượt khi đó trộn cả hai. Sửa: `df["ret"] = df.groupby("symbol")["price"].pct_change()`, và tính rolling std trong nhóm luôn: `df.groupby("symbol")["ret"].transform(lambda s: s.rolling(20).std())`.

### Bài 4 — Ước lượng bộ nhớ

Bạn cần giữ 100 triệu giao dịch với các cột `ts` (datetime64), `price` (float64), `size` (float32), `side` (int8), `symbol` (category, dưới 128 mã). Cần khoảng bao nhiêu RAM?

**Đáp án:** 8 + 8 + 4 + 1 + 1 = 22 byte mỗi dòng → khoảng 2,2 GB. Nếu symbol và side là chuỗi `object` (≈150 B mỗi dòng tính chung ở mục 6: 747,5 MB / 5 triệu dòng), cần khoảng 15 GB.

### Bài 5 — Đoán plan

Một file Parquet có các cột `ts, symbol, price, size, side` trong 10 row group sắp theo `ts`. Với `pl.scan_parquet(f).filter(pl.col("ts") < cutoff).select("price")`, những cột và row group nào được bỏ qua, nếu `cutoff` rơi vào row group 2?

**Đáp án:** Projection pushdown chỉ đọc `ts` (bộ lọc cần) và `price`: `symbol`, `size` và `side` không bao giờ được đọc. Predicate pushdown so `cutoff` với min/max của `ts` trong từng row group: row group 3–9 có min ≥ cutoff nên bị bỏ qua hoàn toàn; nhóm 0–2 được đọc và nhóm 2 được lọc từng dòng.

### Bài 6 — Múi giờ

Một giao dịch cổ phiếu Mỹ mang timestamp `2026-03-02 14:30:00` giờ New York. Đó là mấy giờ UTC và giờ Việt Nam? Cùng giờ đó vào 2026-07-01 thì khác gì?

**Đáp án:** Ngày 2/3 New York dùng giờ chuẩn (UTC−5): 19:30 UTC, tức 02:30 ngày 3/3 ở Việt Nam (UTC+7). Ngày 1/7 New York dùng giờ mùa hè (UTC−4): 18:30 UTC. `pd.Timestamp("2026-03-02 14:30", tz="America/New_York").tz_convert("UTC")` in ra `2026-03-02 19:30:00+00:00`. Đừng bao giờ hard-code một độ lệch cố định.

### Bài 7 — Thiết kế kho dữ liệu

Hai năm trade của 300 cặp crypto; phần lớn truy vấn là "mã X giữa ngày A và B". Đề xuất định dạng và bố cục.

**Đáp án:** Parquet (Zstd) trên S3, partition kiểu Hive theo `date` (và `symbol`), file sắp theo `ts` để thống kê min/max của row group loại bớt khoảng thời gian; truy vấn bằng DuckDB, Polars lazy hoặc Athena. Giữ feed gốc làm kho lưu trữ bất biến để dựng lại khi cần.

---

## 13. Tóm tắt

- Timestamp: **UTC, có múi giờ, đủ độ phân giải**; giờ địa phương chỉ để hiển thị.
- `resample` → nến **OHLCV + VWAP**; xử lý **nến rỗng** và biết nhãn đánh dấu đầu hay cuối nến.
- Cửa sổ trượt **theo thời gian** cho tick không đều; mọi phép tính theo mã nằm trong `groupby("symbol")`.
- **`merge_asof` / `join_asof` backward** (với `by` và tolerance) ghép quote với trade không look-ahead; join forward hoặc nearest làm rò rỉ tương lai.
- **Dtype**: category, int8, float32 (không bao giờ cho giá) giảm 747,5 MB xuống 110 MB.
- **Polars** (Rust, Arrow, mọi core, bộ tối ưu lazy) toả sáng với file và pipeline dài; pandas viết tốt theo kịp nó ở các phép gộp đơn giản.
- **Arrow** = cột dùng chung trong bộ nhớ → **zero-copy** giữa pandas, Polars, DuckDB; **Parquet** = người bạn trên đĩa của nó (row group, thống kê, nén).

### Thuật ngữ chính

| Thuật ngữ | Nghĩa dễ hiểu |
|---|---|
| DatetimeIndex | Index gồm các timestamp của pandas, cho phép cắt và resample theo thời gian |
| Nến OHLCV | Giá mở, cao, thấp, đóng và khối lượng của các giao dịch trong một khoảng |
| VWAP | Giá trung bình gia quyền theo khối lượng |
| As-of join | Ghép mỗi dòng với dòng cuối cùng của bảng kia tại hoặc trước thời điểm của nó |
| Lazy evaluation | Dựng query plan, chỉ chạy (đã tối ưu) khi gọi `collect()` |
| Predicate pushdown | Áp bộ lọc ngay lúc đọc để nạp ít dữ liệu hơn |
| Apache Arrow | Chuẩn định dạng dữ liệu dạng cột trong bộ nhớ |
| Zero-copy | Chia sẻ buffer bằng con trỏ thay vì chuyển đổi và sao chép |
| Parquet | Định dạng file dạng cột có nén, row group và thống kê |

### Đọc thêm

- Wes McKinney, *Python for Data Analysis* (ấn bản 3) — chương chuỗi thời gian.
- Polars user guide — các mục "Lazy API" và "Time series".
- Đặc tả định dạng cột của Apache Arrow (các trang tổng quan) và tài liệu Parquet về row group và thống kê.

**Tiếp theo:** bài 4, *Numba, Cython và profiling* — làm gì khi logic phụ thuộc đường đi và không vector hoá được, và cách tìm ra thời gian thực sự bị tiêu tốn ở đâu.
