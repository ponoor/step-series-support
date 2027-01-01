// The BEMF tab: registers of the voltage mode (KVAL, INT_SPEED, ST_SLP, FN_SLP) for a motor, a supply and a target current,
// from bemf-calc.js and the motors of motors.json. It needs no board; "→ Config" needs a loaded configuration.
// The texts are here, as in the Config tab.

const BEMF_DRIVER_OHM = 0.36, BEMF_DEAD_ZONE = 3.77;       // as tools/gen_motors.py: measured with one motor only
const BEMF_BASIS_TEXT = {
  measured: 'Measured: this supply and current were measured with this motor.',
  interpolated: 'Interpolated: between measured supplies and currents.',
  extrapolated: 'Extrapolated: outside what was measured.',
  estimated: 'Estimated: this motor was not measured.',
};
const BEMF_BASIS_TAG = { measured: 'cds--tag--green', interpolated: 'cds--tag--blue', extrapolated: 'cds--tag--warm-gray', estimated: 'cds--tag--warm-gray' };
const BEMF_AXIS_SETTINGS = [['KVAL_RUN', 'kval_run'], ['KVAL_ACC', 'kval_run'], ['KVAL_DEC', 'kval_run'], ['INT_SPEED', 'int_speed'],
  ['ST_SLP', 'st_slp'], ['FN_SLP_ACC', 'fn_slp_acc'], ['FN_SLP_DEC', 'fn_slp_dec']];

const bemf = { built: false, motor: '', runA: null, holdA: null, holdTouched: false, supply: 24, driver: 'L6470', driverTouched: false, axes: new Set([1]), manual: { r: 1.7, l: 4, ke: 0.015, rated: 1.0, steps: 200 }, result: null, edit: null, effective: null, xmax: 1000 };

const bemfNumber = (id, label, attrs = {}) => el('label', { class: 'bemf-field', for: id }, el('span', {}, label),
  el('input', { id, type: 'number', class: 'cds--text-input cds--text-input--sm', step: 'any', ...attrs }));

// The data of the motor on the screen, or of the one typed in.
function bemfMotorData() {
  if (bemf.motor !== '') return BEMF_MOTORS.motors[+bemf.motor];
  const m = bemf.manual;
  return {
    format_version: 1, data_status: 'estimated',
    motor: { mpn: 'manual', full_steps_per_rev: m.steps, rated_current_a: m.rated },
    model: { loop_resistance_ohm: m.r + BEMF_DRIVER_OHM, ke_v_per_hz: m.ke, inductance_h: m.l / 1000, dead_zone_kval: BEMF_DEAD_ZONE, ke_flag: 'manual' },
    required_voltage: [],
  };
}

