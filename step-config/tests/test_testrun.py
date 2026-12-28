"""The Test run tab, the stop buttons of the header, and the log. The fake board follows the speed profile."""
import re
import time

import pytest
from playwright.sync_api import expect

from osc_util import tab  # noqa: F401
from testlib import make_card, poll_until

FW24 = dict(fw=(2, 4, 0))
HIDE = """h => { Object.defineProperty(document, 'hidden', { value: h, configurable: true });
  document.dispatchEvent(new Event('visibilitychange')); }"""


def opened(env):
    env.open().connect()
    env.page.click('#tab-testrun')
    env.page.wait_for_function("Monitor.fresh(1) && Monitor.motors.every(m => m.profile && m.stepMode !== undefined)")
    return env


@pytest.fixture
def run(tab):
    return lambda product='STEP400', **k: opened(tab(product, **{**FW24, **k}))


@pytest.fixture
def run1(make_env):                    # Chromium only
    return lambda product='STEP400', **k: opened(make_env(product, **{**FW24, **k}))


def cmds(env, *also):
    """What was sent, without the polling and the heartbeat."""
    return [(a, args) for _, a, args in list(env.board.frames) if not a.startswith('/get') or a in also]


def turning(env, n):
    return env.board.motors[n - 1]['motorStatus'] != 0


def select(env, n):
    env.page.click(f'.mot-row[data-id="{n}"]')


def hold(env, button='#btn-jog-cw'):
    env.page.locator(button).scroll_into_view_if_needed()
    env.page.hover(button)
    env.page.mouse.down()


# ------------------------------------------------------------------ emergency stop
@pytest.mark.parametrize('how', ['button', 'space'])
def test_emergency_stop(run, how):
    env = run()
    env.page.click('#btn-run')
    assert poll_until(lambda: env.board.motors[0]['motorStatus'] == 3)
    expect(env.page.locator('#running-tag')).to_be_visible()
    if how == 'button':
        env.page.click('#btn-estop')
    else:
        env.page.keyboard.press('Space')                                     # the focus is still on Run
    env.wait_status('All motors have stopped')
    assert cmds(env) == [('/run', [1, 200.0]), ('/hardStop', [1])]           # no /softStop after it, and no second /run
    assert [m['HiZ'] for m in env.board.motors] == [False, True, True, True]
    assert not turning(env, 1)
    assert env.page.evaluate("Session.inUse") is False
    expect(env.page.locator('#running-tag')).to_be_hidden()


def stops(env):
    return [args for a, args in cmds(env) if a == '/hardStop']


def turn_by_another_host(env, *ids, speed=200.0):
    for n in ids:
        env.board.motors[n - 1].update(HiZ=False, goal=('speed', speed))


@pytest.mark.parametrize('product', ['STEP400', 'STEP800'])
def test_emergency_stop_leaves_resting_motors_off(run, product):
    """To those that turn (also by another host) and those that hold; not to those in HiZ."""
    env = run(product)
    n = env.board.n
    turn_by_another_host(env, n)
    env.board.motors[1]['HiZ'] = False                                       # stands, energized
    env.page.wait_for_function("n => Monitor.motors[n - 1].status.motion && !Monitor.motors[1].status.hiz", arg=n)
    env.page.click('#btn-estop')
    env.wait_status('All motors have stopped')
    assert cmds(env) == [('/hardStop', [2]), ('/hardStop', [n])]
    assert not turning(env, n)
    assert [m['HiZ'] for m in env.board.motors] == [i not in (2, n) for i in range(1, n + 1)]


def test_emergency_stop_with_all_motors_off_sends_nothing(run1):
    env = run1()
    env.page.click('#btn-estop')
    env.wait_status('All motors have stopped')
    assert cmds(env) == []


@pytest.mark.parametrize('why', ['no answer', 'one motor unknown'])
def test_emergency_stop_with_an_old_status_goes_to_all(run, why):
    env = run()
    turn_by_another_host(env, 3)
    if why == 'no answer':
        env.page.evaluate("Monitor.pause(1e9)")
        time.sleep(0.4)
    else:
        env.page.evaluate("Monitor.pause(1e9)")
        time.sleep(0.2)                                                      # an answer may still be on its way
        env.page.evaluate("Monitor.motors.forEach(m => { m.statusAt = performance.now(); }); Monitor.motors[1].status = undefined")
    env.page.click('#btn-estop')
    env.wait_status('All motors have stopped')
    assert cmds(env) == [('/hardStop', [255])] and not turning(env, 3)


def test_emergency_stop_of_a_motor_that_was_just_started(run1):
    """The last status is from before the start."""
    env = run1()
    env.page.evaluate("Monitor.pause(1e9); Monitor.motors.forEach(m => { m.statusAt = performance.now(); });"
                      "sendMotion('/run', 'if', [2, 200]); emergencyStop()")
    env.wait_status('All motors have stopped')
    assert cmds(env) == [('/run', [2, 200.0]), ('/hardStop', [2])] and not turning(env, 2)


