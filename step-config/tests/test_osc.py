"""osc.js: OSC messages and SLIP against python-osc, and the splitting of the received bytes."""
import random
import struct

import pytest
from pythonosc.osc_message import OscMessage

from osc_util import osc, slip, tab  # noqa: F401

SPLIT = """chunks => { const out = [];
  const rx = new RxSplitter({ onText: b => out.push(['t', Array.from(b)]), onFrame: b => out.push(['f', Array.from(b)]), onError: e => out.push(['e', e]) });
  chunks.forEach(c => rx.push(Uint8Array.from(c)));
  return out; }"""


def split(env, data, rng=None):
    chunks, i = [], 0
    while i < len(data):
        n = rng.randint(1, 40) if rng else len(data)
        chunks.append(list(data[i:i + n]))
        i += n
    out = env.page.evaluate(SPLIT, chunks)
    text = b''.join(bytes(v) for k, v in out if k == 't')
    return text, [bytes(v) for k, v in out if k == 'f'], [v for k, v in out if k == 'e']


# ------------------------------------------------------------------ the splitter
def test_split_text_and_frames_at_any_cut(tab):
    env = tab().open()
    a, b = osc('/status', 'ii', 1, 0xC0DB), osc('/position', 'ii', 2, -12800)
    text = ['{"name":"モータ é"}\r\n'.encode(), b'dbg: Ethernet link up\r\n', b'{"x":1}\r\n']
    data = text[0] + slip(a) + slip(b) + text[1] + slip(b) + text[2]
    for seed in range(40):
        got, frames, errors = split(env, data, random.Random(seed))
        assert got == b''.join(text) and frames == [a, b, b] and errors == []


OK = osc('/version', 's', 'x')


def test_split_starts_in_the_middle_of_a_frame(env400):
    text, frames, _ = split(env400.open(), slip(OK)[5:] + b'{"x":1}\r\n' + slip(OK))
    assert frames == [OK] and b'\n{"x":1}\r\n' in text      # the reply after it is still a line of its own


@pytest.mark.parametrize('name', ['ｺﾝﾀ ﾀ', 'ﾀ/1', 'ﾀ/ﾀ', 'ﾀ/a ﾀ/b', 'ﾀﾀ1'])
def test_split_0xC0_in_the_text(env400, name):
    """A configName in Shift_JIS: the half-width katakana TA is 0xC0."""
    line = f'{{"configName":"{name}","x":1}}\r\n'.encode('shift_jis')
    assert b'\xc0' in line
    text, frames, _ = split(env400.open(), line + slip(OK))
    assert frames == [OK]
    if name != 'ﾀﾀ1':                      # two in a row: one is taken as an empty frame, the line stays readable
        assert text == line
    assert text.startswith(b'{"configName') and text.endswith(b',"x":1}\r\n')


def test_split_diagnostic_line_after_a_frame(env400):
    text, frames, _ = split(env400.open(), slip(OK) + b'#1 : 0 x\r\n' + slip(OK))
    assert text == b'#1 : 0 x\r\n' and frames == [OK, OK]


def test_split_recovers_from_bad_and_endless_frames(env400):
    env = env400.open()
    text, frames, errors = split(env, b'\xc0/a\0\xdb!' + b'zz\n' + slip(OK))
    assert frames == [OK] and errors == ['bad escape'] and b'zz\n' in text
    text, frames, errors = split(env, b'\xc0/' + b'a' * 1100 + b'\n' + slip(OK))
    assert frames == [OK] and errors == ['longer than 1024 bytes'] and len(text) == 1103


def test_split_frame_after_a_cut_one(env400):
    env = env400.open()
    whole, nxt = slip(osc('/status', 'ii', 1, 5)), osc('/position', 'ii', 2, 7)
    for n in range(2, len(whole)):
        text, frames, _ = split(env, whole[:n] + slip(nxt) + b'{"x":1}\r\n')
        assert frames[-1] == nxt and text == b'{"x":1}\r\n', n


# ------------------------------------------------------------------ OSC and SLIP
def f32(x):
    return struct.unpack('>f', struct.pack('>f', x))[0]


def vectors():
    r = random.Random(7)
    v = [('/run', 'if', [2, 1000.0]), ('/run', 'if', [1, -15625.0]), ('/goTo', 'ii', [1, -2097152]),
         ('/getStatus', 'i', [1]), ('/getVersion', '', []), ('/setSpeedProfile', 'ifff', [1, 14.55, 59575.0, 0.1]),
         ('/x', 'iiii', [0xC0, 0xDB, -2**31, 2**31 - 1])]
    v += [('/' + 'a' * n, 's', ['b' * n]) for n in range(1, 9)] + [('/s', 'ss', ['', 'モータ'])]
    for _ in range(400):
        types = ''.join(r.choice('ifs') for _ in range(r.randint(0, 10)))
        args = [r.randint(-2**31, 2**31 - 1) if t == 'i'
                else f32(r.uniform(-1, 1) * 10 ** r.randint(-30, 30)) if t == 'f'
                else ''.join(chr(r.randint(32, 126)) for _ in range(r.randint(0, 9))) for t in types]
        v.append(('/' + 'q' * r.randint(1, 12), types, args))
    return v


def test_osc_and_slip_bytes_are_those_of_python_osc(tab):
    env = tab().open()
    vs = vectors()
    js = env.page.evaluate("vs => vs.map(([a, t, x]) => { const b = OSC.encode(a, t, ...x); return [Array.from(b), Array.from(slipEncode(b))]; })", vs)
    for (a, t, x), (b, s) in zip(vs, js):
        assert bytes(b) == osc(a, t, *x), (a, t, x)
        assert bytes(s) == slip(osc(a, t, *x))
        m = OscMessage(bytes(b))
        assert m.address == a and len(m.params) == len(x)
    back = env.page.evaluate("bs => bs.map(b => OSC.decode(Uint8Array.from(b)))", [list(osc(a, t, *x)) for a, t, x in vs])
    for (a, t, x), d in zip(vs, back):
        assert (d['address'], d['types']) == (a, t)
        assert [f32(p) if k == 'f' else p for k, p in zip(t, x)] == [float(y) if k == 'f' else y for k, y in zip(t, d['args'])], (a, t, x, d)


@pytest.mark.parametrize('call', ["'/run', 'i', 1.5", "'/run', 'i', 2**31", "'/run', 'T', true", "'/run', 'if', 1",
                                  "'/run', 'f', NaN", "'/run', 'f', 1e39", "'run', ''", "'/run', 's', 5"])
def test_osc_refuses_what_the_firmware_does_not_take(env400, call):
    assert env400.open().page.evaluate(f"(() => {{ try {{ OSC.encode({call}); return 'sent'; }} catch (e) {{ return 'refused'; }} }})()") == 'refused'


def test_osc_decode_refuses_cut_messages(env400):
    d = osc('/status', 'ifs', 1, 2.0, 'abc')
    bad = [list(d[:n]) for n in range(len(d))] + [list(d) + [0, 0, 0, 0]]
    assert env400.open().page.evaluate("bs => bs.filter(b => { try { OSC.decode(Uint8Array.from(b)); return true; } catch (e) { return false; } }).length", bad) == 0
