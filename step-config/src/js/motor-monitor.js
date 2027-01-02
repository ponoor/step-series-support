// What the motors of the board do: polled, for the Test run tab and for the "Motors running" tag.
//
// Requests per poll (none of them, nor their replies, is logged):
//   /getStatusList                         all motors in one message
//   /getPositionList, /getSpeed n          only while the Test run tab is shown
//   /getLimitSw n, /getBrakeStatus n       the same, every 5th poll, where the board has them
//   /getSpeedProfile 255, /getMicrostepMode 255    the same, every 20th poll: for the limits of the test run
//   /getMinSpeed n, /getFullstepSpeed n, /getLowSpeedOptimizeThreshold n, /getKval n, /getTval n    with them
// Time between polls while the gate is ready, whether a motor turns or not: 100 ms while the Test run tab is shown;
// 200 ms in another tab, so that the status is new enough for the emergency stop to leave resting motors alone
// (ESTOP_FRESH_MS) and motors of other hosts are seen; 1000 ms with the page in the background. No poll while the last
// one is unanswered (for up to 1 s), while something waits to be written, and during a save.
// These frames also make the board send its reports (/swEvent, /overCurrent, …) over USB all the time.

const isL6470Board = () => /^STEP[82]00/.test(gate.product);

// The STATUS register. The two drivers differ above bit 7 (data sheets: L6470 9.1.22, powerSTEP01 11.1.28).
// UVLO, OCD, stall (and in the L6470 the thermal bits) are active low. thermal: 0 normal, 1 warning,
// 2 bridge shutdown, 3 device shutdown, as in /thermalStatus.
function decodeStatus(s, l6470) {
  return {
    hiz: !!(s & 1), busy: !(s & 2), home: !!(s & 4), forward: !!(s & 0x10), motion: (s >> 5) & 3,
    uvlo: !(s & 0x200),
    ocd: !(s & (l6470 ? 0x1000 : 0x2000)),
    thermal: l6470 ? (~s >> 10) & 3 : (s >> 11) & 3,
    stall: l6470 ? (s & 0x6000) !== 0x6000 : (s & 0xC000) !== 0xC000,
  };
}

const POLL_MS = 100, POLL_OTHER_TAB_MS = 200, POLL_HIDDEN_MS = 1000;
const STALE_MS = 2500;                 // older values are not shown