def test_emergency_stop_of_a_motor_another_host_has_just_started(run1):
    env = run1()
    env.page.evaluate("Monitor.pause(1e9)")
    time.sleep(0.2)
    turn_by_another_host(env, 3)
    env.page.evaluate("Monitor.motors.forEach(m => { m.statusAt = performance.now(); }); void emergencyStop()")
    env.wait_status('All motors have stopped')
    assert cmds(env) == [('/hardStop', [3])] and not turning(env, 3)


def test_space_twice_does_not_start_the_motor_again(run):
    env = run()
    env.page.focus('#btn-run')
    env.page.keyboard.press('Enter')
    assert poll_until(lambda: turning(env, 1))
    env.page.keyboard.press('Space')
    env.page.keyboard.press('Space')
    time.sleep(1.2)
    env.page.keyboard.press('Space')
    time.sleep(0.3)
    assert [c[0] for c in cmds(env)] == ['/run'] + ['/hardStop'] * 3


def test_space_in_a_field_is_typed_and_in_other_tabs_it_stops(run):
    env = run()
    env.page.click('#btn-run')
    env.page.click('#tab-config')
    expect(env.page.locator('#bi-cfgname')).to_be_visible()
    env.page.focus('#bi-cfgname')
    env.page.keyboard.press('Space')
    time.sleep(0.2)
    assert [c[0] for c in cmds(env)] == ['/run'] and env.val('#bi-cfgname').endswith(' ')
    env.page.evaluate("document.activeElement.blur()")
    env.page.keyboard.press('Space')
    assert poll_until(lambda: stops(env) and not turning(env, 1))


def test_space_stops_while_a_question_is_open(run):
    """The dialog covers the emergency stop button, and has the focus."""
    env = run(card=make_card('STEP400'))
    env.page.click('#btn-run')
    assert poll_until(lambda: turning(env, 1))
    env.page.click('#btn-save')
    dlg = env.page.locator('dialog.dlg')
    expect(dlg).to_be_visible()
    env.page.keyboard.press('Space')
    assert poll_until(lambda: stops(env) and not turning(env, 1))
    expect(dlg).to_be_visible()                                              # and it answered nothing
    dlg.evaluate("d => { d.dataset.answered = 1; }")
    dlg.locator('button').first.click()
    assert 'F' not in env.board.commands


def test_space_works_as_usual_on_a_button_of_config_while_nothing_runs(run):
    env = run()
    env.page.click('#tab-config')
    expect(env.page.locator('#pane-config')).to_be_visible()
    env.page.focus('#btn-poll')
    env.page.keyboard.press('Space')
    env.page.wait_for_function('isPolling')
    assert cmds(env) == []


@pytest.mark.parametrize('name', ['config', 'commands'])
def test_space_elsewhere_is_not_a_stop_while_nothing_runs(run, name):
    env = run()
    env.page.click(f'#tab-{name}')
    expect(env.page.locator(f'#pane-{name}')).to_be_visible()
    env.page.evaluate("document.activeElement.blur(); window.__p = []; addEventListener('keydown', e => __p.push(e.defaultPrevented))")
    env.page.keyboard.press('Space')
    time.sleep(0.3)
    assert cmds(env) == [] and env.page.evaluate('__p') == [False]           # the browser may scroll


def test_space_in_config_stops_a_motor_of_another_host(run):
    env = run()
    turn_by_another_host(env, 3)
    expect(env.page.locator('#running-tag')).to_be_visible()
    env.page.click('#tab-config')
    time.sleep(3)                                                            # still asked for, though not of the session
    expect(env.page.locator('#running-tag')).to_be_visible()
    env.page.focus('#btn-poll')
    env.page.keyboard.press('Space')
    assert poll_until(lambda: stops(env) and not turning(env, 3))
    assert env.page.evaluate('isPolling') is False                           # the button was not pressed
    expect(env.page.locator('#running-tag')).to_be_hidden()


@pytest.mark.parametrize('button,address,hiz', [('#btn-soft-stop-all', '/softStop', False), ('#btn-hard-hiz-all', '/hardHiZ', True)])
def test_the_other_buttons_of_the_header(run, button, address, hiz):
    env = run()
    select(env, 255)
    env.page.click('#btn-run')
    assert poll_until(lambda: turning(env, 4))
    env.page.click('#tab-commands')                                          # they are in every tab
    env.page.click(button)
    assert poll_until(lambda: not any(turning(env, n) for n in range(1, 5)))
    assert cmds(env)[-1] == (address, [255])
    assert [m['HiZ'] for m in env.board.motors] == [hiz] * 4


# ------------------------------------------------------------------ the gate
@pytest.mark.parametrize('kw,open_', [
    (dict(fw=(2, 4, 0)), True), (dict(fw=(2, 5, 0), osc_serial=2), True), (dict(fw=(2, 3, 0)), False),
    (dict(fw=(2, 4, 0), osc_serial=0), False), (dict(fw=(2, 3, 0), board_patch={'oscSerial': 1}), False)])
def test_stop_buttons_and_tab_follow_the_gate(tab, kw, open_):
    env = tab(**kw).open()
    bar = env.page.locator('#stop-bar')
    expect(bar).to_be_hidden()
    env.connect()
    assert bar.is_visible() is open_
    env.page.click('#tab-testrun')
    assert env.page.evaluate("document.getElementById('testrun-body').inert") is not open_
    env.page.click('#btn-connect')
    env.wait_status('Disconnected')
    expect(bar).to_be_hidden()


