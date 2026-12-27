# Triển khai bằng Docker

## 1. Từ cargo run đến thứ giao được

Trên laptop, ứng dụng là ba thứ: tiến trình `cargo run`, tiến trình `trunk serve` và file cơ sở dữ liệu nằm cạnh mã nguồn. Server cần thứ khác. Nó cần một sản phẩm duy nhất khởi động giống nhau mọi lần, giữ được dữ liệu qua các lần nâng cấp và truy cập được qua HTTPS.

Taskboard đi tới đó qua vài bước:

| Bước | Kết quả |
|---|---|
| Build release | File nhị phân server đã tối ưu và thư mục `dist/` |
| Dockerfile nhiều stage | Image nhỏ chỉ chứa hai thứ đó |
| File Compose | Cổng, biến môi trường, volume và chính sách khởi động lại ở một chỗ |
| Reverse proxy | Một địa chỉ HTTPS công khai |

Vì server Axum phục vụ luôn file tĩnh, production chỉ là **một tiến trình**. Không có web server riêng cho front end và không có CORS giữa hai bên.

## 2. Build release

`cargo build` thường tạo bản debug: biên dịch nhanh, chạy chậm và đầy thông tin gỡ lỗi. Khi triển khai, bạn build ở chế độ release:

```bash
cargo build --release -p server        # target/release/server
cd web && trunk build --release        # web/dist/
```

File gốc của workspace tinh chỉnh profile release thêm:

```toml
[profile.release]
lto = true
codegen-units = 1
strip = true
```

`lto` (tối ưu lúc liên kết) cho trình biên dịch tối ưu xuyên ranh giới crate. `codegen-units = 1` đưa cho nó cả crate một lượt thay vì chia nhỏ. `strip` bỏ symbol khỏi kết quả. Gộp lại, chương trình nhỏ hơn, nhanh hơn một chút và thời gian build dài hơn thấy rõ.

File nhị phân là mã máy cho một hệ điều hành và một loại CPU. File build trên macOS không chạy được trên server Linux. Build bên trong container Linux giải quyết chuyện này.

## 3. Stage build

`Dockerfile` của mã mẫu có hai stage. Stage đầu chứa toàn bộ bộ công cụ Rust:

```dockerfile
# Build stage: compiles the API and the web front end.
FROM rust:1-bookworm AS build
RUN rustup target add wasm32-unknown-unknown && cargo install trunk --locked
WORKDIR /app
COPY . .
RUN cargo build --release -p server && cd web && trunk build --release
```

Nó thêm target Wasm và Trunk, chép mã nguồn, rồi build cả hai nửa. `-p server` tránh biên dịch crate desktop, vốn cần các thư viện hệ thống mà image không có. Cargo vẫn đọc `Cargo.toml` của mọi thành viên workspace, nên phải chép cả workspace.

`rust:1-bookworm` nghĩa là "Rust 1.x mới nhất trên Debian 12". Tiện cho khoá học. Muốn build production lặp lại được, hãy ghim phiên bản chính xác, commit `Cargo.lock` và thêm `--locked` vào lệnh Cargo.

Cài Trunk là biên dịch nó từ mã nguồn, lần đầu khá lâu. Docker cache layer đó nên các lần sau bỏ qua.

## 4. Stage chạy

Chạy chương trình không cần gì từ bộ công cụ, nên stage thứ hai bắt đầu từ một Debian sạch và nhỏ:

```dockerfile
# Run stage: only the binary and the static files.
FROM debian:bookworm-slim
RUN useradd --system --uid 10001 app && mkdir /data && chown app /data
WORKDIR /app
COPY --from=build /app/target/release/server ./server
COPY --from=build /app/web/dist ./public
USER app
ENV HOST=0.0.0.0 PORT=3000 STATIC_DIR=/app/public DATABASE_URL=sqlite:///data/taskboard.db
EXPOSE 3000
CMD ["./server"]
```

`COPY --from=build` nhặt đúng hai kết quả từ stage đầu. Mọi thứ còn lại bị bỏ, nên image chỉ khoảng một trăm megabyte trở xuống, thay vì vài gigabyte của stage build. Image nhỏ tải nhanh hơn và có ít thứ để bị tấn công hơn.

Những chi tiết đáng chú ý:

- Bản Debian trùng với stage build (`bookworm`) nên thư viện C của hệ thống tương thích.
- `USER app` chạy server không có quyền root.
- `HOST=0.0.0.0` cho server nghe trên giao diện mạng của container, không chỉ trên loopback của chính nó.
- `CMD` dùng dạng mảng, nên server nhận thẳng tín hiệu dừng và tắt một cách êm đẹp.
- SQLite được `sqlx` biên dịch luôn vào file nhị phân, nên không cài gói cơ sở dữ liệu nào.

