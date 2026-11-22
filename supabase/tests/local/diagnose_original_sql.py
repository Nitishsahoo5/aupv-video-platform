#!/usr/bin/env python3
"""Diagnostic only: run original SQL assertions without stopping at first false.

No source file is modified. Any false assertion, unexpected SQL error, duplicate
or missing result makes the process fail. Later assertions may depend on state
from earlier failed assertions and therefore are not independent evidence.
Optional pending migration files are applied only inside the rolled-back test
transaction. Run as the local PostgreSQL test administrator on Ubuntu WSL.
"""
from collections import Counter
from pathlib import Path
import argparse
import os
import re
import subprocess
import sys

ROOT = Path(__file__).resolve().parents[3]
ORIGINAL = ROOT / 'supabase/tests/local/20261121060000_aupv_test.sql'
MIGRATIONS = ROOT / 'supabase/migrations'
REQUIRED = set('T1a T1b T1c T1d T2a T2b T2c T2d T3 T4a T4b T5a T5b T6a T6b T7a T7b T8a T8b T9a T9b T10 T11a T11b T11c T12 T13 T14a T14b T15a T15b T16 T17 T18 T19 T20 T21a T21b T22a T22b'.split())

parser = argparse.ArgumentParser()
parser.add_argument('--migration', action='append', default=[], help='Pending migration filename to run in the same rolled-back transaction')
parser.add_argument('--local-supabase-shim', action='store_true', help='Temporarily install the local auth.uid shim and missing service_role inside the rolled-back transaction')
args = parser.parse_args()
source = ORIGINAL.read_text(encoding='utf-8')
expected = re.findall(r"'(T(?:[1-9]|1[0-9]|2[0-2])[a-z]?: [^']+)'\s*\)", source)
ids = [label.split(':', 1)[0] for label in expected]
if len(ids) != len(REQUIRED) or set(ids) != REQUIRED:
    sys.exit('FAIL: original assertion inventory changed')
old = "RAISE EXCEPTION 'FAIL: %', label;"
if source.count(old) != 1:
    sys.exit('FAIL: original assertion helper not recognized')
source = source.replace(old, "RAISE WARNING 'FAIL: %', label; RETURN;", 1)
if len(re.findall(r'^BEGIN;\s*$', source, re.MULTILINE)) != 1:
    sys.exit('FAIL: original transaction boundary not recognized')
source = re.sub(r'^BEGIN;\s*$', '', source, count=1, flags=re.MULTILINE)

fragments = []
for name in args.migration:
    if Path(name).name != name or not re.fullmatch(r'\d{14}_[a-z0-9_]+\.sql', name):
        sys.exit('FAIL: migration must be a filename in supabase/migrations')
    sql = (MIGRATIONS / name).read_text(encoding='utf-8')
    if len(re.findall(r'^BEGIN;\s*$', sql, re.MULTILINE)) != 1 or len(re.findall(r'^COMMIT;\s*$', sql, re.MULTILINE)) != 1 or re.search(r'^ROLLBACK;', sql, re.MULTILINE):
        sys.exit(f'FAIL: unexpected migration transaction boundaries: {name}')
    sql = re.sub(r'^BEGIN;\s*$', '', sql, count=1, flags=re.MULTILINE)
    sql = re.sub(r'^COMMIT;\s*$', '', sql, count=1, flags=re.MULTILINE)
    fragments.append(sql)

env = dict(os.environ)
for key in ('PGHOST', 'PGHOSTADDR', 'PGSERVICE'):
    env.pop(key, None)
guard = "DO $$ BEGIN IF current_database() <> 'aupv_test_isolated' THEN RAISE EXCEPTION 'wrong database'; END IF; END $$;\n"
shim = ''
if args.local_supabase_shim:
    # The standalone PostgreSQL cluster is not Supabase. The repository shim is
    # applied only for this transaction, and the missing role is also rolled back.
    shim = """DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN CREATE ROLE service_role NOLOGIN; END IF; END $$;
CREATE OR REPLACE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$
  SELECT NULLIF(NULLIF(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub', '')::uuid;
$$;
"""
    print('DIAGNOSTIC: using transaction-local Supabase compatibility shim; this is not a real Supabase Auth test.')
sql = "SET lock_timeout = '5s';\nBEGIN;\n" + guard + shim + '\n'.join(fragments) + '\n' + source
result = subprocess.run(['psql', '-h', '/var/run/postgresql', '-d', 'aupv_test_isolated', '-X', '-v', 'ON_ERROR_STOP=1'], input=sql, text=True, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, env=env, check=False)
print(result.stdout, end='')
actual = re.findall(r'(?:NOTICE|WARNING):\s+(PASS|FAIL): (T\d+[a-z]?: [^\r\n]+)', result.stdout)
counts = Counter(actual)
print('\nDIAGNOSTIC: later assertions may depend on failed earlier assertions.')
valid = result.returncode == 0
for group in range(1, 23):
    labels = [label for label in expected if re.match(rf'T{group}[a-z]?:', label)]
    passes = sum(counts[('PASS', label)] == 1 for label in labels)
    failures = sum(counts[('FAIL', label)] == 1 for label in labels)
    status = 'FAIL' if failures else 'PASS' if passes == len(labels) else 'NOT TESTED'
    print(f'T{group}: {status} ({passes} PASS, {failures} FAIL, {len(labels) - passes - failures} NOT TESTED)')
    valid &= status == 'PASS'
valid &= len(actual) == len(expected) and all(counts[('PASS', label)] + counts[('FAIL', label)] == 1 for label in expected)
print('RESULT: ' + ('PASS' if valid else 'FAIL / INCOMPLETE'))
sys.exit(0 if valid else 1)
