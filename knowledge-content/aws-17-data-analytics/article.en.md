# AWS Data & Analytics – Athena, Redshift, Glue, EMR

## 1. Overview

The AWS **Data & Analytics** service group lets you **store, process (ETL), query, and visualize** data at scale — from a few GB to petabytes. The center of this picture is usually a **data lake on `S3`**, surrounded by query services (`Athena`), a data warehouse (`Redshift`), ETL (`Glue`), big data (`EMR`), BI (`QuickSight`), and streaming analytics (`Kinesis Data Analytics`, `MSK`).

**Why does it matter for the SAA-C03 exam?** The exam loves "pick the right / cheapest service" questions for an analytics scenario. The key is telling apart **when to use Athena vs Redshift**, **when Glue vs EMR**, the role of the **Glue Data Catalog** as central metadata, and how to **optimize Athena cost** (Parquet + partitions). Mastering these patterns is nearly guaranteed points.

---

## 2. Amazon Athena

`Athena` is a **serverless SQL query** service that runs directly on data sitting in `S3` — no servers to provision and no loading data into a database.

Predict before reading how billing works:

```predict
{
  "question": "A 1 TB CSV file, uncompressed and unpartitioned, sits in S3. Athena runs a `SELECT` of 2 of its 100 columns with no `WHERE`. About how much data is billed?",
  "options": [
    "About 20 GB, because only 2 columns are selected",
    "About 1 TB",
    "Only the size of the returned result"
  ],
  "answer": 1,
  "explanation": "CSV is row-based, so Athena has to read the whole file to get 2 columns. With compressed Parquet it scans only the needed columns, usually cutting the cost sharply."
}
```

- **No infrastructure to manage** (serverless), built on the **Presto/Trino** engine.
- **Charged by the amount of data SCANNED** — about **$5 / TB** scanned. This is a crucial point for cost-optimization questions.
- How to **cut cost and speed up** queries:
  - Use **columnar formats** like **Parquet** or **ORC** instead of CSV/JSON → only read the needed columns.
  - **Compress** data (Snappy, GZIP) → fewer bytes to scan.
  - **Partition** data (by date, region...) → only scan relevant partitions.
- **Athena Federated Query**: query sources beyond `S3` (RDS, DynamoDB, on-premises...) via Lambda connectors.
- Integrates tightly with `QuickSight` for dashboards, and shares the **Glue Data Catalog** as its schema.

Typical use case: **occasional / ad-hoc** queries over logs or data-lake data without standing up infrastructure.

---

## 3. Amazon Redshift

`Redshift` is a **petabyte-scale data warehouse**, optimized for **OLAP** (Online Analytical Processing).

- Based on **PostgreSQL** but **NOT used for OLTP** (transactions); it stores data in **columnar** form and **parallelizes** queries (MPP).
- Up to **10x faster than Athena for repeated complex queries** because data is already loaded into the cluster and organised with sort keys, so it is not indexed the way an OLTP database is.
- Components / features often tested:
  - **Cluster nodes / RA3**: RA3 separates compute and storage (managed storage on S3).
  - **Redshift Spectrum**: query data **directly in `S3`** **without loading** it into the cluster — extends the warehouse to the data lake.
  - **Redshift Serverless**: run the warehouse without managing a cluster, pay per usage.
  - **Snapshots**: backups into `S3`, can be copied cross-Region for DR.
  - **Concurrency Scaling**: automatically adds temporary capacity when many queries run concurrently.

Typical use case: **complex, frequently repeated analytics** over large volumes (BI dashboards, enterprise reporting).

### Athena vs Redshift

| Criterion | `Athena` | `Redshift` |
|-----------|----------|------------|
| Type | Serverless query on S3 | Data warehouse (cluster/serverless) |
| Data loading | Not needed (query in place) | Usually load into cluster (except Spectrum) |
| Pricing | By data **scanned** | By **node hours** / capacity |
| Best for | **Occasional / ad-hoc** queries | **Complex, repeated** analytics |
| Complex-query performance | Moderate | Very high (MPP, sort keys) |

Exam tip: "occasional / serverless / no infrastructure to run" → **Athena**; "warehouse / frequent complex reporting / high performance" → **Redshift**.

Now choose:

```scenario
{
  "situation": "A security team needs to run SQL on logs already in S3 a few times a month. They want no infrastructure to manage and low cost.",
  "choices": [
    {
      "label": "Athena over partitioned Parquet logs",
      "outcome": "Query in place and pay only for data scanned.",
      "tradeoff": "Format and partitions need preparation; a careless query can still scan a lot.",
      "verdict": "best"
    },
    {
      "label": "Redshift Serverless with Spectrum",
      "outcome": "It queries S3 data with no cluster to manage.",
      "tradeoff": "A whole warehouse to set up for a few queries a month.",
      "verdict": "ok"
    },
    {
      "label": "Load into an always-on Redshift cluster",
      "outcome": "Queries are fast but the cluster sits idle.",
      "tradeoff": "You pay node hours all month and maintain a load pipeline.",
      "verdict": "bad"
    },
    {
      "label": "Load the logs into RDS and query there",
      "outcome": "Fine for small data, struggles as logs grow.",
      "tradeoff": "RDS is built for OLTP, and you pay for an instance and a second copy of the data.",
      "verdict": "bad"
    }
  ]
}
```

