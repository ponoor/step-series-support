// The connection to the board: opening and closing the port, the bytes in both directions, the gate for
// OSC frames, the heartbeat and the test-run session. The only file that touches Web Serial.

// ── State ────────────────────────────────────────────────────────────────────
let port = null, reader = null, writer = null;
let rxBuf = '';
let lineQ = [], lineWaiters = [];
let lastPort = null;        // the port last connected; reconnect() looks for a usable port again, it does not reopen this object
let reconnectCandidate = null; // port of the last 'connect' event of navigator.serial
let closing = false; // closeConn() is running: the loop ending because of its reader.cancel() is not a lost device
let intentionalClose = false; // suppresses the disconnect banner during cmdReboot()

// ── Serial: connect / disconnect ─────────────────────────────────────────────
// A lost device can leave a promise of Web Serial (read, write, close, open) pending for good, so
// every await on the port has a time limit, and the state is reset whatever happens.
const T0 = performance.now();
const CLOSE_STEP_MS = 1000;   // each step of closeConn()
const SEND_MS = 3000;         // writer.write()
const OPEN_MS = 12000;        // port.open() + the first read of the configuration
const GETPORTS_MS = 1500;
function slog(msg) {
  console.log('[serial] ' + msg + ' (+' + Math.round(performance.now() - T0) + ' ms)');
}
// Resolves with the result of p; rejects with its error, or with {timeout:true} after ms.
function withTimeout(p, ms, what) {
  let tid;
  const t = new Promise((_, rej) => {
    tid = setTimeout(() => { const e = new Error(what + ' did not finish in ' + ms + ' ms'); e.timeout = true; rej(e); }, ms);
  });
  return Promise.race([p, t]).finally(() => clearTimeout(tid));
}
// One step of closing: never throws and never takes longer than ms.
async function step(what, p, ms = CLOSE_STEP_MS) {
  const t = performance.now();
  try {
    await withTimeout(Promise.resolve(p), ms, what);
    slog('close: ' + what + ' ok (' + Math.round(performance.now() - t) + ' ms)');
  } catch (e) {
    slog('close: ' + what + (e?.timeout ? ' TIMEOUT' : ' failed: ' + (e?.message ?? e)) + ' (' + Math.round(performance.now() - t) + ' ms)');
  }
}

async function connectSerial() {
  try {
    slog('connect: requestPort');
    port = await navigator.serial.requestPort();
    lastPort = port;
    await openAndRead('Connected — reading config…');
  } catch (e) {
    slog('connect failed: ' + e.message);
    setStatus('Connection failed: ' + e.message);
    resetConn();
  }
}

async function openAndRead(statusMsg) {
  await withTimeout(_openPort(statusMsg), OPEN_MS, 'Opening the port');
}

// Forget the streams and the port, whatever state they are in.
function resetConn() {
  port = null; reader = null; writer = null;
  setGate('none');
  rxBuf = ''; lineQ = []; lineWaiters = [];
  setConnected(false);
}

// Open port, set up streams, start read loop, then read config.
// Callers must set `port` before calling. Handles stale-open state.
async function _openPort(statusMsg) {
  // If the port object is still in an open state from a previous session
  // (e.g. port.close() failed silently after an unexpected disconnect),
  // force it closed before re-opening.
  if (port.readable !== null) {
    await step('stale port.close()', port.close());
  }
  // SAMD21 native USB CDC ignores baud rate; 9600 is for Web Serial API compliance only
  slog('open: port.open()');
  await port.open({ baudRate: 9600 });
  slog('open: port opened');

  // Bytes in both directions: OSC frames are not text (see RxSplitter).
  reader = port.readable.getReader();
  writer = port.writable.getWriter();
  writer.closed.catch(() => {});
  awaited.clear();
  setGate('checking');                 // not known yet for this connection

  runReadLoop();
  setConnected(true);
  setStatus(statusMsg);
  await cmdReadConfig({ connecting: true });
}

