import asyncio
import json
import sys
import threading
import time
from types import ModuleType, SimpleNamespace

import pytest

from ai_sidecar.jobs import Job, JobManager, register
from ai_sidecar.model_readiness import addon_enabled, hf_model_cached, readiness
from ai_sidecar.model_resources import model_operation, require_free_vram
from ai_sidecar.vocal_ml_models import _diffsinger_argv, rvc_model_configured


def test_active_jobs_survive_ttl_and_finished_jobs_expire():
    manager = JobManager()
    manager._ttl_sec = 1
    running = Job("active", "test", status="running", created=0)
    queued = Job("queued", "test", created=0)
    fresh = Job("fresh", "test", status="done", created=0, finished=time.time())
    expired = Job("expired", "test", status="done", created=0, finished=1)
    manager._jobs = {job.job_id: job for job in [running, queued, fresh, expired]}
    manager.prune()
    assert set(manager._jobs) == {"active", "queued", "fresh"}


@pytest.mark.parametrize("fails", [False, True])
def test_terminal_jobs_release_uploads(fails):
    @register("regression.release")
    def runner(ctx):
        assert ctx.payload["raw"] == b"audio"
        if fails:
            raise RuntimeError("failed")
        return {"meta": {"ok": True}}
    manager = JobManager()
    if fails:
        with pytest.raises(RuntimeError):
            manager.run_inline("regression.release", {"raw": b"audio"})
        job = next(iter(manager._jobs.values()))
    else:
        job = manager.run_inline("regression.release", {"raw": b"audio"})
    assert job.payload == {}
    assert job.finished is not None


def test_queue_rejects_excess_bytes_and_queued_cancel_releases_them():
    @register("regression.queue")
    def runner(ctx):
        return {}
    manager = JobManager()
    manager._max_payload_bytes = 4
    _, job = manager._new_job("regression.queue", {"raw": b"1234"}, "test")
    with pytest.raises(RuntimeError, match="queue is full"):
        manager._new_job("regression.queue", {"raw": b"5"}, "test")
    manager.cancel(job.job_id)
    assert job.payload == {}
    assert job.finished
    manager._new_job("regression.queue", {"raw": b"1234"}, "test")


def test_disabled_addon_preserves_independent_sibling(tmp_path, monkeypatch):
    path = tmp_path / "disabled.json"
    path.write_text(json.dumps(["cover", "classify"]))
    monkeypatch.setenv("AIMC_DISABLED_EXTRAS_FILE", str(path))
    assert not addon_enabled("cover")
    assert not addon_enabled("genre")
    assert addon_enabled("cover-ref")
    assert addon_enabled("vocal_ml")


def test_missing_hf_shard_is_not_offline_ready(tmp_path):
    (tmp_path / "config.json").write_text("{}")
    (tmp_path / "model.safetensors.index.json").write_text(json.dumps({"weight_map": {"a": "one.safetensors", "b": "two.safetensors"}}))
    (tmp_path / "one.safetensors").write_bytes(b"weights")
    assert not hf_model_cached(str(tmp_path))
    (tmp_path / "two.safetensors").write_bytes(b"weights")
    assert hf_model_cached(str(tmp_path))


@pytest.mark.parametrize("disabled", [None, {}, "cover", 42, [42]])
def test_invalid_activation_data_never_enables_addons(tmp_path, monkeypatch, disabled):
    path = tmp_path / "disabled.json"
    path.write_text(json.dumps(disabled))
    monkeypatch.setenv("AIMC_DISABLED_EXTRAS_FILE", str(path))
    assert not addon_enabled("generate")


@pytest.mark.parametrize("index", [None, [], {"weight_map": {}}, {"weight_map": []},
                                  {"weight_map": {"a": None}}, {"weight_map": {"a": "../outside.bin"}},
                                  {"weight_map": {"a": "..\\outside.bin"}},
                                  {"weight_map": {"a": "/outside.bin"}},
                                  {"weight_map": {"a": "C:\\outside.bin"}}])
def test_invalid_model_index_is_not_ready(tmp_path, index):
    folder = tmp_path / "model"
    folder.mkdir()
    (tmp_path / "outside.bin").write_bytes(b"unrelated weights")
    (folder / "config.json").write_text("{}")
    (folder / "model.safetensors.index.json").write_text(json.dumps(index))
    assert not hf_model_cached(str(folder))


@pytest.mark.parametrize("index", [None, [], {"transformer": []}, {"tokenizer": ["transformers", "AutoTokenizer"]}])
def test_invalid_or_weightless_pipeline_is_not_ready(tmp_path, index):
    (tmp_path / "model_index.json").write_text(json.dumps(index))
    (tmp_path / "tokenizer").mkdir()
    assert not hf_model_cached(str(tmp_path))


def test_complete_pipeline_is_ready_and_empty_weights_require_repair(tmp_path):
    (tmp_path / "model_index.json").write_text(json.dumps({
        "transformer": ["diffusers", "FluxTransformer2DModel"],
        "tokenizer": ["transformers", "AutoTokenizer"],
    }))
    (tmp_path / "tokenizer").mkdir()
    transformer = tmp_path / "transformer"
    transformer.mkdir()
    weights = transformer / "model.safetensors"
    weights.write_bytes(b"cached weights")
    assert hf_model_cached(str(tmp_path))
    weights.write_bytes(b"")
    assert not hf_model_cached(str(tmp_path))


