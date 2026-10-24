# Publish (Tauri Studio)

End-to-end path from a green tree to a GitHub Release. Primary train: **`studio-v*`**.

One-shot checklist + gates:

```bash
npm run ship:ready -- --print    # checklist only
npm run ship:ready               # sync + check:ci:e2e-subset
npm run ship:ready -- --full     # + sidecar smoke + local tauri:build
```

## Steps

### 1. Start clean

```bash
git checkout master
git pull
git status   # commit or stash before ship:tag
```

Merge open release PRs first (CI green).

### 2. Set the release version

1. Bump `version` in `package.json`.
2. Run `npm run sync:version` to align Tauri, dsp-core, sidecar, lockfiles and app fallbacks.
3. Update the README release notes and relevant setup guides. Regenerate the README PDF with `npm run build:readme-pdf` when the README changes.

Set the version before the final checks and installer build so the tested installer matches the release tag.

Windows packaging downloads `get-pip.py` from an immutable official PyPA source commit and verifies its SHA-256. Keep the source URL and expected checksum paired when refreshing that bootstrap; the moving `bootstrap.pypa.io/get-pip.py` URL can change after a pip release.

### 3. Automated gates

| Command | What it covers |
|---------|----------------|
| `npm run ship:ready` | Version sync + unit/lint/build/pytest/locks + Playwright subset |
| `npm run ship:ready -- --smoke` | Above + `test:smoke` (sidecar must be startable) |
| `npm run ship:ready -- --tauri` | Above + local `tauri:build` (slow; mirrors CI installer) |
| `npm run ship:ready -- --full` | e2e-subset + smoke + tauri:build |
| `npm run ship:preflight -- -E2eSubset` | Same gate family as pre-tag (PowerShell) |

CI already runs the same core gates on every push / PR (`check`, e2e*, `tauri-smoke`).

### 4. Build and smoke-test Studio

```bash
npm run tauri:dev
```

Or install the local build after `--tauri` / `npm run tauri:build`.

Local `npm run tauri:build` runs unsigned when `TAURI_SIGNING_PRIVATE_KEY` is
not set, so it produces an installable Windows NSIS package without updater
artifacts. Release CI supplies both signing secrets and produces the signed
updater artifacts. `src-tauri/tauri.windows.conf.json` overrides the base
configuration to use NSIS only, a machine-wide installation and Studio's
custom installer template. The local Windows installer is
`src-tauri/target/release/bundle/nsis/AI Music Creator Studio_<version>_x64-setup.exe`.

For an existing registered Windows installation, close Studio and update that
same installation with the newer installer. In PowerShell from the repo root:

```powershell
$releaseVersion = (Get-Content -LiteralPath package.json -Raw | ConvertFrom-Json).version
$setupPath = Join-Path $PWD "src-tauri/target/release/bundle/nsis/AI Music Creator Studio_${releaseVersion}_x64-setup.exe"
$updateProcess = Start-Process -FilePath $setupPath -ArgumentList '/S', '/UPDATE' -WindowStyle Hidden -Wait -PassThru
if ($updateProcess.ExitCode -ne 0) { throw "Studio update failed: $($updateProcess.ExitCode)" }
```

Windows can request administrator confirmation. `/UPDATE` restores the registered
installation path and preserves managed dependencies, models, profiles, exports
and plugin activation. Do not supply a different `/D` directory. A normal installer
rejects an existing installation; `/UPDATE` also rejects the same version,
downgrades, duplicate registrations and missing ownership records with exit code
**1638**. Check the installed executable's product version after updating. See
the [Windows installation policy](internal-plugin-installation-policy.md).

Minimum click-through:

- [ ] Sidecar comes up (analyze a track)
- [ ] Waveform / highlight
- [ ] Export or LUFS if you use DSP
- [ ] Vocal Embed plan/synthesize if you ship vocal features
- [ ] Internal Canvas render if the Canvas plugin is installed; verify Music Exchange download separately
- [ ] Plugins shows useful model-download and voice-setup guidance; see [managed tools](managed-tools.md) for Hugging Face access, RVC checkpoints and DiffSinger voices

### 5. Optional ML extras

Only if those features matter for this release:

```bash
npm run test:smoke
npm run sidecar:stems && npm run test:smoke:stems
npm run sidecar:generate && npm run test:smoke:generate
npm run test:smoke:vocal
```

### 6. Tag and publish

Commit the release changes on `master` or the release branch after the checks pass.

```bash
npm run ship:tag                 # studio-vX.Y.Z → tauri-studio-release.yml
```

`ship:tag` refuses a dirty working tree, runs `check:full --e2e-subset`, creates the Studio tag, and pushes both the current branch and tag to `origin`. Electron `v*` tagging is retired (`--electron` exits non-zero).

GitHub Actions builds Windows x64, macOS Apple Silicon, macOS Intel and Linux x64 installers into a draft Release. Publication waits for every build, native Rust tests, the isolated Windows installed-upgrade smoke, and verification of all updater artifacts against the configured public key. The final job publishes the verified `latest.json`, matching signatures and `SHA256SUMS.txt`, then marks the Release public and latest. Failed or partial builds remain drafts.

Follow the run and published assets on [GitHub Releases](https://github.com/Druttzen/ai-music-tool/releases). Pushing source changes alone does not publish an app update.

### 7. Post-publish verify

- [ ] Release is public and latest, with Windows NSIS `.exe`, both macOS `.dmg` packages and app archives, and Linux AppImage/DEB/RPM packages
- [ ] `latest.json`, matching `.sig` files and `SHA256SUMS.txt` are present
- [ ] Download the published Windows build, verify its checksum and update the registered installation; use a clean profile or isolated runner for fresh-install checks
- [ ] Verify the installed product version matches `package.json` and the tag
- [ ] Analyze a track once (managed sidecar)

## Updater delivery and optional models

Published signed Studio releases are available through **Check for updates** / **Update Studio app** and the automatic startup update. Local unsigned installers and draft Releases are unavailable through that feed. Apple application signing/notarization is separate from the Tauri updater signature and is not configured by this workflow.

Optional models and voices are provisioned separately inside Studio's managed data folder. FLUX downloads require Hugging Face account access and a connected read token; RVC and DiffSinger engine installation still requires compatible voice checkpoints. Follow [managed tools](managed-tools.md) before testing those features.

The Electron release and auto-update train is retired; migrate to Studio.

## Related

| Doc / script | Role |
|--------------|------|
| [desktop.md](desktop.md) | Studio desktop (Electron retired) |
| [ci-reliability.md](ci-reliability.md) | Local vs CI gates |
| `npm run ship:preflight` | Sync + check:full; optional `-E2e` / `-E2eSubset` / `-Tauri` / `-Dist` / `-TagOnly` |
| `npm run fail-safe:run` | Classify + auto-fix if gates fail |
