# The Quant Developer Role and the Road Ahead

## 1. Why this matters: the notebook that lost money

A quant researcher shows you a Jupyter notebook. A simple BTC-perpetual strategy, five years of hourly data, a **Sharpe ratio** (return divided by volatility, a "quality score" for returns) of 2.1. The team gives it a small amount of capital. Three weeks later it has lost money every week.

Nobody made an obvious mistake. But you find small gaps between the notebook and the real world:

- The notebook filled every order at the **mid price** (halfway between best bid and best ask). In reality the strategy paid the **spread** and a **taker fee** on every trade.
- The notebook used each bar's close to decide *and* to trade at that same close. Live, the decision arrives a few hundred milliseconds after the close, at a different price.
- The notebook ignored **funding payments** (the periodic payment between longs and shorts on a perpetual swap).
- At 3 a.m. the exchange WebSocket dropped for 40 seconds; the live process kept trading on its stale order book.

Every item on that list is an *engineering* problem. Closing those gaps — making research honest, making backtests realistic, making live trading robust — is the job of a **quant developer**.

This course takes you, a software engineer who knows APIs, AWS and DevOps, to the point where you can do that job. This topic explains the role, where it lives, what you already bring and how the course is laid out.

> **Not investment advice.** Everything in this course treats strategies as engineering and statistics exercises. A backtest is a hypothesis, not a promise, and real-money trading needs hard risk limits.

---

## 2. Who is who on a quant team

Titles vary by firm, but most systematic trading teams have the same four or five roles. Think of them as overlapping circles, not boxes.

| Role | Main question they answer | Typical output |
|---|---|---|
| **Quant researcher** | "Is there a predictable pattern, and how strong is it?" | Signals, models, internal research notes |
| **Trader** (or portfolio manager, PM) | "How much risk do we take, and when do we stop?" | Positions, risk decisions, PnL ownership |
| **Quant developer** | "How do we run this correctly, fast and safely, every day?" | Data pipelines, backtesters, trading systems, research libraries |
| **Platform engineer** | "Is the general infrastructure reliable?" | CI/CD, clusters, networking, internal tools |
| **Risk / operations** | "Are we inside our limits? Did every trade settle?" | Limit checks, reconciliations, reports |

A few things to notice:

- **The quant developer sits between research and production**: researchers want fast iteration, production wants correctness. You make both possible.
- **The line moves by firm.** In a small crypto fund one person may research, code and trade; in a bank it may mean C++ pricing libraries; in an HFT firm, shaving microseconds off a feed handler.
- **PnL** (profit and loss) is the shared language: "how does this change PnL or risk?"

> **Common misconception:** "A quant developer is a junior quant researcher." Not really. It is a distinct engineering career. Strong quant developers are valued exactly because they are better engineers than most researchers, while understanding enough statistics and markets to catch research mistakes.

---

## 3. What a quant developer actually builds

Here is the life of one trade, and the systems a quant developer might own along the way.

```text
 Exchanges / vendors
        |
        v
 [1] Market data ingestion  --->  [2] Storage (Parquet on S3, ClickHouse, kdb+)
        |                                   |
        |                                   v
        |                          [3] Research tooling (Python libraries, notebooks)
        |                                   |
        |                                   v
        |                          [4] Backtester (vectorized + event-driven)
        |                                   |
        v                                   v
 [5] Live strategy engine  <---- same strategy code, same parameters
        |
        v
 [6] Pre-trade risk checks ---> [7] Order management / execution ---> Exchange
        |                                   |
        v                                   v
 [8] Monitoring, PnL, alerts, kill switch   [9] Reconciliation with the exchange
```

| # | A typical task |
|---|---|
| 1 | Detect a **sequence gap** in an order-book feed and resync from a snapshot |
| 2 | Partition billions of trades by date and symbol so queries take seconds |
| 3 | Give researchers a tested **as-of join** of quotes to trades |
| 4 | Add fees, spread and latency to the fill model so backtests stop being optimistic |
| 5 | Run the signal live through the same code path as the backtest |
| 6 | Reject any order above the maximum size or outside a price band |
| 7 | Slice a large order to reduce **market impact** (moving the price against yourself) |
| 8 | Alert on p99 latency or position size; build the **kill switch** |
| 9 | After a restart, compare positions and open orders with the exchange |

Much of this is ordinary backend work: queues, databases, retries, idempotency, dashboards. The difference is the cost of a bug: a web bug shows an error page; an order-path bug can send thousands of orders in seconds.