def test_firmware_2_3_0_gets_no_byte_of_a_frame(tab):
    """The bytes are looked at, not only what the board made of them."""
    env = tab(fw=(2, 3, 0)).open().connect()
    for name in ('testrun', 'commands', 'config', 'testrun'):
        env.page.click(f'#tab-{name}')
        env.page.keyboard.press('Space')
        env.page.keyboard.press('Enter')
    env.page.evaluate("""() => { for (const b of document.querySelectorAll('#stop-bar button, #testrun-body button')) b.click();
        for (const b of document.querySelectorAll('.jog')) Jog.start(b, 'key'); emergencyStop(); }""")
    env.page.evaluate(HIDE, True)
    time.sleep(0.6)
    assert b''.join(e['data'] for e in env.backend.since(0, 'tx')) == b'G'


# ------------------------------------------------------------------ jog
@pytest.mark.parametrize('end', ['release', 'leave', 'cancel', 'blur', 'background', 'tab'])
def test_jog_turns_while_it_is_held(run, end):
    env = run()
    select(env, 2)
    hold(env)
    assert poll_until(lambda: env.board.motors[1]['motorStatus'] == 3)
    assert env.board.motors[1]['vel'] == 200
    if end == 'release':
        env.page.mouse.up()
    elif end == 'leave':
        env.page.mouse.move(5, 300)
    elif end == 'cancel':
        env.page.dispatch_event('#btn-jog-cw', 'pointercancel')
    elif end == 'blur':
        env.page.evaluate("window.dispatchEvent(new Event('blur'))")
    elif end == 'background':
        env.page.evaluate(HIDE, True)
    else:
        env.page.evaluate("location.hash = '#config'")
    assert poll_until(lambda: not turning(env, 2))
    env.page.mouse.up()
    time.sleep(0.2)
    assert cmds(env) == [('/run', [2, 200.0]), ('/softStop', [2])]           # one of each
    assert env.board.motors[1]['HiZ'] is False and env.board.link_stops == []


@pytest.mark.parametrize('key', ['Space', 'Enter'])
def test_jog_with_the_keyboard(run, key):
    env = run()
    env.page.focus('#btn-jog-ccw')
    env.page.keyboard.down(key)
    env.page.keyboard.down(key)                                              # the key repeats
    assert poll_until(lambda: env.board.motors[0]['vel'] == -200)
    env.page.keyboard.up(key)
    assert poll_until(lambda: not turning(env, 1))
    assert cmds(env) == [('/run', [1, -200.0]), ('/softStop', [1])]


def test_keyboard_jog_stops_when_the_focus_leaves(run1):
    env = run1()
    env.page.focus('#btn-jog-cw')
    env.page.keyboard.down('Enter')
    assert poll_until(lambda: turning(env, 1))
    env.page.focus('#jog-speed')
    env.page.keyboard.up('Enter')
    assert poll_until(lambda: cmds(env)[-1] == ('/softStop', [1]))


def test_space_while_the_mouse_jogs_is_the_emergency_stop(run):
    env = run()
    hold(env)
    assert poll_until(lambda: turning(env, 1))
    env.page.keyboard.press('Space')
    env.wait_status('All motors have stopped')
    env.page.mouse.up()
    time.sleep(0.2)
    assert cmds(env) == [('/run', [1, 200.0]), ('/hardStop', [1])]


def test_no_jog_for_all(run1):
    env = run1()
    select(env, 255)
    expect(env.page.locator('#btn-jog-cw')).to_be_disabled()
    expect(env.page.locator('#jog-note')).to_be_visible()


# ------------------------------------------------------------------ run, move, goTo
def test_run_change_the_speed_and_stop(run):
    env = run()
    select(env, 3)
    env.page.click('#btn-run')
    assert poll_until(lambda: env.board.motors[2]['vel'] == 200)
    expect(env.page.locator('#st-speed')).to_have_text('200.0 step/s')
    expect(env.page.locator('#st-state')).to_have_text('Running (constant speed)')
    env.page.fill('#run-speed', '350.5')
    env.page.select_option('#run-dir', '0')
    env.page.click('#btn-run')
    assert poll_until(lambda: env.board.motors[2]['vel'] == -350.5)
    env.page.click('#btn-run-stop')
    expect(env.page.locator('#st-state')).to_have_text('Stopped')
    assert cmds(env) == [('/run', [3, 200.0]), ('/run', [3, -350.5]), ('/softStop', [3])]
    # the position on the page is the one of the board
    want = env.board.motors[2]['position']
    env.page.wait_for_function("p => Monitor.motors[2].position === p", arg=want)
    expect(env.page.locator('#st-position')).to_have_text(f'{want:,}')


