"use client";

import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AudioTrackEditor } from "./audio-track-editor";
import { DropBox, Panel } from "./ui-blocks";

import { SUPPORTED_AUDIO_ACCEPT, SUPPORTED_AUDIO_LABEL } from "../lib/analyzer-file-types";
import { buildMoodWords } from "../lib/music-helpers";
import { buildMusicGenPrompt } from "../lib/musicgen-prompt";
import { LocalGeneratePanel } from "./local-generate-panel";

import { LocalCoverRemixControls } from "./local-cover-remix-controls";
import { musicGenInstallHint, missingSidecarInstallHints } from "../lib/sidecar-capabilities";
import { fetchSidecarHealth, getManagedSidecarStatus, resetSidecarHealthCache, waitForSidecar } from "../lib/sidecar-bridge";
import { isTauriApp } from "../lib/dsp-bridge";
import { SIDECAR_EXTRAS_CHANGED_EVENT } from "../lib/sidecar-startup-install";
import {
  formatSidecarExtraInstallStatus,
  installSidecarExtra,
  isSidecarExtraAllowlisted,
  normalizeSidecarExtraId,
  reportSidecarExtraInstallIfFailed,
  sidecarExtraInstallStatusTone,
} from "../lib/sidecar-extra-install-client";
import {
  SUNO_LYRICS_CHAR_TYPICAL_MAX,
  SUNO_LYRICS_CHAR_WARN,
  SUNO_STYLE_CHAR_CAP,
  SUNO_STYLE_CHAR_WARN,
} from "../lib/suno-limits";
import {
  useProjectWorkspaceActions,
  useProjectWorkspaceAnalyzerState,
  useProjectWorkspaceProjectState,
  useProjectWorkspacePromptState,
} from "../context/project-workspace-context";

import { buildSunoV55StyleFromAudioAnalysis } from "../lib/audio-to-suno-style";
import { isCoProducerLlmReady } from "../lib/co-producer-llm";

