"""Detection decision logic with injected inputs. Run: python -m unittest meetings.test_sidecar -v"""
import hashlib
import queue
import tempfile
import time
import types
import unittest
import wave
from pathlib import Path

import numpy as np

from meetings.sidecar import BROWSERS, CHUNK_S, SILENT_PEAK, SR, Chan, Detector, app_key, busy_elsewhere, choose_lang, choose_mic, clean, deloop, fetch_verified, find_input, is_meet, jobs, meet_name, norm, norm_text, pick_en_ur, score, silence_action, wav_frames

MEET = [{"exe": "chrome.exe", "title": "Meet - abc-defg-hij - Google Chrome"}]
OTHER = [{"exe": "chrome.exe", "title": "Anvil - Google Chrome"}]


class T(unittest.TestCase):
    def test_titles(self):
        self.assertTrue(is_meet("Meet - abc-defg-hij - Google Chrome"))
        self.assertTrue(is_meet("Meet \u2013 Weekly sync - Microsoft\u200b Edge Beta"))
        self.assertTrue(is_meet("Google Meet"))
        self.assertFalse(is_meet("Meeting notes - Docs"))
        self.assertEqual(meet_name("Meet - abc-defg-hij - Google Chrome"), "Meet abc-defg-hij")
        self.assertEqual(meet_name("Meet - Weekly sync and 3 more pages - Personal - Microsoft\u200b Edge"), "Weekly sync and 3 more pages - Personal")
        self.assertEqual(app_key(r"C:\Program Files\Google\Chrome\Application\chrome.exe", False), "chrome.exe")
        self.assertEqual(app_key("MSTeams_8wekyb3d8bbwe", True), "msteams")
        self.assertIn("msedge.exe", BROWSERS)

    def test_meet_autostarts_once(self):
        d = Detector()
        ev = d.step(0, {"chrome.exe"}, MEET, True)
        self.assertEqual([(e["kind"], e["app"], e["title"]) for e in ev], [("meet", "chrome.exe", "Meet abc-defg-hij")])
        self.assertEqual(d.step(2, {"chrome.exe"}, MEET, True), [])

    def test_meet_with_autorecord_off_is_maybe(self):
        self.assertEqual(Detector().step(0, {"chrome.exe"}, MEET, False)[0]["kind"], "maybe")

    def test_browser_without_meet_needs_debounce(self):
        d = Detector()
        self.assertEqual(d.step(0, {"chrome.exe"}, OTHER, True), [])  # Anvil dictation clip: stays quiet
        self.assertEqual(d.step(6, {"chrome.exe"}, OTHER, True), [])
        self.assertEqual(d.step(11, {"chrome.exe"}, OTHER, True)[0]["kind"], "maybe")
        self.assertEqual(d.step(13, {"chrome.exe"}, OTHER, True), [])

    def test_short_mic_use_never_announces(self):
        d = Detector()
        d.step(0, {"chrome.exe"}, OTHER, True)
        d.step(4, set(), OTHER, True)  # released: first-seen forgotten
        self.assertEqual(d.step(20, {"chrome.exe"}, OTHER, True), [])

    def test_maybe_upgrades_to_meet(self):
        d = Detector()
        d.step(0, {"chrome.exe"}, OTHER, True)
        self.assertEqual(d.step(11, {"chrome.exe"}, OTHER, True)[0]["kind"], "maybe")
        self.assertEqual(d.step(13, {"chrome.exe"}, MEET, True)[0]["kind"], "meet")

    def test_meeting_app_and_ignored(self):
        d = Detector()
        d.step(0, {"zoom.exe", "python.exe", "game.exe"}, [], True)
        ev = d.step(11, {"zoom.exe", "python.exe", "game.exe"}, [], True)
        self.assertEqual([(e["kind"], e["app"]) for e in ev], [("maybe", "zoom.exe")])

    def test_window_must_belong_to_active_browser(self):
        self.assertEqual(Detector().step(0, {"msedge.exe"}, MEET, True), [])  # Meet is open in chrome, mic is held by edge

    def test_release_after_grace(self):
        d = Detector()
        d.begin("chrome.exe")
        self.assertEqual(d.step(0, {"chrome.exe"}, [], True), [])
        self.assertEqual(d.step(2, set(), [], True), [])  # mic gone, grace starts
        self.assertEqual(d.step(10, {"chrome.exe"}, [], True), [])  # unmuted: timer resets
        self.assertEqual(d.step(12, set(), [], True), [])
        self.assertEqual(d.step(26, set(), [], True), [])
        self.assertEqual(d.step(27.5, set(), [], True), [{"event": "release", "app": "chrome.exe"}])

    def test_manual_recording_never_auto_stops(self):
        d = Detector()
        d.begin(None)
        self.assertEqual(d.step(0, set(), [], True) + d.step(999, set(), [], True), [])

    def test_no_restart_while_mic_still_held_after_stop(self):
        d = Detector()
        d.begin("chrome.exe")
        d.end({"chrome.exe"})
        self.assertEqual(d.step(5, {"chrome.exe"}, MEET, True), [])
        d.step(7, set(), MEET, True)  # mic released: re-armed
        self.assertEqual(d.step(9, {"chrome.exe"}, MEET, True)[0]["kind"], "meet")

    def test_en_ur(self):
        # Real detector output for Urdu TTS: Hindi wins on its own, so Hindi must count toward Urdu.
        self.assertEqual(pick_en_ur({"hi": 0.95, "ur": 0.03, "en": 0.01}), "ur")
        self.assertEqual(pick_en_ur({"en": 0.7, "hi": 0.2, "ur": 0.05}), "en")
        self.assertEqual(pick_en_ur({"fr": 0.9}, "ur"), "ur")  # neither language is likely: keep the previous one
        # Close call (short "okay"): keep the previous utterance's language.
        self.assertEqual(pick_en_ur({"en": 0.45, "hi": 0.3}, "ur"), "ur")
        self.assertEqual(pick_en_ur({"en": 0.45, "hi": 0.3}, "en"), "en")

    def test_keeps_real_speech(self):
        self.assertEqual(clean(" Let's start the meeting. ", 0.01, -0.3, 1.2), "Let's start the meeting.")
        self.assertEqual(clean("ٹھیک ہے، شروع کرتے ہیں۔", 0.02, -0.4, 1.1), "ٹھیک ہے، شروع کرتے ہیں۔")
        self.assertEqual(clean("ok", 0.7, -0.4, 1.0), "ok")  # high no_speech alone is not enough: the decode was confident

    def test_drops_weak_and_noise(self):
        self.assertEqual(clean("hmm hmm", 0.8, -1.5, 1.0), "")
        self.assertEqual(clean("buy buy buy buy buy buy", 0.0, -0.2, 3.1), "")
        self.assertEqual(clean("...", 0.0, -0.2, 1.0), "")

    def test_choose_lang(self):
        self.assertEqual(choose_lang("fr", {}, "en", False), ("fr", True))  # fixed code: no detection needed
        self.assertEqual(choose_lang("en+ur", {"en": 0.95, "ur": 0.02}, "ur", False), ("en", True))
        self.assertEqual(choose_lang("en+ur", {"ur": 0.5, "hi": 0.45, "en": 0.02}, "en", False), ("ur", True))  # Hindi counts as Urdu
        self.assertEqual(choose_lang("en+ur", {"en": 0.5, "ur": 0.3, "hi": 0.1}, "ur", False), ("ur", False))  # close call: previous language, decode both
        self.assertEqual(choose_lang("en+ur", {"en": 0.99}, "ur", True), ("ur", True))  # short clip inherits
        self.assertEqual(choose_lang("auto", {"de": 0.7, "en": 0.2}, "en", False), ("de", True))
        self.assertEqual(choose_lang("auto", {"de": 0.7}, None, True), ("de", True))  # nothing to inherit yet

    def test_score(self):
        self.assertEqual(score([]), -99.0)
        self.assertEqual(score([(0, "x", -0.5, 0.9, 1.0)]), -99.0)  # no-speech rows do not count
        self.assertAlmostEqual(score([(0, "x", -0.2, 0.1, 1.0), (1, "y", -0.4, 0.1, 1.0), (2, "z", -9, 0.95, 1.0)]), -0.3)

    def test_drops_caption_hallucinations(self):
        for s in ("موسیقی", "موسیقا", "संगीत", "[Music]", "(music)", "♪ Music ♪", "Music.", "Thanks for watching!", "thank you for watching", "Subscribe", "Please like and subscribe.", "Music music"):
            self.assertEqual(clean(s, 0.0, -0.3, 1.0), "", s)

    def test_keeps_real_line_with_the_word(self):
        for s in ("I love music festivals.", "Please subscribe to the newsletter before Friday.", "Thanks for watching the demo, everyone.", "موسیقی کا شوق ہے"):
            self.assertEqual(clean(s, 0.0, -0.3, 1.0), s)

    def test_deloop(self):
        self.assertEqual(deloop("Hello there. Hello there. Hello there. Hello there."), "Hello there.")
        self.assertEqual(deloop("We ship. It works! It works! It works! Done."), "We ship. It works! Done.")
        self.assertEqual(deloop("No. No."), "No. No.")  # two copies are emphasis
        self.assertEqual(deloop("One. Two. One."), "One. Two. One.")  # not consecutive
        self.assertEqual(clean("It works. It works. It works.", 0.0, -0.3, 3.1), "It works.")  # the loop explains the ratio

    def test_norm_text(self):
        self.assertEqual(norm_text("  Hello,   WORLD!! "), "hello world")
        self.assertEqual(norm_text("café"), "cafe")

    def test_fetch_verified_rejects_bad_hash(self):
        with tempfile.TemporaryDirectory() as d:
            src, dst = Path(d, "src.bin"), Path(d, "dst.bin")
            src.write_bytes(b"model bytes")
            fetch_verified(src.as_uri(), dst, hashlib.sha256(b"model bytes").hexdigest())
            self.assertEqual(dst.read_bytes(), b"model bytes")
            dst.unlink()
            with self.assertRaises(RuntimeError):
                fetch_verified(src.as_uri(), dst, "0" * 64)
            self.assertEqual([p.name for p in Path(d).iterdir()], ["src.bin"])  # no dst, no .part

    def test_chan_drain_orders_blocks_and_pads_gap(self):
        c = object.__new__(Chan)
        c.r, c.base, c.buf, c.q, c.loud = types.SimpleNamespace(t0=0.0), 0, np.zeros(0, np.int16), queue.Queue(), 0.0
        a, b = np.full(1600, 100, np.int16), np.full(1600, 200, np.int16)
        c.q.put((0.1, a.tobytes(), SR, 1))  # covers [0, 0.1 s)
        c.q.put((1.1, b.tobytes(), SR, 1))  # covers [1.0, 1.1 s): gap of 14400 samples before it
        c.drain()
        self.assertEqual(len(c.buf), 17600)
        self.assertTrue((c.buf[:1600] == 100).all() and (c.buf[1600:16000] == 0).all() and (c.buf[16000:] == 200).all())

    def test_silence_threshold_is_peak_below_8(self):
        c = object.__new__(Chan)
        c.r, c.base, c.buf, c.q, c.loud = types.SimpleNamespace(t0=0.0), 0, np.zeros(0, np.int16), queue.Queue(), 0.0
        quiet = np.zeros(1600, np.int16)
        quiet[5] = SILENT_PEAK - 1
        c.q.put((5.0, quiet.tobytes(), SR, 1))
        c.drain()
        self.assertEqual(c.loud, 0.0)  # peak 7: still the unrouted-input floor
        quiet[5] = -SILENT_PEAK
        c.q.put((6.0, quiet.tobytes(), SR, 1))
        c.drain()
        self.assertEqual(c.loud, 6.0)

    def test_silence_action_warns_once_per_device_and_only_when_a_call_uses_another_mic(self):
        warned: set = set()
        self.assertIsNone(silence_action("Apollo", None, False, warned))  # nobody else holds a mic: just a quiet room
        self.assertEqual(silence_action("Apollo", "Realtek", True, warned), "switch")
        self.assertEqual(silence_action("Apollo", None, True, warned), "warn")
        warned.add("Apollo")
        self.assertIsNone(silence_action("Apollo", "Apollo", True, warned))  # once per device
        self.assertEqual(silence_action("Realtek", "Realtek", True, warned), "warn")  # another device warns on its own

    def test_busy_elsewhere_ignores_the_open_mic(self):
        eps = [{"id": "a", "name": "Apollo", "pids": [10]}, {"id": "b", "name": "Realtek", "pids": []}]
        self.assertFalse(busy_elsewhere(eps, {"Apollo"}, lambda p: True))
        self.assertTrue(busy_elsewhere(eps, {"Realtek"}, lambda p: True))
        self.assertFalse(busy_elsewhere(eps, {"Realtek"}, lambda p: False))

    def test_choose_mic_precedence(self):
        eps = [{"id": "apollo", "name": "Apollo", "pids": []}, {"id": "buds", "name": "Buds", "pids": [7]}, {"id": "usb", "name": "USB", "pids": [7]}]
        ok = lambda pid: pid == 7  # noqa: E731  the meeting app's process
        self.assertEqual(choose_mic(eps, "apollo", "apollo", ok), (eps[1], "meeting-session"))  # session beats both defaults
        self.assertEqual(choose_mic(eps, "apollo", "apollo", ok, cur="USB")[0], eps[2])  # the open device wins a tie
        self.assertEqual(choose_mic(eps, "usb", "apollo", ok)[0], eps[2])  # a default wins a tie otherwise
        eps[1]["pids"] = eps[2]["pids"] = []
        self.assertEqual(choose_mic(eps, "buds", "apollo", ok), (eps[1], "default-communications"))
        self.assertEqual(choose_mic(eps, "gone", "apollo", ok), (eps[0], "default-console"))
        self.assertEqual(choose_mic(eps, None, None, ok), (None, "none"))

    def test_find_input_maps_endpoint_name(self):
        devs = [{"name": "Microphone (Apollo)"}, {"name": "Headset (Buds Hands-Free AG A"}]
        self.assertIs(find_input(devs, "Microphone (Apollo)"), devs[0])
        self.assertIs(find_input(devs, "microphone (apollo)"), devs[0])
        self.assertIs(find_input(devs, "Headset (Buds Hands-Free AG Audio)"), devs[1])  # PortAudio truncated
        self.assertIsNone(find_input(devs, "Nope"))

    def test_app_names_normalise(self):
        self.assertEqual(norm("msedge.exe"), norm("MSEdge.EXE"))
        self.assertEqual(norm("ms-teams.exe"), norm("msteams"))

    def test_resume_continues_each_channels_timeline(self):
        def wav(path: Path, frames: int, header_frames: int | None = None) -> None:
            with wave.open(str(path), "wb") as w:
                w.setnchannels(1)
                w.setsampwidth(2)
                w.setframerate(SR)
                w.writeframes(bytes(2 * (frames if header_frames is None else header_frames)))
            if header_frames is not None:  # crash mid-write: the header says header_frames, the file holds more
                with open(path, "ab") as f:
                    f.write(bytes(2 * (frames - header_frames)))

        with tempfile.TemporaryDirectory() as d:
            wav(Path(d, "mic-0000.wav"), CHUNK_S * SR)
            wav(Path(d, "mic-0001.wav"), int(17.8 * SR))  # the first run stopped at 37.8 s: a partial last chunk
            wav(Path(d, "sys-0000.wav"), CHUNK_S * SR)
            wav(Path(d, "sys-0001.wav"), SR // 2, header_frames=0)  # header never updated: size decides
            Path(d, "mic.opus").write_bytes(b"")  # not a chunk
            offset = 70.0
            r = types.SimpleNamespace(t0=time.monotonic() - offset, dir=Path(d), stats={"You": {"chunks": 0}, "Others": {"chunks": 0}})
            mic, sys_ = Chan(r, "You", "mic"), Chan(r, "Others", "sys")
            mic.resume()
            sys_.resume()
            self.assertEqual((mic.idx, mic.base), (2, CHUNK_S * SR + int(17.8 * SR)))  # the frame sum, not idx * 20 s
            self.assertEqual((sys_.idx, sys_.base), (2, CHUNK_S * SR + SR // 2))
            mic.tick(False)
            sys_.tick(False)
            self.assertEqual(sorted(p.name for p in Path(d).glob("mic-*.wav")), ["mic-0000.wav", "mic-0001.wav", "mic-0002.wav"])  # silent catch-up from 37.8 s
            self.assertEqual(sorted(p.name for p in Path(d).glob("sys-*.wav")), [f"sys-000{i}.wav" for i in range(4)])
            self.assertEqual(mic.idx, 3)
            self.assertEqual(mic.base, int(17.8 * SR) + 2 * CHUNK_S * SR)  # = the audio now on disk for the final pass to concatenate
            self.assertEqual(sum(wav_frames(p) for p in Path(d).glob("mic-*.wav")), mic.base)
            self.assertEqual(sum(wav_frames(p) for p in Path(d).glob("sys-*.wav")), sys_.base)
            while not jobs.empty():
                jobs.get_nowait()

    def test_chunks_keep_flowing_while_a_channel_has_no_device(self):
        with tempfile.TemporaryDirectory() as d:
            r = types.SimpleNamespace(t0=time.monotonic() - 45, dir=Path(d), stats={"You": {"chunks": 0}})
            c = Chan(r, "You", "mic")  # never opened: no stream, no callbacks
            c.heard = 0.0
            c.tick(False)
            self.assertEqual(sorted(p.name for p in Path(d).iterdir()), ["mic-0000.wav", "mic-0001.wav"])
            while not jobs.empty():
                jobs.get_nowait()


if __name__ == "__main__":
    unittest.main()
