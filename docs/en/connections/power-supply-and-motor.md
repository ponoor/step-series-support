---
title: Power supply and motor
---

# Power supply and motor

How to connect a power supply and a motor to the STEP400 and the STEP800, and how to choose them.

## Connecting a power supply {#power-supply}

### Power supply {#power}

The two boards have different power ratings, and the power goes directly to the driver ICs. The control circuits get 5 V and 3.3 V from it through on-board converters.

When a PC is connected to the USB Type-C connector, only the control circuits are powered. The USB Type-C connector is for communication: USB supplies at most 5 V, which cannot drive the motor drivers. It is safe to connect USB while the power is supplied to one of the two power inputs below.

### Power terminals {#power-terminals}

The board has two power inputs: a DC barrel jack (4) and a screw terminal (5).

![](../../assets/images/step400_connectors_numbering.jpg)

| Number | Description |
| --- | --- |
| 1 | Connector for the electromagnetic brake (STEP400) |
| 2 | Ethernet |
| 3 | USB type-C |
| 4 | DC barrel jack (power input) |
| 5 | Screw terminal (power input) |

The jack and the screw terminal are connected in parallel on the board. **Never connect a power supply to both of them. It damages the board.**

| Board | Supply voltage | DC barrel jack | Input current limit of the screw terminal |
| --- | --- | --- | --- |
| STEP400 | 12 V to 76 V | 24 V @ 5 A | 20 A |
| STEP800 | 9 V to 36 V | 24 V @ 5 A | 16 A |

