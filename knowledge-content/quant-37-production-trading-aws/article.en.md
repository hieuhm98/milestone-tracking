# Production Trading Systems on AWS

## 1. Why this matters: the 3 a.m. disconnect

Your mean-reversion bot has run on paper for a month. You switch it to live, go to sleep, and at 3:07 a.m. the exchange closes your WebSocket during a maintenance blip. What happens next depends on engineering, not on the strategy:

- Does the bot notice the feed is dead, or keep trading on a price that is two minutes old?
- When it reconnects, does it know one of its resting buy orders filled while it was blind?
- When an order request timed out, did it retry and accidentally buy **twice**?
- When ECS restarted the container, did the new copy start trading before the old one stopped?

A backtest never asks these questions; production asks all of them. You already know Docker, ECS, IAM and Secrets Manager from the AWS and DevOps courses — this topic is about what is **different** when the service you deploy can lose money on every bug.

> **Not investment advice.** Everything here is engineering. Never run real money without risk limits and a kill switch (next topic).

---

## 2. The live trading pipeline

Every live trading system, from a one-person crypto bot to a bank's equities desk, has the same chain:

```text
 Exchange WebSocket / multicast
            |
            v
 +---------------------+  normalised book/trades  +-------------------+
 | Market data handler |------------------------->| Strategy          |
 | (parse, gap check)  |                          | (signal -> orders)|
 +---------------------+                          +---------+---------+
                                                            | order intents
                                                            v
                                                  +-------------------+
                                                  | Pre-trade risk    |
                                                  | (limits, collars) |
                                                  +---------+---------+
                                                            v
 +---------------------+   execution reports      +-------------------+
 | Positions & PnL     |<-------------------------| OMS / EMS         |
 +---------------------+                          +---------+---------+
                                                            | REST / WS / FIX
                                                            v
                                                        Exchange
```

| Component | Job | Typical failure |
|---|---|---|
| **Market data handler** | Connect, parse, detect sequence gaps, rebuild the book | Silent stale feed |
| **Strategy** | Turn market state into desired orders | Acts on stale data |
| **Pre-trade risk** | Check every order against limits before it leaves | Bypassed "just for this deploy" |
| **OMS** (Order Management System) | Own every order's state: sent, acked, filled, cancelled | Loses track of an order after a timeout |
| **EMS** (Execution Management System) | Decide *how* to execute: venue, order type, slicing | Wrong venue or size |
| **Position keeper** | Positions, cash and PnL from fills | Drifts from the exchange's view |

In a small system the OMS and EMS are one module. The key rule: the strategy never talks to the exchange directly; every order passes through risk, every fill flows back to the position keeper — topic 12's events, now crossing real networks.

> **Interview angle:** "Draw the architecture of a trading system" is a classic opener. Draw this chain, then explain what happens at each arrow when the network drops.

---

## 3. The OMS and the order state machine

An order is not simply "placed". It moves through states, some of which you only learn later from the exchange:

```text
            ack                  fill (part)            fill (rest)
 PENDING_NEW ----> NEW ----------> PARTIALLY_FILLED -----------> FILLED
     |              |                    |
     | reject       | cancel req         | cancel req
     v              v                    v
  REJECTED     PENDING_CANCEL --------> CANCELED
                    |  (a fill can still arrive here!)
                    +------------------> FILLED
```

Two surprises: **a cancel is a request, not a fact** (until confirmed the order can still fill, so `PENDING_CANCEL -> FILLED` is legal), and **`PENDING_NEW` is the dangerous state** — sent, but you don't know if the exchange has it (sections 8–9).

Encoding the allowed transitions makes impossible events loud:

