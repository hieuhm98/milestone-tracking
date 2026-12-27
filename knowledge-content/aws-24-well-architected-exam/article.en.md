# AWS Well-Architected Framework & SAA-C03 Exam Strategy

## 1. Overview

The **AWS Well-Architected Framework** is a mental model that helps you build and operate systems on AWS in a way that is secure, reliable, efficient, and cost-optimized. It is not a service, but a collection of **design principles**, **review questions**, and **best practices**.

In the **SAA-C03** exam you will rarely be asked "define pillar X" directly, but nearly **every scenario question** revolves around choosing the optimal solution according to one of the pillars. Therefore, understanding the 6 pillars and being able to map **keyword in the question → pillar → service** is the skill that decides your score.

The framework has **6 pillars**. Originally there were 5; in 2021 AWS added a 6th pillar, **Sustainability**.

---

## 2. The Six Pillars of the Well-Architected Framework

| # | Pillar | Focus | Representative services / practices |
|---|--------|-------|-------------------------------------|
| 1 | **Operational Excellence** | Run and monitor systems, infrastructure as code, small reversible changes, learn from failure | `CloudFormation`, `CloudWatch`, `CloudTrail`, CI/CD, `Systems Manager` |
| 2 | **Security** | Protect data and systems, least privilege, strong identity foundation, encryption, traceability | `IAM`, `KMS`, `CloudTrail`, `GuardDuty`, `WAF`, `Shield`, `Macie` |
| 3 | **Reliability** | Recover from failure, scale horizontally, auto-recovery, test recovery, multiple Availability Zones | `Auto Scaling`, `ELB`, Multi-AZ, `Route 53`, backups, `CloudWatch` alarms |
| 4 | **Performance Efficiency** | Use resources efficiently, pick the right instance/service, serverless, caching, go global | Right-sizing, `CloudFront`, `ElastiCache`, `Auto Scaling`, `Lambda` |
| 5 | **Cost Optimization** | Avoid unneeded cost, choose the right pricing model, use managed services, elasticity | Spot / Reserved / Savings Plans, S3 storage classes, `Cost Explorer`, `Budgets` |
| 6 | **Sustainability** | Minimize environmental impact, maximize resource utilization, use managed services, choose efficient Regions | Right-sizing, `Graviton`, serverless, S3 lifecycle, choosing an efficient Region |

**Quick mnemonic:** *Ops – Security – Reliability – Performance – Cost – Sustainability*. Each scenario question usually "leans" toward exactly **one** pillar — find that pillar before comparing the answers.

---

## 3. General Design Principles

Well-Architected recommends general principles for every cloud system:

- **Stop guessing capacity:** use `Auto Scaling` to provision to real demand instead of over-buying.
- **Test at production scale:** create a realistic test environment then tear it down when finished — on the cloud this is cheap and fast.
- **Automate:** use infrastructure as code (`CloudFormation`) so changes are easy to reproduce, control, and reverse.
- **Allow evolutionary architectures:** design so the system can keep changing over time.
- **Drive decisions with data:** use metrics from `CloudWatch` and `Cost Explorer` to decide instead of intuition.
- **Game days:** proactively simulate failures to test recovery (in the spirit of chaos engineering).

---

## 4. Supporting Tools

### AWS Well-Architected Tool
A **free** tool in the Console that lets you **review a workload** by answering a set of questions per pillar. The result is a list of risks (high/medium risk) with improvement recommendations. This is a tool to **self-assess your architecture**, not to monitor operations.

### AWS Trusted Advisor
Provides recommendations across **6 check categories**:

1. **Cost Optimization** — detects idle resources, suggests Reserved Instances.
2. **Security** — warns about wide-open security groups, MFA on root, exposed access keys.
3. **Fault Tolerance** — checks Multi-AZ, backups, redundancy configuration.
4. **Performance** — detects sub-optimally configured resources.
5. **Service Limits** — warns when you are approaching a service quota.
6. **Operational Excellence** — checks operational best practices.

Basic Support sees all **Service Limits** checks plus selected Security and Fault Tolerance checks. The full set needs **Business Support+, Enterprise Support or Unified Operations**. Developer, Business and Enterprise On-Ramp support end on 1 January 2027.

> **Exam note:** older questions say there are 5 categories and that the full set needs **Business or Enterprise Support** (Developer counts as the limited tier).

