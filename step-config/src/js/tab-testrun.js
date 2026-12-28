// The Test run tab: one motor (or all) is chosen at the left; its state and the motion commands are at the right.
// Everything that moves a motor goes through startMotion().

let runTarget = 1;                     // the motor of the panel, or ALL
let limitsEdited = false, moveEdited = false;            // else they follow the step mode of the board
let refusal = null;                    // the notification on the screen: {command, error, ids, t}
const lastCommand = new Map();         // motor ID -> {address, t}: the command that an /error/command belongs to

const oscArg = (address, name) => OSC_COMMANDS.commands.find(c => c.address === address).args.find(a => a.name === name);
const SPEED_MAX = oscArg('/run', 'speed').range[1];
const [POSITION_MIN, POSITION_MAX] = oscArg('/goTo', 'position').range;
const POSITIONS = POSITION_MAX - POSITION_MIN + 1;       // the position register is a ring
const MOVE_MAX = 4194303;              // /move: the driver library cuts longer moves (its text in the spec; it has no range)

// The default limits: the default maximum speed of the board, and one turn of a motor with 200 steps in the step
// mode of the motors (the coarsest, if they differ): 25600 with 1/128, the default of the board.
const DEFAULT_LIMIT_SPEED = oscArg('/setMaxSpeed', 'maxSpeed').default;
const STEPS_PER_TURN = 200;
function defaultLimitMove() {
  const modes = Monitor.motors.map(m => m.stepMode).filter(Number.isInteger);
  return STEPS_PER_TURN << (modes.length ? Math.min(...modes) : 0);
}
// MAX_SPEED of the driver has steps of 15.26 step/s, so 650 is read back as 656 or so.
const MAX_SPEED_LSB = 15.26;

// ── The page ─────────────────────────────────────────────────────────────────
const runField = (id, label, value, attrs = '') => `<div class="run-fld"><label for="${id}" class="cds--label">${label}</label>
  <input type="number" id="${id}" class="cds--text-input cds--text-input--sm cds--layout--size-sm mono" value="${value}" ${attrs} aria-describedby="${id}-err">
  <div class="fld-err" id="${id}-err" role="alert"></div></div>`;
const runSelect = (id, label, options) => `<div class="run-fld"><label for="${id}" class="cds--label">${label}</label>
  <span class="cds--select-input__wrapper"><select id="${id}" class="cds--select-input cds--select-input--sm cds--layout--size-sm">${
    options.map(([v, text]) => `<option value="${v}">${text}</option>`).join('')}</select>${iconHtml('chevron-down', 'cds--select__arrow')}</span></div>`;
const runButton = (id, text, kind = 'tertiary', more = '') => `<button type="button" id="${id}" class="${btnClass(kind, 'sm')}" ${more}>${text}</button>`;
const runRow = (title, tip, inner) => `<div class="run-row" role="group" aria-label="${title}"><h3 class="cds--type-heading-01">${title}${tipHtml(tip, title)}</h3><div class="run-ctl">${inner}</div></div>`;

const STATUS_FIELDS = [
  ['state', () => t('run.state')], ['position', () => t('run.position')], ['speed', () => t('run.speed')], ['alarms', () => t('run.alarms')],
  ['home', () => t('run.home')], ['limit', () => t('run.limit')], ['brake', () => t('run.brake')], ['profile', () => t('run.profile')],
];
const STOP_BUTTONS = [
  ['softStop', () => t('move.softStopNote')], ['hardStop', () => t('move.hardStopNote')],
  ['softHiZ', () => t('move.softHiZNote')], ['hardHiZ', () => t('move.hardHiZNote')],
];
const DIRECTIONS = () => [['1', t('move.cw')], ['0', t('move.ccw')]];

