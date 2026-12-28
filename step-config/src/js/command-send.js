// Sending any command, for the Commands tab. The `safety` of a command (spec/command_categories.yaml) decides how:
//   motion            the limits of the Test run tab are checked (there is no way around them), then sendMotion()
//   setting, report   sendOsc(), and the value is noted as "on the board, not saved". A large KVAL or TVAL asks first
//   sd_write          as Save to SD: asks, stops the motors of the test run, and sends only when they stand
//   reset             asks first
//   stop, query, debug   sendOsc()

// ── Values that the board has ────────────────────────────────────────────────
// Asks once for all motors (no polling), and resolves when the answers are in: {ID: arguments}, or null after a second.
// The answers go to the Monitor too. Answers to earlier questions come first, so they are counted off.
const ASK_MS = 1000;
async function askAll(address) {
  const reply = REPLY_OF.get(address), all = COMMAND.get(address).args.length > 0;
  let skip = pendingReplies(reply), left = all ? gate.numMotors : 1, off, timer;
  const got = {};
  const done = new Promise(res => {
    timer = setTimeout(() => res(null), ASK_MS);
    off = onOsc(({ address: a, args }) => {
      if (a !== reply || skip-- > 0) return;
      got[args[0]] = args;
      if (--left <= 0) res(got);
    });
  });
  try { return await sendOsc(address, all ? 'i' : '', all ? [ALL] : [], { quiet: true }) ? await done : null; }
  catch (e) { slog(address + ': ' + e.message); return null; }
  finally { off(); clearTimeout(timer); }
}
// What the curve and the limits need. The Test run tab polls it, but only while it is shown.
async function readMotors() {
  const got = await Promise.all(['/getSpeedProfile', '/getMicrostepMode', '/getMinSpeed', '/getLowSpeedOptimizeThreshold', '/getPositionList'].map(askAll));
  followStepMode();
  return got.every(Boolean);
}

// ── Arguments ────────────────────────────────────────────────────────────────
const isCombined = cmd => cmd.address.startsWith('/combine/');
const baseAddress = cmd => cmd.address.replace('/combine', '');
const isMotorArg = arg => arg.all !== undefined;
const boardKey = () => gate.state !== 'ready' ? null : isL6470Board() ? 'STEP800' : 'STEP400';
const perBoard = v => v && typeof v === 'object' && !Array.isArray(v);
const TYPE_TAG = { int: 'i', float: 'f', bool: 'i', string: 's' };

// Ranges that the specification does not give as a range, because the board does not refuse what is outside.
const SPEED_RAW_MAX = 0xFFFFF, SPEED_RAW_LSB = 2 ** -28 / TICK;            // SPEED register: 20 bits, 0.0149 step/s
const MORE_RANGES = { '/move step': [-MOVE_MAX, MOVE_MAX], '/runRaw speed': [-SPEED_RAW_MAX, SPEED_RAW_MAX], '/goUntilRaw speed': [-SPEED_RAW_MAX, SPEED_RAW_MAX],
  '/setMark MARK': [POSITION_MIN, POSITION_MAX], '/setServoParam kP': [0, null], '/setServoParam kI': [0, null], '/setServoParam kD': [0, null] };
// Without a board: the range that covers both.
function argRange(cmd, arg) {
  const range = arg.range ?? MORE_RANGES[`${baseAddress(cmd)} ${arg.name}`] ?? [null, null];
  if (!perBoard(range)) return range;
  const all = Object.values(range);
  return range[boardKey()] ?? [Math.min(...all.map(r => r[0])), Math.max(...all.map(r => r[1]))];
}

// What a field starts with: the default of the board; where there is none, something small.
const RAW_VALUES = { acc: ['acc', '/setAcc', 'acc'], dec: ['dec', '/setDec', 'dec'], maxSpeed: ['maxSpeed', '/setMaxSpeed', 'maxSpeed'],
  minSpeed: ['minSpeed', '/setMinSpeed', 'minSpeed'], fullstepSpeed: ['fullStepSpeed', '/setFullstepSpeed', 'fullstepSpeed'] };
