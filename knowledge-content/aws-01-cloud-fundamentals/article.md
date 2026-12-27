# Cloud & Hạ tầng toàn cầu của AWS

## 1. Tổng quan

**Cloud computing (điện toán đám mây)** là việc cung cấp tài nguyên IT (server, lưu trữ, database, mạng, phần mềm) qua Internet theo nhu cầu, trả tiền theo mức sử dụng (**pay-as-you-go**).

Thay vì mua và tự vận hành data center, bạn "thuê" tài nguyên của `AWS` và mở rộng/thu hẹp trong vài phút.

**Vì sao quan trọng với kỳ thi SAA-C03?** Đây là nền tảng của mọi domain khác. Bạn phải nắm chắc **Region**, **Availability Zone (AZ)**, **Edge Location** và cách chọn Region — vì các câu hỏi về tính sẵn sàng (availability), độ trễ (latency) và tuân thủ (compliance) đều xoay quanh chúng.

---

## 2. Mô hình dịch vụ: IaaS / PaaS / SaaS

Ba mô hình khác nhau ở mức độ bạn tự quản lý so với nhà cung cấp quản lý:

| Mô hình | Bạn quản lý | Nhà cung cấp quản lý | Ví dụ AWS |
|---------|-------------|----------------------|-----------|
| **IaaS** (Infrastructure as a Service) | OS, runtime, ứng dụng, dữ liệu | Ảo hóa, server vật lý, mạng, lưu trữ | `EC2`, `VPC`, `EBS` |
| **PaaS** (Platform as a Service) | Ứng dụng, dữ liệu | OS, runtime, hạ tầng | `Elastic Beanstalk`, `RDS` |
| **SaaS** (Software as a Service) | Chỉ cấu hình/dữ liệu người dùng | Toàn bộ phần còn lại | `Amazon WorkMail` (ngừng hỗ trợ ngày 31/3/2027), Gmail |

Quy tắc nhớ nhanh: đi từ **IaaS → PaaS → SaaS** thì bạn quản lý **ngày càng ít**, nhà cung cấp lo **ngày càng nhiều**.

Ngoài ra còn có mô hình triển khai: **Cloud** (toàn bộ trên cloud), **On-premises** (tự vận hành), **Hybrid** (kết hợp cả hai).

---

## 3. Sáu lợi ích của cloud

AWS nhấn mạnh 6 lợi ích chính (thường xuất hiện trong đề thi):

1. **Đổi chi phí cố định (CapEx) thành chi phí biến đổi (OpEx)** — không mua server trả trước, chỉ trả cho phần dùng.
2. **Hưởng lợi thế kinh tế quy mô lớn** — hàng triệu khách hàng dùng chung → giá đầu vào của AWS thấp hơn → giá bán rẻ hơn.
3. **Không phải đoán dung lượng (capacity)** — scale lên/xuống theo nhu cầu thực, không thừa cũng không thiếu.
4. **Tăng tốc độ và sự linh hoạt** — tạo tài nguyên trong vài phút thay vì hàng tuần.
5. **Không tốn tiền vận hành data center** — AWS lo phần cứng, điện, làm mát, bảo mật vật lý.
6. **Vươn ra toàn cầu trong vài phút** — triển khai ứng dụng ở nhiều Region để phục vụ người dùng gần hơn.

---

## 4. Region (Vùng)

Đoán thử trước khi đọc tiếp.

```predict
{
  "question": "Ứng dụng ghi file vào một bucket S3 Standard ở ap-southeast-1. Bạn không cấu hình gì thêm. Nếu cả Region này gián đoạn, bạn truy cập file từ đâu?",
  "options": [
    "Từ một Region lân cận, vì S3 tự sao chép sang đó",
    "Từ Edge Location, vì mọi object đều được lưu sẵn ở đó",
    "Không có bản nào ngoài Region đó; bạn phải chờ Region hồi phục",
    "Từ bất kỳ Region nào, vì tên bucket là duy nhất toàn cầu"
  ],
  "answer": 2,
  "explanation": "S3 Standard sao lưu trên nhiều AZ nhưng vẫn trong một Region. Muốn có bản ở Region khác bạn phải tự cấu hình, ví dụ Cross-Region Replication; tên duy nhất toàn cầu không có nghĩa dữ liệu ở khắp nơi."
}
```