function buildTestrun() {
  document.getElementById('testrun-body').innerHTML = `
  <div class="run-top">
    <section class="run-limits" aria-label="${t('run.limits')}">
      <h2 class="cds--type-heading-02">${t('run.limits')}${tipHtml(t('run.limitTip'), t('run.limits'))}</h2>
      ${runField('lim-speed', t('run.limitSpeed'), DEFAULT_LIMIT_SPEED)}
      ${runField('lim-move', t('run.limitMove'), defaultLimitMove())}
      <p id="lim-why" class="run-note" role="status" hidden></p>
    </section>
    <div class="run-session"><span id="run-session-text"></span>${runButton('btn-end-session', t('run.endSession'), 'ghost')}</div>
  </div>
  <div class="run-main">
    <div id="run-list" role="group" aria-label="${t('run.motors')}"></div>
    <div id="run-panel">
      <div id="run-refused" class="note cds--inline-notification cds--inline-notification--low-contrast cds--inline-notification--error" role="alert" hidden>
        <div class="cds--inline-notification__details">
          <svg class="cds--inline-notification__icon" aria-hidden="true" width="20" height="20"><use href="#i-error"/></svg>
          <div class="cds--inline-notification__text-wrapper"><div class="cds--inline-notification__title"></div><div class="cds--inline-notification__subtitle"></div></div>
        </div>
        ${runButton('btn-refused-brake', t('brake.release'), 'tertiary', `title="${escAttr(t('brake.releaseNote'))}" hidden`)}
        <button type="button" class="cds--inline-notification__close-button" aria-label="Dismiss" title="Dismiss">${iconHtml('close', 'cds--inline-notification__close-icon')}</button>
      </div>
      <h2 class="cds--type-heading-03" id="run-title"></h2>
      <section aria-label="${t('run.status')}">
        <dl class="run-status">${STATUS_FIELDS.map(([k, label]) => `<div data-status="${k}"><dt>${label()}</dt><dd id="st-${k}"></dd></div>`).join('')}</dl>
        ${runButton('btn-clear-alarms', t('run.clear'), 'ghost', 'hidden')}
        <div id="brake-box" hidden>${runButton('btn-brake', t('brake.release'), 'tertiary')}<span class="run-note">${t('brake.releaseNote')}</span></div>
      </section>
      <section aria-labelledby="run-move-title">
        <h2 class="cds--type-heading-02" id="run-move-title">${t('move.title')}</h2>
        ${runRow(t('move.jog'), t('move.jogTip'),
          runButton('btn-jog-ccw', t('move.jogCcw'), 'primary', `data-dir="-1" aria-label="${t('move.jogCcwName')}"`).replace('class="', 'class="jog ') +
          runField('jog-speed', t('move.speedLabel'), 200) +
          runButton('btn-jog-cw', t('move.jogCw'), 'primary', `data-dir="1" aria-label="${t('move.jogCwName')}"`).replace('class="', 'class="jog ') +
          `<span id="jog-note" class="run-note" hidden>${t('move.jogNotAll')}</span>`)}
        ${runRow(t('move.run'), t('move.runTip'), runField('run-speed', t('move.speedLabel'), 200) + runSelect('run-dir', t('move.dirLabel'), DIRECTIONS()) +
          runButton('btn-run', t('move.run'), 'primary') + runButton('btn-run-stop', t('move.softStop'), 'secondary'))}
        ${runRow(t('move.rel'), t('move.relTip'), runField('move-steps', t('move.stepsLabel'), 25) +
          runButton('btn-move-minus', t('move.minus'), 'primary') + runButton('btn-move-plus', t('move.plus'), 'primary'))}
        ${runRow(t('move.goto'), t('move.gotoTip'), runField('goto-pos', t('move.positionLabel'), 0) + runSelect('goto-dir', t('move.dirLabel'), [['auto', t('move.auto')], ...DIRECTIONS()]) +
          runButton('btn-goto', t('move.go'), 'primary'))}
        ${runRow(t('move.stop'), '', STOP_BUTTONS.map(([c, note]) => `<div class="run-stop">${runButton('btn-' + c, c, 'secondary')}<span class="run-note">${note()}</span></div>`).join(''))}
        <p class="run-note">${t('move.dirNote')}</p>
      </section>
      ${valuesHtml()}
    </div>
  </div>
  <section id="testrun-log" aria-label="${t('log.title')}"></section>`;
  new LogView(byId('testrun-log'), msgLog);

  const on = (id, f) => byId(id).addEventListener('click', f);
  on('btn-end-session', async () => {
    setStatus(t('stop.waiting'));
    const { stopped } = await Session.end();
    showStopResult(stopped);
  });
  on('btn-clear-alarms', () => Monitor.clearAlarms(runTarget));
  byId('run-refused').querySelector('.cds--inline-notification__close-button').addEventListener('click', clearRefusal);
  on('btn-refused-brake', () => { const ids = [...refusal?.ids ?? []]; clearRefusal(); releaseBrake(ids); });
  on('btn-brake', () => releaseBrake([runTarget]));
  on('btn-run', () => { const v = speedOf('run-speed'); if (v !== null) startMotion('/run', 'if', byId('run-dir').value === '1' ? v : -v); });
  on('btn-run-stop', () => stopCommand('/softStop', runTarget));
  on('btn-move-minus', () => moveBy(-1));
  on('btn-move-plus', () => moveBy(1));
  on('btn-goto', goTo);
  for (const [c] of STOP_BUTTONS) on('btn-' + c, () => stopCommand('/' + c, runTarget));
  byId('run-list').addEventListener('click', e => { const row = e.target.closest('.mot-row'); if (row) selectMotor(+row.dataset.id); });
  for (const input of document.querySelectorAll('#testrun-body input[type=number]')) input.addEventListener('input', () => {
    if (input.id.startsWith('lim-')) limitsEdited = true;
    if (input.id === 'move-steps') moveEdited = true;
    checkFields();
    drawCurve();
  });
  for (const b of document.querySelectorAll('.jog')) Jog.wire(b);
  wireValues();
  wireCurve();
}
const byId = id => document.getElementById(id);