async function runReadLoop() {
  const r = reader;
  const dec = new TextDecoder();       // streaming: a character may be cut between chunks
  const rx = new RxSplitter({
    onText: bytes => {
      rxBuf += dec.decode(bytes, { stream: true });
      let idx;
      while ((idx = rxBuf.indexOf('\n')) >= 0) {
        const line = rxBuf.slice(0, idx).trim();
        rxBuf = rxBuf.slice(idx + 1);
        if (line) deliverLine(line);
      }
    },
    onFrame: bytes => {
      let msg;
      try { msg = OSC.decode(bytes); }
      catch (_) { rxDiag.badMessages++; return; }
      deliverOsc(msg);
    },
    onError: () => { rxDiag.notFrames++; },
  });
  try {
    while (true) {
      const { value, done } = await r.read();
      if (r !== reader) return;        // a read of an earlier connection that ended late: not for this one
      if (done) { handleDisconnect(); break; }
      rx.push(value);
    }
  } catch (e) {
    if (r === reader) handleDisconnect();
  }
}

// ── OSC frames: the gate ─────────────────────────────────────────────────────
// Firmware up to v2.3.0 runs every byte it receives as a one-letter command: `/getVersion` holds
// 't' (testMotion(): moves all motors) and an argument or address with an 'R' reboots the board. So
// frames are written only by sendOsc(), and only while the gate is 'ready': a `G` or `T` reply of THIS
// connection had a firmware version of 2.4.0 or later and an integer board.oscSerial of 1 or more (the
// stage of the entry: a later stage keeps what the earlier ones promise).
//   none         no connection (also from the moment it starts to close)
//   checking     connected, no reply with a version yet
//   unsupported  the last reply does not say that the board takes frames
// The state is separate from `lastFw`, which every Read from Board clears for a moment.
const OSC_MIN_FW = [2, 4];
const gate = { state: 'none', numMotors: 0, product: '', hasLimit: false, hasBrake: null, firmware: null };        // hasBrake null: no `G` reply yet. firmware: [2, 3, 0], or null
const gateListeners = new Set();
function onGateChange(f) { gateListeners.add(f); return () => gateListeners.delete(f); }
function setGate(state, numMotors = 0) {
  const changed = gate.state !== state;
  gate.state = state;
  gate.numMotors = numMotors;
  if (state !== 'ready') { Session.drop(); gate.hasBrake = null; }
  if (changed) for (const f of gateListeners) f(gate);
}

function fwAtLeast(fw, major, minor) {
  return Array.isArray(fw) && fw.length >= 2 && fw.every(Number.isInteger) &&
    (fw[0] > major || (fw[0] === major && fw[1] >= minor));
}
function hasOscEntry(board) {
  return fwAtLeast(board.firmwareVersion, ...OSC_MIN_FW) && Number.isInteger(board.oscSerial) && board.oscSerial >= 1;
}

// Every JSON line comes through here. The replies of `G` and `T` have a `board`; the others (`{`, `F`,
// `R`) and a line that cannot be read say nothing about the version and leave the gate as it is.
function checkGate(line) {
  if (!port || closing) return;
  let reply;
  try { reply = JSON.parse(line); } catch (_) { return; }
  const board = reply?.board;
  if (!board || typeof board !== 'object') return;
  const fw = board.firmwareVersion;
  gate.firmware = Array.isArray(fw) && fw.length >= 2 && fw.every(Number.isInteger) ? fw : null;
  if (!hasOscEntry(board)) { setGate('unsupported'); return; }
  gate.product = String(board.product ?? '');
  if (reply.driverSettings) {            // a `G` reply has only the keys of the parts the board has
    gate.hasLimit = 'limitSwMode' in reply.driverSettings;
    gate.hasBrake = 'electromagnetBrakeEnable' in reply.driverSettings;
  }
  setGate('ready', board.numMotors ?? reply.motors?.length ?? 0);
}

