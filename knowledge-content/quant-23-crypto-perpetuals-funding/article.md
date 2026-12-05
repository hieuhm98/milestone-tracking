# Perpetual crypto và Funding Rate

## 1. Vì sao quant developer cần hiểu perpetual

Team bạn chạy một chiến lược crypto "delta-neutral": long BTC spot, short BTC perpetual, thu funding. Một buổi sáng báo cáo PnL cho thấy −1.800 USDT qua đêm, dù BTC gần như đứng yên. Đào sâu, bạn thấy ba chuyện: funding đổi sang âm trong một đợt bán tháo (phía short phải *trả* thay vì nhận), bộ tính funding của bot dùng giá khớp gần nhất thay vì **mark price**, và margin isolated của chân short đã cách **thanh lý** (liquidation) chưa tới 2% trong một cây nến "wick" lúc 3 giờ sáng, khi không ai thức.

Không chuyện nào trong đó là vấn đề "alpha". Đó là vấn đề kỹ thuật trên một sản phẩm gần như không tồn tại ngoài crypto: **hợp đồng hoán đổi vĩnh cửu** (perpetual swap, gọi tắt là perp). Perp là nơi diễn ra phần lớn khối lượng giao dịch crypto, và nó chạy 24/7 với đòn bẩy, thanh toán funding vài giờ một lần và thanh lý tự động.

Là quant developer, bạn sẽ:

- lưu và chuẩn hoá **lịch sử funding rate** từ nhiều sàn, mỗi sàn một chu kỳ và một công thức riêng;
- tính **khoản thanh toán funding**, **ký quỹ** và **giá thanh lý** trong hệ thống rủi ro;
- dựng backtest **basis / funding arbitrage** cho đúng, có phí và ký quỹ;
- thiết kế cho **rủi ro sàn**: sập, thay đổi API và sàn vỡ nợ.

> **Không phải lời khuyên đầu tư.** Phái sinh crypto có đòn bẩy có thể xoá sạch tài khoản trong vài phút, và chính các sàn cũng có thể sụp đổ. Quy định của sàn trích ở đây đều ghi ngày và có rào đón — luôn đọc đặc tả hợp đồng hiện hành.

---

## 2. Spot, futures có kỳ hạn và perpetual swap

| Sản phẩm | Bạn nắm giữ gì | Đáo hạn | Cách giá bám sát spot |
|---|---|---|---|
| **Spot** | Chính đồng coin (hoặc quyền đòi coin tại sàn) | Không | Nó *chính là* giá spot |
| **Futures có kỳ hạn** | Hợp đồng mua/bán vào một ngày định trước | Có (ví dụ theo quý) | Hội tụ về spot khi đáo hạn (bài 21) |
| **Perpetual swap** | Hợp đồng giống futures nhưng không đáo hạn | Không | **Thanh toán funding** giữa long và short |

Perpetual là một futures không bao giờ đáo hạn. Không có đáo hạn thì không có sự hội tụ để kéo giá về spot, nên sàn thêm một cơ chế: vài giờ một lần, một phía trả cho phía kia một **khoản funding** tỷ lệ với độ lệch của perp so với chỉ số spot. Nếu perp cao hơn spot, long trả cho short, khiến việc giữ long tốn kém và kéo giá xuống — và ngược lại.

Thiết kế này thường được ghi công cho BitMEX, sàn ra mắt hợp đồng perpetual XBTUSD năm 2016; ngày nay mọi sàn lớn (Binance, Bybit, OKX, Deribit, và các sàn on-chain như Hyperliquid) đều niêm yết perp.

### Hợp đồng linear và inverse

- **Linear** (ký quỹ bằng USDT hoặc USDC, ví dụ `BTCUSDT`): khối lượng tính bằng coin, ký quỹ và PnL bằng stablecoin. `PnL = qty × (exit − entry)`. Dễ suy luận; chiếm phần lớn khối lượng hiện nay.
- **Inverse** (ký quỹ bằng coin, ví dụ `BTCUSD`): mỗi hợp đồng trị giá một số USD cố định, nhưng ký quỹ và PnL tính bằng BTC. `PnL (BTC) = USD_notional × (1/entry − 1/exit)`.

Tính tay, inverse: long $10.000 BTCUSD ở 50.000, thoát ở 60.000: `10.000 × (1/50.000 − 1/60.000) = 0,0333 BTC`, trị giá $2.000 ở mức 60.000. PnL của inverse **phi tuyến theo USD**, và tài sản ký quỹ chính là BTC: một vị thế long inverse ký quỹ bằng BTC lãi gấp đôi khi BTC tăng (hợp đồng và tài sản ký quỹ) và lỗ gấp đôi khi BTC giảm. Code tính PnL phải rẽ nhánh theo loại hợp đồng.

