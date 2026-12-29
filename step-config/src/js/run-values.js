// The speed profile and the motor drive in the Test run tab: one field per value. The field shows what the board runs
// with (polled) until something else is typed; Enter or leaving the field sends it. The colours of runDirty:
//   edited    typed, not sent           applied   sent to the board, but not what is saved: a restart takes it back
// "Saved" is what the Config tab has (configFields). Values are compared as the driver holds them, because it rounds:
// 650 step/s and the 656.13 that is read back are the same register value.

const plain = { code: v => Math.round(v), show: n => n };
const tvalMa = n => (n + 1) * 78.125;                    // the same formula as TVAL_OPTS
// KVAL and TVAL: a value above RAISE_FACTOR times the larger one of the running and the saved value asks first. The spec
// names no value to be careful with, and what is right differs much between motors, so only the ratio counts. If both are 0:
// above these values.
const RAISE_FACTOR = 1.5, RAISE_FROM_0 = { kval: 16, tval: 4 };
function isBigRaise(part, v, board, saved = 0) {
  const base = Math.max(board, saved);
  return part in RAISE_FROM_0 && v > (base ? RAISE_FACTOR * base : RAISE_FROM_0[part]);
}
// The question for it. name: 'KVAL run'. True: go on.
function askRaise(part, n, name, v, board, saved = 0) {
  const inWords = n => part === 'tval' ? `${n} (${fmtMa(tvalMa(n))} mA)` : String(n);
  const x = (v / (board || saved)).toFixed(1);
  const ratio = board ? ' ' + t('val.times', { x }) : saved ? ' ' + t('val.timesSaved', { x }) : '';
  return confirmDialog(t(part === 'tval' ? 'val.raiseTval' : 'val.raiseKval', { n, name, from: inWords(board), to: inWords(v), ratio }),
    { ok: t('val.raise'), danger: true, safe: true });
}

// part: section of the panel. command, arg: where the range, the unit, the timing and the key of the configuration file
// (`setting`) come from. ask: reads it back. of(m): the value in Monitor.motors[n].
const profileValue = key => ({ part: 'speed', key, command: '/setSpeedProfile', arg: key, ask: '/getSpeedProfile', of: m => m.profile?.[key], reg: REGISTERS[key] });
const driveValues = (part, name) => ['hold', 'run', 'acc', 'dec'].map((p, i) => ({
  part, key: part + p[0].toUpperCase() + p.slice(1), command: `/set${p[0].toUpperCase() + p.slice(1)}${name}`, arg: p + name.toUpperCase(),
  ask: '/get' + name, of: m => m[part]?.[i], reg: plain, int: true }));
const RUN_VALUES = [
  profileValue('maxSpeed'), profileValue('acc'), profileValue('dec'),
  { part: 'speed', key: 'minSpeed', command: '/setMinSpeed', arg: 'minSpeed', ask: '/getMinSpeed', of: m => m.minSpeed, reg: REGISTERS.minSpeed },
  { part: 'speed', key: 'fullStepSpeed', command: '/setFullstepSpeed', arg: 'fullstepSpeed', ask: '/getFullstepSpeed', of: m => m.fullStepSpeed, reg: REGISTERS.fullStepSpeed },
  ...driveValues('kval', 'Kval'), ...driveValues('tval', 'Tval'),
];
for (const f of RUN_VALUES) {
  f.spec = oscArg(f.command, f.arg);
  f.setting = f.spec.setting;
  f.timing = OSC_COMMANDS.commands.find(c => c.address === f.command).timing;
}
const valueField = key => RUN_VALUES.find(f => f.key === key);
const VALUE_PARTS = { speed: ['speed'], drive: ['kval', 'tval'] };       // the two sections of the panel
const MODE = 'driverSettings.isCurrentMode';

const runDirty = new DirtyTracker();                     // key: '2/acc'. Holds register values, or the text of a wrong entry
const typed = new Map();                                 // '2/acc' -> the text in the field, not sent
const sentValues = new Map();                            // '2/acc' -> the value this page sent, while the board runs with it
const sending = new Set();                               // '2/acc' while it waits for the answer

