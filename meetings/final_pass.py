"""Anvil meetings final pass: re-transcribe a finished meeting from its lossless audio, whole channel at a time.

The live path decodes 20 s chunks as they arrive. This runs afterwards: VAD clips per channel, language per clip,
one encode per clip batch (language detection and decode share it), hallucination/loop/echo filters, then segments.final.json for the
server to swap in. Usage: python final_pass.py <meeting_dir> --language en+ur|auto|<ISO> --model auto|<name>
Progress is JSON lines on stdout ({"event":"progress"|"final"}); the reason for a failure goes to stderr, exit 1.
"""
import argparse
import difflib
import json
import os
import re
import sys
import time
import wave
from bisect import bisect_left, bisect_right
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import sidecar  # noqa: E402  first: it caps BLAS threads before numpy loads

import numpy as np  # noqa: E402

emit = sidecar.emit  # main() points sidecar's own model-status chatter at stderr, so only our events reach stdout
SR = sidecar.SR
CHANNELS = (("You", "mic"), ("Others", "sys"))


# ---- audio ------------------------------------------------------------------------------------------------------


def read_wav(path: Path) -> np.ndarray:
    """int16 PCM to float32. A chunk the sidecar died while writing has a zero length in its header: read the raw bytes."""
    raw = b""
    try:
        with wave.open(str(path), "rb") as w:
            raw = w.readframes(w.getnframes())
    except (wave.Error, EOFError):
        pass
    raw = raw or path.read_bytes()[44:]
    return np.frombuffer(raw[: len(raw) // 2 * 2], np.int16).astype(np.float32) / 32768.0


def chunks(d: Path, tag: str) -> list[Path]:
    """<tag>-NNNN.wav in numeric index order: a lexical sort breaks once the index outgrows its zero padding."""
    found = [(int(m[1]), p) for p in d.glob(f"{tag}-*.wav") if (m := re.fullmatch(rf"{tag}-(\d+)\.wav", p.name))]
    return [p for _i, p in sorted(found)]


def load_audio(d: Path, tag: str) -> np.ndarray | None:
    """One channel as a continuous 16 kHz float32 timeline: lossless chunks if they survive, else the archived opus."""
    wavs = chunks(d, tag)
    if wavs:
        return np.concatenate([read_wav(p) for p in wavs])
    opus = d / f"{tag}.opus"
    if opus.exists():
        from faster_whisper import decode_audio

        return decode_audio(str(opus), sampling_rate=SR)
    return None


def drop_echo(you: list[dict], others: list[dict], window: float = 1.5, ratio: float = 0.8) -> list[dict]:
    """Speakers bleed into the mic: drop a You segment that repeats an Others segment starting within `window` s."""
    others = sorted(others, key=lambda s: s["t"])
    ts, texts = [o["t"] for o in others], [sidecar.norm_text(o["text"]) for o in others]
    keep = []
    for y in you:
        n = sidecar.norm_text(y["text"])
        near = range(bisect_left(ts, y["t"] - window), bisect_right(ts, y["t"] + window))
        if n and any(difflib.SequenceMatcher(None, n, texts[k]).ratio() >= ratio for k in near):
            continue
        keep.append(y)
    return keep


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("dir")
    ap.add_argument("--language", default="en+ur")
    ap.add_argument("--model", default="auto")
    a = ap.parse_args()
    d, t0 = Path(a.dir), time.time()
    audio = {spk: load_audio(d, tag) for spk, tag in CHANNELS}
    if all(x is None for x in audio.values()):
        sys.exit(f"no mic/sys chunk wavs or opus in {d}")
    sidecar.settings["model"] = a.model
    sidecar.emit = lambda event, **kw: print(f"[sidecar] {event} {kw}", file=sys.stderr, flush=True)
    sidecar.add_nvidia_dlls()  # before ctranslate2 loads: its cuBLAS/cuDNN lookups go through PATH
    m = sidecar.model.get()
    by = {}
    for spk, x in audio.items():
        if x is not None:
            progress = lambda done, total, spk=spk: emit("progress", speaker=spk, done=round(done, 1), total=round(total, 1))  # noqa: E731
            by[spk] = [{"t": round(t, 2), "speaker": spk, "text": text, **({"lang": lg} if lg != "en" else {})} for t, text, lg in sidecar.decode(m, x, a.language, progress)]
    by["You"] = drop_echo(by.get("You", []), by.get("Others", []))
    segs = sorted((s for v in by.values() for s in v), key=lambda s: s["t"])
    dst = d / "segments.final.json"
    tmp = d / "segments.final.json.tmp"
    tmp.write_text(json.dumps(segs, ensure_ascii=False), encoding="utf-8")
    os.replace(tmp, dst)
    emit("final", segments=len(segs), seconds=round(time.time() - t0, 1), device=sidecar.model.device, model=sidecar.model.name)


if __name__ == "__main__":
    try:
        main()
    except Exception as e:
        print(f"final pass failed: {e}", file=sys.stderr)
        sys.exit(1)
    sys.stderr.flush()
    os._exit(0)  # same as the sidecar: CTranslate2 teardown can crash on Windows after all the work is saved
