"""Streamlined Block Specific Operational Plan (Annex M / BSOP) & After Action Review."""
from datetime import date, datetime, timezone
import io
import re
from fastapi import APIRouter, Body, Depends, HTTPException
from fastapi.responses import Response
import auth
import db

router = APIRouter()

BSOP_FIELDS = [
    ("planners", "1. Fire Planner(s)", "Names, date completed", "text"),
    ("block_name", "2. Block # or Name", "Burn block identifier or name", "text"),
    ("block_location", "3. Block Location", "Training area, range, Lat/Lon, UTM", "text"),
    ("area", "4. Gross & Scheduled Area", "Gross area and ignition unit breakdown (ha)", "text"),
    ("detailed_map", "5. Include Detailed Map", "Travel & escape routes, safe zones, ignition & control lines, water sources, values, concerns", "textarea"),
    ("fuel_assessment", "6. Fuel Assessment", "Fuel type, loading, snags, previous treatments, etc.", "textarea"),
    ("values_at_risk", "7. On-Site Values at Risk", "Com poles, bridges, buildings, portable latrines, residences nearby, etc.", "textarea"),
    ("areas_of_concern", "8. Areas of Concern – Potential Escape Areas", "Corners or sharp bends along control lines, abundance of fine fuel along the line, snags", "textarea"),
    ("smoke_sensitive", "9. Smoke Sensitive Areas Downwind", "Airport, hospital, highways, communities, cantonment", "textarea"),
    ("wind_direction", "10. Best Wind Direction – Wind Directions to Avoid", "Prescribed wind range and NO-GO wind directions", "textarea"),
    ("slope_aspect", "11. Slope and Aspect Concerns", "Elevation relief, steep slopes, dominant aspects", "textarea"),
    ("resources_required", "12. Resources Required", "Manpower and equipment, ignition and suppression", "textarea"),
    ("water_sources", "13. Local Water Sources", "Fire suppression wells, fill points, distances", "textarea"),
    ("wildlife_sar", "14. Wildlife and/or Species at Risk Concerns", "Critical habitat, migratory bird window (May 15 – Aug 15), sensitive sites", "textarea"),
    ("pre_ignition", "15. Pre-Ignition Measures to Secure Breaks", "Dozer lines, discing, mowing, foam, wetlines, water application", "textarea"),
    ("ignition_plan", "16. Ignition Plan", "Start, end, sequence, review Ignition SOPs, utilize minimal personnel, hand torches vs ATV vs aerial", "textarea"),
    ("holding_suppression", "17. Holding / Suppression Plans", "Type of suppression – direct/indirect, backup resources", "textarea"),
    ("hazards_crew", "18. Hazards to Crew", "UXO, smoke on roads, snags, heat stress, power lines", "textarea"),
    ("escape_safe_zones", "19. Predetermined Escape Routes and Safe Zones", "Identify on map", "textarea"),
    ("secondary_control", "20. Predetermined Secondary Control Lines", "Outside the block (contingency lines & fallback fireguards)", "textarea"),
    ("fire_behaviour_runs", "21. Fire Behaviour Runs", "Required / not required, attached yes/no, FBP / Behave / Fireline", "textarea"),
    ("recommendations", "22. Recommendations to Enhance Control Lines / Fire Roads for Future Burns", "Future improvements to access or firebreaks", "textarea"),
    ("general_remarks", "23. General Remarks", "Additional operational notes", "textarea"),
    ("site_pictures_note", "24. Site Pictures", "Notes on attached Predominant Fuel Type and Values at Risk photos", "text"),
]

AAR_FIELDS = [
    ("uxo", "Were any UXO encountered, any cook-off? How many, where?"),
    ("accidents", "Were there any accidents and/or incidents?"),
    ("per_plan", "Was the burn conducted as per the plan?"),
    ("objectives_met", "Were objectives met?"),
    ("slop_overs", "Any slop-overs, what were the consequences / effects?"),
    ("deviations", "Were there deviations; have they been recorded?"),
    ("safe_manner", "Was the burn conducted in a safe manner?"),
    ("sops_followed", "Were all SOPs followed (PPE, Ignition)?"),
    ("equipment_failures", "Any equipment failures or malfunctions?"),
    ("improvements", "Any problems encountered / recommended improvements?"),
    ("weather_actual", "Weather as forecasted compared to actual?"),
]

