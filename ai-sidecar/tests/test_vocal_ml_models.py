"""Tests for optional RVC / DiffSinger configuration."""

import json

import pytest

from ai_sidecar.vocal_ml_models import (
    diffsinger_configured,
    full_ml_vocal_models_available,
    rvc_model_configured,
    rvc_ready,
    vocal_model_status,
)


def test_vocal_model_status_defaults(monkeypatch):
    monkeypatch.delenv("AIMC_RVC_MODEL", raising=False)
    monkeypatch.delenv("AIMC_RVC_API_URL", raising=False)
    monkeypatch.delenv("AIMC_DIFFSINGER_CMD", raising=False)
    monkeypatch.delenv("AIMC_DIFFSINGER_URL", raising=False)

    status = vocal_model_status()
    assert status["rvc_ready"] is False
    assert status["diffsinger_configured"] is False
    assert status["models_ready"] is False
    assert "transformers_tts" in status
    assert isinstance(status["transformers_tts"], bool)


def test_rvc_api_counts_as_ready(monkeypatch):
    monkeypatch.setenv("AIMC_RVC_API_URL", "http://127.0.0.1:5050")
    assert rvc_ready() is True
    assert full_ml_vocal_models_available() is True


def test_diffsinger_openvpi_root_counts_as_configured(monkeypatch, tmp_path):
    infer = tmp_path / "scripts"
    infer.mkdir(parents=True)
    (infer / "infer.py").write_text("# stub", encoding="utf-8")
    monkeypatch.delenv("AIMC_RVC_API_URL", raising=False)
    monkeypatch.delenv("AIMC_DIFFSINGER_CMD", raising=False)
    monkeypatch.setenv("AIMC_DIFFSINGER_ROOT", str(tmp_path))
    monkeypatch.setenv("AIMC_DIFFSINGER_ACOUSTIC_EXP", "my_acoustic")
    assert diffsinger_configured() is True
    assert full_ml_vocal_models_available() is True


def test_diffsinger_cmd_counts_as_configured(monkeypatch):
    monkeypatch.delenv("AIMC_RVC_API_URL", raising=False)
    monkeypatch.delenv("AIMC_DIFFSINGER_ROOT", raising=False)
    monkeypatch.setenv("AIMC_DIFFSINGER_CMD", "python diffsinger_infer.py")
    assert diffsinger_configured() is True
    assert full_ml_vocal_models_available() is True


def test_rvc_model_path_flag(monkeypatch, tmp_path):
    model = tmp_path / "voice.pth"
    model.write_bytes(b"stub")
    monkeypatch.setenv("AIMC_RVC_MODEL", str(model))
    assert rvc_model_configured() is True


def test_registry_rvc_probe_is_package_not_model(monkeypatch):
    monkeypatch.delenv("AIMC_RVC_MODEL", raising=False)
    monkeypatch.delenv("AIMC_RVC_MODELS_DIR", raising=False)
    monkeypatch.delenv("AIMC_RVC_API_URL", raising=False)
    monkeypatch.setattr("ai_sidecar.vocal_ml_models.rvc_python_available", lambda: True)
    from ai_sidecar.registry import _probe_rvc

    assert _probe_rvc() is True
    assert rvc_ready() is False


@pytest.mark.parametrize("capability,tool,acoustic_exp", [
    ("rvc", "vocal-rvc", None), ("diffsinger", "diffsinger", None),
    ("diffsinger", "diffsinger", "voice_without_checkpoints"),
])
def test_installed_voice_engine_remains_available_without_a_ready_voice(monkeypatch, tmp_path, capability, tool, acoustic_exp):
    from ai_sidecar import managed_tools
    from ai_sidecar.registry import CAPABILITIES

    monkeypatch.setenv("STUDIO_DATA_DIR", str(tmp_path))
    for key in ("AIMC_DISABLED_EXTRAS_FILE", "AIMC_RVC_MODEL", "AIMC_RVC_MODELS_DIR", "AIMC_RVC_API_URL",
                "AIMC_DIFFSINGER_CMD", "AIMC_DIFFSINGER_ARGV", "AIMC_DIFFSINGER_URL",
                "AIMC_DIFFSINGER_ROOT", "AIMC_DIFFSINGER_ACOUSTIC_EXP", "AIMC_DIFFSINGER_VAR_EXP"):
        monkeypatch.delenv(key, raising=False)
    for path in managed_tools.required_files(tool):
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(b"installed engine fixture")
    (managed_tools.tool_root(tool) / "tool.json").write_text(
        json.dumps({"owner": managed_tools.OWNER, "id": tool}), encoding="utf-8")
    if acoustic_exp:
        monkeypatch.setenv("AIMC_DIFFSINGER_ACOUSTIC_EXP", acoustic_exp)

    row = next(spec for spec in CAPABILITIES if spec.id == capability).snapshot()

    assert row["dependenciesInstalled"] is True
    assert row["available"] is True
    assert row["configured"] is bool(acoustic_exp)
    assert row["runtimeReady"] is False
    assert row["offlineReady"] is False
    assert row["models"] == {}  # Installing again cannot select a custom voice.
