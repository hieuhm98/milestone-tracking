# SIMD and Vectorised CPU Code

## 1. Why SIMD matters for a quant developer

At 4 p.m. the risk team wants the end-of-day Greeks for 50,000 option positions recomputed under 200 market scenarios. A research notebook needs a rolling z-score over 3 billion rows of tick data. A market maker recalculates fair values for every instrument on every book update. All three have the same shape: **the same arithmetic applied to a long array of numbers**.

Modern CPUs have instructions that do exactly that: one instruction adds 2, 4, 8 or 16 numbers at once. This is **SIMD** — *Single Instruction, Multiple Data*. Used well, it turns a loop that processes one value per step into one that processes several, often for a 2–8× speed-up on the same core, with no extra threads.

You use SIMD every day without seeing it: NumPy, pandas, Polars, Arrow and BLAS libraries are full of it. As a quant developer you need to know:

- what SIMD is and which instruction sets exist (SSE, AVX2, AVX-512, ARM NEON/SVE),
- how the compiler **auto-vectorises** your loops and how to help it,
- why **data layout** (topic 07's SoA) decides whether SIMD is even possible,
- what explicit **intrinsics** look like,
- and when SIMD **does not** help.

All C++ here was compiled with `clang++ -std=c++20 -O2` and run on one laptop (Apple M1 Pro, ARM). The AVX2 path was also compiled for x86-64 and run under Apple's Rosetta translator, to check that it gives the same answer — its *speed* under translation means nothing. Treat timings as one-machine examples.

> **Interview angle:** "What is vectorisation?" has two meanings. In Python it means "replace the loop with NumPy array operations" (topic 02). At the CPU level it means SIMD. A good answer mentions both and how they connect: NumPy's inner loops are compiled C that uses SIMD instructions.

---

## 2. Lanes, registers and instruction sets

A SIMD **register** is a wide register split into equal **lanes**. One instruction operates on all lanes in parallel:

```text
 128-bit register, 2 lanes of double:
   a = [ 1.5 | 2.0 ]
   b = [ 0.5 | 4.0 ]
 add  -> [ 2.0 | 6.0 ]          one instruction, two additions

 256-bit register (AVX2), 4 lanes of double:
   [ x0 | x1 | x2 | x3 ] + [ y0 | y1 | y2 | y3 ] = [ x0+y0 | x1+y1 | x2+y2 | x3+y3 ]
```

The number of lanes = register width / element size:

| Register width | `double` (8 B) | `float` / `int32` (4 B) | `int8` (1 B) |
|---|---|---|---|
| 128-bit (SSE, NEON) | 2 | 4 | 16 |
| 256-bit (AVX, AVX2) | 4 | 8 | 32 |
| 512-bit (AVX-512) | 8 | 16 | 64 |

The instruction-set families you'll meet:

| Family | Platform | Width | Notes |
|---|---|---|---|
| SSE2 … SSE4.2 | x86 | 128-bit | Every x86-64 CPU has at least SSE2 |
| AVX / **AVX2** (+FMA) | x86 | 256-bit | The safe modern baseline for x86 servers |
| **AVX-512** | x86 | 512-bit | Intel Xeon servers and AMD Zen 4/Zen 5; missing on many recent Intel consumer chips — check your target |
| **NEON** (ASIMD) | ARM | 128-bit | Every 64-bit ARM chip: Apple M-series, AWS Graviton |
| **SVE / SVE2** | ARM | 128–2048-bit, chosen by the hardware | Some ARM servers (e.g. recent AWS Graviton generations) — check the instance |

Two more terms:

- **FMA** (fused multiply-add): `a * b + c` in one instruction with one rounding. Most dot products, polynomial evaluations and option-pricing formulas benefit.
- **Vectorisation width** in compiler messages = number of lanes used. On this ARM laptop, a loop over `double` shows width 2 (NEON is 128-bit).

---

## 3. Auto-vectorisation: let the compiler do it

You rarely write SIMD by hand. At `-O2`/`-O3`, clang and GCC's **auto-vectoriser** turns simple loops into SIMD code. The key skill is **checking** whether it did. Clang tells you with optimisation remarks:

```text
clang++ -O2 -Rpass=loop-vectorize -Rpass-missed=loop-vectorize -c file.cpp
```

(GCC: `-fopt-info-vec-optimized -fopt-info-vec-missed`.) Or look at the assembly on Compiler Explorer (godbolt.org): NEON vector registers appear as `q0`, `v0.2d`; x86 ones as `xmm`, `ymm`, `zmm`.

Here are three sums of the same 64K values — small enough to stay in L1/L2, so we measure the CPU and not RAM (topic 07):

```cpp
#include <chrono>
#include <cstdint>
#include <cstdio>
#include <vector>

// Sum the same values three ways and time each.
__attribute__((noinline)) std::int64_t sum_i64(const std::int64_t* x, std::size_t n) {
    std::int64_t s = 0;

    for (std::size_t i = 0; i < n; ++i) s += x[i];   // integer + is associative: vectorised

    return s;
}

__attribute__((noinline)) double sum_f64(const double* x, std::size_t n) {
    double s = 0;

    for (std::size_t i = 0; i < n; ++i) s += x[i];   // FP order must be kept: one long chain

    return s;
}

__attribute__((noinline)) double sum_f64_4acc(const double* x, std::size_t n) {
    double s0 = 0, s1 = 0, s2 = 0, s3 = 0;           // we choose a different summation order
    std::size_t i = 0;

    for (; i + 4 <= n; i += 4) {
        s0 += x[i];
        s1 += x[i + 1];
        s2 += x[i + 2];
        s3 += x[i + 3];
    }

    for (; i < n; ++i) s0 += x[i];

    return (s0 + s1) + (s2 + s3);
}

template <typename F>
double ns_per_elem(F&& f, std::size_t n) {
    double best = 1e9;

    for (int rep = 0; rep < 5; ++rep) {
        auto t0 = std::chrono::steady_clock::now();
        f();
        double ns = std::chrono::duration<double, std::nano>(std::chrono::steady_clock::now() - t0).count() / n;

        if (ns < best) best = ns;
    }

    return best;
}

int main() {
    const std::size_t n = 1 << 16;                    // 64K values: fits in L1/L2, so we time the CPU, not RAM
    std::vector<std::int64_t> qi(n);
    std::vector<double> qd(n);

    for (std::size_t i = 0; i < n; ++i) {
        qi[i] = static_cast<std::int64_t>(i % 100);
        qd[i] = (i % 100) * 0.01;
    }

    volatile std::int64_t si = 0;
    volatile double sd = 0, sd4 = 0;
    std::printf("int64 sum        : %.3f ns/elem\n", ns_per_elem([&] { si = sum_i64(qi.data(), n); }, n));
    std::printf("double sum       : %.3f ns/elem\n", ns_per_elem([&] { sd = sum_f64(qd.data(), n); }, n));
    std::printf("double sum, 4 acc: %.3f ns/elem\n", ns_per_elem([&] { sd4 = sum_f64_4acc(qd.data(), n); }, n));
    std::printf("results: %lld %.6f %.6f\n", (long long)si, (double)sd, (double)sd4);
}
```

One run with plain `-O2`:

```text
int64 sum        : 0.121 ns/elem
double sum       : 1.223 ns/elem
double sum, 4 acc: 0.306 ns/elem
results: 3242880 32428.800000 32428.800000
```

The integer sum runs at **0.12 ns per element** — several elements per clock cycle, only possible with SIMD. The `double` sum is **10× slower** although it is the same loop. Section 4 explains why — it is the most important subtlety of this topic.

> **Try it yourself:** compile the program with `-Rpass=loop-vectorize -Rpass-missed=loop-vectorize` and read which loops clang reports. Then rebuild with `-O2 -ffast-math` and predict which of the three timings will change before you run it.

---

## 4. Floating-point reductions: why the double sum stayed slow

A **reduction** combines an array into one value (sum, max, dot product). To vectorise a sum with 2 lanes, the compiler would compute `(x0 + x2 + x4 + …) + (x1 + x3 + x5 + …)` — a **different order of additions**.

For integers the order doesn't matter: integer addition is associative. For floating point it **does** matter, because every addition rounds:

```text
x = [1e16, 1.0, -1e16, 1.0]

in order:        ((1e16 + 1) + -1e16) + 1  = 1.0     (the first 1 is lost in rounding)
two lanes:       (1e16 + -1e16) + (1 + 1)  = 2.0     (the exact answer here)
```

(Checked in Python: the two expressions print `1.0` and `2.0`.) C++ promises the order you wrote, so by default the compiler must keep one serial chain of additions: each `fadd` waits for the previous one to finish (~4 cycles). That's the 1.2 ns per element. Clang even reports the loop as "vectorized" — it loads with vector instructions — but the assembly shows the additions still done one at a time, in order.

Three ways out:

| Approach | Effect here | Cost |
|---|---|---|
| **Multiple accumulators** in your code (`sum_f64_4acc`) | 0.31 ns: four independent chains overlap in the pipeline | You chose the new order explicitly; result may differ in the last bits |
| **`-ffast-math`** (or the narrower `-fassociative-math`) | 0.154 ns with `-ffast-math`: the compiler vectorises the reduction | Applies to the whole file: also assumes no NaN/Inf and may change results elsewhere |
| **Explicit SIMD** (section 7) | Lanes plus multiple accumulators | More code, per-platform |

With `-ffast-math` the same program printed:

```text
int64 sum        : 0.121 ns/elem
double sum       : 0.154 ns/elem
double sum, 4 acc: 0.306 ns/elem
results: 3242880 32428.800000 32428.800000
```

(Note the 4-accumulator version is fast without being SIMD at all — the assembly shows four scalar `fadd` chains. That is **instruction-level parallelism**: independent operations overlap even on one lane.)

In trading code, be careful with `-ffast-math`: it lets the compiler assume no NaN or infinity exist, so an `if (std::isnan(px))` check guarding against a bad feed value may be optimised away. Prefer local fixes — multiple accumulators, or explicit SIMD in one function — over a global flag. And note that a different summation order is not "wrong": pairwise or lane-wise sums are often *more* accurate than a naive left-to-right loop. NumPy's `sum` uses pairwise summation for that reason.

> **Common misconception:** "If the compiler didn't vectorise my loop, it's a compiler bug." Usually the compiler is protecting a guarantee you didn't know you were asking for: floating-point order, possible aliasing, or an exception on an out-of-range access.

---

## 5. Helping the compiler: contiguous, simple, no aliasing

The auto-vectoriser succeeds when a loop looks like "for i in 0..n: out[i] = f(in[i], …)". Checklist:

1. **Contiguous, same-typed data** — arrays of `double` or `int64_t`, walked with stride 1.
2. **A simple counted loop** — the trip count is known when the loop starts; no `break`, no early `return`.
3. **No aliasing doubts** — the compiler must know that writing `out[i]` can't change `in[j]`.
4. **No opaque function calls** inside — inline small helpers, avoid virtual calls (topic 05).
5. **No loop-carried dependency** except a recognised reduction (sum, min, max).

**Aliasing** means two pointers may refer to overlapping memory. If `mid` overlapped `bid`, then writing `mid[0]` could change `bid[1]`, and processing two elements at once would be wrong. Compilers handle this either by proving no overlap, by inserting a **runtime overlap check** (two versions of the loop), or by giving up. C and C++ compilers accept `__restrict` (C's `restrict`) as your promise that pointers don't overlap. Rust's `&mut` carries that guarantee automatically (topic 06).

Now compute mid prices three ways:

```cpp
#include <chrono>
#include <cstdint>
#include <cstdio>
#include <vector>

struct Quote {                 // AoS: what a feed handler naturally produces
    double bid, ask;
    std::int64_t ts_ns;
    std::int32_t bid_sz, ask_sz;
};

// SoA input, separate output: contiguous, same-typed data
__attribute__((noinline)) void mids_soa(const double* __restrict bid, const double* __restrict ask,
                                        double* __restrict mid, std::size_t n) {
    for (std::size_t i = 0; i < n; ++i) mid[i] = 0.5 * (bid[i] + ask[i]);
}

// AoS input: the loads are strided (every 32 bytes)
__attribute__((noinline)) void mids_aos(const Quote* __restrict q, double* __restrict mid, std::size_t n) {
    for (std::size_t i = 0; i < n; ++i) mid[i] = 0.5 * (q[i].bid + q[i].ask);
}

// Same SoA loop, but without __restrict: out may overlap the inputs
__attribute__((noinline)) void mids_alias(const double* bid, const double* ask, double* mid, std::size_t n) {
    for (std::size_t i = 0; i < n; ++i) mid[i] = 0.5 * (bid[i] + ask[i]);
}

template <typename F>
double best_ns(F&& f, std::size_t n) {
    double best = 1e9;

    for (int rep = 0; rep < 20; ++rep) {
        auto t0 = std::chrono::steady_clock::now();
        f();
        double ns = std::chrono::duration<double, std::nano>(std::chrono::steady_clock::now() - t0).count() / n;

        if (ns < best) best = ns;
    }

    return best;
}

int main() {
    const std::size_t n = 4096;                         // small enough to stay in L1
    std::vector<Quote> q(n);
    std::vector<double> bid(n), ask(n), mid(n);

    for (std::size_t i = 0; i < n; ++i) {
        bid[i] = q[i].bid = 65000.0 + (i % 50) * 0.5;
        ask[i] = q[i].ask = bid[i] + 0.5;
    }

    std::printf("SoA + restrict : %.3f ns/quote\n", best_ns([&] { mids_soa(bid.data(), ask.data(), mid.data(), n); }, n));
    std::printf("SoA, no restrict: %.3f ns/quote\n", best_ns([&] { mids_alias(bid.data(), ask.data(), mid.data(), n); }, n));
    std::printf("AoS            : %.3f ns/quote\n", best_ns([&] { mids_aos(q.data(), mid.data(), n); }, n));
    std::printf("mid[7] = %.2f\n", mid[7]);
}
```

```text
SoA + restrict : 0.163 ns/quote
SoA, no restrict: 0.163 ns/quote
AoS            : 0.519 ns/quote
mid[7] = 65003.75
```

Check `mid[7]` by hand: bid = 65000 + 7 × 0.5 = 65003.5, ask = 65004.0, mid = 65003.75.

Two lessons:

- **Without `__restrict` it was just as fast** — the vectorisation remark shows clang vectorised `mids_alias` too, by adding a runtime overlap check before the loop. Modern compilers are good at this for simple loops. `__restrict` still matters when the check is impossible or too costly (many pointers, pointers stored inside structs), and it documents intent.
- **AoS was ~3× slower.** All three loops were vectorised, but in AoS the `bid`s are 32 bytes apart, so the CPU has to load whole records and pick fields out; SoA lets one load fill a register with two consecutive bids. That's the next section.

---

## 6. Data layout for SIMD

SIMD wants **the same field of consecutive records side by side** — exactly the Struct-of-Arrays layout from topic 07:

```text
AoS (32-byte Quote):  [bid0 ask0 ts0 sz0][bid1 ask1 ts1 sz1][bid2 ...
                       one 128-bit load gets bid0+ask0, not bid0+bid1

SoA:  bid: [bid0 bid1][bid2 bid3][bid4 bid5] ...   one load = two bids, ready to add
      ask: [ask0 ask1][ask2 ask3][ask4 ask5] ...
```

Practical layout rules for numeric quant code:

- Keep **time series as columns**: one array per field (timestamps, prices, sizes). This is why Arrow, Parquet, Polars and kdb+ are columnar (topics 03 and 33).
- Use the **narrowest type that is exact**: `int32` prices in ticks fit twice as many lanes as `int64`; `float` fits twice as many as `double` (but has only ~7 significant digits — fine for some signals, not for PnL).
- For a cross-section updated every tick (e.g. fair values of 5,000 instruments), keep each quantity as an array **across instruments** and vectorise across instruments, not along time (Exercise 7).
- **Alignment** to 32 or 64 bytes (`alignas`, `std::aligned_alloc`) helps a little on some CPUs and avoids loads that straddle cache lines; modern x86 and ARM handle unaligned vector loads well, so don't obsess over it.
- If you must keep AoS, ARM has de-interleaving loads (`vld2q_f64` splits `[bid0 ask0 bid1 ask1]` into a bid register and an ask register); x86 needs shuffles. Converting to SoA once is usually simpler.

---

## 7. Intrinsics at a glance

When the compiler won't vectorise something important, you can write SIMD by hand with **intrinsics**: C functions that map one-to-one onto SIMD instructions. Here is a sum of doubles with **four vector accumulators**, for both AVX2 and NEON, choosing the path at compile time:

```cpp
#include <cstdio>
#include <vector>

#if defined(__AVX2__)
#include <immintrin.h>
#elif defined(__ARM_NEON)
#include <arm_neon.h>
#endif

// Sum of doubles with explicit SIMD: 4 independent vector accumulators.
double simd_sum(const double* x, std::size_t n) {
    std::size_t i = 0;
    double total = 0;

#if defined(__AVX2__)                                   // x86: 4 doubles per 256-bit register
    __m256d a0 = _mm256_setzero_pd(), a1 = a0, a2 = a0, a3 = a0;

    for (; i + 16 <= n; i += 16) {
        a0 = _mm256_add_pd(a0, _mm256_loadu_pd(x + i));
        a1 = _mm256_add_pd(a1, _mm256_loadu_pd(x + i + 4));
        a2 = _mm256_add_pd(a2, _mm256_loadu_pd(x + i + 8));
        a3 = _mm256_add_pd(a3, _mm256_loadu_pd(x + i + 12));
    }

    alignas(32) double lanes[4];
    _mm256_store_pd(lanes, _mm256_add_pd(_mm256_add_pd(a0, a1), _mm256_add_pd(a2, a3)));
    total = (lanes[0] + lanes[1]) + (lanes[2] + lanes[3]);
    std::printf("[AVX2 path] ");
#elif defined(__ARM_NEON)                               // ARM: 2 doubles per 128-bit register
    float64x2_t a0 = vdupq_n_f64(0), a1 = a0, a2 = a0, a3 = a0;

    for (; i + 8 <= n; i += 8) {
        a0 = vaddq_f64(a0, vld1q_f64(x + i));
        a1 = vaddq_f64(a1, vld1q_f64(x + i + 2));
        a2 = vaddq_f64(a2, vld1q_f64(x + i + 4));
        a3 = vaddq_f64(a3, vld1q_f64(x + i + 6));
    }

    total = vaddvq_f64(vaddq_f64(vaddq_f64(a0, a1), vaddq_f64(a2, a3)));   // add the lanes
    std::printf("[NEON path] ");
#endif

    for (; i < n; ++i) total += x[i];                   // leftover elements

    return total;
}

int main() {
    std::vector<double> px(1003);

    for (std::size_t i = 0; i < px.size(); ++i) px[i] = 100.0 + (i % 10) * 0.25;

    double scalar = 0;

    for (double v : px) scalar += v;

    double simd = simd_sum(px.data(), px.size());
    std::printf("simd=%.2f scalar=%.2f\n", simd, scalar);
}
```

Compiled natively for ARM, and for x86-64 with `-arch x86_64 -mavx2` (run under Rosetta, for correctness only):

```text
[NEON path] simd=101425.75 scalar=101425.75
[AVX2 path] simd=101425.75 scalar=101425.75
```

Check by hand: 1003 prices = 100 full cycles of `100.00, 100.25, …, 102.25` plus 3 more. One cycle sums to 10 × 100 + 0.25 × 45 = 1011.25; 100 cycles = 101,125; the extra three are 100 + 100.25 + 100.5 = 300.75; total **101,425.75**.

Reading intrinsic names:

| Piece | AVX2 example | NEON example | Meaning |
|---|---|---|---|
| Vector type | `__m256d` | `float64x2_t` | 4 doubles / 2 doubles |
| Load | `_mm256_loadu_pd` | `vld1q_f64` | read a vector from memory (`u` = unaligned OK) |
| Add | `_mm256_add_pd` | `vaddq_f64` | lane-wise add (`pd` = packed double, `q` = 128-bit) |
| Broadcast | `_mm256_set1_pd` | `vdupq_n_f64` | same value in every lane |
| Horizontal add | store + scalar adds | `vaddvq_f64` | add the lanes together |

Notice the structure every SIMD loop shares: a **main loop** over full vectors, a **reduction of the lanes** at the end, and a **scalar tail** for the leftover elements (here 1003 = 125 × 8 + 3 on NEON).

Intrinsics are powerful but costly to maintain: one version per instruction set, easy to get subtly wrong. Portable wrappers exist — Google's **Highway**, **xsimd**, and C++26's **`std::simd`** (the C++26 standard was technically completed in 2026; compiler support is still arriving). Reach for intrinsics only after profiling shows a hot loop the compiler won't vectorise.

---

## 8. When SIMD does not help

SIMD does the same thing to every lane. Anything that makes lanes need *different* control flow, or depend on each other, gets in the way. The compiler's remarks on four typical trading loops:

```cpp
#include <cstddef>
#include <cstdint>

// 1) Branch inside the loop: becomes a vector compare + select
void cap_qty(std::int64_t* qty, std::size_t n, std::int64_t limit) {
    for (std::size_t i = 0; i < n; ++i) {
        if (qty[i] > limit) qty[i] = limit;
    }
}

// 2) Early exit: find the first tick that breaches a stop level
std::size_t first_breach(const double* px, std::size_t n, double stop) {
    for (std::size_t i = 0; i < n; ++i) {
        if (px[i] < stop) return i;
    }

    return n;
}

// 3) Scatter through an index: per-instrument position update
void apply_fills(std::int64_t* pos, const std::int32_t* instr, const std::int64_t* qty, std::size_t n) {
    for (std::size_t i = 0; i < n; ++i) pos[instr[i]] += qty[i];
}

// 4) Loop-carried dependency: an EWMA needs the previous output
void ewma(const double* x, double* out, std::size_t n, double a) {
    double s = x[0];

    for (std::size_t i = 0; i < n; ++i) {
        s = a * x[i] + (1 - a) * s;
        out[i] = s;
    }
}
```

```text
when_not.cpp:6:5: remark: vectorized loop (vectorization width: 2, interleaved count: 4) [-Rpass=loop-vectorize]
when_not.cpp:13:5: remark: loop not vectorized [-Rpass-missed=loop-vectorize]
when_not.cpp:22:5: remark: loop not vectorized [-Rpass-missed=loop-vectorize]
when_not.cpp:29:5: remark: loop not vectorized [-Rpass-missed=loop-vectorize]
```

| Loop | Vectorised? | Why |
|---|---|---|
| 1. Cap quantities (`if` inside) | **Yes** | A simple `if` becomes **compare → mask → select**: compute both outcomes in all lanes, keep the right one per lane |
| 2. First breach (early exit) | No | The trip count isn't known up front; lanes past the exit must not count |
| 3. Fills by instrument index | No | A **scatter** to `pos[instr[i]]`: two fills for the same instrument in one vector would collide |
| 4. EWMA | No | Each output needs the previous one: a **loop-carried dependency**, like the strict FP sum |

What to do about each:

- **Branches**: keep them simple (min/max/select) and they vectorise; with heavy work on both sides, the vector version does *both* sides for every lane, so it can lose if one side is rare and expensive.
- **Early exits**: process a block of, say, 8 elements with a vector compare, then check if any lane hit; libraries like `memchr` and simdjson work this way. Some newer compilers can vectorise simple early-exit loops — check the remarks for your version.
- **Gathers/scatters** (indexed access): AVX2 has gather instructions and AVX-512 has scatter, but they are much slower than contiguous loads. Better: sort or group fills by instrument first, or vectorise across a dense array.
- **Recurrences** (EWMA, GARCH filters, cumulative PnL): vectorise **across instruments** instead of along time — 5,000 EWMAs updated per tick are perfectly parallel. Prefix sums can use special scan algorithms.
- **Memory-bound loops**: if the data comes from RAM (topic 07), the CPU is already waiting on memory; SIMD makes the arithmetic faster but not the memory.

---

## 9. SIMD inside NumPy, pandas and Polars

In Python you get SIMD by calling the right library functions. NumPy compiles its inner loops for several instruction sets and **dispatches at runtime** to the best one the CPU supports. You can ask which ones it found:

```python
import timeit

import numpy as np
from numpy._core._multiarray_umath import __cpu_baseline__, __cpu_dispatch__, __cpu_features__

print("baseline :", __cpu_baseline__)
print("dispatch :", [f for f in __cpu_dispatch__ if __cpu_features__.get(f)])

rng = np.random.default_rng(42)
bid = 65000 + rng.integers(0, 100, 1_000_000) * 0.5
ask = bid + 0.5

t_np = min(timeit.repeat(lambda: (bid + ask) * 0.5, number=20, repeat=5)) / 20
bid_l, ask_l = bid.tolist(), ask.tolist()      # plain Python floats, converted once
t_py = min(timeit.repeat(lambda: [(b + a) * 0.5 for b, a in zip(bid_l, ask_l)], number=1, repeat=3))
print(f"numpy mid : {t_np * 1e3:.2f} ms for 1M quotes ({t_np / 1e6 * 1e9:.2f} ns/quote)")
print(f"python mid: {t_py * 1e3:.2f} ms for 1M quotes ({t_py / 1e6 * 1e9:.2f} ns/quote)")
```

```text
baseline : ['NEON', 'NEON_FP16', 'NEON_VFPV4', 'ASIMD']
dispatch : ['ASIMDHP']
numpy mid : 0.55 ms for 1M quotes (0.55 ns/quote)
python mid: 72.05 ms for 1M quotes (72.05 ns/quote)
```

(`numpy._core` is an internal module of NumPy 2.x — fine for a look, don't build on it. `np.show_runtime()` prints the same information in a longer report.) On an x86 server you'd see entries such as `AVX2` and `AVX512_SKX` instead of NEON.

Compare the numbers with C++: NumPy's mid computation costs 0.55 ns/quote, the C++ SoA loop 0.16 ns/quote (section 5), pure Python 72 ns. NumPy is ~130× faster than Python, but ~3× slower than a single fused C++ loop, because `(bid + ask) * 0.5` runs **two** passes over memory and allocates a 1M-element temporary in between. When that gap matters:

- Use in-place and `out=` arguments: `np.add(bid, ask, out=mid); mid *= 0.5`.
- **Numba** (topic 04) compiles a fused loop that LLVM can vectorise like the C++ version.
- **Polars** and **DuckDB** plan whole expressions and run them column-by-column in batches with SIMD-friendly kernels (topic 03).

---

## 10. Portability and production concerns

SIMD code introduces a deployment question: **which instructions does the target machine have?**

- `-march=native` tells the compiler to use everything the *build* machine supports. If you build on a server with AVX-512 and deploy to one without, the program dies with **illegal instruction** (`SIGILL`) the first time it reaches such code. In production, set an explicit target (`-march=x86-64-v3` = AVX2 level, `-march=x86-64-v4` = AVX-512 level) matching your fleet.
- **Runtime dispatch**: build several versions of the hot function and pick one at startup from CPU feature checks (what NumPy does). GCC/clang offer `__attribute__((target_clones("avx2","default")))` to automate it.
- **Cloud and colocation**: AWS instance families differ (Intel, AMD, Graviton/ARM). A Docker image built for `x86-64-v4` won't run on an older instance type; an ARM build won't run on x86 at all.
- **Frequency effects**: some older Intel server chips lowered their clock speed while running heavy AVX-512 code, which could slow down *other* code on the same core. Measure on your actual hardware before assuming wider is faster.
- **Reproducibility**: different instruction paths can produce results that differ in the last bits (different summation order, FMA vs separate multiply and add). For research that's normally fine; for regulatory reports or exact reconciliation, pin the build and the instruction set, and compare with a tolerance.
- **Rust** offers the same tools: auto-vectorisation through LLVM, `std::arch` intrinsics, and `#[target_feature]` (topic 06).

> **Interview angle:** "Our backtest gives slightly different PnL on two machines with the same code and data. Why?" Strong candidates mention floating-point non-associativity: different SIMD widths, FMA, `-ffast-math` or thread counts change the order of additions. Then: fix the order where exactness matters, or compare with a tolerance.

---

## 11. Practice exercises

### Exercise 1 — Lanes and tails by hand

You sum 1003 doubles with the NEON function from section 7 (2 lanes, 4 accumulators, 8 doubles per iteration). How many main-loop iterations and how many scalar leftovers? What would the numbers be for the AVX2 path (16 doubles per iteration)?

**Answer:** NEON: 1003 / 8 = 125 iterations covering 1000 values, **3 leftovers**. AVX2: 1003 / 16 = 62 iterations covering 992 values, **11 leftovers** handled by the scalar tail. Every SIMD loop needs that tail, or it silently skips data or reads past the end.

### Exercise 2 — Will it vectorise?

Predict, then explain:

```cpp
// (a)
for (std::size_t i = 0; i < n; ++i) ret[i] = px[i + 1] / px[i] - 1.0;
// (b)
for (std::size_t i = 1; i < n; ++i) cum[i] = cum[i - 1] + pnl[i];
// (c)
for (std::size_t i = 0; i < n; ++i) notional += px[i] * qty[i];   // int64 px and qty
```

**Answer:** (a) Yes: each `ret[i]` depends only on inputs; overlapping *reads* of `px` are fine (the compiler may add an overlap check between `ret` and `px`). (b) No: cumulative PnL is a loop-carried dependency — `cum[i]` needs `cum[i - 1]`. (c) Yes: an integer multiply-accumulate is a reduction the compiler can reorder freely; with `double` it would stay a serial chain unless you allow reassociation.

### Exercise 3 — Remove a branch

Rewrite this so it vectorises reliably and explain what the hardware will do:

```cpp
for (std::size_t i = 0; i < n; ++i) {
    if (qty[i] > limit) qty[i] = limit;
}
```

**Answer:** `for (…) qty[i] = std::min(qty[i], limit);`. Section 8 showed clang already vectorises the `if` form, but `std::min` states the intent directly. In hardware: load 2 (NEON) or 4 (AVX2) quantities, compare each lane with `limit` (or use a vector min instruction), and store the result — no branch, so nothing to mispredict.

### Exercise 4 — The double sum puzzle

A colleague replaces a `double` sum loop with a 4-accumulator version and the backtest's total PnL changes from `1253.4100000000001` to `1253.41`. Is the new code wrong?

**Answer:** No. Floating-point addition is not associative, so a different order gives results that differ in the last bits; section 4 showed `[1e16, 1, -1e16, 1]` summing to 1.0 in order but 2.0 (the exact answer) with two lanes. Neither order is "the truth"; pairwise and multi-accumulator sums usually have *smaller* rounding error. Compare PnL with a tolerance, and fix the summation order explicitly where results must be bit-for-bit reproducible.

### Exercise 5 — Layout decision

Your feed handler stores `std::vector<Quote>` (32 bytes each: bid, ask, ts, sizes). A new signal needs `mid = 0.5 * (bid + ask)` for 10 million quotes per batch. Using section 5's measurements (AoS 0.52 ns/quote, SoA 0.16 ns/quote, data in L1), estimate the time per batch for each layout and say what you would change.

**Answer:** AoS: 10M × 0.52 ns ≈ **5.2 ms**; SoA: 10M × 0.16 ns ≈ **1.6 ms** — if the data were cache-resident. At 10M quotes (320 MB in AoS) the data comes from RAM, so both will be slower and the AoS penalty grows, since AoS drags 32 bytes per quote through memory against 16 for SoA's two columns (topic 07). Change: keep columns `bid[]`, `ask[]` (or convert each batch once), then run the fused loop.

### Exercise 6 — Interview: the crash after deployment

"The pricing service was rebuilt with `-O3 -march=native` on a new build server and now crashes with `Illegal instruction` on two of five production hosts. What happened?"

**Answer:** `-march=native` let the compiler use every instruction set of the build server (probably AVX-512). Hosts whose CPUs lack those instructions raise `SIGILL` the first time the vectorised code runs. Fix: build for an explicit baseline that every host supports (e.g. `-march=x86-64-v3`), or use runtime dispatch (`target_clones`, or separate builds per host type), and add a startup check that logs the CPU features.

### Exercise 7 — Design: EWMA for 5,000 instruments

On every tick batch you update an EWMA of mid price for 5,000 instruments: `s[k] = a * mid[k] + (1 - a) * s[k]`. Section 8 said EWMA doesn't vectorise. How do you make this fast?

**Answer:** The recurrence is along **time** for each instrument, but the 5,000 instruments are independent. Store `s[]` and `mid[]` as arrays across instruments (SoA) and loop over `k`: `for k in 0..5000: s[k] = a * mid[k] + (1 - a) * s[k];`. That loop has no loop-carried dependency, so it vectorises (2 lanes on NEON, 4 with AVX2, 8 with AVX-512) and 2 × 5,000 × 8 B = 80 KB of state stays in L1/L2. Vectorise across the cross-section, not along the time series.

---

## 12. Summary

- **SIMD** = one instruction on several **lanes**: 2 doubles per 128-bit register (SSE, NEON), 4 with AVX2, 8 with AVX-512.
- Compilers **auto-vectorise** simple loops; check with `-Rpass=loop-vectorize` (clang) or the assembly.
- **Floating-point reductions** stay serial by default because addition order changes results; use multiple accumulators, explicit SIMD, or (carefully) `-ffast-math`. In our test: 1.22 → 0.31 → 0.15 ns per element.
- Help the compiler: contiguous same-typed data, simple counted loops, no aliasing doubts (`__restrict`), no opaque calls.
- **SoA** layout is what SIMD wants; AoS was ~3× slower for mid prices.
- **Intrinsics** (`_mm256_add_pd`, `vaddq_f64`) give full control at a maintenance cost: main loop, lane reduction, scalar tail.
- SIMD struggles with **early exits, scatters/gathers and recurrences**; vectorise across instruments instead of along time.
- NumPy dispatches SIMD at runtime, but temporaries cost memory passes; fused loops (Numba, C++, Polars) go further.
- Production: pick an explicit `-march` baseline or use runtime dispatch; expect last-bit differences across instruction paths.

### Key terms

| Term | Plain meaning |
|---|---|
| SIMD | One instruction operating on several values at once |
| Lane | One slot of a SIMD register (e.g. one `double` of four) |
| SSE / AVX2 / AVX-512 | x86 SIMD families: 128 / 256 / 512-bit |
| NEON / SVE | ARM SIMD: fixed 128-bit / hardware-chosen width |
| Auto-vectorisation | Compiler turning a scalar loop into SIMD code |
| Reduction | Combining an array into one value (sum, max) |
| Aliasing / `__restrict` | Pointers that may overlap / promise that they don't |
| Intrinsic | C function mapping directly to one SIMD instruction |
| Mask / select | Per-lane true/false used to pick results without branching |
| Gather / scatter | Vector loads/stores through an index array |
| FMA | Fused multiply-add: `a * b + c` with one rounding |
| Runtime dispatch | Choosing the best compiled code path for the CPU at startup |

### Further reading

- Intel Intrinsics Guide (online) and Arm's NEON Intrinsics Reference — searchable lists of every intrinsic.
- Agner Fog, *Optimizing software in C++* (agner.org/optimize) — vectorisation chapter.
- Matt Godbolt's Compiler Explorer (godbolt.org) — see what your loop compiles to.

Next: **concurrency and lock-free programming** — using several cores at once, and the SPSC ring buffer that connects them.
