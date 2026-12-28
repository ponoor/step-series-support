// The speed over time of a Run, Move or GoTo with the values of the speed profile above, drawn before it is sent: what is
// typed counts, else what the board has. The numbers come from profile-curve.js.

const CURVES = [['run', () => t('move.run')], ['move', () => t('move.rel')], ['goto', () => t('move.goto')]];
const CURVE_PARTS = ['acc', 'flat', 'dec', 'total', 'peak'];
// The drawing and its numbers; `id` starts their IDs. renderCurve() fills them.
const curveBox = id => `<div id="${id}-svg" class="curve-svg"></div><dl class="curve-numbers">${CURVE_PARTS.map(p => `<div><dt>${t('curve.' + p)}</dt><dd id="${id}-${p}"></dd></div>`).join('')}</dl>`;

function curveHtml() {
  return `<div id="curve" class="curve"><fieldset class="curve-kind"><legend class="vh">${t('curve.kind')}</legend>${
    CURVES.map(([v, label], i) => `<label><input type="radio" name="curve" value="${v}"${i ? '' : ' checked'}>${label()}</label>`).join('')}
    <span class="run-note" id="curve-from"></span></fieldset>
  ${curveBox('cv')}</div>`;
}
function wireCurve() {
  byId('curve').addEventListener('change', drawCurve);
  for (const id of ['goto-dir', 'run-dir']) byId(id).addEventListener('change', drawCurve);
}

// {profile, micro} of a motor, or null while it is not known or an entry is wrong. entries: what is typed in the Test
// run tab counts, not only what the board has.
function curveProfile(n, entries = true) {
  const m = Monitor.motors[n - 1], p = {};
  if (!m || !Number.isInteger(m.stepMode)) return null;
  for (const key of ['acc', 'dec', 'maxSpeed', 'minSpeed']) {
    const f = valueField(key), raw = entries ? typed.get(`${n}/${key}`) : undefined;
    if (raw !== undefined ? entryProblem(f, raw) : f.of(m) === undefined) return null;
    p[key] = raw !== undefined ? Number(raw) : f.of(m);
  }
  return { profile: roundProfile(p, isL6470Board()), micro: 1 << m.stepMode };
}

// The curve of the chosen motion: {kind, curve, micro, target} or {why}.
function chosenCurve(n) {
  const kind = document.querySelector('input[name=curve]:checked').value;
  const known = curveProfile(n);
  if (!known) return { why: t('curve.noProfile') };
  const id = { run: 'run-speed', move: 'move-steps', goto: 'goto-pos' }[kind], raw = byId(id).value;
  // The limits of the test run do not count here: the curve shows also what would be refused.
  const problem = kind === 'run' ? numberProblem(raw, 0, SPEED_MAX, false) : kind === 'move' ? numberProblem(raw, 0, MOVE_MAX, true) : FIELD_PROBLEM[id](raw);
  if (problem) return { why: t('curve.noInput') };
  return curveOf(kind, n, known, Number(raw), byId('goto-dir').value);
}
// value: the speed of a Run, the steps of a Move, or the position of a GoTo (dir: see distance()).
function curveOf(kind, n, { profile, micro }, value, dir) {
  if (kind === 'run') return { kind, micro, target: value, curve: runCurve(profile, value), from: t('curve.fromRun', { v: num(value) }) };
  let steps = value;
  if (kind === 'goto') {
    const { position } = Monitor.motors[n - 1];
    if (position === undefined) return { why: t('curve.noProfile') };
    steps = distance(position, steps, dir);
  }
  return { kind, micro, target: profile.maxSpeed, curve: moveCurve(profile, steps / micro), from: t('curve.fromMove', { v: num(steps) }) };
}

const seconds = s => (s < 1 ? s.toFixed(3) : s < 100 ? s.toFixed(2) : s.toFixed(0)) + ' s';
// 1, 2 or 5 times a power of ten, so that there are at most n steps up to max.
function niceStep(max, n) {
  const raw = max / n, p = 10 ** Math.floor(Math.log10(raw));
  return [1, 2, 5, 10].map(k => k * p).find(s => s >= raw * (1 - 1e-9));
}

