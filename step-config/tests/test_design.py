"""The look (Carbon + the ponoor theme) and the marks of changed fields in the Config tab."""
import json
import re
import time

import pytest
from playwright.sync_api import expect

from testlib import TEMPLATES, TOOL, make_card, poll_until, sent_json, wait_boot

KVAL = '#f-voltage-KVAL_RUN-0'


@pytest.fixture
def env(make_env):
    return make_env('STEP400', card=make_card('STEP400')).open().connect()


def marked(env):
    return env.page.eval_on_selector_all('.fld.is-edited', 'es => es.map(e => e.dataset.fld)')


def save_text(env):
    return env.page.inner_text('#btn-save')


# ------------------------------------------------------------------ changed fields
def test_a_change_is_marked_and_the_old_value_takes_the_mark_away(env):
    assert marked(env) == [] and save_text(env) == '↑ Save to SD'
    old = env.val(KVAL)
    env.set(KVAL, 99)
    env.set('#net-myIp-3', 7)
    env.set('#net-myIp-2', 7)                    # the address is one field
    env.page.locator('#net-isMyIpAddId').click()
    assert marked(env) == ['net-myIp', 'net-isMyIpAddId', KVAL[1:]]
    assert save_text(env) == '↑ Save to SD (3)'
    counts = env.page.eval_on_selector_all('.panel-count:not([hidden])', "es => es.map(e => [e.closest('details').dataset.panel, e.innerText])")
    assert counts == [['network', '2 edited'], ['voltage', '1 edited']]
    assert env.page.locator('#tab-config .tab-dot').count() == 1
    assert env.page.locator(f'[data-fld="{KVAL[1:]}"] .fld-edited').is_visible()
    env.set(KVAL, old + '.0')                    # the same number
    assert KVAL[1:] not in marked(env)


def test_undo_puts_the_loaded_value_back(env):
    before = env.page.evaluate('JSON.stringify(assembleConfig())')
    env.set(KVAL, 99)
    env.set('#net-gateway-0', 1)
    env.page.click('#mac-hex-btn')
    env.set('#net-mac-0', 'ff')
    env.set('#bi-cfgname', 'other')
    env.page.locator('#f-alarm-reportBUSY-1').check()
    env.page.select_option('#f-driver-slewRate-0', '1')
    assert len(marked(env)) == 6
    for key in marked(env):
        env.page.click(f'[data-fld="{key}"] .fld-undo')
        assert key not in marked(env)
    assert env.val('#net-mac-0') == '60'         # 96, in the notation that is shown
    assert env.page.evaluate('JSON.stringify(assembleConfig())') == before


def test_hex_and_reading_change_nothing(env):
    env.page.click('#mac-hex-btn')
    assert marked(env) == []
    env.page.click('#btn-read')
    env.wait_status('Config loaded from board')
    assert marked(env) == []


def test_copy_to_all_marks_the_changed_motors(env):
    env.set(KVAL, 99)
    env.page.click('#copy-voltage')
    assert marked(env) == [f'f-voltage-KVAL_RUN-{i}' for i in range(4)]


def test_download_keeps_the_marks_and_save_removes_them(env):
    env.set(KVAL, 99)
    env.download()
    assert save_text(env).endswith('(1)')
    env.dialogs.answers = [False]
    m = env.backend.mark()
    env.page.click('#btn-save')
    env.wait_status('Saved to SD')
    assert marked(env) == [] and save_text(env) == '↑ Save to SD'
    assert sent_json(env.backend, m)['voltageMode']['KVAL_RUN'][0] == 99
    env.set(KVAL, 98)                            # against the saved value now
    env.page.click(f'[data-fld="{KVAL[1:]}"] .fld-undo')
    assert env.val(KVAL) == '99'


def test_a_failed_save_keeps_the_marks(env):
    env.board.card.remove()
    env.set(KVAL, 99)
    env.page.click('#btn-save')
    env.wait_err('SD open failed')
    assert marked(env) == [KVAL[1:]]