---

## 4. Where quant developers work: firm types

| Firm type | What they do | Typical horizon | Typical stack |
|---|---|---|---|
| **Proprietary (prop) trading firm** | Trades its own money; no outside clients | Microseconds to days | C++ (or Rust) for latency, Python for research |
| **Market maker** | Quotes both buy and sell prices, earns the spread, manages inventory | Microseconds to seconds | C++, FPGAs at the extreme, heavy networking |
| **Systematic hedge fund** | Manages outside capital with models; often many strategies | Minutes to months | Python, C++, large research clusters |
| **Multi-manager platform** | Many semi-independent teams ("pods") under one risk framework | Varies by pod | Varies; strong central risk and data teams |
| **Bank (sell-side)** | Makes markets for clients, prices derivatives, manages risk | Intraday to years | C++ pricing libraries, Python, Java, kdb+/q |
| **Crypto fund / trading firm** | Trades crypto spot, perpetuals, options on many venues | Milliseconds to weeks | Python, Rust, C++, Go; lots of WebSocket and REST APIs |
| **Crypto exchange** | Runs the matching engine and market data itself | Microseconds (engine) | C++, Rust, Java, Go |

You will see names such as Jane Street, Citadel Securities, Optiver and IMC (market makers) or Two Sigma and D. E. Shaw (systematic funds). What matters is matching *your* strengths to the firm type:

- **Cloud, data and distributed systems** → systematic funds and crypto firms; their data platforms look like modern data engineering on AWS.
- **Low-level performance** → market makers and HFT prop firms: C++, CPU caches, kernel-bypass networking (topics 5–10).
- **Correctness, pricing maths, large codebases** → banks, which often use kdb+/q for tick data.

> **Try it yourself:** Compare three quant developer job posts from different firm types: the languages and latency words ("microsecond", "real-time") reveal the firm type.

---

## 5. Time horizons: HFT vs mid-frequency vs low-frequency

"How long do you hold a position?" changes everything about the engineering.

| | **High-frequency (HFT)** | **Mid-frequency** | **Low-frequency** |
|---|---|---|---|
| Holding period | Microseconds to seconds | Minutes to days | Days to months |
| Edge comes from | Speed, queue position, microstructure | Short-term statistical patterns, flows | Factors, trends, fundamentals, risk premia |
| Latency budget | Microseconds (sometimes less) | Milliseconds to seconds | Seconds to minutes are fine |
| Where it runs | **Colocated** servers inside the exchange's data centre | Colocation or cloud near the exchange | Cloud is usually fine |
| Language | C++, Rust, FPGA | Python + C++/Rust hot paths | Mostly Python |

Rule of thumb: **the shorter the horizon, the more the edge is engineering; the longer, the more it is research.** A daily strategy does not care about 50 microseconds vs 500 milliseconds. A market maker 50 microseconds slower than its rival gets "picked off": it trades exactly when its quotes are stale.

> **Common misconception:** "Quant trading means HFT." HFT is a small, specialised part of the industry. Most quant capital runs at mid and low frequency, where cloud infrastructure, data engineering and Python are central — exactly your current strengths.

---

## 6. The strategy lifecycle: research → backtest → paper → live

Every strategy goes through the same funnel. Each gate exists to catch a different kind of mistake.

```text
  Idea  -->  Research  -->  Backtest  -->  Paper trading  -->  Live (small)  -->  Live (scaled)
   |           |               |                |                   |                 |
   |      "is there a     "would it have    "does the live     "does it make      "does it still
   |       pattern?"       made money,       pipeline match     money with real    work at size?
   |                       after costs?"     the backtest?"     fills?"            is it decaying?"
   v
 Most ideas die here, and that is healthy.
```

| Stage | What happens | Typical failure it catches |
|---|---|---|
| **Research** | Is the effect larger than noise, and stable across periods? | A pattern that is pure luck (data snooping) |
| **Backtest** | Simulated trading with realistic costs, fills and timing | Look-ahead bias, ignored fees, unrealistic fills |
| **Paper trading** | Live code on live data, no real orders (or an exchange **testnet**) | Bugs in the live data path, timing differences |
| **Live, small** | Real orders, small size, strict limits | Real slippage, rejects, rate limits |
| **Live, scaled** | More capital, watched for decay | Market impact, **capacity** limits, crowding |
| **Retirement** | The edge has gone; switch it off deliberately | Strategies that run on out of habit |

