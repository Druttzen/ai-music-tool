"use client";

import { beginProcess } from "../lib/process-status";

import { useCallback, useEffect, useRef, useState } from "react";
import { useDesktopHost } from "../hooks/use-desktop-host";
import { Panel } from "./ui-blocks";
import { GUIDED_PANEL_IDS } from "../lib/suno-guided-step-focus";
import {
  useProjectWorkspaceActions,
  useProjectWorkspaceAnalyzerState,
} from "../context/project-workspace-context";
import { GuidedFocusPanel } from "./guided-focus-panel";

import { fetchSidecarHealth, getManagedSidecarStatus } from "../lib/sidecar-bridge";
import {
  formatSidecarDeviceSummary,
  formatSidecarExtraRowStatus,
  formatSidecarInstallEnvChip,
  formatSidecarProcessChip,
  sortSidecarCapabilityRows,
  sidecarExtraNeedsVoiceSetup,
} from "../lib/sidecar-capabilities";
import {
  formatSidecarPluginInstallBusyLabel,
  formatSidecarPluginInstallProgress,
  listStudioPluginCatalog,
  sidecarPluginInstallPercent,
  sidecarPluginInstallProgressFromEvent,
} from "../lib/studio-plugin-catalog";
import {
  formatSidecarExtraInstallStatus,
  confirmSidecarExtraInstalled,
  installSidecarExtra,
  listInstalledSidecarExtras,
  MUSICGEN_MODEL_PRESETS,
  prepareMusicGenModel,
  uninstallSidecarExtra,
  isSidecarExtraAllowlisted,
  normalizeSidecarExtraId,
  probeSidecarExtraInstallEnv,
  reportSidecarExtraInstallIfFailed,
  sidecarExtraInstallEnvAllowsPip,
  sidecarExtraInstallStatusTone,
  sidecarExtraRowIsInstalled,
  subscribeSidecarExtraInstallProgress,
} from "../lib/sidecar-extra-install-client";
import { SIDECAR_EXTRAS_CHANGED_EVENT } from "../lib/sidecar-startup-install";
import { beginSidecarInstallBatch } from "../lib/sidecar-install-activity";
import { SidecarModelAccess } from "./sidecar-model-access";
import { describeSidecarInstallFailure } from "../lib/sidecar-install-failure";

function needsMelbandModels(row) {
  return normalizeSidecarExtraId(row.extraId || row.id) === "stems-melband" &&
    ["melband-clean", "melband"].some((name) => row.models?.[name] === false);
}

function needsPluginAction(row, tracked, error) {
  const id = row.extraId || row.id;
  return isSidecarExtraAllowlisted(id) && Boolean(
    error || (!sidecarExtraNeedsVoiceSetup(row) && (
      row.enabled === false || row.runtimeReady === false || needsMelbandModels(row) ||
      !(sidecarExtraRowIsInstalled(tracked, row) || row.available || row.dependenciesInstalled)
    )),
  );
}

/** @param {"ok"|"info"|"warn"|"muted"|"bad"} tone */
function statusChipClass(tone) {
  switch (tone) {
    case "ok":
      return "border-emerald-400/35 bg-emerald-500/15 text-emerald-50";
    case "info":
      return "border-cyan-400/35 bg-cyan-500/15 text-cyan-50";
    case "warn":
      return "border-amber-400/35 bg-amber-500/15 text-amber-50";
    case "bad":
      return "border-rose-400/35 bg-rose-500/15 text-rose-50";
    default:
      return "border-white/15 bg-black/30 text-white/60";
  }
}

