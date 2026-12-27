# SAA-C03 Practice: Exam Domains, End-to-End Flows & Answer Elimination

## 1. Overview

Knowing each service on its own is not enough for **SAA-C03**. Most questions describe a whole system, state one or two constraints, and ask which change satisfies them. This topic ties the course together in three ways: by **exam domain**, by **end-to-end flow**, and by **constraint keyword**.

---

## 2. The exam format and its four domains

The exam has **65 questions** in **130 minutes**. Only 50 of them are scored, you cannot tell which, and the passing score is **720** on a scale of 100 to 1000. A wrong answer costs nothing, so never leave a question blank. If English is not your first language, you can request a **30-minute extension** before you book.

| Domain | Weight | The question behind it |
|--------|--------|------------------------|
| **Design Secure Architectures** | 30% | Who can reach what, and is the data protected? |
| **Design Resilient Architectures** | 26% | What happens when something fails? |
| **Design High-Performing Architectures** | 24% | Will it stay fast as the load grows? |
| **Design Cost-Optimized Architectures** | 20% | Are we paying for more than we need? |

When you review a practice test, tag each wrong answer with its domain. A cluster of mistakes in one domain tells you what to revise far better than a total score does.

---

## 3. The backbone flow: from DNS to the database

One request path appears again and again. Learn it as a single picture, not as five separate services.

```text
User
  |
Route 53            resolves the name, fails over between endpoints
  |
ALB or NLB          spreads requests across healthy targets
  |
Auto Scaling group  keeps the right number of instances in several AZs
  |
EC2                 runs the stateless application
  |
RDS or Aurora       stores the data, survives the loss of an AZ
```

At each hop, know the decision the exam is testing:

| Hop | Typical decision | Rule of thumb |
|-----|------------------|---------------|
| Route 53 | Alias or CNAME, which routing policy | Use an **Alias** record for the zone apex pointing at a load balancer |
| Load balancer | ALB or NLB | **ALB** for HTTP routing by path or host, **NLB** for TCP/UDP or static IPs |
| Auto Scaling group | Which health check, which scaling policy | Enable **ELB health checks** so a hung application gets replaced |
| EC2 | Where session state lives | Keep it outside the instance, in `ElastiCache` or `DynamoDB` |
| Database | Multi-AZ or read replica | **Multi-AZ** is for failover, a **read replica** is for read traffic |

Security follows the same path. Each layer's security group accepts traffic only from the security group of the layer in front of it, and the instances and database sit in private subnets.

Review this set of security groups:

```bughunt
{
 "question": "A 3-tier web app must follow the chain ALB, application, database. Which line breaks that rule?",
 "code": "alb-sg inbound:\n  TCP 443    from 0.0.0.0/0\napp-sg inbound:\n  TCP 8080   from alb-sg\ndb-sg inbound:\n  TCP 3306   from 0.0.0.0/0",
 "bugs": [6],
 "explanation": "The database should accept connections only from the application tier. Opening 443 to the Internet on the ALB is correct, as it is the public entry point. A private subnet lowers the risk, but this rule still admits any host with a network path to the database.",
 "fix": "db-sg inbound:\n  TCP 3306   from app-sg"
}
```

---

## 4. Four more flows worth memorising

| Flow | Path | It appears when the question mentions |
|------|------|---------------------------------------|
| **Global static site** | `Route 53` → `CloudFront` → private `S3` bucket (with Origin Access Control) | static content, global users, no servers |
| **Serverless API** | `API Gateway` → `Lambda` → `DynamoDB`, with `Cognito` for sign-in | unpredictable traffic, no servers to manage |
| **Decoupled processing** | producer → `SQS` → workers (`Lambda` or an Auto Scaling group) | spikes, lost orders, slow back end |
| **Private access to AWS services** | private subnet → `VPC endpoint` → `S3`, `DynamoDB` or another service | traffic must not cross the internet |

For each flow, ask three questions: where is the single point of failure, where is the bottleneck, and what is billed while nobody is using it.

---

## 5. Eliminating answers by keyword

A constraint keyword rarely tells you the answer directly. It tells you which options to **remove first**.

| Keyword in the question | Remove options that | Then favour |
|-------------------------|---------------------|-------------|
| **least operational overhead** | need custom scripts, manual steps or self-managed servers | managed or serverless services |
| **most cost-effective** | run fixed capacity around the clock for occasional load | serverless, S3 Lifecycle, gateway endpoints |
| **highly available**, **fault-tolerant** | depend on a single instance or a single AZ | Multi-AZ, Auto Scaling, a load balancer |
| **lowest latency** | fetch the same data from a far-away origin every time | `CloudFront`, `Global Accelerator`, `ElastiCache` |
| **decouple**, **loosely coupled** | call the next component directly and wait for it | `SQS`, `SNS`, `EventBridge` |
| **most secure**, **least privilege** | hardcode keys or open resources to the public | IAM roles, `KMS`, `Secrets Manager`, `PrivateLink` |

