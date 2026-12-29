"""serial-link.js: frames and text on one connection, the gate for frames, the log."""
import time

import pytest

from osc_util import CATCH, NOTHING, TRY_ALL, osc, slip, tab  # noqa: F401
from testlib import make_card, poll_until

FW24 = dict(fw=(2, 4, 0))
IDLE = 0xE603          # STATUS of an idle PowerSTEP01: HiZ, not busy, no alarm (those bits are active low)


def tx(env, mark=0):
    return b''.join(e['data'] for e in env.backend.since(mark, 'tx'))


def gate(env):
    return env.page.evaluate('gate.state')


# ------------------------------------------------------------------ frames and text together
def test_frames_and_text_commands_on_one_connection(tab):
    env = tab(card=make_card('STEP400', name='mixed'), noise=True, **FW24).open().connect()
    env.page.evaluate(CATCH)
    env.page.click('#btn-poll')
    for i in range(20):
        env.page.evaluate(f"(async () => {{ await sendOsc('/getStatus', 'i', [{i % 4 + 1}]); await sendOsc('/getVersion'); }})()")
    env.page.click('#btn-read')
    asked = "window.__got.filter(m => m.address !== '/statusList')"             # that is the polling
    assert poll_until(lambda: env.page.evaluate(asked + '.length') == 40)
    got = env.page.evaluate(asked)
    assert [g['args'] for g in got if g['address'] == '/status'] == [[i % 4 + 1, IDLE] for i in range(20)]
    env.wait_status('Config loaded from board')
    assert env.val('#bi-cfgname') == 'mixed'
    assert 'STEP400' in env.page.locator('#rt-board').inner_text()
    assert not {'t', 'm', 'c', 's', 'p', 'R'} & set(env.board.commands)


# ------------------------------------------------------------------ the gate: nothing to old firmware
def test_control_a_frame_moves_the_motors_of_old_firmware(env400):
    """The danger is real, and the fake shows it: the bytes of /getVersion on v2.3.0."""
    env = env400.open().connect()
    env.page.evaluate("sendBytes(slipEncode(OSC.encode('/getVersion')))")      # past the gate, on purpose
    assert poll_until(lambda: 't' in env.board.commands)
    env.expect_unplug()
    env.page.evaluate("sendBytes(slipEncode(OSC.encode('/setTargetPosition', 'ii', 1, 0x52)))")      # 0x52 = 'R'
    assert poll_until(lambda: 'R' in env.board.commands)


@pytest.mark.parametrize('fw,patch', [
    pytest.param((2, 1, 0), {}, id='v2.1.0'), pytest.param((2, 2, 0), {}, id='v2.2.0'),
    pytest.param((2, 3, 0), {}, id='v2.3.0'),
    pytest.param((2, 3, 0), {'firmwareVersion': None}, id='no version'),
    pytest.param((2, 4, 0), {'firmwareVersion': None}, id='flag without a version'),
    pytest.param((2, 4, 0), {'firmwareVersion': '2.4.0'}, id='version is text'),
    pytest.param((2, 4, 0), {'firmwareVersion': []}, id='empty version'),
    pytest.param((2, 4, 0), {'firmwareVersion': [2, '4', 0]}, id='version of mixed types'),
    pytest.param((2, 4, 0), {'oscSerial': None}, id='new version without the entry'),
    pytest.param((2, 3, 0), {'oscSerial': 1}, id='flag on an old version'),
    pytest.param((2, 4, 0), {'oscSerial': 'yes'}, id='flag is text'),
    pytest.param((2, 4, 0), {'oscSerial': True}, id='flag is true'),
    pytest.param((2, 4, 0), {'oscSerial': 0}, id='flag is 0'),
    pytest.param((2, 4, 0), {'oscSerial': -1}, id='flag is negative'),
    pytest.param((2, 4, 0), {'oscSerial': 1.5}, id='flag is no integer'),
    pytest.param((2, 4, 0), {'oscSerial': '1'}, id='flag is a number as text'),
    pytest.param((2, 4, 0), {'oscSerial': [1]}, id='flag is a list'),
    pytest.param((2, 3, 9), {'oscSerial': 2}, id='later stage on an old version'),
])
def test_no_frame_byte_without_the_entry(tab, fw, patch):
    env = tab(fw=fw, board_patch=patch).open().connect()
    assert gate(env) == 'unsupported'
    assert env.page.evaluate(TRY_ALL) == NOTHING
    mark = env.backend.mark()
    env.page.click('#btn-poll')
    assert poll_until(lambda: b'T' in tx(env, mark))
    env.page.wait_for_function("document.getElementById('rt-board').textContent.length > 0")
    assert env.page.evaluate(TRY_ALL) == NOTHING                             # after a T reply too
    assert set(tx(env)) <= set(b'GT') and set(env.board.commands) <= {'G', 'T'}


def test_no_frame_while_the_version_is_not_read(make_env):
    env = make_env('STEP400', silent=True, **FW24).open().connect(wait_status=None)
    assert poll_until(lambda: env.board.commands == ['G'])
    assert gate(env) == 'checking' and env.page.evaluate(TRY_ALL) == NOTHING       # waiting for the reply
    env.wait_err('Read failed', timeout=12000)
    assert gate(env) == 'checking' and env.page.evaluate(TRY_ALL) == NOTHING       # the reply never came
    assert tx(env) == b'G'


