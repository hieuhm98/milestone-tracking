# Xác thực và bảo mật: argon2, JWT và các kiểu tấn công thường gặp

## 1. Hai câu hỏi và một luồng

**Authentication** hỏi "bạn là ai?". **Authorization** hỏi "bạn có được làm việc này không?". Sample trả lời câu đầu bằng email, mật khẩu và một token có chữ ký, câu sau bằng `WHERE user_id = ?` trong mọi truy vấn task.

```flow
{"title":"Từ mật khẩu tới dữ liệu được bảo vệ","actors":["Client","API","Database"],"steps":[{"from":0,"to":1,"label":"POST /api/auth/login","note":"Email và mật khẩu chỉ đi một lần, qua HTTPS khi chạy thật."},{"from":1,"to":2,"label":"Tìm hash mật khẩu","note":"Database lưu hash, không bao giờ lưu mật khẩu."},{"from":1,"to":1,"label":"Kiểm tra bằng argon2","note":"Mật khẩu được hash lại với salt đã lưu rồi so sánh."},{"from":1,"to":0,"label":"Token có chữ ký","note":"Token nêu người dùng và hết hạn sau bảy ngày."},{"from":0,"to":1,"label":"GET /api/tasks + Bearer","note":"Server kiểm tra chữ ký; không gửi lại mật khẩu."},{"from":1,"to":2,"label":"Truy vấn theo user_id","note":"Id lấy từ token đã kiểm chứng."}]}
```

Hai crate tham gia:

```toml
argon2 = { version = "0.5", features = ["std"] }
jsonwebtoken = "9"
```

Khoá học ghim argon2 0.5 (đã có 0.6) và jsonwebtoken 9 (bản 10 trở lên đổi cách thiết lập).

---

## 2. Hash mật khẩu bằng argon2

Database bị lộ thì mật khẩu cũng không được lộ. Vì vậy bạn lưu **hash**: một dấu vân tay một chiều. Hash nhanh như SHA-256 là công cụ sai, vì kẻ có database có thể thử hàng tỷ mật khẩu mỗi giây.

**Argon2** cố ý chậm và tốn bộ nhớ, khiến việc đoán trở nên đắt đỏ. `Argon2::default()` dùng biến thể Argon2id với 19 MiB bộ nhớ và 2 vòng lặp.

**Salt** là dữ liệu ngẫu nhiên thêm vào từng mật khẩu. Hai người cùng đặt `hunter2` có hash khác nhau, và các bảng tính sẵn thành vô dụng. Kết quả là một chuỗi mang đủ mọi thứ để kiểm tra về sau:

```text
$argon2id$v=19$m=19456,t=2,p=1$<salt>$<hash>
```

Bạn không cần cột salt riêng.

---

## 3. Đăng ký

Trích `server/src/auth.rs`:

```rust
let email = body.email.trim().to_lowercase();

if !email.contains('@') || body.password.len() < 8 {
    return Err(ApiError::BadRequest("enter an email and a password of at least 8 characters".into()));
}

// Hashing is deliberately slow, so it runs off the async worker threads.
let password = body.password;
let hash = tokio::task::spawn_blocking(move || {
    let salt = SaltString::generate(&mut OsRng);

    Argon2::default()
        .hash_password(password.as_bytes(), &salt)
        .map(|h| h.to_string())
})
.await
.map_err(|e| ApiError::Internal(e.into()))?
.map_err(|e| ApiError::Internal(anyhow::anyhow!("hashing failed: {e}")))?;
```

`OsRng` lấy số ngẫu nhiên từ hệ điều hành, đúng thứ mà salt và mọi secret cần.

`spawn_blocking` rất quan trọng. Một worker thread async phục vụ luân phiên nhiều request; vài chục mili giây tính toán thuần trên nó làm tất cả đứng lại. Closure sẽ chạy trên một thread pool riêng. Hai lần `map_err` xử lý hai lớp: bản thân task có thể lỗi, và việc hash có thể lỗi.

Sau đó sample chèn dòng mới, biến email trùng thành 409 và trả token, nên đăng ký xong là đăng nhập luôn.

---

## 4. Đăng nhập

```rust
let (id, hash): (i64, String) = sqlx::query_as("SELECT id, password_hash FROM users WHERE email = ?")
    .bind(&email)
    .fetch_optional(&state.db)
    .await?
    .ok_or(ApiError::BadCredentials)?;

let password = body.password;
let ok = tokio::task::spawn_blocking(move || {
    PasswordHash::new(&hash)
        .map(|parsed| Argon2::default().verify_password(password.as_bytes(), &parsed).is_ok())
        .unwrap_or(false)
})
.await
.map_err(|e| ApiError::Internal(e.into()))?;
```

