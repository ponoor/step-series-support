"""The Commands tab: every command of the specification, the text of the descriptions, replies, and the safety rules."""
import json
import re
import struct
import time

import pytest
from playwright.sync_api import expect
from pythonosc.osc_message_builder import OscMessageBuilder

from osc_util import tab  # noqa: F401
from testlib import TOOL, poll_until

FW24 = dict(fw=(2, 4, 0))
DATA = json.loads((TOOL.parent / 'src' / 'commands.json').read_text(encoding='utf-8'))
COMMANDS = {c['address']: c for c in DATA['commands']}
# the table of the commands that count as motion for the serial link (firmware: claude_docs of the OSC entry)
MOTION = {'/run', '/move', '/goTo', '/goToDir', '/goHome', '/goMark', '/runRaw', '/combine/run', '/combine/move', '/combine/goTo',
          '/combine/goToDir', '/combine/runRaw', '/homing', '/goUntil', '/goUntilRaw', '/releaseSw', '/enableServoMode', '/setTargetPosition', '/setTargetPositionList'}


def opened(env, address=None):
    env.open(expand=False).connect()
    if address:
        go(env, address)
    return env


def go(env, address):
    env.page.evaluate("a => { location.hash = '#commands' + a; }", address)
    env.page.wait_for_function("a => shownCommand === a && commandPage.cmd?.address === a", arg=address)


@pytest.fixture
def com(tab):
    return lambda address=None, product='STEP400', **k: opened(tab(product, **{**FW24, **k}), address)


@pytest.fixture
def com1(make_env):                    # Chromium only
    return lambda address=None, product='STEP400', **k: opened(make_env(product, **{**FW24, **k}), address)


def cmds(env):
    return [(a, args) for _, a, args in list(env.board.frames) if not a.startswith('/get')]


def frames(env, address):
    return [args for _, a, args in list(env.board.frames) if a == address]


def send(env):
    env.page.click('#cmd-send')


def fill(env, name, value):
    env.page.fill(f'#arg-{name}', str(value))


def until(env, f, timeout=8):
    """poll_until() that lets Playwright answer the dialogs in the meantime."""
    end = time.time() + timeout
    while not f() and time.time() < end:
        env.page.wait_for_timeout(20)
    return f()


def why(env):
    return env.page.locator('#cmd-reply .cmd-error')


# ------------------------------------------------------------------ the list
def test_list_has_every_command_once(com1):
    page = com1('/run').page
    listed = page.eval_on_selector_all('#cmd-list a', 'as => as.map(a => a.dataset.address)')
    assert sorted(listed) == sorted(COMMANDS) and len(listed) == 138
    assert page.locator('.cmd-cat').count() == len(DATA['categories'])
    assert page.locator('.cmd-cat[data-cat="motion"] p').inner_text() == next(c['summary']['en'] for c in DATA['categories'] if c['id'] == 'motion')
    assert page.eval_on_selector_all('#cmd-list a.is-off', 'as => as.map(a => a.dataset.address)') == ['/setDestIp']


def test_list_collapses_and_follows_the_route(com):
    page = com('/run').page
    assert page.locator('#cmd-list a[data-address="/run"]').get_attribute('aria-current') == 'page'
    page.click('.cmd-cat[data-cat="motion"] summary')
    expect(page.locator('#cmd-list a[data-address="/run"]')).to_be_hidden()
    page.click('.cmd-cat[data-cat="stop"] summary')
    page.click('#cmd-list a[data-address="/softStop"]')
    expect(page.locator('#cmd-page h2')).to_have_text('/softStop')
    assert page.evaluate('location.hash') == '#commands/softStop'
    page.go_back()
    expect(page.locator('#cmd-page h2')).to_have_text('/run')
    expect(page.locator('#cmd-list a[data-address="/run"]')).to_be_visible()
    page.go_forward()
    expect(page.locator('#cmd-page h2')).to_have_text('/softStop')


def test_direct_link_reload_and_combine(tab):
    env = tab('STEP400')
    env.page.goto(TOOL.as_uri() + '#commands/combine/run')
    expect(env.page.locator('#cmd-page h2')).to_have_text('/combine/run')
    env.page.reload()
    expect(env.page.locator('#cmd-page h2')).to_have_text('/combine/run')


