"""Anvil meetings sidecar: mic-in-use detection, mic + WASAPI loopback capture, local faster-whisper.

JSON lines over stdio. Commands in : settings, start (optional `offset` seconds: resume an existing folder), stop, transcribe, warm, speak, quit.
Events out: status, detected, started, device (a channel opened a device: speaker, name, reason start|default-changed|stream-dead|mic-silent),
warning (id, message: a channel has no device, or the mic records silence), segment, stopped, transcribed, spoken, error.
Capture survives device changes inside one recorder: streams reopen on the new default, gaps become silence, chunks never stop.
`python meetings/sidecar.py --probe` prints the detection inputs and the current mic/loopback picks, then exits.
"""
import gc
import json
import math
import os
import queue
import re
import sys
import threading
import time
import unicodedata
import wave
from functools import lru_cache
from pathlib import Path

sys.coinit_flags = 0  # COINIT_MULTITHREADED: comtypes callbacks (device notifications) need MTA; set before any comtypes import

os.environ.setdefault("OPENBLAS_NUM_THREADS", "1")  # numpy and scipy each reserve ~0.8 GB of per-thread buffers otherwise; nothing here needs BLAS threads
os.environ.setdefault("HF_HUB_DISABLE_XET", "1")  # plain HTTP: the .incomplete file grows, so progress is observable
os.environ.setdefault("HF_HUB_DISABLE_SYMLINKS_WARNING", "1")

_out = sys.stdout
sys.stdout = sys.stderr  # stray prints must never corrupt the JSON-lines channel
_out_lock = threading.Lock()


def emit(event: str, **kw) -> None:
    with _out_lock:
        _out.write(json.dumps({"event": event, **kw}, ensure_ascii=False) + "\n")
        _out.flush()


# ---- detection --------------------------------------------------------------------------------------------------

MIC_KEY = r"Software\Microsoft\Windows\CurrentVersion\CapabilityAccessManager\ConsentStore\microphone"
BROWSERS = {"chrome.exe", "msedge.exe", "brave.exe", "firefox.exe", "opera.exe", "vivaldi.exe", "arc.exe", "chromium.exe"}
MEETING_APPS = {"zoom.exe", "teams.exe", "ms-teams.exe", "msteams", "webex.exe", "webexhost.exe", "skype.exe"}
IGNORE = {"python.exe", "pythonw.exe", "bun.exe", "ffmpeg.exe", "omp.exe"}  # our own capture shows up in the registry too
GRACE_S = 15  # mic released this long = meeting over (mute / device switch gap)
MAYBE_AFTER_S = 10  # mic held this long before a non-Meet 'maybe' toast: skips Anvil's own short dictation clips
MEET_START = re.compile(r"^Meet\s[-\u2013\u2014]\s")
BROWSER_TAIL = re.compile(r"\s[-\u2013\u2014]\s(Google Chrome|Microsoft.{0,3}Edge|Brave|Mozilla Firefox|Opera|Vivaldi|Chromium).*$", re.I)
MEET_CODE = re.compile(r"^[a-z]{3}-[a-z]{4}-[a-z]{3}$")


def is_meet(title: str) -> bool:
    return bool(MEET_START.match(title)) or "Google Meet" in title


def meet_name(title: str) -> str:
    t = BROWSER_TAIL.sub("", title).strip()
    t = MEET_START.sub("", t).strip()
    if MEET_CODE.match(t):
        return f"Meet {t}"
    return t or "Google Meet"


def app_key(name: str, packaged: bool) -> str:
    return name.split("_")[0].lower() if packaged else os.path.basename(name).lower()


def mic_records() -> list[dict]:
    """Every app the consent store knows: {key, path, start, stop, packaged}."""
    import winreg

    recs: list[dict] = []

    def read(h, name: str, packaged: bool) -> None:
        try:
            with winreg.OpenKey(h, name) as k:
                vals = []
                for v in ("LastUsedTimeStart", "LastUsedTimeStop"):
                    try:
                        vals.append(int(winreg.QueryValueEx(k, v)[0]))
                    except OSError:
                        vals.append(0)
        except OSError:
            return
        path = name if packaged else name.replace("#", "\\")
        recs.append({"key": app_key(path, packaged), "path": path, "start": vals[0], "stop": vals[1], "packaged": packaged})

    def subkeys(h) -> list[str]:
        out, i = [], 0
        while True:
            try:
                out.append(winreg.EnumKey(h, i))
                i += 1
            except OSError:
                return out

    with winreg.OpenKey(winreg.HKEY_CURRENT_USER, MIC_KEY) as root:
        for n in subkeys(root):
            if n == "NonPackaged":
                with winreg.OpenKey(root, n) as np_:
                    for s in subkeys(np_):
                        read(np_, s, False)
            else:
                read(root, n, True)
    return recs


def mic_users() -> list[dict]:
    """Apps holding the microphone right now: LastUsedTimeStop == 0 and LastUsedTimeStart > 0, process still alive, and an
    Active capture session in its process tree (a crash leaves Stop == 0 behind while the app keeps running)."""
    live = [r for r in mic_records() if r["stop"] == 0 and r["start"] > 0]
    try:
        import psutil

        names = {p.info["name"].lower() for p in psutil.process_iter(["name"]) if p.info["name"]}
        live = [r for r in live if r["packaged"] or r["key"] in names]  # a killed app leaves Stop == 0 behind
    except ImportError:
        pass
    try:
        pids = {p for e in Audio().endpoints() for p in e["pids"]}
        live = [r for r in live if r["packaged"] or any(belongs(p, r["key"]) for p in pids)]
    except Exception:
        pass  # no session view (pycaw missing): the registry alone decides, as before
    return live


def window_titles() -> list[dict]:
    """Visible top-level windows: {exe, title}. exe is the owning process name, lowercase ('' if unreadable)."""
    import ctypes
    from ctypes import wintypes

    u = ctypes.windll.user32
    u.EnumWindows.argtypes = [ctypes.WINFUNCTYPE(wintypes.BOOL, wintypes.HWND, wintypes.LPARAM), wintypes.LPARAM]
    u.GetWindowTextW.argtypes = [wintypes.HWND, wintypes.LPWSTR, ctypes.c_int]
    u.IsWindowVisible.argtypes = [wintypes.HWND]
    u.GetWindowThreadProcessId.argtypes = [wintypes.HWND, ctypes.POINTER(wintypes.DWORD)]
    try:
        import psutil
    except ImportError:
        psutil = None
    pids: dict[int, str] = {}
    out: list[dict] = []

    def cb(hwnd, _):
        if not u.IsWindowVisible(hwnd):
            return True
        buf = ctypes.create_unicode_buffer(512)
        if not u.GetWindowTextW(hwnd, buf, 512) or not buf.value:
            return True
        pid = wintypes.DWORD()
        u.GetWindowThreadProcessId(hwnd, ctypes.byref(pid))
        if pid.value not in pids:
            try:
                pids[pid.value] = psutil.Process(pid.value).name().lower() if psutil else ""
            except Exception:
                pids[pid.value] = ""
        out.append({"exe": pids[pid.value], "title": buf.value})
        return True

    u.EnumWindows(ctypes.WINFUNCTYPE(wintypes.BOOL, wintypes.HWND, wintypes.LPARAM)(cb), 0)
    return out