const FIRST_VALUE = { '/run speed': 200, '/runRaw speed': Math.round(200 / SPEED_RAW_LSB), '/goUntil speed': 50, '/goUntilRaw speed': Math.round(50 / SPEED_RAW_LSB), '/move step': 200 };
function firstValue(cmd, arg) {
  if (isMotorArg(arg)) return arg.name === 'motorID2' ? 2 : 1;
  const d = perBoard(arg.default) ? arg.default[boardKey() ?? 'STEP400'] : arg.default;
  if (d !== undefined) return d;
  const known = FIRST_VALUE[`${baseAddress(cmd)} ${arg.name}`];
  if (known !== undefined) return known;
  if (isRawProfile(cmd)) { const [key, address, name] = RAW_VALUES[arg.name]; return REGISTERS[key].code(oscArg(address, name).default, isL6470Board()); }
  return arg.type === 'string' ? '' : arg.type === 'bool' ? true : 0;
}
const isRawProfile = cmd => cmd.category === 'speed_profile' && cmd.address.endsWith('Raw') && cmd.safety === 'setting';

// What is wrong with an entry (a text), or ''. The limits of the test run count for speeds and steps.
function argProblem(cmd, arg, raw) {
  if (arg.type === 'bool' || isMotorArg(arg) || arg.values) return '';
  if (arg.type === 'string') return raw.includes('\0') ? t('cmd.badText') : '';
  const [min, max] = argRange(cmd, arg);
  const wrong = numberProblem(raw, min ?? (arg.type === 'int' ? -(2 ** 31) : null), max ?? (arg.type === 'int' ? 2 ** 31 - 1 : null), arg.type === 'int');
  if (wrong || cmd.safety !== 'motion') return wrong;
  const id = arg.name === 'speed' ? 'lim-speed' : arg.name === 'step' ? 'lim-move' : null;
  if (!id) return '';
  const limit = limitOf(id), v = Math.abs(Number(raw)) * (arg.type === 'int' && id === 'lim-speed' ? SPEED_RAW_LSB : 1);
  return limit === null ? t('move.badLimit') : v > limit ? t('move.aboveLimit', { v: arg.type === 'int' && id === 'lim-speed' ? `${raw.trim()} (${v.toFixed(1)} step/s)` : raw.trim(), max: limit }) : '';
}

// The motors that a command is for.
function commandMotors(cmd, args) {
  if (!cmd.args.length || !isMotorArg(cmd.args[0])) return allMotors();
  return [...new Set((isCombined(cmd) ? args.slice(0, 2) : args.slice(0, 1)).flatMap(motorIds))];
}

// ── Before a motion ──────────────────────────────────────────────────────────
// Why it is not sent, or ''. The same rules as in the Test run tab: what turns at the speed of the speed profile, and how
// far it goes, is known only with values of the board, so they are read once now.
async function motionProblem(cmd, args, ids) {
  const address = baseAddress(cmd), last = args.at(-1);
  if (address === '/homing') {
    const max = limitOf('lim-speed'), speeds = await askAll('/getHomingSpeed');
    if (max === null) return t('move.badLimit');
    if (!speeds) return t('move.unknown');
    const n = ids.find(id => !(speeds[id]?.[1] <= max));
    return n ? t('cmd.homingTooFast', { n, v: speeds[n]?.[1], max }) : '';
  }
  const shorter = to => from => distance(from, to, 'auto');
  const way = {
    '/move': () => () => 0,                             // checked in the field
    '/goTo': () => shorter(last), '/goHome': () => shorter(0),
    '/goToDir': () => from => distance(from, last, args.at(-2) ? '1' : '0'),
    '/goMark': marks => (from, n) => distance(from, marks[n][1], 'auto'),
    '/setTargetPosition': () => from => Math.abs(last - from),
    '/setTargetPositionList': () => (from, n) => Math.abs(args[n - 1] - from),
  }[address];
  if (!way) return '';
  const [known, marks] = await Promise.all([readMotors(), address === '/goMark' ? askAll('/getMark') : {}]);
  return known && marks ? wayProblem(ids, way(marks)) : t('move.unknown');
}

// ── After a setting ──────────────────────────────────────────────────────────
// In the settings of the board, what a raw value becomes (rawSpeed.h of the firmware).
const RAW_TO_SETTING = { acc: n => REGISTERS.acc.value(n), dec: n => REGISTERS.dec.value(n), maxSpeed: n => REGISTERS.maxSpeed.value(n),
  minSpeed: n => (n + 0.5) * MIN_SPEED_LSB, fullStepSpeed: n => (n + 1) * SPEED_LSB };
