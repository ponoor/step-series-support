---
title: STEP Series
---

# STEP Series

The STEP Series are stepper motor drivers that you control over Ethernet with OSC (Open Sound Control) messages. The STEP400 drives 4 motors and the STEP800 drives 8 motors; the STEP100 and the STEP200 are do-it-yourself versions with 1 and 2 motors.

This documentation describes the firmware **v2.2.0**. If you use an older version, read the [Migration guide](maintenance/migration-guide.md) before you update.

If this is your first time, read the [Overview](getting-started/index.md), and then follow the [Quick start](getting-started/quickstart.md) to turn a motor.

## What are you here for? {#sections}

- **To make it turn for the first time:**
    - [Overview](getting-started/index.md): the products, what you can do, the software to send OSC
    - [Quick start](getting-started/quickstart.md): one motor, step by step
- **To wire it and set it up:**
    - [Connections and settings](connections/power-supply-and-motor.md): the power supply and the motor, the sensors and switches, the network and the DIP switch, the electromagnetic brake, and the configuration with a microSD card or the browser configuration tool
- **To understand how a function works:**
    - [Functional guides](guides/communication-and-messages.md): communication, voltage mode and current mode, the speed profile, homing, the servo mode, the electromagnetic brake, and the alarms
- **To look up a command:**
    - [OSC reference](reference/index.md): the arguments, the ranges, the initial values and the replies of each command
    - [Command list](reference/command-list.md): all the commands in one list
- **To check the board itself:**
    - [STEP400](hardware/step400.md): the dimensions and the 3D model, the pin assignment and the main components
    - [STEP800](hardware/step800.md): the dimensions and the 3D model, the pin assignment and the main components
    - [EMB-STEP400](hardware/emb-step400.md): the specifications, the PCB drawing, the circuit diagram and the accessories
- **To update the firmware or to find a cause:**
    - [Maintenance](maintenance/firmware-update.md): the firmware update, building the firmware, the diagnosis via USB serial port, the troubleshooting, the changelog and the migration guide
- **To build a STEP100 or a STEP200:**
    - [STEP100 / STEP200](step100-200/index.md): the materials, the assembly and the firmware

## Resources {#resources}

- Products: [STEP400](https://ponoor.com/en/products/step400/), [STEP800](https://ponoor.com/en/products/step800/), [STEP100 / STEP200](https://ponoor.com/en/products/step100-200/), [EMB-STEP400](https://ponoor.com/en/products/brakeboard-for-step400/)
- [Firmware](https://github.com/ponoor/step-series-universal-firmware) (open source)
- [Browser configuration tool](https://ponoor.com/tools/step-config/)
- [Forum](https://github.com/ponoor/step-series-support/discussions) for questions and discussion
