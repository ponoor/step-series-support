"""Test run tab: the fields of the speed profile and the motor drive, the way into the Config tab, the brake, the curve."""
import re
import time

import pytest
from playwright.sync_api import expect

from osc_util import tab  # noqa: F401
from test_testrun import FW24, cmds, opened, run, run1, select, turning  # noqa: F401
from testlib import poll_until


def value(env, key):
    return env.page.locator(f'[data-val="{key}"]')


def note(env, key):
    return value(env, key).locator('.val-note')


def shows(env, key, text):
    expect(env.page.locator('#rv-' + key)).to_have_value(text)


def enter(env, key, text):
    env.page.fill('#rv-' + key, text)
    env.page.press('#rv-' + key, 'Enter')


def is_state(env, key, state):
    for s in ('edited', 'applied'):
        check = expect(value(env, key))
        (check.to_have_class if s == state else check.not_to_have_class)(re.compile(rf'\bis-{s}\b'))
    tag = value(env, key).locator('.val-tag')
    expect(tag).to_have_text({'edited': '● Edited', 'applied': '◆ Applied'}[state]) if state else expect(tag).to_be_hidden()


def tip(env, key):
    return value(env, key).locator('.tip:not(.lock)').get_attribute('title')


def ready(env):
    shows(env, 'kvalRun', '16')
    shows(env, 'minSpeed', '0')
    return env


# ------------------------------------------------------------------ values and their states
def test_fields_show_what_the_board_runs_with(run):
    env = ready(run())
    for key, text in dict(maxSpeed='656.12', acc='1004.08', dec='1004.08', minSpeed='0', kvalHold='0', kvalAcc='16').items():
        shows(env, key, text)
        is_state(env, key, None)                                             # 650 and 656.12 are the same for the driver
        expect(value(env, key).locator('.val-saved')).to_be_empty()
        expect(value(env, key).locator('.fld-undo')).to_be_hidden()
    assert 'Board: 656.12 step/s / Saved: 650 step/s / Range: 15.25 to 15610 / Unit: step/s' in tip(env, 'maxSpeed')
    assert cmds(env) == []


def test_edited_applied_reflected_saved(run):
    env = ready(run())
    env.page.fill('#rv-acc', '2000')
    is_state(env, 'acc', 'edited')
    expect(value(env, 'acc').locator('.val-saved')).to_be_empty()            # the board still has the saved value
    time.sleep(0.3)
    assert cmds(env) == []                                                   # nothing is sent while typing
    env.page.press('#rv-acc', 'Enter')
    is_state(env, 'acc', 'applied')
    shows(env, 'acc', '1993.61')                                             # as the driver has it
    assert cmds(env) == [('/setSpeedProfile', [1, 2000.0, 1000.0, 650.0])]   # the others as they were saved, not as read back
    expect(value(env, 'acc').locator('.val-saved')).to_have_text('Saved: 1000')
    expect(env.page.locator('[data-part=speed] .val-count')).to_have_text('1 applied')
    assert 'Board: 1993.61 step/s² / Saved: 1000 step/s²' in tip(env, 'acc')
    assert env.page.locator('#btn-save').inner_text() == '↑ Save to SD'
    # to the Config tab
    value(env, 'acc').locator('.val-reflect').click()
    env.wait_status('Written into the Config tab (motor 1): Acc')
    assert env.val('#f-speed-acc-0') == '2000'                               # what was typed, not the rounded value
    expect(env.page.locator('#btn-save')).to_have_text('↑ Save to SD (1)')
    expect(env.page.locator('#tab-config .tab-dot')).to_be_visible()
    is_state(env, 'acc', 'applied')                                          # a restart would still take it back
    expect(value(env, 'acc').locator('.val-saved')).to_have_text('In Config, not saved yet')
    expect(value(env, 'acc').locator('.val-reflect')).to_be_hidden()
    env.page.click('#tab-config')
    expect(env.page.locator('[data-panel=speed] .panel-count')).to_have_text('1 edited')
    expect(env.page.locator('[data-fld="f-speed-acc-0"] .fld-edited')).to_be_visible()
    # and to the card
    env.dialogs.answers = [False]                                            # no reboot
    env.page.click('#btn-save')
    env.wait_status('Saved to SD')
    assert 'not saved' not in env.dialogs.messages[-1]
    env.page.click('#tab-testrun')
    is_state(env, 'acc', None)
    expect(env.page.locator('[data-part=speed] .val-count')).to_be_hidden()
    assert env.board.cfg['speedProfile']['acc'] == [2000, 1000, 1000, 1000]


