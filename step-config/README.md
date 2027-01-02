# STEP Series Browser Configuration Tool

A single-file browser-based configuration tool for STEP100/200/400/800 stepper motor driver boards.

## Where this tool lives

- **This folder is the source of truth.** Edit the files in `src/`, then run `python3 step-config/build.py` (see Source below). `index.html` is generated, and committed.
- The published tool is at **<https://ponoor.com/tools/step-config/>**. It is uploaded by hand: after a change here, upload `index.html` to that address. The folder `web/ponoor.com/tools/step-config/` on the server also holds a `.htaccess` (`deploy/htaccess/step-config.htaccess`: `Cache-Control: no-cache`), so that browsers check for a new `index.html` every time; upload only `index.html` and leave the `.htaccess` there. Keep a copy of the old `index.html` on the server (for example `index.html.bak-YYYYMMDD`) before you replace it.
- Firmware: works with **v2.1.0 or later**. Checked against the source of **v2.4.0** (USB serial commands `G`, `T`, `{`, `F`, `R`, the configuration keys and their ranges, OSC over USB serial). The Test run, Servo and Commands tabs need **v2.4.0 or later**. Tool version: **2.4.0**.
- The copy of `index.html` in the firmware repository (`step-series-unified-firmware`) was removed in firmware v2.3.0; the firmware README links to the URL above.

## Source

`index.html` is one file without any other file to load, so that it also works when it is opened from a folder (`file://`), offline. It is put together from `src/`:

| File | Contents |
|------|----------|
| `index.template.html` | The HTML; the CSS and the scripts are put in at `/*{{CSS}}*/` and `/*{{JS}}*/` |
| `css/ponoor-carbon.subset.css` | IBM Carbon with the ponoor colours, only the parts used; made by `tools/gen_carbon_css.sh` |
| `css/base.css`, `css/tabs.css`, `css/testrun.css`, `css/values.css`, `css/servo.css`, `css/commands.css` | Styles of the page and the Config tab; of the tabs and the dialog; of the stop buttons, the Test run tab and the log; of the speed profile, the motor drive and the curve; of the Servo tab; of the Commands tab |
| `js/serial-link.js` | Port, bytes to and from the board, the gate for OSC frames, heartbeat, test-run session, stop |
| `js/motor-monitor.js` | Polling of the motors, the STATUS register |
| `js/stop-bar.js` | Emergency stop, the other stop buttons of the header, the Space key |
| `js/osc.js` | OSC messages, SLIP, splitting what is received into text and frames |
| `js/app.js` | Versions, status line, tabs (`#config`, `#testrun`, `#commands`, `#commands/run`), toolbar, start |
| `js/tab-config.js`, `js/tab-testrun.js`, `js/tab-servo.js`, `js/tab-commands.js` | One file per tab |
| `js/servo-analysis.js` | Servo tab: the numbers of a step response and the time constant of kP (no DOM, no board) |
| `js/run-values.js` | Test run tab: fields of the speed profile and the motor drive, sending them, the way into the Config tab |
| `js/profile-curve.js` | Rounding of the driver registers, speed over time (calculation only, with the sources) |
| `js/curve-view.js` | The drawing of the curve |
| `js/command-text.js` | Commands tab: the descriptions as DOM nodes; they never go through `innerHTML` |
| `js/command-send.js` | Commands tab: ranges of the arguments, what each `safety` class of command needs before it is sent, replies |
| `js/i18n.js` | Texts of the Test run and Commands tabs |
| `js/components/` | `dirty.js` changed fields, `msg-log.js` record of messages, `log-view.js` the log on the page and its copy formats, `dialog.js` questions |
| `commands.json` | Commands of `spec/osc-commands.yaml` with the categories and the safety of `spec/command_categories.yaml`, made by `tools/gen_commands.py` |

```bash
python tools/gen_commands.py        # after a change of the two files in spec/ (needs PyYAML)
python3 step-config/build.py        # after any change in src/ (standard library only)
```

### Look

