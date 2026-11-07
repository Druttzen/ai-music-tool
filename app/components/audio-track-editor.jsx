"use client";

import { useCallback, useEffect, useRef, useState, memo } from "react";
import { SUPPORTED_AUDIO_ACCEPT, SUPPORTED_AUDIO_LABEL } from "../lib/analyzer-file-types";
import { formatTime } from "../lib/audio-analyzer";
import {
  formatAudioAnalysisSourceLabel,
  getAudioAnalyzerDisclaimer,
  listAudioAnalysisEngineBadges,
} from "../lib/analyzer-disclaimer";
import { isLikelyInstrumentalTrack } from "../lib/instrumental-lyrics-from-track";
import { STUDIO_EXPORT_PRESETS } from "../lib/audio-enhancer";
import {
  formatLufs,
  formatTruePeak,
  STREAMING_TARGET_LUFS,
  PODCAST_TARGET_LUFS,
  BROADCAST_TARGET_LUFS,
} from "../lib/lufs-meter";
import { clamp } from "../lib/music-helpers";
import { AudioHighlightWaveform } from "./audio-highlight-waveform";
import { AudioWaveformProPrototype } from "./audio-waveform-pro-prototype";
import { LocalGeneratePanel } from "./local-generate-panel";
import { VocalTransformControls } from "./vocal-transform-controls";
import { PreviewMonitorStrip } from "./preview-monitor-strip";
import { hasMeaningfulHighlightRange } from "../lib/audio-highlight-slice";
import { isTauriApp } from "../lib/dsp-bridge";
import {
  fetchDefaultStudioExportsDir,
  formatExportDirLabel,
  getStoredStudioExportDirectory,
  pickStudioExportDirectory,
  setStoredStudioExportDirectory,
} from "../lib/studio-export-destination";

/** WaveSurfer pro editor on by default; set NEXT_PUBLIC_WAVESURFER_PROTOTYPE=0 to force classic. */
const ENABLE_WAVESURFER_DEFAULT = process.env.NEXT_PUBLIC_WAVESURFER_PROTOTYPE !== "0";
const WAVESURFER_CLASSIC_LS_KEY = "aimc-classic-waveform";

function readWaveSurferPref() {
  if (typeof window === "undefined") return ENABLE_WAVESURFER_DEFAULT;
  return window.localStorage.getItem(WAVESURFER_CLASSIC_LS_KEY) !== "1";
}

function TagField({ label, hint, value, onChange, placeholder }) {
  return (
    <label className="block">
      <div className="mb-1 flex flex-wrap items-baseline justify-between gap-1">
        <span className="text-[10px] font-bold uppercase tracking-wider text-white/50">{label}</span>
        {hint ? <span className="text-[10px] text-white/30">{hint}</span> : null}
      </div>
      <input
        type="text"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        className="w-full rounded-xl border border-white/10 bg-black/35 px-3 py-2 text-xs text-white outline-none focus:border-cyan-400/50"
      />
    </label>
  );
}

function splitTags(s) {
  return String(s || "")
    .split(/[,;|]+/)
    .map((t) => t.trim())
    .filter(Boolean);
}

function joinTags(arr) {
  return (arr || []).join(", ");
}

/**
 * Sonoteller-style editable local analysis report.
 * @param {{ analysis: object, audioUrl?: string|null, loudness?: { integratedLUFS: number, truePeakDbTP: number, shortTermLUFS?: number|null, momentaryLUFS?: number|null, engine?: string }|null, loudnessBusy?: boolean, onChange: (patch: object) => void, onApply: () => void, onClear?: () => void, onAttachAudio?: (file: File) => void, onAddLyricsForTrack?: () => void, onAnalyzeVocalCharacter?: () => void, onExportEnhanced?: (presetId: string, opts?: { format?: string, scope?: string }) => void, onSeparateStems?: () => void, onDownloadStem?: (stem: object) => void, stemSeparationBusy?: boolean, stemSeparationStems?: object[], onGenerateMusic?: (prompt: string, durationSec?: number, options?: { attach?: boolean, download?: boolean }) => void, onCancelMusic?: () => void, onCancelSong?: () => void, generateMusicCanCancel?: boolean, generateSongCanCancel?: boolean, generateMusicCancelRequested?: boolean, generateSongCancelRequested?: boolean, generateMusicBusy?: boolean, sidecarGenerateAvailable?: boolean, defaultMusicGenPrompt?: string, exportBusy?: boolean, exportProgress?: { phase: string, pct: number }|null }} props
 */
