# Đại số tuyến tính cho danh mục – Hiệp phương sai, vector riêng & PCA

## 1. Vì sao quant developer cần nắm chắc phần này

Service rủi ro của bạn nhận một book 400 vị thế mỗi giây. Nó phải trả lời: lợi suất danh mục hôm nay là bao nhiêu, book biến động đến đâu, vị thế nào gánh rủi ro, và cần bao nhiêu hợp đồng SPY futures để trung hoà rủi ro thị trường? Viết bằng vòng lặp qua từng vị thế, mỗi câu trả lời vừa chậm vừa dễ sai. Viết bằng **vector và ma trận**, mỗi câu là một dòng NumPy chạy trong vài micro giây.

Đại số tuyến tính là ngôn ngữ của danh mục đầu tư:

| Câu hỏi | Câu trả lời bằng đại số tuyến tính |
|---|---|
| Lợi suất danh mục hôm nay | tích vô hướng `w · r` |
| Lợi suất danh mục trong 1.000 ngày | tích ma trận–vector `R @ w` |
| Volatility của danh mục | dạng toàn phương `sqrt(wᵀ Σ w)` |
| Khối lượng hedge để triệt tiêu exposure | giải hệ phương trình tuyến tính `A x = b` |
| "Ma trận hiệp phương sai này dùng được không?" | trị riêng ≥ 0 (nửa xác định dương) |
| "Yếu tố thị trường" ẩn | thành phần chính thứ nhất (PCA) |
| "Bộ tối ưu của tôi có nổ tung không?" | số điều kiện (condition number) |

Topic này xây từng thứ bằng tay trên ví dụ 2×2, rồi bằng NumPy. Phần toán chỉ ở mức bạn cần để viết và debug code rủi ro và danh mục.

---

## 2. Vector và ma trận: danh mục và lợi suất

**Vector** là một danh sách số có thứ tự. Trong code danh mục, nó thường nghĩa là "mỗi tài sản một con số":

- **Vector tỉ trọng** `w` (weights): phần vốn đặt vào mỗi tài sản, ví dụ `[0.5, 0.3, 0.2]` cho SPY, TLT, GLD. Tỉ trọng của danh mục chỉ mua (long-only) đầu tư toàn bộ vốn cộng lại bằng 1; book long/short có thể có tỉ trọng âm.
- **Vector lợi suất** `r`: lợi suất của từng tài sản trong một kỳ.

**Ma trận** là một bảng 2 chiều. Bố cục chuẩn cho dữ liệu lợi suất là **hàng = thời gian, cột = tài sản**:

```text
              SPY      TLT      GLD
  day 1     0.020   -0.010    0.030      R has shape (T, N)
  day 2    -0.010    0.005    0.000      T = number of days
  day 3     0.004    0.002   -0.010      N = number of assets
  day 4     0.000    0.010    0.005
```

Giữ quy ước này ở mọi nơi giúp bạn tiết kiệm hàng giờ debug. Phần lớn bug trong code danh mục là **bug về shape**: một ma trận vô tình bị chuyển vị, hoặc một hàm chờ `(N, T)` lại nhận `(T, N)`.

> **Hiểu lầm thường gặp:** "Tỉ trọng và vị thế bằng tiền dùng thay nhau được." Không: tỉ trọng là phần trăm vốn, vị thế là số tiền. `return = w · r` cần tỉ trọng; `PnL = positions · r` cần số tiền. Trộn lẫn sẽ cho kết quả lệch đúng bằng quy mô của book.

---

## 3. Tích vô hướng chính là lợi suất danh mục

**Tích vô hướng** (dot product) nhân các phần tử tương ứng rồi cộng lại:

```text
w · r = w1·r1 + w2·r2 + ... + wN·rN
```

### Ví dụ tính tay

`w = [0.5, 0.3, 0.2]`, `r = [2%, -1%, 3%]`:

`0.5 × 2% + 0.3 × (-1%) + 0.2 × 3% = 1.0% - 0.3% + 0.6% = 1.3%`.

Với nhiều ngày cùng lúc, **tích ma trận–vector** `R @ w` tính một tích vô hướng cho mỗi hàng, tức một lợi suất danh mục mỗi ngày. Shape phải khớp: `(T, N) @ (N,) -> (T,)`.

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