// ── OSC frames: sending and receiving ────────────────────────────────────────
const msgLog = new MsgLog();
const oscListeners = new Set();
function onOsc(f) { oscListeners.add(f); return () => oscListeners.delete(f); }      // f({address, types, args}, kind of replyKind())

// For developers: what was received and thrown away. The board may give up a frame in the middle when the
// computer does not read (it then has no END), so a broken message is nothing to report to the user.
const rxDiag = { badMessages: 0, notFrames: 0 };

// The heartbeat and the polling (motor-monitor.js) would fill the log, so they are sent `quiet`: neither
// the request nor its reply is logged. The replies to one kind of request come in the order of the
// requests, so remember for each request whether it was quiet. A message nobody asked for is a report.
const awaited = new Map();             // address of the reply -> [{t, quiet, left}]
const REPLY_MS = 2000;                 // an older request got no reply
const REPLY_OF = new Map(OSC_COMMANDS.commands.filter(c => c.response.length && !c.response[0].when)        // the commands that are always answered
  .map(c => [c.address, c.response[0].message]));
function awaitReply(address, args, quiet) {
  const reply = REPLY_OF.get(address);
  if (!reply) return;
  if (!awaited.has(reply)) awaited.set(reply, []);
  awaited.get(reply).push({ t: performance.now(), quiet, left: args[0] === 255 ? gate.numMotors : 1 });
}
// How many replies to this address are still to come, for requests that were sent already.
const pendingReplies = reply => (awaited.get(reply) ?? []).reduce((sum, r) => sum + (performance.now() - r.t < REPLY_MS ? r.left : 0), 0);
function replyKind(address) {          // 'quiet', 'asked' or 'report'
  const list = awaited.get(address) ?? [];
  while (list.length && performance.now() - list[0].t > REPLY_MS) list.shift();
  if (!list.length) return 'report';
  const req = list[0];
  if (--req.left <= 0) list.shift();
  return req.quiet ? 'quiet' : 'asked';
}

function deliverOsc(msg) {
  const error = msg.address.startsWith('/error/') ? String(msg.args[0] ?? '') : null;
  const kind = error === null ? replyKind(msg.address) : 'asked';
  if (kind !== 'quiet') msgLog.add({ dir: 'rx', ...msg, error, report: kind === 'report' });
  for (const f of oscListeners) f(msg, kind);
}

// The only function that writes a frame. sendOsc('/run', 'if', [2, 1000]): true when the frame was
// handed to the port, false when nothing was sent. true does not mean that the board has it (the
// browser takes about 255 bytes ahead): see stopMotors(). Throws when the arguments do not fit the
// types, or when the connection is lost.
// `quiet`: do not log it, nor its reply. `heartbeat`: quiet, and do not queue behind a write that has not
// finished (it would delay a stop).
// To move a motor use sendMotion().
const STOP_COMMANDS = ['/softStop', '/hardStop', '/softHiZ', '/hardHiZ'];
const sendListeners = new Set();
// f(address, args) for every frame that sendOsc() is about to write (the Servo tab follows the servo mode with it).
function onOscSent(f) { sendListeners.add(f); return () => sendListeners.delete(f); }
async function sendOsc(address, types = '', args = [], { heartbeat = false, quiet = heartbeat } = {}) {
  if (!writer || gate.state !== 'ready') return false;
  if (heartbeat && writer.desiredSize <= 0) return false;
  let frame;
  try { frame = slipEncode(OSC.encode(address, types, ...args)); }
  catch (e) { msgLog.add({ dir: 'tx', address, types, args, error: 'not sent: ' + e.message }); throw e; }
  awaitReply(address, args, quiet);
  if (!quiet) msgLog.add({ dir: 'tx', address, types, args });
  if (STOP_COMMANDS.includes(address.replace('/combine', ''))) for (const id of address.startsWith('/combine') ? args : [args[0]]) Session.stopSent(id);
  for (const f of sendListeners) f(address, args);
  await sendBytes(frame);
  return true;
}

