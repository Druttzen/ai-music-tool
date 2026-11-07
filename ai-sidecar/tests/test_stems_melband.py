"""Unit tests for Mel-Band routing helpers (no model download required)."""

import sys

from ai_sidecar.stems_melband import (
    _select_torch_device,
    is_melband_model_name,
    preferred_melband_model_name,
    resolve_melband_model_id,
)
from ai_sidecar.stems_separate import preferred_stems_backend


def test_is_melband_model_name():
    assert is_melband_model_name("melband")
    assert is_melband_model_name("melband-roformer-kim-vocals")
    assert not is_melband_model_name("htdemucs")
    assert not is_melband_model_name("")


def test_resolve_melband_model_id(monkeypatch):
    monkeypatch.delenv("AIMC_MELBAND_MODEL", raising=False)
    assert resolve_melband_model_id("melband") == "melband-roformer-kim-vocals"
    assert resolve_melband_model_id("melband-clean") == "melband-roformer-kimmel-ft2-bleedless"
    monkeypatch.setenv("AIMC_MELBAND_MODEL", "melband-roformer-big-beta7")
    assert resolve_melband_model_id("melband") == "melband-roformer-big-beta7"
    assert resolve_melband_model_id("melband-roformer-kim-vocals") == "melband-roformer-kim-vocals"


def test_preferred_stems_backend(monkeypatch):
    monkeypatch.delenv("AIMC_STEMS_BACKEND", raising=False)
    monkeypatch.setattr("ai_sidecar.stems_separate.stems_available", lambda: True)
    monkeypatch.setattr("ai_sidecar.stems_melband.melband_available", lambda: True)
    monkeypatch.setattr("ai_sidecar.model_readiness.melband_models_cached", lambda: {"melband-clean": True, "melband": False})
    assert preferred_stems_backend() == "melband"
    monkeypatch.setattr("ai_sidecar.stems_separate.stems_available", lambda: False)
    assert preferred_stems_backend() == "melband"
    monkeypatch.setenv("AIMC_STEMS_BACKEND", "demucs")
    assert preferred_stems_backend() == "demucs"
    monkeypatch.setenv("AIMC_STEMS_BACKEND", "melband")
    assert preferred_stems_backend() == "melband"


def test_default_backend_uses_demucs_when_melband_has_no_local_model(monkeypatch):
    monkeypatch.delenv("AIMC_STEMS_BACKEND", raising=False)
    monkeypatch.setattr("ai_sidecar.stems_melband.melband_available", lambda: True)
    monkeypatch.setattr("ai_sidecar.model_readiness.melband_models_cached", lambda: {"melband-clean": False, "melband": False})
    assert preferred_stems_backend() == "demucs"


def test_standard_only_cache_is_selected_for_automatic_vocals(monkeypatch):
    from types import SimpleNamespace
    from ai_sidecar.stems_separate import run_stem_separate
    monkeypatch.delenv("AIMC_STEMS_BACKEND", raising=False)
    monkeypatch.setattr("ai_sidecar.stems_melband.melband_available", lambda: True)
    monkeypatch.setattr("ai_sidecar.model_readiness.melband_models_cached", lambda: {"melband-clean": False, "melband": True})
    monkeypatch.setattr("ai_sidecar.stems_melband.run_melband_separate", lambda ctx: {
        "model": ctx.payload["model_name"], "paths": {"vocals.wav": "vocals.wav"},
        "sources": ["vocals"], "out_dir": "stems",
    })
    assert preferred_melband_model_name() == "melband"
    assert preferred_stems_backend() == "melband"
    assert run_stem_separate(SimpleNamespace(payload={"model_name": "auto"}))["model"] == "melband"


def test_select_torch_device_prefers_cuda(monkeypatch):
    class _FakeTorch:
        class cuda:
            @staticmethod
            def is_available():
                return True

        class backends:
            mps = None

    monkeypatch.setitem(sys.modules, "torch", _FakeTorch)
    assert _select_torch_device("cpu") == "cpu"
    assert _select_torch_device("cuda") == "cuda"


def test_select_torch_device_falls_back_to_cpu(monkeypatch):
    class _FakeTorch:
        class cuda:
            @staticmethod
            def is_available():
                return False

        class backends:
            mps = None

    monkeypatch.setitem(sys.modules, "torch", _FakeTorch)
    assert _select_torch_device("cuda") == "cpu"
