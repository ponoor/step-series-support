"""The tabs, the state of the gate in them, and the built page."""
import pathlib
import re

import pytest

from osc_util import tab  # noqa: F401
from testlib import TOOL

SRC = TOOL.parent / 'src'
PANES = "['config', 'testrun', 'commands'].filter(n => !document.getElementById('pane-' + n).hidden)"


def shown(env):
    return env.page.evaluate(PANES), env.page.locator('#tabs a[aria-current]').inner_text()


def test_tabs_follow_the_hash_and_the_links(tab):
    env = tab().open()
    assert shown(env) == (['config'], 'Config')
    env.page.click('#tab-testrun')
    env.page.wait_for_function("!document.getElementById('pane-testrun').hidden")
    assert shown(env) == (['testrun'], 'Test run') and env.page.url.endswith('#testrun')
    env.page.click('#tab-commands')
    env.page.wait_for_function("!document.getElementById('pane-commands').hidden")
    env.page.go_back()
    env.page.wait_for_function("!document.getElementById('pane-testrun').hidden")
    env.page.goto(TOOL.as_uri() + '#commands/run')                     # opened by a link
    env.page.reload()
    assert shown(env) == (['commands'], 'Commands') and env.page.evaluate('shownCommand') == '/run'


@pytest.mark.parametrize('hash_,want', [
    ('', ('config', None)), ('#nothing', ('config', None)), ('#config', ('config', None)), ('#testrun', ('testrun', None)),
    ('#commands', ('commands', None)), ('#commands/', ('commands', None)), ('#commands/run', ('commands', '/run')),
    ('#commands/combine/run', ('commands', '/combine/run')), ('#commands/%', ('commands', None)), ('#toString', ('config', None)),
])
def test_routes(env400, hash_, want):
    r = env400.open().page.evaluate('h => parseRoute(h)', hash_)
    assert (r['tab'], r['address']) == want


def test_an_unknown_command_is_none(env400):
    env400.page.goto(TOOL.as_uri() + '#commands/noSuchCommand')
    assert env400.page.evaluate('shownCommand') is None


@pytest.mark.parametrize('pane', ['testrun', 'commands'])
def test_gate_is_shown_and_nothing_can_be_sent_unless_ready(make_env, pane):
    def state(env):
        off = "document.getElementById('testrun-body').inert" if pane == 'testrun' else "document.getElementById('cmd-send').disabled"
        return env.page.inner_text(f'#{pane}-gate'), env.page.evaluate(off)
    env = make_env('STEP400', fw=(2, 4, 0)).open()
    env.page.click(f'#tab-{pane}')
    if pane == 'commands':                                               # this one can be read without a board
        env.page.evaluate("location.hash = '#commands/getVersion'")
        env.page.wait_for_selector('#cmd-send')
    assert state(env) == ('Connect a board', True)
    env.connect()                                                      # the toolbar is there in every tab
    assert state(env) == ('Ready', False)
    env.page.click('#btn-connect')
    env.wait_status('Disconnected')
    assert state(env) == ('Connect a board', True)
    env.board.fw = (2, 3, 0)
    env.connect()
    assert state(env) == ('This board runs firmware v2.3.0. Test run, Commands and Servo need firmware v2.4.0 or later. Update the firmware to use them. Firmware update ↗', True)


def test_the_tab_does_not_touch_the_connection_or_the_form(make_env):
    env = make_env('STEP400').open().connect()
    env.page.click('#btn-poll')
    env.set('#bi-cfgname', 'typed')
    env.page.click('#tab-testrun')
    env.page.click('#tab-config')
    assert env.val('#bi-cfgname') == 'typed' and env.page.evaluate('isPolling && port !== null')
    assert env.backend.connections == 1


def test_every_text_key_is_in_the_dictionary(env400):
    keys = set(re.findall(r"'(gate\.\w+|dialog\.\w+)'", ''.join(p.read_text() for p in (SRC / 'js').rglob('*.js') if p.name != 'i18n.js')))
    used = set(re.findall(r"\bt\('([^']+)'", ''.join(p.read_text() for p in (SRC / 'js').rglob('*.js') if p.name != 'i18n.js')))
    page = env400.open().page
    # t('val.' + name) and t('curve.' + part)
    # t('servo.' + name), t('servo.tip.' + gain), t('servo.m.' + metric); the hints come back from stepHint() as keys
    assert {k for k in used if k.endswith('.')} == {'val.', 'curve.', 'servo.', 'servo.tip.', 'servo.m.', 'servo.mtip.'}
    used -= {'val.', 'curve.', 'servo.', 'servo.tip.', 'servo.m.', 'servo.mtip.'}
    used |= set(re.findall(r"'(servo\.hint\.\w+)'", (SRC / 'js/servo-analysis.js').read_text()))
    used |= {'servo.' + k for k in ('position', 'target', 'error', 'speed', 'rate')} | {'servo.tip.' + k for k in ('kP', 'kI', 'kD')}
    used |= {'servo.m.' + k for k in ('overshoot', 'rise', 'settle', 'steady', 'oscillation', 'tau')}
    used |= {'servo.mtip.' + k for k in ('overshoot', 'rise', 'settle', 'steady', 'oscillation', 'tau')}
    used |= {'servo.tip.' + k for k in ('target', 'error', 'live', 'gains', 'step', 'here')}
    used |= set(re.findall(r"'(val\.(?:raise|lost)\w+|val\.lost)'", (SRC / 'js/run-values.js').read_text()))      # chosen with ? :
    used |= set(page.evaluate("[...Object.keys(VALUE_PARTS), ...RUN_VALUES.flatMap(f => [f.key, f.key + 'Tip'])].map(k => 'val.' + k).concat(CURVE_PARTS.map(p => 'curve.' + p))"))
    assert keys | used == set(page.evaluate('Object.keys(TEXTS.en)'))


def test_t_replaces_names_and_falls_back_to_english(env400):
    got = env400.open().page.evaluate("""(() => { TEXTS.en['x'] = '{n} of {m}'; TEXTS.ja = {}; uiLang = 'ja';
        let e = ''; try { t('none'); } catch (x) { e = x.message; } return [t('x', { n: 1 }), e]; })()""")
    assert got == ['1 of {m}', 'no text for none']


def test_built_page_is_one_classic_script_and_loads_nothing(tab):
    env = tab()
    reqs = []
    env.page.on('request', lambda r: reqs.append(r.url))
    env.open()
    assert env.page.evaluate("[document.scripts.length, document.scripts[0].type, document.scripts[0].src, document.querySelectorAll('link').length]") == [1, '', '', 0]
    assert [r for r in reqs if r != TOOL.as_uri()] == []              # Firefox does not report the page itself
    assert not re.search(r'@import|url\(', ''.join(p.read_text() for p in (SRC / 'css').glob('*.css')))
    assert TOOL.stat().st_size < 750_000


def test_inline_handlers_find_their_functions(env400):
    env = env400.open()
    names = env.page.evaluate("[...document.querySelectorAll('[onclick],[onchange]')].map(e => (e.getAttribute('onclick') || e.getAttribute('onchange')).match(/^\\w+/)[0])")
    assert len(names) >= 9 and env.page.evaluate("ns => ns.filter(n => typeof window[n] !== 'function')", names) == []