---

## 3. Ba loại giá: last, index và mark

Màn hình perp hiển thị nhiều loại giá, và dùng nhầm là một bug kinh điển.

| Giá | Là gì | Dùng cho |
|---|---|---|
| **Last price** | Giao dịch gần nhất trên perp này | Biểu đồ, lệnh khớp của bạn |
| **Index price** | Trung bình có trọng số của giá **spot** trên nhiều sàn | Mốc "công bằng" để tính funding |
| **Mark price** | Giá hợp lý được làm mượt, dựng từ index cộng một premium đã giảm chấn | **PnL chưa thực hiện, ký quỹ và thanh lý** |

Vì sao cần mark price riêng? Trên một order book mỏng, một lệnh market lớn có thể khớp ở giá xa giá trị hợp lý (một cây **wick**). Nếu thanh lý dựa trên last price, một giao dịch thao túng duy nhất có thể thanh lý hàng nghìn vị thế. Mark price được neo vào giá spot nhiều sàn, nên chỉ di chuyển khi thị trường thật sự di chuyển.

```text
spot venues (A, B, C) ──weighted avg──> INDEX price
                                            │
perp order book ──> LAST price              │ + damped/averaged premium
        │                                   v
        └──── premium (perp vs index) ──> MARK price ──> margin, liquidation, uPnL
```

Mỗi sàn công bố thành phần index và công thức mark price riêng, và chúng thay đổi theo thời gian (ví dụ khi một sàn thành phần gặp sự cố). Hãy lưu lại **giá nào** đã được dùng để tính mỗi con số PnL.

> **Hiểu lầm thường gặp:** "Vị thế của tôi không thể bị thanh lý, giá khớp cuối vẫn còn trên giá thanh lý." Thanh lý kích hoạt theo **mark price**, không theo giao dịch cuối — và chiều ngược lại cũng đúng: một cây wick đáng sợ ở last price có thể chẳng thanh lý bạn chút nào.

---

## 4. Cơ chế funding rate

### Quy tắc dấu

- **Funding rate > 0**: perp cao hơn index → **long trả cho short**.
- **Funding rate < 0**: perp thấp hơn index → **short trả cho long**.

Funding được trả **trực tiếp giữa người nắm vị thế**; sàn không giữ khoản này. Bạn chỉ trả hoặc nhận nếu **đang giữ vị thế tại thời điểm tính funding**.

### Một công thức điển hình (kiểu Binance)

Nhiều sàn tập trung theo cùng một dạng (theo tài liệu Binance công bố cho perpetual USDⓈ-M tại thời điểm viết):

```text
premium index P  = time-weighted average of (perp price − index) / index over the interval
interest rate I  = 0.01% per 8 hours (a fixed "cost of USD vs coin" term)

funding rate F   = P + clamp(I − P, −0.05%, +0.05%)
```

Phép clamp nghĩa là: khi premium nằm trong khoảng ±0,05% quanh số hạng lãi suất, funding chỉ là mức "nền" 0,01%; ngoài khoảng đó nó đi theo premium. Các sàn cũng **đặt trần** cho mức funding cuối cùng của từng hợp đồng.

```python
def funding_rate(avg_premium, interest=0.0001, clamp=0.0005):
    """Binance-style 8h funding: F = P + clamp(I - P, -0.05%, +0.05%)."""
    diff = min(max(interest - avg_premium, -clamp), clamp)

    return avg_premium + diff


for p in (0.0, 0.0003, 0.0010, -0.0004, -0.0012):
    f = funding_rate(p)
    print(f"avg premium {p:+.4%} -> funding {f:+.4%} per 8h")
```

```text
avg premium +0.0000% -> funding +0.0100% per 8h
avg premium +0.0300% -> funding +0.0100% per 8h
avg premium +0.1000% -> funding +0.0500% per 8h
avg premium -0.0400% -> funding +0.0100% per 8h
avg premium -0.1200% -> funding -0.0700% per 8h
```

Để ý: một premium âm nhỏ (−0,04%) vẫn cho funding **dương**, vì số hạng lãi suất. Khi thị trường yên ả, mức mặc định 0,01% mỗi 8 giờ nghĩa là long trả cho short theo mặc định.

### Chu kỳ khác nhau — và thay đổi (có ghi ngày)