```python
ALLOWED = {
    "PENDING_NEW": {"NEW", "REJECTED", "PARTIALLY_FILLED", "FILLED"},
    "NEW": {"PARTIALLY_FILLED", "FILLED", "PENDING_CANCEL"},
    "PARTIALLY_FILLED": {"PARTIALLY_FILLED", "FILLED", "PENDING_CANCEL"},
    "PENDING_CANCEL": {"CANCELED", "PARTIALLY_FILLED", "FILLED"},
}  # FILLED, CANCELED, REJECTED are terminal: nothing may follow


def apply(state: str, event: str) -> str:
    if event not in ALLOWED.get(state, set()):
        raise ValueError(f"illegal transition {state} -> {event}")

    return event


st = "PENDING_NEW"

for ev in ["NEW", "PARTIALLY_FILLED", "PENDING_CANCEL", "FILLED"]:
    st = apply(st, ev)

print("final:", st)

try:
    apply("FILLED", "CANCELED")
except ValueError as e:
    print("rejected:", e)
```

```text
final: FILLED
rejected: illegal transition FILLED -> CANCELED
```

An illegal transition means your view and the exchange's view have split: log, alert and reconcile (section 9). And an HTTP 200 on a cancel usually means only "accepted for processing" — the final state arrives on the execution stream.

---

## 4. Containerising the bot: Docker, ECS or EKS

A trading process is a long-running service with in-memory state and one connection per exchange account. Containers give a reproducible build (the same library versions as the backtest) and a standard way to restart.

```dockerfile
FROM python:3.12-slim
WORKDIR /app
COPY requirements.lock .
RUN pip install --no-cache-dir -r requirements.lock
COPY src/ ./src/
RUN useradd --uid 10001 bot
USER bot
# exec form: Python is PID 1 and receives SIGTERM directly
CMD ["python", "-m", "src.main"]
```

What matters more for trading than for a web app:

- **Pin everything**: a library upgrade can silently change your signals.
- **Exec-form `CMD`** so `SIGTERM` reaches your code, which must stop sending orders (section 10).
- **One strategy-account per task**, so one crash does not take down two strategies.
- **Image tag = git commit SHA**, written into every log line, so any fill traces back to the exact code.

**ECS vs EKS**: ECS suits a handful of bots run by one small team; EKS makes sense when a Kubernetes platform team already exists. For a latency-sensitive core, many teams prefer **ECS on EC2** (or plain EC2) over **Fargate**: you choose the instance type, can pin CPUs and use placement groups. For a strategy that trades every few minutes, Fargate is fine and simpler. Choose by latency budget, not fashion.

---

## 5. Placement and latency: choosing a region

Light in fibre travels roughly 200 km per millisecond, so crossing the Pacific costs tens of milliseconds each way before any software runs. Rule: **run where the matching engine is.**

Traditional exchanges (CME, Nasdaq) run in their own data centres, where you rent **colocation** racks; many crypto exchanges run in a public cloud region, where "close" means the same region or AZ. For crypto, much venue infrastructure is commonly reported to sit in **AWS Tokyo (`ap-northeast-1`)**, but exchanges rarely confirm this officially and it can change. Treat it as a hypothesis: run a small probe in two or three candidate regions, time a cheap authenticated request thousands of times, and compare **p50 and p99** (topic 10), not averages.

Other levers: compute-optimised instances with enhanced networking (not burstable `t`-family ones, whose CPU credits can run out mid-session), a **cluster placement group** if your own services talk on the hot path, and keeping notebooks, dashboards and bulk S3 writes off the trading host.

If you hold positions for hours, 150 ms is noise next to slippage; latency work pays off for market making and arbitrage.

---

## 6. Secrets: API keys done right

An exchange API key is **money**. Whoever holds it can trade your account — and if withdrawals are enabled, empty it.

| Do | Don't |
|---|---|
| Store keys in **AWS Secrets Manager** | Bake keys into the image or a `.env` in git |
| Let only the ECS **task role** call `secretsmanager:GetSecretValue` on that one ARN | Share one IAM role between research and trading |
| Create exchange keys with **trading on, withdrawals off** | Enable withdrawals "just in case" |
| **IP-whitelist** the key to your NAT gateway's Elastic IP | Leave the key usable from anywhere |
| Separate keys for paper and live; rotate on staff changes | `print(config)` at startup |

