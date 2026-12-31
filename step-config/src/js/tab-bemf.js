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

const bemf = { built: false, motor: '', runA: null, holdA: null, holdTouched: false, supply: 24, driver: 'L6470', driverTouched: false, axes: new Set([1]), manual: { r: 1.7, l: 4, ke: 0.015, rated: 1.0, steps: 200 }, result: null };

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
      el('table', { id: 'bemf-table', class: 'bemf-table mono' }),
      el('p', { id: 'bemf-summary' }),
      el('p', { id: 'bemf-basis' }),
      el('ul', { id: 'bemf-notes', class: 'run-note' }),
      el('div', { id: 'bemf-plot-box', class: 'curve' }),
      el('div', { class: 'bemf-row' },
        el('div', { id: 'bemf-axes', class: 'bemf-axes' }),
        el('button', { type: 'button', id: 'bemf-apply', class: 'cds--btn cds--btn--primary cds--btn--sm cds--layout--size-sm' }, '→ Config'),
        el('button', { type: 'button', id: 'bemf-copy', class: 'cds--btn cds--btn--tertiary cds--btn--sm cds--layout--size-sm' }, 'Copy values')),
      el('p', { id: 'bemf-apply-note', class: 'run-note', role: 'status' })));
  select.addEventListener('change', () => { bemf.motor = select.value; bemf.holdTouched = false; bemfDefaultCurrents(); bemfUpdate(true); });
  byId('bemf-driver').addEventListener('change', e => { bemf.driver = e.target.value; bemf.driverTouched = true; bemfUpdate(); });
  byId('bemf-supply').addEventListener('input', e => { bemf.supply = e.target.valueAsNumber; bemfUpdate(); });
  byId('bemf-run').addEventListener('input', e => { bemf.runA = e.target.valueAsNumber; bemfUpdate(); });
  byId('bemf-hold').addEventListener('input', e => { bemf.holdA = e.target.valueAsNumber; bemf.holdTouched = true; bemfUpdate(); });
  for (const [id, key] of [['r', 'r'], ['l', 'l'], ['ke', 'ke'], ['rated', 'rated'], ['steps', 'steps']]) {
    byId('bemf-' + id).addEventListener('input', e => { bemf.manual[key] = e.target.valueAsNumber; if (key === 'rated') bemfDefaultCurrents(); bemfUpdate(); });
  }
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