def test_leaving_the_field_sends_it_and_other_values_stay(run):
    env = ready(run('STEP800'))
    env.page.fill('#rv-dec', '500')
    env.page.fill('#rv-minSpeed', '50')                                      # leaves dec
    env.page.locator('#run-title').click()
    is_state(env, 'dec', 'applied')
    is_state(env, 'minSpeed', 'applied')
    enter(env, 'fullStepSpeed', '300')
    is_state(env, 'fullStepSpeed', 'applied')
    enter(env, 'maxSpeed', '400')
    is_state(env, 'maxSpeed', 'applied')
    assert cmds(env) == [('/setSpeedProfile', [1, 1000.0, 500.0, 650.0]), ('/setMinSpeed', [1, 50.0]), ('/setFullstepSpeed', [1, 300.0]),
                         ('/setSpeedProfile', [1, 1000.0, 500.0, 400.0])]
    expect(env.page.locator('[data-part=speed] .val-count')).to_have_text('4 applied')
    enter(env, 'dec', env.val('#rv-dec'))                                    # the same value again
    time.sleep(0.2)
    assert len(cmds(env)) == 4


def test_undo_goes_back_to_saved_and_sends_it(run):
    env = ready(run())
    enter(env, 'maxSpeed', '300')
    is_state(env, 'maxSpeed', 'applied')
    value(env, 'maxSpeed').locator('.fld-undo').click()
    is_state(env, 'maxSpeed', None)
    shows(env, 'maxSpeed', '656.12')
    assert cmds(env)[-1] == ('/setSpeedProfile', [1, 1000.0, 1000.0, 650.0])
    env.page.fill('#rv-maxSpeed', '')                                        # typed, not sent: nothing to send
    value(env, 'maxSpeed').locator('.fld-undo').click()
    is_state(env, 'maxSpeed', None)
    time.sleep(0.2)
    assert len(cmds(env)) == 2


def test_a_wrong_entry_is_not_sent(run):
    env = ready(run())
    enter(env, 'maxSpeed', '20000')
    expect(note(env, 'maxSpeed')).to_contain_text('20000 is out of range (15.25 to 15610)')
    is_state(env, 'maxSpeed', 'edited')
    enter(env, 'kvalRun', '10.5')
    expect(note(env, 'kvalRun')).to_contain_text('10.5 is not an integer')
    time.sleep(0.2)
    assert cmds(env) == []


def test_values_belong_to_their_motor(run1):
    env = ready(run1())
    enter(env, 'acc', '3000')
    is_state(env, 'acc', 'applied')
    select(env, 2)
    is_state(env, 'acc', None)
    shows(env, 'acc', '1004.08')
    enter(env, 'acc', '500')
    is_state(env, 'acc', 'applied')
    select(env, 1)
    shows(env, 'acc', '2997.69')
    assert [a for _, a in cmds(env)] == [[1, 3000.0, 1000.0, 650.0], [2, 500.0, 1000.0, 650.0]]
    select(env, 255)
    expect(env.page.locator('#run-values')).to_be_hidden()
    expect(env.page.locator('#val-one')).to_be_visible()


# ------------------------------------------------------------------ the Config tab as "Saved"
def test_the_form_of_the_config_tab_is_saved(run):
    env = ready(run())
    env.page.click('#tab-config')
    env.set('#f-speed-maxSpeed-0', 800)
    env.page.click('#tab-testrun')
    expect(value(env, 'maxSpeed').locator('.val-saved')).to_have_text('Saved: 800')
    is_state(env, 'maxSpeed', None)                                          # nothing was sent from here
    assert 'Saved: 800 step/s (changed in the Config tab, not saved yet)' in tip(env, 'maxSpeed')
    value(env, 'maxSpeed').locator('.fld-undo').click()
    shows(env, 'maxSpeed', '808.71')
    assert cmds(env) == [('/setSpeedProfile', [1, 1000.0, 1000.0, 800.0])]


def test_reflect_all(run):
    env = ready(run())
    for key, v in dict(maxSpeed='400', acc='500', kvalHold='10').items():
        enter(env, key, v)
        is_state(env, key, 'applied')
    env.page.click('#btn-reflect-speed')
    env.wait_status('Written into the Config tab (motor 1): Max speed (step/s), Acc (step/s²)')
    assert (env.val('#f-speed-maxSpeed-0'), env.val('#f-speed-acc-0'), env.val('#f-voltage-KVAL_HOLD-0')) == ('400', '500', '0')
    expect(env.page.locator('#btn-reflect-speed')).to_be_hidden()
    expect(env.page.locator('#btn-reflect-drive')).to_be_visible()
    expect(env.page.locator('#btn-save')).to_have_text('↑ Save to SD (2)')


