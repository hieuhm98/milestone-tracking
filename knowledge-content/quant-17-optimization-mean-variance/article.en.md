# Optimisation & Mean-Variance Portfolios

## 1. Why this matters for a quant developer

It is Monday morning. A portfolio manager runs three sleeves: an equity strategy, a bond strategy and a gold strategy. She asks you to "wire up the optimiser" so that every Friday the system proposes new weights. You copy the textbook formula, feed it one year of daily returns, and the first run proposes **+300% in bonds and −210% in equities**. The second run, one week later, flips the signs.

Nothing in the code is "wrong". The formula was applied correctly. The problem is that **portfolio optimisation amplifies noise in its inputs**, and a quant developer is the person who has to know that, explain it, and build an optimiser that behaves.

This topic goes from optimisation vocabulary to **Markowitz mean-variance** (two assets by hand, then NumPy), the **efficient frontier**, the **minimum-variance** and **maximum-Sharpe** portfolios, real constraints with `scipy.optimize`, and finally why naive optimisers are unstable and how **shrinkage** and **risk parity** help. It builds on topic 15 (portfolio variance `wᵀΣw`). All numbers below are illustrative assumptions, not forecasts for any real asset. This is engineering and statistics, not investment advice.

---

## 2. Optimisation in ten minutes: objective, variables, constraints

Every optimisation problem has three parts.

| Part | Plain meaning | Portfolio example |
|---|---|---|
| **Decision variables** | The knobs you are allowed to turn | Weights `w = (w1, w2, w3)` |
| **Objective function** | The single number you minimise or maximise | Portfolio variance, or Sharpe ratio |
| **Constraints** | Rules every solution must obey | `w1 + w2 + w3 = 1`, `w_i ≥ 0`, `w_i ≤ 0.5` |

A point that satisfies all constraints is **feasible**. The best feasible point is the **optimum**. Constraints come in two kinds:

- **Equality constraints**: `sum(w) = 1` ("fully invested").
- **Inequality constraints**: `w_i ≥ 0` ("no shorting"), `sum(|w_i|) ≤ 1.5` ("gross leverage at most 150%").

Simple lower/upper limits on a single variable are called **bounds**; most solvers treat them separately because they are cheap to enforce.

> **Common misconception:** "Maximise return" is not a sensible objective on its own. Without a risk term the answer is always "put everything in the single asset with the highest expected return", or, if leverage is allowed, "borrow infinitely". The objective must trade return against risk.

---

## 3. Convex problems and gradient intuition

### Convexity

A function is **convex** if the straight line between any two points of its graph never goes below the graph — a bowl shape. A problem is a **convex optimisation problem** when you minimise a convex function over a convex feasible set (linear equalities, linear inequalities, bounds are all convex).

Why you care: **for a convex problem every local minimum is the global minimum.** A solver that finds a valley has found *the* valley. Portfolio variance `wᵀΣw` is convex whenever `Σ` is positive semi-definite (topic 15), and weights-sum-to-one and long-only are linear constraints. So minimum-variance problems are convex and solvers handle them reliably.

Maximising the Sharpe ratio is *not* directly convex (it is a ratio), but it can be rewritten as a convex problem, and in practice general solvers handle small instances fine.

### Gradient descent by hand

The **gradient** is the vector of partial derivatives: it points uphill. To minimise, step downhill:

```text
w_new = w_old − learning_rate × gradient(w_old)
```

Take `f(w) = (w − 3)²`, derivative `2(w − 3)`, start at `w = 0`, learning rate `0.25`. Step 1: gradient `2(0 − 3) = −6`, so `w = 0 − 0.25 × (−6) = 1.5`. Step 2: gradient `−3`, so `w = 2.25`. Each step halves the distance to the minimum at `w = 3`.

```python
# Gradient descent on f(w) = (w - 3)**2
def grad(w):
    return 2 * (w - 3)

w, lr = 0.0, 0.25
for step in range(1, 6):
    w = w - lr * grad(w)
    print(f"step {step}: w = {w:.4f}  f(w) = {(w - 3) ** 2:.4f}")
```

```text
step 1: w = 1.5000  f(w) = 2.2500
step 2: w = 2.2500  f(w) = 0.5625
step 3: w = 2.6250  f(w) = 0.1406
step 4: w = 2.8125  f(w) = 0.0352
step 5: w = 2.9062  f(w) = 0.0088
```

Real solvers such as SLSQP (Sequential Least Squares Programming) use gradients plus curvature information and handle constraints, but the idea is the same: follow the slope until it is flat, while staying feasible.

> **Try it yourself:** set `lr = 1.0` and rerun. The iterate jumps between 0 and 6 forever. Set `lr = 1.1` and it diverges. Step size matters, which is why production solvers choose it for you.

---

## 4. Portfolio return and risk in matrix form

Quick recap from topic 15. With weights `w`, expected returns `μ` and covariance matrix `Σ`:

```text
portfolio expected return   μ_p  = wᵀμ   = Σ_i w_i μ_i
portfolio variance          σ²_p = wᵀΣw  = Σ_i Σ_j w_i w_j Σ_ij
portfolio volatility        σ_p  = sqrt(wᵀΣw)
```

For two assets the variance expands to:

```text
σ²_p = w1² σ1² + w2² σ2² + 2 w1 w2 ρ σ1 σ2
```

The last term is where diversification lives. With correlation `ρ = 1` the volatility is just the weighted average `w1 σ1 + w2 σ2`. With `ρ < 1` (and two long positions) it is strictly smaller.

The **Sharpe ratio** measures return per unit of risk:

```text
Sharpe = (μ_p − r_f) / σ_p
```

`r_f` is the **risk-free rate** (a short-term government bill rate). Units matter: if `μ` and `σ` are annual, the Sharpe ratio is annual. Topic 26 covers annualisation in depth.

---

## 5. Two assets by hand

Let us use one running example (assumed numbers):

| Asset | Expected return μ | Volatility σ |
|---|---|---|
| A (equity strategy) | 10% | 20% |
| B (bond strategy) | 4% | 10% |

Correlation `ρ = 0.3`, so the covariance is `σ12 = 0.3 × 0.20 × 0.10 = 0.006`. The variances are `σ1² = 0.04` and `σ2² = 0.01`.

### A 50/50 mix

```text
return   = 0.5 × 0.10 + 0.5 × 0.04 = 0.07
variance = 0.25 × 0.04 + 0.25 × 0.01 + 2 × 0.5 × 0.5 × 0.006
         = 0.0100 + 0.0025 + 0.0030 = 0.0155
vol      = sqrt(0.0155) = 0.1245
```

Half the money is in a 20% vol asset, yet the portfolio vol is 12.45%, not 15%. That gap is diversification.

### The minimum-variance weight

Set the derivative of `σ²_p` with respect to `w1` (with `w2 = 1 − w1`) to zero and you get:

```text
w1* = (σ2² − σ12) / (σ1² + σ2² − 2 σ12)
    = (0.01 − 0.006) / (0.04 + 0.01 − 0.012)
    = 0.004 / 0.038 = 0.1053
```

So 10.5% in A and 89.5% in B. Its volatility is **9.79%** — *lower than holding only B (10%)*, even though A is twice as volatile. Adding a little of a risky but imperfectly correlated asset reduces risk.

### The maximum-Sharpe weight (r_f = 2%)

The tangency portfolio (section 7) is proportional to `Σ⁻¹(μ − r_f)`. For two assets you can invert by hand:

```text
μ − r_f  = (0.08, 0.02)
det Σ    = 0.04 × 0.01 − 0.006² = 0.000364
Σ⁻¹      = (1 / 0.000364) × [[ 0.01, −0.006],
                             [−0.006,  0.04]]
Σ⁻¹(μ − r_f) ∝ (0.01×0.08 − 0.006×0.02,  −0.006×0.08 + 0.04×0.02)
             = (0.00068, 0.00032)
normalise so weights sum to 1:  (0.68, 0.32)
```

Return `0.68 × 0.10 + 0.32 × 0.04 = 8.08%`, vol `14.88%`, Sharpe `(0.0808 − 0.02) / 0.1488 = 0.409`. Asset A alone has Sharpe `0.08 / 0.20 = 0.40` and B alone `0.02 / 0.10 = 0.20`; the mix beats both.

```python
import numpy as np

mu = np.array([0.10, 0.04])        # expected annual returns: A, B
vol = np.array([0.20, 0.10])       # annual volatilities
rho = 0.3
cov = np.array([[vol[0]**2, rho * vol[0] * vol[1]],
                [rho * vol[0] * vol[1], vol[1]**2]])

def stats(w):
    ret = w @ mu
    sd = np.sqrt(w @ cov @ w)
    return ret, sd

r, s = stats(np.array([0.5, 0.5]))
print(f"50/50:   return={r:.4f}  vol={s:.4f}")

# minimum-variance weight, closed form
s1, s2, s12 = cov[0, 0], cov[1, 1], cov[0, 1]
wa_min = (s2 - s12) / (s1 + s2 - 2 * s12)
r, s = stats(np.array([wa_min, 1 - wa_min]))
print(f"min-var: w_A={wa_min:.4f}  return={r:.4f}  vol={s:.4f}")

# tangency (max-Sharpe) portfolio with rf = 2%
rf = 0.02
raw = np.linalg.solve(cov, mu - rf)
w_tan = raw / raw.sum()
r, s = stats(w_tan)
print("tangency weights:", w_tan.round(4), f"return={r:.4f} vol={s:.4f} sharpe={(r - rf) / s:.4f}")
```

```text
50/50:   return=0.0700  vol=0.1245
min-var: w_A=0.1053  return=0.0463  vol=0.0979
tangency weights: [0.68 0.32] return=0.0808 vol=0.1488 sharpe=0.4087
```