def test_a_change_while_the_board_saves_is_still_unsaved(env):
    slow = env.board._brace_v23

    async def brace(*a):
        import asyncio
        await asyncio.sleep(0.8)
        return await slow(*a)
    env.board._brace_v23 = brace
    env.set(KVAL, 99)
    env.dialogs.answers = [False]
    env.page.click('#btn-save')
    env.wait_status('Saving')
    env.set(KVAL, 100)
    env.wait_status('Saved to SD')
    assert marked(env) == [KVAL[1:]] and env.page.evaluate("configDirty.base('f-voltage-KVAL_RUN-0')") == 99


def test_number_of_axes_of_a_file(make_env):
    env = make_env('STEP400').open()
    env.set(KVAL, 5)
    assert marked(env) == []                     # nothing loaded: nothing to compare with
    env.load_file(TEMPLATES / 'configTemplate_step400.json')
    env.wait_status('Loaded from file')
    env.page.select_option('#bi-axes-sel', '8')
    assert marked(env) == ['bi-axes-sel']
    env.page.click('[data-fld="bi-axes-sel"] .fld-undo')
    assert marked(env) == [] and len(env.header_cells('#speed-tbl')) == 5


# ------------------------------------------------------------------ questions about unsaved changes
def test_read_asks_and_cancel_sends_nothing(env):
    env.set(KVAL, 99)
    m = env.backend.mark()
    env.dialogs.answers = [False]
    env.page.click('#btn-read')
    poll_until(lambda: env.dialogs.messages)
    time.sleep(0.2)
    assert '1 unsaved change.' in env.dialogs.messages[0]
    assert env.backend.sent(m) == '' and env.val(KVAL) == '99'


@pytest.mark.parametrize('drop', [True, False])
def test_connecting_again_does_not_drop_changes_without_asking(env, drop):
    board = env.val(KVAL)
    env.page.click('#btn-connect')
    env.wait_status('Disconnected')
    env.set(KVAL, 99)
    env.connect(wait_status='your unsaved changes')
    env.page.wait_for_selector('dialog.dlg')
    time.sleep(0.3)                              # unanswered: the connection is complete all the same
    assert env.page.evaluate('port !== null && lastFw !== null')
    env.page.get_by_role('button', name='Discard and read' if drop else 'Keep my changes').click()
    expect(env.page.locator('dialog.dlg')).to_have_count(0)
    assert env.val(KVAL) == (board if drop else '99')
    assert len(marked(env)) == (0 if drop else 1)


@pytest.mark.parametrize('changed', [True, False])
def test_leaving_the_page_asks_only_with_unsaved_changes(env, changed):
    env.page.click(KVAL)
    if changed:
        env.set(KVAL, 99)
    env.dialogs.answers = [True]
    env.page.reload()
    assert len(env.dialogs.messages) == int(changed)


def test_reboot_answered_after_the_cable_is_out(env):
    env.expect_unplug()
    env.page.click('#btn-reboot')
    env.page.wait_for_selector('dialog.dlg')
    env.backend.disconnect(stay_unplugged=True)
    expect(env.page.locator('#dc-banner')).to_be_visible()
    env.page.get_by_role('button', name='Reboot').last.click()
    env.wait_err('was not told to reboot')


# ------------------------------------------------------------------ messages under the fields
def test_what_is_wrong_is_said_under_the_field(env):
    note = lambda key: env.page.inner_text(f'#note-{key} .fld-err')
    env.set(KVAL, 256)
    assert note(KVAL[1:]) == '256 is out of range (0 to 255)' and env.val(KVAL) == '256'
    assert env.page.get_attribute(KVAL, 'aria-invalid') == 'true'
    env.set(KVAL, 1.5)
    assert note(KVAL[1:]) == '1.5 is not an integer'
    env.set(KVAL, 10)
    assert env.page.get_attribute(KVAL, 'aria-invalid') is None
    env.set('#net-myIp-1', '')
    assert note('net-myIp') == 'not a number'
    env.set('#bi-cfgname', 'a{')
    assert 'cannot be used' in note('bi-cfgname')
    env.fn('/a.csv')
    assert 'must be /config.txt or a .json file' in env.page.inner_text('#sd-filename-error')


def test_no_field_is_marked_wrong_after_a_read(make_env):
    for product in ('STEP400', 'STEP800'):
        env = make_env(product).open().connect()
        assert env.page.locator('#pane-config [aria-invalid=true]').count() == 0


