"""Turn the AED Excel list into data/aeds.json (public fields) and data/contacts.json (admin-only).
Usage: python3 -I scripts/import_xlsx.py <file.xlsx>"""
import json, sys, re, openpyxl, pathlib
out = pathlib.Path(__file__).resolve().parent.parent / 'data'
wb = openpyxl.load_workbook(sys.argv[1], data_only=True)
def d(v): return v.strftime('%Y-%m-%d') if hasattr(v, 'strftime') else ''
def s(v): return '' if v is None else (str(int(v)) if isinstance(v, float) and v.is_integer() else str(v)).strip()
def addr(a): return re.sub(r'([a-z]) Addison', r'\1, Addison', _addr(a))
def _addr(a): return re.sub(r'\s+', ' ', re.sub(r'\.\s*Addison', ', Addison', s(a))).replace(' TX', ', TX').replace(',,', ',').replace('Addison,, TX','Addison, TX')
aeds, contacts = [], {}
for ws in wb:
    hdr = [s(c).lower() for c in next(ws.iter_rows(min_row=4, max_row=4, values_only=True))]
    col = lambda r, name: r[next(i for i, h in enumerate(hdr) if h.startswith(name))]
    for r in ws.iter_rows(min_row=5, values_only=True):
        if not s(col(r, 'serial')): continue
        car = ws.title.startswith('PD')
        a = dict(id='aed-' + s(col(r, 'serial')), kind='vehicle' if car else 'building',
                 site=s(col(r, 'company')), address=addr(col(r, 'building address')),
                 spot=('Squad car ' + (s(col(r, 'new location')) or s(col(r, 'location')))) if car else s(col(r, 'location')),
                 model=s(col(r, 'aed model')), serial=s(col(r, 'serial')), mac=s(col(r, 'mac')),
                 padsExp=d(col(r, 'adult pads')), batteryExp=d(col(r, 'battery')), year=s(col(r, 'manufacture')))
        if car:
            old = s(col(r, 'location'))
            if '?' in a['spot'] or '?' in old: a['spot'] = 'Squad car (unknown — please update)'
            elif old: a['spot'] += f' (was {old})'
            a['address'] = '4799 Airport Pkwy, Addison, TX 75001'
        else:
            if a['spot'] == a['address'] or not a['spot']: a['spot'] = 'Spot in building not listed'
            c = dict(name=s(col(r, 'contact name')), phone=s(col(r, 'contact number')))
            if c['name'] or c['phone']: contacts[a['id']] = c
        aeds.append(a)
(out / 'aeds.json').write_text(json.dumps(aeds, indent=1))
(out / 'contacts.json').write_text(json.dumps(contacts, indent=1))
print(len(aeds), 'aeds', len(contacts), 'contacts')
for a in aeds: print(a['kind'][0], a['site'], '|', a['spot'], '|', a['address'])