Lưu ý `R @ w` giả định tỉ trọng giữ nguyên mỗi ngày (tái cân bằng hằng ngày). Một danh mục mua rồi giữ (buy-and-hold) sẽ trôi tỉ trọng khi giá thay đổi; việc ghi sổ đó thuộc về backtester (topic 34).

---

## 4. Ma trận hiệp phương sai

Với N tài sản, **ma trận hiệp phương sai** `Σ` (Sigma) là bảng N×N chứa mọi hiệp phương sai từng cặp (topic 14):

```text
        Σ = | Var(1)      Cov(1,2)  ...  Cov(1,N) |
            | Cov(2,1)    Var(2)    ...  Cov(2,N) |
            | ...                                 |
            | Cov(N,1)    ...            Var(N)   |
```

Nó **đối xứng** (`Cov(i,j) = Cov(j,i)`) và đường chéo chứa các phương sai.

Từ ma trận lợi suất đã trừ trung bình `Xc` (mỗi cột trừ trung bình của nó), cả ma trận chỉ là một phép nhân:

```text
Σ = Xcᵀ Xc / (T - 1)
```

### Ví dụ tính tay

Ba ngày, hai tài sản: `x = [1%, -1%, 3%]`, `y = [0%, 1%, 2%]`. Trung bình đều là 1%.

- Độ lệch: x → `[0, -2, 2]%`, y → `[-1, 0, 1]%`.
- `Var(x) = (0 + 4 + 4) / 2 = 4` (%²) `= 0.0004`.
- `Var(y) = (1 + 0 + 1) / 2 = 1` (%²) `= 0.0001`.
- `Cov(x, y) = (0 + 0 + 2) / 2 = 1` (%²) `= 0.0001`.

Cách thứ hai để dựng `Σ`: từ volatility và ma trận tương quan, `Σ = D C D` với `D = diag(vols)`. Với vol 20% và 10%, tương quan 0.5: `Σ12 = 0.2 × 0.5 × 0.1 = 0.01`.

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

`np.cov` mặc định coi **mỗi hàng là một biến**. Với bố cục `(T, N)` bạn phải truyền `rowvar=False` (bài tập 5 cho thấy chuyện gì xảy ra nếu quên). Hiệp phương sai co giãn theo thời gian giống phương sai: `Σ` ngày `× 252` cho `Σ` năm, với giả định độc lập thông thường.

---

## 5. Phương sai danh mục: `wᵀ Σ w`

Phương sai của lợi suất danh mục `w · r` là **dạng toàn phương** (quadratic form):

```text
Var(portfolio) = wᵀ Σ w = sum over i, j of  w_i · w_j · Σ_ij
```

Với hai tài sản, nó khai triển thành công thức ở topic 14: `w1²σ1² + w2²σ2² + 2·w1·w2·σ12`.

### Ví dụ tính tay

Vol năm 20% và 10%, tương quan 0.5 (chính `Σ` ở trên), tỉ trọng 60% / 40%:

```text
w1²σ1²       = 0.36 × 0.04          = 0.0144
w2²σ2²       = 0.16 × 0.01          = 0.0016
2·w1·w2·σ12  = 2 × 0.6 × 0.4 × 0.01 = 0.0048
total variance                      = 0.0208  -> volatility = sqrt(0.0208) = 14.42%
```

Trung bình có trọng số của hai vol là `0.6 × 20% + 0.4 × 10% = 16%`. Danh mục ít biến động hơn (14.42%) vì tương quan nhỏ hơn 1: khoảng chênh đó chính là **đa dạng hoá** (diversification).

### Đóng góp rủi ro

Vị thế nào gánh rủi ro? **Đóng góp rủi ro** (risk contribution) của mỗi tài sản là `w_i × (Σ w)_i`, và các đóng góp cộng lại đúng bằng phương sai:

- `Σ w = [0.04 × 0.6 + 0.01 × 0.4, 0.01 × 0.6 + 0.01 × 0.4] = [0.028, 0.010]`
- đóng góp `= [0.6 × 0.028, 0.4 × 0.010] = [0.0168, 0.0040]`, tổng 0.0208 ✓
- tỉ lệ: 80.8% và 19.2%.