// Called when the gate changes: another board, or none.
let shownGate = null;
function renderTestrun() {
  if (!byId('testrun-body').childElementCount) buildTestrun();
  renderGate(byId('testrun-gate'), byId('testrun-body'));
  if (gate.state !== 'ready') Jog.forget(ALL);
  if (gate.state === 'ready' && shownGate !== 'ready') {
    limitsEdited = moveEdited = false;
    lastCommand.clear();
    clearRefusal();
    byId('run-list').innerHTML = [...allMotors(), ALL].map(id => `<button type="button" class="mot-row" data-id="${id}">
      <span class="mot-name">${id === ALL ? t('run.all') : t('run.motor', { n: id })}</span><span class="mot-state"></span><span class="mot-pos mono"></span></button>`).join('');
    byId('lim-speed').value = DEFAULT_LIMIT_SPEED;
    selectMotor(1);
  }
  shownGate = gate.state;
  updateTestrun();
}

function selectMotor(id) {
  Jog.stop();
  runTarget = id;
  Monitor.selected = id === ALL ? 0 : id;
  Monitor._n = 0;                          // ask for the slow values at once
  for (const row of document.querySelectorAll('.mot-row')) row.setAttribute('aria-pressed', +row.dataset.id === id);
  setText(byId('run-title'), id === ALL ? t('run.allMotors') : t('run.motor', { n: id }));
  for (const b of document.querySelectorAll('.jog')) b.disabled = id === ALL;
  byId('jog-speed').disabled = id === ALL;
  byId('jog-note').hidden = id !== ALL;
  clearRefusal();
  checkFields();
  showValuesOf(id);
  updateTestrun();
}

// ── State of the motors ──────────────────────────────────────────────────────
function setText(el, text) { if (el.textContent !== text) el.textContent = text; }
const num = v => v.toLocaleString('en-US');

const THERMAL = [null, () => t('alarm.thermal1'), () => t('alarm.thermal2'), () => t('alarm.thermal3')];
function alarmsOf(m) {
  return [m.ocd && t('alarm.ocd'), m.status.uvlo && t('alarm.uvlo'), THERMAL[m.status.thermal]?.(), m.stall && t('alarm.stall')].filter(Boolean);
}
const MOTION = [() => t('state.stopped'), () => t('state.acc'), () => t('state.dec'), () => t('state.const')];
const BRAKE = { '-1': () => t('brake.disabled'), 0: () => t('brake.engaged'), 1: () => t('brake.releasing'), 2: () => t('brake.released'),
  3: () => t('brake.stopping'), 4: () => t('brake.engaging'), 5: () => t('brake.free') };

function rowState(m) {                 // [text, colour of the tag]
  if (m.status.motion) return [t('state.running'), 'tag-warn'];
  return m.status.hiz ? [t('state.hiz'), 'cds--tag--gray'] : [t('state.stopped'), 'cds--tag--green'];
}

