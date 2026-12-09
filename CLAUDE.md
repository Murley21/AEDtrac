# CLAUDE.md — AEDtrac

AEDtrac — monthly AED inspection tracker for the Town of Addison (owner: firefighter/paramedic, limited
programming experience, works from an iPhone + Chromebook). Separate from MurleyTrac (EMS-Supply repo).

## How to work here
- Act as the developer; ask the owner ONE question at a time (owner request), with a recommendation.
- Explain simply. Real working features only. Run `npm test` and `npm run test:e2e` before committing.
- Never commit the owner's original spreadsheet or building contact details (`data/contacts.json`, `data/seed.json` are git-ignored).

## Owner decisions (2026-12-07)
- Calendar month: green = inspected this month; yellow = not yet and ≤10 days left in the month;
  red = LAST month was missed (overdue) until inspected this month. Added by me: gray = "not due yet"
  (early in the month, last month done). A month before an AED's `since` never counts as missed.
- Checklist = 3 items only: status indicator ready / clean, no damage / rescue kit present. Notes box.
  Pad/battery expiration dates shown on every inspection form as INFO ONLY under the serial # (owner 2026-12-08);
  inspectors can't change them — admins do (AED page → Edit details; owner plans a better admin way later).
- Failed item → inspection still counts; AED gets "Needs attention" (orange) until an admin marks it Fixed.
- No sign-in for inspectors: they type their name. QR sticker opens ONLY that AED's form (no menu).
- Admin side (overview/map, AEDs, records, stickers) = artifact Owner/Editors only (db rules), no PIN.
- Map: buildings only (squad cars are a tile list). Vector map of Addison built from OpenStreetMap
  (scripts/build_map.py, geocode.py) because the artifact blocks remote map tiles.
- Hosting: start as a private Claude artifact; will move elsewhere later (stickers' web address is a setting:
  Stickers tab → reprint after a move).

## Layout
- `site/` — the page: index.html (styles), app.js (screens), logic.js (status rules, unit tested), map.json.
- `scripts/` — import_xlsx.py (Excel → data/aeds.json + contacts.json), geocode.py, build_map.py, make_seed.py.
- `tests/` — logic.test.mjs (node), app.e2e.mjs (Playwright with a stand-in artifact runtime; `--shots`),
  supa.e2e.mjs (permanent-site version with a stand-in Supabase that follows schema.sql's rules).
- Supabase (LIVE 2026-12-08, project AEDtrac ref vmqsenmufxqpbfotsbng, free plan — see MOVE.md): `supabase/schema.sql` (tables, row-level security:
  anyone reads AEDs + adds a valid inspection for THIS month (Texas time); admins = emails in `admins`, everything),
  `supabase/test_schema.sh` (`npm run test:db`, local Postgres 16), `site/supa.js` (same `db.doc/collection`
  shape as the artifact database; polls every 30 s), `scripts/to_sql.py` (artifact dump → SQL),
  `scripts/build_docs.py` (site + config.js → docs/). app.js uses Supabase when `window.AEDTRAC_SUPABASE` is set,
  else the Claude artifact database. Admin sign-in = EMAIL + PASSWORD (owner 2026-12-09: "Why cant i just login as an admin and create new users").
  Admins page (`#admins`, supa only): list, Add admin (email + password the admin gives them), Set new password,
  Remove (not yourself). Done by the Supabase Edge Function `supabase/functions/admins` (holds the server key; checks the
  caller is in `admins`). Deploy: Management API `functions/deploy?slug=admins`. Forgot password = another admin sets one.
  The public can't read inspections (app only loads them for admins on the permanent site).
  Never put the service_role key or the database password in the site or the chat.
- Database (artifact `db`): aeds/<id> (read view, write admin), inspections/<id> (read+write interact),
  fixes, contacts, config/app {baseUrl} (admin only). Inspectors must be Contributors to save.

## Publish
Artifact slug 95546416-e781-441a-8dd0-c0663f234d15 (https://claude.ai/artifact/KSWhNXrqLTdxSh5Li1ikAx).
Publish site/ files with publish_files (copy to the scratchpad first); capabilities: db rules above, user, downloads.
