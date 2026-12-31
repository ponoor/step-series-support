"""BEMF compensation registers for any supply and current, from a motor data file.

    python -m bench.registers ../motor_data/ST-42BYH1684.json --supply 18 --amps 0.5

The needed voltage over speed is the motor model times a correction from the measured curves
(measured / model, interpolated over speed and current). The registers are then fitted to it.
`basis` tells how far the result is covered by measurements:
  measured      this supply (within 5 %) and this current were measured
  interpolated  between the measured supplies and currents
  extrapolated  outside of them, or for another driver; `reasons` says why
  estimated     the motor itself was not measured (no curves): the model alone
All currents are predictions until they are checked with bench.verify."""

from __future__ import annotations

import argparse
import json
from dataclasses import asdict, dataclass, field
from pathlib import Path

import numpy as np

from .fit import current, fit_registers, output_volts

SPEEDS = np.array([10, 20, 50, 100, 150, 200, 300, 400, 500, 700, 1000, 1500, 2000, 2500, 3000], float)
SAME = 0.05                # relative difference that still counts as a measured condition
SUPPLY_RANGE = (8.0, 85.0)  # L6470 from 8 V, powerSTEP01 up to 85 V
DRIVER_MAX_V = {"L6470": 45.0, "powerSTEP01": 85.0}


@dataclass
class Registers:
    supply_v: float
    current_a: float
    kval_run: int
    int_speed: int
    st_slp: int
    fn_slp_acc: int
    fn_slp_dec: int
    basis: str                      # measured, interpolated or extrapolated
    reasons: list[str] = field(default_factory=list)
    limit_step_s: float | None = None  # highest speed with the full current (None: above 3000)
    predicted_percent: tuple[float, float] = (0.0, 0.0)  # smallest and largest current up to there


def _dead(data: dict, supply: float) -> float:
    return data["model"]["dead_zone_kval"] / 256 * supply


def _user_r(data: dict) -> float:
    """Resistance in the user's wiring: the measured loop without the current sensor of the bench."""
    return data["model"]["loop_resistance_ohm"] - data["model"].get("current_sensor_ohm", 0.0)


def model_volts(data: dict, supply: float, amps: float, speed: np.ndarray, with_sensor: bool = True) -> np.ndarray:
    """Voltage amplitude of the model. with_sensor: the loop as it was measured (sensor included)."""
    m, f = data["model"], np.asarray(speed, float) / 4
    r = m["loop_resistance_ohm"] if with_sensor else _user_r(data)
    return np.hypot(r * amps + _dead(data, supply),
                    2 * np.pi * f * m["inductance_h"] * amps + m["ke_v_per_hz"] * f)


def needed_volts(data: dict, supply: float, amps: float, speed: np.ndarray, with_sensor: bool = False) -> np.ndarray:
    """Voltage amplitude that gives `amps` at each speed. Outside the measured speeds and
    currents the correction of the nearest measured one is used."""
    speed = np.asarray(speed, float)
    if not data["required_voltage"]:  # a motor that was not measured: the model alone
        return model_volts(data, supply, amps, speed, with_sensor)
    by_current: dict[float, list[np.ndarray]] = {}
    for c in data["required_voltage"]:
        ratio = np.array(c["volts"]) / model_volts(data, c["supply_v"], c["current_a"], c["speed_step_s"])
        by_current.setdefault(c["current_a"], []).append(np.interp(speed, c["speed_step_s"], ratio))
    currents = sorted(by_current)
    table = np.array([np.mean(by_current[i], axis=0) for i in currents])
    correction = np.array([np.interp(amps, currents, table[:, k]) for k in range(len(speed))])
    # The correction is measured / model with the sensor in the loop, so it carries no sensor of its own.
    return model_volts(data, supply, amps, speed, with_sensor) * correction


