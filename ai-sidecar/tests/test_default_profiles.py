import json
import os
from pathlib import Path
import zipfile

import pytest

from ai_sidecar import default_profiles as profiles, managed_tools as tools
from ai_sidecar.diffsinger_default_worker import phonemize


@pytest.fixture
def data(tmp_path, monkeypatch):
    monkeypatch.setenv("STUDIO_DATA_DIR", str(tmp_path))
    for key in tuple(os.environ):
        if key.startswith(("AIMC_RVC_", "AIMC_DIFFSINGER_")):
            monkeypatch.delenv(key)
    monkeypatch.setattr(tools, "installed", lambda tool: True)
    return tmp_path


def rvc_files():
    model, index = profiles.rvc_profile_files()
    model.parent.mkdir(parents=True)
    for path in (model, index):
        path.write_bytes(b"test voice")
    (model.parent / "profile.json").write_text(json.dumps({
        "revision": profiles.RVC_REVISION, "files": profiles.RVC_FILES,
    }))
    return model, index


def test_rvc_default_activates_only_after_verified_install(data):
    profiles.configure_rvc_default()
    assert "AIMC_RVC_MODEL" not in os.environ
    model, index = rvc_files()
    profiles.configure_rvc_default()
    assert os.environ["AIMC_RVC_MODEL"] == str(model)
    assert os.environ["AIMC_RVC_INDEX"] == str(index)


@pytest.mark.parametrize("key", ["AIMC_RVC_MODEL", "AIMC_RVC_MODELS_DIR"])
def test_rvc_default_preserves_custom_selection(data, monkeypatch, key):
    rvc_files()
    monkeypatch.setenv(key, "/my/voice")
    profiles.configure_rvc_default()
    assert os.environ[key] == "/my/voice"
    if key == "AIMC_RVC_MODELS_DIR":
        assert "AIMC_RVC_MODEL" not in os.environ


def test_failed_rvc_checkpoint_load_leaves_profile_inactive(data, monkeypatch):
    model, _ = rvc_files()
    monkeypatch.setattr(tools, "download", lambda *args: None)
    def fail(*args, **kwargs):
        raise RuntimeError("incompatible checkpoint")
    monkeypatch.setattr(tools, "run", fail)
    with pytest.raises(RuntimeError, match="incompatible checkpoint"):
        profiles.install_rvc_default()
    assert not (model.parent / "profile.json").exists()
    profiles.configure_rvc_default()
    assert "AIMC_RVC_MODEL" not in os.environ




def default_ds_files():
    root = profiles.diffsinger_profile_root()
    root.mkdir(parents=True)
    for name in profiles.DIFFSINGER_REQUIRED_FILES:
        path = root / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(b"cached model")
    (root / "profile.json").write_text(json.dumps({
        "archiveSha256": profiles.DIFFSINGER_SHA256,
        "files": {name: 12 for name in profiles.DIFFSINGER_REQUIRED_FILES},
    }))
    return root


def test_diffsinger_deleted_or_partial_files_are_not_ready(data):
    root = default_ds_files()
    assert profiles.diffsinger_default_ready()
    (root / "dsmain/acoustic.onnx").write_bytes(b"partial")
    assert not profiles.diffsinger_default_ready()


def test_diffsinger_manifest_cannot_omit_required_models(data):
    root = default_ds_files()
    profile = root / "profile.json"
    manifest = json.loads(profile.read_text())
    del manifest["files"]["dsmain/acoustic.onnx"]
    profile.write_text(json.dumps(manifest))
    assert not profiles.diffsinger_default_ready()


def test_diffsinger_custom_voice_takes_priority(data, monkeypatch):
    default_ds_files()
    monkeypatch.setenv("AIMC_DIFFSINGER_ACOUSTIC_EXP", "custom")
    assert not profiles.diffsinger_default_ready()
    monkeypatch.delenv("AIMC_DIFFSINGER_ACOUSTIC_EXP")
    (tools.tool_root("diffsinger") / "voice.json").write_text(json.dumps({"acoustic_exp": "custom"}))
    assert not profiles.diffsinger_default_ready()


def test_diffsinger_voice_is_not_reported_as_commercial(data):
    from ai_sidecar.registry import CAPABILITIES
    default_ds_files()
    spec = next(spec for spec in CAPABILITIES if spec.id == "diffsinger")
    status = spec.snapshot()
    assert not status["commercial_use"]
    assert "Yohji" in status["license"]


@pytest.mark.parametrize("name", ["../outside.onnx", "C:/outside.onnx", "..\\outside.onnx"])
def test_voice_archive_cannot_write_outside_managed_profile(data, monkeypatch, name):
    archive = tools.tool_root("diffsinger") / "Yohji_DS_v110.zip"
    archive.parent.mkdir(parents=True)
    with zipfile.ZipFile(archive, "w") as zipped:
        entry = zipfile.ZipInfo()
        entry.filename = name
        zipped.writestr(entry, b"bad")
    monkeypatch.setattr(tools, "download", lambda *args: None)
    with pytest.raises(RuntimeError, match="Unsafe"):
        profiles.install_diffsinger_default()
    assert not (profiles.diffsinger_profile_root() / "profile.json").exists()


def test_english_words_become_phonemes_without_network_downloads():
    result = phonemize({"text": "Hello world!", "note_seq": "C4 D4"}, {
        "hello": [["HH", "AH0", "L", "OW1"]], "world": [["W", "ER1", "L", "D"]],
    })
    assert result["ph_seq"] == "hh ah l ow w er l d"
    assert result["ph_num"] == "4 4"
    assert result["lang"] == "en"
    with pytest.raises(ValueError, match="cannot pronounce"):
        phonemize({"text": "unknown", "note_seq": "C4"}, {})


def test_default_singing_bridge_preserves_channel_layout_and_resamples(data, monkeypatch):
    from types import SimpleNamespace
    import numpy as np
    import soundfile as sf
    original_run = profiles.subprocess.run
    def run(args, **kwargs):
        if "--score" not in args:
            return original_run(args, **kwargs)
        sf.write(args[-1], np.full(22050, .2, dtype=np.float32), 22050)
        return SimpleNamespace(returncode=0)
    monkeypatch.setattr(profiles.subprocess, "run", run)
    stereo = profiles.synthesize_diffsinger_default({"sections": []}, 48000, 24000)
    assert stereo.shape == (2, 48000)
    assert stereo.dtype == np.float32
    np.testing.assert_array_equal(stereo[0], stereo[1])
    assert np.max(stereo[:, :24000]) > .1
    assert np.max(np.abs(stereo[:, 24000:])) == 0


def test_default_singing_failure_does_not_silently_return_dsp_tones(data, monkeypatch):
    from ai_sidecar import vocal_ml
    default_ds_files()
    monkeypatch.setattr(vocal_ml, "diffsinger_configured", lambda: True)
    def fail(*args, **kwargs):
        raise RuntimeError("word not supported")
    monkeypatch.setattr(vocal_ml, "synthesize_with_diffsinger", fail)
    with pytest.raises(RuntimeError, match="word not supported"):
        vocal_ml.synthesize_lyrics_vocal({}, 44100, 44100)
