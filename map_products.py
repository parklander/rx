"""PMS 484-1 Appendix A Map Products: data pack endpoint and print-ready 11x17 map studio."""
from datetime import datetime, timezone
from pathlib import Path
from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import FileResponse
import auth
import db

router = APIRouter()
ROOT = Path(__file__).resolve().parent


@router.get("/maps")
@router.get("/maps/{rest:path}")
def maps_page(rest: str = ""):
    return FileResponse(ROOT / "static" / "maps.html")


def _safe_query(sql: str, params=()):
    try:
        return [db._plain(r) for r in db.all(sql, params)]
    except Exception:
        return []


def _state_layer_utm(table: str, cols: str, cx: float, cy: float, radius_m: float, k_ts,
                     simplify_m: float = 0, extra_where: str = "", limit: int = 800,
                     generalize_m: float = 0):
    """Query a bitemporal state layer within radius_m of (cx, cy) in EPSG:32614, returning UTM GeoJSON."""
    gexpr = "ST_Transform(geom, 32614)"
    if generalize_m > 0:
        gexpr = f"ST_Buffer(ST_SnapToGrid(ST_Centroid({gexpr}), {generalize_m}), {generalize_m * 1.15}, 12)"
    elif simplify_m > 0:
        gexpr = f"ST_SimplifyPreserveTopology({gexpr}, {simplify_m})"
    where = [
        "recorded @> %s::timestamptz",
        "valid @> %s::timestamptz",
        "ST_Transform(geom, 32614) && ST_Expand(ST_SetSRID(ST_MakePoint(%s, %s), 32614), %s)",
    ]
    if extra_where:
        where.append(extra_where)
    sql = f"""select {cols}, ST_AsGeoJSON({gexpr}, 1)::json as gj
              from {table}
              where {' and '.join(where)}
              limit {limit}"""
    return _safe_query(sql, (k_ts, k_ts, cx, cy, radius_m))


def _event_layer_utm(table: str, cols: str, cx: float, cy: float, radius_m: float,
                     simplify_m: float = 0, limit: int = 400, generalize_m: float = 0):
    gexpr = "ST_Transform(geom, 32614)"
    if generalize_m > 0:
        gexpr = f"ST_SnapToGrid(ST_Centroid({gexpr}), {generalize_m})"
    elif simplify_m > 0:
        gexpr = f"ST_SimplifyPreserveTopology({gexpr}, {simplify_m})"
    sql = f"""select {cols}, ST_AsGeoJSON({gexpr}, 1)::json as gj
              from {table}
              where ST_Transform(geom, 32614) && ST_Expand(ST_SetSRID(ST_MakePoint(%s, %s), 32614), %s)
              limit {limit}"""
    return _safe_query(sql, (cx, cy, radius_m))


