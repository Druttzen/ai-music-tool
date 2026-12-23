//! User-data sidecar layout for packaged Studio extras installs.
//!
//! Layout under `{install}/data/sidecar/` (see `app_layout`):
//! - `runtime/` — embeddable CPython (Windows packaged) + site-packages
//! - `pkg/` — installable ai-music-sidecar sources (from bundle resources or checkout)
//! - `.venv/` — legacy writable venv (checkout / older installs)
//! - `version.txt` — package version stamp for pkg refresh
//! - `cache/` — HF / Torch / pip / Mel-Band / transformers
//! - `tmp/` — TEMP / TMP / TMPDIR for sidecar jobs

use std::collections::HashMap;
use std::ffi::OsString;
use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::process::Command;
#[cfg(not(windows))]
use std::process::Stdio;
use std::time::Duration;

use serde_json;
use tauri::{AppHandle, Manager};

use crate::app_layout;
use crate::process_progress::{
    apply_create_no_window, emit_install_progress, parse_pip_progress_bytes, run_command_streaming,
};
use crate::python_embed::{
    ensure_embed_runtime, has_bundled_python_embed, resolve_user_python, write_runtime_readme,
};
use crate::sidecar_manager::resolve_sidecar_dir;

const PACKAGE_VERSION: &str = env!("CARGO_PKG_VERSION");

pub fn user_sidecar_root(app: &AppHandle) -> Result<PathBuf, String> {
    app_layout::sidecar_dir(Some(app))
}

/// Fallback when AppHandle is unavailable (tests / early spawn).
pub fn user_sidecar_root_fallback() -> Option<PathBuf> {
    app_layout::sidecar_dir(None)
        .ok()
        .or_else(app_layout::legacy_appdata_sidecar_root)
}

/// Prefer the colocated runtime/venv. Do not keep spawning from legacy AppData.
pub fn user_sidecar_runtime_root(app: &AppHandle) -> Result<PathBuf, String> {
    let primary = user_sidecar_root(app)?;
    if user_venv_python(&primary).is_some() {
        return Ok(primary);
    }
    // One-time: if primary has no Python yet but legacy AppData does, prefer primary
    // (bootstrap will create runtime there). Never spawn from foreign PATH Python.
    let _ = app_layout::legacy_appdata_sidecar_root();
    Ok(primary)
}

pub fn user_pkg_dir(root: &Path) -> PathBuf {
    root.join("pkg")
}

pub fn user_venv_dir(root: &Path) -> PathBuf {
    root.join(".venv")
}

pub fn user_runtime_dir(root: &Path) -> PathBuf {
    crate::python_embed::user_runtime_dir(root)
}

pub fn user_cache_dir(root: &Path) -> PathBuf {
    root.join("cache")
}

pub fn user_tmp_dir(root: &Path) -> PathBuf {
    root.join("tmp")
}

/// Create HF/Torch/pip/Mel-Band/tmp dirs under a sidecar root.
pub fn ensure_runtime_cache_dirs(root: &Path) {
    let cache = user_cache_dir(root);
    for dir in [
        cache.join("huggingface"),
        cache.join("torch"),
        cache.join("pip"),
        cache.join("melband"),
        cache.join("transformers"),
        user_tmp_dir(root),
    ] {
        let _ = fs::create_dir_all(&dir);
    }
}

/// Env vars that force model/pip/temp downloads into `{sidecar_root}/cache|tmp`.
pub fn runtime_cache_env_map(root: &Path) -> HashMap<String, OsString> {
    ensure_runtime_cache_dirs(root);
    let cache = user_cache_dir(root);
    let hf = cache.join("huggingface");
    let torch = cache.join("torch");
    let pip = cache.join("pip");
    let melband = cache.join("melband");
    let transformers = cache.join("transformers");
    let tmp = user_tmp_dir(root);
    HashMap::from([
        ("PYTHONUTF8".into(), OsString::from("1")),
        ("PYTHONIOENCODING".into(), OsString::from("utf-8")),
        ("PYTHONUNBUFFERED".into(), OsString::from("1")),
        ("PYTHONNOUSERSITE".into(), OsString::from("1")),
        ("PIP_CONFIG_FILE".into(), OsString::from(if cfg!(windows) { "NUL" } else { "/dev/null" })),
        ("STUDIO_DATA_DIR".into(), root.parent().unwrap_or(root).as_os_str().to_os_string()),
        ("AIMC_DISABLED_EXTRAS_FILE".into(), root.join("disabled-extras.json").into_os_string()),
        ("HF_HOME".into(), hf.as_os_str().to_os_string()),
        ("HF_HUB_CACHE".into(), hf.as_os_str().to_os_string()),
        ("HF_TOKEN_PATH".into(), hf.join("token").into_os_string()),
        (
            "TRANSFORMERS_CACHE".into(),
            transformers.as_os_str().to_os_string(),
        ),
        ("TORCH_HOME".into(), torch.as_os_str().to_os_string()),
        ("PIP_CACHE_DIR".into(), pip.as_os_str().to_os_string()),
        (
            "MELBAND_ROFORMER_MODELS_PATH".into(),
            melband.as_os_str().to_os_string(),
        ),
        ("TEMP".into(), tmp.as_os_str().to_os_string()),
        ("TMP".into(), tmp.as_os_str().to_os_string()),
        ("TMPDIR".into(), tmp.as_os_str().to_os_string()),
    ])
}

/// Apply cache/tmp env to a `std::process::Command`.
pub fn apply_runtime_cache_env(cmd: &mut Command, root: &Path) {
    let explicit_python_path = cmd.get_envs().any(|(key, value)| key == "PYTHONPATH" && value.is_some());
    if !explicit_python_path { cmd.env_remove("PYTHONPATH"); }
    let inherited: Vec<_> = std::env::vars_os().map(|(key, _)| key)
        .chain(cmd.get_envs().map(|(key, _)| key.to_os_string()))
        .filter(|key| {
            let name = key.to_string_lossy();
            name.starts_with("PIP_") || name.starts_with("CONDA_") || name.starts_with("MAMBA_")
        }).collect();
    for key in inherited { cmd.env_remove(key); }
    for key in ["PYTHONHOME", "PYTHONUSERBASE", "PYTHONSTARTUP", "CONDARC"] {
        cmd.env_remove(key);
    }
    for (key, value) in runtime_cache_env_map(root) {
        cmd.env(key, value);
    }
    if user_cache_dir(root).join("huggingface").join("token").is_file() {
        // An account connected in Studio takes precedence over ambient credentials.
        // Let Hugging Face read the app-owned file without copying its secret here.
        cmd.env_remove("HF_TOKEN")
            .env_remove("HUGGING_FACE_HUB_TOKEN")
            .env("HF_HUB_DISABLE_IMPLICIT_TOKEN", "0");
    }
}