def test_the_config_tab_refuses_a_value_out_of_its_range(run1):
    env = ready(run1())
    env.page.evaluate("document.getElementById('f-speed-acc-0').max = 1500")
    enter(env, 'acc', '2000')
    is_state(env, 'acc', 'applied')
    value(env, 'acc').locator('.val-reflect').click()
    expect(note(env, 'acc')).to_contain_text('Not written into the Config tab: 2000 is out of range')
    assert env.val('#f-speed-acc-0') == '1000'
    assert env.page.locator('#btn-save').inner_text() == '↑ Save to SD'
    assert env.page.evaluate("[configFields.set('speedProfile.nothing', 1, 5), configFields.set('currentMode.TVAL_RUN', 1, 65)]") == [
        'the Config tab has no such field', '65 cannot be selected there']


def test_read_from_board_does_not_take_an_applied_value_for_a_saved_one(run):
    """The firmware puts a value that was set over OSC into the settings that `G` sends."""
    env = ready(run())
    enter(env, 'acc', '2000')
    is_state(env, 'acc', 'applied')
    env.page.click('#btn-read')
    expect(env.page.locator('#btn-save')).to_have_text('↑ Save to SD (1)')
    assert env.board.config_json().count('"acc":[2000') == 1
    assert env.val('#f-speed-acc-0') == '2000'
    is_state(env, 'acc', 'applied')
    expect(value(env, 'acc').locator('.val-saved')).to_have_text('In Config, not saved yet')
    assert env.page.evaluate("configFields.saved('speedProfile.acc', 1)") == 1000


def test_no_saved_value_without_a_configuration(run1):
    env = ready(run1())
    env.page.evaluate("loadedCfg = null; configDirty.load({}); updateValues()")
    enter(env, 'acc', '2000')
    shows(env, 'acc', '1993.61')
    expect(value(env, 'acc').locator('.fld-undo')).to_be_hidden()
    expect(value(env, 'acc').locator('.val-reflect')).to_be_hidden()
    assert 'Saved: not read yet' in tip(env, 'acc')


def test_every_field_has_a_setting_in_the_spec(run1):
    env = run1()
    got = env.page.evaluate("RUN_VALUES.map(f => [f.key, f.setting, configFields.value(f.setting, 1) !== undefined])")
    assert len(got) == 13 and all(s and there for _, s, there in got), got


# ------------------------------------------------------------------ what is not possible now
def test_a_turning_motor(run):
    env = ready(run())
    env.page.click('#btn-run')
    expect(env.page.locator('#rv-acc')).to_be_disabled()
    for key in ('acc', 'dec', 'minSpeed'):
        lock = value(env, key).locator('.lock')
        expect(lock).to_be_visible()
        assert 'Stop the motor to change this' in lock.get_attribute('title') and note(env, key).inner_text().strip() == ''
    expect(env.page.locator('#rv-kvalRun')).to_be_enabled()
    enter(env, 'maxSpeed', '150')                                            # possible at any time, with /setMaxSpeed
    is_state(env, 'maxSpeed', 'applied')
    assert cmds(env)[-1] == ('/setMaxSpeed', [1, 150.0]) and turning(env, 1)
    env.page.click('#btn-run-stop')
    expect(env.page.locator('#rv-acc')).to_be_enabled()


def test_the_lock_says_why_to_the_mouse_and_to_the_keyboard(run):
    env = ready(run())
    lock, box = value(env, 'acc').locator('.lock'), env.page.locator('#tip-box')
    expect(lock).to_be_hidden()
    env.page.click('#btn-run')
    expect(lock).to_be_visible()
    env.page.locator('#rv-acc').scroll_into_view_if_needed()
    b = env.page.locator('#rv-acc').bounding_box()
    env.page.mouse.move(b['x'] + 10, b['y'] + 10)                            # the field itself is disabled and takes no events
    expect(box).to_contain_text('Stop the motor to change this')
    env.page.mouse.move(2, 2)
    expect(box).to_be_hidden()
    env.page.focus('#rv-minSpeed + .lock, [data-val=minSpeed] .lock')
    expect(box).to_contain_text('Stop the motor to change this')
    env.page.keyboard.press('Escape')
    expect(box).to_be_hidden()
    env.page.focus('[data-val=acc] .lock')
    expect(box).to_be_visible()
    env.page.click('#btn-run-stop')
    expect(lock).to_be_hidden()
    expect(box).to_be_hidden()                                               # the reason is gone


