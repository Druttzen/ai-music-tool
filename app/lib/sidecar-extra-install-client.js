import { runProcess, listenProcessEvent } from "./process-status";

/**
 * In-app install for opt-in sidecar extras (dev / writable ai-sidecar/.venv).
 */
import { isTauriApp } from "./dsp-bridge";
import { isDesktopAddonHost } from "./canvas-addon-client";
import { fetchSidecarHealth, fetchSidecarHealthInventory, resetSidecarHealthCache } from "./sidecar-bridge";
import { reportCaughtError } from "./fail-safe-runtime-capture.js";
import { describeSidecarInstallFailure } from "./sidecar-install-failure.js";
import { getActiveLocalFaults, resolveLocalFaults } from "./fail-safe-runtime-fault.js";
import { sidecarExtraNeedsVoiceSetup } from "./sidecar-capabilities";

/** @type {Record<string, string>} */
export const SIDECAR_EXTRA_NPM = {
  stems: "npm run sidecar:stems",
  "stems-melband": "npm run sidecar:stems-melband",
  generate: "npm run sidecar:generate",
  acestep: "npm run sidecar:acestep",
  classify: "npm run sidecar:classify",
  vision: "npm run sidecar:vision",
  cover: "npm run sidecar:cover",
  "cover-ref": "npm run sidecar:cover-ref",
  vocal: "npm run sidecar:vocal",
  "vocal-ml": "npm run sidecar:vocal-ml",
  "vocal-rvc": "npm run sidecar:vocal-rvc",
  mfa: "npm run sidecar:mfa",
  diffsinger: "npm run sidecar:diffsinger",
  java: "npm run sidecar:java",
  ffmpeg: "npm run sidecar:ffmpeg",
};

/** Normalize health capability ids to install script / npm keys. */
export function normalizeSidecarExtraId(id) {
  const raw = String(id || "").trim().toLowerCase();
  if (raw === "vocal_ml") return "vocal";
  if (raw === "rvc") return "vocal-rvc";
  if (raw === "genre") return "classify";
  if (raw === "cover_ref") return "cover-ref";
  if (raw === "acest") return "acestep";
  if (raw === "mfa-align") return "mfa";
  return raw;
}

export function sidecarExtraNpmHint(id) {
  const key = normalizeSidecarExtraId(id);
  return SIDECAR_EXTRA_NPM[key] || `npm run sidecar:${key}`;
}

export function isSidecarExtraAllowlisted(id) {
  const key = normalizeSidecarExtraId(id);
  return Object.prototype.hasOwnProperty.call(SIDECAR_EXTRA_NPM, key);
}

/**
 * True when Addons should treat the row as installed (show Uninstall).
 * Prefer the tracking file, but also trust /health for allowlisted pip extras —
 * packages can exist in the user venv even when installed-extras.json was cleared.
 * @param {Iterable<string>|Set<string>|null|undefined} trackedIds
 * @param {{ available?: boolean, id?: string, extraId?: string }|null|undefined} row
 */
export function sidecarExtraRowIsInstalled(trackedIds, row) {
  const id = normalizeSidecarExtraId(row?.extraId || row?.id);
  if (!id || row?.enabled === false) return false;
  const tracked = trackedIds instanceof Set ? trackedIds : new Set(trackedIds || []);
  if (tracked.has(id)) return true;
  if (!isSidecarExtraAllowlisted(id)) return false;
  // ACE-Step is an external API — "available" means reachable, not pip-installed.
  // Only treat it as installed when the Install action recorded it.
  if (id === "acestep") return false;
  return row?.available === true;
}

/**
 * /health boolean field for a given install extra id.
 * @param {string} id
 * @returns {keyof import("./sidecar-bridge").SidecarHealth | null}
 */
export function sidecarExtraHealthFlag(id) {
  switch (normalizeSidecarExtraId(id)) {
    case "stems":
      return "stems_available";
    case "stems-melband":
      return "stems_melband_available";
    case "generate":
      return "generate_available";
    case "acestep":
      return "acestep_available";
    case "classify":
      return "genre_available";
    case "vision":
      return "vision_available";
    case "cover":
      return "cover_available";
    case "cover-ref":
      return "cover_ref_available";
    case "vocal":
      return "vocal_ml_available";
    case "vocal-rvc":
      return "vocal_rvc_available";
    default:
      return null;
  }
}