_ensured = False


def _ensure_table():
    global _ensured
    if _ensured:
        return
    with db.tx() as c:
        c.execute("""
            create table if not exists plans.bsop (
              plan_id    int primary key references plans.plan on delete cascade,
              data       jsonb not null default '{}',
              aar        jsonb not null default '{}',
              status     text not null default 'draft',
              updated_at timestamptz not null default now(),
              updated_by text
            )
        """)
    _ensured = True


def _safe_all(sql, params=()):
    try:
        return [db._plain(r) for r in db.all(sql, params)]
    except Exception:
        return []


def _autofill(pid: int, user: dict) -> dict:
    p = db.one("select * from plans.plan where id = %s", (pid,))
    if not p:
        raise HTTPException(404, "plan not found")
    p = db._plain(p)
    k_ts = p.get("as_of") or datetime.now(timezone.utc)
    els = {r["code"]: db._plain(r["content"] or {}) for r in _safe_all("select code, content from plans.element where plan_id = %s", (pid,))}
    e4 = els.get("4", {})
    e7 = els.get("7", {})
    e11 = els.get("11", {})
    e13 = els.get("13", {})
    e15 = els.get("15", {})
    e16 = els.get("16", {})
    e17 = els.get("17", {})
    e19 = els.get("19", {})

    feats = _safe_all("""
        select id, kind, label, variant_id, props,
               round((ST_Area(geom::geography)/10000)::numeric, 1) as area_ha,
               round(ST_Length(geom::geography)::numeric) as length_m
        from plans.feature where plan_id = %s order by kind, label
    """, (pid,))
    by_kind = {}
    for f in feats:
        by_kind.setdefault(f["kind"], []).append(f)

    c = db.one("""
        with u as (select ST_Centroid(ST_Union(geom)) g from plans.feature where plan_id = %s and kind = 'burn_unit')
        select ST_Y(g) lat, ST_X(g) lon, ST_X(ST_Transform(g, 3158)) e, ST_Y(ST_Transform(g, 3158)) n,
               round((ST_Area((select ST_Union(geom) from plans.feature where plan_id = %s and kind = 'burn_unit')::geography)/10000)::numeric, 1) area_ha
        from u where g is not null
    """, (pid, pid))

    # Fuels inside burn unit
    fuels = _safe_all("""
        with k as (select %s::timestamptz t),
        u as (select ST_Union(geom) g from plans.feature where plan_id = %s and kind = 'burn_unit'),
        f as (
          select fc.fuel_class, ST_MakeValid(ST_Intersection(fc.geom, u.g)) as geom, fc.row_id
          from fuels.fuel_class fc, k, u
          where u.g is not null and fc.recorded @> k.t and fc.valid @> k.t
            and fc.geom && u.g and ST_Intersects(fc.geom, u.g)
        ),
        ranked as (
          select f1.fuel_class,
                 ST_Difference(f1.geom, coalesce((
                   select ST_Union(f2.geom) from f f2
                   where f2.row_id <> f1.row_id and ST_Area(f2.geom) < ST_Area(f1.geom)
                     and f1.geom && f2.geom and ST_Intersects(f1.geom, f2.geom)
                 ), ST_SetSRID('GEOMETRYCOLLECTION EMPTY'::geometry, 4326))) g
          from f f1
        )
        select fuel_class, round((sum(ST_Area(ranked.g::geography))/10000)::numeric, 1) as ha
        from ranked group by fuel_class order by ha desc nulls last
    """, (k_ts, pid))

    # Nearby fire suppression wells (excluding MCE non-well water)
    wells = []
    receptors = []
    if c:
        wells = _safe_all("""
            with u as (select ST_SetSRID(ST_MakePoint(%s, %s), 4326) g)
            select w.name, w.kind, round((ST_Distance(w.geom::geography, u.g::geography)/1000)::numeric, 1) as km
            from ops.water_source w, u
            where w.recorded @> %s::timestamptz and w.valid @> %s::timestamptz
              and coalesce(w.change_note, '') not like '%%[MCE_%%'
              and coalesce(w.seasonal_note, '') not like '%%[MCE_%%'
              and ST_DWithin(w.geom::geography, u.g::geography, 15000)
            order by km limit 10
        """, (c["lon"], c["lat"], k_ts, k_ts))
        receptors = _safe_all("""
            with u as (select ST_SetSRID(ST_MakePoint(%s, %s), 4326) g)
            select r.name, r.sensitivity,
                   round((ST_Distance(r.geom::geography, u.g::geography)/1000)::numeric, 1) as km,
                   round(degrees(ST_Azimuth(u.g, r.geom))::numeric) as bearing
            from smoke.receptor r, u
            where r.recorded @> %s::timestamptz and r.valid @> %s::timestamptz
              and ST_DWithin(r.geom::geography, u.g::geography, 30000)
            order by km limit 8
        """, (c["lon"], c["lat"], k_ts, k_ts))

    # Critical habitat & infra intersecting burn unit + contingency
    ch_rows = _safe_all("""
        with u as (select ST_Union(geom) g from plans.feature where plan_id = %s and kind in ('burn_unit', 'contingency_area'))
        select distinct ch.species, ch.status
        from habitat.critical_habitat ch, u
        where u.g is not null and ch.recorded @> %s::timestamptz and ch.valid @> %s::timestamptz
          and ch.geom && u.g and ST_Intersects(ch.geom, u.g)
    """, (pid, k_ts, k_ts))
    infra_rows = _safe_all("""
        with u as (select ST_Union(geom) g from plans.feature where plan_id = %s and kind in ('burn_unit', 'contingency_area'))
        select distinct i.name, i.kind, i.vulnerability
        from infra.asset i, u
        where u.g is not null and i.recorded @> %s::timestamptz and i.valid @> %s::timestamptz
          and i.geom && u.g and ST_Intersects(i.geom, u.g)
    """, (pid, k_ts, k_ts))

    variants = _safe_all("select name, wind_dir_min, wind_dir_max, description, firing_sequence from plans.ignition_variant where plan_id = %s order by id", (pid,))
    rx = _safe_all("select param, low, high, note from plans.prescription_param where plan_id = %s order by id", (pid,))
    prep_rows = _safe_all("select title, kind, width_m, spec, status from plans.prep_task where plan_id = %s order by id", (pid,))

    # Build clean pre-fill strings
    who_name = user.get("display_name") or user["username"]
    loc_parts = [e4.get("range_area") or p.get("admin_unit") or "CFB Shilo RTA"]
    if c:
        loc_parts.append(f"{c['lat']:.5f}° N, {abs(c['lon']):.5f}° W · UTM 14U {c['e']:.0f} E {c['n']:.0f} N")
    iu_list = by_kind.get("ignition_unit", [])
    area_txt = f"{c['area_ha']} ha gross" if c and c.get("area_ha") is not None else "—"
    if iu_list:
        area_txt += " · Ignition units: " + ", ".join(f"{u.get('label') or 'Unit'} ({u.get('area_ha') or 0} ha)" for u in iu_list)

    map_items = []
    for k, lbl in [("ignition_unit", "ignition units"), ("firing_line", "firing lines"), ("holding_line", "holding lines"),
                   ("contingency_line", "contingency lines"), ("escape_route", "escape routes"), ("safety_zone", "safety zones")]:
        if by_kind.get(k):
            map_items.append(f"{len(by_kind[k])} {lbl}")
    detailed_map = "Appendix A 11×17 Map Pack attached (Vicinity, Ignition, Unit maps, Contingency/Water, Fuels, Values, Smoke)." + (f" Drawn on map: {', '.join(map_items)}." if map_items else "")

    fuel_txt = "; ".join(f"{str(f['fuel_class']).replace('_', ' ')} ({f['ha']} ha)" for f in fuels if (f.get("ha") or 0) > 0)
    if e4.get("fuels_notes"):
        fuel_txt = (fuel_txt + "\n" if fuel_txt else "") + e4["fuels_notes"]

    val_parts = [f"{i.get('name') or i.get('kind')} ({i.get('vulnerability') or 'low'})" for i in infra_rows]
    val_txt = ", ".join(val_parts)
    if e4.get("values_notes"):
        val_txt = (val_txt + "\n" if val_txt else "") + e4["values_notes"]

    crit = e16.get("critical") or []
    concern_txt = "\n".join(f"• {x.get('where', '')}: {x.get('concern', '')} — {x.get('action', '')}".strip(" :-") for x in crit if any(x.values()))

    smoke_txt = "\n".join(f"• {r['name']} ({r.get('sensitivity') or 'mod'}) — {r['km']} km @ {r['bearing']}°" for r in receptors)
    if e19.get("impacts"):
        smoke_txt = (smoke_txt + "\n" if smoke_txt else "") + e19["impacts"]

    wd = next((x for x in rx if x["param"] == "wind_dir_deg"), None)
    ws = next((x for x in rx if x["param"] == "wind_kmh"), None)
    wind_parts = []
    if variants:
        wind_parts.append("Variants: " + "; ".join(f"{v['name']} ({v['wind_dir_min']}–{v['wind_dir_max']}°)" for v in variants))
    elif wd:
        wind_parts.append(f"Best wind: {wd.get('low', '')}–{wd.get('high', '')}°")
    if ws:
        wind_parts.append(f"Wind speed: {ws.get('low', '')}–{ws.get('high', '')} km/h")
    if e19.get("transport"):
        wind_parts.append(f"Transport: {e19['transport']}")
    wind_txt = "\n".join(wind_parts)

    slope_parts = []
    if e4.get("elev_min") is not None or e4.get("elev_max") is not None:
        slope_parts.append(f"Elevation: {e4.get('elev_min', '—')}–{e4.get('elev_max', '—')} m")
    if e4.get("slope"):
        slope_parts.append(f"Slope: {e4['slope']}%")
    if e4.get("aspect"):
        slope_parts.append("Aspects: " + ", ".join(e4["aspect"]))
    if e4.get("topography"):
        slope_parts.append(e4["topography"])
    slope_txt = " · ".join(slope_parts[:3]) + (f"\n{e4['topography']}" if e4.get("topography") else "")

    pos_txt = ", ".join(f"{r.get('qty') or 1}× {r.get('position')}{' (' + r['name'] + ')' if r.get('name') else ''}" for r in (e11.get("positions") or []) if r.get("position"))
    eq_txt = ", ".join(f"{r.get('qty') or 1}× {r.get('type')}" for r in (e11.get("equipment") or []) if r.get("type"))
    res_txt = "\n".join(x for x in [f"Positions: {pos_txt}" if pos_txt else "", f"Equipment: {eq_txt}" if eq_txt else ""] if x)

    water_txt = "\n".join(f"• {w['name']} — {w['km']} km" for w in wells)

    wild_parts = [f"Critical habitat: {', '.join(sorted({x['species'] for x in ch_rows if x.get('species')}))}"] if ch_rows else []
    wild_parts.append("Migratory Birds Convention Act (MBCA): No prescribed ignition May 15 – Aug 15.")
    wild_txt = "\n".join(wild_parts)

    prep_parts = [f"• {t['title']} ({t.get('kind', '')}{', ' + str(t['width_m']) + ' m' if t.get('width_m') else ''}) [{t.get('status', '')}]" for t in prep_rows]
    wet_lines = [f for f in by_kind.get("firing_line", []) if (f.get("props") or {}).get("paired_wetline")]
    if wet_lines:
        prep_parts.append(f"• Paired wetlines required along {len(wet_lines)} firing line(s): " + ", ".join(f.get("label") or "Line" for f in wet_lines))
    prep_txt = "\n".join(prep_parts)

    flines = sorted(by_kind.get("firing_line", []), key=lambda f: (int((f.get("props") or {}).get("seq") or 999), f.get("label") or ""))
    ign_parts = []
    if flines:
        for idx, fl in enumerate(flines, 1):
            pr = fl.get("props") or {}
            seq = pr.get("seq") or idx
            ft = (pr.get("fire_type") or "strip_head").replace("_", " ")
            wet = " [pair wetline]" if pr.get("paired_wetline") else ""
            ign_parts.append(f"{seq}. {fl.get('label') or f'Line {seq}'} — {ft}{wet} ({int(fl.get('length_m') or 0)} m)")
    elif variants and variants[0].get("firing_sequence"):
        ign_parts = [f"{i}. {s.get('step', s) if isinstance(s, dict) else s}" for i, s in enumerate(variants[0]["firing_sequence"], 1)]
    if e15.get("devices"):
        ign_parts.append("Devices: " + ", ".join(e15["devices"]))
    if e15.get("notes"):
        ign_parts.append(e15["notes"])
    ign_txt = "\n".join(ign_parts)

    hold_parts = [e16.get("procedures") or ""]
    if e17.get("resources"):
        hold_parts.append("Contingency resources: " + ", ".join(f"{r.get('resource')}{' (' + str(r['response_min']) + ' min)' if r.get('response_min') else ''}" for r in e17["resources"] if r.get("resource")))
    hold_txt = "\n".join(x for x in hold_parts if x)

    haz_txt = "\n".join(f"• {h.get('hazard', '')}: {h.get('mitigation', '')}".strip(" :") for h in (e13.get("hazards") or []) if h.get("hazard"))

    esc_parts = []
    if by_kind.get("escape_route"):
        esc_parts.append("Escape routes: " + ", ".join(f.get("label") or "Route" for f in by_kind["escape_route"]))
    if by_kind.get("safety_zone"):
        esc_parts.append("Safety zones: " + ", ".join(f.get("label") or "SZ" for f in by_kind["safety_zone"]))
    esc_txt = "\n".join(esc_parts)

    sec_parts = []
    if by_kind.get("contingency_line"):
        sec_parts.append("Contingency lines: " + ", ".join(f"{f.get('label') or 'Line'} ({int(f.get('length_m') or 0)} m)" for f in by_kind["contingency_line"]))
    if by_kind.get("contingency_area"):
        sec_parts.append("Contingency area: " + ", ".join(f"{f.get('label') or 'Zone'} ({f.get('area_ha') or 0} ha)" for f in by_kind["contingency_area"]))
    sec_txt = "\n".join(sec_parts)

    fb_txt = " · ".join(x for x in [e7.get("model") or "", f"Run ref: {e7['run_ref']}" if e7.get("run_ref") else ""] if x)

    return {
        "planners": f"{who_name}, {date.today().isoformat()}",
        "block_name": p["name"],
        "block_location": " · ".join(loc_parts),
        "area": area_txt,
        "detailed_map": detailed_map,
        "fuel_assessment": fuel_txt,
        "values_at_risk": val_txt,
        "areas_of_concern": concern_txt,
        "smoke_sensitive": smoke_txt,
        "wind_direction": wind_txt,
        "slope_aspect": slope_txt,
        "resources_required": res_txt,
        "water_sources": water_txt,
        "wildlife_sar": wild_txt,
        "pre_ignition": prep_txt,
        "ignition_plan": ign_txt,
        "holding_suppression": hold_txt,
        "hazards_crew": haz_txt,
        "escape_safe_zones": esc_txt,
        "secondary_control": sec_txt,
        "fire_behaviour_runs": fb_txt,
        "recommendations": "",
        "general_remarks": "",
        "site_pictures_note": "See attached site visit photos (Predominant Fuel Type & Values at Risk).",
    }


