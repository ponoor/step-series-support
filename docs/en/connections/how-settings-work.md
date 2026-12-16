---
title: How the settings work
---

# How the settings work

Where the settings of the board are, when a change takes effect, and where it is saved. Read this page first; the details of the card and the tool are in [Configuration with a microSD card](microsd-card.md) and [Browser configuration tool](browser-config-tool.md).

## Three ways to change the settings {#overview}

- **The configuration file on the microSD card.** The board reads it when it starts. You can make the file on a PC or with the browser configuration tool.
- **The browser configuration tool.** It reads the saved settings from the board over USB, and saves the settings that you edit to the card. The board applies them when it restarts.
- **OSC commands.** They change the values of the running board at once. [`/saveConfig`](../reference/system-settings.md#saveconfig) saves them to the card.

All the items that the configuration file has are listed in [Configuration items](configuration-items.md), with the commands that change them.

## At start {#at-start}

The board reads the card only when it starts. It reads the file in this order, and uses the default values of the firmware when there is no file or when the file is not valid:

1. `config.txt` in the root folder of the card.
2. The first `*.json` file in the alphabetical order in the root folder.
3. The default values.

The details are in [The file that the board reads](microsd-card.md#files). From v2.2.0, a file that is not accepted is not applied at all: the board uses the default values, as when there is no card. From v2.3.0, a value out of range in the file is clamped to the range, and a value of the wrong type is ignored; see [Values out of range and of the wrong type](microsd-card.md#values-out-of-range).

To know what the board read, send [`/getConfigName`](../reference/system-settings.md#getconfigname) (the reply `/configName` has the name of the configuration, whether the card and the file were read, and the path of the file, which starts with `/`), or look at the USB serial output ([Diagnosis via USB serial port](../maintenance/usb-serial-diagnosis.md)).

## Running values and saved values {#saved-values}

While it runs, the board keeps two sets of the settings in its memory: the **running values**, which it uses, and a **copy of the settings** that is saved to the card. Both are read from the card at start.

- An OSC command that changes a setting changes both the running value and the copy. The change **is lost when the power is turned off**, unless you save it.
- [`/saveConfig`](../reference/system-settings.md#saveconfig) writes the copy of the settings to the card, so the values set over OSC are saved.
- The browser configuration tool (**Save to SD**) and the USB serial command `{` change only the copy, and save it to the card. The running values do not change; the board applies the saved values when it restarts (see [When a change takes effect](#when)).
- The file that is written is the file that the board read at start, or `/config.txt` when it read no file. With the USB serial command `F<path>` you can change the file until the next restart; see [The name set by `F<path>`](microsd-card.md#f-path).
- The settings that the tool and the USB serial command `G` read from the board are the copy (the saved settings), not the running values. To read a running value, use the get command of OSC, such as [`/getKval`](../reference/voltage-and-current-mode-settings.md#getkval).

The values that the board reads from the card at the next start are the values in the saved file. What you changed after the save is not in it.

Before v2.3.0, the board had no copy: `/saveConfig` and `G` used the running values. See [What is saved](#what-is-saved) for the values that differ between the two.

## When a change takes effect {#when}

**OSC commands** take effect at once. Some commands can be used only in some states, for example only when the motor is HiZ. The condition of each command is in the [reference](../reference/index.md).

**The browser configuration tool** and the USB serial command `{` change only the saved settings (the copy of the settings) and the file on the card. **Nothing changes on the running board**, not even the configuration name that [`/getConfigName`](../reference/system-settings.md#getconfigname) returns. All the values take effect when the board **restarts** and reads the saved file; the reply of `{` says so. Without a card, or when the save fails, nothing is changed.

So after you save with the tool, **restart the board**. The tool offers to restart it after the save.

Before v2.3.0, `{` also applied many of the values to the running board at once (for example `destIp`, the reports and `electromagnetBrakeEnable`), and the others at the next restart. See the [changelog](../maintenance/changelog.md#v2-3-0-saved).

## What is saved {#what-is-saved}

The values of the items of [Configuration items](configuration-items.md) are saved. From v2.2.0 this includes the values set with the Raw commands (`/setSpeedProfileRaw`, `/setMaxSpeedRaw`, `/setMinSpeedRaw`, `/setFullstepSpeedRaw`, `/setAccRaw`, `/setDecRaw`), which changed only the register before.

What is not a configuration item is not saved: for example the position, the target of the servo mode, and whether the servo mode is on.

From v2.3.0, the values that the firmware changes by itself change only the running values, and are not saved:

- The reports that the servo mode switches off ([Servo mode](../guides/servo-mode.md)).
- KVAL_HOLD and TVAL_HOLD raised for the release of the brake ([Electromagnetic brake](../guides/electromagnetic-brake.md)).
- The microstep lowered to 1/16 by the current mode ([Voltage mode and current mode](../guides/voltage-and-current-mode.md)).
- The destination address set by [`/setDestIp`](../reference/system-settings.md#setdestip). The saved `destIp` stays as it is in the file.

Before v2.3.0, `/saveConfig` saved these running values too.

## While the board saves {#saving}

While the board saves the configuration, it does not process anything: about 0.1 s for `/saveConfig` (measured), at most about 0.3 s for the USB serial command `{` including the transfer (measured), and at most about 0.7 s for the first save after the card was inserted (measured). The watchdog is stopped during this time. **Stop the motors before you save.**

## Which way to use {#which-method}

- Adjusting on site: change the values with OSC commands while the system runs, and send `/saveConfig` when it is good.
- Preparing on a PC: make the configuration file on the PC (with the [browser configuration tool](browser-config-tool.md) or from the [examples](example-parameters.md)) and copy it to the card.
- Reading the settings of a board, editing and saving them: use the browser configuration tool over USB.

## Related commands and settings {#related}

<!-- osc-related: /getConfigName, /setConfigName, /saveConfig, /resetDevice -->
<!-- generated:begin osc-related /getConfigName, /setConfigName, /saveConfig, /resetDevice -->
**Related commands**

| Command | Arguments | Description |
| --- | --- | --- |
| [`/getConfigName`](../reference/system-settings.md#getconfigname) | - | Returns `/configName`: the configuration name, whether the microSD card could be used, whether a configuration file was opened and parsed, and the path of the file. |
| [`/setConfigName`](../reference/system-settings.md#setconfigname) | (string)configName | Sets the configuration name stored in the device. |
| [`/saveConfig`](../reference/system-settings.md#saveconfig) | - | Saves the settings to the microSD card as a JSON file. |
| [`/resetDevice`](../reference/system-settings.md#resetdevice) | - | Resets the entire device. |
<!-- generated:end osc-related /getConfigName, /setConfigName, /saveConfig, /resetDevice -->

<!-- osc-settings: information -->
<!-- generated:begin osc-settings information -->
**Related configuration items**

| Key | Name | Commands |
| --- | --- | --- |
| [`information.configName`](configuration-items.md#information-configname) | Configuration name | `/setConfigName` |
| [`information.configVersion`](configuration-items.md#information-configversion) | Configuration version |  |
| [`information.targetProduct`](configuration-items.md#information-targetproduct) | Target product |  |
<!-- generated:end osc-settings information -->