/**
 * True when /health says this extra is already available (legacy flag or registry row).
 * @param {import("./sidecar-bridge").SidecarHealth | null | undefined} health
 * @param {string} extraId
 */
export function sidecarExtraIsAvailable(health, extraId) {
  if (!health) return false;
  const id = normalizeSidecarExtraId(extraId);
  const flag = sidecarExtraHealthFlag(id);
  if (flag && health[flag] === true) return true;
  const caps = Array.isArray(health.capabilities) ? health.capabilities : [];
  return caps.some((cap) => normalizeSidecarExtraId(cap?.id) === id && cap.available);
}

function tauriInvoke(command, args) {
  const invoke = window.__TAURI__?.core?.invoke;
  if (!invoke) throw new Error("Tauri runtime not available");
  return invoke(command, args);
}

/**
 * Probe whether pip extras can install (writable ai-sidecar/.venv).
 * @returns {Promise<{ mode: string, writable: boolean, message: string }>}
 */
export async function probeSidecarExtraInstallEnv() {
  if (isTauriApp()) {
    return tauriInvoke("probe_sidecar_extra_install_env");
  }
  // Browser / web: Install copies the npm hint; environment is not desktop-writable here.
  return {
    mode: "cli-only",
    writable: false,
    message: "Browser mode copies the npm install command — use a desktop shell or local checkout for pip extras.",
  };
}

export async function listInstalledSidecarExtras() {
  if (!isTauriApp()) return [];
  const result = await tauriInvoke("list_installed_sidecar_extras");
  return Array.isArray(result) ? result.map(normalizeSidecarExtraId) : [];
}

export async function connectHuggingFace(token) {
  return runProcess("Connect model access", async () => {
    if (!isTauriApp()) throw new Error("Connect model access in the Studio desktop app");
    return tauriInvoke("connect_huggingface", { token });
  });
}

/** Clear only this plugin's failed-install history after a fresh engine check. */
export function confirmSidecarExtraInstalled(extraId, health) {
  const id = normalizeSidecarExtraId(extraId);
  const row = health?.capabilities?.find((row) => normalizeSidecarExtraId(row.extraId || row.id) === id);
  const needsOwnVoice = sidecarExtraNeedsVoiceSetup(row);
  if (!row || row.dependenciesInstalled === false || !(row.runtimeReady === true || (row.dependenciesInstalled === true && needsOwnVoice))) return false;
  const messages = new Set();
  for (const fault of getActiveLocalFaults().filter((fault) => fault.source === `addons.install:${id}`)) {
    messages.add(fault.message);
    const diagnosis = describeSidecarInstallFailure(fault.stack || fault.message);
    if (diagnosis.kind === "model-access") messages.add(`${diagnosis.message} ${diagnosis.actionUrl}`);
  }
  resolveLocalFaults((fault) => fault.source === `addons.install:${id}` || (fault.source === "ui.status" && messages.has(fault.message)));
  if (!getActiveLocalFaults().some((fault) => fault.source.startsWith("addons.install:"))) {
    resolveLocalFaults((fault) => fault.source === "ui.status" && /^Download all finished:/.test(fault.message));
  }
  return true;
}

/**
 * @param {string} extraId
 * @returns {Promise<{ ok: boolean, extraId?: string, mode?: string, message?: string, error?: string, installHint?: string, restarted?: boolean }>}
 */
