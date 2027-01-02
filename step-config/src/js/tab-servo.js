// The Servo tab: the servo mode (the board follows a target position that can change while the motor runs), the gains of
// its PID controller, and the step response that shows what they do. One motor at a time.
//
// What the board does: docs/guides/servo-mode.md and main.cpp of the firmware. Every 5 ms it reads the position, computes
// the speed of a `run` from the error (kP x error + kI x integral + kD x difference) and sends it to the driver.
// The page asks for the positions with /getPositionList, 50 times a second (DESIGN_servo_tab.md, 3.3; the board does not
// get slower for it, see REPORT_servo_rate.md). It sets no report interval: a report would also go to a UDP host and be
// written into the settings that the board keeps.

// ── What the page knows of the servo mode ────────────────────────────────────
// The board has no command that says whether a motor is in the servo mode (the USB text command `T` does), so the page
// follows the commands it sends, whoever sent them (the Commands tab too), and the errors the board answers.
const Servo = {
  id: 1,                               // the motor of the tab
  on: new Set(),                       // motors that are in the servo mode, as far as the page knows
  target: new Map(),                   // motor -> the last target the page sent (the board cannot tell it)
  centre: new Map(),                   // motor -> position when the servo mode was switched on
  reportsOff: new Set(),               // motors whose BUSY, motor status and direction reports the servo mode switched off
  enabledAt: new Map(),
  informed: false,                     // the question before the first start has been answered
  spr: 200,                            // full steps per revolution: only for the units of the display
  rangeRev: 2,                         // the tool's limit of the target: this many revolutions around the start
  gains: new Map(),                    // motor -> {kP, kI, kD} as the board has them
  sentGains: new Map(),                // motor -> {kP, kI, kD} the page sent
  typed: new Map(),                    // 'id/kP' -> text in the field
  traces: [],                          // step responses: {id, delta, samples, metrics, gains}
  recording: null,
  frozen: null,                         // the graphs stand still at this time (ms) while it is set
};
const GAIN_KEYS = ['kP', 'kI', 'kD'];
const REPORT_COMMANDS = [['/enableBusyReport', 'alarmAndReport.reportBUSY'], ['/enableMotorStatusReport', 'alarmAndReport.reportMotorStatus'], ['/enableDirReport', 'alarmAndReport.reportDir']];
const SERVO_STOPS = ['/softStop', '/hardStop', '/softHiZ', '/hardHiZ'];

// Called for every frame that sendOsc() writes.
onOscSent((address, args) => {
  const plain = address.replace('/combine', '');
  if (address === '/enableServoMode') {
    for (const id of motorIds(args[0])) {
      if (args[1]) {
        Servo.on.add(id);
        Servo.enabledAt.set(id, performance.now());
        const pos = latest(id);
        if (pos !== undefined) { Servo.target.set(id, pos); Servo.centre.set(id, pos); }
      } else Servo.on.delete(id);
    }
  } else if (SERVO_STOPS.includes(plain) || address === '/free' || address === '/resetMotorDriver' || (address === '/activate' && !args[1])) {
    for (const id of address.startsWith('/combine') ? args : motorIds(args[0])) Servo.on.delete(id);
  } else if (address === '/setTargetPosition') {
    if (Servo.on.has(args[0])) Servo.target.set(args[0], args[1]);
  } else if (address === '/setTargetPositionList') {
    args.forEach((v, i) => { if (Servo.on.has(i + 1)) Servo.target.set(i + 1, v); });
  }
});
onOsc(({ address, args }) => {
  if (address === '/error/command') {
    const [error, id] = args, at = Servo.enabledAt.get(id);
    if (error === 'ServoModeCancelledOnHiZ') Servo.on.delete(id);
    // the start was refused: not in the servo mode
    else if (['BrakeEngaged', 'CommandIgnored', 'MotorIdNotMatch'].includes(error) && at !== undefined && performance.now() - at < REFUSED_MS) Servo.on.delete(id);
    else if (error === 'InServoMode') Servo.on.add(id);
    updateServo();
  } else if (address === '/servoParam') Servo.gains.set(args[0], { kP: args[1], kI: args[2], kD: args[3] });
  else if (address === '/positionList') Poll.position(args);
});
onGateChange(() => {
  if (gate.state !== 'ready') { Servo.on.clear(); Servo.target.clear(); Servo.centre.clear(); Servo.reportsOff.clear(); Servo.gains.clear(); Servo.sentGains.clear(); Servo.typed.clear(); Samples.length = 0; Servo.recording = null; Servo.frozen = null; }
});