Tài sản chiếm 60% vốn gánh tới 81% rủi ro. Risk parity (topic 17) được xây trên ý tưởng cân bằng các tỉ lệ này.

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

> **Góc phỏng vấn:** "Hai tài sản cùng vol 20%, tương quan ρ, tỉ trọng 50/50. Vol danh mục là bao nhiêu?" `sqrt(0.5 × 0.04 × (1 + ρ)) = 20% × sqrt((1 + ρ)/2)`. Với ρ = 1 vẫn là 20%; ρ = 0 là 14.1%; ρ = -1 là 0. Hãy sẵn sàng suy ra nó từ `wᵀΣw`.

---

## 6. Ma trận nghịch đảo và giải hệ tuyến tính: hedging

Rất nhiều câu hỏi trong trading là **hệ phương trình tuyến tính** `A x = b`: "tìm các khối lượng x sao cho tổng exposure bằng b".

### Ví dụ tính tay: hedge bằng hai công cụ

Book của bạn có $500k exposure với yếu tố thị trường và $200k với yếu tố công nghệ. Bạn có thể hedge bằng SPY và QQQ futures. Với mỗi $1 notional (giá trị danh nghĩa):

| | SPY | QQQ |
|---|---|---|
| Exposure thị trường | 1.0 | 1.0 |
| Exposure công nghệ | 0.2 | 0.8 |

Tìm notional `x1` (SPY) và `x2` (QQQ) sao cho tổng exposure bằng 0:

```text
1.0·x1 + 1.0·x2 = -500k
0.2·x1 + 0.8·x2 = -200k
```

Từ dòng đầu `x1 = -500k - x2`. Thế vào: `-100k - 0.2·x2 + 0.8·x2 = -200k`, nên `0.6·x2 = -100k`, `x2 = -166.7k` và `x1 = -333.3k`. Bán khống $333k SPY và $167k QQQ.

**Ma trận nghịch đảo** `A⁻¹` là ma trận thoả `A⁻¹ A = I`. Với 2×2: `A⁻¹ = (1/det) × [[d, -b], [-c, a]]` với `det = ad - bc`. Ở đây `det = 1.0 × 0.8 - 1.0 × 0.2 = 0.6`. Nếu `det = 0` thì hai công cụ trùng lặp và không có cách hedge duy nhất.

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

**Dùng `np.linalg.solve(A, b)` thay cho `np.linalg.inv(A) @ b`.** `solve` phân rã A một lần, nhanh hơn và chính xác hơn; tính cả ma trận nghịch đảo tốn thêm công và khuếch đại sai số làm tròn khi A có điều kiện kém (mục 10). Điều này cũng áp dụng cho `Σ⁻¹` bên trong các bộ tối ưu danh mục (topic 17).

---

## 7. Ma trận nửa xác định dương

Phương sai không bao giờ âm, nên với mọi vector tỉ trọng `w`:

```text
wᵀ Σ w >= 0
```

Ma trận đối xứng có tính chất này gọi là **nửa xác định dương** (positive semi-definite, PSD). Tương đương: **mọi trị riêng của nó ≥ 0** (mục 8). Ma trận hiệp phương sai tính một lần từ một ma trận lợi suất đầy đủ, đã căn chỉnh thời gian luôn là PSD. Rắc rối bắt đầu khi bạn **ráp** nó từ từng mảnh:

- tương quan ước lượng từng cặp trên các khoảng thời gian khác nhau (một tài sản niêm yết muộn hơn, ngày nghỉ lễ khác nhau),
- một trader ghi đè một tương quan "theo cảm nhận",
- kịch bản stress gán tay một số tương quan bằng 1 hoặc -1.

Ví dụ: tương quan A–B là 0.9 và A–C là 0.9 buộc B và C phải liên quan *dương* mạnh, vậy mà ai đó đặt B–C bằng -0.5. Bộ số đó là bất khả:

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

Ma trận hỏng khẳng định một danh mục (short A, long B và C) có **phương sai âm**. Bộ tối ưu sẽ vui vẻ dồn vốn vào danh mục đó, tưởng rằng đã tìm ra tiền không rủi ro. Cách sửa bằng cắt trị riêng âm đơn giản và phổ biến; các phương pháp cẩn thận hơn tìm ma trận tương quan hợp lệ *gần nhất* (thuật toán của Higham). Dù dùng cách nào, **hãy kiểm tra trị riêng mỗi khi ma trận hiệp phương sai được ráp tay hoặc từ nhiều nguồn khác nhau.**