---

## 4. Amazon OpenSearch Service

`OpenSearch` (formerly **Elasticsearch Service**) is used for **search** and **log analytics** following the **ELK** model (Elasticsearch + Logstash + Kibana → now OpenSearch + Dashboards).

- Strong for **full-text search**, application log analytics, clickstream logs, operational observability.
- Typically ingests data via `Amazon Data Firehose` (formerly Kinesis Data Firehose), CloudWatch Logs, or agents.
- **NOT** a SQL data warehouse like Athena/Redshift: it has some SQL support, but it is built around indexing and search.

Exam tip: if the question says "**log analytics / near-real-time search / Kibana dashboards**" → choose **OpenSearch**.

---

## 5. Amazon EMR

`EMR` (Elastic MapReduce) is a **managed big data cluster** service for running frameworks like **Hadoop, Apache Spark, HBase, Presto, Hive, Flink**.

- Used for **large-scale data processing**: machine learning, heavy ETL, petabyte analytics, scientific data processing.
- Runs on **EC2 instances** (you can use **Spot Instances** to **cut cost** significantly for interruption-tolerant work).
- **EMR Serverless**: run Spark/Hive without managing a cluster yourself.
- Automatically provisions, installs, and tunes the cluster — you don't build Hadoop by hand.

Typical use case: needing **control over big data frameworks** (Spark/Hadoop) for large processing workloads with deep customization.

---

## 6. Amazon QuickSight

`QuickSight` is a **serverless Business Intelligence (BI)** service for building **dashboards and visualizations**.

The name has changed: it became Amazon Quick Sight, part of Amazon Quick Suite, in October 2025, and is called **AWS Quick Sight** since November 2026.

> **Exam note:** exam questions may still say Amazon QuickSight.

- In-memory engine **SPICE** (Super-fast, Parallel, In-memory Calculation Engine) → extremely fast querying/rendering.
- Connects to many sources: `Athena`, `Redshift`, `RDS`, `S3`, and external sources.
- **ML Insights**: anomaly detection, forecasting, and natural-language summaries powered by ML.
- Billed **per-session** or per user, with no servers to run.

Exam tip: if the question says "**dashboards / visual reporting / BI for business users**" → choose **QuickSight**.

---

## 7. AWS Glue

`Glue` is a **serverless ETL (Extract, Transform, Load)** service for preparing and transforming data.

A typical `Glue` pipeline goes like this:

```flow
{
  "title": "From raw CSV to Athena queries",
  "actors": [
    "S3 raw",
    "Glue",
    "Data Catalog",
    "S3 curated",
    "Athena"
  ],
  "steps": [
    {
      "from": 1,
      "to": 0,
      "label": "Crawler scans data",
      "note": "The crawler reads files to infer the schema."
    },
    {
      "from": 1,
      "to": 2,
      "label": "Register raw table",
      "note": "The catalog stores metadata; the data stays in S3."
    },
    {
      "from": 1,
      "to": 0,
      "label": "ETL job reads CSV",
      "note": "A serverless Spark job cleans and transforms it."
    },
    {
      "from": 1,
      "to": 3,
      "label": "Write partitioned Parquet",
      "note": "This format reduces the data Athena has to scan."
    },
    {
      "from": 1,
      "to": 2,
      "label": "Update curated table",
      "note": "Athena needs to know the table and new partitions."
    },
    {
      "from": 4,
      "to": 2,
      "label": "Look up schema",
      "note": "Athena uses the catalog as its metadata."
    },
    {
      "from": 4,
      "to": 3,
      "label": "Scan needed partitions",
      "note": "Filter on partition columns to pay less."
    }
  ]
}
```

- **No infrastructure to manage**, runs serverless Spark jobs to do ETL.
- **Glue Data Catalog**: a **central metadata / schema store** — shared by `Athena`, `Redshift Spectrum`, and `EMR`. This is very commonly tested.
- **Glue Crawlers**: automatically scan data in `S3` to **infer schema** and update the Data Catalog.
- **Glue DataBrew**: clean/normalize data with a visual interface (no code required).
- **Glue Studio**: build ETL pipelines with a drag-and-drop interface.

### Glue vs EMR

| Criterion | `Glue` | `EMR` |
|-----------|--------|-------|
| Model | **Serverless** ETL, self-managed | Big data cluster (EC2), more config |
| Infrastructure management | None (fully managed) | Yes (manage cluster, though assisted) |
| Framework control | Limited (serverless Spark) | High (Hadoop, Spark, HBase, Presto...) |
| Best for | Quick ETL, no infra worries | Large big data, deep customization, use Spot |