// ── The positions ────────────────────────────────────────────────────────────
// Samples of all motors: {t (ms, performance.now(), of the moment the board read it: the middle of the request), pos, tgt}.
const Samples = [];
const KEEP_MS = 30000, POLL_MS_SERVO = 20;
const Poll = {
  waiting: 0, n: 0, rtt: 2, last: 0, rate: 0,
  active: () => gate.state === 'ready' && !byId('pane-servo').hidden && !document.hidden && !isSaving && !intentionalClose,
  tick() {
    if (!this.active()) return;
    const now = performance.now();
    if (this.waiting && now - this.waiting < 500) return;
    if (!writer || writer.desiredSize <= 0) return;
    this.waiting = now;
    const n = this.n++, id = Servo.id, ask = (a, ...args) => sendOsc(a, 'i'.repeat(args.length), args, { quiet: true }).catch(() => {});
    ask('/getPositionList');
    if (n % 5 === 0) ask('/getSpeed', id);
    if (n % 100 === 0) {            // the slow values, every 2 s
      ask('/getMicrostepMode', 255); ask('/getSpeedProfile', 255); ask('/getMinSpeed', id); ask('/getServoParam', id);
      ask('/getKval', id); if (!isL6470Board()) ask('/getTval', id);
    }
  },
  position(pos) {
    const now = performance.now();
    if (this.waiting) { this.rtt = 0.8 * this.rtt + 0.2 * (now - this.waiting); this.waiting = 0; }
    if (!this.active() && !Servo.recording) return;
    const t = now - this.rtt / 2;
    if (Samples.length && t - Samples[Samples.length - 1].t < 5) return;        // the polling of the Monitor answers too
    if (this.last) this.rate = 0.9 * this.rate + 0.1 * 1000 / (t - this.last);
    this.last = t;
    Samples.push({ t, pos, tgt: pos.map((_, i) => Servo.target.get(i + 1)) });
    while (Samples.length && t - Samples[0].t > KEEP_MS) Samples.shift();
    schedulePaint();
  },
};
setInterval(() => Poll.tick(), POLL_MS_SERVO);

const micro = id => { const m = Monitor.motors[id - 1]; return Number.isInteger(m?.stepMode) ? 1 << m.stepMode : null; };
const perRev = id => micro(id) ? Servo.spr * micro(id) : null;              // microsteps per revolution
const fmtRev = (id, v) => perRev(id) ? ` (${(v / perRev(id)).toFixed(2)} rev)` : '';
const sleepMs = ms => new Promise(r => setTimeout(r, ms));
const latest = id => Samples.length ? Samples[Samples.length - 1].pos[id - 1] : Monitor.motors[id - 1]?.position;

