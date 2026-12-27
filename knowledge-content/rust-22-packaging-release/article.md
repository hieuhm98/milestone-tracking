# Đóng gói và phát hành ứng dụng desktop

Một chương trình chạy trên laptop của bạn chưa phải thứ đưa cho người khác được. Bài cuối này biến Taskboard thành bộ cài, xử lý các cảnh báo của hệ điều hành, tự động hoá việc phát hành và kết thúc bằng checklist cho cả khoá học.

## 1. Từ mã nguồn đến bộ cài

`cargo tauri build` làm ba việc theo thứ tự:

1. chạy `beforeBuildCommand`, để Trunk tạo `web/dist`;
2. biên dịch Rust core ở chế độ release, nhúng kèm file web;
3. **đóng gói** chương trình thành các định dạng bộ cài của hệ điều hành hiện tại.

`Cargo.toml` ở gốc của sample làm file thực thi nhỏ hơn, đổi lại build lâu hơn:

```toml
[profile.release]
lto = true
codegen-units = 1
strip = true
```

Thiết lập đóng gói nằm trong `tauri.conf.json`:

```text
"bundle": {
  "active": true,
  "targets": "all",
  "icon": ["icons/32x32.png", "icons/128x128.png", "icons/icon.icns", "icons/icon.ico"]
}
```

Khi thử nghiệm, muốn chỉ build một số định dạng thì dùng ví dụ `cargo tauri build --bundles deb`.

## 2. Bộ cài cho từng hệ điều hành

| Hệ điều hành | Định dạng | Ghi chú |
|---|---|---|
| macOS | `.app`, `.dmg` | dmg là file tải về; người dùng kéo app vào Applications |
| Windows | `-setup.exe` (NSIS), `.msi` | NSIS hợp đa số người dùng; MSI hay dùng khi triển khai trong công ty |
| Linux | `.deb`, `.rpm`, `.AppImage` | deb cho Debian/Ubuntu, rpm cho Fedora, AppImage chạy không cần cài |

**Build cho hệ điều hành nào thì build trên hệ đó.** Hãy tính đến ba máy build, hoặc ba runner CI, thay vì cross-compile.

Hai chi tiết Windows: build MSI cần bật tính năng tuỳ chọn VBSCRIPT của Windows, và nếu máy người dùng thiếu WebView2 thì bộ cài mặc định sẽ tải về, nên máy đó cần mạng.

Với Mac, cả hai dòng vi xử lý đều quan trọng. Một binary **universal** chứa mã cho Apple Silicon và Intel:

```bash
rustup target add aarch64-apple-darwin x86_64-apple-darwin
cargo tauri build --target universal-apple-darwin
```

Khi có `--target`, kết quả chuyển sang `target/universal-apple-darwin/release/bundle/`.

## 3. Danh tính: tên, phiên bản và icon

Ba trường trong cấu hình đi theo ứng dụng khắp nơi: `productName` (tên người dùng đọc), `version` và `identifier` (cách hệ điều hành phân biệt các app).

Phiên bản của bộ cài lấy từ `tauri.conf.json`, **không** phải từ git tag. Gắn tag `v0.2.0` khi cấu hình vẫn ghi `0.1.0` thì bạn phát hành file mang số 0.1.0. Tăng số, commit, rồi mới tag.

Icon được tạo bằng `cargo tauri icon logo.png`. Hãy commit `src-tauri/icons/`; máy CI chỉ có những gì nằm trong repository.

> **Lỗi hay gặp:** phát hành với identifier `dev.example.taskboard` rồi đổi ở phiên bản sau. Hệ điều hành sẽ coi đó là app khác.

## 4. macOS: ký mã và notarization

Chữ ký cho biết ai build file và rằng từ đó chưa ai sửa nó. **Notarization** là bước thêm: Apple quét app đã ký và ghi nhận nó đạt. Thiếu cả hai, app tải về bị Gatekeeper chặn kèm cảnh báo làm người dùng sợ.

Bạn cần Apple Developer Program (trả phí) và chứng chỉ **Developer ID Application**. Tài khoản miễn phí không notarize được. Tauri CLI ký và notarize khi thấy các biến môi trường sau:

| Biến | Nội dung |
|---|---|
| `APPLE_CERTIFICATE` | file `.p12` đã export, mã hoá base64 |
| `APPLE_CERTIFICATE_PASSWORD` | mật khẩu của nó |
| `APPLE_SIGNING_IDENTITY` | tên chứng chỉ |
| `APPLE_ID`, `APPLE_PASSWORD`, `APPLE_TEAM_ID` | cho notarization; mật khẩu là loại app-specific |

Có thể thay dòng cuối bằng API key của App Store Connect. Trong CI, lưu tất cả dưới dạng **secret** và truyền vào `env` của bước build. Chỉ thêm các dòng đó khi secret đã tồn tại: secret thiếu sẽ thành chuỗi rỗng, có thể làm hỏng build.

Không có tài khoản thì có thể ký "ad hoc" bằng `"signingIdentity": "-"` trong `bundle.macOS`. Người dùng vẫn phải tự cho phép app trong Privacy & Security, nên chỉ hợp để thử.

## 5. Windows: ký mã và SmartScreen

Bộ cài Windows chưa ký vẫn chạy, nhưng **SmartScreen** hiện "Windows protected your PC" trước. Chứng chỉ ký mã đưa tên bạn lên file.

Chứng chỉ đời mới giữ khoá riêng trong phần cứng hoặc dịch vụ đám mây, nên thường không chỉ đơn giản chép file `.pfx` vào CI được. Hãy cấu hình `signCommand` trong `bundle.windows` để gọi công cụ của nhà cung cấp (dịch vụ ký của Azure là một lựa chọn).

Ký mã không làm cảnh báo SmartScreen biến mất ngay. Uy tín tích luỹ dần khi nhiều người tải file ký bằng cùng chứng chỉ, và chứng chỉ EV đắt tiền không còn được bỏ qua bước này.

```scenario
{"situation":"Taskboard là app miễn phí làm cho vui, vài chục người dùng, chủ yếu là bạn bè. Bạn không có chứng chỉ nào, và có người nhờ phát hành bản macOS và Windows ngay trong tuần.","choices":[{"label":"Phát hành không ký và ghi rõ các cảnh báo","outcome":"Người dùng có app ngay hôm nay và làm theo hướng dẫn để cho phép nó.","tradeoff":"Bạn đang tập cho người ta bấm qua cảnh báo bảo mật, và vài người sẽ bỏ cuộc.","verdict":"best"},{"label":"Mua đủ hai loại chứng chỉ rồi mới phát hành","outcome":"Cài trên macOS gọn gàng hơn; Windows lúc đầu vẫn có thể cảnh báo.","tradeoff":"Tốn phí hằng năm và thủ tục xác minh mất nhiều ngày, cho vài chục người dùng.","verdict":"ok"},{"label":"Bảo người dùng tắt Gatekeeper và SmartScreen","outcome":"App mở ra không hiện hộp thoại nào.","tradeoff":"Máy họ mất luôn lớp bảo vệ trước mọi file tải về khác.","verdict":"bad"}]}
```

Với sản phẩm thương mại thì câu trả lời đảo ngược: tính ngân sách cho cả hai chứng chỉ ngay từ đầu.

## 6. Đặc thù của Linux

Bộ cài Linux không cần chứng chỉ trả phí, nhưng nhạy cảm với tuổi của hệ điều hành. Chương trình build trên bản phân phối mới có thể lỗi trên bản cũ hơn với thông báo như `GLIBC_2.39 not found`.

Vì vậy hãy build trên hệ **cũ nhất** bạn hỗ trợ mà vẫn có WebKitGTK 4.1. Đó là lý do workflow release dùng `ubuntu-22.04` chứ không phải `ubuntu-latest`.

- `.deb` hay `.rpm` nhỏ và khai báo WebKitGTK là phụ thuộc; trình quản lý gói sẽ cài nó.
- **AppImage** mang theo thư viện, nên lớn hơn nhiều (hàng chục megabyte) nhưng chạy được ngay sau `chmod +x`.