export function AddonsPanel() {
  const { setStatusWithTime, refreshSidecarCapabilities } = useProjectWorkspaceActions();
  const { sidecarAiStatus, stemSeparationBusy, generateMusicBusy, generateSongBusy, vocalTransformBusy, localCoverRemixBusy } = useProjectWorkspaceAnalyzerState();
  const audioEngineBusy = Boolean(stemSeparationBusy || generateMusicBusy || generateSongBusy || vocalTransformBusy || localCoverRemixBusy);
  const desktop = useDesktopHost();

  const [capabilityRows, setCapabilityRows] = useState(() => listStudioPluginCatalog(null));
  const [deviceSummary, setDeviceSummary] = useState("");
  const [sidecarError, setSidecarError] = useState("");
  const [capabilityCounts, setCapabilityCounts] = useState({ available: 0, total: 0 });
  const [installEnv, setInstallEnv] = useState(
    /** @type {{ mode: string, writable: boolean, message: string }|null} */ (null),
  );
  const [busyKey, setBusyKey] = useState(/** @type {string|null} */ (null));
  const [extraErrors, setExtraErrors] = useState(/** @type {Record<string, string>} */ ({}));
  const [extrasLoaded, setExtrasLoaded] = useState(false);
  const [installedExtras, setInstalledExtras] = useState(() => new Set());
  const downloadingAll = useRef(false);
  const refreshGeneration = useRef(0);
  const [downloadAllProgress, setDownloadAllProgress] = useState(null);
  const [musicGenPreset, setMusicGenPreset] = useState("stereo-small");
  const [modelSetup, setModelSetup] = useState(null);
  const [preparedMusicGenModels, setPreparedMusicGenModels] = useState({});
  const [installProgress, setInstallProgress] = useState(
    /** @type {{ extraId: string, line: string, parsedBytes: number|null }|null} */ (null),
  );



  const refreshExtras = useCallback(async ({ fresh = false } = {}) => {
    const generation = ++refreshGeneration.current;
    const [installed, httpHealth, nativeStatus] = await Promise.all([
      listInstalledSidecarExtras().catch(() => []),
      fetchSidecarHealth({ fresh }).catch(() => null),
      desktop ? getManagedSidecarStatus().catch(() => null) : null,
    ]);
    if (generation !== refreshGeneration.current) return;
    const nativeError = !nativeStatus?.ready ? nativeStatus?.error || "" : "";
    const health = nativeError && !nativeStatus?.spawned ? null : httpHealth;
    const tracked = new Set(installed.map(normalizeSidecarExtraId));
    const catalog = listStudioPluginCatalog(health);
    // Merge health-available allowlisted extras so Uninstall shows even if
    // installed-extras.json was wiped while packages remain in the venv.
    const plugins = catalog.filter((row) => isSidecarExtraAllowlisted(row.extraId));
    for (const row of plugins) {
      if (sidecarExtraRowIsInstalled(tracked, row)) {
        tracked.add(normalizeSidecarExtraId(row.extraId || row.id));
      }
    }
    setInstalledExtras(tracked);
    setCapabilityRows(catalog);
    setDeviceSummary(formatSidecarDeviceSummary(health));
    setSidecarError(nativeError);
    setCapabilityCounts({
      available: plugins.filter((r) => r.enabled !== false && (r.runtimeReady ?? r.available)).length,
      total: plugins.length,
    });
    setExtrasLoaded(true);
  }, [desktop]);

  const refreshInstallEnv = useCallback(async () => {
    try {
      setInstallEnv(await probeSidecarExtraInstallEnv());
    } catch {
      setInstallEnv({
        mode: "bundled-readonly",
        writable: false,
        message: "Could not probe sidecar install environment",
      });
    }
  }, []);

  useEffect(() => {
    const timer = setTimeout(() => {
      void refreshExtras();
      void refreshInstallEnv();
    }, 0);
    return () => clearTimeout(timer);
  }, [refreshExtras, refreshInstallEnv]);

  useEffect(() => {
    if (sidecarAiStatus === "checking") return undefined;
    const timer = setTimeout(() => {
      void refreshExtras();
    }, 0);
    return () => clearTimeout(timer);
  }, [sidecarAiStatus, refreshExtras]);

  useEffect(() => {
    const onExtrasChanged = (event) => {
      const repairedId = event?.detail?.repairedExtraId;
      if (repairedId) setExtraErrors((prev) => ({ ...prev, [repairedId]: "" }));
      void refreshExtras();
      void refreshInstallEnv();
    };
    window.addEventListener(SIDECAR_EXTRAS_CHANGED_EVENT, onExtrasChanged);
    return () => window.removeEventListener(SIDECAR_EXTRAS_CHANGED_EVENT, onExtrasChanged);
  }, [refreshExtras, refreshInstallEnv]);

  useEffect(() => {
    return subscribeSidecarExtraInstallProgress((payload) => {
      const parsed = sidecarPluginInstallProgressFromEvent(payload);
      setInstallProgress((prev) => {
        const extraId = parsed.extraId || prev?.extraId || "";
        if (prev?.extraId && parsed.extraId && parsed.extraId !== prev.extraId) {
          return prev;
        }
        if (!extraId && !parsed.line) return prev;
        return {
          extraId,
          line: parsed.line || prev?.line || "",
          parsedBytes:
            typeof parsed.parsedBytes === "number" ? parsed.parsedBytes : (prev?.parsedBytes ?? null),
        };
      });
    });
  }, []);







  const onInstallExtra = useCallback(
    async (extraId, { batch = false } = {}) => {
      if (audioEngineBusy) {
        setStatusWithTime("Wait for the current audio job to finish before setting up models.", "info");
        return false;
      }
      if (downloadingAll.current && !batch) return false;
      const id = normalizeSidecarExtraId(extraId);
      if (!desktop || !isSidecarExtraAllowlisted(id)) {
        setStatusWithTime("Internal plugins are installed from Studio’s desktop Plugins panel.", "info");
        return false;
      }
      if (installEnv?.mode === "bundled-readonly") {
        setStatusWithTime("Studio’s internal runtime is incomplete. Uninstall Studio, then reinstall it using the current installer.", "warning");
        return false;
      }
      setBusyKey(`extra:${id}`);
      setInstallProgress({ extraId: id, line: "", parsedBytes: null });
      setExtraErrors((prev) => {
        if (!prev[id]) return prev;
        const next = { ...prev };
        delete next[id];
        return next;
      });
      try {
        setStatusWithTime(`Installing sidecar extra (${id})…`);
        const result = await installSidecarExtra(id);
        const tone = sidecarExtraInstallStatusTone(result);
        setStatusWithTime(formatSidecarExtraInstallStatus(result), tone);
        reportSidecarExtraInstallIfFailed(`addons.install:${id}`, result);
        if (tone === "error" || result?.ok === false) {
          setExtraErrors((prev) => ({
            ...prev,
            [id]: formatSidecarExtraInstallStatus(result),
          }));
        }
        const health = await refreshSidecarCapabilities(result?.ok ? { waitForExtraId: id } : undefined);
        if (result?.ok) confirmSidecarExtraInstalled(id, health);
        await refreshExtras();
        await refreshInstallEnv();
        if (result?.ok && tone !== "error") {
          window.dispatchEvent(new CustomEvent(SIDECAR_EXTRAS_CHANGED_EVENT, { detail: { repairedExtraId: id } }));
        }
        return result?.ok === true && tone !== "error";
      } catch (error) {
        reportSidecarExtraInstallIfFailed(`addons.install:${id}`, null, error);
        const msg = formatSidecarExtraInstallStatus({
          ok: false,
          error: error instanceof Error ? error.message : typeof error === "string" ? error : "Could not install extra",
        });
        setExtraErrors((prev) => ({ ...prev, [id]: msg }));
        setStatusWithTime(msg, "error");
        return false;
      } finally {
        if (!batch) setBusyKey(null);
        setInstallProgress(null);
      }
    },
    [audioEngineBusy, desktop, installEnv, refreshExtras, refreshInstallEnv, refreshSidecarCapabilities, setStatusWithTime],
  );

  const missingExtras = capabilityRows.filter((row) =>
    needsPluginAction(row, installedExtras, extraErrors[row.extraId]),
  );

  const onDownloadAll = async () => {
    if (busyKey || downloadingAll.current || !desktop || !extrasLoaded || !canPipInstall || bundledReadonly) return;
    const seen = new Set();
    const queue = missingExtras.filter((row) => {
      const id = normalizeSidecarExtraId(row.extraId || row.id);
      if (seen.has(id)) return false;
      seen.add(id);
      return true;
    });
    if (!queue.length) return;
    downloadingAll.current = true;
    const finishBatch = beginSidecarInstallBatch();
    let completed = 0;
    let failed = 0;
    const total = queue.length;
    const process = beginProcess("Download all addons");
    try {
      for (const row of queue) {
        process.progress({ phase: `Installing ${row.title}`, completed, total, unit: "addons checked", pct: completed / total * 100 });
        setDownloadAllProgress({ completed, failed, total, title: row.title, running: true });
        const ok = await onInstallExtra(row.extraId || row.id, { batch: true });
        completed += 1;
        if (!ok) failed += 1;
      }
      setStatusWithTime(
        failed
          ? `Download all finished: ${completed - failed} installed, ${failed} failed. See each plugin for details and Retry.`
          : `Download all finished: ${completed} plugins installed.`,
        failed ? "error" : "info",
      );
      process.finish(failed ? "error" : "done", failed ? `${completed - failed} installed, ${failed} failed` : "");
    } finally {
      process.finish("error", "Download all interrupted");
      finishBatch();
      downloadingAll.current = false;
      setBusyKey(null);
      setInstallProgress(null);
      setDownloadAllProgress({ completed, failed, total, title: "", running: false });
    }
  };

  const onPrepareMusicGen = async () => {
    if (busy || !desktop || !canPipInstall) return;
    const preset = musicGenPreset;
    setBusyKey("model:generate");
    setInstallProgress({ extraId: "generate", line: "", parsedBytes: null });
    setModelSetup(null);
    try {
      const message = await prepareMusicGenModel(preset);
      setPreparedMusicGenModels((prev) => ({ ...prev, [preset]: true }));
      setModelSetup({ message });
      await refreshSidecarCapabilities();
      await refreshExtras({ fresh: true });
      window.dispatchEvent(new CustomEvent(SIDECAR_EXTRAS_CHANGED_EVENT));
    } catch (error) {
      const message = typeof error === "string" ? error : error?.message || "Could not prepare MusicGen model";
      const diagnosis = describeSidecarInstallFailure(message);
      setModelSetup({
        message: diagnosis.kind === "model-access" ? `${diagnosis.message} ${diagnosis.actionUrl}` : message,
        error: true,
        needsAccess: diagnosis.kind === "model-access",
      });
    } finally {
      setBusyKey(null);
      setInstallProgress(null);
    }
  };

  const onUninstallExtra = useCallback(
    async (extraId) => {
      const id = normalizeSidecarExtraId(extraId);
      setBusyKey(`uninstall:${id}`);
      try {
        setStatusWithTime(`Uninstalling sidecar extra (${id})…`);
        const result = await uninstallSidecarExtra(id);
        setStatusWithTime(
          formatSidecarExtraInstallStatus(result),
          result?.ok ? "info" : "error",
        );
        reportSidecarExtraInstallIfFailed(`addons.uninstall:${id}`, result);
        if (result?.ok) {
          await refreshSidecarCapabilities();
          await refreshExtras();
          await refreshInstallEnv();
          window.dispatchEvent(new CustomEvent(SIDECAR_EXTRAS_CHANGED_EVENT, { detail: { removedExtraId: id } }));
        }
      } catch (error) {
        reportSidecarExtraInstallIfFailed(`addons.uninstall:${id}`, null, error);
        setStatusWithTime(
          error instanceof Error ? error.message : "Could not uninstall extra",
          "error",
        );
      } finally {
        setBusyKey(null);
      }
    },
    [refreshExtras, refreshInstallEnv, refreshSidecarCapabilities, setStatusWithTime],
  );

  const busy = busyKey !== null || downloadAllProgress?.running === true || audioEngineBusy;
  const bundledReadonly = installEnv?.mode === "bundled-readonly";
  const userDataBootstrap = installEnv?.mode === "user-data-bootstrap";
  const canPipInstall = !bundledReadonly && sidecarExtraInstallEnvAllowsPip(installEnv);
  const installButtonLabel = (rowBusy) => {
    if (rowBusy) return "Installing…";
    if (bundledReadonly || !canPipInstall) return "Unavailable";
    if (!desktop) return "Unavailable";
    return userDataBootstrap ? "Install (first-time setup)" : "Install";
  };

  const processChip = formatSidecarProcessChip(sidecarError ? "offline" : sidecarAiStatus);
  const envChip = formatSidecarInstallEnvChip(installEnv);
  const extrasEmptyHint =
    sidecarAiStatus !== "ready"
      ? "Sidecar offline — internal plugins stay listed while Studio reconnects."
      : extrasLoaded
        ? "No installable sidecar plugins reported."
        : "Checking sidecar plugins…";

  return (
    <GuidedFocusPanel panelId={GUIDED_PANEL_IDS.plugins} column="left">
      <Panel
        title="Plugins"
        hint={desktop
          ? "Install, repair or disable Studio’s internal audio plugins."
          : "View audio plugin status and requirements."}
        className="max-w-full"
      >
        {desktop ? <SidecarModelAccess required={modelSetup?.needsAccess || Object.values(extraErrors).some((error) => describeSidecarInstallFailure(error).kind === "model-access")} /> : null}
        <div
          data-testid="addons-status-strip"
          className="mb-3 min-w-0 space-y-2 overflow-hidden rounded-xl border border-white/10 bg-black/25 px-3 py-2"
        >
          <div className="flex min-w-0 flex-wrap items-center gap-1.5">
            <span
              data-testid="addons-sidecar-process"
              className={`max-w-full truncate rounded-full border px-2 py-0.5 text-[10px] font-black uppercase tracking-wider ${statusChipClass(processChip.tone)}`}
            >
              {processChip.label}
            </span>
            <span
              data-testid="addons-install-env"
              className={`max-w-full truncate rounded-full border px-2 py-0.5 text-[10px] font-black uppercase tracking-wider ${statusChipClass(envChip.tone)}`}
              title={envChip.detail || undefined}
            >
              {envChip.label}
            </span>
            {capabilityCounts.total > 0 ? (
              <span
                data-testid="addons-sidecar-capabilities"
                className="max-w-full truncate rounded-full border border-white/15 bg-black/30 px-2 py-0.5 text-[10px] font-black uppercase tracking-wider text-white/65"
              >
                {capabilityCounts.available}/{capabilityCounts.total} ready
              </span>
            ) : null}
          </div>
          {deviceSummary ? (
            <p className="break-words text-[11px] text-white/65">
              Device: <span className="text-white/80">{deviceSummary}</span>
            </p>
          ) : null}
          {sidecarError ? <p className="break-words text-[11px] text-amber-100">{sidecarError}</p> : null}
          {envChip.detail ? (
            <p data-testid="addons-install-env-detail" className="break-words text-[11px] leading-relaxed text-white/55">
              {envChip.detail}
            </p>
          ) : null}
        </div>



        <div className="mt-4 min-w-0 space-y-2">
          <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
            <div className="min-w-0 truncate text-[10px] font-bold uppercase tracking-wider text-white/45">
              Sidecar plugins
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                data-testid="addons-download-all"
                disabled={busy || !desktop || !extrasLoaded || !canPipInstall || bundledReadonly || missingExtras.length === 0}
                onClick={() => void onDownloadAll()}
                className="shrink-0 rounded-md border border-cyan-400/40 bg-cyan-500/15 px-2 py-1 text-[11px] font-bold text-cyan-50 hover:bg-cyan-500/25 disabled:opacity-50"
              >
                {downloadAllProgress?.running ? "Downloading…" : "Download all"}
              </button>
              <button
                type="button"
                data-testid="addons-refresh-status"
                disabled={busy}
                onClick={() => {
                  void refreshExtras({ fresh: true });
                  void refreshInstallEnv();
                }}
                className="shrink-0 rounded-md border border-white/15 bg-black/20 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-white/55 hover:bg-white/10 disabled:opacity-50"
              >
                Refresh
              </button>
            </div>
          </div>
          <p className="break-words text-[11px] text-white/50">
            Install missing plugins and repair incomplete model downloads one at a time. Downloads can be several GB. Voice models may need separate setup.
          </p>
          {downloadAllProgress ? (
            <div role="status" data-testid="addons-download-all-status" className="space-y-1 text-[11px] text-cyan-100/80">
              <p className="break-words">
                {downloadAllProgress.running
                  ? `${downloadAllProgress.completed} / ${downloadAllProgress.total} completed · Downloading ${downloadAllProgress.title}`
                  : `${downloadAllProgress.completed - downloadAllProgress.failed} installed · ${downloadAllProgress.failed} failed`}
                {downloadAllProgress.running && downloadAllProgress.failed > 0 ? ` · ${downloadAllProgress.failed} failed` : ""}
              </p>
              <progress
                aria-label="Download all progress"
                max={downloadAllProgress.total}
                value={downloadAllProgress.completed}
                className="h-1.5 w-full accent-cyan-400"
              />
            </div>
          ) : null}
          {capabilityRows.length === 0 ? (
            <p className="break-words text-[11px] text-white/40">{extrasEmptyHint}</p>
          ) : (
            <ul
              className="max-h-[min(52vh,28rem)] space-y-2 overflow-x-hidden overflow-y-auto pr-1"
              data-testid="addons-capability-list"
            >
              {sortSidecarCapabilityRows(capabilityRows, extraErrors, normalizeSidecarExtraId).map((cap) => {
                const id = normalizeSidecarExtraId(cap.extraId || cap.id);
                const hint = cap.install_hint;
                const rowBusy = busyKey === `extra:${id}` || busyKey === `uninstall:${id}` || busyKey === `model:${id}`;
                const err = extraErrors[id];
                const needsVoiceSetup = sidecarExtraNeedsVoiceSetup(cap);
                const managed = isSidecarExtraAllowlisted(id);
                const pipInstalled = sidecarExtraRowIsInstalled(installedExtras, cap);
                const installed = cap.enabled !== false && (pipInstalled || Boolean(cap.available));
                const canPrepareMusicGen = desktop && canPipInstall && installed && cap.dependenciesInstalled !== false;
                const musicGenSetupHint = !desktop
                  ? "Open Studio desktop to download models."
                  : !canPipInstall
                    ? "Finish local engine setup to unlock model downloads."
                    : !canPrepareMusicGen
                      ? "Install or repair the MusicGen plugin to unlock model downloads."
                      : "";
                const missingStemModels = installed && needsMelbandModels(cap);
                const needsAction = needsPluginAction(cap, installedExtras, err);
                const rowProgress =
                  rowBusy && installProgress && normalizeSidecarExtraId(installProgress.extraId) === id
                    ? installProgress
                    : null;
                const progressPercent = sidecarPluginInstallPercent(
                  rowProgress?.extraId,
                  rowProgress?.parsedBytes,
                );
                const progressText = formatSidecarPluginInstallProgress(rowProgress);
                const rowStatus = managed
                  ? formatSidecarExtraRowStatus(cap, { installing: rowBusy, error: err, tracked: pipInstalled })
                  : (cap.runtimeReady ?? cap.available)
                    ? { label: "Ready", tone: "ok", borderClass: "border-emerald-400/25 bg-emerald-500/5" }
                    : { label: cap.bundled ? "Built in" : "Requires a stem engine", tone: "muted", borderClass: "border-white/10 bg-black/25" };
                const tasks = Array.isArray(cap.tasks) ? cap.tasks : [];
                const actionLabel = err
                  ? "Retry"
                  : rowBusy
                    ? formatSidecarPluginInstallBusyLabel(rowProgress)
                    : needsAction && (!desktop || !canPipInstall)
                      ? "Unavailable"
                    : needsVoiceSetup
                      ? "Engine installed"
                    : missingStemModels
                      ? "Repair models"
                    : needsAction && installed
                      ? "Repair setup"
                    : installed
                      ? "Installed"
                      : installButtonLabel(false);
                return (
                  <li
                    key={cap.id}
                    id={`studio-plugin-${id}`}
                    data-testid={`addons-cap-${id}`}
                    data-available={installed ? "true" : "false"}
                    data-status={rowStatus.label.toLowerCase()}
                    className={`min-w-0 scroll-mt-6 overflow-hidden rounded-xl border px-3 py-2 ${rowStatus.borderClass}`}
                  >
                    <div className="flex min-w-0 flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
                      <div className="min-w-0 flex-1 overflow-hidden">
                        <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                          <div className="min-w-0 break-words text-xs font-bold text-white/90">{cap.title}</div>
                          <span
                            className={`shrink-0 rounded-full border px-1.5 py-0.5 text-[9px] font-black uppercase tracking-wider ${statusChipClass(rowStatus.tone)}`}
                          >
                            {rowStatus.label}
                          </span>
                          {cap.commercial_use === false ? (
                            <span className="shrink-0 rounded-full border border-amber-400/30 bg-amber-500/10 px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-wider text-amber-100/80">
                              Non-commercial
                            </span>
                          ) : null}
                        </div>
                        {cap.blurb ? (
                          <p className="mt-1 break-words text-[11px] leading-snug text-white/55">{cap.blurb}</p>
                        ) : null}
                        {needsVoiceSetup ? (
                          <p className="mt-1 break-words text-[11px] leading-snug text-amber-100/80">
                            {id === "diffsinger"
                              ? "Engine installed. In Studio’s data folder, add acoustic and vocoder checkpoints plus a compatible variance model under addons/diffsinger/source, set acoustic_exp and variance_exp in addons/diffsinger/voice.json, then restart Studio."
                              : "Engine installed. In Studio’s data folder, set AIMC_RVC_MODEL in sidecar/.env.vocal to your RVC voice checkpoint (.pth), then restart Studio."}
                          </p>
                        ) : null}
                        {missingStemModels ? (
                          <p className="mt-1 text-[11px] leading-snug text-amber-100/80">
                            Some vocal models are missing. Repair models prepares both Clean vocals and Mel-Band standard.
                          </p>
                        ) : null}
                        {tasks.length > 0 ? (
                          <p className="mt-1 flex max-w-full flex-wrap gap-1 overflow-hidden">
                            {tasks.map((task) => (
                              <span
                                key={task}
                                className="max-w-full truncate rounded border border-white/10 bg-black/25 px-1.5 py-0.5 font-mono text-[9px] text-white/45"
                                title={task}
                              >
                                {task}
                              </span>
                            ))}
                          </p>
                        ) : null}
                        {cap.requires ? (
                          <div className="mt-1 flex flex-wrap gap-2 text-[11px] text-cyan-100">
                            {cap.requires.map((dependency) => (
                              <a key={dependency} href={`#studio-plugin-${dependency}`} className="underline">
                                {capabilityRows.find((row) => row.extraId === dependency)?.title || dependency}
                              </a>
                            ))}
                          </div>
                        ) : null}
                        {hint ? (
                          <code className="mt-1 block max-w-full break-words font-mono text-[10px] text-cyan-100/70">
                            {hint}
                          </code>
                        ) : null}
                        {cap.license ? (
                          <p className="mt-0.5 max-w-full truncate text-[10px] text-white/40" title={cap.license}>
                            {cap.license}
                          </p>
                        ) : null}
                        {err ? (
                          <p className="mt-1 break-words text-[10px] leading-snug text-rose-200/90">{err}</p>
                        ) : null}
                        {rowBusy ? (
                          <div data-testid={`addons-install-progress-${id}`} className="mt-1 min-w-0 space-y-1">
                            <div className="h-1 overflow-hidden rounded-full bg-white/10">
                              <div
                                className="h-full bg-cyan-400/80 transition-[width] duration-300"
                                style={{ width: `${progressPercent ?? 8}%` }}
                              />
                            </div>
                            <p className="break-words text-[10px] leading-snug text-cyan-100/75">
                              {progressText ||
                                "Pip install in progress — large extras can take several minutes."}
                            </p>
                          </div>
                        ) : null}
                      </div>
                      {managed ? <div className="flex w-full shrink-0 flex-col gap-1 sm:w-[7.5rem]">
                        <button
                          type="button"
                          data-testid={`addons-install-${id}`}
                          disabled={busy || !desktop || !canPipInstall || !needsAction}
                          title={actionLabel}
                          onClick={() => void onInstallExtra(id)}
                          className="w-full max-w-full truncate rounded-lg border border-cyan-400/40 bg-cyan-500/15 px-2 py-1.5 text-center text-[11px] font-bold text-cyan-50 hover:bg-cyan-500/25 disabled:opacity-50"
                        >
                          {actionLabel}
                        </button>
                        {pipInstalled && desktop ? (
                          <button
                            type="button"
                            data-testid={`addons-uninstall-${id}`}
                            disabled={busy}
                            onClick={() => void onUninstallExtra(id)}
                            className="w-full max-w-full truncate rounded-lg border border-rose-400/40 bg-rose-500/10 px-2 py-1.5 text-center text-[11px] font-bold text-rose-50 hover:bg-rose-500/20 disabled:opacity-50"
                          >
                            {busyKey === `uninstall:${id}` ? "Disabling…" : "Disable"}
                          </button>
                        ) : null}
                      </div> : null}
                    </div>
                    {id === "generate" ? (
                      <details className="mt-2 border-t border-white/10 pt-2 text-[11px] text-white/70">
                        <summary className="cursor-pointer font-bold text-cyan-100">Offline MusicGen models</summary>
                        <p className="mt-1">Extra presets can take several GB. MusicGen weights are for non-commercial use.</p>
                        {musicGenSetupHint ? <p className="mt-1 text-white/55">{musicGenSetupHint}</p> : null}
                        <label className="mt-2 block">
                          MusicGen preset
                          <select
                            value={musicGenPreset}
                            onChange={(event) => {
                              setMusicGenPreset(event.target.value);
                              setModelSetup(null);
                            }}
                            disabled={busy}
                            className="mt-1 w-full rounded-md border border-white/15 bg-black/40 p-1.5"
                          >
                            {MUSICGEN_MODEL_PRESETS.map((preset) => (
                              <option key={preset} value={preset}>
                                {preset}{preparedMusicGenModels[preset] || cap.models?.[`facebook/musicgen-${preset}`] ? " (downloaded)" : ""}
                              </option>
                            ))}
                          </select>
                        </label>
                        <button
                          type="button"
                          disabled={!canPrepareMusicGen || busy || preparedMusicGenModels[musicGenPreset] || cap.models?.[`facebook/musicgen-${musicGenPreset}`]}
                          onClick={() => void onPrepareMusicGen()}
                          className="mt-2 rounded-md border border-cyan-400/40 bg-cyan-500/15 px-2 py-1 text-cyan-50 disabled:opacity-50"
                        >
                          {busyKey === "model:generate" ? "Downloading model…" : "Download model"}
                        </button>
                        {modelSetup ? <p role="status" className={`mt-1 break-words ${modelSetup.error ? "text-rose-200" : "text-cyan-100"}`}>{modelSetup.message}</p> : null}
                      </details>
                    ) : null}
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </Panel>
    </GuidedFocusPanel>
  );
}
