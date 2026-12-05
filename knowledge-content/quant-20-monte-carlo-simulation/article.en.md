# Monte Carlo Simulation

## 1. Why this matters for a quant developer

The head of risk asks three questions before approving a new strategy: "What is the chance we lose money this year? How deep could the drawdown get in a bad year? And can you price the exotic option the desk wants to hedge with?" None of these has a neat formula once real features enter — path dependence, fat tails, fees, stops. All three have the same practical answer: **simulate many possible futures and count**.

That is **Monte Carlo**. As a quant developer you will build Monte Carlo engines for option pricing, risk (Monte Carlo VaR in topic 27), strategy stress tests and capacity planning. The maths is short; the engineering — random number streams, vectorisation, memory, convergence, reproducibility — is where most of the bugs live.

This topic covers the Monte Carlo idea, random number generation and seeds, **geometric Brownian motion** (GBM), pricing a European option by simulation and checking it against **Black–Scholes**, convergence (`error ∝ 1/sqrt(N)`), **variance reduction** (antithetic and control variates), simulating strategy PnL and drawdowns, and **bootstrapping** historical returns. All numbers come from simulated data. Nothing here is investment advice, and a simulation is only as good as the model behind it.

---

## 2. The Monte Carlo idea

To estimate an expected value `E[f(X)]`, draw many independent samples `X_1 … X_N`, compute `f` for each and average:

```text
estimate = (1/N) · Σ f(X_i)          → E[f(X)] as N grows (law of large numbers, topic 13)
std error ≈ s / sqrt(N)              s = sample standard deviation of f(X_i)
```

A probability is just an expectation of an indicator (1 if the event happens, 0 otherwise). Check with something you can do by hand: **the probability that two dice sum to 10 or more**. The winning outcomes are (4,6), (5,5), (6,4), (5,6), (6,5), (6,6): 6 of 36, so `p = 0.1667`.

```python
import numpy as np

rng = np.random.default_rng(42)
for n in [100, 10_000, 1_000_000]:
    dice = rng.integers(1, 7, size=(n, 2))           # two fair dice per trial
    p_hat = (dice.sum(axis=1) >= 10).mean()
    print(f"n={n:>9,}  estimate={p_hat:.4f}  error={p_hat - 6 / 36:+.4f}")
print("exact   =", round(6 / 36, 4))
```

```text
n=      100  estimate=0.1400  error=-0.0267
n=   10,000  estimate=0.1650  error=-0.0017
n=1,000,000  estimate=0.1666  error=-0.0001
exact   = 0.1667
```

The estimate converges, but slowly: 100× more trials bought about 10× less error. Section 6 makes that precise.

Monte Carlo shines when the quantity is easy to *simulate* but hard to *calculate*: a payoff that depends on the whole path, a portfolio of many correlated assets, a strategy with stops and fees. Its cost grows with the accuracy you want, not with the number of dimensions — which is why it beats grid methods once you have more than a handful of risk factors.

---

## 3. Random numbers and seeds

Computers produce **pseudo-random numbers**: a deterministic algorithm (a PRNG) that, from a starting **seed**, generates a sequence that passes statistical tests for randomness. NumPy's modern API is `np.random.default_rng(seed)`, which returns a `Generator` backed by the PCG64 algorithm.

Why the seed matters to an engineer:

- **Reproducibility**: the same seed gives the same numbers, so a risk report or a failing test can be replayed exactly.
- **Independence across workers**: if eight parallel workers all use seed 42, they simulate the *same* paths eight times and your "8 million paths" are really one million. Spawn independent child streams from one `SeedSequence` instead.
- **Avoid the legacy global state** (`np.random.seed(...)` + `np.random.normal(...)`): any library call can advance it, which breaks reproducibility silently.

```python
import numpy as np

# same seed -> same numbers: reproducible runs
a = np.random.default_rng(42).normal(size=3)
b = np.random.default_rng(42).normal(size=3)
print("same seed, same draws:", np.allclose(a, b), a.round(4))

# independent streams for parallel workers: spawn children from one SeedSequence
children = np.random.SeedSequence(42).spawn(3)
streams = [np.random.default_rng(s) for s in children]
print("worker first draws:", [round(float(g.normal()), 4) for g in streams])
```