// The only way for the page to start a motor. motors: those that the command starts (255 = all), if it is not only
// args[0]. It starts the session if there is none. false: nothing was sent, because the gate is closed, the last session is still ending, or the
// board is about to save or reboot (it cannot take a stop while it receives and writes the settings).
async function sendMotion(address, types, args, motors = [args[0]]) {
  if (isSaving || intentionalClose || !Session.start()) return false;
  for (const id of motors) Session.willMove(id);
  return sendOsc(address, types, args);
}

function deliverLine(line) {
  // Only deliver JSON lines (starting with '{') to command handlers.
  // Boot messages (e.g. "myId:0", "eth ok") and diagnostic text are ignored.
  if (!line.startsWith('{')) {
    console.log('[board]', line);
    return;
  }
  checkGate(line);
  if (lineWaiters.length > 0) {
    lineWaiters.shift().res(line);
  } else {
    lineQ.push(line);
  }
}

function nextLine(ms = 6000) {
  if (lineQ.length > 0) return Promise.resolve(lineQ.shift());
  return new Promise((res, rej) => {
    const w = {
      res: line => { clearTimeout(tid); res(line); },
      rej: e => { clearTimeout(tid); rej(e); },
    };
    const tid = setTimeout(() => {
      const i = lineWaiters.indexOf(w);
      if (i >= 0) lineWaiters.splice(i, 1);
      rej(new Error('Serial response timeout'));
    }, ms);
    lineWaiters.push(w);
  });
}

async function send(str) { await sendBytes(new TextEncoder().encode(str)); }

async function sendBytes(bytes) {
  if (!writer) throw new Error('Not connected');
  try {
    await withTimeout(writer.write(bytes), SEND_MS, 'Writing to the port');
  } catch (e) {
    if (!e?.timeout) throw e;
    // A write that never finishes means the device is gone (or stuck): treat it as lost.
    slog('send: TIMEOUT, treating the connection as lost');
    const lost = new Error('Serial connection closed');
    lost.closed = true;
    handleDisconnect();
    throw lost;
  }
}

async function handleDisconnect() {
  slog('handleDisconnect (port ' + (port ? 'set' : 'null') + ', closing=' + closing + ', intentional=' + intentionalClose + ')');
  if (!port) return;
  if (closing) return; // closeConn() (Disconnect, Reboot, a lost device) is already closing the port
  if (intentionalClose) { failWaiters(); return; } // cmdReboot() is managing the close; suppress banner, stop waiting for its reply
  document.getElementById('dc-motors').hidden = !Session.motors.size;       // before the session is dropped
  await closeConn();
  document.getElementById('dc-banner').hidden = false;
}

function dismissDisconnect() {
  document.getElementById('dc-banner').hidden = true;
}

// End what is waiting for a line (a save, a read, a reboot reply) with an error now; dropping the
// waiters would leave e.g. a save (isSaving) hanging until its own timeout.
function failWaiters() {
  const waiting = lineWaiters;
  lineWaiters = [];
  for (const w of waiting) {
    const e = new Error('Serial connection closed');
    e.closed = true;
    w.rej(e);
  }
}

// The Disconnect button. With a session, the motors it started are stopped first, and the port is closed
// when the board has said that they stand (or when that takes too long, see stopMotors(): then the board, which gets no more
// heartbeats, stops them itself).
async function disconnect() {
  if (Session.inUse && !(await Session.end()).stopped && gate.state === 'ready') showStopFailed();
  await closeConn();
}

