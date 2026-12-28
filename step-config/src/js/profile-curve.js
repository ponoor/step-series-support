// Speed over time of a motion, as the driver makes it (L6470, powerSTEP01). Only numbers: no DOM, no board.
//
// The speed profile has four registers. ACC, DEC, MAX_SPEED and MIN_SPEED are the same in both drivers (data sheets
// L6470 9.1.5 to 9.1.8, powerSTEP01 11.1.5 to 11.1.8), with tick = 250 ns:
//   ACC, DEC    2^-40 step/tick^2 = 14.5519 step/s^2     MAX_SPEED   2^-18 step/tick = 15.2588 step/s
//   MIN_SPEED   2^-24 step/tick   =  0.2384 step/s       FS_SPD      as MAX_SPEED, plus half a step of it
// How a value becomes a register is that of the driver libraries (accCalc(), maxSpdCalc(), … in *Support.cpp).
//
// A motion starts at MIN_SPEED, speeds up with ACC to its speed (Run) or to MAX_SPEED (Move, GoTo), and slows down
// with DEC until MIN_SPEED is reached, where it stops (data sheets
// L6470 6.6 and 6.7, powerSTEP01 7.6 and 7.7). Speeds are in full
// steps per second in every step mode, distances here in full steps.

const TICK = 250e-9;
const ACC_LSB = 2 ** -40 / TICK ** 2, SPEED_LSB = 2 ** -18 / TICK, MIN_SPEED_LSB = 2 ** -24 / TICK;
const within = (n, lo, hi) => Math.min(Math.max(n, lo), hi);
const decimals = (v, f) => f(v * 100 - (f === Math.ceil ? 1e-6 : -1e-6)) / 100;

// code(v): the register value the board makes of v. value(code): what it reads back. show(code): the same with two
// decimals (the board sends 32-bit floats, hence the small tolerances), rounded to the side where the board makes the same register value of it again.
const REGISTERS = {
  // DEC of the powerSTEP01 goes one further, to 0xFFF
  acc: { code: v => within(Math.floor(v / ACC_LSB + 0.5), 1, 4094), value: n => n * ACC_LSB, show: n => decimals(n * ACC_LSB, Math.round) },
  dec: { code: (v, l6470) => within(Math.floor(v / ACC_LSB + 0.5), 1, l6470 ? 4094 : 4095), value: n => n * ACC_LSB, show: n => decimals(n * ACC_LSB, Math.round) },
  // rounded up
  maxSpeed: { code: v => within(Math.ceil(v / SPEED_LSB - 2e-4), 1, 1023), value: n => n * SPEED_LSB, show: n => decimals(n * SPEED_LSB, Math.floor) },
  // cut off
  minSpeed: { code: v => within(Math.floor(v / MIN_SPEED_LSB + 1e-3), 0, 4095), value: n => n * MIN_SPEED_LSB, show: n => decimals(n * MIN_SPEED_LSB, Math.ceil) },
  fullStepSpeed: { code: v => within(Math.floor(v / SPEED_LSB - 0.5 + 2e-4), 0, 1023), value: n => (n + 0.5) * SPEED_LSB, show: n => decimals((n + 0.5) * SPEED_LSB, Math.ceil) },
};

// The profile as the registers hold it: {acc, dec, maxSpeed, minSpeed} -> the same with rounded values.
function roundProfile(p, l6470 = false) {
  return Object.fromEntries(['acc', 'dec', 'maxSpeed', 'minSpeed'].map(k => [k, REGISTERS[k].value(REGISTERS[k].code(p[k], l6470))]));
}

// The time and the way to get from one speed to another at a constant rate.
const ramp = (from, to, rate) => ({ time: Math.abs(to - from) / rate, way: Math.abs(to * to - from * from) / (2 * rate) });

// All three return {low, peak, acc, flat, dec}: the speed at both ends, the highest speed, and {time, way} of the parts.

// Run: up to `speed` and on. dec is what a /softStop then takes; flat has no end.
function runCurve(p, speed) {
  const low = Math.min(p.minSpeed, p.maxSpeed), peak = within(speed, low, p.maxSpeed);
  return { low, peak, acc: ramp(low, peak, p.acc), flat: { time: Infinity, way: Infinity }, dec: ramp(peak, low, p.dec) };
}

// Move and GoTo over `way` full steps. Too short for the maximum speed: a triangle, whose peak follows from
// way = (peak^2 - low^2) / 2acc + (peak^2 - low^2) / 2dec.
function moveCurve(p, way) {
  const low = Math.min(p.minSpeed, p.maxSpeed);
  const peak = Math.min(p.maxSpeed, Math.sqrt(low * low + 2 * p.acc * p.dec * way / (p.acc + p.dec)));
  const acc = ramp(low, peak, p.acc), dec = ramp(peak, low, p.dec);
  const flat = Math.max(0, way - acc.way - dec.way);
  const triangle = peak < p.maxSpeed;
  return { low, peak, acc, flat: { time: triangle || !flat ? 0 : flat / peak, way: triangle ? 0 : flat }, dec };
}

// The speed at the time t after the start. For Run: before the stop.
function speedAt(curve, t) {
  const { low, peak, acc, flat, dec } = curve;
  if (t < 0) return 0;
  if (t < acc.time) return low + (peak - low) * t / acc.time;
  if (t <= acc.time + flat.time) return peak;
  const rest = t - acc.time - flat.time;
  return rest < dec.time ? peak - (peak - low) * rest / dec.time : 0;
}
