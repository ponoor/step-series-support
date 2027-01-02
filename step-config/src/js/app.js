// The page as a whole: versions, status line, tabs, buttons of the toolbar, start. The last source of the
// build: everything it calls while the page loads is defined in the files before it.

// ── Versions ─────────────────────────────────────────────────────────────────
// The tool has its own version, separate from the firmware (see README, Changelog).
const TOOL_VERSION = '2.4.0';
const MIN_FIRMWARE = '2.1.0';      // oldest firmware with the USB serial protocol the tool uses
const TESTED_FIRMWARE = '2.4.0';   // firmware the tool was checked against

// ── UI helpers ────────────────────────────────────────────────────────────────
function setConnected(on) {
  const tag = document.getElementById('conn-dot');
  const [text, colour] = !navigator.serial ? ['Not supported', 'tag-warn'] : on ? ['Connected', 'cds--tag--green'] : ['Disconnected', 'cds--tag--gray'];
  tag.textContent = text;
  tag.className = 'cds--tag ' + colour;
  const btn = document.getElementById('btn-connect');
  btn.textContent = on ? '✕ Disconnect' : '⬡ Connect';
  btn.className = btnClass(on ? 'secondary' : 'primary');
  ['btn-read','btn-save','btn-reboot','btn-poll'].forEach(id => {
    document.getElementById(id).disabled = !on;
  });
  if (!on) stopPoll();
}

function setStatus(msg) { document.getElementById('status-msg').textContent = msg; }

// A notification for 9 s. kind 'warning': something to know, nothing failed.
let errTimer = null;
function showErr(msg, kind = 'error') {
  const el = document.getElementById('err-banner');
  el.classList.toggle('cds--inline-notification--error', kind === 'error');
  el.classList.toggle('cds--inline-notification--warning', kind === 'warning');
  el.querySelector('use').setAttribute('href', '#i-' + kind);
  el.querySelector('.cds--inline-notification__title').textContent = kind === 'error' ? 'Error' : 'Warning';
  el.querySelector('.cds--inline-notification__subtitle').textContent = msg;
  el.hidden = false;
  clearTimeout(errTimer);      // or the timer of an earlier message would hide this one
  errTimer = setTimeout(dismissErr, 9000);
}
function dismissErr() { clearTimeout(errTimer); document.getElementById('err-banner').hidden = true; }

// The text of a `?` button (class tip): the browser shows its title to a mouse; a click, Enter or Space
// shows it in #tip-box, for the keyboard and for touch. Esc, a click elsewhere or leaving the button closes it.
let openTip = null;
function closeTip() {
  if (!openTip) return;
  openTip.title = document.getElementById('tip-box').textContent;
  openTip.setAttribute('aria-expanded', 'false');
  document.getElementById('tip-box').hidden = true;
  openTip = null;
}
function showTip(btn) {
  if (btn === openTip) return;
  closeTip();
  const box = document.getElementById('tip-box');
  box.textContent = btn.title;
  btn.removeAttribute('title');            // not twice on the screen
  btn.setAttribute('aria-expanded', 'true');
  box.hidden = false;
  openTip = btn;
  const b = btn.getBoundingClientRect(), w = box.offsetWidth, h = box.offsetHeight;
  box.style.left = Math.max(8, Math.min(b.left - 16, document.documentElement.clientWidth - w - 8)) + 'px';
  box.style.top = (b.bottom + 6 + h > window.innerHeight ? Math.max(8, b.top - h - 6) : b.bottom + 6) + 'px';
}
function toggleTip(btn) { if (btn === openTip) closeTip(); else showTip(btn); }
document.addEventListener('click', e => {
  const btn = e.target.closest('.tip');
  if (btn?.matches('.lock')) showTip(btn); else if (btn) toggleTip(btn); else closeTip();
});
// The lock of a control that cannot be used now says why as soon as it has the focus, or the mouse is on it or on the control.
// The control itself gets no events while it is disabled, so the box around both (class lockable) takes them.
document.addEventListener('focusin', e => { if (e.target.matches('.lock')) showTip(e.target); });
document.addEventListener('mouseover', e => {
  const lock = e.target.closest?.('.lockable')?.querySelector('.lock:not([hidden], .no-show)');
  if (lock) showTip(lock); else if (openTip?.matches('.lock') && openTip !== document.activeElement) closeTip();
});
document.addEventListener('keydown', e => { if (e.key === 'Escape') closeTip(); });
document.addEventListener('focusout', e => { if (e.target === openTip) closeTip(); });
document.addEventListener('scroll', closeTip, true);
window.addEventListener('resize', closeTip);