Tính đến cuối 2026, theo tài liệu công khai của các sàn:

| Sàn | Chu kỳ funding điển hình | Ghi chú |
|---|---|---|
| Binance USDⓈ-M | Mỗi 8 giờ với phần lớn hợp đồng (00:00, 08:00, 16:00 UTC) | Một số hợp đồng thanh toán mỗi 4 giờ hoặc 1 giờ; Binance có thể chuyển một hợp đồng sang thanh toán dày hơn khi funding chạm trần |
| Bybit | Mặc định 8 giờ, đặt theo từng mã | Từ cuối 2025, một hệ thống động có thể chuyển hợp đồng sang thanh toán mỗi giờ khi funding chạm giới hạn |
| Hyperliquid | Mỗi giờ | Mức funding tính theo cơ sở 8 giờ và trả 1/8 mỗi giờ |

Các chi tiết này **thay đổi mà không báo trước nhiều**. Hệ thống của bạn phải đọc chu kỳ và thời điểm funding kế tiếp từ API của sàn cho từng mã, đừng bao giờ hard-code "8 giờ".

### Quy ra năm

Mức funding là theo chu kỳ, nên phải chuẩn hoá trước khi so giữa các sàn: `APR ≈ rate × số chu kỳ mỗi năm`. 0,01% mỗi 8 giờ = `0,0001 × 3 × 365 = 10,95%` một năm. 0,00125% mỗi giờ cũng đúng 10,95%. So mức funding 1 giờ với mức 8 giờ mà không chuẩn hoá là một bug dashboard phổ biến.

---

## 5. Tính khoản thanh toán funding

```text
funding payment = position size × mark price × funding rate
sign: long pays when rate > 0, short receives (and vice versa)
```

Tính tay: long 2 BTC, mark price 60.000, funding +0,01%. Notional = 120.000 USDT. Khoản thanh toán = `120.000 × 0,0001 = 12 USDT`, phía long **trả**. Vị thế short 0,5 BTC nhận `30.000 × 0,0001 = 3 USDT`.

```python
positions = [
    # (name, side, size in BTC)
    ("bot_A", "long", 2.0),
    ("bot_B", "short", 0.5),
]
mark_price = 60_000.0
funding = 0.0001          # +0.01% for this 8h interval

for name, side, size in positions:
    notional = size * mark_price
    sign = 1 if side == "long" else -1
    payment = -sign * notional * funding     # positive = you receive

    print(f"{name}: {side} {size} BTC, notional {notional:,.0f} USDT, funding {payment:+,.2f} USDT")
```

```text
bot_A: long 2.0 BTC, notional 120,000 USDT, funding -12.00 USDT
bot_B: short 0.5 BTC, notional 30,000 USDT, funding +3.00 USDT
```

### Vì sao điều này quan trọng khi dùng đòn bẩy

Funding tính trên **notional**, không trên ký quỹ của bạn. Ở đòn bẩy 10×, 0,01% mỗi 8 giờ trên notional là 0,1% mỗi 8 giờ trên ký quỹ — khoảng 110% vốn mỗi năm nếu nó không bao giờ đổi dấu. Trong thị trường hưng phấn, funding có thể nằm ở mức trần nhiều ngày, đó là lý do long có đòn bẩy bị "rỉ máu" ngay cả khi giá đi ngang.

### Checklist kỹ thuật

- Lưu mọi sự kiện funding: `exchange, symbol, funding_time (UTC), rate, mark_price, interval`. Đối soát với **sổ phí funding** (funding-fee ledger) của tài khoản trên sàn — khoản bạn tính và khoản sàn ghi phải khớp tới từng cent.
- Backtest chỉ áp funding **nếu vị thế đang mở tại thời điểm đó**. Mở sau thời điểm funding một giây là tránh được khoản đó; đóng trước một giây cũng vậy.
- Thời điểm funding tính theo **UTC**. Team Việt Nam ở UTC+7 thấy "00:00 UTC" là 07:00 giờ địa phương — hãy ghi giờ UTC trong code và log.

---

## 6. Đòn bẩy và ký quỹ

Perp crypto cho bạn chọn **đòn bẩy**, thường lên tới mức rất cao với các cặp lớn (sàn đặt mức tối đa, giảm dần khi quy mô vị thế tăng). Đòn bẩy quyết định **ký quỹ ban đầu**: `initial margin = notional / leverage`.

