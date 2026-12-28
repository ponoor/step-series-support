// The Commands tab: at the left all commands by category, at the right the page of one command, made from commands.json.
// Without a connection everything can be read, filled in and copied; only Send is off.

let shownCommand = null;               // the address in the URL (#commands/run -> /run), or null
const DOCS = 'https://ponoor.com/docs/step-series/en/reference/';
const entries = new Map();             // '/run speed' -> what is in the field, kept while the page is open
const reports = new Map();             // address of a message the board sent by itself -> {count, msg, time}
let commandPage = null;                // {cmd, fields, reply, …}: the page on the screen

const TIMINGS = {
  always: [() => t('cmd.always'), () => t('cmd.alwaysNote')], stopped: [() => t('cmd.stopped'), () => t('cmd.stoppedNote')],
  hiz: [() => t('cmd.hiz'), () => t('cmd.hizNote')], motion_start: [() => t('cmd.motionStart'), () => t('cmd.motionStartNote')],
};
const CURVE_OF = { '/run': 'run', '/move': 'move', '/goTo': 'goto', '/goToDir': 'goto' };
const cmdTag = (text, color = 'cds--tag--gray', title) => el('span', { class: `cds--tag cds--tag--sm cds--layout--size-sm ${color}`, title }, text);
const fromHtml = html => { const box = document.createElement('div'); box.innerHTML = html; return box.firstElementChild; };       // only for the parts of the tool itself

// ── The list ─────────────────────────────────────────────────────────────────
function buildCommands() {
  const search = el('input', { type: 'search', id: 'cmd-search', class: 'cds--text-input cds--text-input--sm cds--layout--size-sm', placeholder: t('cmd.search'), 'aria-label': t('cmd.search') });
  const nav = el('nav', { id: 'cmd-list', 'aria-label': t('cmd.list') }, ...OSC_COMMANDS.categories.map(cat =>
    el('details', { class: 'cmd-cat', 'data-cat': cat.id },
      el('summary', {}, fromHtml(iconHtml('chevron', 'cmd-arrow')), el('span', {}, inLang(cat.title)), el('span', { class: 'cmd-count' }, String(cat.commands.length))),
      el('p', { class: 'run-note' }, inLang(cat.summary)),
      ...cat.commands.map(a => el('a', { href: commandHash(a), 'data-address': a, class: COMMAND.get(a).serial === false ? 'is-off' : null },
        el('span', { class: 'mono' }, a), el('span', { class: 'cmd-short' }, COMMAND.get(a).serial === false ? t('cmd.notUsb') : shortText(COMMAND.get(a))))))));
  document.getElementById('commands-body').append(
    el('div', { id: 'cmd-nav' }, search, el('p', { id: 'cmd-none', class: 'run-note', role: 'status', hidden: true }, t('cmd.none')), nav),
    el('div', { id: 'cmd-main' }, el('div', { id: 'cmd-page' }), el('section', { id: 'cmd-log', 'aria-label': t('log.title') })));
  new LogView(byId('cmd-log'), msgLog);
  search.addEventListener('input', filterCommands);
  openCategory('motion');
}
const openCategory = id => { document.querySelector(`.cmd-cat[data-cat="${id}"]`).open = true; };

let openBefore = null;                 // the categories that were open before the search
function filterCommands() {
  const words = byId('cmd-search').value.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const cats = [...document.querySelectorAll('.cmd-cat')];
  if (words.length && !openBefore) openBefore = new Set(cats.filter(c => c.open));
  let any = false;
  for (const cat of cats) {
    let found = 0;
    for (const a of cat.querySelectorAll('a')) {
      const cmd = COMMAND.get(a.dataset.address), text = (cmd.address + ' ' + shortText(cmd)).toLowerCase();
      a.hidden = !words.every(w => text.includes(w));
      if (!a.hidden) found++;
    }
    cat.hidden = !found;
    cat.querySelector('.cmd-count').textContent = found;
    any ||= found > 0;
    if (words.length) cat.open = found > 0;
    else if (openBefore) cat.open = openBefore.has(cat) || !!cat.querySelector('[aria-current]');
  }
  if (!words.length) openBefore = null;
  byId('cmd-none').hidden = any;
}

// ── The page of a command ────────────────────────────────────────────────────
function renderCommands() {
  const gateEl = document.getElementById('commands-gate');
  gateEl.textContent = t(GATE_TEXT[gate.state]);
  gateEl.dataset.gate = gate.state;
  if (!document.getElementById('cmd-page')) buildCommands();
  reports.clear();
  renderPage();                        // the ranges are those of the board
}