class Detector:
    """Pure decision logic; the poll loop feeds it registry + window snapshots."""

    def __init__(self) -> None:
        self.seen: dict[str, str] = {}  # app -> strongest kind already announced this mic session
        self.first: dict[str, float] = {}
        self.rec: tuple[str | None] | None = None  # None = idle; (app,) = recording, app None = manual
        self.lost: float | None = None

    def begin(self, app: str | None) -> None:
        self.rec, self.lost = (app,), None

    def end(self, active: set[str]) -> None:
        """Recording over: no re-trigger from apps still holding the mic."""
        self.rec, self.lost = None, None
        self.seen.update({k: "meet" for k in active})

    def step(self, now: float, active: set[str], titles: list[dict], auto_record: bool) -> list[dict]:
        active = {k for k in active if k not in IGNORE}
        if self.rec is not None:
            app = self.rec[0]
            if app is None:
                return []
            if app in active:
                self.lost = None
            elif self.lost is None:
                self.lost = now
            elif now - self.lost >= GRACE_S:
                self.lost = None
                return [{"event": "release", "app": app}]
            return []
        self.seen = {k: v for k, v in self.seen.items() if k in active}
        self.first = {k: v for k, v in self.first.items() if k in active}
        out = []
        rank = {"maybe": 1, "meet": 2}
        for k in sorted(active):
            self.first.setdefault(k, now)
            title = None
            if k in BROWSERS:
                t = next((w["title"] for w in titles if w["exe"] == k and is_meet(w["title"])), None)
                if t:
                    kind, title = ("meet" if auto_record else "maybe"), meet_name(t)
                elif now - self.first[k] >= MAYBE_AFTER_S:
                    kind = "maybe"
                else:
                    continue
            elif k in MEETING_APPS:
                if now - self.first[k] < MAYBE_AFTER_S:
                    continue
                kind = "maybe"
            else:
                continue
            if rank[kind] > rank.get(self.seen.get(k, ""), 0):
                self.seen[k] = kind
                out.append({"event": "detected", "kind": kind, "app": k, "title": title})
        return out


# ---- settings / model -------------------------------------------------------------------------------------------

# language: "en+ur" = each utterance is English or Urdu (Whisper tags spoken Urdu as Hindi and writes Devanagari, so
# auto-detect can't be trusted for it); "auto" = any language, Whisper decides; else one ISO code for the whole meeting.
DEFAULTS = {"detect": True, "autoRecord": True, "model": "auto", "language": "en+ur"}
settings = dict(DEFAULTS)
SR = 16000
CHUNK_S = 20  # live transcription window per channel
UNLOAD_S = 600


def add_nvidia_dlls() -> None:
    """pip's nvidia-* wheels keep their DLLs in site-packages/nvidia/*/bin."""
    import importlib.util

    spec = importlib.util.find_spec("nvidia")
    for root in (spec.submodule_search_locations or []) if spec else []:
        for b in Path(root).glob("*/bin"):
            os.add_dll_directory(str(b))
            os.environ["PATH"] = f"{b}{os.pathsep}{os.environ.get('PATH', '')}"


class Model:
    def __init__(self) -> None:
        self.m = None
        self.state = "none"  # none | downloading | loading | installing | ready | error
        self.name = ""
        self.device = ""
        self.done = 0
        self.total = 0
        self.error = ""
        self.load_s = 0.0
        self.used = time.time()
        self.lock = threading.Lock()

    def info(self) -> dict:
        return {"state": self.state, "name": self.name, "device": self.device, "done": self.done, "total": self.total, "error": self.error, "loadSeconds": round(self.load_s, 1)}

    def _set(self, state: str, **kw) -> None:
        self.state = state
        for k, v in kw.items():
            setattr(self, k, v)
        emit_status()

    def _fetch(self, name: str) -> str:
        from faster_whisper.utils import _MODELS, download_model

        try:
            path = download_model(name, local_files_only=True)
            if os.path.exists(os.path.join(path, "model.bin")):  # an interrupted download leaves the snapshot dir without the weights
                return path
        except Exception:
            pass
        repo = _MODELS.get(name, name)
        total = 0
        try:
            from huggingface_hub import HfApi

            total = sum(s.size or 0 for s in HfApi().model_info(repo, files_metadata=True).siblings if s.rfilename in ("model.bin", "config.json", "tokenizer.json", "preprocessor_config.json") or s.rfilename.startswith("vocabulary."))
        except Exception:
            pass
        self._set("downloading", done=0, total=total)
        from huggingface_hub import constants

        cache = Path(constants.HF_HUB_CACHE) / f"models--{repo.replace('/', '--')}"
        stop = threading.Event()

        def watch() -> None:
            while not stop.wait(1.0):
                self.done = sum(f.stat().st_size for f in cache.rglob("*") if f.is_file() and not f.is_symlink())
                emit_status()

        threading.Thread(target=watch, daemon=True).start()
        try:
            return download_model(name)
        finally:
            stop.set()

    def _build(self, path: str, device: str):
        import numpy as np
        from faster_whisper import WhisperModel

        m = WhisperModel(path, device=device, compute_type="float16" if device == "cuda" else "int8")
        list(m.transcribe(np.zeros(SR, np.float32), vad_filter=False)[0])  # missing cuBLAS/cuDNN only fails on first use
        return m

    def get(self):
        with self.lock:
            self.used = time.time()
            if self.m is not None:
                return self.m
            want = settings["model"]
            t0 = time.time()
            try:
                import ctranslate2

                add_nvidia_dlls()
                gpu = ctranslate2.get_cuda_device_count() > 0
                name = want if want != "auto" else ("large-v3-turbo" if gpu else "small")
                self._set("loading", name=name, error="")
                path = self._fetch(name)
                self._set("loading")
                m = None
                if gpu:
                    try:
                        m = self._build(path, "cuda")
                        self.device = "cuda"
                    except Exception as e:
                        if not re.search(r"cublas|cudnn|cudart|cuda|dll|library|driver", str(e), re.I):
                            raise  # not a GPU problem (corrupt cache, bad model id): CPU would fail the same way
                        if m is None:
                            hint = " Install the CUDA libs yourself: pip install nvidia-cublas-cu12 nvidia-cudnn-cu12." if re.search(r"cublas|cudnn|cudart|dll|library", str(e), re.I) else ""
                            emit("error", error=f"GPU unavailable, using CPU: {str(e)[:200]}.{hint}")
                            if want == "auto" and name != "small":
                                name = "small"
                                self._set("loading", name=name)
                                path = self._fetch(name)
                                self._set("loading")
                if m is None:
                    m = self._build(path, "cpu")
                    self.device = "cpu"
                self.m, self.load_s = m, time.time() - t0
                self._set("ready", name=name)
                return m
            except Exception as e:
                self._set("error", error=str(e)[:300])
                raise

    def maybe_unload(self, busy: bool, now: bool = False) -> None:
        if self.m is not None and not busy and (now or time.time() - self.used > UNLOAD_S):
            with self.lock:
                self.m = None
                gc.collect()
            self._set("none")

    def transcribe(self, audio, language: str | None = None) -> list[tuple[float, str, str]]:
        """Segments as (start, text, language); language None = auto-detect per clip."""
        out = decode(self.get(), audio, language or "auto")
        self.used = time.time()
        return out