Notice `np.linalg.solve(cov, x)` instead of `np.linalg.inv(cov) @ x`: solving is faster and numerically safer than forming an inverse.

---

## 6. The efficient frontier

Harry **Markowitz** (1952, "Portfolio Selection") framed the problem: among all portfolios with the same expected return, prefer the one with the lowest variance. Formally, for a target return `m`:

```text
minimise    wᵀΣw
subject to  wᵀμ = m
            wᵀ1 = 1
```

Solve it for many targets `m` and plot volatility (x) against return (y). The curve you get is a sideways parabola-like shape; its upper half is the **efficient frontier**.

```text
 return
   ^                         . efficient: more return
   |                      .     for each extra unit of risk
   |                  .
   |              .
   |  min-var ->*              (the left-most point)
   |              .
   |                  .      inefficient: same vol, LOWER return
   |                      .
   +-----------------------------------> volatility
```

Any portfolio *below* the minimum-variance point is **inefficient**: there is another portfolio with the same volatility and a higher return.

With shorting allowed, the problem has a closed form via **Lagrange multipliers**. Define the scalars:

```text
A = 1ᵀ Σ⁻¹ 1      B = 1ᵀ Σ⁻¹ μ      C = μᵀ Σ⁻¹ μ      D = A·C − B²
w(m) = Σ⁻¹ (λ·1 + γ·μ)   with  λ = (C − B·m)/D,  γ = (A·m − B)/D
```

Here is a three-asset example (assumed numbers: an equity index sleeve EQ, a bond sleeve BOND and GOLD). The later code blocks in this topic continue from this setup.

```python
import numpy as np

mu = np.array([0.08, 0.04, 0.05])          # assumed annual expected returns: EQ, BOND, GOLD
vol = np.array([0.16, 0.12, 0.15])         # assumed annual volatilities
corr = np.array([[1.0, -0.2, 0.1],
                 [-0.2, 1.0, 0.3],
                 [0.1, 0.3, 1.0]])
cov = np.outer(vol, vol) * corr
ones = np.ones(3)

inv = np.linalg.inv(cov)
A = ones @ inv @ ones
B = ones @ inv @ mu
C = mu @ inv @ mu
D = A * C - B**2

def frontier_weights(target):
    # minimise w'Sw  s.t.  w'mu = target, w'1 = 1  (shorting allowed)
    lam = (C - B * target) / D
    gam = (A * target - B) / D
    return inv @ (lam * ones + gam * mu)

for target in [0.04, 0.05, 0.06, 0.07, 0.08, 0.10]:
    w = frontier_weights(target)
    sd = np.sqrt(w @ cov @ w)
    print(f"target={target:.2f}  vol={sd:.4f}  w={np.round(w, 3)}")
```

```text
target=0.04  vol=0.1161  w=[-0.052  0.845  0.207]
target=0.05  vol=0.0875  w=[0.208 0.624 0.168]
target=0.06  vol=0.0879  w=[0.468 0.403 0.13 ]
target=0.07  vol=0.1170  w=[0.727 0.182 0.091]
target=0.08  vol=0.1598  w=[ 0.987 -0.039  0.052]
target=0.10  vol=0.2587  w=[ 1.506 -0.481 -0.025]
```

Read the output carefully:

- The 4% target is **inefficient**: 11.6% vol, while the 6% target has only 8.8% vol.
- To reach 10% — above the best single asset (8%) — the optimiser **shorts** bonds and uses 150% in equities. Unconstrained frontiers happily lever up.

`np.cov`, `np.linalg.inv` and this formula are fine for teaching. Once you add real constraints there is no closed form and you use a numerical solver (section 8).

---

## 7. Minimum-variance and maximum-Sharpe portfolios

Two points on the frontier matter most.

### Global minimum-variance (GMV)

```text
w_mv = Σ⁻¹ 1 / (1ᵀ Σ⁻¹ 1)
```

It needs **no expected returns at all**, only `Σ`. That is a big practical advantage, as section 9 will show.

### Maximum-Sharpe (tangency) portfolio

If you can also lend or borrow at `r_f`, every investor should hold the portfolio that maximises the Sharpe ratio and then scale it up or down with cash. The line from `r_f` that just touches the frontier is the **capital market line**, and the touching point is the **tangency portfolio**:

```text
w_tan = Σ⁻¹ (μ − r_f·1) / (1ᵀ Σ⁻¹ (μ − r_f·1))
```

```python
# continues from the section 6 setup (mu, cov, ones)
rf = 0.02

def report(label, w):
    ret, sd = w @ mu, np.sqrt(w @ cov @ w)
    print(f"{label:<10} w={np.round(w, 3)}  ret={ret:.4f}  vol={sd:.4f}  sharpe={(ret - rf) / sd:.3f}")

# minimum variance: w = inv(S) 1 / (1' inv(S) 1)
x = np.linalg.solve(cov, ones)
w_mv = x / x.sum()
report("min-var", w_mv)

# tangency: w proportional to inv(S) (mu - rf)
y = np.linalg.solve(cov, mu - rf)
w_tan = y / y.sum()
report("tangency", w_tan)
report("equal", ones / 3)
```