```bughunt
{"question": "Stage này build được nhưng ứng dụng triển khai không chạy. Hai dòng nào sai?","code": "FROM debian:bookworm-slim\nRUN useradd --system --uid 10001 app\nWORKDIR /app\nCOPY --from=build /app/target/release/server ./server\nCOPY --from=build /app/web/dist ./public\nUSER app\nENV PORT=3000 STATIC_DIR=/app/public\nENV DATABASE_URL=sqlite:///data/taskboard.db\nENV HOST=127.0.0.1\nCMD [\"./server\"]","bugs": [2,9],"explanation": "Dòng 2 không tạo /data thuộc về app, nên tiến trình không đặc quyền không tạo được cơ sở dữ liệu ở đó. Dòng 9 bind vào loopback của riêng container, nên cổng publish không tới được server.","fix": "RUN useradd --system --uid 10001 app \\\n  && mkdir /data && chown app /data\nENV HOST=0.0.0.0"}
```

## 5. Build context và cache layer

`docker build` trước hết gửi thư mục, gọi là **build context**, cho trình build. `.dockerignore` giữ file vô ích và nhạy cảm ở ngoài:

```text
target
web/dist
*.db
.env
.git
```

Không có nó, thư mục `target` vài gigabyte trên máy sẽ bị tải lên, và file `.env` chứa bí mật có thể lọt vào một layer của image. Các mẫu này khớp ở gốc context; dùng `**/.env` nếu những file đó có thể nằm trong thư mục con.

Docker cache mỗi lệnh thành một **layer** và dùng lại khi đầu vào không đổi. Mã mẫu chép toàn bộ mã nguồn trước khi biên dịch, nên sửa một dòng là biên dịch lại mọi dependency. Đơn giản và đúng, nhưng chậm.

Một cải tiến là **cache mount** của BuildKit, giữ lại phần tải về của Cargo và `target` giữa các lần build trên cùng máy:

```dockerfile
RUN --mount=type=cache,target=/usr/local/cargo/registry \
    --mount=type=cache,target=/app/target \
    cargo build --release -p server \
    && cp target/release/server /app/server-bin \
    && cd web && trunk build --release
```

Cache mount không thuộc image, nên file nhị phân phải được chép ra ngay trong cùng lệnh. Khi đó stage chạy sẽ chép `/app/server-bin`. Một công cụ phổ biến khác là `cargo-chef`, build dependency thành một layer cache riêng.

## 6. Compose: một file để chạy

`compose.yaml` ghi lại cách chạy image, để không ai phải nhớ lệnh `docker run` dài dòng:

```yaml
services:
  app:
    build: .
    ports:
      - "3000:3000"
    environment:
      # Read from your shell or a local .env file; never commit the value.
      JWT_SECRET: ${JWT_SECRET:?set JWT_SECRET}
    volumes:
      - data:/data
    restart: unless-stopped

volumes:
  data:
```

```bash
export JWT_SECRET="$(openssl rand -base64 48)"
docker compose up -d --build
curl http://localhost:3000/api/health     # ok
docker compose logs -f app
```

`ports` ánh xạ cổng máy chủ vào cổng container. `restart: unless-stopped` dựng lại dịch vụ sau khi crash hoặc máy khởi động lại. Bí mật sinh ra chỉ tồn tại trong shell sẽ khác ở lần sau và làm mọi người bị đăng xuất, nên trên server thật hãy lưu nó trong file `.env`.

## 7. Volume: dữ liệu nằm ở đâu

Hệ thống file của container mất theo container. Nâng cấp là **thay** container, nên mọi thứ ghi bên trong nó đều mất. Volume `data` là vùng lưu trữ Docker quản lý bên ngoài container và gắn vào `/data`, nơi đặt file SQLite.

```predict
{"question": "Bạn đăng ký một tài khoản, chạy `docker compose down`, rồi `docker compose up -d --build`. Tài khoản đó ra sao?","code": "docker compose down\ndocker compose up -d --build","options": ["Vẫn còn nguyên","Mất cùng container","Chỉ còn tới lần khởi động máy kế tiếp","Build lỗi vì đã có dữ liệu"],"answer": 0,"explanation": "down xoá container và network nhưng giữ volume có tên. Container mới gắn lại đúng volume đó. Chỉ down -v hoặc tự xoá volume mới mất dữ liệu."}
```

Khi một volume có tên còn trống được gắn lần đầu, Docker chép nội dung thư mục trong image vào, kể cả quyền sở hữu. Vì vậy Dockerfile tạo `/data` và giao cho `app`. **Bind mount** một thư mục trên máy chủ thì không làm thế: bạn phải tự cho user 10001 quyền ghi vào thư mục đó.

> **Lỗi hay gặp:** chạy `docker compose down -v` để "dọn dẹp" trên server. Cờ `-v` xoá volume cùng mọi tài khoản trong đó.