/// Checkout / tauri:dev cache root: `{STUDIO_DATA_DIR}/sidecar` when set, else `ai-sidecar/`.
pub fn checkout_sidecar_cache_root(sidecar_dir: &Path) -> PathBuf {
    if let Ok(raw) = std::env::var("STUDIO_DATA_DIR") {
        let trimmed = raw.trim();
        if !trimmed.is_empty() {
            return PathBuf::from(trimmed).join("sidecar");
        }
    }
    sidecar_dir.to_path_buf()
}

pub fn user_venv_python(root: &Path) -> Option<PathBuf> {
    resolve_user_python(root)
}

pub fn user_sidecar_version_stamp(root: &Path) -> Option<String> {
    if let Ok(raw) = fs::read_to_string(root.join("version.txt")) {
        let trimmed = raw.trim();
        if !trimmed.is_empty() {
            return Some(trimmed.to_string());
        }
    }
    let raw = fs::read_to_string(root.join("state.json")).ok()?;
    let value: serde_json::Value = serde_json::from_str(&raw).ok()?;
    value
        .get("packageVersion")
        .or_else(|| value.get("package_version"))
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(ToString::to_string)
}

pub fn user_sidecar_stamp_matches_package(root: &Path) -> bool {
    user_sidecar_version_stamp(root).as_deref() == Some(PACKAGE_VERSION)
}

/// Windows `py` launcher version flag. Must be one argv token (`-3.10`), never `py - 3.10`.
pub fn py_launcher_version_flag(version: &str) -> String {
    format!("-{version}")
}

/// Prefer system Python 3.12 → 3.11 → 3.10 (checkout / non-Windows only).
/// Packaged Windows Studio uses bundled embeddable CPython instead.
pub fn find_system_python_310_312() -> Option<PathBuf> {
    #[cfg(windows)]
    {
        // py launcher needs a single `-3.10` flag — `py - 3.10` opens the default REPL.
        for v in ["3.12", "3.11", "3.10"] {
            let flag = py_launcher_version_flag(v);
            let mut cmd = Command::new("py");
            cmd.args([&flag, "-c", "import sys; print(sys.executable)"]);
            apply_create_no_window(&mut cmd);
            if let Ok(out) = cmd.output() {
                if out.status.success() {
                    let path = String::from_utf8_lossy(&out.stdout).trim().to_string();
                    if !path.is_empty() && Path::new(&path).is_file() {
                        return Some(PathBuf::from(path));
                    }
                }
            }
        }
        // Fallback when `py` is missing but a versioned install is on PATH / common layout.
        for name in ["python3.12", "python3.11", "python3.10"] {
            if let Some(p) = resolve_windows_python_exe(name) {
                return Some(p);
            }
        }
    }

    #[cfg(not(windows))]
    {
        for name in ["python3.12", "python3.11", "python3.10"] {
            let mut cmd = Command::new(name);
            cmd.arg("--version")
                .stdout(Stdio::null())
                .stderr(Stdio::null());
            apply_create_no_window(&mut cmd);
            if cmd
                .status()
                .map(|s| s.success())
                .unwrap_or(false)
            {
                return Some(PathBuf::from(name));
            }
        }
    }

    None
}

#[cfg(windows)]
fn resolve_windows_python_exe(name: &str) -> Option<PathBuf> {
    let mut cmd = Command::new("where");
    cmd.arg(name);
    apply_create_no_window(&mut cmd);
    if let Ok(out) = cmd.output() {
        if out.status.success() {
            let first = String::from_utf8_lossy(&out.stdout)
                .lines()
                .next()
                .unwrap_or("")
                .trim()
                .to_string();
            if !first.is_empty() && Path::new(&first).is_file() {
                return Some(PathBuf::from(first));
            }
        }
    }
    None
}

/// Locate shipped or checkout package sources (`pyproject.toml` + `ai_sidecar/`).
pub fn resolve_package_source(app: Option<&AppHandle>) -> Option<PathBuf> {
    if let Some(handle) = app {
        if let Ok(resource_dir) = handle.path().resource_dir() {
            for candidate in [
                resource_dir.join("resources/ai-sidecar"),
                resource_dir.join("ai-sidecar"),
            ] {
                if package_source_ok(&candidate) {
                    return Some(candidate);
                }
            }
        }
    }

    // Dev / contributor: repo ai-sidecar next to checkout.
    if let Some(checkout) = resolve_sidecar_dir() {
        if package_source_ok(&checkout) {
            return Some(checkout);
        }
    }

    // Build-tree resources (dev without packaging).
    let manifest_res = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("resources/ai-sidecar");
    if package_source_ok(&manifest_res) {
        return Some(manifest_res);
    }

    None
}

pub fn package_source_ok(dir: &Path) -> bool {
    dir.join("pyproject.toml").is_file() && dir.join("ai_sidecar/main.py").is_file()
}

fn copy_dir_recursive(src: &Path, dst: &Path) -> Result<(), String> {
    fs::create_dir_all(dst).map_err(|e| format!("mkdir {}: {e}", dst.display()))?;
    for entry in fs::read_dir(src).map_err(|e| format!("read_dir {}: {e}", src.display()))? {
        let entry = entry.map_err(|e| format!("read_dir entry: {e}"))?;
        let ty = entry.file_type().map_err(|e| format!("file_type: {e}"))?;
        let from = entry.path();
        let to = dst.join(entry.file_name());
        if ty.is_symlink() {
            continue;
        }
        if ty.is_dir() {
            // Skip heavy / non-package dirs if present in checkout copies.
            let name = entry.file_name();
            let name = name.to_string_lossy();
            if matches!(
                name.as_ref(),
                ".venv"
                    | "__pycache__"
                    | ".pytest_cache"
                    | "dist"
                    | "build"
                    | ".ruff_cache"
                    | "tests"
                    | ".artifacts"
            ) {
                continue;
            }
            copy_dir_recursive(&from, &to)?;
        } else if ty.is_file() {
            fs::copy(&from, &to).map_err(|e| format!("copy {} → {}: {e}", from.display(), to.display()))?;
        }
    }
    Ok(())
}

