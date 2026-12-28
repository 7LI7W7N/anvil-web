"""Final-pass filters and chunk loading; no model, no GPU. Run: python -m unittest meetings.test_final_pass -v"""
import tempfile
import unittest
import wave
from pathlib import Path

import numpy as np

from meetings.final_pass import drop_echo, load_audio


def put_wav(d: Path, name: str, value: int) -> None:
    with wave.open(str(d / name), "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(16000)
        w.writeframes(np.full(4, value, np.int16).tobytes())


class T(unittest.TestCase):
    def test_echo_dedupe(self):
        others = [{"t": 10.0, "speaker": "Others", "text": "So the deadline is Friday afternoon."}]
        you = lambda t, text: {"t": t, "speaker": "You", "text": text}  # noqa: E731
        self.assertEqual(drop_echo([you(10.9, "so the deadline is friday afternoon")], others), [])  # near-duplicate, inside 1.5 s
        self.assertEqual(drop_echo([you(8.6, "So the deadline is Friday afternoon!")], others), [])  # mic can lead the loopback
        diff = you(10.5, "Sounds good, I will send the notes.")
        self.assertEqual(drop_echo([diff], others), [diff])
        far = you(14.0, "So the deadline is Friday afternoon.")
        self.assertEqual(drop_echo([far], others), [far])
        self.assertEqual(drop_echo([diff], []), [diff])

    def test_chunks_load_in_index_order(self):
        with tempfile.TemporaryDirectory() as d:
            d = Path(d)
            # lexical order would be 10000, 1, 2, 9999: the numeric index decides
            for i, name in enumerate(("mic-10000.wav", "mic-1.wav", "mic-9999.wav", "mic-2.wav")):
                put_wav(d, name, (i + 1) * 1000)
            put_wav(d, "sys-0000.wav", 5)
            (d / "mic-0003.wav.part").write_bytes(b"junk")
            audio = load_audio(d, "mic")
            self.assertEqual((audio * 32768).round().astype(int).tolist(), [2000] * 4 + [4000] * 4 + [3000] * 4 + [1000] * 4)
            self.assertEqual(len(load_audio(d, "sys")), 4)

    def test_missing_channel_is_none(self):
        with tempfile.TemporaryDirectory() as d:
            self.assertIsNone(load_audio(Path(d), "mic"))

    def test_unfinished_wav_is_read_from_raw_bytes(self):
        with tempfile.TemporaryDirectory() as d:
            p = Path(d) / "mic-0000.wav"
            put_wav(Path(d), p.name, 1000)
            raw = bytearray(p.read_bytes())
            raw[40:44] = (0).to_bytes(4, "little")  # data length never patched: the process died mid-write
            raw[4:8] = (0).to_bytes(4, "little")
            p.write_bytes(bytes(raw))
            self.assertEqual(len(load_audio(Path(d), "mic")), 4)


if __name__ == "__main__":
    unittest.main()