@router.get("/api/plans/{pid}/bsop")
def bsop_get(pid: int, user=Depends(auth.current_user)):
    _ensure_table()
    row = db.one("select data, aar, status, updated_at, updated_by from plans.bsop where plan_id = %s", (pid,))
    suggestions = _autofill(pid, user)
    photos = _safe_all("""
        select m.id::text as id, m.record_id::text as record_id, m.taken_at, m.heading_deg,
               r.kind as record_kind,
               coalesce(r.data->'media_captions'->>m.id::text, r.text, '') as caption,
               coalesce(r.data->'media_tags'->m.id::text, r.data->'tags', '[]'::jsonb) as tags,
               v.kind as visit_kind, v.plan_id, v.started_at
        from field.media m
        join field.record r on r.id = m.record_id
        join field.visit v on v.id = r.visit_id
        where v.plan_id in (select plans.lineage(%s))
        order by m.taken_at desc nulls last, v.started_at desc limit 60
    """, (pid,))
    plans = _safe_all("select id, name, status from plans.plan where status <> 'cancelled' order by updated_at desc limit 100")
    return {
        "fields": [{"key": k, "label": l, "hint": h, "type": t} for k, l, h, t in BSOP_FIELDS],
        "aar_fields": [{"key": k, "label": l} for k, l in AAR_FIELDS],
        "data": db._plain(row["data"]) if row else {},
        "aar": db._plain(row["aar"]) if row else {},
        "status": row["status"] if row else "empty",
        "updated_at": row["updated_at"].isoformat() if row and row.get("updated_at") else None,
        "updated_by": row["updated_by"] if row else None,
        "suggestions": suggestions,
        "photos": photos,
        "plans": plans,
    }


