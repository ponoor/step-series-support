"""Check the configuration files of configGenerator/ against the ranges of firmware v2.3.0.

The files are read the way the board reads them (configItems.cpp: the `ITEMS` table and
`read_sections()` of fake_board.py) and every value the board would clamp or ignore is listed.

    python check_config_files.py           list the warnings (exit status 1 if there are any)
    python check_config_files.py --fix     write the clamped values back to the files

`--fix` replaces only the text of the values that were out of range: the layout, the key order and
the indentation of a file stay as they are. A value of the wrong type is never changed; it is only
listed. configGenerator.py is not touched: change it separately so that new files do not get such
values again.
"""
import argparse
import copy
import json
import pathlib
import re
import sys

HERE = pathlib.Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import fake_board as fb  # noqa: E402

GEN = HERE.parent.parent / 'configGenerator'
WARN_RE = re.compile(r'^(?P<sec>\w+)\.(?P<key>\w+)(?:\[(?P<i>\d+)\])?: (?P<what>.*)$')


def config_files():
    files = [GEN / 'configTemplate_step400.json', GEN / 'configTemplate_step800.json']
    for d in ('step400-configs', 'step800-configs'):
        files += sorted((GEN / d).glob('*.json'))
    return files


def product_of(path, doc):
    t = (doc.get('information') or {}).get('targetProduct') if isinstance(doc, dict) else None
    if t in fb.PRODUCTS:
        return t
    m = re.search(r'step(400|800)', path.name, re.I)
    return f'STEP{m.group(1)}' if m else None


def scan_numbers(text):
    """Positions of the number literals of a JSON text: {path: (start, end)}, path a tuple of
    keys and indexes. Only what the files of configGenerator/ need (no comments, valid JSON)."""
    pos = {}
    i = 0
    n = len(text)

    def ws():
        nonlocal i
        while i < n and text[i] in ' \t\r\n':
            i += 1

    def string():
        nonlocal i
        i += 1
        out = []
        while text[i] != '"':
            if text[i] == '\\':
                out.append(json.loads('"' + text[i:i + 2] + '"') if text[i + 1] != 'u' else '?')
                i += 2 if text[i + 1] != 'u' else 6
            else:
                out.append(text[i])
                i += 1
        i += 1
        return ''.join(out)

    def value(path):
        nonlocal i
        ws()
        c = text[i]
        if c == '{':
            i += 1
            ws()
            while text[i] != '}':
                ws()
                k = string()
                ws()
                i += 1                     # ':'
                value(path + (k,))
                ws()
                if text[i] == ',':
                    i += 1
                ws()
            i += 1
        elif c == '[':
            i += 1
            idx = 0
            ws()
            while text[i] != ']':
                value(path + (idx,))
                idx += 1
                ws()
                if text[i] == ',':
                    i += 1
                ws()
            i += 1
        elif c == '"':
            string()
        else:
            m = re.compile(r'-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?|true|false|null').match(text, i)
            if re.match(r'-?\d', text[i]):
                pos[path] = (m.start(), m.end())
            i = m.end()

    value(())
    return pos


def check(path):
    """Returns (product, doc, warnings), warnings a list of the board's texts."""
    text = path.read_text()
    doc = json.loads(text)
    product = product_of(path, doc)
    if product is None:
        return None, doc, ['cannot tell the product (no information.targetProduct, no step400/step800 in the name)']
    cfg = fb.default_config(product)
    warn = fb.read_sections(cfg, product, doc)
    return product, doc, warn.entries + ([f'and {warn.total - len(warn.entries)} more'] if warn.total > len(warn.entries) else [])


def clamped_value(product, sec, key, v):
    items = [it for it in fb.items_of(product, sec) if it['key'] == key]
    it = items[0]
    d = float(v)
    d = it['min'] if d < it['min'] else it['max']
    if it['type'] == 'F32':
        return d
    return int(d)


def fmt_number(v):
    if isinstance(v, float) and v == int(v):
        return str(int(v))
    return repr(v)


def fix(path, product, doc, warnings):
    """Replace the out-of-range values in the text of the file. Returns the list of (item, before, after)."""
    text = path.read_text()
    pos = scan_numbers(text)
    changes = []
    for w in warnings:
        m = WARN_RE.match(w)
        if not m or m['what'] != 'out of range, clamped':
            continue
        sec, key = m['sec'], m['key']
        if key == 'goUntilTimeout' and 'goUntilTimeout' not in doc[sec]:
            key = 'goUnitlTimeout'
        elems = (key,) + ((int(m['i']),) if m['i'] is not None else ())
        p = (sec,) + elems
        old = doc[sec][key] if m['i'] is None else doc[sec][key][int(m['i'])]
        new = clamped_value(product, sec, m['key'], old)
        changes.append((p, old, new, pos[p]))
    # replace from the end, so that the positions stay valid
    for p, old, new, (a, b) in sorted(changes, key=lambda c: -c[3][0]):
        text = text[:a] + fmt_number(new) + text[b:]
    if changes:
        path.write_text(text)
    return sorted([(f'{p[0]}.{p[1]}' + (f'[{p[2]}]' if len(p) > 2 else ''), old, new) for p, old, new, _ in changes])


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('--fix', action='store_true', help='write the clamped values back to the files')
    args = ap.parse_args(argv)
    total = 0
    for path in config_files():
        product, doc, warnings = check(path)
        rel = path.relative_to(GEN.parent)
        # read_sections() keeps the first 24 warnings only: fix until nothing more changes
        while args.fix and product:
            changed = fix(path, product, doc, warnings)
            for p, old, new in changed:
                print(f'fixed {rel}: {p}: {old} -> {new}')
            product, doc, warnings = check(path)
            if not changed:
                break
        for w in warnings:
            total += 1
            print(f'{rel}: {w}')
    print(f'{total} warning(s) in {len(config_files())} file(s)')
    return 1 if total else 0


if __name__ == '__main__':
    sys.exit(main())