### AWS Cost Explorer & AWS Budgets
- **`Cost Explorer`**: visualize and analyze cost/usage over time and forecast future spend.
- **`Budgets`**: set a budget and send **alerts** when cost (or usage) exceeds, or is forecast to exceed, a threshold.

### AWS Compute Optimizer
Uses machine learning on real metrics to **recommend right-sizing** for `EC2`, `Auto Scaling groups`, `EBS` volumes, and `Lambda` functions — reducing cost and improving performance.

---

## 5. Exam Strategy

### Step 1 — Read the QUALIFIER in the question carefully
AWS always plants a decisive keyword in the prompt. It tells you **which pillar** is being prioritized:

Read the qualifiers in this question:

```predict
{
 "question": "\"Deliver clickstream data to S3 in near real time (a few minutes of delay is fine) with the LEAST operational overhead.\" What do you choose?",
 "options": ["Kinesis Data Streams with a custom consumer on EC2", "Amazon Data Firehose writing straight to S3", "A self-managed Apache Kafka cluster on EC2"],
 "answer": 1,
 "explanation": "\"Near real time\" allows buffering, and \"least overhead\" removes options where you run consumers or clusters. Firehose (formerly Kinesis Data Firehose) is fully managed."
}
```

| Qualifier in the question | Prioritized pillar | Answer direction |
|---------------------------|--------------------|------------------|
| **MOST cost-effective** | Cost Optimization | Serverless, Spot, S3 tiering, managed service |
| **MOST highly available / resilient** | Reliability | Multi-AZ, ELB + ASG, Route 53 failover |
| **LEAST operational overhead / fully managed** | Operational Excellence | Choose managed/serverless, avoid self-managed EC2 |
| **MOST secure** | Security | Least-privilege IAM, KMS encryption, private subnet |
| **BEST performance / real-time** | Performance Efficiency | Caching, CloudFront, the right instance type |
| **real-time vs near-real-time** | Performance | `Kinesis Data Streams` (real-time) vs `Firehose` (near-real-time) |

### Step 2 — Eliminate wrong answers and spot the "distractor"
Common trap patterns:

- **Over-engineered:** a multi-component solution when the question asks for "least overhead".
- **Wrong tool:** e.g. building a cache on `EC2` yourself when `ElastiCache` exists.
- **Deprecated technology:** Classic Load Balancer (CLB) instead of ALB/NLB; self-managed EC2 when serverless fits better.
- **Correct but not optimal for the qualifier:** an answer that works but is more expensive / less HA than another.

### Step 3 — Keyword → Service Cheat-Sheet

| Keyword in the prompt | Service to choose |
|-----------------------|-------------------|
| "decouple" / separate components | `SQS` |
| "fan-out" / one message to many targets | `SNS` (with `SQS`) |
| "serverless SQL querying directly on S3" | `Athena` |
| "cache the database / offload DB reads" | `ElastiCache` |
| "lift-and-shift DB to a different engine" | `DMS` + `SCT` |
| "no SSH / access without port 22" | `SSM Session Manager` |
| "block a specific IP" | `NACL` (subnet) or `WAF` (Layer 7) |
| "protect against DDoS" | `Shield` (Advanced for L3/L4/L7) |
| "detect PII in S3" | `Macie` |
| "detect threats / anomalous behavior" | `GuardDuty` |
| "deliver static content globally, low latency" | `CloudFront` |
| "work queue, asynchronous processing" | `SQS` + `Lambda`/`ASG` |

Practise elimination on a cost question:

```scenario
{
 "situation": "A nightly image-processing job runs in containers for about 2 hours. It splits into small parts that can be rerun if interrupted. The requirement is MOST cost-effective.",
 "choices": [
  {"label": "One Lambda function running the whole job", "outcome": "The invocation stops at the 30-minute limit (15 on older exams) and the job never finishes.", "tradeoff": "No servers, but it fails the requirement.", "verdict": "bad"},
  {"label": "AWS Batch on Spot Instances", "outcome": "Batch schedules the parts on Spot, retries reclaimed ones and scales to zero afterwards.", "tradeoff": "Much cheaper, though completion time can vary.", "verdict": "best"},
  {"label": "AWS Batch on On-Demand", "outcome": "Runs steadily with no interruptions.", "tradeoff": "Full price for a job that tolerates interruption.", "verdict": "ok"},
  {"label": "1-year Reserved Instance running 24/7", "outcome": "The machine idles about 22 hours a day and is still billed.", "tradeoff": "The hourly discount cannot make up for the idle time.", "verdict": "bad"}
 ]
}
```