---

## 8. Trị riêng và vector riêng

**Vector riêng** (eigenvector) `v` của ma trận `S` là một hướng mà S chỉ kéo giãn chứ không xoay; hệ số giãn là **trị riêng** (eigenvalue) `λ`:

```text
S v = λ v
```

Với ma trận hiệp phương sai, ý nghĩa rất cụ thể: mỗi vector riêng là một **hướng danh mục**, và trị riêng của nó là **phương sai của danh mục đó** (với v có độ dài 1). Các vector riêng của ma trận đối xứng vuông góc với nhau, nên chúng chia tổng rủi ro thành các phần độc lập.

### Ví dụ tính tay

`S = [[2, 1], [1, 2]]` (hình dung: hai tài sản có phương sai 2 và hiệp phương sai 1).

- Thử `v = [1, 1]`: `S v = [2 + 1, 1 + 2] = [3, 3] = 3 · v`, nên `λ = 3`.
- Thử `v = [1, -1]`: `S v = [2 - 1, 1 - 2] = [1, -1] = 1 · v`, nên `λ = 1`.

Hướng "cả hai cùng chiều" có phương sai 3; hướng "long cái này, short cái kia" có phương sai 1. Tổng các trị riêng bằng vết (trace — tổng đường chéo): `3 + 1 = 2 + 2`. Tổng phương sai được bảo toàn; nó chỉ được phân bổ lại giữa các hướng.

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

NumPy trả về các vector độ dài 1 (`[1, 1] / sqrt(2) = [0.7071, 0.7071]`), dưới dạng **cột**, được `eigh` sắp **tăng dần**. Dấu của mỗi vector riêng là tuỳ ý: `[-0.7071, 0.7071]` và `[0.7071, -0.7071]` mô tả cùng một hướng.

> **Hiểu lầm thường gặp:** "Dùng `np.linalg.eig` cho ma trận hiệp phương sai." Hãy dùng `eigh` cho ma trận đối xứng: nhanh hơn, bảo đảm trị riêng thực và vector riêng trực giao, và có sắp xếp. `eig` có thể trả về phần ảo cực nhỏ do làm tròn và thứ tự tuỳ ý.

---

## 9. PCA trên lợi suất: tìm yếu tố thị trường

**Phân tích thành phần chính** (principal component analysis, PCA) là phân rã trị riêng của ma trận hiệp phương sai, sắp từ trị riêng lớn nhất xuống:

- **PC1** = hướng danh mục có nhiều phương sai nhất. Với cổ phiếu, các hệ số tải (loading) của nó thường cùng dấu: đó là **yếu tố thị trường** (market factor).
- **PC2, PC3…** = các hướng độc lập tiếp theo: thường là ngành hoặc phong cách (long công nghệ, short năng lượng).
- **Phương sai giải thích được** của PC k = `λ_k / sum(λ)`.

Ta mô phỏng sáu cổ phiếu chịu tác động của một yếu tố thị trường, hai yếu tố ngành và nhiễu riêng từng cổ phiếu (mã cổ phiếu chỉ là nhãn; dữ liệu là mô phỏng):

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

Đọc kết quả:

- **PC1 giải thích 65.7%** tổng phương sai, mọi loading đều dương và lớn nhất ở NVDA (beta cao nhất). PCA tự tìm lại yếu tố thị trường mà không cần ai nói cho nó biết; lợi suất ngày của PC1 tương quan 0.88 với yếu tố thị trường thật.
- **PC2 (14.4%)** là long công nghệ, short năng lượng: sự phân tách theo ngành.
- Bốn thành phần còn lại (mỗi cái khoảng 5%) là nhiễu riêng của từng cổ phiếu.

Quant developer dùng PCA để làm gì:

| Ứng dụng | Cách làm |
|---|---|
| Phân rã rủi ro | "65% phương sai của book đến từ beta thị trường" |
| Hedging | Hedge exposure với PC1 bằng index future |
| Statistical arbitrage | Giao dịch phần *dư* sau khi loại các PC đầu (topic 29) |
| Đường cong lợi suất | Với lãi suất, PC1–PC3 được gọi là level, slope và curvature |
| Nén dữ liệu | Lưu và mô phỏng 3 yếu tố thay vì 500 chuỗi tương quan |

> **Tự thử:** Đặt vol của các yếu tố ngành bằng 0 rồi chạy lại. PC2 sẽ tụt về mức nhiễu, và tỉ lệ giải thích của PC1 sẽ tăng.

---

## 10. Ổn định số và số điều kiện

Nghịch đảo `Σ` (hoặc giải `Σ x = b`) là trái tim của tối ưu danh mục. Khi hai tài sản gần như giống hệt nhau, `Σ` gần **suy biến** (singular — không nghịch đảo được) và kết quả trở nên cực kỳ nhạy với nhiễu ước lượng nhỏ.

**Số điều kiện** (condition number) `cond(Σ) = λ_max / λ_min` (với ma trận đối xứng PSD) đo độ nhạy này. Quy tắc ngón tay cái: sai số tương đối ở đầu vào có thể bị khuếch đại tới cỡ số điều kiện ở đầu ra. Số điều kiện bằng 1 là hoàn hảo; hàng nghìn là có vấn đề; khoảng `1e16` với float64 nghĩa là ma trận suy biến về mặt số học.

SPY và IVV bám cùng một chỉ số, nên lợi suất gần như giống hệt nhau:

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

Với cặp gần trùng lặp, số điều kiện là 9.287, và ước lượng lại trên một nửa dữ liệu làm tỉ lệ SPY/IVV nhảy từ 15/28 sang **+114/-75**: một vị thế long/short lớn trên hai quỹ nắm giữ cùng một rổ cổ phiếu, hoàn toàn do nhiễu. Tổng tỉ trọng SPY+IVV vẫn quanh 0.4 — bộ tối ưu chỉ quan tâm khác biệt cực nhỏ giữa hai quỹ, đúng thứ mà dữ liệu không đo nổi. Bỏ quỹ trùng lặp, số điều kiện còn 1.3 và tỉ trọng hợp lý.

Các cách sửa dùng trong thực tế:

- **Loại bỏ hoặc gộp** các công cụ gần trùng lặp trước khi tối ưu.
- **Shrinkage** (co rút): trộn `Σ` mẫu với một ma trận mục tiêu đơn giản (ví dụ ma trận đường chéo), giúp nâng các trị riêng nhỏ lên (topic 17, Ledoit–Wolf).
- **Mô hình yếu tố**: dựng `Σ` từ vài yếu tố PCA hoặc yếu tố cơ bản cộng nhiễu đường chéo.
- **Đủ dữ liệu**: với N tài sản và T < N quan sát, `Σ` mẫu chắc chắn suy biến (hạng tối đa T - 1).
- **Luôn dùng `solve`, không dùng `inv`**, và ghi log `np.linalg.cond` như một chỉ số sức khoẻ trong service rủi ro.

---

## 11. Những cạm bẫy thường gặp

| Cạm bẫy | Triệu chứng | Cách sửa |
|---|---|---|
| `np.cov(R)` trên ma trận `(T, N)` | Ra ma trận T×T thay vì N×N | `np.cov(R, rowvar=False)` |
| Dùng `*` thay cho `@` | Nhân từng phần tử với broadcasting, sai shape hoặc kết quả vô nghĩa mà không báo lỗi | `@` cho tích ma trận |
| Trộn Σ ngày và Σ năm | Vol lệch `sqrt(252) ≈ 15.9` lần | Quy đổi năm một lần, ghi đơn vị vào tên biến |
| `inv(A) @ b` | Chậm, thiếu chính xác khi điều kiện kém | `np.linalg.solve(A, b)` |
| `eig` trên ma trận đối xứng | Số phức, kết quả không sắp xếp | `np.linalg.eigh` |
| Dựa vào dấu của vector riêng | PC "lật dấu" giữa các lần chạy, dashboard nhảy loạn | Cố định quy ước dấu (ví dụ loading đầu tiên dương) |
| Ráp Σ từ nhiều mảnh | Trị riêng âm, danh mục "phương sai âm" | Kiểm tra trị riêng; sửa hoặc dựng lại |
| Ngày không khớp giữa các tài sản | Hiệp phương sai trộn lẫn các ngày khác nhau | Căn theo một chỉ mục thời gian chung trước (topic 3) |