const INTERVAL = 'alarmAndReport.reportPositionInterval', LIST_INTERVAL = 'alarmAndReport.reportPositionListInterval';

// The settings that a command changes: [[key, value], …]
function changedSettings(cmd, args) {
  const list = cmd.args.flatMap((arg, i) => {
    if (isRawProfile(cmd) && !isMotorArg(arg)) { const [key] = RAW_VALUES[arg.name]; return [['speedProfile.' + key, RAW_TO_SETTING[key](args[i])]]; }
    return arg.setting ? [[arg.setting, args[i]]] : [];
  });
  if (cmd.address === '/setCurrentMode' || cmd.address === '/setVoltageMode') list.push([MODE, cmd.address === '/setCurrentMode']);
  // One kind of position report switches off the other.
  if (cmd.address === '/setPositionReportInterval' && args[1] > 0) list.push([LIST_INTERVAL, 0]);
  if (cmd.address === '/setPositionListReportInterval' && args[0] > 0) list.push([INTERVAL, 0]);
  return list;
}

// Notes them for the Config tab and the Test run tab as "on the board, not saved". -> a function that takes the notes of
// one motor back (undefined: of all), for when the board refuses the command.
function noteSettings(cmd, args, ids) {
  const undo = [];
  const put = (map, key, v) => { const had = map.has(key), old = map.get(key); map.set(key, v); return () => { if (had) map.set(key, old); else map.delete(key); }; };
  for (const [setting, value] of changedSettings(cmd, args)) for (const n of ids) {
    undo.push([n, configFields.noteSent(setting, n, value)]);
    const f = RUN_VALUES.find(x => x.setting === setting);
    if (f) undo.push([n, put(sentValues, `${n}/${f.key}`, value)]);
    if (setting === MODE) {
      const before = Monitor.currentMode[n - 1];
      Monitor.currentMode[n - 1] = value;
      undo.push([n, put(sentValues, `${n}/mode`, value)], [n, () => { Monitor.currentMode[n - 1] = before; }]);
    }
  }
  return id => { for (const [n, f] of undo.splice(0).reverse()) if (id === undefined || id === n) f(); else undo.push([n, f]); };
}

// A large raise of KVAL or TVAL asks, as in the Test run tab: about the motor where it is the largest. False: do not send.
async function mayRaise(cmd, args, ids) {
  const fields = cmd.args.map((arg, i) => [RUN_VALUES.find(f => f.setting && f.setting === arg.setting && f.part !== 'speed'), args[i]]).filter(([f]) => f);
  if (!fields.length) return true;
  if (!await askAll(fields[0][0].ask)) { setStatus(t('val.unknown')); return false; }
  const raises = ids.flatMap(n => fields.map(([f, v]) => ({ f, n, v, board: boardCode(f, n), saved: savedOnCard(f, n) })))
    .filter(r => isBigRaise(r.f.part, r.v, r.board, r.saved)).sort((a, b) => b.v / b.board - a.v / a.board);
  const r = raises[0];
  return !r || askRaise(r.f.part, r.n, labelOf(r.f), r.v, r.board, r.saved);
}

// ── Answers ──────────────────────────────────────────────────────────────────
const REPLY_WAIT_MS = 1000;
let stopWatching = null;

// Collects what the board answers to a command that is about to be sent. show(messages, done) is called with each one and at
// the end: when all answers are there, or after ms. An error is {address, args, error: true}.
function watchReplies(cmd, args, ids, show, { ms = REPLY_WAIT_MS, onError = () => {} } = {}) {
  stopWatching?.();
  const answers = [...cmd.response.map(r => r.message), ...(cmd.safety === 'report' ? [] : cmd.notifies ?? [])], messages = [];
  let left = REPLY_OF.has(cmd.address) ? (args[0] === ALL && cmd.args[0] && isMotorArg(cmd.args[0]) ? ids.length : 1) : cmd.safety === 'sd_write' ? 1 : Infinity;
  return new Promise(resolve => {
    const add = m => { messages.push(m); left--; if (left <= 0) end(); else show(messages, false); };
    const off = onOsc((msg, kind) => {
      const { address, args: got } = msg;
      if (address === '/error/osc') { onError(); add({ ...msg, error: true }); }
      else if (address === '/error/command') {
        const late = NOT_AN_ANSWER.includes(got[0]) && !(cmd.address === '/activate' && got[0] === 'BrakeReleaseFailed');
        if (late || !(ids.includes(got[1]) || got[1] === ALL || got[0] === 'MotorIdNotMatch')) return;
        onError(got[1] === ALL ? undefined : got[1]);
        add({ ...msg, error: true });
      } else if (kind !== 'quiet' && answers.includes(address) && (!isMotorArg(OSC_COMMANDS.messages[address].args[0] ?? {}) || ids.includes(got[0])))
        add({ ...msg, error: address.startsWith('/error/') });
    });
    const offGate = onGateChange(() => end());
    const timer = setTimeout(() => end(), ms);
    function end(silent = false) {
      off(); offGate(); clearTimeout(timer);
      if (stopWatching === cancel) stopWatching = null;
      if (!silent) show(messages, true);
      resolve(messages);
    }
    const cancel = () => end(true);
    stopWatching = cancel;
  });
}