Exam tip: "serverless ETL, don't want to manage a cluster" → **Glue**; "need customizable Hadoop/Spark, large volume, cut price with Spot" → **EMR**.

---

## 8. AWS Lake Formation

`Lake Formation` helps you **build and secure a data lake on `S3`** quickly and centrally.

- Simplifies collecting, cleaning, cataloging, and **setting up access control** for data.
- Provides **fine-grained access control** down to the **column, row, and table** level — instead of just coarse IAM/S3 policies.
- **Sits on top of `Glue`** (shares the Glue Data Catalog), centralizing permission governance for the data lake.

Exam tip: if the question says "**fine-grained access control for a data lake / centralized data-lake security**" → choose **Lake Formation** (not hand-writing many S3 bucket policies).

---

## 9. Amazon Kinesis Data Analytics

`Kinesis Data Analytics` lets you **analyze streaming data in real time** using **SQL** or **Apache Flink**.

- Now renamed **Amazon Managed Service for Apache Flink** (the Flink portion). The old **SQL applications were discontinued**: no new ones since 15 October 2025, and AWS began deleting them on 27 January 2026. SQL is still available through Flink.

> **Exam note:** older exam questions still say Kinesis Data Analytics, including "analyze a stream with SQL".
- Reads data from `Kinesis Data Streams` or `MSK`, processes in real time (aggregation, time windows, anomaly detection), then pushes results to another destination.
- No servers to manage; scales automatically with throughput.

Typical use case: **real-time analytics** over event streams (IoT, clickstream, metrics) without batching.

---

## 10. Amazon MSK

`MSK` (Managed Streaming for Apache Kafka) is a **managed Apache Kafka** service — used to ingest and transport large-scale data streams.

- Compatible with **native Kafka** → ideal when an organization **already uses Kafka** or needs the Kafka ecosystem.
- AWS manages brokers, ZooKeeper/KRaft, patching, and HA.

### Kinesis vs MSK

| Criterion | `Kinesis Data Streams` | `MSK` (Kafka) |
|-----------|------------------------|----------------|
| Nature | AWS-proprietary streaming service | Managed Apache Kafka |
| Operations | More serverless, less config | Manage a Kafka cluster |
| Message size | 1 MiB by default, can be raised to 10 MiB | Configurable per cluster |
| When to choose | New start, deep AWS integration | Already on Kafka / need Kafka API |

> **Exam note:** older exam questions treat 1 MB as the fixed Kinesis record limit.

Exam tip: "already using Kafka / need Kafka compatibility" → **MSK**; "new streaming, AWS integration, simplicity" → **Kinesis**.

---

## Key exam points

- **Athena = serverless SQL query on `S3`, charged by data SCANNED** (~$5/TB). Cut cost with **Parquet/ORC + compression + partitioning**.
- **Athena for occasional/ad-hoc queries**; **Redshift for complex, frequently repeated analytics** with high performance.
- **Redshift = columnar OLAP data warehouse**, based on PostgreSQL but **not OLTP**.
- **Redshift Spectrum = query data in `S3` WITHOUT loading** it into the cluster.
- **Glue = serverless ETL**; **Glue Data Catalog = central metadata/schema** shared by Athena, Redshift Spectrum, and EMR. **Glue Crawler** auto-infers schema.
- **QuickSight = serverless BI dashboards**, using the in-memory **SPICE** engine, billed **per-session**. The service is now named AWS Quick Sight.
- **EMR = managed Hadoop/Spark cluster**; use **Spot Instances** to cut cost; also **EMR Serverless**.
- **Lake Formation = build & secure a data lake on `S3`** with **fine-grained access control** (column/row), sitting on top of `Glue`.
- **OpenSearch = search + log analytics** (ELK-like), **not** a SQL data warehouse.
- **Kinesis Data Analytics (now Managed Service for Apache Flink; the SQL applications are discontinued) = real-time streaming analytics**; **MSK = managed Kafka** (choose when already on Kafka).

---

## Summary

- Most AWS analytics pipelines revolve around a **data lake on `S3`** with the **Glue Data Catalog** as the central schema.
- **Athena** (serverless query, pay-per-scan) suits ad-hoc queries; **Redshift** (OLAP warehouse) suits complex repeated analytics; **Redshift Spectrum** queries S3 directly.
- **Glue** is serverless ETL while **EMR** is a big data cluster (Hadoop/Spark, use Spot to save) — choose by how much customization and infrastructure management you want.
- **QuickSight** (SPICE) handles BI/dashboards; **OpenSearch** handles search & log analytics.
- **Lake Formation** centralizes **security & fine-grained permissions** for the data lake on top of Glue.
- Streaming analytics: **Kinesis Data Analytics / Managed Service for Apache Flink** for real time; **MSK** when you need Apache Kafka.
