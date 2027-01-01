// BEMF compensation registers for any supply and current, from the data of one motor.
// A port of configGenerator/bench/bench/registers.py and fit.py; tests/fixtures/bemf_golden.json (made by
// bench/golden.py) holds the results of the Python code. When one of them changes, change both and make the file again.
// No DOM here: bemfRegisters(data, supply, amps, driver) takes plain objects and returns one.

const BEMF_STEP_PER_LSB = 0.0596;                     // INT_SPEED [step/s]
const BEMF_SPEEDS = [10, 20, 50, 100, 150, 200, 300, 400, 500, 700, 1000, 1500, 2000, 2500, 3000];
const BEMF_SAME = 0.05;                               // relative difference that still counts as a measured condition
const BEMF_SUPPLY_MIN = 8.0;                          // L6470 from 8 V, powerSTEP01 up to 85 V
const BEMF_DRIVER_MAX_V = { L6470: 45.0, powerSTEP01: 85.0 };

function bemfRoundEven(x) {                           // Python's round(): halves go to the even number
  const r = Math.round(x);
  return Math.abs(x % 1) === 0.5 && r % 2 !== 0 ? r - 1 : r;
}

// numpy.interp: clamped at both ends, xs rising
function bemfInterp(x, xs, ys) {
  if (x <= xs[0]) return ys[0];
  const n = xs.length - 1;
  if (x >= xs[n]) return ys[n];
  let k = 0;
  while (xs[k + 1] <= x) k++;
  return ys[k] + (ys[k + 1] - ys[k]) * (x - xs[k]) / (xs[k + 1] - xs[k]);
}

function bemfDead(data, supply) { return data.model.dead_zone_kval / 256 * supply; }

// Resistance in the user's wiring: the measured loop without the current sensor of the bench.
function bemfUserR(data) { return data.model.loop_resistance_ohm - (data.model.current_sensor_ohm || 0); }

// Voltage amplitude of the model. withSensor: the loop as it was measured (sensor included).
function bemfModelVolts(data, supply, amps, speed, withSensor) {
  const m = data.model, r = withSensor ? m.loop_resistance_ohm : bemfUserR(data), v0 = bemfDead(data, supply);
  return speed.map(s => {
    const f = s / 4;
    return Math.hypot(r * amps + v0, 2 * Math.PI * f * m.inductance_h * amps + m.ke_v_per_hz * f);
  });
}

// Voltage amplitude that gives `amps` at each speed. Outside the measured speeds and currents the correction of the
// nearest measured one is used. Without curves (a motor that was not measured): the model alone.
function bemfNeededVolts(data, supply, amps, speed, withSensor) {
  const model = bemfModelVolts(data, supply, amps, speed, withSensor);
  if (!data.required_voltage.length) return model;
  const byCurrent = new Map();
  for (const c of data.required_voltage) {
    const base = bemfModelVolts(data, c.supply_v, c.current_a, c.speed_step_s, true);
    const ratio = c.volts.map((v, k) => v / base[k]);
    if (!byCurrent.has(c.current_a)) byCurrent.set(c.current_a, []);
    byCurrent.get(c.current_a).push(speed.map(s => bemfInterp(s, c.speed_step_s, ratio)));
  }
  const currents = [...byCurrent.keys()].sort((a, b) => a - b);
  const table = currents.map(i => {
    const rows = byCurrent.get(i);
    return speed.map((_, k) => rows.reduce((t, row) => t + row[k], 0) / rows.length);
  });
  // The correction is measured / model with the sensor in the loop, so it carries no sensor of its own.
  return model.map((v, k) => v * bemfInterp(amps, currents, table.map(row => row[k])));
}

// Amplitude of the L6470 output voltage (KVAL and compensation, limited to the supply).
function bemfOutputVolts(speed, supply, kval, intSpeed, st, fn) {
  const corner = intSpeed * BEMF_STEP_PER_LSB;
  return speed.map(f => supply * Math.min(kval / 256 + st * Math.min(f, corner) / 65536 + fn * Math.max(f - corner, 0) / 65536, 1.0));
}