// ── The commands that ask first ──────────────────────────────────────────────
const SAVE_WAIT_MS = 15000;
// -> the messages of the board, or null when nothing was sent.
async function saveOnBoard(cmd, show) {
  if (isSaving) return null;
  if (!await confirmDialog(sessionMoves() ? t('cmd.saveRunning') : t('cmd.save'), { ok: sessionMoves() ? t('save.stop') : t('cmd.saveOk') })) return null;
  if (isSaving || gate.state !== 'ready') return null;
  isSaving = true;                                       // from here on no motion starts
  try {
    if (!await stopToSave()) return null;
    setStatus('Saving…');
    const answer = watchReplies(cmd, [], allMotors(), show, { ms: SAVE_WAIT_MS });
    if (!await sendOsc(cmd.address)) return null;
    const messages = await answer;
    const ok = messages.some(m => !m.error);
    if (ok) configFields.sentIsSaved();
    setStatus(ok ? '✓ ' + t('cmd.savedStatus') : 'Save failed');
    return messages;
  } finally { isSaving = false; }
}

// `confirm: brake`: asks when the brake of one of the motors is enabled, and also when that cannot be read. The board
// itself says -1 for a motor without one (/getBrakeStatus, as in the Test run tab), so it is asked now.
async function mayRelease(ids) {
  if (gate.hasBrake === false) return true;              // a board without the brake output
  const status = await askAll('/getBrakeStatus');
  const braked = ids.filter(n => status?.[n]?.[1] !== -1);
  if (!braked.length) return true;
  const n = braked.join(', ');
  return confirmDialog(braked.length === 1 ? t('cmd.free', { n }) : t('cmd.freeMany', { n }), { ok: t('cmd.freeOk'), danger: true, safe: true });
}

// Sends a command with checked arguments. view: {show(messages, done), problem(text), sent()}.
async function sendCommand(cmd, types, args, view) {
  const ids = commandMotors(cmd, args), show = view.show;
  if (cmd.safety === 'sd_write') return saveOnBoard(cmd, show);
  if (cmd.address === '/resetDevice') return askReboot(t('cmd.resetDevice'), () => sendOsc(cmd.address));
  if (cmd.address === '/resetMotorDriver' && !await confirmDialog(t('cmd.resetDriver'), { ok: t('cmd.resetOk'), danger: true })) return;
  const moves = cmd.safety === 'motion' && !(cmd.address === '/enableServoMode' && !args[1]);      // 0 stops the motor
  if (moves) {
    const problem = await motionProblem(cmd, args, ids);
    if (problem) return view.problem(problem);
  }
  if (!await mayRaise(cmd, args, ids)) return;
  if (cmd.confirm === 'brake' && !await mayRelease(ids)) return;
  if (gate.state !== 'ready' || isSaving || !view.stillThere()) return;
  if (moves) for (const n of ids) Monitor.clearAlarms(n);
  const takeBack = noteSettings(cmd, args, ids);
  watchReplies(cmd, args, ids, show, { onError: takeBack });
  const sent = moves ? await sendMotion(cmd.address, types, args, ids) : await sendOsc(cmd.address, types, args);
  if (!sent) { stopWatching?.(); takeBack(); return view.problem(t('move.busy')); }
  view.sent();
  if (['setting', 'reset'].includes(cmd.safety)) {       // the other tabs show the new values
    readMotors();
    for (const a of ['/getKval', '/getFullstepSpeed', ...(isL6470Board() ? [] : ['/getTval'])]) askAll(a);
  }
}
