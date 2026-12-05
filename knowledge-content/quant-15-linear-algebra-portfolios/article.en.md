# Linear Algebra for Portfolios – Covariance, Eigenvectors & PCA

## 1. Why this matters for a quant developer

Your risk service receives a book of 400 positions every second. It must answer: what is today's portfolio return, how volatile is the book, which positions drive the risk, and how many SPY futures would neutralise the market exposure? Written as loops over positions, each answer is slow and error-prone. Written as **vectors and matrices**, each is one line of NumPy that runs in microseconds.

Linear algebra is the language of portfolios:

| Question | Linear-algebra answer |
|---|---|
| Portfolio return today | dot product `w · r` |
| Portfolio returns for 1,000 days | matrix–vector product `R @ w` |
| Portfolio volatility | quadratic form `sqrt(wᵀ Σ w)` |
| Hedge notionals to cancel exposures | solve a linear system `A x = b` |
| "Is this covariance matrix usable?" | eigenvalues ≥ 0 (positive semi-definite) |
| The hidden "market factor" | first principal component (PCA) |
| "Will my optimiser blow up?" | condition number |

This topic builds each of these by hand on 2×2 examples, then in NumPy. The maths stays at the level you need to write and debug risk and portfolio code.

---

## 2. Vectors and matrices as portfolios and returns

A **vector** is an ordered list of numbers. In portfolio code it usually means "one number per asset":

- **Weight vector** `w`: fraction of capital in each asset, e.g. `[0.5, 0.3, 0.2]` for SPY, TLT, GLD. Weights of a fully invested long-only portfolio sum to 1; a long/short book can have negative weights.
- **Return vector** `r`: each asset's return over one period.

A **matrix** is a 2-D table. The standard layout for return data is **rows = time, columns = assets**:

```text
              SPY      TLT      GLD
  day 1     0.020   -0.010    0.030      R has shape (T, N)
  day 2    -0.010    0.005    0.000      T = number of days
  day 3     0.004    0.002   -0.010      N = number of assets
  day 4     0.000    0.010    0.005
```

Keeping this convention everywhere saves hours of debugging. Most bugs in portfolio code are **shape bugs**: a matrix transposed by accident, or a function that expects `(N, T)` receiving `(T, N)`.

> **Common misconception:** "Weights and dollar positions are interchangeable." They are not: weights are fractions of capital, positions are currency amounts. `return = w · r` needs weights; `PnL = positions · r` needs dollars. Mixing them gives answers off by the size of the book.

---

## 3. The dot product is the portfolio return

The **dot product** multiplies matching entries and adds them up:

```text
w · r = w1·r1 + w2·r2 + ... + wN·rN
```

### Worked example by hand

`w = [0.5, 0.3, 0.2]`, `r = [2%, -1%, 3%]`:

`0.5 × 2% + 0.3 × (-1%) + 0.2 × 3% = 1.0% - 0.3% + 0.6% = 1.3%`.

For many days at once, the **matrix–vector product** `R @ w` computes one dot product per row, i.e. one portfolio return per day. Shapes must line up: `(T, N) @ (N,) -> (T,)`.

```python
import numpy as np

# Portfolio weights (fractions of capital) and one day's returns
w = np.array([0.5, 0.3, 0.2])          # SPY, TLT, GLD
r = np.array([0.02, -0.01, 0.03])

print(f"portfolio return (dot): {w @ r:.4f}")

# Many days at once: R has shape (days, assets), R @ w has shape (days,)
R = np.array([
    [0.02, -0.01, 0.03],
    [-0.01, 0.005, 0.00],
    [0.004, 0.002, -0.01],
    [0.00, 0.01, 0.005],
])
print("daily portfolio returns:", R @ w)
print("shapes:", R.shape, "@", w.shape, "->", (R @ w).shape)
```

```text
portfolio return (dot): 0.0130
daily portfolio returns: [ 0.013  -0.0035  0.0006  0.004 ]
shapes: (4, 3) @ (3,) -> (4,)
```

