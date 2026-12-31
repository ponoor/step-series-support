#!/usr/bin/env python3
"""Make step-config/src/motors.json, the motors of the BEMF tab, from configGenerator/ (standard library only).

    python3 tools/gen_motors.py            write the file
    python3 tools/gen_motors.py --check    write nothing; exit 1 if the file is not what the sources give

Sources: configGenerator/motor_data/*.json (measured with the bench: the model and the curves) and
configGenerator/motor_list.json (the list of the other motors: R, L, Ke, rated current, holding torque).
A motor of the list gets `data_status: "estimated"`, no curves, and the checks of `ke_flag` (see motor_data/README.md).
Then run: python3 step-config/build.py"""
import argparse
import json
import math
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DATA = ROOT / 'configGenerator' / 'motor_data'
LIST = ROOT / 'configGenerator' / 'motor_list.json'
OUT = ROOT / 'step-config' / 'src' / 'motors.json'

# What the bench measured with the one motor so far: the dead zone in KVAL, and the resistance of the driver bridge
# (loop 2.16 ohm = winding 1.7 + sensor 0.1 + bridge 0.36). Not known to be the same for other motors.
DEAD_ZONE_KVAL = 3.77
DRIVER_OHM = 0.36
KE_OK = (0.7, 1.6)                      # list Ke / the estimate from the holding torque
UNIT_TO_NM = {'nm': 1.0, 'n.cm': 0.01, 'kgf.cm': 0.0980665, 'ncm': 0.01}


# Full steps per revolution of the motors of the list, where a document says it. Everything else is assumed to be 200
# (1.8 degrees) until it is checked. status: verified (the document names this model), series (names its series or
# type, not this model), assumed.
STEPS = {
    'PKP213D05': (200, 'verified', 'Oriental Motor PKP series catalog 2018-2019: "D" models are the Standard Type, 200 steps/rev (1.8 deg); the 400-step High-resolution Type is "MD"'),
    'PKP223D15': (200, 'verified', 'same catalog, Standard Type'),
    'PKP243D23': (200, 'verified', 'same catalog, Standard Type'),
    'PKP246D23': (200, 'verified', 'same catalog, Standard Type'),
    'SM-42BYG011-25': (200, 'verified', 'Mercury Motor drawing SM-42BYG011-25-090327: STEP ANGLE 1.8 deg'),
    '17HS2408S': (200, 'series', 'third-party listings of the 17HS2408 (MotionKing catalog, retailers): 1.8 deg; no sheet of the maker of this model'),
    '17HS4023': (200, 'series', 'third-party datasheet page (Datasheetcafe, Usongshine): 1.8 deg, 200 steps/rev; its current and resistance disagree with the list'),
    'TS3692N65': (200, 'series', 'Tamagawa Seiki stepping motor catalog: the TS3692 models listed (N1, N2, N41, N42, ...) are 1.8 deg; TS3692N65 itself is not in the table'),
}


def torque_nm(text):
    m = re.fullmatch(r'\s*([\d.]+)\s*([A-Za-z.]+)\s*', text or '')
    if not m or m.group(2).lower() not in UNIT_TO_NM:
        return None
    return float(m.group(1)) * UNIT_TO_NM[m.group(2).lower()]


def ke_estimate(torque, amps, steps):
    """BEMF amplitude per electrical Hz from the holding torque: T / (sqrt 2 I) x 2 pi / Nr, Nr = steps / 4."""
    return torque / (math.sqrt(2) * amps) * 2 * math.pi / (steps / 4)


def estimated(m):
    steps, steps_status, steps_source = STEPS.get(m['MPN'], (200, 'assumed', 'assumed 1.8 degrees, not checked'))
    amps, ke_list = m['PhaseCurrent'], m['Ke']
    torque = torque_nm(m.get('HoldingTorque'))
    est = ke_estimate(torque, amps, steps) if torque else None
    ratio = ke_list / est if est and ke_list else None
    flag = 'unknown' if ratio is None else 'ok' if KE_OK[0] <= ratio <= KE_OK[1] else 'suspect'
    ke = est if flag == 'suspect' else ke_list
    return {
        'format_version': 1,
        'data_status': 'estimated',
        'motor': {
            'mpn': m['MPN'], 'manufacturer': m['Manufacture'], 'size': m['Size'],
            'full_steps_per_rev': steps, 'steps_status': steps_status, 'steps_source': steps_source,
            'rated_current_a': amps, 'rated_current_source': 'motor_list.json',
            'holding_torque_nm': round(torque, 4) if torque else None,
        },
        'model': {
            'winding_resistance': {'cold_ohm': m['Resistance'], 'source': 'motor_list.json'},
            'loop_resistance_ohm': round(m['Resistance'] + DRIVER_OHM, 4),
            'ke_v_per_hz': round(ke, 5),
            'ke_list_v_per_hz': ke_list,
            'ke_estimate_v_per_hz': round(est, 5) if est else None,
            'ke_ratio_list_to_estimate': round(ratio, 2) if ratio else None,
            'ke_flag': flag,
            'inductance_h': m['Inductance'] / 1000,
            'dead_zone_kval': DEAD_ZONE_KVAL,
        },
        'required_voltage': [],
    }


def measured(path):
    d = json.loads(path.read_text())
    keep = ('format_version', 'data_status', 'motor', 'conditions', 'model', 'required_voltage', 'notes')
    d = {k: d[k] for k in keep if k in d}
    d['conditions'] = {k: d['conditions'][k] for k in ('board', 'driver', 'firmware', 'microsteps')}
    d['model']['ke_flag'] = 'measured'
    d['motor']['steps_status'] = 'measured'
    d['motor']['steps_source'] = 'turned one revolution with the encoder: 400 steps'
    d['model'].setdefault('data_status', None)
    del d['model']['data_status']
    return d


def build():
    motors = [measured(p) for p in sorted(DATA.glob('*.json'))]
    for d in motors:
        d['motor'].setdefault('aliases', [])      # the list names the motor with a suffix (see mpn_note of the data)
    for m in json.loads(LIST.read_text())['motors']:
        if any(m['MPN'] == d['motor']['mpn'] or m['MPN'].startswith(d['motor']['mpn'] + '-') for d in motors):
            for d in motors:
                if m['MPN'].startswith(d['motor']['mpn'] + '-') and m['MPN'] not in d['motor']['aliases']:
                    d['motor']['aliases'].append(m['MPN'])
                    d['model']['ke_list_v_per_hz'] = m['Ke']
            continue
        motors.append(estimated(m))
    return json.dumps({'motors': motors}, ensure_ascii=False, separators=(',', ':')) + '\n'


def main():
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument('--check', action='store_true')
    a = ap.parse_args()
    want = build()
    if not a.check:
        OUT.write_text(want, encoding='utf-8')
        print(f'{OUT.relative_to(ROOT)}: {len(want.encode())} bytes')
        return 0
    have = OUT.read_text(encoding='utf-8').replace('\r\n', '\n') if OUT.exists() else ''
    if have == want:
        print('motors.json: up to date')
        return 0
    print('step-config/src/motors.json is not what configGenerator/ gives. Run: python3 tools/gen_motors.py && python3 step-config/build.py', file=sys.stderr)
    return 1


if __name__ == '__main__':
    sys.exit(main())
