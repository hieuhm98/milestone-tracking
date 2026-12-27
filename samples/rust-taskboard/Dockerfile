# Build stage: compiles the API and the web front end.
FROM rust:1-bookworm AS build
RUN rustup target add wasm32-unknown-unknown && cargo install trunk --locked
WORKDIR /app
COPY . .
RUN cargo build --release -p server && cd web && trunk build --release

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