ECS can inject a secret as an env var through the task definition's `secrets` field, or your code can fetch and validate it at startup:

```python
import json


def load_exchange_keys(sm_client, secret_id: str) -> dict:
    """sm_client is boto3.client("secretsmanager") in production."""
    keys = json.loads(sm_client.get_secret_value(SecretId=secret_id)["SecretString"])
    missing = {"api_key", "api_secret"} - keys.keys()

    if missing:
        raise KeyError(f"secret {secret_id} lacks {sorted(missing)}")

    return keys


class StubSecretsManager:
    def get_secret_value(self, SecretId):
        return {"SecretString": json.dumps({"api_key": "AKxxxx", "api_secret": "s3cr3t"})}


keys = load_exchange_keys(StubSecretsManager(), "prod/mr-bot/binance")
print("loaded:", sorted(keys), "| key prefix:", keys["api_key"][:2] + "***")
```

```text
loaded: ['api_key', 'api_secret'] | key prefix: AK***
```

The stub stands in for AWS so the example runs offline, and injecting the client keeps the function testable.

> **Try it yourself:** Write the task role's IAM policy: one `Allow` for `secretsmanager:GetSecretValue` on the exact secret ARN (plus `kms:Decrypt` for a customer-managed KMS key). No wildcards.

---

## 7. Reconnection logic with backoff and jitter

Connections **will** drop: exchange maintenance, idle timeouts, scheduled daily disconnects, your own NAT gateway. Treat disconnect as a normal event with a tested path.

**Detect it.** A TCP connection can be dead without telling you. Watch for a **heartbeat timeout** (no message or pong within N seconds), **staleness** (BTC-perp with no trade for 30 seconds is suspicious) and **sequence gaps** in book updates (topic 32). While the feed is stale the strategy must **stop quoting** or cancel resting orders — trading on a stale book is how you sell at an old price.

**Reconnect politely.** Retrying in a tight loop hammers a struggling exchange and gets your IP or key rate-limited. Use **exponential backoff** — wait up to `base * 2**n` before attempt `n`, capped — with **jitter** (randomness), so a thousand clients do not reconnect in the same millisecond. "Full jitter" sleeps a uniform random time between 0 and the ceiling:

```python
import numpy as np

rng = np.random.default_rng(42)


def connect_with_backoff(connect, base=0.5, cap=30.0, max_attempts=10, sleep=lambda s: None):
    waited = 0.0

    for n in range(max_attempts):
        try:
            result = connect()
            print(f"attempt {n}: {result} after {waited:.2f}s of waiting")

            return result
        except ConnectionError as e:
            delay = rng.uniform(0, min(cap, base * 2 ** n))  # full jitter
            waited += delay
            print(f"attempt {n}: {e}, retry in {delay:.2f}s")
            sleep(delay)

    raise RuntimeError("giving up: page a human, strategy stays flat")


calls = {"n": 0}


def flaky_connect():  # fails 4 times, then works
    calls["n"] += 1

    if calls["n"] <= 4:
        raise ConnectionError("exchange unreachable")

    return "connected"


connect_with_backoff(flaky_connect)
```

```text
attempt 0: exchange unreachable, retry in 0.39s
attempt 1: exchange unreachable, retry in 0.44s
attempt 2: exchange unreachable, retry in 1.72s
attempt 3: exchange unreachable, retry in 2.79s
attempt 4: connected after 5.33s of waiting
```

`sleep` is injected so the test runs instantly; in production pass `time.sleep` (or `await asyncio.sleep` in async code).

**After reconnecting, don't just continue.** Reconnecting restores the pipe, not the state:

```text
reconnect -> resubscribe -> book snapshot -> replay buffered deltas
          -> query open orders, recent fills, positions (REST)
          -> reconcile (section 9) -> only then re-enable the strategy
```