```text
min-var    w=[0.335 0.516 0.149]  ret=0.0549  vol=0.0834  sharpe=0.418
tangency   w=[0.51  0.367 0.123]  ret=0.0616  vol=0.0911  sharpe=0.457
equal      w=[0.333 0.333 0.333]  ret=0.0567  vol=0.0885  sharpe=0.415
```

The tangency portfolio wins on Sharpe — **if the inputs are true**. Notice how close plain equal weighting (1/N) already is: 0.415 vs 0.457. Keep that gap in mind; section 9 shows that estimation noise can easily be larger than it.

> **Interview angle:** "Why does the min-variance portfolio not depend on expected returns, and why is that useful?" Because its objective contains only `Σ`. Covariances are estimated far more precisely than means, so GMV weights are much more stable out of sample.

---

## 8. Real constraints with `scipy.optimize`

A real mandate says things like: long-only, fully invested, no single sleeve above 50%, gross leverage at most 1.5×. No closed form handles all that, so you call a solver. `scipy.optimize.minimize` with `method="SLSQP"` supports bounds, equality and inequality constraints.

```python
from scipy.optimize import minimize

def neg_sharpe(w):
    return -(w @ mu - rf) / np.sqrt(w @ cov @ w)

constraints = [{"type": "eq", "fun": lambda w: w.sum() - 1.0}]   # fully invested
bounds = [(0.0, 0.5)] * 3                                          # long-only, max 50% each
w0 = np.ones(3) / 3

res = minimize(neg_sharpe, w0, method="SLSQP", bounds=bounds, constraints=constraints)
w = res.x
print("success:", res.success, "|", res.message)
print("weights:", np.round(w, 4), "sum =", round(w.sum(), 6))
print(f"return={w @ mu:.4f}  vol={np.sqrt(w @ cov @ w):.4f}  sharpe={-res.fun:.4f}")
```

```text
success: True | Optimization terminated successfully
weights: [0.5   0.372 0.128] sum = 1.0
return=0.0613  vol=0.0903  sharpe=0.4571
```

The unconstrained tangency had 51% in EQ; the 50% cap binds and the solver redistributes the last 1%. The Sharpe ratio barely moves (0.4571 vs 0.457): a binding constraint costs something, but here very little.

Things to know about the scipy interface:

| Item | Meaning |
|---|---|
| `minimize` only minimises | To maximise Sharpe, minimise `-Sharpe` |
| `{"type": "eq", "fun": f}` | Requires `f(w) == 0` |
| `{"type": "ineq", "fun": f}` | Requires `f(w) >= 0` (not `<= 0`!) |
| `res.success` | **Always check**; a failed solve still returns an `x` |

A gross-leverage cap `sum(|w|) ≤ L` is written `{"type": "ineq", "fun": lambda w: L - np.abs(w).sum()}`. `abs` has a kink at zero, which gradient methods dislike; the standard fix is to split each weight into a long and a short part `w = w⁺ − w⁻` with both ≥ 0 and constrain `sum(w⁺ + w⁻) ≤ L`, which is linear. For larger problems teams use a dedicated convex modelling tool (for example CVXPY with a quadratic-programming solver) rather than generic SLSQP.

> **Common misconception:** "The solver said it converged, so the answer is right." Convergence means the solver found a point where its stopping rule fired, for *your* inputs. Garbage inputs give a precisely optimal garbage portfolio.

---

## 9. Estimation error: why naive optimisers are unstable

You never know `μ` and `Σ`. You estimate them from history, and the estimates are noisy — especially the means.

### How noisy is a mean? A hand calculation

The standard error of a sample mean is `σ / sqrt(n)`. In annual units, with `T` years of data:

```text
SE(annual mean) ≈ annual vol / sqrt(T years)
EQ: vol 16%, 1 year of data   -> SE ≈ 16% / 1     = 16%
EQ: vol 16%, 10 years of data -> SE ≈ 16% / 3.16  ≈ 5.1%
```

Daily sampling does not help: 252 daily observations still span only one year, and the mean's precision depends on the time span. With one year of data, an asset whose true expected return is 8% can easily show −8% or +24%. The optimiser treats that number as truth.

### A simulation

Draw one year of daily returns from the *true* distribution of section 7, estimate `μ` and `Σ`, and compute the weights. Repeat 1000 times.

