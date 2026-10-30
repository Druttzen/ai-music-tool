import { describe, expect, it } from "vitest";
import {
  MAESTRO_COMMANDS,
  buildExtendedStructure,
  buildMaestroReply,
  buildMaestroStylePreview,
  buildMaestroVocalEmbedTurn,
  buildRemixPatch,
  buildSurprisePatch,
  createMaestroGreeting,
  defaultMaestroSuggestions,
  matchCatalogOptions,
  parseLanguage,
  parseLyricTheme,
  parseMoodPatch,
  parseTempo,
  parseVocal,
  sanitizeMaestroPatch,
  wantsVocalEmbedQuery,
} from "../app/lib/maestro-chat-engine.js";
import {
  parseMaestroLlmResponse,
  buildMaestroLlmMessages,
  enrichMaestroLlmResult,
  repairMaestroLlmJson,
} from "../app/lib/maestro-chat-llm.js";
import { SUNO_STYLE_CHAR_CAP } from "../app/lib/suno-limits.js";

const SNAPSHOT = {
  idea: "test track",
  tempo: "120 BPM",
  structure: "intro → outro",
  selectedGenres: ["Techno"],
  selectedRhythms: ["4/4"],
  selectedSounds: ["Heavy sub bass"],
  vocal: "Instrumental",
  instrumentalVocalFx: false,
  mood: { darkness: 50, energy: 50, aggression: 50, emotion: 50, complexity: 50, space: 50 },
  rules: "",
  lyricTheme: "",
  lyricLanguage: "English",
  lyricStyle: "Dark poetic",
  lyricMode: "Structured Song",
  lyricStructure: "verse → chorus",
  lyricDensity: 55,
  voiceStyleLine: "",
};

describe("maestro-chat-engine parsing", () => {
  it("parses explicit BPM", () => {
    expect(parseTempo("give me something at 140 bpm")).toBe("140 BPM");
  });

  it("parses relative tempo changes from current tempo", () => {
    expect(parseTempo("make it faster", "120 BPM")).toBe("130 BPM");
    expect(parseTempo("way slower please", "120 BPM")).toBe("100 BPM");
  });

  it("clamps BPM to sane range", () => {
    expect(parseTempo("999 bpm")).toBe("260 BPM");
  });

  it("matches catalog genres with word boundaries", () => {
    const genres = matchCatalogOptions("dark deep house with acid techno flavor", [
      "Deep House",
      "House",
      "Acid Techno",
      "Techno",
    ]);
    expect(genres).toContain("Deep House");
    expect(genres).toContain("Acid Techno");
    expect(genres).not.toContain("House");
  });

  it("parses vocal intents", () => {
    expect(parseVocal("with a female vocal please")).toBe("Female Lead");
    expect(parseVocal("make it instrumental only")).toBe("Instrumental");
    expect(parseVocal("add whispered vocals")).toBe("Whispered Lead");
  });

  it("parses mood adjustments", () => {
    const mood = parseMoodPatch("make it darker and more minimal", SNAPSHOT.mood);
    expect(mood.darkness).toBeGreaterThan(50);
    expect(mood.complexity).toBeLessThan(50);
  });

  it("parses lyric theme from 'about' phrasing", () => {
    expect(parseLyricTheme("write lyrics about neon rain")).toBe("neon rain");
  });

  it("parses lyric language", () => {
    expect(parseLanguage("write the lyrics in Spanish")).toBe("Spanish");
  });
});