def test_search(com):
    page = com('/run').page
    shown = "[...document.querySelectorAll('#cmd-list a')].filter(a => a.checkVisibility()).map(a => a.dataset.address)"
    page.fill('#cmd-search', 'KVAL set')
    assert set(page.evaluate(shown)) == {'/setKval', '/setHoldKval', '/setRunKval', '/setAccKval', '/setDecKval'}
    page.fill('#cmd-search', 'firmware version')                             # in the description
    assert page.evaluate(shown) == ['/getVersion']
    page.fill('#cmd-search', 'no such thing')
    expect(page.locator('#cmd-none')).to_be_visible()
    page.fill('#cmd-search', '')
    expect(page.locator('#cmd-none')).to_be_hidden()
    assert set(page.evaluate(shown)) == set(next(c['commands'] for c in DATA['categories'] if c['id'] == 'motion'))


# ------------------------------------------------------------------ every command
def dgram(address, types, args):
    b = OscMessageBuilder(address)
    for t, a in zip(types, args):
        b.add_arg(a, t)
    return list(b.build().dgram)


@pytest.fixture(scope='module', params=['STEP400', 'STEP800'])
def all_pages(request, chromium):
    """One page without a board, that believes it has one: what a page shows and would send needs no serial port."""
    page = chromium.new_page()
    errors = []
    page.on('pageerror', lambda e: errors.append(str(e)))
    page.goto(TOOL.as_uri() + '#commands')
    page.evaluate("""([product, n]) => { port = {}; writer = { write: async () => {} };
        gate.product = product; Monitor.tick = () => {}; setGate('ready', n); window.sentBytes = [];
        const real = OSC.encode; OSC.encode = (...a) => { const b = real.apply(OSC, a); sentBytes.push([...b]); return b; }; }""",
                  [request.param, 4 if request.param == 'STEP400' else 8])
    page.product, page.errors = request.param, errors
    yield page
    page.close()


@pytest.mark.parametrize('address', COMMANDS)
def test_every_command(all_pages, address):
    page, cmd = all_pages, COMMANDS[address]
    page.evaluate('a => showCommand(a)', address)
    n = 4 if page.product == 'STEP400' else 8
    assert page.inner_text('#cmd-page h2') == address
    first = re.sub(r'`([^`]+)`|\[\[([^\]]+)\]\]', lambda m: m[1] or m[2], cmd['description']['en'].split('\n\n')[0]).replace('\n', ' ')
    assert ' '.join(page.locator('#cmd-text p').first.inner_text().split()) == ' '.join(first.split())
    want = [(a, i) for a in cmd['args'] for i in range(n if a.get('repeat') else 1)]
    assert page.evaluate('commandPage.fields.length') == len(want)
    entry = page.evaluate('readCommand()')
    assert entry is not None, page.inner_text('#cmd-args')
    assert entry['types'] == ''.join({'int': 'i', 'bool': 'i', 'float': 'f', 'string': 's'}[a['type']] for a, _ in want)
    for (arg, i), v in zip(want, entry['args']):
        default = arg.get('default')
        default = default.get(page.product) if isinstance(default, dict) else default
        if default is not None and 'all' not in arg:
            assert v == default
        rng = arg.get('range')
        rng = rng.get(page.product) if isinstance(rng, dict) else rng
        if rng and arg['type'] in ('int', 'float') and 'all' not in arg and 'values' not in arg:
            field = page.locator('#arg-' + arg['name'] + (f'-{i + 1}' if arg.get('repeat') else ''))
            kept = field.input_value()
            for bad in (rng[1] + 1, rng[0] - 1, '1.5' if arg['type'] == 'int' else None, ''):
                if bad is None:
                    continue
                field.fill(str(bad))
                assert page.evaluate('readCommand()') is None and field.get_attribute('aria-invalid') == 'true'
            field.fill(kept)
    assert page.evaluate('readCommand()') == entry
    assert page.evaluate('([a, e]) => [...OSC.encode(a, e.types, ...e.args)]', [address, entry]) == dgram(address, entry['types'], entry['args'])
    off = page.locator('#cmd-send').is_disabled()
    assert off == (address == '/setDestIp' or page.product not in cmd.get('boards', [page.product]))
    assert page.errors == []