```text
same seed, same draws: True [ 0.3047 -1.04    0.7505]
worker first draws: [0.4183, 1.2545, -1.6494]
```

Log the seed (or the root `SeedSequence` entropy) with every production run, next to the code version and input data version (topic 36). Pseudo-random generators are fine for simulation; they are **not** for secrets — use `secrets` or the OS random source for API keys and nonces.

---

## 4. Geometric Brownian motion: simulating prices

The workhorse price model is **geometric Brownian motion (GBM)**: log returns are normal with constant drift and volatility.

```text
dS = μ·S·dt + σ·S·dW                                    (continuous-time form)
S_T = S_0 · exp( (μ − σ²/2)·T + σ·sqrt(T)·Z )          Z ~ N(0, 1)   (exact solution)
```

For a path, apply the same formula step by step with `dt = T / n_steps` and a fresh `Z` per step. Because the step is exact, there is no discretisation error for GBM.

### Why the −σ²/2?

Because `E[exp(X)] = exp(E[X] + Var[X]/2)` for a normal `X`. Subtracting `σ²/2` in the exponent makes the **mean** of `S_T` equal `S_0·e^{μT}`. The **median** is lower, `S_0·e^{(μ − σ²/2)T}`: most paths end below the average because a few paths shoot far up.

By hand, `S_0 = 100`, `μ = 8%`, `σ = 20%`, `T = 1`:

```text
mean   = 100 · e^{0.08}          = 108.33
median = 100 · e^{0.08 − 0.02}   = 100 · e^{0.06} = 106.18
P(S_T < 100) = P(Z < −0.06 / 0.20) = N(−0.3) = 0.382
```

```python
import numpy as np

rng = np.random.default_rng(42)
s0, mu, sigma, T = 100.0, 0.08, 0.20, 1.0
n_paths, n_steps = 100_000, 252
dt = T / n_steps

# exact GBM step: S_{t+dt} = S_t * exp((mu - sigma^2/2) dt + sigma sqrt(dt) Z)
z = rng.standard_normal((n_paths, n_steps))
log_paths = np.log(s0) + np.cumsum((mu - 0.5 * sigma**2) * dt + sigma * np.sqrt(dt) * z, axis=1)
s_T = np.exp(log_paths[:, -1])

print(f"mean   S_T: {s_T.mean():.2f}   theory s0*exp(mu*T)              = {s0 * np.exp(mu * T):.2f}")
print(f"median S_T: {np.median(s_T):.2f}   theory s0*exp((mu-sigma^2/2)*T) = {s0 * np.exp((mu - 0.5 * sigma**2) * T):.2f}")
print(f"P(S_T < 100) = {(s_T < 100).mean():.3f}")
```

```text
mean   S_T: 108.37   theory s0*exp(mu*T)              = 108.33
median S_T: 106.26   theory s0*exp((mu-sigma^2/2)*T) = 106.18
P(S_T < 100) = 0.382
```

Even with an 8% expected return, 38% of one-year paths finish below the start. Simulate in **log space** and exponentiate at the end: it is exact for GBM and avoids accumulating rounding error from multiplying 252 factors.

> **Common misconception:** "GBM is how prices move." GBM is a convenient baseline. Real returns have fat tails, volatility clustering (topic 19) and jumps. Use GBM to test the engine and for intuition; use richer models or bootstrapped data (section 10) for risk.

---

## 5. Pricing a European option: Monte Carlo vs Black–Scholes

A European call pays `max(S_T − K, 0)` at expiry `T`. Option pricing theory (topic 22) says its price today is the **discounted expected payoff under the risk-neutral measure** — in practice, simulate GBM with drift equal to the risk-free rate `r` instead of `μ`:

```text
C = e^{−rT} · E[ max(S_T − K, 0) ]      with  S_T = S_0·exp((r − σ²/2)T + σ·sqrt(T)·Z)
```

For GBM the expectation has a closed form, the **Black–Scholes** formula:

```text
d1 = [ ln(S_0/K) + (r + σ²/2)·T ] / (σ·sqrt(T))        d2 = d1 − σ·sqrt(T)
C  = S_0·N(d1) − K·e^{−rT}·N(d2)                         N = standard normal CDF
```

By hand with `S_0 = K = 100`, `r = 5%`, `σ = 20%`, `T = 1`:

```text
d1 = (0 + 0.07) / 0.20 = 0.35          N(0.35) = 0.6368
d2 = 0.35 − 0.20       = 0.15          N(0.15) = 0.5596
C  = 100 × 0.6368 − 100 × e^{−0.05} × 0.5596 = 63.68 − 95.12 × 0.5596 = 63.68 − 53.23 = 10.45
```

```python
import numpy as np
from scipy.stats import norm

s0, k, r, sigma, T = 100.0, 100.0, 0.05, 0.20, 1.0

def bs_call(s0, k, r, sigma, T):
    d1 = (np.log(s0 / k) + (r + 0.5 * sigma**2) * T) / (sigma * np.sqrt(T))
    d2 = d1 - sigma * np.sqrt(T)
    return s0 * norm.cdf(d1) - k * np.exp(-r * T) * norm.cdf(d2)

rng = np.random.default_rng(42)
n = 100_000
z = rng.standard_normal(n)
s_T = s0 * np.exp((r - 0.5 * sigma**2) * T + sigma * np.sqrt(T) * z)   # risk-neutral: drift r
payoff = np.exp(-r * T) * np.maximum(s_T - k, 0.0)
price, se = payoff.mean(), payoff.std(ddof=1) / np.sqrt(n)

print(f"Black-Scholes : {bs_call(s0, k, r, sigma, T):.4f}")
print(f"Monte Carlo   : {price:.4f}  (std error {se:.4f}, 95% CI {price - 1.96 * se:.3f} .. {price + 1.96 * se:.3f})")
```

```text
Black-Scholes : 10.4506
Monte Carlo   : 10.4205  (std error 0.0468, 95% CI 10.329 .. 10.512)
```

The Monte Carlo price is 0.03 below the exact value — well inside its 95% confidence interval. **Always report the standard error with a Monte Carlo number**; a price without an error bar cannot be checked.

Why bother with Monte Carlo when a formula exists? Because the formula is the test. Validate the engine on a case with a known answer, then use it for what has no formula: Asian (average-price) options, barriers, baskets, or any payoff your desk invents.

> **Interview angle:** "You priced a call with 100,000 paths and got 10.42; Black–Scholes says 10.45. Is your code wrong?" Not necessarily: compute the standard error (here 0.047). A gap of 0.03 is 0.6 standard errors — normal noise. A gap of 5 standard errors would point to a bug (wrong drift, missing `−σ²/2`, missing discount).

---

## 6. Convergence: error shrinks like 1/sqrt(N)

The standard error of a Monte Carlo average is `s / sqrt(N)`. Consequences:

- **4× the paths halves the error**; 100× the paths gives 10× less error.
- Getting one more decimal digit costs 100× the compute.

```python
import numpy as np

s0, k, r, sigma, T = 100.0, 100.0, 0.05, 0.20, 1.0
bs = 10.4506                                   # Black-Scholes price from the previous block
rng = np.random.default_rng(42)

def mc_call(n):
    z = rng.standard_normal(n)
    s_T = s0 * np.exp((r - 0.5 * sigma**2) * T + sigma * np.sqrt(T) * z)
    pay = np.exp(-r * T) * np.maximum(s_T - k, 0.0)
    return pay.mean(), pay.std(ddof=1) / np.sqrt(n)

print("       N     price   std error   |error|")
for n in [1_000, 4_000, 16_000, 64_000, 256_000, 1_024_000]:
    p, se = mc_call(n)
    print(f"{n:>9,}  {p:8.4f}  {se:9.4f}  {abs(p - bs):8.4f}")
```

```text
       N     price   std error   |error|
    1,000    9.9120     0.4483    0.5386
    4,000   10.2332     0.2316    0.2174
   16,000   10.6586     0.1184    0.2080
   64,000   10.4092     0.0585    0.0414
  256,000   10.4572     0.0291    0.0066
1,024,000   10.4627     0.0145    0.0121
```

Each row has 4× the paths of the previous one and the standard error halves almost exactly: 0.448, 0.232, 0.118, 0.059, 0.029, 0.015. The *actual* error jumps around (it is one random draw), but it stays within about two standard errors.

How many paths do you need? Invert the formula: `N = (s / target_SE)²`. Here `s ≈ 0.0145 × sqrt(1,024,000) ≈ 14.7`, so a standard error of 0.01 needs about `(14.7 / 0.01)² ≈ 2.2 million` paths. Variance reduction (next two sections) shrinks `s`, which is far cheaper than buying more paths.