const rangeOf = f => Array.isArray(f.spec.range) ? f.spec.range : f.spec.range[isL6470Board() ? 'STEP800' : 'STEP400'];
const codeOf = (f, v) => v === undefined ? undefined : f.reg.code(v, isL6470Board());
const boardCode = (f, n) => { const m = Monitor.motors[n - 1]; return m && codeOf(f, f.of(m)); };
const savedCode = (f, n) => codeOf(f, configFields.value(f.setting, n));
const savedOnCard = (f, n) => configFields.saved(f.setting, n);          // without what was only typed in the Config tab
// The value in words: the one that was sent or saved, if the board makes the register value of it that it has.
function exactValue(f, n) {
  const code = boardCode(f, n);
  return [sentValues.get(`${n}/${f.key}`), configFields.value(f.setting, n)].find(v => codeOf(f, v) === code) ?? f.reg.show(code);
}
const withUnit = (f, v) => f.part === 'tval' ? `${v} (${fmtMa(tvalMa(v))} mA)` : v + (f.spec.unit ? ' ' + unitText(f.spec.unit) : '');
const unitText = u => u === 'step/s/s' ? 'step/s²' : u;
const labelOf = f => t('val.' + f.key);

// ── The page ─────────────────────────────────────────────────────────────────
// A lock beside a control that cannot be used now; its hint says why (see .lock in app.js). setLock() fills it.
const lockHtml = (name, more = '') => `<button type="button" class="tip lock" title="" aria-label="${t('val.locked', { name })}" aria-expanded="false" ${more}>${iconHtml('lock')}</button>`;
function setLock(lock, why) {
  if (lock === openTip && (!why || byId('tip-box').textContent !== why)) closeTip();
  if (lock !== openTip) lock.title = why;
}
const valueHtml = f => `<div class="run-val" data-val="${f.key}">
    <div class="val-label"><label for="rv-${f.key}">${labelOf(f)}</label>${tipHtml('-', labelOf(f))}</div>
    <div class="fld-ctl lockable"><input type="number" step="any" id="rv-${f.key}" class="cds--text-input cds--text-input--sm cds--layout--size-sm mono" aria-describedby="rv-${f.key}-note">
      <button type="button" class="fld-undo" aria-label="${t('val.undo')}">${iconHtml('reset')}</button>${lockHtml(labelOf(f), 'hidden')}</div>
    <div class="val-note" id="rv-${f.key}-note"><div class="val-line"><span class="val-tag" hidden></span><span class="val-ma"></span></div>
      <div class="val-line"><span class="val-saved"></span><button type="button" class="val-reflect" aria-label="${t('val.reflectName', { name: labelOf(f) })}">${t('val.reflect')}</button></div>
      <div class="fld-err" role="alert"></div></div></div>`;
const valueSection = (name, inner) => `<section class="run-values" data-part="${name}" aria-labelledby="${name}-title">
  <div class="val-head"><h2 class="cds--type-heading-02" id="${name}-title">${t('val.' + name)}</h2><span class="cds--tag cds--tag--sm cds--tag--blue val-count" role="status" hidden></span>
    ${runButton('btn-reflect-' + name, t('val.reflectAll'), 'tertiary', 'hidden')}</div>${inner}</section>`;
const valueFields = part => `<div class="val-grid" data-fields="${part}">${RUN_VALUES.filter(f => f.part === part).map(valueHtml).join('')}</div>`;

function valuesHtml() {
  return `<p id="val-one" class="run-note" hidden>${t('val.oneMotor')}</p><div id="run-values">` +
    valueSection('speed', valueFields('speed') + curveHtml()) +
    valueSection('drive', `<div id="drive-mode"><span id="mode-now"></span><span class="val-tag is-applied" id="mode-applied">${t('val.applied')}</span>
      <span class="lockable">${runButton('btn-mode', '', 'tertiary')}${lockHtml(t('mode.name'))}</span>${runButton('btn-mode-hiz', t('mode.release'), 'secondary')}
      <span class="run-note" id="mode-note"><span id="mode-saved"></span>${tipHtml(t('mode.savedTip'), t('mode.name'))}</span></div>` + valueFields('kval') + valueFields('tval')) + '</div>';
}

