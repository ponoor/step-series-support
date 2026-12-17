"""One real board with firmware v2.3.0 (STEP400 or STEP800), USB only: pytest -m hw.

Separate from test_hw_board.py / test_e2e_hw.py (those need both boards and v2.2.0). Sent over USB:
G T F { R only. No OSC, no motor moves, no firmware writes. Most tests run without an SD card
(v2.3.0 changes nothing without a card); the save test needs a card and is skipped otherwise.
The board is looked at before (out/hw_v230_before.json) and compared at the end of the session.
"""
import copy
import json
import time

import pytest

import hw_protocol as hp
from testlib import OUT

pytestmark = pytest.mark.hw

MSG_FILENAME = "Filename must be /config.txt or /*.json (not starting with '.'), at most 63 bytes"
ERR_FILENAME = {'result': 'error', 'message': MSG_FILENAME}


def _find(product):
    for p in hp.usb_ports():
        holders = hp.port_holders(p['device'])
        if holders:
            pytest.fail(f'{p["device"]} is used by another process: {holders}')
        info = hp.identify(p['device'])
        if info['product'] == product and info['G']['board']['firmwareVersion'] == [2, 3, 0]:
            return hp.Board(info['product'], p, info['G'], info['T'])
    return None


class V230:
    def __init__(self, board):
        self.board = board
        self.G0 = copy.deepcopy(board.G)
        self.fname0 = board.G['board']['configFilename']
        self.sd = board.T['board']['sdInitialized']

    def G(self):
        with self.board.line() as ln:
            return ln.get_config()

    def same_as_before(self):
        return hp.diff(self.G0, self.G())


@pytest.fixture(scope='module', params=['STEP400', 'STEP800'])
def v230(request):
    product = request.param
    board = _find(product)
    if board is None:
        pytest.skip(f'no {product} with firmware v2.3.0 on USB')
    h = V230(board)
    OUT.mkdir(exist_ok=True)
    (OUT / f'hw_v230_before_{product}.json').write_text(json.dumps(dict(G=h.G0, T=board.T), indent=1))
    yield h
    # put the file name back (RAM only) and look again
    with board.line() as ln:
        ln.send_filename(h.fname0)
    d = hp.diff(h.G0, h.G())
    (OUT / f'hw_v230_after_{product}.json').write_text(json.dumps(dict(diff=d, G=h.G()), indent=1))
    assert not d, d


def restore_state(h):
    """Put the board back as in `G0` (F, {, R) and compare G (volatile keys left out).

    Only for the tests with a card. It does not restore the file on the card byte for byte: the file
    is written again from G0 in the firmware's own layout, and a board that started without a
    configuration file is left with a new one (G cannot tell: v2.3.0 reports configVersion [1, 2]
    and the product then too). Copy the card's files before such a run and put them back after."""
    with h.board.line() as ln:
        r = ln.send_filename(h.fname0)
        assert r and r['result'] == 'ok', r
        r = ln.send_config(h.G0)
        assert r and r['result'] == 'ok', r
    hp.reboot_and_wait(h.board)
    h.board.refresh()
    d = hp.diff(hp._strip_volatile(h.G0), hp._strip_volatile(h.board.G))
    assert not d, d


def long_name(total):
    return '/' + 'x' * (total - 6) + '.json'


# ------------------------------------------------------------------ F
@pytest.mark.parametrize('name', [
    '/sub/a.json', '/a.txt', '/.hidden.json', '/a"b.json', '/a\\b.json', long_name(64), 'config.txt'])
def test_F_rejects_names_outside_the_rule(v230, name):
    with v230.board.line() as ln:
        r = ln.send_filename(name)
    assert r == ERR_FILENAME
    assert v230.G()['board']['configFilename'] == v230.fname0


@pytest.mark.parametrize('name', ['/CONFIG.TXT', '/a.json', long_name(63)])
def test_F_accepts_names_inside_the_rule(v230, name):
    assert len(name) <= 63
    with v230.board.line() as ln:
        r = ln.send_filename(name)
    assert r and r['result'] == 'ok' and r.get('configFilename') == name, r
    assert v230.G()['board']['configFilename'] == name
    with v230.board.line() as ln:
        r = ln.send_filename(v230.fname0)
    assert r['result'] == 'ok'
    assert v230.G()['board']['configFilename'] == v230.fname0


# ------------------------------------------------------------------ { without a card
def changed(G):
    c = copy.deepcopy(G)
    c['voltageMode']['KVAL_RUN'][0] = 300          # out of range
    c['voltageMode']['KVAL_HOLD'][1] = 20
    c['information']['configName'] = 'changed by test'
    c['driverSettings']['homingDirection'][0] = True
    return c


def test_brace_without_a_card_changes_nothing(v230):
    if v230.sd:
        pytest.skip('a card is inserted: this test is for the board without one')
    with v230.board.line() as ln:
        r = ln.send_config(changed(v230.G0))
    assert r == {'result': 'error', 'message': 'No SD card'}
    assert v230.same_as_before() == []


