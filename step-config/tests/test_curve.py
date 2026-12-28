"""profile-curve.js: the rounding of the driver registers, and the speed over time; compared with the fake board."""
import math

import pytest

from fake_board import FakeBoard, Registers, f32

ACC = 2 ** -40 / 250e-9 ** 2           # 14.5519 step/s^2


@pytest.fixture
def js(make_env):
    page = make_env('STEP400').open(expand=False).page
    return lambda code, arg=None: page.evaluate(code, arg)


MOVE = "([p, way]) => { const c = moveCurve(p, way); return { ...c, total: c.acc.time + c.flat.time + c.dec.time, way: c.acc.way + c.flat.way + c.dec.way }; }"
RUN = "([p, v]) => { const c = runCurve(p, v); return { ...c, flat: 0 }; }"


def prof(acc=1000, dec=1000, maxSpeed=500, minSpeed=0):
    return dict(acc=acc, dec=dec, maxSpeed=maxSpeed, minSpeed=minSpeed)


# ------------------------------------------------------------------ rounding
@pytest.mark.parametrize('key,top', [('acc', 4094), ('dec', 4095), ('maxSpeed', 1023), ('minSpeed', 4095), ('fullStepSpeed', 1023)])
def test_registers_are_those_of_the_driver_library(js, key, top):
    """For every register value: what is read back is taken for it, and what the field shows makes it again."""
    low = 0 if key in ('minSpeed', 'fullStepSpeed') else 1
    codes = list(range(low, top + 1))
    got = js("([key, vs]) => vs.map(v => REGISTERS[key].code(v))", [key, [Registers.value(key, n) for n in codes]])
    assert got == codes
    shown = js("([key, ns]) => ns.map(n => REGISTERS[key].show(n))", [key, codes])
    assert [Registers.code(key, v) for v in shown] == codes
    assert js("([key, vs]) => vs.map(v => REGISTERS[key].code(v))", [key, shown]) == codes
    assert all(round(v, 2) == v for v in shown)


@pytest.mark.parametrize('key', ['acc', 'dec', 'maxSpeed', 'minSpeed', 'fullStepSpeed'])
@pytest.mark.parametrize('l6470', [False, True])
def test_typed_values_are_rounded_as_in_the_board(js, key, l6470):
    top = {'acc': 59575, 'dec': 59590, 'minSpeed': 976.3}.get(key, 15610)
    values = [16, 100, 400, 650, 812.5, 1000, 4321.1, 15000, 33333, top]
    values = [v for v in values if v <= top]
    assert js("([key, vs, l]) => vs.map(v => REGISTERS[key].code(v, l))", [key, values, l6470]) == [Registers.code(key, v, l6470) for v in values]


def test_known_register_values(js):
    # the reset values of the data sheets: ACC, DEC 0x08A = 2008 step/s^2, MAX_SPEED 0x041 = 992 step/s, FS_SPD 0x027 = 602.7 step/s
    assert js("[REGISTERS.acc.value(0x8a), REGISTERS.maxSpeed.value(0x41), REGISTERS.fullStepSpeed.value(0x27)].map(Math.round)") == [2008, 992, 603]
    assert js("[REGISTERS.maxSpeed.show(REGISTERS.maxSpeed.code(650)), REGISTERS.dec.code(1e9, true), REGISTERS.dec.code(1e9, false)]") == [656.12, 4094, 4095]


# ------------------------------------------------------------------ the formulas
def test_trapezoid(js):
    c = js(MOVE, [prof(), 1000])       # 0.5 s and 125 steps for each ramp, 750 steps at 500 step/s
    assert c['acc'] == c['dec'] == {'time': 0.5, 'way': 125}
    assert c['flat'] == {'time': 1.5, 'way': 750} and c['peak'] == 500 and c['total'] == 2.5


def test_the_border_to_the_triangle(js):
    c = js(MOVE, [prof(), 250])
    assert c['peak'] == pytest.approx(500) and c['flat']['time'] == pytest.approx(0) and c['total'] == pytest.approx(1)
    c = js(MOVE, [prof(), 249])
    assert c['peak'] == pytest.approx(math.sqrt(249 * 1000)) and c['peak'] < 500 and c['flat'] == {'time': 0, 'way': 0}
    c = js(MOVE, [prof(), 251])
    assert c['peak'] == 500 and c['flat']['way'] == pytest.approx(1)


def test_different_ramps(js):
    c = js(MOVE, [prof(acc=2000, dec=500), 10])
    # peak^2 (1/2a + 1/2d) = way
    assert c['peak'] == pytest.approx(math.sqrt(10 / (1 / 4000 + 1 / 1000)))
    assert c['acc']['way'] == pytest.approx(2) and c['dec']['way'] == pytest.approx(8) and c['way'] == pytest.approx(10)