def test_ranges_of_the_product(com1):
    for product, top, motors in (('STEP400', 31, 4), ('STEP800', 15, 8)):
        env = com1('/setOverCurrentThreshold', product)
        page = env.page
        assert page.locator('#arg-motorID option').count() == motors + 1 and page.locator('#arg-motorID option').last.get_attribute('value') == '255'
        fill(env, 'OCD_TH', top + 1)
        send(env)
        expect(page.locator('#arg-OCD_TH-err')).to_contain_text(f'out of range (0 to {top})')
        assert frames(env, '/setOverCurrentThreshold') == []
        fill(env, 'OCD_TH', top)
        page.select_option('#arg-motorID', '255')
        send(env)
        assert poll_until(lambda: frames(env, '/setOverCurrentThreshold') == [[255, top]])
        assert env.page.locator('#cmd-log').inner_text().count('/setOverCurrentThreshold') == 1


def test_bool_and_text(com):
    env = com('/enableBusyReport')
    expect(env.page.locator('#cmd-args .tgl-off')).to_be_visible()
    env.page.locator('#arg-enable').click()
    send(env)
    assert poll_until(lambda: frames(env, '/enableBusyReport') == [[1, 1]])
    go(env, '/setConfigName')
    fill(env, 'configName', 'My 設定 "x"')
    send(env)
    assert poll_until(lambda: env.board.config_name == 'My 設定 "x"')


# ------------------------------------------------------------------ the description is text
def test_description_is_never_html(com1):
    page = com1('/run').page
    out = page.evaluate("""() => { const box = document.createElement('div');
      box.append(...textNodes('A <script>window.bad = 1</script> `<img src=x onerror="bad=1">` [[/run]] [[/speed]] [[speedProfile.acc]]\\nsame line\\n\\n- one\\n- two `x`\\n\\n1. first'));
      document.getElementById('cmd-page').append(box);
      return { text: box.textContent, tags: [...box.querySelectorAll('*')].map(e => e.tagName).join(' '), hrefs: [...box.querySelectorAll('a')].map(a => a.getAttribute('href')) }; }""")
    assert '<script>window.bad = 1</script>' in out['text'] and '<img src=x onerror="bad=1">' in out['text']
    assert out['tags'] == 'P CODE A CODE A UL LI LI CODE OL LI'
    assert out['hrefs'] == ['#commands/run', '#config']
    assert page.evaluate('window.bad') is None


def test_no_innerhtml_with_the_text_of_the_specification():
    src = TOOL.parent / 'src' / 'js'
    assert 'innerHTML' not in re.sub(r'//.*', '', (src / 'command-text.js').read_text())
    js = re.sub(r'//.*', '', (src / 'tab-commands.js').read_text())
    assert re.findall(r'innerHTML[^;]*;|insertAdjacentHTML[^;]*;', js) == ['innerHTML = html;', "insertAdjacentHTML('beforeend', curveBox('cc'));"]
    assert set(re.findall(r'fromHtml\((\w+\([^)]*\))\)', js)) == {
        "iconHtml('chevron', 'cmd-arrow')", "iconHtml('chevron-down', 'cds--select__arrow')", "iconHtml('info', c + '__icon')",
        "toggleHtml(id, '', '', '')"}


# ------------------------------------------------------------------ replies
def test_reply_with_the_names_of_the_arguments(com):
    env = com('/getSpeedProfile')
    send(env)
    answer = env.page.locator('#cmd-reply .cmd-answer')
    expect(answer).to_have_count(1)
    expect(answer).to_contain_text('/speedProfile')
    assert answer.locator('dt').all_inner_texts() == ['motorID', 'acc', 'dec', 'maxSpeed']
    env.page.select_option('#arg-motorID', '255')
    send(env)
    expect(answer).to_have_count(4)


def test_reply_without_arguments_and_text(com1):
    env = com1('/getVersion')
    send(env)
    expect(env.page.locator('#cmd-reply')).to_contain_text('STEP400_2.4.0')
    go(env, '/getPositionList')
    send(env)
    assert poll_until(lambda: env.page.locator('#cmd-reply dt').count() == 4)