// Current amplitude of (R I + dead)^2 + (2 pi f L I + Ke f)^2 = V^2 (0 if V is too small)
function bemfCurrent(speed, volts, r, dead, ke, ind) {
  return speed.map((s, k) => {
    const f = s / 4, x = 2 * Math.PI * f * ind;
    const a = r * r + x * x, b = r * dead + x * ke * f, c = dead * dead + (ke * f) ** 2 - volts[k] ** 2;
    return c < 0 ? (-b + Math.sqrt(Math.max(b * b - a * c, 0))) / a : 0.0;
  });
}

// Slope of the least-squares line through (xs, ys), as numpy.polyfit(xs, ys, 1)[0]
function bemfSlope(xs, ys) {
  const n = xs.length, mx = xs.reduce((a, b) => a + b, 0) / n, my = ys.reduce((a, b) => a + b, 0) / n;
  let sxy = 0, sxx = 0;
  for (let k = 0; k < n; k++) { sxy += (xs[k] - mx) * (ys[k] - my); sxx += (xs[k] - mx) ** 2; }
  return sxy / sxx;
}

// [KVAL, INT_SPEED, ST_SLP, FN_SLP] with the smallest largest current error. ampsOf(volts) gives the current at `speed`.
function bemfFitRegisters(speed, volts, supply, ampsOf) {
  const target = ampsOf(volts);
  const cost = q => {
    const cur = ampsOf(bemfOutputVolts(speed, supply, q[0], q[1], q[2], q[3]));
    let worst = 0;
    for (let k = 0; k < cur.length; k++) worst = Math.max(worst, Math.abs(cur[k] / target[k] - 1));
    return worst;
  };
  const k0 = volts[0] / supply * 256;
  let best = Infinity, bestQ = null;
  for (let kval = Math.max(1, Math.trunc(k0) - 1); kval < Math.trunc(k0) + 4; kval++) {
    for (let corner = 20; corner <= 600; corner += 10) {
      const hi = speed.map((s, k) => k).filter(k => speed[k] > corner);
      if (hi.length < 2) continue;
      const fn0 = bemfSlope(hi.map(k => speed[k]), hi.map(k => volts[k])) / supply * 65536;
      for (let st = 0; st <= Math.trunc(31 * 24 / supply); st++) {
        for (let fn = Math.max(0, Math.trunc(fn0) - 2); fn < Math.trunc(fn0) + 4; fn++) {
          const q = [kval, bemfRoundEven(corner / BEMF_STEP_PER_LSB), st, fn];
          const c = cost(q);
          if (c < best) { best = c; bestQ = q; }
        }
      }
    }
  }
  return bestQ;
}

function bemfBasis(data, supply, amps, driver) {
  if (!data.required_voltage.length) {
    return ['estimated', ['this motor was not measured: values of the data sheet or the list, and the dead zone of another motor']];
  }
  const points = new Map();
  for (const c of data.required_voltage) points.set(c.supply_v + '/' + c.current_a, [c.supply_v, c.current_a]);
  const pts = [...points.values()], volts = pts.map(p => p[0]), currents = pts.map(p => p[1]);
  const lo = a => Math.min(...a), hi = a => Math.max(...a), g = x => String(+x.toPrecision(6));
  const reasons = [];
  if (driver !== data.conditions.driver) {
    reasons.push(`measured with ${data.conditions.driver}, not ${driver}: resistance and dead zone of the driver differ`);
  }
  if (!(lo(volts) * (1 - BEMF_SAME) <= supply && supply <= hi(volts) * (1 + BEMF_SAME))) {
    reasons.push(`supply ${g(supply)} V is outside the measured ${g(lo(volts))}-${g(hi(volts))} V`);
  }
  if (!(lo(currents) * (1 - BEMF_SAME) <= amps && amps <= hi(currents) * (1 + BEMF_SAME))) {
    reasons.push(`current ${g(amps)} A is outside the measured ${g(lo(currents))}-${g(hi(currents))} A`);
  }
  if (reasons.length) return ['extrapolated', reasons];
  if (pts.some(([v, i]) => Math.abs(supply / v - 1) <= BEMF_SAME && Math.abs(amps / i - 1) <= BEMF_SAME)) return ['measured', []];
  return ['interpolated', []];
}

