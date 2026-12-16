---
title: Position management
---

# Position management

For how the position is managed, see [Homing and position management](../guides/homing-and-position.md).

## Position {#position}

<!-- osc: /setPosition -->
<!-- generated:begin osc /setPosition -->
### `/setPosition` (int)motorID (int)newPosition {#setposition .osc-command data-toc-label="/setPosition"}

#### Argument

| Argument | Type | Range | Description |
| --- | --- | --- | --- |
| motorID | int | 1-4 (STEP400), 1-8 (STEP800), 255 (all motors) | Motor ID |
| newPosition | int | -2097152-2097151 | specified coordinates |

#### Executable timing

When the motor is stopped

#### Description

Rewrites ABS_POS register to the specified coordinates. The current motor position is set to the specified coordinates.

Do not use it while the motor is running or in the servo mode. There is no guard: if the driver refuses the write, `CommandIgnored` is sent.

A value outside the range is not rejected: the driver truncates it to 22 bits.

#### Errors

- `CommandIgnored`: The command is currently not executable: the state of the motor or the driver refuses it. Also refer Timing section.

#### See also

[`/getPosition`](position-management.md#getposition), [`/resetPos`](position-management.md#resetpos)
<!-- generated:end osc /setPosition -->

<!-- osc: /getPosition -->
<!-- generated:begin osc /getPosition -->
### `/getPosition` (int)motorID {#getposition .osc-command data-toc-label="/getPosition"}

#### Argument

| Argument | Type | Range | Description |
| --- | --- | --- | --- |
| motorID | int | 1-4 (STEP400), 1-8 (STEP800), 255 (all motors) | Motor ID |

#### Executable timing

Always

#### Description

Returns the contents of the ABS_POS register (current position).  
[`/setPositionReportInterval`](motor-driver-settings.md#setpositionreportinterval) can make the controller to send this message with a specified interval.

#### Response

[`/position`](automatically-sent-messages.md#position)

``` { .text .osc-signature }
/position (int)motorID (int)ABS_POS
```

| Argument | Type | Range | Description |
| --- | --- | --- | --- |
| motorID | int | 1-4 (STEP400), 1-8 (STEP800) | Motor ID |
| ABS_POS | int | -2097152-2097151 | current position |
<!-- generated:end osc /getPosition -->

<!-- osc: /getPositionList -->
<!-- generated:begin osc /getPositionList -->
### `/getPositionList` {#getpositionlist .osc-command data-toc-label="/getPositionList"}

#### Argument

None

#### Executable timing

Always

#### Description

Returns the current position of all motors at once. `/getPosition 255` returns individual messages for each motor but this command returns single message with a position list.  
[`/setPositionListReportInterval`](motor-driver-settings.md#setpositionlistreportinterval) can make the controller to send this list with a specified interval.

#### Response

[`/positionList`](automatically-sent-messages.md#positionlist)

``` { .text .osc-signature }
/positionList (int)position1 ... (int)positionN
```

| Argument | Type | Range | Description |
| --- | --- | --- | --- |
| position1 ... positionN | int | -2097152-2097151 | current position of the motor #n |

#### See also

[`/getPosition`](position-management.md#getposition)
<!-- generated:end osc /getPositionList -->

<!-- osc: /resetPos -->
<!-- generated:begin osc /resetPos -->
### `/resetPos` (int)motorID {#resetpos .osc-command data-toc-label="/resetPos"}

#### Argument

| Argument | Type | Range | Description |
| --- | --- | --- | --- |
| motorID | int | 1-4 (STEP400), 1-8 (STEP800), 255 (all motors) | Motor ID |

#### Executable timing

Always

#### Description

Reset ABS_POS register to 0.

Do not use it while the motor is running or in the servo mode. There is no guard: if the driver refuses the write, `CommandIgnored` is sent.

#### Errors

- `CommandIgnored`: The command is currently not executable: the state of the motor or the driver refuses it. Also refer Timing section.

#### See also

[`/setPosition`](position-management.md#setposition)
<!-- generated:end osc /resetPos -->

<!-- osc: /setElPos -->
<!-- generated:begin osc /setElPos -->
### `/setElPos` (int)motorID (int)newFullstep (int)newMicrostep {#setelpos .osc-command data-toc-label="/setElPos"}

#### Argument

| Argument | Type | Range | Description |
| --- | --- | --- | --- |
| motorID | int | 1-4 (STEP400), 1-8 (STEP800), 255 (all motors) | Motor ID |
| newFullstep | int | 0-3 | Fullstep position |
| newMicrostep | int | 0-127 | Microstep position |

#### Executable timing

When the motor is stopped

#### Description

Set the electrical position of the motor. The microstep is expressed in step/128, and the value has to be matched with the current microstep mode.

Use it while the motor is HiZ. There is no guard on the motor state: the L6470 also refuses the write while the motor is stopped and energized (which the datasheet allows), and then `CommandIgnored` is sent.

A full step outside 0-3 or a microstep outside 0-127 replies `ArgumentOutOfRange` and nothing is applied.

#### Errors

- `ArgumentOutOfRange`: A value is outside the range of the command. Nothing is applied. With the motor ID 255, it is sent once for each motor (`/setPositionListReportInterval` sends it once, with the motor ID 255). Added in v2.3.0.
- `CommandIgnored`: The command is currently not executable: the state of the motor or the driver refuses it. Also refer Timing section.

#### See also

[`/getElPos`](position-management.md#getelpos)

#### Changes

- **v2.2.0**: A full step outside 0-3 or a microstep outside 0-127 replies `/error/command CommandIgnored` and nothing is applied. Before, they were clamped.
- **v2.3.0**: A full step outside 0-3 or a microstep outside 0-127 replies `/error/command ArgumentOutOfRange` instead of `CommandIgnored`.
<!-- generated:end osc /setElPos -->

<!-- osc: /getElPos -->
<!-- generated:begin osc /getElPos -->
### `/getElPos` (int)motorID {#getelpos .osc-command data-toc-label="/getElPos"}

#### Argument

| Argument | Type | Range | Description |
| --- | --- | --- | --- |
| motorID | int | 1-4 (STEP400), 1-8 (STEP800), 255 (all motors) | Motor ID |

#### Executable timing

Always

#### Description

Returns the current electrical position of the motor.

#### Response

``` { .text .osc-signature }
/elPos (int)motorID (int)fullstep (int)microstep
```

| Argument | Type | Range | Description |
| --- | --- | --- | --- |
| motorID | int | 1-4 (STEP400), 1-8 (STEP800) | Motor ID |
| fullstep | int | 0-3 | Fullstep position |
| microstep | int | 0-127 | Microstep position |
<!-- generated:end osc /getElPos -->

## HOME/MARK {#homemark}

<!-- osc: /setMark -->
<!-- generated:begin osc /setMark -->
### `/setMark` (int)motorID (int)MARK {#setmark .osc-command data-toc-label="/setMark"}

#### Argument

| Argument | Type | Range | Description |
| --- | --- | --- | --- |
| motorID | int | 1-4 (STEP400), 1-8 (STEP800), 255 (all motors) | Motor ID |
| MARK | int |  | Coordination to be set |

#### Executable timing

Always

#### Description

Set the MARK register to arbitrary position.

A value outside the range is not rejected: the driver truncates it to 22 bits.

#### See also

[`/getMark`](position-management.md#getmark), [`/goMark`](position-management.md#gomark)
<!-- generated:end osc /setMark -->

<!-- osc: /getMark -->
<!-- generated:begin osc /getMark -->
### `/getMark` (int)motorID {#getmark .osc-command data-toc-label="/getMark"}

#### Argument

| Argument | Type | Range | Description |
| --- | --- | --- | --- |
| motorID | int | 1-4 (STEP400), 1-8 (STEP800), 255 (all motors) | Motor ID |

#### Executable timing

Always

#### Description

Get the MARK position.

#### Response

``` { .text .osc-signature }
/mark (int)motorID (int)MARK
```

| Argument | Type | Range | Description |
| --- | --- | --- | --- |
| motorID | int | 1-4 (STEP400), 1-8 (STEP800) | Motor ID |
| MARK | int |  | Position of the MARK |
<!-- generated:end osc /getMark -->

<!-- osc: /goHome -->
<!-- generated:begin osc /goHome -->
### `/goHome` (int)motorID {#gohome .osc-command data-toc-label="/goHome"}

#### Argument

| Argument | Type | Range | Description |
| --- | --- | --- | --- |
| motorID | int | 1-4 (STEP400), 1-8 (STEP800), 255 (all motors) | Motor ID |

#### Executable timing

In motion start condition

#### Description

Move the motor to the HOME position (zero position) according to the speed profile.

#### Errors

- `BrakeEngaged`: A motion command was sent while the electromagnetic brake was active. Also sent for `/enableServoMode 1` and `/homing` while the brake is engaged, releasing or engaging (not while stopping or after `/free`).
- `HomeSwActivating`: Movement from home switch position towards the origin point. Also sent by `/goUntil` and `/goUntilRaw` when the home switch is already activated. **v2.2.0**: Sent by `/goUntil` and `/goUntilRaw` when the home switch is already activated. It was sent as `HomeSwActivated` before.
- `LimitSwActivating`: Movement from limit switch position towards the opposite direction from origin.
- `InServoMode`: Received a command which can not be executed while servo mode. **v2.2.0**: Also sent for `/goUntil`, `/goUntilRaw` and `/releaseSw`.

#### Changes

- **v2.2.0**: Judges its direction correctly when the home switch or the limit switch prohibits a motion ([`/setProhibitMotionOnHomeSw`](alarm-settings.md#setprohibitmotiononhomesw), [`/setProhibitMotionOnLimitSw`](alarm-settings.md#setprohibitmotiononlimitsw)): it is the sign of the 22-bit difference to the target, the way the driver goes (the shortest way). The direction was reversed for a target less than 2048 steps away (so a short move away from the switch was refused with `HomeSwActivating` / `LimitSwActivating` and a short move towards it was started), and wrong again beyond 2^21 steps.
- **v2.2.0**: On a busy motor, the STATUS register is read with GetParam, which does not clear the latched flags. Before, it was read with GetStatus, so the status poll could miss a flag and the report (`/overCurrent`, `/stall`, `/swEvent`, `/uvlo`, ...) was lost.
- **v2.3.0**: During [`/homing`](homing.md#homing), cancels the homing, as [`/goTo`](motor-control.md#goto) does. The homing state was kept before: `GoUntilTimeout` with a hard stop came later, or the release from the switch overrode the new motion.
<!-- generated:end osc /goHome -->

<!-- osc: /goMark -->
<!-- generated:begin osc /goMark -->
### `/goMark` (int)motorID {#gomark .osc-command data-toc-label="/goMark"}

#### Argument

| Argument | Type | Range | Description |
| --- | --- | --- | --- |
| motorID | int | 1-4 (STEP400), 1-8 (STEP800), 255 (all motors) | Motor ID |

#### Executable timing

In motion start condition

#### Description

Move the motor to the MARK position according to the speed profile.

#### Errors

- `BrakeEngaged`: A motion command was sent while the electromagnetic brake was active. Also sent for `/enableServoMode 1` and `/homing` while the brake is engaged, releasing or engaging (not while stopping or after `/free`).
- `HomeSwActivating`: Movement from home switch position towards the origin point. Also sent by `/goUntil` and `/goUntilRaw` when the home switch is already activated. **v2.2.0**: Sent by `/goUntil` and `/goUntilRaw` when the home switch is already activated. It was sent as `HomeSwActivated` before.
- `LimitSwActivating`: Movement from limit switch position towards the opposite direction from origin.
- `InServoMode`: Received a command which can not be executed while servo mode. **v2.2.0**: Also sent for `/goUntil`, `/goUntilRaw` and `/releaseSw`.

#### See also

[`/setMark`](position-management.md#setmark)

#### Changes

- **v2.2.0**: Judges its direction correctly when the home switch or the limit switch prohibits a motion ([`/setProhibitMotionOnHomeSw`](alarm-settings.md#setprohibitmotiononhomesw), [`/setProhibitMotionOnLimitSw`](alarm-settings.md#setprohibitmotiononlimitsw)): it is the sign of the 22-bit difference to the target, the way the driver goes (the shortest way). The direction was reversed for a target less than 2048 steps away (so a short move away from the switch was refused with `HomeSwActivating` / `LimitSwActivating` and a short move towards it was started), and wrong again beyond 2^21 steps.
- **v2.2.0**: On a busy motor, the STATUS register is read with GetParam, which does not clear the latched flags. Before, it was read with GetStatus, so the status poll could miss a flag and the report (`/overCurrent`, `/stall`, `/swEvent`, `/uvlo`, ...) was lost.
- **v2.3.0**: During [`/homing`](homing.md#homing), cancels the homing, as [`/goTo`](motor-control.md#goto) does. The homing state was kept before: `GoUntilTimeout` with a hard stop came later, or the release from the switch overrode the new motion.
<!-- generated:end osc /goMark -->
