# AEDtrac progress

## 2026-12-07 — first version (private preview)
- 40 AEDs imported (20 buildings, 20 squad cars) from the owner's Excel list, with pad/battery dates.
- Overview: month counter, green/yellow/red/gray counts, needs-attention + expiring alerts, map of Addison with
  status pins (tap for details, drag to fix a spot), squad car tiles.
- AEDs list with search + filters; AED page with history, Mark fixed, edit details, delete; Add AED.
- Inspection form (opened by the sticker QR): name, 3 pass/fail checks, new pads/battery month, notes.
- Records by month + Export to Excel (CSV). QR sticker sheet PDF (1"×1", 63 per letter page; all 40 codes checked to scan at 150 dpi).
- Tests: 9 unit, 22 browser checks — all passing.

## Not done yet / known limits
- Inspectors must be signed in to Claude AND added to the artifact as Contributors to save (artifact limit).
  Moving to a normal website + database removes this.
- Two squad cars have unknown car numbers (edit them in AEDs).
- Map pins come from address lookup; drag to correct where needed.

## 2026-12-08 — stickers ordered
- QR codes now point to the permanent address https://murley21.github.io/AEDtrac/#aed-<serial> (docs/index.html
  forwards to the preview app until the real app moves there). App's Stickers tab uses the same address.
- Owner ordered printed 1" stickers from Avery WePrint (spreadsheet merge). Proof checked: all 40 codes decode to
  the right AED. Codes are ~1/2" wide; names that wrap touch the code — test a few printed ones first.
- 2026-12-08: repo public, GitHub Pages on (main /docs) — owner confirmed the sticker address opens.

## 2026-12-08 — pad & battery dates on the inspection form
- Form shows "Pads expire" / "Battery expires" as INFO ONLY under the serial # (owner: inspectors don't change them;
  red Expired / yellow Soon tag). Admins change dates on the AED page → Edit details (owner wants a better admin way later).

## 2026-12-08 — Supabase prep (not live yet)
- Everything for the move to the permanent site is built and tested, but NOT switched on: the stickers still open
  the Claude preview. Move-day checklist: MOVE.md (owner: make a free Supabase project + an access token).
- On the permanent site: inspectors save with no account; admins sign in with email + emailed code.
- Tests: 9 unit, 23 browser (preview), 17 browser (permanent site), 26 database — all passing.

## 2026-12-08 — LIVE on the permanent site
- https://murley21.github.io/AEDtrac/ now runs on Supabase (project AEDtrac). Stickers save there with no account.
- Copied 40 AEDs, 20 contacts and the sticker address (no inspections had been saved yet).
- Admin sign-in: type your email → tap the link in the email (free plan sends links, not codes).
- Tested against the real database: public can save an inspection and see AEDs only; test rows removed.
- 2026-12-09: owner signed in as admin on the permanent site. Old Claude preview replaced by an "AEDtrac has moved" page
  (its old data is still in the artifact database, untouched).

## 2026-12-09 — admins added inside the app
- Admin sign-in is now email + password. New Admins tab: add an admin (email + password), set a new password, remove.
  No emails, no Supabase screens needed. Tested on the real database with throwaway accounts (deleted after).