SQLite hợp với một server chạy một bản ứng dụng. Muốn chạy nhiều bản trên nhiều máy thì cần một máy chủ cơ sở dữ liệu như PostgreSQL.

## 8. Cấu hình và bí mật

Cùng một image nên chạy được ở mọi môi trường. Khác biệt đến từ biến môi trường:

| Biến | Mục đích | Mặc định trong image |
|---|---|---|
| `JWT_SECRET` | Ký token đăng nhập | không có, server từ chối khởi động |
| `DATABASE_URL` | Vị trí SQLite | `sqlite:///data/taskboard.db` |
| `HOST`, `PORT` | Địa chỉ lắng nghe | `0.0.0.0`, `3000` |
| `STATIC_DIR` | File front end | `/app/public` |
| `RUST_LOG` | Bộ lọc log | chương trình tự đặt |

Bí mật là ngoại lệ cần cẩn thận. Đừng đặt chúng trong Dockerfile: giá trị đặt bằng `ENV` hoặc `ARG` có thể đọc lại được từ image và lịch sử của nó.

```scenario
{"situation": "Nhóm bạn đưa Taskboard lên server production đầu tiên. JWT_SECRET nên lấy từ đâu?","choices": [{"label": "File .env trên server, chỉ user triển khai đọc được","outcome": "Compose thế giá trị vào; không có bí mật trong Git hay image.","tradeoff": "Bạn phải tự sao lưu và xoay vòng, và quản trị viên Docker vẫn đọc được.","verdict": "best"},{"label": "Một dòng ENV trong Dockerfile","outcome": "Server khởi động mà không cần cài đặt gì thêm.","tradeoff": "Ai kéo được image đều đọc được bí mật, và mọi môi trường dùng chung nó.","verdict": "bad"},{"label": "Gõ export trong shell trước mỗi lần triển khai","outcome": "Bạn không lưu gì xuống đĩa.","tradeoff": "Dễ quên hoặc gõ nhầm; giá trị mới làm mọi người bị đăng xuất.","verdict": "ok"}]}
```

Trình quản lý bí mật của nền tảng cloud là bước tiếp theo khi nhiều người hoặc nhiều máy cùng triển khai.

## 9. Reverse proxy và HTTPS

Server chỉ nói HTTP thường. Mật khẩu và token không được đi qua internet như vậy, nên một **reverse proxy** đứng phía trước, kết thúc TLS rồi chuyển tiếp request. **Caddy** tự xin và gia hạn chứng chỉ. Một `Caddyfile` cạnh file compose là đủ:

```text
tasks.example.com {
    reverse_proxy app:3000
}
```

Thêm nó thành dịch vụ thứ hai và bỏ phần `ports` của `app`:

```yaml
  caddy:
    image: caddy:2
    ports:
      - "80:80"
      - "443:443"
    volumes:
      - ./Caddyfile:/etc/caddy/Caddyfile:ro
      - caddy_data:/data
    restart: unless-stopped
```

Nhớ khai báo thêm `caddy_data:` dưới `volumes` để chứng chỉ còn sau khi khởi động lại.

```flow
{"title": "Một request trên production","actors": ["Trình duyệt","Caddy","App","Volume"],"steps": [{"from": 0,"to": 1,"label": "HTTPS :443","note": "Trình duyệt kiểm tra chứng chỉ và mã hoá kết nối."},{"from": 1,"to": 1,"label": "kết thúc TLS","note": "Caddy giải mã và chọn site theo tên máy chủ."},{"from": 1,"to": 2,"label": "HTTP app:3000","note": "Compose cho mỗi dịch vụ một tên DNS trong mạng riêng."},{"from": 2,"to": 3,"label": "đọc /data","note": "Handler truy vấn file SQLite."},{"from": 2,"to": 1,"label": "response"},{"from": 1,"to": 0,"label": "response HTTPS"}]}
```

Bản ghi DNS của tên miền phải trỏ tới server, và cổng 80, 443 phải mở. Đừng publish cổng 3000: cổng Docker publish có thể đi vòng qua công cụ tường lửa trên máy như `ufw`, nên bỏ ánh xạ đó là cách chắc chắn để giữ nó riêng tư.

## 10. Ý chính

- Giao bản build release, và build cho Linux bên trong container.
- Dockerfile nhiều stage giữ bộ công cụ ở ngoài image cuối.
- Chạy bằng user không đặc quyền và nghe trên `0.0.0.0` trong container.
- `.dockerignore` bảo vệ cả tốc độ lẫn bí mật.
- Dữ liệu nằm trong volume; `down` giữ lại còn `down -v` xoá mất.
- Cấu hình qua môi trường và giữ bí mật khỏi image và Git.
- Đặt reverse proxy có HTTPS phía trước và chỉ publish cổng của nó.
