#!/usr/bin/env bash
# Run only against an already-provisioned, isolated local PostgreSQL database.
# Invoke as the PostgreSQL test administrator: bash aupv_run_tests.sh
# The tests roll back their fixtures; this script never creates or drops a database.
set -uo pipefail
DB=aupv_test_isolated
ROOT=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
TEST_SQL="$ROOT/supabase/tests/local/20261121060000_aupv_test.sql"
LOG=$(mktemp "${TMPDIR:-/tmp}/aupv-sql-results.XXXXXX") || exit 1
printf 'Database: %s (local Unix socket)\nEvidence log: %s\n' "$DB" "$LOG"
# Explicit socket connection prevents PGHOST/PGSERVICE from redirecting tests to a remote server.
if ! env -u PGHOST -u PGHOSTADDR -u PGSERVICE psql -h /var/run/postgresql -d "$DB" -X -v ON_ERROR_STOP=1 -f "$TEST_SQL" >"$LOG" 2>&1; then
  sql_status=1
else
  sql_status=0
fi
cat "$LOG"
# Every individual original assertion must appear exactly once; grouping by T1..T22
# prevents a partial group, duplicate line, or a printed DONE from passing.
python3 - "$TEST_SQL" "$LOG" "$sql_status" <<'PY'
import re, sys
from collections import Counter
from pathlib import Path
source, log = (Path(p).read_text(encoding='utf-8') for p in sys.argv[1:3])
expected = re.findall(r"'(T(?:[1-9]|1[0-9]|2[0-2])[a-z]?: [^']+)'\s*\)", source)
actual = re.findall(r'NOTICE:\s+PASS: (T\d+[a-z]?: [^\r\n]+)', log)
counts = Counter(actual)
failed = re.search(r'(?:FAIL: |ERROR:.*?)(T\d+[a-z]?)\b', log)
required = set('T1a T1b T1c T1d T2a T2b T2c T2d T3 T4a T4b T5a T5b T6a T6b T7a T7b T8a T8b T9a T9b T10 T11a T11b T11c T12 T13 T14a T14b T15a T15b T16 T17 T18 T19 T20 T21a T21b T22a T22b'.split())
ids = [e.split(':', 1)[0] for e in expected]
valid = len(ids) == len(required) and set(ids) == required
for number in range(1, 23):
    group = [e for e in expected if re.match(rf'T{number}[a-z]?:', e)]
    found = sum(counts[e] == 1 for e in group)
    if group and found == len(group):
        result = 'PASS'
    elif failed and re.fullmatch(rf'T{number}[a-z]?', failed.group(1)):
        result = 'FAIL'
    else:
        result = 'NOT TESTED'
    print(f'T{number}: {result} ({found}/{len(group)} assertions evidenced)')
    valid &= bool(group) and result == 'PASS'
valid &= Counter(expected) == counts and sys.argv[3] == '0'
print('RESULT: ' + ('PASS' if valid else 'FAIL / INCOMPLETE'))
sys.exit(0 if valid else 1)
PY
