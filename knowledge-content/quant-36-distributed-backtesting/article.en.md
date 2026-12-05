# Distributed Backtesting: Ray, Dask, AWS Batch and Step Functions

## 1. Why scale backtests out

A researcher wants to test a strategy on 500 symbols, 5,000 parameter combinations, and 10 years of minute bars. One backtest takes 30 seconds on one CPU core. Do the arithmetic before anything else:

```text
500 symbols × 5,000 parameter sets = 2,500,000 backtests
2,500,000 × 30 s = 75,000,000 core-seconds ≈ 20,800 core-hours
on one 8-core laptop: 2,600 hours ≈ 108 days
on 1,000 cores:       ~21 hours
```

Workloads like this are everywhere in quant research:

- **Parameter sweeps** and **walk-forward** re-optimisation (topic 35).
- **Many instruments**: the same strategy on every stock, coin or futures contract.
- **Monte Carlo**: thousands of simulated paths, bootstrapped PnL, stress scenarios (topic 20).
- **Model training**: one ML model per asset or per time window.

As a quant developer with AWS experience, this is where you add value quickly: turn a notebook that runs for a week into a job that runs overnight for a predictable cost, and give the same answer every time. Topic 35 adds one warning to keep in mind: running 2.5 million backtests also means 2.5 million **trials**. Scale makes overfitting cheaper — count and store every run.

---

## 2. Embarrassingly parallel work

Most backtest workloads are **embarrassingly parallel**: the jobs do not need to talk to each other. Backtest (symbol 17, fast 10, slow 60) does not care about (symbol 18, fast 15, slow 80). The shape is always the same — **map, then reduce**:

```text
           +--> job 1 (sym 0, params A) --> result row --+
 inputs ---+--> job 2 (sym 0, params B) --> result row --+--> aggregate: rank, plot, store
 (grid)    +--> ...                                      |
           +--> job N (sym 499, params Z) --> result row-+
```

What is **not** embarrassingly parallel:

- A **portfolio** backtest where capital, risk limits and netting connect all symbols at each timestamp. You can still parallelise across parameter sets or Monte Carlo paths, but not across symbols inside one run.
- A single **path-dependent** backtest of one long tick series. Split it by time only if state can be carried across the cut (positions, open orders, indicator warm-up).

Two rules decide whether distribution pays off:

- **Make each job big enough.** Starting a container or shipping data costs seconds. A job of 50 ms should be batched with thousands of others; a job of 5 minutes can run alone.
- **Amdahl's law**: if a fraction `s` of the work is serial (loading data, aggregating), the best speed-up with `n` workers is `1 / (s + (1 − s)/n)`. With `s = 5%` and 8 workers: `1 / (0.05 + 0.95/8) = 1 / 0.169 ≈ 5.9×`. With infinite workers, at most `1/0.05 = 20×`. Shrink the serial part first.

---

## 3. Start on one machine

Before any cluster, use all the cores you already have. Python's `ProcessPoolExecutor` sidesteps the GIL (topic 04) by running separate processes. Here is a sweep of a moving-average crossover over 200 simulated symbols and 90 parameter pairs — 18,000 independent jobs:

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

On one laptop run, 8 processes gave 4.4×, not 8×: process start-up, pickling tasks and results, and the serial set-up are Amdahl's serial fraction in action. `chunksize=200` sends tasks in batches — with `chunksize=1`, the overhead of 18,000 round trips would eat much of the gain.

The most important line is the last one: the parallel run produced **exactly** the same results as the serial run. That only works because every job carries its own seed and touches no shared state. Make this check part of your test suite.

> **Try it yourself:** Run the parallel part with `chunksize=1` and then `chunksize=2000`. Note the timings. Very small chunks pay overhead per task; very large chunks leave some workers idle at the end (**stragglers**).

---

## 4. Reproducibility: seeds, versions, config

A distributed result is only useful if you can rerun it next month and get the same numbers. Four things must be pinned:

| What | How |
|---|---|
| **Randomness** | One master seed per run; derive per-job streams with `SeedSequence`, never from time or job order |
| **Code** | A container image tag or git commit hash, recorded with the results |
| **Data** | An immutable, versioned dataset path (or an Iceberg snapshot id, topic 33) — never "latest" |
| **Config** | All parameters in one file; its hash becomes the **run id** |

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

`SeedSequence.spawn` gives statistically independent child streams; job 3 gets the same stream whether it runs first or last, on one machine or on a thousand. The config hash means two people running the same config get the same run id, and a changed parameter always gets a new one.

> **Common misconception:** "`np.random.seed(42)` at the top of the script makes the run reproducible." With parallel workers, which job draws which random numbers depends on scheduling. Give each job its own generator from a spawned seed.

---

## 5. Ray: tasks, objects and actors

**Ray** is an open-source framework that turns Python functions and classes into distributed tasks and services. The same code runs on a laptop (`ray.init()`) or on a cluster on EC2 or Kubernetes. (Ray is not installed in this course's environment, so the code below is shown, not run.)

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

The three ideas:

- **Tasks**: `@ray.remote` functions. Calling `.remote()` returns immediately with an `ObjectRef` (a future); `ray.get` waits for the value. Failed tasks can be retried automatically (`max_retries`).
- **Objects**: `ray.put` places data in a shared, per-node object store. Passing `bars_ref` to 25 tasks does not copy the data 25 times; tasks on the same node read it from shared memory.
- **Actors**: `@ray.remote` classes — stateful workers that live across calls. Useful for a result sink, a cache of loaded data, or a simulated exchange shared by many strategy tasks:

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

Ray suits **many small-to-medium tasks**, Python-native workflows and anything with shared state or ML (Ray Tune for hyper-parameter search). You operate the cluster yourself (or use a managed offering), so there is DevOps work.

---

## 6. Dask: delayed and DataFrames

**Dask** parallelises the NumPy and pandas APIs you already know, on one machine or a cluster managed by `dask.distributed`. (Also not installed here; code shown, not run.)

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

- **`dask.delayed`** builds a task graph lazily; `compute` executes it. Good for sweeps written as plain functions.
- **`dask.dataframe`** splits a big table into many pandas **partitions** (often one per Parquet file) and runs pandas on each. Good for feature engineering on data larger than memory — less suited to row-by-row event-driven backtests.

Ray vs Dask in one line: Dask feels like "pandas/NumPy, but bigger"; Ray feels like "Python functions and classes, but distributed". Both work; teams usually pick by the shape of their code.

---

## 7. AWS Batch: queues, compute environments, array jobs

**AWS Batch** runs containerised batch jobs on EC2 (On-Demand or Spot) or Fargate without you managing a cluster scheduler. For backtests it is often the simplest production option: a container, a job queue, and an array job.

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

- **Compute environment**: the pool of capacity — instance types, Spot or On-Demand, min/max vCPUs. A managed environment scales to zero when idle, so you pay nothing between runs.
- **Job queue**: where jobs wait, with a priority, mapped to one or more compute environments (for example Spot first, On-Demand as fallback).
- **Job definition**: the template — image, vCPU and memory, IAM job role (for S3 access), environment variables, retry strategy.
- **Array job**: one submission that creates N child jobs (from 2 to 10,000, as of 2026). Each child gets the environment variable `AWS_BATCH_JOB_ARRAY_INDEX` = 0, 1, …, N−1 and uses it to pick its slice of the work.

The worker reads its index, computes its chunk, and writes results to a **deterministic** path:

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

Simulating the ten children locally by setting the variable by hand (`AWS_BATCH_JOB_ARRAY_INDEX=0 … 9`) prints, for the first and last:

```text
child 0: 1800 rows -> results/run_id=702a46bdf75f/part-00000.parquet
child 9: 1800 rows -> results/run_id=702a46bdf75f/part-00009.parquet
```

The job definition and the submission (values are examples):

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

The image tag is a git commit, so the code version is pinned. The retry strategy retries only when the **host** went away (a Spot reclaim) and fails fast on a real bug — retrying a Python exception three times just triples the bill.

---

## 8. Spot capacity and fault tolerance

**EC2 Spot** instances use spare AWS capacity at a large discount, but AWS can reclaim them with a **two-minute warning**. Backtests are a near-perfect fit — if the jobs are designed for it:

- **Idempotent outputs**: a child writes to a path determined by `(run_id, index)`. A retried child overwrites its own file; it never appends or duplicates. Aggregation reads whatever files exist.
- **Short jobs or checkpoints**: a 10-minute child that dies loses 10 minutes. A 6-hour child should checkpoint (for example after each symbol) and skip finished work on restart.
- **Diversify instance types**: allow several families and sizes (c6i, c7i, m6i, …) so Batch can find capacity. Use a capacity-aware Spot allocation strategy (`SPOT_CAPACITY_OPTIMIZED`, or the newer price-capacity option — check the current Batch documentation).
- **Fallback**: a second compute environment with On-Demand capacity on the same queue, for deadlines.
- **Retries only for infrastructure failures** (section 7), with a cap.

The same ideas apply to Ray and Dask: both retry lost tasks, but only if tasks are pure functions of their inputs. A task that appends to a shared file, or relies on a counter in memory, is not safe to retry.

---

## 9. Orchestrating with Step Functions

A real research run has steps: validate the config, prepare the input list, run the array job, aggregate, notify. **AWS Step Functions** expresses that as a state machine, with retries, timeouts and a visual history of every run:

```text
 [Validate config] -> [Prepare inputs] -> [Run Batch array job (.sync)] -> [Aggregate] -> [Notify]
                                                 |  fails
                                                 v
                                            [Alert + stop]
```

The Batch step waits for the whole array to finish using the `.sync` integration:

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

For many **short** tasks there is also the **Distributed Map** state: it reads a list of items (for example the objects under an S3 prefix) and starts a child workflow per item or per batch of items — by default up to 10,000 running in parallel. Each child can call Lambda (15-minute limit), ECS or Batch. Rule of thumb: Lambda for seconds-to-minutes jobs, Batch for longer or heavier ones.

Airflow, Prefect or Dagster do the same job if your team already runs them; the principle — a recorded, retryable pipeline instead of a script on someone's laptop — is what matters.

---

## 10. Data locality with S3

Distributed compute is often limited by **data movement**, not CPU. Rules that keep a sweep fast and cheap:

- **Same region**: run compute in the bucket's region. Same-region S3-to-EC2 transfer is free; cross-region and internet egress are not. Use an **S3 gateway endpoint** so traffic does not go through a NAT gateway, which charges per GB processed.
- **Read only what you need**: Parquet partitioned by date and symbol (topic 33) lets a child read its 20 symbols, not the whole lake. Column projection reads 3 columns, not 30.
- **Load once per worker, not once per task**: in Ray, `ray.put` once; in Batch, give each child a chunk of symbols and loop over parameters in memory — the 90 parameter pairs share one data load.
- **Mind request rates**: S3 supports at least 3,500 writes and 5,500 reads per second **per prefix**. Ten thousand children all writing tiny files to one prefix can hit throttling (`503 Slow Down`); write one file per child, spread across prefixes, with retries and back-off.
- **Results are small**: write a few hundred rows of metrics per child, not full equity curves for every trial — store curves only for the finalists.

---

## 11. Cost control

Estimate before you launch. Using the sweep from section 1 and **assumed** prices (check current pricing for your region and instance types):

| Item | Assumption | Cost |
|---|---|---|
| Compute | 20,800 vCPU-hours × $0.02 per vCPU-hour on Spot | ≈ $416 |
| Same compute On-Demand | 20,800 × $0.05 | ≈ $1,040 |
| S3 reads | 2,500 children × 200 GET requests at $0.0004 per 1,000 | ≈ $0.20 |
| Results storage | a few GB of Parquet | cents per month |

Compute dominates; storage and requests are noise. Levers, in order of impact:

1. **Make the code faster first.** Vectorising or using Numba (topics 02 and 04) can cut 20,800 hours to 2,000. No cluster discount competes with a 10× faster backtest.
2. **Prune the grid.** Coarse grid first, then refine around plateaus (topic 35). Fewer trials are cheaper *and* less overfit.
3. **Spot** with diversified instance types and a managed environment that scales to zero.
4. **Right-size**: measure CPU and memory per job; do not request 16 GB for a job that uses 2.
5. **Guard-rails**: max vCPUs on the compute environment, AWS Budgets alerts, cost-allocation tags (`project`, `run_id`, `owner`) on every job, and a rule that a sweep over a threshold needs a second pair of eyes.

---

## 12. Aggregating results — and counting trials

Every child wrote a small Parquet file under `run_id=…/`. DuckDB (topic 33) turns the folder into a table:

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

The data was pure noise, so the median Sharpe is about zero — and yet the best of 18,000 trials shows 1.17 over **ten** years. This is topic 35 at scale: a cluster makes it trivial to manufacture an impressive-looking winner. Good practice for a distributed research platform:

- Store **every** trial, not only the winners, with its run id, code version and data version.
- Report `trials` next to any headline number, and compare winners with the whole distribution.
- Feed the trial count into the deflated Sharpe ratio (topic 31) before anyone gets excited.

> **Interview angle:** "Design a system to run 1 million backtests overnight on AWS." Cover: job granularity (chunk symbols, loop parameters in memory), packaging (container with pinned commit), scheduling (Batch array jobs on Spot, or Ray on EC2/EKS), data locality (partitioned Parquet in the same region, gateway endpoint), fault tolerance (idempotent deterministic outputs, retries only on host failure), reproducibility (seeds, config hash, data versions), cost estimate and guard-rails, aggregation with DuckDB/Athena, and recording the number of trials.

---

## 13. Practice exercises

### Exercise 1 — Size the job by hand

300 symbols × 2,000 parameter sets, 12 seconds per backtest on one core. How many core-hours? How long on 400 cores with perfect scaling?

**Answer:** 300 × 2,000 = 600,000 backtests × 12 s = 7,200,000 core-seconds = **2,000 core-hours**. On 400 cores: 2,000 / 400 = **5 hours** (more in practice, because of start-up, stragglers and the serial parts).

### Exercise 2 — Amdahl's law

Loading data and aggregating take 10% of a run's single-core time; the rest parallelises perfectly. What is the speed-up on 16 workers, and the maximum ever?

**Answer:** `1 / (0.10 + 0.90/16) = 1 / (0.10 + 0.05625) = 1 / 0.15625 = 6.4×`. Maximum `1 / 0.10 = 10×`, however many workers you add. To go faster, shrink the 10%: load data once per worker, aggregate with DuckDB instead of a Python loop.

### Exercise 3 — Spot the non-reproducible code

```python
import random, time
random.seed(int(time.time()))
def mc_job(i):
    return sum(random.gauss(0, 1) for _ in range(1_000))
```

Two problems for a distributed Monte Carlo — what are they?

**Answer:** (1) The seed comes from the clock, so no run can ever be repeated. (2) All jobs share one global generator: in a process pool, each worker has a copy whose state depends on which jobs it ran before, so results depend on scheduling. Use a master seed in the config and give each job `np.random.default_rng(child)` from `SeedSequence(master).spawn(n)`, as in section 4.

### Exercise 4 — Fix the retry bug

A Batch child appends its rows to `s3://…/results/all.csv` (download, append, upload). With Spot, the final file sometimes has duplicate rows and sometimes misses rows. Why, and what is the fix?

**Answer:** A Spot reclaim after the upload but before the job reports success makes Batch retry it, appending the same rows again (duplicates). Two children doing download–append–upload at the same time overwrite each other (lost rows). Fix: each child writes its own deterministic file, `run_id=…/part-{index:05d}.parquet`; a retry overwrites only its own file; aggregation reads the folder.

### Exercise 5 — Choose the tool

Match each workload to Ray, Dask, AWS Batch or Step Functions Distributed Map: (a) 40 GB of Parquet features to aggregate with pandas-like code; (b) 2,000 independent 20-minute container jobs overnight, cheapest possible; (c) 50,000 independent 30-second tasks reading one S3 object each; (d) a hyper-parameter search that keeps a shared, stateful simulator in memory.

**Answer:** (a) **Dask** DataFrame — pandas API over partitions. (b) **AWS Batch** array job on Spot — no cluster to keep running. (c) **Step Functions Distributed Map** with Lambda (fits the 15-minute limit, batch items to reduce overhead), or Batch if the work grows. (d) **Ray** with an actor holding the simulator (Ray Tune for the search).

### Exercise 6 — Estimate the cost

A sweep needs 6,000 vCPU-hours. Assume Spot at $0.02 and On-Demand at $0.05 per vCPU-hour. What is the saving, and what risk do you accept?

**Answer:** Spot ≈ 6,000 × 0.02 = **$120**; On-Demand ≈ 6,000 × 0.05 = **$300**; saving $180 (60%). The risk: interruptions with a two-minute warning, which delay completion and waste partial work — acceptable when jobs are short, idempotent and retried on host failure, and when you keep an On-Demand fallback for deadlines.

### Exercise 7 — Interview question

"Your overnight sweep of 1 million backtests finished, and the best configuration has a Sharpe of 2.8. The PM wants to trade it Monday. What do you say?"

**Answer (outline):** First, the number of trials: the best of a million is expected to look great even on noise (topic 35; our noise sweep reached 1.17 with only 18,000 trials over 10 years). Show the whole distribution and the deflated Sharpe. Check the winner's neighbours for a plateau, run walk-forward and a final holdout, re-run it in the event-driven engine with realistic costs (topic 34), confirm the run is reproducible (same run id, image and data version give the same number), and paper-trade before real capital. Monday is too soon.

---

## 14. Summary

- Size the work first: symbols × parameters × time per backtest. Most quant workloads are **embarrassingly parallel** map-then-reduce jobs.
- **Amdahl's law** caps speed-up by the serial fraction; batch tiny tasks (`chunksize`) and load data once per worker.
- **Reproducibility**: per-job seeds from `SeedSequence`, pinned image/commit, immutable data versions, config hash as run id; check parallel == serial.
- **Ray**: remote tasks, a shared object store and stateful actors. **Dask**: `delayed` graphs and pandas-like DataFrames over partitions.
- **AWS Batch**: compute environment + job queue + job definition; **array jobs** with `AWS_BATCH_JOB_ARRAY_INDEX`; Spot with diversified instances and retries only on host failure.
- **Step Functions** orchestrates the pipeline (`submitJob.sync`, Distributed Map for many short tasks).
- **Data locality**: same region, gateway endpoint, partitioned Parquet, one deterministic result file per child.
- **Cost**: estimate first; faster code and smaller grids beat discounts; budgets and tags as guard-rails.
- Store and **count every trial** — scale makes overfitting cheap.

### Key terms

| Term | Plain meaning |
|---|---|
| Embarrassingly parallel | Jobs that need no communication with each other |
| Amdahl's law | Speed-up limit set by the part of the work that stays serial |
| Straggler | A slow last task that keeps a whole run waiting |
| Ray task / actor | A distributed function call / a distributed stateful object |
| Dask delayed | A lazy wrapper that turns function calls into a task graph |
| Compute environment | The pool of EC2 or Fargate capacity AWS Batch runs jobs on |
| Job queue | Where Batch jobs wait, with a priority, before being placed |
| Array job | One Batch submission that creates N indexed child jobs |
| Spot instance | Discounted spare EC2 capacity that can be reclaimed with 2 minutes' notice |
| Idempotent output | A result that is the same whether a job runs once or is retried |
| Run id | A unique, reproducible identifier for one configured experiment |

### Further reading

- AWS Batch User Guide: "Array jobs" and "Automated job retries".
- Ray documentation: "Ray Core — tasks, actors and objects".
- Dask documentation: "dask.delayed" and "Dask DataFrame".

Next: **37 — Running a trading system in production on AWS**, where the strategy leaves research and meets a live exchange.