SURE = 0.8  # detector probability above which one decode is trusted


def urdu_prob(probs: dict[str, float]) -> float:
    """Spoken Urdu and Hindi are near-identical to Whisper, so Hindi (and Punjabi) count toward Urdu."""
    return probs.get("ur", 0) + probs.get("hi", 0) + probs.get("pa", 0)


def pick_en_ur(probs: dict[str, float], prev: str = "en") -> str:
    """A close call (a short "okay", "thanks") keeps the previous utterance's language instead of flipping on noise."""
    ur, en = urdu_prob(probs), probs.get("en", 0)
    if abs(ur - en) < 0.2:
        return prev
    return "ur" if ur > en else "en"


MAX_CLIP_S = 30  # Whisper's window: anything past it never reaches the encoder
SHORT_S = 1.5  # shorter clips are too brief for a language call ("okay", "yes"): they inherit the previous clip's
BATCH = 16  # clips per encode/generate call
DEVANAGARI = re.compile(r"[\u0900-\u097f]")  # Whisper writes spoken Urdu as Hindi script when it mistakes it for Hindi


def norm_text(text: str) -> str:
    """Lowercase, no punctuation/symbols, no combining marks (diacritics, harakat), single spaces."""
    t = unicodedata.normalize("NFKD", text.lower())
    t = "".join(" " if unicodedata.category(c)[0] in "PSZ" else c for c in t if unicodedata.category(c) != "Mn")
    return " ".join(t.split())


# What Whisper invents on music, silence and noise: caption credits and "music" in the scripts it was trained on.
_CAPTIONS = {norm_text(p) for p in ("موسیقی", "موسیقا", "संगीत", "music", "thanks for watching", "thank you for watching", "subscribe", "please subscribe", "like and subscribe", "please like and subscribe", "subscribe to my channel", "please subscribe to my channel", "subtitles by the amara.org community")}
_alt = "|".join(re.escape(p) for p in sorted(_CAPTIONS, key=len, reverse=True))
CAPTION = re.compile(rf"(?:{_alt})(?: (?:{_alt}))*")  # whole text only, so "I love music festivals" survives
SENTENCE = re.compile(r"(?<=[.!?\u06d4\u061f\u0964])\s+")  # . ! ? and the Urdu/Hindi full stops


def deloop(text: str) -> str:
    """A sentence repeated 3+ times in a row is a decoder loop: keep one copy. Two copies are emphasis, left alone."""
    parts = SENTENCE.split(text.strip())
    out, i = [], 0
    while i < len(parts):
        j = i
        while j + 1 < len(parts) and norm_text(parts[j + 1]) == norm_text(parts[i]):
            j += 1
        out.append(parts[i])
        if j - i == 1:
            out.append(parts[j])
        i = j + 1
    return " ".join(out)


def clean(text: str, no_speech: float, logprob: float, ratio: float) -> str:
    """The segment text worth keeping, or '' for noise, caption hallucinations and decoder garbage."""
    raw = text.strip()
    text = deloop(raw)
    if text != raw:
        ratio = 0.0  # the loop is what inflated the compression ratio, and it is gone now
    n = norm_text(text)
    if not n or CAPTION.fullmatch(n) or (no_speech > 0.6 and logprob < -1.0) or ratio > 2.4:
        return ""
    return text


@lru_cache(maxsize=None)
def tokenizer(m, lang: str):
    from faster_whisper.tokenizer import Tokenizer

    return Tokenizer(m.hf_tokenizer, m.model.is_multilingual, task="transcribe", language=lang)


def choose_lang(language: str, probs: dict[str, float], prev: str | None, short: bool) -> tuple[str, bool]:
    """(language, sure) for one clip. A fixed ISO code needs no detection; en+ur keeps the close-call rule of pick_en_ur."""
    if language not in ("en+ur", "auto"):
        return language, True
    if prev and short:
        return prev, True
    if language == "auto":
        return max(probs, key=probs.get), True
    return pick_en_ur(probs, prev), max(urdu_prob(probs), probs.get("en", 0)) >= SURE


def score(raws: list[tuple]) -> float:
    """Mean avg_logprob of a decode, ignoring no-speech rows; -99 when nothing is left."""
    good = [r[2] for r in raws if r[3] < 0.8]
    return sum(good) / len(good) if good else -99.0


def rows_of(m, enc, feats, idx: list[int]):
    """Encoder output restricted to rows idx, so a second language never re-encodes a clip."""
    import ctranslate2
    import numpy as np

    try:
        return ctranslate2.StorageView.from_array(np.ascontiguousarray(np.asarray(enc.to_device(ctranslate2.Device.cpu))[idx]))
    except Exception:  # storage the numpy bridge can't read: encoding the few rows again is still correct
        return m.encode(feats[idx])


def generate(m, enc, clips: list[dict], langs: list[str]) -> list[list[tuple]]:
    """Beam-search every row of the encoder output in its own language (prompt = sot, language, transcribe, timestamps on).

    Mirrors BatchedInferencePipeline.generate_segment_batched/forward: scores, no-speech probability and the split
    into sentence segments come from the same faster-whisper code. Returns per row
    (start, text, avg_logprob, no_speech_prob, compression_ratio) tuples, start in seconds from the audio start.
    """
    from math import ceil

    from faster_whisper.transcribe import get_compression_ratio, get_suppressed_tokens

    toks = [tokenizer(m, l) for l in langs]
    results = m.model.generate(enc, [m.get_prompt(t, []) for t in toks], beam_size=5, max_length=m.max_length, return_scores=True, return_no_speech_prob=True, suppress_tokens=get_suppressed_tokens(toks[0], [-1]))
    out = []
    for c, t, r in zip(clips, toks, results):
        ids = r.sequences_ids[0]
        lp = r.scores[0] * len(ids) / (len(ids) + 1)  # ct2 returns the length-normalised score
        dur = (c["end"] - c["start"]) / SR
        subs, _seek, _single = m._split_segments_by_timestamps(t, ids, c["start"] / SR, int(ceil(dur) * m.frames_per_second), dur, 0)
        out.append([(s["start"], text, lp, r.no_speech_prob, get_compression_ratio(text)) for s in subs if (text := t.decode(s["tokens"]).strip())])
    return out