def test_sent_no_answer_and_error(com):
    env = com('/setMark')
    fill(env, 'MARK', 5)
    send(env)
    expect(env.page.locator('#cmd-reply')).to_have_text('Sent.')
    env.board.motors[0].update(HiZ=False)
    go(env, '/setMicrostepMode')
    send(env)
    expect(why(env)).to_contain_text('/error/command MotorNotHiZ 1')
    env.board.report_errors = False
    env.page.evaluate("REPLY_OF.set('/setMark', '/mark')")
    go(env, '/setMark')
    send(env)
    expect(why(env)).to_have_text('Sent, but the board did not reply.')


def test_osc_error(com1):
    env = com1('/getHomeSw')
    env.page.evaluate("COMMAND.get('/getHomeSw').address = '/getNothing'")
    send(env)
    expect(why(env)).to_contain_text('/error/osc MessageNotMatch')


def log(env, address):
    return env.page.locator('#cmd-log .log-row', has=env.page.locator('.log-address', has_text=re.compile(f'^{address}$')))


@pytest.mark.parametrize('address, report', [('/enableBusyReport', '/busy'), ('/enableHizReport', '/HiZ'), ('/enableMotorStatusReport', '/motorStatus')])
def test_reports_are_in_the_log_and_on_the_page(com, address, report):
    env = com(address)
    env.board.send_reports = True
    box = env.page.locator(f'[data-report="{report}"]')
    expect(box).to_contain_text('none yet')
    assert env.page.is_checked('#cmd-log input[type=checkbox]') is False     # "Hide reports"
    if not env.page.is_checked('#arg-enable'):
        env.page.locator('#arg-enable').click()
    send(env)
    assert poll_until(lambda: frames(env, address))
    env.page.evaluate("void sendMotion('/move', 'ii', [1, 400])")
    assert until(env, lambda: env.board.motors[0]['position'] == 400)
    expect(log(env, report).first).to_be_visible()
    n = env.page.evaluate("a => msgLog.entries.filter(e => e.address === a && e.report).length", report)
    assert n >= 1 and log(env, report).count() == n
    env.page.wait_for_timeout(200)
    expect(box).to_contain_text(f'{report}: {n}, the last one at')


def test_the_log_says_that_reports_are_hidden(com):
    env = com('/enableBusyReport')
    env.board.send_reports = True
    strip = env.page.locator('#cmd-log .log-hidden')
    send(env)
    env.page.wait_for_function('!commandPage.busy')
    expect(strip).to_be_hidden()                                             # they are shown
    env.page.check('#cmd-log input[type=checkbox]', force=True)
    go(env, '/setAcc')
    send(env)
    env.page.wait_for_function('!commandPage.busy')
    expect(strip).to_be_hidden()
    go(env, '/enableBusyReport')
    send(env)
    expect(strip).to_contain_text('Reports are hidden in this log.')
    env.page.click('#cmd-log .log-show')
    expect(strip).to_be_hidden()
    assert env.page.is_checked('#cmd-log input[type=checkbox]') is False


def test_fast_position_reports(com1):
    """All motors every 10 ms (as fast as this fake board can): the page stays quick, and the log keeps its 1000 rows."""
    env = com1('/setPositionReportInterval')
    env.board.send_reports = True
    env.page.select_option('#arg-motorID', '255')
    fill(env, env.page.evaluate("commandPage.fields[1].arg.name"), 10)
    send(env)
    env.page.wait_for_function("msgLog.entries.filter(e => e.address === '/position').length > 200", timeout=15000)
    # 2000 more at once: the work for one
    ms = env.page.evaluate("""() => { const t = performance.now();
        for (let i = 0; i < 2000; i++) deliverOsc({ address: '/position', types: 'ii', args: [1 + i % 4, i] });
        document.body.offsetHeight; return (performance.now() - t) / 2000; }""")
    print(f'{ms:.2f} ms for a report')
    assert env.page.evaluate('msgLog.entries.length') == 1000 and env.page.locator('#cmd-log .log-row').count() == 1000
    assert '/setPositionReportInterval' in env.page.inner_text('#cmd-log .log-row >> nth=0')     # the commands stay


