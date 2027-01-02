---
title: Browser configuration tool
---

# Browser configuration tool

The browser configuration tool reads the settings of the board over USB, lets you edit them, and saves them to the microSD card of the board, without removing the card. It can also run the motors for a test and send any OSC command to the board over the same USB cable. It runs in a web browser and needs no installation.

The tool is at: <https://ponoor.com/tools/step-config/>

It works with firmware v2.1.0 or later. The tool (v2.4.0) was checked with firmware v2.4.0. The version of the tool is separate from the version of the firmware: the tool shows `v2.4.0 · checked with firmware v2.4.0` beside its name. It works with firmware v2.1.0 to v2.3.0 too, but some of what is below depends on the firmware; each place says so. **The Test run, Servo and Commands tabs need firmware v2.4.0 or later** (see [Test run](#test-run)); the Config tab works as before with v2.1.0 or later.

The tool has four tabs:

| Tab | What it does | Firmware |
| --- | --- | --- |
| **Config** | Reads, edits and saves the settings of the board | v2.1.0 or later |
| **Test run** | Moves the motors to try values, with an emergency stop | v2.4.0 or later |
| **Servo** | Starts and ends the servo mode, sets the target position, adjusts the PID gains, and records a step response | v2.4.0 or later |
| **Commands** | Shows every OSC command with its description, and sends it | v2.4.0 or later to send |

![The Config tab](../../assets/images/config-tool-config.png)

*The Config tab.*

For what the settings mean and when they take effect, see [How the settings work](how-settings-work.md).

## What you need {#requirements}

- Google Chrome or Microsoft Edge (the Web Serial API is required). Firefox 151 or later also has the Web Serial API. Safari has no Web Serial API: the tool shows a banner, and only **Load JSON** and **Download JSON** work.
- A USB cable (a cable for data, not only for charging) between the computer and the board.
- Firmware v2.1.0 or later on the board. For Test run, Servo and Commands, v2.4.0 or later.
- To save to the card, a microSD card in the board; see [Configuration with a microSD card](microsd-card.md).

## Connecting to the board {#connecting}

1. Turn on the power of the board and connect the USB cable to the computer. (USB alone powers only the control circuits.)
2. Open the tool in Chrome or Edge.
3. Click **Connect**.
4. Choose the serial port of the board in the dialog of the browser.
5. The tool reads the settings of the board and shows them. You can read them again with **Read from Board**.

The board does not need a card for the connection. It needs one to save.

### When the USB cable is pulled out {#disconnected}

The tool shows the banner "Serial connection lost". Plug in the USB cable again, and then click **Reconnect**. The tool waits up to 3 s for the board to come back ("Waiting for the board to come back…"), reads the settings again, and shows them. If it does not connect, click **Connect**. If the tool connects to a different board from before, it tells you so.

If you pull the cable out while the tool is saving, the tool cannot know whether the board saved the settings. Connect again and check the settings with **Read from Board**.

If a motor was running in a test run when the cable was pulled out, the board stops it by itself about 1 s after the last message from the tool, as with [`/softStop`](../reference/motor-control.md#softstop) (see [Motors stop when the page stops answering](#session)). Check the state of the motors after you connect again.

**Disconnect** does not show this banner.

## Reading and editing the settings {#editing}

The settings are in panels that you can open and close: **Board Info**, **Network**, **Alarm & Report**, **Driver Settings**, **Speed Profile**, **Voltage Mode**, **Current Mode (PowerSTEP01)** and **Servo Mode**. The settings of each motor are shown in columns, one column for each motor. **Copy Motor 1 → All** copies the values of motor 1 to the other motors in the panel.

- The tool shows an item only when the settings that it reads or loads have it: the panel **Current Mode** for the STEP400 (and the STEP100), the items of the LIMIT switch for the STEP400, and the brake items for the boards that have the brake output (the STEP400 and the STEP800).
- In **Board Info**, only the name of the configuration (at most 32 characters) can be edited. The product and the version of the configuration are read-only. The firmware version is the one that the board reports. When the settings come from a file, the number of motors (Axes) can be chosen too; when they come from a board, it is fixed.
- The thresholds of the overcurrent and the stall, and TVAL, are shown with their current. The steps differ between the STEP400 and the STEP800 (see [Alarms and protection](../guides/alarms-and-protection.md#thresholds)). TVAL can be chosen up to 64 (about 5 A).
- The slew rate has 6 steps for the STEP400 and 3 steps for the STEP800.
- A MAC address is shown in decimal. **Show Hex** switches the display to hexadecimal.
- **Read from Board** reads the board's copy of the settings, which is what [`/saveConfig`](../reference/system-settings.md#saveconfig) writes (see [Running values and saved values](how-settings-work.md#saved-values)): the values read at the start, with the changes made by OSC commands and by the saves of the tool. From firmware v2.3.0, it is not the running values. (Before v2.3.0, the board had no copy, and the tool read the running values.) The values that the firmware changes by itself (for example KVAL_HOLD raised for the brake) are not in the copy. The IP address, the ports and the MAC address are the configured values, not the addresses that the board uses now. The running state (the position, the speed and so on) is not in them: use **Start Status** or OSC messages.
- The tool does not accept an empty or non-numeric value, or a value outside the range, and sends nothing in that case: the banner shows `Check the values: …` with the item, the motor and the range, for example `(0 to 255)`; the banner lists the first 4 problems. The range of each item is in [Configuration items](configuration-items.md); the ranges of the tool are the same as those that the board applies (v2.3.0). This includes the speeds, the accelerations and the timeouts: they have an upper limit now. The explanation of a speed or an acceleration (hold the pointer on it) ends with its range, for example `Range 0–15610.`. The tool also refuses `{` or `}` in the name of the configuration and a configuration that is too large to send (more than 4095 bytes); in the last case, save it with **Download JSON** and copy the file to the card.
!!! note "A configuration file written by hand"
    The tool never sends a value outside the range, and the file that **Download JSON** makes has none. In a file that you write by hand, firmware v2.3.0 clamps a value out of range to the range and ignores a value of the wrong type; firmware v2.2.0 and earlier does not check some values. See [Values out of range and of the wrong type](microsd-card.md#values-out-of-range) before you write a file by hand.

Changing a value in the tool does not change the running board. **Save to SD** saves the values to the card, and the board applies them when it restarts; see [When a change takes effect](how-settings-work.md#when).

## Saving to the card {#saving}

### Save to SD {#save-to-sd}

**Save to SD** sends the values to the board (the USB serial command `{`). The board writes them to the card in the same way as [`/saveConfig`](../reference/system-settings.md#saveconfig), but does not apply them to the running board: they take effect when the board restarts (see [After saving](#after-saving)). **The board stops processing for about 0.1 s to 0.7 s while it saves, so stop the motors first.** The tool shows this note below the buttons: `Save to SD: the board stops processing for about 0.1–0.7 s while it saves. Stop the motors first. The saved values take effect after a reboot (firmware v2.3.0 or later).` The OSC messages that arrive in this time are lost.

If the saving fails, the tool shows `Save failed: ` and the reply of the board with the likely cause (see [Saving fails](#save-fails)). **With firmware v2.3.0, a failed save changes nothing**: the saved settings of the board and the running values stay as they were.

### The file name {#file-name}

The text field on the left of **Save to SD** is the name of the file that the board saves to. After **Read from Board**, it has the name of the file that the board reports (the file that it read at the start, or `/config.txt`). **Load JSON** sets it to the name of the loaded file.

- The name must be `/config.txt`, or a `.json` file in the root folder whose name does not start with `.`, and have at most 63 bytes including the leading `/`. These are the names that the board reads at the start, so a file that is saved with another name would not be read. The rules are the same as the rules of the board in [The name set by `F<path>`](microsd-card.md#f-path).
- When the name does not follow the rules, the field turns red, and the reason is shown when you hold the pointer on the field. When you click **Save to SD**, the banner shows `File name ` and the reason (for example `must be /config.txt or a .json file`), and **the tool sends nothing**.
- The tool applies these rules to the board with firmware v2.2.0 too. Firmware v2.2.0 would accept a name in a subfolder, a name that starts with `.` or a `.txt` other than `/config.txt`, and save it, but it does not read such a file at the next start; so the tool refuses them. Firmware v2.3.0 refuses them itself. If the board refuses a name, the tool shows `Filename rejected: ` and the reply of the board.

The name that you set is used until the board restarts. After a restart the board saves to the file that it read at the start.

### After saving {#after-saving}

After a successful save the tool shows the state `✓ Saved to SD. Reboot (send 'R') to apply.` (the sentence is the reply of the board). **With firmware v2.3.0, the values that you saved take effect after the board restarts. Until then the board keeps running with its current values.** (Firmware v2.2.0 applies many of them at once.) Then the tool asks whether to restart the board now. The question of the tool with firmware v2.3.0 is:

> Config saved to /config.txt.
>
> The saved values take effect after a reboot. Until then the board keeps running with its current values.
>
> Reboot now?

With firmware v2.2.0 the question is `Config saved.` and `Reboot now to apply changes?`. The tool decides from the firmware version that the board reported when the tool last read it; if it has not read the board, it uses the version in the file that you loaded, and without either it treats the board as v2.2.0 or earlier.

If you answer yes, the board restarts, the tool closes the connection, and you click **Connect** again. The board comes back on USB about 1.5 s after the restart (measured). You can also restart the board later with **Reboot**; unsaved changes are lost.

If a motor is turning, the board stops it and engages the brake before it restarts; see [Restart, watchdog and CPU fault](../guides/electromagnetic-brake.md#restart). Still, stop the motors first.

### When the board warns {#save-warnings}

Firmware v2.3.0 clamps a value that is out of range to the range, and ignores a value of the wrong type (see [Values out of range and of the wrong type](microsd-card.md#values-out-of-range)). When it did so for the values that the tool sent, the status adds `— N value(s) clamped or ignored by the board`, and the question shows the list before the sentence above:

> The board changed or ignored these values:
> - voltageMode.KVAL_RUN[0]: out of range, clamped
> - … (up to 10 lines)
>
> …and 20 more (see the browser console; the board lists only the first 24)

The question lists up to 10 lines; the line `…and N more` counts the rest. The board itself reports the first 24 warnings, and the tool writes each of them to the console of the browser as `[board] warning: …` (see [Asking about a problem](#console)). With no warning there is no list. The saved value is the clamped one, and a value that was ignored keeps its earlier value; check it with **Read from Board**.

The tool does not send a value out of range, so a list is not expected when you save the values that you edited in the tool. A list means that the board judged some value differently from the tool; look at the items in the list.

### Download JSON {#download}

**Download JSON** saves the configuration in the tool as a `.json` file on the computer. The file name is the name in the file name field, without the leading `/`. Use it to keep a backup, or to prepare a file to copy to the card.

## Test run {#test-run}

The **Test run** tab moves the motors of the board so that you can try the values before you save them. It needs firmware v2.4.0 or later: the tool sends OSC messages to the board over USB (see [OSC over USB serial](../guides/osc-over-usb-serial.md)). With an older firmware the tab is disabled and nothing is sent; it names the version of the board and links to [Updating the firmware](../maintenance/firmware-update.md#updating). The motor power must be on to move the motors.

![The Test run tab](../../assets/images/config-tool-testrun.png)

*The Test run tab while motor 1 runs.*

### Choosing the motor {#test-run-motors}

The list on the left has one row for each motor, with its state (`Running`, `HiZ`, ...) and position. Click a row to select the motor that the controls act on. **All** is the row for all the motors at once.

### Moving the motor {#test-run-move}

- **Jog** turns the motor while you hold the button, in the direction of the button.
- **Run** turns the motor at the speed and in the direction that you choose, until it is stopped. Click it again to change the speed.
- **Move** moves the motor by a number of steps from where it is, in the direction of the button.
- **GoTo** moves the motor to a position. The direction can be left to the board (`Auto`, the shortest way).
- **Stop** has the four ways to stop: `softStop` (slows down, then holds), `hardStop` (stops at once), `softHiZ` (slows down, then switches off) and `hardHiZ` (switches off at once).

**Move** and **GoTo** use the speed profile of the motor, so they turn at its maximum speed. A value outside the range of the board is not sent. CW is the forward direction of the board (the position goes up); which way the shaft really turns depends on the wiring.

### Speed profile and motor drive {#test-run-values}

The **Speed profile** (maximum speed, acceleration, deceleration, minimum speed and full-step speed) and the **Motor drive** (KVAL, and on the STEP400 also TVAL and the drive mode) of the selected motor can be changed while you test. A value is sent with Enter or when you leave the field.

- The field shows what the driver makes of the value, which is rounded: 650 step/s becomes 656.12.
- **Edited** means that the value is typed but not sent. **Applied** means that it runs on the board but is **not saved**: a restart of the board takes it back. **Saved** is the value in the Config tab.
- **→ Config** writes the value into the Config tab. Then **Save to SD** there saves it to the card (see [Saving to the card](#saving)). This is how you carry the values that you found by testing into the settings.
- Acceleration, deceleration and the minimum speed can be changed only while the motor stands, and the drive mode only in HiZ. A field that cannot be changed now has a lock; hold the pointer on it to see why.
- A KVAL or TVAL that is more than 1.5 times the larger one of the running value and the saved value is asked about first. When both are 0, a KVAL above 16 and a TVAL above 4 are asked about.

The **curve** shows the speed over time of a Run, Move or GoTo with these values, calculated from the formulas of the data sheets of the drivers. The load is not part of it: a motor that loses steps does not follow it.

### The brake {#test-run-brake}

When the electromagnetic brake of the motor is engaged, **Release brake** is shown. It energizes the motor first and then releases the brake. See [Electromagnetic brake](../guides/electromagnetic-brake.md).

### Motors stop when the page stops answering {#session}

The first motion command starts a **test run session**, and the tool shows `Test run on`. While the session is on, the tool sends a light message to the board about every 250 ms. If the page stops answering (the page is closed, the browser crashes or the cable is pulled out), the board stops the motors of the session by itself about 1 s later, in the same way as [`/softStop`](../reference/motor-control.md#softstop). This is the rule of the board that is described in [OSC over USB serial](../guides/osc-over-usb-serial.md#stop). It does not stop a motor that another host moves over the network. **End session** ends the session.

For a motor whose electromagnetic brake is enabled, this stop does not engage the brake: the motor holds its position, with the brake released.

**Save to SD**, **Reboot** and **Disconnect** stop the motors of the test run first, and wait until the board confirms it (3 s, or longer when the speed and the deceleration of the motors need it, up to 15 s). If it is not confirmed, the save or the reboot is not done.

### Emergency stop {#emergency-stop}

The header of every tab has **Emergency stop (Space)**, **Soft stop all** and **HiZ all**.

- **Emergency stop** sends `/hardStop` to each motor that turns or is energized, including a motor that another host moves. Motors that are in HiZ stay off, so that a mechanism that you moved by hand does not lock. When the tool has not heard from the board for 0.3 s, it sends `/hardStop` to all the motors, which also switches on the current of the motors that were in HiZ.
- **Soft stop all** decelerates all the motors, and **HiZ all** switches them all off.
- The **Space** key does the same as **Emergency stop**, except while you type in a field. While a question of the tool is open, Space stops the motors too. A hard stop is not an electrical cut-off: use the power switch of the motors for that.
- "Motors running" is shown beside the buttons while a motor is turning, also when another host moves it.

### Errors and the log {#test-run-log}

When the board reports an error, the tool shows it with its meaning, if `reportError` is on in the settings (the default). The board does not say which command caused it, so the tool names the last command that it sent to that motor ("Probably caused by /free").

The **Log** at the bottom shows what the tool sent and received, without the polling and the light messages. **Hide reports** hides the messages that the board sends by itself; it is on in this tab. You can copy the log as OSC text, as messages for Max, or as a Python script (python-osc). The address in the script, 10.0.0.101, is the default address of the board.

## Servo {#servo}

The **Servo** tab starts and ends the servo mode of one motor, sets the target position, adjusts the PID gains, and records a step response. It needs firmware v2.4.0 or later. For the servo mode itself, see [Servo mode](../guides/servo-mode.md).

![The Servo tab](../../assets/images/config-tool-servo.png)

*The Servo tab with a step response recorded while the servo mode is on.*

### Starting and ending the servo mode {#servo-start}

Select a motor and click **Start servo mode**. Before you start, **Before you start** in the tab shows what the tool found about the alarms, the brake, the speed profile, the step mode and KVAL (TVAL in current mode). The servo mode cannot be started while an alarm is on or while the brake holds the motor. The tab warns you when the motor is running or when the run value of KVAL (TVAL) is 0.

When the servo mode starts, the board stops the motor at once and makes the current position the target. The first time, a dialog tells you that the BUSY, motor status and direction reports are switched off. They do not come back when the servo mode ends. **Restore reports** sends the saved values of the Config tab to the board again.

There is no command that reads whether the servo mode is on. The tool follows it from the commands that it sent and the errors that it received. While the servo mode is on, the motor stays in the test-run session, so the tool keeps sending its message about every 250 ms (see [Automatic stop of the motors](#session)).

### Target position {#servo-target}

Set the target with the field, the slider, or **−** and **+** (which move by the jump size). The unit is the microstep of the step mode of the motor. To keep a wrong value from moving the motor far away, the target is limited to **Target range** around the position where the servo mode started (±2 revolutions at first). **Full steps per revolution** (200 at first) is used only to show the revolutions. A jump beyond the range asks for confirmation in a dialog.

**Position**, **Target position**, **Error** and **Speed** are updated about 50 times a second. The tool reads the position of the motor with `/getPositionList`, not with the `/positionList` reports of the board, because the board also sends the reports to the hosts connected over UDP. The graphs of the position and the target are drawn from the same readings. **Pause graphs** stops the graphs from scrolling (the numbers keep updating), and **Resume graphs** starts them again. **Hold here** next to the target sets the target to the present position, so the motor stays there.

### Gains {#servo-gains}

**kP**, **kI** and **kD** are shown with **Edited** and **Applied**, as in the Test run tab. **Send to board** sends [`/setServoParam`](../reference/servo-mode_reference.md#setservoparam). **→ Config** writes the applied values to the Config tab; then save them to the card with **Save to SD** in the Config tab. The board also puts the values of `/setServoParam` into its copy of the saved settings.

Below kP, the tool shows the time constant (the time for the error to fall by 63 %) for kP alone. When neither the acceleration nor the maximum speed limits the motor, the error falls exponentially with the time constant `1 / (kP × microsteps per full step)`.

### Step response {#servo-step}

**Record step response** moves the target once by **Step** and records the position for the time in **Record**. Afterwards it returns to the start if **Return to the start afterwards** is on. The tool shows the overshoot, the rise time (10 % to 90 %), the settling time (±2 %), the error at the end, the number of times the position crossed the target, the time constant, and a hint for the adjustment. The last three runs are kept.

## Commands {#commands}

The **Commands** tab lists every OSC command by category, with a search box and a page for each command. You can read the description, fill in the arguments and copy the message without a board. **Send** needs firmware v2.4.0 or later.

![The Commands tab](../../assets/images/config-tool-commands.png)

*The Commands tab with `/run`.*

- Each command has its description, the arguments with their ranges, and the replies. A value outside the range of the connected board is not sent. The reply is shown with the names of its arguments; an error is shown in red. A command without a reply shows `Sent`. For a command that switches on a report, the tool shows the last report and the number of the reports that came.
- A command that starts a motion starts the same test run session as the Test run tab. The values that are filled in at first are small. There is no other limit than the range of the board.
- A setting that you send runs on the board but is **not saved**. The Config tab and the Test run tab show that. Use [`/saveConfig`](../reference/system-settings.md#saveconfig) or **Save to SD** to keep it.
- Some commands ask before they are sent: `/free` when the brake of the motor is enabled (the motor is switched off and the brake is released, so a load can fall), `/saveConfig` (it stops the motors of the test run first), `/resetDevice` and `/resetMotorDriver`, and a large KVAL or TVAL.
- `/free` and `/activate` need the electromagnetic brake of the motor to be enabled: for a motor without it, the board replies `CommandIgnored`.
- [`/setDestIp`](../reference/system-settings.md#setdestip) cannot be sent over USB. The list shows it dimmed.
- For `/run`, `/move`, `/goTo` and `/goToDir` the tool draws the expected speed from the values that you entered.

While the Commands tab is open, the tool asks the board about the state of the motors about every 0.1 s, and about the switches, the brake and the speed profile less often. The board also sends its reports over USB while it is asked, and the log of every tab takes them in.

## Using the tool on your computer {#local}

The tool is one file, `index.html` (about 650 KB). The styles, the scripts, the fonts and the descriptions of the OSC commands are all inside it, and it loads nothing from the network. So you can keep a copy on your computer and use it without a network connection, or when <https://ponoor.com/tools/step-config/> cannot be reached. It sends nothing over the network: it talks only to the board over USB.

### Where to download it {#local-download}

Use one of these. The file is the same: the file on the web page, the file on GitHub (the `main` branch) and the published tool were compared on 2026-12-29 and are identical.

- **From the web page.** Open <https://ponoor.com/tools/step-config/> in Chrome or Edge, choose **Save Page As** (Ctrl+S, or Command+S on a Mac) and choose the format **Webpage, HTML Only**. Save it with the name `index.html` (or another name that ends with `.html`).
- **From GitHub.** Open [`step-config/index.html`](https://github.com/ponoor/step-series-support/blob/main/step-config/index.html) in the repository [ponoor/step-series-support](https://github.com/ponoor/step-series-support) and click **Download raw file** (the arrow icon at the top right of the file). Do not open the "Raw" address in the browser to run the tool: GitHub serves it as plain text, and it is shown as text.
- **The whole repository** (**Code** → **Download ZIP**, or `git clone`) has the file too, at `step-config/index.html`.

### The files {#local-files}

Only `index.html` is needed. The other files in the folder `step-config/` of the repository are the source of the tool, for people who change it.

| File | Needed to use the tool? | What it is |
| --- | --- | --- |
| `step-config/index.html` | **Yes** | The tool. It is made from the files below, and nothing else is loaded |
| `step-config/README.md` | No | The description of the tool, its changes and how it is built |
| `step-config/src/` | No | The source of `index.html` (HTML, CSS, JavaScript and the data of the commands) |
| `step-config/build.py` | No | The script that makes `index.html` from `src/` |
| `step-config/vendor/`, `step-config/tests/` | No | The files for the styles, and the tests of the tool |

Do not edit `index.html` by hand. It is made from `src/`; a change in `src/` needs `python3 step-config/build.py`.

### Opening it {#local-open}

Open `index.html` in Chrome or Edge: double-click it (if the browser for `.html` is Chrome or Edge), drag it into a window of the browser, or use **File** → **Open File**. The address bar then shows `file:///…/index.html`. Everything works as with the published tool: **Connect** asks for the serial port in the dialog of the browser, and the four tabs (Config, Test run, Servo, Commands) work. Safari opens the file, but there is no Web Serial API, so only **Load JSON** and **Download JSON** work (see [Working without a board](#offline)).

The tool needs no web server. Without a network connection the Config tab, the Test run tab, the Servo tab and the Commands tab work as usual, including the descriptions of the commands. Only the links that lead to web pages (for example **Firmware update ↗** and the pages of this documentation) need a connection.

### Keeping it up to date {#local-update}

The copy does not update itself. The version of the tool is shown beside its name at the top: `v2.4.0 · checked with firmware v2.4.0`. To see whether the published tool is newer, open <https://ponoor.com/tools/step-config/> and compare the version, or read the changes in [`step-config/README.md`](https://github.com/ponoor/step-series-support/blob/main/step-config/README.md) on GitHub. If it is newer, download the file again in the same way and replace your copy. A new firmware version can need a new tool (the tool says so after it reads the board, see [Firmware versions](#versions)), so update the copy when you update the firmware.

Keep the copy together with the version of the firmware that you use, if you need to work with an older board later: the tool of that time works with it. The Config tab also works with firmware v2.1.0 or later in the newest tool.

## Working without a board {#offline}

You can prepare a configuration file without a board:

1. Open the tool in Chrome or Edge without connecting.
2. Click **Load JSON** and choose a configuration file (`config.txt` or a `.json`).
3. Edit the values.
4. Click **Download JSON**.

Copy the file to the card, or connect the board later, click **Load JSON** to load the file, and click **Save to SD**. For a file, the tool takes the product from `information.targetProduct` (or from the number of motors). The tool does not check that the file is for the same product as the connected board; check this yourself.

## Status monitoring {#status}

Click **Start Status** to show the state of the board and the motors in **Real-time Status**. The tool asks the board once every second after you click it (it does not start by itself). It shows the product, the IP address, the link of the Ethernet, the card and the configuration, and for each motor the position, the speed, whether it is busy or HiZ, the direction, the motor status, the thermal status, UVLO, the HOME switch, the homing status and the servo mode.

- **OCD** and **Stall** are shown as a badge: `OCD` (red) or `OK`, and `STALL` (yellow) or `OK`. They are the flags of the last status that the board read from the driver. This is for firmware v2.3.0 or later. With firmware v2.2.0 or earlier they are shown as `not reported`: the USB serial output of those versions always sends false, so the tool does not show it as a state. Use the OSC messages `/overCurrent` and `/stall` ([Alarms and protection](../guides/alarms-and-protection.md#timing)).
- The state of the LIMIT switch is not shown.

## Firmware versions {#versions}

After the tool reads a board, it shows a notice when the firmware is older than v2.1.0, or newer than the version that the tool was checked with:

- `This tool requires firmware v2.1.0 or later (this board: vX.Y.Z).`
- `This tool was checked with firmware v2.4.0. Some settings of firmware vX.Y.Z may not be shown.`

The tool compares only the major and minor numbers, so a patch version such as v2.4.1 gives no notice. A board with firmware v2.1.0 to v2.3.0 gives no notice either. The notice is shown in a banner for about 9 s. The tool is not stopped by these notices.

With firmware before v2.4.0, the Config tab works, and the **Test run**, **Servo** and **Commands** tabs show `This board runs firmware vX.Y.Z. Test run, Servo and Commands need firmware v2.4.0 or later. Update the firmware to use them.` with a link to [Updating the firmware](../maintenance/firmware-update.md#updating). The tool sends no OSC message to such a board.

## Troubleshooting {#troubleshooting}

### The Connect button is disabled {#no-connect-button}

Your browser does not support the Web Serial API (Safari, for example). Use Google Chrome or Microsoft Edge.

### The board is not in the list of serial ports {#port-not-listed}

- Check that the USB cable can carry data, not only power.
- Try another USB port.
- On Windows, check that the board appears in the Device Manager.
- On macOS and Linux, the board is a device such as `/dev/tty.usbmodem*` or `/dev/ttyACM*`.

### The Test run tab does not open {#test-run-closed}

- The tab says that the board runs an older firmware: update to v2.4.0 or later ([Firmware update](../maintenance/firmware-update.md#updating)).
- The tab says `Connect a board`: click **Connect** first. Without a board, the tab only shows its controls.
- The tool has to read the version of the firmware and `oscSerial` from the board (see [Checking the board before you send](../guides/osc-over-usb-serial.md#check)). If the tab says `Firmware version not read`, disconnect and connect again.
- The tool needs Chrome or Edge. In Safari there is no Web Serial API.

See also [Troubleshooting](../maintenance/troubleshooting.md#test-run).

### The tool shows unexpected values {#unexpected-values}

The tool reads the board's copy of the settings. It can differ from the file on the card if the board was changed by OSC commands after the start. Use **Save to SD** to keep these values.

### The settings do not change after saving {#not-applied}

The saved values take effect when the board restarts (from firmware v2.3.0, all of them; before, the IP address, the ports, the MAC address and the settings that the board writes to the driver). Restart the board; see [When a change takes effect](how-settings-work.md#when).

### Saving fails {#save-fails}

- Check that a microSD card is in the board, and that it was in it when the board started.
- Check that the card is FAT16 or FAT32 (exFAT cannot be used) and not write-protected.
- The tool adds a likely cause to the message of the board:
    - `No SD card`: is a card in the board, and is it FAT16 or FAT32? The board reads the card only at start, so restart the board after you insert a card.
    - `SD open failed`: the card was removed after the start, the card is full, or the folder of the file name does not exist.
    - `JSON parse failed`: the board could not read the configuration that it received. Nothing was saved.
    - `Timeout`: the configuration did not arrive within 10 s. Nothing was saved.
    - `Buffer overflow`: the configuration is larger than the board accepts (4095 bytes). Nothing was saved.
- With firmware v2.3.0, none of these changes anything on the board. See also [Errors](microsd-card.md#errors).

### Asking about a problem {#console}

The console of the browser (the developer tools) shows what the tool does. A line that starts with `[serial]` is the log of the tool itself, with the time. A line that starts with `[board]` is a text that the board sent. When you ask about a problem, add the `[serial]` lines.

## Older firmware {#legacy}

For firmware before v2.1.0, use the configuration tools of the products; see [Older firmware (before v2.1.0)](microsd-card.md#legacy).

## Notes on testing {#tested}

- The pictures on this page were taken against a program that answers in place of the board, not against a real board.
- The tool was checked in Google Chrome on macOS, including opening it as a file and connecting it to a board. Other combinations, such as Edge or Windows, have not been checked. Firefox has not been checked with a board.
- The Servo tab was checked on a STEP800 with a motor without load: starting and ending the servo mode, the target, the gains and a step response. It has not been checked on a STEP400, with the brake, or with a move that reaches the maximum speed.
- The automatic stop of the motors (including a motor with the electromagnetic brake enabled) was checked on a STEP400. It has not been checked on a STEP800.
- With the USB cable pulled out and no Ethernet cable connected, a STEP400 stopped the motor within 1 s and did not restart. With the Ethernet cable connected, the STEP400 can restart when the USB cable is pulled out; see [STEP400](../hardware/step400.md#usb-unplug).