function wireValues() {
  const box = byId('run-values');
  const fieldAt = e => { const el = e.target.closest('[data-val]'); return el && valueField(el.dataset.val); };
  box.addEventListener('input', e => {
    const f = fieldAt(e);
    if (!f) return;
    typed.set(`${runTarget}/${f.key}`, e.target.value);
    showValueProblem(f, '');
    updateValues();
    drawCurve();
  });
  box.addEventListener('change', e => { const f = fieldAt(e); if (f) commitValue(f, runTarget); });       // Enter, or the field was left
  box.addEventListener('keydown', e => {                 // Enter also for a value that was typed before and not taken
    const f = e.key === 'Enter' && e.target.matches('input[type=number]') && fieldAt(e);
    if (!f) return;
    e.preventDefault();                                  // or the same key press would answer the question that comes up
    commitValue(f, runTarget);
  });
  box.addEventListener('click', e => {
    const f = fieldAt(e);
    if (f && e.target.closest('.fld-undo')) backToSaved(f, runTarget);
    if (f && e.target.closest('.val-reflect')) reflect([f], runTarget);
  });
  for (const [name, parts] of Object.entries(VALUE_PARTS))
    byId('btn-reflect-' + name).addEventListener('click', () => reflect(RUN_VALUES.filter(f => parts.includes(f.part) && canReflect(f, runTarget)), runTarget));
  byId('btn-mode').addEventListener('click', () => switchMode(runTarget));
  byId('btn-mode-hiz').addEventListener('click', () => stopCommand('/softHiZ', runTarget));
}

// Another motor was chosen. What was typed for a motor and not sent stays in `typed`, and is shown when it is back.
function showValuesOf(id) {
  byId('val-one').hidden = id !== ALL;
  byId('run-values').hidden = id === ALL;
  for (const f of RUN_VALUES) showValueProblem(f, '');
}

// ── State ────────────────────────────────────────────────────────────────────
// Why the board would refuse the value now, or ''.
function whyNot(f, n) {
  const m = Monitor.motors[n - 1];
  if (!Monitor.fresh(n) || !m?.status || f.of(m) === undefined) return t('val.unknown');
  if (f.key === 'minSpeed' && m.lowSpeedOpt) return t('val.lowSpeedOpt');
  // The maximum speed can always be changed, with /setMaxSpeed: see commitValue().
  const timing = f.key === 'maxSpeed' ? 'always' : f.timing;
  if (timing === 'stopped' && m.status.motion) return t('val.stopFirst');
  if (timing === 'hiz' && !m.status.hiz) return t('val.hizFirst');
  return '';
}

function entryProblem(f, raw) { const [min, max] = rangeOf(f); return numberProblem(raw, min, max, !!f.int); }

// Brings runDirty up to date with the board, the Config tab and what was typed.
function trackValue(f, n) {
  const key = `${n}/${f.key}`, board = boardCode(f, n);
  if (board === undefined) return 'clean';
  if (sentValues.has(key) && !sending.has(key) && codeOf(f, sentValues.get(key)) !== board) sentValues.delete(key);      // changed by another host, or restarted
  const raw = typed.get(key);
  let now = board;
  if (raw !== undefined) now = entryProblem(f, raw) ? raw : codeOf(f, Number(raw));
  // Not sent from here: nothing of this page is lost, whatever is saved.
  const saved = sentValues.has(key) ? codeOf(f, configFields.saved(f.setting, n)) ?? board : board;
  runDirty.put(key, saved, board, now);
  return runDirty.state(key);
}
function trackMode(n) {
  const key = `${n}/mode`, now = Monitor.currentMode[n - 1];
  if (now === undefined) return 'clean';
  if (sentValues.has(key) && sentValues.get(key) !== now) sentValues.delete(key);
  runDirty.put(key, sentValues.has(key) ? configFields.saved(MODE, n) ?? now : now, now, now);
  return runDirty.state(key);
}

