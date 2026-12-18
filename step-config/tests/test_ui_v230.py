"""Firmware v2.3.0: what the tool shows after a save (warnings, reboot to apply)."""
import json

import pytest

from testlib import make_card, OUT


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
    assert '\n…and 20 more (see the browser console; the board lists only the first 24)\n\nThe saved values take effect after a reboot.' in msg
    logs = [t for _, t in env.console_log if '[board] warning:' in t]
    assert len(logs) == 25 and 'and 6 more' in logs[-1]


@pytest.mark.parametrize('n', [11, 15, 24])
def test_eleven_to_twenty_four_warnings_say_see_the_browser_console(make_env, n):
    """The board listed them all (no "and N more" of its own): the tool shows 10 and points to the console."""
    env = make_env('STEP800', card=make_card('STEP800')).open().connect()
    warns = [f'voltageMode.KVAL_RUN[{i % 8}]: out of range, clamped' for i in range(n)]
    reply_with(env, warns)
    env.dialogs.answers = [False]
    env.page.click('#btn-save')
    env.wait_status(f'{n} value(s) clamped or ignored')
    msg = env.dialogs.messages[0]
    assert msg.count('\n- ') == 10
    assert f'\n…and {n - 10} more (see the browser console)\n\nThe saved values take effect after a reboot.' in msg
    assert 'the board lists only' not in msg
    logs = [t for _, t in env.console_log if '[board] warning:' in t]
    assert len(logs) == n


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
    title = env.page.get_attribute('#btn-read', 'title')
    assert "board's copy of the settings" in title
    assert 'values changed by OSC set commands' in title
    assert 'running values' in title
    assert env.page.locator('#save-note').inner_text().endswith(
        'The saved values take effect after a reboot (firmware v2.3.0 or later).')


# ---- ranges (configItems.cpp, v2.3.0): the value at the upper end is sent, above it nothing is sent
RANGES = [('driver', 'homingSpeed', 15610, 'driverSettings'), ('driver', 'goUntilTimeout', 2147483520, 'driverSettings'),
          ('driver', 'releaseSwTimeout', 2147483520, 'driverSettings'), ('speed', 'acc', 59575, 'speedProfile'),
          ('speed', 'dec', 59590, 'speedProfile'), ('speed', 'maxSpeed', 15610, 'speedProfile'),
          ('speed', 'fullStepSpeed', 15625, 'speedProfile'), ('speed', 'minSpeed', 976.5, 'speedProfile'),
          ('voltage', 'lowSpeedOptimize', 976.5, 'voltageMode')]


@pytest.mark.parametrize('sec,key,hi,section', RANGES)
def test_upper_ends_of_the_ranges(make_env, sec, key, hi, section):
    from testlib import sent_json
    env = make_env('STEP400', card=make_card('STEP400')).open().connect()
    env.set(f'#f-{sec}-{key}-0', hi)
    env.dialogs.answers = [False]
    m = env.backend.mark()
    env.page.click('#btn-save')
    env.wait_status('Saved to SD')
    assert sent_json(env.backend, m)[section][key][0] == hi
    assert env.board.cfg[section][key][0] == hi and env.status().endswith('Reboot (send \'R\') to apply.')
    # above the end: refused by the tool, nothing is sent
    over = hi + 1 if isinstance(hi, int) else hi + 0.5
    env.set(f'#f-{sec}-{key}-0', over)
    m = env.backend.mark()
    env.page.click('#btn-save')
    env.wait_err('Check the values')
    assert 'out of range' in env.err() and env.backend.sent(m) == ''


def test_range_is_in_the_speed_tooltips(make_env):
    env = make_env('STEP400').open()
    tips = env.page.eval_on_selector_all('#speed-tbl tbody tr td:first-child .tip', 'es => es.map(e => e.title)')
    assert [t.rsplit(' Range ', 1)[1] for t in tips] == ['0–59575.', '0–59590.', '0–15610.', '0–15625.', '0–976.5.']
    drv = env.page.eval_on_selector_all('#driver-tbl tbody tr td:first-child .tip', 'es => es.map(e => e.title)')
    assert any(t.endswith(' Range 0–15610.') for t in drv)


# ---- OCD / Stall of `T` (printStatusAsJson(): the flags of the last status read, v2.3.0)
@pytest.mark.parametrize('product,axes', [('STEP400', 4), ('STEP800', 8)])
def test_ocd_and_stall_flags_are_shown_by_v230(make_env, product, axes):
    from playwright.sync_api import expect
    env = make_env(product, card=make_card(product)).open().connect()
    env.board.motors[1]['ocd'] = True
    env.board.motors[2]['stall'] = True
    env.page.click('#btn-poll')
    expect(env.page.locator('#rt-board')).to_contain_text(product)
    def cells(label):
        return env.page.eval_on_selector_all(f'#rt-motors tbody tr:has(td:text-is("{label}")) td .badge',
                                             'bs => bs.map(b => [b.innerText, b.className])')
    ocd, stall = cells('OCD'), cells('Stall')
    assert len(ocd) == len(stall) == axes
    assert [t for t, _ in ocd] == ['OK', 'OCD'] + ['OK'] * (axes - 2)
    assert 'b-err' in ocd[1][1] and 'b-ok' in ocd[0][1]
    assert [t for t, _ in stall] == ['OK', 'OK', 'STALL'] + ['OK'] * (axes - 3)
    assert 'b-warn' in stall[2][1] and 'b-ok' in stall[0][1]
    assert not any(t == 'not reported' for t, _ in ocd + stall)


