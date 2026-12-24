---
name: verify
description: Check that rx works end to end in a throwaway copy - migrations on existing data, every page on desktop and phone, roles, fuels import, Word and GeoPackage exports, and the approval lock. Use before every push to staging or main, after any change to Python, static/ or db/, and whenever asked to run, test or screenshot rx.
---

# Verify rx

```bash
.claude/skills/verify/verify.sh        # everything, about 25 seconds
```

It builds a new database (`rx_verify`) with the code on `origin/main`, fills it with the demo plan, applies
**this checkout's** migrations on top, starts the app on port 8199 and runs the checks. It never touches
another database, and it refuses to run on the droplet.

Run `git fetch origin main` first, so the upgrade is tested from what is live.

## Then do these yourself

The script knows nothing about the change you just made. A pass alone is not "verified".

1. **Exercise the change.** `verify.sh up` leaves the app running (users `admin`, `boss`, `planner`, `viewer`;
   password `verify`). Drive the new feature with Playwright or the API as the role that will use it. Try the
   phone page `/m` too if crews will use it.
2. **Look at the screenshots** in `/tmp/rx-verify/shots`: open the ones your change affects. Look for
   cut-off labels, overlapping text, empty panels and features in the wrong place.
3. **Add a check** for what you built or fixed, to `check_api.py` (data, roles, imports, exports) or
   `check_ui.cjs` (pages). For a bug, see the check fail before the fix.
4. `verify.sh down` when finished.

In your report, say what you ran, what you looked at and what you could not check.

## Reading the result

- `FAIL`: fix it, or explain why the check itself is out of date. Never loosen a check just to get a pass.
- `KNOWN`: an older bug, not caused by your change. Mention it only if it matters to the task.
- `fixed`: a known bug now works. Change that `known(...)` call to `check(...)`.
- App log: `/tmp/rx-verify/app.log`. A traceback there fails the run.
- To repeat one part: `verify.sh up`, then `verify.sh ui` or `verify.sh api`. `api` approves the demo plan, so
  run `up` again before repeating either.

## What it does not cover

Check these another way, or say they were not checked:

- **Real basemaps.** Tiles are replaced by plain grey.
- **Live data:** fwx crew weather, burn-day forecasts (Open-Meteo), the ECCC habitat sync and the DEM sync.
- **AI drafting.** Keys are removed on purpose, so runs cost nothing.
- **Real files.** The fuels import uses a two-polygon sample. The utilities and MCE imports are not run.
- **The phone's offline page cache** (`sw.js`), and sending queued visits when the signal returns.
- **Fire behaviour judgement.** A person has to review prescription limits, burn windows and map content.

## Needs

Linux with PostgreSQL 16, PostGIS (`apt-get install -y postgresql-16-postgis-3`), Node and Playwright. Python
packages go into `.venv` on the first run. Claude Code cloud sessions have all of it except PostGIS. On
Windows, use WSL or a cloud session.