const isApplied = (f, n) => trackValue(f, n) === 'applied' || (typed.has(`${n}/${f.key}`) && runDirty.has(`${n}/${f.key}`) && sentValues.has(`${n}/${f.key}`) &&
  boardCode(f, n) !== codeOf(f, configFields.saved(f.setting, n)));
const canReflect = (f, n) => !!f.setting && configFields.value(f.setting, n) !== undefined && isApplied(f, n) && savedCode(f, n) !== boardCode(f, n);

// The question before the connection, the board or the page goes, or '': values that run on the board and are neither
// saved nor in the Config tab (which asks about its own changes).
function appliedNote() {
  if (gate.state !== 'ready') return '';
  let count = 0;
  for (const key of sentValues.keys()) {
    const [n, name] = key.split('/'), f = valueField(name);
    if (f ? canReflect(f, +n) : trackMode(+n) === 'applied' && configFields.value(MODE, +n) !== Monitor.currentMode[n - 1]) count++;
  }
  return count ? t(count === 1 ? 'val.lostOne' : 'val.lost', { count }) : '';
}
// The board restarts.
function forgetApplied() { sentValues.clear(); configFields.sent.clear(); }

let valuesOnBoard = null;                                // the board whose values are in `typed`
function updateValues() {
  if (gate.state !== valuesOnBoard) { valuesOnBoard = gate.state; typed.clear(); }
  if (gate.state !== 'ready' || runTarget === ALL || !byId('run-values') || byId('pane-testrun').hidden) return;
  const n = runTarget, mode = isL6470Board() ? false : Monitor.currentMode[n - 1];
  for (const part of ['kval', 'tval'])
    document.querySelector(`[data-fields=${part}]`).hidden = part === 'tval' ? isL6470Board() || mode === false : mode === true;
  for (const f of RUN_VALUES) if (!(f.part === 'tval' && isL6470Board())) updateValue(f, n);
  for (const [name, parts] of Object.entries(VALUE_PARTS)) {
    const fields = RUN_VALUES.filter(f => parts.includes(f.part));
    const count = fields.filter(f => isApplied(f, n)).length + (name === 'drive' && !isL6470Board() && trackMode(n) === 'applied' ? 1 : 0);
    const tag = document.querySelector(`[data-part=${name}] .val-count`);
    setText(tag, t('val.count', { count }));
    tag.hidden = !count;
    byId('btn-reflect-' + name).hidden = !fields.some(f => canReflect(f, n));
  }
  updateMode(n, mode);
}