> **Common misconception:** "We reconnected, so we're fine." Every fill during the gap was sent on a stream you weren't listening to. Unless you query for it, your position is wrong.

---

## 8. Idempotent orders: the client order id

The nastiest everyday bug: you send "BUY 0.5 BTC" and the request **times out**. Did the exchange get it? If not and you don't retry, you miss the trade. If it did and you retry, you own **1.0 BTC** — twice your intended risk.

The fix is to make each order **idempotent** (doing it twice has the same effect as once). Give each order intent a unique **client order id** — `newClientOrderId` on Binance, `orderLinkId` on Bybit, tag 11 `ClOrdID` in FIX — generated *before* the first send and reused on every retry. Venues let you **query by** that id, so after a timeout you can ask "do you have order X?", and they typically reject a duplicate id for an open order.

```python
import itertools


class FakeExchange:
    """Stores the order, but 'loses' the first reply (simulated timeout)."""

    def __init__(self):
        self.orders, self.drop_reply = {}, True

    def place(self, cid, side, qty):
        if cid not in self.orders:
            self.orders[cid] = (side, qty)

        if self.drop_reply:
            self.drop_reply = False
            raise TimeoutError("no response within 2s")

        return "NEW"

    def query(self, cid):
        return self.orders.get(cid)


_seq = itertools.count(1)


def new_cid(strategy: str, run_id: str) -> str:
    return f"{strategy}-{run_id}-{next(_seq):06d}"  # unique per order intent


def place_safely(ex, cid, side, qty):
    for attempt in range(3):
        try:
            return ex.place(cid, side, qty)
        except TimeoutError as e:
            print(f"attempt {attempt}: {e}; querying {cid}")

            if ex.query(cid) is not None:
                return "FOUND_AFTER_TIMEOUT"

    raise RuntimeError("order state unknown: halt and reconcile")


ex = FakeExchange()  # wrong: a fresh id on every retry

for attempt in range(2):
    try:
        ex.place(new_cid("mr", "r7"), "BUY", 0.5)
        break
    except TimeoutError:
        pass

print("naive retry -> orders on exchange:", len(ex.orders))

ex = FakeExchange()  # right: one id per intent, reused
print(place_safely(ex, new_cid("mr", "r7"), "BUY", 0.5))
print("safe retry -> orders on exchange:", len(ex.orders))
```

```text
naive retry -> orders on exchange: 2
attempt 0: no response within 2s; querying mr-r7-000003
FOUND_AFTER_TIMEOUT
safe retry -> orders on exchange: 1
```

Rules for the id:

- **Unique across restarts**: include a run id (deploy id or start time) or a counter persisted to disk. A counter that restarts at 1 after a crash collides with earlier ids.
- **Readable**: encode strategy and run, so you can tell which bot sent it.
- **Within the venue's format**: length and characters are limited (often around 36 characters) — check your venue's docs.
- **Journal before sending**: write "PENDING_NEW, id X" locally first, so after a crash the new process knows which ids to query.

> **Interview angle:** "Your order request times out. What do you do?" Strong answer: never blindly resend; query by client order id; if still unknown, stop new orders for that symbol and reconcile. Weak answer: "retry three times".

---

## 9. State reconciliation after a restart

After any restart or reconnect your process holds a *belief* about positions and open orders; the exchange holds the *truth*. **Reconciliation** compares the two and resolves every difference before the strategy trades again. The exchange is the source of truth for positions, balances and open orders; your journal explains *why*.