**Region** là một khu vực địa lý riêng biệt trên thế giới (ví dụ `us-east-1` — N. Virginia, `ap-southeast-1` — Singapore).

- Mỗi Region gồm **nhiều Availability Zone** (thường **3**, tối thiểu **3** với hầu hết Region mới).
- Các Region **độc lập** với nhau: dữ liệu **không** tự động sao chép giữa các Region (trừ khi bạn cấu hình).
- Mỗi Region có một mã (`us-east-1`, `eu-west-1`, `ap-northeast-1`...).

Region là ranh giới cho **tuân thủ dữ liệu** (data residency) và **cách ly lỗi** cấp cao nhất.

---

## 5. Availability Zone (AZ)

**Availability Zone (AZ)** là **một hoặc nhiều data center riêng biệt** với nguồn điện, làm mát và mạng độc lập, nằm trong một Region.

- Một AZ = **1+ data center vật lý** (điểm hay bị hỏi trong đề!).
- Các AZ trong cùng Region cách nhau đủ xa để tránh cùng bị ảnh hưởng bởi thảm họa, nhưng đủ gần để kết nối **độ trễ thấp** (single-digit millisecond).
- Mã AZ có dạng `us-east-1a`, `us-east-1b`, `us-east-1c`...

**Thiết kế đa AZ (Multi-AZ)** là cách chuẩn để đạt **tính sẵn sàng cao (high availability)**: nếu một AZ hỏng, ứng dụng ở AZ khác vẫn chạy.

---

## 6. Edge Location & Point of Presence (PoP)

**Edge Location** là các điểm phân phối nội dung nằm rải rác ở **nhiều thành phố** hơn số Region — dùng để đưa nội dung tới gần người dùng cuối.

- Là nền tảng cho `CloudFront` (CDN) — cache nội dung tĩnh, giảm độ trễ.
- Cũng phục vụ `Route 53` (DNS), `AWS Global Accelerator`, `AWS WAF`.
- **Point of Presence (PoP)** = tập hợp gồm Edge Location + Regional Edge Cache.

Số lượng Edge Location **lớn hơn nhiều** so với số Region và AZ — vì mục tiêu là "phủ" gần người dùng khắp nơi.

---

## 7. Cách chọn Region

Bốn yếu tố chính khi chọn Region (nhớ theo **4 tiêu chí**):

1. **Compliance / pháp lý** — dữ liệu phải nằm trong quốc gia/khu vực nào (GDPR ở EU, luật nội địa...). Đây thường là yếu tố **bắt buộc** đầu tiên.
2. **Latency (độ trễ)** — chọn Region gần người dùng cuối nhất để phản hồi nhanh.
3. **Giá (price)** — chi phí khác nhau giữa các Region; `us-east-1` thường rẻ nhất.
4. **Service availability (dịch vụ có sẵn)** — không phải Region nào cũng có đủ dịch vụ; dịch vụ mới thường ra ở `us-east-1` trước.

Mẹo thi: nếu đề nói "dữ liệu phải ở lại trong nước" → chọn theo **compliance**; nếu nói "giảm độ trễ cho người dùng" → chọn theo **latency**.

Thử ra quyết định với tình huống sau.