def test_a_refused_value_stays_edited(run):
    env = ready(run())
    env.page.fill('#rv-acc', '2000')
    env.page.evaluate("Monitor.pause(1e9)")
    env.board.motors[0].update(HiZ=False, goal=('speed', 200.0))
    assert poll_until(lambda: turning(env, 1))
    env.page.press('#rv-acc', 'Enter')
    expect(note(env, 'acc')).to_contain_text('Refused by the board: The motor has to be stopped first.')
    is_state(env, 'acc', 'edited')
    assert 'Probably caused by /setSpeedProfile.' in env.page.inner_text('#run-refused')
    assert env.board.running['speedProfile']['acc'][0] == 1000


def test_no_answer(run1):
    env = ready(run1())
    env.page.evaluate("Monitor.pause(1e9)")
    time.sleep(0.2)
    env.board._dispatch = lambda *a: __import__('asyncio').sleep(0)
    enter(env, 'acc', '2000')
    expect(note(env, 'acc')).to_contain_text('The board did not answer')
    is_state(env, 'acc', 'edited')


def test_low_speed_optimization(make_env):
    env = make_env('STEP800', **FW24)
    env.board.cfg['voltageMode']['lowSpeedOptimizeEnable'][0] = True
    env.board.cfg['speedProfile']['minSpeed'][0] = 80
    env.board.load_running()
    opened(env)
    expect(value(env, 'minSpeed').locator('.lock')).to_have_attribute('title', re.compile('^0 while the low speed optimization is on'))
    expect(env.page.locator('#rv-minSpeed')).to_be_disabled()


# ------------------------------------------------------------------ KVAL, TVAL, the drive mode
@pytest.mark.parametrize('yes', [True, False])
def test_a_large_raise_asks(run, yes):
    env = ready(run())
    enter(env, 'kvalRun', '24')                                              # 1.5 times 16: no question
    is_state(env, 'kvalRun', 'applied')
    env.dialogs.answers = [yes]
    enter(env, 'kvalRun', '49')                                              # more than 1.5 times the running 24
    assert poll_until(lambda: env.dialogs.messages)
    text = env.dialogs.messages[0]
    assert 'Raise KVAL run of motor 1 from 24 to 49 (2.0 times)?' in text and 'hotter' in text and 'overcurrent' in text and 'a restart of the board takes it back' in text
    shows(env, 'kvalRun', '49' if yes else '24')
    is_state(env, 'kvalRun', 'applied')
    enter(env, 'kvalRun', '1')                                               # down: no question
    is_state(env, 'kvalRun', 'applied')
    enter(env, 'kvalRun', '24')                                              # up again, but not above 1.5 times the saved 16
    is_state(env, 'kvalRun', 'applied')
    assert cmds(env) == [('/setRunKval', [1, v]) for v in ([24, 49, 1, 24] if yes else [24, 1, 24])]
    assert len(env.dialogs.messages) == 1


@pytest.mark.parametrize('part,v,board,saved,asks', [
    ('kval', 24, 16, 16, False), ('kval', 25, 16, 16, True), ('kval', 60, 10, 40, False), ('kval', 61, 10, 40, True), ('kval', 60, 40, 10, False),
    ('kval', 16, 0, 0, False), ('kval', 17, 0, 0, True), ('kval', 17, 0, None, True), ('tval', 4, 0, 0, False), ('tval', 5, 0, 0, True),
    ('tval', 34, 23, 16, False), ('tval', 35, 23, 16, True), ('kval', 10, 100, 100, False), ('speed', 9999, 1, 1, False)])
def test_when_a_raise_asks(env400, part, v, board, saved, asks):
    assert env400.open().page.evaluate('a => isBigRaise(a[0], a[1], a[2], a[3] ?? undefined)', [part, v, board, saved]) is asks


def test_the_enter_key_does_not_answer_the_question(run):
    env = ready(run())
    env.page.fill('#rv-kvalRun', '200')
    env.page.keyboard.down('Enter')
    env.page.keyboard.down('Enter')                                          # held: the key repeats
    env.page.keyboard.up('Enter')
    time.sleep(0.3)
    assert cmds(env) == []
    if env.page.locator('dialog.dlg').count():
        env.page.keyboard.press('Escape')
    shows(env, 'kvalRun', '16')