@router.get("/api/plans/{pid}/map-pack")
def plan_map_pack(pid: int, user=Depends(auth.current_user)):
    p = db.one("select * from plans.plan where id = %s", (pid,))
    if not p:
        raise HTTPException(404, "plan not found")
    p = db._plain(p)
    k_ts = p.get("as_of") or datetime.now(timezone.utc)
    can_sensitive = auth.ROLES.index(user["role"]) >= 1

    els = {
        r["code"]: db._plain(r["content"] or {})
        for r in db.all("select code, content from plans.element where plan_id = %s", (pid,))
    }
    prescription = [
        db._plain(r)
        for r in db.all("select param, low, high, note from plans.prescription_param where plan_id = %s order by id", (pid,))
    ]
    variants = [
        db._plain(r)
        for r in db.all("select id, name, wind_dir_min, wind_dir_max, description, firing_sequence from plans.ignition_variant where plan_id = %s order by id", (pid,))
    ]
    signatures = [
        db._plain(r)
        for r in db.all("select role, name, qualification, signed_at from plans.signature where plan_id = %s order by id", (pid,))
    ]

    # Plan features in UTM 14N (EPSG:32614)
    features = [
        db._plain(r)
        for r in db.all("""
            select id, kind, label, variant_id, props,
                   round((ST_Area(geom::geography)/10000)::numeric, 2) as area_ha,
                   round(ST_Length(geom::geography)::numeric) as length_m,
                   ST_AsGeoJSON(ST_Transform(geom, 32614), 1)::json as gj
            from plans.feature where plan_id = %s order by kind, label
        """, (pid,))
    ]

    # Centroid & bounding box of burn unit (or all plan features as fallback)
    geom_info = db.one("""
        with u as (
          select coalesce(
            (select ST_Union(geom) from plans.feature where plan_id = %s and kind = 'burn_unit'),
            (select ST_Union(geom) from plans.feature where plan_id = %s)
          ) g
        ),
        u_utm as (select ST_Transform(g, 32614) gu, g from u where g is not null)
        select ST_Y(ST_Centroid(g)) lat, ST_X(ST_Centroid(g)) lon,
               ST_X(ST_Centroid(gu)) e, ST_Y(ST_Centroid(gu)) n,
               ST_XMin(gu) min_e, ST_YMin(gu) min_n, ST_XMax(gu) max_e, ST_YMax(gu) max_n,
               round((ST_Area((select ST_Union(geom) from plans.feature where plan_id = %s and kind = 'burn_unit')::geography)/10000)::numeric, 1) area_ha
        from u_utm
    """, (pid, pid, pid))

    if geom_info:
        cx, cy = float(geom_info["e"]), float(geom_info["n"])
        bbox_unit = [float(geom_info["min_e"]), float(geom_info["min_n"]),
                     float(geom_info["max_e"]), float(geom_info["max_n"])]
        centroid = {
            "lat": round(float(geom_info["lat"]), 5),
            "lon": round(float(geom_info["lon"]), 5),
            "e": round(cx, 1),
            "n": round(cy, 1),
            "utm": f"14U {cx:.0f} E {cy:.0f} N",
        }
        area_ha = float(geom_info["area_ha"]) if geom_info["area_ha"] is not None else 0.0
    else:
        # Default CFB Shilo centroid if plan has no geometry yet
        cx, cy = 454000.0, 5517000.0
        bbox_unit = [cx - 800, cy - 600, cx + 800, cy + 600]
        centroid = None
        area_ha = 0.0

    unit_span = max(bbox_unit[2] - bbox_unit[0], bbox_unit[3] - bbox_unit[1], 800.0)
    local_r = max(1400.0, unit_span * 1.15)

    # Fuel breakdown inside burn unit
    fuels_summary = _safe_query("""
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
        select fuel_class,
               round((sum(ST_Area(ranked.g::geography))/10000)::numeric, 1) as unit_ha
        from ranked
        group by fuel_class order by unit_ha desc nulls last
    """, (k_ts, pid))

    # Smoke receptors within 30 km in UTM 14N
    receptors = _safe_query("""
        with u as (select ST_Transform(ST_SetSRID(ST_MakePoint(%s, %s), 32614), 4326) g)
        select r.name, r.kind, r.sensitivity,
               round((ST_Distance(r.geom::geography, u.g::geography)/1000)::numeric, 1) km,
               round(degrees(ST_Azimuth(u.g, r.geom))::numeric) bearing,
               round(ST_X(ST_Transform(r.geom, 32614))::numeric, 1) e,
               round(ST_Y(ST_Transform(r.geom, 32614))::numeric, 1) n
        from smoke.receptor r, u
        where r.recorded @> %s::timestamptz and r.valid @> %s::timestamptz
          and ST_DWithin(r.geom::geography, u.g::geography, 30000)
        order by km
    """, (cx, cy, k_ts, k_ts))

    # Spatial layers in UTM 14N
    layers = {
        "roads": _state_layer_utm("ops.road", "name, road_class", cx, cy, local_r, k_ts, simplify_m=2, limit=600),
        "fireguards": _state_layer_utm("ops.fireguard", "name, width_m", cx, cy, local_r, k_ts, simplify_m=2, limit=400),
        "water": _state_layer_utm("ops.water_source", "name, kind", cx, cy, local_r, k_ts, limit=200),
        "restricted": _state_layer_utm("ops.restricted_area", "name, kind", cx, cy, local_r, k_ts, simplify_m=5, limit=200),
        "bivouac": _state_layer_utm("ops.bivouac", "name", cx, cy, local_r, k_ts, limit=100),
        "infra": _state_layer_utm("infra.asset", "name, kind, vulnerability", cx, cy, local_r, k_ts, limit=300),
        "electric": _state_layer_utm("utilities.electric", "name, placement, status, vulnerability", cx, cy, local_r, k_ts, simplify_m=2, limit=400),
        "fuels": _state_layer_utm("fuels.fuel_class", "fuel_class", cx, cy, local_r, k_ts, simplify_m=4, limit=600),
        "treatments": _event_layer_utm("fuels.treatment", "kind, occurred_on, note", cx, cy, local_r, simplify_m=4, limit=150),
        "plots": _event_layer_utm("fuels.plot", "plot_code, fuel_class, curing_pct, load_kg_m2, sampled_on", cx, cy, local_r, limit=150),
        "test_fires": _event_layer_utm("fuels.test_fire", "occurred_at, fuel_class, result, spread_note", cx, cy, local_r, limit=100),
        "critical_habitat": _state_layer_utm("habitat.critical_habitat", "species, status", cx, cy, local_r, k_ts, simplify_m=10, limit=200),
        # Generalize sensitive features for print copies (per PMS 484 handling note)
        "sensitive": _state_layer_utm("habitat.sensitive_feature", "kind, name", cx, cy, local_r, k_ts, generalize_m=150, limit=150) if can_sensitive else [],
        "observations": _event_layer_utm("habitat.observation", "species, kind, observed_on", cx, cy, local_r, generalize_m=80, limit=150) if can_sensitive else [],
        # Broader vicinity extent (10 km radius)
        "vicinity_roads": _state_layer_utm("ops.road", "name, road_class", cx, cy, 10000, k_ts, simplify_m=20, limit=800),
        "vicinity_restricted": _state_layer_utm("ops.restricted_area", "name, kind", cx, cy, 12000, k_ts, simplify_m=30, limit=200),
        "vicinity_infra": _state_layer_utm("infra.asset", "name, kind, vulnerability", cx, cy, 10000, k_ts, extra_where="vulnerability = 'high'", limit=120),
        "vicinity_bivouac": _state_layer_utm("ops.bivouac", "name", cx, cy, 10000, k_ts, limit=80),
        # Broad smoke extent (24 km radius)
        "smoke_roads": _state_layer_utm("ops.road", "name, road_class", cx, cy, 24000, k_ts, simplify_m=45, extra_where="road_class in ('highway', 'primary', 'provincial')", limit=500),
        "smoke_restricted": _state_layer_utm("ops.restricted_area", "name, kind", cx, cy, 24000, k_ts, simplify_m=60, limit=200),
    }

    return {
        "plan": {
            "id": p["id"],
            "name": p["name"],
            "unit_name": p.get("unit_name"),
            "admin_unit": p.get("admin_unit") or "CFB Shilo RTA",
            "planned_window": p.get("planned_window"),
            "complexity": p.get("complexity"),
            "min_burn_boss": p.get("min_burn_boss"),
            "status": p.get("status"),
            "version_no": p.get("version_no") or 1,
            "demo": bool(p.get("demo")),
            "as_of": p["as_of"].isoformat() if p.get("as_of") else None,
            "area_ha": area_ha,
            "centroid": centroid,
            "bbox_unit": bbox_unit,
        },
        "user": {"username": user["username"], "name": user.get("full_name") or user["username"]},
        "elements": els,
        "prescription": prescription,
        "variants": variants,
        "signatures": signatures,
        "features": features,
        "fuels_summary": fuels_summary,
        "receptors": receptors,
        "layers": layers,
    }
