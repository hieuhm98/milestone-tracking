# Monitoring, Risk Controls & the Kill Switch

## 1. Why this matters: the runaway bot

A small bug in a requote loop makes your market maker cancel and resend the same order on every book update. Nothing crashes. CPU is fine. The process is "healthy" by every web-service standard. Meanwhile it sends 400 orders a minute, burns through the exchange's rate limit, gets half its orders rejected, and the ones that do fill build a position five times larger than intended.

The most famous version of this happened on 1 August 2012. According to the SEC's later order, Knight Capital deployed new code to its equity order router but missed **one of eight servers**. A repurposed flag woke up old, dead code on that server, which kept sending child orders without counting the fills it had already received. In about **45 minutes** it sent millions of orders and Knight lost **over $460 million**. The SEC also found weak deployment procedures and no automated control tying order flow to capital limits.

The lesson is not "write fewer bugs" but **assume a bug will reach production and build layers that catch it in seconds**:

```text
 strategy bug ──> pre-trade risk ──> rate limits ──> monitoring/alerts ──> kill switch ──> human runbook
                  (per order)        (per second)    (per minute)          (stop all)       (diagnose)
```

> **Not investment advice.** These are engineering safeguards. Real-money trading also has legal requirements; in the US, for example, broker-dealers with market access must keep pre-trade risk controls under SEC Rule 15c3-5.

---

## 2. What to monitor: four layers

A trading system can be "up" and still be losing money. Monitor four layers, not just the first:

| Layer | Example metrics | What a problem looks like |
|---|---|---|
| **Infrastructure** | CPU, memory, disk, network, container restarts | Host overloaded, OOM kills |
| **Market data** | Messages/second, seconds since last update, sequence gaps, book crossed | Silent stale feed, missed deltas |
| **Trading** | Orders/second, reject rate, cancel/fill ratio, tick-to-trade and ack latency | Runaway loop, venue throttling you |
| **Business / risk** | Position and exposure per symbol, realised + unrealised PnL, drawdown, margin usage | Losing money, position over limit |

**Tick-to-trade latency** is the time from a market data message arriving to the resulting order leaving; **ack latency** is order sent → exchange acknowledgement. A sudden jump in **reject rate** (share of orders refused) usually means a bug or a rate limit. The **cancel/fill ratio** counts orders per fill (some venues penalise high ratios). **Exposure** is the money value of positions, `position × price`, summed across symbols.

> **Common misconception:** "If the container health check passes, the bot is fine." A health check proves the process answers HTTP. It does not prove the feed is fresh, orders are acked, or PnL is sane. Trading health checks must look at trading metrics.

---

## 3. Measuring latency: percentiles, not averages

Latency in trading is **long-tailed**: most messages are fast, a few hit a slow path (garbage collection, a page fault, a lock, a retransmit). The average hides the tail, and the tail is when you lose money — it often coincides with busy, volatile markets.

```python
import numpy as np

rng = np.random.default_rng(42)

# Simulated tick-to-trade latency in microseconds: mostly fast, 1% hit a slow path
fast = rng.lognormal(mean=np.log(40), sigma=0.25, size=99_000)
slow = rng.lognormal(mean=np.log(900), sigma=0.5, size=1_000)
lat = np.concatenate([fast, slow])

print(f"mean   {lat.mean():7.1f} us")

for p in (50, 90, 99, 99.9):
    print(f"p{p:<5} {np.percentile(lat, p):7.1f} us")

print(f"max    {lat.max():7.1f} us")
```

```text
mean      51.0 us
p50       40.0 us
p90       55.9 us
p99      133.1 us
p99.9   1767.2 us
max     4717.3 us
```

The mean (51 µs) says "all fine". The **p99.9** says one message in a thousand takes almost 1.8 ms — over 40 times the median. Report and alert on **p50, p99 and p99.9** (topic 10), per venue and per message type.

