# CI/CD và vận hành production

## 1. Pipeline để làm gì

Ở bài trước bạn triển khai bằng tay. Cách đó ổn cho đến ngày ai đó đưa lên mã không biên dịch được, quên một bước, hoặc không nói được phiên bản nào đang chạy. Pipeline biến các bước thành một kịch bản chạy giống nhau cho mọi thay đổi.

**Continuous integration** (CI, tích hợp liên tục) kiểm tra mỗi lần push. **Continuous delivery** (CD, giao hàng liên tục) lấy một commit đã kiểm tra, build sản phẩm và đưa lên server.

```flow
{"title": "Từ push tới production","actors": ["Lập trình viên","GitHub CI","Registry","Server"],"steps": [{"from": 0,"to": 1,"label": "git push","note": "Push lên main khởi động workflow."},{"from": 1,"to": 1,"label": "fmt, clippy, test","note": "Lỗi nào cũng dừng pipeline ở đây."},{"from": 1,"to": 2,"label": "push image","note": "Image được gắn tag bằng mã hash của commit."},{"from": 1,"to": 3,"label": "ssh: deploy tag","note": "CI bảo server chạy phiên bản nào."},{"from": 3,"to": 2,"label": "kéo image"},{"from": 3,"to": 3,"label": "up, kiểm health","note": "Kiểm tra thất bại thì job thất bại và bạn rollback."}]}
```

Mục tiêu không phải tự động hoá cho vui. Mục tiêu là việc phát hành trở nên nhàm chán, lặp lại được và đảo ngược được.

## 2. Workflow CI

GitHub Actions đọc file workflow từ `.github/workflows/` ở **gốc repository**. Mã mẫu kèm sẵn một file làm khuôn:

```yaml
name: ci
on: [push, pull_request]

jobs:
  test:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: dtolnay/rust-toolchain@stable
        with:
          components: rustfmt, clippy
          targets: wasm32-unknown-unknown
      - uses: Swatinem/rust-cache@v2
      - run: cargo fmt --all --check
      - run: cargo clippy --all-targets -- -D warnings
      - run: cargo test
      # The web crate is not a default member, so the steps above never compile it.
      - run: cargo check -p web --target wasm32-unknown-unknown
```

**Runner** là một máy ảo mới tinh, nên mỗi job bắt đầu từ con số không: lấy mã về, cài bộ công cụ và chạy lệnh theo thứ tự. Lệnh đầu tiên thoát với lỗi làm job thất bại.

Nếu dự án nằm trong thư mục con của một repository lớn hơn, file vẫn đặt ở gốc, và job cần thiết lập `working-directory`.

## 3. Các cổng chất lượng

Mỗi lệnh bắt một loại lỗi khác nhau:

| Lệnh | Thất bại khi | Sửa trên máy bằng |
|---|---|---|
| `cargo fmt --all --check` | Mã chưa được định dạng | `cargo fmt --all` |
| `cargo clippy ... -D warnings` | Có bất kỳ lint hay cảnh báo nào | Đọc gợi ý |
| `cargo test` | Test lỗi hoặc không biên dịch | `cargo test` |
| `cargo check -p web ...` | Front end sai kiểu | Cùng lệnh đó |

Hãy chạy `cargo fmt --all` một lần trước lần push đầu, nếu không cổng đầu tiên sẽ đỏ chỉ vì cách trình bày.

`-D warnings` biến cảnh báo thành lỗi, ngăn chúng tích tụ. Bản Rust stable mới có thể thêm lint, nên pipeline có thể đỏ dù bạn không đổi gì. Ghim phiên bản toolchain đổi bất ngờ đó lấy việc nâng cấp thủ công.

Dòng cuối quan trọng vì `default-members` của workspace chỉ có `shared` và `server`. Thiếu nó, một component hỏng vẫn qua CI và chỉ lộ ra lúc build image. Crate desktop không được kiểm ở đây: nó cần thư viện hệ thống, và có workflow phát hành riêng build nó.

> **Lỗi hay gặp:** biến một cổng đang đỏ thành tuỳ chọn "tạm thời". Một kiểm tra được phép đỏ sẽ sớm không ai đọc nữa.

## 4. Cache cho build

Biên dịch mọi dependency trên runner mới mất vài phút. `Swatinem/rust-cache` lưu phần tải về của Cargo và dependency đã biên dịch rồi khôi phục ở lần chạy sau. Khoá cache bao gồm toolchain và lock file, nên cache được thay khi một trong hai đổi.