Note that `R @ w` assumes the weights stay fixed each day (daily rebalancing). A buy-and-hold portfolio drifts as prices move; that bookkeeping belongs to the backtester (topic 34).

---

## 4. The covariance matrix

For N assets, the **covariance matrix** `Σ` (Sigma) is the N×N table of all pairwise covariances (topic 14):

```text
        Σ = | Var(1)      Cov(1,2)  ...  Cov(1,N) |
            | Cov(2,1)    Var(2)    ...  Cov(2,N) |
            | ...                                 |
            | Cov(N,1)    ...            Var(N)   |
```

It is **symmetric** (`Cov(i,j) = Cov(j,i)`) and its diagonal holds the variances.

From a de-meaned return matrix `Xc` (each column minus its mean), the whole matrix is one product:

```text
Σ = Xcᵀ Xc / (T - 1)
```

### Worked example by hand

Three days, two assets: `x = [1%, -1%, 3%]`, `y = [0%, 1%, 2%]`. Means are 1% and 1%.

- Deviations: x → `[0, -2, 2]%`, y → `[-1, 0, 1]%`.
- `Var(x) = (0 + 4 + 4) / 2 = 4` (%²) `= 0.0004`.
- `Var(y) = (1 + 0 + 1) / 2 = 1` (%²) `= 0.0001`.
- `Cov(x, y) = (0 + 0 + 2) / 2 = 1` (%²) `= 0.0001`.

A second way to build `Σ`: from volatilities and a correlation matrix, `Σ = D C D` with `D = diag(vols)`. With vols 20% and 10% and correlation 0.5: `Σ12 = 0.2 × 0.5 × 0.1 = 0.01`.

```python
import numpy as np

# Three days of returns for two assets (rows = days, columns = assets)
X = np.array([
    [0.01, 0.00],
    [-0.01, 0.01],
    [0.03, 0.02],
])

Xc = X - X.mean(axis=0)                 # de-mean each column
cov_manual = Xc.T @ Xc / (X.shape[0] - 1)
print("manual cov:\n", cov_manual)
print("np.cov(rowvar=False):\n", np.cov(X, rowvar=False))

# Building a covariance matrix from vols and a correlation matrix
vols = np.array([0.20, 0.10])
corr = np.array([[1.0, 0.5],
                 [0.5, 1.0]])
D = np.diag(vols)
Sigma = D @ corr @ D
print("Sigma = D @ corr @ D:\n", Sigma)
```

```text
manual cov:
 [[4.e-04 1.e-04]
 [1.e-04 1.e-04]]
np.cov(rowvar=False):
 [[4.e-04 1.e-04]
 [1.e-04 1.e-04]]
Sigma = D @ corr @ D:
 [[0.04 0.01]
 [0.01 0.01]]
```

`np.cov` treats **rows as variables** by default. With the `(T, N)` layout you must pass `rowvar=False` (exercise 5 shows what happens if you forget). Covariances scale with time like variances: daily `Σ × 252` gives an annual `Σ` under the usual independence assumption.

---

## 5. Portfolio variance: `wᵀ Σ w`

The variance of a portfolio return `w · r` is the **quadratic form**:

```text
Var(portfolio) = wᵀ Σ w = sum over i, j of  w_i · w_j · Σ_ij
```

For two assets this expands to the formula from topic 14: `w1²σ1² + w2²σ2² + 2·w1·w2·σ12`.

### Worked example by hand

Annual vols 20% and 10%, correlation 0.5 (the `Σ` above), weights 60% / 40%:

```text
w1²σ1²       = 0.36 × 0.04          = 0.0144
w2²σ2²       = 0.16 × 0.01          = 0.0016
2·w1·w2·σ12  = 2 × 0.6 × 0.4 × 0.01 = 0.0048
total variance                      = 0.0208  -> volatility = sqrt(0.0208) = 14.42%
```

The weighted average of the vols would be `0.6 × 20% + 0.4 × 10% = 16%`. The portfolio is less volatile (14.42%) because the correlation is below 1: that gap is **diversification**.