// ── The page ─────────────────────────────────────────────────────────────────
function buildServo() {
  byId('servo-body').innerHTML = `
  <div class="servo-top">
    ${runSelect('servo-motor', t('run.motor', { n: '' }).trim(), allMotors().map(n => [n, t('run.motor', { n })]))}
    <span id="servo-state" class="cds--tag cds--layout--size-sm"></span>
    ${runButton('btn-servo-enable', t('servo.enable'), 'primary')}
    ${runField('servo-spr', t('servo.spr'), Servo.spr, 'min="1" step="1"')}
    ${runField('servo-range', t('servo.range'), Servo.rangeRev, 'min="0.1" step="any"')}
  </div>
  <section aria-labelledby="servo-check-title"><h2 class="cds--type-heading-02" id="servo-check-title">${t('servo.check')}</h2><ul id="servo-checks" class="servo-checks"></ul>
    <div id="servo-reports" class="note cds--inline-notification cds--inline-notification--low-contrast cds--inline-notification--info" hidden>
      <div class="cds--inline-notification__details"><div class="cds--inline-notification__text-wrapper"><div class="cds--inline-notification__subtitle" id="servo-reports-text"></div></div></div>
      ${runButton('btn-servo-reports', t('servo.restoreReports'), 'tertiary')}</div></section>
  <section aria-labelledby="servo-target-title"><h2 class="cds--type-heading-02" id="servo-target-title">${t('servo.target')}${tipHtml(t('servo.tip.target'), t('servo.target'))}</h2>
    <p class="run-note">${t('servo.intro.target')}</p>
    <dl class="run-status servo-live">${['position', 'target', 'error', 'speed', 'rate'].map(k => `<div><dt>${t('servo.' + k)}${k === 'error' ? tipHtml(t('servo.tip.error'), t('servo.error')) : ''}</dt><dd id="sv-${k}">—</dd></div>`).join('')}</dl>
    <div class="run-ctl servo-target">
      ${runField('servo-target', t('servo.targetLabel'), 0)}
      ${runButton('btn-servo-go', t('servo.go'), 'primary')}
      ${runButton('btn-servo-here', t('servo.here'), 'tertiary', `title="${escAttr(t('servo.tip.here'))}"`)}
      ${runField('servo-jump', t('servo.jump'), 3200, 'min="1" step="1"')}
      ${runButton('btn-servo-minus', t('move.minus'), 'secondary')}${runButton('btn-servo-plus', t('move.plus'), 'secondary')}
    </div>
    <input type="range" id="servo-slider" class="servo-slider" aria-label="${t('servo.targetLabel')}" min="0" max="0" step="1" value="0">
    <p class="run-note">${t('servo.targetNote')}</p>
  </section>
  <section aria-labelledby="servo-live-title"><h2 class="cds--type-heading-02" id="servo-live-title">${t('servo.live')}${tipHtml(t('servo.tip.live'), t('servo.live'))}</h2>
    <div class="run-ctl">${runButton('btn-servo-pause', t('servo.pause'), 'tertiary')}</div>
    <div id="servo-chart" class="servo-chart"></div><div id="servo-chart-err" class="servo-chart"></div></section>
  <section aria-labelledby="servo-gains-title"><div class="val-head"><h2 class="cds--type-heading-02" id="servo-gains-title">${t('servo.gains')}${tipHtml(t('servo.tip.gains'), t('servo.gains'))}</h2>
      <span id="servo-gains-count" class="cds--tag cds--tag--sm cds--tag--blue val-count" role="status" hidden></span></div>
    <div class="val-grid">${GAIN_KEYS.map(k => `<div class="run-val" data-gain="${k}">
      <div class="val-label"><label for="sg-${k}">${k}</label>${tipHtml(t('servo.tip.' + k), k)}</div>
      <div class="fld-ctl"><input type="number" step="any" min="0" id="sg-${k}" class="cds--text-input cds--text-input--sm cds--layout--size-sm mono" aria-describedby="sg-${k}-note">
        <button type="button" class="fld-undo" aria-label="${t('val.undo')}">${iconHtml('reset')}</button></div>
      <div class="val-note" id="sg-${k}-note"><div class="val-line"><span class="val-tag" hidden></span></div><div class="val-line"><span class="val-saved"></span></div><div class="fld-err" role="alert"></div></div></div>`).join('')}</div>
    <div class="run-ctl">${runButton('btn-servo-send', t('servo.send'), 'primary')}${runButton('btn-servo-reflect', t('val.reflectAll'), 'tertiary')}
      <span class="run-note" id="servo-tau"></span></div></section>
  <section aria-labelledby="servo-step-title"><h2 class="cds--type-heading-02" id="servo-step-title">${t('servo.step')}${tipHtml(t('servo.tip.step'), t('servo.step'))}</h2>
    <p class="run-note">${t('servo.intro.step')}</p>
    <div class="run-ctl">${runField('servo-delta', t('servo.delta'), 3200)}${runField('servo-dur', t('servo.dur'), 3, 'min="0.5" max="20" step="any"')}
      <label class="servo-check"><input type="checkbox" id="servo-return" checked> ${t('servo.return')}</label>
      ${runButton('btn-servo-step', t('servo.record'), 'primary')}${runButton('btn-servo-clear', t('servo.clear'), 'ghost')}</div>
    <div id="servo-step-chart" class="servo-chart"></div>
    <dl class="curve-numbers" id="servo-metrics">${['overshoot', 'rise', 'settle', 'steady', 'oscillation', 'tau'].map(k => `<div><dt>${t('servo.m.' + k)}${tipHtml(t('servo.mtip.' + k), t('servo.m.' + k))}</dt><dd id="sm-${k}">—</dd></div>`).join('')}</dl>
    <p class="run-note" id="servo-hint"></p></section>
  <section id="servo-log" aria-label="${t('log.title')}"></section>`;
  new LogView(byId('servo-log'), msgLog);

  const on = (id, f) => byId(id).addEventListener('click', f);
  byId('servo-motor').addEventListener('change', e => selectServoMotor(+e.target.value));
  on('btn-servo-enable', () => Servo.on.has(Servo.id) ? disableServo(Servo.id) : enableServo(Servo.id));
  on('btn-servo-go', () => sendTargetField());
  byId('servo-target').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); sendTargetField(); } });
  on('btn-servo-here', () => { const p = latest(Servo.id); if (p !== undefined) setTarget(Servo.id, p); });
  on('btn-servo-minus', () => jumpTarget(-1));
  on('btn-servo-plus', () => jumpTarget(1));
  let lastSlider = 0;
  const slider = byId('servo-slider');
  slider.addEventListener('input', () => {              // while it is dragged: often, and not in the log
    const now = performance.now();
    if (now - lastSlider < POLL_MS_SERVO) return;
    lastSlider = now;
    setTarget(Servo.id, +slider.value, { quiet: true });
  });
  slider.addEventListener('change', () => setTarget(Servo.id, +slider.value));
  for (const id of ['servo-spr', 'servo-range', 'servo-jump', 'servo-delta', 'servo-dur']) byId(id).addEventListener('input', () => { readServoFields(); updateServo(); });
  byId('servo-target').addEventListener('input', () => servoProblem('servo-target', targetProblem(byId('servo-target').value)));
  for (const k of GAIN_KEYS) {
    const input = byId('sg-' + k);
    input.addEventListener('input', () => { Servo.typed.set(`${Servo.id}/${k}`, input.value); updateGains(); });
    input.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); sendGains(); } });
    document.querySelector(`[data-gain=${k}] .fld-undo`).addEventListener('click', () => { const v = savedGain(Servo.id, k); if (v !== undefined) { Servo.typed.set(`${Servo.id}/${k}`, String(v)); updateGains(); } });
  }
  on('btn-servo-send', sendGains);
  on('btn-servo-reflect', reflectGains);
  on('btn-servo-step', recordStep);
  on('btn-servo-pause', () => { Servo.frozen = Servo.frozen === null ? (Samples.length ? Samples[Samples.length - 1].t : performance.now()) : null; updateServo(); schedulePaint(); });
  on('btn-servo-clear', () => { Servo.traces.length = 0; updateServo(); });
  on('btn-servo-reports', restoreReports);
  servoInputsEdited();
}

