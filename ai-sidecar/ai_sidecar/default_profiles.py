"""Explicit provisioning of ready-to-use default model profiles.

Downloads happen only during installation. Custom user selections take priority.
"""
from __future__ import annotations

import json
import os
from pathlib import Path
import subprocess
import tempfile
import zipfile

from . import managed_tools as tools

RVC_REPO = "PhoenixStormJr/RVC-V2-default-voice"
RVC_REVISION = "22e4cd2b759f5da8cbfc2c0b05efc200fbfc4256"
RVC_FILES = {
    "default.pth": "c9d6b0ac7aa8df91917757894561cd690e5c4b66e97a9f92630c0a7257fbfccc",
    "added_IVF511_Flat_nprobe_1_default_v2.index": "93e0fbf723992b5ff6a1af3cae4e15f3bbb1dd860880fbd76565be23549aa1b7",
}
DIFFSINGER_URL = "https://github.com/Team-BRAPA/diffsinger-models/releases/download/i4/Yohji_DS_v110.zip"
DIFFSINGER_SHA256 = "72420c04c416b8267ed69d9bc8b9fe0d9e4311ba8d086b4fef17483471150b2e"
DIFFSINGER_REQUIRED_FILES = frozenset({
    "dsconfig.yaml", "dsdur/dsconfig.yaml", "dspitch/dsconfig.yaml", "dsvocoder/vocoder.yaml",
    "dsdur/files/dur.onnx", "dsdur/files/linguistic.onnx",
    "dspitch/files/pitch.onnx", "dspitch/files/linguistic.onnx",
    "dsmain/acoustic.onnx", "dsvocoder/tgm_hifigan_v110.onnx",
    "dsdur/files/phonemes.json", "dsdur/files/languages.json", "dsdur/embeds/yohji.emb",
    "dspitch/files/phonemes.json", "dspitch/files/languages.json", "dspitch/embeds/yohji.emb",
    "dsmain/phonemes.json", "dsmain/languages.json", "embeds/yohji.emb",
})




def rvc_profile_files() -> tuple[Path, Path]:
    root = tools.tool_root("vocal-rvc") / "models" / "studio-default"
    model, index = (root / name for name in RVC_FILES)
    return model, index


def configure_rvc_default() -> None:
    if os.environ.get("AIMC_RVC_MODEL", "").strip() or os.environ.get("AIMC_RVC_MODELS_DIR", "").strip():
        return
    model, index = rvc_profile_files()
    try:
        profile = json.loads((model.parent / "profile.json").read_text(encoding="utf-8"))
        valid = (isinstance(profile, dict) and profile.get("revision") == RVC_REVISION
                 and profile.get("files") == RVC_FILES)
    except (OSError, ValueError):
        return
    if valid and all(path.is_file() and path.stat().st_size > 0 for path in (model, index)):
        os.environ["AIMC_RVC_MODEL"] = str(model)
        if not os.environ.get("AIMC_RVC_INDEX", "").strip():
            os.environ["AIMC_RVC_INDEX"] = str(index)


def install_rvc_default() -> None:
    model, index = rvc_profile_files()
    (model.parent / "profile.json").unlink(missing_ok=True)
    for name, digest in RVC_FILES.items():
        tools.download(f"https://huggingface.co/{RVC_REPO}/resolve/{RVC_REVISION}/{name}", model.parent / name, digest)
    # Validate the actual checkpoint with the isolated engine, not just a file probe.
    code = ("from rvc_python.infer import RVCInference; "
            f"RVCInference(device='cpu').load_model({str(model)!r}, index_path={str(index)!r}); "
            "print('Default RVC voice loaded')")
    tools.run(tools.command("vocal-rvc", "python", "-c", code), tool="vocal-rvc")
    manifest = {"id": "studio-default", "repo": RVC_REPO, "revision": RVC_REVISION,
                "license": "MIT", "credit": "PhoenixStormJr", "files": RVC_FILES}
    (model.parent / "profile.json").write_text(json.dumps(manifest, indent=2), encoding="utf-8")


def diffsinger_profile_root() -> Path:
    return tools.owned_path("addons", "diffsinger", "voices", "studio-default")


def diffsinger_default_ready() -> bool:
    """Cheap file checks; never import ONNX or download during health checks."""
    keys = ("AIMC_DIFFSINGER_ACOUSTIC_EXP", "AIMC_DIFFSINGER_VAR_EXP", "AIMC_DIFFSINGER_CMD",
            "AIMC_DIFFSINGER_ARGV", "AIMC_DIFFSINGER_URL", "AIMC_DIFFSINGER_MODEL_DIR")
    if any(os.environ.get(key, "").strip() for key in keys):
        return False
    try:
        if not tools.installed("diffsinger"):
            return False
        voice = tools.tool_root("diffsinger") / "voice.json"
        if voice.is_file():
            values = json.loads(voice.read_text(encoding="utf-8-sig"))
            if not isinstance(values, dict) or any(values.get(key) for key in ("acoustic_exp", "variance_exp")):
                return False
        root = diffsinger_profile_root()
        manifest = json.loads((root / "profile.json").read_text(encoding="utf-8"))
        files = manifest.get("files") if isinstance(manifest, dict) else None
        if not isinstance(files, dict) or not all(isinstance(name, str) for name in files):
            return False
        files = {name.replace("\\", "/"): size for name, size in files.items()}
        return (isinstance(manifest, dict) and manifest.get("archiveSha256") == DIFFSINGER_SHA256 and isinstance(files, dict) and bool(files)
                and DIFFSINGER_REQUIRED_FILES.issubset(files)
                and all(isinstance(name, str) and not Path(name).is_absolute() and ".." not in Path(name).parts
                        and isinstance(size, int) and size > 0
                        and (root / name).is_file() and (root / name).stat().st_size == size
                        for name, size in files.items()))
    except (OSError, ValueError, RuntimeError, AttributeError):
        return False