export const CenterAnalyzersPanel = memo(function CenterAnalyzersPanel() {
  const { promptEngine, idea, mood, selectedGenres, selectedSounds, selectedRhythms, tempo, coProducerLlmSettings } =
    useProjectWorkspaceProjectState();
  const { sunoFieldSlices, sourcePrompt } = useProjectWorkspacePromptState();
  const {
    sidecarAiStatus,
    sidecarGenerateAvailable,
    sidecarAcestepAvailable,
    sidecarStemsMelbandAvailable,
    sidecarVocalTransformAvailable,
    audioAnalysis,
    analyzeAudioBusy,
    audioPreviewUrl,
    audioLoudness,
    audioLoudnessBusy,
    audioStereoPhase,
    audioExportBusy,
    audioExportProgress,
    stemSeparationBusy,
    stemSeparationStems,
    generateMusicCanCancel,
    generateMusicBusy,
    generateMusicCancelRequested,
    generateSongCanCancel,
    generateSongBusy,
    generateSongCancelRequested,
    vocalTransformBusy,
    localCoverRemixBusy,
  } = useProjectWorkspaceAnalyzerState();
  const {
    analyzeAudioFile,
    updateAudioAnalysis,
    captureSnapshot,
    applyAudioToSunoStyle,
    clearAudioAnalysis,
    attachAudioFile,
    addLyricsFromInstrumentalTrack,
    handoffTrackToVoiceCharacterStudio,
    exportEnhancedAudio,
    separateStems,
    downloadStem,
    cancelMusicGeneration,
    cancelSongGeneration,
    generateMusicFromPrompt,
    generateSongFromPrompt,
    transformVocalsOnTrack,
    runLocalCoverRemix,
    copyToClipboard,
    setStatusWithTime,
    refreshSidecarCapabilities,
  } = useProjectWorkspaceActions();

  const defaultMusicGenPrompt = useMemo(
    () =>
      buildMusicGenPrompt({
        selectedGenres,
        selectedSounds,
        selectedRhythms,
        tempo,
        idea,
        moodWords: buildMoodWords(mood),
        audioAnalysis,
      }),
    [audioAnalysis, idea, mood, selectedGenres, selectedRhythms, selectedSounds, tempo],
  );

  const [sidecarHealth, setSidecarHealth] = useState(null);
  const healthRefreshGeneration = useRef(0);
  const audioEngineBusy = stemSeparationBusy || generateMusicBusy || generateSongBusy || vocalTransformBusy || localCoverRemixBusy;
  useEffect(() => {
    if (sidecarAiStatus !== "ready") {
      healthRefreshGeneration.current += 1;
      setSidecarHealth(null);
      return undefined;
    }
    let cancelled = false;
    const refresh = () => {
      const generation = ++healthRefreshGeneration.current;
      resetSidecarHealthCache();
      void fetchSidecarHealth().then((h) => {
        if (!cancelled && generation === healthRefreshGeneration.current) setSidecarHealth(h);
      });
    };
    refresh();
    window.addEventListener(SIDECAR_EXTRAS_CHANGED_EVENT, refresh);
    return () => {
      cancelled = true;
      healthRefreshGeneration.current += 1;
      window.removeEventListener(SIDECAR_EXTRAS_CHANGED_EVENT, refresh);
    };
  }, [sidecarAiStatus, sidecarGenerateAvailable, sidecarAcestepAvailable, sidecarStemsMelbandAvailable, sidecarVocalTransformAvailable]);

  const musicGenHint = musicGenInstallHint(sidecarHealth);
  const missingCaps = missingSidecarInstallHints(sidecarHealth).filter((cap) => isSidecarExtraAllowlisted(cap.id));
  const llmStyleReady = isCoProducerLlmReady(coProducerLlmSettings);
  const desktop = isTauriApp();
  const [extraInstallBusy, setExtraInstallBusy] = useState(/** @type {string|null} */ (null));
  const [engineStartBusy, setEngineStartBusy] = useState(false);
  const rvcAvailable = Boolean(sidecarHealth?.vocal_rvc_available);

  const onStartLocalEngine = useCallback(async () => {
    const generation = ++healthRefreshGeneration.current;
    setEngineStartBusy(true);
    try {
      setStatusWithTime("Starting local audio engines…");
      if (!await waitForSidecar(isTauriApp() ? 120_000 : 60_000)) {
        const status = await getManagedSidecarStatus().catch(() => null);
        throw new Error(status?.error || "Local audio engines could not start. Open Plugins to check Sidecar status.");
      }
      const health = await refreshSidecarCapabilities();
      if (health && generation === healthRefreshGeneration.current) setSidecarHealth(health);
      window.dispatchEvent(new CustomEvent("aimc-sidecar-refresh"));
      setStatusWithTime("Local audio engine status refreshed");
    } catch (err) {
      setStatusWithTime(err instanceof Error ? err.message : "Could not start local engines", "error");
    } finally {
      setEngineStartBusy(false);
    }
  }, [refreshSidecarCapabilities, setStatusWithTime]);

  const onInstallMissingExtra = useCallback(
    async (extraId) => {
      if (audioEngineBusy) {
        setStatusWithTime("Wait for the current audio job to finish before setting up models.", "info");
        return;
      }
      const generation = ++healthRefreshGeneration.current;
      const id = normalizeSidecarExtraId(extraId);
      setExtraInstallBusy(id);
      try {
        setStatusWithTime(`Installing sidecar extra (${id})…`);
        const result = await installSidecarExtra(id);
        setStatusWithTime(
          formatSidecarExtraInstallStatus(result),
          sidecarExtraInstallStatusTone(result),
        );
        reportSidecarExtraInstallIfFailed(`addons.install:${id}`, result);
        const health = await refreshSidecarCapabilities({ waitForExtraId: id });
        if (health && generation === healthRefreshGeneration.current) setSidecarHealth(health);
        if (result?.ok) {
          window.dispatchEvent(new CustomEvent(SIDECAR_EXTRAS_CHANGED_EVENT, { detail: { repairedExtraId: id } }));
        }
      } catch (err) {
        reportSidecarExtraInstallIfFailed(`addons.install:${id}`, null, err);
        setStatusWithTime(err instanceof Error ? err.message : "Could not install extra", "error");
      } finally {
        setExtraInstallBusy(null);
      }
    },
    [audioEngineBusy, refreshSidecarCapabilities, setStatusWithTime],
  );


  const audioStylePreview = useMemo(
    () => (audioAnalysis ? buildSunoV55StyleFromAudioAnalysis(audioAnalysis).styleLine : ""),
    [audioAnalysis],
  );

  return (
    <>
      <Panel
        title="Drag & Drop Analyzers"
        data-testid="drag-drop-analyzers"
        hint="Optional Polish-step tools — track report with waveform, Preview monitor, EBU R128 LUFS/dBTP, studio export (WAV16/24/32 · FLAC · MP3 · AAC/M4A; Streaming −14 LUFS), merge into Suno v6 Style, Goal, and Notes. Audio DNA builds paste-ready Style tags (genre → mood → sounds → production)."
      >
        <div className="mb-3 flex flex-wrap items-center gap-2">
          <span
            className={`rounded-full border px-2.5 py-1 font-mono text-[10px] ${
              sidecarAiStatus === "ready"
                ? "border-emerald-400/40 bg-emerald-500/15 text-emerald-100"
                : sidecarAiStatus === "checking"
                  ? "border-cyan-400/30 bg-cyan-500/10 text-cyan-100"
                  : sidecarAiStatus === "standby"
                    ? "border-amber-400/35 bg-amber-500/10 text-amber-50"
                    : "border-white/15 bg-black/30 text-white/45"
            }`}
            title="Local librosa sidecar for tempo/key analysis"
          >
            AI sidecar:{" "}
            {sidecarAiStatus === "ready"
              ? "librosa ready"
              : sidecarAiStatus === "checking"
                ? "checking…"
                : sidecarAiStatus === "standby"
                  ? "on-demand (starts when you analyze)"
                  : "offline (heuristic BPM/key)"}
          </span>
          <span
            className={`rounded-full border px-2.5 py-1 font-mono text-[10px] ${
              sidecarGenerateAvailable
                ? "border-violet-400/40 bg-violet-500/15 text-violet-100"
                : sidecarAiStatus === "ready"
                  ? "border-amber-400/35 bg-amber-500/10 text-amber-50"
                  : "border-white/15 bg-black/30 text-white/45"
            }`}
            title={`MusicGen preview via sidecar POST /generate (${musicGenHint})`}
          >
            MusicGen:{" "}
            {sidecarGenerateAvailable
              ? "ready"
              : sidecarAiStatus === "ready"
                ? `install extra (${musicGenHint})`
                : "needs sidecar"}
          </span>
          <span
            className={`rounded-full border px-2.5 py-1 font-mono text-[10px] ${
              sidecarAcestepAvailable
                ? "border-rose-400/40 bg-rose-500/15 text-rose-100"
                : sidecarAiStatus === "ready"
                  ? "border-amber-400/35 bg-amber-500/10 text-amber-50"
                  : "border-white/15 bg-black/30 text-white/45"
            }`}
            title="Full-song generation through the internal ACE-Step plugin"
          >
            ACE-Step:{" "}
            {sidecarAcestepAvailable
              ? "ready"
              : sidecarAiStatus === "ready"
                ? "Activate ACE-Step in Plugins"
                : "needs sidecar"}
          </span>
          <span
            className={`rounded-full border px-2.5 py-1 font-mono text-[10px] ${
              sidecarStemsMelbandAvailable
                ? "border-fuchsia-400/40 bg-fuchsia-500/15 text-fuchsia-100"
                : sidecarAiStatus === "ready"
                  ? "border-amber-400/35 bg-amber-500/10 text-amber-50"
                  : "border-white/15 bg-black/30 text-white/45"
            }`}
            title="Mel-Band RoFormer vocals/instrumental (npm run sidecar:stems-melband)"
          >
            Mel-Band:{" "}
            {sidecarStemsMelbandAvailable
              ? "ready"
              : sidecarAiStatus === "ready"
                ? "npm run sidecar:stems-melband"
                : "needs sidecar"}
          </span>
        </div>
        {sidecarAiStatus === "ready" && missingCaps.length ? (
          <ul className="mb-2 space-y-1.5 rounded-xl border border-white/10 bg-black/25 px-3 py-2 text-[10px] text-white/50">
            {missingCaps.map((cap) => {
              const id = normalizeSidecarExtraId(cap.id);
              return (
                <li key={cap.id} className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-mono">
                    <span className="text-white/70">{cap.title}</span>
                    {" — "}
                    <code className="text-cyan-100/80">{cap.install_hint}</code>
                  </span>
                  {desktop ? <button
                    type="button"
                    disabled={extraInstallBusy !== null || audioEngineBusy}
                    onClick={() => void onInstallMissingExtra(id)}
                    className="rounded-md border border-cyan-400/35 bg-cyan-500/15 px-2 py-0.5 font-sans text-[10px] font-bold text-cyan-50 hover:bg-cyan-500/25 disabled:opacity-50"
                  >
                    {extraInstallBusy === id ? "…" : "Install"}
                  </button> : (
                    <a href={`#studio-plugin-${id}`} className="font-sans font-bold text-cyan-100 underline">
                      View {cap.title} in Plugins
                    </a>
                  )}
                </li>
              );
            })}
            <li className="font-sans text-white/50">
              {desktop ? "Also under Plugins (left sidebar)." : "To install plugins, open the Studio desktop app."}
            </li>
          </ul>
        ) : null}
        <div
          className={`mb-3 flex flex-wrap items-center justify-between gap-x-4 gap-y-1 rounded-2xl border px-3 py-2 font-mono text-[11px] leading-snug ${
            sunoFieldSlices.style.length > SUNO_STYLE_CHAR_CAP
              ? "border-red-400/45 bg-red-500/15 text-red-100"
              : sunoFieldSlices.style.length > SUNO_STYLE_CHAR_WARN
                ? "border-amber-400/40 bg-amber-500/10 text-amber-50"
                : "border-emerald-400/30 bg-emerald-500/10 text-emerald-50"
          }`}
        >
          <span>
            Style box: {sunoFieldSlices.style.length}/{SUNO_STYLE_CHAR_CAP}
            {promptEngine !== "Suno-like" ? (
              <span className="ml-1.5 font-sans text-[10px] font-normal text-white/40">
                (same string as validator when you use Suno-like)
              </span>
            ) : null}
          </span>
          <span
            className={
              sunoFieldSlices.lyrics.length > SUNO_LYRICS_CHAR_TYPICAL_MAX
                ? "text-red-200"
                : sunoFieldSlices.lyrics.length > SUNO_LYRICS_CHAR_WARN
                  ? "text-amber-200"
                  : "text-white/55"
            }
          >
            Lyrics: {sunoFieldSlices.lyrics.length}/{SUNO_LYRICS_CHAR_TYPICAL_MAX}
          </span>
        </div>
        <div className="grid gap-3 md:grid-cols-2">
          <DropBox
            title="Drop Audio File"
            hint={SUPPORTED_AUDIO_LABEL}
            accept={SUPPORTED_AUDIO_ACCEPT}
            onFile={analyzeAudioFile}
            busy={analyzeAudioBusy}
          >
            {!audioAnalysis ? (
              <div className="mt-3 space-y-3">
                <LocalGeneratePanel
                  music={{
                    defaultPrompt: defaultMusicGenPrompt,
                    busy: generateMusicBusy,
                    canCancel: generateMusicCanCancel,
                    cancelRequested: generateMusicCancelRequested,
                    onCancel: cancelMusicGeneration,
                    available: sidecarGenerateAvailable,
                    models: sidecarHealth?.capabilities?.find(cap => cap.id === "generate")?.models,
                    installHint: musicGenHint,
                    canUseMelodyReference: !!audioPreviewUrl,
                    onGenerate: generateMusicFromPrompt,
                    compact: true,
                  }}
                  song={{
                    defaultPrompt: defaultMusicGenPrompt,
                    defaultLyrics: sunoFieldSlices.lyrics || "",
                    defaultBpm: audioAnalysis?.bpm ?? null,
                    defaultKey: audioAnalysis?.estimatedKey || "",
                    busy: generateSongBusy,
                    canCancel: generateSongCanCancel,
                    cancelRequested: generateSongCancelRequested,
                    onCancel: cancelSongGeneration,
                    available: sidecarAcestepAvailable,
                    onGenerate: generateSongFromPrompt,
                    compact: true,
                  }}
                />
              </div>
            ) : null}
            {audioAnalysis ? (
              <>
                {audioStylePreview ? (
                  <p className="mb-2 rounded-xl border border-cyan-400/25 bg-cyan-500/10 px-3 py-2 text-[10px] leading-relaxed text-cyan-50/90">
                    <span className="font-bold text-cyan-100">Suno v6 Style preview:</span>{" "}
                    {audioStylePreview}
                    {llmStyleReady ? " · Co-Producer LLM will refine on merge" : ""}
                  </p>
                ) : null}
                <AudioTrackEditor
                analysis={audioAnalysis}
                audioUrl={audioPreviewUrl}
                onChange={updateAudioAnalysis}
                onApply={() => {
                  captureSnapshot("before audio merge");
                  void applyAudioToSunoStyle();
                }}
                onClear={clearAudioAnalysis}
                onAttachAudio={attachAudioFile}
                onAddLyricsForTrack={addLyricsFromInstrumentalTrack}
                onAnalyzeVocalCharacter={handoffTrackToVoiceCharacterStudio}
                loudness={audioLoudness}
                loudnessBusy={audioLoudnessBusy}
                stereoPhase={audioStereoPhase}
                onExportEnhanced={exportEnhancedAudio}
                onSeparateStems={separateStems}
                onDownloadStem={downloadStem}
                stemSeparationBusy={stemSeparationBusy}
                stemSeparationStems={stemSeparationStems}
                onGenerateMusic={generateMusicFromPrompt}
                onCancelMusic={cancelMusicGeneration}
                generateMusicCanCancel={generateMusicCanCancel}
                generateMusicCancelRequested={generateMusicCancelRequested}
                generateMusicBusy={generateMusicBusy}
                sidecarGenerateAvailable={sidecarGenerateAvailable}
                musicgenModels={sidecarHealth?.capabilities?.find(cap => cap.id === "generate")?.models}
                onGenerateSong={generateSongFromPrompt}
                onCancelSong={cancelSongGeneration}
                generateSongCanCancel={generateSongCanCancel}
                generateSongCancelRequested={generateSongCancelRequested}
                generateSongBusy={generateSongBusy}
                sidecarAcestepAvailable={sidecarAcestepAvailable}
                sidecarStemsMelbandAvailable={sidecarStemsMelbandAvailable}
                melbandModels={sidecarHealth?.capabilities?.find(cap => cap.id === "stems-melband")?.models}
                demucsReady={Boolean(sidecarHealth?.stems_available)}
                stemsEngineChecked={sidecarAiStatus === "ready" && sidecarHealth !== null}
                onStartStems={onStartLocalEngine}
                onInstallStems={onInstallMissingExtra}
                stemInstallBusy={extraInstallBusy !== null || engineStartBusy}
                stemSetupBlocked={audioEngineBusy}
                onTransformVocals={transformVocalsOnTrack}
                vocalTransformBusy={vocalTransformBusy}
                sidecarVocalTransformAvailable={sidecarVocalTransformAvailable}
                rvcAvailable={rvcAvailable}
                musicGenInstallHint={musicGenHint}
                defaultMusicGenPrompt={defaultMusicGenPrompt}
                defaultAceStepLyrics={sunoFieldSlices.lyrics || ""}
                exportBusy={audioExportBusy}
                exportProgress={audioExportProgress}
              />
                <div className="mt-3">
                  <LocalCoverRemixControls
                    analysis={audioAnalysis}
                    busy={localCoverRemixBusy || generateMusicBusy || generateSongBusy || vocalTransformBusy}
                    generateAvailable={sidecarGenerateAvailable}
                    acestepAvailable={sidecarAcestepAvailable}
                    vocalTransformAvailable={sidecarVocalTransformAvailable}
                    sidecarStatus={sidecarAiStatus === "ready" && !sidecarHealth ? "checking" : sidecarAiStatus}
                    engineStartBusy={engineStartBusy}
                    onStartEngine={onStartLocalEngine}
                    onInstallStems={() => onInstallMissingExtra("stems-melband")}
                    engineInstallBusy={extraInstallBusy !== null}
                    onGenerate={runLocalCoverRemix}
                    compact
                  />
                </div>
              </>
            ) : null}
          </DropBox>

        </div>
      </Panel>

      {sourcePrompt.trim() ? (
        <Panel title="Extracted Source Prompt" hint="Copy only the prompt created from audio analysis.">
          <pre className="max-h-64 overflow-auto whitespace-pre-wrap rounded-2xl border border-orange-300/20 bg-black/50 p-4 text-xs leading-relaxed text-orange-50">
            {sourcePrompt}
          </pre>
          <button
            onClick={() => copyToClipboard(sourcePrompt, "Extracted prompt copied")}
            className="mt-3 w-full rounded-2xl bg-orange-300 px-4 py-2 font-bold text-black hover:bg-orange-200"
          >
            Copy Extracted Prompt
          </button>
        </Panel>
      ) : null}
    </>
  );
});