| Thuật ngữ | Ý nghĩa |
|---|---|
| **Ký quỹ ban đầu** (IM) | Tài sản đảm bảo bị khoá để mở vị thế: notional / leverage |
| **Ký quỹ duy trì** (MM) | Tài sản đảm bảo tối thiểu để giữ vị thế: notional × **tỷ lệ ký quỹ duy trì** (MMR) |
| **Tỷ lệ ký quỹ** (margin ratio) | Bạn gần thanh lý tới đâu, xấp xỉ MM / equity |
| **Equity** | Tài sản đảm bảo + PnL chưa thực hiện (theo mark price) |

### Cross vs isolated margin

- **Isolated margin**: mỗi vị thế có túi ký quỹ riêng. Thanh lý chỉ mất túi đó. Tốt để khoanh vùng rủi ro của một chiến lược.
- **Cross margin**: mọi vị thế dùng chung toàn bộ số dư tài khoản. Lãi ở vị thế này đỡ lỗ cho vị thế kia, nên thanh lý đến muộn hơn — nhưng khi đến, nó có thể lấy cả tài khoản.

Quy tắc thiết kế cho hệ thống giao dịch: chạy **mỗi chiến lược trong một sub-account riêng**, và chọn isolated hay cross một cách có chủ đích. Trộn một lệnh "chơi cho vui" thủ công với chiến lược production trong cùng một tài khoản cross margin là cách một ván cược phụ thanh lý cả book chính.

> **Góc phỏng vấn:** "Hai chiến lược dùng chung một tài khoản cross margin. Một là bot momentum đòn bẩy cao, một là giao dịch carry đã hedge. Điều gì có thể hỏng?" Lỗ của bot momentum rút cạn tài sản đảm bảo chung, chân short của carry mất vùng đệm ký quỹ và có thể bị thanh lý khi giá tăng mạnh — biến một vị thế đã hedge thành vị thế long spot trần trụi.

---

## 7. Thanh lý

Khi equity giảm tới mức ký quỹ duy trì, sàn **thanh lý**: tiếp quản và đóng vị thế của bạn. Với vị thế linear isolated, một mức MMR duy nhất và không tính phí:

```text
long:   IM + (P − entry) × qty = MMR × P × qty   →   P_liq = (entry − entry/lev) / (1 − MMR)
short:  IM + (entry − P) × qty = MMR × P × qty   →   P_liq = (entry + entry/lev) / (1 + MMR)
```

Tính tay: long 1 BTC ở 60.000, 10× isolated, MMR 0,5%. IM = 6.000. `P_liq = (60.000 − 6.000) / 0,995 = 54.271,36` — chỉ cần giảm 9,55%.

```python
def liquidation_price(entry, leverage, side, mmr=0.005):
    """Isolated margin, linear USDT contract, no fees, single maintenance rate.

    Liquidate when  margin + unrealised PnL  <=  mmr * size * mark.
    """
    im_per_unit = entry / leverage          # initial margin per 1 coin

    if side == "long":
        # im + (P - entry) = mmr * P
        return (entry - im_per_unit) / (1 - mmr)

    # short: im + (entry - P) = mmr * P
    return (entry + im_per_unit) / (1 + mmr)


entry = 60_000.0
for lev in (2, 5, 10, 20, 50):
    long_liq = liquidation_price(entry, lev, "long")
    short_liq = liquidation_price(entry, lev, "short")
    print(f"{lev:>2}x  long liq {long_liq:>9,.2f} ({long_liq / entry - 1:+.2%})"
          f"   short liq {short_liq:>9,.2f} ({short_liq / entry - 1:+.2%})")
```

```text
 2x  long liq 30,150.75 (-49.75%)   short liq 89,552.24 (+49.25%)
 5x  long liq 48,241.21 (-19.60%)   short liq 71,641.79 (+19.40%)
10x  long liq 54,271.36 (-9.55%)   short liq 65,671.64 (+9.45%)
20x  long liq 57,286.43 (-4.52%)   short liq 62,686.57 (+4.48%)
50x  long liq 59,095.48 (-1.51%)   short liq 60,895.52 (+1.49%)
```

Quy tắc nhẩm: khoảng cách tới thanh lý ≈ `1/leverage − MMR`. Ở 50×, một biến động 1,5% — một giờ bình thường của BTC — là kết thúc giao dịch.

### Sàn thật còn thêm gì