function renderServo() {
  if (!byId('servo-body').childElementCount) buildServo();
  renderGate(byId('servo-gate'), byId('servo-body'));
  updateServo();
}
function selectServoMotor(id) {
  Servo.id = id;
  Poll.n = 0;                                   // the slow values at once
  Monitor.selected = id;
  updateServo();
}
function readServoFields() {
  const spr = +byId('servo-spr').value, range = +byId('servo-range').value;
  if (spr >= 1 && Number.isInteger(spr)) Servo.spr = spr;
  if (range > 0) Servo.rangeRev = range;
}
function servoProblem(id, problem) { if (problem) byId(id).setAttribute('aria-invalid', 'true'); else byId(id).removeAttribute('aria-invalid'); setText(byId(id + '-err'), problem); return !problem; }

// The target limit of the tool: around the position where the servo mode started, and never beyond the register.
function targetWindow(id) {
  const centre = Servo.centre.get(id) ?? latest(id) ?? 0, r = perRev(id) ? Math.round(perRev(id) * Servo.rangeRev) : 6400;
  return [Math.max(POSITION_MIN, centre - r), Math.min(POSITION_MAX, centre + r)];
}
function targetProblem(raw) { const [lo, hi] = targetWindow(Servo.id); return numberProblem(raw, lo, hi, true); }

// ── Switching on and off ─────────────────────────────────────────────────────
// What stands in the way: {block: [...], warn: [...], info: [...]} of texts.
function servoChecks(id) {
  const m = Monitor.motors[id - 1], c = { block: [], warn: [], info: [] };
  if (!m?.status || !Monitor.fresh(id)) { c.block.push(t('servo.c.unknown')); return c; }
  const alarms = alarmsOf(m);
  if (alarms.length) c.block.push(t('servo.c.alarms', { alarms: alarms.join(', ') }));
  if (gate.hasBrake && [0, 1, 4].includes(m.brake)) c.block.push(t('servo.c.brake'));
  if (m.status.hiz && !Servo.on.has(id)) c.info.push(t('servo.c.hiz'));
  if (m.status.motion && !Servo.on.has(id)) c.warn.push(t('servo.c.running'));
  const drive = isL6470Board() || Monitor.currentMode[id - 1] === false ? m.kval?.[1] : m.tval?.[1];
  if (drive === 0) c.warn.push(t('servo.c.drive'));
  if (m.profile) c.info.push(t('servo.c.profile', { max: Math.round(m.profile.maxSpeed), acc: Math.round(m.profile.acc), dec: Math.round(m.profile.dec) }));
  if (micro(id)) c.info.push(t('servo.c.micro', { n: micro(id) }));
  if (m.status.home) c.info.push(t('servo.c.home'));
  c.info.push(t('servo.c.reports'));
  return c;
}

async function enableServo(id) {
  const c = servoChecks(id);
  if (c.block.length) return;
  const running = Monitor.motors[id - 1].status.motion;
  if (running || !Servo.informed) {
    const text = (running ? t('servo.ask.running') + ' ' : '') + t('servo.ask.reports');
    if (!await confirmDialog(text, { ok: t('servo.enable'), danger: !!running, safe: true })) return;
    Servo.informed = true;
  }
  clearRefusal();
  const sent = await sendMotion('/enableServoMode', 'ii', [id, 1]).catch(e => { slog('/enableServoMode: ' + e.message); return false; });
  if (!sent) return setStatus(t('move.busy'));
  Servo.reportsOff.add(id);
  updateServo();
}
function disableServo(id) {
  sendOsc('/enableServoMode', 'ii', [id, 0]).catch(e => slog('/enableServoMode: ' + e.message));
  updateServo();
}