def test_unparsable_brace(v230):
    # with or without a card: the parse fails before the save
    with v230.board.line() as ln:
        r = ln.send_config(None, raw=b'{"network":{"myIp":[1,2,}}')
    assert r and r['result'] == 'error' and r['message'] == 'JSON parse failed', r
    assert v230.same_as_before() == []


def test_braces_inside_a_string_do_not_end_the_json(v230):
    cfg = copy.deepcopy(v230.G0)
    cfg['information']['configName'] = 'a{b}c'
    with v230.board.line() as ln:
        r = ln.send_config(cfg)
        # one line came back; then G answers (the receive did not stop in the middle)
        g = ln.get_config()
    if v230.sd:
        assert r and r['result'] == 'ok', r
        assert g['information']['configName'] == 'a{b}c'
        restore_state(v230)
    else:
        assert r == {'result': 'error', 'message': 'No SD card'}
        assert hp.diff(v230.G0, g) == []


# ------------------------------------------------------------------ T
def test_T_has_ocd_and_stall_booleans(v230):
    with v230.board.line() as ln:
        T = ln.get_status()
    assert len(T['motors']) == v230.G0['board']['numMotors']
    for i, m in enumerate(T['motors']):
        assert isinstance(m['ocd'], bool) and isinstance(m['stall'], bool), (i, m)


# ------------------------------------------------------------------ { with a card
def test_save_with_a_card_clamps_and_warns(v230):
    if not v230.sd:
        pytest.skip('no SD card in the board (sdInitialized is false): the save is checked only with a card')
    cfg = copy.deepcopy(v230.G0)
    cfg['voltageMode']['KVAL_RUN'][0] = 300
    cfg['voltageMode']['ST_SLP'][0] = 'x'
    cfg['driverSettings']['homingDirection'][0] = 1
    ip0 = v230.board.T['board']['myIp']
    cfg['network']['myIp'] = cfg['network']['myIp'][:3] + [(cfg['network']['myIp'][3] + 50) % 200 + 1]
    try:
        with v230.board.line() as ln:
            r = ln.send_config(cfg)
            g = ln.get_config()
            t = ln.get_status()
        # G: the saved settings; T: the running values, unchanged until a reboot
        assert g['network']['myIp'] == cfg['network']['myIp']
        assert t['board']['myIp'] == ip0, (t['board']['myIp'], ip0)
        assert r['result'] == 'ok' and r['message'] == "Saved to SD. Reboot (send 'R') to apply.", r
        assert 'voltageMode.KVAL_RUN[0]: out of range, clamped' in r['warnings']
        assert 'voltageMode.ST_SLP[0]: wrong type, ignored' in r['warnings']
        assert g['voltageMode']['KVAL_RUN'][0] == 255
        assert g['driverSettings']['homingDirection'][0] is True
    finally:
        restore_state(v230)


# ------------------------------------------------------------------ the tool in a browser, on the real board
def test_tool_on_the_real_board(v230, make_env):
    from playwright.sync_api import expect
    from serial_backend import SerialBridge
    b = v230.board
    bridge = SerialBridge(b.device, resolver=lambda: b.find_again(25)['device'], settle=0.8)
    env = make_env(b.product, board=bridge, viewport=(1400, 1000))
    try:
        env.open().page.click('#btn-connect')
        env.wait_status('Config loaded from board', timeout=15000)
        assert env.page.locator('#bi-fw').inner_text() == '2.3.0'
        assert env.page.locator('#bi-product').inner_text() == b.product
        env.page.click('#btn-poll')
        expect(env.page.locator('#rt-board')).to_contain_text(b.product, timeout=10000)
        axes = v230.G0['board']['numMotors']

        def cells(label):
            return env.page.eval_on_selector_all(f'#rt-motors tbody tr:has(td:text-is("{label}")) td .badge',
                                                 'bs => bs.map(x => x.innerText)')
        ocd, stall = cells('OCD'), cells('Stall')
        assert len(ocd) == len(stall) == axes, (ocd, stall)
        assert all(t in ('OK', 'OCD') for t in ocd) and all(t in ('OK', 'STALL') for t in stall), (ocd, stall)
        if v230.sd:
            # a save of the values read (nothing out of range): the v2.3.0 confirm, no warnings
            env.dialogs.answers = [False]
            env.page.click('#btn-save')
            env.wait_status('Saved to SD', timeout=15000)
            assert env.dialogs.messages == [
                f"Config saved to {v230.fname0}.\n\nThe saved values take effect after a reboot. "
                'Until then the board keeps running with its current values.\n\nReboot now?']
        else:
            env.page.click('#btn-save')
            env.wait_err('Save failed: No SD card', timeout=15000)
            assert 'restart it after inserting a card' in env.err()
        env.page.evaluate("document.querySelectorAll('details').forEach(d => d.open = true)")
        env.shot(f'hw_v230_{b.product}_status')
    finally:
        env.page.context.close()
        end = time.time() + 10
        while time.time() < end and hp.port_holders(b.device):
            time.sleep(0.1)
    assert hp.port_holders(b.device) == []
