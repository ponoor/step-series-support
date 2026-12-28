// The page as a whole: versions, status line, tabs, buttons of the toolbar, start. The last source of the
// build: everything it calls while the page loads is defined in the files before it.

// ── Versions ─────────────────────────────────────────────────────────────────
// The tool has its own version, separate from the firmware (see README, Changelog).
const TOOL_VERSION = '2.2.0';
const MIN_FIRMWARE = '2.1.0';      // oldest firmware with the USB serial protocol the tool uses
const TESTED_FIRMWARE = '2.3.0';   // firmware the tool was checked against

// ── UI helpers ────────────────────────────────────────────────────────────────
function setConnected(on) {
  document.getElementById('conn-dot').className = 'dot' + (on ? ' on' : '');
  const btn = document.getElementById('btn-connect');
  btn.textContent = on ? '✕ Disconnect' : '⬡ Connect';
  btn.className = on ? 'danger' : 'primary';
  ['btn-read','btn-save','btn-reboot','btn-poll'].forEach(id => {
    document.getElementById(id).disabled = !on;
  });
  if (!on) stopPoll();
}

function setStatus(msg) { document.getElementById('status-msg').textContent = msg; }

function showErr(msg) {
  const el = document.getElementById('err-banner');
  el.textContent = '⚠ ' + msg;
  el.style.display = 'block';
  setTimeout(() => { el.style.display = 'none'; }, 9000);
}

// ── Tabs ─────────────────────────────────────────────────────────────────────
// The hash of the URL chooses the tab: #config, #testrun, #commands, and #commands/run for one command
// (#commands/combine/run is /combine/run). An empty or unknown hash is Config. The connection, the
// toolbar and the status line belong to all tabs; changing the tab does not touch the connection.
const TABS = ['config', 'testrun', 'commands'];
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
    if (name === route.tab) link.setAttribute('aria-current', 'page'); else link.removeAttribute('aria-current');
  }
  if (route.tab === 'commands') showCommand(route.address);
}

// The state of the test run on this connection, for the tabs that need it. When the gate is not open,
// `body` is inert: nothing in it can be clicked, typed into or reached with the keyboard.
const GATE_TEXT = { none: 'gate.none', checking: 'gate.checking', unsupported: 'gate.unsupported', ready: 'gate.ready' };
function renderGate(statusEl, bodyEl) {
  statusEl.textContent = t(GATE_TEXT[gate.state]);
  statusEl.dataset.gate = gate.state;
  bodyEl.inert = gate.state !== 'ready';
}

// ── Button wiring ─────────────────────────────────────────────────────────────
document.getElementById('btn-connect').addEventListener('click', async () => {
  if (port) { await disconnect(); setStatus('Disconnected'); }
  else await connectSerial();
});
document.getElementById('btn-read').addEventListener('click', () => cmdReadConfig());
document.getElementById('btn-save').addEventListener('click', () => cmdSaveConfig());
document.getElementById('btn-reboot').addEventListener('click', async () => {
  if (confirm('Reboot the board now?\n\nUnsaved changes will be lost.')) await cmdReboot();
});
document.getElementById('sd-filename').addEventListener('input', showFilenameState);
document.getElementById('btn-poll').addEventListener('click', () => togglePoll());
document.getElementById('btn-load').addEventListener('click', () => document.getElementById('file-input').click());
document.getElementById('btn-download').addEventListener('click', () => downloadConfig());

// ── Init ──────────────────────────────────────────────────────────────────────
(function init() {
  if (!navigator.serial) {
    document.getElementById('no-serial').style.display = 'block';
    document.getElementById('btn-connect').disabled = true;
  }
  document.getElementById('tool-ver').textContent = `v${TOOL_VERSION} · checked with firmware v${TESTED_FIRMWARE}`;
  renderNetwork();
  renderAllTables();
  renderTestrun();
  renderCommands();
  onGateChange(() => { renderTestrun(); renderCommands(); });
  window.addEventListener('hashchange', showRoute);
  showRoute();
})();
