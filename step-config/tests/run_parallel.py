"""Runs the tests in parallel, then those marked `timing` one at a time (see README.md).

    ~/.venvs/step-config-test/bin/python step-config/tests/run_parallel.py [-n 10] [--no-timing | --only-timing]
"""
import argparse
import pathlib
import re
import subprocess
import sys
import time

HERE = pathlib.Path(__file__).resolve().parent
OUT = HERE / 'out' / 'parallel'
PYTEST = [sys.executable, '-m', 'pytest', '-q', '--tb=short']


def main():
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument('-n', type=int, default=10, help='how many pytest processes at a time (default 10)')
    ap.add_argument('--no-timing', action='store_true')
    ap.add_argument('--only-timing', action='store_true')
    a = ap.parse_args()
    OUT.mkdir(parents=True, exist_ok=True)
    for f in OUT.glob('*.txt'):
        f.unlink()
    bad = 0

    def report(name, code):
        nonlocal bad
        text = (OUT / f'{name}.txt').read_text()
        print(f'{name}: {text.strip().splitlines()[-1]}')
        for line in re.findall(r'^(?:FAILED|ERROR) .*', text, re.M):
            print('   ' + line[:300])
        bad += code != 0

    def start(name, args):
        with open(OUT / f'{name}.txt', 'w') as f:
            return subprocess.Popen(PYTEST + args, cwd=HERE, stdout=f, stderr=subprocess.STDOUT)

    t = time.time()
    if not a.only_timing:
        r = subprocess.run(PYTEST + ['--collect-only', '-m', 'not hw and not timing'], cwd=HERE, capture_output=True, text=True)
        ids = [line for line in r.stdout.splitlines() if '::' in line and not line.startswith(('ERROR', 'FAILED'))]
        if r.returncode or not ids:
            sys.exit(r.stdout + r.stderr)
        # every n-th test: tests that take long stand together
        parts = [(f'part{k + 1}', ids[k::a.n]) for k in range(min(a.n, len(ids)))]
        running = [(name, start(name, part)) for name, part in parts]
        for name, p in running:
            report(name, p.wait())
        print(f'{len(ids)} tests in parallel, {time.time() - t:.0f} s')
    if not a.no_timing:
        t = time.time()
        report('timing', start('timing', ['-m', 'timing and not hw']).wait())
        print(f'timing, one at a time, {time.time() - t:.0f} s')
    return 1 if bad else 0


if __name__ == '__main__':
    sys.exit(main())