```bash
chmod +x Taskboard_*.AppImage
./Taskboard_*.AppImage
```

## 7. Workflow phát hành

**Matrix** chạy cùng một job trên nhiều máy. Đây là `.github/workflows/release.yml` của sample, bỏ dòng name và comment:

```text
on:
  push:
    tags: ["v*"]

jobs:
  build:
    permissions:
      contents: write
    strategy:
      fail-fast: false
      matrix:
        include:
          - os: macos-latest
            args: --target universal-apple-darwin
          - os: windows-latest
            args: ""
          - os: ubuntu-22.04
            args: ""
    runs-on: ${{ matrix.os }}
    steps:
      - uses: actions/checkout@v4
      - uses: dtolnay/rust-toolchain@stable
        with:
          targets: wasm32-unknown-unknown${{ matrix.os == 'macos-latest' && ',aarch64-apple-darwin,x86_64-apple-darwin' || '' }}
      - if: runner.os == 'Linux'
        run: |
          sudo apt-get update
          sudo apt-get install -y libwebkit2gtk-4.1-dev libappindicator3-dev librsvg2-dev patchelf
      - uses: Swatinem/rust-cache@v2
      - run: cargo install trunk --locked
      - name: Point the CSP at the production API
        shell: bash
        env:
          API_BASE: ${{ vars.API_BASE }}
        run: |
          node -e '
            const fs = require("fs");
            const file = "desktop/src-tauri/tauri.conf.json";
            const api = process.env.API_BASE;

            if (!api || api.endsWith("/")) {
              throw new Error("set the API_BASE repository variable, without a trailing slash");
            }

            const config = fs.readFileSync(file, "utf8");

            fs.writeFileSync(file, config.replace("http://127.0.0.1:3000", new URL(api).origin));
          '
      - uses: tauri-apps/tauri-action@v0
        env:
          GITHUB_TOKEN: ${{ secrets.GITHUB_TOKEN }}
          API_BASE: ${{ vars.API_BASE }}
        with:
          projectPath: desktop
          tagName: ${{ github.ref_name }}
          releaseName: Taskboard ${{ github.ref_name }}
          releaseDraft: true
          args: ${{ matrix.args }}
```

Những điểm đáng đọc hai lần:

- `contents: write` cho phép job tạo release.
- `fail-fast: false` giữ hai build còn lại chạy tiếp khi một cái lỗi.
- Bước CSP thay địa chỉ API cục bộ bằng origin thật của bạn. Nó dừng build nếu chưa đặt `API_BASE`, tốt hơn là phát hành một app không đăng nhập được.
- `tauri-action` chạy lệnh build của Tauri và tải bộ cài lên release.

`v0` là phiên bản major của action mà sample ghim. Đã có `v1` mới hơn; hãy đọc release notes trước khi chuyển, vì vài tên input đã khác.

```bughunt
{"question":"Job này phải đăng bộ cài cho ba hệ điều hành lên GitHub release. Hai dòng nào ngăn điều đó?","code":"jobs:\n  build:\n    permissions:\n      contents: read\n    strategy:\n      matrix:\n        os: [macos-latest, windows-latest, ubuntu-22.04]\n    runs-on: ubuntu-22.04\n    steps:\n      - uses: actions/checkout@v4\n      - uses: tauri-apps/tauri-action@v0","bugs":[4,8],"explanation":"Với `contents: read`, token không tạo được release. `runs-on` cố định đưa cả ba job lên Linux, nên không bao giờ có bộ cài macOS hay Windows.","fix":"contents: write\nruns-on: ${{ matrix.os }}"}
```

## 8. Thực hiện một lần phát hành

Trước lần đầu: chép workflow lên gốc repository của bạn, commit icon, đặt `identifier` thật, và tạo biến `API_BASE` trong phần cài đặt Actions của repository.

Sau đó lần phát hành nào cũng giống nhau:

```bash
# after raising "version" in tauri.conf.json and committing
git tag v0.2.0
git push origin main v0.2.0
```

