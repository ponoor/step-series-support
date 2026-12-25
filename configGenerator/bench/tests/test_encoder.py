"""Tests of bench/encoder.py without hardware."""

import json
import shutil
import subprocess
from pathlib import Path

import numpy as np
import pytest

from bench import encoder as e


def make_records(n, step_rate=0.0, rate=10000, start=0, t0=0, sync_interval=1000):
    """n records of a rotation at step_rate full steps per second, then the end record."""
    r = np.zeros(n + 1, e.RECORD_DTYPE)
    i = np.arange(n)
    r["magic"] = e.MAGIC
    r["seq"][:n] = i
    r["t_us"][:n] = (t0 + i * 1_000_000 // rate) % (1 << 32)
    counts = start + np.round(i / rate * step_rate / e.FULL_STEPS_PER_REV * e.COUNTS_PER_REV).astype(np.int64)
    r["angle"][:n] = counts % e.COUNTS_PER_REV
    r["flags"][:n][i % sync_interval == 0] = e.FLAG_SYNC
    r["flags"][n] = e.FLAG_END
    r["seq"][n] = n
    return seal(r)


def seal(r):
    words = r.view("<u2").reshape(-1, 8)
    r["sum"] = words[:, :-1].astype(np.uint32).sum(axis=1) & 0xFFFF
    return r


@pytest.mark.parametrize("step_rate", [3000.0, -3000.0, 10.0])
def test_multi_turn_and_speed(step_rate):
    # Starts close to the wrap of the angle and of the 32-bit microsecond clock.
    raw = make_records(20000, step_rate, start=16380, t0=(1 << 32) - 500_000).tobytes()
    records, skipped = e.parse_records(raw)
    cap = e.EncoderCapture.from_records(records, 10000.0, skipped)
    assert cap.ok and cap.taken == 20000
    assert cap.t[-1] == pytest.approx(1.9999)
    assert cap.turns[-1] - cap.turns[0] == pytest.approx(step_rate / 200 * 1.9999, abs=2 / 16384)
    assert e.mean_speed(cap.t, cap.turns) == pytest.approx(step_rate, rel=1e-3)
    _, v = e.speed(cap.t, cap.turns, 0.1)
    assert np.allclose(v, step_rate, atol=0.3)
    assert list(cap.seq[cap.sync]) == list(range(0, 20000, 1000))


def test_resync_after_garbage_and_lost_bytes():
    raw = make_records(100, 500.0).tobytes()
    broken = b'{"a":1}\n' + raw[:320] + raw[325:]  # text before, 5 bytes lost in record 20
    records, skipped = e.parse_records(broken)
    cap = e.EncoderCapture.from_records(records, 10000.0, skipped)
    assert cap.missing == 1 and 20 not in cap.seq
    assert skipped == 8 + 11 and not cap.ok


def test_magic_inside_a_record_is_not_a_record():
    r = make_records(50)
    r["t_us"][:50] = 0xA55A
    records, skipped = e.parse_records(b"\x00" + seal(r).tobytes())
    assert len(records) == 51 and skipped == 1


def test_bad_samples_are_left_out():
    r = make_records(100, 500.0)
    r["flags"][10] |= e.FLAG_PARITY
    r["flags"][11] |= e.FLAG_EF
    r["angle"][10:12] = 9999
    cap = e.EncoderCapture.from_records(seal(r), 10000.0)
    assert cap.bad == 2 and cap.missing == 0
    assert np.abs(np.diff(cap.turns)).max() < 0.001


def test_missing_end_record():
    with pytest.raises(e.EncoderError):
        e.EncoderCapture.from_records(make_records(10)[:-1], 10000.0)


def test_save_and_load(tmp_path):
    cap = e.EncoderCapture.from_records(make_records(100, 500.0), 10000.0)
    cap.save(tmp_path / "c.npz")
    back = e.EncoderCapture.load(tmp_path / "c.npz")
    assert np.array_equal(back.turns, cap.turns) and back.taken == 100 and back.ok


GOOD = {"diaagc": 0x0180, "mag": 4700, "angle": 1, "angle_unc": 1, "settings1": 1, "errfl": 0,
        "parity_error": 0, "ef": 0}


@pytest.mark.parametrize("change, word", [
    ({}, None),
    ({"diaagc": 0x0500}, "too strong"),  # MAGH = bit 10
    ({"diaagc": 0x09FF}, "too weak"),    # MAGL = bit 11
    ({"diaagc": 0x0380}, "CORDIC"),
    ({"settings1": 0x11}, "compensation is off"),
    ({"diaagc": 0, "mag": 0}, "no reply"),
    ({"parity_error": 1}, "SPI error"),
])
def test_diagnostics(change, word):
    problems = e.Diagnostics.from_reply(GOOD | change).problems()
    assert (problems == []) if word is None else (len(problems) == 1 and word in problems[0])


class FakeBoard:
    """The serial side of the firmware."""

    def __init__(self, records):
        self.records, self.out, self.closed = records.tobytes(), b"", False

    def write(self, data):
        cmd = data.decode().strip()
        if cmd == "g":
            self.out += self.records[:-16 * 3]
        elif cmd == "x" and self.records[-16:] not in self.out:
            self.out += self.records[-16 * 3:]
        elif cmd == "d":
            self.out += json.dumps(GOOD).encode() + b"\r\n"
        else:
            self.out += json.dumps({"name": e.FW_NAME, "record_size": 16, "tick_hz": 6000000,
                                    "period_ticks": 600}).encode() + b"\r\n"

    def read(self, n):
        n = min(n, 1001)  # chunks that do not end at a record
        chunk, self.out = self.out[:n], self.out[n:]
        return chunk

    def readline(self):
        i = self.out.find(b"\n") + 1
        line, self.out = self.out[:i], self.out[i:]
        return line

    def reset_input_buffer(self):
        self.out = b""

    def close(self):
        self.closed = True


def test_session():
    board = FakeBoard(make_records(5000, 200.0))
    with e.Encoder(link=board) as enc:
        assert enc.diagnostics().problems() == []
        cap = enc.record(0.05)
    assert cap.ok and cap.taken == 5000 and cap.rate == 10000.0 and board.closed


@pytest.mark.skipif(shutil.which("c++") is None, reason="no C++ compiler")
def test_record_layout_matches_the_firmware(tmp_path):
    src = Path(__file__).parents[1] / "encoder_fw" / "src"
    (tmp_path / "t.cpp").write_text(
        '#include <cstdio>\n#include "record.h"\nint main() { Record r = {}; r.flags = FLAG_SYNC | FLAG_EF;'
        ' r.seq = 0x12345678; r.t_us = 0xFEDCBA98; r.angle = 0x2ABC; sealRecord(r);'
        ' fwrite(&r, sizeof r, 1, stdout); }')
    subprocess.run(["c++", "-std=c++11", f"-I{src}", "t.cpp", "-o", "t"], cwd=tmp_path, check=True)
    records, skipped = e.parse_records(subprocess.run([tmp_path / "t"], capture_output=True, check=True).stdout)
    assert skipped == 0 and len(records) == 1
    assert records[0].tolist()[:5] == (e.MAGIC, e.FLAG_SYNC | e.FLAG_EF, 0x12345678, 0xFEDCBA98, 0x2ABC)
