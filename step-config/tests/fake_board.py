"""A fake STEP400 / STEP800 board for the USB serial commands of firmware v2.3.0 (and v2.2.0).

It imitates the behaviour of `G`, `T`, `{`, `F` and `R` (and the start-up configuration
loading) from the firmware source at tag v2.3.0 (step-series-unified-firmware):

    src/diagnosis.cpp   diagnosisCommand(), printConfigAsJson(), serializeConfigSectionsTo(),
                        printStatusAsJson(), receiveConfigJson(), receiveFilename(),
                        sdSaveConfig(), printWarningList(), saveCurrentConfigAsJson(),
                        rebootBoard()
    src/configItems.cpp the table of the saved items (`ITEMS`), configReadSection(),
                        readValue(), configNormalize(), configWarningText(),
                        configFilenameAllowed()
    src/loadConfig.cpp  loadConfig(), findFirstValidJson()
    src/boardsDef.h     PRODUCT_NAME, NUM_OF_MOTOR, HAVE_BRAKE / HAVE_LIMIT_ADC / DRIVER_*
    src/globals.cpp     default values, loadedConfigVersion = {-1, 0}
    src/globals.h       MAX_CONFIG_FILENAME = 64
    src/idOffset.cpp    addIdToIpLastByte(), addIdToPort()
    src/main.cpp        setup(): the "myId:" and "eth ok" lines

With `fw` older than (2, 3, 0) the board behaves as firmware v2.2.0 did (the code of that
version is kept in the `_v22` branches): `{` and the start-up load use the `x[i] | current`
pattern with no warnings, `F` accepts any `/name.json` or `/name.txt`, `T` sends a fixed false
for `ocd` and `stall`, and `G` of a board that read no configuration file says [-1, 0] / "---".

It is a stand-in for tests of the browser tool. A pass against it says nothing about the
firmware: the places where it guesses are listed in `GUESSES` at the end of this file.

With `fw` (2, 4, 0) or later the board has the entry for OSC over USB serial (the firmware's branch
feature/serial-osc at 1f94e9e: serialOsc.cpp, serialLink.cpp, oscListeners.cpp, brakeControl.cpp):
`board.oscSerial` in `G` and `T`, SLIP frames, all commands (those of the Test run tab as in the firmware,
the others only in outline, from src/commands.json), and the stop of the motors
that frames moved when no valid frame arrives for `link_timeout` s, also while `{` or `F` waits for its bytes.
The motors follow the speed profile in time (acc, dec, maxSpeed, minSpeed), with the values that fit into the
registers of the driver (`Registers`: the conversions of the driver libraries). `running` holds the values the board
runs with; the OSC commands change them and, like the firmware, `cfg` too, which is what `G` sends. Older versions run every
byte of a frame as a one-letter command, as the real ones do; `commands` lists what was run (`t` =
testMotion(): moves all motors).

The board runs as a coroutine on the backend's event loop. Like the firmware main loop it reads
the commands from a byte buffer, one at a time; while it sleeps (a save, a reboot) the bytes
the host sends pile up in the buffer.
"""
import asyncio
import copy
import json
import math
import os
import random
import struct

from pythonosc.osc_message import OscMessage, ParseError
from pythonosc.osc_message_builder import OscMessageBuilder

FIRMWARE_DEFAULT = (2, 3, 0)
APPLICABLE_CONFIG_VERSION = [1, 2]  # boardsDef.h applicableConfigVersion
MAX_CONFIG_FILENAME = 64          # globals.h
CONFIG_WARNING_MAX = 24           # configItems.h
BUF_SIZE = 4096                   # receiveConfigJson()
HERE = os.path.dirname(os.path.abspath(__file__))
import pathlib
_SPEC = json.loads((pathlib.Path(HERE).parent / 'src' / 'commands.json').read_text(encoding='utf-8'))
SPEC, MESSAGES = {c['address']: c for c in _SPEC['commands']}, _SPEC['messages']
REAL_DIR = pathlib.Path(HERE) / 'fixtures' / 'real'
TEMPLATE_DIR = os.path.normpath(os.path.join(HERE, '..', '..', 'configGenerator'))

# Section / key order of serializeConfigSectionsTo().
NETWORK_KEYS = ['myIp', 'destIp', 'dns', 'gateway', 'subnet', 'isMyIpAddId', 'inPort', 'outPort',
                'isOutPortAddId', 'mac', 'isMacAddId', 'bootedMsgEnable', 'canSendMsgBeforeDestIp',
                'reportError']
ALARM_KEYS = ['reportBUSY', 'reportHiZ', 'reportHomeSwStatus', 'reportDir', 'reportMotorStatus',
              'reportSwEvn', 'reportUVLO', 'reportThermalStatus', 'reportOCD', 'reportStall',
              'reportLimitSwStatus', 'OCThreshold', 'reportPositionInterval',
              'reportPositionListInterval']
DRIVER_KEYS = ['homingAtStartup', 'homingDirection', 'homingSpeed', 'homeSwMode',
               'prohibitMotionOnHomeSw', 'limitSwMode', 'prohibitMotionOnLimitSw',
               'goUntilTimeout', 'releaseSwTimeout', 'stepMode', 'isCurrentMode', 'slewRate',
               'electromagnetBrakeEnable', 'brakeTransitionDuration']
SPEED_KEYS = ['acc', 'dec', 'maxSpeed', 'fullStepSpeed', 'minSpeed']
VOLTAGE_KEYS = ['KVAL_HOLD', 'KVAL_RUN', 'KVAL_ACC', 'KVAL_DEC', 'INT_SPEED', 'ST_SLP',
                'FN_SLP_ACC', 'FN_SLP_DEC', 'STALL_TH', 'lowSpeedOptimizeEnable',
                'lowSpeedOptimize']
CURRENT_KEYS = ['TVAL_HOLD', 'TVAL_RUN', 'TVAL_ACC', 'TVAL_DEC', 'T_FAST', 'TON_MIN', 'TOFF_MIN']
SERVO_KEYS = ['kP', 'kI', 'kD']

# Keys whose array elements are bool in the firmware (globals.h: declared in the bool group).
BOOL_KEYS = {'reportBUSY', 'reportHiZ', 'reportHomeSwStatus', 'reportDir', 'reportMotorStatus',
             'reportSwEvn', 'reportUVLO', 'reportThermalStatus', 'reportOCD', 'reportStall',
             'reportLimitSwStatus', 'homingAtStartup', 'homingDirection', 'homeSwMode',
             'prohibitMotionOnHomeSw', 'limitSwMode', 'prohibitMotionOnLimitSw', 'isCurrentMode',
             'electromagnetBrakeEnable', 'lowSpeedOptimizeEnable'}

PRODUCTS = {
    # boardsDef.h: STEP400_R1 / STEP800_R1
    'STEP400': dict(n=4, brake=True, limit=True, current=True, driver='POWERSTEP01',
                    slew_default=5, template='configTemplate_step400.json'),
    'STEP800': dict(n=8, brake=True, limit=False, current=False, driver='L6470',
                    slew_default=2, template='configTemplate_step800.json'),
}


# ---------------------------------------------------------------------------------------------
# The table of the saved items: configItems.cpp items[] (v2.3.0). (key, section, type, count,
# needs, min, max). count: 'M' per motor, 1 a single value, or the length of a fixed array.
# needs: a set of POWERSTEP / L6470 / LIMIT / BRAKE (the item exists only on a board that has all).
POWERSTEP, L6470, LIMIT, BRAKE = 'POWERSTEP', 'L6470', 'LIMIT', 'BRAKE'
CFG_MAX_ACC, CFG_MAX_DEC = 59575.0, 59590.0
CFG_MAX_SPEED, CFG_MAX_FS_SPEED, CFG_MAX_MIN_SPEED = 15610.0, 15625.0, 976.5
FLT_MAX = 3.4028234663852886e38
MAX_2P31 = 2147483520.0          # the largest float below 2^31

SECTION_NAMES = ['network', 'alarmAndReport', 'driverSettings', 'speedProfile', 'voltageMode',
                 'currentMode', 'servoMode']        # configSectionNames[]


def _item(key, sec, typ, count, needs, lo, hi):
    return dict(key=key, section=sec, type=typ, count=count, needs=frozenset(needs), min=lo, max=hi)