- **MMR theo bậc**: vị thế lớn hơn có tỷ lệ duy trì cao hơn, nên giá thanh lý dịch lại gần khi quy mô tăng.
- **Phí và funding** làm giảm equity và dịch giá thanh lý theo thời gian.
- **Phí thanh lý**: khi bị thanh lý bạn thường mất phần ký quỹ còn lại, không chỉ phần thiếu hụt.
- **Quỹ bảo hiểm** (insurance fund): nếu lệnh thanh lý khớp tệ hơn giá phá sản, quỹ bảo hiểm của sàn bù phần chênh.
- **Tự động giảm đòn bẩy** (auto-deleveraging, ADL): nếu quỹ bảo hiểm không đủ, sàn đóng các vị thế đối ứng đang có lãi để bù cho vị thế phá sản. Ngay cả trader đang thắng, đòn bẩy thấp cũng có thể bị buộc đóng — chiến lược của bạn phải xử lý được rủi ro này.

> **Hiểu lầm thường gặp:** "Với đòn bẩy 5×, tôi chỉ lỗ gấp 5 lần spot." Thanh lý lấy mất **ký quỹ** khi giá đi ngược khoảng 20%. Người giữ spot gồng qua cú giảm 20% vẫn còn coin; trader perp 5× không còn gì để đón đợt hồi phục.

---

## 8. Basis và cash-and-carry với futures có kỳ hạn

Crypto cũng có **futures có kỳ hạn** (hợp đồng quý trên CME, Deribit, OKX, Binance và nhiều nơi khác). Phần bù của chúng so với spot, gọi là **basis**, hội tụ về 0 khi đáo hạn (bài 21). Điều đó tạo ra giao dịch **cash-and-carry**:

1. Mua 1 BTC spot.
2. Bán 1 BTC futures có kỳ hạn ở giá cao hơn.
3. Giữ đến đáo hạn. Dù BTC đi đâu, hai chân bù trừ nhau, và basis đã được khoá.

Tính tay: spot 60.000, futures 90 ngày 61.200. Basis = 1.200 = 2,0% trong 90 ngày. Quy ra năm (đơn giản): `2,0% × 365/90 = 8,11%`. So với những gì cùng số tiền đó kiếm được ở nơi khác (cho vay stablecoin, tín phiếu Kho bạc); phần chênh mới là phần thưởng thật cho rủi ro vận hành và rủi ro đối tác.

Basis crypto thường **dương và lớn hơn thị trường truyền thống** khi nhu cầu long có đòn bẩy mạnh (trader trả thêm để có đòn bẩy), và nó co lại hoặc âm trong các cú sập. Nó không phải một con số cost of carry cố định như trường hợp chỉ số cổ phiếu.

---

## 9. Funding arbitrage: long spot + short perp

Với perp, giao dịch tương đương là **long spot, short perp** — nhưng thay vì khoá basis lúc vào lệnh, bạn **thu funding** mỗi chu kỳ khi nó dương. Không có đáo hạn và không có lợi nhuận khoá trước: bạn kiếm được bao nhiêu tuỳ funding thực tế.

Mô phỏng bên dưới chạy giao dịch trong 30 ngày (90 chu kỳ funding) trên một đường giá mô phỏng và funding rate mô phỏng, với mức phí minh hoạ:

```python
import numpy as np

rng = np.random.default_rng(42)
n = 90                                    # 30 days x 3 funding intervals
price = 60_000 * np.exp(np.cumsum(rng.normal(0, 0.012, n)))
funding = rng.normal(0.0001, 0.00012, n)  # per-8h rates, mostly positive

qty = 1.0                                 # long 1 BTC spot, short 1 BTC perp
entry = 60_000.0
perp_margin = 20_000.0                    # isolated margin on the short (3x)

funding_cash = np.cumsum(qty * price * funding)        # short receives when > 0
perp_upnl = qty * (entry - price)                      # short perp PnL
spot_upnl = qty * (price - entry)                      # long spot PnL
fees = 2 * qty * entry * (0.0010 + 0.0005)             # open + close, spot 0.10%, perp 0.05%

net = funding_cash[-1] - fees + perp_upnl[-1] + spot_upnl[-1]
apr = net / (entry * qty + perp_margin) * 365 / 30

print(f"intervals with negative funding : {(funding < 0).sum()} of {n}")
print(f"funding received                : {funding_cash[-1]:,.2f} USDT")
print(f"fees (open + close, both legs)  : {fees:,.2f} USDT")
print(f"spot + perp price PnL           : {perp_upnl[-1] + spot_upnl[-1]:,.2f} USDT")
print(f"net PnL                         : {net:,.2f} USDT")
print(f"return on 80,000 USDT capital   : {apr:.2%} annualised")
print(f"worst perp unrealised loss      : {perp_upnl.min():,.2f} USDT "
      f"(margin left {perp_margin + perp_upnl.min():,.2f})")
```

