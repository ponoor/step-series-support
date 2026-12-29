"""Helpers of the tests of OSC over USB serial: bytes made by python-osc, a page in both browsers."""
import pytest
from pythonosc.osc_message_builder import OscMessageBuilder

from fake_board import slip  # noqa: F401  (used by the tests)

# Collects what the page receives in window.__got.
CATCH = "window.__got = []; onOsc(m => window.__got.push(m)); null"      # null: Playwright would call a function that comes back

# Everything that could put a frame on the wire. [false, false, false, false, 0] when the gate holds.
TRY_ALL = """(async () => { const r = [];
  r.push(await sendOsc('/getVersion')); r.push(await sendOsc('/hardStop', 'i', [255])); r.push(await sendOsc('/run', 'if', [1, 1000]));
  const n = Session.sent; r.push(Session.start()); await new Promise(f => setTimeout(f, 400)); r.push(Session.sent - n); return r; })()"""
NOTHING = [False, False, False, False, 0]


def osc(address, types='', *args):
    b = OscMessageBuilder(address)
    for t, a in zip(types, args):
        b.add_arg(a, t)
    return b.build().dgram


@pytest.fixture(params=['chromium', 'firefox'])
def tab(request, make_env):
    kw = {} if request.param == 'chromium' else {'browser': request.getfixturevalue('firefox')}
    return lambda product='STEP400', **k: make_env(product, **kw, **k)
