# Packaging and Releasing the Desktop App

A program that runs on your laptop is not yet something you can give to people. This last topic turns Taskboard into installers, deals with the warnings operating systems show, automates releases and ends with a checklist for the whole course.

## 1. From code to installer

`cargo tauri build` does three things in order:

1. runs `beforeBuildCommand`, so Trunk produces `web/dist`;
2. compiles the Rust core in release mode, with the web files embedded;
3. **bundles** the program into the installer formats of the current OS.

The sample's root `Cargo.toml` makes the binary smaller at the cost of build time:

```toml
[profile.release]
lto = true
codegen-units = 1
strip = true
```

The bundle settings are in `tauri.conf.json`:

```text
"bundle": {
  "active": true,
  "targets": "all",
  "icon": ["icons/32x32.png", "icons/128x128.png", "icons/icon.icns", "icons/icon.ico"]
}
```

To build only some formats while testing, pass for example `cargo tauri build --bundles deb`.

## 2. Installers for each OS

| OS | Formats | Notes |
|---|---|---|
| macOS | `.app`, `.dmg` | the dmg is the download; the user drags the app to Applications |
| Windows | `-setup.exe` (NSIS), `.msi` | NSIS suits most users; MSI is common in company deployments |
| Linux | `.deb`, `.rpm`, `.AppImage` | deb for Debian/Ubuntu, rpm for Fedora, AppImage runs without installing |

**Build each OS on that OS.** Plan on three build machines, or three CI runners, instead of cross-compiling.

Two Windows details: building an MSI needs the optional Windows feature VBSCRIPT, and if a user's machine lacks WebView2, the installer by default downloads it, so that machine needs a network connection.

For Macs, both processor families matter. A **universal** binary contains Apple Silicon and Intel code:

```bash
rustup target add aarch64-apple-darwin x86_64-apple-darwin
cargo tauri build --target universal-apple-darwin
```

With `--target`, the output moves to `target/universal-apple-darwin/release/bundle/`.

## 3. Identity: name, version and icons

Three fields in the config follow your app everywhere: `productName` (what users read), `version` and `identifier` (how the OS tells apps apart).

The installer's version comes from `tauri.conf.json`, **not** from your git tag. Tag `v0.2.0` while the config still says `0.1.0` and you publish files labelled 0.1.0. Bump the number, commit, then tag.

Icons come from `cargo tauri icon logo.png`. Commit `src-tauri/icons/`; a CI machine has only what is in the repository.

> **Common mistake:** releasing with `dev.example.taskboard` as the identifier and changing it in the next version. The OS then sees a different app.

## 4. macOS: signing and notarization

A signature says who built the file and that nobody has changed it since. **Notarization** is an extra step where Apple scans your signed app and records that it passed. Without both, a downloaded app is blocked by Gatekeeper with a warning that frightens users.

You need the paid Apple Developer Program and a **Developer ID Application** certificate. A free account cannot notarize. The Tauri CLI signs and notarizes when it finds these environment variables:

| Variable | Content |
|---|---|
| `APPLE_CERTIFICATE` | the exported `.p12` file, base64 encoded |
| `APPLE_CERTIFICATE_PASSWORD` | its password |
| `APPLE_SIGNING_IDENTITY` | the certificate's name |
| `APPLE_ID`, `APPLE_PASSWORD`, `APPLE_TEAM_ID` | for notarization; the password is an app-specific one |

An App Store Connect API key can replace the last row. In CI, store all of them as **secrets** and pass them in the `env` of the build step. Add those lines only once the secrets exist: a missing secret expands to an empty string, which can break the build.

Without an account you can sign "ad hoc" with `"signingIdentity": "-"` under `bundle.macOS`. Users still have to allow the app by hand in Privacy & Security, so it suits testing only.

## 5. Windows: signing and SmartScreen

Unsigned Windows installers run, but **SmartScreen** shows "Windows protected your PC" first. A code signing certificate puts your name on the file.

Newer certificates keep the private key in hardware or a cloud service, so you usually cannot just copy a `.pfx` file into CI. Configure a `signCommand` under `bundle.windows` that calls your provider's tool (Azure's signing services are one option).

Signing does not remove the SmartScreen warning at once. Reputation builds as people download files signed with the same certificate, and an expensive EV certificate no longer skips this.

```scenario
{"situation":"Taskboard is a free hobby app with a few dozen users, mostly friends. You have no certificates, and someone asks you to ship a macOS and Windows version this week.","choices":[{"label":"Ship unsigned and document the warnings","outcome":"Users get the app today and follow your steps to allow it.","tradeoff":"You train people to click past security warnings, and some will give up.","verdict":"best"},{"label":"Buy both kinds of certificate before any release","outcome":"A cleaner install on macOS; Windows may still warn at first.","tradeoff":"Yearly cost and identity checks that take days, for a few dozen users.","verdict":"ok"},{"label":"Tell users to turn Gatekeeper and SmartScreen off","outcome":"Your app opens without any dialog.","tradeoff":"Their machines lose protection against every other download too.","verdict":"bad"}]}
```

For a commercial product the answer flips: budget for both certificates from the start.

## 6. Linux specifics