Cache chỉ là tối ưu. Build vẫn phải thành công khi không có nó, và commit đổi `Cargo.lock` sẽ chậm một lần. Với ứng dụng, hãy commit `Cargo.lock` để CI, image và laptop dùng cùng phiên bản.

Build image là chuyện riêng: nó diễn ra trong Docker và không thấy thư mục `target` của runner. Nó cần cache layer riêng, được cấu hình ở phần sau.

## 5. Build và publish image

Build image một lần, lưu vào **container registry** rồi để server kéo về. GitHub có sẵn một registry ở `ghcr.io`. Thêm job thứ hai vào workflow:

```yaml
  image:
    needs: test
    if: github.ref == 'refs/heads/main' && github.event_name == 'push'
    runs-on: ubuntu-latest
    permissions:
      contents: read
      packages: write
    steps:
      - uses: actions/checkout@v4
      - uses: docker/setup-buildx-action@v3
      - uses: docker/login-action@v3
        with:
          registry: ghcr.io
          username: ${{ github.actor }}
          password: ${{ secrets.GITHUB_TOKEN }}
      - uses: docker/build-push-action@v6
        with:
          context: .
          push: true
          tags: ghcr.io/your-name/taskboard:${{ github.sha }}
          cache-from: type=gha
          cache-to: type=gha,mode=max
```

`needs: test` nghĩa là test đỏ thì không bao giờ có image. Điều kiện `if` ngăn pull request publish. Tên image phải viết thường.

Tag là mã hash của commit. Tag như `latest` cứ dịch chuyển, nên bạn không biết cái gì đang chạy và không quay lại được cái đã chạy. Cache `gha` lưu layer Docker giữa các lần chạy; nó không giữ cache mount của BuildKit.

## 6. Triển khai image

Trên server, file compose chỉ tên image đã publish thay vì tự build:

```yaml
services:
  app:
    image: ghcr.io/your-name/taskboard:${TAG:?set TAG}
```

Phần còn lại giữ như cũ. Một script ngắn trên server thực hiện việc phát hành:

```bash
#!/usr/bin/env bash
set -euo pipefail

export TAG="$1"
cd /srv/taskboard

docker compose pull app
docker compose up -d

curl --fail --silent --show-error --retry 10 --retry-delay 3 --retry-all-errors \
  https://tasks.example.com/api/health

echo "$TAG" >> releases.log
```

Job CI cuối cùng kết nối bằng SSH và chạy `./deploy.sh` kèm mã hash của commit. Giữ private key và host key của server trong repository secrets, và dùng một user riêng cho việc triển khai. Image riêng tư còn cần `docker login ghcr.io` trên server. Vì file bắt buộc có `TAG`, hãy đặt nó trước khi tự tay chạy các lệnh `docker compose` khác ở đó.

Máy ảo không phải đích duy nhất.

```scenario
{"situation": "Bạn có một ứng dụng nhỏ dùng SQLite, vài trăm người dùng và không có đội vận hành. Bạn chạy image ở đâu?","choices": [{"label": "Một máy ảo nhỏ với Compose, volume và sao lưu","outcome": "Rẻ, dễ đoán, và file SQLite nằm trên đĩa thật.","tradeoff": "Bạn tự vá máy, và một máy là một điểm chết duy nhất.","verdict": "best"},{"label": "Nền tảng container được quản lý, có đĩa bền","outcome": "Không phải vá hệ điều hành, HTTPS thường có sẵn.","tradeoff": "Tốn hơn, có cấu hình riêng của nền tảng, và đĩa giới hạn bạn ở một instance.","verdict": "ok"},{"label": "Dịch vụ container serverless với đĩa cục bộ mặc định","outcome": "Triển khai trong vài phút và co về không khi rảnh.","tradeoff": "Đĩa cục bộ là tạm thời, tài khoản biến mất khi instance bị thay.","verdict": "bad"}]}
```

## 7. Health check

Container đang chạy chưa chắc đã hoạt động. Mã mẫu mở một route công khai:

```rust
.route("/api/health", get(|| async { "ok" }))
```

Script triển khai gọi nó qua địa chỉ công khai, nhờ đó kiểm luôn DNS, chứng chỉ và proxy. `--fail` khiến `curl` trả lỗi với HTTP 4xx và 5xx, còn các lần thử lại cho container mới thời gian khởi động.

Route này chỉ chứng minh tiến trình còn trả lời. Nó không đụng tới cơ sở dữ liệu. Kiểm tra sâu hơn có thể chạy `SELECT 1`, nhưng cẩn thận: nếu nền tảng khởi động lại container mỗi khi cơ sở dữ liệu chậm, một sự cố nhỏ thành vòng lặp khởi động lại.

