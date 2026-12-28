// The Config tab: the form, the configuration as JSON, the commands G / T / { / F / R, files, status.

// ── State ────────────────────────────────────────────────────────────────────
let numAxes = 4;
let loadedCfg = null;
let isPolling = false, isSaving = false;
let pollTimer = null;
let macHex = false; // display MAC as hex; JSON stores decimal
let lastProduct = null;     // board.product of the last config read; reconnect() warns when another board answers
let lastFw = null;          // board.firmwareVersion of the last config read (boardFw())
let expectProduct = null;   // set by reconnect() for the read it starts
let netLayoutTimer = null;

// The firmware version of the board ([major, minor, patch]): that of the last Read from Board of this
// connection (a file loaded with Load JSON may have no `board` key, or that of another board), else
// that of the loaded configuration. Undefined when neither is known: treated as v2.2.0 or earlier.
function boardFw() { return lastFw ?? loadedCfg?.board?.firmwareVersion ?? undefined; }

// Notice for the firmware version read from the board ([major, minor, patch]), or '' if none.
// Older than MIN_FIRMWARE, or newer than TESTED_FIRMWARE in major/minor: a notice, not a refusal.
function firmwareNotice(fw) {
  if (!Array.isArray(fw) || fw.length < 2 || !fw.every(Number.isInteger)) return '';
  const cmp = (a, b) => (a[0] - b[0]) || (a[1] - b[1]);
  const parse = v => v.split('.').map(Number);
  if (cmp(fw, parse(MIN_FIRMWARE)) < 0)
    return `This tool requires firmware v${MIN_FIRMWARE} or later (this board: v${fw.join('.')}).`;
  if (cmp(fw, parse(TESTED_FIRMWARE)) > 0)
    return `This tool was checked with firmware v${TESTED_FIRMWARE}. Some settings of firmware v${fw.join('.')} may not be shown.`;
  return '';
}

// ── Serial: commands ─────────────────────────────────────────────────────────
// connecting: the read that follows Connect or Reconnect. Then a question about unsaved changes comes
// after the read and is not waited for: opening the port has a time limit (OPEN_MS).
async function cmdReadConfig({ connecting = false } = {}) {
  try {
    lineQ = []; // drain any stale lines
    lastFw = null;
    if (connecting) Monitor.setDriveModes(null);
    await send('G');
    const line = await nextLine(8000);
    const cfg = JSON.parse(line);
    Monitor.setDriveModes(cfg.driverSettings?.isCurrentMode);
    if (connecting && configDirty.count().total) {
      setStatus('Connected — the form still has your unsaved changes');
      mayDropChanges().then(yes => {
        if (!yes) return;
        applyConfig(cfg, true);
        setStatus('Config loaded from board');
      });
    } else {
      applyConfig(cfg, true);
      setStatus('Config loaded from board');
    }
    const note = firmwareNotice(cfg.board?.firmwareVersion);
    if (note) showErr(note, 'warning');
    const product = cfg.board?.product;
    if (expectProduct && product && product !== expectProduct)
      showErr('Reconnected to a different board: ' + product + ' (before: ' + expectProduct + '). If this is not the board you wanted, click Disconnect and then Connect.', 'warning');
    if (product) lastProduct = product;
    lastFw = cfg.board?.firmwareVersion ?? null;
  } catch (e) {
    showErr('Read failed: ' + e.message);
  }
}

async function cmdReadStatus() {
  if (!writer || isSaving) return;
  try {
    await send('T');
    const line = await nextLine(3000);
    updateStatusPanel(JSON.parse(line));
  } catch (e) {
    if (port) console.warn('Status poll:', e.message);
  }
}

