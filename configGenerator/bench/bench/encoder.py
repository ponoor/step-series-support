"""Mechaduino encoder (encoder_fw): commands, recording, multi-turn angle and speed.

    python -m bench.encoder info
    python -m bench.encoder diag
    python -m bench.encoder record --seconds 2 --out results/encoder.npz
"""

from __future__ import annotations

import argparse
import json
import time
from dataclasses import dataclass
from pathlib import Path

import numpy as np

USB_PRODUCT = "Motor Bench Encoder"  # board_build.usb_product in encoder_fw/platformio.ini
FW_NAME = "motor-bench-encoder"
COUNTS_PER_REV = 1 << 14
FULL_STEPS_PER_REV = 200

# Keep in step with encoder_fw/src/record.h.
MAGIC = 0xA55A
RECORD_DTYPE = np.dtype([("magic", "<u2"), ("flags", "<u2"), ("seq", "<u4"), ("t_us", "<u4"),
                         ("angle", "<u2"), ("sum", "<u2")])
FLAG_SYNC = 1 << 0
FLAG_PARITY = 1 << 1
FLAG_EF = 1 << 2
FLAG_OVERRUN = 1 << 3
FLAG_END = 1 << 15


class EncoderError(RuntimeError):
    pass


def _checksum_ok(records: np.ndarray) -> np.ndarray:
    words = records.view("<u2").reshape(-1, RECORD_DTYPE.itemsize // 2)
    return (words[:, :-1].astype(np.uint32).sum(axis=1) & 0xFFFF) == words[:, -1]


def parse_records(data: bytes) -> tuple[np.ndarray, int]:
    """Valid records of a byte stream, and the number of bytes skipped to find them (0 for
    a clean stream; an incomplete record at the end counts as skipped)."""
    size = RECORD_DTYPE.itemsize
    parts = []
    pos = skipped = 0
    while len(data) - pos >= size:
        block = np.frombuffer(data, RECORD_DTYPE, count=(len(data) - pos) // size, offset=pos)
        good = (block["magic"] == MAGIC) & _checksum_ok(block)
        n = len(block) if good.all() else int(np.argmin(good))
        if n:
            parts.append(block[:n])
            pos += n * size
        else:
            nxt = data.find(MAGIC.to_bytes(2, "little"), pos + 1)
            nxt = len(data) if nxt < 0 else nxt
            skipped += nxt - pos
            pos = nxt
    records = np.concatenate(parts) if parts else np.zeros(0, RECORD_DTYPE)
    return records, skipped + len(data) - pos


def unwrap_counter(values: np.ndarray, modulus: int) -> np.ndarray:
    """Continuous int64 version of a counter that wraps at modulus. The change between two
    consecutive values must be less than half of the modulus."""
    v = np.asarray(values, dtype=np.int64)
    if v.size == 0:
        return v
    half = modulus // 2
    steps = (np.diff(v) + half) % modulus - half
    return np.concatenate(([v[0]], v[0] + np.cumsum(steps)))


@dataclass
class EncoderCapture:
    """Samples of one recording. Samples with a parity error or the error flag are left out
    of the arrays (their count is in bad)."""

    seq: np.ndarray      # sample number
    t: np.ndarray        # seconds, clock of the Mechaduino, 0 at the first good sample
    turns: np.ndarray    # multi-turn angle in revolutions; the first one is in 0-1
    sync: np.ndarray     # True where the sync pin was pulsed
    rate: float          # nominal sample rate
    taken: int           # samples taken by the board
    dropped: int         # samples the board could not buffer
    bad: int             # samples with a parity error or the error flag
    skipped_bytes: int   # bytes that were not part of a valid record

    @property
    def missing(self) -> int:
        """Samples taken but not received (dropped by the board, or lost on the way)."""
        return self.taken - self.bad - len(self.seq)

    @property
    def ok(self) -> bool:
        return self.missing == 0 and self.bad == 0 and self.skipped_bytes == 0

    @classmethod
    def from_records(cls, records: np.ndarray, rate: float, skipped_bytes: int = 0) -> "EncoderCapture":
        end = records[(records["flags"] & FLAG_END) != 0]
        if len(end) != 1:
            raise EncoderError("the recording has no end record (stream cut off)")
        data = records[(records["flags"] & FLAG_END) == 0]
        bad = (data["flags"] & (FLAG_PARITY | FLAG_EF)) != 0
        good = data[~bad]
        t_us = unwrap_counter(good["t_us"], 1 << 32)
        return cls(seq=good["seq"].astype(np.int64),
                   t=(t_us - t_us[0]) / 1e6 if len(t_us) else np.zeros(0),
                   turns=unwrap_counter(good["angle"], COUNTS_PER_REV) / COUNTS_PER_REV,
                   sync=(good["flags"] & FLAG_SYNC) != 0,
                   rate=rate, taken=int(end["seq"][0]), dropped=int(end["t_us"][0]),
                   bad=int(bad.sum()), skipped_bytes=skipped_bytes)

    def save(self, path: str | Path) -> None:
        np.savez_compressed(path, **self.__dict__)

    @classmethod
    def load(cls, path: str | Path) -> "EncoderCapture":
        with np.load(path) as z:
            return cls(**{k: z[k] if z[k].ndim else z[k].item() for k in z.files})


def mean_speed(t: np.ndarray, turns: np.ndarray) -> float:
    """Speed over the whole range in full steps per second (signed), by a least-squares line."""
    if len(t) < 2:
        raise ValueError("at least two samples are needed")
    tc = t - t.mean()
    return float((tc @ (turns - turns.mean())) / (tc @ tc)) * FULL_STEPS_PER_REV


def speed(t: np.ndarray, turns: np.ndarray, window: float) -> tuple[np.ndarray, np.ndarray]:
    """Speed in full steps per second over a moving window [s]: (centre times, speeds). The
    resolution is about (1 / 16384 rev) / window, plus the noise and the eccentricity of the
    magnet, which repeats once per revolution."""
    n = max(1, int(round(window / np.median(np.diff(t)))))
    if len(t) <= n:
        raise ValueError("the recording is shorter than the window")
    dt = t[n:] - t[:-n]
    return (t[n:] + t[:-n]) / 2, (turns[n:] - turns[:-n]) / dt * FULL_STEPS_PER_REV


@dataclass
class Diagnostics:
    """Decoded registers. DIAAGC bits: AS5047D datasheet v1-07, figure 21 (MAGL = bit 11,
    MAGH = bit 10; the official Mechaduino firmware prints these two the other way round)."""

    agc: int
    lf: bool        # offset compensation finished
    cof: bool       # CORDIC overflow: the angle is not reliable
    magh: bool      # field too strong (AGC = 0x00)
    magl: bool      # field too weak (AGC = 0xFF)
    mag: int
    angle: int
    angle_unc: int
    dae_compensation: bool
    link_ok: bool

    @classmethod
    def from_reply(cls, r: dict) -> "Diagnostics":
        d = r["diaagc"]
        return cls(agc=d & 0xFF, lf=bool(d >> 8 & 1), cof=bool(d >> 9 & 1), magh=bool(d >> 10 & 1),
                   magl=bool(d >> 11 & 1), mag=r["mag"], angle=r["angle"], angle_unc=r["angle_unc"],
                   # SETTINGS1: DAECDIS bit 4, Dataselect bit 6 (1: 0x3FFF returns the uncompensated angle)
                   dae_compensation=not r["settings1"] & 0x50,
                   link_ok=not (r["parity_error"] or r["ef"] or r["errfl"]))

    def problems(self) -> list[str]:
        out = []
        if not self.link_ok:
            return ["SPI error between the SAMD21 and the AS5047D: the other values are not reliable"]
        if self.agc == 0 and not self.lf and self.mag == 0:
            return ["every register reads 0: no reply from the AS5047D"]
        if not self.lf:
            out.append("offset compensation not finished (LF = 0)")
        if self.cof:
            out.append("CORDIC overflow (COF): the angle is not reliable")
        if self.magh:
            out.append("magnetic field too strong (MAGH): move the magnet away from the sensor")
        if self.magl:
            out.append("magnetic field too weak (MAGL): move the magnet closer to the sensor")
        if not self.dae_compensation:
            out.append("dynamic angle error compensation is off (SETTINGS1)")
        return out


def find_port() -> str:
    """Port of the Mechaduino, by its USB product name (nothing is sent to other boards)."""
    from serial.tools import list_ports

    ports = [p.device for p in list_ports.comports() if p.product == USB_PRODUCT]
    if len(ports) != 1:
        raise EncoderError(f"{len(ports)} ports with the USB product name {USB_PRODUCT!r}"
                           + (": " + ", ".join(ports) if ports else " (firmware not written yet?)"))
    return ports[0]


class Encoder:
    """Use as a context manager. link: an open serial port, for tests."""

    def __init__(self, port: str = "", link=None):
        self._port = port
        self._link = link

    def __enter__(self) -> "Encoder":
        if self._link is None:
            import serial

            self._link = serial.Serial(self._port or find_port(), 115200, timeout=0.05)
        try:
            self._send("x")  # stop a stream left over from before
            time.sleep(0.2)
            self._link.reset_input_buffer()
            info = self.info()
            if info.get("name") != FW_NAME or info.get("record_size") != RECORD_DTYPE.itemsize:
                raise EncoderError(f"unexpected firmware: {info}")
        except BaseException:
            self._link.close()
            raise
        return self

    def __exit__(self, *exc) -> None:
        try:
            self._send("x")
        finally:
            self._link.close()

    def _send(self, command: str) -> None:
        self._link.write(command.encode() + b"\n")

    def _request(self, command: str, timeout: float = 1.0) -> dict:
        self._send(command)
        deadline = time.monotonic() + timeout
        line = b""
        while not line.endswith(b"\n"):
            if time.monotonic() > deadline:
                raise EncoderError(f"no reply to {command!r}")
            line += self._link.readline()
        reply = json.loads(line)
        if "error" in reply:
            raise EncoderError(f"{command!r}: {reply['error']}")
        return reply

    def info(self) -> dict:
        return self._request("i")

    def diagnostics(self) -> Diagnostics:
        return Diagnostics.from_reply(self._request("d"))

    def configure(self, rate: int | None = None, sync_interval: int | None = None) -> dict:
        if rate is not None:
            self._request(f"r{rate}")
        if sync_interval is not None:
            self._request(f"n{sync_interval}")
        return self.info()

    def record(self, seconds: float) -> EncoderCapture:
        """Records for this long. The first sample has a sync pulse: start the AD2 first."""
        info = self.info()
        rate = info["tick_hz"] / info["period_ticks"]
        chunks = []
        self._send("g")
        deadline = time.monotonic() + seconds
        while time.monotonic() < deadline:
            chunks.append(self._link.read(4096))
        self._send("x")
        # After the stop the board sends what it has buffered, then the end record.
        size = RECORD_DTYPE.itemsize
        tail = b"".join(chunks[-2:])
        deadline = time.monotonic() + 2.0
        while time.monotonic() < deadline:
            chunk = self._link.read(4096)
            chunks.append(chunk)
            tail = (tail + chunk)[-size:]
            last = parse_records(tail)[0]
            if len(last) and last["flags"][-1] & FLAG_END:
                break
        records, skipped = parse_records(b"".join(chunks))
        return EncoderCapture.from_records(records, rate, skipped)


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("command", choices=("info", "diag", "record"))
    parser.add_argument("--port", default="", help="serial port (default: found by the USB product name)")
    parser.add_argument("--rate", type=int, help="sample rate, 100-10000 Hz")
    parser.add_argument("--sync-interval", type=int, help="samples between two sync pulses")
    parser.add_argument("--seconds", type=float, default=2.0)
    parser.add_argument("--out", type=Path, help="save the recording (.npz)")
    args = parser.parse_args()

    with Encoder(args.port) as enc:
        info = enc.configure(args.rate, args.sync_interval)
        if args.command == "info":
            print(json.dumps(info, indent=2))
            return 0
        if args.command == "diag":
            d = enc.diagnostics()
            print(d)
            problems = d.problems()
            print("\n".join("PROBLEM: " + p for p in problems) or "OK: no error or magnet flag is set")
            return 1 if problems else 0
        cap = enc.record(args.seconds)
    print(f"{len(cap.seq)} samples at {cap.rate:.1f} Hz, {cap.missing} missing ({cap.dropped} dropped by the board), "
          f"{cap.bad} bad, {cap.skipped_bytes} bytes skipped, {int(cap.sync.sum())} sync pulses")
    if len(cap.t) > 1:
        interval = np.diff(cap.t) / np.diff(cap.seq) * 1e6
        print(f"interval {interval.min():.1f}-{interval.max():.1f} us, mean speed {mean_speed(cap.t, cap.turns):.3f} step/s, "
              f"{cap.turns[-1] - cap.turns[0]:.4f} rev")
    if args.out:
        args.out.parent.mkdir(parents=True, exist_ok=True)
        cap.save(args.out)
    return 0 if cap.ok else 1


if __name__ == "__main__":
    raise SystemExit(main())
