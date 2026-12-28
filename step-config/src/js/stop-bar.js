// The buttons that stop all motors, in the header of every tab, and the Space key. Shown while the gate is open.

const ALL = 255;
const allMotors = () => Array.from({ length: gate.numMotors }, (_, i) => i + 1);

function renderStopBar() {
  const bar = document.getElementById('stop-bar');
  if (!bar.childElementCount) {
    bar.innerHTML =
      `<span id="running-tag" class="cds--tag tag-warn" role="status" hidden>${t('stop.running')}</span>` +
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
  if (tag) tag.hidden = !sessionMoves();
}

function stopCommand(address, motorID) {
  Jog.forget(motorID);
  return sendOsc(address, 'i', [motorID]).catch(e => slog(address + ': ' + e.message));
}

// /hardStop to all motors, also those of other hosts, before anything else; then ask until all of them stand.
// Ends the session.
async function emergencyStop() {
  const sent = stopCommand('/hardStop', ALL);
  if (!await sent) return;
  setStatus(t('stop.waiting'));
  const { stopped } = await Session.end({ others: allMotors() });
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
//   - on a Jog button, where holding Space jogs (but not while the mouse holds the button);
//   - on a control outside the Test run tab while no motor of this page is running: there it works as usual.
// In the Test run tab Space never presses a button: after a click on Run the focus is on Run, and a second
// Space after an emergency stop would start the motor again. Enter presses it.
let spaceStopped = -Infinity;          // time of the last stop by Space; for 1 s Space does nothing else than stop
function isSpaceForStop(e) {
  if ((e.code !== 'Space' && e.key !== ' ') || e.ctrlKey || e.altKey || e.metaKey || gate.state !== 'ready') return false;
  const el = e.target instanceof Element ? e.target : document.body;
  if (el.closest('input, select, textarea, [contenteditable]')) return false;
  if (el.closest('.jog') && Jog.by !== 'pointer') return false;
  if (performance.now() - spaceStopped < 1000) return true;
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