// The limit of a move follows the step mode of the board until it is changed.
function followStepMode() {
  const turn = defaultLimitMove();
  if (limitsEdited || byId('lim-move').value === String(turn)) return;
  byId('lim-move').value = turn;
  if (!moveEdited) byId('move-steps').value = turn / 8;
  checkFields();
}
function updateTestrun() {
  if (gate.state !== 'ready' || byId('pane-testrun').hidden) return;
  followStepMode();
  for (const row of document.querySelectorAll('.mot-row')) {
    const id = +row.dataset.id, m = Monitor.motors[id - 1];
    if (id === ALL) continue;
    const known = Monitor.fresh(id) && m.status;
    const tags = known ? [rowState(m), ...(alarmsOf(m).length ? [[t('run.alarm'), 'cds--tag--red']] : [])] : [['—', 'cds--tag--gray']];
    const html = tags.map(([text, cls]) => `<span class="cds--tag cds--tag--sm cds--layout--size-sm ${cls}">${text}</span>`).join('');
    const state = row.querySelector('.mot-state');
    if (state.dataset.html !== html) { state.innerHTML = html; state.dataset.html = html; }
    setText(row.querySelector('.mot-pos'), known && m.position !== undefined ? num(m.position) : '—');
  }
  updateStatus();
  updateLimitWhy();
  updateValues();
  drawCurve();
  setText(byId('run-session-text'), Session.active ? t('run.session') : Session.inUse ? t('stop.failedTitle') : t('run.sessionOff'));
  byId('btn-end-session').disabled = !Session.inUse;
}

function updateStatus() {
  const all = runTarget === ALL, m = Monitor.motors[runTarget - 1];
  const known = !all && Monitor.fresh(runTarget) && m.status;
  for (const el of document.querySelectorAll('[data-status]')) {
    const k = el.dataset.status;
    el.hidden = (all && k !== 'state' && k !== 'alarms') || (k === 'limit' && !gate.hasLimit) || (k === 'brake' && !gate.hasBrake);
  }
  byId('brake-box').hidden = !(known && gate.hasBrake && m.brake === 0);
  const show = (k, text) => setText(byId('st-' + k), text ?? '—');
  if (all) {
    const ms = Monitor.motors.filter((x, i) => Monitor.fresh(i + 1) && x.status);
    const running = ms.filter(x => x.status.motion).length, hiz = ms.filter(x => !x.status.motion && x.status.hiz).length;
    show('state', ms.length ? t('run.summary', { running, hiz, stopped: ms.length - running - hiz }) : null);
    const bad = Monitor.motors.flatMap((x, i) => ms.includes(x) && alarmsOf(x).length ? [t('run.motor', { n: i + 1 }) + ': ' + alarmsOf(x).join(', ')] : []);
    show('alarms', bad.join('; ') || t('run.none'));
    byId('st-alarms').classList.toggle('is-alarm', bad.length > 0);
    byId('btn-clear-alarms').hidden = true;
    return;
  }
  const alarms = known ? alarmsOf(m) : [];
  show('state', known ? (m.status.motion ? MOTION[m.status.motion]() : rowState(m)[0]) : null);
  show('position', known && m.position !== undefined ? num(m.position) : null);
  show('speed', known && m.speed !== undefined ? m.speed.toFixed(1) + ' step/s' : null);
  show('alarms', known ? alarms.join(', ') || t('run.none') : null);
  byId('st-alarms').classList.toggle('is-alarm', alarms.length > 0);
  byId('btn-clear-alarms').hidden = !(known && (m.ocd || m.stall));
  show('home', known ? (m.status.home ? t('run.on') : t('run.off')) : null);
  show('limit', known && m.limit !== undefined ? (m.limit ? t('run.on') : t('run.off')) : null);
  show('brake', known ? BRAKE[m.brake]?.() : null);
  show('profile', known && m.profile ? t('run.profileValue', { max: Math.round(m.profile.maxSpeed), acc: Math.round(m.profile.acc), dec: Math.round(m.profile.dec) }) : null);
}

// ── Fields and limits ────────────────────────────────────────────────────────
function setProblem(id, problem) {
  const el = byId(id);
  if (problem) el.setAttribute('aria-invalid', 'true'); else el.removeAttribute('aria-invalid');
  setText(byId(id + '-err'), problem);
  return !problem;
}
const limitProblem = { 'lim-speed': raw => numberProblem(raw, 1, SPEED_MAX, false), 'lim-move': raw => numberProblem(raw, 1, MOVE_MAX, true) };
function limitOf(id) { const raw = byId(id).value; return limitProblem[id](raw) ? null : Number(raw); }