function buildBemf() {
  const body = byId('bemf-body');
  const select = el('select', { id: 'bemf-motor', class: 'cds--select-input cds--select-input--sm' },
    ...BEMF_MOTORS.motors.map((d, i) => el('option', { value: i }, d.motor.mpn + (d.data_status === 'estimated' ? ' (estimated)' : ''))),
    el('option', { value: '' }, 'Enter values by hand…'));
  body.append(
    el('p', { class: 'run-note' }, 'Calculates the BEMF compensation of the voltage mode for a motor, a supply and a current. The result is a calculation, not a measurement of your motor: see the basis below.'),
    el('div', { class: 'bemf-row' },
      el('label', { class: 'bemf-field', for: 'bemf-motor' }, el('span', {}, 'Motor'), select),
      el('span', { id: 'bemf-tag', class: 'cds--tag cds--tag--sm cds--layout--size-sm' })),
    el('div', { id: 'bemf-motor-info', class: 'run-note', role: 'status' }),
    el('div', { id: 'bemf-manual', class: 'bemf-row', hidden: true },
      bemfNumber('bemf-r', 'Winding resistance [Ω]', { min: 0.05 }), bemfNumber('bemf-l', 'Inductance [mH]', { min: 0.05 }),
      bemfNumber('bemf-ke', 'Ke [V/Hz, peak per electrical Hz]', { min: 0.0001 }), bemfNumber('bemf-rated', 'Rated current [A]', { min: 0.05 }),
      bemfNumber('bemf-steps', 'Full steps per revolution', { min: 4, step: 4 })),
    el('div', { class: 'bemf-row' },
      bemfNumber('bemf-supply', 'Motor supply [V]', { min: 8, max: 85 }),
      el('label', { class: 'bemf-field', for: 'bemf-driver' }, el('span', {}, 'Driver'),
        el('select', { id: 'bemf-driver', class: 'cds--select-input cds--select-input--sm' },
          el('option', { value: 'L6470' }, 'L6470 (STEP200, STEP800)'), el('option', { value: 'powerSTEP01' }, 'powerSTEP01 (STEP100, STEP400)'))),
      bemfNumber('bemf-run', 'Run current, peak [A]', { min: 0.01 }),
      bemfNumber('bemf-hold', 'Hold current, peak [A]', { min: 0 })),
    el('p', { id: 'bemf-rated-note', class: 'run-note' }),
    el('div', { id: 'bemf-error', class: 'bemf-error', role: 'alert', hidden: true }),
    el('div', { id: 'bemf-result', hidden: true },
      el('div', { id: 'bemf-regs', class: 'bemf-regs' }),
      el('div', { class: 'bemf-row' }, el('span', { id: 'bemf-edited', class: 'cds--tag cds--tag--sm cds--layout--size-sm', hidden: true }, 'Edited: not the calculated values'),
        el('button', { type: 'button', id: 'bemf-reset', class: 'cds--btn cds--btn--ghost cds--btn--sm cds--layout--size-sm', hidden: true }, 'Back to the calculated values')),
      el('p', { id: 'bemf-summary' }),
      el('p', { id: 'bemf-basis' }),
      el('ul', { id: 'bemf-notes', class: 'run-note' }),
      el('label', { class: 'bemf-field', for: 'bemf-xmax' }, el('span', {}, 'Speed range of the graphs'),
        el('select', { id: 'bemf-xmax', class: 'cds--select-input cds--select-input--sm' },
          ...[[500, '0–500 step/s'], [1000, '0–1000 step/s'], [3000, '0–3000 step/s']].map(([v, t]) => el('option', { value: v }, t)))),
      el('h3', { class: 'bemf-h' }, 'What the registers do: output voltage over speed'),
      el('p', { id: 'bemf-volt-note', class: 'run-note' }),
      el('div', { id: 'bemf-volt-box', class: 'curve' }),
      el('h3', { class: 'bemf-h' }, 'What it gives: phase current over speed'),
      el('p', { class: 'run-note' }, 'Calculated with the model of the motor. 100 % is the target current. Change a register above and both graphs follow.'),
      el('div', { id: 'bemf-plot-box', class: 'curve' }),
      el('div', { class: 'bemf-row' },
        el('div', { id: 'bemf-axes', class: 'bemf-axes' }),
        el('button', { type: 'button', id: 'bemf-apply', class: 'cds--btn cds--btn--primary cds--btn--sm cds--layout--size-sm' }, '→ Config'),
        el('button', { type: 'button', id: 'bemf-copy', class: 'cds--btn cds--btn--tertiary cds--btn--sm cds--layout--size-sm' }, 'Copy values')),
      el('p', { id: 'bemf-apply-note', class: 'run-note', role: 'status' })));
  select.addEventListener('change', () => { bemf.motor = select.value; bemf.holdTouched = false; bemf.edit = null; bemfDefaultCurrents(); bemfUpdate(true); });
  byId('bemf-driver').addEventListener('change', e => { bemf.driver = e.target.value; bemf.driverTouched = true; bemf.edit = null; bemfUpdate(); });
  byId('bemf-supply').addEventListener('input', e => { bemf.supply = e.target.valueAsNumber; bemf.edit = null; bemfUpdate(); });
  byId('bemf-run').addEventListener('input', e => { bemf.runA = e.target.valueAsNumber; bemf.edit = null; bemfUpdate(); });
  byId('bemf-hold').addEventListener('input', e => { bemf.holdA = e.target.valueAsNumber; bemf.holdTouched = true; bemfUpdate(); });
  for (const [id, key] of [['r', 'r'], ['l', 'l'], ['ke', 'ke'], ['rated', 'rated'], ['steps', 'steps']]) {
    byId('bemf-' + id).addEventListener('input', e => { bemf.manual[key] = e.target.valueAsNumber; if (key === 'rated') bemfDefaultCurrents(); bemf.edit = null; bemfUpdate(); });
  }
  bemfBuildRegs();
  byId('bemf-xmax').value = bemf.xmax;
  byId('bemf-xmax').addEventListener('change', e => { bemf.xmax = +e.target.value; bemfUpdate(); });
  byId('bemf-reset').addEventListener('click', () => { bemf.edit = null; bemfUpdate(); });
  byId('bemf-apply').addEventListener('click', bemfApply);
  byId('bemf-copy').addEventListener('click', bemfCopy);
  byId('bemf-axes').addEventListener('change', e => {
    const n = +e.target.dataset.axis;
    if (e.target.checked) bemf.axes.add(n); else bemf.axes.delete(n);
    bemfShowApply();
  });
  bemf.motor = '0';
  select.value = '0';
  bemfDefaultCurrents();
  bemf.built = true;
}