Linux installers need no paid certificate, but they are sensitive to the age of the system. A program built on a new distribution may fail on an older one with an error such as `GLIBC_2.39 not found`.

So build on the **oldest** system you support that still has WebKitGTK 4.1. That is why the release workflow uses `ubuntu-22.04` and not `ubuntu-latest`.

- A `.deb` or `.rpm` is small and declares WebKitGTK as a dependency; the package manager installs it.
- An **AppImage** carries its libraries with it, so it is far larger (tens of megabytes) but runs after `chmod +x`.

```bash
chmod +x Taskboard_*.AppImage
./Taskboard_*.AppImage
```

## 7. The release workflow

A **matrix** runs the same job on several machines. This is the sample's `.github/workflows/release.yml`, without its name line and comment:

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

Points worth reading twice:

- `contents: write` lets the job create the release.
- `fail-fast: false` keeps the other two builds going when one fails.
- The CSP step replaces the local API address with your real origin. It stops the build if `API_BASE` is unset, which is better than shipping an app that cannot log in.
- `tauri-action` runs the Tauri build and uploads the installers to the release.

`v0` is the major version of the action the sample pins. A newer `v1` exists; read its release notes before switching, because some input names differ.

```bughunt
{"question":"This job should publish installers for three systems to a GitHub release. Which two lines prevent that?","code":"jobs:\n  build:\n    permissions:\n      contents: read\n    strategy:\n      matrix:\n        os: [macos-latest, windows-latest, ubuntu-22.04]\n    runs-on: ubuntu-22.04\n    steps:\n      - uses: actions/checkout@v4\n      - uses: tauri-apps/tauri-action@v0","bugs":[4,8],"explanation":"With `contents: read` the token cannot create a release. A fixed `runs-on` sends all three jobs to Linux, so no macOS or Windows installer is ever built.","fix":"contents: write\nruns-on: ${{ matrix.os }}"}
```

## 8. Making a release

Before the first one: copy the workflow to the root of your repository, commit the icons, set a real `identifier`, and create the `API_BASE` variable in the repository's Actions settings.

Then every release is the same:

```bash
# after raising "version" in tauri.conf.json and committing
git tag v0.2.0
git push origin main v0.2.0
```

```flow
{"title":"From a tag to a download","actors":["You","GitHub Actions","Release","User"],"steps":[{"from":0,"to":1,"label":"push tag v0.2.0","note":"The v* filter starts the workflow."},{"from":1,"to":1,"label":"three builds","note":"macOS, Windows and Linux runners work in parallel."},{"from":1,"to":2,"label":"upload installers","note":"All jobs add files to the same draft release."},{"from":0,"to":2,"label":"test and publish","note":"Install each file, then publish the draft."},{"from":3,"to":2,"label":"download","note":"Only a published release is visible to everyone."}]}
```

The release stays a **draft** on purpose. CI proves the code compiled, not that the app works. Install at least one build per OS and log in before publishing.

## 9. Updates

Without an updater, users stay on the version they first downloaded. Tauri has an official plugin for this. In outline:

1. Add `tauri-plugin-updater = "2"` to the desktop crate and register the plugin.
2. Run `cargo tauri signer generate` to create an update key pair.
3. Put the public key and the update URL in the config, and turn on `bundle.createUpdaterArtifacts`.
4. Give CI the private key in `TAURI_SIGNING_PRIVATE_KEY`.

```text
"bundle": { "createUpdaterArtifacts": true },
"plugins": {
  "updater": {
    "pubkey": "PASTE THE PUBLIC KEY TEXT",
    "endpoints": ["https://github.com/you/taskboard/releases/latest/download/latest.json"]
  }
}
```

The app refuses any update that is not signed with your key, and this check cannot be turned off. This key is separate from Apple and Windows certificates. Keep a backup: if you lose it, installed apps can no longer accept your updates.

If the page itself calls the updater, the window's capability needs `updater:default`. Calls made from Rust need no permission.

> **Common mistake:** adding the updater in version 3. Versions 1 and 2 have no way to learn about it.

## 10. Capstone checklist

Build your own version of Taskboard and tick these off.

| Area | Done means |
|---|---|
| Language | `cargo clippy -- -D warnings` and `cargo test` pass |
| API | every task query checks the owner; input is validated |
| Security | secrets come from the environment; passwords are hashed with argon2 |
| Web | loading and error states exist; the release build is served |
| Server | Docker image runs, HTTPS in front, health check, backups restored once |
| CI | every push is checked; a rollback is written down and tried |
| Desktop | minimal commands and capabilities; CSP tested in a release build |
| Release | three OS installers from a tag, each installed and tried |

Good extensions: due dates (a migration, a shared type and a UI field), sharing lists between users (real authorisation rules), or offline mode in the desktop app with a local SQLite file.

## 11. Summary

- `cargo tauri build` produces the current OS's installers; use one machine per OS.
- Set a permanent identifier, bump `version` before tagging and commit the icons.
- macOS needs signing and notarization; Windows signing earns SmartScreen trust over time.
- Build Linux on an old base system for wider compatibility.
- A matrix workflow with a draft release turns a tag into tested downloads.
- Add the signed updater early and guard its private key.