# ------------------------------------------------------------------ what an error means
IGNORED = 'The board ignored the command in the current state of the motor, the driver or the configuration.'
BRAKE_OFF, STANDS = 'The brake of this motor is not enabled in the configuration.', 'Works only while the motor stands.'


@pytest.mark.parametrize('address, more, other', [('/activate', BRAKE_OFF, STANDS), ('/free', BRAKE_OFF, STANDS), ('/move', STANDS, BRAKE_OFF), ('/combine/move', STANDS, BRAKE_OFF)])
def test_command_ignored_is_explained_for_the_command(com, address, more, other):
    env = com('/run')
    if address.endswith('move'):
        send(env)
        assert poll_until(lambda: env.board.motors[0]['motorStatus'])
        env.page.wait_for_function('!commandPage.busy')
    go(env, address)
    send(env)
    text = f'Probably caused by {address}. {IGNORED} {more}'
    expect(why(env)).to_contain_text(text)
    assert other not in why(env).first.inner_text()
    env.page.click('#tab-testrun')
    expect(env.page.locator('#run-refused')).to_contain_text(text + ' (CommandIgnored)')


def test_the_meaning_of_the_errors(com1):
    env = com1('/run')
    said = lambda error, command=None: env.page.evaluate('([e, c]) => errorText(e, c)', [error, command])
    assert said('CommandIgnored') == said('CommandIgnored', '/setKval') == IGNORED
    assert said('HomeSwActivating') == 'The HOME switch is on.'
    assert 'starts only while the switch is off' in said('HomeSwActivating', '/goUntil')
    assert 'settings prohibit' in said('HomeSwActivating', '/combine/run')
    for v in DATA['messages']['/error/command']['args'][0]['values']:        # no command is named when none is known
        assert said(v['value']) and '/' not in said(v['value']), v
    assert env.page.evaluate("Object.values(ERROR_MORE).flatMap(Object.keys).every(a => COMMAND.has(a))")


def test_a_question_is_not_the_cause(com1):
    env = com1('/free')
    env.page.evaluate("void sendOsc('/free', 'i', [1]); void sendOsc('/getSpeedProfile', 'i', [1])")
    env.page.click('#tab-testrun')
    expect(env.page.locator('#run-refused')).to_contain_text('Probably caused by /free.')


# ------------------------------------------------------------------ safety
def test_motion_list_is_that_of_the_firmware(com1):
    assert {a for a, c in COMMANDS.items() if c['safety'] == 'motion'} == MOTION


def test_run_starts_a_session_and_space_stops(com):
    env = com('/run')
    send(env)
    assert poll_until(lambda: env.board.motors[0]['motorStatus'] == 3)
    time.sleep(0.8)                                                          # longer than the time-out of the link
    assert env.board.link_stops == [] and env.page.evaluate('[...Session.motors.keys()]') == [1]
    env.page.keyboard.press('Space')                                         # the focus is on Send
    env.wait_status('All motors have stopped')
    assert cmds(env) == [('/run', [1, 200.0]), ('/hardStop', [1])]


def test_space_never_presses_send_of_a_motion(com):
    env = com('/run')
    env.page.focus('#cmd-send')
    env.page.keyboard.press('Space')
    time.sleep(0.3)
    assert frames(env, '/run') == []


def test_no_limit_but_the_range(com1):
    env = com1('/run')
    env.board.motors[0].update(position=2000000, pos=2000000.0)
    env.board.cfg['driverSettings']['homingSpeed'][0] = 1500.0
    for values in (env.board.running, env.board.cfg):
        values['speedProfile']['maxSpeed'][0] = 5000.0
    for address, fields in (('/run', {'speed': 15625}), ('/runRaw', {'speed': -1048575}), ('/goTo', {'position': -2097152}), ('/goToDir', {'position': -1}),
                            ('/goHome', {}), ('/goMark', {}), ('/move', {'step': 4194303}), ('/homing', {})):
        go(env, address)
        for name, v in fields.items():
            fill(env, name, v)
        send(env)
        assert poll_until(lambda: len(frames(env, address)) == 1), address
        env.page.wait_for_function('!commandPage.busy')
        env.page.click('#btn-estop')
        env.wait_status('All motors have stopped')
        env.page.evaluate("setStatus('')")
    assert frames(env, '/getMark') == [] and frames(env, '/getHomingSpeed') == []


