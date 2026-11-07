"""Both offered Mel-Band models can be prepared without inference downloads."""
import hashlib
import io
import sys
from types import SimpleNamespace

import pytest

from ai_sidecar import stems_melband as stems


def _fake_model_package(monkeypatch, cache):
    entries = {
        stems._CLEAN_MODEL: SimpleNamespace(slug=stems._CLEAN_MODEL,
            checkpoint="kimmel_unwa_ft2_bleedless.ckpt", config="config_kimmel_unwa_ft.yaml"),
        stems._DEFAULT_MODEL: SimpleNamespace(slug=stems._DEFAULT_MODEL,
            checkpoint="MelBandRoformer.ckpt", config="config_vocals_mel_band_roformer.yaml"),
    }
    def forbidden(*args, **kwargs):
        pytest.fail("Pinned models must not use the dependency's mutable downloader")
    monkeypatch.setitem(sys.modules, "mel_band_roformer", SimpleNamespace(ensure_model_assets=forbidden))
    monkeypatch.setitem(sys.modules, "mel_band_roformer.model_registry", SimpleNamespace(MODEL_REGISTRY=entries))
    monkeypatch.setitem(sys.modules, "mel_band_roformer.download", SimpleNamespace(
        models_search_dirs=lambda: [cache], _expected_checksum=forbidden))
    return entries


def test_repair_downloads_missing_standard_and_preserves_verified_clean_model(tmp_path, monkeypatch):
    import urllib.request
    entries = _fake_model_package(monkeypatch, tmp_path)
    clean_files = {name: ("clean " + name).encode() for name in stems._CLEAN_HASHES}
    standard_files = {name: ("standard " + name).encode() for name in stems._STANDARD_HASHES}
    monkeypatch.setattr(stems, "_CLEAN_HASHES", {name: hashlib.sha256(data).hexdigest() for name, data in clean_files.items()})
    monkeypatch.setattr(stems, "_STANDARD_HASHES", {name: hashlib.sha256(data).hexdigest() for name, data in standard_files.items()})
    clean = tmp_path / stems._CLEAN_MODEL
    clean.mkdir()
    for name, data in clean_files.items():
        (clean / name).write_bytes(data)
    before = {path.name: (path.read_bytes(), path.stat().st_mtime_ns) for path in clean.iterdir()}
    downloads = []
    def fetch(url, **kwargs):
        downloads.append(url)
        return io.BytesIO(standard_files[url.rsplit("/", 1)[1]])
    monkeypatch.setattr(urllib.request, "urlopen", fetch)
    stems.provision_melband_models()
    assert downloads == list(stems._STANDARD_ASSET_URLS.values())
    assert {path.name: (path.read_bytes(), path.stat().st_mtime_ns) for path in clean.iterdir()} == before
    for name, data in standard_files.items():
        assert (tmp_path / stems._DEFAULT_MODEL / name).read_bytes() == data
    # A second setup is completely offline and reuses both verified models.
    downloads.clear()
    stems.provision_melband_models()
    assert not downloads
    for model_id, entry in entries.items():
        assert stems._ensure_model_assets(model_id) == (tmp_path / model_id / entry.checkpoint,
                                                       tmp_path / model_id / entry.config)


def test_legacy_clean_only_provision_does_not_download_standard(monkeypatch):
    calls = []
    def prepare(model_id, **kwargs):
        calls.append((model_id, kwargs))
        return "checkpoint", "config"
    monkeypatch.setattr(stems, "_ensure_model_assets", prepare)
    stems.provision_melband_models(clean_only=True)
    assert calls == [(stems._CLEAN_MODEL, {"download_missing": True})]


@pytest.mark.parametrize("model_id", [stems._CLEAN_MODEL, stems._DEFAULT_MODEL])
def test_missing_advertised_model_never_downloads_during_inference(tmp_path, monkeypatch, model_id):
    _fake_model_package(monkeypatch, tmp_path)
    with pytest.raises(RuntimeError, match="not cached locally"):
        stems._ensure_model_assets(model_id)
    assert list(tmp_path.iterdir()) == []


def test_standard_config_is_verified_without_dependency_checksum_entry(tmp_path, monkeypatch):
    entries = _fake_model_package(monkeypatch, tmp_path)
    model_id = stems._DEFAULT_MODEL
    entry = entries[model_id]
    target = tmp_path / model_id
    target.mkdir()
    (target / entry.checkpoint).write_bytes(b"weights")
    (target / entry.config).write_bytes(b"corrupt config")
    monkeypatch.setattr(stems, "_STANDARD_HASHES", {
        entry.checkpoint: hashlib.sha256(b"weights").hexdigest(),
        entry.config: hashlib.sha256(b"verified config").hexdigest(),
    })
    with pytest.raises(RuntimeError, match="integrity check failed: config"):
        stems._ensure_model_assets(model_id)


def test_failed_standard_download_preserves_existing_model(tmp_path, monkeypatch):
    import urllib.request
    target = tmp_path / stems._DEFAULT_MODEL
    target.mkdir()
    checkpoint = target / "MelBandRoformer.ckpt"
    checkpoint.write_bytes(b"previous model")
    monkeypatch.setattr(urllib.request, "urlopen", lambda *args, **kwargs: io.BytesIO(b"incomplete download"))
    with pytest.raises(RuntimeError, match="integrity check"):
        stems._download_model_assets(tmp_path, stems._DEFAULT_MODEL)
    assert checkpoint.read_bytes() == b"previous model"
    assert list(target.iterdir()) == [checkpoint]


def test_same_size_corrupt_cache_requires_model_only_repair(tmp_path, monkeypatch):
    import urllib.request
    entries = _fake_model_package(monkeypatch, tmp_path)
    expected_bytes = {}
    for model_id, attribute in ((stems._CLEAN_MODEL, "_CLEAN_HASHES"),
                                (stems._DEFAULT_MODEL, "_STANDARD_HASHES")):
        files = {name: ("verified " + name).encode() for name in getattr(stems, attribute)}
        expected_bytes.update(files)
        monkeypatch.setattr(stems, attribute, {name: hashlib.sha256(data).hexdigest() for name, data in files.items()})
        target = tmp_path / model_id
        target.mkdir()
        for name, data in files.items():
            (target / name).write_bytes(data)
    assert stems.melband_models_verified()
    config = tmp_path / stems._DEFAULT_MODEL / entries[stems._DEFAULT_MODEL].config
    original = config.read_bytes()
    config.write_bytes(b"X" * len(original))
    assert config.stat().st_size == len(original)
    assert not stems.melband_models_verified()
    downloads = []
    def fetch(url, **kwargs):
        downloads.append(url)
        return io.BytesIO(expected_bytes[url.rsplit("/", 1)[1]])
    monkeypatch.setattr(urllib.request, "urlopen", fetch)
    stems.provision_melband_models()
    assert downloads == [stems._STANDARD_ASSET_URLS[config.name]]
    assert stems.melband_models_verified()