def test_minimum_speed(js):
    c = js(MOVE, [prof(minSpeed=100), 1000])
    assert c['low'] == 100 and c['acc']['time'] == pytest.approx(0.4) and c['acc']['way'] == pytest.approx(120)
    assert c['way'] == pytest.approx(1000) and c['total'] == pytest.approx(0.8 + 760 / 500)
    assert js(MOVE, [prof(minSpeed=900), 1000])['acc'] == {'time': 0, 'way': 0}            # above the maximum: constant
    assert js(RUN, [prof(minSpeed=100), 50])['peak'] == 100                                # data sheet: Run below MIN_SPEED


def test_run(js):
    c = js(RUN, [prof(dec=250), 300])
    assert c['peak'] == 300 and c['acc'] == {'time': 0.3, 'way': 45} and c['dec'] == {'time': 1.2, 'way': 180}
    assert js(RUN, [prof(), 5000])['peak'] == 500
    assert js("p => runCurve(p, 300).flat.time === Infinity", prof()) is True


@pytest.mark.parametrize('p,way', [(prof(), 0), (prof(), 1 / 128), (prof(ACC, ACC, 15610), 4194303), (prof(59575, 59590, 15610), 1),
                                   (prof(59575, ACC, 15.26, 976), 32767), (prof(minSpeed=976), 1 / 128)])
def test_extremes_stay_numbers(js, p, way):
    c = js(MOVE, [p, way])
    assert c['way'] == pytest.approx(way, abs=1e-9) and math.isfinite(c['total']) and c['total'] >= 0
    assert c['low'] <= c['peak'] + 1e-9 and c['peak'] <= p['maxSpeed'] + 1e-9


# ------------------------------------------------------------------ against the motion of the fake board
@pytest.mark.parametrize('product', ['STEP400', 'STEP800'])
@pytest.mark.parametrize('acc,dec,top,low,way', [
    (1000, 1000, 650, 0, 1000), (1000, 1000, 650, 0, 100), (3000, 700, 400, 0, 500), (500, 2000, 900, 120, 700),
    (500, 2000, 900, 120, 30), (20000, 20000, 5000, 300, 4000)])
def test_the_same_as_the_fake_board(js, product, acc, dec, top, low, way):
    board = FakeBoard(product, fw=(2, 4, 0))
    for k, v in dict(acc=acc, dec=dec, maxSpeed=top, minSpeed=low).items():
        board.running['speedProfile'][k][0] = v
    micro = 1 << board.running['driverSettings']['stepMode'][0]
    m, dt, speeds = board.motors[0], 0.0005, []
    m.update(HiZ=False, goal=('position', way * micro))
    while m['goal'] is not None:
        board._step(1, dt)
        speeds.append(m['vel'])
    p = prof(acc, dec, top, low)
    c = js("([p, way, l, ts]) => { const c = moveCurve(roundProfile(p, l), way); return { peak: c.peak, total: c.acc.time + c.flat.time + c.dec.time, v: ts.map(t => speedAt(c, t)) }; }",
           [p, way, product == 'STEP800', [(i + 0.5) * dt for i in range(len(speeds))]])
    worst = max(abs(a - b) for a, b in list(zip(speeds, c['v']))[:-40])                    # but the last 20 ms
    print(f"total {len(speeds) * dt:.4f} s / {c['total']:.4f} s, peak {max(speeds):.2f} / {c['peak']:.2f}, worst {worst:.2f} step/s")
    assert len(speeds) * dt == pytest.approx(c['total'], abs=0.02 + 0.005 * c['total'])
    assert max(speeds) == pytest.approx(c['peak'], rel=0.01)
    assert worst <= 0.02 * c['peak'] + 2 * max(acc, dec) * dt
    assert m['position'] == way * micro


def test_a_run_and_its_stop_as_the_fake_board(js):
    board = FakeBoard('STEP400', fw=(2, 4, 0))
    board.running['speedProfile']['minSpeed'][0] = 60
    board.running['speedProfile']['dec'][0] = 300
    m, dt = board.motors[0], 0.0005
    m.update(HiZ=False, goal=('speed', 400.0))
    up = 0
    while m['vel'] < 400:
        board._step(1, dt)
        up += dt
    m['goal'] = ('speed', 0.0)
    down = 0
    while m['vel']:
        board._step(1, dt)
        down += dt
    c = js("p => { const c = runCurve(roundProfile(p), 400); return [c.acc.time, c.dec.time]; }", prof(1000, 300, 650, 60))
    assert [up, down] == pytest.approx(c, abs=0.002)
    assert f32(1000) == 1000