function updateValue(f, n) {
  const el = document.querySelector(`[data-val=${f.key}]`), input = byId('rv-' + f.key), key = `${n}/${f.key}`;
  const $ = cls => el.querySelector(cls);
  const state = trackValue(f, n), board = boardCode(f, n), raw = typed.get(key), known = board !== undefined;
  const form = configFields.value(f.setting, n), formCode = codeOf(f, form);
  const text = raw ?? (known ? String(f.reg.show(board)) : '');
  if (input.value !== text && (raw === undefined || document.activeElement !== input)) input.value = text;
  const why = whyNot(f, n);
  input.disabled = !!why && !sending.has(key);
  setLock($('.lock'), why);
  $('.lock').hidden = !input.disabled;

  const applied = state !== 'edited' && isApplied(f, n);
  el.classList.toggle('is-edited', state === 'edited');
  el.classList.toggle('is-applied', applied);
  const tag = $('.val-tag');
  tag.hidden = state === 'clean';
  setText(tag, state === 'edited' ? t('val.edited') : t('val.applied'));
  setText($('.val-ma'), f.part === 'tval' && text !== '' && !entryProblem(f, text) ? fmtMa(tvalMa(+text)) + ' mA' : '');
  const differs = known && form !== undefined && formCode !== board;
  const notSaved = form !== undefined && codeOf(f, configFields.saved(f.setting, n)) !== formCode;
  setText($('.val-saved'), differs ? t('val.saved', { v: form }) : applied && notSaved ? t('val.inConfig') : '');
  if (!$('.fld-err').dataset.keep) showValueProblem(f, raw === undefined ? '' : entryProblem(f, raw));

  const undo = $('.fld-undo');
  undo.hidden = input.disabled;                          // the lock is in its place
  const canUndo = form !== undefined && !why && (formCode !== board || state === 'edited');
  keepPlace(undo, canUndo);
  if (canUndo) undo.title = t('val.undoTo', { v: form });
  keepPlace($('.val-reflect'), canReflect(f, n));

  const [min, max] = rangeOf(f), tip = $('.tip');
  if (tip !== openTip) tip.title = t('val.tip', { what: t('val.' + f.key + 'Tip'), board: known ? withUnit(f, f.reg.show(board)) : '—',
    saved: form === undefined ? t('val.notRead') : withUnit(f, form) + (notSaved ? ' ' + t('val.formOnly') : ''), min, max, unit: f.spec.unit ? unitText(f.spec.unit) : t('val.noUnit') });
}

// keep: stays until the next entry (an answer of the board, not of the check of the entry).
function showValueProblem(f, problem, keep = false) {
  const err = document.querySelector(`[data-val=${f.key}] .fld-err`), input = byId('rv-' + f.key);
  setText(err, problem);
  if (keep) err.dataset.keep = '1'; else delete err.dataset.keep;
  if (problem && !keep) input.setAttribute('aria-invalid', 'true'); else input.removeAttribute('aria-invalid');
}

function updateMode(n, mode) {
  byId('drive-mode').hidden = isL6470Board();
  if (isL6470Board()) return;
  const m = Monitor.motors[n - 1], known = Monitor.fresh(n) && m?.status, hiz = known && m.status.hiz;
  setText(byId('mode-now'), mode === undefined ? t('mode.unknown') : mode ? t('mode.current') : t('mode.voltage'));
  keepPlace(byId('mode-applied'), trackMode(n) === 'applied');
  setText(byId('btn-mode'), mode ? t('mode.toVoltage') : t('mode.toCurrent'));
  byId('btn-mode').disabled = mode === undefined || !hiz || sending.has(`${n}/mode`);
  const lock = document.querySelector('#drive-mode .lock'), why = known && !hiz ? t('val.hizFirst') : '';
  setLock(lock, why);
  keepPlace(lock, !!why);
  keepPlace(byId('btn-mode-hiz'), known && !hiz);
  const saved = configFields.value(MODE, n);
  const differs = mode !== undefined && saved !== undefined && saved !== mode;
  setText(byId('mode-saved'), t('mode.saved', { mode: saved ? t('mode.current') : t('mode.voltage') }));
  keepPlace(byId('mode-note'), differs);
}

// ── To the board ─────────────────────────────────────────────────────────────
// Sends a setting to one motor and waits until the board has worked it off, which is when it has answered the question
// that follows (the firmware does one frame after the other). -> '' or the error the board named. Answers to
// earlier questions of the polling come first, so they are counted off.
const APPLY_MS = 1500;
async function sendSetting(n, address, types, args, ask) {
  const reply = REPLY_OF.get(ask);
  let skip = pendingReplies(reply);
  let error = '', off, timer;
  const answered = new Promise(done => {
    timer = setTimeout(() => done(false), APPLY_MS);
    off = onOsc(({ address: a, args: b }) => {
      if (a === '/error/command' && b[1] === n && !NOT_AN_ANSWER.includes(b[0])) error = String(b[0]);
      else if (a === reply && skip-- <= 0) done(true);
    });
  });
  try {
    if (isSaving || intentionalClose || !await sendOsc(address, types, args)) return 'not sent';
    await sendOsc(ask, 'i', [n], { quiet: true });
    return await answered ? error : 'no answer';
  } catch (e) {
    slog(address + ': ' + e.message);
    return 'not sent';
  } finally { off(); clearTimeout(timer); }
}
const applyProblem = (error, address) => error === 'not sent' ? t('val.notSent') : error === 'no answer' ? t('val.noAnswer') : t('val.refused', { why: errorText(error, address) });