describe("maestro-chat-engine replies", () => {
  it("returns help for empty or help messages", () => {
    const res = buildMaestroReply("help", SNAPSHOT);
    expect(res.reply).toMatch(/Maestro/);
    expect(res.patch).toBeNull();
  });

  it("builds a patch from a full direction message", () => {
    const res = buildMaestroReply("dark techno at 140 bpm with a female vocal", SNAPSHOT);
    expect(res.patch.tempo).toBe("140 BPM");
    expect(res.patch.selectedGenres).toContain("Techno");
    expect(res.patch.vocal).toBe("Female Lead");
    expect(res.patch.mood.darkness).toBeGreaterThan(50);
    expect(res.artifacts.stylePrompt).toBeTruthy();
    expect(res.artifacts.stylePrompt.length).toBeLessThanOrEqual(SUNO_STYLE_CHAR_CAP);
  });

  it("generates lyrics when asked", () => {
    const res = buildMaestroReply("write lyrics about the night", SNAPSHOT, { rng: () => 0.5 });
    expect(res.artifacts.lyrics).toBeTruthy();
    expect(res.patch.lyricTheme).toBe("the night");
  });

  it("generates hooks when asked", () => {
    const res = buildMaestroReply("give me some hooks", SNAPSHOT, { rng: () => 0.25 });
    expect(res.artifacts.hooks).toBeTruthy();
  });

  it("treats long unmatched text as the track idea", () => {
    const res = buildMaestroReply("a soundtrack for walking through empty streets after rain", SNAPSHOT);
    expect(res.patch.idea).toMatch(/empty streets/);
  });

  it("surprise me applies a factory preset direction", () => {
    const res = buildMaestroReply("surprise me", SNAPSHOT, { rng: () => 0 });
    expect(res.patch.selectedGenres.length).toBeGreaterThan(0);
    expect(res.patch.tempo).toMatch(/BPM/);
    expect(res.artifacts.stylePrompt).toBeTruthy();
  });

  it("falls back gracefully for unclear input", () => {
    const res = buildMaestroReply("zzz", SNAPSHOT);
    expect(res.patch).toBeNull();
    expect(res.reply).toMatch(/didn't catch/i);
  });

  it("remix keeps genres but rerolls groove and palette", () => {
    const res = buildMaestroReply("remix it", SNAPSHOT, { rng: () => 0.4 });
    expect(res.patch.selectedGenres).toBeUndefined();
    expect(res.patch.selectedSounds.length).toBeGreaterThan(0);
    expect(res.patch.mood).toBeTruthy();
    expect(res.artifacts.stylePrompt).toBeTruthy();
  });

  it("extend lengthens the structure", () => {
    const res = buildMaestroReply("extend the track", SNAPSHOT);
    expect(res.patch.structure).toMatch(/final chorus → outro$/i);
  });

  it("buildExtendedStructure replaces trailing outro", () => {
    expect(buildExtendedStructure("intro → drop → outro")).toMatch(/^intro → drop → verse/);
    expect(buildExtendedStructure("")).toMatch(/^intro/);
  });

  it("merge audio analysis emits mergeAudio command when analysis exists", () => {
    const res = buildMaestroReply("use the track analysis", { ...SNAPSHOT, hasAudioAnalysis: true });
    expect(res.commands).toContain("mergeAudio");
  });

  it("musicgen preview emits generateMusicGen when sidecar extra is available", () => {
    const res = buildMaestroReply("generate a quick demo", {
      ...SNAPSHOT,
      musicGenAvailable: true,
      selectedGenres: ["Techno"],
      tempo: "128 BPM",
    });
    expect(res.commands).toContain("generateMusicGen");
    expect(res.commands).toContain("gotoPolish");
    expect(res.artifacts.musicGenPrompt).toMatch(/Techno/);
  });

  it("musicgen preview explains install when unavailable", () => {
    const res = buildMaestroReply("musicgen preview please", { ...SNAPSHOT, musicGenAvailable: false });
    expect(res.commands).not.toContain("generateMusicGen");
    expect(res.reply).toMatch(/sidecar:generate/i);
  });

  it("merge audio analysis without analysis explains what to do", () => {
    const res = buildMaestroReply("use the track analysis", SNAPSHOT);
    expect(res.commands).toEqual([]);
    expect(res.reply).toMatch(/no track analysis yet/i);
  });

  it("image requests point to ai-pic-studio without invoking a music command", () => {
    const res = buildMaestroReply("merge the image analysis", { ...SNAPSHOT, hasImageAnalysis: true });
    expect(res.commands).toEqual([]);
    expect(res.reply).toContain("ai-pic-studio");
  });

  it("navigation requests emit guided-path commands", () => {
    expect(buildMaestroReply("take me to polish", SNAPSHOT).commands).toContain("gotoPolish");
    const final = buildMaestroReply("go to the final step", SNAPSHOT);
    expect(final.commands).toContain("gotoFinal");
    expect(final.artifacts.stylePrompt).toBeTruthy();
  });

  it("suggests analyzer merge when analysis is present", () => {
    const res = buildMaestroReply("make it darker", { ...SNAPSHOT, hasAudioAnalysis: true });
    expect(res.suggestions).toContain("Use the track analysis");
  });

  it("buildRemixPatch caps sounds and rhythms", () => {
    const remix = buildRemixPatch(SNAPSHOT, () => 0.1);
    expect(remix.patch.selectedSounds.length).toBeLessThanOrEqual(8);
    expect(remix.patch.selectedRhythms.length).toBeLessThanOrEqual(4);
  });
});

describe("maestro-chat-engine safety", () => {
  it("sanitizes patches to allowed keys and shapes", () => {
    const patch = sanitizeMaestroPatch(
      {
        idea: "  ok  ",
        tempo: "128 BPM",
        selectedGenres: ["Techno", "Techno", 5, ""],
        mood: { darkness: 250, energy: -10, bogus: 99 },
        evilKey: "hack",
        instrumentalVocalFx: 1,
      },
      SNAPSHOT,
    );
    expect(patch.idea).toBe("ok");
    expect(patch.selectedGenres).toEqual(["Techno", "5"]);
    expect(patch.mood.darkness).toBe(100);
    expect(patch.mood.energy).toBe(0);
    expect(patch.mood.bogus).toBeUndefined();
    expect(patch.evilKey).toBeUndefined();
    expect(patch.instrumentalVocalFx).toBe(true);
  });

  it("maps legacy genres alias and caps genre count at 3", () => {
    const patch = sanitizeMaestroPatch(
      {
        genres: ["Techno", "House", "Trance", "Drum and Bass"],
      },
      SNAPSHOT,
    );
    expect(patch.selectedGenres).toEqual(["Techno", "House", "Trance"]);
  });

  it("returns null for empty/invalid patches", () => {
    expect(sanitizeMaestroPatch(null, SNAPSHOT)).toBeNull();
    expect(sanitizeMaestroPatch({ evil: 1 }, SNAPSHOT)).toBeNull();
  });

  it("style preview respects the Suno cap", () => {
    const long = {
      ...SNAPSHOT,
      selectedSounds: Array.from({ length: 20 }, (_, i) => `Sound texture number ${i} with long name`),
      rules: Array.from({ length: 30 }, (_, i) => `rule line ${i}`).join("\n"),
    };
    expect(buildMaestroStylePreview(long).length).toBeLessThanOrEqual(SUNO_STYLE_CHAR_CAP);
  });

  it("buildSurprisePatch is deterministic with a seeded rng", () => {
    const a = buildSurprisePatch(() => 0);
    const b = buildSurprisePatch(() => 0);
    expect(a.presetName).toBe(b.presetName);
  });

  it("greeting has suggestions", () => {
    const greeting = createMaestroGreeting();
    expect(greeting.role).toBe("assistant");
    expect(greeting.suggestions.length).toBeGreaterThan(0);
  });
});

describe("maestro-chat-llm", () => {
  it("parses clean JSON responses", () => {
    const res = parseMaestroLlmResponse(
      '{"reply":"Done.","patch":{"tempo":"140 BPM"}}',
      SNAPSHOT,
    );
    expect(res.reply).toBe("Done.");
    expect(res.patch.tempo).toBe("140 BPM");
    expect(res.commands).toEqual([]);
  });

  it("parses and filters commands to the allowed set", () => {
    const res = parseMaestroLlmResponse(
      '{"reply":"Merging.","patch":null,"commands":["mergeAudio","generateMusicGenMelody","rm -rf","gotoFinal"]}',
      SNAPSHOT,
    );
    expect(res.commands).toEqual(["mergeAudio", "generateMusicGenMelody", "gotoFinal"]);
    for (const c of res.commands) expect(MAESTRO_COMMANDS).toContain(c);
  });

  it("extracts JSON from fenced/prose responses", () => {
    const res = parseMaestroLlmResponse(
      'Sure! ```json\n{"reply":"Set.","patch":{"vocal":"Choir"}}\n```',
      SNAPSHOT,
    );
    expect(res.reply).toBe("Set.");
    expect(res.patch.vocal).toBe("Choir");
  });

  it("repairs LLM responses with unknown top-level keys (keeps valid patch)", () => {
    const res = parseMaestroLlmResponse(
      '{"reply":"Done.","patch":{"tempo":"132 BPM"},"extraTool":"danger"}',
      SNAPSHOT,
    );
    expect(res.reply).toBe("Done.");
    expect(res.patch.tempo).toBe("132 BPM");
    expect(res.commands).toEqual([]);
  });

  it("strips unknown mood keys and keeps valid mood values", () => {
    const res = parseMaestroLlmResponse(
      '{"reply":"Mood set.","patch":{"mood":{"darkness":80,"bogus":99}}}',
      SNAPSHOT,
    );
    expect(res.reply).toBe("Mood set.");
    expect(res.patch.mood.darkness).toBe(80);
    expect(res.patch.mood).not.toHaveProperty("bogus");
  });

  it("repairs a lone genre string into selectedGenres", () => {
    const res = parseMaestroLlmResponse(
      '{"reply":"Genre.","patch":{"selectedGenres":"Techno"}}',
      SNAPSHOT,
    );
    expect(res.patch.selectedGenres).toEqual(["Techno"]);
  });

  it("drops only a broken patch while keeping commands", () => {
    const res = parseMaestroLlmResponse(
      '{"reply":"Partial.","patch":{"mood":"not-an-object"},"commands":["gotoPolish"]}',
      SNAPSHOT,
    );
    expect(res.reply).toBe("Partial.");
    expect(res.patch).toBeNull();
    expect(res.commands).toEqual(["gotoPolish"]);
  });

  it("repairMaestroLlmJson strips unknown keys before Zod", () => {
    const repaired = repairMaestroLlmJson({
      reply: "ok",
      patch: { tempo: "120 BPM", evil: 1, mood: { energy: 70, nope: true } },
      artifacts: { lyrics: "hi", secret: "x" },
      extraTool: "nope",
    });
    expect(repaired).not.toHaveProperty("extraTool");
    expect(repaired.patch).not.toHaveProperty("evil");
    expect(repaired.patch.mood).toEqual({ energy: 70 });
    expect(repaired.artifacts).toEqual({ lyrics: "hi" });
  });

  it("degrades to plain text when JSON is broken", () => {
    const res = parseMaestroLlmResponse("just words, no json", SNAPSHOT);
    expect(res.reply).toBe("just words, no json");
    expect(res.patch).toBeNull();
  });

  it("parses musicGenPrompt artifacts and enriches on generateMusicGen", () => {
    const res = parseMaestroLlmResponse(
      '{"reply":"Sketch ready.","patch":null,"commands":["generateMusicGen","gotoPolish"],"artifacts":{"musicGenPrompt":"dark techno loop"}}',
      SNAPSHOT,
    );
    expect(res.commands).toEqual(["generateMusicGen", "gotoPolish"]);
    expect(res.artifacts?.musicGenPrompt).toBe("dark techno loop");
  });

  it("fills musicGenPrompt when LLM omits artifacts", () => {
    const res = enrichMaestroLlmResult(
      {
        reply: "Generating.",
        patch: null,
        commands: ["generateMusicGen"],
        artifacts: null,
        suggestions: [],
      },
      SNAPSHOT,
    );
    expect(res.artifacts?.musicGenPrompt).toMatch(/Techno/i);
    expect(res.suggestions.length).toBeGreaterThan(0);
  });

  it("fills musicGenPrompt for generateMusicGenMelody command", () => {
    const res = enrichMaestroLlmResult(
      {
        reply: "Melody sketch.",
        patch: null,
        commands: ["generateMusicGenMelody"],
        artifacts: null,
        suggestions: [],
      },
      SNAPSHOT,
    );
    expect(res.artifacts?.musicGenPrompt).toMatch(/Techno/i);
  });

  it("keeps LLM-provided lyrics instead of offline enrich", () => {
    const res = parseMaestroLlmResponse(
      '{"reply":"Lyrics.","patch":null,"commands":[],"artifacts":{"lyrics":"[Verse]\\nModel line"},"suggestions":[]}',
      SNAPSHOT,
      "write lyrics please",
    );
    expect(res.artifacts?.lyrics).toBe("[Verse]\nModel line");
    expect(res.artifacts?.lyrics).not.toMatch(/generateCoProducer/i);
  });

  it("enriches useHighlightMelody when user asks highlight melody", () => {
    const res = enrichMaestroLlmResult(
      {
        reply: "Melody.",
        patch: null,
        commands: ["generateMusicGenMelody"],
        artifacts: { musicGenPrompt: "loop" },
        suggestions: [],
      },
      { ...SNAPSHOT, hasHighlightMelody: true },
      "regenerate highlight melody",
    );
    expect(res.artifacts?.useHighlightMelody).toBe(true);
  });

  it("parses LLM suggestion chips", () => {
    const res = parseMaestroLlmResponse(
      '{"reply":"Done.","patch":null,"commands":[],"artifacts":null,"suggestions":["Make it darker","Show the style prompt"]}',
      SNAPSHOT,
    );
    expect(res.suggestions).toEqual(["Make it darker", "Show the style prompt"]);
  });

  it("enriches stylePrompt when user asks to show style", () => {
    const res = parseMaestroLlmResponse(
      '{"reply":"Here you go.","patch":null,"commands":[],"artifacts":null,"suggestions":[]}',
      SNAPSHOT,
      "show the style prompt",
    );
    expect(res.artifacts?.stylePrompt).toMatch(/Techno/i);
  });

  it("parses stylePrompt lyrics hooks artifacts from LLM JSON", () => {
    const res = parseMaestroLlmResponse(
      '{"reply":"Hooks.","patch":null,"commands":[],"artifacts":{"hooks":"[HOOK IDEAS]","stylePrompt":"Techno, 128 bpm"},"suggestions":[]}',
      SNAPSHOT,
    );
    expect(res.artifacts?.hooks).toBe("[HOOK IDEAS]");
    expect(res.artifacts?.stylePrompt).toBe("Techno, 128 bpm");
  });

  it("regenerate with melody emits generateMusicGenMelody when track + sidecar ready", () => {
    const res = buildMaestroReply("Regenerate with melody", {
      ...SNAPSHOT,
      musicGenAvailable: true,
      hasAudioAnalysis: true,
      hasMusicGenSketch: true,
    });
    expect(res.commands).toContain("generateMusicGenMelody");
  });

  it("defaultMaestroSuggestions offers melody regenerate when sketch loaded", () => {
    const chips = defaultMaestroSuggestions({
      hasMusicGenSketch: true,
      musicGenAvailable: true,
      hasAudioAnalysis: true,
    });
    expect(chips[0]).toBe("Regenerate with melody");
  });

  it("offers highlight melody chip when highlight range exists", () => {
    const chips = defaultMaestroSuggestions({
      hasMusicGenSketch: true,
      musicGenAvailable: true,
      hasAudioAnalysis: true,
      hasHighlightMelody: true,
    });
    expect(chips).toContain("Regenerate highlight melody");
  });

  it("regenerate highlight melody sets useHighlightMelody artifact", () => {
    const res = buildMaestroReply("Regenerate highlight melody", {
      ...SNAPSHOT,
      musicGenAvailable: true,
      hasAudioAnalysis: true,
      hasHighlightMelody: true,
    });
    expect(res.commands).toContain("generateMusicGenMelody");
    expect(res.artifacts.useHighlightMelody).toBe(true);
  });

  it("shows vocal embed brief for openvpi ds query when track is analyzed", () => {
    const res = buildMaestroReply("show openvpi ds", {
      ...SNAPSHOT,
      vocal: "Male Lead",
      generatedLyrics: "[Verse]\nLine one",
      voiceStyleLine: "warm baritone",
      hasAudioAnalysis: true,
      hasVocalAlign: true,
      vocalAlignMethod: "heuristic",
      vocalAlignWordCount: 2,
      openvpiDsSegmentCount: 1,
      audioAnalysis: { fileName: "beat.wav", duration: 120, estimatedBpm: "120 BPM", estimatedKey: "Am" },
    });
    expect(res.commands).toContain("focusVocalEmbed");
    expect(res.artifacts.vocalEmbedBrief).toContain("Vocal Embed Studio");
    expect(res.reply).toMatch(/OpenVPI/i);
  });

  it("wantsVocalEmbedQuery matches openvpi and navigation phrasing", () => {
    expect(wantsVocalEmbedQuery("show openvpi ds")).toBe(true);
    expect(wantsVocalEmbedQuery("take me to vocal embed studio")).toBe(true);
    expect(wantsVocalEmbedQuery("make it darker")).toBe(false);
  });

  it("buildMaestroVocalEmbedTurn reports missing analysis", () => {
    const turn = buildMaestroVocalEmbedTurn(SNAPSHOT, "show vocal embed plan");
    expect(turn.commands).toContain("gotoPolish");
    expect(turn.reply).toMatch(/Analyze your instrumental/i);
  });

  it("enriches vocalEmbedBrief when LLM emits focusVocalEmbed only", () => {
    const snapshot = {
      ...SNAPSHOT,
      vocal: "Male Lead",
      generatedLyrics: "[Verse]\nLine one",
      hasAudioAnalysis: true,
      audioAnalysis: { fileName: "beat.wav", duration: 120, estimatedBpm: "120 BPM", estimatedKey: "Am" },
    };
    const res = enrichMaestroLlmResult(
      {
        reply: "Opening Vocal Embed Studio.",
        patch: null,
        commands: ["focusVocalEmbed"],
        artifacts: null,
        suggestions: [],
      },
      snapshot,
      "show vocal embed plan",
    );
    expect(res.commands).toContain("focusVocalEmbed");
    expect(res.artifacts?.vocalEmbedBrief).toContain("Vocal Embed Studio");
  });

  it("parses vocalEmbedBrief artifact from LLM JSON", () => {
    const res = parseMaestroLlmResponse(
      '{"reply":"Brief ready.","patch":null,"commands":["focusVocalEmbed"],"artifacts":{"vocalEmbedBrief":"Custom brief line"},"suggestions":[]}',
      SNAPSHOT,
    );
    expect(res.artifacts?.vocalEmbedBrief).toBe("Custom brief line");
  });

  it("buildMaestroLlmMessages includes vocal embed snapshot fields", () => {
    const messages = buildMaestroLlmMessages(
      [{ role: "user", text: "show openvpi ds" }],
      {
        ...SNAPSHOT,
        hasAudioAnalysis: true,
        hasVocalAlign: true,
        vocalAlignMethod: "heuristic",
        vocalAlignWordCount: 4,
        openvpiDsSegmentCount: 2,
      },
    );
    expect(messages[0].content).toMatch(/hasVocalAlign/);
    expect(messages[0].content).toMatch(/openvpiDsSegmentCount/);
    expect(messages[0].content).toMatch(/focusVocalEmbed/);
  });

  it("defaultMaestroSuggestions offers vocal embed when track and vocals ready", () => {
    const chips = defaultMaestroSuggestions({
      hasAudioAnalysis: true,
      vocal: "Female Lead",
    });
    expect(chips).toContain("Show vocal embed plan");
  });

  it("builds system message containing project state and allowed keys", () => {
    const messages = buildMaestroLlmMessages(
      [{ role: "user", text: "darker" }],
      SNAPSHOT,
    );
    expect(messages[0].role).toBe("system");
    expect(messages[0].content).toMatch(/selectedGenres/);
    expect(messages[0].content).toMatch(/Techno/);
    expect(messages[0].content).toMatch(/Licensed style catalog hints/);
    expect(messages[0].content).toMatch(/musicGenAvailable/);
    expect(messages[1]).toEqual({ role: "user", content: "darker" });
  });
});