// ── The target ───────────────────────────────────────────────────────────────
function setTarget(id, v, { quiet = false } = {}) {
  if (!Servo.on.has(id)) return false;
  const [lo, hi] = targetWindow(id);
  v = Math.min(hi, Math.max(lo, Math.round(v)));
  return sendOsc('/setTargetPosition', 'ii', [id, v], { quiet }).catch(e => { slog('/setTargetPosition: ' + e.message); return false; });
}
async function sendTargetField() {
  const raw = byId('servo-target').value;
  if (!servoProblem('servo-target', targetProblem(raw))) return;
  await moveTarget(Servo.id, Number(raw));
}
function jumpTarget(sign) {
  const step = +byId('servo-jump').value, from = Servo.target.get(Servo.id) ?? latest(Servo.id);
  if (from === undefined || !(step >= 1)) return;
  moveTarget(Servo.id, from + sign * step);
}
// A target far from the position asks first: the motor goes there as fast as the speed profile allows.
async function moveTarget(id, v) {
  const p = latest(id);
  if (p !== undefined && perRev(id) && Math.abs(v - p) > 2 * perRev(id) &&
      !await confirmDialog(t('servo.ask.far', { rev: (Math.abs(v - p) / perRev(id)).toFixed(1) }), { ok: t('servo.go'), danger: true, safe: true })) return;
  return setTarget(id, v);
}

// ── The gains ────────────────────────────────────────────────────────────────
const sameGain = (a, b) => a !== undefined && b !== undefined && Math.fround(a) === Math.fround(b);
const boardGain = (id, k) => Servo.gains.get(id)?.[k];
const savedGain = (id, k) => configFields.saved('servoMode.' + k, id);
const formGain = (id, k) => configFields.value('servoMode.' + k, id);
function enteredGains(id) {
  const out = {};
  for (const k of GAIN_KEYS) {
    const raw = Servo.typed.get(`${id}/${k}`);
    if (raw !== undefined) { if (numberProblem(raw, 0, Number.MAX_VALUE, false)) return null; out[k] = Number(raw); } else out[k] = boardGain(id, k);
    if (out[k] === undefined) return null;
  }
  return out;
}
function gainState(id, k) {
  const raw = Servo.typed.get(`${id}/${k}`), board = boardGain(id, k);
  if (raw !== undefined && (numberProblem(raw, 0, Number.MAX_VALUE, false) || !sameGain(Number(raw), board))) return 'edited';
  const sent = Servo.sentGains.get(id)?.[k];
  return sent !== undefined && sameGain(sent, board) && !sameGain(board, savedGain(id, k)) ? 'applied' : 'clean';
}
function updateGains() {
  if (!byId('servo-body').childElementCount) return;
  const id = Servo.id;
  for (const k of GAIN_KEYS) {
    const el = document.querySelector(`[data-gain=${k}]`), input = byId('sg-' + k), raw = Servo.typed.get(`${id}/${k}`), board = boardGain(id, k);
    const state = gainState(id, k), text = raw ?? (board === undefined ? '' : String(+board.toPrecision(6)));
    if (input.value !== text && (raw === undefined || document.activeElement !== input)) input.value = text;
    el.classList.toggle('is-edited', state === 'edited');
    el.classList.toggle('is-applied', state === 'applied');
    const tag = el.querySelector('.val-tag');
    tag.hidden = state === 'clean';
    setText(tag, state === 'edited' ? t('val.edited') : t('val.applied'));
    const problem = raw === undefined ? '' : numberProblem(raw, 0, Number.MAX_VALUE, false);
    setText(el.querySelector('.fld-err'), problem);
    input.toggleAttribute('aria-invalid', !!problem);
    if (!problem) input.removeAttribute('aria-invalid');
    const form = formGain(id, k);
    setText(el.querySelector('.val-saved'), form !== undefined && !sameGain(form, board) && board !== undefined ? t('val.saved', { v: form }) : '');
    const undo = el.querySelector('.fld-undo');
    keepPlace(undo, form !== undefined && (!sameGain(form, board) || state === 'edited'));
  }
  const g = enteredGains(id), m = micro(id), tau = g && m ? servoTimeConstant(g.kP, m) : null;
  const parts = [];
  if (tau) parts.push(t('servo.tau', { s: tau < 1 ? tau.toFixed(3) : tau.toFixed(2) }));
  if (g && g.kI > 0) parts.push(t('servo.iLimit', { v: num(Math.round(integralSpeedLimit(g.kI))) }));
  setText(byId('servo-tau'), parts.join('  ·  '));
  const edited = GAIN_KEYS.filter(k => gainState(id, k) === 'edited').length, applied = GAIN_KEYS.filter(k => gainState(id, k) === 'applied').length;
  const count = byId('servo-gains-count');
  count.hidden = !(edited + applied);
  setText(count, t('val.count', { count: edited + applied }));
  byId('btn-servo-send').disabled = !edited || !g;
  byId('btn-servo-reflect').hidden = !applied;
}
async function sendGains() {
  const id = Servo.id, g = enteredGains(id);
  if (!g) return;
  const error = await sendSetting(id, '/setServoParam', 'ifff', [id, g.kP, g.kI, g.kD], '/getServoParam');
  if (gate.state !== 'ready') return;
  if (error) { setText(document.querySelector('[data-gain=kP] .fld-err'), applyProblem(error, '/setServoParam')); return; }
  Servo.sentGains.set(id, g);
  for (const k of GAIN_KEYS) { Servo.typed.delete(`${id}/${k}`); configFields.noteSent('servoMode.' + k, id, g[k]); }
  updateGains();
}
function reflectGains() {
  const id = Servo.id, done = [];
  for (const k of GAIN_KEYS) {
    if (gainState(id, k) !== 'applied') continue;
    const problem = configFields.set('servoMode.' + k, id, boardGain(id, k));
    if (problem) setText(document.querySelector(`[data-gain=${k}] .fld-err`), t('val.notReflected', { why: problem })); else done.push(k);
  }
  if (done.length) setStatus(t('val.reflected', { n: id, names: done.join(', ') }));
  updateGains();
}