Measure durations with a **monotonic clock** (`time.perf_counter_ns()`, `std::chrono::steady_clock`); wall-clock time jumps when NTP adjusts it. One-way latency against the **exchange timestamp** needs synchronised clocks (NTP, or PTP for microseconds). And never average percentiles across hosts: aggregate the raw **histogram buckets**, then compute the percentile.

---

## 4. Prometheus and Grafana

**Prometheus** is an open-source monitoring system: your process exposes metrics as plain text on an HTTP endpoint (usually `/metrics`), and the Prometheus server **scrapes** (pulls) it every few seconds into a time-series database. **Grafana** draws dashboards from it. On AWS you can self-host both, or use the managed services (Amazon Managed Service for Prometheus and Amazon Managed Grafana).

Three metric types cover almost everything:

| Type | Behaviour | Trading example |
|---|---|---|
| **Counter** | Only goes up (resets on restart) | `orders_sent_total`, `rejects_total` |
| **Gauge** | Goes up and down | `position`, `unrealised_pnl_usd`, `seconds_since_last_tick` |
| **Histogram** | Counts observations into buckets | `order_ack_seconds` (for percentiles) |

Here is what a scrape returns, generated by hand from simulated ack times (a real bot would use the `prometheus_client` library):

```python
import numpy as np

rng = np.random.default_rng(42)
acks = rng.lognormal(np.log(0.012), 0.6, size=1000)   # 1000 order-ack times (s)
buckets = [0.005, 0.01, 0.025, 0.05, 0.1]

print(f"orders_sent_total {len(acks)}")
print('position{symbol="BTCUSDT"} 0.42')

for le in buckets:                                     # cumulative: count of acks <= le
    print(f'order_ack_seconds_bucket{{le="{le}"}} {(acks <= le).sum()}')

print(f'order_ack_seconds_bucket{{le="+Inf"}} {len(acks)}')
print(f"order_ack_seconds_sum {acks.sum():.4f}")
print(f"order_ack_seconds_count {len(acks)}")
```

```text
orders_sent_total 1000
position{symbol="BTCUSDT"} 0.42
order_ack_seconds_bucket{le="0.005"} 77
order_ack_seconds_bucket{le="0.01"} 381
order_ack_seconds_bucket{le="0.025"} 896
order_ack_seconds_bucket{le="0.05"} 992
order_ack_seconds_bucket{le="0.1"} 1000
order_ack_seconds_bucket{le="+Inf"} 1000
order_ack_seconds_sum 14.0471
order_ack_seconds_count 1000
```

Buckets are **cumulative**: `le="0.025"` means "acks of 25 ms or less" — 896 of 1000. Choose bucket edges around the latencies you care about; a percentile can only be as precise as the buckets.

Typical **PromQL** queries behind a trading dashboard:

```text
rate(orders_sent_total[1m])                                    # orders per second
rate(rejects_total[5m]) / rate(orders_sent_total[5m])          # reject ratio
histogram_quantile(0.99, sum by (le) (rate(order_ack_seconds_bucket[5m])))   # p99 ack
time() - last_trade_timestamp_seconds                          # feed staleness
```

A good first dashboard has one row per layer — feed health, order flow, risk, PnL — with the **limits drawn on the same charts** as the values.

> **Common misconception:** "High-cardinality labels are free." A label such as `order_id` creates a new time series per order and can overload Prometheus. Label by `symbol`, `venue` and `strategy`; put order ids in logs.

---

## 5. CloudWatch and the missing heartbeat

**Amazon CloudWatch** is the AWS-native option: ECS and EC2 metrics arrive automatically, logs go to CloudWatch Logs, and your bot can publish **custom metrics** (via the `PutMetricData` API or by writing structured logs in the Embedded Metric Format). **Alarms** watch a metric and notify an SNS topic, which can page through email, SMS, chat or an incident tool.

Custom metrics are billed per metric, so many teams use CloudWatch for AWS resources and an "outside" view, and Prometheus for detailed trading metrics.

The most important alarm fires when **nothing arrives**: a crashed or hung bot stops publishing, so "alarm if PnL < limit" never fires. Publish a heartbeat every few seconds and alarm on its absence:

```yaml
# CloudFormation snippet: alarm when the bot stops sending its heartbeat
BotHeartbeatAlarm:
  Type: AWS::CloudWatch::Alarm
  Properties:
    AlarmName: mr-btc-heartbeat-missing
    Namespace: Trading/mr-btc
    MetricName: Heartbeat
    Statistic: SampleCount
    Period: 60
    EvaluationPeriods: 2
    Threshold: 1
    ComparisonOperator: LessThanThreshold
    TreatMissingData: breaching        # no data = something is wrong
    AlarmActions:
      - !Ref OnCallTopic
```

`TreatMissingData: breaching` is the key line: silence counts as failure. This pattern is called a **dead man's switch** — the alarm fires unless something keeps proving it is alive.

---

## 6. Alerting that people trust

An alert should wake someone only when a human must act now. Too many alerts train people to ignore them (**alert fatigue**), and the one that matters gets missed.

| Alert | Condition (example) | Severity | First action |
|---|---|---|---|
| Feed stale | No update for 10 s during trading hours | Page | Confirm strategy stopped quoting |
| Reject spike | Reject ratio > 10% over 2 min | Page | Check for bad prices or throttling |
| Daily loss limit hit | Kill switch tripped | Page | Follow the kill-switch runbook |
| Heartbeat missing | No heartbeat for 2 min | Page | Check task status, reconcile |

A Prometheus alerting rule for the reject spike:

```yaml
groups:
  - name: trading
    rules:
      - alert: RejectRateHigh
        expr: rate(rejects_total[2m]) / rate(orders_sent_total[2m]) > 0.10
        for: 1m
        labels:
          severity: page
        annotations:
          summary: "{{ $labels.strategy }} reject ratio above 10%"
          runbook: "https://wiki.example.internal/runbooks/reject-spike"
```

Every alert links to a **runbook** (section 10); `for:` stops one noisy sample from paging anyone; alert on **symptoms that cost money**, not every internal cause. And alerts are for humans — **automatic controls** (risk checks, kill switch) must never wait for someone to read a message at 3 a.m.

---

## 7. Pre-trade risk checks

**Pre-trade risk** runs on every order before it leaves your system. It is the cheapest place to stop a bug, because a rejected order costs nothing. Standard checks:

- **Max order size** — fat-finger quantities, unit bugs (contracts vs coins).
- **Max notional** (`qty × price`) — a large money value even at small quantity.
- **Price collar** — typos, decimal errors, stale reference prices.
- **Position limit** — positions building beyond plan.
- **Order rate limit** — runaway loops, exchange bans.
- **Symbol whitelist** — trading something the strategy should never touch.

A compact checker with a **token bucket** for the rate limit: the bucket holds up to `burst` tokens, refills at `rate` tokens per second, and each order spends one.

