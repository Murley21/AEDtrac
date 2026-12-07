"""Look up map coordinates for each building address (OpenStreetMap Nominatim, 1 request/second).
Writes data/geo.json {address: [lat, lng]}. Usage: python3 -I scripts/geocode.py"""
import json, time, urllib.request, urllib.parse, pathlib, re
d = pathlib.Path(__file__).resolve().parent.parent / 'data'
geo = json.loads((d / 'geo.json').read_text()) if (d / 'geo.json').exists() else {}
for a in sorted({x['address'] for x in json.loads((d / 'aeds.json').read_text())}):
    if a in geo: continue
    for q in (a, re.sub(r'^(\d+)-\d+', r'\1', a).replace('Wiley Post', 'Wiley Post Rd'), re.sub(r'Dallas, TX 75254', 'Addison, TX 75001', a)):
        req = urllib.request.Request('https://nominatim.openstreetmap.org/search?' + urllib.parse.urlencode(dict(q=q, format='json', limit=1, countrycodes='us')), headers={'User-Agent': 'aedtrac-map-builder/1.0'})
        r = json.load(urllib.request.urlopen(req, timeout=30)); time.sleep(1.1)
        if r: geo[a] = [round(float(r[0]['lat']), 6), round(float(r[0]['lon']), 6)]; break
    print(a, geo.get(a))
(d / 'geo.json').write_text(json.dumps(geo, indent=1))
