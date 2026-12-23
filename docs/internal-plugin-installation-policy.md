# Internal plugins and one Windows installation

## Policy

- Plugins install into Studio’s managed data root. Normal sidecar extras use the internal Python runtime; ACE-Step has an isolated runtime under `data/addons/acestep`.
- Music Studio plugins are limited to music, audio and their required tools. FLUX, BLIP/CLIP image analysis and Canvas belong to ai-pic-studio and are excluded from Music Studio installation, startup provisioning and component updates.
- External ACE-Step checkout discovery and service URLs are ignored. The internal ACE-Step process uses a private loopback port and session authentication, and closes with Studio.
- Optional external vocal APIs and arbitrary DiffSinger command launchers are disabled in the Studio host. RVC inference uses the installed internal Python package. DiffSinger and MFA executables must belong to the managed addons/tools directories; model/audio files remain user data.
- MFA, RVC, DiffSinger, Java and FFmpeg have managed Install actions. A pinned, SHA-256-verified micromamba binary installs separate conda-forge environments under `tools/{mfa,java,ffmpeg}/runtime` and `addons/{vocal-rvc,diffsinger}/runtime`. Package caches remain under `tools/.cache`; no shell profile or global PATH is changed. Updates refresh only explicitly installed components; deactivation preserves cached files.
- DiffSinger installs upstream v2.5.1 in `addons/diffsinger/source` with its own Python 3.10, NumPy 1.26 and PyTorch 2.2.2 baseline (CPU on Windows/Linux, native PyTorch on macOS). Its default Yohji ONNX voice lives separately under `addons/diffsinger/voices/studio-default`; custom acoustic, variance and vocoder checkpoints remain user-selected assets. An installed engine is not reported as ready for singing without a complete default or custom voice profile.
- Studio bootstraps plugins from the bundled, app-owned CPython. `npm run fetch:python-embed` fetches the embeddable distribution on Windows and a native standalone distribution on macOS and Linux. If the private runtime and bundle are both missing, repair the installation or rebuild with those resources. Desktop plugin setup never falls back to system Python.

## Windows installer

Windows releases publish NSIS only. A machine registration and scans of existing NSIS/MSI registration in the 32-bit and 64-bit registry views block a second installation. Normal installers, including silent installers, require explicitly uninstalling the existing copy first. Exit code: **1638**. A global installer mutex blocks concurrent installers.

The internal updater is a narrow exception: NSIS `/UPDATE` accepts only a newer version, exactly one matching machine registration, an existing Studio executable, and the same registered installation directory. A supplied different `/D` directory, same version, downgrade, missing registration or another user/machine registration is rejected. Updates preserve the application data folder and plugin activation markers.

The release executable verifies its installation directory against the registration. Copying the executable to another directory does not create an accepted installation. Developer/debug builds are exempt.

Studio downloads and verifies app packages through the Tauri updater before installation, stops its owned sidecar process, and restarts. Automatic startup updates refresh the app; **Update all** refreshes installed internal components and then checks/installs the app. These two operations share a concurrent-update guard. Update restarts do not arm the workspace reset flag.

The machine installer requires normal Windows administrator confirmation. This policy cannot retroactively modify old installers/executables. In particular 0.50.66 cannot install app updates and needs a manual migration to 0.50.69 once. Other platform packages do not enforce the Windows machine registration policy.

## Uninstall and retained data

Studio’s registered files and its installation ownership record are removed by the uninstaller. Cached plugin dependencies/checkpoints, projects, profiles and exports are preserved for reuse; they are not another registered application installation. ACE-Step activation markers in the installation’s colocated data folder are deactivated. Externally selected `STUDIO_DATA_DIR` test profiles are preserved.

## ACE-Step provisioning

The source archive is pinned to official ACE-Step commit `ca1e85fe9430179831e6bc6be790c332190a3866`, SHA-256 `108e45dffc7eb62af98d781c4159aa63a2b7a241186734e3e065279da7fc198d`. Initial provisioning downloads dependencies/models inside Studio's data folder. Once cached, inference uses the local model files. An interrupted install does not write the plugin activation manifest.

## Shared sidecar engine validation

Before provisioning checkpoints or recording activation, shared-runtime installers import each extra's actual inference entry points in a subprocess. Finding a package or successfully completing pip is insufficient. Failed imports preserve the underlying exception and leave the addon unactivated. This check does not load models; checkpoint readiness remains a separate check.

On an NVIDIA machine, the desktop installer checks CUDA in a fresh Python process after dependency installation. If unavailable, it installs binary torch/torchaudio wheels from the exclusive CUDA index and checks again. `AIMC_FORCE_CPU=1` opts out; `AIMC_TORCH_CUDA_INDEX` overrides the default cu126 index. The development scripts also use the exclusive index so a newer CPU wheel from PyPI cannot win resolution.

Studio installs RVC in its own Python 3.10 environment with pip 24.0, NumPy 1.23.5 and PyTorch 2.2.2. This keeps its legacy Fairseq dependencies out of the shared sidecar runtime. Installation checks `RVCInference`, prepares base encoders and verifies a pinned default voice checkpoint and index. DiffSinger additionally provisions the verified Yohji ONNX profile, with its personal/non-commercial terms and creator credits retained. Explicit custom voice selections take priority over defaults. Incomplete profiles still show **Voice setup required**. See [managed voice configuration](managed-tools.md).

The image-model migration preserves model files and provenance under ai-pic-studio's storage. Shared audio dependencies and custom voice selections remain with Music Studio. See [product separation](product-separation-2026-10-30.md).
