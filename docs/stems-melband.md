# Mel-Band RoFormer stems

Optional **vocals / instrumental** separation via
[`melband-roformer-infer`](https://pypi.org/project/melband-roformer-infer/).
The model picker offers **Clean vocals** (Kim FT2 Bleedless), **Mel-Band standard**
(Kim vocals), and **Demucs** (drums, bass, vocals, other).

## Studio setup

In **Stem separation**, select the model and use **Set up** if its files are
missing. **Plugins → Mel-Band RoFormer → Install/Repair** prepares both vocal
models, about 1.83 GB of model files plus runtime packages. Existing verified
files are reused. Demucs has a separate **Install/Repair** action.

When **Local cover / remix** shows **Engine: not checked**, use **Start local
engines**. Studio starts its managed Sidecar and checks installed models before
offering setup. A sleeping process is not evidence of missing dependencies.

## Checkout setup

```bash
npm run sidecar:stems          # Demucs (required for 4-stem / fallback)
npm run sidecar:stems-melband  # Both Mel-Band models, downloaded during setup
npm run sidecar:cuda           # CUDA torch/torchaudio when NVIDIA GPU is present
```

`sidecar:stems` / `sidecar:stems-melband` (and other torch extras) auto-upgrade
CPU PyPI torch to a **CUDA** wheel when `nvidia-smi` works. Skip with
`AIMC_FORCE_CPU=1`. Override CUDA wheel index with `AIMC_TORCH_CUDA_INDEX` (default
`https://download.pytorch.org/whl/cu126`, passed as `--extra-index-url`). Or run
`npm run sidecar:cuda` alone.

Setup checks the pinned SHA-256 of each checkpoint and configuration before
placing it into `MELBAND_ROFORMER_MODELS_PATH`. Studio uses its own
`{data}/sidecar/cache/melband`; checkout scripts use `ai-sidecar/cache/melband`.
Inference never downloads missing Mel-Band files. If standard vocals is missing
from an older installation, run Install/Repair once while online.

In Studio, choose the required vocal model in the stem-separation picker.
Mel-Band uses
`torch.cuda` when available (`device_info.backend` on `/health`).

## Use

- `POST /separate` with `model_name=melband-clean` for FT2 Bleedless, or
  `model_name=melband` for standard vocals.
- Or set `AIMC_STEMS_BACKEND=melband` to force Mel-Band; `demucs` / `htdemucs` to force Demucs
- Automatic vocal separation prefers a cached Mel-Band model, with clean vocals
  first. Select `htdemucs` explicitly for four stems.
- Optional: `AIMC_MELBAND_MODEL=<registry-slug>`

`/health` reports `stems_melband_available`, `vocal_transform_available` (Demucs **or** Mel-Band),
and a `stems-melband` capability row. Its `models` map reports `melband-clean`
and `melband` individually. Readiness can remain true with one model cached;
that does not imply both model choices are installed.

## Outputs

Mel-Band produces **vocals** + **instrumental** (not drums/bass/other).
Demucs still returns four stems when `model_name=htdemucs`.
