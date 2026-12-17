---
title: Example parameter values for example steppers
---

# Example parameter values for example steppers

We publish the parameters that we worked out from the datasheets and our measurements for the motors that we have in our lab, as configuration files. You can copy a file to the microSD card, or open it in the [browser configuration tool](browser-config-tool.md) and adjust it.

The files are here: <https://github.com/ponoor/step-series-support/tree/main/configGenerator>

## The parameters that are set {#parameters}

### Configuration name and file name {#names}

The configuration name in a file is `<model>_<voltage>`, for example `17HS08-1004S_24V`. The file is named `<board>_<model>_<voltage>.json`, for example `STEP400_17HS08-1004S_24V.json`, so that the files can be told apart in the repository.

### Voltage mode {#voltage-mode}

- The KVAL values (KVAL_HOLD is half of KVAL_RUN).
- The BEMF compensation parameters. For how to work them out, see [Voltage mode setting](../guides/voltage-and-current-mode.md#voltage-mode-setting).

The values depend on the supply voltage of the motor. A set of values that suits one voltage can be too strong at another one; see [KVAL and TVAL](../guides/voltage-and-current-mode.md#kval-tval).

### BEMF values at the upper limit {#bemf-limits}

For some combinations of a motor and a voltage, the BEMF value that we calculated was above the range of the driver (`INT_SPEED` 0-16383; `ST_SLP`, `FN_SLP_ACC` and `FN_SLP_DEC` 0-255; see [Configuration items](configuration-items.md)). In these files the value is set to the upper limit of the range. It is not a value worked out for the motor, so check the behavior with your motor. The files are:

- `INT_SPEED` 16383: the files of `PKP213D05` and `TS3692N65` (STEP400: 24 V, 48 V and 72 V; STEP800: 12 V, 24 V and 32 V).
- `FN_SLP_ACC` and `FN_SLP_DEC` 255: `STEP400_ST-57BYG076-0604_24V`, `STEP800_ST-57BYG076-0604_12V` and `STEP800_ST-57BYG076-0604_24V`.
- `ST_SLP` 255 (and `FN_SLP_ACC` and `FN_SLP_DEC` 255): `STEP800_ST-57BYG076-0604_12V`.

The earlier versions of these files had the calculated values, which were above the range. Firmware v2.3.0 clamps such a value to the upper limit, which is the value that is in the files now. Firmware v2.2.0 and earlier do not check the range of these items, and read a value above the range as another value (for example, 311 of `FN_SLP_ACC` was read as 55). If you copied one of these files before, copy it again, especially when your board has firmware v2.2.0 or earlier.

### Current mode {#current-mode}

- The TVAL values (TVAL_HOLD is half of TVAL_RUN). Only the files for the STEP400 have them.

### Speed profile {#speed-profile}

The maximum speed and the acceleration and deceleration of a motor depend greatly on the weight of the load, its shape and how it is mounted. So these values are left at the initial values. Set them with [`/setSpeedProfile`](../reference/speed-profile.md#setspeedprofile) and other commands while you move your load.

## Using the files {#using}

Copy the file as it is to the root folder of the microSD card. The board reads the first `.json` file in the root folder in alphabetical order. You do not need to rename the file, but `config.txt` or another `.json` file may be read first, so put only the file that you use on the card. (Firmware before v2.1.0 reads only a file named `config.txt`.) See [The file that the board reads](microsd-card.md#files) for the rules.
