# Backtest phân tán: Ray, Dask, AWS Batch và Step Functions

## 1. Vì sao phải mở rộng backtest ra nhiều máy

Một researcher muốn test chiến lược trên 500 symbol, 5.000 tổ hợp tham số và 10 năm bar phút. Một lần backtest mất 30 giây trên một core CPU. Hãy làm phép tính trước mọi thứ khác:

```text
500 symbols × 5,000 parameter sets = 2,500,000 backtests
2,500,000 × 30 s = 75,000,000 core-seconds ≈ 20,800 core-hours
on one 8-core laptop: 2,600 hours ≈ 108 days
on 1,000 cores:       ~21 hours
```

Những workload như vậy có mặt khắp nơi trong nghiên cứu quant:

- **Quét tham số** (parameter sweep) và tối ưu lại theo **walk-forward** (bài 35).
- **Nhiều instrument**: cùng một chiến lược trên mọi cổ phiếu, coin hay hợp đồng futures.
- **Monte Carlo**: hàng nghìn đường giá giả lập, PnL bootstrap, kịch bản stress (bài 20).
- **Huấn luyện mô hình**: một mô hình ML cho mỗi tài sản hoặc mỗi cửa sổ thời gian.

Là quant developer có kinh nghiệm AWS, đây là chỗ bạn tạo giá trị nhanh: biến một notebook chạy cả tuần thành một job chạy qua đêm với chi phí đoán trước được, và cho cùng một đáp án mỗi lần chạy. Bài 35 để lại một lời cảnh báo cần nhớ: chạy 2,5 triệu backtest cũng có nghĩa là 2,5 triệu **lần thử**. Quy mô làm overfitting rẻ đi — hãy đếm và lưu mọi lần chạy.

---

## 2. Công việc song song "dễ như chơi"

Phần lớn workload backtest là **embarrassingly parallel** (song song hoàn toàn): các job không cần nói chuyện với nhau. Backtest (symbol 17, fast 10, slow 60) chẳng quan tâm tới (symbol 18, fast 15, slow 80). Hình dạng luôn giống nhau — **map rồi reduce**:

```text
           +--> job 1 (sym 0, params A) --> result row --+
 inputs ---+--> job 2 (sym 0, params B) --> result row --+--> aggregate: rank, plot, store
 (grid)    +--> ...                                      |
           +--> job N (sym 499, params Z) --> result row-+
```

Những gì **không** song song hoàn toàn:

- Backtest **danh mục** trong đó vốn, giới hạn rủi ro và việc bù trừ nối mọi symbol với nhau tại mỗi thời điểm. Bạn vẫn song song được theo bộ tham số hay theo đường Monte Carlo, nhưng không theo symbol bên trong một lần chạy.
- Một backtest **phụ thuộc đường đi** duy nhất trên một chuỗi tick dài. Chỉ chia theo thời gian được nếu trạng thái mang qua được điểm cắt (vị thế, lệnh đang mở, giai đoạn khởi động của chỉ báo).

Hai quy tắc quyết định việc phân tán có đáng không:

- **Mỗi job phải đủ lớn.** Khởi động container hay gửi dữ liệu tốn vài giây. Job 50 ms nên gom cùng hàng nghìn job khác; job 5 phút có thể chạy riêng.
- **Định luật Amdahl**: nếu một phần `s` của công việc là tuần tự (nạp dữ liệu, tổng hợp), tốc độ tăng tối đa với `n` worker là `1 / (s + (1 − s)/n)`. Với `s = 5%` và 8 worker: `1 / (0.05 + 0.95/8) = 1 / 0.169 ≈ 5.9×`. Với vô hạn worker, tối đa `1/0.05 = 20×`. Hãy thu nhỏ phần tuần tự trước.

---

## 3. Bắt đầu trên một máy

Trước khi nghĩ tới cluster, hãy dùng hết số core bạn đang có. `ProcessPoolExecutor` của Python né được GIL (bài 04) bằng cách chạy các tiến trình riêng. Đây là một lần quét giao cắt trung bình động trên 200 symbol giả lập và 90 cặp tham số — 18.000 job độc lập:

```python
import os, time, itertools
from concurrent.futures import ProcessPoolExecutor
import numpy as np

def backtest(task):
    """One independent job: one symbol, one (fast, slow) pair. Returns a small result row."""
    symbol_id, fast, slow, seed = task
    rng = np.random.default_rng(seed)                       # each job owns its random stream
    r = rng.normal(0, 0.01, 2_520)                          # 10 years of simulated daily returns
    p = np.cumsum(r)
    k = np.ones(fast) / fast
    m = np.ones(slow) / slow
    f = np.convolve(p, k, "valid")[slow - fast:]           # align both averages on the same bars
    s = np.convolve(p, m, "valid")
    pos = np.sign(f - s)[:-1]                               # decided at t, earns t+1
    pnl = pos * r[slow:]
    sharpe = np.sqrt(252) * pnl.mean() / pnl.std()
    return symbol_id, fast, slow, round(float(sharpe), 4)

if __name__ == "__main__":
    seeds = np.random.SeedSequence(42).generate_state(200)  # one reproducible seed per symbol
    tasks = [(sym, fast, slow, int(seeds[sym]))
             for sym in range(200)
             for fast, slow in itertools.product(range(5, 50, 5), range(60, 260, 20))]
    print("jobs:", len(tasks), " cores:", os.cpu_count())

    t0 = time.perf_counter()
    serial = [backtest(t) for t in tasks]
    t_serial = time.perf_counter() - t0

    t0 = time.perf_counter()
    with ProcessPoolExecutor(max_workers=8) as pool:
        parallel = list(pool.map(backtest, tasks, chunksize=200))
    t_par = time.perf_counter() - t0

    print(f"serial {t_serial:.1f} s, 8 processes {t_par:.1f} s, speed-up {t_serial / t_par:.1f}x")
    print("identical results:", serial == parallel)
```

```text
jobs: 18000  cores: 8
serial 2.9 s, 8 processes 0.7 s, speed-up 4.4x
identical results: True
```

Trong một lần chạy trên laptop, 8 tiến trình cho 4,4 lần chứ không phải 8 lần: khởi động tiến trình, pickle task và kết quả, và phần chuẩn bị tuần tự chính là phần tuần tự của Amdahl. `chunksize=200` gửi task theo lô — với `chunksize=1`, chi phí của 18.000 lượt đi về sẽ ăn mất phần lớn lợi ích.

Dòng quan trọng nhất là dòng cuối: bản song song cho ra **đúng y hệt** kết quả của bản tuần tự. Điều đó chỉ đạt được vì mỗi job mang seed riêng và không đụng vào trạng thái dùng chung. Hãy đưa phép kiểm tra này vào bộ test.

> **Try it yourself:** Chạy phần song song với `chunksize=1` rồi `chunksize=2000`. Ghi lại thời gian. Chunk quá nhỏ thì trả chi phí cho từng task; chunk quá lớn thì cuối đợt vài worker ngồi chơi chờ (**straggler** — task về chót).

---

## 4. Tái lập được: seed, phiên bản, cấu hình

Một kết quả phân tán chỉ có ích nếu tháng sau bạn chạy lại và ra đúng con số đó. Phải ghim chặt bốn thứ:

| Thứ gì | Cách làm |
|---|---|
| **Ngẫu nhiên** | Một master seed cho mỗi lần chạy; sinh luồng riêng cho từng job bằng `SeedSequence`, không bao giờ lấy từ thời gian hay thứ tự job |
| **Code** | Tag của container image hoặc hash commit git, ghi kèm kết quả |
| **Dữ liệu** | Đường dẫn dataset bất biến, có phiên bản (hoặc snapshot id của Iceberg, bài 33) — không bao giờ là "latest" |
| **Cấu hình** | Mọi tham số trong một file; hash của nó trở thành **run id** |

```python
import hashlib, json
import numpy as np

config = {"strategy": "sma_cross", "fast": [5, 45, 5], "slow": [60, 240, 20],
          "symbols": 200, "data": "s3://acme-md/bars/1d/v2026-11-30", "seed": 42}
run_id = hashlib.sha256(json.dumps(config, sort_keys=True).encode()).hexdigest()[:12]
print("run_id:", run_id)

# Independent, reproducible streams per job, whatever order the jobs run in
children = np.random.SeedSequence(config["seed"]).spawn(3)
print([np.random.default_rng(c).normal(size=2).round(4).tolist() for c in children])
children_again = np.random.SeedSequence(config["seed"]).spawn(3)
print("same again:", [np.random.default_rng(c).normal(size=2).round(4).tolist() for c in children_again][2])
```

```text
run_id: 702a46bdf75f
[[0.4183, 0.6056], [1.2545, 0.6063], [-1.6494, 1.406]]
same again: [-1.6494, 1.406]
```

`SeedSequence.spawn` cho các luồng con độc lập về mặt thống kê; job 3 nhận đúng luồng đó dù chạy đầu hay chạy cuối, trên một máy hay trên một nghìn máy. Hash cấu hình nghĩa là hai người chạy cùng cấu hình sẽ có cùng run id, còn đổi một tham số thì luôn ra run id mới.