```python
# continues from the section 6 setup (mu, cov, rf = 0.02)
rng = np.random.default_rng(42)
days = 252

def tangency(m, c):
    y = np.linalg.solve(c, m - rf)
    return y / y.sum()

def min_var(c):
    x = np.linalg.solve(c, np.ones(len(c)))
    return x / x.sum()

w_tan, w_mv = [], []
for trial in range(1000):
    # one year of daily returns drawn from the TRUE distribution
    r = rng.multivariate_normal(mu / days, cov / days, size=days)
    m_hat = r.mean(axis=0) * days
    c_hat = np.cov(r, rowvar=False) * days
    w_tan.append(tangency(m_hat, c_hat))
    w_mv.append(min_var(c_hat))
    if trial < 3:
        print(f"trial {trial}: mu_hat={np.round(m_hat, 3)}  tangency w={np.round(w_tan[-1], 2)}")

w_tan, w_mv = np.array(w_tan), np.array(w_mv)
print("true tangency :", np.round(tangency(mu, cov), 3))
print("tangency EQ weight 5th..95th pct:", np.round(np.percentile(w_tan[:, 0], [5, 50, 95]), 2))
print("true min-var  :", np.round(min_var(cov), 3))
print("min-var  EQ weight 5th..95th pct:", np.round(np.percentile(w_mv[:, 0], [5, 50, 95]), 2))
```

```text
trial 0: mu_hat=[ 0.168 -0.088 -0.007]  tangency w=[-2.11  3.26 -0.16]
trial 1: mu_hat=[0.009 0.018 0.026]  tangency w=[ 0.97  0.92 -0.89]
trial 2: mu_hat=[ 0.346 -0.291  0.069]  tangency w=[-5.65  8.36 -1.71]
true tangency : [0.51  0.367 0.123]
tangency EQ weight 5th..95th pct: [-2.65  0.36  2.32]
true min-var  : [0.335 0.516 0.149]
min-var  EQ weight 5th..95th pct: [0.29 0.33 0.38]
```

This is the opening scenario, reproduced:

- The estimated mean for EQ ranges from 0.9% to 34.6% in just three trials. The true value is 8%.
- The tangency EQ weight swings from −265% to +232% across trials. In trial 2 the estimated excess returns sum to a negative number, so normalising "to sum to 1" flips the signs and the result is meaningless.
- The **minimum-variance** weights stay between 29% and 38%. Same data, same code — but no means.

Even without noise the tangency weights are touchy. With the *true* inputs, raising GOLD's expected return by just one percentage point (5% → 6%, far less than its estimation error) moves GOLD's weight from 12.3% to 21.4%.

Richard Michaud called mean-variance optimisers "error maximisers": they overweight assets whose returns were *over*-estimated and underweight those that were underestimated, because that is exactly what looks attractive.

> **Interview angle:** "Your optimiser's weights jump around every rebalance. List fixes." Constrain (long-only, caps, turnover limits); shrink inputs (covariance shrinkage, shrink means toward a common value or use a model such as Black–Litterman); drop means (min-variance, risk parity); average over resampled inputs; penalise turnover in the objective.

---

## 10. Shrinkage: making the inputs less noisy

**Shrinkage** blends a noisy estimate with a simple, stable **target**:

```text
Σ_shrunk = δ · F + (1 − δ) · S          0 ≤ δ ≤ 1
```

`S` is the sample covariance, `F` the target, `δ` the **shrinkage intensity**. Common targets: the diagonal of `S` (keep variances, set correlations to zero), a constant-correlation matrix, or a one-factor (market) model. You trade a little **bias** for a large drop in **variance** of the estimate — the same trade as Ridge regression in topic 16.

Ledoit and Wolf (2004) derived a formula that picks `δ` from the data; `sklearn.covariance.LedoitWolf` implements one version. Here we keep `δ` fixed to see its effect.

The setup that hurts most: **many assets, few observations**. Below, 20 assets and only 60 days of returns, with a true covariance built from a one-factor model.

```python
import numpy as np

rng = np.random.default_rng(42)
n_assets, n_obs = 20, 60

# true daily covariance from a one-factor model: beta * beta' * var_m + diagonal noise
beta = rng.uniform(0.5, 1.5, n_assets)
true_cov = np.outer(beta, beta) * 0.01**2 + np.diag(rng.uniform(0.01, 0.02, n_assets) ** 2)

def min_var(c):
    x = np.linalg.solve(c, np.ones(len(c)))
    return x / x.sum()

def true_vol(w):
    return np.sqrt(w @ true_cov @ w) * np.sqrt(252)   # annualised, using the TRUE covariance

r = rng.multivariate_normal(np.zeros(n_assets), true_cov, size=n_obs)
S = np.cov(r, rowvar=False)
F = np.diag(np.diag(S))                     # target: keep variances, zero correlations

print(f"condition number  true={np.linalg.cond(true_cov):8.1f}  sample={np.linalg.cond(S):8.1f}")
for delta in [0.0, 0.25, 0.5, 0.75]:
    shrunk = delta * F + (1 - delta) * S
    w = min_var(shrunk)
    print(f"delta={delta:.2f}  cond={np.linalg.cond(shrunk):7.1f}  "
          f"max|w|={np.abs(w).max():.3f}  true vol={true_vol(w):.4f}")
print(f"oracle (true cov)                        true vol={true_vol(min_var(true_cov)):.4f}")
print(f"equal weight                             true vol={true_vol(np.ones(n_assets) / n_assets):.4f}")
```