def test_outside_the_range_is_not_sent(com1):
    env = com1('/run')
    for address, field, bad in (('/run', 'speed', 15626), ('/combine/run', 'speed', -15626), ('/move', 'step', 4194304), ('/goTo', 'position', 2097152),
                                ('/runRaw', 'speed', 1048576)):
        go(env, address)
        fill(env, field, bad)
        send(env)
        expect(env.page.locator(f'#arg-{field}-err')).not_to_be_empty()
        assert frames(env, address) == [], address


def test_combined_motion_belongs_to_the_session(com1):
    env = com1('/combine/run')
    send(env)
    assert poll_until(lambda: [m['motorStatus'] for m in env.board.motors[:2]] == [3, 3])
    assert sorted(env.page.evaluate('[...Session.motors.keys()]')) == [1, 2]
    go(env, '/combine/softStop')
    send(env)
    assert poll_until(lambda: [m['motorStatus'] for m in env.board.motors[:2]] == [0, 0])
    assert env.page.evaluate('[...Session.motors.values()].map(m => m.stopSent)') == [True, True]
    assert [a for a, _ in cmds(env)] == ['/combine/run', '/combine/softStop']


def test_servo_mode_starts_and_ends(com1):
    env = com1('/enableServoMode')
    send(env)
    assert poll_until(lambda: env.board.motors[0]['isServoMode'])
    assert env.page.evaluate('Session.inUse') is True
    env.page.locator('#arg-enable').click()
    send(env)
    assert poll_until(lambda: not env.board.motors[0]['isServoMode'])


def test_kval_asks_before_a_large_raise(com):
    env = com('/setRunKval')
    env.dialogs.answers = [False, True]
    fill(env, 'runKVAL', 60)
    send(env)
    env.page.wait_for_function('!commandPage.busy')
    assert len(env.dialogs.messages) == 1 and frames(env, '/setRunKval') == []
    send(env)
    assert until(env, lambda: frames(env, '/setRunKval') == [[1, 60]])
    assert env.dialogs.unexpected == []


def test_a_setting_is_on_the_board_but_not_saved(com):
    env = com('/setAcc')
    fill(env, 'acc', 777)
    send(env)
    expect(env.page.locator('#cmd-reply')).to_contain_text('not saved')
    assert env.page.evaluate("configFields.sent.get('f-speed-acc-0').value") == 777
    go(env, '/setAccRaw')
    fill(env, 'acc', 5000)
    send(env)
    assert frames(env, '/setAccRaw') == []
    fill(env, 'acc', 100)
    send(env)
    assert poll_until(lambda: frames(env, '/setAccRaw') == [[1, 100]])
    assert env.page.evaluate("configFields.sent.get('f-speed-acc-0').value") == pytest.approx(1455.19, abs=.1)


def test_a_refused_setting_is_not_noted(com1):
    env = com1('/setMicrostepMode')
    env.board.motors[0].update(HiZ=False)
    env.page.select_option('#arg-STEP_SEL', '5') if env.page.locator('select#arg-STEP_SEL').count() else fill(env, 'STEP_SEL', 5)
    send(env)
    expect(why(env)).to_contain_text('MotorNotHiZ')
    assert env.page.evaluate('configFields.sent.size') == 0


def test_save_asks_stops_and_saves(com):
    env = com('/setAcc')
    fill(env, 'acc', 777)
    send(env)
    go(env, '/run')
    env.page.wait_for_function('!commandPage.busy')
    send(env)
    expect(env.page.locator('#running-tag')).to_be_visible()                 # the page knows it too
    go(env, '/saveConfig')
    env.dialogs.answers = [False, True]
    send(env)
    env.page.wait_for_function('!commandPage.busy')
    assert 'Motors are running' in env.dialogs.messages[0] and frames(env, '/saveConfig') == []
    send(env)
    expect(env.page.locator('#cmd-reply')).to_contain_text('Saved to SD', timeout=9000)
    names = [a for a, _ in cmds(env)]
    assert names[-1] == '/saveConfig' and any('Stop' in a for a in names) and not env.board.motors[0]['motorStatus']
    assert env.page.evaluate('configFields.sent.size') == 0
    assert env.val('#f-speed-acc-0') == '777' and env.page.evaluate("configDirty.state('f-speed-acc-0')") == 'clean'