def test_relative_and_absolute_moves(run):
    env = run()
    m = env.board.motors[0]
    env.page.fill('#move-steps', '6400')
    env.page.click('#btn-move-plus')
    assert poll_until(lambda: m['position'] == 6400 and not turning(env, 1))
    env.page.wait_for_function("Monitor.motors[0].position === 6400 && Monitor.motors[0].status.motion === 0")
    env.page.click('#btn-move-minus')
    assert poll_until(lambda: m['position'] == 0 and not turning(env, 1))
    env.page.wait_for_function("Monitor.motors[0].position === 0 && Monitor.motors[0].status.motion === 0")
    env.page.fill('#goto-pos', '-1000')
    env.page.click('#btn-goto')
    assert poll_until(lambda: m['position'] == -1000 and not turning(env, 1))
    assert cmds(env) == [('/move', [1, 6400]), ('/move', [1, -6400]), ('/goTo', [1, -1000])]


def test_goto_in_a_direction(run1):
    env = run1()
    env.page.fill('#goto-pos', '500')
    env.page.select_option('#goto-dir', '1')
    env.page.click('#btn-goto')
    assert poll_until(lambda: env.board.motors[0]['position'] == 500)
    assert cmds(env) == [('/goToDir', [1, 1, 500])]
    env.page.wait_for_function("Monitor.motors[0].position === 500")
    env.page.fill('#goto-pos', '600')                                        # 100 steps up, or once around the ring
    env.page.select_option('#goto-dir', '0')
    env.page.click('#btn-goto')
    assert re.match(r'Motor 1 would move 4,194,204 steps, above the limit \(25,600\)', env.page.inner_text('#goto-pos-err'))
    assert len(cmds(env)) == 1


@pytest.mark.parametrize('button,address,hiz', [('softStop', '/softStop', False), ('hardStop', '/hardStop', False),
                                                ('softHiZ', '/softHiZ', True), ('hardHiZ', '/hardHiZ', True)])
def test_the_four_stops(run1, button, address, hiz):
    env = run1('STEP800')
    select(env, 8)
    env.page.click('#btn-run')
    expect(env.page.locator('#st-state')).to_contain_text('Running')
    env.page.click('#btn-' + button)
    expect(env.page.locator('#st-state')).to_have_text('HiZ' if hiz else 'Stopped')
    assert cmds(env)[-1] == (address, [8]) and env.board.motors[7]['HiZ'] is hiz


@pytest.mark.parametrize('product,n', [('STEP400', 4), ('STEP800', 8)])
def test_all_motors(run, product, n):
    env = run(product)
    assert env.page.locator('.mot-row').count() == n + 1
    select(env, 255)
    env.page.click('#btn-run')
    expect(env.page.locator('#st-state')).to_have_text(f'{n} running, 0 stopped, 0 HiZ')
    env.page.click('#btn-softStop')
    expect(env.page.locator('#st-state')).to_have_text(f'0 running, {n} stopped, 0 HiZ')
    env.page.click('#btn-move-plus')
    assert poll_until(lambda: turning(env, n))
    assert cmds(env) == [('/run', [255, 200.0]), ('/softStop', [255]), ('/move', [255, 3200])]


# ------------------------------------------------------------------ limits
@pytest.mark.parametrize('field,value,button,text', [
    ('#run-speed', '651', '#btn-run', '651 is above the limit (650)'), ('#run-speed', '-5', '#btn-run', ''),
    ('#run-speed', '', '#btn-run', ''), ('#run-speed', '1e9', '#btn-run', ''),
    ('#move-steps', '25601', '#btn-move-plus', '25601 is above the limit (25600)'), ('#move-steps', '1.5', '#btn-move-minus', ''),
    ('#goto-pos', '25601', '#btn-goto', 'Motor 1 would move 25,601 steps, above the limit (25,600)'),
    ('#goto-pos', '2097152', '#btn-goto', ''), ('#lim-speed', '', '#btn-run', ''), ('#lim-speed', '0', '#btn-move-plus', '')])
def test_a_value_above_the_limit_is_not_sent(run, field, value, button, text):
    env = run()
    env.page.fill(field, value)
    env.page.click(button)
    time.sleep(0.2)
    assert cmds(env) == []
    assert env.page.get_attribute(field, 'aria-invalid') == 'true'
    err = env.page.inner_text(field + '-err')
    assert err and text in err
    assert env.page.evaluate("Session.active") is False


def test_jog_above_the_limit_is_not_sent(run):
    env = run()
    env.page.fill('#jog-speed', '700')
    hold(env)
    time.sleep(0.2)
    env.page.mouse.up()
    assert cmds(env) == [] and env.page.inner_text('#jog-speed-err') == '700 is above the limit (650)'


def test_limits_can_be_changed_for_the_connection(run1):
    env = run1()
    env.page.fill('#lim-speed', '20000')                                     # more than the board can do
    assert env.page.get_attribute('#lim-speed', 'aria-invalid') == 'true'
    env.page.fill('#lim-speed', '900')
    env.page.fill('#run-speed', '800')
    env.page.click('#btn-run')
    assert poll_until(lambda: cmds(env) == [('/run', [1, 800.0])])
    env.page.click('#btn-connect')
    env.wait_status('Disconnected')
    env.connect()
    assert env.val('#lim-speed') == '650'


def test_the_move_limit_follows_the_step_mode(make_env):
    env = make_env('STEP400', **FW24)
    env.board.cfg['driverSettings']['stepMode'] = [7, 4, 7, 7]
    env.board.load_running()
    opened(env)
    env.page.wait_for_function("document.getElementById('lim-move').value === '3200'")      # 200 steps x 16
    assert env.val('#move-steps') == '400'