```text
condition number  true=    23.8  sample=    70.4
delta=0.00  cond=   70.4  max|w|=0.290  true vol=0.1671
delta=0.25  cond=   23.5  max|w|=0.205  true vol=0.1508
delta=0.50  cond=   12.1  max|w|=0.156  true vol=0.1511
delta=0.75  cond=    6.1  max|w|=0.110  true vol=0.1575
oracle (true cov)                        true vol=0.1367
equal weight                             true vol=0.1788
```

"True vol" is the volatility the portfolio will *actually* have — the out-of-sample number that matters. The raw sample covariance is badly conditioned (70 vs 24): it believes in spurious hedges, builds a 29% position and delivers 16.7% vol. Shrinking 25–50% cuts that to about 15.1%, closer to the oracle 13.7%. Too much shrinkage (75%) throws away real correlation and gets worse again. Equal weight loses here because there is a real factor structure to exploit.

The exact numbers depend on the seed; the shape (a sweet spot in the middle) is the robust lesson. If `n_obs < n_assets`, the sample covariance is **singular** (rank at most `n_obs − 1`) and `solve` fails or returns nonsense; shrinkage then becomes mandatory, not optional.

Means can be shrunk too: pull each asset's estimated mean toward the cross-sectional average, or replace them with equilibrium returns implied by market weights (the starting point of the Black–Litterman model).

---

## 11. Risk parity: allocating risk instead of capital

A 60/40 stock/bond portfolio looks balanced in dollars, but stocks are far more volatile, so most of its *risk* comes from stocks. **Risk parity** sets weights so that each asset contributes the same share of portfolio risk, and needs no expected returns.

### Risk contribution

```text
RC_i = w_i · (Σw)_i            sum over i of RC_i = wᵀΣw = σ²_p
share_i = RC_i / σ²_p
```

`(Σw)_i` is how much the portfolio variance responds to a little more of asset `i`. Multiply by how much of it you hold and you get its contribution.

### Two assets by hand: inverse volatility

For two assets, equal risk contribution is reached exactly with weights proportional to `1/σ`, whatever the correlation. With A (σ 20%) and B (σ 10%): `1/0.2 = 5`, `1/0.1 = 10`, so `w = (5/15, 10/15) = (1/3, 2/3)`. Check with `Σ = [[0.04, 0.006], [0.006, 0.01]]`:

```text
Σw  = (0.04/3 + 0.006×2/3,  0.006/3 + 0.01×2/3) = (0.017333, 0.008667)
RC  = (1/3 × 0.017333,  2/3 × 0.008667)        = (0.005778, 0.005778)   equal
```

With three or more assets, inverse volatility ignores correlations and is only an approximation. Solve numerically:

```python
# continues from the section 6 setup (vol, cov); minimize imported in section 8
def risk_contrib(w):
    # share of portfolio variance coming from each asset; the shares sum to 1
    return w * (cov @ w) / (w @ cov @ w)

def objective(w):
    return np.sum((risk_contrib(w) - 1 / len(w)) ** 2)

res = minimize(objective, np.ones(3) / 3, method="SLSQP",
               bounds=[(0.0, 1.0)] * 3,
               constraints=[{"type": "eq", "fun": lambda w: w.sum() - 1}],
               options={"ftol": 1e-12})
w_rp = res.x
inv_vol = (1 / vol) / (1 / vol).sum()

print("risk parity  w =", np.round(w_rp, 3), " contrib =", np.round(risk_contrib(w_rp), 3))
print("inverse vol  w =", np.round(inv_vol, 3), " contrib =", np.round(risk_contrib(inv_vol), 3))
print("equal weight w =", np.round(np.ones(3) / 3, 3), " contrib =", np.round(risk_contrib(np.ones(3) / 3), 3))
```

```text
risk parity  w = [0.326 0.404 0.269]  contrib = [0.333 0.333 0.333]
inverse vol  w = [0.294 0.392 0.314]  contrib = [0.265 0.324 0.412]
equal weight w = [0.333 0.333 0.333]  contrib = [0.343 0.227 0.43 ]
```

GOLD's positive correlation with BOND makes it a bigger risk contributor than its volatility alone suggests, so true risk parity holds less GOLD than inverse vol does.

| Method | Needs μ? | Needs Σ? | Typical behaviour |
|---|---|---|---|
| Equal weight (1/N) | No | No | Robust, ignores risk differences |
| Inverse volatility | No | Variances only | Simple, ignores correlation |
| Risk parity (ERC) | No | Yes | Balanced risk, low-vol assets get large weights |
| Minimum variance | No | Yes | Concentrates in low-vol, low-corr assets |
| Max Sharpe | Yes | Yes | Best on paper, most sensitive to errors |