The tool uses the parts of [IBM Carbon](https://carbondesignsystem.com/) as HTML with its class names, in the colours of ponoor (`vendor/ponoor-design/ponoor-theme.scss`). Own styles use only `var(--cds-…)` and `var(--ponoor-…)` for colours, no rounded corners, and orange only as a fill. There is one theme, the light one. Nothing is loaded from the network, fonts included.

To use another part of Carbon, add it to `vendor/carbon.subset.scss` and make the CSS again. Only this step needs npm; `build.py` reads the finished CSS.

```bash
tools/gen_carbon_css.sh             # then python3 step-config/build.py
tools/gen_carbon_css.sh --check     # is the CSS what vendor/ gives? (needs npm; not run by CI or the hook)
```

Run the `--check` after a change in `vendor/`. The size of a part has to be sent and read by every user: `index.html` stays below 750 KB (a test checks it).

### Checks

`gen_commands.py` and `build.py` have `--check`, which CI and `tools/hooks/pre-commit` run. The scripts are plain scripts that share one scope: no `import` / `export` (Chrome does not load modules from `file://`; the build refuses them). A new file must be added to the list in `build.py`.

**Never write an OSC frame except with `sendOsc()`.** Firmware up to v2.3.0 runs each byte of a frame as a one-letter command (`t` moves all motors). `sendOsc()` sends nothing until the board has said, in its `G` or `T` reply, that it has firmware v2.4.0 or later and an integer `board.oscSerial` of 1 or more. **Start a motor only with `sendMotion()`**: it starts the test-run session, whose heartbeat keeps the board from stopping the motor, and notes which motors have to be stopped before a save, a reboot or a disconnect.

## Requirements

- **Chrome or Edge** (Web Serial API)
- Firefox 151 or later has the Web Serial API and should work, but has not been tested with a board
- Safari: no Web Serial API; offline file workflow only (Load JSON / Download JSON)

## Usage

### Offline mode (no board)

1. Open `index.html` in Chrome/Edge
2. Click **Load JSON** → select a `config.txt` from the SD card
3. Edit values in the form
4. Click **Download JSON** → saves `config.txt` for the SD card

### Connected mode

1. Connect the board via USB
2. Click **Connect** → select the COM port in the browser dialog
3. The tool auto-reads the current config from the board
4. Edit values, then click **Save to SD**
5. Reboot the board to apply changes (offered automatically after save): the saved values take effect after a reboot. With firmware v2.3.0 or later the board keeps running with its current values until then, and lists the values it changed or ignored in the confirmation

### Changed fields

A field that differs from the last **Read from Board** or **Load JSON** is yellow and says "Edited"; ↺ puts the old value back. **Save to SD (3)** and the headings of the panels show how many there are. A successful save makes the saved values the new reference; Download JSON does not. Reading from the board (also when connecting) and closing the page ask first while there are unsaved changes. A value that would be refused is explained under its field.

### Real-time status

Click **▶ Start Status** to poll motor status at 1 Hz. Status appears in the **Real-time Status** panel.

### Test run

Needs firmware v2.4.0 or later (`board.oscSerial`); with an older one the tab is disabled and nothing is sent. It then names the version of the board and links to the page about the firmware update.

- **Emergency stop** is in the header of every tab: `/hardStop` to each motor that turns or is energized, also those that another host moves. Motors in HiZ stay off, so that a mechanism moved by hand does not lock. When the last status is older than 0.3 s (the board did not answer), `/hardStop 255` goes to all, which also switches on the current of motors that were in HiZ. **HiZ all** switches all of them off.
- **Space** does the same as the button, except while typing in a field. In the Test run tab it never presses a button (Enter does), except that it jogs on a Jog button. In the other tabs it stops only while "Motors running" is shown; otherwise it scrolls or presses a button as usual, but it never presses **Send** of a motion command.
- **Jog** turns while the button is held. **Run** turns until it is stopped; press it again to change the speed. **Move** and **GoTo** use the speed profile of the motor: they turn at its maximum speed. A value outside the range of the board is not sent.
- **Speed profile** and **Motor drive** (KVAL, and TVAL and the drive mode on STEP400) of the selected motor: a value is sent with Enter or when the field is left. The field shows what the driver makes of it, which is rounded: 650 step/s is 656.12. **Edited** is typed but not sent. **Applied** runs on the board but is not saved: a restart takes it back. "Saved" is the value in the Config tab. **→ Config** writes the value into the Config tab, where Save to SD saves it. Acc, dec and min speed can be changed only while the motor stands, the drive mode only in HiZ. A KVAL or TVAL above 1.5 times the larger one of the running and the saved value asks first (if both are 0: a KVAL above 16, a TVAL above 4).
- **Curve**: the speed over time of a Run, Move or GoTo with these values, calculated from the formulas of the driver data sheets. The load is not part of it: a motor that loses steps does not follow it.
- **Release brake** is shown when the brake of the motor is engaged (`/activate`): the motor is energized first, then the brake is released.
- **Test run on**: the first motion command starts a session. If the page stops answering (closed, crashed, cable pulled), the board stops the motors of the session after about 1 second. Save to SD, Reboot and Disconnect stop them first, and wait until the board confirms it; without that, a save or a reboot is not done. They wait for 3 seconds, or longer when the speed and the deceleration of the motors need it, up to 15 seconds.
- An error that the board reports is shown with its meaning, if `reportError` is on in the settings (default); otherwise the board refuses silently. The board does not say which command it was, so the page names the last one sent to that motor ("Probably caused by /free").
- Nothing in the tab moves when a motor starts or stops or a value is read: what comes and goes has its place all the time, or lies over the page. A field that cannot be changed now has a lock; its hint (mouse or keyboard focus) says why.
- **Log**: what was sent and received, without the polling and the heartbeat. **Hide reports** is on in this tab and off in the Commands tab. Copy it as text, as messages for Max, or as a Python script (python-osc). The address in the script, 10.0.0.101, is the default of the board.

### Commands

All OSC commands by category, with a search and a page for each (`#commands/run` is a link to one). They can be read, filled in and copied without a board; **Send** needs firmware v2.4.0 or later.

- The fields come from the specification. A value outside the range of the connected board is not sent. The reply is shown with the names of its arguments, an error in red. A command without a reply says "Sent". For a command that switches a report on, the last report and their number are shown.
- Motion commands start the same session as those of the Test run tab. The values that are filled in at first are small; there is no other limit than the range of the board.
- A setting runs on the board but is not saved; the Config tab and the Test run tab show that. A large KVAL or TVAL asks as in the Test run tab.
- `/free` asks when the electromagnetic brake of the motor is enabled, or when the board does not say whether it is: the motor is switched off and the brake released, so a load can fall. A note above the description says what `/free` and `/activate` do to the motor and the brake.
- `/saveConfig` asks, and stops the motors of the test run first. `/resetDevice` and `/resetMotorDriver` ask. `/setDestIp` cannot be sent over USB (the board needs the address of a network host).
- For `/run`, `/move`, `/goTo` and `/goToDir` the expected speed is drawn from the entered values.

Polling: every 100 ms `/getStatusList` and `/getPositionList` (one message each for all motors) and `/getSpeed` of the selected motor; the switches and the brake every 0.5 s, the speed profile, the step mode, KVAL and TVAL every 2 s. In the other tabs only `/getStatusList`, every 0.2 s from the connection on, so that the emergency stop knows which motors rest and "Motors running" also shows motors that another host moves; every 1 s in the background. Nothing is polled during a save. While it is polled the board also sends its reports over USB; the log takes them in every tab.

## Sections

| Section | Conditional |
|---------|-------------|
| Board Info | Always shown |
| Network | Always shown |
| Alarm & Report | Always shown |
| Driver Settings | Always shown |
| Speed Profile | Always shown |
| Voltage Mode | Always shown |
| Current Mode | Shown only when `currentMode` key present (STEP100, STEP400) |
| Servo Mode | Always shown |

Limit switch fields (Alarm & Report, Driver Settings) are shown only when `limitSwMode` is present in the config (STEP400). Brake fields are shown only when `electromagnetBrakeEnable` is present (the board reports it when it has the brake output: STEP400 and STEP800 products; the early prototype boards do not).

## Board variants

| Board | Axes | Current Mode | Limit SW | Brake |
|-------|------|--------------|----------|-------|
| STEP100 | 1 | Yes | No | No |
| STEP200 | 2 | No | No | No |
| STEP400 | 4 | Yes | Yes | Yes |
| STEP800 | 8 | No | No | Yes |

The STEP400 / STEP800 products (R1) have the brake output. The slew rate has 6 steps on STEP100/400 (PowerSTEP01) and 3 steps on STEP200/800 (L6470). Overcurrent and stall thresholds are shown with their current, which differs between the two drivers.

When loading from a file, the board is taken from `information.targetProduct` (or the number of axes if there is none); axis count is detected from the length of per-axis arrays. When reading from a board, axis count comes from `board.numMotors` in the 'G' response.

## Serial protocol

| Send | Receive | Purpose |
|------|---------|---------|
| `G` | JSON config + newline | Read full config |
| `T` | JSON status + newline | Read real-time status |
| `F<path>\n` | `{"result":"ok","configFilename":...}` | Set the file name for the next save |
| `{...}` | `{"result":"ok/error",...}` | Apply the config and write it to SD |
| `R` | `{"result":"ok",...}` | Reboot |

- `F<path>`: `/config.txt`, or a `.json` file in the root folder whose name does not start with `.`; at most 63 bytes, without `"`, `\` or control characters (`configFilenameAllowed()`, firmware v2.3.0). These are the names the board reads at start-up (`/config.txt`, then the first `*.json` of the root folder). The tool refuses any other name (shown in red, nothing is sent), also for boards of v2.2.0 and earlier, which accept more names that they do not read.
- `{...}`: at most 4095 bytes. The motors should be stopped while it is written (the board does not process anything for about 0.1–0.7 s while it saves). Errors: `No SD card` (no card, or exFAT), `SD open failed` (card removed after start-up, full, or a path that cannot be created), `JSON parse failed`, `Timeout` (10 s), `Buffer overflow`. Firmware v2.3.0 puts the received values into a copy of the saved settings, clamps a value outside its range, ignores a value of the wrong type, and answers with `warnings` (at most 24 lines, then `and N more`); it changes nothing if the save fails.
- The IP address, ports and MAC address take effect at the next start.
Baud rate is specified as 9600 for Web Serial API compliance. The SAMD21 native USB CDC ignores this value.

## Notes

- **goUntilTimeout**: older config files may contain the misspelling `goUnitlTimeout`. The tool reads both; the firmware uses `goUntilTimeout`.
- **MAC addresses**: stored as decimal integers in JSON. Use the "Show Hex" toggle for hex display.
- **slewRate**: the stored value is an index (0–5) mapping to actual slew rates (114–980 V/µs), not the raw V/µs value.
- Config changes require a reboot to take effect. **Read from Board** gets the settings in the memory of the board: values that were set over OSC are in them even if they were not saved (`/saveConfig`). The tool marks those it sent itself as edited, until the page is loaded again; it cannot know those of another host.

## Changelog

The version of the tool (`TOOL_VERSION` in `src/js/app.js`) is separate from the firmware version, because the tool is fixed and published at a different time. Major: the configuration file format changes. Minor: a feature is added. Patch: a fix only. The firmware it was checked with is `TESTED_FIRMWARE`; the oldest supported is `MIN_FIRMWARE`.

### v2.4.0 (checked with firmware v2.4.0)

- New tab **Servo**: start and end the servo mode of one motor, set the target (field, slider, jump by a step), and see the position, the error and the speed live. The position is read with `/getPositionList` (50 Hz; the reports of the board are not used, because they also go to the UDP hosts). Start and end are followed from the commands sent and the errors received, because the firmware has no query for the servo mode.
- kP, kI and kD: sent with `/setServoParam` (edited/applied marks as in the Config tab), and **→ Config** copies the applied values to the Config tab. The board takes them into its saved copy too, so a later Save writes them.
- Step response: the target moves once by a step, and the tool draws the position, and gives the overshoot, the rise and settling time, the error at the end, and the time constant (the last three runs are kept).
- The servo mode switches off the BUSY, motor status and direction reports of the motor and does not switch them on again; the **Restore reports** button sends the saved values.
- The graphs can be paused; **Hold here** sets the target to the present position. The headings, the buttons and the numbers of the step response have explanations (the ? marks) and a short introduction.
- The motors in the servo mode stay in the test-run session (its heartbeat), so the board does not stop them.

### v2.3.0 (checked with firmware v2.4.0)

- Tabs: Config (as before), Test run, and Commands.
- Test run (firmware v2.4.0 or later): state of the motors, jog, run, move, go to, stop; emergency stop in every tab and with the Space key; a log that can be copied for Max or Python.
- Test run: speed profile, KVAL, TVAL and drive mode can be changed while testing and written into the Config tab; the curve of the speed is drawn; the brake can be released.
- Commands (firmware v2.4.0 or later to send): every OSC command with its description, fields and replies.
- With an older firmware the Config tab works as before; the two new tabs name the version of the board and link to the page about the firmware update.
- Save to SD, Reboot and Disconnect stop the motors of a test run first.
- New look: IBM Carbon in the ponoor colours. The dark theme is gone; the tool is always light.
- Changed fields are marked, counted and can be undone one by one; the tool asks before unsaved changes are replaced or the page is closed.
- Values that would be refused are explained under the field while typing. The save and reboot questions are shown in the page instead of the browser's dialog.
- The explanations (`?`) open with the keyboard and by touch. The text of the MAC address explanation is no longer cut off.
- A message is shown for its full 9 seconds even when another one came just before it.
- The source is split into `src/`; the port is read and written as bytes, to make room for OSC frames.

### v2.2.0 (checked with firmware v2.3.0)

- Firmware v2.3.0: after a save, the `warnings` of the board (values it clamped or ignored) are shown in the confirmation (10 lines at most, the rest in the browser console), counted in the status line and written to the console; the confirmation says the saved values take effect after a reboot. A note beside Save to SD and a hint on Read from Board say the same.
- Save file name: only `/config.txt` or a `.json` file in the root folder, not starting with `.`, at most 63 bytes, without `"`, `\` or control characters (the rule of the board's `F` command). Other names are refused; the orange warning is gone.
- Ranges follow `configItems.cpp`: homing speed and maximum speed 0–15610, full step speed 0–15625, acceleration 0–59575, deceleration 0–59590, minimum speed and low speed optimize 0–976.5, goUntil / releaseSW timeout up to 2147483520. The speed tooltips state the range.
- The `OCD` and `Stall` rows of the status show the flags that firmware v2.3.0 sends; boards of v2.2.0 and earlier still show "not reported".
- New error hints for `JSON parse failed`, `Timeout` and `Buffer overflow`.
- Values of 15 files in `configGenerator/` (`INT_SPEED`, `ST_SLP`, `FN_SLP_ACC`, `FN_SLP_DEC` above the range) are set to the end of the range, as firmware v2.3.0 does; `configGenerator.py` can still write them. Boards with firmware v2.2.0 or earlier wrapped such values around (e.g. 311 became 55), so on those boards these files now give different values than before.

### v2.1.0 (checked with firmware v2.2.0)

- Show the tool version and the firmware version it was checked with; after reading a board, notice a firmware older than v2.1.0 or newer than the checked one.
- STEP800 / STEP200 slew rate has the 3 steps of the L6470 (180 / 290 / 530 V/µs); the board is detected from `information.targetProduct` or the number of axes when a file is loaded.
- STEP400 overcurrent threshold is 0–31 (it was 0–15, so 16–31 were lost on save); options show the current.
- Stall threshold: 0–31 on STEP400/100 and 0–127 on STEP800/200, shown with the current; TON_MIN / TOFF_MIN are 0–127.
- TVAL options are 0–64 with 78.125 mA steps (the firmware does not limit TVAL in a configuration file).
- Disconnect no longer shows the "Serial connection lost" banner; the "Web Serial API is not available" text names Chrome and Edge and says Firefox 151 or later should work but is untested.
- Empty, non-numeric and out-of-range values are refused before saving or downloading; `{` / `}` in the config name and configurations over 4095 bytes are refused.
- Check the save file name (`F<path>`): leading `/`, `.json` / `.txt`, at most 63 bytes; ask before saving under a name the board does not read at start-up.
- A connection lost while a save, read, status request or reboot is waiting for the board ends that wait at once with an error (a save no longer blocks Start Status for 15 s); the save error says the board may or may not have saved.
- The rejection of the serial streams after a lost connection is handled, so the console shows no `Uncaught (in promise)` error.
- Closing the connection (Disconnect, a lost device, Reboot) gives each step 1 s at most and always resets the tool, so a pending Web Serial promise after unplugging in the middle of a save can no longer leave the tool stuck on "Disconnect".
- A write to the port that does not finish within 3 s is treated as a lost connection.
- Reconnect no longer reopens the Port object that was lost (Chrome makes a new one when the device comes back): it uses the port of the `connect` event, else the only connected granted port, else asks with the port picker (several granted ports); if the board is not back on USB yet it waits up to 3 s for the `connect` event and then says `the board is not connected. Plug in the USB cable and click Connect.` (it does not call `requestPort()` after waiting: that needs a click within about 5 s); it times out and then shows `Reconnect failed: …`, and warns when a different board (another `board.product`) answers.
- The console shows `[serial] …` lines with times for opening, closing and reconnecting, to find where it stops; text the board itself sends (not JSON) is shown as `[board] …`.
- Dark mode: the Connect / Disconnect / Reboot buttons have dark text (contrast at least 4.5:1); the hover colour of the red buttons no longer hides their label.
- A downloaded file gets a valid `information.configVersion` and `targetProduct`.
- README: source of truth, published URL, supported firmware, corrected board table.
- Note beside Save to SD to stop the motors first; the `OCD` and `Stall` rows of the status are shown as "not reported" (v2.2.0 always sends false); the save errors `No SD card` and `SD open failed` explain the likely causes.

### v2.0

- First publication (firmware v2.1.0).
