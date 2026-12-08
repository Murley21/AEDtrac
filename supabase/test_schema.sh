#!/usr/bin/env bash
# Checks supabase/schema.sql on a throwaway local Postgres 16, with a small stand-in for Supabase's
# auth schema and roles. Run: npm run test:db
set -euo pipefail
PGBIN=${PGBIN:-/usr/lib/postgresql/16/bin}
DIR=$(mktemp -d)
cleanup() { su postgres -c "$PGBIN/pg_ctl -D $DIR/data stop -m immediate" >/dev/null 2>&1 || true; rm -rf "$DIR"; }
trap cleanup EXIT
chown postgres "$DIR"
su postgres -c "$PGBIN/initdb -D $DIR/data -A trust" >/dev/null
su postgres -c "$PGBIN/pg_ctl -D $DIR/data -o '-k $DIR -p 54331 -c listen_addresses=' -l $DIR/log start -w" >/dev/null
PSQL="psql -h $DIR -p 54331 -U postgres -v ON_ERROR_STOP=1 -q"

$PSQL <<'SQL'
create role anon; create role authenticated;
create schema auth;
create function auth.jwt() returns jsonb language sql stable as $$ select coalesce(nullif(current_setting('test.jwt', true), ''), '{}')::jsonb $$;
grant usage on schema auth to anon, authenticated;
grant usage on schema public to anon, authenticated;
SQL
$PSQL -f "$(dirname "$0")/schema.sql"
MONTH=$($PSQL -tA -c "select to_char(now() at time zone 'America/Chicago','YYYY-MM')")
LAST=$($PSQL -tA -c "select to_char((now() at time zone 'America/Chicago') - interval '1 month','YYYY-MM')")
$PSQL <<SQL
insert into admins values ('boss@example.com');
insert into aeds (id, kind, site, spot, serial, since) values ('aed-1', 'building', 'Fire Dept', 'B101', '1', '$MONTH');
insert into contacts values ('aed-1', 'Pat', '555-0100');
SQL

FAIL=0
as_anon()  { $PSQL -tA -c "set role anon; $1" 2>&1 || true; }
as_user()  { $PSQL -tA -c "set role authenticated; set test.jwt = '{\"email\":\"$1\"}'; $2" 2>&1 || true; }
expect()   { if [[ "$3" == *"$2"* ]]; then echo "PASS  $1"; else echo "FAIL  $1 -> $3"; FAIL=1; fi; }
INS="insert into inspections (aed_id, month, at, \"by\", items, ok, notes)"
GOOD="'{\"ready\":\"pass\",\"clean\":\"pass\",\"kit\":\"pass\"}'"