def decode(m, audio, language: str, progress=None) -> list[tuple[float, str, str]]:
    """English/Urdu/any-language transcription of 16 kHz float32 audio: [(start_s, text, language)] by start.

    VAD clips, then per batch of BATCH clips: one encode, one language detection, one generate. Unsure clips (en+ur)
    get a second generate in the other language from the same encoder output; Whisper forced to English translates
    Urdu. Code-switching inside a clip follows its main language. progress(done_s, total_s) counts seconds of speech.
    """
    import numpy as np
    from faster_whisper.audio import pad_or_trim
    from faster_whisper.vad import VadOptions, get_speech_timestamps

    if not len(audio):
        return []
    clips = get_speech_timestamps(audio, VadOptions(threshold=0.5, min_silence_duration_ms=500, speech_pad_ms=300, max_speech_duration_s=MAX_CLIP_S))
    for c in clips:
        c["end"] = min(c["end"], c["start"] + MAX_CLIP_S * SR)  # the pad can push a max-length clip past the window
    total, done = sum(c["end"] - c["start"] for c in clips) / SR, 0.0
    if progress:
        progress(0, total)
    out = []
    prev = "en" if language == "en+ur" else None
    for b in range(0, len(clips), BATCH):
        batch = clips[b : b + BATCH]
        feats = np.stack([pad_or_trim(m.feature_extractor(audio[c["start"] : c["end"]])[..., :-1]) for c in batch])
        enc = m.encode(feats)
        detect = language in ("en+ur", "auto")
        probs = [{t[2:-2]: p for t, p in row} for row in m.model.detect_language(enc)] if detect else [{}] * len(batch)
        langs, sure = [], []
        for c, p in zip(batch, probs):
            l, s = choose_lang(language, p, prev, c["end"] - c["start"] < SHORT_S * SR)
            langs.append(l)
            sure.append(s)
            prev = l
        res = generate(m, enc, batch, langs)
        unsure = [k for k, s in enumerate(sure) if not s]
        if unsure:
            other = ["ur" if langs[k] == "en" else "en" for k in unsure]
            alt = generate(m, rows_of(m, enc, feats, unsure), [batch[k] for k in unsure], other)
            for k, l, a in zip(unsure, other, alt):
                if score(a) > score(res[k]):
                    langs[k], res[k] = l, a
        redo = [k for k, rs in enumerate(res) if language == "en+ur" and langs[k] != "ur" and any(DEVANAGARI.search(r[1]) for r in rs)]
        if redo:
            for k, a in zip(redo, generate(m, rows_of(m, enc, feats, redo), [batch[k] for k in redo], ["ur"] * len(redo))):
                langs[k], res[k] = "ur", a
        for lang, rs in zip(langs, res):
            for t, text, lp, ns, cr in rs:
                if text := clean(text, ns, lp, cr):
                    out.append((t, text, lang))
        done += sum(c["end"] - c["start"] for c in batch) / SR
        if progress:
            progress(done, total)
    return sorted(out)


model = Model()
jobs: queue.Queue = queue.Queue()
rec = None
det = Detector()
locked = False  # another sidecar owns detection
LOCK_FILE = Path.home() / ".omp" / "agent" / "anvil-web" / "meetings" / "sidecar.lock"


def lang() -> str | None:
    return None if settings["language"] == "auto" else settings["language"]


def emit_status() -> None:
    emit("status", detecting=bool(settings["detect"]) and not locked, locked=locked, recording=rec.id if rec else None, model=model.info())


# ---- read aloud (Kokoro-82M via kokoro-onnx) ---------------------------------------------------------------------

TTS_DIR = Path(os.environ.get("ANVIL_TTS_DIR") or Path.home() / ".omp" / "agent" / "anvil-web" / "tts")
TTS_URL = "https://github.com/thewh1teagle/kokoro-onnx/releases/download/model-files-v1.0/"
TTS_FILES = ("kokoro-v1.0.onnx", "voices-v1.0.bin")
TTS_SHA256 = {
    "kokoro-v1.0.onnx": "7d5df8ecf7d4b1878015a32686053fd0eebe2bc377234608764cc0ef3636a6c5",
    "voices-v1.0.bin": "bca610b8308e8d99f32e6fe4197e7ec01679264efed0cac9140fe9c29f1fbf7d",
}


def fetch_verified(url: str, dst: Path, sha256: str) -> None:
    """Download to dst.part with a 60 s socket timeout; keep it only when its sha256 matches."""
    import hashlib
    import urllib.request

    part = dst.with_suffix(dst.suffix + ".part")
    try:
        h = hashlib.sha256()
        with urllib.request.urlopen(url, timeout=60) as r, open(part, "wb") as f:
            while chunk := r.read(1 << 20):
                h.update(chunk)
                f.write(chunk)
        if h.hexdigest() != sha256:
            raise RuntimeError(f"{dst.name}: sha256 mismatch, download rejected")
        part.replace(dst)
    finally:
        part.unlink(missing_ok=True)


class Voice:
    """Kokoro on its own thread and lock, so reading a reply aloud never waits behind meeting transcription."""

    def __init__(self) -> None:
        self.k = None
        self.device = ""
        self.used = 0.0
        self.lock = threading.Lock()

    def get(self):
        with self.lock:
            self.used = time.time()
            if self.k is not None:
                return self.k
            TTS_DIR.mkdir(parents=True, exist_ok=True)
            for f in TTS_FILES:
                dst = TTS_DIR / f
                ok = dst.with_name(f + ".ok")
                if dst.exists() and not ok.exists():
                    # one-time check of files fetched before verification existed
                    import hashlib

                    if hashlib.sha256(dst.read_bytes()).hexdigest() == TTS_SHA256[f]:
                        ok.touch()
                    else:
                        dst.unlink()
                if not dst.exists():
                    fetch_verified(TTS_URL + f, dst, TTS_SHA256[f])
                    ok.touch()
            # onnxruntime-gpu needs CUDA 12 (cuBLAS) and the full cuDNN 9 (pip: nvidia-cudnn-cu12). A missing cuDNN
            # sub-library kills the process inside onnxruntime, which would take a running meeting recording with it,
            # so CUDA is only tried when every DLL it loads is on PATH.
            add_nvidia_dlls()
            import onnxruntime as ort
            from kokoro_onnx import Kokoro

            dirs = os.environ.get("PATH", "").split(os.pathsep)
            need = ("cublas64_12.dll", "cublasLt64_12.dll", "cudart64_12.dll", "cudnn64_9.dll", "cudnn_graph64_9.dll", "cudnn_ops64_9.dll", "cudnn_cnn64_9.dll")
            gpu = "CUDAExecutionProvider" in ort.get_available_providers() and all(any(os.path.exists(os.path.join(d, n)) for d in dirs if d) for n in need)
            providers = ["CUDAExecutionProvider", "CPUExecutionProvider"] if gpu else ["CPUExecutionProvider"]
            sess = ort.InferenceSession(str(TTS_DIR / TTS_FILES[0]), providers=providers)
            self.device = "cuda" if sess.get_providers()[0] == "CUDAExecutionProvider" else "cpu"
            self.k = Kokoro.from_session(sess, str(TTS_DIR / TTS_FILES[1]))
            return self.k

    def maybe_unload(self) -> None:
        if self.k is not None and time.time() - self.used > UNLOAD_S:
            with self.lock:
                self.k = None
                gc.collect()

    def speak(self, text: str, voice: str, speed: float, path: str) -> None:
        import numpy as np

        samples, sr = self.get().create(text, voice=voice, speed=speed, lang="en-us")
        with wave.open(path, "wb") as w:
            w.setnchannels(1)
            w.setsampwidth(2)
            w.setframerate(sr)
            w.writeframes((np.clip(samples, -1, 1) * 32767).astype(np.int16).tobytes())