### Risk contributions

Which position drives the risk? Each asset's **risk contribution** is `w_i × (Σ w)_i`, and the contributions add up exactly to the variance:

- `Σ w = [0.04 × 0.6 + 0.01 × 0.4, 0.01 × 0.6 + 0.01 × 0.4] = [0.028, 0.010]`
- contributions `= [0.6 × 0.028, 0.4 × 0.010] = [0.0168, 0.0040]`, sum 0.0208 ✓
- shares: 80.8% and 19.2%.

The asset with 60% of the capital carries 81% of the risk. Risk parity (topic 17) is built on equalising these shares.

```python
import numpy as np

Sigma = np.array([[0.04, 0.01],     # annual covariance: vols 20% and 10%, corr 0.5
                  [0.01, 0.01]])
w = np.array([0.6, 0.4])

var_p = w @ Sigma @ w               # w^T Sigma w
vol_p = np.sqrt(var_p)
print(f"portfolio variance = {var_p:.4f}   volatility = {vol_p:.4%}")

# Risk contribution of each asset: w_i * (Sigma w)_i, sums to the variance
marginal = Sigma @ w
contrib = w * marginal
print("Sigma @ w        :", marginal)
print("contributions    :", contrib, " sum =", round(contrib.sum(), 4))
print("share of risk    :", np.round(contrib / var_p, 3))
```

```text
portfolio variance = 0.0208   volatility = 14.4222%
Sigma @ w        : [0.028 0.01 ]
contributions    : [0.0168 0.004 ]  sum = 0.0208
share of risk    : [0.808 0.192]
```

> **Interview angle:** "Two assets each with 20% vol and correlation ρ, 50/50 weights. What is the portfolio vol?" `sqrt(0.5 × 0.04 × (1 + ρ)) = 20% × sqrt((1 + ρ)/2)`. At ρ = 1 it stays 20%; at ρ = 0 it is 14.1%; at ρ = -1 it is 0. Be ready to derive it from `wᵀΣw`.

---

## 6. Matrix inverse and solving linear systems: hedging

Many trading questions are **linear systems** `A x = b`: "find the amounts x such that the combined exposures equal b".

### Worked example by hand: a two-instrument hedge

Your book has $500k of exposure to the market factor and $200k to a tech factor. You can hedge with SPY and QQQ futures. Per $1 of notional:

| | SPY | QQQ |
|---|---|---|
| Market exposure | 1.0 | 1.0 |
| Tech exposure | 0.2 | 0.8 |

Find notionals `x1` (SPY) and `x2` (QQQ) so that the total exposure is zero:

```text
1.0·x1 + 1.0·x2 = -500k
0.2·x1 + 0.8·x2 = -200k
```

From the first line `x1 = -500k - x2`. Substitute: `-100k - 0.2·x2 + 0.8·x2 = -200k`, so `0.6·x2 = -100k`, `x2 = -166.7k` and `x1 = -333.3k`. Short $333k of SPY and $167k of QQQ.

The **inverse** `A⁻¹` is the matrix with `A⁻¹ A = I`. For 2×2: `A⁻¹ = (1/det) × [[d, -b], [-c, a]]` with `det = ad - bc`. Here `det = 1.0 × 0.8 - 1.0 × 0.2 = 0.6`. If `det = 0` the instruments are redundant and there is no unique hedge.

```python
import numpy as np

# Rows = risk factors (market, tech); columns = hedge instruments (SPY, QQQ)
# Each entry: factor exposure per $1 of the instrument
A = np.array([[1.0, 1.0],
              [0.2, 0.8]])
book = np.array([500_000, 200_000])     # the book's $ exposure to each factor

# Find hedge notionals x such that A @ x + book = 0
x = np.linalg.solve(A, -book)
print("hedge notionals ($):", np.round(x, 2))
print("residual exposure  :", np.round(A @ x + book, 6))

# The same with an explicit inverse (fine for 2x2, avoid for big systems)
print("det(A) =", round(np.linalg.det(A), 4))
print("inv(A) =\n", np.linalg.inv(A))
```