// Run: half of the rated current (inside what was measured); hold: half of the run current.
function bemfDefaultCurrents() {
  const rated = bemfMotorData().motor.rated_current_a;
  bemf.runA = Math.round(rated * 50) / 100;
  if (!bemf.holdTouched) bemf.holdA = Math.round(bemf.runA * 50) / 100;
}

function bemfUpdate(redrawInputs, editedKey) {
  const d = bemfMotorData();
  if (!bemf.driverTouched && typeof loadedCfg !== 'undefined' && loadedCfg) bemf.driver = isL6470() ? 'L6470' : 'powerSTEP01';
  if (redrawInputs || !bemf.holdTouched) {
    byId('bemf-run').value = bemf.runA;
  }
  if (!bemf.holdTouched) bemf.holdA = Math.round(bemf.runA * 50) / 100;
  byId('bemf-hold').value = bemf.holdA;
  byId('bemf-supply').value = bemf.supply;
  byId('bemf-driver').value = bemf.driver;
  byId('bemf-manual').hidden = bemf.motor !== '';
  if (bemf.motor === '') for (const k of Object.keys(bemf.manual)) byId('bemf-' + k).value = bemf.manual[k];
  bemfShowMotor(d);

  const r = bemfRegisters(d, bemf.supply, bemf.runA, bemf.driver);
  bemf.result = null;
  byId('bemf-error').hidden = !r.error;
  byId('bemf-error').textContent = r.error || '';
  byId('bemf-result').hidden = !!r.error;
  if (r.error) return;
  const hold = bemf.holdA > 0 ? bemfHoldKval(d, bemf.supply, bemf.holdA) : 0;
  r.kval_hold = hold;
  bemf.result = { ...r };                 // as calculated; r goes on as what is shown and applied
  const e = bemf.edit;
  if (e) Object.assign(r, { kval_run: e.kval, int_speed: e.int_speed, st_slp: e.st_slp, fn_slp_acc: e.fn, fn_slp_dec: e.fn });
  bemf.effective = r;
  bemfShowRegs(r);
  byId('bemf-basis').replaceChildren(el('span', { class: `cds--tag cds--tag--sm cds--layout--size-sm ${BEMF_BASIS_TAG[r.basis]}` }, r.basis), ' ' + BEMF_BASIS_TEXT[r.basis]);
  const notes = [...r.reasons];
  if (r.data_status === 'provisional') notes.push('The measurement of this motor is provisional: its current sensor was faulty and is being replaced.');
  if (r.data_status === 'estimated') notes.push('Dead zone and driver resistance are those of one measured motor; inductance of the list was 1.5 times too small for that motor. Check the current of your motor.');
  notes.push('KVAL_ACC and KVAL_DEC are the same as KVAL_RUN, FN_SLP_ACC and FN_SLP_DEC are the same value: the current during acceleration was not measured.');
  if (bemf.driver === 'powerSTEP01') notes.push('powerSTEP01 was not measured. In current mode (TVAL) the BEMF compensation is not used.');
  byId('bemf-notes').replaceChildren(...notes.map(n => el('li', {}, n)));
  bemfPlots(d, r);
  bemfShowApply();
}