// ── The reports the servo mode switched off ──────────────────────────────────
async function restoreReports() {
  const id = Servo.id;
  for (const [address, setting] of REPORT_COMMANDS) {
    const v = configFields.saved(setting, id) ?? configFields.value(setting, id);
    if (v !== undefined) await sendOsc(address, 'ii', [id, v ? 1 : 0]).catch(e => slog(address + ': ' + e.message));
  }
  Servo.reportsOff.delete(id);
  updateServo();
}

// ── The step response ────────────────────────────────────────────────────────
async function recordStep() {
  const id = Servo.id;
  if (Servo.recording || !Servo.on.has(id)) return;
  const delta = Number(byId('servo-delta').value), dur = Number(byId('servo-dur').value) * 1000;
  if (!Number.isInteger(delta) || delta === 0 || !(dur >= 500)) return servoProblem('servo-delta', t('servo.c.delta'));
  servoProblem('servo-delta', '');
  const base = latest(id);
  if (base === undefined) return;
  const [lo, hi] = targetWindow(id);
  if (base + delta < lo || base + delta > hi) return servoProblem('servo-delta', t('servo.c.deltaRange', { lo: num(lo), hi: num(hi) }));
  const rec = Servo.recording = { id, delta, base };
  updateServo();
  try {
    if (Servo.target.get(id) !== base) { await setTarget(id, base); await sleepMs(Math.min(dur, 2000)); }   // start from rest at the base
    const from = latest(id);
    rec.base = from;
    const t0 = performance.now();
    await sleepMs(250);                                        // a short time before the step, for the eye
    rec.t0 = performance.now();
    if (!await sendOsc('/setTargetPosition', 'ii', [id, from + delta], { quiet: true })) return;
    await sleepMs(dur);
    const samples = Samples.filter(s => s.t >= t0 && s.t <= rec.t0 + dur).map(s => ({ t: s.t - rec.t0, y: s.pos[id - 1] - from }));
    const trace = { id, delta, samples, metrics: stepMetrics(samples, delta), gains: { ...(Servo.gains.get(id) ?? {}) } };
    Servo.traces.push(trace);
    if (Servo.traces.length > 3) Servo.traces.shift();
    if (byId('servo-return').checked && Servo.on.has(id)) await setTarget(id, from);
  } finally { Servo.recording = null; updateServo(); }
}