```scenario
{
  "situation": "Một công ty Đức phải giữ dữ liệu khách hàng trong lãnh thổ Đức. Phần lớn người dùng ở Đức, một số ở Mỹ phàn nàn trang tải chậm. Bạn thiết kế thế nào?",
  "choices": [
    {
      "label": "Chạy ở eu-central-1 (Frankfurt), đặt CloudFront phía trước",
      "outcome": "Dữ liệu gốc nằm ở Đức; người dùng Mỹ lấy nội dung tĩnh từ edge gần họ.",
      "tradeoff": "Request động vẫn phải về Frankfurt. Cần kiểm soát để không cache dữ liệu cá nhân ở edge.",
      "verdict": "best"
    },
    {
      "label": "Chạy toàn bộ ở us-east-1 vì giá thường rẻ nhất",
      "outcome": "Hóa đơn có thể thấp hơn, nhưng dữ liệu rời khỏi Đức.",
      "tradeoff": "Vi phạm yêu cầu bắt buộc; giá không bù được lỗi compliance.",
      "verdict": "bad"
    },
    {
      "label": "Chạy active-active ở Frankfurt và us-east-1, replicate database",
      "outcome": "Người dùng Mỹ nhanh hơn, nhưng bản sao dữ liệu khách hàng nằm ở Mỹ.",
      "tradeoff": "Vi phạm yêu cầu lưu trú dữ liệu, lại tăng chi phí và độ phức tạp.",
      "verdict": "bad"
    },
    {
      "label": "Chỉ chạy ở eu-central-1, không dùng CDN",
      "outcome": "Tuân thủ và đơn giản, người dùng Đức vẫn nhanh.",
      "tradeoff": "Người dùng Mỹ vẫn chậm vì mọi file phải đi qua Đại Tây Dương.",
      "verdict": "ok"
    }
  ]
}
```

---

## 8. Global vs Region-scoped services

Một số dịch vụ AWS mang tính **toàn cầu (global)**, số khác **gắn với một Region**:

| Global (không gắn Region) | Region-scoped (gắn Region) |
|---------------------------|----------------------------|
| `IAM` (users, roles, policies) | `EC2`, `EBS` |
| `Route 53` (DNS) | `S3` (tên bucket toàn cầu nhưng dữ liệu ở 1 Region) |
| `CloudFront` (CDN) | `VPC`, subnet |
| `AWS WAF` (với CloudFront) | `RDS`, `DynamoDB` (theo Region) |
| `AWS Organizations` | `Lambda`, `SQS`, `SNS` |

Lưu ý: `S3` bucket được tạo **trong một Region** (dữ liệu lưu ở đó), nhưng **tên bucket là duy nhất toàn cầu**.

---

## 9. Mô hình trách nhiệm chung (Shared Responsibility Model)

Đoán thử trước khi đọc phần phân chia trách nhiệm.

```predict
{
  "question": "Hệ điều hành Linux trên một EC2 instance của bạn có lỗ hổng cần vá. Ai phải vá?",
  "options": [
    "AWS, vì instance chạy trên phần cứng của AWS",
    "Bạn, vì hệ điều hành bên trong instance thuộc phần \"in the cloud\"",
    "AWS, nếu bạn dùng AMI do AWS cung cấp",
    "Không ai cả, instance tự nhận bản vá khi đang chạy"
  ],
  "answer": 1,
  "explanation": "Với EC2, khách hàng quản lý hệ điều hành khách, kể cả khi AMI gốc do AWS cung cấp. AWS vá hạ tầng bên dưới như phần cứng và lớp ảo hóa."
}
```

AWS chia trách nhiệm bảo mật thành hai phần:

- **AWS chịu trách nhiệm về bảo mật *của* đám mây (security *of* the cloud)** — hạ tầng vật lý, phần cứng, mạng nền tảng, ảo hóa, cơ sở vật chất của Region/AZ.
- **Khách hàng chịu trách nhiệm về bảo mật *trên* đám mây (security *in* the cloud)** — dữ liệu, cấu hình OS, patch, quản lý `IAM`, mã hóa, cấu hình security group, firewall.

Nguyên tắc: **AWS lo phần "of the cloud", bạn lo phần "in the cloud".** Mức phân chia thay đổi theo dịch vụ (với `S3` hay `Lambda` AWS lo nhiều hơn so với `EC2`).

---

## 10. Console, CLI & SDK

Có ba cách chính để tương tác với AWS:

- **Management Console** — giao diện web, thao tác bằng chuột, phù hợp cho học và khám phá.
- **CLI (Command Line Interface)** — công cụ dòng lệnh; cấu hình bằng `aws configure` (nhập Access Key, Secret Key, Region, format). Ví dụ: `aws s3 ls`.
- **SDK (Software Development Kit)** — thư viện lập trình cho Python (`boto3`), JavaScript, Java, Go... để gọi API AWS từ trong ứng dụng.

