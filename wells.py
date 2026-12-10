"""Fire suppression well testing (monthly checks & annual pump tests) and maintenance logs."""
from datetime import date
import re
from fastapi import APIRouter, Body, Depends, HTTPException

import auth
import db

router = APIRouter()


def well_key_from_name(name: str | None) -> str | None:
    if not name:
        return None
    s = re.sub(r"\s*\((Overhead Fill Station|Grid Power|Generator Required)\)\s*$", "", name.strip(), flags=re.I)
    s = re.sub(r"\s+(Well|Tower|Gate)$", "", s, flags=re.I)
    s = s.strip().lower()
    aliases = {
        "range control": "range_control",
        "texas gate": "texas_gate",
        "texas": "texas_gate",
        "carberry": "carberry",
        "carberry gate": "carberry",
        "hunt": "hunt",
        "hunt tower": "hunt",
        "onah": "essen",
        "essen": "essen",
        "berlin": "berlin",
        "sewell": "sewell",
        "pine": "pine",
        "king": "king",
        "aachen": "aachen",
        "kilo": "kilo",
        "deilinghofen": "deilinghofen",
        "cologne": "cologne",
    }
    return aliases.get(s) or re.sub(r"[^a-z0-9]+", "_", s).strip("_")


def summary_map() -> dict:
    """Return {well_key: {...}} with spec, latest annual test, latest monthly check, and open maintenance count."""
    try:
        specs = db.all("select * from ops.well_spec order by display_name")
    except Exception:
        return {}
    if not specs:
        return {}

    latest_annual = {
        r["well_key"]: db._plain(r)
        for r in db.all("""
            select distinct on (well_key) *
            from ops.water_source_test
            where test_type = 'annual_flow'
            order by well_key, tested_on desc, id desc
        """)
    }
    latest_monthly = {
        r["well_key"]: db._plain(r)
        for r in db.all("""
            select distinct on (well_key) *
            from ops.water_source_test
            where test_type = 'monthly_check'
            order by well_key, tested_on desc, id desc
        """)
    }
    latest_any = {
        r["well_key"]: db._plain(r)
        for r in db.all("""
            select distinct on (well_key) well_key, status, tested_on, test_type
            from ops.water_source_test
            order by well_key, tested_on desc, id desc
        """)
    }
    open_maint = {
        r["well_key"]: r["cnt"]
        for r in db.all("""
            select well_key, count(*)::int as cnt
            from ops.water_source_maintenance
            where status in ('open', 'planned')
            group by well_key
        """)
    }

    today = date.today()
    out = {}
    for sp in specs:
        k = sp["well_key"]
        ann = latest_annual.get(k)
        mon = latest_monthly.get(k)
        any_t = latest_any.get(k)
        mon_days = None
        tested_this_month = False
        if mon and mon.get("tested_on"):
            d = date.fromisoformat(mon["tested_on"][:10])
            mon_days = (today - d).days
            tested_this_month = (d.year == today.year and d.month == today.month) or mon_days <= 31

        gpm = ann.get("pump_rate_gpm") if ann else None
        lpm = round(float(gpm) * 3.78541) if gpm is not None else None
        # Overall status: latest test status (monthly or annual), else operational
        w_status = (any_t or {}).get("status") or "operational"

        out[k] = {
            **db._plain(sp),
            "well_status": w_status,
            "latest_gpm": gpm,
            "latest_lpm": lpm,
            "latest_annual_on": ann.get("tested_on") if ann else None,
            "latest_static_wl_ft": ann.get("static_wl_ft") if ann else None,
            "latest_pumping_wl_ft": ann.get("pumping_wl_ft") if ann else None,
            "latest_sc": ann.get("specific_capacity") if ann else None,
            "latest_monthly_on": mon.get("tested_on") if mon else None,
            "latest_monthly_status": mon.get("status") if mon else None,
            "monthly_days_ago": mon_days,
            "tested_this_month": tested_this_month,
            "open_maint": open_maint.get(k, 0),
        }
    return out


def enrich_rows(rows: list[dict]):
    """Attach live well summary fields onto ops.water_source or utilities.water rows in-place."""
    smap = summary_map()
    if not smap:
        return
    for r in rows:
        wk = well_key_from_name(r.get("name"))
        if wk and wk in smap:
            s = smap[wk]
            r["well_key"] = wk
            r["well_status"] = s["well_status"]
            r["latest_gpm"] = s["latest_gpm"]
            r["latest_lpm"] = s["latest_lpm"]
            r["latest_annual_on"] = s["latest_annual_on"]
            r["latest_monthly_on"] = s["latest_monthly_on"]
            r["tested_this_month"] = s["tested_this_month"]
            r["open_maint"] = s["open_maint"]
            r["pump_model"] = s["pump_model"]
            r["gen_backup"] = s["gen_backup"]


@router.get("/api/wells/summary")
def wells_summary(user=Depends(auth.current_user)):
    return list(summary_map().values())