---

## 6. Scenario Recap

**Prompt:** Design a 3-tier web application that is **highly available** and **cost-optimized**, serving global users.

**Suggested architecture (matches multiple pillars at once):**

1. **`Route 53`** — DNS, routing and health-based failover (Reliability).
2. **`CloudFront`** — CDN caching static content at the edge, reducing global latency and offloading the origin (Performance + Cost).
3. **`ALB` (Application Load Balancer)** — distributes HTTP/HTTPS traffic to the application tier (Reliability).
4. **`Auto Scaling group` of `EC2` across multiple AZs** — scales with load, self-heals when an AZ fails (Reliability + Cost, using Spot for the elastic portion).
5. **`RDS` Multi-AZ** — relational database with a standby replica in another AZ and automatic failover (Reliability).
6. **`ElastiCache`** — caches read queries to offload RDS and boost speed (Performance).
7. **`S3`** — stores static assets, images, and uploads using cost-saving storage classes (Cost + Sustainability).

This scenario shows how **multiple services combine** to achieve both HA (Multi-AZ + ELB + ASG + Route 53) and cost optimization (CloudFront caching, Spot, S3 tiering).

Follow one request through this architecture:

```flow
{
 "title": "A request through the 3-tier web app",
 "actors": ["User", "CloudFront", "ALB", "EC2 (ASG)", "Data"],
 "steps": [
  {"from": 0, "to": 1, "label": "HTTPS GET /products", "note": "Route 53 has already pointed the domain at CloudFront. Cached static files are answered at the edge."},
  {"from": 1, "to": 2, "label": "Forward dynamic request to origin", "note": "Only uncacheable requests reach the ALB."},
  {"from": 2, "to": 3, "label": "Pick a healthy target", "note": "Instances in a failed AZ get no traffic."},
  {"from": 3, "to": 4, "label": "Ask ElastiCache first", "note": "On a cache hit, RDS is not touched."},
  {"from": 3, "to": 4, "label": "Cache miss: query RDS", "note": "The application writes the result to the cache: the cache-aside pattern."},
  {"from": 4, "to": 3, "label": "Return the data", "note": "The Multi-AZ standby takes over only if the primary fails."},
  {"from": 3, "to": 0, "label": "Respond via ALB and CloudFront", "note": "EC2 holds no session, so the next request can hit any instance."}
 ]
}
```

---

## Key exam points

- **Memorize the 6 pillars** and the focus of each: Operational Excellence, Security, Reliability, Performance Efficiency, Cost Optimization, Sustainability.
- **Map qualifier → pillar:** "cost-effective" → Cost, "highly available" → Reliability, "least operational overhead" → Operational Excellence/serverless, "most secure" → Security, "performance/real-time" → Performance.
- **Trusted Advisor has 6 check categories:** Cost Optimization, Security, Fault Tolerance, Performance, Service Limits, Operational Excellence — the **full** set requires Business Support+, Enterprise or Unified Operations (older questions: 5 categories, Business/Enterprise).
- **Well-Architected Tool** is used to **review a workload** (free), not a monitoring tool.
- **Compute Optimizer** recommends right-sizing for `EC2`, `ASG`, `EBS`, and `Lambda`.
- **Spot distractors:** eliminate over-engineered answers, the wrong tool, or deprecated technology (CLB, EC2 when serverless fits better).

## Summary

- The Well-Architected Framework is a 6-pillar model for designing systems that are secure, reliable, high-performing, and cost-optimized.
- In SAA-C03, the key is to read the **qualifier** to identify which pillar is being asked about, then map it to the appropriate service.
- Core principles: stop guessing capacity, automate, test at real scale, drive decisions with data, and run game days.
- Tools to remember: **Well-Architected Tool** (review), **Trusted Advisor** (6 check categories), **Cost Explorer/Budgets** (cost), **Compute Optimizer** (right-sizing).
- Use the **keyword → service** table (decouple→SQS, fan-out→SNS, cache→ElastiCache, PII→Macie, DDoS→Shield…) to choose quickly and avoid traps.