async function commitValue(f, n) {
  const key = `${n}/${f.key}`, raw = typed.get(key);
  if (raw === undefined || sending.has(key)) return;
  if (entryProblem(f, raw)) return updateValues();       // stays in the field, with what is wrong
  if (runTarget === n) showValueProblem(f, '');
  let v = Number(raw);
  const board = boardCode(f, n), code = codeOf(f, v);
  if (code === board) { typed.delete(key); return updateValues(); }
  if (whyNot(f, n)) return updateValues();
  if (savedCode(f, n) === code) v = configFields.value(f.setting, n);      // 1000, not the 1004.08 the driver makes of it
  sending.add(key);
  try {
    const saved = savedOnCard(f, n);
    if (isBigRaise(f.part, v, board, saved) && !await askRaise(f.part, n, labelOf(f), v, board, saved)) {
      typed.delete(key);
      return;
    }
    if (typed.get(key) !== raw || gate.state !== 'ready') return;
    let error;
    if (f.part === 'speed' && f.command === '/setSpeedProfile') {
      // All three in one command, the other two as they are. While the motor turns the board takes only the maximum speed.
      const all = ['acc', 'dec', 'maxSpeed'].map(k => k === f.key ? v : exactValue(valueField(k), n));
      error = f.key === 'maxSpeed' && Monitor.motors[n - 1].status?.motion
        ? await sendSetting(n, '/setMaxSpeed', 'if', [n, v], f.ask) : await sendSetting(n, f.command, 'ifff', [n, ...all], f.ask);
    } else error = await sendSetting(n, f.command, f.int ? 'ii' : 'if', [n, v], f.ask);
    if (gate.state !== 'ready') return;
    if (error) { if (runTarget === n) showValueProblem(f, applyProblem(error, f.command), true); return; }
    sentValues.set(key, v);
    configFields.noteSent(f.setting, n, v);
    if (typed.get(key) === raw) typed.delete(key);       // else something else was typed in the meantime
  } finally {
    sending.delete(key);
    Monitor._n = 0;
    updateValues();
    drawCurve();
  }
}

function backToSaved(f, n) {
  const v = configFields.value(f.setting, n);
  if (v === undefined) return;
  typed.set(`${n}/${f.key}`, String(v));
  byId('rv-' + f.key).value = v;
  byId('rv-' + f.key).focus();                           // the button that had the focus goes away
  return commitValue(f, n);
}

async function switchMode(n) {
  const to = !Monitor.currentMode[n - 1], key = `${n}/mode`;
  if (sending.has(key)) return;
  sending.add(key);
  updateValues();
  const error = await sendSetting(n, to ? '/setCurrentMode' : '/setVoltageMode', 'i', [n], '/getMicrostepMode');
  sending.delete(key);
  if (gate.state !== 'ready') return;
  if (error) setStatus(applyProblem(error, to ? '/setCurrentMode' : '/setVoltageMode'));
  else {
    Monitor.currentMode[n - 1] = to;
    sentValues.set(key, to);
    configFields.noteSent(MODE, n, to);
    Monitor._n = 0;
  }
  updateValues();
}

// ── To the Config tab ────────────────────────────────────────────────────────
function reflect(fields, n) {
  const done = [], problems = [];
  for (const f of fields) {
    const problem = configFields.set(f.setting, n, exactValue(f, n));
    if (problem) { problems.push(f); showValueProblem(f, t('val.notReflected', { why: problem }), true); } else done.push(f);
  }
  if (done.length) setStatus(t('val.reflected', { n, names: done.map(labelOf).join(', ') }));
  updateValues();
}
