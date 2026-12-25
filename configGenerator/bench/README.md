# Motor bench

Measures the phase current of a stepper motor driven by a STEP800, to find voltage mode
(KVAL and BEMF compensation) parameters that keep the current amplitude constant over speed.

Work in progress: only the encoder part exists so far (firmware and host side).

| Path | Contents |
|---|---|
| `encoder_fw/` | PlatformIO project: Mechaduino v0.2 as a plain magnetic encoder |
| `bench/encoder.py` | Commands, recording, multi-turn angle, speed |
| `tests/` | Tests without hardware |
| `results/` | Raw recordings (not committed) |

## Setup

Python 3.12 or later. Keep the venv outside Dropbox and link it (Dropbox breaks a venv inside it):

```bash
cd configGenerator/bench
python3 -m venv ~/.venvs/motor-bench
ln -s ~/.venvs/motor-bench .venv
.venv/bin/python -m pip install -r requirements.txt
.venv/bin/python -m pytest
```

## Encoder (Mechaduino v0.2)

### Wiring

| Mechaduino | Connect to | Notes |
|---|---|---|
| Micro USB | Mac | the only power supply of the board |
| J3 pin 1, silkscreen `SS D10` | AD2 DIO 0 | sync pulse, 3.3 V output |
| `GND` | common ground | AD2, STEP800, current sensor |
| `V+`, `MOTOR_POWER` | **nothing** | |
| JP6 (motor connector, 1-4) | **nothing** | see below |

**Disconnect the motor from JP6.** The drive motor is wired to the STEP800 only. If its coils
stayed on JP6 as well, the STEP800 would drive the outputs of the A4954, and current would flow
through their body diodes into V+.

Pins used by the firmware (schematic `Mechaduino02.sch` of
[Mechaduino-Hardware](https://github.com/jcchurch13/Mechaduino-Hardware) `b23312f`, and
`Parameters.h` of [Mechaduino-Firmware](https://github.com/jcchurch13/Mechaduino-Firmware) `ca2835c`):

| Signal | Arduino | SAMD21 |
|---|---|---|
| AS5047D CSn / SCK / MISO / MOSI | A2 / 24 / 22 / 23 | PB09 / PB11 / PA12 / PB10 |
| A4954 IN1 / IN2 / IN3 / IN4 (always low) | D8 / D7 / D5 / D6 | PA06 / PA21 / PA15 / PA20 |
| A4954 VREF12 / VREF34 (always low) | D9 / D4 | PA07 / PA08 |
| Sync pulse | D10 | PA18 |
| LED (on while streaming) | D13 | PA17 |

With all inputs low the A4954 outputs are high impedance (datasheet, PWM Control Truth Table).

### Writing the firmware

This replaces the firmware on the Mechaduino and erases its calibration table. To go back, write
the official firmware and run its calibration again.

**Always give the port.** The STEP800 has the same USB VID/PID, so an automatically chosen port
could be the STEP800; an upload without a port is refused. Unplug the STEP800 from USB, or compare
`ls /dev/cu.usbmodem*` before and after plugging in the Mechaduino.

```bash
cd encoder_fw
~/.platformio/penv/bin/pio run -t upload --upload-port /dev/cu.usbmodemXXXX
```

If the port does not appear, double-click the reset button (SW2) to stay in the bootloader, and
upload to the port that appears.

### Use

The port is found by the USB product name `Motor Bench Encoder`; nothing is sent to other boards.

```bash
.venv/bin/python -m bench.encoder info
.venv/bin/python -m bench.encoder diag
.venv/bin/python -m bench.encoder record --seconds 2 --out results/encoder.npz
```

`diag` checks the magnet: `MAGH` (field too strong) and `MAGL` (too weak) must be 0, and AGC should
be well inside 0-255. The bit positions follow the AS5047D datasheet v1-07, figure 21 (MAGL = 11,
MAGH = 10). The official Mechaduino firmware prints these two the other way round.

### Commands

One per line; each is answered with one line of JSON, except `g`.

| Command | Meaning |
|---|---|
| `i` | name, version, settings |
| `d` | DIAAGC, MAG, ANGLECOM, ANGLEUNC, SETTINGS1, ERRFL |
| `r<Hz>` | sample rate, 100-10000 (default 10000). Exact rate: `tick_hz / period_ticks` |
| `n<samples>` | samples between two sync pulses (default 1000) |
| `g` | start: binary records follow |
| `x` | stop: the buffered records and an end record follow. The only command accepted while streaming |

### Record format

16 bytes, little-endian, no text in between:

| Offset | Type | Field |
|---|---|---|
| 0 | u16 | magic `0xA55A` |
| 2 | u16 | flags: 0 sync pulse, 1 parity error, 2 AS5047D error flag, 3 records dropped before this one, 15 end record |
| 4 | u32 | sample number from 0 (end record: samples taken) |
| 8 | u32 | `micros()` of the sample (end record: samples dropped) |
| 12 | u16 | ANGLECOM, 14 bit |
| 14 | u16 | sum of the seven words before it, modulo 65536 |

### Timing

The AS5047D samples a register at the rising edge of CSn of the command frame (datasheet, "SPI Read
Data Frame"). The firmware raises the sync pin right after that edge and then takes the timestamp.
The first sample after `g` has a pulse, then every `n`-th one: start the AD2 recording first, and
pulse k belongs to sample k x n. The pulse lasts for the data frame (a few microseconds).