```python
from dataclasses import dataclass


@dataclass
class Limits:
    max_qty: float = 2.0             # BTC per order
    max_notional: float = 100_000    # USD per order
    collar_pct: float = 0.02         # price must be within 2% of reference mid
    max_position: float = 5.0        # absolute BTC position
    max_orders_per_sec: float = 5    # token bucket rate
    burst: int = 10                  # token bucket size


class TokenBucket:
    def __init__(self, rate, burst):
        self.rate, self.burst = rate, burst
        self.tokens, self.last = float(burst), 0.0

    def allow(self, now):
        self.tokens = min(self.burst, self.tokens + (now - self.last) * self.rate)
        self.last = now

        if self.tokens >= 1:
            self.tokens -= 1

            return True

        return False


class PreTradeRisk:
    def __init__(self, limits: Limits):
        self.lim = limits
        self.bucket = TokenBucket(limits.max_orders_per_sec, limits.burst)

    def check(self, side, qty, price, mid, position, now):
        lim, errors = self.lim, []

        if qty <= 0 or qty > lim.max_qty:
            errors.append(f"qty {qty} outside (0, {lim.max_qty}]")

        if qty * price > lim.max_notional:
            errors.append(f"notional {qty * price:,.0f} > {lim.max_notional:,.0f}")

        if abs(price / mid - 1) > lim.collar_pct:
            errors.append(f"price {price} is {abs(price / mid - 1):.1%} from mid {mid}")

        new_pos = position + (qty if side == "BUY" else -qty)

        if abs(new_pos) > lim.max_position:
            errors.append(f"position would be {new_pos} (limit {lim.max_position})")

        if not errors and not self.bucket.allow(now):
            errors.append("order rate limit")

        return errors


risk = PreTradeRisk(Limits())
mid = 64_000.0
tests = [
    ("normal", "BUY", 0.5, 64_010, 1.0),
    ("fat finger qty", "BUY", 20.0, 64_010, 1.0),
    ("price typo", "SELL", 0.5, 6_400, 1.0),
    ("position limit", "BUY", 1.5, 64_000, 4.0),
]

for name, side, qty, px, pos in tests:
    errs = risk.check(side, qty, px, mid, pos, now=0.0)
    print(f"{name:15s} -> {'OK' if not errs else 'REJECT: ' + '; '.join(errs)}")

# A runaway loop: 30 orders in the same second
accepted = sum(not risk.check("BUY", 0.01, 64_000, mid, 0.0, now=1.0) for _ in range(30))
print("runaway loop: accepted", accepted, "of 30 in one second")
```

```text
normal          -> OK
fat finger qty  -> REJECT: qty 20.0 outside (0, 2.0]; notional 1,280,200 > 100,000; position would be 21.0 (limit 5.0)
price typo      -> REJECT: price 6400 is 90.0% from mid 64000.0
position limit  -> REJECT: position would be 5.5 (limit 5.0)
runaway loop: accepted 10 of 30 in one second
```

Why exactly 10 in the runaway loop? The "normal" order at `t=0` spent one token (9 left). By `t=1` the bucket refilled `1 s × 5/s = 5` tokens but is capped at the burst size, so it holds 10. Ten orders pass, twenty are blocked.

Design details that matter:

- **Count open orders in the position check.** The code above checks the position after *this* order, but if three buy orders of 2 BTC are already resting, a fourth could make the worst case far bigger. Production checks use `position + open buys` and `position − open sells`.
- **The reference price for the collar must itself be fresh.** A collar against a stale mid approves stale prices.
- **Limits live in audited config**, not constants a strategy developer edits in the same pull request.
- **Risk runs synchronously in the order path.** A check that runs "eventually" is monitoring, not risk control.

---

## 8. Post-trade controls: loss limits and drawdown

Pre-trade checks look at one order. A strategy can pass every check and still lose money steadily because its logic is wrong or the market regime changed. **Post-trade controls** watch the result:

- **Daily loss limit**: stop when today's PnL (realised + unrealised) falls below a threshold.
- **Max drawdown**: stop when equity falls a set amount below its running peak.
- **Position or margin drift**: stop when reconciliation (topic 37) finds an unexplained difference.

```python
import numpy as np

rng = np.random.default_rng(42)

# Minute-by-minute PnL (USD) of a strategy that breaks at minute 300
pnl_per_min = rng.normal(6.0, 40.0, size=600)
pnl_per_min[300:] += -30.0          # a bug or regime change bleeds money
equity = np.cumsum(pnl_per_min)

DAILY_LOSS_LIMIT = -2_000.0          # stop if today's PnL falls below this
MAX_DRAWDOWN = 2_500.0               # stop if equity falls this far from its peak

peak = np.maximum.accumulate(equity)
drawdown = peak - equity

loss_hit = np.argmax(equity <= DAILY_LOSS_LIMIT) if (equity <= DAILY_LOSS_LIMIT).any() else None
dd_hit = np.argmax(drawdown >= MAX_DRAWDOWN) if (drawdown >= MAX_DRAWDOWN).any() else None

print(f"peak equity {peak.max():8.0f} at minute {equity.argmax()}")
print(f"daily-loss stop at minute {loss_hit}, equity {equity[loss_hit]:8.0f}")
print(f"drawdown  stop at minute {dd_hit}, equity {equity[dd_hit]:8.0f}, drawdown {drawdown[dd_hit]:6.0f}")
print(f"without any stop, end-of-day equity {equity[-1]:8.0f}")
```