`PasswordHash::new` phân tích chuỗi đã lưu; `verify_password` hash lại mật khẩu vừa nhập với salt và tham số nằm trong đó. Không có gì được giải mã cả.

Email không tồn tại và sai mật khẩu cho **cùng một** lỗi. Hãy xem một phiên bản "thân thiện" hơn làm lộ điều gì:

```bughunt
{"question":"Đồng nghiệp sửa thông báo cho dễ hiểu hơn. Hai dòng nào giúp ích cho kẻ tấn công?","code":"let row = find_user(&state.db, &email).await?;\nlet Some((id, hash)) = row else {\n    return Err(bad(\"no account for this email\"));\n};\nif !verify(password, hash).await? {\n    return Err(bad(\"wrong password\"));\n}\nlet token = token_for(id, &state.jwt_secret)?;","bugs":[3,6],"explanation":"Hai thông báo khác nhau cho kẻ tấn công biết email nào có tài khoản. Họ gom địa chỉ thật rồi chỉ đoán mật khẩu cho những địa chỉ đó.","fix":"Trả cùng một lỗi BadCredentials ở cả hai chỗ."}
```

---

## 5. JSON Web Token

HTTP không có trí nhớ, nên sau khi đăng nhập client cần thứ gì đó để trình ra ở mỗi request. **JWT** gồm ba phần base64url, `header.payload.signature`. Payload của sample rất nhỏ:

```rust
#[derive(Serialize, Deserialize)]
struct Claims {
    sub: i64,
    exp: i64,
}
```

`sub` là id người dùng, `exp` là thời điểm hết hạn tính bằng giây từ 1970. Chữ ký là HMAC (HS256) tạo bằng `JWT_SECRET`. (Chuẩn JWT định nghĩa `sub` là chuỗi; dùng số ở đây vẫn chạy vì cùng một chương trình ghi và đọc nó.)

```predict
{"question":"Có người chép được token của người dùng nhưng không biết JWT_SECRET. Họ có đọc được user id và hạn trong đó không?","options":["Có, payload chỉ được mã hoá kiểu encode","Không, secret đã mã hoá payload","Chỉ sau khi token hết hạn","Chỉ từ chính máy chủ"],"answer":0,"explanation":"JWT có chữ ký không phải là JWT được mã hoá bí mật. Ai cũng base64url-decode được payload. Secret chỉ cần để tạo chữ ký hợp lệ, nên họ không sửa được nội dung."}
```

Vì vậy đừng bao giờ để thông tin bí mật trong token. Chữ ký cho bạn **tính toàn vẹn**: đổi một ký tự của `sub` là kiểm tra thất bại.

```rust
let claims = Claims {
    sub: user,
    exp: (chrono::Utc::now() + chrono::Duration::days(7)).timestamp(),
};

encode(&Header::default(), &claims, &EncodingKey::from_secret(secret.as_bytes()))
    .map_err(|e| ApiError::Internal(e.into()))
```

Server không lưu session, vừa đơn giản vừa là điểm yếu: token còn hiệu lực cho tới khi hết hạn. "Đăng xuất" chỉ xoá bản sao ở client. Đổi `JWT_SECRET` thì mọi token mất hiệu lực cùng lúc.

---

## 6. Extractor AuthUser

Thay vì kiểm tra token trong từng handler, sample biến nó thành một kiểu:

```rust
pub struct AuthUser(pub i64);

impl FromRequestParts<AppState> for AuthUser {
    type Rejection = ApiError;

    async fn from_request_parts(parts: &mut Parts, state: &AppState) -> Result<Self, Self::Rejection> {
        let token = parts
            .headers
            .get(header::AUTHORIZATION)
            .and_then(|v| v.to_str().ok())
            .and_then(|v| v.strip_prefix("Bearer "))
            .ok_or(ApiError::Unauthorized)?;
        let data = decode::<Claims>(
            token,
            &DecodingKey::from_secret(state.jwt_secret.as_bytes()),
            &Validation::default(),
        )
        .map_err(|_| ApiError::Unauthorized)?;

        Ok(Self(data.claims.sub))
    }
}
```

`Validation::default()` chỉ nhận HS256, kiểm tra chữ ký và từ chối token hết hạn (cho phép lệch 60 giây do đồng hồ). Handler viết `AuthUser(user): AuthUser` không thể chạy khi thiếu token hợp lệ, và `user` không giả mạo được.

Việc bảo vệ theo từng handler: quên tham số đó là route thành công khai. Một test gọi từng route cần bảo vệ mà không kèm token sẽ bắt được.