def test_step800_has_kval_only(run):
    env = ready(run('STEP800'))
    expect(env.page.locator('[data-fields=tval]')).to_be_hidden()
    expect(env.page.locator('#drive-mode')).to_be_hidden()
    enter(env, 'kvalHold', '5')
    is_state(env, 'kvalHold', 'applied')
    assert not [a for _, a, _ in env.board.frames if 'Tval' in a]


def test_the_drive_mode_needs_hiz(run):
    env = ready(run())
    env.page.click('#btn-hardStop')                                          # energized
    expect(env.page.locator('#btn-mode')).to_be_disabled()
    lock = env.page.locator('#drive-mode .lock')
    expect(lock).to_have_attribute('title', 'Release the motor (HiZ) to change this.')
    env.page.click('#btn-mode-hiz')
    expect(env.page.locator('#btn-mode')).to_be_enabled()
    expect(env.page.locator('#btn-mode-hiz')).to_be_hidden()
    expect(lock).to_be_hidden()
    env.page.click('#btn-mode')
    expect(env.page.locator('#mode-now')).to_have_text('Current mode')
    expect(env.page.locator('#mode-applied')).to_be_visible()
    expect(env.page.locator('#mode-note')).to_contain_text('Saved: Voltage mode')
    assert 'To keep the new one, set "Current mode enable"' in env.page.get_attribute('#mode-note .tip', 'title')
    expect(env.page.locator('#btn-reflect-drive')).to_be_hidden()            # the spec has no setting for it
    assert cmds(env) == [('/hardStop', [1]), ('/softHiZ', [1]), ('/setCurrentMode', [1])]
    expect(env.page.locator('[data-fields=kval]')).to_be_hidden()
    shows(env, 'tvalRun', '16')
    expect(value(env, 'tvalRun').locator('.val-ma')).to_have_text('1328.125 mA')
    env.dialogs.answers = [True]
    enter(env, 'tvalRun', '30')
    is_state(env, 'tvalRun', 'applied')
    assert 'from 16 (1328.125 mA) to 30 (2421.875 mA)' in env.dialogs.messages[0]
    value(env, 'tvalRun').locator('.val-reflect').click()
    assert env.val('#f-current-TVAL_RUN-0') == '30'
    env.page.click('#btn-mode')
    expect(env.page.locator('#mode-now')).to_have_text('Voltage mode')
    expect(env.page.locator('#mode-applied')).to_be_hidden()


@pytest.mark.parametrize('why,text', [('hiz', 'The motor has to be switched off first (HiZ).'), ('driver', 'The board ignored the command in the current state of the motor, the driver or the configuration. The driver did not take the new drive mode.')])
def test_a_refused_mode_switch(run, why, text):
    env = ready(run())
    if why == 'hiz':
        env.page.evaluate("Monitor.pause(1e9)")
        time.sleep(0.2)
        env.board.motors[0]['HiZ'] = False
    else:
        env.board.takes_drive_mode = False
    env.page.click('#btn-mode')
    env.wait_status('Refused by the board: ' + text)
    expect(env.page.locator('#mode-now')).to_have_text('Voltage mode')
    assert 'Probably caused by /setCurrentMode.' in env.page.inner_text('#run-refused')


# ------------------------------------------------------------------ the brake
@pytest.mark.parametrize('where', ['state', 'notice'])
def test_release_the_brake(run, where):
    env = run()
    env.board.brake_state = [0, 2, -1, -1]
    expect(env.page.locator('#brake-box')).to_be_visible()
    assert 'Energizes the motor' in env.page.inner_text('#brake-box')
    if where == 'notice':
        env.page.click('#btn-run')
        env.page.click('#btn-refused-brake')
        expect(env.page.locator('#run-refused')).to_be_hidden()
    else:
        env.page.click('#btn-brake')
    expect(env.page.locator('#st-brake')).to_have_text('Released')
    expect(env.page.locator('#brake-box')).to_be_hidden()
    assert cmds(env)[-1] == ('/activate', [1, 1]) and not env.board.motors[0]['HiZ']
    env.page.click('#btn-run')
    assert poll_until(lambda: turning(env, 1))


def test_the_brake_is_not_released_without_motor_power(run1):
    env = run1()
    env.board.brake_state = [0] * 4
    env.board.motor_power = False
    env.page.click('#btn-brake')
    expect(env.page.locator('#run-refused')).to_contain_text('Is the motor power on?')
    expect(env.page.locator('#btn-refused-brake')).to_be_hidden()
    select(env, 2)
    expect(env.page.locator('#brake-box')).to_be_visible()


