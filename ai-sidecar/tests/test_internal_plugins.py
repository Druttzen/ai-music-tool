import json
from pathlib import Path
import pytest
from ai_sidecar.internal_plugins import activate, active_plugin, plugin_root, enforce_internal_integrations, extract_source
from ai_sidecar.acestep_bridge import configure_internal_acestep, acestep_api_url, acestep_api_key

def test_external_ace_is_ignored(tmp_path, monkeypatch):
    monkeypatch.setattr("ai_sidecar.acestep_bridge._PLUGIN_URL", "")
    monkeypatch.setattr("ai_sidecar.acestep_bridge._PLUGIN_KEY", "")
    monkeypatch.setenv("STUDIO_DATA_DIR", str(tmp_path))
    monkeypatch.setenv("AIMC_ACESTEP_API_URL", "http://127.0.0.1:8001")
    configure_internal_acestep()
    assert acestep_api_url() == ""
    activate("acestep")
    configure_internal_acestep()
    assert acestep_api_url().startswith("http://127.0.0.1:")
    assert acestep_api_url() != "http://127.0.0.1:8001"
    assert len(acestep_api_key()) >= 32

def test_plugins_require_app_owned_manifest(tmp_path, monkeypatch):
    monkeypatch.setenv("STUDIO_DATA_DIR", str(tmp_path))
    assert active_plugin("acestep") is None
    activate("acestep")
    root = plugin_root("acestep")
    assert active_plugin("acestep") == root
    (root / "plugin.json").write_text(json.dumps({"id": "acestep", "kind": "standalone"}))
    assert active_plugin("acestep") is None
    with pytest.raises(ValueError):
        plugin_root("../outside")

def test_external_vocal_services_and_commands_removed(tmp_path, monkeypatch):
    monkeypatch.setenv("STUDIO_DATA_DIR", str(tmp_path))
    for key in ("AIMC_RVC_API_URL", "AIMC_DIFFSINGER_URL", "AIMC_DIFFSINGER_CMD", "AIMC_DIFFSINGER_PYTHON"):
        monkeypatch.setenv(key, "external")
    monkeypatch.setenv("AIMC_DIFFSINGER_ROOT", str(tmp_path.parent / "outside"))
    enforce_internal_integrations()
    import os
    assert not os.environ.get("AIMC_RVC_API_URL")
    assert not os.environ.get("AIMC_DIFFSINGER_CMD")
    assert not os.environ.get("AIMC_DIFFSINGER_ROOT")

def test_source_requires_pinned_checksum(tmp_path):
    archive = tmp_path / "bad.zip"
    archive.write_bytes(b"unverified source")
    with pytest.raises(RuntimeError, match="checksum"):
        extract_source(archive, tmp_path / "source")


@pytest.mark.parametrize("manifest", [None, [], "invalid", 42])
def test_damaged_plugin_manifest_is_inactive(tmp_path, monkeypatch, manifest):
    monkeypatch.setenv("STUDIO_DATA_DIR", str(tmp_path))
    root = plugin_root("acestep")
    root.mkdir(parents=True)
    (root / "plugin.json").write_text(json.dumps(manifest), encoding="utf-8")
    assert active_plugin("acestep") is None


def test_failed_acestep_refresh_deactivates_and_keeps_cached_data(tmp_path, monkeypatch):
    from ai_sidecar import internal_plugins as plugins
    monkeypatch.setenv("STUDIO_DATA_DIR", str(tmp_path))
    activate("acestep")
    root = plugin_root("acestep")
    source = root / "source"
    source.mkdir()
    (source / ".studio-source-verified").write_text(plugins.ACE_SHA256)
    (source / "pyproject.toml").write_text("[project]")
    (root / "source.zip").write_bytes(b"cached archive")
    checkpoint = source / "checkpoints" / "voice.bin"
    checkpoint.parent.mkdir()
    checkpoint.write_bytes(b"cached weights")
    def fail(*args):
        raise RuntimeError("engine install failed")
    monkeypatch.setattr(plugins, "run", fail)
    with pytest.raises(RuntimeError, match="engine install failed"):
        plugins.install_acestep()
    assert active_plugin("acestep") is None
    assert checkpoint.read_bytes() == b"cached weights"



def test_offline_plugin_only_allows_loopback_network(monkeypatch):
    import socket
    from ai_sidecar.acestep_plugin_host import loopback, restrict_network
    assert loopback("127.0.0.1") and loopback("::1") and loopback("localhost")
    assert not loopback("example.com") and not loopback("8.8.8.8")
    # Register originals with monkeypatch so all process-global changes are restored.
    monkeypatch.setattr(socket, "getaddrinfo", socket.getaddrinfo)
    monkeypatch.setattr(socket.socket, "connect", socket.socket.connect)
    monkeypatch.setattr(socket.socket, "connect_ex", socket.socket.connect_ex)
    restrict_network()
    with pytest.raises(OSError, match="external network"):
        socket.getaddrinfo("example.com", 443)
    assert socket.getaddrinfo("localhost", 12345)
    with socket.socket() as sock:
        with pytest.raises(OSError, match="external network"):
            sock.connect(("8.8.8.8", 443))

def test_canvas_plugin_belongs_to_picture_studio(tmp_path, monkeypatch):
    monkeypatch.setenv("STUDIO_DATA_DIR", str(tmp_path))
    with pytest.raises(ValueError):
        plugin_root("canvas")
    with pytest.raises(ValueError):
        activate("canvas")
    assert not (tmp_path / "addons" / "canvas").exists()
