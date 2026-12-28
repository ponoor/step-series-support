"""serial-link.js: the heartbeat, the test-run session, stopping the motors."""
import time

import pytest

from osc_util import osc, slip, tab  # noqa: F401
from testlib import poll_until

FW24 = dict(fw=(2, 4, 0))


def names(env):
    return [f[1] for f in list(env.board.frames)]


# ------------------------------------------------------------------ heartbeat and session
def test_heartbeat_only_in_a_session(tab):
    env = tab(**FW24).open().connect()
    time.sleep(0.6)
    assert set(names(env)) == {'/getStatusList'}                             # only the polling before a session
    env.page.evaluate("Monitor.pause(1e9)")
    time.sleep(0.2)
    n = len(env.board.frames)
    assert env.page.evaluate("Session.start()") is True
    assert poll_until(lambda: len(env.board.frames) >= n + 5, 10)
    assert env.page.evaluate("Session.end()") == {'stopped': True}
    time.sleep(0.2)                                                          # the last one may be on its way
    beats = [f[0] for f in env.board.frames[n:]]
    assert set(names(env)[n:]) == {'/getVersion'}                                # no motor was started: nothing to stop
    time.sleep(0.6)
    assert len(env.board.frames) == n + len(beats)
    assert env.page.evaluate("msgLog.entries.length") == 0                   # heartbeats are not logged


@pytest.mark.timing
def test_the_heartbeat_is_regular(tab):
    env = tab(**FW24).open().connect()
    env.page.evaluate("Monitor.pause(1e9)")
    time.sleep(0.2)
    n = len(env.board.frames)
    env.page.evaluate("Session.start()")
    time.sleep(2.5)
    env.page.evaluate("Session.end()")
    beats = [f[0] for f in env.board.frames[n:]]
    gaps = [b - a for a, b in zip(beats, beats[1:])]
    print(f'{len(beats)} heartbeats, {min(gaps) * 1000:.0f} to {max(gaps) * 1000:.0f} ms')
    assert 9 <= len(beats) <= 12 and max(gaps) < 0.6


def test_a_session_keeps_the_motor_running_and_a_lost_heartbeat_stops_it(make_env):
    env = make_env('STEP400', **FW24).open().connect()
    env.page.evaluate("Session.start(); Session.willMove(2); void sendOsc('/run', 'if', [2, 1000])")
    env.page.click('#btn-read')
    time.sleep(1.8)
    assert env.board.link_stops == [] and env.board.motors[1]['motorStatus'] == 3
    env.page.evaluate("Session.drop(); Monitor.pause(1e9)")                  # no more heartbeats, nor polling of the motor that turns
    assert poll_until(lambda: env.board.link_stops, 10)
    assert env.board.link_stops[0][1:] == ([2], 'timeout')


END = "(async () => { const t = performance.now(); const r = await Session.end(%s); return [performance.now() - t, r.stopped]; })()"


def end_all(make_env):
    env = make_env('STEP400', stop_time=0.8, **FW24).open().connect()
    env.page.evaluate("Session.start(); Session.willMove(255); void sendOsc('/run', 'if', [255, 1000])")
    assert poll_until(lambda: '/run' in names(env))
    ms, stopped = env.page.evaluate(END % '')
    assert stopped is True and ms >= 800
    return env, ms


@pytest.mark.timing
def test_end_does_not_wait_longer_than_needed(make_env):
    assert end_all(make_env)[1] < 2000


def test_end_waits_until_the_motors_stand(make_env):
    env, _ = end_all(make_env)
    assert [f[2] for f in env.board.frames if f[1] == '/softStop'] == [[1], [2], [3], [4]]
    beats = [i for i, n in enumerate(names(env)) if n == '/getVersion']
    assert beats[-1] > names(env).index('/softStop')                         # the heartbeat went on meanwhile
    assert env.page.evaluate("Session.active") is False


def test_end_reports_motors_that_do_not_stop(make_env):
    env = make_env('STEP400', stop_time=60, **FW24).open().connect()
    env.page.evaluate("Session.start(); Session.willMove(1); void sendOsc('/run', 'if', [1, 1000])")
    assert env.page.evaluate("Session.end()") == {'stopped': False}


@pytest.mark.timing
@pytest.mark.parametrize('dec,hard,stopped,low,high', [(150, False, True, 3500, 6500),        # slows down for 4.3 s: 3 s would not do
                                                       (20, False, False, 14500, 16000),      # 32 s: given up after 15 s
                                                       (20, True, False, 2800, 4000)])
def test_the_wait_follows_the_deceleration(make_env, dec, hard, stopped, low, high):
    env = make_env('STEP400', **FW24)
    sp = env.board.cfg['speedProfile']
    sp['dec'][2], sp['acc'][2], sp['maxSpeed'][2] = dec, 5000, 650
    env.board.load_running()
    env.open().connect()
    env.page.evaluate("Session.start(); Session.willMove(3); void sendOsc('/run', 'if', [3, 650])")
    assert poll_until(lambda: env.board.motors[2]['vel'] == 650)
    ms, ok = env.page.evaluate(END % ('{ hard: true }' if hard else ''))
    print(f'{ms:.0f} ms')
    assert ok is stopped and low <= ms <= high
    assert env.board.link_stops == []                                        # the heartbeat went on