def test_a_T_reply_opens_the_gate(make_env):
    env = make_env('STEP400', silent=True, **FW24).open().connect(wait_status=None)
    assert poll_until(lambda: env.board.commands == ['G'])
    env.board.silent = False
    env.page.evaluate("void send('T')")
    env.page.wait_for_function("gate.state === 'ready' && gate.numMotors === 4")


def test_lines_without_a_board_do_not_move_the_gate(env400):
    env = env400.open().connect()
    for state in ('checking', 'unsupported'):
        env.page.evaluate("s => setGate(s)", state)
        for line in ('{"result":"ok","message":"x"}', '{"board":{"firmwareVersion":[2,4,0],"oscSerial":1}', '{"board":1}', '{}'):
            env.page.evaluate("l => checkGate(l)", line)
        assert gate(env) == state


def test_the_gate_is_closed_again_by_a_new_connection(make_env):
    env = make_env('STEP400', **FW24).open().connect()
    assert env.page.evaluate("sendOsc('/getVersion')") is True
    env.page.click('#btn-connect')
    env.wait_status('Disconnected')
    assert gate(env) == 'none' and env.page.evaluate(TRY_ALL) == NOTHING
    n = len(env.board.frames)
    env.board.fw = (2, 3, 0)                                                 # another board on the same port
    env.connect()
    assert env.page.evaluate(TRY_ALL) == NOTHING and len(env.board.frames) == n
    assert 't' not in env.board.commands


def test_the_gate_is_closed_by_a_lost_device(make_env):
    env = make_env('STEP400', **FW24).open().connect()
    env.expect_unplug()
    assert env.page.evaluate("Session.start()") is True
    # hanging streams: closing takes several seconds, the gate must not wait for that
    env.page.evaluate("window.__SERIAL_HANG__ = {writerClose: true, close: true, write: true}")
    env.backend.disconnect()
    env.page.wait_for_function("gate.state === 'none'", timeout=500)
    assert env.page.evaluate("[Session.active, Session._worker]") == [False, None]
    assert env.page.evaluate(TRY_ALL) == NOTHING


def test_the_gate_stays_open_during_read_from_board(make_env):
    """Otherwise the heartbeat would pause, and the board would stop the motors."""
    env = make_env('STEP400', delay_G=0.6, **FW24).open().connect()
    env.page.evaluate("void cmdReadConfig()")
    assert env.page.evaluate("[lastFw, gate.state]") == [None, 'ready']
    assert env.page.evaluate("sendOsc('/getVersion')") is True


# ------------------------------------------------------------------ what goes into the log
def test_messages_are_logged_with_direction_and_error(make_env):
    env = make_env('STEP400', **FW24).open().connect()
    env.page.evaluate("Session.start()")
    env.page.evaluate("(async () => { await sendOsc('/getVersion'); await sendOsc('/getStatus', 'i', [9]); await sendOsc('/run', 'if', [1, NaN]).catch(() => {}); })()")
    env.page.wait_for_function("msgLog.entries.length >= 5")
    got = env.page.evaluate("msgLog.entries.map(e => [e.dir, e.address, e.args.length, e.error])")
    assert sorted(got, key=str) == sorted([
        ['tx', '/getVersion', 0, None], ['rx', '/version', 1, None], ['tx', '/getStatus', 1, None],
        ['rx', '/error/command', 2, 'MotorIdNotMatch'], ['tx', '/run', 2, 'not sent: /run: not a float32: NaN']], key=str)
    assert env.err() == '' or 'was checked with firmware' in env.err()


def test_frames_that_are_no_osc_are_dropped(make_env):
    env = make_env('STEP400', **FW24).open().connect()
    env.page.evaluate(CATCH)
    env.backend.call(env.board.io.write(slip(b'/abc\0\0\0\0xx') + slip(osc('/position', 'ii', 1, 2))))
    env.page.wait_for_function("window.__got.length === 1")
    env.page.click('#btn-read')
    env.wait_status('Config loaded from board')


@pytest.mark.parametrize('fw,stage', [((2, 4, 0), 1), ((2, 4, 1), 2), ((2, 5, 0), 3), ((3, 0, 0), 17)])
def test_the_gate_opens_for_every_stage_from_1(make_env, fw, stage):
    env = make_env('STEP400', fw=fw, osc_serial=stage).open().connect()
    assert gate(env) == 'ready'
    env.page.evaluate("sendOsc('/getVersion')")
    assert poll_until(lambda: [f[1] for f in env.board.frames if f[1] != '/getStatusList'] == ['/getVersion'])


def test_a_broken_message_is_only_counted(tab):
    env = tab(**FW24).open().connect()
    env.page.evaluate(CATCH)
    shown = env.err(), env.status()
    bad = [slip(b'/position\0\0\0,i'), slip(b'/x'), b'\xc0/position\0\0\0,ii\0']       # cut short; the last one has no END
    for b in bad:
        env.backend.call(env.board.io.write(b))
    env.backend.call(env.board.io.write(slip(osc('/position', 'ii', 2, 77))))
    env.page.wait_for_function("window.__got.length > 0")
    assert env.page.evaluate("msgLog.entries.every(e => e.address === '/position' && !e.error)")
    assert env.page.evaluate("rxDiag.badMessages + rxDiag.notFrames") >= 2
    assert (env.err(), env.status()) == shown