Cũng nên theo dõi dịch vụ sau khi triển khai: `docker compose ps`, `docker compose logs app`, và một công cụ giám sát uptime bên ngoài báo khi URL health ngừng trả lời. `docker compose up` thay container, nên sẽ có vài giây gián đoạn.

## 8. Rollback và migration

Vì mỗi bản phát hành có tag riêng, quay lại mã cũ chỉ là chạy script đó với hash cũ: `./deploy.sh <previous-hash>`. Cơ sở dữ liệu thì không quay lại cùng.

Server chạy migration của `sqlx` lúc khởi động. Điều đó ảnh hưởng tới rollback.

```predict
{"question": "Phiên bản 2 thêm một migration mới và đã chạy nó. Bạn triển khai lại image phiên bản 1 trên cùng cơ sở dữ liệu. Với mã mẫu, chuyện gì xảy ra?","options": ["Khởi động thất bại vì lỗi migration","Migration mới được hoàn tác trước","Chạy bình thường, bỏ qua khác biệt","Cơ sở dữ liệu được tạo lại rỗng"],"answer": 0,"explanation": "Cơ sở dữ liệu ghi migration 2 là đã áp dụng, nhưng file nhị phân cũ không chứa nó. Mặc định sqlx coi đó là lỗi, connect trả lỗi và chương trình thoát."}
```

Bạn có thể nới lỏng bằng `set_ignore_missing(true)` trên migrator, để file nhị phân cũ chấp nhận migration mới hơn:

```rust
let mut migrator = sqlx::migrate!("./migrations");
migrator.set_ignore_missing(true);
migrator.run(&pool).await?;
```

Cách đó chỉ giúp khi mã cũ vẫn chạy được với schema mới. Vì vậy hãy đổi schema qua hai bản phát hành: trước hết **expand** (mở rộng: thêm cột có giá trị mặc định, giữ cột cũ), sau đó **contract** (thu hẹp: bỏ thứ không ai dùng). Và đừng bao giờ sửa migration đã chạy; `sqlx` so checksum và từ chối khởi động.

## 9. Sao lưu và khôi phục

Volume sống qua được nâng cấp, không qua được sai lầm hay ổ đĩa hỏng. Chép file SQLite trong lúc nó đang được ghi có thể cho bản sao hỏng, nên hãy dùng lệnh `.backup` của chính SQLite:

```bash
docker run --rm -v taskboard_data:/data -v "$PWD/backups:/backup" alpine sh -c \
  'apk add --no-cache sqlite &&
   sqlite3 /data/taskboard.db ".timeout 5000" ".backup /backup/taskboard-$(date +%F).db"'
```

Tên volume là tên project của compose, thường là tên thư mục, nối với `_data`; kiểm tra bằng `docker volume ls`. Đặt lịch lệnh này bằng `cron` và chép kết quả **ra khỏi server**.

Khôi phục: dừng ứng dụng, chép bản sao lưu đè lên `/data/taskboard.db`, trả quyền sở hữu cho user 10001, rồi khởi động lại. Hãy tập việc này trên máy thử.

```bughunt
{"question": "Job chạy hằng đêm này báo thành công suốt nhiều tháng, nhưng sẽ không cứu được bạn. Hai dòng nào gây ra vấn đề?","code": "#!/usr/bin/env bash\nset -euo pipefail\ncd /srv/taskboard\nmkdir -p backups\ndocker compose cp \\\n  app:/data/taskboard.db \\\n  backups/latest.db\necho \"backup ok\"","bugs": [6,7],"explanation": "Dòng 6 chép file đang sống, có thể trúng lúc đang ghi dở. Dòng 7 dùng mãi một tên trên cùng ổ đĩa, nên mỗi lần chạy đè lên bản duy nhất, có khi bằng dữ liệu hỏng.","fix": "Use sqlite3 .backup, put the date in the name and copy the file to another machine or object storage."}
```

## 10. Tóm tắt

- CI kiểm tra mọi thay đổi; CD build một lần và triển khai đúng sản phẩm đó.
- Định dạng, lint, test và kiểm kiểu crate web trước khi build image.
- Cache làm chạy nhanh hơn nhưng không bao giờ được là điều kiện bắt buộc.
- Gắn tag image bằng hash của commit và giữ bí mật trong kho secret của CI.
- Triển khai chỉ xong khi health check đạt.
- Quay lại mã không quay lại cơ sở dữ liệu, nên đổi schema qua hai bước.
- Sao lưu bằng `.backup`, giữ bản sao ở nơi khác và tập khôi phục.