```text
intervals with negative funding : 24 of 90
funding received                : 469.54 USDT
fees (open + close, both legs)  : 180.00 USDT
spot + perp price PnL           : 0.00 USDT
net PnL                         : 289.54 USDT
return on 80,000 USDT capital   : 4.40% annualised
worst perp unrealised loss      : -4,078.96 USDT (margin left 15,921.04)
```

Đọc kết quả:

- Con số tiêu đề "funding ≈ 10,95% APR" co lại còn **4,40%** trên số vốn thực sự bị chiếm dụng, sau phí, các chu kỳ funding âm và phần ký quỹ phải nằm im ở chân short.
- PnL giá **tổng cộng** bằng 0, nhưng hai chân nằm ở hai nơi khác nhau: khoản lãi spot nằm trong ví spot, còn khoản lỗ perp ăn vào ký quỹ của chân short. Trên đường giá này chân short có lúc mất tới 4.079 USDT trong 20.000 ký quỹ. Trong một đợt tăng 40%, chân short 3× sẽ bị thanh lý, để lại bạn với **vị thế long spot trần trụi** đúng đỉnh của đợt tăng.

### Các rủi ro backtest phải mô hình hoá

| Rủi ro | Chuyện gì xảy ra | Giảm thiểu |
|---|---|---|
| Funding đổi sang âm | Short phải trả thay vì nhận | Quy tắc thoát theo funding dự báo; theo dõi funding thực nhận |
| Chân short bị thanh lý | Đợt tăng giá rút cạn ký quỹ perp | Đòn bẩy thấp, tự nạp thêm ký quỹ từ phía spot, cảnh báo |
| Lệch basis/giá | Perp và spot tạm thời trôi xa nhau | Quy mô nằm trong vùng đệm ký quỹ; mark-to-market cả hai chân |
| Phí và slippage | Vào/ra lệnh ăn mất vài ngày funding | Lệnh maker, thời gian giữ tối thiểu trong backtest |
| Sàn sụp đổ | Tài sản bị đóng băng trên sàn | Giới hạn theo sàn, chia ra nhiều sàn (mục 10) |

---

## 10. Thị trường 24/7 và rủi ro sàn

### Thị trường không bao giờ đóng cửa

- Không có phiên đấu giá đóng cửa, không có "cuối ngày". Tự định nghĩa mốc ngày của bạn (thường là 00:00 UTC) cho PnL và báo cáo, và dùng nhất quán.
- Cuối tuần và ngày lễ có order book mỏng hơn và wick lớn hơn. Giới hạn rủi ro và lịch trực on-call phải giả định sẽ có chuyện lúc 3 giờ sáng Chủ nhật.
- **Khung bảo trì của sàn** và sự cố API chính là "giờ đóng cửa" của crypto: không huỷ được lệnh trong khi giá ở nơi khác vẫn chạy.

### Rủi ro sàn (rủi ro đối tác)

Ở futures truyền thống, một clearing house được quản lý đứng giữa bạn và đối tác. Ở sàn crypto tập trung, **sàn vừa là bên lưu ký, vừa là matching engine, vừa là clearing house**. Nếu sàn sụp, ký quỹ của bạn có thể mất. Sự sụp đổ của FTX vào tháng 11/2022 đã đóng băng tài sản khách hàng, kể cả của các công ty giao dịch đã hedge đầy đủ — vì các vị thế hedge của họ nằm ngay trên sàn đã sụp.

Các biện pháp kiểm soát thực tế mà quant developer xây:

- **Giới hạn phơi nhiễm theo từng sàn** (vốn gửi, notional đang mở) và rút tiền thừa khỏi sàn hằng ngày.
- **Kiểm tra rút tiền** — định kỳ rút một khoản nhỏ để chứng minh sàn vẫn chi trả.
- **API key quyền tối thiểu**: key chỉ giao dịch cho bot, tắt quyền rút hoặc chỉ cho rút về danh sách địa chỉ cho phép.
- **Đối soát** vị thế, số dư và sổ funding với sàn sau mỗi lần khởi động lại (bài 37).

---

## 11. Xây dựng: dữ liệu và kiểm tra rủi ro cho perp

Một schema tối thiểu cho nghiên cứu và rủi ro perp:

| Bảng | Trường chính |
|---|---|
| `instruments` | exchange, symbol, linear/inverse, contract size, tick size, các bậc max leverage, các bậc MMR, funding interval, valid_from/valid_to |
| `funding_events` | exchange, symbol, funding_time_utc, rate, mark_price, interval_hours |
| `prices` | exchange, symbol, ts_utc, last, mark, index |
| `positions` | account, symbol, qty (có dấu), entry, margin_mode, isolated_margin |

