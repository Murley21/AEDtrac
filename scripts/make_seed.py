"""Build data/seed.json for the artifact database from data/aeds.json + geo.json + contacts.json.
Usage: python3 -I scripts/make_seed.py"""
import json, pathlib
d = pathlib.Path(__file__).resolve().parent.parent / 'data'
aeds = json.loads((d / 'aeds.json').read_text()); geo = json.loads((d / 'geo.json').read_text())
contacts = json.loads((d / 'contacts.json').read_text())
docs = {}
for a in aeds:
    rec = {k: v for k, v in a.items() if k not in ('id', 'mac', 'year')}
    rec['since'] = '2026-12'
    if a['kind'] == 'building' and a['address'] in geo: rec['lat'], rec['lng'] = geo[a['address']]
    docs['aeds/' + a['id']] = rec
for k, c in contacts.items(): docs['contacts/' + k] = c
(d / 'seed.json').write_text(json.dumps(docs, indent=1))
print(len(docs), 'documents')