Risk parity funds often **lever** the result, because a portfolio dominated by bonds has low volatility. Leverage brings its own risks (funding cost, margin calls, the case where stocks and bonds fall together).

---

## 12. Engineering an optimiser in production

The maths is a page; a dependable optimiser service is the real job.

```text
 returns store --> estimator --------> optimiser ---------> checks -----------> orders
 (Parquet/DB)      mu, Sigma,          objective +          weights sum,        target - current
                   shrinkage,          constraints,         caps, turnover,     positions,
                   PSD repair          solver status        diff vs last run    cost estimate
```

Checklist:

- **Units:** daily vs annual. In an objective such as `wᵀμ − λ·wᵀΣw`, or with a volatility cap, mixing an annual `μ` with a daily `Σ` shrinks the risk term 252 times and silently produces a far more aggressive answer. (The pure Sharpe ratio is scale-free, so the tangency weights would survive this bug — another reason it can go unnoticed.)
- **Shape:** `np.cov(returns)` treats *rows* as variables. A `(252, 3)` array gives a `252 × 252` matrix. Use `rowvar=False`.
- **PSD repair:** covariance built from pairwise data with gaps can have a slightly negative eigenvalue. Clip eigenvalues at a small positive floor (topic 15) before optimising.
- **Solver status:** fail loudly on `res.success == False`; fall back to the last good weights.
- **Turnover:** add a penalty `κ · sum(|w − w_prev|)` or a hard cap. Fewer trades means lower costs (topic 25) and fewer surprises.
- **Sanity diff:** alert if any weight moved more than X percentage points since the last run; a human looks before orders go out.
- **Reproducibility:** log inputs, config, library versions and the output so a run can be replayed (topic 36).
- **Tests:** two-asset cases with known closed-form answers make excellent unit tests.

> **Try it yourself:** add a turnover penalty to the SLSQP example in section 8: minimise `neg_sharpe(w) + k * np.abs(w - w_prev).sum()` with `w_prev = [0.4, 0.4, 0.2]`, starting from `w_prev`. With `k = 0.05` the solution moves only part of the way toward the tangency weights; with `k = 0.5` trading is so expensive that it does not move at all.

---

## 13. Practice exercises

### Exercise 1 — Volatility of a two-asset mix

Weights `(0.6, 0.4)`, volatilities 30% and 20%. Compute the portfolio volatility for correlation 0 and for correlation 1.

**Answer:** For `ρ = 0`: variance `= 0.36 × 0.09 + 0.16 × 0.04 = 0.0324 + 0.0064 = 0.0388`, vol `= sqrt(0.0388) = 19.70%`. For `ρ = 1`: vol is the weighted average `0.6 × 0.30 + 0.4 × 0.20 = 26%`. Running the numbers in NumPy prints `rho=0.0: vol=0.1970` and `rho=1.0: vol=0.2600`. Diversification removed more than six points of volatility.

### Exercise 2 — Minimum-variance weight with zero correlation

Same two assets (30% and 20% vol), `ρ = 0`. What weight in the first asset minimises variance?

**Answer:** With `σ12 = 0` the formula becomes `w1 = σ2² / (σ1² + σ2²) = 0.04 / (0.09 + 0.04) = 0.3077`. About 31% in the riskier asset, 69% in the safer one. Each weight is proportional to `1/σ²` (inverse variance) when assets are uncorrelated.

### Exercise 3 — Add a gross-leverage cap

Two similar equity sleeves (μ 8% and 7%, vol 16% each, correlation 0.9) and a bond sleeve (μ 4%, vol 12%, correlation −0.2 to both). Compute the unconstrained tangency portfolio (r_f = 2%) and then cap gross exposure `sum(|w|)` at 1.1.

**Answer:**

```python
mu = np.array([0.08, 0.07, 0.04])           # two similar equity sleeves + bonds
vol = np.array([0.16, 0.16, 0.12])
corr = np.array([[1.0, 0.9, -0.2], [0.9, 1.0, -0.2], [-0.2, -0.2, 1.0]])
cov = np.outer(vol, vol) * corr             # neg_sharpe from section 8 reads these globals

y = np.linalg.solve(cov, mu - rf)
w_free = y / y.sum()
print("unconstrained:", np.round(w_free, 3), "gross =", round(np.abs(w_free).sum(), 3),
      "sharpe =", round(-neg_sharpe(w_free), 4))

cons = [{"type": "eq", "fun": lambda w: w.sum() - 1.0},
        {"type": "ineq", "fun": lambda w: 1.1 - np.abs(w).sum()}]   # 'ineq' means fun(w) >= 0
res = minimize(neg_sharpe, np.ones(3) / 3, method="SLSQP",
               bounds=[(-1.0, 1.0)] * 3, constraints=cons)
print("gross <= 1.1 :", np.round(res.x, 3), "gross =", round(np.abs(res.x).sum(), 3),
      "sharpe =", round(-res.fun, 4))
```

