#!/bin/sh
# Local synthetic rehearsal only. No deployment credentials or external dump.
set -eu
cd "$(dirname "$0")/../.."
docker compose exec -T postgres sh -eu <<'DRILL'
db=focus_scheduler_test
query() { psql -X -v ON_ERROR_STOP=1 -U focus -d "$db" "$@"; }
archive=$(mktemp)
trap 'rm -f "$archive"' EXIT
query <<'SQL'
CREATE SCHEMA rehearsal;
CREATE TABLE rehearsal.parent(tenant int, id int, revision int, PRIMARY KEY(tenant,id));
CREATE TABLE rehearsal.child(tenant int, parent_id int, FOREIGN KEY(tenant,parent_id) REFERENCES rehearsal.parent);
INSERT INTO rehearsal.parent VALUES(1,1,1),(2,1,1);
INSERT INTO rehearsal.child VALUES(1,1),(2,1);
SQL
trap 'rm -f "$archive"; query -c "DROP SCHEMA rehearsal CASCADE"' EXIT
pg_dump -U focus -d "$db" -n rehearsal -Fc >"$archive"
pg_restore -l "$archive" >/dev/null
query <<'SQL'
ALTER SCHEMA rehearsal RENAME TO rehearsal_live;
SQL
trap 'rm -f "$archive"; query -c "DROP SCHEMA IF EXISTS rehearsal, rehearsal_live CASCADE"' EXIT
# Simulate failures after a child change, then a committed loss and a later write.
query <<'SQL'
SET search_path = rehearsal_live;
DO $$
BEGIN
  BEGIN
    DELETE FROM child WHERE tenant=1;
    DELETE FROM parent WHERE tenant=2;
    RAISE EXCEPTION 'expected FK failure';
  EXCEPTION WHEN foreign_key_violation THEN NULL;
  END;
  IF (SELECT count(*) FROM child) <> 2 THEN RAISE EXCEPTION 'FK rollback failed'; END IF;
END $$;
SQL
if message=$(query 2>&1 <<'SQL'
BEGIN;
DELETE FROM rehearsal_live.child WHERE tenant=1;
SET LOCAL statement_timeout='30ms';
SELECT pg_sleep(1);
COMMIT;
SQL
)
then exit 1; fi
printf '%s\n' "$message" | grep 'statement timeout'
query <<'SQL'
DO $$ BEGIN
  IF (SELECT count(*) FROM rehearsal_live.child) <> 2 THEN RAISE EXCEPTION 'timeout rollback failed'; END IF;
END $$;
BEGIN;
DELETE FROM rehearsal_live.child WHERE tenant=1;
DELETE FROM rehearsal_live.parent WHERE tenant=1;
COMMIT;
UPDATE rehearsal_live.parent SET revision=2 WHERE tenant=2;
SQL
pg_restore -U focus -d "$db" --exit-on-error --single-transaction "$archive"
query <<'SQL'
BEGIN;
INSERT INTO rehearsal_live.parent SELECT * FROM rehearsal.parent WHERE tenant=1;
INSERT INTO rehearsal_live.child SELECT * FROM rehearsal.child WHERE tenant=1;
DO $$ BEGIN
  IF (SELECT count(*) FROM rehearsal_live.child) <> 2
     OR (SELECT count(*) FROM rehearsal_live.parent) <> 2
     OR NOT EXISTS (SELECT FROM rehearsal_live.parent WHERE tenant=2 AND revision=2)
     OR NOT EXISTS (SELECT FROM rehearsal_live.child WHERE tenant=1 AND parent_id=1)
  THEN RAISE EXCEPTION 'selective repair failed'; END IF;
END $$;
COMMIT;
SQL
DRILL
