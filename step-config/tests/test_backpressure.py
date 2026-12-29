"""A board that does not read: Chrome's pipe between write() and the port is modelled (chrome_pipe.js)."""
import time

import pytest

from testlib import HERE, poll_until

PIPE = (HERE / 'chrome_pipe.js').read_text()


@pytest.fixture
def env(make_env):
    e = make_env('STEP400', fw=(2, 4, 0))
    e.page.context.add_init_script(PIPE)
    e.open().connect()
    return e


def test_write_resolves_before_the_board_read_it(env):
    env.page.evaluate("__PIPE__.reads = false")
    got = env.page.evaluate("""(async () => { let n = 0;
        while (true) { const r = await Promise.race([sendBytes(new Uint8Array(20)).then(() => 'ok'), new Promise(f => setTimeout(f, 300, 'pending'))]);
          if (r === 'pending') return [n, n * 20]; n++; } })()""")
    assert got == [12, 240]          # 255 bytes of pipe; the 13th write stays pending
    env.page.evaluate("__PIPE__.reads = true")


@pytest.mark.parametrize('heartbeat', [True, False])
def test_stop_after_a_short_stall(env, heartbeat):
    """0.7 s (a save): how many heartbeats are in front of a stop."""
    n = len(env.board.frames)
    env.page.evaluate("""heartbeat => { __PIPE__.reads = false; __PIPE__.pipe = 20;
        window.__t = setInterval(() => sendOsc('/getVersion', '', [], { heartbeat }).catch(() => {}), 50); }""", heartbeat)
    time.sleep(0.7)
    env.page.evaluate("void sendOsc('/softStop', 'i', [1]); clearInterval(window.__t); __PIPE__.reads = true")
    names = lambda: [f[1] for f in list(env.board.frames)[n:]]
    assert poll_until(lambda: '/softStop' in names())
    before = names()[:names().index('/softStop')]
    assert before.count('/getStatusList') <= 1                               # the polling waits for its answer
    assert len(before) <= 3 if heartbeat else before.count('/getVersion') >= 8


def disconnect_in_a_stall(env):
    env.page.evaluate("Session.start(); Session.willMove(1); void sendOsc('/run', 'if', [1, 1000])")
    assert poll_until(lambda: any(f[1] == '/run' for f in env.board.frames))
    env.page.evaluate("__PIPE__.reads = false; __PIPE__.pipe = 20; void Session.end().then(r => window.__r = r)")
    t = time.time()
    env.page.click('#btn-connect')
    env.wait_status('Disconnected', timeout=20000)
    return time.time() - t


@pytest.mark.timing
def test_disconnect_in_a_stall_is_limited(env):
    dt = disconnect_in_a_stall(env)
    print(f'disconnect took {dt:.1f} s')
    assert dt < 6.5


def test_disconnect_in_a_stall_is_not_reported_as_stopped(env):
    disconnect_in_a_stall(env)
    assert env.page.evaluate("window.__r") == {'stopped': False}
    assert env.board.link_stops                       # the board stopped the motor by itself


def test_long_stall_ends_the_connection_and_the_port_can_be_opened_again(env):
    env.page.evaluate("__PIPE__.reads = false; __PIPE__.pipe = 40; Session.start()")
    t = time.time()
    assert poll_until(lambda: env.page.evaluate('port === null'), 30)
    print(f'connection given up after {time.time() - t:.1f} s')
    assert env.page.locator('#dc-banner').is_visible()
    assert [m for _, m in env.console_log if 'writer.abort() ok' in m]
    assert env.page.evaluate("Session.active") is False
    env.page.evaluate("__PIPE__.reads = true")
    env.page.click('#btn-connect')
    env.wait_status('Config loaded from board')