export const AudioTrackEditor = memo(function AudioTrackEditor({
  analysis,
  audioUrl,
  loudness = null,
  loudnessBusy = false,
  stereoPhase = null,
  onChange,
  onApply,
  onClear,
  onAttachAudio,
  onAddLyricsForTrack,
  onAnalyzeVocalCharacter,
  onExportEnhanced,
  onSeparateStems,
  onDownloadStem,
  stemSeparationBusy = false,
  stemSeparationStems = [],
  onGenerateMusic,
  onCancelMusic,
  onCancelSong,
  generateMusicCanCancel = false,
  generateSongCanCancel = false,
  generateMusicCancelRequested = false,
  generateSongCancelRequested = false,
  generateMusicBusy = false,
  sidecarGenerateAvailable = false,
  musicgenModels,
  onGenerateSong,
  generateSongBusy = false,
  sidecarAcestepAvailable = false,
  sidecarStemsMelbandAvailable = false,
  melbandModels,
  demucsReady = false,
  stemsEngineChecked = true,
  onStartStems,
  onInstallStems,
  stemInstallBusy = false,
  stemSetupBlocked = false,
  onTransformVocals,
  vocalTransformBusy = false,
  sidecarVocalTransformAvailable = false,
  rvcAvailable = false,
  musicGenInstallHint: musicGenHintProp = "npm run sidecar:generate",
  defaultMusicGenPrompt = "",
  defaultAceStepLyrics = "",
  exportBusy = false,
  exportProgress = null,
}) {
  const audioRef = useRef(null);
  const [playhead, setPlayhead] = useState(null);
  const [stemsModelChoice, setStemsModel] = useState(null);
  const cleanReady = sidecarStemsMelbandAvailable && (melbandModels?.["melband-clean"] ?? true);
  const standardReady = sidecarStemsMelbandAvailable && (melbandModels?.melband ?? true);
  const stemsModel = stemsModelChoice ?? (cleanReady ? "melband-clean" : standardReady ? "melband" : "htdemucs");
  const stemsModelReady = stemsModel === "melband-clean" ? cleanReady : stemsModel === "melband" ? standardReady : demucsReady;
  const [exportFormat, setExportFormat] = useState("wav");
  const [highlightPreset, setHighlightPreset] = useState("streaming");
  const [waveSurferPrototype, setWaveSurferPrototype] = useState(ENABLE_WAVESURFER_DEFAULT);
  const [studioShell, setStudioShell] = useState(false);
  const [exportDir, setExportDir] = useState(null);
  const [defaultExportDir, setDefaultExportDir] = useState(null);
  const [exportDirBusy, setExportDirBusy] = useState(false);
  const [exportDirError, setExportDirError] = useState("");
  const rafRef = useRef(null);

  useEffect(() => {
    const timer = setTimeout(() => {
      setStudioShell(isTauriApp());
      setExportDir(getStoredStudioExportDirectory());
      setWaveSurferPrototype(readWaveSurferPref());
    }, 0);
    return () => clearTimeout(timer);
  }, []);

  useEffect(() => {
    if (!studioShell) return undefined;
    let cancelled = false;
    fetchDefaultStudioExportsDir().then((path) => {
      if (!cancelled) setDefaultExportDir(path);
    });
    return () => {
      cancelled = true;
    };
  }, [studioShell]);

  const seekAudio = useCallback(
    (time) => {
      const player = audioRef.current;
      if (!player) return;
      const max = player.duration || analysis?.duration || 0;
      player.currentTime = Math.min(max, Math.max(0, time));
      if (player.paused) player.play().catch(() => {});
    },
    [analysis?.duration],
  );

  const chooseExportDir = useCallback(async () => {
    setExportDirError("");
    setExportDirBusy(true);
    try {
      const picked = await pickStudioExportDirectory(exportDir || defaultExportDir);
      if (!picked) return;
      setStoredStudioExportDirectory(picked);
      setExportDir(picked);
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Could not choose folder";
      setExportDirError(msg.slice(0, 120));
    } finally {
      setExportDirBusy(false);
    }
  }, [defaultExportDir, exportDir]);

  const resetExportDir = useCallback(() => {
    setExportDirError("");
    setStoredStudioExportDirectory(null);
    setExportDir(null);
  }, []);

  useEffect(() => {
    const player = audioRef.current;
    if (!player || !audioUrl) {
      setPlayhead(null);
      return undefined;
    }

    const sync = () => setPlayhead(player.currentTime);

    const onPlay = () => {
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
      const tick = () => {
        sync();
        rafRef.current = requestAnimationFrame(tick);
      };
      rafRef.current = requestAnimationFrame(tick);
    };

    const onStop = () => {
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
      sync();
    };

    player.addEventListener("play", onPlay);
    player.addEventListener("pause", onStop);
    player.addEventListener("seeked", onStop);
    player.addEventListener("ended", onStop);
    player.addEventListener("timeupdate", sync);

    if (!player.paused) onPlay();
    else sync();

    return () => {
      player.removeEventListener("play", onPlay);
      player.removeEventListener("pause", onStop);
      player.removeEventListener("seeked", onStop);
      player.removeEventListener("ended", onStop);
      player.removeEventListener("timeupdate", sync);
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
    };
  }, [audioUrl]);

  if (!analysis) return null;

  const engineBadges = listAudioAnalysisEngineBadges(analysis);
  const sourceLabel = formatAudioAnalysisSourceLabel(analysis);
  const chordLine = (analysis.chordProgression || []).filter(Boolean).join(" → ");

  const setTags = (key, text) => onChange({ [key]: splitTags(text) });
  const setBpmFromText = (text) => {
    const n = parseInt(String(text).replace(/\D/g, ""), 10);
    if (!Number.isNaN(n)) {
      const bpm = clamp(Math.round(n), 60, 200);
      onChange({ bpm, estimatedBpm: `${bpm} BPM` });
    }
  };

  return (
    <div
      className="mt-3 space-y-3 text-left"
      onClick={(e) => e.stopPropagation()}
      onKeyDown={(e) => e.stopPropagation()}
    >
      {audioUrl ? (
        <audio ref={audioRef} controls src={audioUrl} className="w-full rounded-xl" preload="metadata" />
      ) : onAttachAudio ? (
        <label className="flex cursor-pointer flex-col items-center gap-1 rounded-xl border border-dashed border-white/20 bg-black/30 px-3 py-4 text-center hover:border-cyan-400/40">
          <span className="text-xs font-bold text-cyan-100">Attach audio file</span>
          <span className="text-[10px] text-white/45">
            Same track ({analysis.fileName}, ~{formatTime(analysis.duration)}) — restores player & accurate waveform
          </span>
          <input
            type="file"
            accept={SUPPORTED_AUDIO_ACCEPT}
            className="hidden"
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) onAttachAudio(file);
              e.target.value = "";
            }}
          />
        </label>
      ) : null}
      {!audioUrl && onAttachAudio ? (
        <p className="text-[10px] text-white/35">{SUPPORTED_AUDIO_LABEL}</p>
      ) : null}

      <div className="rounded-2xl border border-orange-400/25 bg-orange-500/10 px-3 py-2">
        <div className="text-[10px] font-bold uppercase tracking-wider text-orange-200/90">Track</div>
        <div
          data-testid="analyzer-track-filename"
          className="mt-1 truncate text-sm font-semibold text-white"
        >
          {analysis.fileName}
        </div>
        <div className="mt-0.5 text-[11px] text-white/50">
          {formatTime(0)} – {formatTime(analysis.duration)} · {sourceLabel}
        </div>
        {engineBadges.length ? (
          <div className="mt-2 flex flex-wrap gap-1.5">
            {engineBadges.map((badge) => (
              <span
                key={badge}
                className="rounded-full border border-emerald-400/35 bg-emerald-500/15 px-2 py-0.5 text-[10px] font-bold text-emerald-100"
              >
                {badge}
              </span>
            ))}
          </div>
        ) : null}
        {analysis.sourceEngine === "musicgen" ? (
          <div className="mt-2 flex flex-wrap gap-1.5">
            <span className="rounded-full border border-violet-400/35 bg-violet-500/15 px-2 py-0.5 text-[10px] font-bold text-violet-100">
              MusicGen sketch
            </span>
            {analysis.musicGenMode === "melody" ? (
              <span className="rounded-full border border-cyan-400/35 bg-cyan-500/15 px-2 py-0.5 text-[10px] font-bold text-cyan-100">
                {analysis.musicGenHighlightMelody ? "Highlight melody" : "Melody mode"}
              </span>
            ) : null}
          </div>
        ) : null}
      </div>

      <p className="rounded-xl border border-amber-400/25 bg-amber-500/10 px-3 py-2 text-[10px] leading-relaxed text-amber-100/90">
        {getAudioAnalyzerDisclaimer(analysis)}
      </p>

      {chordLine ? (
        <p
          className="rounded-xl border border-cyan-400/25 bg-cyan-500/10 px-3 py-2 font-mono text-[10px] leading-relaxed text-cyan-100/90"
          data-testid="analyzer-chord-strip"
        >
          Chords: {chordLine}
        </p>
      ) : null}

      <section className="rounded-2xl border border-amber-400/20 bg-black/30 p-3 space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="text-[10px] font-bold uppercase tracking-wider text-amber-200/90">Highlight</div>
          <button
            type="button"
            onClick={() => {
              setWaveSurferPrototype((on) => {
                const next = !on;
                if (typeof window !== "undefined") {
                  if (next) window.localStorage.removeItem(WAVESURFER_CLASSIC_LS_KEY);
                  else window.localStorage.setItem(WAVESURFER_CLASSIC_LS_KEY, "1");
                }
                return next;
              });
            }}
            className={`rounded-lg border px-2 py-0.5 text-[10px] font-bold ${
              waveSurferPrototype
                ? "border-cyan-400/40 bg-cyan-500/15 text-cyan-100"
                : "border-white/15 bg-white/5 text-white/55 hover:bg-white/10"
            }`}
          >
            {waveSurferPrototype ? "WaveSurfer editor on" : "Use classic highlight editor"}
          </button>
        </div>
        <p className="text-xs text-white/75">{analysis.highlightLabel}</p>
        {waveSurferPrototype ? (
          <AudioWaveformProPrototype
            audioUrl={audioUrl}
            analysis={analysis}
            onHighlightChange={(range) => onChange(range)}
          />
        ) : (
          <AudioHighlightWaveform
            analysis={analysis}
            audioUrl={audioUrl}
            playhead={playhead}
            onSeek={audioUrl ? seekAudio : undefined}
            onHighlightChange={(range) => onChange(range)}
          />
        )}
      </section>

      <section className="rounded-2xl border border-cyan-400/20 bg-black/30 p-3 space-y-2">
        <div className="text-[10px] font-bold uppercase tracking-wider text-cyan-200/90">Music analysis</div>
        <label className="block">
          <div className="mb-1 text-[10px] font-bold uppercase tracking-wider text-white/50">Summary</div>
          <textarea
            value={analysis.trackSummary || ""}
            onChange={(e) => onChange({ trackSummary: e.target.value })}
            rows={3}
            className="w-full resize-y rounded-xl border border-white/10 bg-black/35 p-2 text-xs text-white outline-none focus:border-cyan-400/50"
          />
        </label>
        <TagField
          label="Genres"
          value={joinTags(analysis.suggestedGenres)}
          onChange={(v) => setTags("suggestedGenres", v)}
          placeholder="Techno, Electronic"
        />
        <TagField
          label="Subgenres"
          value={joinTags(analysis.suggestedSubgenres)}
          onChange={(v) => setTags("suggestedSubgenres", v)}
        />
        <TagField
          label="Moods"
          value={joinTags(analysis.suggestedMoods)}
          onChange={(v) => setTags("suggestedMoods", v)}
        />
        <TagField
          label="Instruments"
          value={joinTags(analysis.suggestedInstruments)}
          onChange={(v) => setTags("suggestedInstruments", v)}
        />
        <TagField
          label="Sounds (Suno merge)"
          hint="merged into sound list"
          value={joinTags(analysis.suggestedSounds)}
          onChange={(v) => setTags("suggestedSounds", v)}
        />
        <TagField
          label="Rhythm (Suno merge)"
          value={joinTags(analysis.suggestedRhythms)}
          onChange={(v) => setTags("suggestedRhythms", v)}
        />
      </section>

      {onAddLyricsForTrack && isLikelyInstrumentalTrack(analysis) ? (
        <section className="rounded-2xl border border-fuchsia-400/25 bg-fuchsia-500/10 p-3 space-y-2">
          <div className="text-[10px] font-bold uppercase tracking-wider text-fuchsia-200/90">
            Add lyrics to this instrumental
          </div>
          <p className="text-[10px] leading-relaxed text-white/55">
            Builds a timed [Verse]/[Chorus] scaffold locked to this track&apos;s BPM, duration, and
            highlight — switches vocal mode from Instrumental and fills the Suno Lyrics field.
          </p>
          <button
            type="button"
            onClick={(e) => {
              e.preventDefault();
              onAddLyricsForTrack();
            }}
            className="w-full rounded-2xl border border-fuchsia-400/40 bg-fuchsia-500/25 py-2 text-xs font-bold text-fuchsia-50 hover:bg-fuchsia-500/35"
          >
            Add lyrics timed to this track →
          </button>
        </section>
      ) : null}

      {onAnalyzeVocalCharacter ? (
        <section className="rounded-2xl border border-cyan-400/25 bg-cyan-500/10 p-3 space-y-2">
          <div className="text-[10px] font-bold uppercase tracking-wider text-cyan-200/90">
            Vocal character (Voice Character Studio)
          </div>
          <p className="text-[10px] leading-relaxed text-white/55">
            Send this track to Voice Character Studio for trait-based Suno voice DNA. Acapella or
            isolated lead works best; full mixes may yield weak pitch signal.
          </p>
          <button
            type="button"
            onClick={(e) => {
              e.preventDefault();
              onAnalyzeVocalCharacter();
            }}
            className="w-full rounded-2xl border border-cyan-400/40 bg-cyan-500/25 py-2 text-xs font-bold text-cyan-50 hover:bg-cyan-500/35"
          >
            Analyze vocal character →
          </button>
        </section>
      ) : null}

      <PreviewMonitorStrip
        audioUrl={audioUrl}
        stereoPhase={stereoPhase}
        programLufs={loudness?.integratedLUFS ?? null}
      />

      {onExportEnhanced ? (
        <section className="rounded-2xl border border-violet-400/25 bg-violet-500/10 p-3 space-y-2">
          <div className="text-[10px] font-bold uppercase tracking-wider text-violet-200/90">
            Studio export
          </div>
          <div className="rounded-xl border border-violet-400/20 bg-black/25 px-3 py-2 font-mono text-[11px] text-violet-100/90">
            {loudnessBusy ? (
              <span className="text-white/45">Measuring LUFS…</span>
            ) : loudness ? (
              <span>
                Source: {formatLufs(loudness.integratedLUFS)}
                {typeof loudness.shortTermLUFS === "number" ? (
                  <> · S {formatLufs(loudness.shortTermLUFS)}</>
                ) : null}
                {typeof loudness.momentaryLUFS === "number" ? (
                  <> · M {formatLufs(loudness.momentaryLUFS)}</>
                ) : null}{" "}
                · {formatTruePeak(loudness.truePeakDbTP)} · BS.1770-4 / EBU R128
                {loudness.engine === "native" ? (
                  <span className="text-white/35"> · native</span>
                ) : null}
              </span>
            ) : (
              <span className="text-white/40">
                Attach audio to measure gated integrated LUFS (EBU R128)
              </span>
            )}
          </div>
          <p className="text-[10px] leading-relaxed text-white/45">
            Mastering runs in a background worker with progress. Loudness presets: Streaming{" "}
            {STREAMING_TARGET_LUFS}, Podcast {PODCAST_TARGET_LUFS}, Broadcast {BROADCAST_TARGET_LUFS}{" "}
            LUFS (gated integrated, -1 dBTP). Measure only exports without normalize. Studio
            exports resample to 48 kHz. FLAC / M4A use native encoders in Studio (browser: FLAC →
            WAV 24-bit, M4A → MP3). Decode includes Apple Lossless (ALAC) via Symphonia.
          </p>
          <div className="flex flex-wrap items-center gap-2 text-[10px] text-white/50">
            <span>Format</span>
            {[
              ["wav", "WAV 16-bit"],
              ["wav24", "WAV 24-bit"],
              ["wav32", "WAV 32-float"],
              ["flac", "FLAC"],
              ["m4a", "M4A (AAC)"],
              ["mp3", "MP3"],
            ].map(([id, label]) => (
              <button
                key={id}
                type="button"
                disabled={exportBusy}
                onClick={() => setExportFormat(id)}
                className={
                  "rounded-lg px-2 py-0.5 font-bold " +
                  (exportFormat === id
                    ? "bg-violet-400 text-black"
                    : "border border-white/15 text-white/60")
                }
              >
                {label}
              </button>
            ))}
          </div>
          <div
            data-testid="studio-export-destination"
            className="rounded-xl border border-violet-400/20 bg-black/25 px-3 py-2 space-y-1.5"
          >
            <div className="text-[10px] font-bold uppercase tracking-wider text-white/50">
              Output folder
            </div>
            <div
              className="font-mono text-[11px] text-violet-100/90 break-all"
              title={exportDir || defaultExportDir || ""}
            >
              {studioShell
                ? formatExportDirLabel(exportDir || defaultExportDir, {
                    fallback: "Studio exports",
                    max: 88,
                  })
                : "Browser download (Studio can choose a folder)"}
            </div>
            {studioShell ? (
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={exportBusy || exportDirBusy}
                  onClick={(e) => {
                    e.preventDefault();
                    void chooseExportDir();
                  }}
                  className="rounded-lg border border-violet-400/35 bg-violet-500/20 px-2 py-1 text-[10px] font-bold text-violet-50 hover:bg-violet-500/30 disabled:opacity-50"
                >
                  {exportDirBusy ? "Choosing…" : "Choose folder"}
                </button>
                <button
                  type="button"
                  disabled={exportBusy || exportDirBusy || !exportDir}
                  onClick={(e) => {
                    e.preventDefault();
                    resetExportDir();
                  }}
                  className="rounded-lg border border-white/15 px-2 py-1 text-[10px] font-bold text-white/60 hover:bg-white/10 disabled:opacity-40"
                >
                  Studio default
                </button>
              </div>
            ) : null}
            {exportDirError ? (
              <div className="text-[10px] text-rose-300">{exportDirError}</div>
            ) : null}
          </div>
          {exportBusy && exportProgress ? (
            <div className="space-y-1">
              <div className="flex justify-between text-[10px] text-white/45">
                <span className="capitalize">{exportProgress.phase}</span>
                <span>{exportProgress.pct != null ? `${Math.floor(exportProgress.pct)}% of stage` : "In progress"}</span>
              </div>
              <div className="h-1.5 overflow-hidden rounded-full bg-black/40">
                <div
                  className={`h-full bg-violet-400 transition-all duration-300 ${exportProgress.pct == null ? "animate-pulse" : ""}`}
                  style={{ width: exportProgress.pct == null ? "33%" : `${Math.min(100, exportProgress.pct)}%` }}
                />
              </div>
            </div>
          ) : null}
          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {STUDIO_EXPORT_PRESETS.map((preset) => (
              <button
                key={preset.id}
                type="button"
                disabled={exportBusy}
                onClick={(e) => {
                  e.preventDefault();
                  onExportEnhanced(preset.id, {
                    format: exportFormat,
                    scope: "full",
                    outputDir: exportDir,
                  });
                }}
                className="rounded-2xl border border-violet-400/35 bg-violet-500/20 px-2 py-2 text-left transition hover:bg-violet-500/30 disabled:cursor-wait disabled:opacity-50"
              >
                <div className="text-xs font-bold text-violet-50">{preset.label}</div>
                <div className="mt-0.5 text-[10px] text-white/40">{preset.hint}</div>
              </button>
            ))}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <label className="flex flex-1 min-w-[140px] flex-col text-[10px] text-white/50">
              Highlight preset
              <select
                value={highlightPreset}
                disabled={exportBusy}
                onChange={(e) => setHighlightPreset(e.target.value)}
                className="mt-1 rounded-lg border border-white/15 bg-black/35 p-1.5 text-xs text-white"
              >
                {STUDIO_EXPORT_PRESETS.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.label}
                  </option>
                ))}
              </select>
            </label>
            <button
              type="button"
              disabled={exportBusy}
              onClick={(e) => {
                e.preventDefault();
                onExportEnhanced(highlightPreset, {
                  format: exportFormat,
                  scope: "highlight",
                  outputDir: exportDir,
                });
              }}
              className="flex-1 min-w-[160px] rounded-xl border border-amber-400/30 bg-amber-500/15 py-2 text-[10px] font-bold text-amber-100 hover:bg-amber-500/25 disabled:opacity-50"
            >
              Export highlight loop (amber range)
            </button>
          </div>
        </section>
      ) : null}

      {onSeparateStems ? (
        <section className="rounded-2xl border border-fuchsia-400/25 bg-fuchsia-500/10 p-3 space-y-2">
          <div className="text-[10px] font-bold uppercase tracking-wider text-fuchsia-100/90">
            Stem separation
          </div>
          <p className="text-[10px] leading-relaxed text-white/45">
            Clean vocals prioritizes removing instruments from the voice. Some mixes can
            retain bleed or lose faint vocal details. Demucs separates four instrument groups.
          </p>
          <label className="block space-y-1">
            <span className="text-[10px] font-bold uppercase tracking-wider text-white/50">Model</span>
            <select
              aria-label="Stem separation model"
              value={stemsModel}
              disabled={stemSeparationBusy || exportBusy || stemInstallBusy}
              onChange={(e) => setStemsModel(e.target.value)}
              className="w-full rounded-xl border border-white/10 bg-black/40 px-2.5 py-2 text-xs text-white outline-none focus:border-fuchsia-400/50 disabled:opacity-50"
            >
              <option value="melband-clean">
                Clean vocals (FT2 Bleedless — recommended){cleanReady ? "" : " — setup required"}
              </option>
              <option value="melband">
                Mel-Band (standard vocals){standardReady ? "" : " — setup required"}
              </option>
              <option value="htdemucs">Demucs (4 stems){demucsReady ? "" : " — setup required"}</option>
            </select>
          </label>
          <button
            type="button"
            disabled={
              stemSeparationBusy ||
              exportBusy ||
              stemInstallBusy ||
              (!stemsModelReady && stemSetupBlocked) ||
              (!stemsEngineChecked ? !onStartStems : !stemsModelReady && !onInstallStems)
            }
            onClick={(e) => {
              e.preventDefault();
              if (!stemsEngineChecked) void onStartStems();
              else if (stemsModelReady) onSeparateStems(stemsModel);
              else void onInstallStems(stemsModel === "htdemucs" ? "stems" : "stems-melband");
            }}
            className="w-full rounded-xl border border-fuchsia-400/35 bg-fuchsia-500/20 py-2 text-xs font-bold text-fuchsia-50 hover:bg-fuchsia-500/30 disabled:opacity-50"
          >
            {stemInstallBusy
              ? "Checking stem models…"
              : !stemsEngineChecked
              ? "Start local engines"
              : !stemsModelReady
              ? stemsModel === "htdemucs" ? "Set up Demucs" : "Set up Mel-Band models"
              : stemSeparationBusy
              ? "Separating stems…"
              : stemsModel === "melband-clean"
                ? "Separate clean vocals"
                : stemsModel === "melband"
                ? "Separate stems (Mel-Band)"
                : "Separate stems (Demucs)"}
          </button>
          {stemsEngineChecked && !stemsModelReady ? (
            <p className="text-[10px] leading-relaxed text-amber-100/75">
              This model needs setup in Plugins before use. Mel-Band setup downloads both vocal models for offline separation.
            </p>
          ) : null}
          {stemSeparationStems?.length ? (
            <div className="flex flex-wrap gap-2">
              {stemSeparationStems.map((stem) => (
                <button
                  key={stem.name}
                  type="button"
                  disabled={stemSeparationBusy}
                  onClick={(e) => {
                    e.preventDefault();
                    onDownloadStem?.(stem);
                  }}
                  className="rounded-lg border border-white/15 bg-black/30 px-2.5 py-1 text-[10px] font-semibold text-white/75 hover:text-white"
                >
                  ↓ {stem.name}
                </button>
              ))}
            </div>
          ) : null}
        </section>
      ) : null}

      {onGenerateMusic || onGenerateSong ? (
        <LocalGeneratePanel
          music={{
            defaultPrompt: defaultMusicGenPrompt,
            lastTake: analysis.sourceEngine === "musicgen" ? {
              ...analysis.musicGenSettings,
              takeId: analysis.audioCacheKey || analysis.fileName,
              prompt: analysis.musicGenPrompt,
              durationSec: analysis.musicGenDurationSec,
              search: analysis.musicGenSearch,
            } : undefined,
            busy: generateMusicBusy || exportBusy,
            canCancel: generateMusicCanCancel,
            cancelRequested: generateMusicCancelRequested,
            onCancel: onCancelMusic,
            available: sidecarGenerateAvailable,
            models: musicgenModels,
            installHint: musicGenHintProp,
            canUseMelodyReference: !!audioUrl,
            canUseHighlightMelody: hasMeaningfulHighlightRange(analysis),
            onGenerate: onGenerateMusic,
          }}
          song={{
            defaultPrompt: defaultMusicGenPrompt,
            lastTake: analysis.sourceEngine === "acestep" ? {
              takeId: analysis.audioCacheKey || analysis.fileName,
              ...analysis.musicGenSettings, prompt: analysis.musicGenPrompt,
              lyrics: analysis.musicGenSettings?.originalLyrics ?? analysis.aceStepLyrics,
              durationSec: analysis.musicGenDurationSec, compositionPlan: analysis.compositionPlan,
            } : undefined,
            defaultLyrics: defaultAceStepLyrics,
            defaultBpm: analysis?.bpm ?? null,
            defaultKey: analysis?.estimatedKey || "",
            busy: generateSongBusy || exportBusy,
            canCancel: generateSongCanCancel,
            cancelRequested: generateSongCancelRequested,
            onCancel: onCancelSong,
            available: sidecarAcestepAvailable,
            onGenerate: onGenerateSong,
          }}
        />
      ) : null}

      {onTransformVocals ? (
        <VocalTransformControls
          analysis={analysis}
          busy={vocalTransformBusy || stemSeparationBusy || exportBusy}
          available={sidecarVocalTransformAvailable}
          rvcAvailable={rvcAvailable}
          melbandAvailable={sidecarStemsMelbandAvailable}
          onTransform={onTransformVocals}
        />
      ) : null}

      <section className="rounded-2xl border border-emerald-400/20 bg-black/30 p-3 space-y-2">
        <div className="text-[10px] font-bold uppercase tracking-wider text-emerald-200/90">Technical</div>
        <div className="grid grid-cols-2 gap-2">
          <TagField
            label="BPM"
            value={String(analysis.bpm ?? "").replace(/\D/g, "") || analysis.estimatedBpm?.replace(/\D/g, "")}
            onChange={setBpmFromText}
            placeholder="128"
          />
          <TagField
            label="Key (estimate)"
            value={analysis.estimatedKey || ""}
            onChange={(v) => onChange({ estimatedKey: v })}
          />
        </div>
        <div className="grid grid-cols-2 gap-2">
          <TagField
            label="Meter"
            value={
              analysis.meter ||
              (Number(analysis.timeSignature) >= 2
                ? `${Math.round(Number(analysis.timeSignature))}/4`
                : "")
            }
            onChange={(v) => {
              const m = String(v || "").trim();
              const n = parseInt(m, 10);
              onChange({
                meter: m || null,
                timeSignature: Number.isFinite(n) ? n : analysis.timeSignature,
              });
            }}
            placeholder="4/4"
          />
          <TagField
            label="Vocals"
            value={analysis.vocals || ""}
            onChange={(v) => onChange({ vocals: v })}
          />
        </div>
        <div className="grid grid-cols-3 gap-1 font-mono text-[10px] text-white/45">
          <span>E {analysis.energy}</span>
          <span>A {analysis.aggression}</span>
          <span>B {analysis.brightness}</span>
        </div>
        {Array.isArray(analysis.timelineSegments) && analysis.timelineSegments.length > 0 ? (
          <div className="space-y-1" data-testid="analyzer-energy-timeline">
            <div className="text-[10px] text-white/40">Energy timeline (sonic)</div>
            <div className="flex h-2 overflow-hidden rounded-full bg-black/40">
              {analysis.timelineSegments.map((seg, i) => {
                const e = clamp(Number(seg?.energy) || 0, 0, 100) / 100;
                const widthPct = Math.max(
                  4,
                  ((Number(seg?.end_sec) - Number(seg?.start_sec) || 1) /
                    Math.max(1, Number(analysis.duration) || 1)) *
                    100,
                );
                return (
                  <button
                    key={`seg-${i}-${seg?.start_sec}`}
                    type="button"
                    title={`${formatTime(Number(seg?.start_sec) || 0)}–${formatTime(Number(seg?.end_sec) || 0)} · E ${e.toFixed(2)}`}
                    className="h-full min-w-[2px] border-0 p-0"
                    style={{
                      width: `${widthPct}%`,
                      backgroundColor: `rgba(52, 211, 153, ${0.25 + e * 0.75})`,
                    }}
                    onClick={(ev) => {
                      ev.preventDefault();
                      const start = Math.max(0, Number(seg?.start_sec) || 0);
                      const end = Math.max(start + 0.5, Number(seg?.end_sec) || start + 8);
                      onChange({ highlightStart: start, highlightEnd: end });
                    }}
                  />
                );
              })}
            </div>
          </div>
        ) : null}
        {analysis.genreModel ? (
          <p className="text-[10px] text-white/40" title="Sidecar HF genre classifier">
            Genre model: <span className="text-emerald-200/80">{analysis.genreModel}</span>
          </p>
        ) : (
          <p className="text-[10px] text-white/40">
            No HF genre tags yet — install{" "}
            <code className="text-cyan-100/80">npm run sidecar:classify</code>
            {" "}(optional DistilHuBERT via{" "}
            <code className="text-cyan-100/80">AIMC_GENRE_MODEL</code> in{" "}
            <code className="text-cyan-100/80">.env.vocal</code>).
          </p>
        )}
      </section>

      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          onClick={(e) => {
            e.preventDefault();
            onApply();
          }}
          className="flex-1 min-w-[140px] rounded-2xl border border-cyan-400/40 bg-cyan-500/20 py-2 text-xs font-bold text-cyan-50 hover:bg-cyan-500/30"
        >
          Merge into Suno v6 Style →
        </button>
        {onClear ? (
          <button
            type="button"
            onClick={(e) => {
              e.preventDefault();
              onClear();
            }}
            className="rounded-2xl border border-white/15 bg-black/30 px-3 py-2 text-xs font-semibold text-white/55 hover:text-white"
          >
            Clear
          </button>
        ) : null}
      </div>
    </div>
  );
});
