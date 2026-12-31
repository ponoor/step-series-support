"""BEMF compensation registers from the KVAL sweeps (no hardware needed).

    python -m bench.fit results/clean_23.9V_0.35A.json results/clean_23.9V_0.5A.json

For each sweep: the KVAL_RUN, INT_SPEED, ST_SLP and FN_SLP that keep the current closest to
the target, next to other settings. The current of a setting is calculated with the motor
model fitted to the sweeps; it is a prediction, to be checked with a run."""

from __future__ import annotations

import argparse
import json
import math

import numpy as np

STEP_PER_LSB = 0.0596  # INT_SPEED [step/s]


def output_volts(speed: np.ndarray, supply: float, kval: int, int_speed: int, st: int, fn: int) -> np.ndarray:
    """Amplitude of the L6470 output voltage (KVAL and compensation, limited to the supply)."""
    f, corner = np.asarray(speed, float), int_speed * STEP_PER_LSB
    level = kval / 256 + st * np.minimum(f, corner) / 65536 + fn * np.maximum(f - corner, 0) / 65536
    return supply * np.minimum(level, 1.0)


def current(speed: np.ndarray, volts: np.ndarray, r: float, dead: float, ke: float, ind: float) -> np.ndarray:
    """Current amplitude of (R I + dead)^2 + (2 pi f L I + Ke f)^2 = V^2 (0 if V is too small)."""
    f, v = np.asarray(speed, float) / 4, np.asarray(volts, float)
    x = 2 * np.pi * f * ind
    a, b, c = r * r + x * x, r * dead + x * ke * f, dead ** 2 + (ke * f) ** 2 - v * v
    return np.where(c < 0, (-b + np.sqrt(np.maximum(b * b - a * c, 0))) / a, 0.0)


def fit_model(speed, volts, amps, r: float, dead: float) -> tuple[float, float, float]:
    """(Ke, L, largest relative voltage error) for the measured (speed, volts, amps) points."""
    speed, volts, amps = (np.asarray(x, float) for x in (speed, volts, amps))
    f = speed / 4
    k0, k1, l0, l1 = 0.0, 0.05, 0.001, 0.02
    for _ in range(5):
        best = min(((float(np.sqrt(np.mean((np.hypot(r * amps + dead, 2 * np.pi * f * ind * amps + ke * f) / volts - 1) ** 2))), ke, ind)
                    for ke in np.linspace(k0, k1, 31) for ind in np.linspace(l0, l1, 31)))
        _, ke, ind = best
        dk, dl = (k1 - k0) / 15, (l1 - l0) / 15
        k0, k1, l0, l1 = max(0, ke - dk), ke + dk, max(1e-4, ind - dl), ind + dl
    err = np.hypot(r * amps + dead, 2 * np.pi * f * ind * amps + ke * f) / volts - 1
    return ke, ind, float(np.abs(err).max())


def fit_registers(speed, volts, supply: float, amps_of) -> tuple[int, int, int, int]:
    """(KVAL, INT_SPEED, ST_SLP, FN_SLP) with the smallest largest current error.
    amps_of(volts) gives the current at the measured speeds."""
    speed, volts = np.asarray(speed, float), np.asarray(volts, float)
    target = amps_of(volts)

    def cost(q) -> float:
        return float(np.abs(amps_of(output_volts(speed, supply, *q)) / target - 1).max())

    k0 = volts[0] / supply * 256
    best = (math.inf, None)
    for kval in range(max(1, int(k0) - 1), int(k0) + 4):
        for corner in np.arange(20, 601, 10):
            hi = speed > corner
            if hi.sum() < 2:
                continue
            fn0 = np.polyfit(speed[hi], volts[hi], 1)[0] / supply * 65536
            for st in range(0, int(31 * 24 / supply) + 1):
                for fn in range(max(0, int(fn0) - 2), int(fn0) + 4):
                    q = (kval, round(corner / STEP_PER_LSB), st, fn)
                    c = cost(q)
                    if c < best[0]:
                        best = (c, q)
    return best[1]


def an4144(amps: float, supply: float, r: float, ind: float, ke: float) -> tuple[int, int, int, int]:
    """AN4144 formulas: (KVAL, INT_SPEED, ST_SLP, FN_SLP)."""
    return (round(r * amps / supply * 256), round(4 * r / (2 * math.pi * ind) / STEP_PER_LSB),
            round(ke / 4 / supply * 65536), round((2 * math.pi * ind * amps + ke) / 4 / supply * 65536))


def load(path: str) -> dict:
    d = json.load(open(path))
    rows = [r for r in d["rows"] if r["kval_needed"] is not None]
    d["speed"] = np.array([r["speed"] for r in rows], float)
    d["volts"] = np.array([r["kval_needed"] for r in rows]) * d["supply"] / 256
    return d


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("sweeps", nargs="+")
    parser.add_argument("--list-values", type=float, nargs=3, default=(1.65, 4.1e-3, 0.0151), metavar=("R", "L", "KE"),
                        help="motor data to compare (default: ST-42BYH1684-1612 of motor_list.json)")
    args = parser.parse_args()
    sweeps = [load(p) for p in args.sweeps]
    r, dead = sweeps[0]["model"]["resistance"], sweeps[0]["model"]["dead_zone"]
    ke, ind, worst = fit_model(np.concatenate([d["speed"] for d in sweeps]), np.concatenate([d["volts"] for d in sweeps]),
                               np.concatenate([np.full(len(d["speed"]), d["amps"]) for d in sweeps]), r, dead)
    print(f"model of the driven motor: R {r:.3f} ohm, dead zone {dead:.3f} V, Ke {ke:.4f} V/Hz, L {ind * 1e3:.2f} mH; "
          f"voltages within {worst:.1%}")
    for d in sweeps:
        s, v, vs, i = d["speed"], d["volts"], d["supply"], d["amps"]
        # The measured voltage counts as the target current; the model gives the change around it.
        base = current(s, v, r, dead, ke, ind)
        hold = round((i * r + dead) / vs * 256)
        sets = {"fit": fit_registers(s, v, vs, lambda u: current(s, u, r, dead, ke, ind)),
                "template 1032/25/41": (hold, 1032, 25, 41),
                "AN4144, list": an4144(i, vs, *args.list_values),
                "AN4144, measured": an4144(i, vs, r, ind, ke),
                "no compensation": (hold, 0, 0, 0)}
        print(f"\n{i} A at {vs} V: current in % of the target (KVAL, INT_SPEED, ST_SLP, FN_SLP)")
        print(" " * 44 + "".join(f"{x:6.0f}" for x in s))
        for name, q in sets.items():
            pct = 100 * current(s, output_volts(s, vs, *q), r, dead, ke, ind) / base
            print(f"{name:22s}{str(q):22s}" + "".join(f"{x:6.0f}" for x in pct))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
