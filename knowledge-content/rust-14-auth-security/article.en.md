# Authentication and Security: argon2, JWT and Common Attacks

## 1. Two questions and one flow

**Authentication** asks "who are you?". **Authorization** asks "may you do this?". The sample answers the first with an email, a password and a signed token, and the second with `WHERE user_id = ?` in every task query.

```flow
{"title":"From password to protected data","actors":["Client","API","Database"],"steps":[{"from":0,"to":1,"label":"POST /api/auth/login","note":"Email and password travel once, over HTTPS in production."},{"from":1,"to":2,"label":"Find the password hash","note":"The database stores a hash, never the password."},{"from":1,"to":1,"label":"Verify with argon2","note":"The password is hashed again with the stored salt and compared."},{"from":1,"to":0,"label":"Signed token","note":"The token names the user and expires after seven days."},{"from":0,"to":1,"label":"GET /api/tasks + Bearer","note":"The server checks the signature; no password is sent again."},{"from":1,"to":2,"label":"Query with user_id","note":"The id comes from the verified token."}]}
```

The two crates involved:

```toml
argon2 = { version = "0.5", features = ["std"] }
jsonwebtoken = "9"
```

The course pins argon2 0.5 (0.6 is newer) and jsonwebtoken 9 (10 and later change the setup).

---

## 2. Hashing passwords with argon2

A leaked database must not reveal passwords. So you store a **hash**: a one-way fingerprint. A fast hash such as SHA-256 is the wrong tool, because an attacker with the database can try billions of guesses per second.

**Argon2** is deliberately slow and memory hungry, which makes guessing expensive. `Argon2::default()` uses the Argon2id variant with 19 MiB of memory and 2 iterations.

A **salt** is random data added to each password. Two users with the password `hunter2` get different hashes, and precomputed tables become useless. The result is one string that carries everything needed to verify it later:

```text
$argon2id$v=19$m=19456,t=2,p=1$<salt>$<hash>
```

You do not need a separate salt column.

---

## 3. Register

From `server/src/auth.rs`:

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

`OsRng` takes randomness from the operating system, which is what a salt and any secret need.

`spawn_blocking` matters. An async worker thread serves many requests in turn; tens of milliseconds of pure computation on it stalls all of them. The closure runs on a separate thread pool instead. The two `map_err` calls handle two layers: the task itself could fail, and the hashing could fail.

The sample then inserts the row, maps a duplicate email to 409 and returns a token, so registration also signs you in.

---

## 4. Login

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

`PasswordHash::new` parses the stored string; `verify_password` rehashes the attempt with the salt and parameters found there. You never decrypt anything.

Unknown email and wrong password give the **same** error. Spot what a friendlier version gives away:

```bughunt
{"question":"A colleague made the messages more helpful. Which two lines help an attacker?","code":"let row = find_user(&state.db, &email).await?;\nlet Some((id, hash)) = row else {\n    return Err(bad(\"no account for this email\"));\n};\nif !verify(password, hash).await? {\n    return Err(bad(\"wrong password\"));\n}\nlet token = token_for(id, &state.jwt_secret)?;","bugs":[3,6],"explanation":"The two different messages tell an attacker which emails have accounts. They can collect real addresses and then guess passwords only for those.","fix":"Return the same BadCredentials error in both places."}
```

---

## 5. JSON Web Tokens

HTTP has no memory, so after login the client needs something to show on each request. A **JWT** has three base64url parts, `header.payload.signature`. The sample's payload is small:

```rust
#[derive(Serialize, Deserialize)]
struct Claims {
    sub: i64,
    exp: i64,
}
```

`sub` is the user id and `exp` the expiry time in seconds since 1970. The signature is an HMAC (HS256) made with `JWT_SECRET`. (The JWT standard defines `sub` as a string; a number works here because the same program writes and reads it.)

```predict
{"question":"Someone copies a user's token but does not know JWT_SECRET. Can they read the user id and expiry in it?","options":["Yes, the payload is only encoded","No, the secret encrypts the payload","Only after the token has expired","Only from the server's own machine"],"answer":0,"explanation":"A signed JWT is not encrypted. Anyone can base64url-decode the payload. The secret is needed to create a valid signature, so they cannot change it."}
```

