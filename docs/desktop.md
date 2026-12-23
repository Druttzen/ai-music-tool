# Desktop builds

**Primary:** [Tauri](https://tauri.app/) (`npm run tauri:dev`, `npm run tauri:build`)

Tauri is the supported desktop path. It bundles:

- Static Next.js export (`out/`)
- Native **dsp-core** (Symphonia decode for MP3/M4A/AAC/ALAC/CAF/OGG/FLAC/WAV via `dsp-bridge`; EBU R128 LUFS including short-term/momentary maxima, true-peak limiting, 48 kHz studio export; loudness presets −14/−16/−23 + measure-only; stereo phase / correlation; export WAV16/24/32-float, FLAC, MP3, AAC/M4A). ALAC/CAF attach uses native preview WAV when Web Audio cannot decode.
- Preview monitor in Analyzers: A/B reference at matched LUFS (Symphonia measure in Studio), live spectrum, preview-only headphone EQ (not Atmos/DTS)
- Managed Python **AI sidecar** spawn on demand
- Internal **Canvas plugin** in a Studio WebView panel, with a Python renderer for Spotify loops — see [internal plugin policy](internal-plugin-installation-policy.md)
- Portable **Music Exchange** downloads for collaboration with other AI Creator projects (no app-specific native bridge)
- Signed **Studio auto-updates** from the latest `studio-v*` GitHub Release

## Electron (retired)

The **Electron** Windows installer train (`main.js`, `v*` tags, `release.yml`) is **retired** as of **`studio-v0.50.21`**, after Studio canvas/video paths were verified on a tagged Studio install.

| Train | Tag | Status |
|-------|-----|--------|
| **Tauri Studio (canonical)** | `studio-v*` | `npm run ship:tag` |
| **Electron** | `v*` | **Retired** — no new packages; `ship:tag -- --electron` exits non-zero |

Existing Electron installs stay on their last published `v*` build. Migrate to Studio installers from [Releases](https://github.com/Druttzen/ai-music-tool/releases). Electron shell sources and packaging scripts have been removed from the repo.

### Studio updates

Starting with **0.50.69**, Tauri Studio checks the latest GitHub Release automatically after startup. When a newer signed `studio-v*` build exists, Studio downloads it, verifies the signature against the configured public key, installs it and restarts. A bottom-center status pill shows progress. Windows uses a quiet installer but its machine-wide installation can still require Windows administrator confirmation. Signature/download failures leave the installed version intact. Concurrent app/component updates are rejected.

Automatic startup updates refresh only the Studio app. They do not upgrade optional plugin dependencies on every launch. In-place update restarts keep the workspace restoration data; they do not arm the normal close/reset flag.

The Project status card shows the installed version and the latest published version. **Check for updates** reads the signed release feed. **Update Studio app** checks and installs only the app, without Python or plugin upgrades. Errors remain visible until another action.

**Update all** checks Studio first. A newer app installs and restarts before dependency maintenance; a failed app check stops the operation without changing Python or addons. When no newer published app exists, Update all refreshes:

- Sidecar toolchain — re-ensure the platform's Python runtime, upgrade `pip` / `setuptools` / `wheel`, upgrade the base editable sidecar package, and inventory optional tools in Studio's managed data folder
- Installed sidecar plugins / extras (already installed stacks only)
- MFA, DiffSinger, Java and FFmpeg can be installed from Plugins; Update all refreshes them after installation. They use separate environments inside the same managed data folder. DiffSinger additionally needs compatible voice checkpoints. See [managed tools](managed-tools.md).
- Canvas addon, when it is already present
- Usable `.zip` archives in `{install}/data/{addons,tools,archives}`

Local unsigned installers and GitHub draft releases are not available through the in-app updater. The signed `studio-v*` release must pass the release workflow and be published with `latest.json` and its matching installers/signatures. Building an installer locally does not publish an update.

For a manual Windows update, close Studio and run the newer NSIS installer with `/S /UPDATE`; it restores the existing registered installation path. Windows may request administrator confirmation. The installer preserves managed dependencies, models, profiles, exports and plugin activation. Normal installation over an existing copy, the same version, downgrades and a different `/D` path are rejected with exit code **1638**. See [publish.md](publish.md#4-build-and-smoke-test-studio) for the local build/update command and [installation policy](internal-plugin-installation-policy.md) for the ownership checks.

Packages are verified with the updater public key before installation. Plugin installs target Studio's app data directory (`{install}/data` or `STUDIO_DATA_DIR`). Studio creates its private `sidecar/runtime` from bundled embeddable CPython on Windows and from a bundled standalone CPython distribution on macOS and Linux. It does not use a system Python for desktop plugin provisioning.

Closing Studio resets project and session workspaces to defaults on the next launch (presets and API credentials are kept).

**Migration from 0.50.66:** this version checks for updates but deliberately refuses app installation. Install 0.50.69 manually once; on Windows uninstall the registered old copy before running the normal installer. The uninstaller preserves cached dependencies, models, profiles and exports. Newer signed releases can subsequently update the registered copy in place.

| Capability | Tauri Studio |
|------------|--------------|
| Updates | Signed `latest.json` + Tauri updater on `studio-v*` releases |
| Native DSP | `dsp-bridge.ts` |
| Sidecar | Managed spawn in Tauri shell |
| Project exchange | Neutral Music Exchange bundle with optional audio |

Canvas and image generation belong to [ai-pic-studio](https://github.com/Druttzen/ai-pic-studio). Music Studio does not install or launch them.

### Plugin installation (in-app)

Open **Plugins** in the left sidebar:

- On first launch, Studio checks which optional plugins are missing and lets you continue. Install or repair them individually or use **Download all** in desktop Studio. Browser Studio shows status and development hints but cannot install desktop plugins.
- **Sidecar extras and managed tools** use app-owned paths under `sidecar/`, `addons/` and `tools/`. If the install directory is not writable, Studio uses its own OS app-data directory. For a desktop developer build, fetch the private CPython resources with `npm run fetch:python-embed`. Most `npm run sidecar:*` package-install shortcuts use PowerShell; for a Linux/macOS **development checkout**, use the matching `scripts/install-sidecar-*.sh` script where supported. The checkout venv is not a fallback runtime for installed Studio.
- **Model download access** — if a gated audio model fails with `401 Unauthorized` or `GatedRepoError`, accept the model’s access conditions, connect a permitted read token in **Plugins → Model download access**, then retry.
- **RVC and DiffSinger / OpenVPI** — engine installation and voice readiness are separate. **Voice setup required** means the installed engine still needs compatible checkpoints and voice configuration. Follow [RVC configuration](managed-tools.md#rvc-voice-configuration) or [DiffSinger configuration](managed-tools.md#diffsinger-voice-configuration).

The signed Studio app updater uses the existing OS installation path. Windows NSIS is machine-wide and validates the ownership registration; `/UPDATE` cannot create another copy or change its location. Model roots set explicitly via `AIMC_*` env vars remain user-controlled.

## Development

```bash
# Web + sidecar (recommended for UI work)
npm run dev

# Tauri desktop
npm run tauri:dev
npm run tauri:build
```

## CI & releases

The frozen base sidecar is built in `ai-sidecar/.build-venv`, separate from the development/plugin `.venv`. Build scripts install the current base package there before packaging, so locally installed MusicGen, RVC or other optional stacks cannot leak into the shipped app.

- `tauri-smoke` — Tauri build smoke on every push
- `tauri-studio-release.yml` — publishes **Tauri** studio builds on `studio-v*` tags (**only ship path**)
- `release.yml` — **retired** (fails fast if dispatched)

Release builds use native Windows x64, macOS Apple Silicon, macOS Intel and Linux x64 runners. Windows publishes NSIS, macOS 14+ publishes DMG and signed app archives, and Linux publishes AppImage, DEB and RPM. Linux updates use the matching bundle format; DEB/RPM installations can require package-manager administrator privileges. Apple signing/notarization is separate from the required Tauri update signature and is not configured by this workflow.

Publication waits for every native build and Rust test, the Windows installed-upgrade smoke, and verification of all updater signatures against `tauri.conf.json`. The release gate requires all platform entries, matching asset URLs and sizes, and signatures. It writes public download URLs to `latest.json` and uploads `SHA256SUMS.txt` before marking the release latest. A failed or partial build remains a draft. Intel-Mac sidecars constrain Numba to 0.62.1, which has compatible prebuilt llvmlite 0.45.1 wheels; this does not constrain the other platforms.

```bash
npm run ship:tag              # studio-vX.Y.Z → tauri-studio-release.yml
```

## Publish

Full path until GitHub Release: **[publish.md](publish.md)**.

```bash
npm run ship:ready -- --print    # checklist
npm run ship:ready               # gates (e2e subset)
npm run ship:tag                 # studio-v* → CI publish
```