@router.put("/api/plans/{pid}/bsop")
def bsop_put(pid: int, body: dict = Body(...), user=Depends(auth.require("planner"))):
    _ensure_table()
    p = db.one("select id, status from plans.plan where id = %s", (pid,))
    if not p:
        raise HTTPException(404, "plan not found")
    cur = db.one("select data, aar, status from plans.bsop where plan_id = %s", (pid,))
    locked = p["status"] in ("approved", "implemented", "closed")
    data = (cur["data"] if cur else {}) if locked else (body.get("data") if "data" in body else (cur["data"] if cur else {}))
    aar = body.get("aar") if "aar" in body else (cur["aar"] if cur else {})
    status = (cur["status"] if cur else "complete") if locked else (body.get("status") or "draft")
    who = user.get("display_name") or user["username"]
    with db.tx() as c:
        c.execute("""
            insert into plans.bsop (plan_id, data, aar, status, updated_at, updated_by)
            values (%s, %s, %s, %s, now(), %s)
            on conflict (plan_id) do update
              set data = excluded.data, aar = excluded.aar, status = excluded.status,
                  updated_at = now(), updated_by = excluded.updated_by
        """, (pid, db.jsonb(data), db.jsonb(aar), status, who))
    return {"ok": True, "updated_by": who}