```python
def reconcile(local_pos, exch_pos, local_orders, exch_orders, tol=1e-9):
    """Exchange is the source of truth. Return a list of findings."""
    findings = []

    for sym in sorted(set(local_pos) | set(exch_pos)):
        mine, theirs = local_pos.get(sym, 0.0), exch_pos.get(sym, 0.0)

        if abs(mine - theirs) > tol:
            findings.append(("POSITION_MISMATCH", sym, mine, theirs))

    for cid in sorted(set(exch_orders) - set(local_orders)):
        findings.append(("UNKNOWN_OPEN_ORDER", cid, exch_orders[cid]))

    for cid in sorted(set(local_orders) - set(exch_orders)):
        findings.append(("LOCAL_ORDER_NOT_OPEN", cid, local_orders[cid]))

    return findings


# Snapshot written to disk before the crash
local_pos = {"BTCUSDT": 0.50, "ETHUSDT": -2.0}
local_orders = {"mr-r7-000041": "BUY 0.1 @ 63900", "mr-r7-000042": "SELL 0.1 @ 64100"}

# What the exchange REST API says after restart
exch_pos = {"BTCUSDT": 0.60, "ETHUSDT": -2.0}
exch_orders = {"mr-r7-000042": "SELL 0.1 @ 64100", "manual-1": "SELL 1.0 @ 70000"}

for f in reconcile(local_pos, exch_pos, local_orders, exch_orders):
    print(f)
```

```text
('POSITION_MISMATCH', 'BTCUSDT', 0.5, 0.6)
('UNKNOWN_OPEN_ORDER', 'manual-1', 'SELL 1.0 @ 70000')
('LOCAL_ORDER_NOT_OPEN', 'mr-r7-000041', 'BUY 0.1 @ 63900')
```

Read the story: order `000041` (BUY 0.1) is no longer open and BTC is 0.1 higher than we thought — it almost certainly **filled while we were down**. Confirm by fetching fills for that id, then book it locally. `manual-1` doesn't match our prefix: a human placed it in the exchange UI.

| Finding | Likely cause | Action |
|---|---|---|
| Position differs, explained by fills | Fills during downtime | Fetch fills, update local state, continue |
| Position differs, unexplained | Bug, manual trade, liquidation | **Halt the strategy**, alert a human |
| Unknown open order, our prefix | Crash after send, before journaling | Adopt or cancel it — pick one policy |
| Unknown open order, other prefix | A human or another bot on the account | Alert; never auto-cancel someone else's orders |
| Local order not open on exchange | Filled, cancelled or expired | Look up its final state by id |

Mature systems also reconcile **periodically** (say every minute) and alert on unexplained drift.

> **Common misconception:** "Our database is the truth because we stored every fill." It stores what *you received*. Messages get lost during disconnects; you are settled on the exchange's ledger.

---

## 10. Deploying without downtime (and without two bots)

Web services use rolling updates: start new copies, shift traffic, stop old ones. For a trading bot, **two copies running at once is a disaster**: both see the same signal, both send orders, and the position doubles. So "zero downtime" for trading means **short, controlled downtime with no overlap** — a minute flat is far cheaper than a duplicate.

### The old process stops cleanly

ECS stops a task by sending `SIGTERM`, waiting `stopTimeout` (30 s by default), then `SIGKILL`. Use that window:

```python
import os
import signal

stopping = False


def on_sigterm(signum, frame):
    global stopping
    stopping = True


signal.signal(signal.SIGTERM, on_sigterm)
ticks = 0

while not stopping:
    ticks += 1  # one pass of the event loop

    if ticks == 3:
        os.kill(os.getpid(), signal.SIGTERM)  # simulate ECS stopping the task

print(f"SIGTERM after {ticks} ticks -> block new orders, cancel all, save state, exit 0")
```

```text
SIGTERM after 3 ticks -> block new orders, cancel all, save state, exit 0
```

Whether to also **flatten** positions is a strategy choice: a daily strategy keeps them through a deploy.

### The new process waits its turn

1. **Singleton ECS settings**: `desiredCount: 1`, `minimumHealthyPercent: 0`, `maximumPercent: 100`, so ECS stops the old task before starting the new one. The rolling-update defaults (100% and 200%) would run both at once.
2. **A lease (leader lock)**, because settings get misconfigured and humans start tasks by hand. The bot must hold a renewable lease — e.g. a DynamoDB item written with a conditional update — before it may trade.

