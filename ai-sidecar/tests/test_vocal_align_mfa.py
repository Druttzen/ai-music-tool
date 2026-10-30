"""Unit tests for MFA align helpers (no MFA binary required)."""

from ai_sidecar.vocal_align import mfa_bin_name, mfa_configured, mfa_ready


def test_mfa_configured_requires_model_and_dict(monkeypatch):
    monkeypatch.delenv("AIMC_MFA_MODEL", raising=False)
    monkeypatch.delenv("AIMC_MFA_DICT", raising=False)
    assert mfa_configured() is False
    monkeypatch.setenv("AIMC_MFA_MODEL", "english_mfa")
    assert mfa_configured() is False
    monkeypatch.setenv("AIMC_MFA_DICT", "english_mfa")
    assert mfa_configured() is True


def test_mfa_ready_requires_owned_binary(monkeypatch, tmp_path):
    monkeypatch.setenv("STUDIO_DATA_DIR", str(tmp_path / "studio"))
    monkeypatch.setattr("ai_sidecar.managed_tools.installed", lambda _tool: False)
    monkeypatch.setenv("AIMC_MFA_MODEL", "english_mfa")
    monkeypatch.setenv("AIMC_MFA_DICT", "english_mfa")
    monkeypatch.setenv("AIMC_MFA_BIN", "mfa-not-installed-xyz")
    assert mfa_ready() is False
    foreign = tmp_path / "other-app" / "mfa"
    foreign.parent.mkdir()
    foreign.write_text("foreign executable")
    monkeypatch.setenv("AIMC_MFA_BIN", str(foreign))
    assert mfa_ready() is False
    owned = tmp_path / "studio" / "tools" / "mfa" / "mfa"
    owned.parent.mkdir(parents=True)
    owned.write_text("private executable")
    monkeypatch.setenv("AIMC_MFA_BIN", str(owned))
    assert mfa_ready() is True
    assert mfa_bin_name() == str(owned)