async function closeConn() {
  if (closing) return;
  closing = true;
  slog('closeConn: start');
  setGate('none');           // no frame from here on; also ends the session
  try {
    stopPoll();
    failWaiters();
    const p = port, r = reader, w = writer;
    // Each step has a time limit (a lost device can leave any of them pending); the state is reset below
    // in any case, so Connect / Reconnect always work afterwards.
    await step('reader.cancel()', r?.cancel());
    try { r?.releaseLock(); } catch (_) {}
    // close() waits until everything written has gone to the board (Chrome: drain), which never ends when
    // the board does not read. So with a write still pending (or a lost device) use abort(), which throws
    // the rest away; also when close() does not finish.
    if (w) {
      let closed = false;
      if (w.desiredSize > 0) await step('writer.close()', w.close().then(() => { closed = true; }));
      if (!closed) await step('writer.abort()', w.abort());
      try { w.releaseLock(); } catch (_) {}
    }
    await step('port.close()', p?.close());
  } finally {
    resetConn();
    closing = false;
    slog('closeConn: done');
  }
}

// The port to use after the device came back. The Port object that was lost cannot be opened again
// (Chrome makes a new one when the device returns), so look for the one that is connected now:
// the one of the last 'connect' event, else the only connected granted port. If there is none yet
// (Reconnect was clicked before the board is back on USB), wait for the 'connect' event.
// requestPort() is not used after waiting: it needs transient user activation (Web Serial spec,
// requestPort() step 3: "does not have transient activation" -> SecurityError), which expires a few
// seconds after the click (HTML Standard: "transient activation duration ... at most a few seconds";
// Chrome: about 5 s), so only an immediate call (2 or more usable ports) may use it.
const RECONNECT_WAIT_MS = 3000;
let reconnectWake = null;
async function pickReconnectPort() {
  const lost = lastPort;
  const fromEvent = () => (reconnectCandidate && reconnectCandidate.connected !== false && reconnectCandidate !== lost) ? reconnectCandidate : null;
  let ports = [];
  try { ports = await withTimeout(navigator.serial.getPorts(), GETPORTS_MS, 'getPorts()'); }
  catch (e) { slog('reconnect: ' + e.message); }
  const usable = ports.filter(p => p.connected !== false);
  slog('reconnect: getPorts() -> ' + ports.length + ' port(s), ' + usable.length + ' connected; connect event: ' + (reconnectCandidate ? 'yes' : 'no'));
  if (fromEvent()) return fromEvent();
  const fresh = usable.filter(p => p !== lost);
  if (fresh.length === 1) return fresh[0];
  if (fresh.length === 0 && usable.length === 1) return usable[0];
  if (usable.length === 0) {
    setStatus('Waiting for the board to come back…');
    slog('reconnect: no connected port, waiting up to ' + RECONNECT_WAIT_MS + ' ms for a connect event');
    await new Promise(res => {
      const tid = setTimeout(() => { reconnectWake = null; res(); }, RECONNECT_WAIT_MS);
      reconnectWake = () => { clearTimeout(tid); reconnectWake = null; res(); };
    });
    if (fromEvent()) return fromEvent();
    slog('reconnect: the board did not come back');
    throw new Error('the board is not connected. Plug in the USB cable and click Connect.');
  }
  slog('reconnect: no single port to use, asking with requestPort()');
  return await navigator.serial.requestPort();
}

async function reconnect() {
  document.getElementById('dc-banner').hidden = true;
  slog('reconnect: start');
  setStatus('Reconnecting…');
  expectProduct = lastProduct;
  try {
    port = await pickReconnectPort();
    lastPort = port;
    reconnectCandidate = null;
    await openAndRead('Reconnected — reading config…');
    slog('reconnect: done');
  } catch (e) {
    slog('reconnect failed: ' + e.message);
    setStatus('Reconnect failed: ' + e.message);
    resetConn();
  } finally {
    expectProduct = null;
  }
}

// A device that comes back is a new Port object; remember it for reconnect(). A device that goes
// away is handled like a read error, in case the read does not report it.
if (navigator.serial) {
  navigator.serial.addEventListener('connect', e => {
    slog('navigator.serial connect event');
    if (e.target && e.target !== navigator.serial) reconnectCandidate = e.target;
    if (reconnectWake) reconnectWake();
  });
  navigator.serial.addEventListener('disconnect', e => {
    slog('navigator.serial disconnect event' + (e.target === port ? ' (our port)' : ''));
    if (port && e.target === port) handleDisconnect();
  });
}