Your job is to make each stage *trustworthy*: research tools that make the wrong thing hard (a join that cannot look into the future), a backtester that runs the **same strategy code** as production, paper and live environments that differ only in credentials and size (like staging vs production), and monitoring that compares live results with the backtest so decay is noticed in weeks, not quarters.

> **Interview angle:** "Walk me through how a strategy goes from idea to production" is a common question. A strong answer names the gates above, says what each one catches, and mentions that the backtest and live engine should share code.

---

## 7. A tiny example: from notebook to honest backtest

Let us make the lifecycle concrete with a few lines of Python. We simulate four years of daily prices as a **random walk** (each day's return is random, so there is no real pattern to find), then test a classic rule: hold the asset when its 10-day average is above its 50-day average.

Two details make this an *honest* backtest even though it is tiny:

1. `shift(1)`: today's signal is only used for **tomorrow's** return. Without it, we would trade on information we did not have yet — **look-ahead bias**.
2. A cost of 10 **basis points** (1 bp = 0.01%, so 10 bp = 0.10%) is charged every time the position changes, standing in for fees, spread and slippage.

```python
import numpy as np
import pandas as pd

rng = np.random.default_rng(42)

# 1) "Research": 4 years of simulated daily prices (a random walk: no real edge).
n = 252 * 4
returns = pd.Series(rng.normal(0.0002, 0.01, n))
price = 100 * (1 + returns).cumprod()

# 2) "Backtest": long when the 10-day average is above the 50-day average.
fast = price.rolling(10).mean()
slow = price.rolling(50).mean()
position = (fast > slow).astype(float).shift(1).fillna(0)  # trade on the NEXT bar

gross = position * returns
trades = position.diff().abs().fillna(0)  # 1 every time we enter or exit
cost_per_trade = 0.0010  # 10 bps: fee + half spread + slippage, a rough guess
net = gross - trades * cost_per_trade

def sharpe(r):
    return np.sqrt(252) * r.mean() / r.std()

print(f"trades:          {int(trades.sum())}")
print(f"gross Sharpe:    {sharpe(gross):.2f}")
print(f"net Sharpe:      {sharpe(net):.2f}")
print(f"gross total ret: {(1 + gross).prod() - 1:.2%}")
print(f"net total ret:   {(1 + net).prod() - 1:.2%}")
```

```text
trades:          31
gross Sharpe:    -0.79
net Sharpe:      -0.87
gross total ret: -28.15%
net total ret:   -30.35%
```

What to take away:

- On data with no pattern, a reasonable-sounding rule lost money. Another seed might have made money — by luck. Hence topics 14 (hypothesis testing) and 35 (overfitting).
- Costs only make things worse; a frequent trader needs a large edge per trade.
- `sqrt(252)` **annualises** a daily Sharpe ratio (there are about 252 trading days in a US equity year). Crypto trades every day, so a daily crypto Sharpe is usually annualised with `sqrt(365)`. Topic 26 covers this properly.

> **Try it yourself:** Remove `.shift(1)` and run again. The gross Sharpe improves from -0.79 to -0.47 although the rule got no smarter: the moving averages now include today's close, so the position partly "knows" today's return. That is look-ahead bias in one line.

---

## 8. What you already bring from web, AWS and DevOps

You are not starting from zero. A lot of quant development is ordinary good engineering applied under stricter constraints.

| You already know | Where it shows up in quant development |
|---|---|
| REST APIs, WebSockets, auth | Exchange APIs: REST for orders, WebSocket streams for market data, API keys with signatures |
| Queues, Kafka, SQS | Event-driven trading systems, market-data fan-out (topic 12) |
| Databases, indexing, SQL | Tick databases, as-of joins, columnar storage (topics 3 and 33) |
| Docker, ECS/EKS, CI/CD | Deploying strategies and data collectors, reproducible research environments |
| S3, Athena, Glue | Parquet data lakes for years of market data |
| AWS Batch, Step Functions, Spot | Parameter sweeps and distributed backtests (topic 36) |
| Monitoring, alerting, on-call | Latency, gaps, PnL and position dashboards; incident runbooks; kill switches (topic 38) |
| Idempotency, retries, backoff | Client order IDs, reconnect logic, state reconciliation after restart (topic 37) |

What is genuinely new: fast numeric Python (topics 2–4), C++/Rust and low-latency systems (5–12), probability and statistics to tell an edge from noise (13–20), market structure and products (21–27), strategy families (28–31) and trading infrastructure (32–38).

> **Common misconception:** "I need a PhD in maths first." A quant *developer* needs working statistics — expected value, variance, correlation, regression, hypothesis tests — and the habit of checking numbers. That is what phase 2 teaches.

---

## 9. The roadmap of this course

The course has 40 topics in six phases. The order is deliberate: start with what is closest to your current skills, so you always have a solid footing for the next step.

```text
Phase 1  Systems & language foundation      topics 01-12
         Python speed (NumPy, pandas/Polars, Numba) -> C++ -> Rust -> memory & cache
         -> SIMD -> concurrency & lock-free -> networking -> protocols -> event-driven design

Phase 2  Applied mathematics & statistics   topics 13-20
         probability -> statistics & tests -> linear algebra -> regression
         -> optimisation -> time series -> ARIMA/GARCH -> Monte Carlo

Phase 3  Markets & quantitative finance     topics 21-27
         equities & futures -> options & Greeks -> crypto perpetuals -> order book
         -> execution costs -> performance metrics -> risk (VaR, Kelly)

Phase 4  Strategies & financial ML          topics 28-31
         momentum vs mean reversion -> stat arb & cointegration
         -> market making (Avellaneda-Stoikov) -> ML ideas from Lopez de Prado

Phase 5  Infrastructure & operations on AWS topics 32-38
         market data -> storage -> backtester design -> pitfalls -> distributed backtests
         -> production trading -> monitoring & kill switch

Phase 6  Portfolio projects                 topics 39-40
         C++ order book + matching engine; event-driven backtester + paper trading on AWS
```

Each topic goes: real situation, intuition, definition, example by hand, runnable code, pitfalls, interview angle, exercises. The two final projects are built to show on GitHub.

---

## 10. How to study: books, sites and a weekly rhythm

### Core resources

| Resource | What it is good for |
|---|---|
| Ernest Chan, *Quantitative Trading* | A readable start: backtesting and sizing simple strategies (phases 3–4) |
| Ernest Chan, *Algorithmic Trading* | Mean reversion, momentum, pairs, and what goes wrong (phase 4) |
| Marcos López de Prado, *Advances in Financial Machine Learning* | Labelling, cross-validation, backtest overfitting (topic 31) |
| **QuantStart** (website) | Backtesting architecture, event-driven design, time series |
| **QuantConnect** and its open-source engine **LEAN** | A real event-driven backtest and live engine you can read and run (topic 34) |

Read the chapter that matches your current topic, and reproduce at least one result in your own code.

### A weekly rhythm that works

- **1–2 topics per week** alongside a full-time job (40 topics ≈ 5–9 months).
- Run every code block yourself and do the exercises *before* reading the answers.
- Keep a **research journal** (a Git repo of notebooks and notes): "I tried X, it failed because of Y, so I did Z" is great interview material.
- From phase 3 on, grow a **side project**: data collector, then backtester, then paper trading. By topic 40 it is your portfolio project.

> **Try it yourself:** Create a repository called `quant-lab` today with three folders: `data/`, `research/`, `engine/`. Every code block in this course can live there.

---

## 11. Interview expectations and two worked puzzles

Quant developer interviews usually mix four things. The weight depends on the firm type from section 4.

| Area | What it looks like | Course topics |
|---|---|---|
| **Coding** | DSA in C++ or Python; sometimes "implement an order book" | DSA course, topics 5, 39 |
| **C++/systems** | Memory, cache, move semantics, concurrency, lock-free queues, networking | Topics 5–12 |
| **Probability & statistics** | Expected values, conditional probability, simple games | Topics 13–14 |
| **Markets & design** | "Design a market-data system", "what can go wrong live" | Phases 3 and 5 |

Most probability puzzles yield to two tools: **expected value** (the probability-weighted average outcome) and **conditioning on the first step**. Two classics:

### Puzzle 1 — HT vs HH

*You flip a fair coin until you see two heads in a row (HH). On average, how many flips does it take? What about heads then tails (HT)?*

Intuition says they are equal. They are not.

**HT.** First wait for an H: on average 2 flips (each flip is H with probability 1/2, and a wait for a probability-p event takes 1/p tries). After an H, every further flip is either T (done) or H (still "have an H", nothing lost). So you again wait on average 2 flips for a T. Total: `2 + 2 = 4`.

**HH.** Let `E` be the expected number of flips from the start, and `E_H` the expected number when the last flip was H.

- From the start: one flip, then you are in state H (prob 1/2) or back at the start (prob 1/2): `E = 1 + 0.5·E_H + 0.5·E`.
- From state H: one flip, then you are done (prob 1/2) or back at the start (prob 1/2): `E_H = 1 + 0.5·0 + 0.5·E`.

Substitute: `E = 1 + 0.5·(1 + 0.5·E) + 0.5·E = 1.5 + 0.75·E`, so `0.25·E = 1.5` and `E = 6`.

The difference: when you are waiting for HH and a T arrives, you lose all progress. When you are waiting for HT and an H arrives, you keep your progress.

### Puzzle 2 — The re-roll game

*You roll a fair die and are paid the face value in dollars. After the first roll you may choose to re-roll once, and then you must accept the second roll. What is the fair price of this game?*

A second roll is worth `(1+2+3+4+5+6)/6 = 3.5` on average. So keep the first roll if it beats 3.5 (that is, 4, 5 or 6), and re-roll if it is 1, 2 or 3.

`EV = P(keep)·E[face | keep] + P(re-roll)·3.5 = (3/6)·(4+5+6)/3 + (3/6)·3.5 = 0.5·5 + 0.5·3.5 = 4.25`.

This "compare with the value of continuing" idea is the same logic used in optimal stopping and in pricing American options.

### Check both by simulation

Saying "and here is how I would check it" impresses interviewers. Simulation is a quant developer's superpower.

```python
import numpy as np

rng = np.random.default_rng(42)

def flips_until(pattern, rng):
    last2 = ""
    n = 0
    while True:
        n += 1
        last2 = (last2 + ("H" if rng.random() < 0.5 else "T"))[-2:]
        if last2 == pattern:
            return n

for pattern in ["HT", "HH"]:
    trials = [flips_until(pattern, rng) for _ in range(100_000)]
    print(f"{pattern}: average flips = {np.mean(trials):.3f}")

# Dice game: roll once, you may re-roll once; you are paid the final face value.
first = rng.integers(1, 7, size=1_000_000)
second = rng.integers(1, 7, size=1_000_000)
final = np.where(first >= 4, first, second)  # keep 4, 5, 6; re-roll 1, 2, 3
print(f"dice game: simulated EV = {final.mean():.4f}  (exact 4.25)")
```

```text
HT: average flips = 4.000
HH: average flips = 5.979
dice game: simulated EV = 4.2503  (exact 4.25)
```

Notice the two styles: a plain Python loop for the coin (clear but slow) and one vectorized NumPy expression for a million dice games (fast). Topic 2 explains the difference.

> **Interview angle:** When you solve a puzzle, say your plan out loud ("I'll define the expected number of flips from each state"), check the answer with a sanity bound (HH must take at least 2 flips), and offer a simulation. Interviewers grade the process as much as the number.

---

## 12. Practice exercises

### Exercise 1 — Name the role

For each task, say which role on a quant team most likely owns it: (a) deciding to halve the risk of a strategy after a bad month; (b) testing whether order-flow imbalance predicts the next 5-second return; (c) making the backtester charge maker/taker fees per venue; (d) upgrading the Kubernetes cluster that runs research notebooks.

**Answer:** (a) Trader / portfolio manager — a risk and capital decision. (b) Quant researcher — a statistical question about a signal. (c) Quant developer — making the simulation realistic. (d) Platform engineer — general infrastructure (in a small firm, the quant developer may do this too).

### Exercise 2 — Match horizon to engineering

A strategy rebalances a portfolio of 300 stocks once per day, just before the close. A teammate proposes rewriting its order path in C++ with kernel-bypass networking. Is that a good use of time? What would you improve instead?

**Answer:** Probably not. A daily strategy's edge does not depend on microseconds; a few hundred milliseconds of latency changes almost nothing. Better investments: data quality (corporate actions, survivorship-free universe), realistic cost modelling, execution quality (for example, using the closing auction or a VWAP-style algorithm), and monitoring live results against the backtest.

### Exercise 3 — Which gate catches it?

For each problem, name the lifecycle stage most likely to catch it first: (a) the strategy used tomorrow's close to decide today's trade; (b) the live process parses a timestamp field differently from the historical data loader; (c) real fills are 3 bps worse than the backtest assumed; (d) the pattern only existed in 2020–2021.

**Answer:** (a) Backtest (by construction or code review). (b) Paper trading — the first run of the live data path. (c) Live, small — paper fills are still simulated, only real fills show real slippage. (d) Research — a stability check across sub-periods.

### Exercise 4 — Compute an expected value by hand

You may roll a fair die up to **three** times; after each of the first two rolls you can stop and take the face value. What is the game worth? (Hint: you already know the value of a two-roll game.)

**Answer:** With two rolls left the game is worth 4.25 (puzzle 2). So on the first of three rolls, keep the face only if it beats 4.25: keep 5 or 6, otherwise continue. `EV = (2/6)·(5+6)/2 + (4/6)·4.25 = (1/3)·5.5 + (2/3)·4.25 = 1.8333 + 2.8333 = 4.6667`, i.e. 14/3 ≈ 4.67.

### Exercise 5 — Simulate it

Write a NumPy simulation for Exercise 4 with `default_rng(42)` and one million games. What do you get?

**Answer:**

```python
import numpy as np

rng = np.random.default_rng(42)
n = 1_000_000
r1, r2, r3 = (rng.integers(1, 7, size=n) for _ in range(3))
two_roll = np.where(r2 >= 4, r2, r3)       # optimal play with two rolls left
three_roll = np.where(r1 >= 5, r1, two_roll)
print(f"{three_roll.mean():.4f}  exact {14/3:.4f}")
```

```text
4.6661  exact 4.6667
```

### Exercise 6 — Spot the bug

A colleague writes `position = (fast > slow).astype(float)` and then `pnl = position * returns`, where `returns[t]` is the return from close `t-1` to close `t`. What is wrong, and what is the one-line fix?

**Answer:** The position at time `t` is computed from prices that include close `t`, and it is then applied to the return that *ends* at close `t` — the strategy profits from a move it could only know about afterwards. Fix: `position = (fast > slow).astype(float).shift(1)`, so the position decided at close `t-1` earns the return from `t-1` to `t`.

### Exercise 7 — Interview: why should we hire you?

You come from web and AWS, not finance. In three points, tell a systematic crypto fund what you bring.

**Answer (one good version):** (1) Reliable distributed systems: WebSocket collectors with reconnect and backoff, idempotent APIs, queues — what market-data and order paths need. (2) Research at scale on AWS: Parquet on S3, Batch/Spot sweeps, reproducible containers, cost control. (3) Production discipline — monitoring, runbooks, safe deploys — plus enough statistics and market structure to catch look-ahead bias and ignored costs.

---

## 13. Summary

- A **quant developer** turns research into correct, fast, safe production systems: data pipelines, storage, research tools, backtesters, execution, risk and monitoring.
- The role sits between the **quant researcher** (finds patterns) and the **trader/PM** (owns risk and PnL); its shape depends on the **firm type**.
- The **holding horizon** decides the engineering: HFT is a latency game in C++/Rust, mid-frequency mixes Python and fast hot paths, low-frequency is mostly research and data quality.
- Every strategy passes the **research → backtest → paper → live** funnel; each gate catches different mistakes, and sharing code between backtest and live removes a whole class of bugs.
- Your web/AWS/DevOps background already covers APIs, queues, cloud data, deployment and monitoring.
- Interviews mix coding, C++/systems, probability puzzles and design; solve puzzles with expected value and conditioning, then simulate.

### Key terms

| Term | Plain meaning |
|---|---|
| Quant developer | Engineer who builds the research, data and trading systems of a quant team |
| Quant researcher | Person who looks for statistical patterns and turns them into signals |
| PnL | Profit and loss: how much money a strategy made or lost |
| Sharpe ratio | Average return divided by its volatility, usually annualised |
| Basis point (bp) | 0.01%; 10 bp = 0.10% |
| Look-ahead bias | Using information in a backtest that was not available at decision time |
| Paper trading | Running the live system on live data without real money (or on a testnet) |
| HFT | High-frequency trading: holding periods of microseconds to seconds |
| Colocation | Placing your servers inside the exchange's data centre to cut latency |
| Expected value | The probability-weighted average outcome |

### Further reading

- Ernest Chan, *Quantitative Trading* — the friendliest first book on how a systematic strategy is built and tested.
- QuantStart's articles on event-driven backtesting — a good preview of topic 34.
- QuantConnect's LEAN engine (open source) — browse how a real engine separates data, strategy, portfolio and execution.

**Next:** topic 2, *NumPy and vectorization* — why Python loops are slow and how to compute returns and rolling statistics on millions of prices in milliseconds.
