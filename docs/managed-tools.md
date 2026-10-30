# Managed native tools

Plugins has Install actions for MFA, RVC, DiffSinger, Java and FFmpeg. Installation is optional; Update all refreshes components already installed. Deactivation keeps downloaded files for reuse.

These installers use Studio's resolved data folder (`STUDIO_DATA_DIR`). An installed Windows application in Program Files uses its writable AppData folder, normally `%LOCALAPPDATA%\com.djmad.aimusiccreator.studio`; portable/development installations and other platforms follow `app_layout.rs`. This change does not relocate existing user data or put writable runtimes inside protected application bundles.

| Component | Location beneath the data folder | Installed baseline |
| --- | --- | --- |
| MFA | `tools/mfa/runtime`, models in `tools/mfa/models` | MFA 3.3.9, Python 3.11, English MFA acoustic model and dictionary |
| Java | `tools/java/runtime` | OpenJDK 17 |
| FFmpeg | `tools/ffmpeg/runtime` | FFmpeg 7.1 series and ffprobe |
| RVC | `addons/vocal-rvc/runtime` | rvc-python 0.1.5, Python 3.10, NumPy 1.23.5, Torch 2.2.2 |
| DiffSinger | `addons/diffsinger/runtime` and `addons/diffsinger/source` | Upstream v2.5.1, Python 3.10, NumPy 1.26.4, Torch 2.2.2 |

The installer selects native assets for Windows x64, Linux x64, macOS Intel and macOS Apple Silicon. Unsupported architectures fail explicitly. Every packaged platform includes its own Python 3.12.10: Windows uses the official embeddable distribution; macOS/Linux use hash-pinned Python Build Standalone assets. Runtime setup never selects a global Python or a legacy venv backed by an external interpreter. Configured MFA and DiffSinger CLI executables must also belong to Studio's data folder.

A pinned and SHA-256-verified [micromamba](https://github.com/mamba-org/micromamba-releases/releases/tag/2.9.0-0) creates isolated conda-forge environments. Shared package caches live in `tools/.cache`, and temporary files in `sidecar/tmp`. It does not initialize a shell or modify global PATH. Studio activates the tools in its own process when starting the sidecar. Installations are recorded as successful only after local executable checks and real runtime probes.

## RVC voice configuration

Installation includes the [PhoenixStormJr RVC V2 default voice](https://huggingface.co/PhoenixStormJr/RVC-V2-default-voice), pinned at `22e4cd2b759f5da8cbfc2c0b05efc200fbfc4256`. Its checkpoint and retrieval index are SHA-256 verified and loaded in the isolated engine before the profile is recorded. The MIT profile and creator credit are saved under `addons/vocal-rvc/models/studio-default`. It is selected at startup when no custom model or model directory is configured.

For custom voices, a convenient app-managed location is `addons/vocal-rvc/models`. Set `AIMC_RVC_MODELS_DIR` to that folder's absolute path in `sidecar/.env.vocal`, then restart the sidecar. Studio selects the first nonempty `.pth` file found recursively there.

To select a particular voice instead, set `AIMC_RVC_MODEL` to its absolute `.pth` path; it takes precedence over `AIMC_RVC_MODELS_DIR`. Set `AIMC_RVC_INDEX` to an optional `.index` file. Use compatible voice files under their licenses. “Voice setup required” means the engine is installed and a voice still needs configuration.

## DiffSinger voice configuration

Installation includes [Yohji DS v1.1.0 by Team BRAPA and nJokis Labs, voiced by Oneno](https://github.com/Team-BRAPA/diffsinger-models/releases/tag/i4). The archive is SHA-256 verified and extracted under `addons/diffsinger/voices/studio-default`. Its ONNX duration, pitch, acoustic and vocoder models run in the existing isolated DiffSinger environment using `diffsinger-utau==0.3.8`. This voice has no variance embeds, so it needs no separate variance predictor. The supplied frontend accepts English words from the offline CMU dictionary; unsupported words/languages produce an explicit error. No runtime dictionary download occurs.

**Yohji is for personal, non-commercial use and requires attribution.** Preserve `tou.txt` and the vocoder's license supplied in the archive. Studio's capability metadata reports this restriction. Model weights are downloaded directly from the creator's release, not redistributed with Studio.

For custom PyTorch voices, place compatible acoustic and variance experiment folders under `addons/diffsinger/source/checkpoints`. Follow the [pinned upstream release's inference instructions](https://github.com/openvpi/DiffSinger/tree/v2.5.1). The acoustic configuration's `vocoder_ckpt` must point to an existing file within `addons/diffsinger/source`.

Set experiment names in `addons/diffsinger/voice.json`, then restart the sidecar:

```json
{
  "acoustic_exp": "my_acoustic_voice",
  "variance_exp": "my_variance_voice"
}
```

Names refer to folders under `source/checkpoints`; both values are needed for Studio's note-based synthesis. Studio reports the engine installed separately from voice readiness. Empty experiment folders or a missing vocoder cannot report synthesis ready. Installation preserves existing checkpoints and `voice.json`.

Custom experiment selections take precedence over the default ONNX profile. A damaged default profile is not reported as ready. To provision defaults into an existing managed runtime without reinstalling the engine, run `python -m ai_sidecar.default_profiles rvc` or `python -m ai_sidecar.default_profiles diffsinger` with Studio's absolute `STUDIO_DATA_DIR` and the updated sidecar source.

The installer checks the real inference imports and both acoustic/variance command entry points. Windows/Linux use CPU PyTorch to avoid assuming a particular GPU; macOS uses the native PyTorch wheel. This is an engine compatibility check, not a completed singing synthesis test with a voice.

DiffSinger's Python packages must have prebuilt wheels. Intel macOS uses Numba 0.62.1 and LibCST 1.8.6, which provide compatible wheels; the installer cannot silently fall back to compiling dependencies with external LLVM or Rust toolchains.

## Image tools

FLUX image generation, BLIP/CLIP image analysis and Canvas belong to ai-pic-studio. Their former Music Studio install commands and sidecar endpoints are removed. See [product separation and model migration](product-separation-2026-10-30.md). The vocal configuration file is for audio models only.

## Verification

The `Managed platform tools` workflow installs MFA, DiffSinger, Java and FFmpeg on Windows, Linux and both macOS architectures. It exercises FFmpeg audio generation and ffprobe inspection, compiles/runs a Java source program, downloads and inspects MFA models, and imports the DiffSinger inference engine. See the specific workflow run for each platform's result; a declared matrix alone is not evidence of a successful installation.

For an explicitly selected, isolated `STUDIO_DATA_DIR`, `scripts/verify-managed-tools.py` repeats the media/Java and activation checks after installation. No user recording or personal project is required.