let drawnCurve = '';
function drawCurve() {
  if (gate.state !== 'ready' || runTarget === ALL || !byId('curve') || byId('pane-testrun').hidden) return;
  const c = chosenCurve(runTarget);
  const key = JSON.stringify([runTarget, c]);
  if (key === drawnCurve) return;
  drawnCurve = key;
  setText(byId('curve-from'), c.from ?? '');
  renderCurve('cv', c);
}
function renderCurve(id, c) {
  const steps = way => t('curve.steps', { v: num(Math.round(way * c.micro)) });
  const part = r => `${seconds(r.time)}, ${steps(r.way)}`;
  const show = c.why ? {} : {
    acc: part(c.curve.acc), flat: c.kind === 'run' ? t('curve.untilStop') : part(c.curve.flat), dec: part(c.curve.dec),
    total: c.kind === 'run' ? '—' : part({ time: c.curve.acc.time + c.curve.flat.time + c.curve.dec.time, way: c.curve.acc.way + c.curve.flat.way + c.curve.dec.way }),
    peak: c.curve.peak.toFixed(1) + ' step/s',
  };
  for (const p of CURVE_PARTS) setText(byId(`${id}-${p}`), show[p] ?? '—');
  byId(id + '-svg').innerHTML = c.why ? `<p class="run-note">${c.why}</p>` : curveSvg(c);
}

function curveSvg({ kind, curve, target }) {
  const W = 640, H = 220, L = 56, R = 12, T = 24, B = 36;
  const { low, peak, acc, flat, dec } = curve;
  // A Run has no end: draw the constant speed for as long as the ramps take, then the stop beside the line that goes on.
  const hold = kind === 'run' ? Math.max(acc.time + dec.time, 0.1) / 2 : flat.time;
  const end = acc.time + hold + dec.time, tMax = Math.max(end * 1.05, 1e-3), vMax = Math.max(target, peak, 1) * 1.1;
  const x = s => (L + s / tMax * (W - L - R)).toFixed(1), y = v => (H - B - v / vMax * (H - T - B)).toFixed(1);
  const up = `M${x(0)},${y(0)}V${y(low)}L${x(acc.time)},${y(peak)}`, stop = acc.time + hold;
  const down = `L${x(end)},${y(low)}V${y(0)}`;
  const line = up + (kind === 'run' ? `H${x(tMax)}` : `H${x(stop)}${down}`);
  const area = up + (kind === 'run' ? `H${x(tMax)}V${y(0)}Z` : `H${x(stop)}${down}Z`);
  const ticks = (max, n) => { const s = niceStep(max, n); return Array.from({ length: Math.floor(max / s) + 1 }, (_, i) => +(i * s).toPrecision(6)); };
  const label = kind === 'run' ? t('curve.targetRun') : t('curve.targetMove');
  return `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${t('curve.alt')}">` +
    ticks(vMax, 4).map(v => `<line class="cv-grid" x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}"/><text x="${L - 6}" y="${+y(v) + 4}" text-anchor="end">${num(v)}</text>`).join('') +
    ticks(tMax, 6).map(s => `<line class="cv-tick" x1="${x(s)}" x2="${x(s)}" y1="${H - B}" y2="${H - B + 4}"/><text x="${x(s)}" y="${H - B + 17}" text-anchor="middle">${s}</text>`).join('') +
    `<path class="cv-area" d="${area}"/>` +
    `<line class="cv-target" x1="${L}" x2="${W - R}" y1="${y(target)}" y2="${y(target)}"/><text x="${W - R}" y="${+y(target) - 5}" text-anchor="end">${label}</text>` +
    `<path class="cv-line" d="${line}"/>` +
    (kind === 'run' ? `<path class="cv-stop" d="M${x(stop)},${y(peak)}${down}"/><text x="${+x(stop) + 6}" y="${H - B - 6}">softStop</text>` : '') +
    `<text x="0" y="12">${t('curve.speedAxis')}</text><text x="${W - R}" y="${H - 3}" text-anchor="end">${t('curve.timeAxis')}</text></svg>`;
}
