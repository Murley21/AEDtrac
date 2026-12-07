"""Build a compact vector map of Addison (main roads, airport, town line, parks) from OpenStreetMap
via Nominatim (1 request/second). Saves data/map.json: [[kind, name, [lat,lng,lat,lng,...]], ...].
Usage: python3 -I scripts/build_map.py"""
import json, time, urllib.request, urllib.parse, pathlib
d = pathlib.Path(__file__).resolve().parent.parent / 'data'
VIEW = '-96.866,32.992,-96.796,32.936'
ROADS = ['Dallas North Tollway', 'Belt Line Road', 'Addison Road', 'Midway Road', 'Marsh Lane', 'Arapaho Road',
         'Keller Springs Road', 'Spring Valley Road', 'Quorum Drive', 'Airport Parkway', 'Beltway Drive',
         'Surveyor Boulevard', 'Westgrove Drive', 'Jimmy Doolittle Drive', 'Wiley Post Road', 'Inwood Road',
         'Montfort Drive', 'Proton Drive', 'Les Lacs Avenue', 'Celestial Road', 'Dooley Road', 'Sojourn Drive',
         'Morris Avenue', 'Addison Circle', 'Landmark Boulevard', 'Excel Parkway', 'Prestonwood Boulevard',
         'Belt Line Rd', 'Lyndon B. Johnson Freeway', 'President George Bush Turnpike', 'Knoll Trail Drive', 'Noel Road']
AREAS = ['Addison Airport', 'Addison Circle Park', 'Les Lacs Park', 'Vitruvian Park', 'Beckert Park', 'Addison, Texas']
def get(q, extra):
    p = {**dict(q=q, format='json', limit=50, polygon_geojson=1, polygon_threshold=0.00003, viewbox=VIEW, bounded=1, dedupe=0), **extra}
    req = urllib.request.Request('https://nominatim.openstreetmap.org/search?' + urllib.parse.urlencode(p), headers={'User-Agent': 'aedtrac-map-builder/1.0'})
    for i in range(3):
        try: r = json.load(urllib.request.urlopen(req, timeout=40)); time.sleep(1.1); return r
        except Exception as e: print('retry', q, e); time.sleep(5)
    return []
def flat(c): return [v for lng, lat in c for v in (round(lat, 5), round(lng, 5))]
def rings(g):
    t, c = g['type'], g['coordinates']
    if t == 'LineString': return [c]
    if t == 'Polygon': return c[:1]
    if t == 'MultiLineString': return c
    if t == 'MultiPolygon': return [p[0] for p in c]
    return []
out, seen = [], set()
for q in ROADS:
    for x in get(q, {}):
        if x.get('class') != 'highway' or x['osm_id'] in seen: continue
        seen.add(x['osm_id'])
        t = x['type']; k = 'hwy' if t.startswith(('motorway', 'trunk')) else 'major' if t.startswith(('primary', 'secondary')) else 'minor'
        for r in rings(x['geojson']): out.append([k, x.get('name', ''), flat(r)])
for q in AREAS:
    rs = get(q, {}) if q != 'Addison, Texas' else get(q, {'bounded': 0, 'limit': 1})
    for x in rs[:3]:
        if x['geojson']['type'] not in ('Polygon', 'MultiPolygon') or x['osm_id'] in seen: continue
        seen.add(x['osm_id'])
        k = 'town' if x.get('type') == 'administrative' else 'airport' if x.get('class') == 'aeroway' else 'park'
        for r in rings(x['geojson']): out.append([k, x.get('name', ''), flat(r)])
        break
(d.parent / 'site' / 'map.json').write_text(json.dumps(out, separators=(',', ':')))
from collections import Counter
print(Counter(o[0] for o in out), (d.parent / 'site' / 'map.json').stat().st_size, 'bytes')