/// Overlay package sources onto `pkg/`. Never wipe a live directory (Windows file locks).
pub fn ensure_user_sidecar_pkg(app: &AppHandle) -> Result<PathBuf, String> {
    let root = user_sidecar_root(app)?;
    fs::create_dir_all(&root).map_err(|e| format!("mkdir {}: {e}", root.display()))?;
    let pkg = user_pkg_dir(&root);
    let stamp = root.join("version.txt");

    let source = resolve_package_source(Some(app))
        .ok_or_else(|| "ai-sidecar package source not found (bundle resources or checkout)".to_string())?;

    match copy_dir_recursive(&source, &pkg) {
        Ok(()) => {
            if !package_source_ok(&pkg) {
                return Err(format!(
                    "copied package incomplete from {} (need pyproject.toml + ai_sidecar/main.py)",
                    source.display()
                ));
            }
            fs::write(&stamp, PACKAGE_VERSION).map_err(|e| format!("write version stamp: {e}"))?;
            Ok(pkg)
        }
        Err(err) if package_source_ok(&pkg) => {
            // Keep the last working sources if a copy is locked; spawn can still proceed.
            let _ = err;
            Ok(pkg)
        }
        Err(err) => Err(err),
    }
}

pub fn bootstrap_user_venv(app: &AppHandle) -> Result<PathBuf, String> {
    let root = user_sidecar_root(app)?;
    if let Some(existing) = user_venv_python(&root) {
        let _ = ensure_user_sidecar_pkg(app)?;
        // Older installs may lack decoder support or the managed voice
        // config reader. Provision these small base dependencies once.
        let mut check = Command::new(&existing);
        check.args(["-c", "import av, yaml"]).current_dir(&root);
        apply_runtime_cache_env(&mut check, &root);
        apply_create_no_window(&mut check);
        let available = check.output().map_err(|e| e.to_string())?.status.success();
        if !available {
            run_pip(&existing, &["install", "av>=10.0", "pyyaml>=6"], &root)?;
        }
        return Ok(existing);
    }

    let pkg = ensure_user_sidecar_pkg(app)?;
    let cache = user_cache_dir(&root);
    fs::create_dir_all(&cache).map_err(|e| format!("mkdir cache: {e}"))?;

    // Packaged Windows: unpack bundled embeddable CPython (no PATH / py launcher).
    if has_bundled_python_embed(Some(app)) {
        let py = ensure_embed_runtime(app, &root)?;
        let _ = write_runtime_readme(user_runtime_dir(&root).as_path());
        run_pip(&py, &["install", "--upgrade", "pip"], &root)?;
        install_sidecar_pkg_editable(&py, &root, &pkg, None, false, None)?;
        return Ok(py);
    }

    Err("Bundled app-owned Python is missing. Repair or rebuild Studio with npm run fetch:python-embed; system Python is not used.".into())
}

/// Hatchling + editables must live in the user runtime before `pip install -e`.
pub const SIDECAR_BUILD_BACKEND_PACKAGES: &[&str] = &["hatchling", "editables", "setuptools", "wheel"];

/// Args for an editable install of the local sidecar package (`pkg` or `pkg[extra]`).
pub fn pip_editable_pkg_args(pkg: &Path, extra: Option<&str>, upgrade: bool) -> Vec<String> {
    let req = match extra {
        Some(spec) if !spec.is_empty() => format!("{}[{spec}]", pkg.display()),
        _ => pkg.display().to_string(),
    };
    let mut args = vec!["install".to_string()];
    if upgrade {
        args.push("-U".to_string());
    }
    args.push("-e".to_string());
    args.push(req);
    args
}

/// Install hatchling/editables into the embed runtime so pip 26 can import hatchling.build.
pub fn ensure_sidecar_build_backend(
    python: &Path,
    root: &Path,
    progress: Option<(&AppHandle, &str)>,
) -> Result<String, String> {
    let mut args = vec!["install", "-U"];
    args.extend_from_slice(SIDECAR_BUILD_BACKEND_PACKAGES);
    run_pip_with_progress(python, &args, root, progress)
}

/// Editable-install the sidecar package (and optional extra) after the build backend is present.
pub fn install_sidecar_pkg_editable(
    python: &Path,
    root: &Path,
    pkg: &Path,
    extra: Option<&str>,
    upgrade: bool,
    progress: Option<(&AppHandle, &str)>,
) -> Result<String, String> {
    let backend_log = ensure_sidecar_build_backend(python, root, progress)?;
    let args = pip_editable_pkg_args(pkg, extra, upgrade);
    let refs: Vec<&str> = args.iter().map(String::as_str).collect();
    let pkg_log = run_pip_with_progress(python, &refs, root, progress)?;
    Ok(format!("{backend_log}\n{pkg_log}"))
}

pub fn run_pip(python: &Path, args: &[&str], root: &Path) -> Result<String, String> {
    run_pip_with_progress(python, args, root, None)
}

/// CPython's embedded `_pth` ignores pip's isolated-build PYTHONPATH overlay.
/// Use the explicitly installed build backends in this runtime instead.
fn pip_runtime_args(args: &[&str], embedded: bool) -> Vec<String> {
    let mut out: Vec<String> = args.iter().map(|arg| arg.to_string()).collect();
    if embedded && args.first() == Some(&"install") && !args.contains(&"--no-build-isolation") {
        out.insert(1, "--no-build-isolation".to_string());
    }
    out
}