// ── Drawing ──────────────────────────────────────────────────────────────────
// series: [{pts: [[x, y]], cls}], lines: [{y, cls}]. xs in seconds.
function lineChart({ series, lines = [], xMin, xMax, yLabel, xLabel, band }) {
  const W = 640, H = 200, L = 64, R = 12, T = 22, B = 32;
  const ys = series.flatMap(s => s.pts.map(p => p[1])).concat(lines.map(l => l.y));
  let lo = Math.min(...ys, 0), hi = Math.max(...ys, 1);
  if (!isFinite(lo) || !isFinite(hi)) { lo = 0; hi = 1; }
  if (hi - lo < 4) { hi += 2; lo -= 2; }
  const pad = (hi - lo) * 0.08; lo -= pad; hi += pad;
  const x = v => (L + (v - xMin) / (xMax - xMin || 1) * (W - L - R)).toFixed(1), y = v => (H - B - (v - lo) / (hi - lo) * (H - T - B)).toFixed(1);
  const ticks = (a, b, n) => { const s = niceStep(b - a, n); return Array.from({ length: Math.floor((b - a) / s) + 2 }, (_, i) => +(Math.ceil(a / s) * s + i * s).toPrecision(8)).filter(v => v <= b + 1e-9); };
  return `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${escAttr(yLabel)}">` +
    ticks(lo, hi, 4).map(v => `<line class="cv-grid" x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}"/><text x="${L - 6}" y="${+y(v) + 4}" text-anchor="end">${num(v)}</text>`).join('') +
    ticks(xMin, xMax, 6).map(s => `<line class="cv-tick" x1="${x(s)}" x2="${x(s)}" y1="${H - B}" y2="${H - B + 4}"/><text x="${x(s)}" y="${H - B + 17}" text-anchor="middle">${s}</text>`).join('') +
    (band ? `<rect class="cv-area" x="${L}" width="${W - L - R}" y="${y(band[1])}" height="${Math.abs(y(band[0]) - y(band[1]))}"/>` : '') +
    lines.map(l => `<line class="${l.cls}" x1="${L}" x2="${W - R}" y1="${y(l.y)}" y2="${y(l.y)}"/>`).join('') +
    series.filter(s => s.pts.length > 1).map(s => `<path class="${s.cls}" d="${s.pts.map((p, i) => (i ? 'L' : 'M') + x(p[0]) + ',' + y(p[1])).join('')}"/>`).join('') +
    `<text x="0" y="12">${yLabel}</text><text x="${W - R}" y="${H - 3}" text-anchor="end">${xLabel}</text></svg>`;
}

let paintQueued = false;
function schedulePaint() { if (!paintQueued) { paintQueued = true; requestAnimationFrame(() => { paintQueued = false; paintServo(); }); } }
const WINDOW_S = 10;
function paintServo() {
  if (gate.state !== 'ready' || byId('pane-servo').hidden || !byId('servo-chart')) return;
  const id = Servo.id, last = Samples.length ? Samples[Samples.length - 1].t : performance.now(), now = Servo.frozen ?? last;
  const view = Samples.filter(s => s.t <= now && now - s.t <= WINDOW_S * 1000);
  const rel = s => +((s.t - now) / 1000).toFixed(3);
  byId('servo-chart').innerHTML = lineChart({
    xMin: -WINDOW_S, xMax: 0, yLabel: t('servo.chart.pos'), xLabel: t('servo.chart.time'),
    series: [{ cls: 'cv-line', pts: view.map(s => [rel(s), s.pos[id - 1]]) }, { cls: 'cv-target-line', pts: view.filter(s => s.tgt[id - 1] !== undefined).map(s => [rel(s), s.tgt[id - 1]]) }],
  });
  byId('servo-chart-err').innerHTML = lineChart({
    xMin: -WINDOW_S, xMax: 0, yLabel: t('servo.chart.err'), xLabel: t('servo.chart.time'),
    series: [{ cls: 'cv-line', pts: view.filter(s => s.tgt[id - 1] !== undefined).map(s => [rel(s), s.tgt[id - 1] - s.pos[id - 1]]) }],
  });
  const p = Samples.length ? Samples[Samples.length - 1] : null, pos = p?.pos[id - 1], tgt = p?.tgt[id - 1];
  setText(byId('sv-position'), pos === undefined ? '—' : num(pos) + fmtRev(id, pos));
  setText(byId('sv-target'), tgt === undefined ? '—' : num(tgt) + fmtRev(id, tgt));
  setText(byId('sv-error'), tgt === undefined || pos === undefined ? '—' : num(tgt - pos));
  const sp = Monitor.motors[id - 1]?.speed;
  setText(byId('sv-speed'), sp === undefined ? '—' : sp.toFixed(1) + ' step/s');
  setText(byId('sv-rate'), Poll.rate > 0 ? t('servo.rateInfo', { hz: Poll.rate.toFixed(0), ms: Poll.rtt.toFixed(1) }) : '—');
}

