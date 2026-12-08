"""Turn a dump of the Claude-artifact database into SQL for Supabase (move day).

Input: JSON, either {"aeds/aed-123": {...}, "inspections/abc": {...}, ...} (same shape as data/seed.json)
or a list of {"key"/"path": "aeds/aed-123", "value"/"data": {...}}.
Output: one transaction of INSERT ... ON CONFLICT (id) DO UPDATE, so it is safe to run twice.

Usage: python3 -I scripts/to_sql.py dump.json > move.sql
"""
import json
import sys

# app field -> database column, per table (anything else is ignored)
COLUMNS = {
    'aeds': {'kind': 'kind', 'site': 'site', 'spot': 'spot', 'address': 'address', 'model': 'model',
             'serial': 'serial', 'padsExp': 'pads_exp', 'batteryExp': 'battery_exp', 'since': 'since',
             'lat': 'lat', 'lng': 'lng'},
    'contacts': {'name': 'name', 'phone': 'phone'},
    'inspections': {'aedId': 'aed_id', 'month': 'month', 'at': 'at', 'by': '"by"', 'items': 'items',
                    'ok': 'ok', 'notes': 'notes', 'padsExp': 'pads_exp', 'batteryExp': 'battery_exp'},
    'fixes': {'aedId': 'aed_id', 'at': 'at', 'note': 'note', 'inspectionId': 'inspection_id'},
    'config': {'baseUrl': 'base_url'},
}
ORDER = ['aeds', 'contacts', 'inspections', 'fixes', 'config']  # AEDs first (contacts point at them)
DATES = {'pads_exp', 'battery_exp'}


def lit(v, col):
    if v is None or (col in DATES and v == ''):
        return 'null'
    if isinstance(v, bool):
        return 'true' if v else 'false'
    if isinstance(v, (int, float)):
        return repr(v)
    if isinstance(v, (dict, list)):
        return "'" + json.dumps(v).replace("'", "''") + "'::jsonb"
    return "'" + str(v).replace("'", "''") + "'"


def entries(dump):
    if isinstance(dump, dict):
        return list(dump.items())
    return [(e.get('key') or e.get('path'), e.get('value', e.get('data'))) for e in dump]


def main(path):
    with open(path, encoding='utf-8') as f:
        dump = json.load(f)
    by_table = {t: [] for t in ORDER}
    skipped = 0
    for key, val in entries(dump):
        table, _, rid = str(key).partition('/')
        if table not in COLUMNS or not rid or not isinstance(val, dict):
            skipped += 1
            continue
        by_table[table].append((rid, val))
    out = ['begin;']
    for table in ORDER:
        for rid, val in sorted(by_table[table]):
            cols = ['id'] + [c for k, c in COLUMNS[table].items() if k in val]
            vals = [lit(rid, 'id')] + [lit(val[k], c) for k, c in COLUMNS[table].items() if k in val]
            upd = ', '.join(f'{c} = excluded.{c}' for c in cols[1:]) or 'id = excluded.id'
            out.append(f'insert into public.{table} ({", ".join(cols)}) values ({", ".join(vals)}) '
                       f'on conflict (id) do update set {upd};')
    out.append('commit;')
    print('\n'.join(out))
    counts = ', '.join(f'{len(by_table[t])} {t}' for t in ORDER)
    print(f'-- {counts}' + (f'; {skipped} skipped' if skipped else ''), file=sys.stderr)


if __name__ == '__main__':
    if len(sys.argv) != 2:
        sys.exit(__doc__)
    main(sys.argv[1])