def test_moves_look_at_the_speed_profile(make_env):
    env = make_env('STEP400', **FW24)
    env.board.cfg['speedProfile']['maxSpeed'][1] = 5000
    env.board.load_running()
    opened(env)
    select(env, 255)
    env.page.click('#btn-move-plus')
    assert 'Motor 2 moves at the max speed of its speed profile (5005 step/s), above the limit (650)' in env.page.inner_text('#move-steps-err')
    assert cmds(env) == []


# ------------------------------------------------------------------ refused commands, alarms
def test_a_refused_command_is_shown(run):
    env = run()
    env.board.brake_state = [0, 2, 2, 0]
    env.page.click('#btn-run')
    note = env.page.locator('#run-refused')
    expect(note).to_be_visible()
    assert '/run was refused (Motor 1)' in note.inner_text() and 'The brake is engaged' in note.inner_text()
    expect(env.page.locator('#pane-testrun .log-error .log-address')).to_have_text('/error/command')
    assert env.page.evaluate("Session.motors.size") == 0                     # nothing to stop
    select(env, 255)
    expect(note).to_be_hidden()
    env.page.click('#btn-run')
    expect(note).to_contain_text('/run was refused (Motor 1, Motor 4)')
    assert env.page.evaluate("[...Session.motors.keys()]") == [2, 3]


def test_a_move_of_a_turning_motor_and_the_servo_mode(run):
    env = run()
    env.page.click('#btn-run')
    assert poll_until(lambda: turning(env, 1))
    env.page.click('#btn-move-plus')
    note = env.page.locator('#run-refused')
    expect(note).to_contain_text('/move was refused (Motor 1)')
    expect(note).to_contain_text('CommandIgnored')
    assert env.page.evaluate("Session.motors.has(1)")                        # it still turns: it has to be stopped
    env.board.motors[1]['isServoMode'] = True
    select(env, 2)
    env.page.click('#btn-run')
    expect(note).to_contain_text('/run was refused (Motor 2)')
    expect(note).to_contain_text('InServoMode')
    env.page.click('#btn-end-session')
    env.wait_status('All motors have stopped')
    assert [c for c in cmds(env) if c[0] == '/softStop'] == [('/softStop', [1])]       # not to the servo


@pytest.mark.parametrize('product', ['STEP400', 'STEP800'])
@pytest.mark.parametrize('flag,value,text', [('ocd', True, 'Overcurrent'), ('stall', True, 'Stall'), ('uvlo', True, 'Low motor voltage'),
                                             ('thermalStatus', 1, 'Temperature warning'), ('thermalStatus', 3, 'driver shut down')])
def test_alarms(run1, product, flag, value, text):
    env = run1(product)
    expect(env.page.locator('#st-alarms')).to_have_text('None')
    before = env.board.motors[0][flag]
    env.board.motors[0][flag] = value
    expect(env.page.locator('#st-alarms')).to_contain_text(text)
    expect(env.page.locator('.mot-row[data-id="1"]')).to_contain_text('Alarm')
    env.board.motors[0][flag] = before
    if flag in ('ocd', 'stall'):                                             # these stay until they are cleared
        time.sleep(0.3)
        expect(env.page.locator('#st-alarms')).to_contain_text(text)
        env.page.click('#btn-clear-alarms')
    expect(env.page.locator('#st-alarms')).to_have_text('None')


# ------------------------------------------------------------------ polling
def rate(env, address, s=1.5):
    n = len(env.board.frames)
    time.sleep(s)
    return sum(f[1] == address for f in env.board.frames[n:]) / s


@pytest.mark.timing
def test_polling(run):
    env = run()
    r = rate(env, '/getStatusList')
    print(f'{r:.1f} polls/s')
    assert 7 <= r <= 11
    assert env.page.evaluate("msgLog.entries.length") == 0                   # not in the log
    env.page.click('#tab-config')
    time.sleep(0.1)
    n = len(env.board.frames)
    r = rate(env, '/getStatusList', 2)                                       # also while nothing runs
    print(f'{r:.1f} polls/s in Config')
    assert 3.5 <= r <= 5.5 and {f[1] for f in env.board.frames[n:]} == {'/getStatusList'}
    env.page.evaluate(HIDE, True)
    time.sleep(0.2)
    assert 0.3 <= rate(env, '/getStatusList', 3) <= 1.4                      # nothing runs: also in the background
    env.page.evaluate(HIDE, False)
    env.page.click('#tab-testrun')
    env.page.click('#btn-run')
    env.page.click('#tab-config')
    env.page.evaluate(HIDE, True)
    n = len(env.board.frames)
    time.sleep(3)
    seen = [f[1] for f in env.board.frames[n:]]
    assert 2 <= seen.count('/getStatusList') <= 4 and seen.count('/getVersion') >= 10      # the heartbeat goes on
    assert env.board.link_stops == [] and turning(env, 1)