export async function installSidecarExtra(extraId) {
  return runProcess(`Install addon · ${normalizeSidecarExtraId(extraId)}`, async (process) => {
    const id = normalizeSidecarExtraId(extraId);
    const hint = sidecarExtraNpmHint(id);

    if (!isSidecarExtraAllowlisted(id)) {
      return { ok: false, extraId: id, error: `Unknown sidecar extra: ${id}`, installHint: hint };
    }

    if (isTauriApp()) {
      const unlisten = await listenProcessEvent(SIDECAR_INSTALL_PROGRESS_EVENT, (payload) => {
        if ((payload.extraId || payload.extra_id) !== id) return;
        process.progress({ phase: payload.line || payload.phase || "Installing", pct: null });
      });
      try {
        let result;
        try {
          result = await tauriInvoke("install_sidecar_extra", { extraId: id });
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error);
          if (describeSidecarInstallFailure(message).kind !== "model-access") throw error;
          result = { ok: false, extraId: id, mode: "model-access-required", error: message };
        }
        if (result?.ok === false && describeSidecarInstallFailure(result.error || result.message).kind === "model-access") {
          process.finish("error", formatSidecarExtraInstallStatus(result));
        }
        return result;
      } finally {
        unlisten();
      }
    }

    // Browser / web: copy npm hint; do not pretend pip ran.
    if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
      try {
        await navigator.clipboard.writeText(hint);
        return {
          ok: false,
          extraId: id,
          mode: "copied-command",
          message: `Copied “${hint}” — run in the repo, then restart the sidecar`,
          installHint: hint,
        };
      } catch {
        /* fall through */
      }
    }
    return {
      ok: false,
      extraId: id,
      mode: "desktop-or-cli",
      error: isDesktopAddonHost()
        ? "Sidecar extra install is unavailable in this shell"
        : `Run in the repo: ${hint}`,
      installHint: hint,
    };
  });
}

export async function prepareMusicGenModel(modelPreset) {
  return runProcess(`Download MusicGen · ${modelPreset}`, async () => {
    const preset = String(modelPreset || "");
    if (!["small", "medium", "melody", "stereo-small", "stereo-medium", "stereo-melody"].includes(preset)) {
      throw new Error("Unknown MusicGen model preset");
    }
    if (!isTauriApp()) throw new Error("Model setup is available in the Studio desktop app");
    const message = await tauriInvoke("prepare_musicgen_model", { modelPreset: preset });
    resetSidecarHealthCache();
    return message;
  });
}

export async function uninstallSidecarExtra(extraId) {
  return runProcess(`Disable addon · ${normalizeSidecarExtraId(extraId)}`, async () => {
    const id = normalizeSidecarExtraId(extraId);
    if (!isSidecarExtraAllowlisted(id)) {
      return { ok: false, extraId: id, mode: "unknown", error: `Unknown sidecar extra: ${id}` };
    }
    if (!isTauriApp()) {
      return {
        ok: false,
        extraId: id,
        mode: "desktop-only",
        error: "Addon uninstall is available in the Studio desktop app",
      };
    }
    return tauriInvoke("uninstall_sidecar_extra", { extraId: id });
  });
}

export function formatSidecarExtraInstallStatus(result) {
  if (!result) return "Could not install sidecar extra";
  if (!result.ok && (result.error || result.message)) {
    const diagnosis = describeSidecarInstallFailure(result.error || result.message);
    if (diagnosis.kind === "model-access") return `${diagnosis.message} ${diagnosis.actionUrl}`;
  }
  if (result.mode === "uninstalled") return `Disabled ${result.extraId || "extra"} — shared libraries and models preserved`;
  if (result.mode === "uninstall-failed") return result.error || "Could not uninstall sidecar extra";
  if (result.mode === "copied-command") {
    return result.message || "Install command copied — run it in the repo, then restart the sidecar";
  }
  if (result.ok) {
    if (result.message) return result.message;
    return `Installed ${result.extraId || "extra"} — restart sidecar if needed`;
  }
  if (result.mode === "bundled-readonly") {
    return (
      result.error ||
      "Cannot install pip extras here — need bundled python-embed (packaged) or a local checkout runtime/.venv, or run the npm hint"
    );
  }
  if (result.mode === "user-data-bootstrap") {
    return (
      result.message ||
      "Ready to unpack bundled Python next to the app — Install will bootstrap packages first"
    );
  }
  if (result.mode === "install-timeout") {
    return result.error || "Sidecar extra install timed out — run the npm hint in a terminal";
  }
  return result.error || result.message || "Could not install sidecar extra";
}

/** Status toast tone for an install result. */
export function sidecarExtraInstallStatusTone(result) {
  if (!result) return "error";
  if (sidecarExtraInstallCompleted(result)) return "info";
  if (result.mode === "copied-command") return "warning";
  if (result.ok) return "info";
  return "error";
}