// The save file name sent with F. The board checks it with configFilenameAllowed() (configItems.cpp,
// v2.3.0) in receiveFilename() (diagnosis.cpp): "/config.txt" (any case), or a *.json file in the
// root folder whose name does not start with "."; at most 63 bytes with the "/", and no '"', '\\' or
// control characters. Those are the names the board reads at start-up (loadConfig.cpp), so every
// accepted name is also loaded. Firmware v2.2.0 took more (a subfolder, any .txt, a name starting
// with "."); the tool applies the v2.3.0 rule to every board, because a name outside it is a file
// the board does not read. A name that breaks the rule is an error: nothing is sent.
function checkSdFilename(name) {
  const errors = [];
  const bytes = new TextEncoder().encode(name).length;
  const startsOk = name[0] === '/' && name.length >= 2;
  if (!startsOk) errors.push('must start with "/"');
  if (bytes > 63) errors.push(`is ${bytes} bytes long; the board takes at most 63 (with the leading "/")`);
  if (startsOk) {
    const rest = name.slice(1);
    if (rest.includes('/')) errors.push('must be in the root folder (no "/" after the first)');
    if (/["\\\u0000-\u001f]/.test(rest)) errors.push('must not contain " or \\ or control characters');
    const isConfig = name.toLowerCase() === '/config.txt';
    const isJson = /\.json$/i.test(name);
    if (!isConfig && !isJson) errors.push('must be /config.txt or a .json file');
    else if (!isConfig && rest.startsWith('.')) errors.push('must not start with "."');
  }
  return { errors };
}

function showFilenameState() {
  const el = document.getElementById('sd-filename');
  const fn = checkSdFilename(el.value.trim() || '/config.txt');
  const bad = fn.errors.length > 0;
  el.style.borderColor = bad ? 'var(--cds-support-error)' : 'var(--cds-border-strong)';
  el.setAttribute('aria-invalid', bad);
  const msg = document.getElementById('sd-filename-error');
  msg.textContent = bad ? 'File name ' + fn.errors.join('; ') : '';
  msg.hidden = !bad;
  el.title = bad ? 'File name ' + fn.errors.join('; ')
    : 'SD card save filename: /config.txt or a .json file in the root folder, at most 63 bytes. At start-up the board reads /config.txt first, then the first *.json in the root folder.';
}

// Likely causes of the save errors (diagnosis.cpp saveCurrentConfigAsJson(); NOTES 3: the card is
// read only at start-up, exFAT is treated as no card).
const SAVE_ERROR_HINTS = {
  'JSON parse failed': 'The board could not read the configuration it received. Nothing was saved.',
  'Timeout': 'The configuration did not arrive within 10 s. Nothing was saved.',
  'Buffer overflow': 'The configuration is larger than the board accepts (4095 bytes). Nothing was saved.',
  'No SD card': 'Is a card inserted, and formatted as FAT16 or FAT32 (exFAT cannot be used)? The board reads the card only at start-up: restart it after inserting a card.',
  'SD open failed': 'The card was removed after start-up, the card is full, or the folder of the file name does not exist.',
};

// Before the board writes to its card, when it can take no stop: the motors of the test run have to stand. false: they
// may still turn, so nothing may be saved. (isSaving has to be set before, so that no motion starts in the meantime.)
async function stopToSave() {
  if (!Session.inUse) return true;
  setStatus(t('stop.waiting'));
  if ((await Session.end()).stopped) return true;
  if (gate.state === 'ready') showStopFailed();
  setStatus('Save failed');
  return false;
}

async function cmdSaveConfig() {
  if (!writer || isSaving) return;
  let jsonSent = false, saving = false;
  try {
    const cfg = assembleConfig();
    if (!cfg) return;
    // The board receives into a 4096-byte buffer (diagnosis.cpp receiveConfigJson(): "Buffer overflow").
    const json = JSON.stringify(cfg);
    const jsonBytes = new TextEncoder().encode(json).length;
    if (jsonBytes > 4095) {
      showErr('The configuration is too large to send over USB (' + jsonBytes + ' bytes, the board accepts 4095). Save it with Download JSON and copy it to the microSD card.');
      setStatus('Save failed');
      return;
    }
    const sdFilename = (document.getElementById('sd-filename')?.value?.trim()) || '/config.txt';
    const fn = checkSdFilename(sdFilename);
    if (fn.errors.length) {
      showErr('File name ' + fn.errors.join('; '));
      setStatus('Save failed');
      return;
    }
    // From here on no motion command goes out (sendMotion()); the motors of a test run have to stand.
    if (sessionMoves() && !await confirmDialog(t('save.running'), { ok: t('save.stop') })) return;
    if (isSaving) return;
    isSaving = saving = true;
    if (!await stopToSave()) return;
    lineQ = []; // discard stale responses (e.g. {"result":"ok"} from a prior rebootBoard())
    setStatus('Saving…');
    const saved = configDirty.values();     // the form may be changed while the board saves

    // Send target filename first so firmware saves to the right path
    await send('F' + sdFilename + '\n');
    const fnLine = await nextLine(3000);
    const fnRes = JSON.parse(fnLine);
    if (fnRes.result !== 'ok') {
      showErr('Filename rejected: ' + fnRes.message);
      setStatus('Save failed');
      return;
    }

    jsonSent = true;
    await send(json);
    const line = await nextLine(15000);
    const res = JSON.parse(line);
    if (res.result === 'ok') {
      configDirty.savedAs(saved);
      configFields.sent.clear();
      configFields.changed();
      // v2.3.0 answers with the values it changed or ignored (diagnosis.cpp printWarningList(): at most
      // 24, then "and N more"; no `warnings` key when there are none).
      const warnings = Array.isArray(res.warnings) ? res.warnings.map(String) : [];
      warnings.forEach(w => slog('[board] warning: ' + w));
      const MORE = /^and (\d+) more$/;
      const listed = warnings.filter(w => !MORE.test(w));
      const n = listed.length + warnings.reduce((sum, w) => sum + (MORE.test(w) ? +MORE.exec(w)[1] : 0), 0);
      setStatus('✓ ' + res.message + (n ? ` — ${n} value(s) clamped or ignored by the board` : ''));
      let list = '';
      if (n) {
        const shown = listed.slice(0, 10), rest = n - shown.length;
        const where = [listed.length > shown.length ? 'see the browser console' : '',
                       n > listed.length ? `the board lists only the first ${listed.length}` : ''].filter(Boolean).join('; ');
        list = '\n\nThe board changed or ignored these values:\n' + shown.map(w => '- ' + w).join('\n') +
          (rest > 0 ? `\n…and ${rest} more` + (where ? ` (${where})` : '') : '');
      }
      const text = fwAtLeast(boardFw(), 2, 3)
        ? `Config saved to ${sdFilename}.` + list +
          '\n\nThe saved values take effect after a reboot. Until then the board keeps running with its current values.\n\nReboot now?'
        : list ? 'Config saved.' + list + '\n\nReboot now to apply changes?'
        : 'Config saved.\n\nReboot now to apply changes?';
      await askReboot(text);
    } else {
      showErr('Save failed: ' + res.message + (SAVE_ERROR_HINTS[res.message] ? ' — ' + SAVE_ERROR_HINTS[res.message] : ''));
      setStatus('Save failed');
    }
  } catch (e) {
    if (e.closed) {
      // Before the configuration was sent the board changed nothing but the file name; once it is
      // sent, the board may have saved it or not (the answer is what was lost).
      showErr(jsonSent
        ? 'The connection was lost during the save: the board may or may not have saved the configuration, so reconnect and read it back to check.'
        : 'The connection was lost before the configuration was sent: nothing was saved.');
      setStatus('Save failed');
    } else showErr('Save error: ' + e.message);
  } finally {
    if (saving) isSaving = false;
  }
}

// The page goes on behind the dialog, so the connection may be gone when it is answered.
async function askReboot(text, sendIt) {
  const lost = appliedNote();
  if (lost) text = lost + '\n\n' + text;
  if (!await confirmDialog(text, { ok: 'Reboot', danger: true })) return;
  if (writer) await cmdReboot(sendIt);
  else showErr('The connection was lost: the board was not told to reboot.');
}

// sendIt: sends the command that restarts the board, if it is not to be the letter R.
async function cmdReboot(sendIt = () => send('R')) {
  // Set the flag before closing so handleDisconnect() (fired by the reader cancel inside
  // closeConn) knows not to show the unexpected-disconnect banner.
  if (Session.inUse) {
    setStatus(t('stop.waiting'));
    if (!(await Session.end()).stopped) {
      if (gate.state === 'ready') showStopFailed();
      setStatus('The board was not rebooted.');
      return;
    }
  }
  intentionalClose = true;
  try {
    await sendIt();
    forgetApplied();
    await nextLine(3000).catch(() => {});
  } catch(e) {}
  await closeConn();
  intentionalClose = false;
  setStatus('Board rebooted — click Connect to reconnect.');
}

// ── Polling ──────────────────────────────────────────────────────────────────
function togglePoll() {
  isPolling ? stopPoll() : startPoll();
}

function startPoll() {
  if (!port) return;
  isPolling = true;
  document.getElementById('btn-poll').textContent = '■ Stop Status';
  cmdReadStatus();
  pollTimer = setInterval(cmdReadStatus, 1000);
}

function stopPoll() {
  isPolling = false;
  clearInterval(pollTimer); pollTimer = null;
  document.getElementById('btn-poll').textContent = '▶ Start Status';
}

// ── Axis change ───────────────────────────────────────────────────────────────
function onAxesChange(n) {
  numAxes = n;
  renderAllTables();
  trackFields(true);
}

function detectAxes(cfg) {
  if (cfg?.board?.numMotors) return cfg.board.numMotors;
  const arr = cfg?.speedProfile?.acc;
  if (Array.isArray(arr) && arr.length >= 1) return arr.length;
  for (const sec of Object.values(cfg || {})) {
    if (sec && typeof sec === 'object') {
      for (const v of Object.values(sec)) {
        if (Array.isArray(v) && v.length >= 1) return v.length;
      }
    }
  }
  return 4;
}

// ── Presence checks (based on loadedCfg) ─────────────────────────────────────
const has = {
  currentMode: () => loadedCfg != null && 'currentMode' in loadedCfg,
  limitSw:     () => loadedCfg?.driverSettings != null && 'limitSwMode' in loadedCfg.driverSettings,
  brake:       () => loadedCfg?.driverSettings != null && 'electromagnetBrakeEnable' in loadedCfg.driverSettings,
  slewRate:    () => loadedCfg?.driverSettings != null && 'slewRate' in loadedCfg.driverSettings,
  isCurrentM:  () => loadedCfg?.driverSettings != null && 'isCurrentMode' in loadedCfg.driverSettings,
};

// ── Section row definitions ───────────────────────────────────────────────────
const STEP_MODES = [{v:0,l:'0 – Full'},{v:1,l:'1 – Half'},{v:2,l:'2 – 1/4'},{v:3,l:'3 – 1/8'},
  {v:4,l:'4 – 1/16'},{v:5,l:'5 – 1/32'},{v:6,l:'6 – 1/64'},{v:7,l:'7 – 1/128'}];

// Slew rate index → V/µs. PowerSTEP01 (STEP100/400): 6 steps; L6470 (STEP200/800): 3 steps
// (loadConfig.cpp slewRateVal[], the index is limited to 0–5 / 0–2).
const SLEW_RATES_PS01 = [{v:0,l:'0 – 114 V/µs'},{v:1,l:'1 – 220 V/µs'},{v:2,l:'2 – 400 V/µs'},
  {v:3,l:'3 – 520 V/µs'},{v:4,l:'4 – 790 V/µs'},{v:5,l:'5 – 980 V/µs'}];
const SLEW_RATES_L6470 = [{v:0,l:'0 – 180 V/µs'},{v:1,l:'1 – 290 V/µs'},{v:2,l:'2 – 530 V/µs'}];

// Board of the loaded configuration: 'board.product' from the board, else
// 'information.targetProduct' of a file, else guessed from the number of axes.
function boardKind() {
  const known = ['STEP100','STEP200','STEP400','STEP800'];
  const p = loadedCfg?.board?.product;
  if (known.includes(p)) return p;
  const t = loadedCfg?.information?.targetProduct;
  if (known.includes(t)) return t;
  return {1:'STEP100', 2:'STEP200', 4:'STEP400', 8:'STEP800'}[numAxes] || 'STEP400';
}
function isL6470() { const b = boardKind(); return b === 'STEP800' || b === 'STEP200'; }

// Current thresholds are (value + 1) x step (spec/osc-commands.yaml current_step_mA):
//   overcurrent: PowerSTEP01 (STEP100/400) 312.5 mA, 0-31 (up to 10 A); L6470 (STEP200/800) 375 mA, 0-15 (up to 6 A)
//   stall:       PowerSTEP01 312.5 mA, 0-31; L6470 31.25 mA, 0-127
function fmtMa(x) { return String(Math.round(x * 1000) / 1000); }
function mAOpts(count, stepMa) {
  return Array.from({length:count}, (_, v) => ({v, l:`${fmtMa((v+1)*stepMa)} mA (${v})`}));
}
const OC_THRESH_PS01  = mAOpts(32, 312.5);
const OC_THRESH_L6470 = mAOpts(16, 375);
const STALL_TH_PS01   = mAOpts(32, 312.5);
const STALL_TH_L6470  = mAOpts(128, 31.25);
function getOcThreshOpts() {
  return isL6470() ? OC_THRESH_L6470 : OC_THRESH_PS01;
}

// Upper ends of the numeric settings: configItems.cpp items[] and the CFG_MAX_* constants of configItems.h
// (v2.3.0), which are the largest values of the driver registers. Larger values are clamped by the
// board (v2.3.0), so the tool does not send them. goUntilTimeout / releaseSwTimeout: 2147483520 is the
// largest float below 2^31 (the ranges of the items[] table are floats; the board keeps the timeouts as integers).
const CFG_MAX_ACC = 59575, CFG_MAX_DEC = 59590, CFG_MAX_SPEED = 15610, CFG_MAX_FS_SPEED = 15625,
      CFG_MAX_MIN_SPEED = 976.5, CFG_MAX_TIMEOUT = 2147483520;

function alarmRows() { return [
  {k:'reportBUSY',            l:'Report BUSY flag',                t:'chk', tip:'Send OSC notification when the motor driver BUSY flag changes.'},
  {k:'reportHiZ',             l:'Report HiZ state',                t:'chk', tip:'Send OSC notification when the motor enters or leaves High-Impedance (coils de-energised) state.'},
  {k:'reportHomeSwStatus',    l:'Report HOME switch status',       t:'chk', tip:'Send OSC notification when the HOME sensor input changes.'},
  {k:'reportLimitSwStatus',   l:'Report LIMIT switch status',      t:'chk', hide:!has.limitSw(), tip:'Send OSC notification when the LIMIT sensor input changes.'},
  {k:'reportDir',             l:'Report motor direction',          t:'chk', tip:'Send OSC notification when the motor direction changes.'},
  {k:'reportMotorStatus',     l:'Report motor status',             t:'chk', tip:'Send OSC notification when the motor status changes (Stopped / Accel / Decel / Const).'},
  {k:'reportSwEvn',           l:'Report HOME switch event',        t:'chk', tip:'Send OSC notification when a HOME switch trigger event (falling edge) occurs.'},
  {k:'reportUVLO',            l:'Report undervoltage lockout',     t:'chk', tip:'Send OSC notification when the under-voltage lockout (UVLO) condition occurs.'},
  {k:'reportThermalStatus',   l:'Report thermal status',           t:'chk', tip:'Send OSC notification when the driver chip thermal status changes.'},
  {k:'reportOCD',             l:'Report overcurrent detection',    t:'chk', tip:'Send OSC notification when an overcurrent shutdown event occurs.'},
  {k:'reportStall',           l:'Report motor stall detection',    t:'chk', tip:'Send OSC notification when motor stalling is detected.'},
  {k:'OCThreshold',           l:'Overcurrent detection threshold', t:'sel', opts:getOcThreshOpts(), dflt:isL6470() ? 7 : 15, tip:'Current threshold that triggers the overcurrent protection shutdown, (value + 1) x step. PowerSTEP01 (STEP400/100): 312.5 mA steps, 0–31. L6470 (STEP800/200): 375 mA steps, 0–15.'},
  {k:'reportPositionInterval',l:'Report position interval (ms)',   t:'num', int:true, min:0, max:65535, tip:'Interval in milliseconds at which each motor position is reported automatically. 0 = disabled.'},
];}

function driverRows() { return [
  {k:'homingAtStartup',          l:'Homing when system starts',              t:'chk', tip:'Start a homing procedure automatically when the board boots.'},
  {k:'homingDirection',          l:'Homing direction',                       t:'sel', opts:[{v:0,l:'0 – Reverse'},{v:1,l:'1 – Forward'}], dflt:0, outBool:true, tip:'The direction the motor moves during the homing procedure.'},
  {k:'homingSpeed',              l:'Homing speed (step/s)',                  t:'num', min:0, max:CFG_MAX_SPEED, step:0.01, tip:'Motor speed during the homing procedure in steps per second. Range 0–15610.'},
  {k:'homeSwMode',               l:'HOME switch mode',                       t:'chk', on:'Position', off:'Latch', tip:'Off = Latch mode (motor stops at switch). On = Position mode (records position at switch).'},
  {k:'prohibitMotionOnHomeSw',   l:'Prohibit motion when HOME SW active',   t:'chk', tip:'Prevent motor motion when the HOME switch is triggered.'},
  {k:'limitSwMode',              l:'LIMIT switch mode',                      t:'chk', hide:!has.limitSw(), on:'Position', off:'Latch', tip:'Off = Latch mode (motor stops at switch). On = Position mode (records position at switch).'},
  {k:'prohibitMotionOnLimitSw',  l:'Prohibit motion when LIMIT SW active',  t:'chk', hide:!has.limitSw(), tip:'Prevent motor motion when the LIMIT switch is triggered.'},
  {k:'goUntilTimeout',           l:'goUntil timeout (ms)',                   t:'num', int:true, min:0, max:CFG_MAX_TIMEOUT, tip:'Maximum time allowed for a goUntil command before timeout. 0 = no timeout.'},
  {k:'releaseSwTimeout',         l:'releaseSW timeout (ms)',                 t:'num', int:true, min:0, max:CFG_MAX_TIMEOUT, tip:'Maximum time allowed for a releaseSW command before timeout. 0 = no timeout.'},
  {k:'stepMode',                 l:'Step mode (microstep resolution)',       t:'sel', opts:STEP_MODES, tip:'Microstep resolution. Full step = coarsest, 1/128 = finest. Higher resolution = lower speed range at same step rate.'},
  {k:'isCurrentMode',            l:'Current mode enable (PowerSTEP01)',      t:'chk', hide:!has.isCurrentM(), tip:'Enable current control mode. Voltage mode (off) is the default.'},
  {k:'slewRate',                 l:'Slew rate (output voltage rise speed)',  t:'sel', opts:isL6470() ? SLEW_RATES_L6470 : SLEW_RATES_PS01, dflt:isL6470() ? 2 : 5, hide:!has.slewRate(), tip:'Rate of output voltage change. Lower slew rate reduces EMI but limits max speed.'},
  {k:'electromagnetBrakeEnable', l:'Electromagnetic brake enable',           t:'chk', hide:!has.brake(), tip:'Enable control of an external electromagnetic brake.'},
  {k:'brakeTransitionDuration',  l:'Brake transition duration (ms)',         t:'num', int:true, min:0, max:65535, hide:!has.brake(), tip:'Time for the brake to transition between engaged and released states.'},
];}

function speedRows() { return [
  {k:'acc',          l:'Acceleration (step/s²)', t:'num', min:0, max:CFG_MAX_ACC, step:0.01, tip:'Motor acceleration rate in steps per second squared. Range 0–59575.'},
  {k:'dec',          l:'Deceleration (step/s²)', t:'num', min:0, max:CFG_MAX_DEC, step:0.01, tip:'Motor deceleration rate in steps per second squared. Range 0–59590.'},
  {k:'maxSpeed',     l:'Maximum speed (step/s)', t:'num', min:0, max:CFG_MAX_SPEED, step:0.01, tip:'Maximum motor speed in steps per second. Range 0–15610.'},
  {k:'fullStepSpeed',l:'Full step speed (step/s)',t:'num', min:0, max:CFG_MAX_FS_SPEED, step:0.01, tip:'Speed at which the driver switches from microstepping to full-step mode. Range 0–15625.'},
  {k:'minSpeed',     l:'Minimum speed (step/s)', t:'num', min:0, max:CFG_MAX_MIN_SPEED, step:0.01, tip:'Minimum motor speed in steps per second. Set to 0 to disable. Range 0–976.5.'},
];}

function voltageRows() { return [
  {k:'KVAL_HOLD',           l:'KVAL_HOLD (0–255)',           t:'num', int:true, min:0, max:255, tip:'Motor voltage coefficient during hold (motor stopped, energised). Higher = more holding torque but more heat.'},
  {k:'KVAL_RUN',            l:'KVAL_RUN (0–255)',            t:'num', int:true, min:0, max:255, tip:'Motor voltage coefficient during constant-speed running.'},
  {k:'KVAL_ACC',            l:'KVAL_ACC (0–255)',            t:'num', int:true, min:0, max:255, tip:'Motor voltage coefficient during acceleration.'},
  {k:'KVAL_DEC',            l:'KVAL_DEC (0–255)',            t:'num', int:true, min:0, max:255, tip:'Motor voltage coefficient during deceleration.'},
  {k:'INT_SPEED',           l:'INT_SPEED (0–16383)',         t:'num', int:true, min:0, max:16383, tip:'Speed threshold at which BEMF compensation intersects. Tune for smooth back-EMF compensation.'},
  {k:'ST_SLP',              l:'ST_SLP (0–255)',              t:'num', int:true, min:0, max:255, tip:'BEMF compensation slope coefficient at start. Affects compensation at low speed.'},
  {k:'FN_SLP_ACC',          l:'FN_SLP_ACC (0–255)',          t:'num', int:true, min:0, max:255, tip:'BEMF compensation slope coefficient during acceleration at high speed.'},
  {k:'FN_SLP_DEC',          l:'FN_SLP_DEC (0–255)',          t:'num', int:true, min:0, max:255, tip:'BEMF compensation slope coefficient during deceleration at high speed.'},
  {k:'STALL_TH',            l:'Stall detection threshold', t:'sel', opts:isL6470() ? STALL_TH_L6470 : STALL_TH_PS01, dflt:isL6470() ? 127 : 31, tip:'Stall detection threshold, (value + 1) x step. PowerSTEP01 (STEP400/100): 312.5 mA steps, 0–31. L6470 (STEP800/200): 31.25 mA steps, 0–127. Higher value = less sensitive to stall.'},
  {k:'lowSpeedOptimizeEnable',l:'Low speed optimize enable', t:'chk', tip:'Enable low-speed optimization for smoother motor motion at very low speeds.'},
  {k:'lowSpeedOptimize',    l:'Low speed optimize value',   t:'num', min:0, max:CFG_MAX_MIN_SPEED, step:0.01, tip:'Low-speed optimization coefficient. Only active when low speed optimize is enabled. Range 0–976.5.'},
];}

// TVAL register → current mapping for STEP400 (PowerSTEP01): (TVAL + 1) x 78.125 mA
// (TvalToCurrent() in oscListeners.cpp; spec/osc-commands.yaml currentMode.TVAL_* current_step_mA).
// The OSC commands limit TVAL to 0-64 (TVAL_LIMIT_VAL, about 5.08 A, a safety limit of the firmware).
// v2.3.0 limits TVAL of a configuration to 0-64 as well (configItems.cpp); v2.1.0 and v2.2.0 write the
// values to the driver as they are (utils.cpp). The tool does not offer more than 64.
const TVAL_LIMIT = 64;
const TVAL_OPTS = mAOpts(TVAL_LIMIT + 1, 78.125);
const TVAL_DEFAULT = 16; // firmware default of TVAL_RUN/ACC/DEC (17 x 78.125 = 1328.125 mA); TVAL_HOLD is 0

function currentRows() { return [
  {k:'TVAL_HOLD',l:'TVAL_HOLD — hold current',        t:'sel', opts:TVAL_OPTS, dflt:0, tip:'Target current when the motor is stopped but energised. Lower values reduce heat during idle.'},
  {k:'TVAL_RUN', l:'TVAL_RUN — run current',          t:'sel', opts:TVAL_OPTS, dflt:TVAL_DEFAULT, tip:'Target current during constant-speed running.'},
  {k:'TVAL_ACC', l:'TVAL_ACC — acceleration current', t:'sel', opts:TVAL_OPTS, dflt:TVAL_DEFAULT, tip:'Target current during acceleration.'},
  {k:'TVAL_DEC', l:'TVAL_DEC — deceleration current', t:'sel', opts:TVAL_OPTS, dflt:TVAL_DEFAULT, tip:'Target current during deceleration.'},
  {k:'T_FAST',   l:'T_FAST (0–255)',    t:'num', int:true, min:0, max:255, tip:'Maximum fast decay time. Controls current decay during a step. See PowerSTEP01 datasheet for values.'},
  {k:'TON_MIN',  l:'TON_MIN (0–127)',   t:'num', int:true, min:0, max:127, tip:'Minimum ON time for the current control PWM. See PowerSTEP01 datasheet for values.'},
  {k:'TOFF_MIN', l:'TOFF_MIN (0–127)',  t:'num', int:true, min:0, max:127, tip:'Minimum OFF time for the current control PWM. See PowerSTEP01 datasheet for values.'},
];}

function servoRows() { return [
  {k:'kP',l:'kP (Proportional gain)', t:'num', min:0, step:0.0001, tip:'Proportional gain for the servo PID controller.'},
  {k:'kI',l:'kI (Integral gain)',     t:'num', min:0, step:0.0001, tip:'Integral gain for the servo PID controller.'},
  {k:'kD',l:'kD (Derivative gain)',   t:'num', min:0, step:0.0001, tip:'Derivative gain for the servo PID controller.'},
];}

// ── Table rendering ───────────────────────────────────────────────────────────
function buildTable(secId, rows) {
  let hdr = '<tr><th>Parameter</th>';
  for (let i = 0; i < numAxes; i++) hdr += `<th>Motor ${i+1}</th>`;
  hdr += '</tr>';

  let body = '';
  for (const r of rows) {
    if (r.hide) continue;
    body += `<tr><td role="rowheader">${r.l}${tipHtml(r.tip, r.l)}</td>`;
    for (let i = 0; i < numAxes; i++) {
      body += `<td>${fieldHtml(`f-${secId}-${r.k}-${i}`, inputHtml(secId, r, i))}</td>`;
    }
    body += '</tr>';
  }
  return `<table class="ax-tbl"><thead>${hdr}</thead><tbody>${body}</tbody></table>`;
}

const escAttr = s => String(s).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
const iconHtml = (name, cls = '') => `<svg class="${cls}" aria-hidden="true" width="16" height="16"><use href="#i-${name}"/></svg>`;
function tipHtml(text, label) {
  return text ? `<button type="button" class="tip" title="${escAttr(text)}" aria-label="About ${escAttr(label)}" aria-expanded="false">${iconHtml('help')}</button>` : '';
}

// One field: its inputs, the ↺ button, and the line for "Edited" and for what is wrong with the value.
// `key` is its name in configDirty: the id of the input, or net-myIp, net-mac, … for a group of inputs.
function fieldHtml(key, inner) {
  return `<div class="fld" data-fld="${key}"><div class="fld-ctl">${inner}</div>` +
    `<button type="button" class="fld-undo" aria-label="Undo the change">${iconHtml('reset')}</button>` +
    `<div class="fld-note" id="note-${key}"><span class="fld-edited">● Edited</span><span class="fld-err"></span></div></div>`;
}

// A toggle is still a checkbox (transparent, over the drawing), so its state is `checked` as before.
function toggleHtml(id, label, on = 'On', off = 'Off') {
  return `<span class="cds--toggle tgl"><input type="checkbox" role="switch" id="${id}"${label ? ` aria-label="${escAttr(label)}"` : ''}>` +
    '<span class="cds--toggle__appearance cds--toggle__appearance--sm" aria-hidden="true"><span class="cds--toggle__switch"></span>' +
    `<span class="cds--toggle__text"><span class="tgl-on">${on}</span><span class="tgl-off">${off}</span></span></span></span>`;
}

function inputHtml(secId, r, axisIdx) {
  const id = `f-${secId}-${r.k}-${axisIdx}`;
  const label = `${r.l}, Motor ${axisIdx + 1}`;
  const aria = `aria-label="${escAttr(label)}" aria-describedby="note-${id}"`;
  if (r.t === 'chk') return toggleHtml(id, label, r.on, r.off);
  if (r.t === 'sel') {
    const dflt = r.dflt ?? r.opts[0]?.v ?? 0;
    const opts = r.opts.map(o=>`<option value="${o.v}"${o.v===dflt?' selected':''}>${o.l}</option>`).join('');
    return `<span class="cds--select-input__wrapper"><select id="${id}" class="cds--select-input cds--select-input--sm cds--layout--size-sm" ${aria}>${opts}</select>${iconHtml('chevron-down', 'cds--select__arrow')}</span>`;
  }
  const mn = r.min != null ? `min="${r.min}"` : '';
  const mx = r.max != null ? `max="${r.max}"` : '';
  const st = r.step != null ? `step="${r.step}"` : '';
  return `<input type="number" id="${id}" class="cds--text-input cds--text-input--sm cds--layout--size-sm mono" ${mn} ${mx} ${st}${r.int ? ' data-int' : ''} value="0" ${aria}>`;
}

function renderAllTables() {
  document.getElementById('alarm-tbl').innerHTML   = buildTable('alarm',   alarmRows());
  document.getElementById('driver-tbl').innerHTML  = buildTable('driver',  driverRows());
  document.getElementById('speed-tbl').innerHTML   = buildTable('speed',   speedRows());
  document.getElementById('voltage-tbl').innerHTML = buildTable('voltage', voltageRows());
  document.getElementById('current-tbl').innerHTML = buildTable('current', currentRows());
  document.getElementById('servo-tbl').innerHTML   = buildTable('servo',   servoRows());

  document.getElementById('current-panel').style.display = has.currentMode() ? '' : 'none';

  // Hide "Copy → All" when single axis
  const hideCopy = numAxes <= 1;
  ['copy-alarm','copy-driver','copy-speed','copy-voltage','copy-current','copy-servo'].forEach(id => {
    const el = document.getElementById(id);
    if (el) el.style.display = hideCopy ? 'none' : '';
  });

  if (loadedCfg) populateForm(loadedCfg);
}

// ── Network section ───────────────────────────────────────────────────────────
function renderNetwork() {
  const cls = 'class="cds--text-input cds--text-input--sm cds--layout--size-sm mono"';
  const row = (key, label, tip, inner, single = true) =>
    `<div class="frow"><div class="lbl">${single ? `<label for="net-${key}">${label}</label>` : `<span id="lbl-${key}">${label}</span>`}${tipHtml(tip, label)}</div>${fieldHtml('net-' + key, inner)}</div>`;
  const group = (key, cls, parts) => `<div class="${cls}" role="group" aria-labelledby="lbl-${key}">${parts}</div>`;

  function ipRow(key, label, tip) {
    const parts = [0,1,2,3].map(i =>
      `<input type="number" id="net-${key}-${i}" ${cls} min="0" max="255" data-int value="0" aria-label="${label}, octet ${i+1}" aria-describedby="note-net-${key}">`
      + (i<3?'<span class="sep-dot">.</span>':'')).join('');
    return row(key, label, tip, group(key, 'octet-grp', parts), false);
  }

  function macRow() {
    const parts = [0,1,2,3,4,5].map(i => {
      return `<input type="text" id="net-mac-${i}" ${cls} maxlength="3" value="0" aria-label="MAC address, byte ${i+1}" aria-describedby="note-net-mac">`
        + (i<5?'<span class="sep-dot">:</span>':'');
    }).join('');
    const tip = 'Hardware MAC address of the board. Stored as decimal integers in the JSON. Use "Show Hex" to switch display to hexadecimal.';
    return row('mac', 'MAC address', tip, group('mac', 'mac-grp', `${parts}<button type="button" onclick="toggleMacHex()" id="mac-hex-btn" class="cds--btn cds--btn--ghost cds--btn--sm cds--layout--size-sm">Show Hex</button>`), false);
  }

  function numRow(key, label, max, tip) {
    return row(key, label, tip, `<input type="number" id="net-${key}" ${cls} min="0" max="${max}" data-int value="0" aria-describedby="note-net-${key}">`);
  }

  function chkRow(key, label, tip) {
    return row(key, label, tip, toggleHtml('net-' + key));
  }

  document.getElementById('net-fields').innerHTML = `
    <div class="net-col">
      ${ipRow('myIp',   'My IP address',  'IP address assigned to this board. Must be unique on the network.')}
      ${ipRow('destIp', 'Destination IP', 'IP address of the host computer that receives OSC messages from the board. Set to the IP of the machine running your OSC application.')}
      ${ipRow('dns',    'DNS server',     'DNS server address. Not used by the board firmware directly, but stored for reference.')}
      ${ipRow('gateway','Gateway',        'Default gateway (router) IP address for the local network.')}
      ${ipRow('subnet', 'Subnet mask',    'Subnet mask for the local network. Typically 255.255.255.0.')}
    </div>
    <div class="net-col">
      ${macRow()}
      ${numRow('inPort', 'Incoming OSC port', 65535, 'UDP port the board listens on for incoming OSC messages.')}
      ${numRow('outPort','Outgoing OSC port', 65535, 'UDP port the board sends OSC messages to on the destination IP.')}
      ${chkRow('isMyIpAddId',          'Add board ID to my IP',          'If on, the board ID number is added to the last octet of My IP. Useful for assigning unique IPs to multiple boards automatically.')}
      ${chkRow('isOutPortAddId',       'Add board ID to outgoing port',  'If on, the board ID is added to the outgoing OSC port number. Allows a host to distinguish messages from multiple boards on separate ports.')}
      ${chkRow('isMacAddId',           'Add board ID to MAC address',    'If on, the board ID is added to the last byte of the MAC address to ensure uniqueness when running multiple boards.')}
      ${chkRow('bootedMsgEnable',      'Send booted message',            'If on, the board sends an OSC notification message when it has finished booting.')}
      ${chkRow('canSendMsgBeforeDestIp','Allow send before dest IP set', 'If on, the board can send OSC messages even before the destination IP has been configured via OSC. Useful for boot-time notifications.')}
      ${chkRow('reportError',          'Report errors via OSC',          'If on, the board sends OSC error messages when a configuration or runtime error occurs.')}
    </div>`;

  // Measure the first column and adapt label/column widths to avoid overlap.
  requestAnimationFrame(layoutNetworkColumns);
}

function layoutNetworkColumns() {
  const grid = document.getElementById('net-fields');
  if (!grid) return;

  const labels = grid.querySelectorAll('.frow .lbl');
  let widestLabel = 210;
  labels.forEach(label => {
    widestLabel = Math.max(widestLabel, Math.ceil(label.scrollWidth));
  });

  const labelWidth = Math.min(Math.max(widestLabel + 10, 210), 280);
  grid.style.setProperty('--net-label-width', `${labelWidth}px`);
}

window.addEventListener('resize', () => {
  clearTimeout(netLayoutTimer);
  netLayoutTimer = setTimeout(layoutNetworkColumns, 120);
});

function fillNetwork(net) {
  if (!net) return;
  ['myIp','destIp','dns','gateway','subnet'].forEach(key => {
    const arr = net[key] || [];
    for (let i = 0; i < 4; i++) {
      const el = document.getElementById(`net-${key}-${i}`);
      if (el) el.value = arr[i] ?? 0;
    }
  });

  const mac = net.mac || [];
  macHex = false;
  for (let i = 0; i < 6; i++) {
    const el = document.getElementById(`net-mac-${i}`);
    if (el) el.value = mac[i] ?? 0;
  }
  const btn = document.getElementById('mac-hex-btn');
  if (btn) btn.textContent = 'Show Hex';

  if (net.inPort  != null) { const el = document.getElementById('net-inPort');  if (el) el.value = net.inPort;  }
  if (net.outPort != null) { const el = document.getElementById('net-outPort'); if (el) el.value = net.outPort; }

  ['isMyIpAddId','isOutPortAddId','isMacAddId','bootedMsgEnable','canSendMsgBeforeDestIp','reportError'].forEach(k => {
    const el = document.getElementById(`net-${k}`);
    if (el && net[k] != null) el.checked = net[k];
  });
}

function getMacBytes() {
  return [0,1,2,3,4,5].map(i => {
    const el = document.getElementById(`net-mac-${i}`);
    if (!el) return 0;
    const v = macHex ? parseInt(el.value, 16) : parseInt(el.value, 10);
    return isNaN(v) ? 0 : v;
  });
}

function toggleMacHex() {
  const bytes = getMacBytes();
  macHex = !macHex;
  for (let i = 0; i < 6; i++) {
    const el = document.getElementById(`net-mac-${i}`);
    if (el) el.value = macHex ? bytes[i].toString(16).padStart(2,'0') : bytes[i];
  }
  const btn = document.getElementById('mac-hex-btn');
  if (btn) btn.textContent = macHex ? 'Show Dec' : 'Show Hex';
  syncFields(['net-mac']);
}

// ── Config apply ──────────────────────────────────────────────────────────────
function applyConfig(cfg, fromBoard = false) {
  loadedCfg = cfg;
  numAxes = detectAxes(cfg);

  // Axis selector: lock if from board (has board key), editable if from file
  const sel = document.getElementById('bi-axes-sel');
  const fixed = document.getElementById('bi-axes-fixed');
  if (cfg.board) {
    sel.style.display = 'none';
    document.getElementById('bi-axes-fld').hidden = true;
    fixed.style.display = '';
    fixed.textContent = `${numAxes} (from board)`;
  } else {
    sel.style.display = '';
    document.getElementById('bi-axes-fld').hidden = false;
    sel.value = numAxes;
    fixed.style.display = 'none';
  }

  // Board info
  const b = cfg.board || {};
  document.getElementById('bi-product').textContent = b.product || '—';
  document.getElementById('bi-fw').textContent = Array.isArray(b.firmwareVersion) ? b.firmwareVersion.join('.') : '—';
  if (b.configFilename) {
    const el = document.getElementById('sd-filename');
    if (el) el.value = b.configFilename;
  }
  showFilenameState();

  const info = cfg.information || {};
  document.getElementById('bi-cfgver').textContent =
    Array.isArray(info.configVersion) ? info.configVersion.join('.') : (info.configVersion ?? '—');
  document.getElementById('bi-cfgname').value = info.configName || '';
  document.getElementById('bi-target').textContent = info.targetProduct || '—';

  renderAllTables();
  fillNetwork(cfg.network);
  trackFields(false, fromBoard);
}

function populateForm(cfg) {
  adjustedValues = [];
  populateSection('alarm',   cfg.alarmAndReport || {}, alarmRows());
  populateSection('driver',  cfg.driverSettings  || {}, driverRows());
  populateSection('speed',   cfg.speedProfile    || {}, speedRows());
  populateSection('voltage', cfg.voltageMode     || {}, voltageRows());
  if (has.currentMode()) populateSection('current', cfg.currentMode || {}, currentRows());
  populateSection('servo',   cfg.servoMode       || {}, servoRows());

  // reportPositionListInterval — scalar
  const rpl = cfg.alarmAndReport?.reportPositionListInterval;
  if (rpl != null) {
    const el = document.getElementById('f-rpl-interval');
    if (el) el.value = rpl;
  }

  if (adjustedValues.length) {
    const shown = adjustedValues.slice(0, 6).join(', ') + (adjustedValues.length > 6 ? ` … (${adjustedValues.length} values)` : '');
    showErr('Values outside the selectable range were moved to the nearest option: ' + shown, 'warning');
  }
}

// Handle goUntilTimeout firmware spelling vs goUnitlTimeout typo in older config files
function getFromData(data, key) {
  if (key in data) return data[key];
  if (key === 'goUntilTimeout' && 'goUnitlTimeout' in data) return data['goUnitlTimeout'];
  return undefined;
}

function dataHasKey(data, key) {
  return key in data || (key === 'goUntilTimeout' && 'goUnitlTimeout' in data);
}

function populateSection(secId, data, rows) {
  for (const r of rows) {
    if (r.hide) continue;
    const vals = getFromData(data, r.k);
    if (!Array.isArray(vals)) continue;
    for (let i = 0; i < numAxes && i < vals.length; i++) {
      setFldVal(`f-${secId}-${r.k}-${i}`, vals[i], r.t);
    }
  }
}

// Values that a select cannot show (outside its options) are moved to the nearest option;
// they are listed in the notice shown by populateForm().
let adjustedValues = [];

function setFldVal(id, val, type) {
  const el = document.getElementById(id);
  if (!el) return;
  if (type === 'chk') { el.checked = !!val; return; }
  // Coerce boolean to int for select elements.
  // Old config files may store homingDirection as true/false instead of 1/0.
  const v = (typeof val === 'boolean') ? (val ? 1 : 0) : val;
  el.value = v;
  if (el.tagName === 'SELECT' && el.selectedIndex < 0) {
    const n = Number(v);
    if (isNaN(n)) return;
    const nums = Array.from(el.options, o => +o.value);
    const to = Math.min(Math.max(Math.round(n), nums[0]), nums[nums.length - 1]);
    el.value = to;
    adjustedValues.push(`${id.replace(/^f-/, '')}: ${v} → ${to}`);
  }
}

function getFldVal(id, type) {
  const el = document.getElementById(id);
  if (!el) return 0;
  if (type === 'chk') return el.checked;
  if (type === 'sel') return parseInt(el.value, 10);
  const v = parseFloat(el.value);
  return isNaN(v) ? 0 : v;
}

// ── Config assembly (form → JSON) ─────────────────────────────────────────────
function assembleConfig() {
  if (!loadedCfg) { showErr('Load a config first.'); return null; }
  formProblems = [];

  // The board finds the end of the JSON by counting { and } (diagnosis.cpp receiveConfigJson()).
  // v2.3.0 skips the braces inside strings; v2.1.0 and v2.2.0 count them, and a brace in the
  // name would end the transfer early. The tool refuses it for every version.
  const cfgName = document.getElementById('bi-cfgname')?.value ?? '';
  if (/[{}]/.test(cfgName)) formProblems.push('Config Name: { and } cannot be used');

  // A file needs information.configVersion to be accepted as *.json at start-up (loadConfig.cpp
  // findFirstValidJson()); a board that started without a file reports [-1, 0] and targetProduct
  // "---" (loadedConfigVersion, configTargetProduct), which a downloaded file must not keep.
  // 1.2 is applicableConfigVersion of v2.1.0 to v2.3.0 (boardsDef.h).
  const info = loadedCfg.information || {};
  const cfg = {
    information: {
      configName: document.getElementById('bi-cfgname')?.value ?? info.configName ?? '',
      targetProduct: ['STEP100','STEP200','STEP400','STEP800'].includes(info.targetProduct) ? info.targetProduct : boardKind(),
      configVersion: (Array.isArray(info.configVersion) && info.configVersion.length === 2 && info.configVersion[0] > 0)
        ? info.configVersion : [1, 2],
    },
    network: assembleNetwork(),
    alarmAndReport: assembleSec('alarm', alarmRows(), loadedCfg.alarmAndReport || {}),
    driverSettings: assembleSec('driver', driverRows(), loadedCfg.driverSettings || {}),
    speedProfile:   assembleSec('speed',  speedRows(),  loadedCfg.speedProfile  || {}),
    voltageMode:    assembleSec('voltage',voltageRows(),loadedCfg.voltageMode   || {}),
  };

  // reportPositionListInterval scalar
  const rplEl = document.getElementById('f-rpl-interval');
  if (rplEl) cfg.alarmAndReport.reportPositionListInterval =
    checkNumber('Report position list interval', rplEl.value, 0, 65535, true) ?? 0;

  if (has.currentMode()) cfg.currentMode = assembleSec('current', currentRows(), loadedCfg.currentMode || {});
  cfg.servoMode = assembleSec('servo', servoRows(), loadedCfg.servoMode || {});

  if (formProblems.length) {
    const more = formProblems.length > 4 ? ` … (${formProblems.length} problems)` : '';
    showErr('Check the values: ' + formProblems.slice(0, 4).join('; ') + more);
    return null;
  }
  return cfg;
}

// Problems found while the form is read; assembleConfig() refuses to continue if there is any.
// A number field that is empty, not a number or outside its range used to be written as 0 or
// as the out-of-range value. v2.1.0 and v2.2.0 do not check most of the ranges: in a configuration
// file a value above the type wraps around (e.g. 256 → 0), and `{` ignores it; v2.3.0 clamps to the
// range of configItems.cpp and lists the value in `warnings`. The tool refuses such a value for every
// version.
let formProblems = [];

function checkNumber(label, raw, min, max, int) {
  const problem = numberProblem(raw, min, max, int);
  if (problem) { formProblems.push(`${label}: ${problem}`); return null; }
  return Number(String(raw).trim());
}

// What is wrong with a number, or ''. Also shown under the field while it is edited.
function numberProblem(raw, min, max, int) {
  const s = String(raw ?? '').trim();
  const n = Number(s);
  if (s === '' || !isFinite(n)) return 'not a number';
  if (int && !Number.isInteger(n)) return `${s} is not an integer`;
  if ((min != null && n < min) || (max != null && n > max)) return `${s} is out of range (${min ?? '−∞'} to ${max ?? '∞'})`;
  return '';
}
// The same for a byte of the MAC address, in the notation that is shown.
function macProblem(raw) {
  const s = raw.trim();
  if (macHex ? !/^[0-9a-fA-F]{1,2}$/.test(s) : !/^[0-9]{1,3}$/.test(s)) return `"${s}" is not a ${macHex ? 'hexadecimal' : 'decimal'} byte`;
  return numberProblem(macHex ? parseInt(s, 16) : s, 0, 255, true);
}

function assembleSec(secId, rows, origData) {
  const result = {};
  for (const r of rows) {
    if (r.hide) continue;
    if (!dataHasKey(origData, r.k)) continue;
    const arr = [];
    for (let i = 0; i < numAxes; i++) {
      let v;
      if (r.t === 'num') {
        const n = checkNumber(`${r.l} (Motor ${i+1})`, document.getElementById(`f-${secId}-${r.k}-${i}`)?.value, r.min, r.max, r.int);
        v = n ?? 0;
      } else {
        v = getFldVal(`f-${secId}-${r.k}-${i}`, r.t);
      }
      if (r.outBool) v = !!v;   // e.g. homingDirection: write as boolean per config format
      arr.push(v);
    }
    result[r.k] = arr;
  }
  return result;
}

function assembleNetwork() {
  const net = {};
  const names = {myIp:'My IP address', destIp:'Destination IP', dns:'DNS server', gateway:'Gateway', subnet:'Subnet mask'};
  ['myIp','destIp','dns','gateway','subnet'].forEach(key => {
    net[key] = [0,1,2,3].map(i => {
      const el = document.getElementById(`net-${key}-${i}`);
      return el ? (checkNumber(`${names[key]} (octet ${i+1})`, el.value, 0, 255, true) ?? 0) : 0;
    });
  });
  net.mac = [0,1,2,3,4,5].map(i => {
    const el = document.getElementById(`net-mac-${i}`);
    if (!el) return 0;
    const problem = macProblem(el.value);
    if (problem) { formProblems.push(`MAC address (byte ${i+1}): ${problem}`); return 0; }
    return parseInt(el.value.trim(), macHex ? 16 : 10);
  });
  [['inPort','Incoming OSC port'],['outPort','Outgoing OSC port']].forEach(([k, label]) => {
    const el = document.getElementById(`net-${k}`);
    if (el) net[k] = checkNumber(label, el.value, 0, 65535, true) ?? 0;
  });
  ['isMyIpAddId','isOutPortAddId','isMacAddId','bootedMsgEnable','canSendMsgBeforeDestIp','reportError'].forEach(k => {
    const el = document.getElementById(`net-${k}`);
    if (el) net[k] = el.checked;
  });
  return net;
}

// ── Copy Motor 1 → All ────────────────────────────────────────────────────────
function copyAxis1ToAll(secId) {
  if (numAxes <= 1) return;
  const rowMap = {alarm:alarmRows, driver:driverRows, speed:speedRows, voltage:voltageRows, current:currentRows, servo:servoRows};
  const rows = rowMap[secId]?.() || [];
  for (const r of rows) {
    if (r.hide) continue;
    const src = document.getElementById(`f-${secId}-${r.k}-0`);
    if (!src) continue;
    for (let i = 1; i < numAxes; i++) {
      const dst = document.getElementById(`f-${secId}-${r.k}-${i}`);
      if (!dst) continue;
      dst[r.t === 'chk' ? 'checked' : 'value'] = src[r.t === 'chk' ? 'checked' : 'value'];
    }
  }
  syncFields();
}

// ── Changed fields ────────────────────────────────────────────────────────────
// configDirty compares what the form shows with what it showed after the last Read from Board or Load
// JSON, or with what was saved since. It only reads the form: what is saved is still taken from the
// fields themselves (assembleConfig()). Nothing is tracked until a configuration is loaded.
const configDirty = new DirtyTracker();
let dirtyHold = false;
configDirty.onChange(() => { if (!dirtyHold) renderDirty(); });

const fieldEls = () => [...document.querySelectorAll('#pane-config [data-fld]')].filter(el => !el.hidden);
const fieldEl = key => document.querySelector(`#pane-config [data-fld="${key}"]`);
const fieldInputs = el => [...el.querySelectorAll('input, select')];

function inputValue(el) {
  if (el.type === 'checkbox') return el.checked;
  const s = el.value.trim();
  if (el.id.startsWith('net-mac-')) return macProblem(s) ? s : parseInt(s, macHex ? 16 : 10);
  if (el.type === 'text') return el.value;
  return s === '' ? '' : Number(s);          // "1000.0" is 1000
}
function setInputValue(el, v) {
  if (el.type === 'checkbox') el.checked = v;
  else el.value = macHex && typeof v === 'number' && el.id.startsWith('net-mac-') ? v.toString(16).padStart(2, '0') : v;
}
function fieldValue(el) {
  const v = fieldInputs(el).map(inputValue);
  return v.length === 1 ? v[0] : v;
}

// Start tracking with what the form shows as the loaded values. keep (the number of axes was changed):
// the fields that were there before keep the values they are compared with. fromBoard: see configFields.sent.
function trackFields(keep = false, fromBoard = false) {
  if (!loadedCfg) { validateFields(); return; }
  const now = Object.fromEntries(fieldEls().map(el => [el.dataset.fld, fieldValue(el)]));
  const base = Object.fromEntries(Object.keys(now).map(k => [k, keep && configDirty.has(k) ? configDirty.base(k) : now[k]]));
  if (fromBoard) for (const [k, { saved, value }] of configFields.sent) {
    if (k in base && (now[k] === value || Math.abs(now[k] - value) <= 1e-3 * Math.abs(value))) base[k] = saved;
    else configFields.sent.delete(k);      // the board has started again, or somebody else has changed it
  }
  dirtyHold = true;
  configDirty.load(base);
  dirtyHold = false;
  syncFields();
}

// The form was changed: by the user (one field), or by the tool (all, or the keys given).
function syncFields(keys = null) {
  const els = keys ? keys.map(fieldEl) : fieldEls();
  dirtyHold = true;
  for (const el of els) {
    const key = el.dataset.fld;
    if (!configDirty.has(key)) continue;
    const v = fieldValue(el);
    if (!DirtyTracker.same(v, configDirty.value(key))) configDirty.set(key, v);
  }
  dirtyHold = false;
  validateFields(els);
  renderDirty();
}

function undoField(key) {
  const el = fieldEl(key), inputs = fieldInputs(el);
  const v = configDirty.revert(key);
  inputs.forEach((input, i) => setInputValue(input, inputs.length === 1 ? v : v[i]));
  if (key === 'bi-axes-sel') onAxesChange(+v); else syncFields([key]);
  inputs[0].focus();                         // the button that had the focus is hidden now
}

// The loaded value, for the tooltip of ↺.
function baseText(el, v) {
  const input = fieldInputs(el)[0];
  if (input.type === 'checkbox') return el.querySelector(v ? '.tgl-on' : '.tgl-off').textContent;
  if (input.tagName === 'SELECT') return [...input.options].find(o => +o.value === v)?.textContent ?? String(v);
  if (el.dataset.fld === 'net-mac') return v.map(b => macHex && typeof b === 'number' ? b.toString(16).padStart(2, '0') : b).join(':');
  return Array.isArray(v) ? v.join('.') : v === '' ? '(empty)' : String(v);
}

function renderDirty() {
  const perPanel = new Map();
  for (const el of fieldEls()) {
    const key = el.dataset.fld;
    const edited = configDirty.has(key) && configDirty.state(key) !== 'clean';
    if (edited) {
      const panel = el.closest('details');
      perPanel.set(panel, (perPanel.get(panel) ?? 0) + 1);
      const undo = el.querySelector('.fld-undo');
      undo.title = 'Undo: back to ' + baseText(el, configDirty.base(key));
      undo.setAttribute('aria-label', undo.title);
    }
    el.classList.toggle('is-edited', edited);
  }
  for (const panel of document.querySelectorAll('#pane-config details')) {
    const tag = panel.querySelector('.panel-count'), n = perPanel.get(panel) ?? 0;
    tag.textContent = n + ' edited';
    tag.hidden = !n;
  }
  const total = configDirty.count().total;
  document.getElementById('btn-save').textContent = '↑ Save to SD' + (total ? ` (${total})` : '');
  document.getElementById('tab-config').innerHTML = 'Config' + (total ? '<span class="tab-dot" title="Unsaved changes"></span><span class="vh"> (unsaved changes)</span>' : '');
  configFields.changed();
}

// ── The form for the other tabs ───────────────────────────────────────────────
// The only way in which another tab reads or changes the form. A field is named by the key of the configuration file, as
// `setting` in the commands (speedProfile.maxSpeed), and the number of the motor (1 …).
const CONFIG_SECTIONS = { alarmAndReport: 'alarm', driverSettings: 'driver', speedProfile: 'speed', voltageMode: 'voltage', currentMode: 'current', servoMode: 'servo' };
const configFields = {
  _key(setting, motor) {
    const [section, name] = setting.split('.');
    if (section === 'network') return 'net-' + name;            // these three belong to no motor
    if (setting === 'information.configName') return 'bi-cfgname';
    if (name === 'reportPositionListInterval') return 'f-rpl-interval';
    return `f-${CONFIG_SECTIONS[section]}-${name}-${motor - 1}`;
  },
  _get(setting, motor, which) {
    const key = this._key(setting, motor);
    if (!configDirty.has(key)) return undefined;
    const v = configDirty[which](key);
    return v === '' || Number.isNaN(v) ? undefined : v;
  },
  // What the form shows, and what is saved (on the SD card, or in the file that was loaded). undefined: nothing was
  // loaded, the board has no such setting, or the field is empty.
  value(setting, motor) { return this._get(setting, motor, 'value'); },
  saved(setting, motor) { return this._get(setting, motor, 'base'); },
  // Writes a value into the form, where it becomes Edited like one that was typed. Returns what is wrong with it, or
  // ''. A value the form would refuse is not written.
  set(setting, motor, v) {
    const key = this._key(setting, motor);
    if (!configDirty.has(key)) return t('val.noField');
    const input = fieldInputs(fieldEl(key))[0];
    if (input.type === 'checkbox') input.checked = v;
    else {
      const old = input.value;
      setInputValue(input, v);
      const problem = input.tagName === 'SELECT' ? (input.selectedIndex < 0 ? t('val.noOption', { v }) : '') : inputProblem(input);
      if (problem) { input.value = old; return problem; }
    }
    syncFields([key]);
    return '';
  },

  // Values that were sent to the board over OSC and are not saved: key -> {saved, value}. The firmware puts such a value
  // into the settings that `G` sends, so Read from Board could not tell it from a saved one. With this list the field
  // stays Edited, with the saved value to go back to. (After the page is loaded again the list is gone.)
  sent: new Map(),
  // -> a function that takes the note back, for a value that the board then refused.
  noteSent(setting, motor, value) {
    const key = this._key(setting, motor), old = this.sent.get(key);
    if (!configDirty.has(key)) return () => {};
    if (typeof configDirty.base(key) === 'boolean') value = !!value;
    this.sent.set(key, { saved: configDirty.base(key), value });
    return () => { if (old) this.sent.set(key, old); else this.sent.delete(key); };
  },
  // The board has written its settings to the card (/saveConfig): what was sent is saved now. A field that was not
  // changed in the form shows it; one that was stays Edited.
  sentIsSaved() {
    for (const [key, { value }] of this.sent) {
      if (!configDirty.has(key)) continue;
      const untouched = configDirty.state(key) === 'clean';
      configDirty.savedAs({ [key]: value });
      if (untouched) { setInputValue(fieldInputs(fieldEl(key))[0], value); syncFields([key]); }
    }
    this.sent.clear();
    this.changed();
  },

  _listeners: new Set(),
  onChange(f) { this._listeners.add(f); },
  changed() { for (const f of this._listeners) f(); },
};

// The message under a field. It says what assembleConfig() would refuse; it changes no value.
function inputProblem(input) {
  if (input.id === 'bi-cfgname') return /[{}]/.test(input.value) ? '{ and } cannot be used' : '';
  if (input.id.startsWith('net-mac-')) return macProblem(input.value);
  if (input.type !== 'number') return '';
  const limit = a => input.getAttribute(a) == null ? null : +input.getAttribute(a);
  return numberProblem(input.value, limit('min'), limit('max'), 'int' in input.dataset);
}
function validateFields(els = fieldEls()) {
  for (const el of els) {
    const problems = fieldInputs(el).map(input => {
      const p = inputProblem(input);
      if (p) input.setAttribute('aria-invalid', 'true'); else input.removeAttribute('aria-invalid');
      return p;
    });
    el.querySelector('.fld-err').textContent = problems.find(Boolean) ?? '';
  }
}

// Ask before the form is replaced. true: there are no unsaved changes, or they may go.
async function mayDropChanges() {
  const n = configDirty.count().total;
  return !n || confirmDialog(`The form has ${n} unsaved change${n === 1 ? '' : 's'}.\n\nReading the settings of the board replaces ${n === 1 ? 'it' : 'them'}.`,
    { ok: 'Discard and read', cancel: 'Keep my changes', danger: true });
}

for (const type of ['input', 'change'])
  document.getElementById('pane-config').addEventListener(type, e => {
    const el = e.target.closest('[data-fld]');
    if (el) syncFields([el.dataset.fld]);
  });
document.getElementById('pane-config').addEventListener('click', e => {
  const undo = e.target.closest('.fld-undo');
  if (undo) undoField(undo.closest('[data-fld]').dataset.fld);
});
window.addEventListener('beforeunload', e => {
  if (configDirty.count().total || appliedNote()) { e.preventDefault(); e.returnValue = ''; }     // the browser's own question
});

// ── File operations ───────────────────────────────────────────────────────────
document.getElementById('file-input').addEventListener('change', e => {
  const file = e.target.files[0];
  if (!file) return;
  const fr = new FileReader();
  fr.onload = ev => {
    try {
      applyConfig(JSON.parse(ev.target.result));
      setStatus('Loaded from file: ' + file.name);
      // Suggest this filename for SD save (prepend '/' for SD path)
      const sdEl = document.getElementById('sd-filename');
      if (sdEl) sdEl.value = '/' + file.name;
      showFilenameState();
    } catch(err) {
      showErr('JSON parse failed: ' + err.message);
    }
  };
  fr.readAsText(file);
  e.target.value = '';
});

function downloadConfig() {
  const cfg = assembleConfig();
  if (!cfg) return;
  const blob = new Blob([JSON.stringify(cfg, null, '\t')], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;

  // Suggest filename: loaded SD filename → product name → fallback
  let suggestedName = 'config.txt';
  const sdFn = document.getElementById('sd-filename')?.value?.trim();
  if (sdFn && sdFn.length > 1) {
    suggestedName = sdFn.replace(/^\//, '');
  } else if (loadedCfg?.board?.product) {
    suggestedName = loadedCfg.board.product + '_config.json';
  }
  a.download = suggestedName;

  a.click();
  URL.revokeObjectURL(url);
}

// ── Real-time status panel ────────────────────────────────────────────────────
function bclass(val, thresholds) {
  // thresholds: [[value, className], ...] checked in order; last is default
  for (const [v, cls] of thresholds) {
    if (val === v) return cls;
  }
  return thresholds[thresholds.length - 1][1];
}

const BADGE_TAG = { 'b-ok': 'cds--tag--green', 'b-warn': 'tag-warn', 'b-err': 'cds--tag--red', 'b-off': 'cds--tag--gray' };
const badge = (cls, text) => `<span class="badge ${cls} cds--tag cds--tag--sm cds--layout--size-sm ${BADGE_TAG[cls]}">${text}</span>`;

function updateStatusPanel(s) {
  const b = s.board || {};
  const motors = s.motors || [];

  const ip = Array.isArray(b.myIp) ? b.myIp.join('.') : '—';
  const linkLabel = ['Unknown','● Link ON','● Link OFF'];
  const linkClass = ['b-off','b-ok','b-err'];
  const li = b.linkStatus ?? 0;
  document.getElementById('rt-board').innerHTML = [
    ['Product', b.product||'—'],
    ['IP', `<span class="mono">${ip}</span>`],
    ['Link', badge(linkClass[li]||'b-off', linkLabel[li]||li)],
    ['SD', badge(b.sdInitialized?'b-ok':'b-err', b.sdInitialized?'OK':'ERR')],
    ['Config', badge(b.configLoaded?'b-ok':'b-warn', b.configLoaded?'Loaded':'Not loaded')],
  ].map(([k, v]) => `<span class="rt-item"><b>${k}:</b> ${v}</span>`).join(' ');

  const MSTATUS = ['Stopped','Accel','Decel','Const'];
  const TSTATUS  = ['Normal','Warn','Bridge SD','Device SD'];
  const TCLASS   = ['b-ok','b-warn','b-err','b-err'];

  let tbl = `<table class="ax-tbl"><thead><tr><th>Parameter</th>${motors.map((_,i)=>`<th>Motor ${i+1}</th>`).join('')}</tr></thead><tbody>`;

  const v23 = fwAtLeast(b.firmwareVersion, 2, 3);
  const rows = [
    ['Position',  m => `<span class="mono">${m.position ?? 0}</span>`],
    ['Speed (step/s)', m => `<span class="mono">${(m.speed||0).toFixed(1)}</span>`],
    ['Busy',      m => m.busy ? badge('b-warn', 'BUSY') : badge('b-ok', 'IDLE')],
    ['HiZ',       m => m.HiZ  ? badge('b-warn', 'HiZ')  : badge('b-ok', 'ACTIVE')],
    ['Direction', m => m.dir  ? 'FWD' : 'REV'],
    ['Motor Status', m => MSTATUS[m.motorStatus] ?? m.motorStatus],
    ['Thermal',   m => badge(TCLASS[m.thermalStatus??0], TSTATUS[m.thermalStatus??0])],
    ['UVLO',      m => m.uvlo  ? badge('b-err', 'UVLO')  : badge('b-ok', 'OK')],
    // v2.3.0 sends the flags of the last status read of the driver (printStatusAsJson(): ocd, stall).
    // v2.2.0 and earlier send a fixed false, which is not a state: "not reported". The version is the
    // one the board gave in this 'T' reply.
    ['OCD',       m => v23 ? (m.ocd ? badge('b-err', 'OCD') : badge('b-ok', 'OK'))
                           : badge('b-off', 'not reported')],
    ['Stall',     m => v23 ? (m.stall ? badge('b-warn', 'STALL') : badge('b-ok', 'OK'))
                           : badge('b-off', 'not reported')],
    ['Home SW',   m => m.homeSwState ? badge('b-warn', 'ON') : badge('b-off', 'OFF')],
    ['Homing Status', m => m.homingStatus ?? '—'],
    ['Servo Mode',m => m.isServoMode ? badge('b-ok', 'ON') : badge('b-off', 'OFF')],
  ];

  for (const [label, fn] of rows) {
    tbl += `<tr><td role="rowheader">${label}</td>${motors.map(m=>`<td>${fn(m)}</td>`).join('')}</tr>`;
  }
  tbl += '</tbody></table>';
  document.getElementById('rt-motors').innerHTML = tbl;
}
