# Luyện đề SAA-C03: 4 domain, luồng end-to-end & kỹ thuật loại trừ

## 1. Tổng quan

Chỉ biết từng dịch vụ riêng lẻ là chưa đủ để qua **SAA-C03**. Phần lớn câu hỏi mô tả cả một hệ thống, nêu một hai ràng buộc, rồi hỏi thay đổi nào đáp ứng được. Chủ đề này nối toàn khoá học theo ba cách: theo **domain thi**, theo **luồng end-to-end** và theo **từ khoá ràng buộc**.

---

## 2. Cấu trúc đề thi và 4 domain

Đề có **65 câu** làm trong **130 phút**. Chỉ 50 câu được chấm điểm, bạn không biết là câu nào, và điểm đỗ là **720** trên thang 100 đến 1000. Trả lời sai không bị trừ điểm, nên đừng bỏ trống câu nào. Nếu tiếng Anh không phải tiếng mẹ đẻ, bạn có thể xin **cộng thêm 30 phút** trước khi đặt lịch thi.

| Domain | Tỉ trọng | Câu hỏi cốt lõi |
|--------|----------|-----------------|
| **Design Secure Architectures** | 30% | Ai truy cập được cái gì, dữ liệu có được bảo vệ không? |
| **Design Resilient Architectures** | 26% | Khi có thành phần hỏng thì chuyện gì xảy ra? |
| **Design High-Performing Architectures** | 24% | Tải tăng thì hệ thống còn nhanh không? |
| **Design Cost-Optimized Architectures** | 20% | Ta có đang trả tiền nhiều hơn mức cần không? |

Khi xem lại đề luyện, hãy gắn domain cho từng câu sai. Lỗi dồn vào một domain cho biết cần ôn gì rõ hơn nhiều so với tổng điểm.

---

## 3. Luồng xương sống: từ DNS đến database

Có một đường đi của request xuất hiện lặp đi lặp lại. Hãy học nó như một bức tranh duy nhất, không phải năm dịch vụ rời rạc.

```text
Người dùng
  |
Route 53            phân giải tên miền, failover giữa các endpoint
  |
ALB hoặc NLB        chia request cho các target còn khoẻ
  |
Auto Scaling group  giữ đủ số instance trên nhiều AZ
  |
EC2                 chạy ứng dụng stateless
  |
RDS hoặc Aurora     lưu dữ liệu, sống sót khi mất một AZ
```

Ở mỗi chặng, hãy biết đề đang kiểm tra quyết định nào:

| Chặng | Quyết định thường gặp | Quy tắc nhanh |
|-------|-----------------------|---------------|
| Route 53 | Alias hay CNAME, routing policy nào | Dùng bản ghi **Alias** khi trỏ zone apex vào load balancer |
| Load balancer | ALB hay NLB | **ALB** cho định tuyến HTTP theo path hoặc host, **NLB** cho TCP/UDP hoặc IP tĩnh |
| Auto Scaling group | Health check nào, scaling policy nào | Bật **ELB health check** để instance có ứng dụng bị treo được thay |
| EC2 | Session state nằm ở đâu | Để ngoài instance, trong `ElastiCache` hoặc `DynamoDB` |
| Database | Multi-AZ hay read replica | **Multi-AZ** để failover, **read replica** để gánh traffic đọc |

Bảo mật cũng đi theo đúng đường đó. Security group của mỗi tầng chỉ nhận traffic từ security group của tầng đứng trước, còn instance và database nằm trong private subnet.

Kiểm tra bộ security group này:

```bughunt
{
 "question": "Web app 3 tầng phải theo đúng chuỗi ALB, ứng dụng, database. Dòng nào phá vỡ nguyên tắc đó?",
 "code": "alb-sg inbound:\n  TCP 443    from 0.0.0.0/0\napp-sg inbound:\n  TCP 8080   from alb-sg\ndb-sg inbound:\n  TCP 3306   from 0.0.0.0/0",
 "bugs": [6],
 "explanation": "Database chỉ nên nhận kết nối từ tầng ứng dụng. ALB mở 443 cho Internet là đúng vì nó là điểm vào công khai. Private subnet giảm rủi ro nhưng rule này vẫn cho mọi host có đường mạng tới được database.",
 "fix": "db-sg inbound:\n  TCP 3306   from app-sg"
}
```

---

## 4. Thêm bốn luồng đáng thuộc lòng

