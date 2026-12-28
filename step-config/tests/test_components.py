"""Parts that no tab shows yet: changed fields, the message log, the dialog."""
import time

import pytest

from osc_util import tab  # noqa: F401


# ------------------------------------------------------------------ changed fields
def dirty(env, code):
    return env.page.evaluate("(() => { const d = new DirtyTracker(); d.load({ a: 1, b: 'x', c: [1, 2] }); " + code + " })()")


def test_dirty_edit_and_back(env400):
    env = env400.open()
    assert dirty(env, "const s = [d.state('a')]; d.set('a', 2); s.push(d.state('a')); d.set('a', 1); s.push(d.state('a')); return s;") == ['clean', 'edited', 'clean']
    assert dirty(env, "d.set('c', [1, 2]); const s = [d.state('c')]; d.set('c', [1, 3]); s.push(d.state('c')); return s;") == ['clean', 'edited']
    assert dirty(env, "d.set('a', 5); return [d.revert('a'), d.value('a'), d.state('a')];") == [1, 1, 'clean']


def test_dirty_applied_then_saved(env400):
    env = env400.open()
    assert dirty(env, """const s = []; const add = () => s.push([d.state('a'), d.base('a')]);
        d.set('a', 2); d.applied(['a']); add(); d.set('a', 3); add(); d.set('a', 2); add(); d.saved(); add(); return s;""") == [
        ['applied', 1], ['edited', 1], ['applied', 1], ['clean', 2]]
    # back to the saved value while the board runs with another one: it has to be sent again
    assert dirty(env, "d.set('a', 2); d.applied(['a']); d.revert('a'); const s = d.state('a'); d.applied(['a']); return [s, d.state('a')];") == ['edited', 'clean']


def test_dirty_count_and_listeners(env400):
    env = env400.open()
    assert dirty(env, """let n = 0; const off = d.onChange(() => n++); d.set('a', 2); d.set('b', 'y'); d.applied(['b']); off(); d.set('a', 3);
        return [d.count(), d.count(k => k === 'b'), n];""") == [
        {'edited': 1, 'applied': 1, 'total': 2}, {'edited': 0, 'applied': 1, 'total': 1}, 3]
    assert dirty(env, "try { d.set('zz', 1); return 'taken'; } catch (e) { return e.message; }") == 'no field zz'


# ------------------------------------------------------------------ the log
def test_log_keeps_the_last_entries(env400):
    got = env400.open().page.evaluate("""(() => { const l = new MsgLog(3), seen = []; const off = l.onChange(e => seen.push(e && e.id));
        for (let i = 0; i < 5; i++) l.add({ dir: 'tx', address: '/a' + i, types: 'i', args: [i] });
        const kept = l.entries.map(e => [e.id, e.address, e.args]); l.clear(); off(); l.add({ dir: 'rx', address: '/z' });
        return { kept, seen, last: l.entries, max: MsgLog.MAX }; })()""")
    assert got['kept'] == [[3, '/a2', [2]], [4, '/a3', [3]], [5, '/a4', [4]]]
    assert got['seen'] == [1, 2, 3, 4, 5, None] and got['max'] == 1000
    e = got['last'][0]
    assert abs(e.pop('time') / 1000 - time.time()) < 60
    assert e == {'id': 6, 'dir': 'rx', 'address': '/z', 'types': '', 'args': [], 'error': None}


# ------------------------------------------------------------------ the dialog
ASK = "window.__a = 'open'; void confirmDialog('Reboot now?\\n\\n<b>x</b>', { ok: 'Reboot', danger: true }).then(r => window.__a = r)"


@pytest.mark.parametrize('how,want', [('Reboot', True), ('Cancel', False), ('Escape', False), ('Enter', True)])
def test_dialog_answers(tab, how, want):
    env = tab().open()
    env.page.evaluate(ASK)
    dlg = env.page.locator('dialog.dlg')
    assert dlg.is_visible() and dlg.locator('p').inner_text() == 'Reboot now?\n\n<b>x</b>'
    if how in ('Escape', 'Enter'):
        env.page.keyboard.press(how)
    else:
        dlg.get_by_role('button', name=how).click()
    env.page.wait_for_function("window.__a !== 'open'")
    assert env.page.evaluate('window.__a') is want and dlg.count() == 0


def longest_silence(env, open_box, close_box):
    env.page.evaluate("Session.start()")
    time.sleep(0.6)
    open_box()
    close_box()
    time.sleep(0.6)
    env.page.evaluate("Session.end()")
    ts = [f[0] for f in env.board.frames]
    return max(b - a for a, b in zip(ts, ts[1:]))


@pytest.mark.timing
def test_the_heartbeat_goes_on_behind_the_dialog_but_not_behind_confirm(make_env):
    env = make_env('STEP400', fw=(2, 4, 0)).open().connect()
    gap = longest_silence(env, lambda: env.page.evaluate(ASK), lambda: (time.sleep(1.5), env.page.keyboard.press('Escape')))
    assert gap < 0.6

    class Slow(list):
        def pop(self, *a):
            time.sleep(1.5)
            return super().pop(*a)
    env.board.frames.clear()
    env.dialogs.answers = Slow([False])
    assert longest_silence(env, lambda: env.page.evaluate("confirm('x')"), lambda: None) > 1.3
