// The numbers of a step response of the servo mode, and the time constant of the P gain. Only numbers: no DOM, no board.
//
// A step response: the target moves by `delta` (microsteps, either sign) at t = 0, and the position is read now and then.
// samples: [{t, y}], t in ms from the step, y the position minus the position before the step, as it was read.

const STEP_BAND = 0.02;                // settled: within 2 % of the step
const TAIL_MS = 500;                   // the steady-state error is the mean of the last 500 ms

// What the firmware makes of kP (main.cpp, computeServoSpeed()): the speed of `run` in (full) steps per second is
// kP times the error in microsteps, so the error of a motor that is not held back by its acceleration or its maximum speed
// falls with the time constant 1 / (kP x microsteps per full step). -> seconds, or null for kP = 0.
function servoTimeConstant(kP, micro) {
  return kP > 0 && micro > 0 ? 1 / (kP * micro) : null;
}

// The highest speed that the integral term alone can ask for: the firmware limits the sum to 1500 (INTEGRAL_LIMIT).
const INTEGRAL_LIMIT = 1500;
const integralSpeedLimit = kI => INTEGRAL_LIMIT * kI;

// -> {n, rise (ms, or null), overshoot (% of the step), settle (ms, or null), steady (microsteps, the mean error of the
//     tail), oscillation (number of times the position crossed the target by more than the band), tau (ms, or null)}
// or null when there is nothing to judge (no step, or fewer than 3 samples).
function stepMetrics(samples, delta) {
  if (!delta || !samples || samples.length < 3) return null;
  const pts = samples.filter(s => s.t >= 0).map(s => ({ t: s.t, y: s.y / delta }));     // 1 = at the target, whichever way it went
  if (pts.length < 3) return null;
  const first = level => pts.find(p => p.y >= level)?.t ?? null;
  const t10 = first(0.1), t90 = first(0.9);
  const overshoot = Math.max(0, Math.max(...pts.map(p => p.y)) - 1) * 100;

  // Settling: after the last sample outside the band, if the last sample is in it.
  const out = pts.map(p => Math.abs(p.y - 1) > STEP_BAND);
  const last = pts.length - 1;
  let settle = null;
  if (!out[last]) {
    let i = last;
    while (i >= 0 && !out[i]) i--;
    settle = i < 0 ? 0 : pts[i + 1].t;
  }

  const tailFrom = pts[last].t - TAIL_MS;
  const tail = pts.filter(p => p.t >= tailFrom);
  const steady = tail.reduce((s, p) => s + (1 - p.y) * Math.abs(delta), 0) / tail.length;

  // Crossings of the target by more than the band: a position that goes past it and comes back counts twice.
  let oscillation = 0, side = 0;
  for (const p of pts) {
    const s = p.y > 1 + STEP_BAND ? 1 : p.y < 1 - STEP_BAND ? -1 : 0;
    if (s && side && s !== side) oscillation++;
    if (s) side = s;
  }

  // The time constant of the way up, from the error on a logarithmic scale between 80 % and 5 % of the step. Only for
  // a response that does not go past the target, and with enough points.
  let tau = null;
  const fit = pts.filter(p => p.t >= (t10 ?? 0) && 1 - p.y < 0.8 && 1 - p.y > 0.05);
  if (overshoot < 2 && fit.length >= 5) {
    const n = fit.length, xs = fit.map(p => p.t), ys = fit.map(p => Math.log(1 - p.y));
    const mx = xs.reduce((a, b) => a + b) / n, my = ys.reduce((a, b) => a + b) / n;
    const sxx = xs.reduce((a, x) => a + (x - mx) ** 2, 0), sxy = xs.reduce((a, x, i) => a + (x - mx) * (ys[i] - my), 0);
    if (sxx > 0 && sxy < 0) tau = -sxx / sxy;
  }
  return { n: pts.length, rise: t10 !== null && t90 !== null ? t90 - t10 : null, overshoot, settle, steady, oscillation, tau };
}

// A line for the result, or '' when nothing is to be said: the change of a gain that the usual order of tuning suggests
// (docs/guides/servo-mode.md, "Deciding the gains"). Returns a key of the texts.
function stepHint(m) {
  if (!m) return '';
  if (m.oscillation >= 3) return 'servo.hint.oscillates';
  if (m.overshoot > 10) return 'servo.hint.overshoot';
  if (m.settle === null) return Math.abs(m.steady) > 1 ? 'servo.hint.slow' : '';
  return '';
}