```text
peak equity     1430 at minute 292
daily-loss stop at minute 440, equity    -2018
drawdown  stop at minute 410, equity    -1081, drawdown   2512
without any stop, end-of-day equity    -6028
```

The strategy earned $1,430 by minute 292, then broke. The drawdown limit fired first (minute 410, equity −$1,081); the daily loss limit would have fired at minute 440; with no stop the day ends at −$6,028. Drawdown limits protect profits already made, daily limits cap the worst day — most desks use both.

Two cautions: these limits use **mark-to-market** PnL, so a stale feed means stale PnL; and a stop is **not free** — it can halt a strategy at the bottom of a normal dip. Set limits from the backtested and paper-traded drawdown distribution (topics 20 and 26), not from a round number.

---

## 9. The kill switch

A **kill switch** is the emergency brake: one action that stops a strategy, an account or the whole firm from trading. It must work when everything else is broken.

### What it does

1. **Block new orders** from the affected scope.
2. **Cancel all open orders**, ideally with the venue's cancel-all endpoint.
3. **Optionally flatten** positions — a policy decision, since flattening in a panic can cost more than holding.
4. **Stay tripped until a human resets it**, with a reason and an incident ticket.

### What triggers it

**Automatic** triggers: loss or drawdown limit breached; reject, order or message rate far above normal; unexplained reconciliation difference; feed stale while orders rest (cancel automatically, let a human decide on flattening). **Manual**: an operator presses a button, CLI or chat command.

```python
class FakeVenue:
    def __init__(self):
        self.open_orders = {"a1": 0.2, "a2": -0.1, "a3": 0.3}
        self.position = 0.8

    def cancel_all(self):
        n, self.open_orders = len(self.open_orders), {}

        return n

    def market_close(self):
        qty, self.position = -self.position, 0.0

        return qty


class KillSwitch:
    def __init__(self, venue, flatten=False):
        self.venue, self.flatten, self.tripped, self.reason = venue, flatten, False, None

    def allow_new_orders(self):
        return not self.tripped

    def trip(self, reason):
        if self.tripped:
            return  # idempotent: a second trigger changes nothing

        self.tripped, self.reason = True, reason
        print(f"KILL SWITCH: {reason}")
        print(f"  blocked new orders; cancelled {self.venue.cancel_all()} open orders")

        if self.flatten:
            print(f"  flatten: sent market order for {self.venue.market_close():+.1f} BTC")

    def reset(self, operator, ticket):
        # deliberately manual: a human must sign off with an incident ticket
        print(f"reset by {operator} ({ticket}); previous reason: {self.reason}")
        self.tripped, self.reason = False, None


ks = KillSwitch(FakeVenue(), flatten=True)
ks.trip("daily loss -2018 USD below limit -2000 USD")
ks.trip("order reject rate 40% > 10%")
print("new orders allowed?", ks.allow_new_orders())
ks.reset("alice", "INC-512")
print("new orders allowed?", ks.allow_new_orders())
```

```text
KILL SWITCH: daily loss -2018 USD below limit -2000 USD
  blocked new orders; cancelled 3 open orders
  flatten: sent market order for -0.8 BTC
new orders allowed? False
reset by alice (INC-512); previous reason: daily loss -2018 USD below limit -2000 USD
new orders allowed? True
```

### Making it survive failure

The kill switch inside the strategy process is the **first** layer, not the only one. If the process is hung, it cannot trip itself. Add layers that do not depend on it:

```text
 Layer 1  in-process switch          fastest; dies with the process
 Layer 2  separate risk/ops service  own credentials; can call cancel-all on the venue
 Layer 3  venue-side dead man's switch   orders auto-cancel if your heartbeats stop
 Layer 4  exchange web UI / phone    a human with a separate login
```