// ── Test-run session ─────────────────────────────────────────────────────────
// Between start() and end() the page sends a heartbeat. The board stops the motors that were started
// over USB when it gets no frame for 1000 ms (or when USB goes away), so the heartbeat must not pause:
// no alert() / confirm() during a session (use showDialog()).
//
// The timer runs in a dedicated Worker: browsers slow the timers of a page in the background to one
// wake-up per second, but not those of its workers. The Worker comes from a Blob, so it also works
// from file://.
const HEARTBEAT_MS = 250;
const STOP_CONFIRM_MS = 3000;          // how long end() waits for the motors to stand, at least
const STOP_CONFIRM_MAX_MS = 15000;     // and at most, when they need longer to slow down
const STOP_POLL_MS = 100;
const BOARD_TIMEOUT_MS = 1000;         // the board stops the motors after this time without a frame
const REFUSED_MS = 1000;               // an /error/command this long after a command still belongs to it

const Session = {
  active: false,
  // Motors this page started and that are not known to stand: ID -> {at, stopSent, before}
  //   at        when the last motion command went out
  //   stopSent  a stop or HiZ command followed, or the motor went HiZ: end() must not send /softStop, which
  //             would energize a HiZ motor again
  //   before    the entry that this motion command replaced, for refused()
  motors: new Map(),
  sent: 0, skipped: 0,                 // heartbeats
  _worker: null,
  _ending: null,

  // true when the session runs; false when the gate is not open or the last session is still ending.
  start() {
    if (this._ending) return false;
    if (this.active) return true;
    if (gate.state !== 'ready') return false;
    this.sent = this.skipped = 0;
    const url = URL.createObjectURL(new Blob([`setInterval(() => postMessage(0), ${HEARTBEAT_MS});`], { type: 'text/javascript' }));
    this._worker = new Worker(url);
    URL.revokeObjectURL(url);
    this._worker.onmessage = () => this._beat();
    this.active = true;
    this._beat();
    Monitor.changed();
    return true;
  },

  // There is something to end(): a heartbeat, or motors that the last end() could not confirm.
  get inUse() { return this.active || this.motors.size > 0; },

  get ending() { return this._ending !== null; },

  // To be called before a command that moves a motor is sent (255 = all). sendMotion() does it.
  willMove(motorID) {
    const at = performance.now();
    for (const id of motorIds(motorID)) {
      const old = this.motors.get(id);
      if (old && at - old.at > REFUSED_MS) old.before = undefined;          // no endless chain
      this.motors.set(id, { at, stopSent: false, before: old });
    }
    Monitor.changed();
  },
  stopSent(motorID) { for (const id of motorIds(motorID)) { const m = this.motors.get(id); if (m) m.stopSent = true; } },

  // The board refused the last motion command to this motor: it is not ours if it was not before. (A
  // motor in the servo mode belongs to another host, and a /softStop would end its servo mode.)
  refused(id) {
    const m = this.motors.get(id);
    if (!m || performance.now() - m.at > REFUSED_MS) return;
    if (m.before) this.motors.set(id, m.before); else this.motors.delete(id);
    Monitor.changed();
  },

  // Stops the motors of the session, waits until the board says that they stand (and `others`, which are
  // not sent a stop), then ends the heartbeat. The heartbeat goes on during the wait.
  // `hard`: /hardStop was sent, so there is no slowing down to wait for.
  // -> {stopped}: false when that was not confirmed. The motors then stay in the list, so that the next
  // save or reboot asks again, and the page is silent for a moment, so that the board stops them itself.
  end({ others = [], hard = false } = {}) {
    this._ending ??= (async () => {
      const was = new Map([...this.motors].map(([id, m]) => [id, { ...m }]));
      let stopped = false;
      try {
        stopped = await stopMotors([...new Set([...was.keys(), ...others])],
          { send: [...was].filter(([, m]) => !m.stopSent).map(([id]) => id), hard });
      } catch (e) { slog('session: stop failed: ' + e.message); }
      finally {
        this.drop();
        this._ending = null;
        if (!stopped && gate.state === 'ready') { this.motors = was; Monitor.pause(BOARD_TIMEOUT_MS + 500); }
        Monitor.changed();
      }
      return { stopped };
    })();
    return this._ending;
  },

  // Ends the heartbeat at once (the connection is gone or closing).
  drop() {
    this._worker?.terminate();
    this._worker = null;
    this.active = false;
    this.motors.clear();
    Monitor.changed();
  },

  async _beat() {
    try { (await sendOsc('/getVersion', '', [], { heartbeat: true })) ? this.sent++ : this.skipped++; }
    catch (e) { slog('heartbeat: ' + e.message); }      // sendBytes() has already closed the connection
  },
};