function bemfUpdate(redrawInputs) {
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
  bemf.result = r.error ? null : r;
  byId('bemf-error').hidden = !r.error;
  byId('bemf-error').textContent = r.error || '';
  byId('bemf-result').hidden = !!r.error;
  if (r.error) return;
  const hold = bemf.holdA > 0 ? bemfHoldKval(d, bemf.supply, bemf.holdA) : 0;
  r.kval_hold = hold;
  byId('bemf-table').replaceChildren(
    el('tr', {}, ...['KVAL_RUN', 'KVAL_ACC', 'KVAL_DEC', 'KVAL_HOLD', 'INT_SPEED', 'ST_SLP', 'FN_SLP_ACC', 'FN_SLP_DEC'].map(k => el('th', {}, k))),
    el('tr', {}, ...[r.kval_run, r.kval_run, r.kval_run, hold, r.int_speed, r.st_slp, r.fn_slp_acc, r.fn_slp_dec].map(v => el('td', {}, String(v)))));
  const limit = r.limit_step_s === null ? 'The full current holds up to 3000 step/s and above.' : `The supply keeps the full current up to ${r.limit_step_s} step/s.`;
  byId('bemf-summary').textContent = `${limit} Calculated current: ${r.predicted_percent[0].toFixed(0)}–${r.predicted_percent[1].toFixed(0)} % of ${bemf.runA} A.`;
  byId('bemf-basis').replaceChildren(el('span', { class: `cds--tag cds--tag--sm cds--layout--size-sm ${BEMF_BASIS_TAG[r.basis]}` }, r.basis), ' ' + BEMF_BASIS_TEXT[r.basis]);
  const notes = [...r.reasons];
  if (r.data_status === 'provisional') notes.push('The measurement of this motor is provisional: its current sensor was faulty and is being replaced.');
  if (r.data_status === 'estimated') notes.push('Dead zone and driver resistance are those of one measured motor; inductance of the list was 1.5 times too small for that motor. Check the current of your motor.');
  notes.push('KVAL_ACC and KVAL_DEC are the same as KVAL_RUN, FN_SLP_ACC and FN_SLP_DEC are the same value: the current during acceleration was not measured.');
  if (bemf.driver === 'powerSTEP01') notes.push('powerSTEP01 was not measured. In current mode (TVAL) the BEMF compensation is not used.');
  byId('bemf-notes').replaceChildren(...notes.map(n => el('li', {}, n)));
  bemfPlot(r);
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

function bemfPlot(r) {
  const w = 640, h = 200, left = 36, top = 8, right = 8, bottom = 24, lo = 60, hi = 140, xmax = r.speeds[r.speeds.length - 1];
  const X = s => left + (w - left - right) * s / xmax, Y = p => top + (h - top - bottom) * (1 - (Math.min(hi, Math.max(lo, p)) - lo) / (hi - lo));
  const ns = 'http://www.w3.org/2000/svg', n = (tag, a, text) => { const e = document.createElementNS(ns, tag); for (const k in a) e.setAttribute(k, a[k]); if (text) e.textContent = text; return e; };
  const svg = n('svg', { viewBox: `0 0 ${w} ${h}`, class: 'curve-svg', role: 'img', 'aria-label': 'Calculated current over speed, in percent of the target' });
  for (const p of [80, 100, 120]) {
    svg.append(n('line', { x1: left, x2: w - right, y1: Y(p), y2: Y(p), stroke: 'var(--cds-border-subtle)', 'stroke-dasharray': p === 100 ? '' : '3 3' }),
      n('text', { x: left - 4, y: Y(p) + 4, 'text-anchor': 'end', 'font-size': 11, fill: 'var(--cds-text-secondary)' }, p + '%'));
  }
  svg.append(n('polyline', { fill: 'none', stroke: 'var(--ponoor-brown, var(--cds-button-primary))', 'stroke-width': 2, points: r.speeds.map((s, k) => `${X(s)},${Y(r.percent[k])}`).join(' ') }),
    n('text', { x: w - right, y: h - 6, 'text-anchor': 'end', 'font-size': 11, fill: 'var(--cds-text-secondary)' }, `speed 0–${xmax} step/s`));
  byId('bemf-plot-box').replaceChildren(svg);
}

function bemfShowApply() {
  const box = byId('bemf-axes');
  const count = typeof numAxes === 'number' ? numAxes : 0;
  const ok = typeof loadedCfg !== 'undefined' && loadedCfg != null && bemf.result;
  box.replaceChildren(...Array.from({ length: count }, (_, k) => el('label', { class: 'bemf-axis' },
    el('input', { type: 'checkbox', 'data-axis': k + 1, checked: bemf.axes.has(k + 1) }), ` ${k + 1}`)));
  if (count) box.prepend(el('span', {}, 'Motors '));
  byId('bemf-apply').disabled = !ok || !bemf.axes.size;
  byId('bemf-apply-note').textContent = ok ? '' : 'Load a file or connect a board to write the values into the Config tab. Without it the values can be copied.';
}

function bemfApply() {
  const r = bemf.result;
  if (!r) return;
  const done = [], problems = [];
  for (const n of [...bemf.axes].sort((a, b) => a - b)) {
    const values = [...BEMF_AXIS_SETTINGS.map(([key, from]) => [key, r[from]]), ['KVAL_HOLD', r.kval_hold]];
    for (const [key, v] of values) {
      const problem = configFields.set('voltageMode.' + key, n, v);
      if (problem) problems.push(`motor ${n} ${key}: ${problem}`); else if (!done.includes(n)) done.push(n);
    }
  }
  byId('bemf-apply-note').textContent = (done.length ? `Written into the Config tab for motor ${done.join(', ')}: Edited, not saved yet. ` : '') + problems.join('; ');
  if (done.length) setStatus(`BEMF values written for motor ${done.join(', ')}. Save to SD to keep them.`);
}

function bemfCopy() {
  const r = bemf.result;
  if (!r) return;
  const text = `KVAL_RUN ${r.kval_run}\nKVAL_ACC ${r.kval_run}\nKVAL_DEC ${r.kval_run}\nKVAL_HOLD ${r.kval_hold}\nINT_SPEED ${r.int_speed}\nST_SLP ${r.st_slp}\nFN_SLP_ACC ${r.fn_slp_acc}\nFN_SLP_DEC ${r.fn_slp_dec}\n`;
  navigator.clipboard?.writeText(text).then(() => { byId('bemf-apply-note').textContent = 'Copied.'; }, () => { byId('bemf-apply-note').textContent = 'Copying failed.'; });
}

function renderBemf() {
  if (!bemf.built) buildBemf();
  bemfUpdate();
}