// Called by showRoute(). An address that is not in the list is treated as none.
function showCommand(address) {
  const next = COMMAND.has(address) ? address : null;
  if (next === shownCommand && commandPage) { updateCommands(); return; }
  shownCommand = next;
  renderPage();
  byId('cmd-page').scrollIntoView({ block: 'nearest' });
}

// A Node.append() of null would write "null", so a command without a note gets an empty text.
function noteBox(cmd) {
  if (!cmd.note) return '';
  const c = 'cds--inline-notification';
  return el('div', { id: 'cmd-note', class: `note ${c} ${c}--low-contrast ${c}--info`, role: 'note' }, el('div', { class: c + '__details' },
    fromHtml(iconHtml('info', c + '__icon')), el('div', { class: c + '__text-wrapper' }, el('div', { class: c + '__subtitle' }, inLang(cmd.note)))));
}

function renderPage() {
  stopWatching?.();
  const page = byId('cmd-page'), cmd = COMMAND.get(shownCommand);
  for (const a of document.querySelectorAll('#cmd-list a')) if (a.dataset.address === shownCommand) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
  if (!cmd) {
    commandPage = { cmd: null };
    page.replaceChildren(el('p', { class: 'cmd-empty' }, t('cmd.choose')));
    return;
  }
  openCategory(cmd.category);
  document.querySelector('#cmd-list [aria-current]').scrollIntoView({ block: 'nearest' });
  commandPage = { cmd, busy: false, moving: false };
  const category = OSC_COMMANDS.categories.find(c => c.id === cmd.category), timings = [cmd.timing].flat();
  const send = el('button', { type: 'button', id: 'cmd-send', class: btnClass(cmd.safety === 'reset' ? 'danger' : 'primary'), 'data-starts-motor': cmd.safety === 'motion', 'aria-describedby': 'cmd-why' }, t('cmd.send'));
  send.addEventListener('click', onSend);
  page.replaceChildren(
    el('div', { class: 'cmd-head' }, el('h2', { class: 'cds--type-heading-03 mono' }, cmd.address), cmdTag(inLang(category.title), 'cds--tag--blue'),
      cmdTag(cmd.boards ? t('cmd.only', { boards: cmd.boards.join(', ') }) : t('cmd.allBoards')),
      ...timings.map(k => cmdTag(TIMINGS[k][0](), k === 'always' ? undefined : 'tag-warn', TIMINGS[k][1]()))),
    ...timings.filter(k => k !== 'always').map(k => el('p', { class: 'run-note cmd-timing' }, TIMINGS[k][0]() + ': ' + TIMINGS[k][1]())),
    noteBox(cmd),
    el('div', { id: 'cmd-text' }, ...textNodes(inLang(cmd.description))),
    el('section', { 'aria-labelledby': 'cmd-args-title' }, el('h3', { class: 'cds--type-heading-01', id: 'cmd-args-title' }, t('cmd.args')), argumentFields(cmd)),
    ...(CURVE_OF[cmd.address] ? [curveSection()] : []),
    el('div', { class: 'cmd-actions' }, send, copyControls()),
    el('p', { id: 'cmd-why', class: 'run-note', role: 'status' }),
    el('div', { id: 'cmd-reply', role: 'status', 'aria-label': t('cmd.reply') }),
    ...(cmd.safety === 'report' ? [el('section', { id: 'cmd-report', 'aria-label': t('cmd.report') })] : []),
    el('p', { class: 'cmd-related' }, ...(cmd.see_also.length ? [t('cmd.related') + ' ', ...cmd.see_also.flatMap(a => [...inlineNodes(`[[${a}]]`), ' '])] : []),
      el('a', { href: `${DOCS}${OSC_COMMANDS.groups[cmd.group].page}/#${cmd.address.slice(1).replaceAll('/', '-').toLowerCase()}`, target: '_blank', rel: 'noopener', id: 'cmd-docs' }, t('cmd.docs'))));
  showProblems();
  showReport();
  updateCommands();
  if (CURVE_OF[cmd.address] || cmd.safety === 'motion') refreshPage();
}

const TYPE_NAME = { int: () => t('cmd.int'), float: () => t('cmd.float'), bool: () => t('cmd.bool'), string: () => t('cmd.string') };
const boolText = (arg, v) => inLang(arg.values?.find(x => x.value === v)) || (arg.name === 'DIR' ? (v ? t('move.cw') : t('move.ccw')) : String(v));