def test_save_failed(com1):
    env = com1('/saveConfig')
    env.board.card.remove()
    env.dialogs.answers = [True]
    send(env)
    expect(why(env)).to_contain_text('/error/saveConfig SD open failed')


def test_reset_device(com1):
    env = com1('/resetDevice')
    env.dialogs.answers = [False, True]
    send(env)
    env.page.wait_for_function('!commandPage.busy')
    assert frames(env, '/resetDevice') == []
    env.expect_unplug()
    n = env.board.boot_count
    send(env)
    assert until(env, lambda: env.board.boot_count == n + 1)


def test_reset_driver(com1):
    env = com1('/resetMotorDriver')
    env.dialogs.answers = [False, True]
    send(env)
    env.page.wait_for_function('!commandPage.busy')
    assert 'load' in env.dialogs.messages[0] and frames(env, '/resetMotorDriver') == []
    send(env)
    assert until(env, lambda: frames(env, '/resetMotorDriver') == [[1]])


# the state of the brakes (-1: not enabled), the motor that is sent, the motors in the question
@pytest.mark.parametrize('brakes, motor, asked', [
    ([0, -1, -1, -1], 1, 'motor 1'), ([2, -1, -1, -1], 1, 'motor 1'), ([0, -1, -1, -1], 2, None), ([-1] * 4, 255, None),
    ([-1, 0, -1, -1], 255, 'motor 2'), ([-1, 0, 2, -1], 255, 'motors 2, 3')])
def test_free_asks_when_the_brake_is_enabled(com1, brakes, motor, asked):
    env = com1('/free')
    env.board.brake_state = list(brakes)
    env.dialogs.answers = [False, True] if asked else []
    env.page.select_option('#arg-motorID', str(motor))
    if asked:
        send(env)
        env.page.wait_for_function('!commandPage.busy')
        assert env.dialogs.messages == [f'Release the brake and de-energize {asked}? A load on the shaft may move or fall.']
        assert frames(env, '/free') == []
    send(env)
    assert until(env, lambda: frames(env, '/free') == [[motor]])
    assert len(env.dialogs.messages) == (2 if asked else 0)


def test_free_question_starts_at_cancel(com):
    env = com('/free')
    env.board.brake_state = [0] * 4
    send(env)
    expect(env.page.locator('dialog button')).to_have_text(['Cancel', 'Release'])
    expect(env.page.locator('dialog button').first).to_be_focused()
    env.page.keyboard.press('Enter')
    env.page.wait_for_function('!commandPage.busy')
    assert frames(env, '/free') == []


@pytest.mark.parametrize('why', ['no answer', 'no G reply'])
def test_free_asks_when_the_brake_is_not_known(com1, why):
    env = com1('/free')
    env.dialogs.answers = [False]
    if why == 'no answer':
        env.page.evaluate("void REPLY_OF.set('/getBrakeStatus', '/noSuchMessage')")
    else:                                                # the kind of the board is not known: the motors are asked
        env.page.evaluate("gate.hasBrake = null")
        env.board.brake_state = [0] * 4
    send(env)
    env.page.wait_for_function('!commandPage.busy')
    assert len(env.dialogs.messages) == 1 and frames(env, '/free') == []


def test_free_does_not_ask_on_a_board_without_a_brake(com1):
    env = com1('/free')
    env.page.evaluate("gate.hasBrake = false")
    send(env)
    assert poll_until(lambda: frames(env, '/free') == [[1]])
    assert frames(env, '/getBrakeStatus') == []


def test_whether_there_is_a_brake_is_not_kept_from_the_last_board(com1):
    env = com1('/free')
    assert env.page.evaluate('gate.hasBrake') is True
    env.page.click('#btn-connect')
    env.wait_status('Disconnected')
    assert env.page.evaluate('gate.hasBrake') is None


