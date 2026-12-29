// The buttons that stop all motors, in the header of every tab, and the Space key. Shown while the gate is open.

const ALL = 255;
const allMotors = () => Array.from({ length: gate.numMotors }, (_, i) => i + 1);

function renderStopBar() {
  const bar = document.getElementById('stop-bar');
  if (!bar.childElementCount) {
    bar.innerHTML =
      `<span id="running-tag" class="cds--tag tag-warn no-show" role="status">${t('stop.running')}</span>` +
      `<button type="button" id="btn-estop" class="${btnClass('danger')}" title="${escAttr(t('stop.estopTip'))}">${t('stop.estop')}</button>` +
      `<button type="button" id="btn-soft-stop-all" class="${btnClass('tertiary', 'sm')}" title="${escAttr(t('stop.softTip'))}">${t('stop.softAll')}</button>` +
      `<button type="button" id="btn-hard-hiz-all" class="${btnClass('tertiary', 'sm')}" title="${escAttr(t('stop.hizTip'))}">${t('stop.hizAll')}</button>`;
    // The header stays at the top while the page scrolls: what is under it must know its height.
    const header = document.getElementById('app-header');
    new ResizeObserver(() => document.documentElement.style.setProperty('--header-height', header.offsetHeight + 'px')).observe(header);
    document.getElementById('btn-estop').addEventListener('click', emergencyStop);
    document.getElementById('btn-soft-stop-all').addEventListener('click', () => stopCommand('/softStop', ALL));
    document.getElementById('btn-hard-hiz-all').addEventListener('click', () => stopCommand('/hardHiZ', ALL));
  }
  bar.hidden = gate.state !== 'ready';
  renderRunning();
}
function renderRunning() {
  const tag = document.getElementById('running-tag');
  if (tag) keepPlace(tag, motorsRunning());
}

function stopCommand(address, motorID) {
  Jog.forget(motorID);
  return sendOsc(address, 'i', [motorID]).catch(e => slog(address + ': ' + e.message));
}

// The motors that need /hardStop: all that are not in HiZ, also those of other hosts. /hardStop would energize a
// motor in HiZ, and a mechanism that is moved by hand would lock. null: the status of some motor is not known
// or too old, so all have to be stopped.
const ESTOP_FRESH_MS = 300;
function motorsToHardStop() {
  const now = performance.now(), ids = [];
  for (const id of allMotors()) {
    const m = Monitor.motors[id - 1], mine = Session.motors.get(id);
    if (!m?.status || now - m.statusAt > ESTOP_FRESH_MS) return null;
    // "HiZ" can be older than the command that has just started the motor.
    if (!m.status.hiz || m.status.motion || (mine && m.statusAt <= mine.at + ESTOP_FRESH_MS)) ids.push(id);
  }
  return ids;
}

// /hardStop before anything else; then ask until all motors stand. Ends the session.
async function emergencyStop() {
  Jog.forget(ALL);
  const ids = motorsToHardStop() ?? [ALL];
  const sent = Promise.all(ids.map(id => stopCommand('/hardStop', id)));
  // A motor that another host started after the last status shows itself in the answers: stop it too.
  const done = new Set(ids);
  const off = onOsc(({ address, args: [id, status] }) => {
    if (address !== '/status' || done.has(ALL) || done.has(id) || isStandingStatus(status)) return;
    done.add(id);
    stopCommand('/hardStop', id);
  });
  try {
    if ((await sent).includes(undefined) || gate.state !== 'ready') return;
    setStatus(t('stop.waiting'));
    const { stopped } = await Session.end({ others: allMotors(), hard: true });
    showStopResult(stopped);
  } finally { off(); }
}
function showStopResult(stopped) {
  if (stopped) { hideStopFailed(); setStatus(t('stop.done')); }
  else if (gate.state === 'ready') { showStopFailed(); setStatus(t('stop.notDone')); }
}

// Stays until it is closed, or until a later stop is confirmed.
function showStopFailed() {
  const el = document.getElementById('stop-failed');
  el.querySelector('.cds--inline-notification__title').textContent = t('stop.failedTitle');
  el.querySelector('.cds--inline-notification__subtitle').textContent = t('stop.failed');
  el.hidden = false;
}
function hideStopFailed() { document.getElementById('stop-failed').hidden = true; }

// Space = emergency stop, except
//   - while typing (a field, a list) has the focus;
//     (but never does it press Send for a motion in the Commands tab, for the reason below);
//   - on a Jog button, where holding Space jogs (but not while the mouse holds the button);
//   - while no motor is running, in the other tabs (there it scrolls, or presses the button that has the focus),
//     and on a control outside the pane of the Test run tab.
// In the Test run tab Space never presses a button: after a click on Run the focus is on Run, and a second
// Space after an emergency stop would start the motor again. Enter presses it.
let spaceStopped = -Infinity;          // time of the last stop by Space; for 1 s Space does nothing else than stop
function isSpaceForStop(e) {
  if ((e.code !== 'Space' && e.key !== ' ') || e.ctrlKey || e.altKey || e.metaKey || gate.state !== 'ready') return false;
  const el = e.target instanceof Element ? e.target : document.body;
  if (el.closest('input, select, textarea, [contenteditable]')) return false;
  if (el.closest('.jog') && Jog.by !== 'pointer') return false;
  if (performance.now() - spaceStopped < 1000) return true;
  if (motorsRunning() || el.closest('[data-starts-motor]')) return true;
  if (document.getElementById('pane-testrun').hidden) return false;
  return !el.closest('button, a, summary') || !!el.closest('#pane-testrun, #stop-bar') || Session.motors.size > 0;
}
document.addEventListener('keydown', e => {
  if (!isSpaceForStop(e)) return;
  e.preventDefault();
  e.stopPropagation();
  spaceStopped = performance.now();
  if (!e.repeat) emergencyStop();
}, true);
document.addEventListener('keyup', e => {      // Firefox presses a button at the key-up
  if (e.key === ' ' && performance.now() - spaceStopped < 1000) { e.preventDefault(); e.stopPropagation(); }
}, true);