@router.get("/api/wells/{well_key}/history")
def well_history(well_key: str, user=Depends(auth.current_user)):
    sp = db.one("select * from ops.well_spec where well_key = %s", (well_key,))
    if not sp:
        raise HTTPException(404, "unknown well")
    tests = db.all(
        "select * from ops.water_source_test where well_key = %s order by tested_on desc, id desc",
        (well_key,),
    )
    maint = db.all(
        "select * from ops.water_source_maintenance where well_key = %s order by event_date desc, id desc",
        (well_key,),
    )
    smap = summary_map()
    return {
        "spec": smap.get(well_key) or db._plain(sp),
        "tests": [db._plain(t) for t in tests],
        "maintenance": [db._plain(m) for m in maint],
    }


@router.post("/api/wells/{well_key}/tests")
def well_add_test(well_key: str, body: dict = Body(...), user=Depends(auth.require("planner"))):
    if not db.one("select 1 from ops.well_spec where well_key = %s", (well_key,)):
        raise HTTPException(404, "unknown well")
    ttype = body.get("test_type") or "monthly_check"
    if ttype not in ("monthly_check", "annual_flow"):
        raise HTTPException(400, "test_type must be monthly_check or annual_flow")
    status = body.get("status") or "operational"
    if status not in ("operational", "degraded", "out_of_service"):
        raise HTTPException(400, "invalid status")
    tested_on = body.get("tested_on") or date.today().isoformat()

    def _num(k):
        v = body.get(k)
        return None if v in (None, "") else float(v)

    with db.tx() as c:
        row = c.execute("""
            insert into ops.water_source_test
              (well_key, test_type, tested_on, tested_by, status, pump_rate_gpm, static_wl_ft,
               pumping_wl_ft, specific_capacity, max_rate_gpm, max_rate_note, notes, recorded_by)
            values (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s)
            on conflict (well_key, test_type, tested_on) do update set
              tested_by = excluded.tested_by,
              status = excluded.status,
              pump_rate_gpm = coalesce(excluded.pump_rate_gpm, ops.water_source_test.pump_rate_gpm),
              static_wl_ft = coalesce(excluded.static_wl_ft, ops.water_source_test.static_wl_ft),
              pumping_wl_ft = coalesce(excluded.pumping_wl_ft, ops.water_source_test.pumping_wl_ft),
              specific_capacity = coalesce(excluded.specific_capacity, ops.water_source_test.specific_capacity),
              max_rate_gpm = coalesce(excluded.max_rate_gpm, ops.water_source_test.max_rate_gpm),
              max_rate_note = coalesce(excluded.max_rate_note, ops.water_source_test.max_rate_note),
              notes = excluded.notes,
              recorded_by = excluded.recorded_by,
              recorded_at = now()
            returning *
        """, (
            well_key, ttype, tested_on, body.get("tested_by") or user["display_name"],
            status, _num("pump_rate_gpm"), _num("static_wl_ft"), _num("pumping_wl_ft"),
            _num("specific_capacity"), _num("max_rate_gpm"), body.get("max_rate_note"),
            body.get("notes"), user["username"],
        )).fetchone()
    return db._plain(row)


@router.post("/api/wells/{well_key}/maintenance")
def well_add_maint(well_key: str, body: dict = Body(...), user=Depends(auth.require("planner"))):
    if not db.one("select 1 from ops.well_spec where well_key = %s", (well_key,)):
        raise HTTPException(404, "unknown well")
    kind = body.get("kind") or "repair"
    if kind not in ("acidization", "pump_upgrade", "repair", "electrical", "preventive", "winterize", "other"):
        raise HTTPException(400, "invalid maintenance kind")
    status = body.get("status") or "open"
    if status not in ("planned", "open", "done"):
        raise HTTPException(400, "invalid maintenance status")
    summary = (body.get("summary") or "").strip()
    if not summary:
        raise HTTPException(400, "summary is required")
    ev_date = body.get("event_date") or date.today().isoformat()
    done_date = body.get("completed_on") or (ev_date if status == "done" else None)

    with db.tx() as c:
        row = c.execute("""
            insert into ops.water_source_maintenance
              (well_key, kind, status, event_date, completed_on, summary, performed_by, notes, recorded_by)
            values (%s,%s,%s,%s,%s,%s,%s,%s,%s)
            returning *
        """, (
            well_key, kind, status, ev_date, done_date, summary,
            body.get("performed_by") or user["display_name"],
            body.get("notes"), user["username"],
        )).fetchone()
    return db._plain(row)


@router.patch("/api/wells/maintenance/{mid}")
def well_update_maint(mid: int, body: dict = Body(...), user=Depends(auth.require("planner"))):
    status = body.get("status")
    if status not in ("planned", "open", "done"):
        raise HTTPException(400, "invalid status")
    done_on = body.get("completed_on") or (date.today().isoformat() if status == "done" else None)
    with db.tx() as c:
        row = c.execute("""
            update ops.water_source_maintenance
               set status = %s,
                   completed_on = %s,
                   performed_by = coalesce(%s, performed_by),
                   notes = coalesce(%s, notes)
             where id = %s
            returning *
        """, (status, done_on, body.get("performed_by"), body.get("notes"), mid)).fetchone()
    if not row:
        raise HTTPException(404, "maintenance record not found")
    return db._plain(row)
