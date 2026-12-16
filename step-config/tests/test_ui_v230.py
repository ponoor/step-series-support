"""Firmware v2.3.0: what the tool shows after a save (warnings, reboot to apply)."""
import json

import pytest

from testlib import make_card


def reply_with(env, warnings, *, ok=True):
    """The board answers `{` with an ok that carries `warnings` (the UI side only)."""
    async def reply(*args):
        d = {'result': 'ok', 'message': "Saved to SD. Reboot (send 'R') to apply."}
        if warnings:
            d['warnings'] = warnings
        await env.board._out(json.dumps(d, separators=(',', ':')))
    env.board._brace_v23 = reply
    env.board._save = reply


def test_warnings_are_listed_in_the_confirm_status_and_log(make_env):
    env = make_env('STEP400', card=make_card('STEP400')).open().connect()
    warns = ['speedProfile.acc[0]: out of range, clamped', 'driverSettings.slewRate[2]: wrong type, ignored']
    reply_with(env, warns)
    env.dialogs.answers = [False]
    env.page.click('#btn-save')
    env.wait_status('2 value(s) clamped or ignored by the board')
    assert env.status() == "✓ Saved to SD. Reboot (send 'R') to apply. — 2 value(s) clamped or ignored by the board"
    assert env.dialogs.messages == [
        'Config saved to /config.txt.\n\nThe board changed or ignored these values:\n'
        '- speedProfile.acc[0]: out of range, clamped\n- driverSettings.slewRate[2]: wrong type, ignored\n\n'
        'The saved values take effect after a reboot. Until then the board keeps running with its current values.'
        '\n\nReboot now?']
    logs = [t for _, t in env.console_log if '[board] warning:' in t]
    assert len(logs) == 2 and '[board] warning: speedProfile.acc[0]: out of range, clamped' in logs[0]


def test_more_than_ten_warnings_and_the_and_n_more_item(make_env):
    env = make_env('STEP800', card=make_card('STEP800')).open().connect()
    warns = [f'voltageMode.KVAL_RUN[{i % 8}]: out of range, clamped' for i in range(24)] + ['and 6 more']
    reply_with(env, warns)
    env.dialogs.answers = [False]
    env.page.click('#btn-save')
    env.wait_status('30 value(s) clamped or ignored')       # 24 + the 6 of "and 6 more"
    msg = env.dialogs.messages[0]
    assert msg.count('\n- ') == 10
    assert '\n…and 15 more (listed in the browser console)\n\nThe saved values take effect after a reboot.' in msg
    logs = [t for _, t in env.console_log if '[board] warning:' in t]
    assert len(logs) == 25 and 'and 6 more' in logs[-1]


def test_no_warnings_means_no_list_and_no_count(make_env):
    env = make_env('STEP400', card=make_card('STEP400')).open().connect()
    env.dialogs.answers = [False]
    env.page.click('#btn-save')
    env.wait_status('Saved to SD')
    assert env.status() == "✓ Saved to SD. Reboot (send 'R') to apply."
    assert 'The board changed' not in env.dialogs.messages[0]


def test_v220_board_keeps_the_old_confirm_and_lists_warnings_if_sent(make_env):
    env = make_env('STEP400', fw=(2, 2, 0), card=make_card('STEP400')).open().connect()
    reply_with(env, ['network.inPort: out of range, clamped'])
    env.dialogs.answers = [False]
    env.page.click('#btn-save')
    env.wait_status('1 value(s) clamped')
    assert env.dialogs.messages == ['Config saved.\n\nThe board changed or ignored these values:\n'
                                    '- network.inPort: out of range, clamped\n\nReboot now to apply changes?']


@pytest.mark.parametrize('message,hint', [
    ('JSON parse failed', 'The board could not read the configuration it received. Nothing was saved.'),
    ('Timeout', 'The configuration did not arrive within 10 s. Nothing was saved.'),
    ('Buffer overflow', 'The configuration is larger than the board accepts (4095 bytes). Nothing was saved.'),
])
def test_error_hints(make_env, message, hint):
    env = make_env('STEP400').open().connect()
    async def reject(*args):
        await env.board._out(json.dumps({'result': 'error', 'message': message}))
    env.board._brace_v23 = reject
    env.page.click('#btn-save')
    env.wait_err('Save failed: ' + message + ' — ' + hint)


def test_read_button_title_and_save_note(make_env):
    env = make_env('STEP400').open()
    assert 'values changed over OSC and not saved (/saveConfig) are not included' in env.page.get_attribute('#btn-read', 'title')
    assert env.page.locator('#save-note').inner_text().endswith(
        'The saved values take effect after a reboot (firmware v2.3.0 or later).')