@pytest.mark.parametrize("model_name,slug,filename,size", [
    ("melband-clean", "melband-roformer-kimmel-ft2-bleedless", "clean.ckpt", 913101368),
    ("melband", "melband-roformer-kim-vocals", "standard.ckpt", 913106900),
])
def test_partial_melband_cache_only_offers_cached_model(tmp_path, monkeypatch, model_name, slug, filename, size):
    import importlib.machinery
    import os
    from pathlib import Path
    from ai_sidecar.model_readiness import melband_models_cached
    package = tmp_path / "package"
    (package / "data").mkdir(parents=True)
    (package / "data/melband_models.json").write_text(json.dumps({"models": {
        "melband-roformer-kimmel-ft2-bleedless": {"checkpoint": "clean.ckpt", "config": "clean.yaml"},
        "melband-roformer-kim-vocals": {"checkpoint": "standard.ckpt", "config": "standard.yaml"},
    }}))
    fake = ModuleType("mel_band_roformer")
    fake.__spec__ = importlib.machinery.ModuleSpec(fake.__name__, None, origin=str(package / "__init__.py"))
    monkeypatch.setitem(sys.modules, fake.__name__, fake)
    cache = tmp_path / "models"
    model = cache / slug
    model.mkdir(parents=True)
    (model / filename).write_bytes(b"weight placeholder")
    (model / filename.replace(".ckpt", ".yaml")).write_text("config")
    monkeypatch.setenv("MELBAND_ROFORMER_MODELS_PATH", str(cache))
    original_stat = Path.stat
    def stat(path, *args, **kwargs):
        original = original_stat(path, *args, **kwargs)
        if path == model / filename:
            fields = list(original)
            fields[6] = size
            return os.stat_result(fields)
        return original
    monkeypatch.setattr(Path, "stat", stat)
    expected = {name: name == model_name for name in ("melband-clean", "melband")}
    assert melband_models_cached() == expected
    state = readiness("stems-melband")
    assert state["runtimeReady"]
    assert state["offlineReady"]
    assert state["models"] == expected


def test_rvc_packages_without_model_are_not_ready(tmp_path, monkeypatch):
    monkeypatch.delenv("AIMC_RVC_API_URL", raising=False)
    monkeypatch.delenv("AIMC_RVC_MODELS_DIR", raising=False)
    monkeypatch.setenv("AIMC_RVC_MODEL", str(tmp_path / "missing.pth"))
    monkeypatch.setattr("ai_sidecar.vocal_ml_models.rvc_python_available", lambda: True)
    assert not rvc_model_configured()
    assert not readiness("rvc")["runtimeReady"]
    assert not readiness("rvc")["offlineReady"]


def test_diffsinger_json_argv_preserves_windows_paths(monkeypatch):
    argv = [r"C:\Program Files\Python\python.exe", r"F:\Voice Models\infer.py", "--voice", "Simon B"]
    monkeypatch.setenv("AIMC_DIFFSINGER_ARGV", json.dumps(argv))
    assert _diffsinger_argv() == argv
    monkeypatch.setenv("AIMC_DIFFSINGER_ARGV", '{"bad": true}')
    with pytest.raises(ValueError):
        _diffsinger_argv()


def test_diffsinger_legacy_quoted_paths(monkeypatch):
    monkeypatch.delenv("AIMC_DIFFSINGER_ARGV", raising=False)
    monkeypatch.setenv("AIMC_DIFFSINGER_CMD", '"C:/Program Files/Python/python.exe" "F:/Voice Models/infer.py" --voice "Simon B"')
    assert _diffsinger_argv() == ["C:/Program Files/Python/python.exe", "F:/Voice Models/infer.py", "--voice", "Simon B"]


def test_direct_models_share_lock_and_release_cache(monkeypatch):
    fake = ModuleType("ai_sidecar.musicgen")
    fake._MODEL = object()
    monkeypatch.setitem(sys.modules, "ai_sidecar.musicgen", fake)
    entered = threading.Event()
    release = threading.Event()
    second = threading.Event()
    @model_operation()
    def first():
        entered.set()
        release.wait(2)
    @model_operation()
    def next_model():
        second.set()
    a = threading.Thread(target=first)
    b = threading.Thread(target=next_model)
    a.start()
    assert entered.wait(1)
    b.start()
    assert not second.wait(.05)
    release.set()
    a.join(2)
    b.join(2)
    assert second.is_set()
    assert fake._MODEL is None


def test_gpu_admission_rejects_external_memory_without_killing_process(monkeypatch):
    fake = SimpleNamespace(cuda=SimpleNamespace(is_available=lambda: True, mem_get_info=lambda: (128 * 1024 ** 2, 12 * 1024 ** 3)))
    monkeypatch.setitem(sys.modules, "torch", fake)
    with pytest.raises(RuntimeError, match="Pause another local engine"):
        require_free_vram("cuda", 2)




def test_cors_exposes_vocal_urls_and_generation_metadata():
    from fastapi.testclient import TestClient
    from ai_sidecar.main import app
    for origin in ("http://localhost:3000", "https://tauri.localhost", "tauri://localhost"):
        response = TestClient(app).get("/health", headers={"Origin": origin})
        exposed = response.headers["access-control-expose-headers"].lower()
        assert "x-vocal-transform-vocals-url" in exposed
        assert "x-vocal-transform-has-remix" in exposed
        assert "x-musicgen-model" in exposed