```text
unconstrained: [ 0.696 -0.141  0.445] gross = 1.282 sharpe = 0.4512
gross <= 1.1 : [ 0.607 -0.05   0.443] gross = 1.1 sharpe = 0.4502
```

The optimiser shorts the slightly worse twin to fund the better one — a classic pattern with highly correlated assets. The cap shrinks that long/short bet and costs only 0.001 of Sharpe, which on noisy inputs is well worth it.

### Exercise 4 — Debug the covariance

A colleague's optimiser crashes with a shape error. The code is `cov = np.cov(returns)` where `returns` has shape `(252, 3)`. What is wrong?

**Answer:** `np.cov` treats each **row** as a variable by default (`rowvar=True`), so it returns the covariance between 252 "variables" (days): `np.cov(returns).shape` prints `(252, 252)`. Use `np.cov(returns, rowvar=False)`, which prints `(3, 3)`. A good guard is `assert cov.shape == (n_assets, n_assets)`.

### Exercise 5 — Risk contributions of a 50/50 portfolio

Using `Σ = [[0.04, 0.006], [0.006, 0.01]]` and weights `(0.5, 0.5)`, compute each asset's share of portfolio variance.

**Answer:** `Σw = (0.04×0.5 + 0.006×0.5, 0.006×0.5 + 0.01×0.5) = (0.023, 0.008)`. `RC = (0.5 × 0.023, 0.5 × 0.008) = (0.0115, 0.004)`, total `0.0155` (matching section 5). Shares: `0.0115 / 0.0155 = 74.2%` and `25.8%`. Half the capital, three quarters of the risk.

### Exercise 6 — How much data to pin down a mean?

An asset has annual volatility 20%. How precisely do 5 years of data estimate its annual mean? How many years would you need for a standard error of 1%?

**Answer:** `SE = 20% / sqrt(5) = 8.94%`. For `SE = 1%`: `sqrt(T) = 20`, so `T = 400` years. You will never have that, which is why serious optimisers either avoid estimated means or shrink them hard.

### Exercise 7 — Interview: the 300% bond position

"Your optimiser proposes +300% bonds, −210% equities. The PM asks if it's a bug. What do you say and do?"

**Answer:** It is probably not a code bug but the optimiser amplifying estimation error in `μ` (and possibly an ill-conditioned `Σ`). Steps: verify units and shapes; check the condition number of `Σ`; recompute with min-variance to see if the extreme weights come from the means; add the mandate's constraints (long-only or gross cap, per-asset caps, turnover limit); shrink the covariance and the means; compare against equal-weight and risk-parity baselines; and add an automatic alert for weight changes larger than a threshold.

---

## 14. Summary

- An optimisation problem = decision variables + objective + constraints. Convex problems (like minimum variance with linear constraints) have one global minimum, so solvers are reliable.
- Portfolio return is `wᵀμ`, variance is `wᵀΣw`. Diversification comes from the covariance term: with `ρ < 1`, mixing assets reduces risk below the weighted average.
- The efficient frontier is the set of minimum-variance portfolios for each target return; below the minimum-variance point portfolios are inefficient.
- Minimum-variance `Σ⁻¹1 / 1ᵀΣ⁻¹1` needs no means; tangency `∝ Σ⁻¹(μ − r_f)` maximises Sharpe but is extremely sensitive to `μ`.
- Use `scipy.optimize.minimize(method="SLSQP")` for constraints; remember `ineq` means `≥ 0` and always check `res.success`.
- Means are estimated very imprecisely (`SE ≈ σ / sqrt(years)`), which makes naive optimisers "error maximisers". Fix with constraints, shrinkage, mean-free methods (min-variance, risk parity) and turnover control.

### Key terms

| Term | Plain meaning |
|---|---|
| Objective function | The number the optimiser minimises or maximises |
| Constraint / bound | A rule every allowed solution must obey; a bound limits one variable |
| Convex problem | Bowl-shaped problem where any local minimum is the global one |
| Efficient frontier | Lowest possible risk for each level of expected return |
| Minimum-variance portfolio | The single lowest-risk fully-invested portfolio |
| Tangency (max-Sharpe) portfolio | The portfolio with the best return per unit of risk |
| Estimation error | The gap between estimated and true `μ` / `Σ` |
| Shrinkage | Blending a noisy estimate with a stable target |
| Risk parity | Weights chosen so each asset contributes equal risk |
| Risk contribution | `w_i · (Σw)_i`, one asset's part of portfolio variance |

### Further reading

- Harry Markowitz, "Portfolio Selection", *Journal of Finance* (1952) — the original paper.
- Olivier Ledoit & Michael Wolf, "Honey, I Shrunk the Sample Covariance Matrix" (2004) — shrinkage in practice.
- The SciPy documentation for `scipy.optimize.minimize` (SLSQP section).

**Next:** topic 18 moves from cross-sections of assets to a single series over time — prices, returns and stationarity.
