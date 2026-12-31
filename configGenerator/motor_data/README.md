# Motor data

One JSON file per motor, `<MPN>.json`, measured with the [motor bench](../bench/README.md) and
written by `python -m bench.motor_data`. Proposed format, version 1. `bench.registers` calculates
register values from a file for any supply and current; no other tool reads them yet.

Currents and voltages are amplitudes (peak of the sine) of one phase. Speeds are full steps per
second; the electrical frequency is speed / 4. `null` means not measured.

| Key | Contents |
|---|---|
| `format_version` | 1 |
| `data_status` | `provisional` (measured with a faulty current sensor, to be checked again), `verified`, or `estimated` (not measured: no curves, values of the list) |
| `motor` | Part number, manufacturer, full steps per revolution, rated current and its source |
| `measured_on` | Dates of the KVAL measurements |
| `conditions` | Board, driver, firmware, PWM frequency, microsteps, load, current sensor |
| `model` | Values for calculating settings, mean of the supplies measured (below) |
| `required_voltage` | Measured curves: the voltage that gives `current_a` at each speed, without BEMF compensation. `end` tells why the curve stops |
| `supplies` | For each supply: the measured voltage, the model fitted at this supply, and `registers` |
| `notes` | Limits of the data |

`model`:

| Key | Contents |
|---|---|
| `winding_resistance` | Winding only, cold and hot |
| `loop_resistance_ohm` | Winding + current sensor + driver, as seen by the output voltage |
| `current_sensor_ohm` | The sensor of the bench in this loop. It is not in the user's wiring: predictions use `loop_resistance_ohm` minus this; the correction from the curves is made with it. Absent: 0 |
| `ke_v_per_hz` | BEMF amplitude per electrical Hz |
| `inductance_h` | Fitted to the curves, not measured with an LCR meter |
| `dead_zone_kval` | KVAL below which no current flows. About the same at 12 V and 24 V, so it is stored as KVAL |

The model is `V^2 = (R I + V0)^2 + (2 pi f L I + Ke f)^2` with R = `loop_resistance_ohm`,
V0 = `dead_zone_kval` / 256 x supply and f the electrical frequency.

The curves are stored in volts, not as register values: a register value is only right for one supply
(`volts = KVAL / 256 x supply`). They include the dead zone of the supply they were measured at.
`registers` are the fitted values for exactly that supply and current; `verified` is the current
measured with them, in percent of the target.