def basis_of(data: dict, supply: float, amps: float, driver: str) -> tuple[str, list[str]]:
    if not data["required_voltage"]:
        return "estimated", ["this motor was not measured: values of the data sheet or the list, and the dead zone of another motor"]
    points = {(c["supply_v"], c["current_a"]) for c in data["required_voltage"]}
    volts, currents = [p[0] for p in points], [p[1] for p in points]
    reasons = []
    if driver != data["conditions"]["driver"]:
        reasons.append(f"measured with {data['conditions']['driver']}, not {driver}: resistance and dead zone of the driver differ")
    if not min(volts) * (1 - SAME) <= supply <= max(volts) * (1 + SAME):
        reasons.append(f"supply {supply:g} V is outside the measured {min(volts):g}-{max(volts):g} V")
    if not min(currents) * (1 - SAME) <= amps <= max(currents) * (1 + SAME):
        reasons.append(f"current {amps:g} A is outside the measured {min(currents):g}-{max(currents):g} A")
    if reasons:
        return "extrapolated", reasons
    if any(abs(supply / v - 1) <= SAME and abs(amps / i - 1) <= SAME for v, i in points):
        return "measured", []
    return "interpolated", []


def registers_for(data: dict, supply: float, amps: float, driver: str = "L6470") -> Registers:
    """Registers that keep the current amplitude (peak) at `amps`. Raises ValueError if the
    request makes no sense for this motor or driver."""
    if data["format_version"] != 1:
        raise ValueError(f"unknown format version {data['format_version']}")
    if driver not in DRIVER_MAX_V:
        raise ValueError(f"unknown driver {driver!r}: " + " or ".join(DRIVER_MAX_V))
    if not SUPPLY_RANGE[0] <= supply <= DRIVER_MAX_V[driver]:
        raise ValueError(f"the supply must be {SUPPLY_RANGE[0]:g} to {DRIVER_MAX_V[driver]:g} V for {driver}")
    rated = data["motor"]["rated_current_a"]
    if not 0 < amps <= rated:
        raise ValueError(f"the current must be above 0 and at most the rated {rated} A")
    m = data["model"]
    basis, reasons = basis_of(data, supply, amps, driver)

    fine = np.arange(10.0, 3001.0, 10.0)
    over = np.flatnonzero(needed_volts(data, supply, amps, fine) > supply * 255 / 256)
    limit = None if over.size == 0 else (float(fine[over[0] - 1]) if over[0] else 0.0)
    speed = SPEEDS if limit is None else SPEEDS[SPEEDS <= limit]
    if len(speed) < 6:
        raise ValueError(f"{supply:g} V is too low for {amps:g} A: the full current ends at {limit:g} step/s")
    volts = needed_volts(data, supply, amps, speed)

    # needed_volts() counts as the target; the model gives the change of the current around it.
    def amps_of(u):
        return current(speed, u, _user_r(data), _dead(data, supply), m["ke_v_per_hz"], m["inductance_h"])

    kval, corner, st, fn = (int(x) for x in fit_registers(speed, volts, supply, amps_of))
    percent = 100 * amps_of(output_volts(speed, supply, kval, corner, st, fn)) / amps_of(volts)
    if max(st, fn) > 255 or kval > 255 or corner > 0x3FFF:
        raise ValueError(f"no register values for {amps:g} A at {supply:g} V: {kval}, {corner}, {st}, {fn}")
    return Registers(supply, amps, kval, corner, st, fn, fn, basis, reasons, limit,
                     (round(float(percent.min()), 1), round(float(percent.max()), 1)))


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("file", type=Path)
    parser.add_argument("--supply", type=float, required=True, help="motor supply [V]")
    parser.add_argument("--amps", type=float, required=True, help="current amplitude (peak) [A]")
    parser.add_argument("--driver", choices=tuple(DRIVER_MAX_V), default="L6470")
    parser.add_argument("--json", action="store_true")
    args = parser.parse_args()
    try:
        r = registers_for(json.loads(args.file.read_text()), args.supply, args.amps, args.driver)
    except ValueError as ex:
        parser.error(str(ex))
    if args.json:
        print(json.dumps(asdict(r), indent=2))
        return 0
    print(f"KVAL_RUN {r.kval_run}  INT_SPEED {r.int_speed}  ST_SLP {r.st_slp}  FN_SLP_ACC {r.fn_slp_acc}  FN_SLP_DEC {r.fn_slp_dec}")
    limit = "3000 step/s and above" if r.limit_step_s is None else f"{r.limit_step_s:g} step/s"
    print(f"full current up to {limit}; predicted {r.predicted_percent[0]:.0f}-{r.predicted_percent[1]:.0f} % of {r.current_a:g} A")
    print(f"basis: {r.basis}" + "".join(f"\n  - {x}" for x in r.reasons))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
