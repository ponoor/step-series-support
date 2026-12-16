"""The v2.3.0 reading rules of the fake board (configItems.cpp), without a browser."""
import copy

import fake_board as fb


def read(product, doc):
    cfg = fb.default_config(product)
    w = fb.read_sections(cfg, product, doc)
    return cfg, w


def test_clamp_type_and_zero_one():
    cfg, w = read('STEP400', {'speedProfile': {'acc': [70000, 'x', True, 16.0], 'maxSpeed': 'fast'},
                              'alarmAndReport': {'reportBUSY': [1, 0, 2, True]},
                              'voltageMode': {'KVAL_RUN': [16.5, 300, -1, 3.0]}})
    assert cfg['speedProfile']['acc'][0] == 59575.0 and cfg['speedProfile']['acc'][3] == 16.0
    assert cfg['alarmAndReport']['reportBUSY'][:2] == [True, False] and cfg['alarmAndReport']['reportBUSY'][3] is True
    assert cfg['voltageMode']['KVAL_RUN'][1:] == [255, 0, 3]
    assert w.entries == [      # the order of the sections, then of the items
        'alarmAndReport.reportBUSY[2]: wrong type, ignored',
        'speedProfile.acc[0]: out of range, clamped', 'speedProfile.acc[1]: wrong type, ignored',
        'speedProfile.acc[2]: wrong type, ignored', 'speedProfile.maxSpeed: wrong type, ignored',
        'voltageMode.KVAL_RUN[0]: wrong type, ignored', 'voltageMode.KVAL_RUN[1]: out of range, clamped',
        'voltageMode.KVAL_RUN[2]: out of range, clamped']


def test_section_not_object_and_legacy_key_and_many_warnings():
    base = fb.default_config('STEP800')
    cfg, w = read('STEP800', {'network': 3, 'currentMode': {'TVAL_RUN': [1]},
                              'driverSettings': {'goUnitlTimeout': [5] * 8}})
    assert w.entries == ['network: not an object, ignored']
    assert cfg['driverSettings']['goUntilTimeout'] == [5] * 8 and 'currentMode' not in cfg
    assert cfg['network'] == base['network']
    cfg, w = read('STEP400', {'voltageMode': {k: [999] * 4 for k in ('KVAL_HOLD', 'KVAL_RUN', 'KVAL_ACC', 'KVAL_DEC', 'ST_SLP', 'FN_SLP_ACC', 'FN_SLP_DEC')}})
    assert w.total == 28 and len(w.entries) == 24
    assert w.reply_list()[-1] == 'and 4 more'


def test_filename_rule():
    ok = [b'/config.txt', b'/CONFIG.TXT', b'/a.json', b'/a.JSON', b'/My Config.json']
    bad = [b'', b'/', b'a.json', b'/a.txt', b'/.a.json', b'/a/b.json', b'/a"b.json', b'/a\\b.json',
           b'/a\tb.json', b'/' + b'a' * 58 + b'.json', b'/a.json.bak']
    assert all(fb.filename_allowed(n) for n in ok)
    assert not any(fb.filename_allowed(n) for n in bad)
