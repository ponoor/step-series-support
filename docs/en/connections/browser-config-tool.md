---
title: Browser configuration tool
---

# Browser configuration tool

The browser configuration tool reads the settings of the board over USB, lets you edit them, and saves them to the microSD card of the board, without removing the card. It runs in a web browser and needs no installation.

The tool is at: <https://ponoor.com/tools/step-config/>

It works with firmware v2.1.0 or later. The tool (v2.2.0) was checked with firmware v2.3.0. The version of the tool is separate from the version of the firmware: the tool shows `v2.2.0 · checked with firmware v2.3.0` beside its name. It works with firmware v2.1.0 and v2.2.0 too, but some of what is below depends on the firmware; each place says so.

For what the settings mean and when they take effect, see [How the settings work](how-settings-work.md).

## What you need {#requirements}

- Google Chrome or Microsoft Edge (the Web Serial API is required). Firefox 151 or later has the Web Serial API and should work, but this has not been checked with a board. Safari has no Web Serial API: the tool shows a banner, and only **Load JSON** and **Download JSON** work.
- A USB cable (a cable for data, not only for charging) between the computer and the board.
- Firmware v2.1.0 or later on the board.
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
- `This tool was checked with firmware v2.3.0. Some settings of firmware vX.Y.Z may not be shown.`

The tool compares only the major and minor numbers, so a patch version such as v2.3.1 gives no notice. A board with firmware v2.1.0 or v2.2.0 gives no notice either. The notice is shown in a banner for about 9 s. The tool is not stopped by these notices.

## Troubleshooting {#troubleshooting}

### The Connect button is disabled {#no-connect-button}

Your browser does not support the Web Serial API (Safari, for example). Use Google Chrome or Microsoft Edge.

### The board is not in the list of serial ports {#port-not-listed}

- Check that the USB cable can carry data, not only power.
- Try another USB port.
- On Windows, check that the board appears in the Device Manager.
- On macOS and Linux, the board is a device such as `/dev/tty.usbmodem*` or `/dev/ttyACM*`.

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
