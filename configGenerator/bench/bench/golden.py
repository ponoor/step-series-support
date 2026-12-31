"""Results of bench.registers for a grid of inputs, for the test of the JavaScript port.

    python -m bench.golden                 write ../../step-config/tests/fixtures/bemf_golden.json
    python -m bench.golden --check         exit 1 if that file is not what registers.py gives

step-config/src/js/bemf-calc.js is a port of registers.py and fit.py. step-config/tests/test_bemf_calc.py gives the
same inputs to the port and wants the same registers. After a change of the calculation, change both and run this."""

from __future__ import annotations

import argparse
import copy
import json
import sys
from pathlib import Path

from .registers import registers_for

HERE = Path(__file__).resolve().parent
MOTORS = HERE.parents[1] / "motor_data"
OUT = HERE.parents[2] / "step-config" / "tests" / "fixtures" / "bemf_golden.json"

SUPPLIES = [8, 11.95, 18, 23.91, 36, 45]
AMPS = [0.1, 0.35, 0.5, 0.9, 1.68]
DRIVERS = ["L6470", "powerSTEP01"]


def cases() -> list[dict]:
    out = []
    for path in sorted(MOTORS.glob("*.json")):
        data = json.loads(path.read_text())
        for curves in (True, False):
            d = copy.deepcopy(data)
            if not curves:
                d["required_voltage"] = []
            for driver in DRIVERS:
                for supply in SUPPLIES + ([85] if driver == "powerSTEP01" else [48]):
                    for amps in AMPS:
                        case = {"motor": path.stem, "curves": curves, "supply": supply, "amps": amps, "driver": driver}
                        try:
                            r = registers_for(d, supply, amps, driver)
                            case["result"] = {k: getattr(r, k) for k in (
                                "kval_run", "int_speed", "st_slp", "fn_slp_acc", "fn_slp_dec", "basis", "limit_step_s")}
                            case["result"]["predicted_percent"] = list(r.predicted_percent)
                            case["result"]["reasons"] = len(r.reasons)
                        except ValueError:
                            case["result"] = None
                        out.append(case)
    return out


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--check", action="store_true")
    a = ap.parse_args()
    text = json.dumps(cases(), separators=(",", ":")) + "\n"
    if a.check:
        if OUT.exists() and OUT.read_text() == text:
            print("bemf_golden.json: up to date")
            return 0
        print("bemf_golden.json is not what bench.registers gives. Run: python -m bench.golden", file=sys.stderr)
        return 1
    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text(text)
    print(f"{OUT}: {len(text)} bytes")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