---

## 7. Variance reduction I: antithetic variates

If `Z` is standard normal, so is `−Z`. **Antithetic variates** pair each draw with its mirror image and average the two payoffs. For a payoff that rises with `Z` (like a call), a high `Z` and a low `−Z` partly cancel, so the pair average varies less than two independent draws would.

```text
pair estimate = ( f(Z) + f(−Z) ) / 2
helps when f is monotonic in Z; useless when f(Z) = f(−Z) (e.g. a payoff of Z²)
```

## 8. Variance reduction II: control variates

A **control variate** is a quantity `Y` you simulate alongside the payoff `X` *and whose expectation you know exactly*. Correct the estimate by how far the simulated `Y` missed its known mean:

```text
X_adj = X − b · (Y − E[Y])          best b = Cov(X, Y) / Var(Y)
```

Under risk-neutral pricing, the discounted terminal price has a known mean: `E[e^{−rT}·S_T] = S_0`. A call payoff is strongly correlated with `S_T`, so it makes an excellent control. When the simulated paths happen to end high on average, the control is above `S_0` and the correction pulls the estimate down.

Both methods, compared at **equal cost** (100,000 payoff evaluations each):

```python
import numpy as np

s0, k, r, sigma, T = 100.0, 100.0, 0.05, 0.20, 1.0
disc = np.exp(-r * T)
rng = np.random.default_rng(42)
n = 50_000                                     # payoff evaluations per method: 100,000

def payoff(z):
    s_T = s0 * np.exp((r - 0.5 * sigma**2) * T + sigma * np.sqrt(T) * z)
    return disc * np.maximum(s_T - k, 0.0), s_T

# plain: 100,000 independent draws
p_plain, _ = payoff(rng.standard_normal(2 * n))
se_plain = p_plain.std(ddof=1) / np.sqrt(2 * n)

# antithetic: 50,000 draws z and their mirrors -z, averaged in pairs
z = rng.standard_normal(n)
pair = 0.5 * (payoff(z)[0] + payoff(-z)[0])
se_anti = pair.std(ddof=1) / np.sqrt(n)

# control variate: discounted S_T has a known mean (= s0 under risk-neutral pricing)
pay, s_T = payoff(rng.standard_normal(2 * n))
control = disc * s_T
b = np.cov(pay, control)[0, 1] / control.var(ddof=1)
adjusted = pay - b * (control - s0)
se_cv = adjusted.std(ddof=1) / np.sqrt(2 * n)

print(f"plain       price {p_plain.mean():.4f}  se {se_plain:.4f}")
print(f"antithetic  price {pair.mean():.4f}  se {se_anti:.4f}  variance ratio {(se_plain / se_anti) ** 2:.1f}x")
print(f"control var price {adjusted.mean():.4f}  se {se_cv:.4f}  variance ratio {(se_plain / se_cv) ** 2:.1f}x  (b = {b:.3f})")
```

```text
plain       price 10.4205  se 0.0468
antithetic  price 10.4977  se 0.0331  variance ratio 2.0x
control var price 10.4232  se 0.0177  variance ratio 7.0x  (b = 0.676)
```

- Antithetic halved the variance: the same accuracy as 200,000 plain paths for the price of 100,000.
- The control variate cut the variance 7×: equivalent to 700,000 plain paths. The fitted `b = 0.676` is similar in size to the option's delta `N(d1) = 0.637` — both measure how the payoff moves with the underlying (topic 22).
- Each estimate is within two of its own standard errors of 10.4506.

Note the pairs: for antithetic variates the standard error must be computed from the **pair averages** (50,000 of them), not from the 100,000 individual payoffs, which are not independent.

| Technique | Idea | Typical gain | Cost / risk |
|---|---|---|---|
| Antithetic variates | Pair `Z` with `−Z` | Up to a few × for monotone payoffs | Nothing for symmetric payoffs; must compute SE on pairs |
| Control variates | Correct with a correlated quantity of known mean | Large when correlation is high | Need a control with an exact mean |
| Common random numbers | Use the same draws to compare two scenarios | Large for *differences* | Only helps comparisons (section 12) |

---

## 9. Simulating strategy PnL paths and drawdowns

