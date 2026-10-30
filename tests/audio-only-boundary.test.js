import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = path.resolve(import.meta.dirname, "..");
const RUNTIME_TARGETS = ["app", "lib", "src-tauri/src"];
const FORBIDDEN_CONSUMER_COUPLING = [
  "AI Video Creator",
  "Glitchframe",
  "exportVideoHandoff",
  "exportMusicVideoHandoff",
  "export_music_video_handoff",
];

function readRuntimeSources(target) {
  const absolute = path.join(ROOT, target);
  if (!fs.existsSync(absolute)) return [];
  if (fs.statSync(absolute).isFile()) return [[target, fs.readFileSync(absolute, "utf8")]];
  return fs.readdirSync(absolute, { withFileTypes: true }).flatMap((entry) =>
    readRuntimeSources(path.join(target, entry.name)),
  );
}

describe("audio-only product boundary", () => {
  it("contains no consumer-specific video launch or export integration", () => {
    const sources = RUNTIME_TARGETS.flatMap(readRuntimeSources);
    for (const [file, source] of sources) {
      for (const forbidden of FORBIDDEN_CONSUMER_COUPLING) {
        expect(source, `${forbidden} found in ${file}`).not.toContain(forbidden);
      }
    }
  });

  it("keeps music project exchange without image plugin entry points", () => {
    expect(fs.existsSync(path.join(ROOT, "app/lib/desktop-addon-host.js"))).toBe(true);
    for (const file of ["app/canvas/page.jsx", "app/components/center-cover-tools-panel.jsx", "src-tauri/src/canvas_handoff.rs", "ai-sidecar/ai_sidecar/cover_generator.py", "ai-sidecar/ai_sidecar/vision_analyzer.py"]) {
      expect(fs.existsSync(path.join(ROOT, file)), file).toBe(false);
    }
    expect(fs.existsSync(path.join(ROOT, "app/lib/music-project-exchange.js"))).toBe(true);
    expect(fs.existsSync(path.join(ROOT, "src-tauri/src/video_handoff.rs"))).toBe(false);
  });
});