**Layer 3** is a venue feature: you send a heartbeat or set a countdown, and if it is not renewed the venue cancels your orders. As of late 2026, examples include Binance futures' auto-cancel countdown (`countdownCancelAll`), Bybit's disconnect-cancel-all (DCP) and Deribit's cancel-on-disconnect. Availability, scope (which products, which accounts) and parameters differ — read your venue's docs and **test it on testnet**.

**Test the kill switch regularly**, for example in paper every week and in live at a quiet moment with tiny size. A kill switch that has never been pulled is a hypothesis.

> **Interview angle:** "Design a kill switch." Cover scope (strategy/account/firm), actions (block, cancel, optional flatten), triggers (automatic and manual), independence from the failing process, idempotency, manual reset, and testing.

---

## 10. Incident runbooks and postmortems

When an alert fires at 3 a.m., nobody should be designing the response. A **runbook** is a short, tested checklist for one alert:

```text
RUNBOOK: Kill switch tripped (daily loss limit)
1. Confirm switch TRIPPED and 0 open orders on the venue UI.
2. Check the position; decide hold vs close with the risk owner.
3. Attach the last 2 h of logs and metrics to the incident ticket.
4. Find the cause: stale feed? reject spike? deploy in last 24 h?
5. Reset only with risk-owner sign-off; restart at reduced size.
```

Afterwards, write a **blameless postmortem**: timeline, impact, root cause, what detected it, what slowed the response, and action items with owners. "Blameless" means looking for missing controls, not someone to punish.

### The Knight Capital lessons, generically

From the SEC's description of the 2012 incident, several engineering lessons apply to any trading team:

| What happened (per the SEC order) | Control that would have helped |
|---|---|
| New code reached 7 of 8 servers; nobody verified the eighth | Automated, verified deployments; version reported by every host |
| A reused flag activated old dead code | Delete dead code; never repurpose flags or config keys |
| Orders kept flowing without regard to fills | Position and exposure limits in the order path |
| Automated emails flagged an error before the open but were not treated as alerts | Severity-tagged alerts with runbooks and owners |
| It took around 45 minutes to stop | A tested kill switch with clear authority to pull it |

---

## 11. Putting it together on AWS

A compact reference layout for one strategy on ECS:

```text
 +--------------- ECS task: mr-btc ----------------+
 | strategy -> risk -> OMS -> venue                |
 | kill switch    /metrics    heartbeat            |
 +------+-------------+-------------+--------------+
        |             | scrape      | EMF / PutMetricData
        v             v             v
  venue dead-man   Prometheus    CloudWatch alarms
  switch           + Grafana     (heartbeat missing)
                        \          /
                         v        v
                    SNS / on-call paging
                             |
                             v
       ops service (own role + own venue key): cancel-all
```

- The **ops service** holds a separate key with cancel rights, so it can stop trading even if the strategy's process or credentials are broken.
- Risk **limits live in a config store** (SSM Parameter Store or a reviewed git repo) with every change logged.
- **Logs** are structured JSON with strategy, symbol, client order id and image tag on every line.
- Dashboards and alerts are **code** in git, reviewed like the strategy.

---

## 12. Practice exercises

### Exercise 1 — Percentile from buckets

Using the histogram in section 4, estimate the p90 ack latency the way `histogram_quantile` does (linear interpolation inside a bucket).

**Answer:** The 900th of 1000 observations is needed. Cumulative counts: 896 at `le=0.025`, 992 at `le=0.05`, so it lies in the (0.025, 0.05] bucket, which holds 96 observations. Fraction into the bucket: (900 − 896) / 96 = 0.0417. Estimate: 0.025 + 0.0417 × (0.05 − 0.025) ≈ **0.0260 s (26 ms)**. Narrower buckets would give a more precise estimate.

### Exercise 2 — Token bucket by hand

Rate 5 orders/s, burst 10, bucket full at `t=0`. A loop sends 10 orders at `t=0`, then tries 10 more at `t=0.4`. How many of the second batch pass?