```text
hedge notionals ($): [-333333.33 -166666.67]
residual exposure  : [0. 0.]
det(A) = 0.6
inv(A) =
 [[ 1.33333333 -1.66666667]
 [-0.33333333  1.66666667]]
```

**Use `np.linalg.solve(A, b)` rather than `np.linalg.inv(A) @ b`.** `solve` factorises A once and is faster and more accurate; computing the full inverse does extra work and amplifies rounding error when A is badly conditioned (section 10). The same applies to `Σ⁻¹` inside portfolio optimisers (topic 17).

---

## 7. Positive semi-definite matrices

A variance can never be negative, so for every possible weight vector `w`:

```text
wᵀ Σ w >= 0
```

A symmetric matrix with this property is **positive semi-definite** (PSD). Equivalently, **all its eigenvalues are ≥ 0** (section 8). A covariance matrix computed in one go from a complete, aligned return matrix is always PSD. Trouble starts when you **assemble** it from pieces:

- correlations estimated pairwise over different date ranges (one asset listed later, holidays differ),
- a trader overriding one correlation "by judgement",
- stress scenarios that set some correlations to 1 or -1 by hand.

Example: A–B correlation 0.9 and A–C 0.9 imply B and C must be strongly *positively* related, yet someone sets B–C to -0.5. That set of numbers is impossible:

```python
import numpy as np

# Pairwise correlations estimated separately (e.g. from different date ranges)
C = np.array([[1.0, 0.9, 0.9],
              [0.9, 1.0, -0.5],
              [0.9, -0.5, 1.0]])

vals, vecs = np.linalg.eigh(C)          # eigh: for symmetric matrices
print("eigenvalues:", np.round(vals, 4))

# A portfolio along the eigenvector of the negative eigenvalue
w = vecs[:, 0]
print("weights:", np.round(w, 4), " 'variance' w^T C w =", round(w @ C @ w, 4))

# Simple repair: clip negative eigenvalues, rebuild, rescale diagonal to 1
vals_fixed = np.clip(vals, 1e-6, None)
C_fixed = vecs @ np.diag(vals_fixed) @ vecs.T
d = np.sqrt(np.diag(C_fixed))
C_fixed = C_fixed / np.outer(d, d)
print("repaired:\n", np.round(C_fixed, 3))
print("repaired eigenvalues:", np.round(np.linalg.eigvalsh(C_fixed), 4))
```

```text
eigenvalues: [-0.5471  1.5     2.0471]
weights: [-0.6353  0.5461  0.5461]  'variance' w^T C w = -0.5471
repaired:
 [[ 1.     0.596  0.596]
 [ 0.596  1.    -0.29 ]
 [ 0.596 -0.29   1.   ]]
repaired eigenvalues: [0.     1.2896 1.7104]
```