So never put secrets in a token. What the signature gives you is **integrity**: change one character of `sub` and verification fails.

```rust
let claims = Claims {
    sub: user,
    exp: (chrono::Utc::now() + chrono::Duration::days(7)).timestamp(),
};

encode(&Header::default(), &claims, &EncodingKey::from_secret(secret.as_bytes()))
    .map_err(|e| ApiError::Internal(e.into()))
```

The server stores no session, which is simple and also the weakness: a token stays valid until it expires. "Log out" only deletes the client's copy. Changing `JWT_SECRET` invalidates every token at once.

---

## 6. The AuthUser extractor

Instead of checking the token inside every handler, the sample makes it a type:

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

`Validation::default()` accepts only HS256, checks the signature and rejects expired tokens (with 60 seconds of leeway for clock differences). A handler that writes `AuthUser(user): AuthUser` cannot run without a valid token, and `user` cannot be forged.

The protection is per handler: forget the argument and the route is public. A test that calls each protected route without a token catches that.

---

## 7. Where the client keeps the token

The web app saves it in `localStorage`:

```rust
// Kept simple for the course; see the security lesson for the trade-off.
let _ = LocalStorage::set(TOKEN_KEY, &auth.token);
```

Any JavaScript running on your page can read `localStorage`. If an attacker manages to inject a script (**XSS**), the token can be stolen. An `HttpOnly` cookie cannot be read by scripts, but the browser attaches it automatically, so you must then defend against **CSRF**.

```scenario
{"situation":"Your web app is moving from a course project to real customers. How should the session be handled?","choices":[{"label":"HttpOnly, Secure, SameSite cookie","outcome":"Scripts cannot read the token, even if one is injected.","tradeoff":"The server must set and clear cookies, and CSRF must be considered.","verdict":"best"},{"label":"Keep localStorage, add a strict CSP","outcome":"Injection becomes much harder to exploit.","tradeoff":"One gap in the policy still exposes the token.","verdict":"ok"},{"label":"Token in memory only","outcome":"Nothing persists for a script to read later.","tradeoff":"Every page reload signs the user out unless a refresh cookie is added.","verdict":"ok"},{"label":"Put the token in the URL","outcome":"It survives reloads without any storage API.","tradeoff":"It leaks into history, server logs and shared links.","verdict":"bad"}]}
```

A cookie does not stop an injected script from **acting** as the user while the page is open. Preventing XSS stays necessary. Leptos escapes text by default; `inner_html` turns that off.

---

## 8. Common attacks

| Attack | What happens | Defence in the sample |
|---|---|---|
| SQL injection | Input becomes SQL | Bound parameters |
| Database theft | Hashes are copied | Salted argon2 |
| Token tampering | `sub` is changed | Signature check |
| Access to others' data | Ids are guessed | `user_id` in every query |
| XSS | Injected script runs | Leptos escaping |
| CSRF | Another site uses your cookie | No cookies are used |
| Password guessing | Many login attempts | **None yet** |

Secrets are part of the defence. The server refuses to start without `JWT_SECRET`, instead of using a default value.

> **Common mistake:** committing the secret to Git, or using a short word. Generate a long random value (`openssl rand -hex 32`) and pass it through the environment.

---

## 9. What is missing for production

Be honest about what the sample does not do:

- **HTTPS.** Without it passwords and tokens travel readable. A reverse proxy provides it.
- **Rate limiting** on login and register, against guessing and against flooding the server with expensive hashes.
- **Token revocation**: short access tokens plus refresh tokens, or server-side sessions.
- **Account flows**: email verification, password change and reset.
- **Enumeration**: register answers 409 for a known email, and login is faster for an unknown one.
- **Input limits**: no maximum password length, and an empty `JWT_SECRET` would be accepted.
- **Security headers and audit logs.**

For many products, a hosted identity provider is a better choice than building all of this.

---

## 10. Key points

- Store salted argon2 hashes, and hash inside `spawn_blocking`.
- Answer unknown email and wrong password identically.
- A JWT is signed, not encrypted, and cannot be revoked by itself.
- A custom extractor makes "needs a user" part of the handler's signature.
- `localStorage` is readable by scripts; cookies bring CSRF. Choose knowingly.
- A course sample is not production: add HTTPS, rate limits and revocation.