def _build_items():
    I = []
    net = 'network'
    for k in ('myIp', 'destIp', 'dns', 'gateway', 'subnet'):
        I.append(_item(k, net, 'U8', 4, (), 0, 255))
    I.append(_item('isMyIpAddId', net, 'BOOL', 1, (), 0, 1))
    I.append(_item('inPort', net, 'U16', 1, (), 0, 65535))
    I.append(_item('outPort', net, 'U16', 1, (), 0, 65535))
    I.append(_item('isOutPortAddId', net, 'BOOL', 1, (), 0, 1))
    I.append(_item('mac', net, 'U8', 6, (), 0, 255))
    for k in ('isMacAddId', 'bootedMsgEnable', 'canSendMsgBeforeDestIp', 'reportError'):
        I.append(_item(k, net, 'BOOL', 1, (), 0, 1))
    al = 'alarmAndReport'
    for k in ('reportBUSY', 'reportHiZ', 'reportHomeSwStatus', 'reportDir', 'reportMotorStatus',
              'reportSwEvn', 'reportUVLO', 'reportThermalStatus', 'reportOCD', 'reportStall'):
        I.append(_item(k, al, 'BOOL', 'M', (), 0, 1))
    I.append(_item('reportLimitSwStatus', al, 'BOOL', 'M', (LIMIT,), 0, 1))
    I.append(_item('OCThreshold', al, 'U8', 'M', (POWERSTEP,), 0, 31))
    I.append(_item('OCThreshold', al, 'U8', 'M', (L6470,), 0, 15))
    I.append(_item('reportPositionInterval', al, 'U16', 'M', (), 0, 65535))
    I.append(_item('reportPositionListInterval', al, 'U16', 1, (), 0, 65535))
    dr = 'driverSettings'
    I.append(_item('homingAtStartup', dr, 'BOOL', 'M', (), 0, 1))
    I.append(_item('homingDirection', dr, 'BOOL', 'M', (), 0, 1))
    I.append(_item('homingSpeed', dr, 'F32', 'M', (), 0, CFG_MAX_SPEED))
    I.append(_item('homeSwMode', dr, 'BOOL', 'M', (), 0, 1))
    I.append(_item('prohibitMotionOnHomeSw', dr, 'BOOL', 'M', (), 0, 1))
    I.append(_item('limitSwMode', dr, 'BOOL', 'M', (LIMIT,), 0, 1))
    I.append(_item('prohibitMotionOnLimitSw', dr, 'BOOL', 'M', (LIMIT,), 0, 1))
    I.append(_item('goUntilTimeout', dr, 'U32', 'M', (), 0, MAX_2P31))
    I.append(_item('releaseSwTimeout', dr, 'U32', 'M', (), 0, MAX_2P31))
    I.append(_item('stepMode', dr, 'U8', 'M', (), 0, 7))
    I.append(_item('isCurrentMode', dr, 'BOOL', 'M', (POWERSTEP,), 0, 1))
    I.append(_item('slewRate', dr, 'U8', 'M', (POWERSTEP,), 0, 5))
    I.append(_item('slewRate', dr, 'U8', 'M', (L6470,), 0, 2))
    I.append(_item('electromagnetBrakeEnable', dr, 'BOOL', 'M', (BRAKE,), 0, 1))
    I.append(_item('brakeTransitionDuration', dr, 'U16', 'M', (BRAKE,), 0, 65535))
    sp = 'speedProfile'
    I.append(_item('acc', sp, 'F32', 'M', (), 0, CFG_MAX_ACC))
    I.append(_item('dec', sp, 'F32', 'M', (), 0, CFG_MAX_DEC))
    I.append(_item('maxSpeed', sp, 'F32', 'M', (), 0, CFG_MAX_SPEED))
    I.append(_item('fullStepSpeed', sp, 'F32', 'M', (), 0, CFG_MAX_FS_SPEED))
    I.append(_item('minSpeed', sp, 'F32', 'M', (), 0, CFG_MAX_MIN_SPEED))
    vo = 'voltageMode'
    for k in ('KVAL_HOLD', 'KVAL_RUN', 'KVAL_ACC', 'KVAL_DEC'):
        I.append(_item(k, vo, 'U8', 'M', (), 0, 255))
    I.append(_item('INT_SPEED', vo, 'U16', 'M', (), 0, 0x3FFF))
    for k in ('ST_SLP', 'FN_SLP_ACC', 'FN_SLP_DEC'):
        I.append(_item(k, vo, 'U8', 'M', (), 0, 255))
    I.append(_item('STALL_TH', vo, 'U8', 'M', (POWERSTEP,), 0, 31))
    I.append(_item('STALL_TH', vo, 'U8', 'M', (L6470,), 0, 127))
    I.append(_item('lowSpeedOptimizeEnable', vo, 'BOOL', 'M', (), 0, 1))
    I.append(_item('lowSpeedOptimize', vo, 'F32', 'M', (), 0, CFG_MAX_MIN_SPEED))
    cu = 'currentMode'
    for k in ('TVAL_HOLD', 'TVAL_RUN', 'TVAL_ACC', 'TVAL_DEC'):
        I.append(_item(k, cu, 'U8', 'M', (POWERSTEP,), 0, 64))
    I.append(_item('T_FAST', cu, 'U8', 'M', (POWERSTEP,), 0, 255))
    I.append(_item('TON_MIN', cu, 'U8', 'M', (POWERSTEP,), 0, 127))
    I.append(_item('TOFF_MIN', cu, 'U8', 'M', (POWERSTEP,), 0, 127))
    sv = 'servoMode'
    for k in ('kP', 'kI', 'kD'):
        I.append(_item(k, sv, 'F32', 'M', (), 0, FLT_MAX))
    return I


ITEMS = _build_items()


class Warnings:
    """ConfigWarnings: the first CONFIG_WARNING_MAX texts are kept, `total` counts all."""

    def __init__(self):
        self.entries = []
        self.total = 0

    def add(self, text):
        if self.total < CONFIG_WARNING_MAX:
            self.entries.append(text)
        self.total += 1

    def __len__(self):
        return self.total

    def reply_list(self):
        """printWarningList(): the kept texts, then "and N more" if there were more."""
        out = list(self.entries)
        if self.total > len(self.entries):
            out.append(f'and {self.total - len(self.entries)} more')
        return out


def _needs_ok(item, spec):
    n = item['needs']
    if POWERSTEP in n and spec['driver'] != 'POWERSTEP01':
        return False
    if L6470 in n and spec['driver'] == 'POWERSTEP01':
        return False
    if LIMIT in n and not spec['limit']:
        return False
    if BRAKE in n and not spec['brake']:
        return False
    return True


def items_of(product, section=None):
    """The items a board of `product` has (configItems.cpp used()), optionally of one section."""
    spec = PRODUCTS[product]
    return [it for it in ITEMS if _needs_ok(it, spec) and (section is None or it['section'] == section)]


def _read_value(it, v, warn, label):
    """readValue(): returns (store, value). store False: ignored (a warning was added)."""
    if it['type'] == 'BOOL' and isinstance(v, bool):
        return True, v
    if isinstance(v, bool) or not isinstance(v, (int, float)):
        warn.add(f'{label}: wrong type, ignored')
        return False, None
    try:
        d = float(v)
    except OverflowError:       # an integer too large for a double: ArduinoJson gives inf (guess)
        d = float('inf')
    if d != d or d in (float('inf'), float('-inf')) \
            or (it['type'] == 'BOOL' and d not in (0.0, 1.0)) \
            or (it['type'] not in ('BOOL', 'F32') and d != int(d)):
        warn.add(f'{label}: wrong type, ignored')
        return False, None
    if d < it['min'] or d > it['max']:
        d = it['min'] if d < it['min'] else it['max']
        warn.add(f'{label}: out of range, clamped')
    if it['type'] == 'BOOL':
        return True, d != 0
    if it['type'] == 'F32':
        return True, float(d)
    return True, int(d)


def read_section(cfg, product, section, value, warn):
    """configReadSection(): the items of one section into cfg (a dict of sections)."""
    spec = PRODUCTS[product]
    if value is None:
        return
    if section == 'currentMode' and spec['driver'] != 'POWERSTEP01':
        return                                    # configSectionUsed()
    if not isinstance(value, dict):
        warn.add(f'{section}: not an object, ignored')
        return
    dst = cfg[section]
    for it in items_of(product, section):
        key = it['key']
        if key not in value and key == 'goUntilTimeout':
            key = 'goUnitlTimeout'                # the misspelled key of older files
        if key not in value:
            continue
        v = value[key]
        name = it['key']
        if it['count'] == 1:
            ok, nv = _read_value(it, v, warn, f'{section}.{name}')
            if ok:
                dst[name] = nv
            continue
        if not isinstance(v, list):
            warn.add(f'{section}.{name}: wrong type, ignored')
            continue
        n = len(dst[name])                          # numMotors, or the fixed length
        for i, e in enumerate(v):
            if i >= n:
                break
            ok, nv = _read_value(it, e, warn, f'{section}.{name}[{i}]')
            if ok:
                dst[name][i] = nv


def normalize(cfg):
    """configNormalize(): a position list report replaces the reports of the single motors."""
    ar = cfg['alarmAndReport']
    if ar['reportPositionListInterval'] > 0:
        ar['reportPositionInterval'] = [0] * len(ar['reportPositionInterval'])


def read_sections(cfg, product, doc, warn=None):
    """The `{` command and the start-up load (v2.3.0): every section of `doc` into `cfg`,
    then configNormalize(). Returns the Warnings."""
    warn = warn if warn is not None else Warnings()
    for sec in SECTION_NAMES:
        if isinstance(doc, dict):
            read_section(cfg, product, sec, doc.get(sec), warn)
    normalize(cfg)
    return warn


def filename_allowed(raw):
    """configFilenameAllowed() on the bytes of the name (a C string: cut at the first NUL)."""
    path = bytes(raw).split(b'\0')[0]
    if len(path) < 2 or len(path) > 63 or path[0:1] != b'/':
        return False
    for c in path[1:]:
        if c < 0x20 or c in b'"\\/':
            return False
    low = path.lower()
    if low == b'/config.txt':
        return True
    dot = low.rfind(b'.')
    return path[1:2] != b'.' and dot >= 0 and low[dot:] == b'.json'


def f32(x):
    """The nearest 32-bit float: the firmware calculates with those."""
    return struct.unpack('<f', struct.pack('<f', x))[0]


