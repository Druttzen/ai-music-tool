"""Model setup distinguishes account access from broken engines and cached work."""
import runpy
import sys
import types

import pytest

from ai_sidecar import model_readiness


@pytest.fixture
def hub(monkeypatch):
    module = types.ModuleType("huggingface_hub")
    utils = types.ModuleType("huggingface_hub.utils")

    class HubError(Exception):
        def __init__(self, status):
            super().__init__("raw response with hf_test_secret")
            self.response = types.SimpleNamespace(status_code=status)

    class GatedError(HubError):
        pass

    utils.HfHubHTTPError = HubError
    utils.GatedRepoError = GatedError
    monkeypatch.setitem(sys.modules, "huggingface_hub", module)
    monkeypatch.setitem(sys.modules, "huggingface_hub.utils", utils)
    monkeypatch.setenv("HF_HUB_OFFLINE", "1")
    monkeypatch.setenv("TRANSFORMERS_OFFLINE", "1")
    return module, HubError, GatedError


@pytest.mark.parametrize("status,gated", [(401, True), (403, True), (401, False), (403, False)])
def test_access_errors_explain_required_account_steps_without_raw_response(hub, status, gated):
    module, http_error, gated_error = hub

    def download(*args, **kwargs):
        raise (gated_error if gated else http_error)(status)

    module.snapshot_download = download
    with pytest.raises(model_readiness.ModelAccessError) as error:
        model_readiness._download_hf_snapshot("facebook/musicgen-small")
    message = str(error.value)
    assert "https://huggingface.co/facebook/musicgen-small" in message
    assert "accept the model's access conditions" in message
    assert "Model download access" in message
    assert "same account" in message
    assert "hf_test_secret" not in message
    assert error.value.__suppress_context__


@pytest.mark.parametrize("status", [404, 429, 500])
def test_other_download_errors_keep_their_original_cause(hub, status):
    module, http_error, _ = hub
    original = http_error(status)

    def download(*args, **kwargs):
        raise original

    module.snapshot_download = download
    with pytest.raises(http_error) as error:
        model_readiness._download_hf_snapshot("owner/model")
    assert error.value is original


@pytest.mark.parametrize("extra", ["classify"])
def test_cached_models_need_no_new_download_or_account_access(monkeypatch, extra):
    monkeypatch.setenv("HF_HUB_OFFLINE", "1")
    monkeypatch.setenv("TRANSFORMERS_OFFLINE", "1")
    monkeypatch.setattr(model_readiness, "readiness", lambda cap: {
        "models": {"owner/cached-model": True}, "offlineReady": True,
    })
    monkeypatch.setattr(model_readiness, "_download_hf_snapshot", lambda *args, **kwargs: pytest.fail("Cached models must be reused"))
    model_readiness.provision(extra)


def test_only_missing_models_download_and_readiness_is_still_verified(monkeypatch):
    monkeypatch.setenv("HF_HUB_OFFLINE", "1")
    monkeypatch.setenv("TRANSFORMERS_OFFLINE", "1")
    calls = []
    monkeypatch.setattr(model_readiness, "readiness", lambda cap: {
        "models": {"owner/cached-model": True, "owner/missing-model": False}, "offlineReady": False,
    })
    monkeypatch.setattr(model_readiness, "_download_hf_snapshot", lambda name: calls.append(name))
    with pytest.raises(RuntimeError, match="Model setup incomplete"):
        model_readiness.provision("classify")
    assert calls == ["owner/missing-model"]


def test_cli_reports_gated_download_without_traceback(hub, monkeypatch, capsys):
    module, _, gated_error = hub

    def download(*args, **kwargs):
        raise gated_error(401)

    module.snapshot_download = download
    monkeypatch.setenv("AIMC_GENRE_MODEL", "test/missing-genre-model")
    monkeypatch.setattr(sys, "argv", ["model_readiness", "--provision", "classify"])
    monkeypatch.delitem(sys.modules, "ai_sidecar.model_readiness")
    with pytest.raises(SystemExit) as error:
        runpy.run_module("ai_sidecar.model_readiness", run_name="__main__")
    assert error.value.code == 1
    stderr = capsys.readouterr().err
    assert "Model access required for test/missing-genre-model" in stderr
    assert "Traceback" not in stderr
    assert "hf_test_secret" not in stderr

@pytest.mark.parametrize("extra", ["cover", "cover-ref", "vision"])
def test_image_provisioning_is_rejected_without_enabling_downloads(monkeypatch, extra):
    monkeypatch.setenv("HF_HUB_OFFLINE", "1")
    monkeypatch.setenv("TRANSFORMERS_OFFLINE", "1")
    monkeypatch.setattr(model_readiness, "_download_hf_snapshot", lambda *args, **kwargs: pytest.fail("image download"))
    with pytest.raises(ValueError, match="ai-pic-studio"):
        model_readiness.provision(extra)
    import os
    assert os.environ["HF_HUB_OFFLINE"] == "1"
    assert os.environ["TRANSFORMERS_OFFLINE"] == "1"