> **Common misconception:** "`np.random.seed(42)` ở đầu script là đủ để tái lập." Với các worker song song, job nào rút số ngẫu nhiên nào phụ thuộc vào cách lập lịch. Hãy cho mỗi job một generator riêng từ seed đã spawn.

---

## 5. Ray: task, object và actor

**Ray** là framework mã nguồn mở biến hàm và class Python thành task và service phân tán. Cùng một code chạy trên laptop (`ray.init()`) hoặc trên cluster ở EC2 hay Kubernetes. (Ray không được cài trong môi trường của khoá học, nên code dưới đây chỉ được trình bày, không chạy.)

```python
import ray

ray.init()                                   # local; on a cluster: ray.init(address="auto")

@ray.remote(num_cpus=1, max_retries=3)
def backtest_chunk(symbols, grid, bars):
    # bars arrives already fetched from the object store
    return [run_one(bars[s], fast, slow) for s in symbols for fast, slow in grid]

bars_ref = ray.put(load_bars())              # store the shared data once
chunks = [range(i, i + 20) for i in range(0, 500, 20)]
futures = [backtest_chunk.remote(c, GRID, bars_ref) for c in chunks]
results = ray.get(futures)                   # blocks until every chunk is done
```

Ba ý chính:

- **Task**: hàm có `@ray.remote`. Gọi `.remote()` trả về ngay một `ObjectRef` (một future); `ray.get` chờ lấy giá trị. Task lỗi có thể tự retry (`max_retries`).
- **Object**: `ray.put` đặt dữ liệu vào object store dùng chung trên mỗi node. Truyền `bars_ref` cho 25 task không sao chép dữ liệu 25 lần; các task trên cùng node đọc nó từ bộ nhớ dùng chung.
- **Actor**: class có `@ray.remote` — worker có trạng thái, sống qua nhiều lần gọi. Hữu ích cho nơi gom kết quả, cache dữ liệu đã nạp, hay một sàn giả lập dùng chung cho nhiều task strategy:

```python
@ray.remote
class ResultSink:
    def __init__(self):
        self.rows = []

    def add(self, rows):
        self.rows.extend(rows)
        return len(self.rows)

sink = ResultSink.remote()
ray.get([sink.add.remote(r) for r in results])
```

Ray hợp với **nhiều task nhỏ đến vừa**, workflow thuần Python và mọi thứ có trạng thái dùng chung hoặc ML (Ray Tune cho tìm kiếm hyper-parameter). Bạn tự vận hành cluster (hoặc dùng dịch vụ managed), nên sẽ có việc DevOps.

---

## 6. Dask: delayed và DataFrame

**Dask** song song hoá các API NumPy và pandas mà bạn đã biết, trên một máy hoặc trên cluster do `dask.distributed` quản lý. (Cũng không được cài ở đây; code chỉ trình bày, không chạy.)

```python
import dask
import dask.dataframe as dd
from dask.distributed import Client

client = Client()                       # local cluster; Client("tcp://scheduler:8786") for a remote one

# 1) dask.delayed: wrap ordinary functions into a lazy task graph
jobs = [dask.delayed(backtest)(t) for t in tasks]
results = dask.compute(*jobs)           # runs the graph in parallel

# 2) dask.dataframe: pandas-like operations over many Parquet files
bars = dd.read_parquet("s3://acme-md/bars/1d/",
                       columns=["symbol", "date", "ret"],
                       filters=[("date", ">=", "2020-01-01")])
vol = bars.groupby("symbol")["ret"].std().compute()
```

- **`dask.delayed`** dựng đồ thị task một cách lười (lazy); `compute` mới thực thi. Hợp với các lần quét viết dưới dạng hàm bình thường.
- **`dask.dataframe`** chia bảng lớn thành nhiều **partition** pandas (thường mỗi file Parquet một partition) và chạy pandas trên từng cái. Hợp cho feature engineering trên dữ liệu lớn hơn bộ nhớ — kém phù hợp với backtest event-driven xử lý từng dòng.

Ray và Dask trong một câu: Dask giống "pandas/NumPy nhưng to hơn"; Ray giống "hàm và class Python nhưng phân tán". Cả hai đều dùng được; các team thường chọn theo hình dạng code của mình.

---

## 7. AWS Batch: queue, compute environment, array job

**AWS Batch** chạy các job batch đóng gói container trên EC2 (On-Demand hoặc Spot) hoặc Fargate mà bạn không phải tự quản lý bộ lập lịch cluster. Với backtest, nó thường là lựa chọn production đơn giản nhất: một container, một job queue và một array job.