function bemfShowMotor(d) {
  const m = d.model, mo = d.motor;
  const tag = byId('bemf-tag');
  tag.textContent = { provisional: 'Measured (provisional)', verified: 'Measured', estimated: 'Estimated' }[d.data_status];
  tag.className = `cds--tag cds--tag--sm cds--layout--size-sm ${d.data_status === 'estimated' ? 'cds--tag--warm-gray' : 'cds--tag--green'}`;
  const rwin = m.winding_resistance ? (m.winding_resistance.cold_ohm) : '';
  let text = `Rated ${mo.rated_current_a} A · ${mo.full_steps_per_rev} steps/rev · winding ${rwin || (m.loop_resistance_ohm - BEMF_DRIVER_OHM).toFixed(2)} Ω · L ${(m.inductance_h * 1e3).toFixed(2)} mH · Ke ${m.ke_v_per_hz} V/Hz`;
  if (m.ke_flag === 'suspect') {
    text += ` — the Ke of the list (${m.ke_list_v_per_hz}) is ${m.ke_ratio_list_to_estimate} times what the holding torque gives; the estimate from the torque is used.`;
  }
  const how = { verified: 'checked in the maker\'s document', series: 'from the catalog of its series', measured: 'measured', assumed: 'assumed, not checked' }[mo.steps_status];
  if (how) text += ` · steps/rev: ${how}`;
  byId('bemf-motor-info').textContent = text;
  byId('bemf-motor-info').title = mo.steps_source || '';
  byId('bemf-rated-note').textContent = `Peak of the sine of the phase current, at most the rated ${mo.rated_current_a} A (as listed; the list does not say peak or RMS).`;
}

// ── The registers: typed values, and what each of them does ─────────────────────
const BEMF_REGS = [
  { key: 'kval', name: 'KVAL_RUN', from: 'kval_run', max: 255 },
  { key: 'int_speed', name: 'INT_SPEED', from: 'int_speed', max: 16383 },
  { key: 'st_slp', name: 'ST_SLP', from: 'st_slp', max: 255 },
  { key: 'fn', name: 'FN_SLP_ACC / DEC', from: 'fn_slp_acc', max: 255 },
];

function bemfBuildRegs() {
  byId('bemf-regs').append(...BEMF_REGS.map(f => el('div', { class: 'bemf-reg' },
    el('label', { for: 'bemf-reg-' + f.key, class: 'mono' }, f.name),
    el('input', { id: 'bemf-reg-' + f.key, type: 'number', min: 0, max: f.max, step: 1, class: 'cds--text-input cds--text-input--sm' }),
    el('span', { id: 'bemf-reg-' + f.key + '-what', class: 'run-note' }))),
    el('div', { class: 'bemf-reg' }, el('label', { class: 'mono' }, 'KVAL_HOLD'), el('span', { id: 'bemf-hold-val', class: 'bemf-fixed mono' }),
      el('span', { class: 'run-note' }, 'Motor standing: the voltage for the hold current. Not part of the graphs.')));
  byId('bemf-regs').addEventListener('input', e => {
    const f = BEMF_REGS.find(x => 'bemf-reg-' + x.key === e.target.id);
    if (!f || !bemf.result) return;
    const v = e.target.valueAsNumber;
    if (!Number.isFinite(v)) return;
    const r = bemf.result;
    bemf.edit = bemf.edit || { kval: r.kval_run, int_speed: r.int_speed, st_slp: r.st_slp, fn: r.fn_slp_acc };
    bemf.edit[f.key] = Math.min(f.max, Math.max(0, Math.round(v)));
    bemfUpdate(false, f.key);
  });
}

