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
  sentVersions.length = 0;
  setGate('checking');                 // not known yet for this connection

  runReadLoop();
  setConnected(true);
  setStatus(statusMsg);
  await cmdReadConfig();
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
      catch (e) { slog('frame dropped: ' + e.message); return; }
      deliverOsc(msg);
    },
    onError: why => slog('not a frame: ' + why),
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
// connection had a firmware version of 2.4.0 or later and board.oscSerial === 1.
//   none         no connection (also from the moment it starts to close)
//   checking     connected, no reply with a version yet
//   unsupported  the last reply does not say that the board takes frames
// The state is separate from `lastFw`, which every Read from Board clears for a moment.
const OSC_MIN_FW = [2, 4];
const gate = { state: 'none', numMotors: 0 };
const gateListeners = new Set();
function onGateChange(f) { gateListeners.add(f); return () => gateListeners.delete(f); }
function setGate(state, numMotors = 0) {
  const changed = gate.state !== state;
  gate.state = state;
  gate.numMotors = numMotors;
  if (state !== 'ready') Session.drop();
  if (changed) for (const f of gateListeners) f(gate);
}

function fwAtLeast(fw, major, minor) {
  return Array.isArray(fw) && fw.length >= 2 && fw.every(Number.isInteger) &&
    (fw[0] > major || (fw[0] === major && fw[1] >= minor));
}
function hasOscEntry(board) {
  return fwAtLeast(board.firmwareVersion, ...OSC_MIN_FW) && board.oscSerial === 1;
}

// Every JSON line comes through here. The replies of `G` and `T` have a `board`; the others (`{`, `F`,
// `R`) and a line that cannot be read say nothing about the version and leave the gate as it is.
function checkGate(line) {
  if (!port || closing) return;
  let reply;
  try { reply = JSON.parse(line); } catch (_) { return; }
  const board = reply?.board;
  if (!board || typeof board !== 'object') return;
  if (hasOscEntry(board)) setGate('ready', board.numMotors ?? reply.motors?.length ?? 0);
  else setGate('unsupported');
}

// ── OSC frames: sending and receiving ────────────────────────────────────────
const msgLog = new MsgLog();
const oscListeners = new Set();
function onOsc(f) { oscListeners.add(f); return () => oscListeners.delete(f); }      // f({address, types, args})

// The heartbeat is a /getVersion every 250 ms; its replies would fill the log. The replies come in the
// order of the requests, so remember for each request whether it was a heartbeat.
const sentVersions = [];               // {t, heartbeat}
const VERSION_REPLY_MS = 2000;         // an older request got no reply
function isHeartbeatReply(msg) {
  if (msg.address !== '/version') return false;
  while (sentVersions.length && performance.now() - sentVersions[0].t > VERSION_REPLY_MS) sentVersions.shift();
  return !!sentVersions.shift()?.heartbeat;
}

function deliverOsc(msg) {
  if (!isHeartbeatReply(msg))
    msgLog.add({ dir: 'rx', ...msg, error: msg.address.startsWith('/error/') ? String(msg.args[0] ?? '') : null });
  for (const f of oscListeners) f(msg);
}

// The only function that writes a frame. sendOsc('/run', 'if', [2, 1000]): true when the frame was
// handed to the port, false when nothing was sent. true does not mean that the board has it (the
// browser takes about 255 bytes ahead): see stopMotors(). Throws when the arguments do not fit the
// types, or when the connection is lost.
// `heartbeat`: do not queue behind a write that has not finished (it would delay a stop), do not log.
async function sendOsc(address, types = '', args = [], { heartbeat = false } = {}) {
  if (!writer || gate.state !== 'ready') return false;
  if (heartbeat && writer.desiredSize <= 0) return false;
  let frame;
  try { frame = slipEncode(OSC.encode(address, types, ...args)); }
  catch (e) { msgLog.add({ dir: 'tx', address, types, args, error: 'not sent: ' + e.message }); throw e; }
  if (address === '/getVersion') sentVersions.push({ t: performance.now(), heartbeat });
  if (!heartbeat) msgLog.add({ dir: 'tx', address, types, args });
  await sendBytes(frame);
  return true;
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
  await closeConn();
  document.getElementById('dc-banner').classList.add('show');
}

function dismissDisconnect() {
  document.getElementById('dc-banner').classList.remove('show');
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
// when the board has said that they stand (or after STOP_CONFIRM_MS: then the board, which gets no more
// heartbeats, stops them itself).
async function disconnect() {
  if (Session.active) await Session.end();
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
  document.getElementById('dc-banner').classList.remove('show');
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
const STOP_CONFIRM_MS = 3000;          // how long end() waits for the motors to stand
const STOP_POLL_MS = 100;

const Session = {
  active: false,
  motors: new Set(),                   // motor IDs this session started: what end() stops
  sent: 0, skipped: 0,                 // heartbeats
  _worker: null,
  _ending: null,

  // true when the session runs; false when the gate is not open or the last session is still ending.
  start() {
    if (this._ending) return false;
    if (this.active) return true;
    if (gate.state !== 'ready') return false;
    this.motors.clear();
    this.sent = this.skipped = 0;
    const url = URL.createObjectURL(new Blob([`setInterval(() => postMessage(0), ${HEARTBEAT_MS});`], { type: 'text/javascript' }));
    this._worker = new Worker(url);
    URL.revokeObjectURL(url);
    this._worker.onmessage = () => this._beat();
    this.active = true;
    this._beat();
    return true;
  },

  // To be called before a command that moves a motor is sent (255 = all).
  willMove(motorID) { for (const id of motorIds(motorID)) this.motors.add(id); },

  // Stops the motors of the session, waits until the board says that they stand, then ends the
  // heartbeat. The heartbeat goes on during the wait. -> {stopped}: false when that was not confirmed.
  end() {
    this._ending ??= (async () => {
      let stopped = false;
      try { stopped = await stopMotors([...this.motors]); }
      catch (e) { slog('session: stop failed: ' + e.message); }
      finally { this.drop(); this._ending = null; }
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

// Sends /softStop to the motors and waits for the board to say that they stand. A write that finished
// proves nothing (it may still be in the browser), so ask with /getStatus until each motor has answered
// "stopped" twice in a row: the first answer can be the one to a request from before the stop.
// true: all stand. false: not confirmed in `timeout` ms, or the connection was lost.
async function stopMotors(ids, { timeout = STOP_CONFIRM_MS } = {}) {
  const left = new Map(ids.map(id => [id, 0]));
  if (!left.size) return true;
  const off = onOsc(({ address, args: [id, status] }) => {
    if (address !== '/status' || !left.has(id)) return;
    const n = isStandingStatus(status) ? left.get(id) + 1 : 0;
    n >= 2 ? left.delete(id) : left.set(id, n);
  });
  const work = (async () => {
    for (const id of ids) if (!await sendOsc('/softStop', 'i', [id])) return;
    const end = performance.now() + timeout;
    while (left.size && performance.now() < end) {
      for (const id of [...left.keys()]) if (!await sendOsc('/getStatus', 'i', [id])) return;
      await new Promise(res => setTimeout(res, STOP_POLL_MS));
    }
  })();
  try { await withTimeout(work, timeout, 'Stopping the motors'); }
  catch (e) { if (!e?.timeout && !e?.closed) throw e; }
  finally { off(); }
  return left.size === 0;
}