pub fn run_pip_with_progress(
    python: &Path,
    args: &[&str],
    root: &Path,
    progress: Option<(&AppHandle, &str)>,
) -> Result<String, String> {
    let mut cmd = Command::new(python);
    cmd.arg("-m").arg("pip");
    let embedded = python.parent().is_some_and(|dir| dir.join("python312._pth").is_file());
    for a in pip_runtime_args(args, embedded) {
        cmd.arg(a);
    }
    apply_runtime_cache_env(&mut cmd, root);
    apply_create_no_window(&mut cmd);
    cmd.env("PIP_DISABLE_PIP_VERSION_CHECK", "1")
        .env("PYTHONUNBUFFERED", "1")
        .env("PIP_PROGRESS_BAR", "on")
        .current_dir(root);

    let output = run_command_streaming(cmd, Duration::from_secs(20 * 60), |line| {
        if let Some((app, extra_id)) = progress {
            emit_install_progress(
                app,
                extra_id,
                "log",
                Some(line),
                parse_pip_progress_bytes(line),
            );
        }
    })?;
    let stdout = String::from_utf8_lossy(&output.stdout);
    let stderr = String::from_utf8_lossy(&output.stderr);
    let combined = format!("{stdout}{stderr}");
    if output.status.success() {
        Ok(combined)
    } else {
        let tail: String = combined
            .lines()
            .rev()
            .take(16)
            .collect::<Vec<_>>()
            .into_iter()
            .rev()
            .collect::<Vec<_>>()
            .join("\n");
        Err(if tail.is_empty() {
            format!("pip failed (exit {})", output.status)
        } else {
            tail
        })
    }
}

pub fn pip_extra_spec(extra_id: &str) -> Option<&'static str> {
    match extra_id.trim().to_ascii_lowercase().as_str() {
        "stems" => Some("stems"),
        "stems-melband" | "stems_melband" | "melband" => Some("stems-melband"),
        "generate" => Some("generate"),
        "acestep" | "acest" => Some("acestep"),
        "classify" | "genre" => Some("classify"),
        "vocal" | "vocal_ml" => Some("vocal"),
        "vocal-ml" => Some("vocal-ml"),
        "vocal-rvc" | "rvc" => Some("vocal-rvc"),
        "mfa" | "mfa-align" => Some("mfa"),
        "diffsinger" => Some("diffsinger"),
        "java" => Some("java"),
        "ffmpeg" => Some("ffmpeg"),
        _ => None,
    }
}

const INSTALLED_EXTRAS_FILE: &str = "installed-extras.json";

fn disabled_extras(root: &Path) -> Vec<String> {
    fs::read_to_string(root.join("disabled-extras.json"))
        .ok().and_then(|raw| serde_json::from_str(raw.trim_start_matches('\u{feff}')).ok())
        .unwrap_or_default()
}

fn set_extra_enabled(root: &Path, id: &str, enabled: bool) -> Result<(), String> {
    let mut disabled = disabled_extras(root);
    disabled.retain(|value| value != id);
    if !enabled { disabled.push(id.to_string()); }
    disabled.sort();
    disabled.dedup();
    let mut file = tempfile::NamedTempFile::new_in(root).map_err(|e| e.to_string())?;
    file.write_all(&serde_json::to_vec_pretty(&disabled).map_err(|e| e.to_string())?).map_err(|e| e.to_string())?;
    file.as_file().sync_all().map_err(|e| e.to_string())?;
    file.persist(root.join("disabled-extras.json")).map_err(|e| e.to_string())?;
    Ok(())
}

pub(crate) fn deactivate_tracked_extra(app: &AppHandle, id: &str) -> Result<(), String> {
    let root = user_sidecar_root(app)?;
    set_extra_enabled(&root, id, false)?;
    remove_installed_extra(app, id);
    Ok(())
}

fn installed_extras_path(app: &AppHandle) -> Result<PathBuf, String> {
    Ok(user_sidecar_root(app)?.join(INSTALLED_EXTRAS_FILE))
}

#[cfg(test)]
pub(crate) fn last_extra_from_state_json(raw: &str) -> Option<String> {
    let value: serde_json::Value = serde_json::from_str(raw).ok()?;
    let id = value
        .get("lastExtra")
        .or_else(|| value.get("last_extra"))
        .and_then(|v| v.as_str())?
        .trim();
    if id.is_empty() {
        return None;
    }
    pip_extra_spec(id).map(str::to_string)
}

pub fn load_installed_extras(app: &AppHandle) -> Vec<String> {
    let mut ids = Vec::new();
    if let Ok(path) = installed_extras_path(app) {
        if let Ok(raw) = fs::read_to_string(path) {
            // PowerShell Set-Content may write a UTF-8 BOM; serde_json rejects it.
            let trimmed = raw.trim_start_matches('\u{feff}');
            ids = serde_json::from_str::<Vec<String>>(trimmed)
                .unwrap_or_default()
                .into_iter()
                .filter_map(|id| pip_extra_spec(&id).map(str::to_string))
                .collect();
        }
    }
    // Do not merge state.json lastExtra here — that re-adds phantom Uninstall
    // targets after a real uninstall (lastExtra is install history, not inventory).
    if let Ok(root) = user_sidecar_root(app) {
        let disabled = disabled_extras(&root);
        ids.retain(|id| !disabled.contains(id));
    }
    ids.sort();
    ids.dedup();
    ids
}

pub fn record_installed_extra(app: &AppHandle, extra_id: &str) -> Result<(), String> {
    let id = pip_extra_spec(extra_id).ok_or_else(|| format!("Unknown sidecar extra: {extra_id}"))?;
    let root = user_sidecar_root(app)?;
    set_extra_enabled(&root, id, true)?;
    let path = installed_extras_path(app)?;
    let mut extras = load_installed_extras(app);
    extras.push(id.to_string());
    extras.sort();
    extras.dedup();
    let mut file = tempfile::NamedTempFile::new_in(&root).map_err(|e| e.to_string())?;
    file.write_all(&serde_json::to_vec_pretty(&extras).map_err(|e| e.to_string())?).map_err(|e| e.to_string())?;
    file.as_file().sync_all().map_err(|e| e.to_string())?;
    file.persist(path).map_err(|e| e.to_string())?;
    Ok(())
}

/// Activation is per addon, even when packages are shared.
fn shared_tracking_ids(extra_id: &str) -> Vec<&'static str> {
    match pip_extra_spec(extra_id) {
        Some(id) => vec![id],
        None => Vec::new(),
    }
}

pub fn remove_installed_extra(app: &AppHandle, extra_id: &str) {
    let Ok(path) = installed_extras_path(app) else {
        return;
    };
    let twins = shared_tracking_ids(extra_id);
    if twins.is_empty() {
        return;
    }
    let mut extras = load_installed_extras(app);
    extras.retain(|id| !twins.iter().any(|twin| twin == id));
    let _ = fs::write(path, serde_json::to_vec_pretty(&extras).unwrap_or_default());
}