```python
class LeaseTable:
    """Stand-in for a DynamoDB item updated with a conditional write."""

    def __init__(self):
        self.item = None  # {"owner": str, "expires": float}

    def try_acquire(self, owner: str, now: float, ttl: float) -> bool:
        free = self.item is None or self.item["expires"] < now or self.item["owner"] == owner

        if free:
            self.item = {"owner": owner, "expires": now + ttl}

        return free


lease = LeaseTable()
print("t=0  old task  :", lease.try_acquire("task-old", now=0, ttl=10))
print("t=3  new task  :", lease.try_acquire("task-new", now=3, ttl=10))
print("t=8  old renews:", lease.try_acquire("task-old", now=8, ttl=10))
# old task is stopped at t=9 and stops renewing; its lease runs out at t=18
print("t=15 new task  :", lease.try_acquire("task-new", now=15, ttl=10))
print("t=19 new task  :", lease.try_acquire("task-new", now=19, ttl=10))
```

```text
t=0  old task  : True
t=3  new task  : False
t=8  old renews: True
t=15 new task  : False
t=19 new task  : True
```

A clean shutdown can delete the lease to shorten the gap. The holder must also **stop trading if it fails to renew**, or a network partition could leave two "leaders".

**When to deploy:** in quiet windows (outside equity hours; a low-volume hour for crypto), never on a big news day or mid-incident; canary on one small account first; keep the previous image ready for rollback.

> **Interview angle:** "How do you deploy a trading bot with no downtime?" Show you know the trap — rolling updates cause duplicate trading — then describe drain, cancel, hand over the lease, start.

---

## 11. Paper vs live environments

The code must be **identical** across environments; only configuration and keys change.

| Environment | Market data | Orders go to | Money | Purpose |
|---|---|---|---|---|
| Backtest | Historical files | Simulated fill model | None | Research |
| **Paper** (own simulator) | Live feed | Your simulated broker | None | Test live data handling |
| **Testnet / demo** | Venue's test market | Venue's test engine | Fake | Test the real API, auth, errors |
| Live, small | Live | Real venue | Real, capped | Prove execution |
| Live, full | Live | Real venue | Real | Production |

As of late 2026, examples include **Alpaca** paper trading (`paper-api.alpaca.markets`, keys separate from live), **Binance** Spot Testnet plus a Demo Trading mode for spot and futures, and **Bybit** testnet plus a separate demo-trading service. Hostnames, balances and features change — check the venue's current API docs. Test-market fills say little about real slippage.

Make environments impossible to confuse:

- Separate AWS accounts (or at least separate secrets and roles), so a paper task **cannot read** live keys.
- The environment name in every log line, dashboard title and alert.
- A startup check: with `env: live` the process refuses to start unless risk limits are loaded and the kill switch responds.

Promotion is a pipeline: backtest → paper for weeks → testnet → live at tiny size → scale up, comparing each step with what the backtest predicted for the same period.

---

## 12. Practice exercises

### Exercise 1 — Backoff by hand

With `base = 0.5 s`, `cap = 30 s` and full jitter, list the ceilings for attempts 0–7. What is the **longest** total wait over those 8 failed attempts, and the expected total?

**Answer:** Ceilings `min(30, 0.5 * 2**n)`: 0.5, 1, 2, 4, 8, 16, 30, 30 s. Each sleep is uniform between 0 and its ceiling, so the maximum total is 0.5 + 1 + 2 + 4 + 8 + 16 + 30 + 30 = **91.5 s** and the expected total is half, **45.75 s**. In section 7's run the first four sleeps (0.39, 0.44, 1.72, 2.79 s) are each under their ceiling.

### Exercise 2 — Spot the bug

```python
def place_with_retry(ex, side, qty):
    for attempt in range(3):
        try:
            return ex.place(new_cid("mr", "r7"), side, qty)
        except TimeoutError:
            continue
```

