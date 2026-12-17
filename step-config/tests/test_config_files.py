"""The configuration files of configGenerator/ are accepted by firmware v2.3.0 as they are:
reading them the way the board does (configItems.cpp) gives no warning.
`python check_config_files.py` lists the problems and `--fix` repairs the out-of-range values."""
import pytest

import check_config_files as ccf

FILES = ccf.config_files()


def test_the_set_of_files():
    names = [p.name for p in FILES]
    assert 'configTemplate_step400.json' in names and 'configTemplate_step800.json' in names
    assert sum(n.startswith('STEP400_') for n in names) == 45
    assert sum(n.startswith('STEP800_') for n in names) == 33


@pytest.mark.parametrize('path', FILES, ids=[p.name for p in FILES])
def test_no_warning_from_the_board(path):
    product, _doc, warnings = ccf.check(path)
    assert product in ('STEP400', 'STEP800'), warnings
    assert warnings == []


def test_the_product_of_a_file_is_the_one_in_its_name():
    for p in FILES:
        product, _doc, _w = ccf.check(p)
        if p.name.startswith('STEP400_') or p.name.endswith('step400.json'):
            assert product == 'STEP400', p
        else:
            assert product == 'STEP800', p


def test_check_finds_and_fix_repairs_only_the_values(tmp_path):
    src = (ccf.GEN / 'step400-configs' / 'STEP400_PKP213D05_24V.json').read_text()
    bad = src.replace('"KVAL_RUN": [', '"KVAL_RUN": [\n            300,', 1) if '"KVAL_RUN": [' in src else None
    assert bad is not None
    bad = bad.replace('"homingSpeed": [', '"homingSpeed": [\n            99999,', 1)
    # wrong lengths are not a problem for the board (a longer array is cut); a bad value is
    p = tmp_path / 'STEP400_test.json'
    p.write_text(bad)
    _product, doc, warnings = ccf.check(p)
    assert 'voltageMode.KVAL_RUN[0]: out of range, clamped' in warnings
    assert 'driverSettings.homingSpeed[0]: out of range, clamped' in warnings
    ccf.fix(p, 'STEP400', doc, warnings)
    fixed = p.read_text()
    assert ccf.check(p)[2] == []
    import difflib
    changed = [l for l in difflib.unified_diff(bad.splitlines(), fixed.splitlines(), lineterm='', n=0)
               if l[:1] in '+-' and l[:3] not in ('+++', '---')]
    assert sorted(changed) == sorted(['-            300,', '+            255,', '-            99999,', '+            15610,'])
    # a value of the wrong type is only listed
    p.write_text(fixed.replace('"homingSpeed": [\n            15610,', '"homingSpeed": [\n            "fast",', 1))
    assert 'driverSettings.homingSpeed[0]: wrong type, ignored' in ccf.check(p)[2]