---

## 12. Bài tập thực hành

### Bài 1 — Tính tay tích vô hướng

Tỉ trọng `[0.4, 0.4, 0.2]`, lợi suất `[1%, -2%, 0.5%]`. Lợi suất danh mục là bao nhiêu?

**Đáp án:** `0.4 × 1% + 0.4 × (-2%) + 0.2 × 0.5% = 0.4% - 0.8% + 0.1% = -0.3%`. NumPy: `np.array([0.4, 0.4, 0.2]) @ np.array([0.01, -0.02, 0.005])` in ra `-0.003`.

### Bài 2 — Volatility danh mục với tương quan âm

Hai tài sản: vol 30% và 15%, tương quan -0.2, tỉ trọng 50/50. Tính volatility danh mục.

**Đáp án:** `Σ12 = -0.2 × 0.30 × 0.15 = -0.009`. Phương sai `= 0.25 × 0.09 + 0.25 × 0.0225 + 2 × 0.25 × (-0.009) = 0.0225 + 0.005625 - 0.0045 = 0.023625`. Vol `= sqrt(0.023625) = 15.37%`. NumPy in ra `0.023625` và `0.15370`. Kết quả chỉ nhỉnh hơn mức 15% của tài sản ít biến động, dù một nửa vốn nằm ở tài sản vol 30%: tương quan âm triệt tiêu một phần lớn rủi ro.

### Bài 3 — Dựng Σ từ vol và tương quan

Vol 10% và 20%, tương quan 0.3. Viết ma trận hiệp phương sai.

**Đáp án:** Đường chéo: `0.1² = 0.01` và `0.2² = 0.04`. Ngoài đường chéo: `0.3 × 0.1 × 0.2 = 0.006`. `Σ = [[0.01, 0.006], [0.006, 0.04]]`. `D @ C @ D` trong NumPy in ra đúng như vậy.

### Bài 4 — Giải bài toán hedge

Dùng bảng exposure SPY/QQQ ở mục 6. Book giờ có $100k exposure thị trường và $80k exposure công nghệ. Tìm cách hedge.

**Đáp án:** `x1 + x2 = -100k` và `0.2·x1 + 0.8·x2 = -80k`. Thế `x1 = -100k - x2`: `-20k + 0.6·x2 = -80k`, nên `x2 = -100k`, `x1 = 0`. Hedge hoàn toàn bằng $100k short QQQ: exposure 1.0 thị trường và 0.8 công nghệ của nó khớp đúng với book. `np.linalg.solve` trả về `[-1.5e-11, -100000]`; số đầu tiên bằng 0 sau khi bỏ sai số làm tròn.

### Bài 5 — Debug shape của ma trận hiệp phương sai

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

Một job rủi ro crash với lỗi "shapes (250,250) and (4,) not aligned". Vì sao?

**Đáp án:** `np.cov` coi mỗi **hàng** là một biến, nên nó tính hiệp phương sai giữa 250 *ngày* qua 4 tài sản. Phép `w @ Sigma @ w` sau đó với 4 tỉ trọng thất bại. Truyền `rowvar=False` (hoặc dùng `pd.DataFrame(R).cov()`, vốn coi cột là biến). Nếu shape tình cờ khớp (ví dụ 4 ngày và 4 tài sản) thì bug sẽ im lặng, nên hãy assert `Sigma.shape == (N, N)`.

### Bài 6 — Trị riêng của ma trận tương quan 2×2

Tìm trị riêng của `[[1, 0.8], [0.8, 1]]` và tỉ lệ phương sai mà PC1 giải thích được.

**Đáp án:** Dùng mẹo ở mục 8: `v = [1, 1]` cho `λ = 1 + 0.8 = 1.8`; `v = [1, -1]` cho `λ = 1 - 0.8 = 0.2`. PC1 giải thích `1.8 / 2 = 90%`. `np.linalg.eigvalsh` in ra `[0.2, 1.8]`. Tổng quát, ma trận tương quan 2×2 có trị riêng `1 ± ρ`.

