"""PMS 484-1 Appendix A Map Products: data pack endpoint and print-ready 11x17 map studio."""
from datetime import datetime, timezone
import math
from pathlib import Path
import re
import tempfile
from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import FileResponse, Response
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
    cont_info = db.one("""
        with g as (
          select ST_Transform(ST_Union(geom), 32614) gu
          from plans.feature
          where plan_id = %s and kind in ('burn_unit', 'contingency_area', 'contingency_line', 'trigger_point')
        )
        select ST_XMin(gu) min_e, ST_YMin(gu) min_n, ST_XMax(gu) max_e, ST_YMax(gu) max_n,
               round((ST_Area((select ST_Union(geom) from plans.feature where plan_id = %s and kind = 'contingency_area')::geography)/10000)::numeric, 1) cont_ha
        from g where gu is not null
    """, (pid, pid))
    if cont_info:
        bbox_contingency = [float(cont_info["min_e"]), float(cont_info["min_n"]),
                            float(cont_info["max_e"]), float(cont_info["max_n"])]
        cont_ha = float(cont_info["cont_ha"]) if cont_info["cont_ha"] is not None else 0.0
    else:
        bbox_contingency = [cx - 2000, cy - 1500, cx + 2000, cy + 1500]
        cont_ha = 0.0
    cont_span = max(bbox_contingency[2] - bbox_contingency[0], bbox_contingency[3] - bbox_contingency[1], 2400.0)
    water_r = max(12000.0, cont_span * 1.15)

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

    contingency_fuels = _safe_query("""
        with k as (select %s::timestamptz t),
        ca as (
          select coalesce(
            (select ST_Union(geom) from plans.feature where plan_id = %s and kind = 'contingency_area'),
            (select ST_Union(geom) from plans.feature where plan_id = %s and kind = 'burn_unit')
          ) g
        ),
        f as (
          select fc.fuel_class, ST_MakeValid(ST_Intersection(fc.geom, ca.g)) as geom, fc.row_id
          from fuels.fuel_class fc, k, ca
          where ca.g is not null and fc.recorded @> k.t and fc.valid @> k.t
            and fc.geom && ca.g and ST_Intersects(fc.geom, ca.g)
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
               round((sum(ST_Area(ranked.g::geography))/10000)::numeric, 1) as ha
        from ranked
        group by fuel_class order by ha desc nulls last
    """, (k_ts, pid, pid))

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
        "roads": _state_layer_utm("ops.road", "name, road_class", cx, cy, max(local_r, cont_span), k_ts, simplify_m=2, limit=800),
        "fireguards": _state_layer_utm("ops.fireguard", "name, width_m", cx, cy, max(local_r, cont_span), k_ts, simplify_m=2, limit=500),
        "water": _safe_query("""
            with u as (select ST_Transform(ST_SetSRID(ST_MakePoint(%s, %s), 32614), 4326) g)
            select w.name, w.kind,
                   round((ST_Distance(w.geom::geography, u.g::geography)/1000)::numeric, 2) as km,
                   ST_AsGeoJSON(ST_Transform(w.geom, 32614), 1)::json as gj
            from ops.water_source w, u
            where w.recorded @> %s::timestamptz and w.valid @> %s::timestamptz
              and coalesce(w.change_note, '') not like '%%[MCE_%%'
              and coalesce(w.seasonal_note, '') not like '%%[MCE_%%'
              and ST_Transform(w.geom, 32614) && ST_Expand(ST_SetSRID(ST_MakePoint(%s, %s), 32614), %s)
            order by km limit 250
        """, (cx, cy, k_ts, k_ts, cx, cy, water_r)),
        "restricted": _state_layer_utm("ops.restricted_area", "name, kind", cx, cy, local_r, k_ts, simplify_m=5, limit=200),
        "bivouac": _state_layer_utm("ops.bivouac", "name", cx, cy, local_r, k_ts, limit=100),
        "infra": _state_layer_utm("infra.asset", "name, kind, vulnerability", cx, cy, local_r, k_ts, limit=300),
        "electric": _state_layer_utm("utilities.electric", "name, placement, status, vulnerability", cx, cy, local_r, k_ts, simplify_m=2, limit=400),
        "fuels": _state_layer_utm("fuels.fuel_class", "fuel_class", cx, cy, max(local_r, cont_span), k_ts, simplify_m=4, limit=800),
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
            "contingency_ha": cont_ha,
            "centroid": centroid,
            "bbox_unit": bbox_unit,
            "bbox_contingency": bbox_contingency,
        },
        "user": {"username": user["username"], "name": user.get("display_name") or user["username"]},
        "elements": els,
        "prescription": prescription,
        "variants": variants,
        "signatures": signatures,
        "features": features,
        "fuels_summary": fuels_summary,
        "contingency_fuels": contingency_fuels,
        "receptors": receptors,
        "layers": layers,
    }