```text
 aws batch submit-job (array size 10)
            |
            v
 +----------------------+      priority order      +---------------------------+
 | Job queue            | -----------------------> | Compute environment       |
 | "spot-backtests"     |                          | managed, EC2 Spot,        |
 +----------------------+                          | 0..1,024 vCPUs, c7i/c6i...|
            |                                      +-------------+-------------+
            | uses                                               |
            v                                                    v
 +----------------------+                          containers run the image:
 | Job definition       |                          child 0, child 1, ... child 9
 | image, vCPU, memory, |                          each reads AWS_BATCH_JOB_ARRAY_INDEX
 | role, retry strategy |
 +----------------------+
```

- **Compute environment**: kho năng lực tính toán — loại instance, Spot hay On-Demand, số vCPU tối thiểu/tối đa. Môi trường managed tự co về 0 khi rảnh, nên giữa các lần chạy bạn không trả gì.
- **Job queue**: nơi job chờ, có độ ưu tiên, gắn với một hay nhiều compute environment (ví dụ Spot trước, On-Demand làm dự phòng).
- **Job definition**: bản mẫu — image, vCPU và bộ nhớ, IAM job role (để truy cập S3), biến môi trường, chiến lược retry.
- **Array job**: một lần submit tạo ra N job con (từ 2 tới 10.000, tính đến 2026). Mỗi job con nhận biến môi trường `AWS_BATCH_JOB_ARRAY_INDEX` = 0, 1, …, N−1 và dùng nó để chọn phần việc của mình.

Worker đọc index của nó, tính phần việc, và ghi kết quả vào một đường dẫn **tất định**:

```python
"""Batch worker: one array child = one chunk of symbols. Safe to retry."""
import itertools, os
import numpy as np, pyarrow as pa, pyarrow.parquet as pq
from sweep import backtest

RUN_ID = os.environ.get("RUN_ID", "702a46bdf75f")
OUT = os.environ.get("OUTPUT_PREFIX", "results")            # s3://bucket/backtests in production
CHUNK = 20                                                  # symbols per array child

index = int(os.environ["AWS_BATCH_JOB_ARRAY_INDEX"])        # set by AWS Batch: 0, 1, 2, ...
symbols = range(index * CHUNK, (index + 1) * CHUNK)
seeds = np.random.SeedSequence(42).generate_state(200)

rows = [backtest((s, f, sl, int(seeds[s])))
        for s in symbols
        for f, sl in itertools.product(range(5, 50, 5), range(60, 260, 20))]
table = pa.table({k: [r[i] for r in rows] for i, k in enumerate(["symbol", "fast", "slow", "sharpe"])})

path = f"{OUT}/run_id={RUN_ID}/part-{index:05d}.parquet"   # deterministic name: a retry overwrites
os.makedirs(os.path.dirname(path), exist_ok=True)
pq.write_table(table, path)
print(f"child {index}: {table.num_rows} rows -> {path}")
```

Giả lập mười job con ở máy local bằng cách tự đặt biến (`AWS_BATCH_JOB_ARRAY_INDEX=0 … 9`), dòng in ra của job đầu và job cuối là:

```text
child 0: 1800 rows -> results/run_id=702a46bdf75f/part-00000.parquet
child 9: 1800 rows -> results/run_id=702a46bdf75f/part-00009.parquet
```

Job definition và lệnh submit (các giá trị chỉ là ví dụ):

```json
{
  "jobDefinitionName": "backtest-worker",
  "type": "container",
  "containerProperties": {
    "image": "123456789012.dkr.ecr.ap-southeast-1.amazonaws.com/backtest:git-3f9c2e1",
    "command": ["python", "worker.py"],
    "resourceRequirements": [
      {"type": "VCPU", "value": "4"},
      {"type": "MEMORY", "value": "8192"}
    ],
    "jobRoleArn": "arn:aws:iam::123456789012:role/backtest-s3-readwrite",
    "environment": [{"name": "OUTPUT_PREFIX", "value": "s3://acme-research/backtests"}]
  },
  "retryStrategy": {
    "attempts": 3,
    "evaluateOnExit": [
      {"onStatusReason": "Host EC2*", "action": "RETRY"},
      {"onReason": "*", "action": "EXIT"}
    ]
  }
}
```

```bash
aws batch submit-job \
  --job-name sweep-702a46bdf75f \
  --job-queue spot-backtests \
  --job-definition backtest-worker \
  --array-properties size=10 \
  --container-overrides '{"environment":[{"name":"RUN_ID","value":"702a46bdf75f"}]}'
```

