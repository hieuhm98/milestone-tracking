# Taskboard — the reference app of the Rust course

One Cargo workspace: an Axum API with SQLite, a Leptos web front end, and a Tauri desktop shell that reuses
that front end on macOS, Windows and Linux.

**This code has not been compiled yet.** If a build fails, fix it here and in the course article that quotes it.

```bash
rustup target add wasm32-unknown-unknown
cargo install trunk tauri-cli --locked

cargo test                              # shared + server
JWT_SECRET=dev-secret cargo run -p server    # http://127.0.0.1:3000
cd web && trunk serve                   # http://127.0.0.1:8080, proxies /api to the server
cd desktop && cargo tauri dev           # desktop window (keep the server running)
```

On Windows PowerShell set the variable first: `$env:JWT_SECRET = "dev-secret"`.

`desktop/src-tauri/icons/` is not included: run `cargo tauri icon path/to/logo.png` once before `tauri dev` or `tauri build` (icons are read at compile time).

The workflows under `.github/workflows/` are templates: copy them to the root of your own repository.