def test_the_latest_message_stays_its_full_time(env400):
    env = env400.open()
    env.page.clock.install()
    env.page.evaluate("showErr('first')")
    env.page.clock.run_for(6000)
    env.page.evaluate("showErr('second', 'warning')")
    env.page.clock.run_for(6000)
    assert 'second' in env.err() and 'Warning' in env.err()
    env.page.click('#err-banner button')
    assert env.err() == ''


def test_a_row_is_low_and_grows_only_for_a_mark_or_a_message(env):
    height = lambda: env.page.eval_on_selector(KVAL, "e => e.closest('tr').offsetHeight")
    low = height()
    assert low <= 40
    old = env.val(KVAL)
    env.set(KVAL, 99)
    assert height() > low
    env.set(KVAL, old)
    assert height() == low


# ------------------------------------------------------------------ keyboard
def test_tooltip_with_the_keyboard(env):
    tip = env.page.locator('#voltage-tbl .tip').first
    title = tip.get_attribute('title')
    tip.focus()
    # the focus scrolls it into view, and a scroll closes the tooltip: the event comes with the next frame
    env.page.evaluate('new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))')
    env.page.keyboard.press('Enter')
    box = env.page.locator('#tip-box')
    assert box.inner_text() == title and tip.get_attribute('aria-expanded') == 'true'
    env.page.keyboard.press('Escape')
    assert box.is_hidden() and tip.get_attribute('title') == title
    env.page.keyboard.press('Space')
    env.page.keyboard.press('Tab')
    assert box.is_hidden() and tip.get_attribute('title') == title


def test_toggle_and_undo_with_the_keyboard(env):
    t = env.page.locator('#f-alarm-reportBUSY-0')
    t.focus()
    env.page.keyboard.press('Space')
    assert t.is_checked() and marked(env) == ['f-alarm-reportBUSY-0']
    assert env.page.inner_text('[data-fld="f-alarm-reportBUSY-0"] .cds--toggle__text') == 'On'
    env.page.keyboard.press('Tab')
    env.page.keyboard.press('Enter')
    assert not t.is_checked() and marked(env) == []
    assert env.page.evaluate('document.activeElement.id') == 'f-alarm-reportBUSY-0'


def test_every_control_has_a_name_and_a_visible_focus(env):
    bad = env.page.evaluate("""() => [...document.querySelectorAll('button, input:not([type=file]), select, summary, a')]
        .filter(e => e.checkVisibility({ visibilityProperty: true })).filter(e => {
          const name = e.getAttribute('aria-label') || e.innerText || e.labels?.[0]?.innerText;
          return !name || !name.trim(); }).map(e => e.outerHTML.slice(0, 120))""")
    assert bad == []
    missing = []
    for sel in ('#btn-read', '#btn-save', '#btn-load', '#tab-testrun', 'summary', KVAL, '#f-alarm-OCThreshold-0',
                '#f-alarm-reportBUSY-0', '.tip', '#sd-filename'):
        look = """s => { const e = document.querySelector(s), t = e.type === 'checkbox' ? e.nextElementSibling.firstChild : e, c = getComputedStyle(t);
                   return [c.outlineStyle, c.outlineColor, c.boxShadow, c.borderColor].join('|'); }"""
        env.page.evaluate('document.activeElement.blur()')
        env.page.keyboard.press('Tab')           # so that :focus-visible applies
        env.page.evaluate('document.activeElement.blur()')
        time.sleep(0.15)
        a = env.page.evaluate(look, sel)
        env.page.focus(sel)
        time.sleep(0.15)
        if env.page.evaluate(look, sel) == a:
            missing.append(sel)
    assert missing == []


def test_expand_and_collapse_all(env):
    n = env.page.locator('#pane-config details').count()
    env.page.click('#btn-collapse-all')
    assert env.page.locator('#pane-config details[open]').count() == 0
    env.page.click('#btn-expand-all')
    assert env.page.locator('#pane-config details[open]').count() == n