def _wkb_query(sql: str, params=()):
    try:
        return list(db.all(sql, params))
    except Exception:
        return []


def _write_gpkg_layer(path: Path, layer: str, rows: list, field_specs: list, geom_type: str):
    import numpy as np
    import pyogrio.raw

    valid = [r for r in rows if r.get("wkb")]
    if not valid:
        return False
    geoms = np.array([bytes(r["wkb"]) for r in valid], dtype=object)
    fields = [name for name, _ in field_specs]
    field_data = []
    for name, kind in field_specs:
        if kind == "float":
            arr = np.array([np.nan if r.get(name) is None else float(r[name]) for r in valid], dtype=np.float64)
        elif kind == "int":
            arr = np.array([0 if r.get(name) is None else int(r[name]) for r in valid], dtype=np.int64)
        else:
            arr = np.array(["" if r.get(name) is None else str(r[name]) for r in valid], dtype=object)
        field_data.append(arr)
    pyogrio.raw.write(
        str(path),
        geometry=geoms,
        field_data=field_data,
        fields=fields,
        layer=layer,
        driver="GPKG",
        geometry_type=geom_type,
        crs="EPSG:3158",
        promote_to_multi=geom_type.startswith("Multi"),
    )
    return True


def _smoke_fan_wkb(cx: float, cy: float, w_min: float, w_max: float, radius_m: float = 20000.0):
    from shapely.geometry import Polygon

    dw_min = (w_min + 180.0) % 360.0
    dw_max = (w_max + 180.0) % 360.0
    span = (dw_max - dw_min + 360.0) % 360.0
    if span < 10.0 or span > 180.0:
        span = 50.0
    dw_mid = (dw_min + span / 2.0) % 360.0
    half = span / 2.0 + 8.0
    pts = [(cx, cy)]
    steps = 32
    for i in range(steps + 1):
        az = dw_mid - half + (2.0 * half * i / steps)
        rad = math.radians(az)
        pts.append((cx + radius_m * math.sin(rad), cy + radius_m * math.cos(rad)))
    pts.append((cx, cy))
    return Polygon(pts).wkb, round(dw_mid, 1)