@pytest.mark.parametrize('product', ['STEP400', 'STEP800'])
@pytest.mark.parametrize('name', ['config', 'commands'])
def test_a_motor_of_another_host_is_seen_and_stopped_from_another_tab(tab, product, name):
    """The Test run tab was never opened. The emergency stop knows which motors rest."""
    env = tab(product, **FW24).open().connect()
    env.page.click(f'#tab-{name}')
    time.sleep(0.5)
    turn_by_another_host(env, 3)
    expect(env.page.locator('#running-tag')).to_be_visible(timeout=10000)
    env.page.evaluate("document.activeElement.blur()")
    env.page.keyboard.press('Space')
    env.wait_status('All motors have stopped')
    assert cmds(env) == [('/hardStop', [3])]
    assert [m['HiZ'] for m in env.board.motors] == [i != 2 for i in range(env.board.n)]
    env.board.motors[2]['HiZ'] = True
    env.page.wait_for_function('Monitor.motors[2].status.hiz')
    env.page.click('#btn-estop')                                             # all rest: nothing is sent
    time.sleep(0.5)
    assert len(cmds(env)) == 1


@pytest.mark.timing
@pytest.mark.parametrize('product', ['STEP400', 'STEP800'])
@pytest.mark.parametrize('name', ['config', 'commands'])
def test_a_motor_of_another_host_is_seen_within_a_second(tab, product, name):
    env = tab(product, **FW24).open().connect()
    env.page.click(f'#tab-{name}')
    time.sleep(0.5)
    # timed in the page: a look from outside takes long while other tests run
    env.page.evaluate("""() => { const tag = document.getElementById('running-tag');
        new MutationObserver(() => { if (!tag.hidden) window.__seen ??= Date.now(); }).observe(tag, { attributes: true }); }""")
    t = time.time() * 1000
    turn_by_another_host(env, 3)
    expect(env.page.locator('#running-tag')).to_be_visible()
    ms = env.page.evaluate('window.__seen') - t
    print(f'seen after {ms:.0f} ms')
    assert ms < 1000


@pytest.mark.timing
def test_the_status_never_gets_too_old_in_config(tab):
    env = tab(**FW24).open().connect()
    time.sleep(0.5)
    ages = env.page.evaluate("""new Promise(done => { const ages = [], id = setInterval(() => {
        ages.push(performance.now() - Math.min(...Monitor.motors.map(m => m.statusAt)));
        if (ages.length === 200) { clearInterval(id); done(ages); } }, 15); })""")
    print(f'oldest status in 3 s: {max(ages):.0f} ms')
    assert sum(a > 300 for a in ages) <= 2                                   # this computer may stall


def test_read_and_save_while_it_is_polled_in_config(tab):
    env = tab(card=make_card('STEP400'), **FW24).open().connect()
    env.board.delay_G = 0.4
    time.sleep(0.4)
    for _ in range(3):
        env.page.evaluate("setStatus('')")
        env.page.click('#btn-read')
        env.wait_status('Config loaded from board')
    env.set('#f-speed-maxSpeed-0', 700)
    mark, n = env.backend.mark(), len(env.board.frames)
    env.dialogs.answers = [False]
    env.page.click('#btn-save')
    env.wait_status('Saved to SD')
    raw = b''.join(e['data'] for e in env.backend.since(mark, 'tx'))
    save, end = raw.index(b'F/config.txt\n'), raw.rindex(b'}')
    assert b'/getStatusList' not in raw[save:end]                            # no frame inside a save
    assert env.board.cfg['speedProfile']['maxSpeed'][0] == 700
    n = len(env.board.frames)
    assert poll_until(lambda: len(env.board.frames) > n + 3, 10)              # and it goes on afterwards


def test_reports_are_logged_in_every_tab(run):
    env = run()
    env.page.click('#tab-config')
    env.page.evaluate(REPORT % ('/swEvent', 'i', '[1]'))
    env.page.evaluate(REPORT % ('/overCurrent', 'i', '[2]'))
    env.page.wait_for_function("msgLog.entries.length === 2")
    assert env.page.evaluate("msgLog.entries.map(e => [e.address, e.report])") == [['/swEvent', True], ['/overCurrent', True]]
    env.page.click('#tab-testrun')                                           # "Hide reports" is on: only the alarm is shown
    expect(env.page.locator('#pane-testrun .log-row')).to_have_count(1)
    expect(env.page.locator('#pane-testrun .log-row')).to_contain_text('/overCurrent')


def test_polling_waits_for_the_answer(run1):
    env = run1()
    env.board.delay_G = 0.8
    n = len(env.board.frames)
    env.page.evaluate("void cmdReadConfig()")
    time.sleep(0.6)
    assert sum(f[1] == '/getStatusList' for f in env.board.frames[n:]) <= 1
    env.wait_status('Config loaded from board')


# ------------------------------------------------------------------ the session, saving, the cable
def test_the_session_goes_on_in_another_tab_until_it_is_ended(run):
    env = run()
    expect(env.page.locator('#btn-end-session')).to_be_disabled()
    env.page.click('#btn-run')
    env.page.click('#tab-config')
    time.sleep(1.5)
    assert turning(env, 1) and env.board.link_stops == []
    env.page.click('#tab-testrun')
    env.page.click('#btn-end-session')
    env.wait_status('All motors have stopped')
    assert not turning(env, 1) and cmds(env)[-1] == ('/softStop', [1])