/// Map allowlisted extras to a representative importable module (for UI Uninstall).
fn extra_probe_module(extra_id: &str) -> Option<&'static str> {
    match pip_extra_spec(extra_id)? {
        "stems" => Some("demucs"),
        "stems-melband" => Some("mel_band_roformer"),
        "generate" => Some("audiocraft"),
        "classify" => Some("transformers"),
        "vocal" => Some("scipy"),
        "vocal-ml" => Some("torchaudio"),
        "vocal-rvc" => Some("rvc_python"),
        _ => None,
    }
}

/// Detect pip extras present in the user venv even when installed-extras.json is empty.
pub fn detect_installed_extras_from_venv(app: &AppHandle) -> Vec<String> {
    let Ok(root) = user_sidecar_root(app) else {
        return Vec::new();
    };
    let Some(py) = user_venv_python(&root) else {
        return Vec::new();
    };
    const CANDIDATES: &[&str] = &[
        "stems",
        "stems-melband",
        "generate",
        "classify",
        "vocal",
        "vocal-ml",
        "vocal-rvc",
    ];
    let disabled = disabled_extras(&root);
    let mut found = Vec::new();
    for id in CANDIDATES {
        if disabled.iter().any(|value| value == id) { continue; }
        let Some(module) = extra_probe_module(id) else {
            continue;
        };
        let code = format!(
            "import importlib.util,sys; sys.exit(0 if importlib.util.find_spec({module:?}) else 1)"
        );
        let status = std::process::Command::new(&py)
            .args(["-c", &code])
            .current_dir(&root)
            .status();
        if matches!(status, Ok(s) if s.success()) {
            found.push((*id).to_string());
        }
    }
    found
}

pub fn uninstall_extra_from_user_venv(
    app: &AppHandle,
    extra_id: &str,
) -> Result<String, String> {
    let root = user_sidecar_root(app)?;
    let py = user_venv_python(&root)
        .ok_or_else(|| "Sidecar addon environment is not installed".to_string())?;
    let id = pip_extra_spec(extra_id).ok_or_else(|| format!("Unknown sidecar extra: {extra_id}"))?;
    // All stacks share this Python environment. Uninstalling a package can break
    // base analysis or another addon, so remove activation, not shared libraries.
    let mut verify = Command::new(&py);
    // Pillow belongs to the image stack, not Studio's base audio runtime.
    verify.args(["-c", "import numpy, scipy, librosa, soundfile, av"]).current_dir(&root);
    apply_runtime_cache_env(&mut verify, &root);
    apply_create_no_window(&mut verify);
    let output = verify.output().map_err(|e| e.to_string())?;
    if !output.status.success() {
        return Err(format!("Base audio runtime verification failed: {}", String::from_utf8_lossy(&output.stderr)));
    }
    set_extra_enabled(&root, id, false)?;
    remove_installed_extra(app, id);
    Ok(format!("{id} deactivated. Shared libraries and cached models were preserved."))
}

pub fn prepare_musicgen_model_in_user_venv(app: &AppHandle, preset: &str) -> Result<String, String> {
    if !matches!(preset, "small" | "medium" | "melody" | "stereo-small" | "stereo-medium" | "stereo-melody") {
        return Err("Unknown MusicGen model preset".into());
    }
    let root = user_sidecar_root(app)?;
    let py = user_venv_python(&root)
        .ok_or_else(|| "Install the internal MusicGen plugin before preparing models".to_string())?;
    let pkg = ensure_user_sidecar_pkg(app)?;
    let mut setup = Command::new(&py);
    setup.args(["-m", "ai_sidecar.model_readiness", "--provision", "generate", "--musicgen-model", preset])
        .current_dir(&root)
        .env("PYTHONPATH", &pkg);
    apply_runtime_cache_env(&mut setup, &root);
    setup.env("HF_HUB_OFFLINE", "0").env("TRANSFORMERS_OFFLINE", "0");
    emit_install_progress(app, "generate", "start", Some("Preparing selected MusicGen model for offline use"), None);
    let result = run_command_streaming(setup, Duration::from_secs(60 * 60), |line| {
        emit_install_progress(app, "generate", "log", Some(line), None);
    })?;
    if !result.status.success() {
        return Err(format!("MusicGen model setup failed: {}", String::from_utf8_lossy(&result.stderr)));
    }
    emit_install_progress(app, "generate", "done", Some("Selected model is ready for offline use"), None);
    Ok(format!("MusicGen {preset} prepared and verified in Studio's internal model cache"))
}