voice = Voice()
speech: queue.Queue = queue.Queue()


def speaker() -> None:
    while True:
        m = speech.get()
        t0 = time.time()
        try:
            voice.speak(m["text"], m["voice"], float(m["speed"]), m["path"])
            emit("spoken", reqId=m["reqId"], ms=int((time.time() - t0) * 1000), device=voice.device)
        except Exception as e:
            emit("spoken", reqId=m["reqId"], error=str(e)[:300])


def worker() -> None:
    import numpy as np

    while True:
        kind, *a = jobs.get()
        try:
            if kind == "chunk":
                r, speaker, offset, samples = a
                st = r.stats[speaker]
                if len(samples) < SR // 2 or int(np.abs(samples.astype(np.int32)).max()) < 100:
                    st["silent"] += 1
                    continue  # silence: whisper hallucinates on it
                for s, text, lg in model.transcribe(samples.astype(np.float32) / 32768.0, lang()):
                    r.segment(offset + s, speaker, text, lg)
                    st["lines"] += 1
            elif kind == "file":
                req, path = a
                t0 = time.time()
                with wave.open(path, "rb") as w:
                    audio = np.frombuffer(w.readframes(w.getnframes()), np.int16).astype(np.float32) / 32768.0
                text = " ".join(t for _s, t, _l in model.transcribe(audio, lang()))
                emit("transcribed", reqId=req, text=text, ms=int((time.time() - t0) * 1000), device=model.device, model=model.name)
            elif kind == "warm":
                model.get()
            elif kind == "barrier":
                a[0].set()
        except Exception as e:
            if kind == "file":
                emit("transcribed", reqId=a[0], error=str(e)[:300])
            else:
                if kind == "chunk":
                    a[0].stats[a[1]]["failed"] += 1
                emit("error", error=f"transcription failed: {str(e)[:300]}")
            if kind == "barrier":
                a[0].set()


# ---- capture ----------------------------------------------------------------------------------------------------

SILENT_PEAK = 8  # int16 peak below this = an unrouted input; a real mic's noise floor is higher
SILENT_S = 20  # mic below SILENT_PEAK this long = recording silence
STALL_S = 2  # no mic callback this long = dead stream
RETRY_S = 2  # a channel without a device retries this often
PICK_S = 5  # the mic pick re-runs this often while recording
DEBOUNCE_S = 0.3  # one default-device change notifies once per role


def norm(s: str) -> str:
    return re.sub(r"[^a-z0-9]", "", s.lower().removesuffix(".exe"))


def belongs(pid: int, app: str | None) -> bool:
    """pid is the meeting app or a descendant of it (a browser's audio runs in a child process); app None = any process but ours."""
    import psutil

    if pid <= 0:  # the System Sounds session
        return False
    try:
        p = psutil.Process(pid)
        if app is None:
            return pid != os.getpid() and p.name().lower() not in IGNORE
        return any(norm(q.name()) == norm(app) for q in [p, *p.parents()])
    except psutil.Error:
        return False


def choose_mic(eps: list[dict], comm_id, console_id, ok, cur: str | None = None) -> tuple[dict | None, str]:
    """Which capture endpoint the mic records from: (endpoint | None, reason).

    The one the meeting app is using (ok(pid) says whether a session's process is the app's; the open one wins a tie),
    else the default communications device, else the default console one.
    """
    live = [e for e in eps if any(ok(p) for p in e["pids"])]
    if live:
        return min(live, key=lambda e: (e["name"] != cur, e["id"] not in (comm_id, console_id))), "meeting-session"
    for id, why in ((comm_id, "default-communications"), (console_id, "default-console")):
        for e in eps:
            if e["id"] == id:
                return e, why
    return None, "none"


def busy_elsewhere(eps: list[dict], mine: set, ok) -> bool:
    """Another capture endpoint than ours has an active session from a process ok() accepts."""
    return any(e["name"] not in mine and any(ok(p) for p in e["pids"]) for e in eps)


def silence_action(opened: str, pick: str | None, elsewhere: bool, warned: set) -> str | None:
    """The mic read below SILENT_PEAK for SILENT_S. Silence while a call uses another mic: move there, else warn once per device."""
    if not elsewhere:
        return None
    if pick and pick != opened:
        return "switch"
    return None if opened in warned else "warn"


def find_input(devs: list[dict], name: str) -> dict | None:
    """The PortAudio input whose name is the endpoint's friendly name (exact, then case-blind, then truncated)."""
    for same in (lambda n: n == name, lambda n: n.casefold() == name.casefold(), lambda n: name.startswith(n) or n.startswith(name)):
        for d in devs:
            if same(d["name"]):
                return d
    return None


class Audio:
    """Endpoint view over pycaw/comtypes. Build and use it on one thread: comtypes callbacks need that thread to be MTA."""

    def __init__(self, on_change=None) -> None:
        import comtypes
        from pycaw.utils import AudioUtilities

        comtypes.CoInitializeEx(comtypes.COINIT_MULTITHREADED)  # S_FALSE no-op when the comtypes import already did it here
        self.au = AudioUtilities
        self.enum = self.client = None
        if on_change:
            from pycaw.callbacks import MMNotificationClient

            class Client(MMNotificationClient):
                def OnDefaultDeviceChanged(self, flow, role, device_id):
                    on_change()

                def OnDeviceStateChanged(self, device_id, state):
                    on_change()

                def OnDeviceAdded(self, device_id):
                    on_change()

                def OnDeviceRemoved(self, device_id):
                    on_change()

            self.client = Client()
            self.enum = AudioUtilities.GetDeviceEnumerator()
            self.enum.RegisterEndpointNotificationCallback(self.client)

    def defaults(self) -> tuple:
        """Default endpoint ids: capture/console, capture/communications, render/console (None = no such device)."""
        enum = self.au.GetDeviceEnumerator()  # fresh each poll: a cached one can go stale when the audio service restarts
        out = []
        for flow, role in ((1, 0), (1, 2), (0, 0)):
            try:
                out.append(enum.GetDefaultAudioEndpoint(flow, role).GetId())
            except Exception:  # COMError E_NOTFOUND
                out.append(None)
        return tuple(out)

    def endpoints(self, flow: int = 1) -> list[dict]:
        """ACTIVE endpoints (1 = capture, 0 = render): {id, name, pids}; pids = processes with an Active audio session on it."""
        from pycaw.api.audiopolicy import IAudioSessionControl2

        out = []
        for d in self.au.GetAllDevices(flow, 1):
            pids = []
            try:
                en = d.AudioSessionManager.GetSessionEnumerator()
                for i in range(en.GetCount()):
                    c = en.GetSession(i).QueryInterface(IAudioSessionControl2)
                    if c.GetState() == 1:  # AudioSessionStateActive
                        pids.append(c.GetProcessId())
            except Exception:
                pass
            if d.FriendlyName:
                out.append({"id": d.id, "name": d.FriendlyName, "pids": pids})
        return out

    def close(self) -> None:
        try:
            if self.enum:
                self.enum.UnregisterEndpointNotificationCallback(self.client)
        except Exception:
            pass