function motorIds(motorID) {
  return motorID === 255 ? Array.from({ length: gate.numMotors }, (_, i) => i + 1) : [motorID];
}

// MOT_STATUS (bits 5-6) of the STATUS register, the same place in the L6470 and the PowerSTEP01: 0 = stopped.
function isStandingStatus(status) { return ((status >> 5) & 3) === 0; }

// Sends /softStop to the motors (only to those in `send`) and waits for the board to say that they stand. A write that finished
// proves nothing (it may still be in the browser), so ask with /getStatus until each motor has answered
// "stopped" twice in a row: the first answer can be the one to a request from before the stop.
// The time for that follows from the speed and the deceleration of the motors, which are asked right after
// the stop: speed / dec x 1.5 + 1 s, between STOP_CONFIRM_MS and STOP_CONFIRM_MAX_MS. `hard`: STOP_CONFIRM_MS.
// true: all stand. false: not confirmed in that time, or the connection was lost.
async function stopMotors(ids, { send = ids, hard = false } = {}) {
  const left = new Map(ids.map(id => [id, 0]));
  if (!left.size) return true;
  const t0 = performance.now();
  const timed = new Set();
  let end = t0 + STOP_CONFIRM_MS;
  const off = onOsc(({ address, args: [id, value] }) => {
    if (!left.has(id)) return;
    if (address === '/speed' && !hard && !timed.has(id)) {     // only the first: the polling asks again and again
      const ms = Math.abs(value) / Monitor.motors[id - 1]?.profile?.dec * 1500 + 1000;     // the profile was asked before
      if (!(ms > 0)) return;
      timed.add(id);
      end = Math.max(end, t0 + Math.min(ms, STOP_CONFIRM_MAX_MS));
    }
    if (address !== '/status') return;
    const n = isStandingStatus(value) ? left.get(id) + 1 : 0;
    n >= 2 ? left.delete(id) : left.set(id, n);
  });
  const work = (async () => {
    for (const id of send) if (!await sendOsc('/softStop', 'i', [id])) return;
    for (const a of hard ? [] : ['/getSpeedProfile', '/getSpeed']) for (const id of ids) if (!await sendOsc(a, 'i', [id], { quiet: true })) return;
    while (left.size && performance.now() < end) {
      for (const id of [...left.keys()]) if (!await sendOsc('/getStatus', 'i', [id], { quiet: true })) return;
      await new Promise(res => setTimeout(res, STOP_POLL_MS));
    }
  })();
  // A write can hang longer than that: do not wait for it.
  let tid;
  const late = new Promise(res => { (function check() { const ms = end - performance.now(); ms > 0 ? tid = setTimeout(check, ms) : res(); })(); });
  try { await Promise.race([work, late]); }
  catch (e) { if (!e?.timeout && !e?.closed) throw e; }
  finally { clearTimeout(tid); off(); }
  return left.size === 0;
}