@router.get("/api/plans/{pid}/export.gpkg")
def plan_export_gpkg(pid: int, user=Depends(auth.current_user)):
    """Export an ArcGIS Pro-ready GeoPackage (EPSG:3158 · NAD83(CSRS) / UTM 14N) with plan features,
    distance rings, smoke transport fan(s), and clipped context GIS layers."""
    from shapely.geometry import Point

    p = db.one("select * from plans.plan where id = %s", (pid,))
    if not p:
        raise HTTPException(404, "plan not found")
    p = db._plain(p)
    k_ts = p.get("as_of") or datetime.now(timezone.utc)
    can_sensitive = auth.ROLES.index(user["role"]) >= 1

    # Centroid & span in EPSG:3158
    ginfo = db.one("""
        with u as (
          select coalesce(
            (select ST_Union(geom) from plans.feature where plan_id = %s and kind = 'burn_unit'),
            (select ST_Union(geom) from plans.feature where plan_id = %s)
          ) g
        ),
        u_utm as (select ST_Transform(g, 3158) gu from u where g is not null)
        select ST_X(ST_Centroid(gu)) e, ST_Y(ST_Centroid(gu)) n,
               ST_XMin(gu) min_e, ST_YMin(gu) min_n, ST_XMax(gu) max_e, ST_YMax(gu) max_n
        from u_utm
    """, (pid, pid))
    if ginfo:
        cx, cy = float(ginfo["e"]), float(ginfo["n"])
        span = max(float(ginfo["max_e"]) - float(ginfo["min_e"]), float(ginfo["max_n"]) - float(ginfo["min_n"]), 800.0)
    else:
        cx, cy, span = 454000.0, 5517000.0, 1200.0
    local_r = max(1600.0, span * 1.25)

    with tempfile.TemporaryDirectory() as tmp:
        out_path = Path(tmp) / "plan.gpkg"

        # 1. Plan features split cleanly by geometry role for ArcGIS Pro symbology
        bu_rows = _wkb_query("""
            select %s as plan_id, %s as plan_name, coalesce(label, %s) as label,
                   round((ST_Area(geom::geography)/10000)::numeric, 2) as area_ha,
                   %s as planned_window, %s as complexity, %s as min_burn_boss,
                   ST_AsBinary(ST_Force2D(ST_Transform(geom, 3158))) as wkb
            from plans.feature where plan_id = %s and kind = 'burn_unit'
        """, (pid, p["name"], p["name"], p.get("planned_window") or "", p.get("complexity") or "", p.get("min_burn_boss") or "", pid))
        _write_gpkg_layer(out_path, "burn_unit", bu_rows, [
            ("plan_id", "int"), ("plan_name", "str"), ("label", "str"), ("area_ha", "float"),
            ("planned_window", "str"), ("complexity", "str"), ("min_burn_boss", "str"),
        ], "MultiPolygon")

        ign_rows = _wkb_query("""
            select coalesce(label, '') as label, variant_id,
                   round((ST_Area(geom::geography)/10000)::numeric, 2) as area_ha,
                   ST_AsBinary(ST_Force2D(ST_Transform(geom, 3158))) as wkb
            from plans.feature where plan_id = %s and kind = 'ignition_unit'
        """, (pid,))
        _write_gpkg_layer(out_path, "ignition_units", ign_rows, [
            ("label", "str"), ("variant_id", "int"), ("area_ha", "float"),
        ], "MultiPolygon")

        ca_rows = _wkb_query("""
            select coalesce(label, 'Contingency area') as label,
                   round((ST_Area(geom::geography)/10000)::numeric, 2) as area_ha,
                   ST_AsBinary(ST_Force2D(ST_Transform(geom, 3158))) as wkb
            from plans.feature where plan_id = %s and kind = 'contingency_area'
        """, (pid,))
        _write_gpkg_layer(out_path, "contingency_area", ca_rows, [
            ("label", "str"), ("area_ha", "float"),
        ], "MultiPolygon")

        line_rows = _wkb_query("""
            select f.kind, coalesce(f.label, '') as label, f.variant_id,
                   coalesce(v.name, '') as wind_variant,
                   v.wind_dir_min, v.wind_dir_max,
                   coalesce(f.props->>'ignition_unit_id', '') as ignition_unit_id,
                   coalesce(iu.label, '') as ignition_unit_label,
                   nullif(f.props->>'seq', '')::int as seq,
                   coalesce(f.props->>'fire_type', '') as fire_type,
                   coalesce((f.props->>'paired_wetline')::boolean, false) as paired_wetline,
                   coalesce(f.props->>'holding_type', '') as holding_type,
                   round(ST_Length(f.geom::geography)::numeric) as length_m,
                   ST_AsBinary(ST_Force2D(ST_Transform(f.geom, 3158))) as wkb
            from plans.feature f
            left join plans.feature iu
              on iu.plan_id = f.plan_id and iu.kind = 'ignition_unit'
             and iu.id::text = f.props->>'ignition_unit_id'
            left join plans.ignition_variant v
              on v.plan_id = f.plan_id and v.id = f.variant_id
            where f.plan_id = %s and f.kind in ('holding_line', 'contingency_line', 'firing_line', 'escape_route')
        """, (pid,))
        _write_gpkg_layer(out_path, "plan_lines", line_rows, [
            ("kind", "str"), ("label", "str"), ("variant_id", "int"),
            ("wind_variant", "str"), ("wind_dir_min", "float"), ("wind_dir_max", "float"),
            ("ignition_unit_id", "str"), ("ignition_unit_label", "str"),
            ("seq", "int"), ("fire_type", "str"), ("paired_wetline", "str"), ("holding_type", "str"),
            ("length_m", "float"),
        ], "MultiLineString")

        pt_rows = _wkb_query("""
            select kind, coalesce(props->>'subtype', '') as subtype, coalesce(label, '') as label, variant_id,
                   ST_AsBinary(ST_Force2D(ST_Transform(ST_Centroid(geom), 3158))) as wkb
            from plans.feature where plan_id = %s and kind in ('safety_zone', 'anchor_point', 'test_fire_site', 'drop_point', 'lookout', 'trigger_point', 'other')
        """, (pid,))
        _write_gpkg_layer(out_path, "plan_points", pt_rows, [
            ("kind", "str"), ("subtype", "str"), ("label", "str"), ("variant_id", "int"),
        ], "Point")

        # 2. Cartographic helper layers: distance rings (2, 5, 10, 20 km) & smoke transport fan(s)
        ring_rows = [
            {"radius_km": km, "label": f"{km} km", "wkb": Point(cx, cy).buffer(km * 1000.0, quad_segs=48).exterior.wkb}
            for km in (2, 5, 10, 20)
        ]
        _write_gpkg_layer(out_path, "distance_rings", ring_rows, [
            ("radius_km", "int"), ("label", "str"),
        ], "LineString")

        variants = _wkb_query("select id, name, wind_dir_min, wind_dir_max from plans.ignition_variant where plan_id = %s order by id", (pid,))
        fan_rows = []
        if variants:
            for v in variants:
                if v.get("wind_dir_min") is not None and v.get("wind_dir_max") is not None:
                    wkb, dw_mid = _smoke_fan_wkb(cx, cy, float(v["wind_dir_min"]), float(v["wind_dir_max"]))
                    fan_rows.append({"variant": v["name"], "wind_from_min": float(v["wind_dir_min"]), "wind_from_max": float(v["wind_dir_max"]), "downwind_mid": dw_mid, "radius_km": 20, "wkb": wkb})
        if not fan_rows:
            wd = db.one("select low, high from plans.prescription_param where plan_id = %s and param = 'wind_dir_deg'", (pid,))
            wlo = float(wd["low"]) if wd and wd.get("low") is not None else 200.0
            whi = float(wd["high"]) if wd and wd.get("high") is not None else 250.0
            wkb, dw_mid = _smoke_fan_wkb(cx, cy, wlo, whi)
            fan_rows.append({"variant": "Prescription", "wind_from_min": wlo, "wind_from_max": whi, "downwind_mid": dw_mid, "radius_km": 20, "wkb": wkb})
        _write_gpkg_layer(out_path, "smoke_fan", fan_rows, [
            ("variant", "str"), ("wind_from_min", "float"), ("wind_from_max", "float"), ("downwind_mid", "float"), ("radius_km", "int"),
        ], "Polygon")

        # 3. Context GIS layers clipped/filtered around the burn unit (EPSG:3158)
        def state_wkb(table, cols, r_m, extra="", geom_expr="ST_Force2D(ST_Transform(geom, 3158))", limit=2000):
            ex = f" and {extra}" if extra else ""
            return _wkb_query(f"""
                select {cols}, ST_AsBinary({geom_expr}) as wkb
                from {table}
                where recorded @> %s::timestamptz and valid @> %s::timestamptz
                  and ST_Transform(geom, 3158) && ST_Expand(ST_SetSRID(ST_MakePoint(%s, %s), 3158), %s){ex}
                limit {limit}
            """, (k_ts, k_ts, cx, cy, r_m))

        def event_wkb(table, cols, r_m, geom_expr="ST_Force2D(ST_Transform(geom, 3158))", limit=500):
            return _wkb_query(f"""
                select {cols}, ST_AsBinary({geom_expr}) as wkb
                from {table}
                where ST_Transform(geom, 3158) && ST_Expand(ST_SetSRID(ST_MakePoint(%s, %s), 3158), %s)
                limit {limit}
            """, (cx, cy, r_m))

        _write_gpkg_layer(out_path, "fuels", state_wkb("fuels.fuel_class", "fuel_class", local_r), [("fuel_class", "str")], "MultiPolygon")
        _write_gpkg_layer(out_path, "fuel_treatments", event_wkb("fuels.treatment", "kind, occurred_on, note", local_r), [("kind", "str"), ("occurred_on", "str"), ("note", "str")], "MultiPolygon")
        _write_gpkg_layer(out_path, "fuel_plots", event_wkb("fuels.plot", "plot_code, fuel_class, curing_pct, load_kg_m2, sampled_on", local_r, "ST_Force2D(ST_Transform(ST_Centroid(geom), 3158))"),
                          [("plot_code", "str"), ("fuel_class", "str"), ("curing_pct", "float"), ("load_kg_m2", "float"), ("sampled_on", "str")], "Point")
        _write_gpkg_layer(out_path, "test_fires", event_wkb("fuels.test_fire", "occurred_at, fuel_class, result, spread_note", local_r, "ST_Force2D(ST_Transform(ST_Centroid(geom), 3158))"),
                          [("occurred_at", "str"), ("fuel_class", "str"), ("result", "str"), ("spread_note", "str")], "Point")
        _write_gpkg_layer(out_path, "roads", state_wkb("ops.road", "name, road_class", 12000), [("name", "str"), ("road_class", "str")], "MultiLineString")
        _write_gpkg_layer(out_path, "fireguards", state_wkb("ops.fireguard", "name, width_m", max(local_r, 5000.0)), [("name", "str"), ("width_m", "float")], "MultiLineString")
        _write_gpkg_layer(out_path, "water_sources", state_wkb("ops.water_source", "name, kind", max(local_r, 6000.0), extra="coalesce(change_note, '') not like '%%[MCE_%%' and coalesce(seasonal_note, '') not like '%%[MCE_%%'", geom_expr="ST_Force2D(ST_Transform(ST_Centroid(geom), 3158))"), [("name", "str"), ("kind", "str")], "Point")
        all_rest = state_wkb("ops.restricted_area", "name, kind", 20000)
        bnd_rows = [r for r in all_rest if re.search(r"shilo.*boundary|canadian forces base shilo|rta.*boundary|base.*boundary", str(r.get("name") or ""), re.I)]
        cyr_rows = [r for r in all_rest if re.match(r"^CYR(\b|\d)", str(r.get("name") or ""), re.I)]
        imp_rows = [r for r in all_rest if r not in bnd_rows and r not in cyr_rows]
        _write_gpkg_layer(out_path, "cfb_shilo_boundary", bnd_rows, [("name", "str"), ("kind", "str")], "MultiPolygon")
        _write_gpkg_layer(out_path, "cyr_airspace", cyr_rows, [("name", "str"), ("kind", "str")], "MultiPolygon")
        _write_gpkg_layer(out_path, "restricted_areas", imp_rows, [("name", "str"), ("kind", "str")], "MultiPolygon")
        _write_gpkg_layer(out_path, "bivouacs", state_wkb("ops.bivouac", "name", 10000), [("name", "str")], "MultiPolygon")
        _write_gpkg_layer(out_path, "infra_assets", state_wkb("infra.asset", "name, kind, vulnerability", local_r, geom_expr="ST_Force2D(ST_Transform(ST_Centroid(geom), 3158))"),
                          [("name", "str"), ("kind", "str"), ("vulnerability", "str")], "Point")
        _write_gpkg_layer(out_path, "electric_utilities", state_wkb("utilities.electric", "name, placement, status, vulnerability", local_r),
                          [("name", "str"), ("placement", "str"), ("status", "str"), ("vulnerability", "str")], "MultiLineString")
        _write_gpkg_layer(out_path, "critical_habitat", state_wkb("habitat.critical_habitat", "species, status", local_r), [("species", "str"), ("status", "str")], "MultiPolygon")
        if can_sensitive:
            _write_gpkg_layer(out_path, "sensitive_generalized", state_wkb(
                "habitat.sensitive_feature", "kind, name", local_r,
                geom_expr="ST_Buffer(ST_SnapToGrid(ST_Centroid(ST_Transform(geom, 3158)), 150), 175, 12)",
            ), [("kind", "str"), ("name", "str")], "Polygon")
            _write_gpkg_layer(out_path, "wildlife_observations", event_wkb(
                "habitat.observation", "species, kind, observed_on", local_r,
                geom_expr="ST_SnapToGrid(ST_Centroid(ST_Transform(geom, 3158)), 80)",
            ), [("species", "str"), ("kind", "str"), ("observed_on", "str")], "Point")

        rec_rows = _wkb_query("""
            with u as (select ST_Transform(ST_SetSRID(ST_MakePoint(%s, %s), 3158), 4326) g)
            select r.name, r.kind, r.sensitivity,
                   round((ST_Distance(r.geom::geography, u.g::geography)/1000)::numeric, 1) as km,
                   round(degrees(ST_Azimuth(u.g, r.geom))::numeric) as bearing,
                   ST_AsBinary(ST_Force2D(ST_Transform(ST_Centroid(r.geom), 3158))) as wkb
            from smoke.receptor r, u
            where r.recorded @> %s::timestamptz and r.valid @> %s::timestamptz
              and ST_DWithin(r.geom::geography, u.g::geography, 30000)
        """, (cx, cy, k_ts, k_ts))
        _write_gpkg_layer(out_path, "smoke_receptors", rec_rows, [
            ("name", "str"), ("kind", "str"), ("sensitivity", "str"), ("km", "float"), ("bearing", "float"),
        ], "Point")

        data = out_path.read_bytes()

    slug = re.sub(r"[^a-zA-Z0-9_-]+", "_", p["name"] or f"plan_{pid}").strip("_") or f"plan_{pid}"
    return Response(
        data,
        media_type="application/geopackage+sqlite3",
        headers={"Content-Disposition": f'attachment; filename="{slug}_map_pack.gpkg"'},
    )