The most common Monte Carlo job for a quant developer is not option pricing — it is answering "how bad could this get?" for a strategy. Suppose a strategy has expected return 10% and volatility 10% a year (Sharpe 1.0, with a zero risk-free rate for simplicity). Assume i.i.d. normal daily returns and simulate 10,000 one-year equity curves.

A quick hand check first: the annual return is roughly normal with mean 10% and sd 10%, so `P(losing year) ≈ N(−1) = 0.159`.

```python
import numpy as np

rng = np.random.default_rng(42)
n_paths, days = 10_000, 252
ann_ret, ann_vol = 0.10, 0.10                      # a strategy with Sharpe 1.0 (rf = 0 for simplicity)
daily = rng.normal(ann_ret / days, ann_vol / np.sqrt(days), size=(n_paths, days))

equity = np.cumprod(1 + daily, axis=1)
peak = np.maximum.accumulate(equity, axis=1)
max_dd = (1 - equity / peak).max(axis=1)           # max drawdown of each path, as a positive fraction
final = equity[:, -1] - 1

print(f"P(losing year)        = {(final < 0).mean():.3f}")
print(f"median max drawdown   = {np.median(max_dd):.3f}")
print(f"95th pct max drawdown = {np.percentile(max_dd, 95):.3f}")
print(f"P(max drawdown > 10%) = {(max_dd > 0.10).mean():.3f}")
```

```text
P(losing year)        = 0.167
median max drawdown   = 0.075
95th pct max drawdown = 0.143
P(max drawdown > 10%) = 0.233
```

The simulated 16.7% is close to the hand estimate of 15.9% (compounding and the volatility drag explain the small difference). The more useful numbers are the drawdown ones: even a genuinely good Sharpe-1 strategy has a **one-in-four chance of a drawdown above 10%** in a given year, and a 5% chance of more than 14%. Showing a PM this distribution *before* launch sets realistic stop-loss and kill-switch levels (topics 27 and 38) — and stops people from shutting down a working strategy after a normal drawdown.

`np.maximum.accumulate` gives the running peak; drawdown is `1 − equity / peak`. Topic 26 covers drawdown definitions in detail.

---

## 10. Bootstrapping historical returns

