# Options and the Greeks

## 1. Why options matter for a quant developer

It is 9:35 a.m. and the risk dashboard you built shows the options book's **delta** jumped from +200 to +1,400 shares overnight, though no one traded. A trader asks: "Is the hedger broken, or did the market move?" The market moved: the stock gapped up 4%, and the book is long **gamma**, so its delta grew on its own. The hedger is supposed to sell about 1,200 shares now. Whether you can answer that in one minute depends on whether you understand the **Greeks**.

Options are everywhere in quant work:

- **Market makers** quote thousands of options and hedge them continuously (topic 30's ideas, applied to a whole volatility surface).
- **Volatility traders** buy or sell options to bet on how much a price will move, not in which direction.
- **Risk systems** aggregate the Greeks of every position into a few numbers a human can act on.
- Even pure equity or crypto teams read **implied volatility** as a market forecast of risk.

As a quant developer you will write the pricer, the implied-volatility solver, the Greeks aggregation and the hedger. This topic gives you the mechanics, the Black–Scholes formula computed in code, and what each Greek means for a book.

> **Not investment advice.** Options can lose 100% of the premium quickly, and short options can lose far more. Everything here is an engineering exercise.

---

## 2. Calls and puts: payoffs at expiry

An **option** is the *right but not the obligation* to trade an asset at a fixed price.

- A **call** gives the right to **buy** at the **strike price** K.
- A **put** gives the right to **sell** at K.
- The buyer pays a **premium** upfront; the seller (the **writer**) receives it and takes on the obligation.
- **Expiry** (T) is when the right ends. A **European** option can be exercised only at expiry; an **American** option at any time before it. Most single-stock options in the US are American; index options such as SPX are European. The pricing in this topic is for European options.

A standard US equity option contract covers **100 shares**, so a quoted premium of 6.63 costs $663 per contract.

### Payoff at expiry

```text
call payoff = max(S_T − K, 0)        put payoff = max(K − S_T, 0)
profit      = payoff − premium paid  (for the buyer)
```

Buy a call with K = 100 for a premium of 6.63:

| S at expiry | 80 | 90 | 100 | 110 | 120 |
|---|---|---|---|---|---|
| Call payoff | 0 | 0 | 0 | 10 | 20 |
| Buyer's profit | −6.63 | −6.63 | −6.63 | +3.37 | +13.37 |

**Breakeven** at expiry is `K + premium = 106.63`.

```text
profit
   ^
   |                          /
   |                        /     long call: loss capped at
 0 +----------------------/-----> S_T   the premium, upside unlimited
   |                    / ^
   |                  /   106.63 breakeven
-6.63 ------------+
                  K=100
```

The seller's profit is the mirror image: **+6.63 at most, losses unlimited** for a short call. That asymmetry is why the Greeks and risk limits exist.

---

## 3. Moneyness, intrinsic value and time value

**Moneyness** compares the strike with today's price S:

| | Call | Put |
|---|---|---|
| **In the money** (ITM) | S > K | S < K |
| **At the money** (ATM) | S ≈ K | S ≈ K |
| **Out of the money** (OTM) | S < K | S > K |

An option's price splits into two parts:

- **Intrinsic value** — what you would get by exercising now: `max(S − K, 0)` for a call, `max(K − S, 0)` for a put.
- **Time value** — everything above that: `price − intrinsic`. It pays for the *chance* of a better outcome before expiry.

By hand: S = 100, a 3-month call with K = 90 trades at 12.90. Intrinsic = 10, time value = 2.90. An OTM call with K = 110 at 1.70 is **all time value**.

Time value is largest **at the money** (where the outcome is most uncertain) and shrinks to zero at expiry. That shrinking is **theta** (section 9).

> **Common misconception:** "OTM options are cheap, so they are a bargain." They are cheap because they usually expire worthless. Price reflects probability; a low price is not a discount.

---

## 4. Put–call parity

A long call plus a short put with the same strike and expiry pays `S_T − K` in every outcome — exactly like a forward contract. So their prices must be linked (European options, no dividends):

```text
C − P = S − K × exp(−r × T)
```

By hand: S = 100, K = 100, r = 4%, T = 0.5. `K × exp(−0.02) = 98.0199`, so `C − P = 1.9801`. If the call costs 6.6271, the put must cost `6.6271 − 1.9801 = 4.6470` (4.6469 in code below, rounding).

### The arbitrage

Suppose the market shows C = 7.20 and P = 4.65, so `C − P = 2.55`, more than 1.98. The call is rich relative to the put:

1. Sell the call (+7.20), buy the put (−4.65), buy the stock (−100), borrow `98.02` (the PV of K).
2. Net cash today: `7.20 − 4.65 − 100 + 98.02 = +0.57`.
3. At expiry, whatever S_T is, the stock plus long put minus short call is worth exactly K = 100, which repays the loan.

You keep 0.57 per share with no market risk (before costs, borrow and early-exercise effects). In practice such gaps are tiny and close fast, but parity is a **data-quality check** you should run on every options feed: a big parity violation usually means a stale quote or a wrong strike mapping, not free money.

> **Interview angle:** "Derive put–call parity." Build two portfolios — {call + K × exp(−rT) in cash} and {put + stock} — show they pay `max(S_T, K)` in every state, so they must cost the same today.

---

## 5. Black–Scholes: intuition and formula

Fischer Black, Myron Scholes and Robert Merton (1973) showed that if the stock follows **geometric Brownian motion** (log returns are normal, with constant volatility σ), you can **replicate** an option by continuously trading the stock and cash. Since the replicating portfolio has a known cost, the option must cost the same — no forecast of the stock's expected return is needed. That is the key idea: options are priced by **hedging**, not by guessing direction.

### The formula (European, no dividends)

```text
d1 = [ ln(S/K) + (r + σ²/2) × T ] / (σ × √T)
d2 = d1 − σ × √T

Call = S × N(d1) − K × exp(−rT) × N(d2)
Put  = K × exp(−rT) × N(−d2) − S × N(−d1)

N(x) = standard normal CDF
```

Reading it: `N(d2)` is the (risk-neutral) probability the call finishes in the money, and `S × N(d1)` is the present value of the stock you receive when it does. With a continuous dividend yield q, replace S by `S × exp(−qT)` (Merton's extension).

### By hand, step by step

S = 100, K = 100, T = 0.5, r = 4%, σ = 20%:

```text
ln(S/K)          = 0
(r + σ²/2) × T   = (0.04 + 0.02) × 0.5 = 0.03
σ × √T           = 0.2 × 0.7071 = 0.1414
d1 = 0.03 / 0.1414 = 0.2121       d2 = 0.2121 − 0.1414 = 0.0707
N(d1) = 0.5840                    N(d2) = 0.5282
Call = 100 × 0.5840 − 98.0199 × 0.5282 ≈ 6.63
```

### Assumptions that real markets break

| Assumption | Reality |
|---|---|
| Constant volatility | Volatility changes and clusters (topic 19) |
| Log-normal prices | Fat tails and jumps (topic 13) |
| Continuous, free hedging | Discrete rebalancing, spreads and fees |
| Constant interest rate, no dividends | Both vary; dividends must be modelled |

The model is still the industry's common language: traders quote options by their **implied volatility** under Black–Scholes, even though no one believes the model is literally true.

---

## 6. Black–Scholes in code

```python
import math
from scipy.stats import norm


def bs_price(S, K, T, r, sigma, kind="call"):
    d1 = (math.log(S / K) + (r + 0.5 * sigma**2) * T) / (sigma * math.sqrt(T))
    d2 = d1 - sigma * math.sqrt(T)

    if kind == "call":
        return S * norm.cdf(d1) - K * math.exp(-r * T) * norm.cdf(d2)

    return K * math.exp(-r * T) * norm.cdf(-d2) - S * norm.cdf(-d1)


S, K, T, r, sigma = 100.0, 100.0, 0.5, 0.04, 0.20
d1 = (math.log(S / K) + (r + 0.5 * sigma**2) * T) / (sigma * math.sqrt(T))
d2 = d1 - sigma * math.sqrt(T)
call = bs_price(S, K, T, r, sigma, "call")
put = bs_price(S, K, T, r, sigma, "put")

print(f"d1 = {d1:.4f}, d2 = {d2:.4f}")
print(f"N(d1) = {norm.cdf(d1):.4f}, N(d2) = {norm.cdf(d2):.4f}")
print(f"call = {call:.4f}, put = {put:.4f}")
print(f"parity check C - P = {call - put:.4f}, S - K*exp(-rT) = {S - K * math.exp(-r * T):.4f}")
```

```text
d1 = 0.2121, d2 = 0.0707
N(d1) = 0.5840, N(d2) = 0.5282
call = 6.6271, put = 4.6469
parity check C - P = 1.9801, S - K*exp(-rT) = 1.9801
```

The hand calculation matches, and the code passes its own parity check — a cheap unit test worth keeping.

### Engineering notes

- **Edge cases**: `T = 0` or `sigma = 0` divide by zero. Return intrinsic value at expiry; guard tiny T explicitly.
- **Speed**: a market maker reprices thousands of options on every tick. Vectorise with NumPy arrays (`scipy.special.ndtr` is a fast normal CDF), or compile with Numba (topic 4).
- **Units**: T in years (calendar or trading days — pick one convention and use it everywhere), σ and r as decimals, not percent.
- A handy check: for an ATM option with small r, `price ≈ 0.4 × σ × S × √T`. For S = 100, σ = 20%, T = 0.25 that gives 4.00; the exact r = 0 Black–Scholes value is 3.99.

> **Try it yourself:** price the same call with T = 1 day. You should get about 0.42 — almost all of the time value is gone.

---

## 7. Implied volatility and the smile

Every input to Black–Scholes is observable except σ. So the market turns the formula around: given an option's **market price**, solve for the σ that reproduces it. That number is the **implied volatility** (IV). Traders quote and compare options in IV, not in dollars, because IV is comparable across strikes and expiries.

The call price rises monotonically with σ, so a bracketing root finder is safe:

```python
import math
from scipy.optimize import brentq
from scipy.stats import norm


def bs_call(S, K, T, r, sigma):
    d1 = (math.log(S / K) + (r + 0.5 * sigma**2) * T) / (sigma * math.sqrt(T))
    d2 = d1 - sigma * math.sqrt(T)

    return S * norm.cdf(d1) - K * math.exp(-r * T) * norm.cdf(d2)


def implied_vol(price, S, K, T, r):
    intrinsic = max(S - K * math.exp(-r * T), 0.0)

    if not (intrinsic < price < S):
        raise ValueError("price outside no-arbitrage bounds")

    return brentq(lambda s: bs_call(S, K, T, r, s) - price, 1e-4, 5.0)


S, T, r = 100.0, 0.25, 0.04
quotes = {80: 21.60, 90: 12.90, 100: 5.60, 110: 1.70, 120: 0.45}   # made-up mid prices

for K, px in quotes.items():
    print(f"K={K:>3}  price={px:5.2f}  IV={implied_vol(px, S, K, T, r):.2%}")
```

```text
K= 80  price=21.60  IV=36.89%
K= 90  price=12.90  IV=31.49%
K=100  price= 5.60  IV=25.65%
K=110  price= 1.70  IV=23.66%
K=120  price= 0.45  IV=24.10%
```

If Black–Scholes were exactly right, all five IVs would be equal. They are not: low strikes have much higher IV. Plotting IV against strike gives the **volatility smile** — in equity indices usually a downward **skew** (a "smirk"), because investors pay up for crash protection (OTM puts) and real returns have fat left tails. Adding the expiry dimension gives the **volatility surface**, which pricing systems store and interpolate.

### Implied vs realised

**Realised volatility** is what the price actually did (topic 19). **Implied volatility** is the market price of future volatility. The gap between them — often IV above realised on average, the **volatility risk premium** — is what many option-selling strategies try to earn, and what blows them up in a crash.

### Solver pitfalls

- Check **no-arbitrage bounds** first (price above intrinsic, below S for a call); otherwise the solver fails or returns garbage. Stale or crossed quotes hit this all the time.
- Deep OTM options have tiny **vega**, so a one-cent price error moves IV a lot — weight them less when fitting a surface.
- Newton's method is faster (it uses vega as the derivative) but can diverge; production code often tries Newton and falls back to a bracketed method.

---

## 8. Delta and gamma

The **Greeks** are sensitivities of the option price to its inputs. They are what turns a pile of positions into a risk report.

### Delta (Δ)

**Delta** = change in option price per $1 change in the underlying, `∂V/∂S`. Under Black–Scholes: call delta = `N(d1)`, put delta = `N(d1) − 1`.

- Our ATM call: delta 0.584. If S goes from 100 to 101, the call gains about 0.58.
- Call deltas run from 0 (deep OTM) to 1 (deep ITM); put deltas from −1 to 0.
- A position's **share-equivalent delta** = delta × contracts × 100. Long 10 of these calls ≈ long 584 shares of risk.

**Delta hedging** means holding the opposite share amount so that small moves don't change the book's value: long 10 calls → short 584 shares.

### Gamma (Γ)

**Gamma** = change in delta per $1 move in S, `∂²V/∂S²`. Same for calls and puts: `N'(d1) / (S × σ × √T)` = 0.0276 for our option.

- **Long options = long gamma**: delta rises when S rises and falls when S falls — your exposure grows in the direction that makes you money.
- **Short options = short gamma**: the opposite; hedging means buying high and selling low.
- Gamma is largest for ATM options close to expiry, which is why expiry days are wild for hedgers.

### Delta–gamma approximation

For a move ΔS, `ΔV ≈ Δ × ΔS + ½ × Γ × ΔS²`. For S: 100 → 102: `0.584 × 2 + 0.5 × 0.0276 × 4 = 1.2232`. The exact repricing gives 1.2222. Risk systems use this approximation for fast scenario grids, then reprice fully for big moves.

> **Interview angle:** "You are short an ATM straddle (a short call plus a short put) and delta-hedged. The stock jumps 5%. What happens?" You are short gamma: the move creates a loss of roughly `½ × Γ × ΔS²` per share-equivalent, and your hedge is now wrong — you must buy shares after the price has risen.

---

## 9. Vega, theta and rho

### Vega (ν)

**Vega** = change in price per 1 **volatility point** (σ from 20% to 21%). For our option: 0.2758, i.e. $27.58 per contract. Vega is the same for calls and puts, largest ATM, and larger for **longer** expiries. Option traders think of their book mostly as "how much vega do I have".

### Theta (Θ)

**Theta** = change in price per day that passes, all else equal. Our call: −0.0208 per day (−$2.08 per contract per day); the put: −0.0100. Long options lose time value every day — that is the rent paid for gamma.

The key relationship, with r ≈ 0 and the book delta-hedged:

```text
daily PnL ≈ ½ × Γ × (ΔS)²   +   Θ × (1 day)
            gain from moves      cost of waiting
```

Long gamma wins if the stock moves more than the implied volatility priced in; short gamma wins if it moves less. That is the heart of options trading.

### Rho (ρ)

**Rho** = change in price per 1 percentage-point change in the interest rate: +0.2589 for our call, −0.2312 for the put. Usually the smallest Greek for short-dated equity options, but it matters for long-dated options and when rates move fast.

### Greeks in code

```python
import math
from scipy.stats import norm


def greeks(S, K, T, r, sigma, kind="call"):
    sqrtT = math.sqrt(T)
    d1 = (math.log(S / K) + (r + 0.5 * sigma**2) * T) / (sigma * sqrtT)
    d2 = d1 - sigma * sqrtT
    pdf = norm.pdf(d1)
    disc = K * math.exp(-r * T)

    gamma = pdf / (S * sigma * sqrtT)
    vega = S * pdf * sqrtT / 100                  # per 1 vol point

    if kind == "call":
        delta = norm.cdf(d1)
        theta = (-S * pdf * sigma / (2 * sqrtT) - r * disc * norm.cdf(d2)) / 365
        rho = disc * T * norm.cdf(d2) / 100       # per 1% rate move
    else:
        delta = norm.cdf(d1) - 1
        theta = (-S * pdf * sigma / (2 * sqrtT) + r * disc * norm.cdf(-d2)) / 365
        rho = -disc * T * norm.cdf(-d2) / 100

    return {"delta": delta, "gamma": gamma, "vega": vega, "theta": theta, "rho": rho}


for kind in ("call", "put"):
    g = greeks(100, 100, 0.5, 0.04, 0.20, kind)
    print(kind, {k: round(float(v), 4) for k, v in g.items()})
```

```text
call {'delta': 0.584, 'gamma': 0.0276, 'vega': 0.2758, 'theta': -0.0208, 'rho': 0.2589}
put {'delta': -0.416, 'gamma': 0.0276, 'vega': 0.2758, 'theta': -0.01, 'rho': -0.2312}
```

Unit test idea: compare each analytic Greek with a **finite difference** (reprice with S ± 0.01, σ + 0.01, T − 1/365). On this option the bump-and-reprice delta is 0.5840 and the one-day theta −0.0208, matching. When they disagree, it's usually a units bug (per year vs per day, per 1.0 vs per 1% of vol).

| Greek | Sensitivity to | Long call | Long put | Biggest when |
|---|---|---|---|---|
| Delta | Underlying price | + | − | Deep ITM (abs. value) |
| Gamma | Change in delta | + | + | ATM, near expiry |
| Vega | Implied vol | + | + | ATM, long expiry |
| Theta | Time passing | − (usually) | − (usually) | ATM, near expiry |
| Rho | Interest rate | + | − | Long expiry, ITM |

---

## 10. Greeks for a book

Greeks of a portfolio **add up** (weighted by position size and contract multiplier) because they are derivatives of a sum. That is what makes a risk report possible.

```python
# uses greeks() from section 9
S, T, r, sigma, MULT = 100.0, 0.5, 0.04, 0.20, 100

book = [
    # (kind, strike, contracts)  positive = long, negative = short
    ("call", 100, +10),
    ("put", 95, -5),
]
stock_shares = -300

totals = {"delta": stock_shares, "gamma": 0.0, "vega": 0.0, "theta": 0.0}

for kind, K, n in book:
    g = greeks(S, K, T, r, sigma, kind)

    for name in ("delta", "gamma", "vega", "theta"):
        totals[name] += g[name] * n * MULT

print("delta (shares)   :", round(totals["delta"], 1))
print("gamma (shares/$) :", round(totals["gamma"], 2))
print("vega ($/vol pt)  :", round(totals["vega"], 2))
print("theta ($/day)    :", round(totals["theta"], 2))
```

```text
delta (shares)   : 425.3
gamma (shares/$) : 15.63
vega ($/vol pt)  : 156.25
theta ($/day)    : -15.93
```

How a trader reads this:

- **Delta +425 shares**: the book makes about $425 if the stock rises $1. The −300 share hedge is not enough; selling about 425 more shares makes it delta-neutral.
- **Gamma +15.6**: after a $1 rise, delta becomes about +441; the book gets longer as the stock rises.
- **Vega +$156**: a 1-point rise in IV makes $156.
- **Theta −$15.93**: holding all of this costs about $16 per day.

Real systems add more dimensions: Greeks **per underlying and per expiry bucket**, vega by strike (a vol surface move is rarely parallel), and **dollar delta** (delta × S) so that positions in different stocks can be summed. Note that Greeks of options on *different* underlyings can't be added in share units.

> **Common misconception:** "A delta-neutral book has no risk." It has no risk to *small* price moves right now. It still has gamma (big moves), vega (IV changes) and theta (time), and its delta drifts as soon as anything changes.

---

## 11. Delta hedging in practice

A market maker sells a call, collects the premium, and hedges by holding delta shares, rebalancing as delta changes. If Black–Scholes were exactly true and hedging were continuous and free, the premium would exactly pay for the hedge. In reality the outcome depends on **realised volatility vs the implied volatility the option was sold at**.

The simulation below sells one 3-month ATM call at 20% IV (premium 3.99), hedges once a day for 63 trading days, and measures the final PnL over 10,000 simulated paths for three realised volatilities:

```python
import numpy as np
from scipy.stats import norm


def call_price_delta(S, K, T, r, sigma):
    d1 = (np.log(S / K) + (r + 0.5 * sigma**2) * T) / (sigma * np.sqrt(T))
    d2 = d1 - sigma * np.sqrt(T)
    price = S * norm.cdf(d1) - K * np.exp(-r * T) * norm.cdf(d2)

    return price, norm.cdf(d1)


def hedge_short_call(realised_vol, implied_vol=0.20, n_paths=10_000, seed=42):
    """Sell 1 call at implied vol, delta-hedge daily, return final PnL per path."""
    rng = np.random.default_rng(seed)
    S0, K, T, r, steps = 100.0, 100.0, 0.25, 0.0, 63
    dt = T / steps

    S = np.full(n_paths, S0)
    premium, delta = call_price_delta(S, K, T, r, implied_vol)
    cash = premium - delta * S              # sell call, buy delta shares

    for i in range(1, steps + 1):
        z = rng.standard_normal(n_paths)
        S = S * np.exp(-0.5 * realised_vol**2 * dt + realised_vol * np.sqrt(dt) * z)
        tau = T - i * dt

        if tau > 1e-12:
            _, new_delta = call_price_delta(S, K, tau, r, implied_vol)
        else:
            new_delta = (S > K).astype(float)

        cash -= (new_delta - delta) * S     # rebalance the hedge
        delta = new_delta

    payoff = np.maximum(S - K, 0.0)

    return cash + delta * S - payoff        # unwind shares, pay the option


for rv in (0.20, 0.30, 0.10):
    pnl = hedge_short_call(rv)
    print(f"realised {rv:.0%} vs implied 20%: mean PnL {pnl.mean():+.3f}, std {pnl.std():.3f}")
```

```text
realised 20% vs implied 20%: mean PnL +0.001, std 0.436
realised 30% vs implied 20%: mean PnL -1.989, std 1.107
realised 10% vs implied 20%: mean PnL +1.993, std 0.541
```

What it shows:

- **Realised = implied**: the hedged seller breaks even on average. The 0.436 spread comes from hedging only daily, not continuously — **discrete hedging error**.
- **Realised 30% > implied 20%**: the seller loses about 1.99 per share. That is close to vega × the 10-point gap: this option's vega is about 0.199 per vol point, × 10 = 1.99. The short-gamma hedger kept buying high and selling low.
- **Realised 10% < implied**: the seller earns about the same amount.

So a delta-hedged option is a **bet on volatility**, not direction.

### Practical hedging choices

- **How often to rebalance**: more often = smaller hedging error but more spread and fees paid. Common rules: on a time grid, or when delta drifts past a **band** (e.g. hedge when |book delta| > 500 shares).
- **Which delta**: Black–Scholes delta at the option's own IV, or a "smile-adjusted" delta that accounts for how IV moves with S.
- **What to hedge with**: shares, futures (cheaper, no borrow) or other options (to hedge gamma and vega too — only options carry gamma).

> **Try it yourself:** change `steps` to 252 (hedge four times a day) with realised = implied and check that the PnL standard deviation shrinks — roughly by half, since hedging error scales like `1/√(number of rebalances)`.

---

## 12. Practice exercises

### Exercise 1 — Put payoff by hand

You buy a put with K = 50 for a premium of 3. At expiry the stock is 44. What is the payoff, the profit, and the breakeven price?

**Answer:** Payoff `max(50 − 44, 0) = 6`. Profit `6 − 3 = +3` per share (+$300 per contract). Breakeven `K − premium = 47`.

### Exercise 2 — Put–call parity

S = 50, K = 55, T = 1 year, r = 5%, no dividends. The European call trades at 5.01. What must the put cost?

**Answer:** `P = C − S + K × exp(−rT) = 5.01 − 50 + 55 × exp(−0.05) = 5.01 − 50 + 52.3176 = 7.33`. Black–Scholes at σ = 30% gives call 5.0100 and put 7.3277, consistent.

### Exercise 3 — Quick ATM estimate

Estimate a 3-month ATM call on a $100 stock with 20% volatility without a computer. How close is it?

**Answer:** `0.4 × σ × S × √T = 0.4 × 0.2 × 100 × 0.5 = 4.00`. Black–Scholes with r = 0 gives 3.99. The rule comes from `N'(0) = 1/√(2π) ≈ 0.4`.

### Exercise 4 — Hedge ratio

You are long 20 contracts of the call from section 6 (delta 0.584, 100 shares each). How many shares do you trade to be delta-neutral?

**Answer:** Position delta `= 0.584 × 20 × 100 = 1,168` shares. **Sell 1,168 shares.**

### Exercise 5 — Delta–gamma PnL

A book has delta +500 shares and gamma +40 shares per $1. The stock drops $3. Estimate the PnL.

**Answer:** `ΔV ≈ 500 × (−3) + ½ × 40 × 9 = −1,500 + 180 = −$1,320`. Long gamma softens the loss on a down move.

### Exercise 6 — Find the bug

A pricer's unit tests (all with T = 1) pass, but production prices for 6-month options look too low. The code has `d2 = d1 - sigma * T`. What is wrong, and why did the tests miss it?

**Answer:** It must be `d2 = d1 - sigma * math.sqrt(T)`. At T = 1, `T = √T`, so the bug is invisible: both versions give 9.9251 for S = K = 100, r = 4%, σ = 20%. At T = 0.5 the buggy code gives 5.0142 instead of 6.6271. Lesson: test several expiries, and add a put–call parity test plus a finite-difference Greek test.

### Exercise 7 — Vega risk

You are short 50 contracts of the 6-month ATM call (vega 0.2758 per share per vol point). Implied volatility jumps 3 points after a market shock. Estimate the PnL.

**Answer:** Position vega `= −0.2758 × 100 × 50 = −$1,379` per vol point. PnL `≈ −1,379 × 3 = −$4,137`.

### Exercise 8 — Interview question

"You sold options at 20% implied vol and delta-hedge daily. Realised vol turns out to be 30%. Explain why you lost money, in terms of gamma and theta."

**Answer:** Short options are short gamma: after each move your hedge is wrong and you rebalance by buying after rises and selling after falls, losing about `½ × Γ × ΔS²` each day. Theta (the premium decaying in your favour) was priced for 20% vol; when moves are 30%-sized, the gamma losses exceed the theta income. The simulation in section 11 shows a mean loss of about 1.99 per share, close to vega × 10 points.

---

## 13. Summary

- **Calls** give the right to buy, **puts** the right to sell at strike K; buyers pay a **premium**; short options carry large (for calls, unlimited) risk.
- Price = **intrinsic value** + **time value**; time value peaks ATM and decays to zero at expiry.
- **Put–call parity** `C − P = S − K × exp(−rT)` links calls and puts; use it as a data-quality check.
- **Black–Scholes** prices by replication; inputs S, K, T, r, σ; only σ is not observable.
- **Implied volatility** is the σ that matches the market price; the **smile/skew** shows the model's limits.
- **Greeks**: delta (price), gamma (delta's change), vega (IV), theta (time), rho (rates). They add up across a book.
- **Delta hedging** removes direction risk; a hedged option becomes a bet on **realised vs implied volatility**, with gamma gains vs theta costs.

### Key terms

| Term | Plain meaning |
|---|---|
| Call / put | Right to buy / sell at the strike price |
| Strike (K) | The fixed price in the option contract |
| Premium | Price paid for the option |
| European / American | Exercise only at expiry / any time before it |
| Moneyness (ITM/ATM/OTM) | Where the strike sits relative to the current price |
| Intrinsic value | Value if exercised now |
| Time value | Price above intrinsic value |
| Put–call parity | Fixed link between European call and put prices |
| Implied volatility | Volatility that makes the model match the market price |
| Volatility smile / skew | IV varying across strikes |
| Delta | Price change per $1 move in the underlying |
| Gamma | Change in delta per $1 move |
| Vega | Price change per 1 vol point |
| Theta | Price change per day passing |
| Delta hedging | Trading the underlying to cancel delta |

### Further reading

- John C. Hull, *Options, Futures, and Other Derivatives* — chapters on Black–Scholes–Merton and the Greeks.
- Sheldon Natenberg, *Option Volatility and Pricing* — the trader's view of volatility and hedging.
- Euan Sinclair, *Volatility Trading* — realised vs implied volatility in practice.

**Next:** topic 23 moves to crypto, where the dominant derivative is not the option but the perpetual swap and its funding rate.