def pick_mic(audio: Audio, app: str | None, cur: str | None = None) -> tuple[dict | None, str, list[dict]]:
    """Scan the capture endpoints and choose: (endpoint | None, reason, endpoints scanned)."""
    eps = audio.endpoints()
    console, comm, _ = audio.defaults()
    ep, why = choose_mic(eps, comm, console, lambda pid: belongs(pid, app), cur)
    return ep, why, eps


def wav_frames(p: Path) -> int:
    """Frames in a 16-bit mono chunk. A crash mid-write leaves a header that says 0 frames: trust the file size then."""
    try:
        with wave.open(str(p)) as w:
            n = w.getnframes()
    except (wave.Error, EOFError):
        n = 0
    return n or max(0, (p.stat().st_size - 44) // 2)


class Chan:
    """One input, resampled to 16 kHz mono int16 and cut into wall-clock-aligned CHUNK_S windows.

    Loopback delivers nothing while the output is silent, so positions come from arrival time, not sample counts.
    The stream comes and goes with the device; buf, base and idx carry on, so the timeline never breaks and a channel
    without a device just records silence.
    """

    def __init__(self, r, speaker: str, tag: str) -> None:
        import numpy as np

        self.r, self.speaker, self.tag = r, speaker, tag
        self.q: queue.Queue = queue.Queue()
        self.buf = np.zeros(0, np.int16)
        self.base = 0  # absolute 16 kHz index of buf[0]
        self.idx = 0
        self.stream = None
        self.name = self.want = None  # device open now; the endpoint the mic pick asked for
        self.nodev = False  # a "no device" warning is out for this outage
        self.heard = self.loud = time.monotonic()  # last callback (a live stream calls back every ~20 ms, silence included); last block above SILENT_PEAK
        self.checked = False  # the silence check ran for this open

    def resume(self) -> None:
        """Continue a folder that already has chunks: next index, and a base that is the audio already on disk, so the files concatenate into one timeline.

        The last chunk of a stopped or crashed recorder is partial, so frames are summed, not counted as full chunks.
        """
        done = {int(m[1]): p for p in self.r.dir.glob(f"{self.tag}-*.wav") if (m := re.fullmatch(rf"{self.tag}-(\d+)\.wav", p.name))}
        self.idx = max(done, default=-1) + 1
        self.base = sum(wav_frames(p) for p in done.values())

    def open(self, p, info: dict) -> None:
        rate, ch = int(info["defaultSampleRate"]), int(info["maxInputChannels"]) or 1
        cont = self.r.pa.paContinue

        def cb(data, _frames, _ti, _status):
            self.heard = now = time.monotonic()
            self.q.put((now, data, rate, ch))  # rate/ch travel with the block: the next stream may differ
            return (None, cont)

        self.stream = p.open(format=self.r.pa.paInt16, channels=ch, rate=rate, input=True, input_device_index=int(info["index"]), frames_per_buffer=1024, stream_callback=cb)
        self.name = info["name"]
        self.heard = self.loud = time.monotonic()
        self.nodev = self.checked = False

    def close(self) -> None:
        s, self.stream, self.name = self.stream, None, None
        if s:
            try:
                s.stop_stream()
                s.close()
            except Exception:
                pass

    def drain(self) -> None:
        import numpy as np
        from scipy.signal import resample_poly

        # One concatenate per drain, not per block: per-block copies of the growing buffer are quadratic, and once a
        # stall let the backlog build up, drain never caught up again (a 2.5 h meeting produced no chunks at all).
        parts = [self.buf]
        end = self.base + len(self.buf)
        for _ in range(self.q.qsize()):  # bounded: blocks arriving meanwhile wait for the next tick, so cuts keep happening
            try:
                t, raw, rate, ch = self.q.get_nowait()
            except queue.Empty:
                break
            pcm = np.frombuffer(raw, np.int16)
            if np.abs(pcm.astype(np.int32)).max(initial=0) >= SILENT_PEAK:
                self.loud = max(self.loud, t)
            g = math.gcd(SR, rate)
            y = resample_poly(pcm.reshape(-1, ch).astype(np.float32).mean(axis=1), SR // g, rate // g)
            start = int((t - self.r.t0) * SR) - len(y)
            gap = start - end
            if gap > SR // 4:
                parts.append(np.zeros(gap, np.int16))
                end += gap
            parts.append(np.clip(y, -32768, 32767).astype(np.int16))
            end += len(y)
        if len(parts) > 1:
            self.buf = np.concatenate(parts)

    def cut(self, upto: int) -> None:
        import numpy as np

        have = self.base + len(self.buf)
        if have < upto:
            self.buf = np.concatenate([self.buf, np.zeros(upto - have, np.int16)])
        n = upto - self.base
        chunk, self.buf = self.buf[:n], self.buf[n:]
        offset, self.base = self.base / SR, upto
        path = self.r.dir / f"{self.tag}-{self.idx:04d}.wav"
        self.idx += 1
        with open(path, "wb") as f:
            with wave.open(f, "wb") as w:
                w.setnchannels(1)
                w.setsampwidth(2)
                w.setframerate(SR)
                w.writeframes(chunk.tobytes())
            f.flush()
            os.fsync(f.fileno())  # after a power cut NTFS can keep the size but not the data: a zero-filled chunk
        self.r.stats[self.speaker]["chunks"] += 1
        jobs.put(("chunk", self.r, self.speaker, offset, chunk))

    def tick(self, final: bool) -> None:
        self.drain()
        # By wall clock, device or not: a dead or missing stream leaves silence in the timeline, never a hole.
        now = int((time.monotonic() - self.r.t0) * SR)
        while now - SR >= self.base + CHUNK_S * SR:
            self.cut(self.base + CHUNK_S * SR)
        if final and now > self.base:
            self.cut(now)


class Recorder:
    """Two threads: _run cuts chunks by the clock and never touches a device; _devices owns PortAudio + COM and may block."""

    def __init__(self, id: str, dir: str, app: str | None, offset: float | None = None) -> None:
        import pyaudiowpatch as pa

        self.pa, self.id, self.dir, self.app = pa, id, Path(dir), app
        self.dir.mkdir(parents=True, exist_ok=True)
        self.p = None
        self.t0 = time.monotonic()
        # Per channel, reported with "stopped" so an empty transcript says whether capture was silent or decoding failed.
        self.stats = {s: {"chunks": 0, "silent": 0, "failed": 0, "lines": 0} for s in ("You", "Others")}
        self.chans = [Chan(self, "You", "mic"), Chan(self, "Others", "sys")]
        if offset is not None:  # resume: segment times stay relative to the meeting start; the first ticks fill the gap with silent chunks
            self.t0 -= offset
            for c in self.chans:
                c.resume()
        self.eps: list[dict] | None = None  # last capture-endpoint scan
        self.warned: set = set()  # mics already reported as recording silence
        self.stopping, self.wake, self.go = threading.Event(), threading.Event(), threading.Event()  # wake: COM notification; go: start() was called
        self.thread = threading.Thread(target=self._run, daemon=True)
        self.devices = threading.Thread(target=self._devices, daemon=True)
        self.thread.start()
        self.devices.start()

    def start(self) -> None:
        self.go.set()

    def segment(self, t: float, speaker: str, text: str, lang: str) -> None:
        emit("segment", id=self.id, t=round(t, 2), speaker=speaker, text=text, lang=lang)

    def _run(self) -> None:
        self.go.wait()
        try:
            while not self.stopping.wait(0.2):
                for c in self.chans:
                    c.tick(False)
        except Exception as e:
            emit("error", error=f"recorder failed: {str(e)[:200]}")
        self.devices.join(5)  # streams closed first, so the final drain sees every block
        try:
            for c in self.chans:
                c.tick(True)
        except Exception as e:
            emit("error", error=f"recorder failed: {str(e)[:200]}")

    # -- devices

    def _devices(self) -> None:
        self.go.wait()
        audio, ids, why, reopen, scan_at, retry_at, err = None, None, "start", True, 0.0, 0.0, None
        try:
            audio = Audio(self.wake.set)  # COM first: it makes this thread MTA before PortAudio touches it
        except Exception as e:
            emit("error", error=f"device monitor unavailable ({str(e)[:150]}): the mic follows the Windows default only")
        while not self.stopping.is_set():
            try:
                now = time.monotonic()
                if not reopen and audio and audio.defaults() != ids:  # the 500 ms poll is the backstop for missed notifications
                    time.sleep(DEBOUNCE_S)  # all roles settle before the pick
                    why, reopen = "default-changed", True
                if not reopen and (dead := self._dead(now)):
                    why, reopen = dead, True
                if reopen:
                    ids = audio.defaults() if audio else None
                    self._open(self._pick(audio), why, reinit=True)
                    reopen, scan_at, retry_at = False, now + PICK_S, now + RETRY_S
                elif now >= retry_at and any(c.stream is None for c in self.chans):
                    retry_at = now + RETRY_S
                    self._open(self._pick(audio), why, reinit=all(c.stream is None for c in self.chans))
                elif now >= scan_at:
                    scan_at = now + PICK_S
                    self._repick(audio)
                self._check_silence(audio)
                err = None
            except Exception as e:
                if str(e) != err:  # a persistent failure reports once
                    err = str(e)
                    emit("error", error=f"device recovery: {err[:200]}")
            if self.wake.wait(0.5):
                self.wake.clear()
                scan_at = 0.0
        for c in self.chans:
            c.close()
        if self.p:
            try:
                self.p.terminate()
            except Exception:
                pass
        if audio:
            audio.close()

    def _dead(self, now: float) -> str | None:
        for c in self.chans:
            if c.stream is None:
                continue
            try:
                alive = c.stream.is_active()
            except Exception:
                alive = False
            # Loopback delivers nothing while nothing plays, so only the mic is judged by callbacks.
            if not alive or (c.tag == "mic" and now - c.heard > STALL_S):
                return "stream-dead"
        return None

    def _pick(self, audio: Audio | None) -> str | None:
        """Endpoint name the mic should record from; None = no opinion (PortAudio's default input)."""
        self.eps = None
        if audio is None:
            return None
        try:
            ep, _, self.eps = pick_mic(audio, self.app, self.chans[0].want)
        except Exception as e:
            print(f"mic pick failed: {e}", file=sys.stderr)
            return None
        return ep["name"] if ep else None

    def _repick(self, audio: Audio | None) -> None:
        mic = self.chans[0]
        want = self._pick(audio)
        if want and mic.stream and want != mic.want:
            mic.close()
            self._open(want, "default-changed")

    def _check_silence(self, audio: Audio | None) -> None:
        mic = self.chans[0]
        if audio is None or mic.stream is None or mic.checked or time.monotonic() - mic.loud < SILENT_S:
            return
        mic.checked = True
        want = self._pick(audio)
        mine = mic.want or mic.name
        act = silence_action(mine, want, busy_elsewhere(self.eps or [], {mine, mic.name}, lambda pid: belongs(pid, None)), self.warned)
        if act == "switch":
            mic.close()
            self._open(want, "mic-silent")
        elif act == "warn":
            self.warned.add(mine)
            emit("warning", id=self.id, message=f"Your microphone {mine} is recording silence; check which mic the meeting app uses")

    def _inputs(self) -> list[dict]:
        p = self.p
        wasapi = p.get_host_api_info_by_type(self.pa.paWASAPI)["index"]
        infos = (p.get_device_info_by_index(i) for i in range(p.get_device_count()))
        return [d for d in infos if d["hostApi"] == wasapi and d["maxInputChannels"] > 0 and not d["isLoopbackDevice"]]

    def _reinit(self) -> None:
        """PortAudio only sees devices that existed at PyAudio(); terminate() closes every stream."""
        for c in self.chans:
            c.close()
        if self.p:
            try:
                self.p.terminate()
            except Exception:
                pass
            self.p = None
        self.p = self.pa.PyAudio()

    def _open(self, want: str | None, why: str, reinit: bool = False) -> None:
        """Open every channel that has no stream: mic on `want` (else the default input), loopback on the default render."""
        fresh = reinit or self.p is None
        try:
            if fresh:
                self._reinit()
            if want and not fresh and find_input(self._inputs(), want) is None:
                self._reinit()
        except Exception as e:
            for c in self.chans:
                self._nodev(c, e)
            return
        for c in self.chans:
            if c.stream:
                continue
            try:
                info = self.p.get_default_wasapi_loopback() if c.tag == "sys" else (find_input(self._inputs(), want) if want else None) or self.p.get_default_wasapi_device(d_in=True)
                c.open(self.p, info)
            except Exception as e:
                c.close()
                self._nodev(c, e)
                continue
            if c.tag == "mic":
                c.want = want
            emit("device", speaker=c.speaker, name=c.name, reason=why)

    def _nodev(self, c: Chan, e: Exception) -> None:
        if not c.nodev:  # once per outage; the channel keeps recording silence and _devices retries
            c.nodev = True
            emit("warning", id=self.id, message=f"No {'microphone' if c.tag == 'mic' else 'speaker loopback'} device available ({str(e)[:120]}); recording silence until one appears")

    def stop(self) -> float:
        """The chunk wavs stay: the server compresses them into one file per channel once the meeting is saved."""
        self.stopping.set()
        self.wake.set()
        self.go.set()
        self.thread.join()
        done = threading.Event()
        jobs.put(("barrier", done))
        done.wait()
        return time.monotonic() - self.t0


def do_start(m: dict) -> None:
    global rec
    if rec:
        return emit("error", error="already recording")
    try:
        offset = m.get("offset")  # resuming a meeting: seconds since its start, in the existing folder
        r = rec = Recorder(m["id"], m["dir"], m.get("app"), None if offset is None else float(offset))
    except Exception as e:
        return emit("error", error=f"cannot start recording: {e}", id=m.get("id"))
    det.begin(m.get("app"))
    emit("started", id=r.id, at=int(time.time() * 1000), app=r.app)
    emit_status()
    r.start()  # device events come after "started"
    threading.Thread(target=model_warm, daemon=True).start()


def model_warm() -> None:
    try:
        model.get()
    except Exception as e:
        emit("error", error=f"speech model failed: {str(e)[:300]}")


def do_stop(reason: str) -> None:
    global rec
    r = rec
    if not r:
        return
    dur = r.stop()
    rec = None
    try:
        det.end({u["key"] for u in mic_users()})
    except Exception:
        det.end(set())
    model.maybe_unload(not jobs.empty(), now=True)  # the final pass loads its own copy: never hold two on the GPU
    emit("stopped", id=r.id, duration=round(dur, 1), reason=reason, device=model.device, model=model.name, stats=r.stats)
    emit_status()


# ---- main -------------------------------------------------------------------------------------------------------


def poll() -> None:
    while True:
        time.sleep(2)
        try:
            model.maybe_unload(rec is not None or not jobs.empty())
            voice.maybe_unload()
            watching = rec is not None and rec.app is not None
            if not watching and (locked or not settings["detect"]):
                continue
            users = mic_users()
            active = {u["key"] for u in users}
            titles = window_titles() if rec is None and active & BROWSERS else []
            for ev in det.step(time.time(), active, titles, bool(settings["autoRecord"])):
                if ev["event"] == "release":
                    threading.Thread(target=do_stop, args=("released",), daemon=True).start()
                else:
                    emit(**ev)
        except Exception as e:
            emit("error", error=f"detection: {str(e)[:200]}")


def probe() -> None:
    users = mic_users()
    recent = sorted(mic_records(), key=lambda r: r["start"], reverse=True)[:5]
    titles = window_titles()
    meet = [w for w in titles if is_meet(w["title"])]
    browsers = [w for w in titles if w["exe"] in BROWSERS]
    print(json.dumps({"micActive": users, "micRecentlyUsed": [{"key": r["key"], "start": r["start"], "stop": r["stop"]} for r in recent], "meetWindows": meet, "browserWindows": browsers[:8], "picks": probe_picks()}, indent=2, ensure_ascii=False), file=_out)


def probe_picks() -> dict:
    """What a manual start would record from right now: the mic by the pick rules, the loopback on the default render device."""
    try:
        audio = Audio()
        ep, why, eps = pick_mic(audio, None)
        rend = audio.defaults()[2]
        speaker = next((e["name"] for e in audio.endpoints(0) if e["id"] == rend), None)
        return {"mic": {"name": ep and ep["name"], "reason": why}, "loopback": {"name": speaker, "reason": "default-render"}, "captureEndpoints": eps}
    except Exception as e:
        return {"error": str(e)[:200]}


def preload() -> None:
    """Load every C extension the threads use here, on the main thread, before any thread starts.

    Two threads loading DLLs at once deadlock on Windows: capture importing scipy for its first resample while the model
    warm-up imported yaml through huggingface_hub hung both forever, and the meeting recorded nothing.
    """
    import importlib

    add_nvidia_dlls()
    for name in ("numpy", "scipy.signal", "psutil", "pyaudiowpatch", "comtypes", "pycaw.callbacks", "pycaw.utils", "ctranslate2", "faster_whisper", "faster_whisper.vad", "huggingface_hub", "onnxruntime", "kokoro_onnx"):  # comtypes here = main thread COM-init'd MTA (sys.coinit_flags)
        try:
            importlib.import_module(name)
        except ImportError:
            pass
    try:
        import numpy as np
        from huggingface_hub import HfApi, constants, snapshot_download  # noqa: F401  lazy attributes: these pull in yaml, requests, tqdm
        from scipy.signal import resample_poly

        resample_poly(np.zeros(480, np.float32), 1, 3)  # first call loads the FFT/BLAS backends
    except ImportError:
        pass


def main() -> None:
    global locked, LOCK_FILE
    if "--probe" in sys.argv:
        return probe()
    import msvcrt

    LOCK_FILE.parent.mkdir(parents=True, exist_ok=True)
    lf = open(LOCK_FILE, "a+")  # held for the process lifetime
    try:
        msvcrt.locking(lf.fileno(), msvcrt.LK_NBLCK, 1)
    except OSError:
        locked = True  # another Anvil server's sidecar owns detection; manual recording still works
    preload()
    threading.Thread(target=worker, daemon=True).start()
    threading.Thread(target=speaker, daemon=True).start()
    threading.Thread(target=poll, daemon=True).start()
    emit_status()
    for line in sys.stdin:
        try:
            m = json.loads(line)
            cmd = m.get("cmd")
            if cmd == "settings":
                settings.update({k: v for k, v in m["settings"].items() if k in DEFAULTS})
                if model.m is not None and settings["model"] not in ("auto", model.name):
                    model.m = None  # picked another model: reload on next use
                    model._set("none")
                emit_status()
            elif cmd == "start":
                threading.Thread(target=do_start, args=(m,), daemon=True).start()
            elif cmd == "stop":
                threading.Thread(target=do_stop, args=("user",), daemon=True).start()
            elif cmd == "transcribe":
                jobs.put(("file", m["reqId"], m["path"]))
            elif cmd == "warm":
                jobs.put(("warm",))
            elif cmd == "speak":
                speech.put(m)
            elif cmd == "quit":
                break
        except Exception as e:
            emit("error", error=f"bad command: {str(e)[:200]}")
    # parent gone: chunk WAVs written so far stay on disk
    os._exit(0)


if __name__ == "__main__":
    main()