pub fn install_extra_into_user_venv(app: &AppHandle, extra_id: &str) -> Result<String, String> {
    let root = user_sidecar_root(app)?;
    let py = bootstrap_user_venv(app)?;
    let pkg = ensure_user_sidecar_pkg(app)?;
    let spec = pip_extra_spec(extra_id).ok_or_else(|| format!("Unknown sidecar extra: {extra_id}"))?;
    // Re-enabling an intact addon is an offline action; do not upgrade its
    // shared environment or contact package servers just to restore activation.
    if disabled_extras(&root).iter().any(|id| id == spec) {
        let capability = match spec { "classify" => "genre", "vocal" => "vocal_ml", "vocal-rvc" => "rvc", other => other };
        if extra_probe_module(spec).is_some() {
            let import_check = format!("from ai_sidecar.install_validation import verify_extra; verify_extra({spec:?})");
            let model_check = if spec == "stems-melband" {
                "from ai_sidecar.stems_melband import melband_models_verified; models_verified = melband_models_verified()"
            } else { "models_verified = True" };
            let code = format!("{import_check}; {model_check}; from ai_sidecar.model_readiness import readiness; import sys; state = readiness({capability:?}); sys.exit(0 if state['offlineReady'] and models_verified else 1)");
            let mut check = Command::new(&py);
            check.args(["-c", &code]).current_dir(&root);
            apply_runtime_cache_env(&mut check, &root);
            apply_create_no_window(&mut check);
            if check.output().is_ok_and(|out| out.status.success()) {
                set_extra_enabled(&root, spec, true)?;
                return Ok(format!("{spec} reactivated from verified local dependencies and cached models."));
            }
        }
    }
    let progress = Some((app, extra_id));
    // A failed model download must not upgrade the shared ML environment again.
    // Verify imports and missing model state before choosing this repair path.
    let model_capability = match spec { "classify" => "genre", other => other };
    let repair_models_only = if matches!(spec, "generate" | "stems" | "stems-melband" | "classify") {
        let model_check = if spec == "stems-melband" {
            "from ai_sidecar.stems_melband import melband_models_verified; models_verified = melband_models_verified()"
        } else { "models_verified = True" };
        let code = format!("from ai_sidecar.install_validation import verify_extra; verify_extra({spec:?}); {model_check}; from ai_sidecar.model_readiness import readiness; import sys; state = readiness({model_capability:?}); sys.exit(0 if not state['offlineReady'] or not models_verified else 1)");
        let mut check = Command::new(&py);
        check.args(["-c", &code]).current_dir(&root);
        apply_runtime_cache_env(&mut check, &root);
        apply_create_no_window(&mut check);
        check.output().is_ok_and(|out| out.status.success())
    } else { false };
    let mut out = if repair_models_only {
        "Existing engine verified; repairing model files without upgrading shared packages.".to_string()
    } else { match install_sidecar_pkg_editable(&py, &root, &pkg, Some(spec), true, progress) {
        Ok(log) => log,
        Err(err) if spec == "generate" => {
            let fallback = generate_windows_fallback(&py, &root, progress)?;
            format!("{err}\n{fallback}")
        }
        Err(err) if spec == "vocal-rvc" => {
            let fallback = vocal_rvc_windows_fallback(&py, &root, progress)?;
            format!("{err}\n{fallback}")
        }
        Err(err) => return Err(err),
    }};
    if extra_id == "generate" && !repair_models_only {
        let ac = run_pip_with_progress(
            &py,
            &["install", "audiocraft>=1.3", "--no-deps"],
            &root,
            progress,
        )?;
        out = format!("{out}\n{ac}");
    }
    let mut verify = Command::new(&py);
    verify.args(["-m", "ai_sidecar.install_validation", "--verify", spec, "--prepare-cuda"]).current_dir(&root);
    apply_runtime_cache_env(&mut verify, &root);
    apply_create_no_window(&mut verify);
    let result = run_command_streaming(verify, Duration::from_secs(20 * 60), |line| {
        emit_install_progress(app, extra_id, "log", Some(line), None);
    })?;
    if !result.status.success() {
        return Err(format!("{spec} engine verification failed: {}", String::from_utf8_lossy(&result.stderr)));
    }
    if spec == "stems-melband" {
        emit_install_progress(app, extra_id, "log", Some("Preparing clean and standard vocal models for offline use (~1.83 GB total; verified cached files are reused)"), None);
        let mut cmd = Command::new(&py);
        cmd.args(["-m", "ai_sidecar.stems_melband", "--download-models"])
            .env("PYTHONUNBUFFERED", "1")
            .current_dir(&root);
        apply_runtime_cache_env(&mut cmd, &root);
        apply_create_no_window(&mut cmd);
        let output = run_command_streaming(cmd, Duration::from_secs(20 * 60), |line| {
            emit_install_progress(app, extra_id, "log", Some(line), None);
        })?;
        if !output.status.success() {
            return Err(format!("Vocal separation model setup failed: {}", String::from_utf8_lossy(&output.stderr)));
        }
        out.push_str(&String::from_utf8_lossy(&output.stdout));
    }
    if matches!(spec, "generate" | "stems" | "classify") {
        emit_install_progress(app, extra_id, "log", Some("Preparing model files for offline use"), None);
        let mut setup = Command::new(&py);
        setup.args(["-m", "ai_sidecar.model_readiness", "--provision", spec]).current_dir(&root);
        apply_runtime_cache_env(&mut setup, &root);
        setup.env("HF_HUB_OFFLINE", "0").env("TRANSFORMERS_OFFLINE", "0").env("PYTHONUNBUFFERED", "1");
        apply_create_no_window(&mut setup);
        let result = run_command_streaming(setup, Duration::from_secs(20 * 60), |line| {
            emit_install_progress(app, extra_id, "log", Some(line), None);
        })?;
        if !result.status.success() {
            return Err(format!("Offline model setup failed: {}", String::from_utf8_lossy(&result.stderr)));
        }
        out.push_str(&String::from_utf8_lossy(&result.stdout));
    }
    let _ = fs::write(
        root.join("state.json"),
        format!(
            "{{\n  \"preferUserVenv\": true,\n  \"packageVersion\": \"{PACKAGE_VERSION}\",\n  \"lastExtra\": \"{extra_id}\"\n}}\n"
        ),
    );
    set_extra_enabled(&root, spec, true)?;
    Ok(out)
}

const GENERATE_FALLBACK_DEPS: &[&str] = &[
    "torchaudio",
    "hydra-core",
    "hydra-colorlog",
    "flashy",
    "sentencepiece",
    "encodec",
    "omegaconf",
    "num2words",
    "protobuf",
    "torchmetrics",
    "spacy",
];

const VOCAL_RVC_FALLBACK_DEPS: &[&str] = &[
    "faiss-cpu",
    "loguru",
    "ffmpeg-python",
    "python-multipart",
    "praat-parselmouth>=0.4.2",
    "pyworld",
    "torchcrepe",
    "bitarray",
    "sacrebleu",
    "cython",
];

fn generate_windows_fallback(
    python: &Path,
    root: &Path,
    progress: Option<(&AppHandle, &str)>,
) -> Result<String, String> {
    let mut log = run_pip_with_progress(python, &["install", "--only-binary=:all:", "av", "pillow"], root, progress)?;
    let mut deps = vec!["install"];
    deps.extend_from_slice(GENERATE_FALLBACK_DEPS);
    log.push_str(&run_pip_with_progress(python, &deps, root, progress)?);
    log.push_str(&run_pip_with_progress(
        python,
        &["install", "audiocraft>=1.3.0", "--no-deps"],
        root,
        progress,
    )?);
    Ok(log)
}