Tag của image là một commit git, nên phiên bản code đã được ghim. Chiến lược retry chỉ thử lại khi **host** biến mất (Spot bị thu hồi) và dừng ngay khi gặp bug thật — retry một exception Python ba lần chỉ làm hoá đơn gấp ba.

---

## 8. Spot và khả năng chịu lỗi

Instance **EC2 Spot** dùng năng lực dư thừa của AWS với giá giảm mạnh, nhưng AWS có thể thu hồi chúng với **cảnh báo trước hai phút**. Backtest gần như hoàn hảo cho Spot — nếu job được thiết kế đúng:

- **Output idempotent**: job con ghi vào đường dẫn xác định bởi `(run_id, index)`. Job con được retry thì ghi đè file của chính nó; không bao giờ ghi nối hay tạo bản trùng. Bước tổng hợp đọc các file đang có.
- **Job ngắn hoặc có checkpoint**: job con 10 phút bị chết thì mất 10 phút. Job con 6 giờ nên checkpoint (ví dụ sau mỗi symbol) và bỏ qua phần đã xong khi khởi động lại.
- **Đa dạng loại instance**: cho phép nhiều họ và cỡ (c6i, c7i, m6i, …) để Batch tìm được năng lực. Dùng chiến lược phân bổ Spot có tính tới năng lực (`SPOT_CAPACITY_OPTIMIZED`, hoặc tuỳ chọn price-capacity mới hơn — hãy kiểm tra tài liệu Batch hiện hành).
- **Dự phòng**: một compute environment On-Demand thứ hai trên cùng queue, cho những lúc có hạn chót.
- **Chỉ retry khi hạ tầng lỗi** (mục 7), có giới hạn số lần.

Ý tưởng tương tự áp dụng cho Ray và Dask: cả hai đều retry task bị mất, nhưng chỉ an toàn nếu task là hàm thuần của đầu vào. Task ghi nối vào file dùng chung, hay dựa vào một bộ đếm trong bộ nhớ, thì không retry an toàn được.

---

## 9. Điều phối bằng Step Functions

Một lần chạy nghiên cứu thật có nhiều bước: kiểm tra cấu hình, chuẩn bị danh sách đầu vào, chạy array job, tổng hợp, thông báo. **AWS Step Functions** biểu diễn điều đó thành một state machine, có retry, timeout và lịch sử trực quan cho từng lần chạy:

```text
 [Validate config] -> [Prepare inputs] -> [Run Batch array job (.sync)] -> [Aggregate] -> [Notify]
                                                 |  fails
                                                 v
                                            [Alert + stop]
```

Bước Batch chờ cả array chạy xong nhờ tích hợp `.sync`:

```json
"RunSweep": {
  "Type": "Task",
  "Resource": "arn:aws:states:::batch:submitJob.sync",
  "Parameters": {
    "JobName.$": "States.Format('sweep-{}', $.run_id)",
    "JobQueue": "spot-backtests",
    "JobDefinition": "backtest-worker",
    "ArrayProperties": {"Size.$": "$.n_chunks"},
    "ContainerOverrides": {
      "Environment": [{"Name": "RUN_ID", "Value.$": "$.run_id"}]
    }
  },
  "Next": "Aggregate"
}
```

Với rất nhiều task **ngắn** còn có state **Distributed Map**: nó đọc một danh sách phần tử (ví dụ các object dưới một prefix S3) và khởi chạy một workflow con cho mỗi phần tử hoặc mỗi lô phần tử — mặc định tối đa 10.000 chạy song song. Mỗi workflow con có thể gọi Lambda (giới hạn 30 phút), ECS hoặc Batch. Quy tắc kinh nghiệm: Lambda cho job vài giây tới vài phút, Batch cho job dài hơn hoặc nặng hơn.

Airflow, Prefect hay Dagster làm được cùng việc nếu team bạn đã dùng sẵn; điều quan trọng là nguyên tắc — một pipeline được ghi lại và retry được, thay vì một script chạy trên laptop của ai đó.

---

## 10. Đặt compute cạnh dữ liệu S3

Tính toán phân tán thường bị giới hạn bởi **việc di chuyển dữ liệu**, không phải CPU. Các quy tắc giúp lần quét nhanh và rẻ:

- **Cùng region**: chạy compute ở region của bucket. Truyền dữ liệu S3 sang EC2 cùng region thì miễn phí; khác region và ra internet thì không. Dùng **S3 gateway endpoint** để lưu lượng không đi qua NAT gateway, vốn tính phí theo từng GB xử lý.
- **Chỉ đọc thứ cần**: Parquet phân vùng theo ngày và symbol (bài 33) cho phép job con đọc 20 symbol của nó chứ không phải cả lake. Projection cột đọc 3 cột chứ không phải 30.
- **Nạp dữ liệu một lần cho mỗi worker, không phải cho mỗi task**: với Ray, `ray.put` một lần; với Batch, giao cho mỗi job con một nhóm symbol rồi lặp qua tham số trong bộ nhớ — 90 cặp tham số dùng chung một lần nạp dữ liệu.
- **Để ý tốc độ request**: S3 hỗ trợ ít nhất 3.500 lượt ghi và 5.500 lượt đọc mỗi giây **trên mỗi prefix**. Mười nghìn job con cùng ghi file nhỏ vào một prefix có thể bị throttle (`503 Slow Down`); hãy ghi mỗi job con một file, rải trên nhiều prefix, có retry và back-off.
- **Kết quả thì nhỏ**: ghi vài trăm dòng chỉ số cho mỗi job con, không ghi đường equity đầy đủ cho mọi lần thử — chỉ lưu đường equity cho các ứng viên cuối.

---

## 11. Kiểm soát chi phí

Ước lượng trước khi bấm chạy. Dùng lần quét ở mục 1 và giá **giả định** (hãy kiểm tra giá hiện hành cho region và loại instance của bạn):

| Hạng mục | Giả định | Chi phí |
|---|---|---|
| Tính toán | 20.800 vCPU-giờ × $0.02 mỗi vCPU-giờ trên Spot | ≈ $416 |
| Cùng lượng đó On-Demand | 20.800 × $0.05 | ≈ $1,040 |
| Đọc S3 | 2.500 job con × 200 request GET với giá $0.0004 mỗi 1.000 | ≈ $0.20 |
| Lưu kết quả | vài GB Parquet | vài xu mỗi tháng |

Tính toán chiếm gần hết; lưu trữ và request không đáng kể. Các đòn bẩy, theo thứ tự tác động:

1. **Làm code nhanh hơn trước đã.** Vector hoá hay dùng Numba (bài 02 và 04) có thể kéo 20.800 giờ xuống 2.000. Không mức giảm giá cluster nào bì được với một backtest nhanh gấp 10 lần.
2. **Tỉa lưới tham số.** Lưới thô trước, rồi tinh chỉnh quanh các cao nguyên (bài 35). Ít lần thử hơn thì rẻ hơn *và* ít overfit hơn.
3. **Spot** với nhiều loại instance và môi trường managed tự co về 0.
4. **Chọn đúng kích cỡ**: đo CPU và bộ nhớ mỗi job; đừng xin 16 GB cho job chỉ dùng 2 GB.
5. **Rào chắn**: giới hạn vCPU tối đa trên compute environment, cảnh báo AWS Budgets, tag phân bổ chi phí (`project`, `run_id`, `owner`) trên mọi job, và quy tắc lần quét vượt ngưỡng phải có người thứ hai duyệt.

---

## 12. Tổng hợp kết quả — và đếm số lần thử

Mỗi job con đã ghi một file Parquet nhỏ dưới `run_id=…/`. DuckDB (bài 33) biến thư mục đó thành một bảng:

```python
import duckdb
con = duckdb.connect()
print(con.sql("""
    SELECT count(*) AS trials,
           count(DISTINCT symbol) AS symbols,
           round(median(sharpe), 3) AS median_sharpe,
           round(max(sharpe), 3) AS best_sharpe
    FROM read_parquet('results/run_id=*/*.parquet', hive_partitioning = true)
    WHERE run_id = '702a46bdf75f'
""").df().to_string(index=False))
```

```text
 trials  symbols  median_sharpe  best_sharpe
  18000      200         -0.004        1.173
```

Dữ liệu là nhiễu thuần, nên Sharpe trung vị xấp xỉ 0 — vậy mà cái tốt nhất trong 18.000 lần thử cho 1,17 trên **mười** năm. Đây là bài 35 ở quy mô lớn: cluster khiến việc chế tạo ra một người thắng trông ấn tượng trở nên dễ dàng. Thực hành tốt cho một nền tảng nghiên cứu phân tán:

- Lưu **mọi** lần thử, không chỉ người thắng, kèm run id, phiên bản code và phiên bản dữ liệu.
- Báo cáo `trials` bên cạnh mọi con số nổi bật, và so người thắng với toàn bộ phân phối.
- Đưa số lần thử vào deflated Sharpe ratio (bài 31) trước khi ai đó kịp phấn khích.