### Bài 7 — Phỏng vấn: tương quan âm được đến mức nào?

Ba tài sản có cùng tương quan từng cặp là ρ. ρ nhỏ nhất bao nhiêu để ma trận tương quan còn hợp lệ?

**Đáp án:** Với N tài sản có tương quan đều ρ, các trị riêng là `1 + (N-1)ρ` (danh mục tỉ trọng bằng nhau) và `1 - ρ` (lặp lại N-1 lần). PSD đòi `1 + (N-1)ρ >= 0`, nên `ρ >= -1/(N-1) = -0.5` với N = 3. Kiểm tra: ở ρ = -0.5 `eigvalsh` cho `[0, 1.5, 1.5]` (vừa hợp lệ); ở ρ = -0.6 cho `[-0.2, 1.6, 1.6]` (không hợp lệ). Trực giác: ba thứ không thể cùng lúc chạy ngược chiều mạnh với nhau.

---

## 13. Tóm tắt

- Lưu lợi suất dạng `(T, N)`: hàng là thời gian, cột là tài sản. Phần lớn bug danh mục là bug về shape.
- Lợi suất danh mục = tích vô hướng `w · r`; cho nhiều ngày là `R @ w`.
- Ma trận hiệp phương sai `Σ` đối xứng, đường chéo là phương sai; `Σ = Xcᵀ Xc / (T-1)` hoặc `Σ = D C D`.
- Phương sai danh mục là `wᵀ Σ w`; đóng góp rủi ro `w_i (Σw)_i` cộng lại đúng bằng nó và cho biết ai gánh rủi ro.
- Giải bài toán hedge và tối ưu bằng `np.linalg.solve`, không dùng nghịch đảo tường minh.
- Ma trận hiệp phương sai hợp lệ là **PSD**: mọi trị riêng ≥ 0. Ma trận ráp tay có thể vi phạm điều này và sinh ra danh mục "phương sai âm".
- **Vector riêng** của `Σ` là các hướng danh mục không tương quan; trị riêng là phương sai của chúng. **PCA** sắp xếp chúng: PC1 thường là yếu tố thị trường.
- **Số điều kiện** cảnh báo khi nhiễu ước lượng nhỏ sẽ tạo ra tỉ trọng điên rồ; sửa bằng loại trùng lặp, shrinkage hoặc mô hình yếu tố.

### Thuật ngữ chính

| Thuật ngữ | Nghĩa dễ hiểu |
|---|---|
| Vector / ma trận | Một danh sách / một bảng số |
| Dot product (tích vô hướng) | Nhân các phần tử tương ứng rồi cộng: lợi suất danh mục |
| Ma trận hiệp phương sai (Σ) | Bảng mọi phương sai và hiệp phương sai từng cặp |
| Dạng toàn phương `wᵀΣw` | Phương sai danh mục |
| Risk contribution (đóng góp rủi ro) | Phần phương sai danh mục do từng tài sản gây ra |
| Hệ phương trình tuyến tính | Các phương trình `A x = b` giải cùng lúc |
| Ma trận nghịch đảo | Ma trận "hoàn tác" A; tránh tính tường minh |
| Nửa xác định dương (PSD) | Không danh mục nào có phương sai âm; trị riêng ≥ 0 |
| Vector riêng / trị riêng | Hướng mà ma trận chỉ kéo giãn / hệ số giãn |
| PCA | Xếp hạng các hướng không tương quan theo lượng phương sai giải thích được |
| Condition number (số điều kiện) | Mức ma trận khuếch đại sai số đầu vào |

### Đọc thêm

- Gilbert Strang, *Introduction to Linear Algebra* — giáo trình thân thiện kinh điển; các chương về trị riêng và ma trận xác định dương liên quan trực tiếp.
- Richard Grinold & Ronald Kahn, *Active Portfolio Management* — ma trận hiệp phương sai và mô hình rủi ro yếu tố trong thực tế.

**Tiếp theo:** topic 16 dùng chính các ma trận này cho hồi quy: ước lượng beta, hedge ratio và mô hình yếu tố, và giữ chúng khỏi overfitting bằng Ridge và Lasso.
