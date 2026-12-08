"""Build the permanent site (docs/, served by GitHub Pages at https://murley21.github.io/AEDtrac/) from site/,
connected to Supabase. The anon key is meant to be public (the database's security rules protect the data);
never put the service_role key here.
Usage: python3 -I scripts/build_docs.py --url https://<project>.supabase.co --anon-key <anon key>"""
import argparse, json, pathlib, re, shutil
root = pathlib.Path(__file__).resolve().parent.parent
SUPABASE_JS = 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.119.2/dist/umd/supabase.min.js'
ap = argparse.ArgumentParser(); ap.add_argument('--url', required=True); ap.add_argument('--anon-key', required=True); a = ap.parse_args()
if not re.fullmatch(r'https://[a-z0-9]+\.supabase\.co', a.url): raise SystemExit('url must look like https://<project>.supabase.co')
if not re.fullmatch(r'[A-Za-z0-9._-]{20,}', a.anon_key): raise SystemExit('that does not look like an anon key')
docs = root / 'docs'
for f in docs.glob('*'):
    if f.is_file() and f.name != '.nojekyll': f.unlink()
for name in ('app.js', 'logic.js', 'map.json', 'supa.js'): shutil.copy(root / 'site' / name, docs / name)
html = (root / 'site' / 'index.html').read_text()
tag = f'<script src="{SUPABASE_JS}"></script>\n<script src="config.js"></script>\n'
html = html.replace('<script src="https://cdnjs.cloudflare.com/ajax/libs/qrcode-generator', tag + '<script src="https://cdnjs.cloudflare.com/ajax/libs/qrcode-generator', 1)
assert 'config.js' in html
(docs / 'index.html').write_text(html)
(docs / 'config.js').write_text('window.AEDTRAC_SUPABASE = ' + json.dumps({'url': a.url, 'anonKey': a.anon_key}) + ';\n')
(docs / '.nojekyll').touch()
print('built docs/ for', a.url)