class Registers:
    """Speed profile values in the registers of the driver and back: accCalc(), accParse(), … of
    Ponoor_PowerSTEP01LibrarySupport.cpp and Ponoor_L6470Support.cpp."""

    @staticmethod
    def code(key, v, l6470=False):
        v = f32(v)
        if key in ('acc', 'dec'):
            t = f32(v * f32(0.068719477))
            top = 4094 if key == 'acc' or l6470 else 4095
            return top if t >= top + 0.5 else max(1, int(f32(t + 0.5)) if t > 0 else 0)
        if key == 'maxSpeed':
            return min(max(math.ceil(f32(v * f32(0.065536))), 0 if l6470 else 1), 1023)
        if key == 'minSpeed':
            return min(int(f32(v * f32(4.194304))), 4095)
        return min(max(int(f32(f32(v * f32(0.065536)) - 0.5)), 0), 1023)            # fullStepSpeed

    @staticmethod
    def value(key, n):
        if key in ('acc', 'dec'):
            return f32(n * f32(14.551915))
        if key == 'minSpeed':
            return f32(n * f32(0.23841858))
        return f32((n + 0.5 if key == 'fullStepSpeed' else n) * f32(15.258789))


def default_config(product):
    """Default configuration: the template of configGenerator/, adjusted to what the board
    reports in `G` (correct spelling of goUntilTimeout, slewRate present, key set of the product)."""
    p = PRODUCTS[product]
    with open(os.path.join(TEMPLATE_DIR, p['template'])) as f:
        t = json.load(f)
    d = t['driverSettings']
    if 'goUnitlTimeout' in d:
        d['goUntilTimeout'] = d.pop('goUnitlTimeout')
    d.setdefault('slewRate', [p['slew_default']] * p['n'])
    if not p['limit']:
        for k in ('limitSwMode', 'prohibitMotionOnLimitSw'):
            d.pop(k, None)
        t['alarmAndReport'].pop('reportLimitSwStatus', None)
    if not p['current']:
        d.pop('isCurrentMode', None)
        t.pop('currentMode', None)
    if not p['brake']:
        d.pop('electromagnetBrakeEnable', None)
        d.pop('brakeTransitionDuration', None)
    # the defaults of the firmware itself (G of a real board with no configuration file, taken at
    # stage 2): they replace the template values where both have the key
    real = REAL_DIR / f'{product}_no_config_file_backup.json'
    if real.exists():
        g = json.loads(real.read_text())['G']
        for sec, vals in g.items():
            if sec in ('board', 'information') or sec not in t:
                continue
            for k, v in vals.items():
                if k in t[sec]:
                    t[sec][k] = v
    # bool-typed keys are sent as true / false
    for sec in t.values():
        if isinstance(sec, dict):
            for k, v in sec.items():
                if k in BOOL_KEYS and isinstance(v, list):
                    sec[k] = [bool(x) for x in v]
    return t


class Card:
    """The microSD card. state: 'fat32' | 'none' | 'exfat'. `generation` changes whenever the
    card is taken out or put in, so a board that started with another generation cannot use it
    (the firmware reads the card only at start-up)."""

    def __init__(self, state='fat32', files=None):
        self.state = state
        self.files = dict(files or {})     # '/name' or '/dir/name' -> bytes
        self.dirs = set()                  # '/dir'
        self.generation = 0
        self.full = False

    def remove(self):
        self.state = 'none'
        self.generation += 1

    def insert(self, state='fat32'):
        self.state = state
        self.generation += 1

    def _find(self, name):
        low = name.lower()
        for k in self.files:
            if k.lower() == low:
                return k
        return None

    def read(self, name):
        k = self._find(name)
        return self.files[k] if k is not None else None

    def write(self, name, data):
        k = self._find(name)
        if k is not None:
            del self.files[k]
        self.files[name] = data

    def delete(self, name):
        k = self._find(name)
        if k is not None:
            del self.files[k]

    def has_dir(self, d):
        return d == '' or d.lower() in {x.lower() for x in self.dirs}

    def root_files(self):
        return [k for k in self.files if k.count('/') == 1]


SLIP_END, SLIP_ESC, SLIP_ESC_END, SLIP_ESC_ESC = 0xC0, 0xDB, 0xDC, 0xDD
OTHER_COMMANDS = 'mcstp'      # diagnosisCommand(): menu, configurations, state, testMotion(), perfStats


def slip(data):
    return (bytes([SLIP_END]) + data.replace(b'\xdb', b'\xdb\xdd').replace(b'\xc0', b'\xdb\xdc')
            + bytes([SLIP_END]))