// One row per value. `fields` of the page: [{arg, input, err, key}] in the order of the frame.
function argumentFields(cmd) {
  const fields = commandPage.fields = [];
  if (!cmd.args.length) return el('p', { class: 'run-note', id: 'cmd-no-args' }, t('cmd.noArgs'));
  const rows = [];
  for (const arg of cmd.args) for (let i = 1; i <= (arg.repeat ? gate.numMotors || 8 : 1); i++) {
    const id = 'arg-' + arg.name + (arg.repeat ? '-' + i : ''), label = arg.name + (arg.repeat ? ' ' + i : ''), key = `${cmd.address} ${label}`;
    const input = argumentInput(cmd, arg, id), err = el('div', { class: 'fld-err', id: id + '-err', role: 'alert' });
    const first = entries.get(key) ?? firstValue(cmd, arg);
    if (input.type === 'checkbox') input.checked = !!first;
    else {
      input.value = first;
      if (input.tagName === 'SELECT' && input.selectedIndex < 0) input.selectedIndex = 0;      // a motor that this board does not have
    }
    input.setAttribute('aria-describedby', `${id}-err ${id}-note`);
    input.addEventListener(input.type === 'checkbox' || input.tagName === 'SELECT' ? 'change' : 'input', () => {
      entries.set(key, input.type === 'checkbox' ? input.checked : input.value);
      showProblems();
      drawCommandCurve();
    });
    fields.push({ arg, input, err });
    const unit = arg.unit ? ', ' + unitText(arg.unit) : '';
    rows.push(el('div', { class: 'cmd-arg' },
      el('div', { class: 'cmd-arg-name' }, el('label', { for: id, class: 'mono' }, label), el('span', { class: 'run-note' }, TYPE_NAME[arg.type]() + unit)),
      el('div', { class: 'cmd-arg-ctl' }, input.wrapper ?? input, err),
      el('div', { class: 'run-note', id: id + '-note' }, ...inlineNodes(inLang(arg.description)), ...rangeText(cmd, arg, inLang(arg.description)))));
  }
  return el('div', { id: 'cmd-args' }, ...rows);
}
function rangeText(cmd, arg, before) {
  if (isMotorArg(arg) || arg.values || arg.type === 'string' || arg.type === 'bool') return [];
  const [min, max] = argRange(cmd, arg);
  if (min === null) return [];
  const text = r => r[1] === null ? t('cmd.atLeast', { min: r[0] }) : t('cmd.range', { min: r[0], max: r[1] });
  const both = perBoard(arg.range) && !boardKey();
  return [(!before ? '' : /[.!?)]$/.test(before) ? ' ' : '. ') + (both ? Object.entries(arg.range).map(([b, r]) => `${b} ${text(r)}`).join(' ') : text([min, max]))];
}

function argumentInput(cmd, arg, id) {
  const small = 'cds--layout--size-sm';
  if (arg.type === 'bool') {
    const box = fromHtml(toggleHtml(id, '', '', ''));    // the texts of the specification go in as text
    box.querySelector('.tgl-on').textContent = boolText(arg, 1);
    box.querySelector('.tgl-off').textContent = boolText(arg, 0);
    const input = box.querySelector('input');
    input.wrapper = box;
    return input;
  }
  if (isMotorArg(arg) || arg.values) {
    const options = arg.values ? arg.values.map(v => [v.value, `${v.value}: ${inLang(v)}`])
      : [...Array.from({ length: gate.numMotors || 8 }, (_, i) => [i + 1, t('run.motor', { n: i + 1 })]), [arg.all, t('cmd.allMotors', { id: arg.all })]];
    const input = el('select', { id, class: `cds--select-input cds--select-input--sm ${small}` }, ...options.map(([value, text]) => el('option', { value }, text)));
    input.wrapper = el('span', { class: 'cds--select-input__wrapper' }, input, fromHtml(iconHtml('chevron-down', 'cds--select__arrow')));
    return input;
  }
  return el('input', { id, type: arg.type === 'string' ? 'text' : 'number', step: arg.type === 'float' ? 'any' : arg.type === 'int' ? 1 : null, class: `cds--text-input cds--text-input--sm ${small} mono` });
}

// ── The values in the fields ─────────────────────────────────────────────────
function showProblems() {
  let ok = true;
  for (const { arg, input, err } of commandPage.fields) {
    const problem = input.type === 'checkbox' ? '' : argProblem(commandPage.cmd, arg, input.value);
    setText(err, problem);
    if (problem) input.setAttribute('aria-invalid', 'true'); else input.removeAttribute('aria-invalid');
    ok &&= !problem;
  }
  return ok;
}
// {types, args}, or null: then the fields say what is wrong.
function readCommand() {
  const { fields } = commandPage;
  if (!showProblems()) { fields.find(f => f.input.hasAttribute('aria-invalid')).input.focus(); return null; }
  return { types: fields.map(f => TYPE_TAG[f.arg.type]).join(''),
    args: fields.map(({ arg, input }) => arg.type === 'bool' ? +input.checked : arg.type === 'string' ? input.value : Number(input.value)) };
}