> **Góc phỏng vấn:** "Thiết kế hệ thống chạy 1 triệu backtest qua đêm trên AWS." Hãy nói về: độ lớn của job (gom symbol, lặp tham số trong bộ nhớ), đóng gói (container ghim commit), lập lịch (array job Batch trên Spot, hoặc Ray trên EC2/EKS), vị trí dữ liệu (Parquet phân vùng cùng region, gateway endpoint), chịu lỗi (output tất định idempotent, chỉ retry khi host lỗi), tái lập (seed, hash cấu hình, phiên bản dữ liệu), ước lượng chi phí và rào chắn, tổng hợp bằng DuckDB/Athena, và ghi lại số lần thử.

---

## 13. Bài tập thực hành

### Bài 1 — Ước lượng khối lượng việc bằng tay

300 symbol × 2.000 bộ tham số, mỗi backtest 12 giây trên một core. Bao nhiêu core-giờ? Mất bao lâu trên 400 core nếu mở rộng hoàn hảo?

**Đáp án:** 300 × 2.000 = 600.000 backtest × 12 s = 7.200.000 core-giây = **2.000 core-giờ**. Trên 400 core: 2.000 / 400 = **5 giờ** (thực tế lâu hơn do khởi động, straggler và các phần tuần tự).

### Bài 2 — Định luật Amdahl

Nạp dữ liệu và tổng hợp chiếm 10% thời gian chạy đơn core; phần còn lại song song hoá hoàn hảo. Tốc độ tăng với 16 worker là bao nhiêu, và tối đa là bao nhiêu?

**Đáp án:** `1 / (0.10 + 0.90/16) = 1 / (0.10 + 0.05625) = 1 / 0.15625 = 6.4×`. Tối đa `1 / 0.10 = 10×`, dù thêm bao nhiêu worker. Muốn nhanh hơn, hãy thu nhỏ 10% đó: nạp dữ liệu một lần mỗi worker, tổng hợp bằng DuckDB thay vì vòng lặp Python.

### Bài 3 — Tìm code không tái lập được

```python
import random, time
random.seed(int(time.time()))
def mc_job(i):
    return sum(random.gauss(0, 1) for _ in range(1_000))
```

Với Monte Carlo phân tán, có hai vấn đề — đó là gì?

**Đáp án:** (1) Seed lấy từ đồng hồ, nên không lần chạy nào lặp lại được. (2) Mọi job dùng chung một generator toàn cục: trong process pool, mỗi worker có một bản sao mà trạng thái phụ thuộc vào các job nó đã chạy trước đó, nên kết quả phụ thuộc vào cách lập lịch. Hãy dùng master seed trong cấu hình và cho mỗi job `np.random.default_rng(child)` từ `SeedSequence(master).spawn(n)`, như ở mục 4.

### Bài 4 — Sửa bug khi retry

Một job con Batch ghi nối các dòng của nó vào `s3://…/results/all.csv` (tải xuống, nối thêm, tải lên). Khi dùng Spot, file cuối đôi khi có dòng trùng và đôi khi thiếu dòng. Vì sao, và sửa thế nào?

**Đáp án:** Spot bị thu hồi sau khi đã tải lên nhưng trước khi job báo thành công khiến Batch retry, nối thêm chính những dòng đó lần nữa (trùng). Hai job con cùng tải xuống–nối–tải lên một lúc sẽ ghi đè lên nhau (mất dòng). Cách sửa: mỗi job con ghi file tất định của riêng nó, `run_id=…/part-{index:05d}.parquet`; retry chỉ ghi đè file của chính nó; bước tổng hợp đọc cả thư mục.

### Bài 5 — Chọn công cụ

Ghép mỗi workload với Ray, Dask, AWS Batch hoặc Step Functions Distributed Map: (a) 40 GB feature dạng Parquet cần tổng hợp bằng code kiểu pandas; (b) 2.000 job container độc lập 20 phút chạy qua đêm, càng rẻ càng tốt; (c) 50.000 task độc lập 30 giây, mỗi task đọc một object S3; (d) tìm kiếm hyper-parameter cần giữ một trình giả lập có trạng thái dùng chung trong bộ nhớ.

**Đáp án:** (a) **Dask** DataFrame — API pandas trên các partition. (b) **Array job AWS Batch** trên Spot — không phải duy trì cluster. (c) **Step Functions Distributed Map** với Lambda (vừa giới hạn 30 phút, gom lô phần tử để giảm chi phí), hoặc Batch nếu việc nặng dần lên. (d) **Ray** với một actor giữ trình giả lập (Ray Tune cho việc tìm kiếm).

### Bài 6 — Ước lượng chi phí

Một lần quét cần 6.000 vCPU-giờ. Giả định Spot $0.02 và On-Demand $0.05 mỗi vCPU-giờ. Tiết kiệm được bao nhiêu, và bạn chấp nhận rủi ro gì?