Cả ba đều gọi tới cùng bộ **AWS API** phía sau. CLI và SDK dùng **Access Key** để xác thực (không dùng mật khẩu console).

---

## 11. AWS Free Tier

**Free Tier** cho phép dùng thử nhiều dịch vụ miễn phí ở mức giới hạn. Quyền lợi tùy vào thời điểm tạo tài khoản. Tài khoản tạo từ ngày 15/7/2025 nhận **100 USD credit**, có thể kiếm thêm tối đa **100 USD**, và chọn gói khi đăng ký:

- **Gói Free (Free account plan)** — không bị tính phí trong tối đa 6 tháng hoặc đến khi hết credit, tùy điều nào đến trước; một số dịch vụ không dùng được.
- **Gói Paid (Paid account plan)** — trừ credit trước, sau đó tính phí pay-as-you-go bình thường.

Cả hai gói đều có ưu đãi **Always Free (miễn phí vĩnh viễn)** trong hạn mức hằng tháng (ví dụ `Lambda` 1 triệu request/tháng); tài khoản gói Paid còn có thể dùng **Trials (dùng thử)** ngắn hạn.

> **Lưu ý khi thi:** câu hỏi cũ mô tả mô hình dành cho tài khoản tạo trước 15/7/2025, gồm 3 loại: **12 tháng miễn phí** (ví dụ `EC2` t2.micro 750 giờ/tháng, `S3` 5GB), **Always Free** và **Trials**.

Free Tier giúp học và thử nghiệm mà không tốn phí — nhưng phải **theo dõi mức dùng** để không bị tính tiền khi vượt hạn mức.

---

## Điểm thi quan trọng

- **AZ = 1 hoặc nhiều data center riêng biệt**; **Region có ≥ 3 AZ** (thường đúng 3). Đây là fact hay bị hỏi.
- Các AZ trong một Region kết nối **độ trễ thấp** (single-digit ms) nhưng **cách ly lỗi** vật lý → dùng **Multi-AZ** cho high availability.
- **Region độc lập**: dữ liệu không tự sao chép giữa Region → phải cấu hình cross-Region replication nếu cần.
- Chọn Region theo **compliance → latency → price → service availability**; compliance thường là yếu tố quyết định bắt buộc.
- **Edge Location** nhiều hơn Region/AZ; phục vụ `CloudFront`, `Route 53`, `Global Accelerator` để giảm độ trễ.
- Dịch vụ **global**: `IAM`, `Route 53`, `CloudFront`, `AWS Organizations`. Còn `EC2`, `VPC`, `RDS` là **Region-scoped**.
- Shared Responsibility: **AWS lo "of the cloud", khách hàng lo "in the cloud"** (dữ liệu, IAM, patch OS, cấu hình).
- `S3` bucket: **tên duy nhất toàn cầu** nhưng **dữ liệu nằm trong 1 Region**.

---

## Tóm tắt

- Cloud cung cấp tài nguyên IT theo nhu cầu, trả theo mức dùng; ba mô hình **IaaS / PaaS / SaaS** khác nhau ở mức tự quản lý.
- Hạ tầng AWS gồm **Region** (khu vực địa lý) → chứa **≥ 3 AZ** (mỗi AZ là 1+ data center) → và **Edge Location** phủ rộng để giảm độ trễ.
- **Multi-AZ** là chuẩn cho tính sẵn sàng cao; **Multi-Region** cho khôi phục thảm họa và phủ toàn cầu.
- Chọn Region dựa trên **compliance, latency, price, service availability**.
- **Shared Responsibility Model**: AWS bảo mật hạ tầng ("of the cloud"), khách hàng bảo mật dữ liệu và cấu hình ("in the cloud").
- Tương tác qua **Console / CLI (`aws configure`) / SDK**; **Free Tier** giúp học miễn phí trong giới hạn.