function paintStep() {
  const box = byId('servo-step-chart');
  const traces = Servo.traces.filter(x => x.id === Servo.id), last = traces[traces.length - 1];
  if (!last && !Servo.recording) { box.innerHTML = `<p class="run-note">${t('servo.step.none')}</p>`; }
  else if (last) {
    const d = Math.abs(last.delta), sign = Math.sign(last.delta), tMax = Math.max(...traces.flatMap(x => x.samples.map(s => s.t))) / 1000;
    box.innerHTML = lineChart({
      xMin: -0.25, xMax: Math.max(tMax, 0.5), yLabel: t('servo.chart.rel'), xLabel: t('servo.chart.time'),
      lines: [{ y: 0, cls: 'cv-grid' }, { y: last.delta, cls: 'cv-target' }], band: [last.delta - 0.02 * d * sign, last.delta + 0.02 * d * sign],
      series: traces.map((x, i) => ({ cls: i === traces.length - 1 ? 'cv-line' : 'cv-old', pts: x.samples.map(s => [s.t / 1000, s.y]) })),
    });
  }
  const m = last?.metrics, set = (k, v) => setText(byId('sm-' + k), m && v !== undefined ? v : '—');
  const ms = v => v === null ? '—' : v < 1000 ? v.toFixed(0) + ' ms' : (v / 1000).toFixed(2) + ' s';
  set('overshoot', m && m.overshoot.toFixed(1) + ' %');
  set('rise', m && ms(m.rise));
  set('settle', m && (m.settle === null ? t('servo.m.notSettled') : ms(m.settle)));
  set('steady', m && m.steady.toFixed(1) + ' µstep');
  set('oscillation', m && String(m.oscillation));
  set('tau', m && (m.tau === null ? '—' : ms(m.tau)));
  setText(byId('servo-hint'), m && stepHint(m) ? t(stepHint(m)) : '');
}

// ── The state on the screen ──────────────────────────────────────────────────
function updateServo() {
  if (!byId('servo-body').childElementCount) return;
  const picker = byId('servo-motor');                 // the number of motors is known only after the connection
  if (picker.options.length !== gate.numMotors) {
    picker.innerHTML = allMotors().map(n => `<option value="${n}">${t('run.motor', { n })}</option>`).join('');
    if (Servo.id > gate.numMotors) Servo.id = 1;
  }
  picker.value = String(Servo.id);
  const id = Servo.id, on = Servo.on.has(id), m = Monitor.motors[id - 1];
  const tag = byId('servo-state');
  tag.className = 'cds--tag cds--layout--size-sm ' + (on ? 'cds--tag--green' : 'cds--tag--gray');
  setText(tag, on ? t('servo.on') : t('servo.off'));
  const checks = servoChecks(id);
  const btn = byId('btn-servo-enable');
  setText(btn, on ? t('servo.disable') : t('servo.enable'));
  setText(byId('btn-servo-pause'), Servo.frozen === null ? t('servo.pause') : t('servo.resume'));
  btn.className = btnClass(on ? 'secondary' : 'primary');
  btn.disabled = !on && checks.block.length > 0 || Servo.recording !== null;
  const li = (cls, list) => list.map(x => `<li class="${cls}">${escHtml(x)}</li>`).join('');
  const html = li('is-block', checks.block) + li('is-warn', checks.warn) + li('is-info', checks.info);
  const list = byId('servo-checks');
  if (list.dataset.html !== html) { list.innerHTML = html; list.dataset.html = html; }
  const reports = Servo.reportsOff.has(id) && !on;
  byId('servo-reports').hidden = !reports;
  if (reports) {
    const can = REPORT_COMMANDS.some(([, s]) => (configFields.saved(s, id) ?? configFields.value(s, id)) !== undefined);
    setText(byId('servo-reports-text'), can ? t('servo.reportsOff') : t('servo.reportsOffNoSaved'));
    byId('btn-servo-reports').disabled = !can;
  }
  // the target: the window, the slider and the field
  const [lo, hi] = targetWindow(id), slider = byId('servo-slider'), tgt = Servo.target.get(id);
  if (+slider.min !== lo || +slider.max !== hi) { slider.min = lo; slider.max = hi; }
  if (tgt !== undefined && document.activeElement !== slider) slider.value = tgt;
  const field = byId('servo-target');
  if (document.activeElement !== field && tgt !== undefined && field.dataset.shown !== String(tgt)) { field.value = tgt; field.dataset.shown = String(tgt); servoProblem('servo-target', ''); }
  for (const b of ['btn-servo-go', 'btn-servo-here', 'btn-servo-minus', 'btn-servo-plus']) byId(b).disabled = !on;
  slider.disabled = !on;
  byId('btn-servo-step').disabled = !on || Servo.recording !== null;
  setText(byId('btn-servo-step'), Servo.recording ? t('servo.recording') : t('servo.record'));
  // the first values that follow the microsteps, until the user types
  if (perRev(id)) {
    for (const [fid, f] of [['servo-jump', 8], ['servo-delta', 4]]) {
      const el = byId(fid);
      if (!el.dataset.edited && document.activeElement !== el) el.value = Math.round(perRev(id) / f);
    }
  }
  if (document.activeElement !== byId('servo-spr') && +byId('servo-spr').value !== Servo.spr) byId('servo-spr').value = Servo.spr;
  updateGains();
  paintStep();
  schedulePaint();
}
function servoInputsEdited() { for (const id of ['servo-jump', 'servo-delta']) byId(id).addEventListener('input', () => { byId(id).dataset.edited = '1'; }); }
const escHtml = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
