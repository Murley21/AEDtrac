# Move day: Claude preview → permanent site (Supabase)

**DONE 2026-12-08** (steps 1–6). Differences from the plan: sign-in is an emailed LINK, not a code (Supabase free plan
can't change the email), and the admin account is added by the owner in Supabase → Authentication → Users.

Goal: https://murley21.github.io/AEDtrac/ becomes the real app. Inspectors scan, type their name, and save
with no Claude account. Admins sign in with their email and a 6-digit code. The stickers already point at this
address, so nothing gets reprinted.

Already built and tested (2026-12-08): `supabase/schema.sql` (tables + security rules), `site/supa.js`
(the app talks to Supabase), admin email-code sign-in, `scripts/to_sql.py` (copies the current data),
`scripts/build_docs.py` (builds the site). Tests: `npm test`, `npm run test:e2e`, `npm run test:e2e:supa`, `npm run test:db`.

## Owner steps (about 10 minutes, iPhone or Chromebook)
1. Sign up at supabase.com (free plan). New project, name `aedtrac`, region East US (or Central).
   Make up a database password and keep it in your password manager. **Don't send it to Claude.**
2. Project Settings → API: the **Project URL** and the **anon public** key are fine to share (they're
   meant to be in the web page). **Never** share the `service_role` key.
3. Account → Access Tokens → create a token named "Claude AEDtrac". Claude asks for it with a secure form
   (never paste it into the chat). Delete it in Supabase when the move is done.

## Claude steps
1. Ask for the access token with `request_credential` (host `api.supabase.com`), and add `api.supabase.com` and
   `<ref>.supabase.co` to the environment's allowed hosts (with the owner's OK).
2. Run `supabase/schema.sql` (Management API: `POST /v1/projects/<ref>/database/query`).
3. `insert into admins values ('<owner email, lowercase>');` (more admins later: one row each).
4. Auth settings (Management API `PATCH /v1/projects/<ref>/config/auth`):
   - turn OFF new sign-ups (`disable_signup: true`); admin accounts are made by hand (Authentication → Add user → owner's email).
   - Magic Link email template: show the code, e.g. "Your AEDtrac sign-in code: {{ .Token }}".
   - Site URL = `https://murley21.github.io/AEDtrac/`.
   - Default Supabase email is limited to a few emails per hour. That's fine for 1–3 admins. More would need a mail service (owner's OK, may cost).
5. Copy the data: dump the artifact database (db_list each of aeds, contacts, inspections, fixes, config →
   one JSON `{"<collection>/<id>": {...}}` in the scratchpad, NOT in the repo), then
   `python3 -I scripts/to_sql.py dump.json > move.sql` and run move.sql. Safe to run twice.
   Check counts: 40 AEDs, and the inspections match the Records tab.
6. `python3 -I scripts/build_docs.py --url https://<ref>.supabase.co --anon-key <anon key>` → commit `docs/` → push main.
7. Check on the phone: scan a sticker → form saves without signing in; `#signin` → code email → admin overview.
8. Freeze the old preview: republish the artifact as a one-line "AEDtrac moved to murley21.github.io/AEDtrac".
   Do this LAST, after step 7 works.

## If something goes wrong
- Put back `docs/index.html` from git (`git checkout <old commit> -- docs/`) — the stickers then go to the preview again.
- Data in Supabase isn't lost by that; it just isn't used until the next try.
