# CI/CD and Running in Production

## 1. What the pipeline is for

In the previous topic you deployed by hand. That works until the day someone ships code that does not compile, forgets a step or cannot say which version is running. A pipeline turns the steps into a script that runs the same way for every change.

**Continuous integration** (CI) checks every push. **Continuous delivery** (CD) takes a checked commit, builds the artefact and puts it on a server.

```flow
{"title": "From push to production","actors": ["Developer","GitHub CI","Registry","Server"],"steps": [{"from": 0,"to": 1,"label": "git push","note": "A push to main starts the workflow."},{"from": 1,"to": 1,"label": "fmt, clippy, test","note": "Any failure stops the pipeline here."},{"from": 1,"to": 2,"label": "push image","note": "The image is tagged with the commit hash."},{"from": 1,"to": 3,"label": "ssh: deploy tag","note": "CI tells the server which version to run."},{"from": 3,"to": 2,"label": "pull image"},{"from": 3,"to": 3,"label": "up, health check","note": "If the check fails, the job fails and you roll back."}]}
```

The goal is not automation for its own sake. It is that a release becomes boring, repeatable and reversible.

## 2. The CI workflow

GitHub Actions reads workflow files from `.github/workflows/` at the **root of the repository**. The sample ships one as a template:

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

A **runner** is a fresh virtual machine, so each job starts with nothing: it checks out the code, installs the toolchain and runs the commands in order. The first command that exits with an error fails the job.

If your project lives in a subfolder of a larger repository, the file still goes at the root, and the job needs a `working-directory` setting.

## 3. The quality gates

Each command catches a different kind of problem:

| Command | Fails when | Fix locally with |
|---|---|---|
| `cargo fmt --all --check` | Code is not formatted | `cargo fmt --all` |
| `cargo clippy ... -D warnings` | Any lint or compiler warning | Read the suggestion |
| `cargo test` | A test fails or does not compile | `cargo test` |
| `cargo check -p web ...` | The front end does not type-check | The same command |

Run `cargo fmt --all` once before the first push, or the first gate fails on layout alone.

`-D warnings` turns warnings into errors, which stops them piling up. A new stable Rust can add lints, so a pipeline may fail although you changed nothing. Pinning the toolchain version trades that surprise for manual upgrades.

The last line matters because the workspace's `default-members` are only `shared` and `server`. Without it, a broken component would pass CI and be found during the image build. The desktop crate is not checked here: it needs system libraries, and its own release workflow builds it.

> **Common mistake:** making a failing gate optional "for now". A check that may fail soon stops being read.

## 4. Caching the build

Compiling all dependencies on a fresh runner takes minutes. `Swatinem/rust-cache` saves Cargo's downloads and the compiled dependencies and restores them in the next run. The cache key includes the toolchain and the lock file, so it is replaced when either changes.

A cache is only an optimisation. The build must still succeed without it, and a commit that changes `Cargo.lock` will be slower once. Commit `Cargo.lock` for an application, so CI, the image and your laptop use the same versions.

The image build is separate: it happens inside Docker and does not see the runner's `target` folder. It needs its own layer cache, which the next section configures.

## 5. Building and publishing the image

Build the image once, store it in a **container registry** and let the server pull it. GitHub has one at `ghcr.io`. Add a second job to the workflow:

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

`needs: test` means a red test never produces an image. The `if` keeps pull requests from publishing. The image name must be lowercase.

The tag is the commit hash. A tag like `latest` moves, so you cannot tell what is running or return to what ran before. The `gha` cache stores Docker layers between runs; it does not keep BuildKit cache mounts.

## 6. Deploying the image

On the server, the compose file names the published image instead of building it:

```yaml
services:
  app:
    image: ghcr.io/your-name/taskboard:${TAG:?set TAG}
```

The rest of the file stays as before. A short script on the server does the release:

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

A final CI job connects with SSH and runs `./deploy.sh` followed by the commit hash. Keep the private key and the server's host key in repository secrets, and use a dedicated deploy user. A private image also needs `docker login ghcr.io` on the server. Because the file requires `TAG`, set it before running other `docker compose` commands there by hand.

A virtual machine is not the only target.