// Why nothing can be sent, or ''.
function whyNotSent(cmd) {
  if (cmd.serial === false) return `${t('cmd.notUsb')}. ${inLang(cmd.reason)}`;
  if (gate.state !== 'ready') return t(GATE_TEXT[gate.state]);
  if (cmd.boards && !cmd.boards.includes(boardKey())) return t('cmd.otherBoard', { boards: cmd.boards.join(', ') });
  return '';
}

async function onSend() {
  const page = commandPage, { cmd } = page;
  if (page.busy || whyNotSent(cmd)) return;
  const entry = readCommand();
  if (!entry) return;
  const here = () => page === commandPage;
  page.busy = true;
  updateCommands();
  showReply([], null);
  for (const a of cmd.notifies ?? []) reports.delete(a);
  showReport();
  try {
    await sendCommand(cmd, entry.types, entry.args, {
      show: (messages, done) => { if (here()) showReply(messages, done); },
      problem: text => { if (here()) byId('cmd-reply').replaceChildren(el('p', { class: 'cmd-error' }, t('cmd.notSent', { why: text }))); },
      sent: () => { if (here() && !byId('cmd-reply').childElementCount) showReply([], false); },
      stillThere: here,
    });
  } catch (e) {
    slog(cmd.address + ': ' + e.message);
    if (here()) byId('cmd-reply').replaceChildren(el('p', { class: 'cmd-error' }, t('cmd.notSent', { why: e.message })));
  } finally {
    page.busy = false;
    updateCommands();
  }
}

// ── What came back ───────────────────────────────────────────────────────────
const OSC_ERRORS = Object.fromEntries(['/error/osc', '/error/command', '/error/saveConfig'].flatMap(a => OSC_COMMANDS.messages[a].args[0].values.map(v => [v.value, v])));
function messageNode(msg) {
  const spec = OSC_COMMANDS.messages[msg.address]?.args ?? [];
  if (msg.error) {
    const [error, id] = msg.args, text = ERROR_TEXT[error]?.() ?? plainText(inLang(OSC_ERRORS[error]));
    return el('p', { class: 'cmd-error' }, el('b', { class: 'mono' }, `${msg.address} ${msg.args.join(' ')}`), ` ${id === undefined || id === ALL ? '' : t('run.motor', { n: id }) + ': '}${text}`);
  }
  return el('div', { class: 'cmd-answer' }, el('b', { class: 'mono' }, msg.address), el('dl', {}, ...msg.args.map((v, i) => {
    const arg = spec[i] ?? (spec.at(-1)?.repeat ? spec.at(-1) : {}), shown = msg.types[i] === 'f' && typeof v === 'number' ? logFloat(v, '.0') : String(v);
    const meaning = arg.values?.find(x => String(x.value) === String(+v) || x.value === v);
    return el('div', {}, el('dt', {}, (arg.name ?? String(i + 1)) + (arg.repeat ? ' ' + (i + 1) : '')),
      el('dd', {}, shown + (arg.unit ? ' ' + unitText(arg.unit) : '') + (meaning ? ` (${plainText(inLang(meaning))})` : '')));
  })));
}
// done: false while more may come, null before anything was sent.
function showReply(messages, done) {
  const { cmd } = commandPage, nodes = messages.map(messageNode), answered = REPLY_OF.has(cmd.address) || cmd.safety === 'sd_write';
  if (!messages.length && done !== null) {
    if (!answered) nodes.push(el('p', {}, t('cmd.sent') + (['setting', 'report'].includes(cmd.safety) && changedSettings(cmd, cmd.args.map(() => 0)).length ? ' ' + t('cmd.sentNote') : '')));
    else nodes.push(done ? el('p', { class: 'cmd-error' }, t('cmd.noAnswer')) : el('p', {}, t('cmd.waiting')));
  }
  byId('cmd-reply').replaceChildren(...nodes);
}