function bemfShowRegs(r) {
  const S = bemf.supply, vtxt = x => x.toFixed(2);
  const what = {
    kval: `Voltage at speed 0: ${r.kval_run} / 256 × ${S} V = ${vtxt(r.kval_run / 256 * S)} V (where the line starts).`,
    int_speed: `Speed where the slope changes: ${r.int_speed} × 0.0596 = ${(r.int_speed * 0.0596).toFixed(0)} step/s.`,
    st_slp: `Slope below that speed: ${vtxt(r.st_slp / 65536 * S * 1000)} V per 1000 step/s.`,
    fn: `Slope above that speed: ${vtxt(r.fn_slp_acc / 65536 * S * 1000)} V per 1000 step/s (acceleration and deceleration).`,
  };
  for (const f of BEMF_REGS) {
    const input = byId('bemf-reg-' + f.key);
    if (document.activeElement !== input) input.value = r[f.from];
    byId('bemf-reg-' + f.key + '-what').textContent = what[f.key];
  }
  byId('bemf-hold-val').textContent = String(r.kval_hold);
  byId('bemf-edited').hidden = byId('bemf-reset').hidden = !bemf.edit;
}

// ── The graphs ──────────────────────────────────────────────────────────────
const BEMF_LINE = 'var(--ponoor-brown, var(--cds-button-primary))';
const bemfNs = 'http://www.w3.org/2000/svg';
const bemfNode = (tag, a, text) => { const e = document.createElementNS(bemfNs, tag); for (const k in a) e.setAttribute(k, a[k]); if (text != null) e.textContent = text; return e; };
const bemfGrey = { 'font-size': 12, fill: 'var(--cds-text-secondary)' };
const bemfNice = raw => [1, 2, 5, 10, 20, 50, 100, 200, 500, 1000].find(s => s >= raw) || 1000;

// Frame with both axes. Returns { svg, X, Y }.
function bemfAxes({ label, xmax, ymin, ymax, ystep, yfmt, xlabel, ylabel }) {
  const w = 640, h = 260, left = 66, top = 14, right = 14, bottom = 44;
  const X = x => left + (w - left - right) * x / xmax, Y = y => top + (h - top - bottom) * (1 - (Math.min(ymax, Math.max(ymin, y)) - ymin) / (ymax - ymin));
  const svg = bemfNode('svg', { viewBox: `0 0 ${w} ${h}`, class: 'curve-svg bemf-plot', role: 'img', 'aria-label': label });
  const step = xmax <= 600 ? 100 : xmax <= 1200 ? 200 : xmax <= 2400 ? 500 : 1000;
  for (let x = 0; x <= xmax; x += step) {
    svg.append(bemfNode('line', { x1: X(x), x2: X(x), y1: top, y2: h - bottom, stroke: 'var(--cds-border-subtle)' }),
      bemfNode('line', { x1: X(x), x2: X(x), y1: h - bottom, y2: h - bottom + 5, stroke: 'var(--cds-border-strong)' }),
      bemfNode('text', { ...bemfGrey, x: X(x), y: h - bottom + 19, 'text-anchor': 'middle' }, String(x)));
  }
  for (let y = ymin; y <= ymax + 1e-9; y += ystep) {
    const base = Math.abs(y - (ymin === 60 ? 100 : ymin)) < 1e-9;
    svg.append(bemfNode('line', { x1: left, x2: w - right, y1: Y(y), y2: Y(y), stroke: base ? 'var(--cds-border-strong)' : 'var(--cds-border-subtle)', 'stroke-dasharray': base ? '' : '3 3' }),
      bemfNode('text', { ...bemfGrey, x: left - 6, y: Y(y) + 4, 'text-anchor': 'end' }, yfmt(y)));
  }
  svg.append(bemfNode('line', { x1: left, x2: w - right, y1: h - bottom, y2: h - bottom, stroke: 'var(--cds-border-strong)' }),
    bemfNode('line', { x1: left, x2: left, y1: top, y2: h - bottom, stroke: 'var(--cds-border-strong)' }),
    bemfNode('text', { ...bemfGrey, x: (left + w - right) / 2, y: h - 6, 'text-anchor': 'middle' }, xlabel),
    bemfNode('text', { ...bemfGrey, x: 12, y: (top + h - bottom) / 2, 'text-anchor': 'middle', transform: `rotate(-90 12 ${(top + h - bottom) / 2})` }, ylabel));
  return { svg, X, Y, w, h, left, right, top, bottom };
}

