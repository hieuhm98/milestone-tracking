# Deploying with Docker

## 1. From cargo run to something you can ship

On your laptop the app is three things: a `cargo run` process, a `trunk serve` process and a database file next to the source. A server needs something else. It needs one artefact that starts the same way every time, keeps its data across upgrades and is reachable over HTTPS.

Taskboard gets there in a few steps:

| Step | Result |
|---|---|
| Release build | An optimised server binary and a `dist/` folder |
| Multi-stage Dockerfile | A small image containing only those two |
| Compose file | Ports, environment, volume and restart policy in one place |
| Reverse proxy | A public HTTPS address |

Because the Axum server also serves the static files, production is **one process**. There is no separate web server for the front end and no CORS between them.

## 2. Release builds

Plain `cargo build` produces a debug binary: quick to compile, slow to run and full of debug information. For deployment you build in release mode:

```bash
cargo build --release -p server        # target/release/server
cd web && trunk build --release        # web/dist/
```

The workspace root tunes the release profile further:

```toml
[profile.release]
lto = true
codegen-units = 1
strip = true
```

`lto` (link-time optimisation) lets the compiler optimise across crate boundaries. `codegen-units = 1` gives it the whole crate at once instead of splitting the work. `strip` removes symbols from the output. Together they give a smaller, somewhat faster program and a noticeably longer build.

The binary is native code for one operating system and processor. A binary built on macOS will not run on a Linux server. Building inside a Linux container removes that problem.

## 3. The build stage

The sample's `Dockerfile` has two stages. The first contains the whole Rust toolchain:

```dockerfile
# Build stage: compiles the API and the web front end.
FROM rust:1-bookworm AS build
RUN rustup target add wasm32-unknown-unknown && cargo install trunk --locked
WORKDIR /app
COPY . .
RUN cargo build --release -p server && cd web && trunk build --release
```

It adds the Wasm target and Trunk, copies the source, then builds both halves. `-p server` avoids compiling the desktop crate, which would need system libraries that the image does not have. Cargo still reads every workspace member's `Cargo.toml`, so the whole workspace must be copied.

`rust:1-bookworm` means "the newest Rust 1.x on Debian 12". That is convenient for a course. For repeatable production builds, pin an exact version, commit `Cargo.lock` and add `--locked` to the Cargo command.

Installing Trunk compiles it from source, which takes a while on the first build. Docker caches that layer, so later builds skip it.

## 4. The run stage

Nothing from the toolchain is needed to run the program, so the second stage starts from a clean, small Debian:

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

`COPY --from=build` picks two results out of the first stage. Everything else is discarded, so the image is around a hundred megabytes or less, instead of the gigabytes of the build stage. Smaller images download faster and contain fewer things to attack.

Details that matter:

- The Debian release matches the build stage (`bookworm`), so the system C library is compatible.
- `USER app` runs the server without root rights.
- `HOST=0.0.0.0` makes the server listen on the container's network interface, not only on its own loopback.
- `CMD` uses the array form, so the server receives the stop signal directly and can shut down gracefully.
- SQLite is compiled into the binary by `sqlx`, so no database package is installed.

```bughunt
{"question": "This run stage builds, but the deployed app does not work. Which two lines are wrong?","code": "FROM debian:bookworm-slim\nRUN useradd --system --uid 10001 app\nWORKDIR /app\nCOPY --from=build /app/target/release/server ./server\nCOPY --from=build /app/web/dist ./public\nUSER app\nENV PORT=3000 STATIC_DIR=/app/public\nENV DATABASE_URL=sqlite:///data/taskboard.db\nENV HOST=127.0.0.1\nCMD [\"./server\"]","bugs": [2,9],"explanation": "Line 2 never creates /data owned by app, so the unprivileged process cannot create the database there. Line 9 binds to the container's own loopback, so published ports cannot reach the server.","fix": "RUN useradd --system --uid 10001 app \\\n  && mkdir /data && chown app /data\nENV HOST=0.0.0.0"}
```

## 5. Build context and layer caching

`docker build` first sends the folder, called the **build context**, to the builder. `.dockerignore` keeps useless and sensitive files out of it:

```text
target
web/dist
*.db
.env
.git
```

Without it, a local `target` folder of several gigabytes would be uploaded, and a `.env` file with secrets could end up in an image layer. These patterns match at the top of the context; use `**/.env` if such files can sit in subfolders.

Docker caches each instruction as a **layer** and reuses it while its inputs are unchanged. The sample copies all the source before compiling, so editing one line recompiles every dependency. It is simple and correct, but slow.

One improvement is a BuildKit **cache mount**, which keeps Cargo's downloads and `target` between builds on the same machine:

```dockerfile
RUN --mount=type=cache,target=/usr/local/cargo/registry \
    --mount=type=cache,target=/app/target \
    cargo build --release -p server \
    && cp target/release/server /app/server-bin \
    && cd web && trunk build --release
```

