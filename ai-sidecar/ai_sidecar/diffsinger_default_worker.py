"""ONNX default voice bridge, executed only by the isolated DiffSinger Python."""
from __future__ import annotations

import argparse
import json
import os
from pathlib import Path
import re


def phonemize(segment: dict, dictionary: dict) -> dict:
    """Use the bundled CMU dictionary without network-dependent NLTK downloads."""
    if segment.get("ph_seq") and segment.get("ph_num"):
        return segment
    words = segment.get("text", "").split()
    if len(words) != len(segment.get("note_seq", "").split()):
        raise ValueError("Default voice needs one score note per word")
    phones, counts = [], []
    for token in words:
        word = re.sub(r"[^a-zA-Z']", "", token).lower()
        if token in {"SP", "AP"}:
            pronunciation = [token]
        elif word in dictionary:
            pronunciation = [re.sub(r"\d", "", phone).lower() for phone in dictionary[word][0]]
        else:
            raise ValueError(f"The default English voice cannot pronounce {token!r}; select a compatible custom voice for other languages")
        phones.extend(pronunciation)
        counts.append(str(len(pronunciation)))
    return {**segment, "lang": "en", "ph_seq": " ".join(phones), "ph_num": " ".join(counts)}


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--verify", action="store_true")
    parser.add_argument("--score", type=Path)
    parser.add_argument("--output", type=Path)
    args = parser.parse_args()
    import numpy as np
    import soundfile as sf
    from diffsinger_utau.voice_bank.commons.voice_bank_reader import VoiceBankReader
    from diffsinger_utau.voice_bank.commons.ds_reader import DSReader
    from diffsinger_utau.voice_bank.pred_duration import PredDuration
    from diffsinger_utau.voice_bank.pred_pitch import PredPitch
    from diffsinger_utau.voice_bank.pred_acoustic import PredAcoustic
    from diffsinger_utau.voice_bank.pred_vocoder import PredVocoder
    from diffsinger_utau.voice_bank.commons.utils import resample_align_curve
    import cmudict

    root = Path(os.environ["STUDIO_DATA_DIR"]).resolve() / "addons/diffsinger/voices/studio-default"
    reader = VoiceBankReader.__new__(VoiceBankReader)
    # This voice has no variance embeds; duration + pitch are its complete frontend.
    duration = PredDuration(reader.DSDur(root / "dsdur/dsconfig.yaml", True))
    pitch = PredPitch(reader.DSPitch(root / "dspitch/dsconfig.yaml", True))
    acoustic = PredAcoustic(reader.DSAcoustic(root / "dsconfig.yaml", True))
    vocoder = PredVocoder(reader.DSVocoder(root / "dsvocoder/vocoder.yaml", True))
    sample_rate = vocoder.ds_vocoder.sample_rate
    if args.verify:
        import onnxruntime as ort
        # The library loader may print errors and return False, so verify explicitly.
        for path in root.rglob("*.onnx"):
            ort.InferenceSession(str(path), providers=["CPUExecutionProvider"])
        print("Default DiffSinger models loaded")
        return
    if args.score is None or args.output is None:
        parser.error("--score and --output are required")
    segments = json.loads(args.score.read_text(encoding="utf-8"))
    if not isinstance(segments, list) or not segments:
        raise ValueError("The score has no singing sections")
    dictionary = cmudict.dict()
    audio = np.zeros(0, dtype=np.float32)
    for segment in segments:
        ds = DSReader.DSSection(phonemize(segment, dictionary))
        durations = duration.predict(ds, lang="en", speaker="embeds/yohji")
        ds["ph_dur"] = " ".join(str(float(value)) for value in durations)
        f0 = pitch.predict(ds, lang="en", speaker="embeds/yohji", steps=10)
        ds["f0_seq"] = " ".join(str(float(value)) for value in f0)
        ds["f0_timestep"] = str(pitch.timestep)
        mel = acoustic.predict(ds, lang="en", speaker="embeds/yohji", steps=20, gender=0)
        aligned_f0 = resample_align_curve(f0, original_timestep=pitch.timestep,
                                         target_timestep=vocoder.timestep, align_length=mel.shape[1])
        samples = np.asarray(vocoder.predict(mel, aligned_f0), dtype=np.float32).reshape(-1)
        start = max(0, round(float(segment.get("offset", 0)) * sample_rate))
        end = start + len(samples)
        if end > len(audio):
            audio = np.pad(audio, (0, end - len(audio)))
        audio[start:end] += samples
    if not audio.size or not np.isfinite(audio).all():
        raise RuntimeError("Default voice returned invalid audio")
    peak = float(np.max(np.abs(audio)))
    if peak > 0.98:
        audio *= 0.95 / peak
    sf.write(args.output, audio, sample_rate)


if __name__ == "__main__":
    main()