function bemfPlots(d, r) {
  const S = bemf.supply, xmax = bemf.xmax, grid = [];
  for (let s = 0; s <= xmax; s += xmax / 150) grid.push(s);
  const regs = { kval: r.kval_run, int_speed: r.int_speed, st_slp: r.st_slp, fn: r.fn_slp_acc };
  const c = bemfCurvesFor(d, S, bemf.runA, regs, grid);
  const corner = r.int_speed * 0.0596;

  // 1. The two-segment line of the data sheet: output voltage over speed, and the voltage the motor needs
  const top = Math.min(S, Math.max(...c.needed, ...c.out) * 1.1), ystep = bemfNice(top / 4), ytop = Math.ceil(top / ystep) * ystep;
  const v = bemfAxes({ label: 'Output voltage over speed: KVAL at speed 0, slope ST_SLP up to INT_SPEED, then slope FN_SLP', xmax, ymin: 0, ymax: ytop, ystep, yfmt: y => y + ' V', xlabel: 'Speed [step/s]', ylabel: 'Phase voltage, peak [V]' });
  const { svg, X, Y } = v;
  const pts = a => grid.map((s, k) => `${X(s)},${Y(a[k])}`).join(' ');
  if (S <= ytop) svg.append(bemfNode('line', { x1: v.left, x2: v.w - v.right, y1: Y(S), y2: Y(S), stroke: 'var(--cds-support-error)', 'stroke-dasharray': '6 3' }),
    bemfNode('text', { ...bemfGrey, x: v.w - v.right - 4, y: Y(S) - 5, 'text-anchor': 'end' }, `Supply ${S} V`));
  svg.append(bemfNode('polyline', { fill: 'none', stroke: 'var(--cds-text-primary)', 'stroke-width': 1.5, 'stroke-dasharray': '5 3', points: pts(c.needed) }),
    bemfNode('polyline', { fill: 'none', stroke: BEMF_LINE, 'stroke-width': 2.5, points: pts(c.out) }));
  if (corner < xmax) {
    const yc = bemfOutputVolts([corner], S, regs.kval, regs.int_speed, regs.st_slp, regs.fn)[0];
    svg.append(bemfNode('line', { x1: X(corner), x2: X(corner), y1: v.top, y2: v.h - v.bottom, stroke: BEMF_LINE, 'stroke-dasharray': '2 3' }),
      bemfNode('circle', { cx: X(corner), cy: Y(yc), r: 4.5, fill: BEMF_LINE }),
      bemfNode('text', { ...bemfGrey, x: X(corner) + 6, y: v.top + 12 }, `INT_SPEED ${corner.toFixed(0)} step/s`));
  }
  const y0 = regs.kval / 256 * S, at = sp => bemfOutputVolts([sp], S, regs.kval, regs.int_speed, regs.st_slp, regs.fn)[0];
  svg.append(bemfNode('circle', { cx: X(0), cy: Y(y0), r: 4.5, fill: BEMF_LINE }),
    bemfNode('text', { ...bemfGrey, x: X(0) + 8, y: Y(y0) + 16 }, `KVAL ${regs.kval}`));
  if (corner < xmax) {
    const m1 = corner / 2, m2 = corner + (xmax - corner) / 2;
    svg.append(bemfNode('text', { ...bemfGrey, x: X(m1), y: Y(at(m1)) - 10, 'text-anchor': 'middle' }, 'ST_SLP'),
      bemfNode('text', { ...bemfGrey, x: X(m2), y: Y(at(m2)) - 10, 'text-anchor': 'middle' }, 'FN_SLP'));
  } else svg.append(bemfNode('text', { ...bemfGrey, x: X(xmax / 2), y: Y(at(xmax / 2)) - 10, 'text-anchor': 'middle' }, 'ST_SLP (INT_SPEED is beyond this range)'));
  const lx = v.w - v.right - 230, ly = v.h - v.bottom - 44;
  svg.append(bemfNode('line', { x1: lx, x2: lx + 26, y1: ly, y2: ly, stroke: BEMF_LINE, 'stroke-width': 2.5 }),
    bemfNode('text', { ...bemfGrey, x: lx + 32, y: ly + 4 }, 'Registers'),
    bemfNode('line', { x1: lx, x2: lx + 26, y1: ly + 18, y2: ly + 18, stroke: 'var(--cds-text-primary)', 'stroke-dasharray': '5 3' }),
    bemfNode('text', { ...bemfGrey, x: lx + 32, y: ly + 22 }, `Needed for ${bemf.runA} A (calculated)`));
  byId('bemf-volt-box').replaceChildren(svg);
  byId('bemf-volt-note').textContent = 'The driver adds KVAL + a slope times the speed to the supply fraction it applies: the line starts at KVAL, rises with ST_SLP up to INT_SPEED, then with FN_SLP. The dashed line is what the motor needs for the target current (resistance, inductance and back EMF). Where the two are apart the current is too low or too high. It stops at the supply voltage.';

  // 2. The current that follows
  const p = bemfAxes({ label: 'Calculated current over speed, in percent of the target', xmax, ymin: 60, ymax: 140, ystep: 20, yfmt: y => y + ' %', xlabel: 'Speed [step/s]', ylabel: 'Current [% of target]' });
  p.svg.append(bemfNode('polyline', { fill: 'none', stroke: BEMF_LINE, 'stroke-width': 2.5, points: grid.map((s, k) => `${p.X(s)},${p.Y(c.percent[k])}`).join(' ') }));
  if (r.limit_step_s !== null && r.limit_step_s < xmax) {
    p.svg.append(bemfNode('line', { x1: p.X(r.limit_step_s), x2: p.X(r.limit_step_s), y1: p.top, y2: p.h - p.bottom, stroke: 'var(--cds-support-error)', 'stroke-dasharray': '6 3' }),
      bemfNode('text', { ...bemfGrey, x: p.X(r.limit_step_s) - 6, y: p.top + 12, 'text-anchor': 'end' }, 'Supply limit'));
  }
  byId('bemf-plot-box').replaceChildren(p.svg);
  const fine = [], pc = bemfCurvesFor(d, S, bemf.runA, regs, r.speeds).percent;
  const within = pc;
  bemf.shownPercent = [Math.min(...within), Math.max(...within)];
  byId('bemf-summary').textContent = `${r.limit_step_s === null ? 'The full current holds up to 3000 step/s and above.' : `The supply keeps the full current up to ${r.limit_step_s} step/s.`} Calculated current: ${bemf.shownPercent[0].toFixed(0)}–${bemf.shownPercent[1].toFixed(0)} % of ${bemf.runA} A${bemf.edit ? ' with the edited values' : ''}.`;
}

