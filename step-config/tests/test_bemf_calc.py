"""bemf-calc.js: the registers of the Python code (bench/registers.py), the same for every input of the golden file."""
import json
import pathlib

import pytest

GOLDEN = pathlib.Path(__file__).parent / 'fixtures' / 'bemf_golden.json'


@pytest.fixture
def js(make_env):
    page = make_env('STEP800').open(expand=False).page
    return lambda code, arg=None: page.evaluate(code, arg)


ALL = """(cases) => cases.map(c => {
  const m = BEMF_MOTORS.motors.find(m => m.motor.mpn === c.motor);
  const d = c.curves ? m : { ...m, required_voltage: [] };
  const r = bemfRegisters(d, c.supply, c.amps, c.driver);
  return r.error ? null : { kval_run: r.kval_run, int_speed: r.int_speed, st_slp: r.st_slp, fn_slp_acc: r.fn_slp_acc,
    fn_slp_dec: r.fn_slp_dec, basis: r.basis, limit_step_s: r.limit_step_s, predicted_percent: r.predicted_percent,
    reasons: r.reasons.length };
})"""


def test_the_port_gives_the_registers_of_the_python_code(js):
    golden = json.loads(GOLDEN.read_text())
    assert len(golden) > 100
    got = js(ALL, [{k: v for k, v in c.items() if k != 'result'} for c in golden])
    bad = []
    for c, g in zip(golden, got):
        want = c['result']
        if want is None or g is None:
            if want != g:
                bad.append((c, g))
            continue
        same = all(g[k] == want[k] for k in ('kval_run', 'int_speed', 'st_slp', 'fn_slp_acc', 'fn_slp_dec', 'basis', 'limit_step_s', 'reasons'))
        if not same or any(abs(a - b) > 0.1 for a, b in zip(g['predicted_percent'], want['predicted_percent'])):
            bad.append((c, g))
    assert not bad, f'{len(bad)} of {len(golden)} differ, the first: {bad[0]}'


def test_every_motor_of_the_tool_has_what_the_calculation_needs(js):
    r = js("BEMF_MOTORS.motors.map(m => [m.motor.mpn, bemfRegisters(m, 24, Math.min(0.3, m.motor.rated_current_a), 'L6470')])")
    for mpn, res in r:
        assert 'error' not in res, mpn
        assert 0 < res['kval_run'] <= 255 and res['int_speed'] <= 16383 and res['st_slp'] <= 255 and res['fn_slp_acc'] <= 255, mpn


def test_requests_that_make_no_sense_are_refused_with_a_reason(js):
    d = "BEMF_MOTORS.motors[0]"
    for args in ("48, 0.5, 'L6470'", "5, 0.5, 'L6470'", "24, 0, 'L6470'", "24, 2.0, 'L6470'", "24, 0.5, 'A4988'"):
        assert isinstance(js(f"bemfRegisters({d}, {args}).error"), str), args


def test_a_motor_that_was_not_measured_is_an_estimate(js):
    r = js("bemfRegisters(BEMF_MOTORS.motors[1], 24, 0.3, 'L6470')")
    assert r['basis'] == 'estimated' and r['data_status'] == 'estimated' and len(r['reasons']) == 1


def test_the_hold_kval_has_the_dead_zone(js):
    half = js("[bemfHoldKval(BEMF_MOTORS.motors[0], 24, 0.25), bemfHoldKval(BEMF_MOTORS.motors[0], 24, 0.5)]")
    assert half[1] < 2 * half[0] and half[0] > 0


def test_the_curves_of_the_registers_are_those_of_the_fit(js):
    got = js("""() => { const d = BEMF_MOTORS.motors[0], r = bemfRegisters(d, 24, 0.5, 'L6470');
      const c = bemfCurvesFor(d, 24, 0.5, { kval: r.kval_run, int_speed: r.int_speed, st_slp: r.st_slp, fn: r.fn_slp_acc }, r.speeds);
      return { a: r.percent, b: c.percent }; }""")
    assert got['a'] == pytest.approx(got['b'], abs=1e-9)
