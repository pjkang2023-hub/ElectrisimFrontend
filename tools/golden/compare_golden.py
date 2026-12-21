"""Compare two golden-payload sets.

    python compare_golden.py baseline after

Prints one line per payload that differs or is missing; exit code 1 if any.
"""
import json, os, re, sys

RUNTIME_ID = re.compile(r'mxCell#\d+')


def load(path):
    """Read a payload with runtime ids of cloned cells ("mxCell#123") numbered by first use."""
    text = open(path, encoding='utf-8').read()
    seen = {}
    return json.loads(RUNTIME_ID.sub(lambda m: seen.setdefault(m.group(0), f'mxCell#~{len(seen) + 1}'), text))

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'payloads')


def first_diff(a, b, path='$'):
    if type(a) is not type(b):
        return f'{path}: {a!r:.80} != {b!r:.80}'
    if isinstance(a, dict):
        for k in sorted(set(a) | set(b)):
            if k not in a or k not in b:
                return f'{path}.{k}: only in {"after" if k not in a else "baseline"}'
            d = first_diff(a[k], b[k], f'{path}.{k}')
            if d:
                return d
        return None
    if isinstance(a, list):
        if len(a) != len(b):
            return f'{path}: length {len(a)} != {len(b)}'
        for i, (x, y) in enumerate(zip(a, b)):
            d = first_diff(x, y, f'{path}[{i}]')
            if d:
                return d
        return None
    return None if a == b else f'{path}: {a!r:.80} != {b!r:.80}'


def main(base, after):
    A, B = os.path.join(ROOT, base), os.path.join(ROOT, after)
    names = sorted(set(os.listdir(A)) | set(os.listdir(B)))
    bad = 0
    for n in names:
        if n not in os.listdir(A) or n not in os.listdir(B):
            print(f'MISSING {n} in {"baseline" if n not in os.listdir(A) else "after"}'); bad += 1; continue
        d = first_diff(load(os.path.join(A, n)), load(os.path.join(B, n)))
        if d:
            print(f'DIFF {n}: {d}'); bad += 1
    print(f'{len(names)} payloads, {bad} differ or missing')
    return 1 if bad else 0


if __name__ == '__main__':
    sys.exit(main(sys.argv[1], sys.argv[2]))