function valueProblem(raw, max, int, limitId) {
  const wrong = numberProblem(raw, 1, max, int);
  if (wrong) return wrong;
  const limit = limitOf(limitId);
  return limit === null ? t('move.badLimit') : Number(raw) > limit ? t('move.aboveLimit', { v: raw.trim(), max: limit }) : '';
}
const FIELD_PROBLEM = {
  'lim-speed': limitProblem['lim-speed'], 'lim-move': limitProblem['lim-move'],
  'jog-speed': raw => valueProblem(raw, SPEED_MAX, false, 'lim-speed'),
  'run-speed': raw => valueProblem(raw, SPEED_MAX, false, 'lim-speed'),
  'move-steps': raw => valueProblem(raw, MOVE_MAX, true, 'lim-move'),
  'goto-pos': raw => numberProblem(raw, POSITION_MIN, POSITION_MAX, true),
};
// The value of a field, or null: then the field says what is wrong, and nothing may be sent.
function readField(id) {
  const raw = byId(id).value;
  if (setProblem(id, FIELD_PROBLEM[id](raw))) return Number(raw);
  byId(id).focus();
  return null;
}
function checkFields() { for (const id in FIELD_PROBLEM) setProblem(id, FIELD_PROBLEM[id](byId(id).value)); }
const speedOf = readField;

// ── Motion commands ──────────────────────────────────────────────────────────
const targets = () => runTarget === ALL ? allMotors() : [runTarget];

function startMotion(address, types, ...args) {
  clearRefusal();
  for (const id of targets()) Monitor.clearAlarms(id);
  return sendMotion(address, types, [runTarget, ...args]).then(sent => { if (!sent) setStatus(t('move.busy')); return sent; },
    e => { slog(address + ': ' + e.message); return false; });
}

// /move and /goTo turn at the maximum speed of the speed profile of the motor.
function profileProblem(ids = targets()) {
  const max = limitOf('lim-speed');
  if (max === null) return t('move.badLimit');
  for (const n of ids) {
    const profile = Monitor.motors[n - 1]?.profile;
    if (!profile) return t('move.unknown');
    if (profile.maxSpeed > max + MAX_SPEED_LSB) return t('move.tooFast', { n, v: Math.round(profile.maxSpeed), max });
  }
  return '';
}

// Why /move and /goTo are refused: said at the limit before one is tried.
function updateLimitWhy() {
  const max = limitOf('lim-speed'), over = [];
  if (max !== null) for (const n of targets()) {
    const v = Monitor.motors[n - 1]?.profile?.maxSpeed;
    if (v > max + MAX_SPEED_LSB) over.push(t('run.overLimit', { n, v: Math.round(v) }));
  }
  setText(byId('lim-why'), over.length ? t('run.limitWhy', { which: over.join(', ') }) : '');
  byId('lim-why').hidden = !over.length;
}

// Energizes the motors and releases their brakes. Nothing turns by itself, but a load can move them.
async function releaseBrake(ids) {
  for (const id of ids) await sendOsc('/activate', 'ii', [id, 1]).catch(e => slog('/activate: ' + e.message));
  Monitor._n = 0;
}

function moveBy(sign) {
  const steps = readField('move-steps');
  if (steps !== null && setProblem('move-steps', profileProblem())) startMotion('/move', 'ii', sign * steps);
}

// The way from `from` to `to` on the ring of positions. dir: '1' = up, '0' = down, 'auto' = the shorter one.
function distance(from, to, dir) {
  const up = ((to - from) % POSITIONS + POSITIONS) % POSITIONS, down = (POSITIONS - up) % POSITIONS;
  return dir === '1' ? up : dir === '0' ? down : Math.min(up, down);
}
// Why a motion to a position is not sent, or ''. way(position of the motor now, its ID) -> the number of steps.
function wayProblem(ids, way) {
  const max = limitOf('lim-move'), wrong = max === null ? t('move.badLimit') : profileProblem(ids);
  if (wrong) return wrong;
  for (const n of ids) {
    const m = Monitor.motors[n - 1];
    if (!Monitor.fresh(n) || m.position === undefined) return t('move.unknown');
    const d = way(m.position, n);
    if (d > max) return t('move.tooFar', { n, d: num(d), max: num(max) });
  }
  return '';
}
function goTo() {
  const position = readField('goto-pos');
  if (position === null) return;
  const dir = byId('goto-dir').value;
  if (!setProblem('goto-pos', wayProblem(targets(), from => distance(from, position, dir)))) return;
  if (dir === 'auto') startMotion('/goTo', 'ii', position); else startMotion('/goToDir', 'iii', +dir, position);
}