fn vocal_rvc_windows_fallback(
    python: &Path,
    root: &Path,
    progress: Option<(&AppHandle, &str)>,
) -> Result<String, String> {
    let mut log = run_pip_with_progress(python, &["install", "rvc-python", "--no-deps"], root, progress)?;
    log.push_str(&run_pip_with_progress(
        python,
        &["install", "fairseq==0.12.2", "--no-deps"],
        root,
        progress,
    )?);
    let mut deps = vec!["install"];
    deps.extend_from_slice(VOCAL_RVC_FALLBACK_DEPS);
    log.push_str(&run_pip_with_progress(python, &deps, root, progress)?);
    Ok(log)
}

#[cfg(test)]
mod tests {
    #[test]
    fn deactivation_preserves_sibling_and_reactivation_clears_marker() {
        let dir = tempfile::tempdir().unwrap();
        set_extra_enabled(dir.path(), "vocal", false).unwrap();
        assert_eq!(disabled_extras(dir.path()), vec!["vocal"]);
        set_extra_enabled(dir.path(), "vocal-ml", true).unwrap();
        assert_eq!(disabled_extras(dir.path()), vec!["vocal"]);
        set_extra_enabled(dir.path(), "vocal", true).unwrap();
        assert!(disabled_extras(dir.path()).is_empty());
    }

    use super::*;

    #[test]
    fn package_source_ok_requires_main_and_pyproject() {
        let dir = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../ai-sidecar");
        assert!(package_source_ok(&dir) || package_source_ok(&dir.canonicalize().unwrap_or(dir)));
    }

    #[test]
    fn pip_extra_spec_maps_allowlist() {
        assert_eq!(pip_extra_spec("generate"), Some("generate"));
        for id in ["cover", "cover-ref", "cover_ref", "vision", "canvas"] {
            assert_eq!(pip_extra_spec(id), None);
            assert_eq!(extra_probe_module(id), None);
        }
        assert_eq!(pip_extra_spec("vocal-ml"), Some("vocal-ml"));
        assert_eq!(pip_extra_spec("genre"), Some("classify"));
        assert_eq!(pip_extra_spec("rvc"), Some("vocal-rvc"));
        assert_eq!(pip_extra_spec("vocal_ml"), Some("vocal"));
        assert_eq!(pip_extra_spec("nope"), None);
    }

    #[test]
    fn pip_editable_pkg_args_include_extra_and_upgrade() {
        let pkg = PathBuf::from(r"B:\AI Music Creator Studio\data\sidecar\pkg");
        let args = pip_editable_pkg_args(&pkg, Some("classify"), true);
        assert_eq!(args[0], "install");
        assert!(args.contains(&"-U".to_string()));
        assert!(args.contains(&"-e".to_string()));
        assert!(args
            .iter()
            .any(|a| a.ends_with(r"\pkg[classify]") || a.ends_with("/pkg[classify]")));
        assert_eq!(SIDECAR_BUILD_BACKEND_PACKAGES, &["hatchling", "editables", "setuptools", "wheel"]);
    }

    #[test]
    fn embedded_pip_uses_preinstalled_build_backends_only_for_install() {
        assert_eq!(pip_runtime_args(&["install", "flashy"], true), ["install", "--no-build-isolation", "flashy"]);
        assert_eq!(pip_runtime_args(&["install", "flashy"], false), ["install", "flashy"]);
        assert_eq!(pip_runtime_args(&["uninstall", "flashy"], true), ["uninstall", "flashy"]);
        assert_eq!(pip_runtime_args(&["install", "--no-build-isolation", "flashy"], true), ["install", "--no-build-isolation", "flashy"]);
    }