/** True when pip install actually ran (not clipboard / docs). */
export function sidecarExtraInstallCompleted(result) {
  return Boolean(result?.ok && result.mode === "installed");
}

/** True when Install should run pip (checkout or user-data), not clipboard. */
export function sidecarExtraInstallEnvAllowsPip(env) {
  if (!env) return false;
  if (env.writable === true) return true;
  return env.mode === "writable" || env.mode === "user-data-bootstrap";
}

/**
 * Bust health cache and re-fetch after an extra install / sidecar restart.
 * @returns {Promise<import("./sidecar-bridge").SidecarHealth | null>}
 */
export async function fetchSidecarHealthAfterExtraInstall() {
  resetSidecarHealthCache();
  try {
    const owned = await fetchSidecarHealth();
    if (owned) return owned;
  } catch {
    /* owned /health is optional after extras install */
  }
  try {
    return await fetchSidecarHealthInventory();
  } catch {
    return null;
  }
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Poll /health until the extra's availability flag is true (or timeout).
 * @param {string} extraId
 * @param {{ timeoutMs?: number, intervalMs?: number }} [options]
 * @returns {Promise<import("./sidecar-bridge").SidecarHealth | null>}
 */
export async function waitForSidecarExtraReady(extraId, options = {}) {
  const timeoutMs = options.timeoutMs ?? 45_000;
  const intervalMs = options.intervalMs ?? 1_000;
  const deadline = Date.now() + timeoutMs;
  const id = normalizeSidecarExtraId(extraId);
  const hasFlag = Boolean(sidecarExtraHealthFlag(id));
  let health = await fetchSidecarHealthAfterExtraInstall();
  if (sidecarExtraIsAvailable(health, extraId)) return health;

  while (Date.now() < deadline) {
    await sleep(intervalMs);
    health = await fetchSidecarHealthAfterExtraInstall();
    if (sidecarExtraIsAvailable(health, extraId)) return health;
    const hasCapRow =
      Array.isArray(health?.capabilities) &&
      health.capabilities.some((cap) => normalizeSidecarExtraId(cap?.id) === id);
    if (!hasFlag && !hasCapRow && health) {
      return health;
    }
  }
  return health;
}

/**
 * Record extra install/uninstall failures so Fail-Safe wakes after hibernate.
 * Copied npm hints (browser) stay warning-only and are not recorded.
 * @param {string} source
 * @param {{ ok?: boolean, mode?: string, error?: string, message?: string } | null | undefined} result
 * @param {unknown} [thrown]
 * @returns {{ reported: boolean, reason: string }}
 */
export function reportSidecarExtraInstallIfFailed(source, result, thrown) {
  if (thrown) {
    const err = thrown instanceof Error ? thrown : new Error(String(thrown || "install failed"));
    reportCaughtError(source, err);
    return { reported: true, reason: "thrown" };
  }
  const tone = sidecarExtraInstallStatusTone(result);
  const shouldReport = tone === "error";
  if (!shouldReport) return { reported: false, reason: tone };
  reportCaughtError(source, new Error(result?.error || formatSidecarExtraInstallStatus(result)));
  return { reported: true, reason: "error-result" };
}

export const SIDECAR_INSTALL_PROGRESS_EVENT = "sidecar-extra-install-progress";

/**
 * Live pip/script lines from the Tauri host. No-op outside Tauri.
 * @param {(payload: { extraId?: string, extra_id?: string, phase?: string, line?: string|null, parsedBytes?: number|null, parsed_bytes?: number|null }) => void} handler
 * @returns {() => void} unsubscribe
 */
export function subscribeSidecarExtraInstallProgress(handler) {
  if (typeof window === "undefined") return () => {};
  const listen = window.__TAURI__?.event?.listen;
  if (typeof listen !== "function") return () => {};
  let unlisten = () => {};
  let cancelled = false;
  listen(SIDECAR_INSTALL_PROGRESS_EVENT, (event) => {
    handler(event?.payload ?? event);
  })
    .then((fn) => {
      if (cancelled) {
        fn?.();
        return;
      }
      unlisten = typeof fn === "function" ? fn : () => {};
    })
    .catch(() => {});
  return () => {
    cancelled = true;
    unlisten();
  };
}