# ------------------------------------------------------------------ leaving with applied values
def test_disconnect_asks_about_applied_values(run):
    env = ready(run())
    enter(env, 'acc', '2000')
    is_state(env, 'acc', 'applied')
    env.dialogs.answers = [False]
    env.page.click('#btn-connect')
    assert poll_until(lambda: env.dialogs.messages)
    assert env.dialogs.messages[0].startswith('Applied values are not saved.')
    time.sleep(0.3)
    assert env.page.evaluate("gate.state") == 'ready'
    env.dialogs.answers = [True]
    env.page.click('#btn-connect')
    env.wait_status('Disconnected')
    assert len(env.dialogs.messages) == 2
    # The board was not switched off: the value is still there, and still not taken for a saved one.
    env.connect()
    expect(env.page.locator('#btn-save')).to_have_text('↑ Save to SD (1)')


def test_no_question_when_nothing_is_lost(run):
    env = ready(run())
    enter(env, 'acc', '2000')
    is_state(env, 'acc', 'applied')
    assert env.page.evaluate("appliedNote() !== ''")
    value(env, 'acc').locator('.val-reflect').click()                        # now it is a change of the Config tab
    assert env.page.evaluate("appliedNote()") == ''
    env.page.click('#btn-connect')
    env.wait_status('Disconnected')
    assert env.dialogs.messages == []


def test_reboot_asks_once(run):
    env = ready(run())
    enter(env, 'acc', '2000')
    enter(env, 'kvalHold', '3')
    is_state(env, 'kvalHold', 'applied')
    env.dialogs.answers = [True]
    env.page.click('#btn-reboot')
    env.wait_status('Board rebooted')
    assert len(env.dialogs.messages) == 1
    assert '2 values of the test run' in env.dialogs.messages[0] and 'Reboot the board now?' in env.dialogs.messages[0]
    assert poll_until(lambda: env.board.up and env.board.boot_count == 2)
    time.sleep(0.3)
    env.connect()
    shows(env, 'acc', '1004.08')
    is_state(env, 'acc', None)
    assert env.page.locator('#btn-save').inner_text() == '↑ Save to SD'


def test_closing_the_page_asks(run1):
    env = ready(run1())
    asked = "(() => { const e = new Event('beforeunload', { cancelable: true }); window.dispatchEvent(e); return e.defaultPrevented; })()"
    assert env.page.evaluate(asked) is False
    enter(env, 'acc', '2000')
    is_state(env, 'acc', 'applied')
    assert env.page.evaluate(asked) is True


# ------------------------------------------------------------------ the curve
def number(env, part):
    return env.page.locator('#cv-' + part)


def test_the_curve_follows_the_fields(run):
    env = ready(run())
    expect(number(env, 'peak')).to_have_text('200.0 step/s')
    expect(number(env, 'flat')).to_have_text('until it is stopped')
    expect(number(env, 'acc')).to_have_text('0.199 s, 2,550 steps')          # 200 / 1004.08; 19.92 full steps x 128
    assert env.page.locator('#cv-svg path.cv-stop').count() == 1
    env.page.fill('#run-speed', '400')
    expect(number(env, 'peak')).to_have_text('400.0 step/s')
    env.page.fill('#rv-acc', '100')                                          # not sent
    expect(number(env, 'acc')).to_have_text('3.93 s, 100,527 steps')
    env.page.check('input[name=curve][value=move]')
    env.page.fill('#move-steps', '12800')                                    # 100 full steps: a triangle
    expect(number(env, 'flat')).to_have_text('0.000 s, 0 steps')
    expect(number(env, 'peak')).to_have_text('136.0 step/s')
    expect(number(env, 'total')).to_have_text('1.47 s, 12,800 steps')
    assert env.page.locator('#cv-svg path.cv-stop').count() == 0
    env.page.check('input[name=curve][value=goto]')
    env.page.fill('#goto-pos', '-12800')
    expect(number(env, 'peak')).to_have_text('136.0 step/s')
    env.page.select_option('#goto-dir', '1')                                 # the long way round
    expect(number(env, 'peak')).to_have_text('656.1 step/s')
    env.page.fill('#rv-acc', '0')
    expect(env.page.locator('#cv-svg')).to_contain_text('a value above is not valid')
    assert cmds(env) == [('/setSpeedProfile', [1, 100.0, 1000.0, 650.0])]    # when that field was left