Những kiểm tra đáng tự động hoá:

- **Funding đã chuẩn hoá**: mọi mức funding lưu kèm chu kỳ, để so sánh APR giữa các sàn là trung thực.
- **Cảnh báo khoảng cách thanh lý**: `abs(mark − liq_price) / mark < ngưỡng` thì gọi người trực, với ngưỡng theo bậc (ví dụ cảnh báo ở 15%, page ở 8%).
- **Đối soát funding**: khoản tự tính so với sổ của sàn, theo từng chu kỳ.
- **Phát hiện thay đổi đặc tả**: so endpoint instrument của sàn với bảng `instruments` mỗi ngày; chu kỳ funding hay tick size bị đổi phải mở ticket, chứ không được âm thầm làm hỏng backtest.

> **Tự thử:** mở rộng mô phỏng ở mục 9 để chân short bị thanh lý khi ký quỹ cộng PnL chưa thực hiện xuống dưới `0,5% × notional`, rồi tăng biến động giá cho tới khi chuyện đó xảy ra. Bao nhiêu phần PnL funding còn lại?

---

## 12. Bài tập thực hành

### Bài 1 — Tính tay khoản funding

Bạn short 3 ETH perpetual ở mark price 3.000 USDT. Funding rate là −0,02%. Ai trả cho ai, và bao nhiêu?

**Đáp án:** Funding âm: short trả cho long. Notional `3 × 3.000 = 9.000 USDT`; khoản thanh toán `9.000 × 0,0002 = 1,80 USDT`, **bạn trả**.

### Bài 2 — Phép clamp

Dùng `F = P + clamp(0,01% − P, −0,05%, +0,05%)`, tính funding rate cho premium trung bình +0,04% và +0,08%.

**Đáp án:** P = 0,04%: `0,01 − 0,04 = −0,03%`, nằm trong khoảng → F = `0,04 − 0,03 = 0,01%`. P = 0,08%: `0,01 − 0,08 = −0,07%`, bị kẹp về −0,05% → F = `0,08 − 0,05 = 0,03%`.

### Bài 3 — Giá thanh lý

Short 1 ETH ở 3.000 với đòn bẩy isolated 20× và MMR 0,5% (không tính phí). Giá thanh lý ở đâu?

**Đáp án:** IM = 150. `P_liq = (3.000 + 150) / 1,005 = 3.134,33` — tăng khoảng 4,5%.

### Bài 4 — So funding giữa các sàn

Sàn A trả 0,01% mỗi 8 giờ. Sàn B trả 0,00125% mỗi giờ. Sàn nào trả nhiều hơn mỗi năm?

**Đáp án:** Như nhau: `0,0001 × 3 × 365 = 10,95%` và `0,0000125 × 24 × 365 = 10,95%`. Đó là lý do mức funding phải được lưu kèm chu kỳ.

### Bài 5 — Lợi suất basis

BTC spot là 60.000 và futures 90 ngày là 61.200. Basis quy ra năm (đơn giản) là bao nhiêu? Bạn sẽ so nó với gì?

**Đáp án:** `1.200 / 60.000 = 2,0%` trong 90 ngày → `2,0% × 365/90 = 8,11%` mỗi năm. So với các lựa chọn phi rủi ro (tín phiếu, lợi suất stablecoin) và trừ phí; phần chênh là tiền trả cho rủi ro đối tác và vận hành.

### Bài 6 — Tìm bug

```python
def funding_pnl(qty, mark, rate):
    # qty > 0 long, qty < 0 short
    return abs(qty) * mark * rate
```

Sai ở đâu, và sửa thế nào?

**Đáp án:** Hàm bỏ qua chiều vị thế: mọi vị thế đều "nhận" khi funding dương. Long phải trả funding dương, nên công thức đúng là `return -qty * mark * rate` (khối lượng có dấu). Kiểm tra: long 2 ở 60.000, +0,01% → −12; short 0,5 → +3.

### Bài 7 — PnL hợp đồng inverse

Bạn long $10.000 perp inverse BTCUSD từ 50.000 và đóng ở 60.000. PnL bằng BTC là bao nhiêu, và bằng USD lúc thoát?

**Đáp án:** `10.000 × (1/50.000 − 1/60.000) = 0,0333 BTC`, trị giá `0,0333 × 60.000 = $2.000`. Kết quả USD ở đây giống hợp đồng linear, nhưng PnL được trả bằng BTC, nên giá trị USD của nó tiếp tục biến động theo giá.