// Reports: the last one, and how many since Send was pressed or the command was opened.
function showReport() {
  const box = byId('cmd-report');
  if (!box) return;
  const got = (commandPage.cmd.notifies ?? []).map(a => [a, reports.get(a)]);
  box.replaceChildren(el('h3', { class: 'cds--type-heading-01' }, t('cmd.report')), ...got.map(([a, r]) => el('div', { 'data-report': a },
    el('p', { class: 'run-note' }, r ? t('cmd.reportCount', { address: a, count: r.count, time: logTime(r.time) }) : t('cmd.reportNone', { address: a })), ...(r ? [messageNode(r.msg)] : []))));
}
onOsc((msg, kind) => {
  if (kind !== 'report' && !msg.address.startsWith('/error/')) return;
  const r = reports.get(msg.address) ?? { count: 0 };
  Object.assign(r, { count: r.count + 1, time: Date.now(), msg: { ...msg, error: msg.address.startsWith('/error/') } });
  reports.set(msg.address, r);
  if (commandPage?.cmd?.notifies?.includes(msg.address)) showReport();
});

// ── Copy ─────────────────────────────────────────────────────────────────────
function copyControls() {
  const as = el('select', { id: 'cmd-as', class: 'cds--select-input cds--select-input--sm cds--layout--size-sm', 'aria-label': t('log.copyAs') },
    ...[['osc', t('log.osc')], ['max', t('log.max')], ['python', t('log.python')]].map(([value, text]) => el('option', { value }, text)));
  const copy = el('button', { type: 'button', id: 'cmd-copy', class: btnClass('ghost', 'sm') }, t('log.copy'));
  copy.addEventListener('click', async () => {
    const entry = readCommand();
    if (!entry) return;
    const message = { dir: 'tx', address: commandPage.cmd.address, ...entry, time: 0 };
    copy.textContent = await copyText(as.value === 'osc' ? oscText(message) : LOG_FORMATS[as.value]([message])) ? t('log.copied') : t('log.copyFailed');
    setTimeout(() => { copy.textContent = t('log.copy'); }, 1500);
  });
  return el('div', { class: 'cmd-copy' }, el('label', { for: 'cmd-as', class: 'run-note' }, t('log.copyAs')), el('span', { class: 'cds--select-input__wrapper' }, as, fromHtml(iconHtml('chevron-down', 'cds--select__arrow'))), copy);
}

// ── What changes with the board ──────────────────────────────────────────────
function curveSection() {
  const box = el('section', { class: 'curve', 'aria-label': t('cmd.curve') }, el('h3', { class: 'cds--type-heading-01' }, t('cmd.curve')), el('p', { class: 'run-note', id: 'cc-from' }));
  box.insertAdjacentHTML('beforeend', curveBox('cc'));
  return box;
}
let drawnCommandCurve = '';
function drawCommandCurve() {
  const { cmd, fields } = commandPage, kind = CURVE_OF[cmd?.address];
  if (!kind) return;
  const n = Math.min(+fields[0].input.value, gate.numMotors || 1), n1 = +fields[0].input.value === ALL ? 1 : n;
  const known = gate.state === 'ready' ? curveProfile(n1, false) : null, value = fields.at(-1), raw = value.input.value;
  const [min, max] = argRange(cmd, value.arg);
  // The limits of the test run do not count here: the curve shows also what would be refused.
  const wrong = numberProblem(raw, min, max, value.arg.type === 'int');
  const dir = cmd.address === '/goToDir' ? (fields[1].input.checked ? '1' : '0') : 'auto';
  const c = !known ? { why: gate.state === 'ready' ? t('cmd.curveUnknown') : t('cmd.curveNoBoard') } : wrong ? { why: t('cmd.curveNoInput') }
    : curveOf(kind, n1, known, kind === 'goto' ? Number(raw) : Math.abs(Number(raw)), dir);
  const key = JSON.stringify([cmd.address, n1, c]);
  if (key === drawnCommandCurve && byId('cc-svg').childElementCount) return;
  drawnCommandCurve = key;
  setText(byId('cc-from'), known ? t('cmd.curveOf', { n: n1 }) : '');
  renderCurve('cc', c);
}

// Reads once what the curve and the limits need: when the page of a motion is opened, and when its motor has stopped.
async function refreshPage() {
  if (gate.state !== 'ready' || isSaving || byId('pane-commands').hidden) return;
  const page = commandPage;
  await readMotors();
  if (page === commandPage && page.cmd) { showProblems(); updateCommands(); }
}

function updateCommands() {
  if (!commandPage?.cmd || byId('pane-commands').hidden) return;
  const { cmd, busy } = commandPage, why = whyNotSent(cmd);
  byId('cmd-send').disabled = !!why || busy;
  setText(byId('cmd-why'), why || (cmd.safety === 'motion' ? t('cmd.limits', { speed: limitOf('lim-speed') ?? '—', move: limitOf('lim-move') ?? '—' }) : ''));
  const moving = Monitor.motors.some(m => m.status?.motion);
  if (commandPage.moving && !moving) refreshPage();      // the position is another one now
  commandPage.moving = moving;
  drawCommandCurve();
}
