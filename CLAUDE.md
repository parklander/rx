# rx: working notes for Claude

rx writes prescribed fire plans (PMS 484 / 484-1) for CFB Shilo. Burn bosses and crews act on what it says, so a
wrong number, a misplaced line or a stale layer is a safety problem, not a cosmetic one. `README.md` has the full
description; read the part on the area you are changing.

## Before you push

Run the `verify` skill (`.claude/skills/verify/verify.sh`), then exercise your own change and look at the
screenshots.

## Branches and releases

- New work goes to `staging`, is tried on staging.rx.rtams.ca, then merges to `main` (live).
- Pushing does not deploy. Rob runs `deploy/update.sh` on the droplet; give the exact command when a change is ready.

## This repository is public

- Never commit real names, phone numbers, UXO areas, species or cultural site locations, or infrastructure
  details. Real data is loaded through the app; demo data is notional and marked DEMO.
- Never commit keys or passwords. Settings live in `/etc/rx.env`.

## Database rules

- Migrations are `db/NNN_name.sql`, applied once, in file name order. Take the next free number (015 was used twice;
  don't repeat that). Never edit or rename one that has been pushed: the server records them by file name.
- Migrations only add. Don't drop or rename tables or columns, or rewrite plan content. A renamed form field keeps
  reading its old key.
- State layers (fuels, roads, wells, habitat...) are versioned. Write with `meta.vwrite` and end with `meta.vretire`;
  a trigger blocks plain UPDATE and DELETE.
- Approved, implemented and closed plans are locked and must keep showing the data as it was at approval (`as_of`).
  A new table holding plan content needs three things: the lock (`plans.lock_approved` trigger, or a check in its
  save route), a copy step in `plan_amend`, and a line in the Word export if it belongs there.

## Coordinates

- Stored geometry and GeoJSON: EPSG:4326. Metric work and exports: EPSG:3158 (NAD83(CSRS) / UTM 14N). EPSG:2957 is
  zone 13, the wrong zone for Shilo. Some map sheet code uses EPSG:32614; don't mix the two in one calculation.
- Never guess a missing coordinate system. Stop with a clear error, as `fuels_import.py` does.
- Incoming shapefiles can carry Z values and huge dissolved polygons: use `force_2d`, and filter by the plan's area
  or the map view before drawing.

## Access

- Roles, lowest first: `viewer`, `planner`, `burn_boss`, `admin`. Every route needs `auth.current_user` or
  `auth.require(role)`.
- Any route that returns layer data must leave out sensitive layers (`meta.layer.sensitive`) for viewers.

## Code layout

- FastAPI with plain SQL (`db.py` helpers), and plain JavaScript with Leaflet. No build step and no framework; keep
  it that way.
- `app.py`: plans, layers, approval, imports. Other areas have their own module and router (`field.py`, `prep.py`,
  `program.py`, `bsop.py`, `ai_nexus.py`, `map_products.py`, `wells.py`).
- `schema.py` defines the element forms. The desktop form and the Word export both follow it, so change fields there.
- `static/app.js` is the desktop app, `static/m.js` and `static/visit.js` the phone app, `static/maps.js` the 11x17
  sheets. `static/common.js` is shared by all of them.
- A new script or stylesheet used by `/m` must be added to `SHELL_URLS` in `static/sw.js`, or it is missing offline.

## Fire content

- `guidance/pms484_nexus.md` holds the local fuel types, constraints and standards. Use it, and don't invent
  prescription limits, fuel loads or burn windows. If a value is missing, ask Rob or leave it marked as missing.
- Show where a number came from: official forecast, calculated by rx, or typed in by the planner.
- Metric units, FWI System codes and Canadian FBP fuel types. Plain language in the interface.