**Answer:** The first batch empties the bucket; in 0.4 s it refills 0.4 × 5 = **2** tokens, so 2 pass and 8 are rejected. Long-run, the loop can never average more than 5 orders/s.

### Exercise 3 — Spot the gap in the risk check

A strategy has `max_position = 5 BTC`, a current position of 1 BTC and three resting buy orders of 1.5 BTC each. It sends a fourth buy of 1.5 BTC. The check in section 7 compares `position + qty`. What does it decide, and what is the worst case?

**Answer:** `1 + 1.5 = 2.5 ≤ 5`, so it **approves**. But if all four orders fill, the position is 1 + 4 × 1.5 = **7 BTC**, over the limit. The fix: check `position + open buys + qty = 1 + 4.5 + 1.5 = 7 > 5` and reject.

### Exercise 4 — Which stop fires first?

Equity path in USD: start 0, rises to +3,000, then falls steadily to −1,000. Limits: daily loss −2,000, max drawdown 2,500. Which fires, and at what equity?

**Answer:** Drawdown reaches 2,500 when equity hits 3,000 − 2,500 = **+500**, so the drawdown stop fires first, while the day is still positive. The daily loss limit (−2,000) is never reached: equity bottoms at −1,000.

### Exercise 5 — Design the heartbeat alarm

Your bot publishes `Heartbeat` every 5 s. You want a page if it is silent for 2 minutes. What CloudWatch settings matter, and what is the single most common mistake?

**Answer:** Period 60 s, 2 evaluation periods, `SampleCount < 1`, and **`TreatMissingData: breaching`**. The common mistake is leaving missing data at the default (`missing`) or `notBreaching`: when the bot dies there is no data, so the alarm stays quiet exactly when it matters.

### Exercise 6 — Kill switch review (interview)

A teammate's kill switch is a function in the strategy that cancels orders one by one and then automatically resets after 5 minutes. List three problems.

**Answer:** (1) It lives only in the strategy process — if that hangs, it never runs; add an independent ops service and the venue's dead man's switch. (2) One-by-one cancels are slow and hit rate limits; use cancel-all. (3) Automatic reset resumes trading before anyone knows the cause; reset must be manual. Also: it must block new orders, not only cancel old ones.

---

## 13. Summary

- Assume bugs reach production; stack **pre-trade risk, rate limits, monitoring, kill switch and runbooks** so each layer catches what the previous missed.
- Monitor four layers: infrastructure, **market data freshness**, **order flow** (rate, rejects, latency) and **risk/PnL**.
- Latency is long-tailed: report **p50/p99/p99.9**, never averages.
- **Prometheus + Grafana** for trading metrics, **CloudWatch** for AWS resources; alarm on **silence** with a heartbeat and `TreatMissingData: breaching`.
- Every page links to a **runbook**; automatic controls never wait for a human.
- **Pre-trade checks**: size, notional, price collar, position including open orders, rate limit, whitelist.
- **Post-trade controls**: daily loss and drawdown limits on mark-to-market PnL.
- The **kill switch** blocks, cancels, optionally flattens, stays tripped until a human resets it, and has independent layers down to the venue.

### Key terms

| Term | Plain meaning |
|---|---|
| Tick-to-trade | Time from market data in to order out |
| Reject rate | Share of orders the venue refuses |
| Pre-trade risk | Checks every order must pass before it is sent |
| Price collar | Rejects prices too far from a reference price |
| Token bucket | Rate limiter that allows short bursts up to a cap |
| Daily loss limit | Stop trading when today's PnL falls below a level |
| Kill switch | One action that stops trading and cancels orders |
| Dead man's switch | Fires automatically unless regularly told "still alive" |
| Runbook | Step-by-step response for a specific alert |

### Further reading

- SEC, *In the Matter of Knight Capital Americas LLC* (2013 order) — a detailed, readable incident description.
- Prometheus documentation: *Metric types* and *Histograms and summaries*.
- Google, *Site Reliability Engineering* — chapters on monitoring and postmortem culture.

Next: **topic 39 — project: build an order book and matching engine in C++**.