def _worker() -> Path:
    worker = Path(__file__).with_name("diffsinger_default_worker.py")
    return worker if worker.is_file() else tools.owned_path("sidecar", "pkg", "ai_sidecar", worker.name)


def install_diffsinger_default() -> None:
    root = diffsinger_profile_root()
    root.mkdir(parents=True, exist_ok=True)
    (root / "profile.json").unlink(missing_ok=True)
    archive = tools.tool_root("diffsinger") / "Yohji_DS_v110.zip"
    tools.download(DIFFSINGER_URL, archive, DIFFSINGER_SHA256)
    with zipfile.ZipFile(archive) as zipped:
        for info in zipped.infolist():
            target = root / info.filename
            if ("\\" in info.filename or ":" in info.filename or ".." in Path(info.filename).parts
                    or not target.resolve().is_relative_to(root.resolve())
                    or (info.external_attr >> 16) & 0o170000 == 0o120000):
                raise RuntimeError("Unsafe default voice archive")
        zipped.extractall(root)
    tools.run(tools.command("diffsinger", "python", "-m", "pip", "install",
                            "diffsinger-utau==0.3.8", "cmudict==1.1.1", "torch==2.2.2", "numpy==1.26.4"), tool="diffsinger")
    tools.run(tools.command("diffsinger", "python", str(_worker()), "--verify"), tool="diffsinger")
    # Preserve creator attribution and terms in the downloaded voice folder.
    files = {path.relative_to(root).as_posix(): path.stat().st_size for path in root.rglob("*")
             if path.is_file() and path.suffix.lower() in {".onnx", ".yaml", ".json", ".emb"}}
    manifest = {"id": "studio-default", "name": "Yohji", "credit": "Team BRAPA + nJokis Labs; voice: Oneno",
                "archiveSha256": DIFFSINGER_SHA256, "source": DIFFSINGER_URL,
                "license": "Personal, non-commercial use; attribution required. See tou.txt.", "files": files}
    (root / "profile.json").write_text(json.dumps(manifest, indent=2), encoding="utf-8")


def synthesize_diffsinger_default(plan: dict, length: int, sample_rate: int, *, guide_vocal_raw: bytes | None = None):
    from .diffsinger_openvpi import build_ds_segments_from_plan
    import numpy as np
    import soundfile as sf
    from scipy.signal import resample_poly
    import math
    guide = None
    if guide_vocal_raw:
        import io
        import librosa
        guide, _ = librosa.load(io.BytesIO(guide_vocal_raw), sr=sample_rate, mono=True)
    with tempfile.TemporaryDirectory(prefix="aimc-default-voice-") as tmp:
        folder = Path(tmp)
        ds = folder / "score.ds"
        ds.write_text(json.dumps(build_ds_segments_from_plan(plan, guide_mono=guide, sample_rate=sample_rate),
                                 ensure_ascii=False), encoding="utf-8")
        wav = folder / "voice.wav"
        cmd = tools.command("diffsinger", "python", str(_worker()), "--score", str(ds), "--output", str(wav))
        result = subprocess.run(cmd, env=tools.tool_env("diffsinger"), cwd=tools.tool_root("diffsinger"),
                                capture_output=True, text=True, encoding="utf-8", errors="replace", timeout=900,
                                creationflags=subprocess.CREATE_NO_WINDOW if os.name == "nt" else 0)
        if result.returncode:
            raise RuntimeError("Default DiffSinger synthesis failed: " + result.stderr[-3000:])
        audio, rate = sf.read(wav, dtype="float32")
        if audio.ndim != 1 or not audio.size or not np.isfinite(audio).all():
            raise RuntimeError("Default DiffSinger returned invalid audio")
        if rate != sample_rate:
            divisor = math.gcd(rate, sample_rate)
            audio = resample_poly(audio, sample_rate // divisor, rate // divisor).astype(np.float32)
        audio = np.pad(audio, (0, max(0, length - len(audio))))[:length]
        return np.stack((audio, audio), axis=0)


if __name__ == "__main__":
    import argparse
    import sys
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    parser = argparse.ArgumentParser()
    parser.add_argument("profile", choices=("rvc", "diffsinger"))
    args = parser.parse_args()
    (install_rvc_default if args.profile == "rvc" else install_diffsinger_default)()
