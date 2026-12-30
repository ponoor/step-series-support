---
title: Compiling the firmware
---

# Compiling the firmware

To update or customize the firmware, you build it in your own environment and upload it to the board. The MCU is an [Arduino Zero](https://docs.arduino.cc/hardware/zero) compatible one, so the firmware is built as an Arduino-compatible project. The recommended way is PlatformIO. The Arduino IDE is also supported.

The source code is in the [GitHub repository](https://github.com/ponoor/step-series-universal-firmware), and the versions are on the [Releases](https://github.com/ponoor/step-series-universal-firmware/releases) page. The releases have no ready-made binary files (`.bin`): you build the firmware and upload it through the USB bootloader. The instructions here follow the README of the repository.

## Compiling with PlatformIO (recommended) {#platformio}

The firmware is developed with [PlatformIO](https://platformio.org/) (the Arduino framework). Clone the repository, or download it as a ZIP and extract it, and open the folder in PlatformIO. The dependencies are installed automatically from `platformio.ini` when you compile for the first time.

![file](../../assets/images/image-1648187813165.png)

### Selecting the board {#select-board}

With PlatformIO, you select the board by the **environment** of `platformio.ini`: `step400`, `step800`, `step100` or `step200`. (Until v2.1.0, the board was selected by uncommenting a line in `src/boardsDef.h`. This is not used with PlatformIO.)

- Set `default_envs` in `platformio.ini` to your board, and build and upload with the buttons of PlatformIO in VS Code, or with `pio run` and `pio run -t upload`.

  ```ini
  [platformio]
  default_envs = step800
  ```

- Or choose the environment each time: run `pio run -e step800 -t upload`, or choose the environment in the status bar of VS Code (see [Selecting the environment in VS Code](#vscode-env)).
- Leave every board line in `boardsDef.h` commented out. Do not select the board in both places: since v2.3.0, if two or more boards are selected (in `boardsDef.h` and by the environment, or by `-D` flags), the build stops with the error `#error "More than one board is selected (boardsDef.h / -D flags): select one"`.
- The environment `zeroUSB` of the earlier versions is kept, and builds the STEP400.
- With more than one board connected, add the port to the environment, for example `upload_port = /dev/cu.usbmodem1101` under `[env:step800]`.

The libraries for the drivers are taken from the tag ZIPs on GitHub, as set in `platformio.ini`. Do not install them from the registry of PlatformIO.

### Selecting the environment in VS Code {#vscode-env}

In VS Code, you select the environment to build in the status bar at the bottom of the window.

1. Click `Default (step-series-unified-firmware)` in the status bar (highlighted in the figure below).

    ![The status bar of VS Code, with the PlatformIO environment `Default (step-series-unified-firmware)` highlighted](../../assets/images/vscode-platformio-status-bar.png)

2. A list of environments opens. Click the environment for your board.

    ![The list of environments in VS Code: `Default`, `env:step400`, `env:step800` and others](../../assets/images/vscode-platformio-env-list.png)

    | Board | Environment to select |
    | --- | --- |
    | STEP400 | `env:step400` |
    | STEP800 | `env:step800` |
    | STEP100, STEP200 | `env:step100`, `env:step200` (for the Arduino M0 boards, `env:step100_m0`, `env:step200_m0`) |

3. The status bar then shows the environment you selected. Build with the ✓ icon (PlatformIO: Build), and upload with the → icon (PlatformIO: Upload).

- `Default` builds the environments in `default_envs` of `platformio.ini` together. In v2.4.0, these are `step400` and `step800`. When you upload to a board, select the one environment for that board.
- The list also has other environments. `env:zeroUSB` is the environment of the earlier versions and builds the STEP400. `env:native` is for tests and cannot be uploaded to a board. The environments with `_devlib` in the name are for the developers, and those with `_proto_` are for the prototype boards. Do not select them.
- `step-series-unified-firmware` in the figures is the name of the opened folder. It is the folder name on the PC where the figures were taken, and differs from the name of the GitHub repository (`step-series-universal-firmware`). When you clone the repository, the folder is named after the repository.

## Compiling with the Arduino IDE {#arduino-ide}

The Arduino IDE needs more manual work than PlatformIO.

1. Install the **Arduino SAMD Boards** core with the Boards Manager of the IDE. See the "Quick Start" of <https://docs.arduino.cc/hardware/zero>.
2. Install the libraries (see below) with the Library Manager. How to install libraries: <https://www.arduino.cc/en/guide/libraries>.
3. Download `step-series-universal-firmware.zip` from the "Assets" of the latest [release](https://github.com/ponoor/step-series-universal-firmware/releases) and extract it. The folder has the sketch; open its `.ino` file in the Arduino IDE.

   ![file](../../assets/images/image-1643348613641.png)

4. Select the board in `boardsDef.h`: remove the comment `//` of one board at the beginning of the file. For the STEP400 it looks like this. If you do not select any board, the STEP400 (`STEP400_R1`) is used. If you remove the comment of two or more, the build stops with the error `More than one board is selected` (v2.3.0 or later).

   ```c
   // Products
   #define STEP400_R1
   // #define STEP800_R1

   // X-Nucleos
   // #define STEP100_R1 // X-NUCLEO-IHM03A1, PowerSTEP01 x1
   // #define STEP200_R1 // X-NUCLEO-IHM02A1, L6470 x2
   ```

5. From "Tools" -> "Board", select "Arduino Zero (Native USB Port)", and compile the sketch. If there is no error, connect the board and the computer with USB, select the serial port from "Tools" -> "Port", and upload.

### Libraries {#libraries}

Install these libraries with the Library Manager.

| Library | Version | Used for |
| --- | --- | --- |
| [Ponoor PowerSTEP01 Library](https://github.com/ponoor/Ponoor_PowerSTEP01_Library) | 1.2.0 or later | STEP400, STEP100 |
| [Ponoor L6470 Library](https://github.com/ponoor/Ponoor_L6470_Library) | 1.2.0 or later | STEP800, STEP200 |
| [Ethernet](https://github.com/arduino-libraries/Ethernet) | 2.0.2 or later | |
| [SdFat](https://github.com/greiman/SdFat) (Bill Greiman) | 2.2.3 or later | |
| [ArduinoJson](https://arduinojson.org/) | 7.4.1 or later (7.x) | |

The OSC parser and the watchdog are part of the firmware, so the CNMAT OSC library and the Adafruit SleepyDog library are not needed any more.

The version of the driver library must match the version of the firmware:

| Firmware | Ponoor L6470 / PowerSTEP01 Library |
| --- | --- |
| 2.4.0 | 1.2.0 |
| 2.3.0 | 1.2.0 |
| 2.2.0 | 1.2.0 |
| 2.1.0 and earlier | 1.1.x |

### Other boards {#other-boards}

A board that is not in the repository (for example, a handmade board of an Arduino Zero and an Ethernet shield) can be built without changing the firmware, with `-D BOARD_CUSTOM` and a header `board_custom.h` in the include path (or the header named by `-D BOARD_CUSTOM_HEADER`) that defines the same macros as the boards in `src/boardsDef.h`. This was added in v2.3.0 and does not change the firmware of the products. See the README of the [repository](https://github.com/ponoor/step-series-universal-firmware) and the example [`examples/custom_board`](https://github.com/ponoor/step-series-universal-firmware/tree/main/examples/custom_board).

The environments of the prototype boards (`step400_proto_r4`, `step400_proto_r3`, `step800_proto_r3` and `step800_proto_r1`) are in `platformio_prototypes.ini`, which is not read by default. To use them, remove the `;` before `platformio_prototypes.ini` under `extra_configs` in `platformio.ini`. These boards are neither maintained nor tested.

## STEP100 and STEP200 {#step100-200}

The firmware can be built for the STEP100 and the STEP200 (the environments `step100` and `step200`), but they have not been tested on real hardware since v2.1.0. For an Arduino M0 (the Zero bootloader, with D2 and D4 swapped), there are the environments `step100_m0` and `step200_m0`; they are only built, and not tested on real hardware. See [Upload the Arduino sketch](../step100-200/upload-the-sketch.md).

## Notes for uploading the firmware {#uploading}

- **Disconnect the electromagnetic brake before you upload.** While the firmware is written, the firmware does not run, and the state of the brake output is not under control; on the STEP800 the outputs can be on the releasing side. A load that the brake holds can fall. See [Electromagnetic brake wiring](../connections/electromagnetic-brake-wiring.md#power-on).
- USB alone does not power the driver ICs. You can upload the firmware and use some basic commands, but the board cannot move a motor and cannot talk to the drivers unless the motor power is on.
- The upload can fail sometimes. In that case, double-click the RESET switch to put the board in the bootloader mode, and try again. In this mode the firmware does not start, and the LED `L` fades slowly. The serial port is different from the one of the normal start, so select the port again.