**Đáp án:** Spot ≈ 6.000 × 0.02 = **$120**; On-Demand ≈ 6.000 × 0.05 = **$300**; tiết kiệm $180 (60%). Rủi ro: bị ngắt với cảnh báo hai phút, làm chậm hoàn thành và lãng phí phần việc dang dở — chấp nhận được khi job ngắn, idempotent, chỉ retry khi host lỗi, và khi bạn có On-Demand dự phòng cho hạn chót.

### Bài 7 — Câu hỏi phỏng vấn

"Lần quét 1 triệu backtest qua đêm đã xong, cấu hình tốt nhất có Sharpe 2,8. PM muốn giao dịch nó từ thứ Hai. Bạn nói gì?"

**Đáp án (dàn ý):** Trước hết là số lần thử: cái tốt nhất trong một triệu được kỳ vọng sẽ trông tuyệt vời kể cả trên nhiễu (bài 35; lần quét trên nhiễu của ta đạt 1,17 chỉ với 18.000 lần thử trên 10 năm). Trình bày toàn bộ phân phối và deflated Sharpe. Kiểm tra các cấu hình lân cận xem có cao nguyên không, chạy walk-forward và holdout cuối, chạy lại trong engine event-driven với chi phí thực tế (bài 34), xác nhận lần chạy tái lập được (cùng run id, image và phiên bản dữ liệu cho cùng con số), và paper trading trước khi dùng vốn thật. Thứ Hai là quá sớm.

---

## 14. Tóm tắt

- Ước lượng khối lượng trước: symbol × tham số × thời gian mỗi backtest. Phần lớn workload quant là job map-rồi-reduce **song song hoàn toàn**.
- **Định luật Amdahl** giới hạn tốc độ tăng bởi phần tuần tự; gom task nhỏ thành lô (`chunksize`) và nạp dữ liệu một lần mỗi worker.
- **Tái lập**: seed riêng cho từng job từ `SeedSequence`, ghim image/commit, phiên bản dữ liệu bất biến, hash cấu hình làm run id; kiểm tra song song == tuần tự.
- **Ray**: task từ xa, object store dùng chung và actor có trạng thái. **Dask**: đồ thị `delayed` và DataFrame kiểu pandas trên các partition.
- **AWS Batch**: compute environment + job queue + job definition; **array job** với `AWS_BATCH_JOB_ARRAY_INDEX`; Spot với nhiều loại instance và chỉ retry khi host lỗi.
- **Step Functions** điều phối pipeline (`submitJob.sync`, Distributed Map cho rất nhiều task ngắn).
- **Vị trí dữ liệu**: cùng region, gateway endpoint, Parquet phân vùng, mỗi job con một file kết quả tất định.
- **Chi phí**: ước lượng trước; code nhanh hơn và lưới nhỏ hơn thắng mọi mức giảm giá; budget và tag làm rào chắn.
- Lưu và **đếm mọi lần thử** — quy mô khiến overfitting trở nên rẻ.

### Thuật ngữ chính

| Thuật ngữ | Nghĩa đơn giản |
|---|---|
| Embarrassingly parallel | Các job không cần giao tiếp với nhau |
| Amdahl's law | Giới hạn tốc độ tăng do phần việc vẫn phải chạy tuần tự |
| Straggler | Task chậm về chót khiến cả lần chạy phải chờ |
| Ray task / actor | Lời gọi hàm phân tán / đối tượng có trạng thái phân tán |
| Dask delayed | Lớp bọc lười biến lời gọi hàm thành đồ thị task |
| Compute environment | Kho năng lực EC2 hoặc Fargate mà AWS Batch chạy job trên đó |
| Job queue | Nơi job Batch chờ, có độ ưu tiên, trước khi được xếp chỗ chạy |
| Array job | Một lần submit Batch tạo ra N job con có đánh số |
| Spot instance | Năng lực EC2 dư thừa giá rẻ, có thể bị thu hồi với cảnh báo 2 phút |
| Idempotent output | Kết quả như nhau dù job chạy một lần hay bị retry |
| Run id | Định danh duy nhất, tái lập được cho một thí nghiệm đã cấu hình |

### Đọc thêm

- AWS Batch User Guide: "Array jobs" và "Automated job retries".
- Tài liệu Ray: "Ray Core — tasks, actors and objects".
- Tài liệu Dask: "dask.delayed" và "Dask DataFrame".

Bài tiếp theo: **37 — Vận hành hệ thống giao dịch production trên AWS**, nơi chiến lược rời phòng nghiên cứu và gặp sàn thật.