def test_activate_and_hiz_do_not_ask(com1):
    env = com1('/activate')
    env.board.brake_state = [0] * 4
    for address in ('/activate', '/softHiZ', '/hardHiZ'):
        go(env, address)
        send(env)
        assert until(env, lambda: len(frames(env, address)) == 1), address
        env.page.wait_for_function('!commandPage.busy')
    assert env.dialogs.messages == []


@pytest.mark.parametrize('address', ['/activate', '/free', '/run'])
def test_note(com1, address):
    page = com1(address).page
    note = COMMANDS[address].get('note')
    assert page.locator('#cmd-note').count() == (1 if note else 0) and 'null' not in page.inner_text('#cmd-page')
    if note:
        assert page.inner_text('#cmd-note').strip() == note['en']
        assert page.evaluate("document.getElementById('cmd-note').compareDocumentPosition(document.getElementById('cmd-text')) & 4") == 4


def test_not_over_usb(com):
    env = com('/setDestIp')
    expect(env.page.locator('#cmd-send')).to_be_disabled()
    expect(env.page.locator('#cmd-why')).to_contain_text('Not available over USB')
    env.page.evaluate('onSend()')
    time.sleep(0.2)
    assert frames(env, '/setDestIp') == []


def test_other_board(com1):
    env = com1('/setTval', 'STEP800')
    expect(env.page.locator('#cmd-send')).to_be_disabled()
    expect(env.page.locator('#cmd-why')).to_have_text('Only for STEP400.')


def test_old_firmware_gets_no_frame(tab):
    env = tab('STEP400', fw=(2, 3, 0))
    opened(env, '/getVersion')
    expect(env.page.locator('#cmd-send')).to_be_disabled()
    env.page.evaluate('onSend()')
    env.page.evaluate("sendOsc('/getVersion')")
    time.sleep(0.3)
    assert env.board.frames == [] and 't' not in [c[0] for c in env.board.commands]


def test_without_a_board_everything_but_send(tab):
    env = tab('STEP400')
    env.page.goto(TOOL.as_uri() + '#commands/run')
    expect(env.page.locator('#cmd-send')).to_be_disabled()
    expect(env.page.locator('#cmd-why')).to_have_text('Connect a board')
    fill(env, 'speed', 300)
    env.page.evaluate("copyText = async t => { window.copied = t; return true; }")
    env.page.click('#cmd-copy')
    env.page.wait_for_function('window.copied')
    assert env.page.evaluate('copied') == '/run 1 300.0'


# ------------------------------------------------------------------ copy, curve
def test_copy(com1):
    env = com1('/run')
    env.page.evaluate("copyText = async t => { window.copied = t; return true; }")
    for kind, want in (('osc', '/run 1 200.0'), ('max', '/run 1 200.'), ('python', "client.send_message('/run', [1, 200.0])")):
        env.page.select_option('#cmd-as', kind)
        env.page.evaluate('window.copied = null')
        env.page.click('#cmd-copy')
        env.page.wait_for_function('window.copied')
        assert want in env.page.evaluate('copied').replace('"', "'")
    assert frames(env, '/run') == []


@pytest.mark.parametrize('address, field, value', [('/run', 'speed', 400), ('/move', 'step', 6400), ('/goTo', 'position', 6400), ('/goToDir', 'position', 6400)])
def test_curve(com1, address, field, value):
    env = com1(address)
    expect(env.page.locator('#cc-svg svg')).to_be_visible()
    fill(env, field, value)
    expect(env.page.locator('#cc-peak')).not_to_have_text('—')
    before = env.page.inner_html('#cc-svg')
    fill(env, field, value // 4)
    assert env.page.inner_html('#cc-svg') != before
    fill(env, field, '')
    expect(env.page.locator('#cc-peak')).to_have_text('—')


def test_the_tab_adds_no_polling(com1):
    env = com1('/run')
    expect(env.page.locator('#cc-svg svg')).to_be_visible()
    time.sleep(0.3)
    n = len(env.board.frames)
    time.sleep(1.5)
    assert {a for _, a, _ in env.board.frames[n:]} <= {'/getStatusList'}
