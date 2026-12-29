# Tests of the browser configuration tool (no hardware)

Playwright tests that open the real `step-config/index.html` and talk to a **fake board**
through a **Web Serial shim**. `index.html` is not modified. After a change in `step-config/src/` run
`python3 step-config/build.py` first: the tests open the built file.

What they check: the UI behaviour of the checklist `CHECKLIST_config_tool_v220.md` that needs no
board (rows are tagged with `@pytest.mark.checklist("4.2")` = section 4, 2nd `[ ]`).

## Set up

```bash
python3 -m venv ~/.venvs/step-config-test          # keep it outside Dropbox
~/.venvs/step-config-test/bin/pip install -r step-config/tests/requirements.txt
~/.venvs/step-config-test/bin/python -m playwright install chromium firefox webkit
```

## Run (from the repository root)

```bash
~/.venvs/step-config-test/bin/pytest step-config/tests
```

This runs them one after the other, about 13 minutes. In parallel, about 3 minutes:

```bash
~/.venvs/step-config-test/bin/python step-config/tests/run_parallel.py        # -n 10: how many at a time
```

It runs everything except the tests marked `timing` in parallel, and those afterwards, one at a time. **`timing`** marks a test
that has an upper limit of a time, or a rate ("seen within 1 s", "a heartbeat every 250 ms"). Such a limit finds a tool that is
really slow, but a busy computer goes over it too; do not raise it for that. Put the limit into a `timing` test of its own, and
let the test of what happens wait until it does (10 s or more): a lower limit is safe in both.

`-m "not hw"` is the default; tests marked `hw` need a real board (stage 2). Output goes to
`step-config/tests/out/` (ignored by git): `logs/*.jsonl` (every byte between page and board),
`screens/*.png`, `downloads/`, `checklist_results.json`.

## How it works

```
index.html ── serial_shim.js ──WebSocket── serial_backend.py ─┬─ fake_board.py   (these tests)
                                                              └─ SerialBridge → pyserial → real board
```

- `serial_shim.js` replaces `navigator.serial` (init script). Bytes are passed on in the pieces
  they arrive in. Like Chrome it throws on a second `open()` and on `close()` with a locked
  stream, and errors a pending `read()` with `NetworkError` when the device is lost.
- `serial_backend.py` records everything; tests use it to check, e.g., that no `{` or `F` was sent.
- `fake_board.py` imitates `G`, `T`, `{`, `F`, `R` and the start-up file choice of firmware v2.3.0
  (each function names its source in the firmware), with the table of the saved items of
  `configItems.cpp` (ranges, warnings). `fw=(2, 2, 0)` makes it behave as v2.2.0 did. It cuts lines
  at random places, can delay answers, and can change the firmware version, card state and contents.
- With `fw=(2, 4, 0)` the fake board also takes OSC in SLIP frames, as the firmware branch `feature/serial-osc`
  does: the commands of the Test run tab, their errors, and the stop of the motors when no valid frame arrives for
  1 s. Its motors follow the speed profile in time (`motors[n]['vel']`, `['position']`); `stop_time=60` makes a
  `/softStop` take 60 s. `test_testrun.py` tests the tab, in Chromium and Firefox. With an older version it runs each byte of a frame as a
  command, as real boards do; `test_gate.py` checks that the tool never sends one.
- `env.dialogs.answers` answers the questions of the tool (`<dialog>`) and of the browser; a question without an
  answer fails the test. `test_design.py` checks the changed fields, contrast, keyboard and layout.
- `chrome_pipe.js` makes `write()` behave as in Chrome when the board does not read (`test_backpressure.py`).
- `check_config_files.py` reads the files of `configGenerator/` the way the board does and lists
  the values it would clamp or ignore (`--fix` writes the clamped values back);
  `test_config_files.py` checks that there are none.

## Limits

A pass against the fake board says nothing about the firmware. Its guesses are listed in
`GUESSES` at the end of `fake_board.py`. The shim differs from real Web Serial in buffer sizes,
event targets (`disconnect` is dispatched on the port and on `navigator.serial` separately) and
timing. Real Chrome, a real USB unplug, Safari and Firefox are checked by hand in stage 3.
