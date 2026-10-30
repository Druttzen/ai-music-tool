import { describe, expect, it } from "vitest";
import {
  buildAudioSunoV55Patch,
  buildSunoV55StyleFromAudioAnalysis,
} from "../app/lib/audio-to-suno-style.js";
import {
  buildSunoStyleLlmMessages,
  parseSunoStyleLlmResponse,
} from "../app/lib/analyzer-suno-style-llm.js";

describe("audio-to-suno-style", () => {
  it("builds style line from audio DNA", () => {
    const built = buildSunoV55StyleFromAudioAnalysis({
      estimatedBpm: "128 BPM",
      estimatedKey: "Am",
      meter: "4/4",
      energy: 80,
      aggression: 60,
      suggestedGenres: ["Techno"],
      suggestedSubgenres: ["Industrial"],
      suggestedSounds: ["Heavy sub bass"],
      suggestedRhythms: ["4/4"],
      suggestedMoods: ["dark", "driving"],
      vocals: "Instrumental",
      trackSummary: "Warehouse pressure",
    });
    expect(built.styleLine).toMatch(/Techno|128|sub/i);
    expect(built.styleLine).toMatch(/4\/4/);
    expect(built.pillsPatch.tempo).toBe("128 BPM");
    expect(built.negativeHints).toMatch(/vocal/i);
  });

  it("buildAudioSunoV55Patch sets paste Style", () => {
    const report = {
      estimatedBpm: "100 BPM",
      suggestedGenres: ["Ambient"],
      suggestedSounds: ["Pads"],
      suggestedRhythms: ["Slow pulse"],
      trackSummary: "Soft pads",
      highlightStart: 0,
      highlightEnd: 10,
    };
    const built = buildSunoV55StyleFromAudioAnalysis(report);
    const patch = buildAudioSunoV55Patch(report, (s) => `${s}s`, built);
    expect(patch.sunoPasteStyle).toBeTruthy();
    expect(patch.sunoPasteActive).toBeUndefined();
    expect(patch.tempo).toBe("100 BPM");
  });
});

describe("analyzer-suno-style-llm", () => {
  it("builds LLM messages for audio refine", () => {
    const { system, user } = buildSunoStyleLlmMessages(
      "audio",
      { styleLine: "Ambient, dark" },
      { estimatedBpm: "90 BPM", suggestedGenres: ["Ambient"] },
    );
    expect(system).toMatch(/Suno v6/);
    expect(user).toContain("90 BPM");
    expect(user).toContain("Ambient, dark");
  });

  it("parses JSON style LLM response", () => {
    const parsed = parseSunoStyleLlmResponse(
      'Here you go:\n{"styleLine":"Techno, dark, metallic percussion, warehouse","negativeHints":"no acoustic guitar","lyricThemeHint":"night drive"}',
    );
    expect(parsed.styleLine).toContain("Techno");
    expect(parsed.negativeHints).toContain("acoustic");
  });
});