class FakeBoard:
    def __init__(self, product='STEP400', fw=FIRMWARE_DEFAULT, card=None, my_id=0, seed=1,
                 chunk='random', noise=False, emit_boot_lines=True, boot_time=0.8, **attrs):
        assert product in PRODUCTS
        self.product = product
        self.spec = PRODUCTS[product]
        self.n = self.spec['n']
        self.fw = tuple(fw)
        self.v23 = self.fw >= (2, 3, 0)  # False: the behaviour of firmware v2.2.0
        self.card = card if card is not None else Card('fat32')
        self.my_id = my_id
        self.rng = random.Random(seed)
        self.chunk = chunk              # 'random' | 'whole' | int (fixed piece size)
        self.noise = noise              # put a non-JSON line before every response
        self.emit_boot_lines = emit_boot_lines
        self.boot_time = boot_time
        # delays [s]: G / T / F responses; the save (diagnosis.cpp: about 0.1-0.7 s)
        self.delay_G = 0.02
        self.delay_T = 0.01
        self.delay_F = 0.005
        self.delay_save = 0.1
        # timeouts of the firmware loops [s]; tests may shorten them
        self.brace_timeout = 10.0       # receiveConfigJson()
        self.fname_idle_timeout = 2.0   # receiveFilename(): per character
        self.fname_total_timeout = 10.0
        self.reboot_min_wait = 0.05     # REBOOT_REPLY_MIN_WAIT_MS
        self.reboot_brake_wait = 0.0    # up to 1 s with brakes
        # live state for `T`
        self.link_status = 1            # 0 unknown, 1 ON, 2 OFF
        self.reset_cause = 1            # ResetCause enum of resetCause.h: 1 power on, 5 software
        self.reset_cause_raw = 1        # PM->RCAUSE: bit 0 POR, bit 6 SYST
        self.motors = [self._motor() for _ in range(self.n)]
        self.boot_count = 0
        self.up = True
        self.io = None
        self.rx = bytearray()
        self._rx_evt = None
        self._task = None
        self.history = []               # (command, detail) of what the board did
        self.commands = []              # one-letter commands in the order they were run
        self.silent = False             # answers nothing (its version cannot be read)
        self.board_patch = {}           # changes to `board` in G and T; None removes the key
        # OSC over USB serial (v2.4.0)
        self.frames = []                # (loop time, address, args) of every frame
        self.link_timeout = 1.0         # SERIAL_LINK_TIMEOUT_MS
        self.link_stops = []            # (loop time, [motor IDs], why) of the stops by a lost link
        self.stop_time = None           # s from /softStop to standing; None: by the speed profile
        self.brake_state = [-1] * self.n    # /getBrakeStatus: -1 not enabled, 0 engaged, 2 released, ...
        self.motor_power = True         # False: the driver stays HiZ, so /activate 1 cannot release the brake
        self.takes_drive_mode = True    # False: the driver does not take /setCurrentMode or /setVoltageMode
        self._brake_due = {}            # motor index -> loop time at which the brake is released
        self.report_errors = True
        self.send_reports = False                # True: what the board sends by itself, as the settings say (/busy, /position, …)
        self._reported, self._report_due, self._out_lock = {}, {}, asyncio.Lock()
        self.osc_serial = 1             # the value of board.oscSerial
        self.held = False               # the loop stands still (SD card, G): no time-out is judged
        self._serial_motors = set()     # motors started by a frame
        self._last_frame = None         # loop time; None: no session
        self._link_task = None
        for k, v in attrs.items():     # delay_G, delay_T, delay_F, delay_save, reboot_brake_wait, ...
            if not hasattr(self, k):
                raise TypeError(f'unknown FakeBoard attribute {k}')
            setattr(self, k, v)
        self._boot()

    # ---------------------------------------------------------------- helpers
    def _motor(self):
        m = dict(position=0, speed=0.0, busy=False, HiZ=True, dir=False, motorStatus=0,
                 homeSwState=False, uvlo=False, thermalStatus=0, homingStatus=0,
                 isServoMode=False, ocd=False, stall=False,   # ocd / stall: sent by v2.3.0 only
                 pos=0.0, vel=0.0, goal=None, off=False)      # the motion: see _step()
        if self.spec['limit']:
            m['limitSwState'] = False
        return m

    def log(self, *a):
        self.history.append(a)

    # ---------------------------------------------------------------- start-up
    def _boot(self):
        """setup(): loadConfig() (loadConfig.cpp), then the running network values."""
        self.boot_count += 1
        card = self.card
        self.sd_initialized = card.state == 'fat32'          # sd.begin(); exFAT counts as no card
        self.boot_card_generation = card.generation
        self.config_file_open = False
        self.config_file_parse = False
        self.config_filename = '/config.txt'                 # globals.cpp
        doc = None
        if self.sd_initialized:
            data = card.read('/config.txt')                  # priority 1
            if data is not None:
                self.config_file_open = True
                try:
                    doc = json.loads(data.decode('utf-8'))
                    self.config_file_parse = True
                    self.config_filename = '/config.txt'
                except ValueError:
                    doc = None
            if not self.config_file_parse:                   # priority 2: findFirstValidJson()
                d2, name = self._first_valid_json()
                if d2 is not None:
                    doc = d2
                    self.config_file_open = self.config_file_parse = True
                    self.config_filename = name
                else:
                    doc = None
        self.cfg = default_config(self.product)
        info = (doc or {}).get('information', {}) if isinstance(doc, dict) else {}
        if not isinstance(info, dict):     # information["configName"] | "Default"
            info = {}
        self.config_name = info.get('configName', 'Default') if isinstance(info.get('configName', 'Default'), str) else 'Default'
        self.loaded_config_version = [-1, 0]
        if self.config_file_open:
            v = info.get('configVersion') if isinstance(info, dict) else None
            self.loaded_config_version = [(v[i] if isinstance(v, list) and len(v) > i and isinstance(v[i], int) else 0) for i in range(2)]
        t = info.get('targetProduct', '---') if isinstance(info, dict) else '---'
        self.config_target_product = t if isinstance(t, str) else '---'
        self.boot_warnings = Warnings()
        if self.v23:
            # loadConfig(): the defaults, then every section through configReadSection()
            read_sections(self.cfg, self.product, doc, self.boot_warnings)
        elif isinstance(doc, dict):
            self._apply_sections(doc, boot=True)      # v2.2.0
        self.load_running()
        # running values: myIp / outPort / mac are the config values plus the board ID
        net = self.cfg['network']
        ip = list(net['myIp'])
        if net['isMyIpAddId'] and ip[3] + self.my_id <= 254:     # idOffset.cpp addIdToIpLastByte()
            ip[3] += self.my_id
        self.running_my_ip = ip
        self.running_out_port = net['outPort']
        if net['isOutPortAddId'] and net['outPort'] + self.my_id <= 0xFFFF:
            self.running_out_port = net['outPort'] + self.my_id
        self.rx.clear()
        self._boot_lines_pending = self.emit_boot_lines

    def load_running(self):
        """loadConfig(): the board runs with the values of cfg. For a test that has changed `cfg`."""
        self.store = {}                                      # what has no place in cfg (MARK, …): (reply, motor) -> values
        self.running = {sec: copy.deepcopy(self.cfg[sec])
                        for sec in ('driverSettings', 'speedProfile', 'voltageMode', 'currentMode') if sec in self.cfg}

    def _first_valid_json(self):
        """loadConfig.cpp findFirstValidJson(): the alphabetically first *.json in the root
        folder (strcasecmp), skipping names that start with '.'. If that one is not valid
        (not JSON, or no information.configVersion) there is no fallback to the next one."""
        best = None
        for k in self.card.root_files():
            base = k[1:]
            if base.startswith('.'):
                continue
            if not base.lower().endswith('.json'):
                continue
            if best is None or k.lower() < best.lower():
                best = k
        if best is None:
            return None, None
        try:
            d = json.loads(self.card.files[best].decode('utf-8'))
        except ValueError:
            return None, None
        if not isinstance(d, dict) or not isinstance(d.get('information'), dict) \
                or d['information'].get('configVersion') is None:
            return None, None
        return d, best

    # ---------------------------------------------------------------- config model
    def _compatible(self, cur, new):
        # ArduinoJson `value | default`: the default is used when the value is not of the type
        if isinstance(cur, bool):
            return isinstance(new, bool)
        if isinstance(cur, (int, float)):
            return isinstance(new, (int, float)) and not isinstance(new, bool)
        return False

    def _apply_sections(self, doc, boot=False):
        """Firmware v2.2.0 only. The `x[i] | current` pattern of loadConfig() /
        receiveConfigJson(): an element that is missing or has the wrong type keeps its current
        value. (v2.3.0: read_sections().)"""
        for sec, cur_sec in self.cfg.items():
            new_sec = doc.get(sec)
            if not isinstance(new_sec, dict):
                continue
            for k, cur in cur_sec.items():
                # loadConfig.cpp reads the legacy spelling goUnitlTimeout when goUntilTimeout is
                # missing; receiveConfigJson() reads goUntilTimeout only.
                legacy = boot and k == 'goUntilTimeout' and k not in new_sec and 'goUnitlTimeout' in new_sec
                if k not in new_sec and not legacy:
                    continue
                new = new_sec['goUnitlTimeout'] if legacy else new_sec[k]
                if isinstance(cur, list):
                    if not isinstance(new, list):
                        continue
                    for i in range(len(cur)):
                        if i < len(new) and self._compatible(cur[i], new[i]):
                            cur[i] = new[i]
                else:
                    if self._compatible(cur, new):
                        cur_sec[k] = new
        if not boot:
            # receiveConfigJson(): a position list interval turns the per-motor reports off
            ar = self.cfg['alarmAndReport']
            if ar['reportPositionListInterval'] > 0:
                ar['reportPositionInterval'] = [0] * self.n

    def _section(self, name, keys, cfg=None):
        src = (self.cfg if cfg is None else cfg)[name]
        return {k: src[k] for k in keys if k in src}

    def config_sections(self, cfg=None, name=None):
        """serializeConfigSectionsTo(): all sections except `board`, in the firmware's order.
        `{` passes the settings it is about to save (v2.3.0); the default is the saved cfg."""
        c = self.cfg if cfg is None else cfg
        name = self.config_name if name is None else name
        if self.v23 and not self.config_file_parse:
            # No configuration read at start: the version and product of this firmware
            ver, target = list(APPLICABLE_CONFIG_VERSION), self.product
        else:
            ver, target = list(self.loaded_config_version), self.config_target_product
        out = {
            'information': {'configName': name, 'configVersion': ver, 'targetProduct': target},
            'network': self._section('network', NETWORK_KEYS, c),
            'alarmAndReport': self._section('alarmAndReport', ALARM_KEYS, c),
            'driverSettings': self._section('driverSettings', DRIVER_KEYS, c),
            'speedProfile': self._section('speedProfile', SPEED_KEYS, c),
            'voltageMode': self._section('voltageMode', VOLTAGE_KEYS, c),
        }
        if 'currentMode' in c:
            out['currentMode'] = self._section('currentMode', CURRENT_KEYS, c)
        out['servoMode'] = self._section('servoMode', SERVO_KEYS, c)
        return copy.deepcopy(out)

    @property
    def osc_entry(self):
        return self.fw >= (2, 4, 0)

    def _board_json(self, board):
        if self.osc_entry:
            board['oscSerial'] = self.osc_serial
        for k, v in self.board_patch.items():
            if v is None:
                board.pop(k, None)
            else:
                board[k] = v
        return board

    # ---------------------------------------------------------------- responses
    def config_json(self):
        """printConfigAsJson(). v2.3.0: the saved settings (cfg), not the running values."""
        board = {'product': self.product, 'numMotors': self.n,
                 'firmwareVersion': list(self.fw), 'configFilename': self.config_filename}
        d = {'board': self._board_json(board)}
        d.update(self.config_sections())
        return json.dumps(d, separators=(',', ':'))

    def status_json(self):
        """printStatusAsJson(). `ocd` and `stall`: the flags of the last status read of the driver
        (v2.3.0); a fixed false in v2.2.0."""
        board = {'product': self.product, 'mcu': 'SAMD21', 'resetCause': self.reset_cause,
                 'resetCauseRaw': self.reset_cause_raw, 'firmwareVersion': list(self.fw),
                 'myIp': list(self.running_my_ip), 'myId': self.my_id,
                 'linkStatus': self.link_status, 'destMac': [255] * 6, 'arpPending': False,
                 'sdInitialized': self.sd_initialized, 'configLoaded': self.config_file_parse,
                 'configFilename': self.config_filename}
        motors = []
        for m in self.motors:
            o = {'position': m['position'], 'speed': m['speed'], 'busy': m['busy'],
                 'HiZ': m['HiZ'], 'dir': m['dir'], 'motorStatus': m['motorStatus'],
                 'homeSwState': m['homeSwState'], 'uvlo': m['uvlo'],
                 'thermalStatus': m['thermalStatus'],
                 'ocd': bool(m.get('ocd', False)) if self.v23 else False,
                 'stall': bool(m.get('stall', False)) if self.v23 else False}
            if self.spec['limit']:
                o['limitSwState'] = m.get('limitSwState', False)
            o['homingStatus'] = m['homingStatus']
            o['isServoMode'] = m['isServoMode']
            motors.append(o)
        return json.dumps({'board': self._board_json(board), 'motors': motors}, separators=(',', ':'))

    def write_fixtures(self, directory, prefix=None):
        """Write the `G` and `T` responses to files (to compare with the real board's)."""
        os.makedirs(directory, exist_ok=True)
        prefix = prefix or self.product
        for cmd, text in (('G', self.config_json()), ('T', self.status_json())):
            with open(os.path.join(directory, f'{prefix}_{cmd}.json'), 'w') as f:
                f.write(text + '\n')

    # ---------------------------------------------------------------- serial I/O
    def attach(self, io):
        self.io = io
        self._last_io = io
        self.rx.clear()
        if self._boot_lines_pending:
            self._boot_lines_pending = False
            asyncio.ensure_future(self._emit_boot_lines())

    async def _emit_boot_lines(self):
        # main.cpp setup(): dbgPrint("myId:%ld\n"), dbgPrint("eth ok\n")
        for line in (f'myId:{self.my_id}', 'eth ok'):
            await self._out(line)

    def detach(self):
        self.io = None
        self._link_lost('disconnected')          # DTR low

    def feed(self, data: bytes):
        self.rx.extend(data)
        if self._rx_evt is not None:
            self._rx_evt.set()

    async def _out(self, text):
        """println(): the line ends with CR LF, delivered in pieces."""
        if self.io is None:
            return
        data = (text + '\r\n').encode('utf-8')
        if self.noise and text.startswith('{'):
            data = b'Ethernet link up\r\n' + data
        if self.chunk == 'whole':
            pieces = [data]
        else:
            pieces, i = [], 0
            while i < len(data):
                size = self.chunk if isinstance(self.chunk, int) else self.rng.randint(1, 96)
                pieces.append(data[i:i + size])
                i += size
        for p in pieces:
            if self.io is None:
                return
            await self.io.write(p)
            if len(pieces) > 1:
                await asyncio.sleep(0.001)

    async def _byte(self, timeout):
        """SerialUSB.read() with a wait: None on timeout."""
        loop = asyncio.get_running_loop()
        end = None if timeout is None else loop.time() + timeout
        while not self.rx:
            self._rx_evt.clear()
            left = None if end is None else end - loop.time()
            if left is not None and left <= 0:
                return None
            try:
                await asyncio.wait_for(self._rx_evt.wait(), left)
            except asyncio.TimeoutError:
                return None
        return self.rx.pop(0)

    # ---------------------------------------------------------------- main loop
    def start(self):
        """Start the main loop on the running event loop."""
        self._rx_evt = asyncio.Event()
        self._task = asyncio.ensure_future(self._main())
        self._link_task = asyncio.ensure_future(self._watch_link())

    async def stop(self):
        if self._link_task:
            self._link_task.cancel()
            self._link_task = None
        if self._task:
            self._task.cancel()
            try:
                await self._task
            except (asyncio.CancelledError, Exception):
                pass
            self._task = None

    async def _main(self):
        """loop(): diagnosisCommand(SerialUSB.read()) for every byte (main.cpp, diagnosis.cpp).
        Unknown bytes (and the CR / LF after a command) are ignored."""
        while True:
            b = await self._byte(None)
            if b is None:
                continue
            if self.osc_entry and b == SLIP_END:
                await self._frame()
                continue
            c = chr(b)
            if c in 'GT{FR' or c in OTHER_COMMANDS:
                self.commands.append(c)
            if self.silent:
                continue
            if c == 'G':
                await self._cmd_G()
            elif c == 'T':
                await self._cmd_T()
            elif c == '{':
                await self._cmd_brace()
            elif c == 'F':
                await self._cmd_F()
            elif c == 'R':
                await self._cmd_R()
            # 'm' 'c' 's' 't' 'p' ...: only noted in `commands`
            if c in 'GF{' and self._last_frame is not None:
                self._last_frame = asyncio.get_running_loop().time()     # the board was busy: count again

    # ---------------------------------------------------------------- OSC over USB serial (v2.4.0)
    async def _frame(self):
        """The rest of a SLIP frame after its END. Only END + '/' starts one."""
        while not self.rx:
            if self.io is None:
                return
            await asyncio.sleep(0.001)
        if self.rx[0] != 0x2F:
            return                               # a stray END: the next byte is read as usual
        buf, esc = bytearray(), False
        while True:
            b = await self._byte(1.0)
            if b is None:
                return
            if b == SLIP_END:
                break
            if esc:
                buf.append({SLIP_ESC_END: SLIP_END, SLIP_ESC_ESC: SLIP_ESC}.get(b, b))
                esc = False
            elif b == SLIP_ESC:
                esc = True
            else:
                buf.append(b)
        now = asyncio.get_running_loop().time()
        if len(buf) > 512:
            return await self.send_osc('/error/osc', 's', 'OscSyntaxError')
        try:
            m = OscMessage(bytes(buf))
        except ParseError:
            return await self.send_osc('/error/osc', 's', 'OscSyntaxError')
        self._last_frame = now                   # only a valid message keeps the link
        self.frames.append((now, m.address, m.params))
        await self._dispatch(m.address, m.params)

    MOTION = ('/run', '/move', '/goTo', '/goToDir')
    STOPS = ('/softStop', '/hardStop', '/softHiZ', '/hardHiZ')

    async def _dispatch(self, address, args):
        if address == '/getVersion':
            await self.send_osc('/version', 's', f"{self.product}_{'.'.join(map(str, self.fw))}")
        elif address == '/getStatusList':
            await self.send_osc('/statusList', 'i' * self.n, *[self.status_register(i + 1) for i in range(self.n)])
        elif address == '/getPositionList':
            await self.send_osc('/positionList', 'i' * self.n, *[m['position'] for m in self.motors])
        elif address in ('/getStatus', '/getSpeed', '/getSpeedProfile', '/getMicrostepMode', '/getBrakeStatus', '/activate',
                         '/getMinSpeed', '/getFullstepSpeed', '/getKval', '/getLowSpeedOptimizeThreshold', '/setSpeedProfile',
                         '/setKval', *self.SET_ONE, '/setMicrostepMode', *self.MOTION, *self.STOPS) or (
                address == '/getLimitSw' and self.spec['limit']) or (
                address in ('/getTval', '/getTval_mA', '/setTval', '/setVoltageMode', '/setCurrentMode', *self.SET_TVAL)
                and self.spec['current']):
            for i in range(1, self.n + 1) if args[0] == 255 else [args[0]]:
                if not 1 <= i <= self.n:
                    await self.command_error('MotorIdNotMatch', i)
                else:
                    await self._motor_command(address, i, args[1:])
        else:
            await self._other_command(address, args)

    # ---- the commands without a handler of their own: from the specification (src/commands.json)
    async def _other_command(self, address, args):
        cmd = SPEC.get(address)
        if cmd is None or self.product not in cmd.get('boards', [self.product]):
            return await self.send_osc('/error/osc', 's', 'MessageNotMatch')
        want = [a['type'] for a in cmd['args'] for _ in range(self.n if a.get('repeat') else 1)]
        if len(args) < len(want):
            return await self.send_osc('/error/osc', 's', 'MissingArgument')
        if any(isinstance(v, str) != (t == 'string') for v, t in zip(args, want)):
            return await self.send_osc('/error/osc', 's', 'WrongDataType')
        name = address.replace('/combine', '')
        if address.startswith('/combine/'):                              # the command for the one, then for the other
            for i in args[:2]:
                await self._dispatch(name, [i, *args[2:]])
        elif address == '/setDestIp':
            await self.command_error('CommandIgnored', 255)               # not over the serial port
        elif address == '/saveConfig':
            self.held = True
            try:
                await asyncio.sleep(self.delay_save)
            finally:
                self._release()
            err = self._sd_save()
            self.log('save', err or 'ok', self.config_filename)
            await self.send_osc('/error/saveConfig' if err else '/saveConfig', 's', err or 'Saved to SD. Reboot to apply.')
        elif address == '/resetDevice':
            await asyncio.sleep(self.reboot_min_wait + self.reboot_brake_wait)
            await self.reboot()
        elif address == '/getConfigName':
            await self.send_osc('/configName', 'siiis', self.config_name, int(self.sd_initialized), int(self.config_file_open),
                                int(self.config_file_parse), self.config_filename)
        elif address == '/setConfigName':
            self.config_name = args[0]
        elif address == '/reportError':
            self.report_errors = bool(args[0])
        elif address == '/setPositionListReportInterval':
            self.cfg['alarmAndReport']['reportPositionListInterval'] = args[0]
        elif address == '/setTargetPositionList':
            for i, v in enumerate(args, 1):
                self._target(i, v)
        else:
            for i in range(1, self.n + 1) if args[0] == 255 else [args[0]]:
                if not 1 <= i <= self.n:
                    await self.command_error('MotorIdNotMatch', i)
                elif address.startswith('/get'):
                    await self._query(cmd, i)
                else:
                    await self._simple_command(cmd, i, args[1:])

    def _target(self, i, position):
        if self.motors[i - 1]['isServoMode']:
            self.motors[i - 1].update(goal=('position', float(position)), HiZ=False)

    async def _simple_command(self, cmd, i, args):
        address, m = cmd['address'], self.motors[i - 1]
        raw = 2 ** -28 / 250e-9
        run = {'/runRaw': lambda: args[0] * raw, '/goUntil': lambda: args[1], '/goUntilRaw': lambda: args[1] * raw,
               '/releaseSw': lambda: 5.0 if args[1] else -5.0, '/homing': lambda: -self.setting('driverSettings.homingSpeed', i, 50.0)}
        if address in run:
            await self._motion_command('/run', i, [run[address]()])
            if address == '/homing' and m['goal']:
                await self.send_osc('/homingStatus', 'ii', i, 1)
        elif address in ('/goHome', '/goMark'):
            await self._motion_command('/goTo', i, [0 if address == '/goHome' else self.store.get(('/mark', i), [0])[0]])
        elif address == '/enableServoMode':
            if args[0]:
                self._serial_motors.add(i)
                m.update(isServoMode=True, HiZ=False, goal=None, vel=0.0)
            elif m['isServoMode']:
                self._stop_command('/softStop', i)
        elif address == '/setTargetPosition':
            self._target(i, args[0])
        elif address == '/free':
            if self.brake_state[i - 1] == -1:
                return await self.command_error('CommandIgnored', i)
            self._brake_due.pop(i, None)
            self._stop_command('/hardHiZ', i)
            self.brake_state[i - 1] = 5
        elif address in ('/setPosition', '/resetPos'):
            m['position'] = int(args[0]) if args else 0
            m['pos'] = float(m['position'])
        elif address == '/resetMotorDriver':
            self._stop_command('/hardHiZ', i)
        else:
            settings = [(a.get('setting'), v) for a, v in zip(cmd['args'][1:], args)]
            for setting, v in settings:
                if setting:
                    section, name = setting.split('.')
                    for values in (self.cfg, self.running):
                        old = values.get(section, {}).get(name)
                        if old is not None:
                            old[i - 1] = bool(v) if isinstance(old[i - 1], bool) else v
            if not all(s for s, _ in settings):
                self.store['/' + address[4].lower() + address[5:], i] = args
            for r in cmd['response']:
                await self.send_osc(r['message'], 'if', i, 1000.0)

    def setting(self, name, i, default=0):
        section, key = name.split('.')
        values = self.cfg.get(section, {}).get(key)
        return default if values is None else values[i - 1]

    async def _query(self, cmd, i):
        m, reply = self.motors[i - 1], cmd['response'][0]['message']
        out = MESSAGES[reply]['args'][1:]
        now = {'/position': ['position'], '/busy': ['busy'], '/HiZ': ['HiZ'], '/dir': ['dir'], '/motorStatus': ['motorStatus'],
               '/homeSw': ['homeSwState', 'dir'], '/thermalStatus': ['thermalStatus'], '/uvlo': ['uvlo']}.get(reply)
        setter = SPEC.get(cmd['address'].replace('/get', '/set'), {'args': []})['args'][1:]
        if now:
            values = [m[k] for k in now]
        elif (reply, i) in self.store:
            values = self.store[reply, i]
        elif len(setter) == len(out) and all('setting' in a for a in setter):
            values = [self.setting(a['setting'], i) for a in setter]
        else:
            values = [0] * len(out)
        types = ''.join('f' if a['type'] == 'float' else 'i' for a in out)
        await self.send_osc(reply, 'i' + types, i, *[float(v) if t == 'f' else int(v) for t, v in zip(types, values)])

    PARTS = ('Hold', 'Run', 'Acc', 'Dec')
    SET_ONE = {'/setAcc': ('speedProfile', 'acc'), '/setDec': ('speedProfile', 'dec'), '/setMaxSpeed': ('speedProfile', 'maxSpeed'),
               '/setMinSpeed': ('speedProfile', 'minSpeed'), '/setFullstepSpeed': ('speedProfile', 'fullStepSpeed'),
               **{f'/set{p}Kval': ('voltageMode', 'KVAL_' + p.upper()) for p in PARTS}}
    SET_TVAL = {f'/set{p}Tval': ('currentMode', 'TVAL_' + p.upper()) for p in PARTS}
    TOP = {'acc': CFG_MAX_ACC, 'dec': CFG_MAX_DEC, 'maxSpeed': CFG_MAX_SPEED, 'minSpeed': CFG_MAX_MIN_SPEED, 'fullStepSpeed': CFG_MAX_FS_SPEED}

    def _set(self, sec, key, i, v):
        """The running value and cfg (`x[i] = cfg.x[i] = v` in oscListeners.cpp), limited to the range of the item."""
        v = max(0, min(v, self.TOP.get(key, 255 if sec == 'voltageMode' else 64)))
        self.running[sec][key][i - 1] = v
        self.cfg[sec][key][i - 1] = v

    def register(self, key, i):
        """What the driver holds of a value of the speed profile."""
        if key == 'minSpeed' and self.running['voltageMode']['lowSpeedOptimizeEnable'][i - 1]:
            return 0.0
        return Registers.value(key, Registers.code(key, self.running['speedProfile'][key][i - 1], self.spec['driver'] == 'L6470'))

    async def _setting_command(self, address, i, args):
        m, run = self.motors[i - 1], self.running
        four = lambda sec, name: [run[sec][f'{name}_{p.upper()}'][i - 1] for p in self.PARTS]
        if address == '/getMinSpeed':
            return await self.send_osc('/minSpeed', 'if', i, self.register('minSpeed', i))
        if address == '/getFullstepSpeed':
            return await self.send_osc('/fullstepSpeed', 'if', i, self.register('fullStepSpeed', i))
        if address == '/getLowSpeedOptimizeThreshold':
            return await self.send_osc('/lowSpeedOptimizeThreshold', 'ifi', i, float(run['voltageMode']['lowSpeedOptimize'][i - 1]),
                                       int(run['voltageMode']['lowSpeedOptimizeEnable'][i - 1]))
        if address == '/getKval':
            return await self.send_osc('/kval', 'iiiii', i, *four('voltageMode', 'KVAL'))
        if address == '/getTval':
            return await self.send_osc('/tval', 'iiiii', i, *four('currentMode', 'TVAL'))
        if address == '/getTval_mA':
            return await self.send_osc('/tval_mA', 'iffff', i, *[(v + 1) * 78.125 for v in four('currentMode', 'TVAL')])
        if address in ('/setKval', '/setTval'):
            sec, name = ('voltageMode', 'KVAL') if address == '/setKval' else ('currentMode', 'TVAL')
            for p, v in zip(self.PARTS, args):
                self._set(sec, f'{name}_{p.upper()}', i, v)
            return
        if address in ('/setVoltageMode', '/setCurrentMode'):
            if not m['HiZ']:
                return await self.command_error('MotorNotHiZ', i)
            if not self.takes_drive_mode:
                return await self.command_error('CommandIgnored', i)
            now = address == '/setCurrentMode'
            run['driverSettings']['isCurrentMode'][i - 1] = self.cfg['driverSettings']['isCurrentMode'][i - 1] = now
            if now:                                                       # the finest of the current mode is 1/16; not saved
                run['driverSettings']['stepMode'][i - 1] = min(run['driverSettings']['stepMode'][i - 1], 4)
            return
        values = dict(zip(('acc', 'dec', 'maxSpeed'), args)) if address == '/setSpeedProfile' else None
        sec, key = ('speedProfile', None) if values else {**self.SET_ONE, **self.SET_TVAL}[address]
        values = values or {key: args[0]}
        if min(values.get('maxSpeed', 0), values.get('minSpeed', 0), values.get('fullStepSpeed', 0)) < 0:
            return await self.command_error('ArgumentOutOfRange', i)
        needs_stop = 'acc' in values or 'dec' in values or (
            'minSpeed' in values and not run['voltageMode']['lowSpeedOptimizeEnable'][i - 1])
        if needs_stop and m['motorStatus']:
            return await self.command_error('MotorNotStopped', i)
        for k, v in values.items():
            self._set(sec, k, i, v)

    async def _activate(self, i, state):
        """brakeControl.cpp: energize, wait brakeTransitionDuration, release."""
        now, b = asyncio.get_running_loop().time(), self.brake_state[i - 1]
        if b == -1:
            return await self.command_error('CommandIgnored', i)
        if not state:
            self._brake_due.pop(i, None)
            self.brake_state[i - 1] = 0
            return self.motors[i - 1].update(goal=None, vel=0.0, HiZ=True, motorStatus=0, busy=False)
        if b in (1, 2):
            return
        if not self.motor_power:
            return await self.command_error('BrakeReleaseFailed', i)
        self.motors[i - 1]['HiZ'] = False
        sec, name = ('currentMode', 'TVAL') if self.running['driverSettings'].get('isCurrentMode', [False] * self.n)[i - 1] else ('voltageMode', 'KVAL')
        hold = self.running[sec][name + '_HOLD']                             # raised in the running board only
        hold[i - 1] = max(hold[i - 1], self.running[sec][name + '_RUN'][i - 1] // 2)
        if b == 5:
            self.brake_state[i - 1] = 2
        else:
            self.brake_state[i - 1] = 1
            self._brake_due[i] = now + self.running['driverSettings']['brakeTransitionDuration'][i - 1] / 1000

    async def command_error(self, text, i):
        if self.report_errors:
            await self.send_osc('/error/command', 'si', text, i)

    async def _motor_command(self, address, i, args):
        m = self.motors[i - 1]
        if address == '/getStatus':
            await self.send_osc('/status', 'ii', i, self.status_register(i))
        elif address == '/getSpeed':
            await self.send_osc('/speed', 'if', i, float(m['vel']))
        elif address == '/getSpeedProfile':
            await self.send_osc('/speedProfile', 'ifff', i, *[self.register(k, i) for k in ('acc', 'dec', 'maxSpeed')])
        elif address == '/getMicrostepMode':
            await self.send_osc('/microstepMode', 'ii', i, self.running['driverSettings']['stepMode'][i - 1])
        elif address == '/getLimitSw':
            await self.send_osc('/limitSw', 'iii', i, int(m['limitSwState']), int(m['dir']))
        elif address == '/getBrakeStatus':
            await self.send_osc('/brakeStatus', 'ii', i, self.brake_state[i - 1])
        elif address == '/setMicrostepMode':
            if m['HiZ']:
                self.running['driverSettings']['stepMode'][i - 1] = self.cfg['driverSettings']['stepMode'][i - 1] = args[0]
            else:
                await self.command_error('MotorNotHiZ', i)
        elif address == '/activate':
            await self._activate(i, args[0])
        elif address not in self.MOTION and address not in self.STOPS:
            await self._setting_command(address, i, args)
        elif address in self.STOPS:
            self._stop_command(address, i)
        else:
            await self._motion_command(address, i, args)

    async def _motion_command(self, address, i, args):
        """brakeAllowsMotion() / checkMotionStartConditions(), commitMotionStart(), then the driver."""
        m = self.motors[i - 1]
        if self.brake_state[i - 1] in (0, 1, 4):
            return await self.command_error('BrakeEngaged', i)
        if m['isServoMode']:
            return await self.command_error('InServoMode', i)
        self._serial_motors.add(i)
        if address == '/move' and m['motorStatus']:
            return await self.command_error('CommandIgnored', i)          # the driver ignores it (CMD_ERROR)
        m.update(HiZ=False, off=False, busy=True)
        if address == '/run':
            m['goal'] = ('speed', args[0])
        elif address == '/move':
            m['goal'] = ('position', m['pos'] + args[0])
        else:
            ring = 1 << 22
            up = (args[-1] - m['position']) % ring
            forward = args[0] if address == '/goToDir' else up <= ring - up
            m['goal'] = ('position', m['pos'] + (up if forward else up - ring if up else 0))
        self._step(i, 0.001)

    def _stop_command(self, address, i):
        m = self.motors[i - 1]
        self._serial_motors.discard(i)                                    # cancelPendingMotion()
        m['isServoMode'] = False
        if address.endswith('Stop') and self.brake_state[i - 1] in (0, 5):
            return                                                        # brakeAllowsStop()
        if address == '/softStop':
            self._soft_stop(i)
        elif address == '/softHiZ':
            m.update(goal=('speed', 0.0), off=True)
        else:
            m.update(goal=None, vel=0.0, HiZ=address == '/hardHiZ', off=False)
        self._step(i, 0)

    def _soft_stop(self, i):
        m = self.motors[i - 1]
        self._serial_motors.discard(i)
        m.update(HiZ=False, off=False, goal=('speed', 0.0) if m['vel'] or m['goal'] else None)
        if self.stop_time is not None and m['vel']:
            m['goal'] = ('stop at', asyncio.get_running_loop().time() + self.stop_time)

    def _step(self, i, dt):
        """The motion of one motor over dt s. Position in steps of the step mode, speed in full steps."""
        m = self.motors[i - 1]
        acc, dec, top, low = (self.register(k, i) for k in ('acc', 'dec', 'maxSpeed', 'minSpeed'))
        low = min(low, top)
        micro = 1 << self.running['driverSettings']['stepMode'][i - 1]
        old = m['vel']
        kind, value = m['goal'] or ('speed', 0.0)
        if m['goal'] is None:
            want = 0.0
        elif kind == 'speed':
            want = math.copysign(max(low, min(abs(value), top)), value) if value else 0.0
        elif kind == 'stop at':
            want = old if asyncio.get_running_loop().time() < value else 0.0
        else:                                    # as fast as the way that is left allows
            left = (value - m['pos']) / micro
            want = math.copysign(min(top, math.sqrt(low * low + 2 * dec * abs(left))), left)
        slower = abs(want) < abs(old) or want * old < 0
        change = (dec if slower else acc) * dt
        if kind == 'stop at' and want == 0.0:
            new = 0.0
        else:
            if abs(old) < low and want:
                old = math.copysign(low, want)                            # a motion starts at the minimum speed
            new = old + max(-change, min(change, want - old))
            if not want and abs(new) <= low:
                new = 0.0                                                 # and ends there
        if kind == 'position':
            way = new * dt * micro
            left = value - m['pos']
            if abs(left) <= max(abs(way), 1.0) and way * left >= 0:
                m['pos'], new, m['goal'] = float(value), 0.0, None
            else:
                m['pos'] += way
        else:
            m['pos'] += new * dt * micro
            if new == 0.0 and want == 0.0:
                m['goal'] = None
                if m['off']:
                    m.update(HiZ=True, off=False)
        m['vel'] = new
        m['position'] = (round(m['pos']) + (1 << 21)) % (1 << 22) - (1 << 21)
        m['speed'] = abs(new)
        if new:
            m['dir'] = new > 0
        moving = m['goal'] is not None or new != 0.0
        m['motorStatus'] = 0 if not moving else 3 if new == want and new == old and new else 2 if slower and old else 1
        m['busy'] = moving and not (kind == 'speed' and m['motorStatus'] == 3)

    def status_register(self, i):
        """STATUS of the PowerSTEP01 (STEP400) or the L6470 (STEP800). UVLO, OCD, stall, and the thermal bits of the
        L6470 are active low."""
        m = self.motors[i - 1]
        s = (int(m['HiZ']) | int(not m['busy']) << 1 | int(m['homeSwState']) << 2 | int(m['dir']) << 4
             | m['motorStatus'] << 5 | int(not m['uvlo']) << 9)
        if self.spec['driver'] == 'POWERSTEP01':
            return s | 1 << 10 | m['thermalStatus'] << 11 | int(not m['ocd']) << 13 | (0 if m['stall'] else 3 << 14)
        return s | (~m['thermalStatus'] & 3) << 10 | int(not m['ocd']) << 12 | (0 if m['stall'] else 3 << 13)

    def _link_lost(self, why):
        if self._serial_motors:
            ids = sorted(self._serial_motors)
            self.link_stops.append((asyncio.get_running_loop().time(), ids, why))
            for i in ids:
                self._soft_stop(i)
        self._last_frame = None

    async def _watch_link(self):
        """The motion, and checkSerialLink(). It goes on while the main loop waits for the bytes of `{` or `F`
        (which calls checkSerialLink() too), but no time-out is judged while the loop is held."""
        loop = asyncio.get_running_loop()
        last = loop.time()
        while True:
            await asyncio.sleep(0.01)
            now = loop.time()
            for i in range(1, self.n + 1):
                if self.motors[i - 1]['goal'] is not None or self.motors[i - 1]['vel']:
                    self._step(i, now - last)
            last = now
            if self.send_reports and self.io is not None and not self.held:
                await self._send_reports(now)
            for i in [i for i, t in self._brake_due.items() if now >= t]:
                del self._brake_due[i]
                self.brake_state[i - 1] = 2
            if self._last_frame is not None and not self.held and now - self._last_frame > self.link_timeout:
                self._link_lost('timeout')

    async def send_osc(self, address, types='', *args):
        """A frame to the page, in two pieces cut at a random place."""
        b = OscMessageBuilder(address)
        for typ, a in zip(types, args):
            b.add_arg(a, typ)
        data = slip(b.build().dgram)
        k = self.rng.randint(1, len(data) - 1)
        async with self._out_lock:               # not into the middle of another frame
            for part in (data[:k], data[k:]):
                if self.io is None:
                    return
                await self.io.write(part)
                await asyncio.sleep(0.001)

    REPORTS = {'reportBUSY': ('/busy', 'busy'), 'reportHiZ': ('/HiZ', 'HiZ'), 'reportDir': ('/dir', 'dir'), 'reportMotorStatus': ('/motorStatus', 'motorStatus')}

    async def _send_reports(self, now):
        settings = self.cfg['alarmAndReport']
        for i, m in enumerate(self.motors, 1):
            for key, (address, name) in self.REPORTS.items():
                old, self._reported[address, i] = self._reported.get((address, i)), int(m[name])
                if settings[key][i - 1] and old not in (None, int(m[name])):
                    await self.send_osc(address, 'ii', i, int(m[name]))
        for i, ms in enumerate([*settings['reportPositionInterval'], settings['reportPositionListInterval']], 1):
            if ms > 0 and now >= self._report_due.get(i, 0):
                self._report_due[i] = now + ms / 1000
                if i > self.n:
                    await self.send_osc('/positionList', 'i' * self.n, *[m['position'] for m in self.motors])
                else:
                    await self.send_osc('/position', 'ii', i, self.motors[i - 1]['position'])

    def _release(self):
        """restartSerialLinkTimeout()"""
        self.held = False
        if self._last_frame is not None:
            self._last_frame = asyncio.get_running_loop().time()

    async def _cmd_G(self):          # printConfigAsJson()
        self.log('G')
        self.held = True
        try:
            await asyncio.sleep(self.delay_G)
            await self._out(self.config_json())
        finally:
            self._release()

    async def _cmd_T(self):          # printStatusAsJson()
        self.log('T')
        await asyncio.sleep(self.delay_T)
        await self._out(self.status_json())

    async def _cmd_F(self):          # receiveFilename()
        if self.v23:
            await self._cmd_F_v23()
        else:
            await self._cmd_F_v22()

    async def _read_filename_bytes(self, size):
        """The loop of receiveFilename(): up to `size` bytes, until CR / LF, 2 s without a
        character, or 10 s in all. Later bytes are read to the end of the line and dropped."""
        loop = asyncio.get_running_loop()
        buf = bytearray()
        t0 = loop.time()
        while (loop.time() - t0) < self.fname_total_timeout:
            b = await self._byte(self.fname_idle_timeout)
            if b is None:
                break
            if b in (10, 13):
                break
            if len(buf) < size:
                buf.append(b)
        return buf

    async def _cmd_F_v23(self):      # receiveFilename() + configFilenameAllowed() (v2.3.0)
        buf = await self._read_filename_bytes(MAX_CONFIG_FILENAME)    # 64 bytes: one more than allowed
        await asyncio.sleep(self.delay_F)
        name = bytes(buf).split(b'\0')[0].decode('utf-8', errors='replace')   # a C string
        self.log('F', name)
        if not filename_allowed(buf):
            await self._out('{"result":"error","message":"Filename must be /config.txt or /*.json '
                            '(not starting with \'.\'), at most 63 bytes"}')
            return
        self.config_filename = name
        await self._out(json.dumps({'result': 'ok', 'configFilename': name}, separators=(',', ':')))

    async def _cmd_F_v22(self):      # receiveFilename() of v2.2.0
        loop = asyncio.get_running_loop()
        buf = bytearray()
        t0 = loop.time()
        while (loop.time() - t0) < self.fname_total_timeout:
            b = await self._byte(self.fname_idle_timeout)
            if b is None:
                break
            if b in (10, 13):
                break
            if len(buf) < MAX_CONFIG_FILENAME - 1:
                buf.append(b)            # longer names are read to the end and cut at 63 bytes
        name = buf.decode('utf-8', errors='replace')
        await asyncio.sleep(self.delay_F)
        self.log('F', name)
        if len(buf) < 2 or buf[0] != ord('/'):
            await self._out('{"result":"error","message":"Filename must start with /"}')
            return
        dot = name.rfind('.')
        if dot < 0 or name[dot:].lower() not in ('.json', '.txt'):
            await self._out('{"result":"error","message":"Filename must end with .json or .txt"}')
            return
        self.config_filename = name
        await self._out(json.dumps({'result': 'ok', 'configFilename': name}, separators=(',', ':')))

    async def _cmd_brace(self):      # receiveConfigJson()
        loop = asyncio.get_running_loop()
        start = loop.time()
        buf = bytearray(b'{')
        depth = 1
        in_string = escaped = False      # v2.3.0: braces in a string do not count
        while depth > 0:
            left = self.brace_timeout - (loop.time() - start)
            b = await self._byte(max(left, 0)) if left > 0 else None
            if b is None:
                self.rx.clear()          # drain
                self.log('{', 'timeout')
                await self._out('{"result":"error","message":"Timeout"}')
                return
            if len(buf) >= BUF_SIZE - 1:
                self.rx.clear()
                self.log('{', 'overflow')
                await self._out('{"result":"error","message":"Buffer overflow"}')
                return
            buf.append(b)
            if self.v23:
                if escaped:
                    escaped = False
                elif in_string:
                    if b == ord('\\'):
                        escaped = True
                    elif b == ord('"'):
                        in_string = False
                elif b == ord('"'):
                    in_string = True
                elif b == ord('{'):
                    depth += 1
                elif b == ord('}'):
                    depth -= 1
            elif b == ord('{'):
                depth += 1
            elif b == ord('}'):
                depth -= 1
        self.log('{', bytes(buf))
        if self.v23:
            await self._brace_v23(buf)
            return
        try:
            doc = json.loads(buf.decode('utf-8'))
            if not isinstance(doc, dict):
                raise ValueError
        except ValueError:
            await self._out('{"result":"error","message":"JSON parse failed"}')
            return
        # information.configName is the only part of `information` that is applied
        name = doc.get('information', {}).get('configName') if isinstance(doc.get('information'), dict) else None
        if isinstance(name, str):
            self.config_name = name
        self._apply_sections(doc)
        await self._save()

    async def _brace_v23(self, buf):
        """receiveConfigJson() after the braces: the received values go into a copy of the saved
        settings; cfg takes them only when the save succeeded."""
        try:
            doc = json.loads(bytes(buf).decode('utf-8'))
            if not isinstance(doc, dict):
                raise ValueError
        except ValueError:
            await self._out('{"result":"error","message":"JSON parse failed"}')
            return
        nxt = copy.deepcopy(self.cfg)
        next_name = self.config_name
        warn = Warnings()
        info = doc.get('information')
        if isinstance(info, dict) and info.get('configName') is not None:
            if isinstance(info['configName'], str):
                next_name = info['configName']
            else:
                warn.add('information.configName: not a string, ignored')
        read_sections(nxt, self.product, doc, warn)
        self.held = True
        try:
            await asyncio.sleep(self.delay_save)
        finally:
            self._release()
        err = self._sd_save(nxt, next_name)
        self.log('save', err or 'ok', self.config_filename)
        if err is None:
            self.cfg, self.config_name = nxt, next_name
            reply = {'result': 'ok', 'message': "Saved to SD. Reboot (send 'R') to apply."}
            if warn.total > 0:
                reply['warnings'] = warn.reply_list()
            await self._out(json.dumps(reply, separators=(',', ':')))
        else:
            await self._out(json.dumps({'result': 'error', 'message': err}, separators=(',', ':')))

    def _sd_save(self, cfg=None, config_name=None):
        """sdSaveConfig(): temp file + rename in the folder of configFilename."""
        if not self.sd_initialized:
            return 'No SD card'
        c = self.card
        if c.state != 'fat32' or c.generation != self.boot_card_generation or c.full:
            return 'SD open failed'      # taken out after start-up, put back (not re-read), full
        name = self.config_filename
        d = name[:name.rfind('/')]
        if not c.has_dir(d):
            return 'SD open failed'      # the folder does not exist: O_CREAT does not make it
        body = '{' + ','.join(f'"{k}":{json.dumps(v, separators=(",", ":"))}'
                              for k, v in self.config_sections(cfg, config_name).items()) + '}\n'
        c.write(name, body.encode('utf-8'))
        return None

    async def _save(self):
        # the board does not read the serial port for the duration of the save
        await asyncio.sleep(self.delay_save)
        err = self._sd_save()
        self.log('save', err or 'ok', self.config_filename)
        if err is None:
            await self._out('{"result":"ok","message":"Saved to SD. Reboot (send \'R\') to apply."}')
        else:
            await self._out(json.dumps({'result': 'error', 'message': err}, separators=(',', ':')))

    async def _cmd_R(self):          # rebootBoard()
        self.log('R')
        await self._out('{"result":"ok","message":"Rebooting..."}')
        await asyncio.sleep(self.reboot_min_wait + self.reboot_brake_wait)
        await self.reboot()

    async def reboot(self):
        """The reset: USB disconnects, the board starts again (loadConfig() reads the card)."""
        io = getattr(self, '_last_io', None)
        self.up = False
        if io is not None:
            await io.set_plugged(False)
            if self.io is not None:
                await io.drop_connection()
        await asyncio.sleep(self.boot_time)
        self._boot()
        self.reset_cause, self.reset_cause_raw = 5, 64     # R: software reset
        self.up = True
        if io is not None:
            await io.set_plugged(True)


# Places where this fake guesses (to be checked against a real board):
GUESSES = [
    "An integer literal too large for a double is taken as infinity (wrong type, ignored); "
    "ArduinoJson's handling of such a literal was not checked.",
    "`G` / `T` key set, key order and value types (bool vs int, float formatting) follow the "
    "source but have not been compared with a real response. F32 values are Python floats: the "
    "32-bit rounding of the firmware (and the way ArduinoJson prints a float) is not imitated.",
    "`T`: board.mcu string, resetCause / resetCauseRaw values, destMac and arpPending values. "
    "`ocd` / `stall` are the flags the test sets on `motors[i]` (the driver's own flags are not "
    "modelled).",
    "Default values come from configGenerator/configTemplate_step*.json (with the values of the "
    "firmware defaults of a real board where the real G was captured), not from "
    "configSetDefaults(); the two can differ (see NOTES_v2.2.0 S1). The defaults are not passed "
    "through the range check.",
    "`{` (v2.3.0) parses the whole text with json.loads() instead of a filtered parse per "
    "section, so an invalid text is 'JSON parse failed' as a whole (in the firmware the first "
    "section that fails to parse is the one that reports it). Python accepts NaN / Infinity and "
    "duplicate keys; ArduinoJson may differ. The text is taken as UTF-8.",
    "`s` (printCurrentState) is not imitated: the tool does not use it. Neither are `m`, `c`, "
    "`t`, `p`; they are only noted in `commands`.",
    "OSC over USB serial (v2.4.0) follows the source of the firmware branch feature/serial-osc; it was not compared "
    "with a board. The motion is a trapezoid without load, from and to the minimum speed. The brake is released by "
    "/activate 1 and engaged by /activate 0 at once; a stop or HiZ command does not engage it. A /goTo to a turning motor starts at once. The latched "
    "flags (OCD, stall) stay as the test sets them; in a board the firmware clears them every 5 ms.",
    "The write/rename of the SD save is modelled as: not initialised -> 'No SD card'; "
    "card gone / put back / full / folder missing -> 'SD open failed'. The temporary file "
    "(.name.tmp) is not modelled; the file is replaced at once.",
    "Running myIp / outPort follow idOffset.cpp; the running MAC (isMacAddId) is not modelled. "
    "The running values do not change on `{` (v2.3.0: the board applies the saved file after a "
    "reboot) and the fake has no OSC, so nothing here can change them.",
    "Bytes the host sends while the board sleeps are buffered without limit (USB buffer sizes "
    "are not modelled).",
    "The boot lines ('myId:', 'eth ok') and 'Ethernet link up' are text only; real boards lose "
    "what they print while no host has the port open.",
    "With `fw` older than (2, 3, 0) the board follows the v2.2.0 behaviour recorded in the "
    "`_v22` branches; the source of that version was read once (stage 2 of the v2.2.0 work), "
    "not again.",
]