Work in two passes. First remove every option that fails a stated requirement. Only then compare the survivors on the keyword.

Run both passes on this one:

```scenario
{
 "situation": "An order API calls a processing service on EC2 directly. Orders are lost during spikes. Fix it with the least operational overhead, without losing orders.",
 "choices": [
  {"label": "Move to a larger instance", "outcome": "Copes better until a bigger spike arrives.", "tradeoff": "Little change, but still a single point of failure with idle capacity.", "verdict": "bad"},
  {"label": "SNS calling the service over HTTP", "outcome": "The API no longer waits, and SNS retries when the service fails.", "tradeoff": "SNS pushes at its own pace. Once retries run out, a message without a DLQ is lost.", "verdict": "bad"},
  {"label": "SQS as a buffer, workers in an ASG", "outcome": "Orders wait in the queue until processed, and workers scale with the backlog.", "tradeoff": "Processing becomes asynchronous, and workers must tolerate duplicates.", "verdict": "best"},
  {"label": "Self-run RabbitMQ on EC2", "outcome": "Buffers orders if durability is configured correctly.", "tradeoff": "You patch, back up and make it highly available, against the overhead requirement.", "verdict": "ok"}
 ]
}
```

---

## 6. Traps where the keyword misleads

A keyword match is a hint, not a proof. These pairs catch people who stop reading too early.

Make a call before reading the traps:

```predict
{
 "question": "An RDS Multi-AZ DB instance deployment is slowed by reporting queries. A colleague suggests pointing the reporting tool at the standby. What happens?",
 "options": ["It works: the standby has its own read-only endpoint", "It cannot be done: the standby accepts no read traffic", "It works, but data lags by minutes due to async replication"],
 "answer": 1,
 "explanation": "The standby of a Multi-AZ DB instance exists only for failover and is replicated synchronously. Use a read replica for reporting. A Multi-AZ DB cluster is a different option with two readable standbys."
}
```

- **Multi-AZ is not read scaling.** In a classic Multi-AZ DB instance deployment the standby serves no reads. Add a read replica to offload queries.
- **Gateway endpoints cover only two services.** They are free and exist for `S3` and `DynamoDB`. Other services need an interface endpoint (`PrivateLink`), which is billed.
- **CloudFront or Global Accelerator.** `CloudFront` caches HTTP content at the edge. `Global Accelerator` caches nothing: it gives static anycast IPs and suits TCP/UDP or fast regional failover.
- **SQS, SNS or EventBridge.** `SQS` is a queue that consumers pull from, `SNS` pushes one message to many subscribers, and `EventBridge` routes events by rule, including events from SaaS partners.
- **IAM role or Secrets Manager.** Use a role for access to AWS APIs. Use `Secrets Manager` for a password that must exist, such as a database login, especially when it has to rotate.
- **Read replica and latency.** A read replica lowers read latency for distant users only when it sits in a Region near them.

---

## 7. A two-phase study plan

This plan takes about six weeks. Adjust the pace to your own schedule.

**Phase 1: theory with hands-on (about four weeks).** Study one area at a time and build it in your own account in the same week. Do not postpone all the labs until the end. Delete what you create and set a budget alert first.

**Phase 2: practice tests (about two weeks).** Take several full sets and change how you use them as you go:

1. **First sets:** go slowly, without a timer. For every question, including the ones you got right, explain why each other option is wrong.
2. **Middle sets:** fill the gaps you found, then start tightening your pace.
3. **Last set:** sit it under real conditions, with the full time limit and no notes.

A score in the 75 to 85 percent range is encouraging, but a score alone does not show that you are ready. A better sign is that you can find the constraint, reject the wrong options and still answer when the same services appear in a new scenario. Repeating a set you have memorised proves nothing.

---

## Key exam points

- Weights: Secure 30%, Resilient 26%, High-Performing 24%, Cost-Optimized 20%.
- 65 questions, 130 minutes, pass at 720, no penalty for guessing.
- Know the flow Route 53 → load balancer → Auto Scaling group → EC2 → database, and the decision at each hop.
- Keywords remove options first; requirements decide between the survivors.
- Multi-AZ is for failover, read replicas are for reads.
- Gateway endpoints are free and serve only S3 and DynamoDB.

## Summary

- Revise by **domain** to find your weak area and by **flow** to see how services connect.
- Read the constraint keyword, remove what breaks it, then check the traps.
- Combine theory with hands-on work, then review practice tests in depth before racing the clock.
