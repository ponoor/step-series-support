---
title: Diagnosis via USB serial port
---

# Diagnosis via USB serial port

You can connect a computer to the USB connector of the board to check its status and settings. This is practical for troubleshooting, for example when you cannot reach the board over the Ethernet network. The USB serial port also takes the commands that the [browser configuration tool](../connections/browser-config-tool.md) uses, and, from firmware v2.4.0, OSC messages (see [The port also takes OSC frames](#osc-frames)).

> The examples of the output on this page were made from the source code of firmware v2.3.0, not copied from a board. The values are examples.

## Connection {#connection}

Connect the board and the computer with a USB Type-C cable. USB powers only the MCU and its peripheral circuits. In this state the driver ICs are not powered, so the board cannot talk to them. Supply the motor power as well.

If you connect the USB cable first and the motor power later, the driver ICs are not initialized: the board initializes them only when it starts. Turn on the motor power first and then connect USB, or push the RESET switch after you turn on the motor power. You can also send [`/resetMotorDriver`](../reference/motor-driver-settings.md#resetmotordriver) for all the motors (255).

When the USB cable is pulled out while the Ethernet cable is connected, the STEP400 (R1 board) can restart. This is a hardware problem; stop the motors before you pull out the cable. See [STEP400](../hardware/step400.md#usb-unplug).

## Serial monitor {#serial-monitor}

The board is seen by the computer as an Arduino Zero and is a virtual serial port. As an example, this is how to use the serial monitor of the Arduino IDE. You can use any software that can send and receive text on a serial port.

### Selecting the port {#port}

From "Tools" -> "Port", choose "Arduino Zero (Native USB Port)".

![file](../../assets/images/image-1616473811329.png)

### Opening the serial monitor {#open-monitor}

Click the magnifying glass icon. The window of the serial monitor opens.

[![](../../assets/images/openserialmonitor-486x525.png)](../../assets/images/openserialmonitor.png)

### Showing the menu {#menu}

Type `m` in the text box at the top and press the Send button (or the Return key). If the connection works, the menu of the diagnosis is shown.

![file](../../assets/images/image-1616474112646.png)

The menu of firmware v2.4.0 (the same as that of v2.3.0) is:

```
============== Diagnosis menu ==============
s: show status
c: show config
t: test motion
G: print config as JSON
T: print status as JSON
{: receive config JSON
F<filename>: set save filename
R: reboot board
p: print timing stats [us] and reset them
```

The commands are explained below. The board also prints `Ethernet link up` and `Ethernet link down` when the link of the Ethernet changes, and a message when it pauses or resumes the sends to a destination that does not answer.

## Status (`s`) {#status}

`s` shows the status of the hardware and of the firmware.

### Firmware {#status-firmware}

```
============== Current Status ==============
-------------- Firmware --------------
Firmware name : STEP400_R1_UNIVERSAL
Firmware version : 2.3.0
Compile date : Dec 16 2026, 10:00:00
Applicable config version : 1.2
Loaded config version : 1.2 [CONFIG_VERSION_APPLICABLE]
Config and product match : Yes
```

This part is about the firmware on the board. `Firmware name` depends on the product.

`Loaded config version` is the version of the configuration file that was read from the microSD card. You get one of these messages, depending on the versions of the configuration and of the firmware:

| Message | Description |
| --- | --- |
| CONFIG_VERSION_UNDEFINED | The version of the configuration is undefined |
| CONFIG_VERSION_NOTLOADED | No configuration was read from the microSD card |
| CONFIG_VERSION_OLD | The version of the configuration is old |
| CONFIG_VERSION_APPLICABLE | The versions of the configuration and of the firmware match |
| CONFIG_VERSION_NEW | The version of the configuration is newer than the firmware (the firmware is old) |

`Config and product match` is `No` when the product in the configuration file (`information.targetProduct`) is not the product of the board.

### DIP switch {#status-dip-switch}

```
-------------- DIP Switch --------------
BIN : 0000 0001
DEC : 1
```

The ID that the board reads from the DIP switch.

- `BIN`: the switches as 0 and 1. The lowest digit is on the right in this output, but on the left on the board (DIPSW1 of the STEP400).
- `DEC`: the ID as a decimal number.

### Ethernet {#status-ethernet}

```
-------------- Ethernet --------------
Ethernet hardware status: 3 -EthernetW5500
Ethernet link status: 1 -LinkON
isDestIpSet : Yes
Destination Ip : 10.0.0.10
Current My Ip : 10.0.0.101
Current MAC address : 60:95:CE:10:06:01
Destination MAC address : AA:BB:CC:DD:EE:FF
Current outPort : 50101
```

- `Ethernet hardware status`: the state of the Ethernet controller W5500. It is `EthernetW5500` when it works. `EthernetNoHardware` means that the board cannot talk to the W5500.
- `Ethernet link status`: `LinkON` (linked), `LinkOff` (not linked) or `Unknown` (the status cannot be read).
- `isDestIpSet`: `Yes` when the destination is set, that is, when [`/setDestIp`](../reference/system-settings.md#setdestip) was received (or the board may send before it) and the board can send OSC messages.
- `Destination Ip`, `Current My Ip`, `Current MAC address`, `Current outPort`: the destination, and the IP address, the MAC address and the sending port that the board uses now, with the ID added.
- `Destination MAC address`: the MAC address that the last send went to. It is `FF:FF:FF:FF:FF:FF` when the last send was a broadcast.

### microSD {#status-microsd}

```
-------------- microSD --------------
SD library initialize succeeded : Yes
SD config file open succeeded : Yes
SD config JSON parse succeeded : Yes
Config values clamped or ignored: 2
  currentMode.TVAL_RUN[0]: out of range, clamped
  driverSettings.homingSpeed[1]: wrong type, ignored
```

(The last three lines are an example put together from the source of the firmware.)

- `SD library initialize succeeded`: `No` when no card is inserted (or the card is exFAT).
- `SD config file open succeeded`: whether the configuration file on the card was opened.
- `SD config JSON parse succeeded`: whether the content of the file (JSON) was parsed. A file that was not accepted is not applied; see [Configuration with a microSD card](../connections/microsd-card.md#order).
- `Config values clamped or ignored` (from v2.3.0, only when there are any): the number of the values of the file that were clamped to the range or ignored because of the wrong type, and one line for each of them, at most 24 lines. A line is `<section>.<key>: ...`, with `[n]` for the element of an array (`[0]` is motor 1). `out of range, clamped` and `wrong type, ignored` are the two kinds; a section that is not an object is shown as `<section>: not an object, ignored`. See [Values out of range and of the wrong type](../connections/microsd-card.md#values-out-of-range).

### Motor driver {#status-motor-driver}

```
-------------- Motor Driver --------------
Motor driver SPI connection established : Yes
Driver ID#1
	ABS_POS: 0x00 (0step)
	EL_POS: 0x00 (Fullstep:0, Microstep:0)
	...
	OCD_TH: 0x0F (5000.0mA)
	STALL_TH: 0x1F (10000.0mA)
	...
	STATUS: 0xE603
	  High impedance state : Yes
	  BUSY : No
	  Motor direction : Reverse
	  Motor status : Stopped
	  UVLO (Undervoltage lock out) : No
	  UVLO_ADC (ADCIN undervoltage) : No
	  Thermal status : Normal
	  OCD (Overcurrent detection) : No
	  Stalled : No
	  SW_F: 0 -HOME sensor input open.
```

- `Motor driver SPI connection established`: `No` means that the board cannot talk to the driver ICs. The motor power may be off.
- The details of every driver are listed only when the connection works: the registers (position, speed, KVAL, thresholds, the alarm enable, the CONFIG register and its fields) and the STATUS register. The currents of `OCD_TH` and `STALL_TH` are calculated for the driver of the board. The driver ICs are listed for motors 1 to 4 (STEP400) or 1 to 8 (STEP800). On the STEP400 the line `UVLO_ADC` is shown too; a pressed LIMIT switch pulls ADCIN to GND and makes it `Yes`.
- The STATUS flags are read without clearing the latched flags.

### Modes {#status-modes}

```
-------------- Modes --------------
Servo Mode :  No, No, No, No
Current Mode :  No, No, No, No
Electromagnetic Brake Enable :  No, No, No, No
Brake status :
#1 : 0 ENGAGED
#2 : 0 ENGAGED
#3 : 0 ENGAGED
#4 : 0 ENGAGED
Homing status : 0, 0, 0, 0
```

- `Brake status` shows the state of the brake of each motor with its number: 0 ENGAGED, 1 RELEASING, 2 RELEASED, 3 STOPPING, 4 ENGAGING, 5 FREE. See [States of the brake](../guides/electromagnetic-brake.md#states). `Current Mode` is for the boards that have the current mode (the STEP400), and the brake lines for the boards that have the brake output.
- `Homing status`: the numbers of [`/homingStatus`](../reference/automatically-sent-messages.md#homingstatus).

## Configuration (`c`) {#config}

`c` shows the current running settings. This is not the content of the configuration file: it is what the board uses now, with the DIP switch and the changes that were made with OSC messages after the start. For example, the beginning when the board starts without a card is:

```
============== Configurations ==============
-------------- Config file --------------
SD config file open succeeded : No
SD config file parse succeeded : No
configTargetProduct : ---
Config and product match : No
configName : Default
config version : -1.0 [CONFIG_VERSION_NOTLOADED]
-------------- Network --------------
My Ip from Config : 10.0.0.100
isMyIpAddId : Yes
Dest Ip : 10.0.0.10
...
```

The items that are listed are the items of the configuration file; see [Configuration items](../connections/configuration-items.md). The addresses and the port that are shown with "from Config" are the values of the saved settings, before the ID is added.

## Test motion (`t`) {#test-motion}

`t` makes all the motors rotate 25600 steps forward: one rotation for a 200-step motor at 1/128 microsteps. A motor that cannot start now (for example a motor with the brake enabled and the transition not done, or a motor in the servo mode) is skipped.

## The port also takes OSC frames {#osc-frames}

From firmware v2.4.0, the same port also takes OSC messages as SLIP frames, in addition to the one-letter commands. A frame starts with the byte `0xC0` followed by `/`, so you do not meet it when you type commands in a serial monitor. The commands for clients that you write are in [OSC over USB serial](../guides/osc-over-usb-serial.md).

**Do not send such bytes to firmware v2.3.0 or earlier.** It reads every byte as a one-letter command: `R` restarts the board and `t` moves the motors. To find out whether the board accepts frames, read `oscSerial` of `board` in the reply of `G` or `T` (below): it is there and is 1 or more only if the board accepts them.

## Commands for the settings {#commands}

These commands are used by the [browser configuration tool](../connections/browser-config-tool.md). You can also send them from any serial terminal.

| Command | Description |
| --- | --- |
| `G` | Prints the saved settings as one line of JSON |
| `T` | Prints the status of the board and the motors as one line of JSON |
| `{...}` | Saves a configuration JSON object to the card. It takes effect after a restart |
| `F<path>` | Sets the file that the next saves go to, until the next restart |
| `R` | Restarts the board |
| `p` | Prints the timing statistics and resets them |

- **`G`**: `board` (the product, the number of motors, the firmware version, the configuration file name and, from v2.4.0, `oscSerial`) and the sections of the saved settings: the board's copy of the settings, which `/saveConfig` writes ([Running values and saved values](../connections/how-settings-work.md#saved-values)). It has the values read at the start, the changes made by OSC commands and the values saved with `{`, but not the values that the firmware changes by itself. Before v2.3.0, `G` printed the running settings.
- **`T`**: `board` has the product, the MCU (`mcu`), the reset cause (`resetCause`, and `resetCauseRaw` of the MCU), the firmware version, `oscSerial` (from v2.4.0: an integer, the level of [OSC over USB serial](../guides/osc-over-usb-serial.md#check); 1 for v2.4.0; the key is not there before v2.4.0), the IP address, the ID, the link, the destination MAC address (`destMac`, 6 numbers; 255 x 6 after a broadcast), `arpPending` (the MAC address of the destination is being resolved), and the state of the card and the configuration. Each element of `motors` has the position, speed, state, switch states and so on. `ocd` and `stall` are the flags of the last status read of the driver (a few ms old), also when their reports are disabled. Before v2.3.0 they were always false. The meaning of `resetCause` is in [`/booted`](../reference/automatically-sent-messages.md#booted).
- **`{...}`**: see [Saving a configuration with `{`](#save-json) below.
- **`F<path>`**: from v2.3.0, the board accepts only the names that it reads at the start: `/config.txt`, or a `*.json` file in the root folder whose name does not start with `.`, at most 63 bytes, without `"` or `\`. It replies `{"result":"ok","configFilename":"/my.json"}`, or for another name `{"result":"error","message":"Filename must be /config.txt or /*.json (not starting with '.'), at most 63 bytes"}`, and then the file to save to does not change. See [The name set by `F<path>`](../connections/microsd-card.md#f-path).
- **`R`**: replies `{"result":"ok","message":"Rebooting..."}` first. The board waits at least 50 ms, stops the turning motors that have the brake enabled and not engaged, engages their brakes and waits for the transition duration (at most 1 s), and then restarts. See [Restart, watchdog and CPU fault](../guides/electromagnetic-brake.md#restart).
- **`p`**: the times of the loop and of the processing (maximum, average and count, in microseconds), and the counters of the sends and of the resolution of the MAC address of the destination (`udpSendFailed`, `udpSendDropped`, `arpResolve`, `arpProbe` and others). From v2.4.0, `serialReceive` (the time to handle a frame from USB serial, with its replies) and `serialSend` (the time to send a frame to USB serial) are listed with the times, and `serialDropped` is the number of frames that were dropped because the host did not read. See [Resolving the MAC address](../guides/communication-and-messages.md#arp).

### Saving a configuration with `{` {#save-json}

`{` followed by a JSON object (the same form as the configuration file) saves the configuration to the card. The board puts the values into its copy of the settings and writes it to the card. **Nothing changes on the running board: the values take effect after a restart** (`R`). Before v2.3.0, many of the values took effect at once; see [When a change takes effect](../connections/how-settings-work.md#when).

- The sections and the items that are not in the object keep their saved values. Of `information`, only `configName` is read.
- The values are checked as in the configuration file: a value out of range is clamped to the range, and a value of the wrong type is ignored ([Values out of range and of the wrong type](../connections/microsd-card.md#values-out-of-range)). The old key `goUnitlTimeout` is read too (from v2.3.0).
- A `{` or `}` inside a string (for example in `configName`) does not end the object (from v2.3.0; before, the object was cut off there).
- **Stop the motors before you send it**: the board does not process anything while it saves (see [While the board saves](../connections/how-settings-work.md#saving)).

The reply is one line of JSON. When the save succeeded:

```
{"result":"ok","message":"Saved to SD. Reboot (send 'R') to apply."}
```

When some values were clamped or ignored, the reply has `warnings`, with the same texts as the status `s` (at most 24, then `"and <n> more"`); a configuration name that is not a string is shown as `information.configName: not a string, ignored`. For example (put together from the source of the firmware):

```
{"result":"ok","message":"Saved to SD. Reboot (send 'R') to apply.","warnings":["currentMode.TVAL_RUN[0]: out of range, clamped"]}
```

When it fails, the reply is `{"result":"error","message":"..."}`, and **nothing is changed**, neither the card nor the saved settings:

| `message` | Meaning |
| --- | --- |
| `JSON parse failed` | The object cannot be parsed. From v2.3.0 nothing is saved; before, only the `network` section was checked |
| `No SD card`, `SD open failed` | The card cannot be written; see [Errors](../connections/microsd-card.md#errors) |
| `Timeout` | The object did not end within 10 s |
| `Buffer overflow` | The object is longer than 4095 bytes |
| `Out of memory` | The board could not get the memory to receive the object |