The broken matrix claims a portfolio (short A, long B and C) has **negative variance**. An optimiser will happily pile into that portfolio, believing it has found risk-free money. The eigenvalue-clipping repair is simple and common; more careful methods find the *nearest* valid correlation matrix (Higham's algorithm). Whichever you use, **check eigenvalues whenever a covariance matrix is assembled by hand or from mixed sources.**

---

## 8. Eigenvalues and eigenvectors

An **eigenvector** `v` of a matrix `S` is a direction that S only stretches, never rotates; the stretch factor is the **eigenvalue** `λ`:

```text
S v = λ v
```

For a covariance matrix the meaning is concrete: each eigenvector is a **portfolio direction**, and its eigenvalue is the **variance of that portfolio** (for a unit-length v). The eigenvectors of a symmetric matrix are perpendicular to each other, so they split total risk into independent pieces.

### Worked example by hand

`S = [[2, 1], [1, 2]]` (think: two assets with variance 2 and covariance 1).

- Try `v = [1, 1]`: `S v = [2 + 1, 1 + 2] = [3, 3] = 3 · v`, so `λ = 3`.
- Try `v = [1, -1]`: `S v = [2 - 1, 1 - 2] = [1, -1] = 1 · v`, so `λ = 1`.

The "both together" direction has variance 3; the "long one, short the other" direction has variance 1. The eigenvalues add up to the trace (sum of the diagonal): `3 + 1 = 2 + 2`. Total variance is preserved; it is only redistributed between directions.

```python
import numpy as np

S = np.array([[2.0, 1.0],
              [1.0, 2.0]])
vals, vecs = np.linalg.eigh(S)          # ascending eigenvalues
print("eigenvalues :", vals)
print("eigenvectors (columns):\n", np.round(vecs, 4))

v = vecs[:, 1]
print("S @ v =", S @ v, "  lambda * v =", vals[1] * v)
```

```text
eigenvalues : [1. 3.]
eigenvectors (columns):
 [[-0.7071  0.7071]
 [ 0.7071  0.7071]]
S @ v = [2.12132034 2.12132034]   lambda * v = [2.12132034 2.12132034]
```

NumPy returns unit-length vectors (`[1, 1] / sqrt(2) = [0.7071, 0.7071]`), as **columns**, sorted **ascending** by `eigh`. The sign of each eigenvector is arbitrary: `[-0.7071, 0.7071]` and `[0.7071, -0.7071]` describe the same direction.

> **Common misconception:** "Use `np.linalg.eig` for covariance matrices." Use `eigh` for symmetric matrices: it is faster, guarantees real eigenvalues and orthogonal eigenvectors, and sorts them. `eig` can return tiny imaginary parts from rounding and an arbitrary order.

---

## 9. PCA on returns: finding the market factor

**Principal component analysis** (PCA) is the eigen-decomposition of the covariance matrix, sorted from the largest eigenvalue down:

- **PC1** = the portfolio direction with the most variance. For stocks it usually has all loadings with the same sign: the **market factor**.
- **PC2, PC3…** = the next independent directions: often sectors or styles (long tech, short energy).
- **Explained variance** of PC k = `λ_k / sum(λ)`.

We simulate six stocks driven by a market factor, two sector factors and stock-specific noise (the tickers are only labels; the data is simulated):

```python
import numpy as np

rng = np.random.default_rng(42)
T = 500                                       # two years of daily data

market = rng.normal(0, 0.010, T)              # common market factor
tech = rng.normal(0, 0.006, T)                # sector factors
energy = rng.normal(0, 0.006, T)

names = ["AAPL", "MSFT", "NVDA", "XOM", "CVX", "COP"]   # labels only: data is simulated
betas = np.array([1.1, 1.0, 1.4, 0.8, 0.9, 1.0])
is_tech = np.array([True, True, True, False, False, False])

R = (np.outer(market, betas)
     + np.where(is_tech, tech[:, None], energy[:, None])
     + rng.normal(0, 0.008, (T, 6)))          # stock-specific noise

Sigma = np.cov(R, rowvar=False)
vals, vecs = np.linalg.eigh(Sigma)
vals, vecs = vals[::-1], vecs[:, ::-1]        # largest first

print("explained variance:", np.round(vals / vals.sum(), 3))
print("        " + "  ".join(f"{n:>5s}" for n in names))
for k in range(2):
    v = vecs[:, k] * np.sign(vecs[0, k])      # sign is arbitrary: make AAPL positive
    print(f"PC{k+1}    " + "  ".join(f"{x:5.2f}" for x in v))

pc1 = R @ vecs[:, 0]                          # PC1 "factor return" each day
print("|corr(PC1, market)| =", round(abs(np.corrcoef(pc1, market)[0, 1]), 3))
```

```text
explained variance: [0.657 0.144 0.052 0.05  0.05  0.046]
         AAPL   MSFT   NVDA    XOM    CVX    COP
PC1     0.41   0.42   0.53   0.31   0.35   0.39
PC2     0.26   0.38   0.40  -0.53  -0.45  -0.38
|corr(PC1, market)| = 0.876
```

Reading the output:

- **PC1 explains 65.7%** of total variance, with all loadings positive and the largest on NVDA (the highest beta). PCA rediscovered the market factor without being told it exists; its daily returns correlate 0.88 with the true market factor.
- **PC2 (14.4%)** is long tech, short energy: the sector split.
- The remaining four components (about 5% each) are stock-specific noise.

What quant developers use PCA for:

| Use | How |
|---|---|
| Risk decomposition | "65% of our book's variance is market beta" |
| Hedging | Hedge PC1 exposure with an index future |
| Statistical arbitrage | Trade the *residual* after removing the top PCs (topic 29) |
| Yield curves | For interest rates, PC1–PC3 are known as level, slope and curvature |
| Data compression | Store and simulate 3 factors instead of 500 correlated series |

> **Try it yourself:** Set the sector factor vols to 0 and re-run. PC2 should collapse to the noise level, and PC1's explained share should rise.

---

## 10. Numerical stability and the condition number

Inverting `Σ` (or solving `Σ x = b`) is at the heart of portfolio optimisation. When two assets are nearly identical, `Σ` is close to **singular** (not invertible) and the answer becomes extremely sensitive to tiny estimation noise.

The **condition number** `cond(Σ) = λ_max / λ_min` (for a symmetric PSD matrix) measures this sensitivity. Rule of thumb: relative errors in the inputs can be amplified by up to the condition number in the output. A condition number of 1 is perfect; thousands mean trouble; around `1e16` in float64 means the matrix is numerically singular.

SPY and IVV track the same index, so their returns are almost identical:

```python
import numpy as np

rng = np.random.default_rng(42)
T = 250
spy = rng.normal(0.0004, 0.010, T)
ivv = spy + rng.normal(0, 0.0002, T)          # tracks the same index, tiny noise
tlt = rng.normal(0.0001, 0.008, T)
R = np.column_stack([spy, ivv, tlt])

def min_var_weights(Sigma):
    # Minimum-variance weights: solve Sigma x = 1, then normalise to sum to 1
    x = np.linalg.solve(Sigma, np.ones(len(Sigma)))
    return x / x.sum()

S3 = np.cov(R, rowvar=False)
print(f"corr(SPY, IVV) = {np.corrcoef(spy, ivv)[0, 1]:.5f}")
print(f"condition number, 3 assets  : {np.linalg.cond(S3):,.0f}")
print("min-var weights SPY/IVV/TLT :", np.round(min_var_weights(S3), 2))

# Re-estimate on the second half of the year: the weights jump
S3b = np.cov(R[125:], rowvar=False)
print("same, second half only      :", np.round(min_var_weights(S3b), 2))

S2 = np.cov(R[:, [0, 2]], rowvar=False)       # drop the duplicate
print(f"condition number, SPY + TLT : {np.linalg.cond(S2):,.1f}")
print("min-var weights SPY/TLT     :", np.round(min_var_weights(S2), 2))
```

```text
corr(SPY, IVV) = 0.99978
condition number, 3 assets  : 9,287
min-var weights SPY/IVV/TLT : [0.15 0.28 0.56]
same, second half only      : [ 1.14 -0.75  0.61]
condition number, SPY + TLT : 1.3
min-var weights SPY/TLT     : [0.44 0.56]
```

With the near-duplicate pair the condition number is 9,287, and re-estimating on half the data flips the SPY/IVV split from 15/28 to **+114/-75**: a large long/short position on two funds that hold the same stocks, driven purely by noise. The total SPY+IVV weight stays near 0.4 — the optimiser only cares about the tiny difference between them, which is exactly what the data cannot measure. Drop the duplicate and the condition number is 1.3 with sensible weights.

Fixes used in practice:

- **Remove or merge** near-duplicate instruments before optimising.
- **Shrinkage**: blend the sample `Σ` with a simple target (e.g. a diagonal matrix), which raises the small eigenvalues (topic 17, Ledoit–Wolf).
- **Factor models**: model `Σ` from a few PCA or fundamental factors plus diagonal noise.
- **Enough data**: with N assets and T < N observations, the sample `Σ` is singular by construction (rank at most T - 1).
- **Always `solve`, never `inv`**, and log `np.linalg.cond` as a health metric in the risk service.

---

## 11. Common pitfalls

| Pitfall | Symptom | Fix |
|---|---|---|
| `np.cov(R)` on a `(T, N)` matrix | A T×T matrix instead of N×N | `np.cov(R, rowvar=False)` |
| `*` instead of `@` | Element-wise product with broadcasting, wrong shape or silent nonsense | `@` for matrix products |
| Mixing daily and annual Σ | Vol off by `sqrt(252) ≈ 15.9` | Annualise once, label units in variable names |
| `inv(A) @ b` | Slow, inaccurate when ill-conditioned | `np.linalg.solve(A, b)` |
| `eig` on a symmetric matrix | Complex numbers, unsorted output | `np.linalg.eigh` |
| Relying on eigenvector signs | PC "flips" between runs, dashboards jump | Fix a sign convention (e.g. first loading positive) |
| Assembling Σ from pieces | Negative eigenvalues, "negative variance" portfolios | Check eigenvalues; repair or rebuild |
| Misaligned dates across assets | Covariance mixes different days | Align on a common timestamp index first (topic 3) |

---

## 12. Practice exercises

### Exercise 1 — A dot product by hand

Weights `[0.4, 0.4, 0.2]`, returns `[1%, -2%, 0.5%]`. What is the portfolio return?

**Answer:** `0.4 × 1% + 0.4 × (-2%) + 0.2 × 0.5% = 0.4% - 0.8% + 0.1% = -0.3%`. NumPy: `np.array([0.4, 0.4, 0.2]) @ np.array([0.01, -0.02, 0.005])` prints `-0.003`.

### Exercise 2 — Portfolio volatility with negative correlation

Two assets: vols 30% and 15%, correlation -0.2, weights 50/50. Compute the portfolio volatility.

**Answer:** `Σ12 = -0.2 × 0.30 × 0.15 = -0.009`. Variance `= 0.25 × 0.09 + 0.25 × 0.0225 + 2 × 0.25 × (-0.009) = 0.0225 + 0.005625 - 0.0045 = 0.023625`. Vol `= sqrt(0.023625) = 15.37%`. NumPy prints `0.023625` and `0.15370`. The result is barely above the calmer asset's 15%, even though half the money sits in a 30% asset: the negative correlation cancels a large part of the risk.

### Exercise 3 — Build Σ from vols and correlation

Vols 10% and 20%, correlation 0.3. Write the covariance matrix.

**Answer:** Diagonal: `0.1² = 0.01` and `0.2² = 0.04`. Off-diagonal: `0.3 × 0.1 × 0.2 = 0.006`. `Σ = [[0.01, 0.006], [0.006, 0.04]]`. `D @ C @ D` in NumPy prints exactly this.

### Exercise 4 — Solve a hedge

Use the SPY/QQQ exposure table from section 6. The book now has $100k market exposure and $80k tech exposure. Find the hedge.

**Answer:** `x1 + x2 = -100k` and `0.2·x1 + 0.8·x2 = -80k`. Substituting `x1 = -100k - x2`: `-20k + 0.6·x2 = -80k`, so `x2 = -100k`, `x1 = 0`. Hedge entirely with $100k short QQQ: its 1.0 market and 0.8 tech exposure match the book exactly. `np.linalg.solve` returns `[-1.5e-11, -100000]`; the first number is zero up to rounding.

### Exercise 5 — Debug the covariance shape

```python
import numpy as np

rng = np.random.default_rng(42)
R = rng.normal(0, 0.01, size=(250, 4))     # 250 days, 4 assets

print("np.cov(R).shape               :", np.cov(R).shape)
print("np.cov(R, rowvar=False).shape :", np.cov(R, rowvar=False).shape)
```

```text
np.cov(R).shape               : (250, 250)
np.cov(R, rowvar=False).shape : (4, 4)
```

A risk job crashes with "shapes (250,250) and (4,) not aligned". Why?

**Answer:** `np.cov` treats each **row** as a variable, so it computed the covariance between the 250 *days* across the 4 assets. The later `w @ Sigma @ w` with 4 weights then fails. Pass `rowvar=False` (or use `pd.DataFrame(R).cov()`, which treats columns as variables). If the shapes had happened to match (say 4 days and 4 assets) the bug would have been silent, so assert `Sigma.shape == (N, N)`.

### Exercise 6 — Eigenvalues of a 2×2 correlation matrix

Find the eigenvalues of `[[1, 0.8], [0.8, 1]]` and the share of variance explained by PC1.

**Answer:** Using the section 8 trick: `v = [1, 1]` gives `λ = 1 + 0.8 = 1.8`; `v = [1, -1]` gives `λ = 1 - 0.8 = 0.2`. PC1 explains `1.8 / 2 = 90%`. `np.linalg.eigvalsh` prints `[0.2, 1.8]`. In general a 2×2 correlation matrix has eigenvalues `1 ± ρ`.

### Exercise 7 — Interview: how negative can correlations be?

Three assets all have the same pairwise correlation ρ. What is the lowest ρ that gives a valid correlation matrix?

**Answer:** For N assets with equal correlation ρ, the eigenvalues are `1 + (N-1)ρ` (the equal-weight portfolio) and `1 - ρ` (repeated N-1 times). PSD requires `1 + (N-1)ρ >= 0`, so `ρ >= -1/(N-1) = -0.5` for N = 3. Check: at ρ = -0.5 `eigvalsh` gives `[0, 1.5, 1.5]` (just valid); at ρ = -0.6 it gives `[-0.2, 1.6, 1.6]` (invalid). Intuition: three things cannot all move strongly against each other at once.

---

## 13. Summary

- Store returns as `(T, N)`: rows are time, columns are assets. Most portfolio bugs are shape bugs.
- Portfolio return = dot product `w · r`; for many days `R @ w`.
- The covariance matrix `Σ` is symmetric with variances on the diagonal; `Σ = Xcᵀ Xc / (T-1)` or `Σ = D C D`.
- Portfolio variance is `wᵀ Σ w`; risk contributions `w_i (Σw)_i` add up to it and show who drives the risk.
- Solve hedges and optimisers with `np.linalg.solve`, not explicit inverses.
- A valid covariance matrix is **PSD**: all eigenvalues ≥ 0. Matrices assembled by hand can violate this and create "negative variance" portfolios.
- **Eigenvectors** of `Σ` are uncorrelated portfolio directions; eigenvalues are their variances. **PCA** sorts them: PC1 is usually the market factor.
- The **condition number** warns when tiny estimation noise will produce wild weights; fix with deduplication, shrinkage or factor models.

### Key terms

| Term | Plain meaning |
|---|---|
| Vector / matrix | A list / a table of numbers |
| Dot product | Multiply matching entries and add: the portfolio return |
| Covariance matrix (Σ) | Table of all variances and pairwise covariances |
| Quadratic form `wᵀΣw` | Portfolio variance |
| Risk contribution | Each asset's share of portfolio variance |
| Linear system | Equations `A x = b` solved together |
| Inverse | Matrix that undoes A; avoid computing it explicitly |
| Positive semi-definite | No portfolio can have negative variance; eigenvalues ≥ 0 |
| Eigenvector / eigenvalue | Direction a matrix only stretches / the stretch factor |
| PCA | Ranking uncorrelated directions by how much variance they explain |
| Condition number | How much a matrix amplifies input errors |

### Further reading

- Gilbert Strang, *Introduction to Linear Algebra* — the standard friendly textbook; the chapters on eigenvalues and positive definite matrices are directly relevant.
- Richard Grinold & Ronald Kahn, *Active Portfolio Management* — covariance matrices and factor risk models in practice.

**Next:** topic 16 uses the same matrices for regression: estimating betas, hedge ratios and factor models, and keeping them from overfitting with Ridge and Lasso.