function bemfShowApply() {
  const box = byId('bemf-axes');
  const count = typeof numAxes === 'number' ? numAxes : 0;
  const ok = typeof loadedCfg !== 'undefined' && loadedCfg != null && bemf.result;
  box.replaceChildren(...Array.from({ length: count }, (_, k) => el('label', { class: 'bemf-axis' },
    el('input', { type: 'checkbox', 'data-axis': k + 1, checked: bemf.axes.has(k + 1) }), ` ${k + 1}`)));
  if (count) box.prepend(el('span', {}, 'Motors '));
  byId('bemf-apply').disabled = !bemf.result || !bemf.axes.size;
  const note = byId('bemf-apply-note');
  if (bemf.pending && !loadedCfgNow()) note.replaceChildren('Waiting for a configuration: load a file (Load JSON) or connect a board, and these values are written in.');
  else if (!ok && !note.textContent) note.replaceChildren('To send these values to the Config tab, a configuration has to be loaded first (Load JSON, or Connect). Press → Config now and it is done as soon as one is loaded.');
}

const loadedCfgNow = () => typeof loadedCfg !== 'undefined' && loadedCfg != null;
function bemfApply() {
  const r = bemf.effective;
  if (!r) return;
  if (!loadedCfgNow()) {                  // nothing to write into yet: do it when a configuration arrives
    bemf.pending = true;
    byId('bemf-apply-note').replaceChildren('No configuration is loaded yet, so there is nothing to write into. ',
      el('button', { type: 'button', id: 'bemf-load', class: 'cds--btn cds--btn--tertiary cds--btn--sm cds--layout--size-sm' }, 'Load JSON…'),
      ' (or Connect a board). The values are written in as soon as it is loaded.');
    byId('bemf-load').addEventListener('click', () => byId('btn-load').click());
    return;
  }
  bemf.pending = false;
  const done = [], problems = [];
  for (const n of [...bemf.axes].sort((a, b) => a - b)) {
    const values = [...BEMF_AXIS_SETTINGS.map(([key, from]) => [key, r[from]]), ['KVAL_HOLD', r.kval_hold]];
    for (const [key, v] of values) {
      const problem = configFields.set('voltageMode.' + key, n, v);
      if (problem) problems.push(`motor ${n} ${key}: ${problem}`); else if (!done.includes(n)) done.push(n);
    }
  }
  byId('bemf-apply-note').replaceChildren((done.length ? `Written into the Config tab for motor ${done.join(', ')}: Edited, not saved yet. ` : '') + problems.join('; '), ...(done.length ? [' ', el('a', { href: '#config' }, 'Open the Config tab')] : []));
  if (done.length) setStatus(`BEMF values written for motor ${done.join(', ')}. Save to SD to keep them.`);
}

function bemfCopy() {
  const r = bemf.effective;
  if (!r) return;
  const text = `KVAL_RUN ${r.kval_run}\nKVAL_ACC ${r.kval_run}\nKVAL_DEC ${r.kval_run}\nKVAL_HOLD ${r.kval_hold}\nINT_SPEED ${r.int_speed}\nST_SLP ${r.st_slp}\nFN_SLP_ACC ${r.fn_slp_acc}\nFN_SLP_DEC ${r.fn_slp_dec}\n`;
  navigator.clipboard?.writeText(text).then(() => { byId('bemf-apply-note').textContent = 'Copied.'; }, () => { byId('bemf-apply-note').textContent = 'Copying failed.'; });
}

function renderBemf() {
  if (bemf.pending && loadedCfgNow() && bemf.result) { bemfApply(); }
  if (!bemf.built) buildBemf();
  bemfUpdate();
}