```flow
{"title":"Từ một tag đến file tải về","actors":["Bạn","GitHub Actions","Release","Người dùng"],"steps":[{"from":0,"to":1,"label":"push tag v0.2.0","note":"Bộ lọc v* khởi động workflow."},{"from":1,"to":1,"label":"ba bản build","note":"Runner macOS, Windows và Linux chạy song song."},{"from":1,"to":2,"label":"tải bộ cài lên","note":"Mọi job thêm file vào cùng một release nháp."},{"from":0,"to":2,"label":"thử rồi publish","note":"Cài từng file, sau đó publish bản nháp."},{"from":3,"to":2,"label":"tải về","note":"Chỉ release đã publish mới hiện với mọi người."}]}
```

Release được cố ý để ở dạng **nháp**. CI chứng minh mã biên dịch được, không chứng minh app chạy đúng. Hãy cài ít nhất một bản cho mỗi hệ điều hành và đăng nhập thử trước khi publish.

## 9. Cập nhật

Không có updater, người dùng mãi ở phiên bản họ tải lần đầu. Tauri có plugin chính thức cho việc này. Tóm tắt:

1. Thêm `tauri-plugin-updater = "2"` vào crate desktop và đăng ký plugin.
2. Chạy `cargo tauri signer generate` để tạo cặp khoá cập nhật.
3. Đưa khoá công khai và URL cập nhật vào cấu hình, và bật `bundle.createUpdaterArtifacts`.
4. Cấp cho CI khoá riêng qua `TAURI_SIGNING_PRIVATE_KEY`.

```text
"bundle": { "createUpdaterArtifacts": true },
"plugins": {
  "updater": {
    "pubkey": "PASTE THE PUBLIC KEY TEXT",
    "endpoints": ["https://github.com/you/taskboard/releases/latest/download/latest.json"]
  }
}
```

App từ chối mọi bản cập nhật không được ký bằng khoá của bạn, và phép kiểm tra này không tắt được. Khoá này tách biệt với chứng chỉ của Apple và Windows. Hãy sao lưu: mất nó thì các app đã cài không còn nhận được cập nhật của bạn.

Nếu chính trang web gọi updater, capability của cửa sổ cần `updater:default`. Lời gọi từ Rust không cần permission.

> **Lỗi hay gặp:** đến phiên bản 3 mới thêm updater. Phiên bản 1 và 2 không có cách nào biết tới nó.

## 10. Checklist tốt nghiệp

Hãy tự xây phiên bản Taskboard của bạn và đánh dấu từng mục.

| Mảng | Coi là xong khi |
|---|---|
| Ngôn ngữ | `cargo clippy -- -D warnings` và `cargo test` đều qua |
| API | mọi truy vấn task kiểm tra chủ sở hữu; đầu vào được validate |
| Bảo mật | secret lấy từ môi trường; mật khẩu được băm bằng argon2 |
| Web | có trạng thái loading và lỗi; bản release được phục vụ |
| Server | image Docker chạy, có HTTPS phía trước, health check, đã khôi phục backup một lần |
| CI | mọi lần push đều được kiểm tra; cách rollback được ghi lại và đã thử |
| Desktop | command và capability tối thiểu; CSP đã test ở bản release |
| Phát hành | bộ cài ba hệ điều hành sinh từ một tag, mỗi cái đã cài và dùng thử |

Hướng mở rộng hay: hạn hoàn thành (một migration, một kiểu dùng chung và một trường giao diện), chia sẻ danh sách giữa người dùng (luật phân quyền thật), hoặc chế độ offline cho app desktop bằng file SQLite cục bộ.

## 11. Tóm tắt

- `cargo tauri build` tạo bộ cài cho hệ điều hành hiện tại; mỗi hệ một máy.
- Đặt identifier cố định, tăng `version` trước khi tag và commit icon.
- macOS cần ký và notarize; chữ ký Windows tích luỹ uy tín SmartScreen theo thời gian.
- Build Linux trên hệ nền cũ để tương thích rộng hơn.
- Workflow dạng matrix với release nháp biến một tag thành các file tải về đã được thử.
- Thêm updater có chữ ký từ sớm và giữ kỹ khoá riêng.