The input current limit of the screw terminal is the limit of the current that the power input of the board can carry. It is not the current capacity that the power supply needs. To choose a power supply, see [Current capacity](#current-capacity).

#### DC barrel jack {#dc-jack}

A plug with these dimensions fits the jack:

- 5.5 mm outer diameter
- 2.1 mm inner diameter
- Center positive

Use the screw terminal for a voltage or a current beyond the rating of the jack.

#### Screw terminal {#screw-terminal}

- Seen from the edge of the board, negative is on the left and positive on the right.
- M3 screws
- You can fasten the bare wire directly, but a wire terminal such as the `NICHIFU TMEX1.25-3N` is more secure.

## Connecting a motor {#motor}

### Choosing a motor {#choosing-motor}

The boards drive bipolar stepper motors. The phase current of the motor depends on the board:

| Board | Phase current |
| --- | --- |
| STEP400 | 5 A or less |
| STEP800 | 2 A or less |

How the motor current is set (KVAL and TVAL) is explained in [Voltage mode and current mode](../guides/voltage-and-current-mode.md#kval-tval), and the overcurrent threshold in [Alarms and protection](../guides/alarms-and-protection.md#thresholds).

We measured some motors and made configuration files with the register values that we calculated. See [Example parameter values for example steppers](example-parameters.md).

### Motor terminals {#motor-terminals}

![](../../assets/images/image-1604122105179.jpg)

The motor terminal is a 3.81 mm (0.150") pitch Euro-style terminal block. Mating connectors include:

- TE Connectivity AMP Connectors 284507-4
- Ningbo Kangnex Elec WJ15EDGK-3.81-4P

A bipolar stepper motor has two coils. To connect it, find out which two of the four wires belong to the same coil. The datasheet of the motor gives the colors of the wires of each coil. With a multimeter you can also find the pairs: the resistance of a coil is very low.

Connect the wires of the two coils as follows. The wiring is the same for the STEP400 and the STEP800.

![](../../assets/images/coil-wiring.jpg)

It does not matter which coil is A and which is B, nor in which order the two wires of a coil are connected. If you swap them, the motor works as before, but the direction of the rotation is reversed. It is convenient to use the same wiring rule for all the motors.

## Power supply and motor ratings {#ratings}

### Inductance {#inductance}

The copper winding of a stepper motor is an inductor. When a voltage is applied to it, the current does not flow at once but rises gradually. The motor is driven by switching the current on and off at every step, so the faster it turns, the shorter the cycle, and the less current can flow. The torque of a stepper motor is almost proportional to the current, so the maximum torque drops at high speed.

### Power supply voltage {#voltage}

To overcome the inductance and drive the current into the motor, use a power supply with as high a voltage as possible. The datasheet of a motor may give a very low rated voltage, but the motor cannot get the required current at that voltage when it turns. You need a voltage several times higher.

The graph below from an application note of ST shows the relation between the supply voltage and the current. The values depend on the motor, but at a low supply voltage the driver cannot supply enough current as the speed rises.

![](../../assets/images/motor_current_example_graph-800x570.png)

The voltage that you need depends greatly on the rating of the motor, the speed and the torque that you need. As a rough guide:

- Up to NEMA17: 24 V
- NEMA23 or larger: 48 V, or 72 V for high speed

So the STEP800 may not be suitable for driving larger motors. Some small motors give a high torque, and some large ones cannot take much current, so **check the voltage and the current ratings of your motor**.

The STEP400 works from 12 V. That is the lower limit of its on-board DC-DC converter, so the voltage can drop in the wiring from the power supply at the inrush current when the motor starts, and the STEP400 can reset. We do not recommend 12 V except for a small motor with a low load.

![A STEP400 supplied with 48 V from two 24 V power supplies in series](../../assets/images/update-48V-configuration-800x533.jpg)

A STEP400 supplied with 48 V from two 24 V power supplies in series.

### Current capacity {#current-capacity}

The current capacity of the power supply is as important as its voltage. However, the current from the power supply is not the sum of the phase currents of the motors.

The driver lowers the voltage of the power supply by PWM to drive the current in the windings, like a buck converter. While the PWM is off, the phase current does not go through the power supply: it circulates in the winding and the driver. So the current from the power supply is smaller than the phase current. You can estimate it from the balance of power:

> Current from the power supply ≈ (heat in the windings + mechanical output of the motor + losses in the driver and others) ÷ supply voltage

- The heat in the windings is `phase current² × winding resistance`. With microstepping, the two coils together give this value. The winding resistance and the rated current are in the datasheet of the motor.
- The mechanical output is the torque times the rotational speed: `torque [N·m] × 2π × speed [rpm] ÷ 60`, in W.
- For the same phase current, the higher the supply voltage, the smaller the current from the power supply.

Example: a rough estimate for a motor with a rated current of 1.7 A and a winding resistance of 1.5 Ω, driven from a 24 V power supply (the losses in the driver are not included).

| Operation | Breakdown | Current from the power supply |
| --- | --- | --- |
| Holding at a stop | Heat 1.7² × 1.5 ≈ 4.3 W | About 0.2 A |
| Turning at 0.2 N·m, 300 rpm | Heat 4.3 W + mechanical output about 6.3 W | About 0.45 A |

To choose a power supply:

1. Choose the supply voltage from the guide in [Power supply voltage](#voltage).
2. For each motor, find the heat at a stop (holding the position) from the rated current and the rated voltage (or the winding resistance) in the datasheet: `rated current × rated voltage`, or `rated current² × winding resistance`.
3. When the motor turns, add the mechanical output to the heat. Find the power of each motor in its most demanding operation, and add them up.
4. Divide the total power by the supply voltage to estimate the current from the power supply.
5. A larger current than the estimate flows when the motor accelerates or decelerates, at the inrush current when it starts, and when it stalls. If the protection of the power supply works, the supply shuts down. As a general rule for choosing a power supply, choose one with a margin of about twice the estimate.
6. When you supply the power from the DC barrel jack, keep the current within 5 A. Use the screw terminal for more.

The table below estimates the current from the power supply while holding the position, for motors with typical specifications. The actual values depend on the specifications of the motor and how you move it. Calculate again with the values in the datasheet of your motor.

| Example motor | Rated current | Winding resistance | Heat | Current at 24 V | Current at 48 V |
| --- | --- | --- | --- | --- | --- |
| NEMA17 | 1.7 A | 1.5 Ω | About 4.3 W | About 0.18 A | About 0.09 A |
| NEMA23 | 2.8 A | 0.9 Ω | About 7.1 W | About 0.29 A | About 0.15 A |
| NEMA34 | 5 A | 0.5 Ω | About 12.5 W | About 0.52 A | About 0.26 A |

The mechanical output when the motor turns and the losses in the driver are added to these values. Add up the motors, and apply the margin in step 5 above.