```scenario
{"situation": "You have one small app with SQLite, a few hundred users and no operations team. Where do you run the image?","choices": [{"label": "One small VM with Compose, a volume and backups","outcome": "Cheap, predictable, and the SQLite file stays on a real disk.","tradeoff": "You patch the machine yourself, and one machine is a single point of failure.","verdict": "best"},{"label": "A managed container platform with a persistent disk","outcome": "No operating system to patch, and HTTPS is usually included.","tradeoff": "Costs more, has platform-specific settings, and the disk limits you to one instance.","verdict": "ok"},{"label": "A serverless container service with its default local disk","outcome": "Deploys in minutes and scales down to nothing.","tradeoff": "The local disk is temporary, so accounts vanish when the instance is replaced.","verdict": "bad"}]}
```

## 7. Health checks

A container that is running is not necessarily working. The sample exposes a public route:

```rust
.route("/api/health", get(|| async { "ok" }))
```

The deploy script calls it through the public address, which also tests DNS, the certificate and the proxy. `--fail` makes `curl` return an error for HTTP 4xx and 5xx, and the retries give the new container time to start.

This route proves only that the process answers. It does not touch the database. A deeper check could run `SELECT 1`, but be careful: if a platform restarts containers whenever the database is slow, a small problem becomes a restart loop.

Also watch the service after the deploy: `docker compose ps`, `docker compose logs app`, and an external uptime monitor that alerts you when the health URL stops answering. `docker compose up` replaces the container, so expect a few seconds of downtime.

## 8. Rollback and migrations

Because every release has its own tag, rolling back the code is the same script with an older hash: `./deploy.sh <previous-hash>`. The database does not roll back with it.

The server runs `sqlx` migrations at startup. That has a consequence for rollback.

```predict
{"question": "Version 2 added a new migration and ran it. You redeploy the version 1 image against the same database. What happens with the sample code?","options": ["Startup fails with a migration error","The new migration is undone first","It starts and ignores the difference","The database is recreated empty"],"answer": 0,"explanation": "The database records migration 2 as applied, but the old binary does not contain it. By default sqlx treats that as an error, connect returns it and the program exits."}
```

You can relax this with `set_ignore_missing(true)` on the migrator, so an older binary accepts newer migrations:

```rust
let mut migrator = sqlx::migrate!("./migrations");
migrator.set_ignore_missing(true);
migrator.run(&pool).await?;
```

That only helps if the old code still works with the new schema. So change schemas in two releases: first **expand** (add a column with a default, keep the old one), later **contract** (remove what nothing uses). And never edit a migration that has run; `sqlx` compares checksums and refuses to start.

## 9. Backups and restore

A volume survives upgrades, not mistakes or a dead disk. Copying a SQLite file while it is being written can give a broken copy, so use SQLite's own `.backup` command:

```bash
docker run --rm -v taskboard_data:/data -v "$PWD/backups:/backup" alpine sh -c \
  'apk add --no-cache sqlite &&
   sqlite3 /data/taskboard.db ".timeout 5000" ".backup /backup/taskboard-$(date +%F).db"'
```

The volume name is the compose project name, usually the folder name, followed by `_data`; check with `docker volume ls`. Schedule the command with `cron` and copy the result **off the server**.

To restore: stop the app, copy the backup over `/data/taskboard.db`, give it back to user 10001, then start the app. Practise this on a test machine.

```bughunt
{"question": "This nightly job reports success for months, yet it would not save you. Which two lines are the problem?","code": "#!/usr/bin/env bash\nset -euo pipefail\ncd /srv/taskboard\nmkdir -p backups\ndocker compose cp \\\n  app:/data/taskboard.db \\\n  backups/latest.db\necho \"backup ok\"","bugs": [6,7],"explanation": "Line 6 copies the live file, which may be caught in the middle of a write. Line 7 reuses one name on the same disk, so each run overwrites the only copy, possibly with damaged data.","fix": "Use sqlite3 .backup, put the date in the name and copy the file to another machine or object storage."}
```

## 10. Summary

- CI checks every change; CD builds once and deploys that exact artefact.
- Format, lint, test and type-check the web crate before building an image.
- Caching speeds up runs but must never be required.
- Tag images with the commit hash and keep secrets in the CI secret store.
- A deploy is finished only when a health check passes.
- Rolling back code does not roll back the database, so evolve schemas in two steps.
- Back up with `.backup`, keep copies elsewhere and practise restoring.