# ------------------------------------------------------------------ colours and layout
CONTRAST = """() => {
  const cv = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
  const px = cs => { cv.clearRect(0, 0, 1, 1); cv.fillStyle = '#fff'; cv.fillRect(0, 0, 1, 1); for (const c of cs) { cv.fillStyle = c; cv.fillRect(0, 0, 1, 1); } return [...cv.getImageData(0, 0, 1, 1).data].slice(0, 3); };
  const lum = c => { const [r, g, b] = c.map(v => { v /= 255; return v <= .03928 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4; }); return .2126 * r + .7152 * g + .0722 * b; };
  const low = [];
  const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  let n = 0;
  while (w.nextNode()) {
    const e = w.currentNode.parentElement;
    if (!w.currentNode.data.trim() || !e.checkVisibility({ visibilityProperty: true }) || e.closest(':disabled, script, option')) continue;
    const bgs = []; for (let p = e; p; p = p.parentElement) bgs.unshift(getComputedStyle(p).backgroundColor);
    const a = lum(px(bgs)), b = lum(px([...bgs, getComputedStyle(e).color]));
    const c = (Math.max(a, b) + .05) / (Math.min(a, b) + .05); n++;
    if (c < 4.5) low.push([w.currentNode.data.trim().slice(0, 40), +c.toFixed(2)]);
  }
  return [n, low];
}"""


def test_contrast_of_all_text(env):
    env.board.motors[0]['ocd'] = env.board.motors[1]['stall'] = True
    env.page.click('#btn-poll')
    expect(env.page.locator('#rt-board')).to_contain_text('STEP400')
    env.set(KVAL, 256)
    env.fn('/a.csv')
    env.page.evaluate("showErr('x'); document.getElementById('dc-banner').hidden = false; document.getElementById('no-serial').hidden = false")
    time.sleep(0.3)                              # transitions
    n, low = env.page.evaluate(CONTRAST)
    assert n > 200 and low == []


def test_only_the_light_theme(make_env):
    env = make_env('STEP400', scheme='dark').open()
    assert env.page.evaluate("getComputedStyle(document.body).backgroundColor") == 'rgb(255, 255, 255)'


def test_own_css_and_scripts_use_only_the_tokens():
    src = TOOL.parent / 'src'
    for p in [src / 'css/base.css', src / 'css/tabs.css', src / 'css/testrun.css', src / 'css/values.css', *(src / 'js').rglob('*.js')]:
        text = re.sub(r'/\*.*?\*/', '', p.read_text(), flags=re.S)
        assert not re.search(r"(?<![\w&'\"-])#[0-9a-fA-F]{3}(?:[0-9a-fA-F]{3})?\b(?!-)|\brgba?\(|\bhsla?\(", text), p.name
        assert 'border-radius' not in text.replace('border-radius:50%', '') and 'prefers-color-scheme' not in text
        assert not re.search(r'(?<![-\w])color:\s*var\(--ponoor-(orange|yellow|gray)\)', text), p.name


@pytest.mark.parametrize('product', ['STEP400', 'STEP800'])
@pytest.mark.parametrize('width', [1500, 1120, 700])
def test_the_page_itself_never_scrolls_sideways(make_env, product, width):
    env = make_env(product, viewport=(width, 900)).open().connect()
    env.page.click('#btn-poll')
    expect(env.page.locator('#rt-board')).to_contain_text(product)
    env.page.locator('#net-fields').scroll_into_view_if_needed()
    assert env.page.evaluate('document.documentElement.scrollWidth <= innerWidth')
    columns = env.page.evaluate("getComputedStyle(document.getElementById('net-fields')).gridTemplateColumns.split(' ').length")
    assert columns == (2 if width > 1120 else 1)
    # no field lies over the next one; the first column stays when the table is scrolled
    assert env.page.evaluate("""() => [...document.querySelectorAll('.ax-tbl tr')].every(r => { const c = [...r.querySelectorAll('.fld')].map(f => f.getBoundingClientRect());
        return c.every((b, i) => !i || c[i - 1].right <= b.left + 1); })""")
    kept = env.page.evaluate("""() => { const t = document.getElementById('driver-tbl'), c = t.querySelector('td'); t.scrollLeft = 300;
        return [t.scrollLeft, c.getBoundingClientRect().left - t.getBoundingClientRect().left]; }""")
    assert kept[0] == 0 or 0 <= kept[1] < 1