def test_a_first_answer_from_before_the_stop_is_not_enough(env400):
    env = env400.open()
    res = env.page.evaluate("""(async () => {
        gate.state = 'ready'; writer = { desiredSize: 1 }; let asked = 0;
        const say = s => deliverOsc({ address: '/status', types: 'ii', args: [1, s] });
        window.sendBytes = async b => { if (new TextDecoder().decode(b).includes('/getSpeed')) return; if (++asked === 1) say(0b0000010); else say(asked < 5 ? 0b1100010 : 0b0000010); };
        const ok = await stopMotors([1]); writer = null; gate.state = 'none'; return [ok, asked]; })()""")
    assert res == [True, 6]                  # the old answer, running x 3 , stopped x 2


def test_a_status_that_was_asked_for_before_the_start_does_not_count(tab):
    env = tab(**FW24).open().connect()
    env.page.evaluate("Monitor.pause(1e9)")
    time.sleep(0.2)
    res = env.page.evaluate("""(async () => {
        const wait = ms => new Promise(f => setTimeout(f, ms)), out = [];
        const standing = () => deliverOsc({ address: '/statusList', types: 'iiii', args: Array(4).fill(0b1110011000000011) });
        Monitor._waiting = performance.now();            // a poll is on its way
        await wait(5);
        Session.start(); Session.willMove(1);
        await wait(100); standing(); out.push(sessionMoves());
        Monitor._waiting = performance.now(); standing(); out.push(sessionMoves());
        return out; })()""")
    assert res == [True, False]


@pytest.mark.parametrize('button', ['#btn-connect', 'reboot'])
def test_disconnect_and_reboot_stop_the_motors_first(make_env, button):
    env = make_env('STEP400', stop_time=0.4, **FW24).open().connect()
    env.page.evaluate("Session.start(); Session.willMove(3); void sendOsc('/run', 'if', [3, 1000])")
    assert poll_until(lambda: '/run' in names(env))
    if button == 'reboot':
        env.expect_unplug()
        env.page.evaluate("void cmdReboot()")
        env.wait_status('Board rebooted')
    else:
        env.page.click(button)
        env.wait_status('Disconnected')
    assert ['/softStop', [3]] in [list(f[1:]) for f in env.board.frames]
    assert env.board.link_stops == []                                        # it stood before the port was closed
    env.connect() if button != 'reboot' else None


def test_start_needs_the_gate_and_does_not_start_twice(make_env):
    env = make_env('STEP400', stop_time=0.3, **FW24).open()
    assert env.page.evaluate("Session.start()") is False
    env.connect()
    assert env.page.evaluate("[Session.start(), Session.start()]") == [True, True]
    env.page.evaluate("Session.willMove(1); void Session.end()")
    assert env.page.evaluate("Session.start()") is False                     # still stopping
    env.page.wait_for_function("!Session.active")
    assert env.page.evaluate("Session.start()") is True


# ------------------------------------------------------------------ the fake board itself: checkSerialLink()
def turn(env):
    env.page.evaluate("sendOsc('/run', 'if', [1, 200])")
    assert poll_until(lambda: env.board.motors[0]['vel'] == 200)


def raw(env, data):
    env.page.evaluate("b => sendBytes(Uint8Array.from(b))", list(data))


def stop_during_a_save(make_env):
    """Why the page stops the motors before `{`: a frame in there is a part of the JSON. The board then stops them
    itself after 1 s, in the middle of the wait."""
    env = make_env('STEP400', brace_timeout=2.0, **FW24).open().connect()
    turn(env)
    t = time.time()
    raw(env, b'{"information":{')
    env.page.evaluate("sendOsc('/softStop', 'i', [1])")
    time.sleep(0.5)
    assert '/softStop' not in names(env) and env.board.motors[0]['vel'] == 200
    assert poll_until(lambda: env.board.link_stops, 10)
    dt = time.time() - t
    # the last frame was up to 0.25 s before t
    assert dt >= 0.7 and env.board.link_stops[0][1:] == ([1], 'timeout')
    return env, dt


def test_fake_board_takes_no_stop_while_it_waits_for_the_rest_of_a_save(make_env):
    env, _ = stop_during_a_save(make_env)
    assert poll_until(lambda: env.board.motors[0]['motorStatus'] == 0)


@pytest.mark.timing
def test_fake_board_stops_the_motors_in_time_during_a_save(make_env):
    assert stop_during_a_save(make_env)[1] < 1.8


@pytest.mark.parametrize('kept,data', [(True, slip(osc('/noSuchCommand'))), (False, slip(b'/run')), (False, b'G')])
def test_fake_board_only_a_valid_message_keeps_the_motors_turning(make_env, kept, data):
    env = make_env('STEP400', delay_G=0, **FW24).open().connect()
    env.page.evaluate("Monitor.pause(1e9)")                                  # its frames would keep them turning
    time.sleep(0.2)
    turn(env)
    end = time.time() + 1.6
    while time.time() < end and not (data == b'G'):
        raw(env, data)
        time.sleep(0.2)
    if data == b'G':                                     # it counts again from the end of the reply: once, not for ever
        raw(env, data)
        time.sleep(1.5)
    assert (env.board.link_stops == []) is kept
