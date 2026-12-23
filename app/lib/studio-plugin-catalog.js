/**
 * Always-on left-menu plugin catalog (sidecar extras).
 * Live /health overlays install state; the list does not wait for the sidecar.
 */
import { SIDECAR_EXTRA_NPM, normalizeSidecarExtraId } from "./sidecar-extra-install-client";
import { listSidecarCapabilityRows } from "./sidecar-capabilities";
import { STARTUP_INSTALL_SPECS, formatByteSize, parsePipProgressBytes } from "./sidecar-startup-install";

/** @type {{ id: string, title: string, blurb: string, requires?: string[], bundled?: boolean }[]} */
export const STUDIO_SIDECAR_PLUGIN_CATALOG = [
  { id: "stems", title: "Demucs stems", blurb: "Split a mix into drums, bass, vocals, and other." },
  {
    id: "stems-melband",
    title: "Mel-Band RoFormer stems",
    blurb: "Higher-quality vocals/instrumental separation (Kim checkpoint).",
  },
  { id: "generate", title: "MusicGen preview", blurb: "Local text-to-music preview clips." },
  { id: "acestep", title: "ACE-Step full song", blurb: "Full songs through Studio’s internal ACE-Step plugin." },
  {
    id: "vocal-transform",
    title: "Vocal region transform",
    blurb: "Rewrite selected vocal regions and export a remix and acapella. Install either stem engine below. RVC mode also requires RVC and a ready voice model.",
    requires: ["stems", "stems-melband", "vocal-rvc"],
  },
  { id: "vocal_synth", title: "Built-in vocal synthesis", blurb: "The baseline Vocal Embed engine comes with Studio’s audio sidecar. No separate install is needed.", bundled: true },
  { id: "genre", title: "Genre classifier", blurb: "Tag tracks with predicted genres." },
  { id: "vocal_ml", title: "Vocal DSP", blurb: "Scipy vocal processing extras." },
  { id: "vocal-ml", title: "Vocal ML", blurb: "Torch vocal models." },
  { id: "rvc", title: "RVC voice conversion", blurb: "Convert vocals with RVC." },
  { id: "mfa-align", title: "Montreal Forced Aligner", blurb: "Align words with a local English acoustic model and dictionary." },
  { id: "diffsinger", title: "DiffSinger / OpenVPI", blurb: "Local singing engine with the Yohji default voice. Custom voices can use their own acoustic and vocoder checkpoints." },
  { id: "java", title: "Java runtime", blurb: "App-managed Java 17 for tools that need it." },
  { id: "ffmpeg", title: "FFmpeg / FFprobe", blurb: "Local media conversion and inspection tools." },
];

/**
 * Full plugin list for the left menu. Sidecar health only toggles Installed vs Missing.
 * @param {{ capabilities?: object[] }|null|undefined} health
 */
export function listStudioPluginCatalog(health) {
  const liveRows = listSidecarCapabilityRows(health);
  const liveById = new Map();
  for (const row of liveRows) {
    liveById.set(row.id, row);
    liveById.set(normalizeSidecarExtraId(row.id), row);
  }

  return STUDIO_SIDECAR_PLUGIN_CATALOG.map((plugin) => {
    const extraId = normalizeSidecarExtraId(plugin.id);
    const live = liveById.get(extraId) || liveById.get(plugin.id);
    return {
      ...plugin,
      extraId,
      title: live?.title || plugin.title,
      install_hint: SIDECAR_EXTRA_NPM[extraId] ? (live?.install_hint || SIDECAR_EXTRA_NPM[extraId]) : "",
      available: Boolean(live?.available),
      enabled: live?.enabled,
      dependenciesInstalled: live?.dependenciesInstalled,
      runtimeReady: live?.runtimeReady,
      offlineReady: live?.offlineReady,
      models: live?.models,
      configured: live?.configured,
      commercial_use: live?.commercial_use ?? null,
      license: live?.license || "",
      tasks: Array.isArray(live?.tasks) ? live.tasks : [],
    };
  });
}

/**
 * Normalize a Tauri pip-progress event for a plugin row.
 * @param {{ extraId?: string, extra_id?: string, line?: string|null, parsedBytes?: number|null, parsed_bytes?: number|null }|null|undefined} payload
 * @returns {{ extraId: string, line: string, parsedBytes: number|null }}
 */
export function sidecarPluginInstallProgressFromEvent(payload) {
  if (!payload || typeof payload !== "object") {
    return { extraId: "", line: "", parsedBytes: null };
  }
  const extraId = normalizeSidecarExtraId(payload.extraId || payload.extra_id || "");
  const line = String(payload.line || "").trim();
  const parsedBytes =
    typeof payload.parsedBytes === "number"
      ? payload.parsedBytes
      : typeof payload.parsed_bytes === "number"
        ? payload.parsed_bytes
        : parsePipProgressBytes(line);
  return { extraId, line, parsedBytes };
}

/**
 * Rough percent from downloaded bytes vs typical extra size. Null when unknown.
 * @param {string} extraId
 * @param {number|null|undefined} parsedBytes
 * @returns {number|null}
 */
export function sidecarPluginInstallPercent(extraId, parsedBytes) {
  const spec = STARTUP_INSTALL_SPECS[normalizeSidecarExtraId(extraId)];
  const bytes = typeof parsedBytes === "number" ? parsedBytes : 0;
  if (!spec?.estimatedBytes || bytes <= 0) return null;
  return Math.min(99, Math.max(1, Math.round((bytes / spec.estimatedBytes) * 100)));
}

/**
 * Status line under an installing plugin row.
 * @param {{ extraId?: string, line?: string, parsedBytes?: number|null }|null|undefined} progress
 */
export function formatSidecarPluginInstallProgress(progress) {
  if (!progress) return "";
  const percent = sidecarPluginInstallPercent(progress.extraId, progress.parsedBytes);
  const line = String(progress.line || "").trim();
  const size =
    typeof progress.parsedBytes === "number" && progress.parsedBytes > 0
      ? formatByteSize(progress.parsedBytes)
      : "";
  const parts = [];
  if (percent != null) parts.push(`${percent}%`);
  else if (size) parts.push(size);
  if (line) parts.push(line);
  return parts.join(" · ");
}

/**
 * Install button label while pip is running.
 * @param {{ extraId?: string, parsedBytes?: number|null }|null|undefined} progress
 */
export function formatSidecarPluginInstallBusyLabel(progress) {
  const percent = sidecarPluginInstallPercent(progress?.extraId, progress?.parsedBytes);
  if (percent != null) return `${percent}%`;
  return "Installing…";
}