Normal returns understate tails. An alternative that needs no distributional assumption: **bootstrap** — build simulated paths by resampling *actual* historical returns with replacement (Efron's bootstrap, applied to time series).

- **i.i.d. bootstrap**: draw individual days at random. Keeps the fat tails of the history, but destroys any time structure (autocorrelation, volatility clustering).
- **Block bootstrap**: draw contiguous blocks (for example 20 days) and stitch them together. Keeps short-range dependence inside each block.

The difference matters when returns have memory. Below, the "history" has momentum (`r_t = 0.2·r_{t−1} + noise`). Hand check: for an AR(1), the variance of a long sum is larger than for i.i.d. returns by a factor `(1 + φ)/(1 − φ) = 1.2/0.8 = 1.5`, so the annual standard deviation should be about `sqrt(1.5) ≈ 1.22×` larger.

```python
import numpy as np

rng = np.random.default_rng(42)

# a 6-year "history" whose daily returns have momentum: r_t = 0.2 r_{t-1} + noise
n_hist = 1500
eps = rng.normal(0, 0.01, n_hist)
hist = np.zeros(n_hist)
for t in range(1, n_hist):
    hist[t] = 0.2 * hist[t - 1] + eps[t]
hist += 0.0004                                      # small positive drift

def max_drawdown(paths):
    equity = np.cumprod(1 + paths, axis=1)
    return (1 - equity / np.maximum.accumulate(equity, axis=1)).max(axis=1)

def block_bootstrap(block, n_paths=5_000, days=252):
    # block = 1 is the ordinary iid bootstrap
    starts = rng.integers(0, n_hist - block, size=(n_paths, days // block + 1))
    idx = (starts[:, :, None] + np.arange(block)).reshape(n_paths, -1)[:, :days]
    return hist[idx]

for block in [1, 20]:
    paths = block_bootstrap(block)
    dd = max_drawdown(paths)
    print(f"block={block:>2}: sd of 1-year sum {paths.sum(axis=1).std():.3f}   "
          f"median max DD {np.median(dd):.3f}   95th pct max DD {np.percentile(dd, 95):.3f}")
```

```text
block= 1: sd of 1-year sum 0.165   median max DD 0.153   95th pct max DD 0.289
block=20: sd of 1-year sum 0.194   median max DD 0.179   95th pct max DD 0.323
```

The block bootstrap's annual sd is `0.194 / 0.165 = 1.18×` the i.i.d. one, close to the 1.22× theory. Its drawdowns are deeper: the i.i.d. bootstrap, by shuffling days, broke up the runs of same-direction moves and **understated the risk**.

Bootstrap caveats: it can only replay what happened in the sample (no crash larger than the worst day you have); block length is a judgement call; and six years of history is still a small sample of regimes.

---

## 11. Engineering Monte Carlo: vectorisation, memory, parallelism

### Vectorise, then chunk

A NumPy array of shape `(n_paths, n_steps)` lets one `cumsum` build every path at once. But memory grows fast: one million paths × 252 daily steps × 8 bytes = 2 GB per array, and intermediate arrays multiply that. Process paths in **chunks** and keep running sums.

```python
import numpy as np

s0, k, r, sigma, T, n_steps = 100.0, 100.0, 0.05, 0.20, 1.0, 252
dt = T / n_steps
n_paths, chunk = 1_000_000, 100_000
print(f"all paths at once: {n_paths * n_steps * 8 / 1e9:.2f} GB of float64; one chunk: {chunk * n_steps * 8 / 1e9:.2f} GB")

def asian_chunk(seed_seq, n):
    # arithmetic-average Asian call: path-dependent, no simple closed form
    rng = np.random.default_rng(seed_seq)
    z = rng.standard_normal((n, n_steps))
    log_s = np.log(s0) + np.cumsum((r - 0.5 * sigma**2) * dt + sigma * np.sqrt(dt) * z, axis=1)
    avg = np.exp(log_s).mean(axis=1)
    return np.exp(-r * T) * np.maximum(avg - k, 0.0)

seeds = np.random.SeedSequence(42).spawn(n_paths // chunk)    # one independent stream per chunk
total, total_sq = 0.0, 0.0
for s in seeds:
    pay = asian_chunk(s, chunk)
    total += pay.sum()
    total_sq += (pay ** 2).sum()

mean = total / n_paths
se = np.sqrt((total_sq / n_paths - mean**2) / (n_paths - 1))
print(f"Asian call price {mean:.4f}  (std error {se:.4f})")
```

```text
all paths at once: 2.02 GB of float64; one chunk: 0.20 GB
Asian call price 5.7741  (std error 0.0080)
```

The Asian call is cheaper than the European (5.77 vs 10.45) because averaging the price along the path reduces its volatility. Giving each chunk its own spawned seed makes the result identical whether chunks run in a loop, in a process pool or on ten AWS Batch nodes (topic 36).

### Scaling checklist

| Concern | Practice |
|---|---|
| Speed | Vectorise across paths; use Numba (topic 4) for path logic with branches (stops, barriers) |
| Memory | Chunk paths; keep only what you need (final value, running max) instead of full paths |
| Precision | Use float64 for prices and sums; float32 halves memory but loses digits in long sums |
| Parallelism | One `SeedSequence` → `spawn` one child per worker; never reuse a seed |
| Reproducibility | Log seed, code version, parameters and N with every result |
| Validation | Unit-test the engine against closed forms (Black–Scholes, GBM mean/median) |

---

## 12. Pitfalls and model risk

**The model is the biggest error.** A Monte Carlo estimate converges to the answer *of the model*, not of the market. GBM assumes constant volatility and normal log returns; real markets have fat tails, volatility clustering and jumps. Tail quantities (99% VaR, worst drawdown) are exactly where those differences bite.

**Tail estimates need many more paths.** A 99th percentile is estimated from the worst 1% of paths: with 10,000 paths that is only 100 points. Bootstrap the percentile estimate or increase N until it stabilises.

**Compare scenarios with common random numbers.** To estimate the *difference* between two options, strategies or parameter settings, run both on the **same** random draws. The noise is then shared and largely cancels:

```python
import numpy as np

s0, r, sigma, T = 100.0, 0.05, 0.20, 1.0
n = 20_000
rng = np.random.default_rng(42)

def call_payoffs(z, k):
    s_T = s0 * np.exp((r - 0.5 * sigma**2) * T + sigma * np.sqrt(T) * z)
    return np.exp(-r * T) * np.maximum(s_T - k, 0.0)

# independent draws for each strike
diff_ind = call_payoffs(rng.standard_normal(n), 100) - call_payoffs(rng.standard_normal(n), 105)
# common random numbers: the SAME draws for both strikes
z = rng.standard_normal(n)
diff_crn = call_payoffs(z, 100) - call_payoffs(z, 105)

for name, d in [("independent", diff_ind), ("common     ", diff_crn)]:
    print(f"{name}: C(100) - C(105) = {d.mean():.4f}  std error {d.std(ddof=1) / np.sqrt(n):.4f}")
```

```text
independent: C(100) - C(105) = 2.4465  std error 0.1417
common     : C(100) - C(105) = 2.4005  std error 0.0162
```

The exact Black–Scholes difference is 2.4292. Common random numbers cut the standard error almost 9× with the same 20,000 paths. The same trick applies when comparing two versions of a strategy in a simulated market.

**Other traps:**

- Using the real-world drift `μ` when pricing (it must be `r`), or forgetting the `−σ²/2`.
- Computing the standard error on correlated samples (antithetic pairs, overlapping bootstrap blocks) as if they were independent.
- Reporting a single number. Always give the standard error or a confidence interval, plus N and the seed.

---

## 13. Practice exercises

### Exercise 1 — How many paths?

With 10,000 paths your estimate has a standard error of 0.15. How many paths do you need for a standard error of 0.01?

**Answer:** `SE ∝ 1/sqrt(N)`, so `N = 10,000 × (0.15 / 0.01)² = 10,000 × 225 = 2,250,000`. A 15× tighter error costs 225× the paths — which is why variance reduction matters.

### Exercise 2 — Mean vs median under GBM

`S_0 = 50`, `μ = 10%`, `σ = 40%`, `T = 1`. Compute the mean and the median of `S_T`.

**Answer:** Mean `= 50·e^{0.10} = 55.26`. Median `= 50·e^{0.10 − 0.08} = 50·e^{0.02} = 51.01` (`σ²/2 = 0.16/2 = 0.08`). With high volatility the median sits far below the mean: most paths underperform the average, which a few large winners pull up.

### Exercise 3 — Price a put and check put–call parity

Price the European put (`S_0 = K = 100`, `r = 5%`, `σ = 20%`, `T = 1`) by Monte Carlo and check it against put–call parity, `P = C − S_0 + K·e^{−rT}`.

**Answer:**

```python
import numpy as np

s0, k, r, sigma, T = 100.0, 100.0, 0.05, 0.20, 1.0
rng = np.random.default_rng(42)
n = 200_000
s_T = s0 * np.exp((r - 0.5 * sigma**2) * T + sigma * np.sqrt(T) * rng.standard_normal(n))
put = np.exp(-r * T) * np.maximum(k - s_T, 0.0)
print(f"MC put       : {put.mean():.4f}  (std error {put.std(ddof=1) / np.sqrt(n):.4f})")
print(f"parity value : {10.4506 - s0 + k * np.exp(-r * T):.4f}")
```

```text
MC put       : 5.5889  (std error 0.0194)
parity value : 5.5735
```

Parity gives `10.4506 − 100 + 95.1229 = 5.5735`. The Monte Carlo put is 0.015 away, under one standard error. Parity checks like this make cheap unit tests for a pricing engine.

### Exercise 4 — Debug the parallel run

A colleague runs a Monte Carlo on 4 workers and reports "4 × 10,000 paths". Each worker starts with `np.random.default_rng(42)`. What is wrong?

**Answer:** Every worker generates the same numbers, so the four estimates are identical and the run is really 10,000 paths:

```python
import numpy as np

def worker(rng, n=10_000):
    return rng.standard_normal(n).mean()        # stands in for one worker's MC estimate

bad = [worker(np.random.default_rng(42)) for _ in range(4)]          # every worker seeded 42
good = [worker(np.random.default_rng(s)) for s in np.random.SeedSequence(42).spawn(4)]
print("same seed    :", np.round(bad, 5))
print("spawned seeds:", np.round(good, 5))
```

```text
same seed    : [-0.01025 -0.01025 -0.01025 -0.01025]
spawned seeds: [ 0.00182 -0.00031 -0.0056   0.00708]
```

Fix: create one root `SeedSequence`, `spawn` a child per worker, and log the root seed.

### Exercise 5 — Chance of a losing year

A strategy has expected annual return 6% and annual volatility 12%. Roughly what is the probability of a losing year, assuming normal annual returns?

**Answer:** `P(R < 0) = N((0 − 0.06) / 0.12) = N(−0.5) ≈ 0.31`. Almost one year in three loses money even though the strategy has a positive edge (Sharpe 0.5). Simulating paths with fees and realistic returns refines the number; the hand estimate tells you what ballpark to expect.

### Exercise 6 — When antithetic variates fail

Why do antithetic variates do nothing for estimating `E[Z²]` (or for a straddle priced with zero drift and `K = S_0`, which is nearly symmetric)?

**Answer:** For `f(Z) = Z²`, `f(−Z) = f(Z)`: each antithetic pair contains the same value twice, so the pair average has the same variance as a single draw, while costing two evaluations. Antithetic variates help only when `f(Z)` and `f(−Z)` are negatively correlated, as for monotone payoffs like a call or a put.

### Exercise 7 — Design: a nightly Monte Carlo risk job

Design a nightly job that simulates one-year drawdown distributions for 50 strategies, so that risk can set kill-switch levels.

**Answer:** Inputs: each strategy's daily return history (from the PnL store) and a config (N = 100,000 paths, block length 20, horizon 252 days, root seed). Method: block bootstrap from each history, optionally scaled to the current volatility forecast (topic 19). Engineering: one task per strategy with its own `SeedSequence` child; chunk paths to bound memory; store only per-path max drawdown and final return. Outputs: percentiles (50/95/99) of max drawdown, `P(loss)`, with bootstrap confidence intervals on the 99th percentile. Validation: a GBM test strategy whose drawdown distribution is checked against a known reference. Log seeds, code version and inputs; alert if any percentile moves more than a threshold from the previous night.

---

## 14. Summary

- Monte Carlo estimates an expectation by averaging simulated samples; report the **standard error** `s / sqrt(N)` with every number.
- Use `np.random.default_rng(seed)` for reproducibility and `SeedSequence.spawn` for independent parallel streams; never give workers the same seed.
- **GBM**: `S_T = S_0·exp((μ − σ²/2)T + σ·sqrt(T)·Z)`; the mean is `S_0·e^{μT}`, the median is lower.
- Price options under the risk-neutral drift `r`, discount the payoff, and validate against **Black–Scholes** (10.45 for the at-the-money example).
- Error shrinks like `1/sqrt(N)`: 4× paths for half the error. **Antithetic** (2× here) and **control variates** (7× here) cut variance more cheaply.
- Simulated PnL paths turn a Sharpe ratio into drawdown probabilities; **block bootstrap** keeps autocorrelation that an i.i.d. bootstrap destroys.
- Engineer for scale: vectorise, chunk memory, use **common random numbers** for comparisons — and remember the model, not N, is usually the biggest error.

### Key terms

| Term | Plain meaning |
|---|---|
| Monte Carlo | Estimate a quantity by simulating many random scenarios and averaging |
| Seed / PRNG | Starting value / algorithm for reproducible pseudo-random numbers |
| GBM | Price model with normal log returns, constant drift and volatility |
| Risk-neutral pricing | Simulate with drift `r` and discount at `r` to price derivatives |
| Standard error | `s / sqrt(N)`: the uncertainty of a Monte Carlo average |
| Antithetic variates | Pair each draw `Z` with `−Z` to reduce variance |
| Control variate | Correct the estimate with a correlated quantity of known mean |
| Common random numbers | Same draws for two scenarios so their difference is precise |
| Bootstrap | Resample historical data with replacement to build scenarios |
| Block bootstrap | Resample contiguous blocks to keep time dependence |

### Further reading

- Paul Glasserman, *Monte Carlo Methods in Financial Engineering* — the standard reference, including variance reduction.
- John C. Hull, *Options, Futures, and Other Derivatives* — Black–Scholes and Monte Carlo valuation chapters.
- NumPy documentation, "Random Generator" and "Parallel random number generation" (`SeedSequence`).

**Next:** topic 21 leaves the maths behind and starts the markets phase — equities, futures and the other asset classes you will be simulating.