### Bài 8 — Câu hỏi thiết kế

Bạn sẽ chạy chiến lược funding long spot/short perp cho một quỹ. Kể bốn biện pháp kiểm soát bạn sẽ xây trước khi chạy thật.

**Đáp án:** (1) Giới hạn vốn và notional theo từng sàn, rút tiền thừa hằng ngày. (2) Giám sát khoảng cách thanh lý của chân short, có cảnh báo và tự nạp ký quỹ từ vùng đệm. (3) Đối soát funding với sổ của sàn và quy tắc thoát khi funding dự báo âm kéo dài. (4) Phát hiện thay đổi đặc tả về chu kỳ funding, tick size và bậc MMR. Thêm: API key chỉ giao dịch và một kill switch (bài 38).

---

## 13. Tóm tắt

- **Perpetual swap** là futures không đáo hạn; **thanh toán funding** giữa long và short giữ nó bám sát **index** spot.
- Hợp đồng **linear** thanh toán bằng stablecoin; hợp đồng **inverse** thanh toán bằng chính coin, với PnL theo USD phi tuyến.
- Giá **last**, **index** và **mark** khác nhau; ký quỹ, PnL chưa thực hiện và **thanh lý dùng mark price**.
- Funding > 0: long trả short; khoản thanh toán = khối lượng × mark × rate, chỉ áp cho vị thế đang mở tại thời điểm đó. Một công thức phổ biến là `P + clamp(I − P, ±0,05%)` với I = 0,01% mỗi 8 giờ.
- Chu kỳ funding khác nhau theo sàn và hợp đồng (8 giờ, 4 giờ, 1 giờ) và có thể đổi: đọc từ API, chuẩn hoá ra APR.
- **Đòn bẩy** quyết định ký quỹ ban đầu; **cross** hay **isolated** quyết định thanh lý lấy được những gì; khoảng cách thanh lý ≈ `1/leverage − MMR`; quỹ bảo hiểm và **ADL** xử lý phần thiếu hụt.
- **Cash-and-carry** khoá basis của futures có kỳ hạn; **funding arbitrage** (long spot, short perp) thu funding thả nổi, với rủi ro thật: funding âm, chân short bị thanh lý, phí và **sàn sụp đổ**.
- Crypto chạy **24/7**: tự định nghĩa mốc ngày theo UTC, giám sát qua đêm, và coi chính sàn là một rủi ro đối tác.

### Thuật ngữ chính

| Thuật ngữ | Nghĩa dễ hiểu |
|---|---|
| Perpetual swap | Hợp đồng giống futures nhưng không đáo hạn |
| Funding rate | Mức thanh toán định kỳ giữa long và short |
| Index price | Trung bình có trọng số giá spot trên nhiều sàn |
| Mark price | Giá hợp lý được làm mượt, dùng cho ký quỹ và thanh lý |
| Hợp đồng linear / inverse | Thanh toán bằng stablecoin / bằng chính coin |
| Ký quỹ ban đầu | Tài sản đảm bảo khoá để mở vị thế: notional / leverage |
| Ký quỹ duy trì | Tài sản đảm bảo tối thiểu trước khi bị thanh lý |
| Cross / isolated margin | Dùng chung số dư tài khoản / túi riêng cho từng vị thế |
| Thanh lý (liquidation) | Bị buộc đóng khi equity chạm ký quỹ duy trì |
| Quỹ bảo hiểm | Quỹ của sàn bù phần thiếu hụt khi thanh lý |
| Auto-deleveraging (ADL) | Buộc giảm vị thế đang lãi khi quỹ bảo hiểm cạn |
| Basis | Giá futures hoặc perp trừ giá spot |
| Cash-and-carry | Long spot + short futures để khoá basis |
| Funding arbitrage | Long spot + short perp để thu funding |

### Đọc thêm

- Trang tài liệu của chính các sàn về funding rate, mark price và thanh lý (Binance, Bybit, OKX, Hyperliquid) — đọc bản hiện hành, chúng thay đổi.
- Các bài trên blog nghiên cứu của BitMEX về thiết kế perpetual swap và lịch sử funding.
- Ernest Chan, *Algorithmic Trading* — chương về futures và calendar-spread arbitrage áp dụng trực tiếp cho giao dịch basis.

**Tiếp theo:** bài 24 mở chính order book — sàn khớp lệnh thế nào, và bid, ask, spread thực sự là gì.