expect "anyone reads the AED list"            "Fire Dept" "$(as_anon "select site from aeds")"
expect "anyone cannot read contacts"           ""          "$(as_anon "select count(*) from contacts" | grep -v '^0$' | grep -c 555 || true)"
expect "anyone cannot read contacts (denied)"  "permission denied" "$(as_anon "select * from contacts")"
expect "anyone adds a good inspection"         "INSERT"    "$($PSQL -tA -c "set role anon; $INS values ('aed-1','$MONTH','${MONTH}-07T10:00','Riley',$GOOD,true,'')" -c "select 'INSERT'" 2>&1)"
expect "anyone cannot read inspections"        "permission denied" "$(as_anon "select * from inspections")"
expect "form can ask 'inspected this month?'"  "Riley"     "$(as_anon "select \"by\" from last_this_month('aed-1')")"
expect "no inspection for a fake AED"          "row-level security" "$(as_anon "$INS values ('aed-x','$MONTH','${MONTH}-07T10:00','R',$GOOD,true,'')")"
expect "no back-dated inspection"              "row-level security" "$(as_anon "$INS values ('aed-1','$LAST','${LAST}-07T10:00','R',$GOOD,true,'')")"
expect "result must match the checks"          "row-level security" "$(as_anon "$INS values ('aed-1','$MONTH','${MONTH}-07T10:00','R','{\"ready\":\"fail\",\"clean\":\"pass\",\"kit\":\"pass\"}',true,'')")"
expect "only the 3 checks"                      "row-level security" "$(as_anon "$INS values ('aed-1','$MONTH','${MONTH}-07T10:00','R','{\"ready\":\"pass\",\"clean\":\"pass\",\"kit\":\"pass\",\"x\":\"pass\"}',true,'')")"
expect "inspectors can't set pad dates"         "row-level security" "$(as_anon "insert into inspections (aed_id, month, at, \"by\", items, ok, pads_exp) values ('aed-1','$MONTH','${MONTH}-07T10:00','R',$GOOD,true,'2030-01-01')")"
expect "name required"                          "violates check" "$(as_anon "$INS values ('aed-1','$MONTH','${MONTH}-07T10:00','  ',$GOOD,true,'')")"
expect "anyone cannot change an AED"            "permission denied" "$(as_anon "update aeds set site='X'")"
expect "signed-in non-admin sees no contacts"   "0"         "$(as_user someone@example.com "select count(*) from contacts")"
expect "signed-in non-admin can't change AEDs"  "0"         "$(as_user someone@example.com "with u as (update aeds set site='X' returning 1) select count(*) from u")"
expect "admin sees contacts"                    "Pat"       "$(as_user boss@example.com "select name from contacts")"
expect "admin sees inspections"                 "Riley"     "$(as_user boss@example.com "select \"by\" from inspections")"
expect "admin email is case-insensitive"        "Pat"       "$(as_user Boss@Example.com "select name from contacts")"
expect "admin edits an AED"                     "1"         "$(as_user boss@example.com "with u as (update aeds set lat=32.9 where id='aed-1' returning 1) select count(*) from u")"
expect "admin adds a fix"                        "INSERT"    "$($PSQL -tA -c "set role authenticated; set test.jwt = '{\"email\":\"boss@example.com\"}'; insert into fixes (aed_id, at, note) values ('aed-1','${MONTH}-08T09:00','New kit')" -c "select 'INSERT'" 2>&1)"
expect "admin saves the sticker address"         "INSERT"    "$($PSQL -tA -c "set role authenticated; set test.jwt = '{\"email\":\"boss@example.com\"}'; insert into config values ('app','https://murley21.github.io/AEDtrac/')" -c "select 'INSERT'" 2>&1)"
expect "records kept when an AED is deleted"     "1"         "$($PSQL -tA -c "delete from aeds where id='aed-1'; select count(*) from inspections")"
# Move-day copy: scripts/to_sql.py output loads, keeps tricky text, and can run twice
FIX=$DIR/dump.json
cat > "$FIX" <<JSON
{"aeds/aed-9": {"kind":"building","site":"O'Brien's Hall","spot":"Lobby","serial":"9","padsExp":"","batteryExp":"2027-05-01","since":"$MONTH","lat":32.95,"lng":-96.83},
 "contacts/aed-9": {"name":"Sam; drop table aeds;--","phone":"555"},
 "inspections/i-1": {"aedId":"aed-9","month":"$LAST","at":"${LAST}-03T08:15","by":"Drew","items":{"ready":"pass","clean":"fail","kit":"pass"},"ok":false,"notes":"it's dusty"},
 "fixes/f-1": {"aedId":"aed-9","at":"${LAST}-04T09:00","note":"Wiped","inspectionId":"i-1"},
 "config/app": {"baseUrl":"https://murley21.github.io/AEDtrac/"}}
JSON
python3 -I "$(dirname "$0")/../scripts/to_sql.py" "$FIX" 2>/dev/null > "$DIR/move.sql"
$PSQL -f "$DIR/move.sql" && $PSQL -f "$DIR/move.sql"
expect "move-day copy: AED with a quote"         "O'Brien's Hall|"  "$($PSQL -tA -c "select site, pads_exp from aeds where id='aed-9'")"
expect "move-day copy: old inspection kept"      "Drew|f|it's dusty" "$($PSQL -tA -c "select \"by\", ok, notes from inspections where id='i-1'")"
expect "move-day copy: text stays text"          "Sam; drop table aeds;--" "$($PSQL -tA -c "select name from contacts where id='aed-9'")"
expect "move-day copy: runs twice, no doubles"   "1|1"       "$($PSQL -tA -c "select (select count(*) from fixes where id='f-1'), (select count(*) from config)")"
[ $FAIL = 0 ] && echo "all database checks passed" || { echo "SOME DATABASE CHECKS FAILED"; exit 1; }
