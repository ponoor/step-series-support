"""The Servo tab: the start and the end, the target, the gains, and the step response. The fake board moves to a target
with the speed profile (it has no PID)."""
import pytest

from osc_util import tab  # noqa: F401
from testlib import poll_until

FW24 = dict(fw=(2, 4, 0))


def opened(env):
    env.open().connect()
    env.page.click('#tab-servo')
    env.page.wait_for_function("Monitor.fresh(1) && Poll.rate >= 0")
    env.page.wait_for_selector('#btn-servo-enable')
    return env


@pytest.fixture
def servo(tab):
    return lambda product='STEP400', **k: opened(tab(product, **{**FW24, **k}))


def sent(env, address):
    return [args for _, a, args in list(env.board.frames) if a == address]


def test_tab_opens_without_errors(servo):
    env = servo()
    assert env.page.locator('#pane-servo').is_visible()
    assert env.page.locator('#btn-servo-enable').is_enabled()


def enable(env, answers=(True,)):
    env.dialogs.answers += list(answers)
    env.page.click('#btn-servo-enable')
    assert poll_until(lambda: env.board.motors[env.page.evaluate('Servo.id') - 1]['isServoMode'])


def test_enable_and_disable(servo):
    env = servo()
    enable(env)
    assert env.page.evaluate('Servo.on.has(1)')
    assert env.page.evaluate('sessionMoves()')                    # a standing servo motor is alive for the heartbeat
    env.page.click('#btn-servo-enable')
    assert poll_until(lambda: not env.board.motors[0]['isServoMode'])
    assert not env.page.evaluate('Servo.on.has(1)')


def test_refused_enable_is_not_tracked(servo):
    env = servo()
    env.dialogs.answers += [False]
    env.page.click('#btn-servo-enable')
    env.page.wait_for_timeout(300)
    assert not env.board.motors[0]['isServoMode'] and not env.page.evaluate('Servo.on.has(1)')


def test_target_and_jump(servo):
    env = servo()
    enable(env)
    env.page.fill('#servo-jump', '1600')
    env.page.click('#btn-servo-plus')
    assert poll_until(lambda: env.board.motors[0]['pos'] == 1600)
    assert sent(env, '/setTargetPosition')[-1][:2] == [1, 1600]
    env.page.fill('#servo-target', '-800')
    env.page.click('#btn-servo-go')
    assert poll_until(lambda: env.board.motors[0]['pos'] == -800)
    assert poll_until(lambda: env.page.inner_text('#sv-error').strip() in ('0', '0 (0.00 rev)') or
                      env.page.inner_text('#sv-error').startswith('0'))


def test_target_out_of_range_is_not_sent(servo):
    env = servo()
    enable(env)
    n = len(sent(env, '/setTargetPosition'))
    env.page.fill('#servo-target', '99999999')
    env.page.click('#btn-servo-go')
    env.page.wait_for_timeout(300)
    assert len(sent(env, '/setTargetPosition')) == n
    assert env.page.locator('#servo-target').get_attribute('aria-invalid') == 'true'


def test_gains_send_and_reflect(servo):
    env = servo()
    enable(env)
    env.page.fill('#sg-kP', '0.5')
    env.page.click('#btn-servo-send')
    assert poll_until(lambda: sent(env, '/setServoParam'))
    assert sent(env, '/setServoParam')[-1][:2] == [1, pytest.approx(0.5)]
    env.page.click('#btn-servo-reflect')
    assert poll_until(lambda: env.page.evaluate("configFields.value('servoMode.kP', 1)") == 0.5)


def test_step_response_recorded(servo):
    env = servo()
    enable(env)
    env.page.fill('#servo-delta', '1600')
    env.page.fill('#servo-dur', '1.5')
    env.page.click('#btn-servo-step')
    assert poll_until(lambda: env.page.evaluate('Servo.traces.length') == 1, timeout=10)
    assert env.page.inner_text('#sm-rise').strip() != '—'


ANALYSE = """([tau, over]) => {
  const d = 6400, s = [];
  for (let t = -250; t <= 3000; t += 5) {
    let e = t < 0 ? 0 : d * Math.exp(-t / tau) * (over ? Math.cos(t / 40) : 1);
    s.push({ t, y: t < 0 ? 0 : d - e });
  }
  return stepMetrics(s, d);
}"""


def test_metrics_of_a_smooth_response(servo):
    env = servo()
    m = env.page.evaluate(ANALYSE, [120, 0])
    assert m['overshoot'] < 1 and 100 < m['tau'] < 140 and m['settle'] and m['oscillation'] == 0
    assert env.page.evaluate('stepHint', m) == ''


def test_metrics_of_a_swinging_response(servo):
    env = servo()
    m = env.page.evaluate(ANALYSE, [600, 1])
    assert m['overshoot'] > 10 and m['oscillation'] > 0
    assert env.page.evaluate('stepHint', m).startswith('servo.hint.')


def test_motor_picker_lists_the_motors_and_switches(servo):
    env = servo('STEP800')
    assert env.page.locator('#servo-motor option').count() == 8
    env.page.select_option('#servo-motor', '7')
    assert env.page.evaluate('Servo.id') == 7
    enable(env)
    assert env.board.motors[6]['isServoMode'] and not env.board.motors[0]['isServoMode']


def test_pause_freezes_the_graphs(servo):
    env = servo()
    enable(env)
    env.page.click('#btn-servo-pause')
    assert env.page.evaluate('Servo.frozen') is not None
    env.page.wait_for_timeout(300)
    a = env.page.inner_html('#servo-chart')
    env.page.wait_for_timeout(500)
    assert env.page.inner_html('#servo-chart') == a
    assert env.page.inner_text('#btn-servo-pause') == 'Resume graphs'
    env.page.click('#btn-servo-pause')
    assert env.page.evaluate('Servo.frozen') is None