| Luồng | Đường đi | Xuất hiện khi đề nhắc tới |
|-------|----------|---------------------------|
| **Website tĩnh toàn cầu** | `Route 53` → `CloudFront` → `S3` bucket private (dùng Origin Access Control) | nội dung tĩnh, người dùng toàn cầu, không có server |
| **API serverless** | `API Gateway` → `Lambda` → `DynamoDB`, đăng nhập bằng `Cognito` | traffic khó đoán, không phải quản lý server |
| **Xử lý tách rời** | producer → `SQS` → worker (`Lambda` hoặc Auto Scaling group) | tải đột biến, mất đơn hàng, backend chậm |
| **Truy cập riêng tư tới dịch vụ AWS** | private subnet → `VPC endpoint` → `S3`, `DynamoDB` hoặc dịch vụ khác | traffic không được đi qua internet |

Với mỗi luồng, hãy hỏi ba câu: điểm lỗi đơn lẻ nằm ở đâu, nút thắt cổ chai ở đâu, và cái gì vẫn bị tính tiền khi không ai dùng.

---

## 5. Loại đáp án bằng từ khoá

Từ khoá ràng buộc hiếm khi chỉ thẳng ra đáp án. Nó cho biết nên **loại** phương án nào trước.

| Từ khoá trong đề | Loại phương án | Rồi ưu tiên |
|------------------|----------------|-------------|
| **least operational overhead** | cần viết script, làm tay hoặc tự quản lý server | dịch vụ managed hoặc serverless |
| **most cost-effective** | chạy tài nguyên cố định 24/7 cho tải thỉnh thoảng mới có | serverless, S3 Lifecycle, gateway endpoint |
| **highly available**, **fault-tolerant** | phụ thuộc một instance hoặc một AZ | Multi-AZ, Auto Scaling, load balancer |
| **lowest latency** | lần nào cũng lấy cùng dữ liệu từ origin ở xa | `CloudFront`, `Global Accelerator`, `ElastiCache` |
| **decouple**, **loosely coupled** | gọi thẳng thành phần kế tiếp rồi đứng chờ | `SQS`, `SNS`, `EventBridge` |
| **most secure**, **least privilege** | hardcode key hoặc mở tài nguyên ra public | IAM role, `KMS`, `Secrets Manager`, `PrivateLink` |

Làm hai lượt. Lượt đầu loại mọi phương án không đạt yêu cầu đã nêu. Sau đó mới so các phương án còn lại theo từ khoá.

Thử làm đủ hai lượt với câu sau:

```scenario
{
 "situation": "API nhận đơn hàng gọi thẳng service xử lý trên EC2. Lúc cao điểm, đơn bị mất. Cần sửa với least operational overhead và không được mất đơn.",
 "choices": [
  {"label": "Đổi sang instance lớn hơn", "outcome": "Chịu tải tốt hơn cho tới đợt cao điểm lớn hơn.", "tradeoff": "Ít thay đổi, nhưng vẫn là một điểm lỗi đơn và trả tiền cho công suất thừa.", "verdict": "bad"},
  {"label": "SNS gọi HTTP tới service", "outcome": "API không còn phải chờ, SNS thử gửi lại khi service lỗi.", "tradeoff": "SNS đẩy theo nhịp của nó. Hết lượt retry mà không có DLQ thì message mất.", "verdict": "bad"},
  {"label": "SQS làm buffer, worker trong ASG", "outcome": "Đơn nằm trong queue đến khi xử lý xong, số worker scale theo độ dài backlog.", "tradeoff": "Xử lý thành bất đồng bộ, worker phải chịu được message trùng.", "verdict": "best"},
  {"label": "Tự chạy RabbitMQ trên EC2", "outcome": "Buffer được đơn hàng nếu cấu hình bền vững đúng cách.", "tradeoff": "Phải tự vá, sao lưu và làm HA, trái với yêu cầu ít vận hành.", "verdict": "ok"}
 ]
}
```

---

## 6. Những bẫy khiến từ khoá đánh lừa bạn

Khớp từ khoá chỉ là gợi ý, chưa phải bằng chứng. Các cặp sau thường bẫy người đọc dừng quá sớm.

Đoán trước khi đọc các bẫy:

```predict
{
 "question": "RDS dùng Multi-AZ DB instance deployment đang chậm vì các query báo cáo. Đồng nghiệp đề xuất trỏ công cụ báo cáo vào standby. Chuyện gì xảy ra?",
 "options": ["Được, standby có endpoint chỉ đọc riêng", "Không được, standby không nhận kết nối đọc", "Được, nhưng dữ liệu trễ vài phút do replicate bất đồng bộ"],
 "answer": 1,
 "explanation": "Standby của Multi-AZ DB instance chỉ để failover và được replicate đồng bộ. Cần read replica cho báo cáo. Multi-AZ DB cluster là kiểu khác, có hai standby đọc được."
}
```

- **Multi-AZ không phải để tăng khả năng đọc.** Với Multi-AZ DB instance truyền thống, bản standby không phục vụ truy vấn đọc. Muốn giảm tải thì thêm read replica.
- **Gateway endpoint chỉ có cho hai dịch vụ.** Nó miễn phí và dành cho `S3` cùng `DynamoDB`. Dịch vụ khác cần interface endpoint (`PrivateLink`), có tính phí.
- **CloudFront hay Global Accelerator.** `CloudFront` cache nội dung HTTP tại edge. `Global Accelerator` không cache gì: nó cấp IP anycast tĩnh, hợp với TCP/UDP hoặc failover nhanh giữa các Region.
- **SQS, SNS hay EventBridge.** `SQS` là hàng đợi để consumer kéo về, `SNS` đẩy một tin tới nhiều subscriber, còn `EventBridge` định tuyến sự kiện theo rule, kể cả sự kiện từ đối tác SaaS.
- **IAM role hay Secrets Manager.** Dùng role để gọi API của AWS. Dùng `Secrets Manager` cho mật khẩu bắt buộc phải có, như đăng nhập database, nhất là khi cần xoay vòng.
- **Read replica và độ trễ.** Read replica chỉ giảm độ trễ đọc cho người dùng ở xa khi nó đặt tại Region gần họ.

---

## 7. Kế hoạch ôn thi 2 giai đoạn

Kế hoạch này mất khoảng sáu tuần. Hãy chỉnh nhịp độ theo lịch của bạn.

**Giai đoạn 1: lý thuyết kèm thực hành (khoảng bốn tuần).** Học từng mảng một và tự dựng nó trên tài khoản của mình ngay trong tuần đó. Đừng dồn hết lab về cuối. Đặt cảnh báo ngân sách trước, làm xong thì xoá tài nguyên.

**Giai đoạn 2: luyện đề (khoảng hai tuần).** Làm vài bộ đề đầy đủ và thay đổi cách làm theo tiến độ:

1. **Các bộ đầu:** đi chậm, không bấm giờ. Với mọi câu, kể cả câu đúng, giải thích vì sao từng phương án còn lại sai.
2. **Các bộ giữa:** lấp chỗ hổng vừa tìm ra, rồi bắt đầu siết tốc độ.
3. **Bộ cuối:** thi như thật, đúng thời gian và không xem tài liệu.

Điểm quanh mức 75 đến 85 phần trăm là tín hiệu tốt, nhưng riêng điểm số chưa cho biết bạn đã sẵn sàng. Dấu hiệu tốt hơn là bạn tìm ra ràng buộc, loại được phương án sai và vẫn trả lời được khi các dịch vụ đó xuất hiện trong tình huống mới. Làm lại một bộ đề đã thuộc đáp án không chứng minh được gì.

---

## Điểm thi cần nhớ

- Tỉ trọng: Secure 30%, Resilient 26%, High-Performing 24%, Cost-Optimized 20%.
- 65 câu, 130 phút, đỗ từ 720, đoán sai không bị trừ.
- Thuộc luồng Route 53 → load balancer → Auto Scaling group → EC2 → database và quyết định ở mỗi chặng.
- Từ khoá để loại phương án trước; yêu cầu mới quyết định giữa các phương án còn lại.
- Multi-AZ để failover, read replica để đọc.
- Gateway endpoint miễn phí và chỉ dành cho S3 và DynamoDB.

## Tóm tắt

- Ôn theo **domain** để tìm điểm yếu, theo **luồng** để thấy các dịch vụ nối với nhau.
- Đọc từ khoá ràng buộc, loại phương án vi phạm, rồi soát bẫy.
- Kết hợp lý thuyết với thực hành, rồi xem lại đề thật kỹ trước khi chạy đua thời gian.