**Answer:** The id is generated **inside** the loop, so every retry is a new order — section 8's naive run ended with two. Generate it once before the loop and query by it after a timeout.

### Exercise 3 — Read a reconciliation

After a restart you see `('POSITION_MISMATCH', 'ETHUSDT', -2.0, -3.5)`, no unknown orders, and no recent fills for your ids on ETH. What do you do?

**Answer:** The −1.5 ETH difference is **unexplained** by your fills: a manual trade, another process on the same key, or a liquidation. Halt the strategy (at least for ETH), alert a human, and do not "fix" it by trading 1.5 ETH automatically — with the cause unknown, an automatic fix can double the damage.

### Exercise 4 — Expected position

Snapshot: 0.50 BTC, open orders `000041` BUY 0.1 and `000042` SELL 0.1. While the bot was down, `000041` filled fully and `000042` filled 0.04. What should the exchange show?

**Answer:** 0.50 + 0.10 − 0.04 = **0.56 BTC**. `000041` reports `LOCAL_ORDER_NOT_OPEN` (final state FILLED). `000042` is still open with 0.06 left (PARTIALLY_FILLED); the ids match, but you must update its filled quantity from the exchange.

### Exercise 5 — ECS settings

A teammate sets `desiredCount: 1, minimumHealthyPercent: 100, maximumPercent: 200` for the bot. What happens on deploy?

**Answer:** ECS keeps the old task (100% healthy) and starts the new one beside it (up to 200%), so **two bots trade** one account for a while. Use `minimumHealthyPercent: 0, maximumPercent: 100`, and keep the lease as a second guard.

### Exercise 6 — Startup sequence (interview)

"Your bot restarted at 3 a.m. What does it do before its first order?"

**Answer:** Load config and check `env`; fetch secrets via the task role; acquire the lease (exit if held); connect market data and snapshot the book; query open orders, fills and positions; reconcile, halting on unexplained differences; confirm risk limits and the kill switch; then enable the strategy, ideally at reduced size.

---

## 13. Summary

- A live system is a chain: **market data → strategy → pre-trade risk → OMS/EMS → exchange**, with fills flowing back. Design for failure at every arrow.
- The **OMS** owns each order's state machine; a cancel is a request, not a fact.
- Containerise with pinned dependencies and exec-form `CMD`; **ECS** is usually enough, EC2 launch type when latency matters.
- Run **near the matching engine** and measure it; latency matters for market making, little for slow strategies.
- API keys live in **Secrets Manager**, read by a narrow **task role**, withdrawals off, IP-whitelisted.
- **Reconnect** with exponential backoff and jitter, detect stale feeds, resync after every reconnect.
- **Client order ids** make orders idempotent: generate once, journal, reuse, query after a timeout.
- **Reconcile** with the exchange after restarts and periodically; halt on unexplained differences.
- Never run **two copies**: singleton ECS settings plus a lease, and a `SIGTERM` handler.
- Paper, testnet and live run **the same code**; only config and keys differ.

### Key terms

| Term | Plain meaning |
|---|---|
| OMS | Component that tracks every order's lifecycle |
| EMS | Component that decides how and where to execute |
| Client order id | Your own unique id for an order, reused on retries |
| Idempotent | Doing it twice has the same effect as once |
| Reconciliation | Comparing local state with the exchange and fixing differences |
| Exponential backoff | Waiting longer after each failed retry |
| Lease / leader lock | A renewable lock that lets only one instance trade |

### Further reading

- AWS docs: *Amazon ECS deployment types* and *task definition parameters* (`stopTimeout`, `secrets`).
- Marc Brooker, *Exponential Backoff and Jitter* (AWS Architecture Blog).
- The FIX 4.4 specification sections on `ClOrdID` and order state changes.

Next: **topic 38 — monitoring, risk controls and the kill switch**, the safety net around everything built here.