@router.get("/api/plans/{pid}/bsop.docx")
def bsop_docx(pid: int, user=Depends(auth.current_user)):
    """Export Annex M — Block Specific Operational Plan & After Action Review as a Word document."""
    from docx import Document
    from docx.shared import Inches, Pt, RGBColor
    from docx.enum.table import WD_TABLE_ALIGNMENT
    from docx.enum.text import WD_ALIGN_PARAGRAPH

    _ensure_table()
    p = db.one("select * from plans.plan where id = %s", (pid,))
    if not p:
        raise HTTPException(404, "plan not found")
    row = db.one("select data, aar from plans.bsop where plan_id = %s", (pid,))
    sugg = _autofill(pid, user)
    data = {**sugg, **(db._plain(row["data"]) if row and row.get("data") else {})}
    aar = db._plain(row["aar"]) if row and row.get("aar") else {}

    doc = Document()
    for sec in doc.sections:
        sec.top_margin = Inches(0.65)
        sec.bottom_margin = Inches(0.65)
        sec.left_margin = Inches(0.75)
        sec.right_margin = Inches(0.75)
        hdr = sec.header.paragraphs[0]
        r = hdr.add_run(f"{(p.get('admin_unit') or 'CFB SHILO').upper()} WILDLAND FIRE HAZARD REDUCTION BURN PLAN          ANNEX M")
        r.font.size = Pt(8.5)
        r.font.italic = True
        r.font.color.rgb = RGBColor(0x66, 0x66, 0x66)

    # Page 1-3: Block Specific Operational Plan
    title = doc.add_paragraph()
    tr = title.add_run("Block Specific Operational Plan")
    tr.font.size = Pt(18)
    tr.font.bold = True
    tr.font.color.rgb = RGBColor(0xA6, 0x4D, 0x1A)

    tbl = doc.add_table(rows=len(BSOP_FIELDS), cols=2)
    tbl.style = "Table Grid"
    tbl.alignment = WD_TABLE_ALIGNMENT.CENTER
    for idx, (key, label, hint, _) in enumerate(BSOP_FIELDS):
        c0, c1 = tbl.rows[idx].cells
        c0.width = Inches(2.2)
        c1.width = Inches(4.8)
        p0 = c0.paragraphs[0]
        p0.alignment = WD_ALIGN_PARAGRAPH.RIGHT
        r0 = p0.add_run(label)
        r0.bold = True
        r0.font.size = Pt(9.5)
        val = (data.get(key) or "").strip()
        p1 = c1.paragraphs[0]
        if val:
            r1 = p1.add_run(val)
            r1.font.size = Pt(9.5)
        else:
            r1 = p1.add_run(hint)
            r1.italic = True
            r1.font.size = Pt(8.5)
            r1.font.color.rgb = RGBColor(0x99, 0x99, 0x99)

    # Site pictures frames (embed all selected site visit photos in 2-column rows)
    import field as field_mod
    fuel_ids = list(data.get("fuel_photos") or [])
    val_ids = list(data.get("values_photos") or [])
    media_ids = list({*fuel_ids, *val_ids})
    media_map = {}
    if media_ids:
        for mr in _safe_all(
            "select m.id::text as id, m.filename, m.heading_deg, "
            "coalesce(r.data->'media_captions'->>m.id::text, r.text, r.kind) as caption "
            "from field.media m join field.record r on r.id = m.record_id "
            "where m.id::text = any(%s)",
            (media_ids,),
        ):
            media_map[mr["id"]] = mr

    for heading, ids in (("Predominant Fuel Type", fuel_ids), ("Values at Risk", val_ids)):
        hp = doc.add_paragraph()
        hp.paragraph_format.space_before = Pt(10)
        hr = hp.add_run(heading)
        hr.bold = True
        hr.font.size = Pt(10)
        n_rows = max(1, (len(ids) + 1) // 2)
        ptbl = doc.add_table(rows=n_rows, cols=2)
        ptbl.style = "Table Grid"
        for idx in range(n_rows * 2):
            cell = ptbl.rows[idx // 2].cells[idx % 2]
            cell.width = Inches(3.4)
            mid = ids[idx] if idx < len(ids) else None
            info = media_map.get(mid) if mid else None
            img_path = (field_mod.MEDIA / info["filename"]) if info and info.get("filename") else None
            if img_path and img_path.exists():
                pimg = cell.paragraphs[0]
                pimg.alignment = WD_ALIGN_PARAGRAPH.CENTER
                pimg.add_run().add_picture(str(img_path), width=Inches(3.15))
                cap = (info.get("caption") or "").strip()
                if info.get("heading_deg") is not None:
                    cap = f"{cap} (facing {round(float(info['heading_deg']))}°)".strip()
                if cap:
                    pc = cell.add_paragraph(cap)
                    pc.alignment = WD_ALIGN_PARAGRAPH.CENTER
                    if pc.runs:
                        pc.runs[0].font.size = Pt(8.5)
                        pc.runs[0].italic = True
            else:
                cell.paragraphs[0].add_run("\n\n\n\n\n")

    # Page 4: After Action Review
    doc.add_page_break()
    atitle = doc.add_paragraph()
    ar = atitle.add_run("After Action Review")
    ar.font.size = Pt(18)
    ar.font.bold = True
    ar.font.color.rgb = RGBColor(0xA6, 0x4D, 0x1A)

    atbl = doc.add_table(rows=1 + len(AAR_FIELDS), cols=2)
    atbl.style = "Table Grid"
    atbl.rows[0].cells[0].paragraphs[0].add_run(f"Date: {aar.get('date') or ''}").bold = True
    atbl.rows[0].cells[1].paragraphs[0].add_run(f"Completed by: {aar.get('completed_by') or ''}").bold = True
    for i, (key, q) in enumerate(AAR_FIELDS, 1):
        row_cells = atbl.rows[i].cells
        merged = row_cells[0].merge(row_cells[1])
        pq = merged.paragraphs[0]
        rq = pq.add_run(q)
        rq.bold = True
        rq.font.size = Pt(9.5)
        ans = (aar.get(key) or "").strip()
        pa = merged.add_paragraph(ans if ans else "\n")
        if pa.runs:
            pa.runs[0].font.size = Pt(9.5)

    buf = io.BytesIO()
    doc.save(buf)
    slug = re.sub(r"[^a-zA-Z0-9_-]+", "_", p["name"] or f"plan_{pid}").strip("_") or f"plan_{pid}"
    return Response(
        buf.getvalue(),
        media_type="application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        headers={"Content-Disposition": f'attachment; filename="{slug}_BSOP_Annex_M.docx"'},
    )