// ── Tabs ─────────────────────────────────────────────────────────────────────
// The hash of the URL chooses the tab: #config, #testrun, #servo, #commands, and #commands/run for one command
// (#commands/combine/run is /combine/run). An empty or unknown hash is Config. The connection, the
// toolbar and the status line belong to all tabs; changing the tab does not touch the connection.
const TABS = ['config', 'testrun', 'commands', 'servo'];
function parseRoute(hash) {
  const [name, ...rest] = String(hash).replace(/^#/, '').split('/');
  const path = rest.filter(Boolean).join('/');
  if (!TABS.includes(name)) return { tab: 'config', address: null };
  let address = null;
  if (name === 'commands' && path) {
    try { address = '/' + decodeURIComponent(path); } catch (_) {}      // a broken % escape: no command
  }
  return { tab: name, address };
}

function showRoute() {
  const route = parseRoute(location.hash);
  for (const name of TABS) {
    document.getElementById('pane-' + name).hidden = name !== route.tab;
    const link = document.getElementById('tab-' + name);
    link.classList.toggle('cds--tabs__nav-item--selected', name === route.tab);
    if (name === route.tab) link.setAttribute('aria-current', 'page'); else link.removeAttribute('aria-current');
  }
  if (route.tab === 'commands') showCommand(route.address);
  if (route.tab === 'servo') { Monitor.selected = Servo.id; Poll.n = 0; updateServo(); }
}

// The state of the test run on this connection, for the tabs that need it. When the gate is not open,
// `body` is inert: nothing in it can be clicked, typed into or reached with the keyboard.
const GATE_TEXT = { none: 'gate.none', checking: 'gate.checking', unsupported: 'gate.unsupported', ready: 'gate.ready' };
function renderGateLine(el) {
  el.dataset.gate = gate.state;
  const old = gate.state === 'unsupported' && gate.firmware && !fwAtLeast(gate.firmware, ...OSC_MIN_FW);
  el.textContent = old ? t('gate.oldFirmware', { version: gate.firmware.join('.') }) + ' ' : t(GATE_TEXT[gate.state]);
  if (!old) return;
  const link = document.createElement('a');
  Object.assign(link, { href: DOCS_SITE + 'maintenance/firmware-update/', target: '_blank', rel: 'noopener', textContent: t('gate.update') });
  el.append(link);
}
function renderGate(statusEl, bodyEl) {
  renderGateLine(statusEl);
  bodyEl.inert = gate.state !== 'ready';
}

// ── Button wiring ─────────────────────────────────────────────────────────────
document.getElementById('btn-connect').addEventListener('click', async () => {
  if (port) {
    const lost = appliedNote();
    if (lost && !await confirmDialog(lost, { ok: t('val.disconnect'), danger: true })) return;
    if (port) await disconnect();
    setStatus('Disconnected');
  }
  else await connectSerial();
});
document.getElementById('btn-read').addEventListener('click', async () => {
  if (await mayDropChanges()) await cmdReadConfig();
});
document.getElementById('btn-save').addEventListener('click', () => cmdSaveConfig());
document.getElementById('btn-reboot').addEventListener('click', async () => {
  await askReboot('Reboot the board now?\n\nUnsaved changes will be lost.');
});
document.getElementById('sd-filename').addEventListener('input', showFilenameState);
document.getElementById('btn-poll').addEventListener('click', () => togglePoll());
document.getElementById('btn-load').addEventListener('click', () => document.getElementById('file-input').click());
document.getElementById('btn-download').addEventListener('click', () => downloadConfig());
for (const [id, open] of [['btn-expand-all', true], ['btn-collapse-all', false]])
  document.getElementById(id).addEventListener('click', () => {
    document.querySelectorAll('#pane-config details').forEach(d => { d.open = open; });
  });

// ── Init ──────────────────────────────────────────────────────────────────────
(function init() {
  setConnected(false);
  if (!navigator.serial) {
    document.getElementById('no-serial').hidden = false;
    document.getElementById('btn-connect').disabled = true;
  }
  document.getElementById('tool-ver').textContent = `v${TOOL_VERSION} · checked with firmware v${TESTED_FIRMWARE}`;
  renderNetwork();
  renderAllTables();
  renderTestrun();
  renderCommands();
  renderServo();
  renderStopBar();
  onGateChange(() => { renderStopBar(); renderTestrun(); renderCommands(); renderServo(); });
  configFields.onChange(updateValues);
  Monitor.onChange(() => { renderRunning(); updateTestrun(); updateCommands(); updateServo(); });
  window.addEventListener('hashchange', showRoute);
  showRoute();
})();