    #[test]
    fn last_extra_from_state_json_reads_camel_and_snake() {
        assert_eq!(
            last_extra_from_state_json(r#"{"lastExtra":"stems"}"#).as_deref(),
            Some("stems")
        );
        assert_eq!(
            last_extra_from_state_json(r#"{"last_extra":"vocal-ml"}"#).as_deref(),
            Some("vocal-ml")
        );
        assert_eq!(
            last_extra_from_state_json(r#"{"lastExtra":"genre"}"#).as_deref(),
            Some("classify")
        );
        assert_eq!(last_extra_from_state_json(r#"{"lastExtra":"nope"}"#), None);
    }

    #[test]
    fn shared_packages_keep_independent_activation() {
        assert_eq!(shared_tracking_ids("vocal"), vec!["vocal"]);
        assert_eq!(shared_tracking_ids("vocal-ml"), vec!["vocal-ml"]);
        assert_eq!(shared_tracking_ids("stems"), vec!["stems"]);
        assert!(shared_tracking_ids("nope").is_empty());
    }

    #[test]
    fn runtime_cache_env_map_points_under_sidecar_root() {
        let stamp = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let root = std::env::temp_dir().join(format!("aimc-sidecar-cache-env-{stamp}"));
        let _ = fs::remove_dir_all(&root);
        fs::create_dir_all(&root).unwrap();
        let envs = runtime_cache_env_map(&root);
        assert_eq!(envs.get("PYTHONIOENCODING").unwrap(), "utf-8");
        let hf = PathBuf::from(envs.get("HF_HOME").unwrap());
        let hf_token = PathBuf::from(envs.get("HF_TOKEN_PATH").unwrap());
        let pip = PathBuf::from(envs.get("PIP_CACHE_DIR").unwrap());
        let melband = PathBuf::from(envs.get("MELBAND_ROFORMER_MODELS_PATH").unwrap());
        let tmp = PathBuf::from(envs.get("TMPDIR").unwrap());
        assert_eq!(hf, root.join("cache/huggingface"));
        assert_eq!(hf_token, hf.join("token"));
        assert_eq!(pip, root.join("cache/pip"));
        assert_eq!(melband, root.join("cache/melband"));
        assert_eq!(tmp, root.join("tmp"));
        assert!(hf.is_dir());
        assert!(tmp.is_dir());
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn runtime_cache_env_prefers_connected_account_without_reading_token() {
        let root = tempfile::tempdir().unwrap();
        let token_path = root.path().join("cache").join("huggingface").join("token");
        fs::create_dir_all(token_path.parent().unwrap()).unwrap();
        fs::write(&token_path, b"").unwrap();
        let mut cmd = Command::new("python");
        cmd.env("HF_TOKEN", "ambient-token")
            .env("HUGGING_FACE_HUB_TOKEN", "legacy-ambient-token")
            .env("HF_TOKEN_PATH", "other-token-file")
            .env("HF_HUB_DISABLE_IMPLICIT_TOKEN", "1");

        apply_runtime_cache_env(&mut cmd, root.path());

        let envs: HashMap<OsString, Option<OsString>> = cmd.get_envs()
            .map(|(key, value)| (key.to_os_string(), value.map(|value| value.to_os_string())))
            .collect();
        assert_eq!(envs.get(std::ffi::OsStr::new("HF_TOKEN")), Some(&None));
        assert_eq!(envs.get(std::ffi::OsStr::new("HUGGING_FACE_HUB_TOKEN")), Some(&None));
        assert_eq!(envs.get(std::ffi::OsStr::new("HF_TOKEN_PATH")), Some(&Some(token_path.into_os_string())));
        assert_eq!(envs.get(std::ffi::OsStr::new("HF_HUB_DISABLE_IMPLICIT_TOKEN")), Some(&Some(OsString::from("0"))));
    }

    #[test]
    fn runtime_cache_env_preserves_ambient_credentials_without_connected_account() {
        let root = tempfile::tempdir().unwrap();
        let mut cmd = Command::new("python");
        cmd.env("HF_TOKEN", "ambient-token")
            .env("HUGGING_FACE_HUB_TOKEN", "legacy-ambient-token")
            .env("HF_HUB_DISABLE_IMPLICIT_TOKEN", "1");

        apply_runtime_cache_env(&mut cmd, root.path());

        let envs: HashMap<OsString, Option<OsString>> = cmd.get_envs()
            .map(|(key, value)| (key.to_os_string(), value.map(|value| value.to_os_string())))
            .collect();
        assert_eq!(envs.get(std::ffi::OsStr::new("HF_TOKEN")), Some(&Some(OsString::from("ambient-token"))));
        assert_eq!(envs.get(std::ffi::OsStr::new("HUGGING_FACE_HUB_TOKEN")), Some(&Some(OsString::from("legacy-ambient-token"))));
        assert_eq!(envs.get(std::ffi::OsStr::new("HF_HUB_DISABLE_IMPLICIT_TOKEN")), Some(&Some(OsString::from("1"))));
        assert_eq!(envs.get(std::ffi::OsStr::new("HF_TOKEN_PATH")), Some(&Some(root.path().join("cache").join("huggingface").join("token").into_os_string())));
    }

    #[test]
    fn checkout_sidecar_cache_root_prefers_studio_data_dir() {
        let stamp = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let data = std::env::temp_dir().join(format!("aimc-studio-data-{stamp}"));
        let sidecar = std::env::temp_dir().join(format!("aimc-checkout-sidecar-{stamp}"));
        std::env::set_var("STUDIO_DATA_DIR", &data);
        assert_eq!(
            checkout_sidecar_cache_root(&sidecar),
            data.join("sidecar")
        );
        std::env::remove_var("STUDIO_DATA_DIR");
        assert_eq!(checkout_sidecar_cache_root(&sidecar), sidecar);
    }

    #[test]
    fn user_sidecar_stamp_matches_package_from_version_txt_and_state() {
        let stamp = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let root = std::env::temp_dir().join(format!("aimc-sidecar-stamp-{stamp}"));
        let _ = fs::remove_dir_all(&root);
        fs::create_dir_all(&root).unwrap();
        assert!(!user_sidecar_stamp_matches_package(&root));
        fs::write(root.join("version.txt"), "0.0.0-stale\n").unwrap();
        assert!(!user_sidecar_stamp_matches_package(&root));
        fs::write(root.join("version.txt"), format!("{PACKAGE_VERSION}\n")).unwrap();
        assert!(user_sidecar_stamp_matches_package(&root));
        fs::remove_file(root.join("version.txt")).unwrap();
        fs::write(
            root.join("state.json"),
            format!(r#"{{"preferUserVenv":true,"packageVersion":"{PACKAGE_VERSION}"}}"#),
        )
        .unwrap();
        assert_eq!(
            user_sidecar_version_stamp(&root).as_deref(),
            Some(PACKAGE_VERSION)
        );
        assert!(user_sidecar_stamp_matches_package(&root));
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn windows_py_launcher_flag_is_dash_version() {
        // Guard against regressing to `py - 3.10` (two argv tokens → default REPL).
        let flag = py_launcher_version_flag("3.10");
        assert_eq!(flag, "-3.10");
        assert!(!flag.contains(' '));
    }

    #[test]
    fn overlay_copy_does_not_wipe_destination() {
        let stamp = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let root = std::env::temp_dir().join(format!("aimc-pkg-overlay-{stamp}"));
        let src = root.join("src");
        let dst = root.join("dst");
        let _ = fs::remove_dir_all(&root);
        fs::create_dir_all(src.join("ai_sidecar")).unwrap();
        fs::write(src.join("pyproject.toml"), "[project]\nname='x'\n").unwrap();
        fs::write(src.join("ai_sidecar/main.py"), "print(1)\n").unwrap();
        fs::create_dir_all(dst.join("ai_sidecar")).unwrap();
        fs::write(dst.join("keep-me.txt"), "alive\n").unwrap();
        copy_dir_recursive(&src, &dst).unwrap();
        assert!(dst.join("keep-me.txt").is_file());
        assert!(package_source_ok(&dst));
        let _ = fs::remove_dir_all(&root);
    }

    #[cfg(unix)]
    #[test]
    fn overlay_copy_skips_symlinks() {
        use std::os::unix::fs::symlink;
        let stamp = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let root = std::env::temp_dir().join(format!("aimc-pkg-symlink-{stamp}"));
        let src = root.join("src");
        let dst = root.join("dst");
        let outside = root.join("secret.txt");
        let _ = fs::remove_dir_all(&root);
        fs::create_dir_all(&src).unwrap();
        fs::create_dir_all(&dst).unwrap();
        fs::write(&outside, "secret\n").unwrap();
        symlink(&outside, src.join("link.txt")).unwrap();
        fs::write(src.join("ok.txt"), "ok\n").unwrap();
        copy_dir_recursive(&src, &dst).unwrap();
        assert!(dst.join("ok.txt").is_file());
        assert!(!dst.join("link.txt").exists());
        let _ = fs::remove_dir_all(&root);
    }
}