# ---- stage 7: the board remembered from the connection when a loaded file has no `board`
@pytest.mark.parametrize('product', ['STEP400', 'STEP800'])
def test_save_after_load_json_uses_the_v230_confirm(make_env, tmp_path, product):
    from testlib import tmpl
    env = make_env(product, card=make_card(product)).open().connect()
    f = tmp_path / 'loaded.json'
    f.write_text(json.dumps(tmpl(product)))         # no `board` in the file: boardFw() uses lastFw
    env.load_file(f)
    env.wait_status('loaded')
    env.dialogs.answers = [False]
    env.page.click('#btn-save')
    env.wait_status('Saved to SD')
    assert env.dialogs.messages == [
        'Config saved to /loaded.json.\n\nThe saved values take effect after a reboot. '
        'Until then the board keeps running with its current values.\n\nReboot now?']
    assert 'Reboot now to apply changes?' not in env.dialogs.messages[0]


def test_save_after_loading_a_v230_copy_on_a_v220_board_uses_the_old_confirm(make_env, tmp_path):
    # a file with `board` of another firmware: the connection's own version wins (boardFw())
    from testlib import tmpl
    env = make_env('STEP400', fw=(2, 2, 0), card=make_card('STEP400')).open().connect()
    cfg = tmpl('STEP400')
    cfg['board'] = {'product': 'STEP400', 'numMotors': 4, 'firmwareVersion': [2, 3, 0],
                    'configFilename': '/config.txt'}
    f = tmp_path / 'copy.json'
    f.write_text(json.dumps(cfg))
    env.load_file(f)
    env.wait_status('Loaded from file')
    env.dialogs.answers = [False]
    env.page.click('#btn-save')
    env.wait_status('Saved to SD')
    assert env.dialogs.messages == ['Config saved.\n\nReboot now to apply changes?']


def test_filename_rejected_by_the_v230_board_is_reported_and_no_brace_is_sent(make_env):
    env = make_env('STEP400').open().connect()
    env.page.evaluate("document.getElementById('sd-filename').value = '/x.json'")   # the tool accepts it
    async def refuse():
        await env.board._out('{"result":"error","message":"Filename must be /config.txt or /*.json '
                             '(not starting with \'.\'), at most 63 bytes"}')
    env.board._cmd_F = refuse
    m = env.backend.mark()
    env.page.click('#btn-save')
    env.wait_err("Filename rejected: Filename must be /config.txt or /*.json (not starting with '.'), at most 63 bytes")
    assert '{' not in env.backend.sent(m).replace('F/x.json', '')
    assert env.page.evaluate('isSaving') is False


# ---- screenshots (out/screens/)
@pytest.mark.parametrize('scheme', ['light', 'dark'])
def test_screenshot_v230_save_status_warnings(make_env, scheme):
    env = make_env('STEP800', scheme=scheme, card=make_card('STEP800')).open().connect()
    reply_with(env, ['voltageMode.KVAL_RUN[0]: out of range, clamped', 'voltageMode.ST_SLP[0]: wrong type, ignored'])
    env.dialogs.answers = [False]
    env.page.click('#btn-save')
    env.wait_status('2 value(s) clamped or ignored by the board')
    env.shot(f'v230_save_status_warnings_{scheme}')


@pytest.mark.parametrize('scheme', ['light', 'dark'])
def test_screenshot_v230_filename_red(make_env, scheme):
    env = make_env('STEP400', scheme=scheme, card=make_card('STEP400')).open().connect()
    env.fn('/sub/a.json')
    env.page.evaluate("document.getElementById('sd-filename').blur()")     # the focus ring would hide the colour
    assert env.fn_color() != ''
    env.page.locator('#toolbar').screenshot(path=str(OUT / 'screens' / f'v230_filename_red_{scheme}.png'))


@pytest.mark.parametrize('scheme', ['light', 'dark'])
def test_screenshot_v230_status_ocd_stall(make_env, scheme):
    from playwright.sync_api import expect
    env = make_env('STEP800', scheme=scheme, card=make_card('STEP800'), viewport=(1400, 1000)).open().connect()
    env.board.motors[0]['ocd'] = True
    env.board.motors[1]['stall'] = True
    env.page.click('#btn-poll')
    expect(env.page.locator('#rt-board')).to_contain_text('STEP800')
    env.page.locator('#rt-motors').scroll_into_view_if_needed()
    env.page.locator('#rt-motors').screenshot(path=str(OUT / 'screens' / f'v230_status_ocd_stall_{scheme}.png'))


@pytest.mark.parametrize('scheme', ['light', 'dark'])
def test_screenshot_v220_status_not_reported(make_env, scheme):
    from playwright.sync_api import expect
    env = make_env('STEP800', scheme=scheme, fw=(2, 2, 0), card=make_card('STEP800'), viewport=(1400, 1000)).open().connect()
    env.page.click('#btn-poll')
    expect(env.page.locator('#rt-board')).to_contain_text('STEP800')
    env.page.locator('#rt-motors').screenshot(path=str(OUT / 'screens' / f'v220_status_not_reported_{scheme}.png'))