// ── Jog: /run while a button is held, then /softStop ─────────────────────────
// Every way to let go stops: releasing, leaving the button, a cancelled touch, another window or tab.
const Jog = {
  id: null, by: null, button: null,    // by: 'pointer' or 'key'

  start(button, by) {
    if (this.id !== null || runTarget === ALL) return;
    const speed = readField('jog-speed');
    if (speed === null) return;
    Object.assign(this, { id: runTarget, by, button });
    button.classList.add('is-held');
    startMotion('/run', 'if', speed * button.dataset.dir);
  },
  stop() {
    if (this.id === null) return;
    const id = this.id;
    this._clear();
    stopCommand('/softStop', id);
  },
  // Another stop command to the motor (or all) is on its way: a /softStop after it is not wanted.
  forget(motorID) { if (this.id !== null && (motorID === ALL || motorID === this.id)) this._clear(); },
  _clear() {
    const { button, by } = this;
    this.id = this.by = this.button = null;              // first: blur() below calls stop() again
    button.classList.remove('is-held');
    if (by === 'pointer') button.blur();                 // so that Space is the emergency stop again
  },

  wire(button) {
    button.addEventListener('pointerdown', e => {
      if (e.button !== 0) return;
      if (button.hasPointerCapture(e.pointerId)) button.releasePointerCapture(e.pointerId);     // a touch would not leave the button
      button.focus();
      this.start(button, 'pointer');
    });
    for (const type of ['pointerup', 'pointerleave', 'pointercancel'])
      button.addEventListener(type, () => { if (this.by === 'pointer' && this.button === button) this.stop(); });
    button.addEventListener('contextmenu', e => { e.preventDefault(); this.stop(); });
    button.addEventListener('keydown', e => {
      if (e.key !== ' ' && e.key !== 'Enter') return;
      e.preventDefault();
      if (!e.repeat) this.start(button, 'key');
    });
    button.addEventListener('keyup', e => { if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); if (this.by === 'key') this.stop(); } });
    button.addEventListener('blur', () => { if (this.button === button) this.stop(); });
  },
};
window.addEventListener('blur', () => Jog.stop());
window.addEventListener('pagehide', () => Jog.stop());
window.addEventListener('hashchange', () => Jog.stop());
document.addEventListener('visibilitychange', () => { if (document.hidden) Jog.stop(); });

// ── Commands that the board refused ──────────────────────────────────────────
const ERROR_TEXT = {
  BrakeEngaged: () => t('err.BrakeEngaged'), InServoMode: () => t('err.InServoMode'), CommandIgnored: () => t('err.CommandIgnored'),
  HomeSwActivating: () => t('err.HomeSwActivating'), LimitSwActivating: () => t('err.LimitSwActivating'), MotorNotHiZ: () => t('err.MotorNotHiZ'),
  MotorNotStopped: () => t('err.MotorNotStopped'), MotorIdNotMatch: () => t('err.MotorIdNotMatch'), ArgumentOutOfRange: () => t('err.ArgumentOutOfRange'),
  BrakeReleaseFailed: () => t('err.BrakeReleaseFailed'), BrakeEngagedOnHiZ: () => t('err.BrakeEngagedOnHiZ'), ServoModeCancelledOnHiZ: () => t('err.ServoModeCancelledOnHiZ'),
};
const NOT_AN_ANSWER = ['BrakeReleaseFailed', 'BrakeEngagedOnHiZ', 'ServoModeCancelledOnHiZ', 'GoUntilTimeout', 'ReleaseSwTimeout'];

// The board names the error and the motor, not the command: take the last one sent to that motor.
msgLog.onChange(e => {
  if (e?.dir === 'tx' && !e.error && Number.isInteger(e.args[0]))
    for (const id of motorIds(e.args[0])) lastCommand.set(id, { address: e.address, t: performance.now() });
});
onOsc(({ address, args: [error, id] }) => {
  if (address !== '/error/command') return;
  const now = performance.now(), last = lastCommand.get(id);
  const command = last && now - last.t < REFUSED_MS && !NOT_AN_ANSWER.includes(error) ? last.address : null;
  if (refusal && refusal.error === error && refusal.command === command && now - refusal.t < REFUSED_MS) refusal.ids.add(id);
  else refusal = { command, error, ids: new Set([id]), t: now };
  const ids = [...refusal.ids].sort((a, b) => a - b);
  const motors = ids.map(n => t('run.motor', { n })).join(', ');
  const el = byId('run-refused');
  setText(el.querySelector('.cds--inline-notification__title'), command ? t('refused.title', { command, motors }) : t('refused.report', { motors }));
  setText(el.querySelector('.cds--inline-notification__subtitle'), `${ERROR_TEXT[error]?.() ?? ''} (${error})`.trim());
  byId('btn-refused-brake').hidden = error !== 'BrakeEngaged';
  el.hidden = false;
});
function clearRefusal() { refusal = null; byId('run-refused').hidden = true; }