A cache mount is not part of the image, which is why the binary is copied out in the same instruction. The run stage would then copy `/app/server-bin`. Another common tool is `cargo-chef`, which builds the dependencies in their own cached layer.

## 6. Compose: one file to run it

`compose.yaml` records how to run the image, so nobody has to remember a long `docker run` command:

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

`ports` maps a host port to a container port. `restart: unless-stopped` brings the service back after a crash or a reboot. A generated secret that exists only in your shell changes next time, which signs everyone out, so on a real server store it in a `.env` file.

## 7. Volumes: where the data lives

A container's file system disappears with the container. An upgrade **replaces** the container, so anything written inside it is lost. The `data` volume is storage that Docker manages outside the container and mounts at `/data`, where the SQLite file lives.

```predict
{"question": "You register an account, run `docker compose down`, then `docker compose up -d --build`. What happens to the account?","code": "docker compose down\ndocker compose up -d --build","options": ["It is still there","It is gone with the container","It remains only until the next reboot","The build fails because data exists"],"answer": 0,"explanation": "down removes the containers and network but keeps named volumes. The new container mounts the same volume. Only down -v, or removing the volume by hand, deletes the data."}
```

When an empty named volume is first mounted, Docker fills it from the image folder, including its ownership. That is why the Dockerfile creates `/data` and gives it to `app`. A **bind mount** of a host folder does not do this: you must make that folder writable for user 10001 yourself.

> **Common mistake:** running `docker compose down -v` to "clean up" on the server. The `-v` flag deletes the volume and every account with it.

SQLite suits one server with one instance of the app. Running several copies on different machines needs a database server such as PostgreSQL.

## 8. Configuration and secrets

The same image should run in every environment. Differences come from environment variables:

| Variable | Purpose | Default in the image |
|---|---|---|
| `JWT_SECRET` | Signs login tokens | none, the server refuses to start |
| `DATABASE_URL` | SQLite location | `sqlite:///data/taskboard.db` |
| `HOST`, `PORT` | Listening address | `0.0.0.0`, `3000` |
| `STATIC_DIR` | Front-end files | `/app/public` |
| `RUST_LOG` | Log filter | set by the program |

Secrets are the exception that needs care. Do not put them in the Dockerfile: values set with `ENV` or `ARG` can be read back from the image and its history.

```scenario
{"situation": "Your team is putting Taskboard on its first production server. Where should JWT_SECRET come from?","choices": [{"label": "A .env file on the server, readable only by the deploy user","outcome": "Compose substitutes the value; nothing secret is in Git or the image.","tradeoff": "You must back it up and rotate it by hand, and Docker administrators can still read it.","verdict": "best"},{"label": "An ENV line in the Dockerfile","outcome": "The server starts with no extra setup.","tradeoff": "Anyone who can pull the image can read the secret, and every environment shares it.","verdict": "bad"},{"label": "Type export in the shell before each deploy","outcome": "Nothing is stored on disk by you.","tradeoff": "Easy to forget or mistype; a new value signs every user out.","verdict": "ok"}]}
```

A cloud platform's secret manager is the next step when several people or machines deploy.

## 9. Reverse proxy and HTTPS

The server speaks plain HTTP. Passwords and tokens must not cross the internet that way, so a **reverse proxy** sits in front, terminates TLS and forwards requests. **Caddy** obtains and renews certificates automatically. A `Caddyfile` next to the compose file is enough:

```text
tasks.example.com {
    reverse_proxy app:3000
}
```

Add it as a second service and remove the `ports` section from `app`:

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

Also declare `caddy_data:` under `volumes`, so certificates survive restarts.

```flow
{"title": "A request in production","actors": ["Browser","Caddy","App","Volume"],"steps": [{"from": 0,"to": 1,"label": "HTTPS :443","note": "The browser checks the certificate and encrypts the connection."},{"from": 1,"to": 1,"label": "terminate TLS","note": "Caddy decrypts and picks the site by host name."},{"from": 1,"to": 2,"label": "HTTP app:3000","note": "Compose gives each service a DNS name on a private network."},{"from": 2,"to": 3,"label": "read /data","note": "The handler queries the SQLite file."},{"from": 2,"to": 1,"label": "response"},{"from": 1,"to": 0,"label": "HTTPS response"}]}
```

The DNS record of the domain must point to the server, and ports 80 and 443 must be open. Keep port 3000 unpublished: ports that Docker publishes can bypass host firewall tools such as `ufw`, so removing the mapping is the reliable way to keep it private.

## 10. Key points

- Ship release builds, and build for Linux inside a container.
- A multi-stage Dockerfile keeps the toolchain out of the final image.
- Run as an unprivileged user and listen on `0.0.0.0` inside the container.
- `.dockerignore` protects both speed and secrets.
- Data lives in a volume; `down` keeps it and `down -v` deletes it.
- Configure through the environment and keep secrets out of the image and Git.
- Put a reverse proxy with HTTPS in front and publish only its ports.