---

## 7. Client cất token ở đâu

Web app lưu nó vào `localStorage`:

```rust
// Kept simple for the course; see the security lesson for the trade-off.
let _ = LocalStorage::set(TOKEN_KEY, &auth.token);
```

Mọi JavaScript chạy trên trang của bạn đều đọc được `localStorage`. Nếu kẻ tấn công chèn được script (**XSS**), token có thể bị đánh cắp. Cookie `HttpOnly` thì script không đọc được, nhưng trình duyệt tự gắn nó vào request, nên bạn phải chống **CSRF**.

```scenario
{"situation":"Web app của bạn chuyển từ bài tập sang phục vụ khách hàng thật. Nên quản lý phiên đăng nhập thế nào?","choices":[{"label":"Cookie HttpOnly, Secure, SameSite","outcome":"Script không đọc được token, kể cả khi bị chèn vào.","tradeoff":"Server phải đặt và xoá cookie, và phải tính tới CSRF.","verdict":"best"},{"label":"Giữ localStorage, thêm CSP chặt","outcome":"Việc chèn script khó khai thác hơn nhiều.","tradeoff":"Chỉ một kẽ hở trong policy là token vẫn lộ.","verdict":"ok"},{"label":"Chỉ giữ token trong bộ nhớ","outcome":"Không có gì lưu lại để script đọc về sau.","tradeoff":"Mỗi lần tải lại trang là đăng xuất, trừ khi thêm refresh cookie.","verdict":"ok"},{"label":"Đặt token trên URL","outcome":"Sống qua lần tải lại mà không cần API lưu trữ.","tradeoff":"Lộ vào lịch sử, log server và link chia sẻ.","verdict":"bad"}]}
```

Cookie không ngăn được script bị chèn **hành động** thay người dùng khi trang đang mở. Vẫn phải chống XSS. Leptos mặc định escape văn bản; `inner_html` tắt việc đó.

---

## 8. Các kiểu tấn công thường gặp

| Tấn công | Chuyện xảy ra | Phòng vệ trong sample |
|---|---|---|
| SQL injection | Dữ liệu nhập biến thành SQL | Tham số bind |
| Đánh cắp database | Hash bị sao chép | argon2 có salt |
| Sửa token | Đổi `sub` | Kiểm tra chữ ký |
| Xem dữ liệu người khác | Đoán id | `user_id` trong mọi truy vấn |
| XSS | Script bị chèn chạy | Leptos escape |
| CSRF | Trang khác dùng cookie của bạn | Không dùng cookie |
| Đoán mật khẩu | Thử đăng nhập liên tục | **Chưa có** |

Secret cũng là một phần của phòng vệ. Server từ chối khởi động nếu thiếu `JWT_SECRET`, thay vì dùng giá trị mặc định.

> **Lỗi hay gặp:** commit secret lên Git, hoặc đặt một từ ngắn. Hãy sinh giá trị ngẫu nhiên đủ dài (`openssl rand -hex 32`) và truyền qua biến môi trường.

---

## 9. Còn thiếu gì để chạy production

Hãy nói thẳng những gì sample chưa làm:

- **HTTPS.** Không có nó, mật khẩu và token đi dưới dạng đọc được. Reverse proxy lo việc này.
- **Rate limiting** cho đăng nhập và đăng ký, chống đoán mật khẩu và chống làm ngập server bằng các lần hash tốn kém.
- **Thu hồi token**: access token ngắn hạn cộng refresh token, hoặc session phía server.
- **Luồng tài khoản**: xác minh email, đổi và đặt lại mật khẩu.
- **Dò tài khoản**: đăng ký trả 409 với email đã có, và đăng nhập nhanh hơn với email không tồn tại.
- **Giới hạn đầu vào**: mật khẩu không có độ dài tối đa, và `JWT_SECRET` rỗng vẫn được chấp nhận.
- **Security header và audit log.**

Với nhiều sản phẩm, dùng nhà cung cấp định danh sẵn có là lựa chọn tốt hơn tự xây tất cả.

---

## 10. Ý chính

- Lưu hash argon2 có salt, và hash bên trong `spawn_blocking`.
- Trả lời giống hệt nhau cho email không tồn tại và sai mật khẩu.
- JWT được ký chứ không được mã hoá bí mật, và tự nó không thu hồi được.
- Extractor riêng biến "cần người dùng" thành một phần chữ ký của handler.
- `localStorage` để script đọc được; cookie kéo theo CSRF. Chọn một cách có ý thức.
- Sample khoá học chưa phải production: thêm HTTPS, rate limit và thu hồi token.