const Monitor = {
  // One per motor: {statusAt, askedAt (when the poll with this answer was sent), status (decoded), raw, position, positionAt, speed, limit, brake, profile, stepMode, ocd, stall,
  //   minSpeed, fullStepSpeed, lowSpeedOpt, kval, tval ([hold, run, acc, dec])}
  // ocd, stall: seen since the last motion command. The driver holds these flags only until the firmware reads them,
  // every 5 ms, so a poll can miss one: /overCurrent and /stall (if the settings enable them) count too.
  motors: [],
  selected: 0,                         // the motor whose details are asked for; 0: none
  listeners: new Set(),
  _last: 0, _waiting: 0, _pausedUntil: 0, _n: 0,

  onChange(f) { this.listeners.add(f); return () => this.listeners.delete(f); },
  changed() { for (const f of this.listeners) f(); },
  reset() {
    this.motors = Array.from({ length: gate.numMotors }, () => ({ statusAt: -Infinity, askedAt: -Infinity, positionAt: -Infinity }));
    this._waiting = this._n = 0;
    this.changed();
  },
  // The drive mode of each motor of a STEP400: true = current mode. No command reads it, so it is that of the settings
  // the board sent (they follow /setCurrentMode and /setVoltageMode, also of another host), then what was set here.
  currentMode: [],
  setDriveModes(list) { this.currentMode = Array.isArray(list) ? [...list] : []; this.changed(); },
  pause(ms) { this._pausedUntil = performance.now() + ms; },
  fresh(id) { return performance.now() - (this.motors[id - 1]?.statusAt ?? -Infinity) < STALE_MS; },
  clearAlarms(id) { const m = this.motors[id - 1]; if (m) m.ocd = m.stall = false; this.changed(); },

  tick() {
    const now = performance.now();
    if (gate.state !== 'ready' || (isSaving && !Session.ending) || intentionalClose || now < this._pausedUntil) return;
    const shown = !document.hidden && !document.getElementById('pane-testrun').hidden;
    if (now - this._last < (shown ? POLL_MS : document.hidden ? POLL_HIDDEN_MS : POLL_OTHER_TAB_MS) - 20) return;
    if (this._waiting && now - this._waiting < 1000) return;
    if (!writer || writer.desiredSize <= 0) return;
    this._last = this._waiting = now;
    const ask = (address, ...args) => sendOsc(address, 'i'.repeat(args.length), args, { quiet: true }).catch(() => {});
    ask('/getStatusList');
    if (!shown) return;
    ask('/getPositionList');
    const n = this._n++, id = this.selected;
    if (id) {
      ask('/getSpeed', id);
      if (n % 5 === 0 && gate.hasLimit) ask('/getLimitSw', id);
      if (n % 5 === 0 && gate.hasBrake) ask('/getBrakeStatus', id);
    }
    if (n % 20 === 0) {
      ask('/getSpeedProfile', 255);
      ask('/getMicrostepMode', 255);
      if (id) for (const a of ['/getMinSpeed', '/getFullstepSpeed', '/getLowSpeedOptimizeThreshold', '/getKval', ...(isL6470Board() ? [] : ['/getTval'])]) ask(a, id);
    }
  },

  receive({ address, args }) {
    const now = performance.now();
    const one = (key, value) => { const m = this.motors[args[0] - 1]; if (m) m[key] = value; };
    switch (address) {
      case '/statusList': {
        const asked = this._waiting;
        this._waiting = 0;
        this.motors.forEach((m, i) => {
          if (args[i] === undefined) return;
          m.raw = args[i];
          m.status = decodeStatus(args[i], isL6470Board());
          m.statusAt = now;
          if (asked) m.askedAt = asked;
          m.ocd ||= m.status.ocd;
          m.stall ||= m.status.stall;
          // HiZ by itself (overcurrent, …), or after a HiZ command of another host
          const mine = Session.motors.get(i + 1);
          if (mine && m.status.hiz && now - mine.at > 300) mine.stopSent = true;
        });
        break;
      }
      case '/positionList': this.motors.forEach((m, i) => { if (args[i] !== undefined) { m.position = args[i]; m.positionAt = now; } }); break;
      case '/speed': one('speed', args[1]); break;
      case '/limitSw': one('limit', args[1] === 1); break;
      case '/brakeStatus': one('brake', args[1]); break;
      case '/speedProfile': one('profile', { acc: args[1], dec: args[2], maxSpeed: args[3] }); break;
      case '/minSpeed': one('minSpeed', args[1]); break;
      case '/fullstepSpeed': one('fullStepSpeed', args[1]); break;
      case '/lowSpeedOptimizeThreshold': one('lowSpeedOpt', args[2] === 1 || args[2] === true); break;
      case '/kval': one('kval', args.slice(1)); break;
      case '/tval': one('tval', args.slice(1)); break;
      case '/microstepMode': one('stepMode', args[1]); break;
      case '/overCurrent': one('ocd', true); break;
      case '/stall': one('stall', true); break;
      case '/error/command': if (REFUSALS.includes(args[0])) Session.refused(args[1]); return;
      default: return;
    }
    this.changed();
  },
};
// The errors that mean "not carried out, and the motor was not started by it". Not CommandIgnored: the board takes
// a motor that is already turning over from the other host when a /move to it is ignored.
const REFUSALS = ['BrakeEngaged', 'InServoMode', 'HomeSwActivating', 'LimitSwActivating', 'MotorIdNotMatch', 'ArgumentOutOfRange'];

// A motor of the session turns, or was told to and there is no status since then. The time of the answer is not enough:
// one that was asked for before the command can arrive after it, and says that the motor stands.
function sessionMoves() {
  if ([...Session.motors.keys()].some(id => Servo.on.has(id))) return true;      // a motor in the servo mode is alive even when it stands
  for (const [id, { at }] of Session.motors) {
    const m = Monitor.motors[id - 1];
    if (!m?.status || m.askedAt < at || m.statusAt < at + 50 || !isStandingStatus(m.raw)) return true;
  }
  return false;
}

// The same, or a motor that another host turns, as far as the polling saw it.
function motorsRunning() {
  return sessionMoves() || Monitor.motors.some((m, i) => Monitor.fresh(i + 1) && m.status?.motion);
}

onOsc(m => Monitor.receive(m));
onGateChange(() => Monitor.reset());
setInterval(() => Monitor.tick(), POLL_MS / 2);