def test_save_while_a_motor_turns_asks_and_stops_first(run):
    env = run(card=make_card('STEP400'))
    env.page.click('#btn-run')
    assert poll_until(lambda: turning(env, 1))
    env.page.click('#btn-save')
    dlg = env.page.locator('dialog.dlg')
    expect(dlg).to_contain_text('Motors are running. Stop them and save?')
    env.shot('testrun_save_question')
    dlg.locator('button').first.click()                                      # Cancel
    time.sleep(0.3)
    assert turning(env, 1) and 'F' not in env.board.commands
    dlg.evaluate_all("ds => ds.forEach(d => { d.dataset.answered = 1; })")
    mark = env.backend.mark()
    env.dialogs.answers += [True, False]                                     # stop and save; no reboot
    env.page.click('#btn-save')
    env.wait_status('Saved to SD')
    raw = b''.join(e['data'] for e in env.backend.since(mark, 'tx'))
    stop, save = raw.index(b'/softStop'), raw.index(b'F/config.txt\n')
    assert stop < save and raw.rindex(b'/getStatus\0\0,i') < save            # asked until it stood
    assert not turning(env, 1)
    assert set(raw[save:raw.index(b'{', save)]) == set(b'F/config.txt\n')    # no frame between F and {
    assert env.board.link_stops == []


def test_save_without_a_test_run_asks_nothing(run1):
    env = run1(card=make_card('STEP400'))
    env.dialogs.answers.append(False)                                        # only: reboot?
    env.page.click('#btn-save')
    env.wait_status('Saved to SD')
    assert len(env.dialogs.messages) == 1 and cmds(env) == []


@pytest.mark.parametrize('what', ['save', 'reboot', 'end', 'estop'])
def test_an_unconfirmed_stop_is_shown_and_cancels(run1, what):
    env = run1(card=make_card('STEP400'), stop_time=60)
    env.page.click('#btn-run')
    assert poll_until(lambda: turning(env, 1))
    if what == 'save':
        env.dialogs.answers.append(True)
        env.page.click('#btn-save')
    elif what == 'reboot':
        env.dialogs.answers.append(True)
        env.page.click('#btn-reboot')
    elif what == 'end':
        env.page.click('#btn-end-session')
    else:                                                                    # the board does not take /hardStop
        env.board.STOPS = ()
        env.page.click('#btn-estop')
    note = env.page.locator('#stop-failed')
    expect(note).to_be_visible(timeout=6000)
    time.sleep(1)
    expect(note).to_be_visible()                                             # it does not go away by itself
    assert not {'F', '{', 'R'} & set(env.board.commands)
    assert env.page.inner_text('#st-state') != '—'                           # the state is still asked for
    assert 'not certain' in env.page.inner_text('#run-session-text')
    if what == 'save':
        assert env.status() == 'Save failed'
        env.shot('testrun_stop_failed')
    env.board.stop_time, env.board.STOPS = None, type(env.board).STOPS
    env.board.motors[0].update(goal=None, vel=0.0, motorStatus=0)
    env.page.click('#btn-estop')                                             # a later stop that is confirmed
    expect(note).to_be_hidden()


def test_disconnect_stops_first(run):
    env = run()
    env.page.click('#btn-run')
    assert poll_until(lambda: env.board.motors[0]['vel'] == 200)
    env.page.click('#btn-connect')
    env.wait_status('Disconnected')
    assert cmds(env)[-1] == ('/softStop', [1]) and not turning(env, 1) and env.board.link_stops == []


def test_cable_pulled_while_a_motor_turns(run):
    env = run()
    env.page.click('#btn-run')
    assert poll_until(lambda: turning(env, 1))
    env.expect_unplug()
    env.backend.disconnect()
    expect(env.page.locator('#dc-banner')).to_be_visible()
    expect(env.page.locator('#dc-motors')).to_be_visible()
    assert 'stops' in env.page.inner_text('#dc-motors')
    expect(env.page.locator('#stop-bar')).to_be_hidden()
    assert env.page.evaluate("Session.inUse") is False


def test_cable_pulled_without_a_test_run_says_nothing_about_motors(run1):
    env = run1()
    env.expect_unplug()
    env.backend.disconnect()
    expect(env.page.locator('#dc-banner')).to_be_visible()
    expect(env.page.locator('#dc-motors')).to_be_hidden()


def test_no_heartbeat_the_board_stops_by_itself(run1):
    env = run1()
    env.page.click('#btn-run')
    assert poll_until(lambda: turning(env, 1))
    env.page.evaluate("Session._worker.terminate(); Monitor.pause(1e9)")     # the page hangs
    assert poll_until(lambda: env.board.link_stops, 10)
    assert env.board.link_stops[0][1:] == ([1], 'timeout')


# ------------------------------------------------------------------ the log
REPORT = "deliverOsc({ address: '%s', types: '%s', args: %s })"


def rows(env):
    return [r.split() for r in env.page.locator('#pane-testrun .log-row').all_inner_texts()]