// Registers that keep the current amplitude (peak) at `amps`. Returns { error } if the request makes no sense for this
// motor or driver, else { supply_v, current_a, kval_run, int_speed, st_slp, fn_slp_acc, fn_slp_dec, basis, reasons,
// limit_step_s (null: above 3000), predicted_percent: [smallest, largest], data_status }.
function bemfRegisters(data, supply, amps, driver) {
  driver = driver || 'L6470';
  if (data.format_version !== 1) return { error: `unknown format version ${data.format_version}` };
  if (!(driver in BEMF_DRIVER_MAX_V)) return { error: `unknown driver '${driver}': L6470 or powerSTEP01` };
  if (!(BEMF_SUPPLY_MIN <= supply && supply <= BEMF_DRIVER_MAX_V[driver])) {
    return { error: `the supply must be ${BEMF_SUPPLY_MIN} to ${BEMF_DRIVER_MAX_V[driver]} V for ${driver}` };
  }
  const rated = data.motor.rated_current_a;
  if (!(amps > 0 && amps <= rated)) return { error: `the current must be above 0 and at most the rated ${rated} A` };
  const m = data.model;
  const [basis, reasons] = bemfBasis(data, supply, amps, driver);

  const fine = [];
  for (let s = 10; s <= 3000; s += 10) fine.push(s);
  const need = bemfNeededVolts(data, supply, amps, fine, false);
  const over = fine.findIndex((s, k) => need[k] > supply * 255 / 256);
  const limit = over < 0 ? null : over > 0 ? fine[over - 1] : 0;
  const speed = limit === null ? BEMF_SPEEDS : BEMF_SPEEDS.filter(s => s <= limit);
  if (speed.length < 6) {
    return { error: `${supply} V is too low for ${amps} A: the full current ends at ${limit} step/s`, limit_step_s: limit };
  }
  const volts = bemfNeededVolts(data, supply, amps, speed, false);
  // bemfNeededVolts() counts as the target; the model gives the change of the current around it.
  const ampsOf = u => bemfCurrent(speed, u, bemfUserR(data), bemfDead(data, supply), m.ke_v_per_hz, m.inductance_h);
  const [kval, corner, st, fn] = bemfFitRegisters(speed, volts, supply, ampsOf);
  if (Math.max(st, fn) > 255 || kval > 255 || corner > 0x3FFF) {
    return { error: `no register values for ${amps} A at ${supply} V: ${kval}, ${corner}, ${st}, ${fn}`, limit_step_s: limit };
  }
  const got = ampsOf(bemfOutputVolts(speed, supply, kval, corner, st, fn)), want = ampsOf(volts);
  const percent = got.map((c, k) => 100 * c / want[k]);
  return {
    supply_v: supply, current_a: amps, kval_run: kval, int_speed: corner, st_slp: st, fn_slp_acc: fn, fn_slp_dec: fn,
    basis, reasons, limit_step_s: limit, predicted_percent: [Math.min(...percent), Math.max(...percent)],
    data_status: data.data_status || 'verified',
    speeds: speed, percent,
  };
}

// KVAL that holds `amps` with the motor standing (the model at speed 0, with the dead zone).
function bemfHoldKval(data, supply, amps) {
  const v = bemfUserR(data) * amps + bemfDead(data, supply);
  return Math.min(255, Math.max(0, bemfRoundEven(v / supply * 256)));
}

// Voltage and current over a speed grid for given registers ({kval, int_speed, st_slp, fn}), also edited ones.
// needed: the voltage that keeps the target current; out: the output voltage of the registers (limited to the supply);
// percent: the current they give, in percent of the target current. (No counterpart in registers.py: a view of it.)
function bemfCurvesFor(data, supply, amps, regs, speed) {
  const needed = bemfNeededVolts(data, supply, amps, speed, false);
  const out = bemfOutputVolts(speed, supply, regs.kval, regs.int_speed, regs.st_slp, regs.fn);
  const m = data.model;
  const ampsOf = u => bemfCurrent(speed, u, bemfUserR(data), bemfDead(data, supply), m.ke_v_per_hz, m.inductance_h);
  const got = ampsOf(out), want = ampsOf(needed);
  return { speed, needed, out, percent: got.map((c, k) => want[k] > 0 ? 100 * c / want[k] : 0) };
}