def test_log_filter_and_clear(run):
    env = run()
    env.page.evaluate(REPORT % ('/position', 'ii', '[1, 5]'))
    env.page.evaluate(REPORT % ('/overCurrent', 'i', '[2]'))
    env.page.click('#btn-run')
    env.page.click('#btn-softStop')
    expect(env.page.locator('#pane-testrun .log-row')).to_have_count(3)
    assert [r[1:] for r in rows(env)] == [['←', '/overCurrent', '2'], ['→', '/run', '1', '200.0'], ['→', '/softStop', '1']]
    env.page.uncheck('#testrun-log input[type=checkbox]', force=True)
    expect(env.page.locator('#pane-testrun .log-row')).to_have_count(4)
    assert rows(env)[0][1:] == ['←', '/position', '1', '5']
    env.page.click('#pane-testrun .log-clear')
    expect(env.page.locator('#pane-testrun .log-row')).to_have_count(0)


def test_copy_formats(run1):
    env = run1()
    env.page.evaluate("""() => { const add = (time, dir, address, types, args, more = {}) => msgLog.add({ dir, address, types, args, ...more, time });
        const at = (h, m, s, ms) => new Date(2026, 0, 2, h, m, s, ms).getTime();
        window.__e = [
          { time: at(9, 5, 1, 7), dir: 'tx', address: '/run', types: 'if', args: [2, 1000], error: null },
          { time: at(9, 5, 2, 257), dir: 'rx', address: '/error/command', types: 'si', args: ['BrakeEngaged', 2], error: 'BrakeEngaged' },
          { time: at(9, 5, 2, 507), dir: 'tx', address: '/setDestIp', types: '', args: [], error: null },
          { time: at(9, 5, 2, 508), dir: 'tx', address: '/run', types: 'if', args: [2, Math.fround(-350.55)], error: null }]; }""")
    got = {f: env.page.evaluate("f => LOG_FORMATS[f](window.__e)", f) for f in ('osc', 'max', 'python')}
    assert got['osc'].split('\n') == ['09:05:01.007 > /run 2 1000.0', '09:05:02.257 < /error/command "BrakeEngaged" 2',
                                      '09:05:02.507 > /setDestIp', '09:05:02.508 > /run 2 -350.55']
    assert got['max'].split('\n') == ['/run 2 1000.', '/setDestIp', '/run 2 -350.55']
    assert 'client.send_message("/run", [2, 1000.0])\ntime.sleep(1.50)\nclient.send_message("/setDestIp", [])\nclient.send_message("/run", [2, -350.55])\n' in got['python']
    # the script runs, and sends the same bytes as the page
    import pythonosc.udp_client as uc
    sent, real, nap = [], uc.SimpleUDPClient.send, time.sleep
    uc.SimpleUDPClient.send = lambda self, m: sent.append((m.address, list(m.params), m.dgram))
    time.sleep = lambda s: None
    try:
        exec(got['python'], {})
    finally:
        uc.SimpleUDPClient.send, time.sleep = real, nap
    assert [s[:2] for s in sent][0] == ('/run', [2, 1000.0]) and b',if' in sent[0][2] and len(sent) == 3


def test_copy_button(make_env):
    env = make_env('STEP400', **FW24)
    env.page.context.grant_permissions(['clipboard-read', 'clipboard-write'])
    opened(env)
    env.page.click('#btn-softStop')
    env.page.select_option('#testrun-log select', 'max')
    env.page.click('#pane-testrun .log-copy')
    expect(env.page.locator('#pane-testrun .log-copy')).to_have_text('Copied')
    assert env.page.evaluate('navigator.clipboard.readText()') == '/softStop 1'


# ------------------------------------------------------------------ the page
@pytest.mark.parametrize('product', ['STEP400', 'STEP800'])
@pytest.mark.parametrize('width', [1500, 700])
def test_screenshots(make_env, product, width):
    env = opened(make_env(product, viewport=(width, 1700), **FW24))
    select(env, 255)
    env.page.click('#btn-run')
    time.sleep(0.5)
    select(env, 3)
    env.page.click('#btn-softStop')
    select(env, 2)
    env.page.click('#btn-softHiZ')
    assert poll_until(lambda: env.board.motors[1]['HiZ'])
    env.board.brake_state = [-1, 0] + [-1] * (env.board.n - 2)
    env.page.fill('#run-speed', '900')
    env.board.motors[3]['ocd'] = True
    select(env, 2)
    env.page.click('#btn-goto')
    expect(env.page.locator('#run-refused')).to_be_visible()
    time.sleep(0.5)
    env.page.evaluate('scrollTo(0, 0)')
    env.shot(f'testrun_{product}_{width}')
    assert env.page.evaluate("document.documentElement.scrollWidth <= innerWidth")


def test_the_stop_buttons_stay_while_the_page_scrolls(run1):
    env = run1()
    env.board.motors[0]['HiZ'] = False
    env.page.wait_for_function("!Monitor.motors[0].status.hiz")
    env.page.set_viewport_size(dict(width=1000, height=500))
    env.page.evaluate("scrollTo(0, 1e6)")
    box = env.page.locator('#btn-estop').bounding_box()
    assert 0 <= box['y'] < 100
    env.page.click('#btn-estop')                                             # nothing covers it
    assert poll_until(lambda: cmds(env) == [('/hardStop', [1])])
