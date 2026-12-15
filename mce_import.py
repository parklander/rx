"""Import Core Rx ops base map features from an MCE GeoPackage (.gpkg or .zip) into `ops.*` tables.

Usage:
    python manage.py import-mce data/mce_shilo_basemap.gpkg [--release "MCE21 Ed.15 (CFB Shilo)"] [--replace-source] [--dry-run]

Reads the extracted MCE layers (`fireguards`, `roads`, `restricted_areas`, `water_sources`, `bivouacs`,
and optionally `cleared_ways`), reprojects to EPSG:4326 if needed, enforces each PostGIS table's geometry
type, and writes one `meta.release` per populated `ops.*` table via `meta.vwrite`.

Reference hydrography layers (`water_bodies`, `watercourses`) in the GeoPackage are kept for QGIS /
cartographic base maps and are not written to `ops.*`.
"""
import argparse
from collections import defaultdict
from pathlib import Path
import tempfile
import zipfile

import pyogrio
import pyogrio.raw
from pyproj import CRS, Transformer
from shapely import force_2d, from_wkb, make_valid
from shapely.geometry import (
    LineString,
    MultiLineString,
    MultiPolygon,
    Point,
    Polygon,
    mapping,
)
from shapely.ops import transform as shp_transform

import db

LAYER_TARGETS = {
    "fireguards":       {"table": "ops.fireguard",       "title": "Fireguards",       "geom": "MultiLineString"},
    "roads":            {"table": "ops.road",            "title": "Roads & trails",   "geom": "MultiLineString"},
    "restricted_areas": {"table": "ops.restricted_area", "title": "Restricted areas", "geom": "MultiPolygon"},
    "water_sources":    {"table": "ops.water_source",    "title": "Water sources",    "geom": "Point"},
    "bivouacs":         {"table": "ops.bivouac",         "title": "Bivouac areas",    "geom": "MultiPolygon"},
}


def _open_gpkg(path: Path, tmpdir: str) -> Path:
    if path.suffix.lower() == ".zip":
        with zipfile.ZipFile(path) as zf:
            zf.extractall(tmpdir)
        gpkgs = list(Path(tmpdir).rglob("*.gpkg"))
        if not gpkgs:
            raise SystemExit("No .gpkg found inside zip archive")
        return gpkgs[0]
    return path


def _coerce_geom(g, expected: str):
    if g is None or g.is_empty:
        return None
    if expected == "Point":
        if isinstance(g, Point):
            return g
        return g.representative_point()
    if expected == "MultiLineString":
        if isinstance(g, MultiLineString):
            return g
        if isinstance(g, LineString):
            return MultiLineString([g])
        if hasattr(g, "geoms"):
            lines = [p for p in g.geoms if isinstance(p, LineString) and not p.is_empty]
            return MultiLineString(lines) if lines else None
        return None
    if expected == "MultiPolygon":
        if isinstance(g, MultiPolygon):
            return g
        if isinstance(g, Polygon):
            return MultiPolygon([g])
        if hasattr(g, "geoms"):
            polys = [p for p in g.geoms if isinstance(p, Polygon) and not p.is_empty]
            return MultiPolygon(polys) if polys else None
        return None
    return g


def _as_bool(val, default: bool = False) -> bool:
    if val is None:
        return default
    if isinstance(val, bool):
        return val
    if isinstance(val, (int, float)):
        return bool(val)
    s = str(val).strip().lower()
    if s in ("1", "true", "t", "yes", "y"):
        return True
    if s in ("0", "false", "f", "no", "n", ""):
        return False
    return default


def import_file(
    src_path: Path,
    release: str = "MCE21 Ed.15 (CFB Shilo)",
    source: str = "MCE_021_15_SHILO_SYMBOLIZED.gdb",
    valid_from: str = "2023-11-08",
    include_cleared_ways: bool = False,
    include_water_sources: bool = False,
    skip_airspace: bool = False,
    skip_mce_wells: bool = False,
    replace_source: bool = True,
    dry_run: bool = False,
    who: str = "import-mce",
    open_db: bool = False,
) -> dict:
    src_path = Path(src_path)
    if not src_path.exists():
        raise FileNotFoundError(f"File not found: {src_path}")

    by_table = defaultdict(list)
    skipped_filtered = 0
    skipped_invalid = 0
    ref_layers = {}

    with tempfile.TemporaryDirectory() as tmp:
        gpkg_path = _open_gpkg(src_path, tmp)
        layers = pyogrio.list_layers(gpkg_path)
        for layer_name, _geom_type in layers:
            low = layer_name.lower()
            info = pyogrio.read_info(gpkg_path, layer=layer_name)
            feat_count = int(info.get("features", 0))

            if low in ("water_bodies", "watercourses", "training_facilities"):
                ref_layers[low] = feat_count
                continue
            if low == "water_sources" and not include_water_sources:
                ref_layers[low] = feat_count
                continue
            if low == "cleared_ways":
                if not include_cleared_ways:
                    ref_layers[low] = feat_count
                    continue
                target_key = "fireguards"
            elif low in LAYER_TARGETS:
                target_key = low
            else:
                continue

            target = LAYER_TARGETS[target_key]
            tbl = target["table"]

            src_crs = CRS.from_user_input(info["crs"]) if info.get("crs") else CRS.from_epsg(4326)
            to_wgs = None
            if src_crs.to_epsg() != 4326:
                to_wgs = Transformer.from_crs(src_crs, CRS.from_epsg(4326), always_xy=True).transform

            raw_fields = info.get("fields")
            avail = [str(x) for x in raw_fields] if raw_fields is not None else []
            _, _, geom_arr, field_data = pyogrio.raw.read(gpkg_path, layer=layer_name, columns=avail)
            col_idx = {c: i for i, c in enumerate(avail)}

            def _raw(col, row_i):
                idx = col_idx.get(col)
                return None if idx is None else field_data[idx][row_i]

            def _str(col, row_i, default=""):
                v = _raw(col, row_i)
                return default if v is None else (str(v).strip() or default)

            for i in range(len(geom_arr)):
                wkb = geom_arr[i]
                if wkb is None:
                    skipped_invalid += 1
                    continue

                src_layer = _str("source_layer", i, layer_name)
                if target_key == "restricted_areas" and skip_airspace and src_layer == "SYY002":
                    skipped_filtered += 1
                    continue
                if target_key == "water_sources" and skip_mce_wells and src_layer == "PBH230":
                    skipped_filtered += 1
                    continue

                g = force_2d(from_wkb(wkb))
                if g is None or g.is_empty:
                    skipped_invalid += 1
                    continue
                if to_wgs is not None:
                    g = shp_transform(to_wgs, g)
                if not g.is_valid:
                    g = make_valid(g)
                g = _coerce_geom(g, target["geom"])
                if g is None or g.is_empty:
                    skipped_invalid += 1
                    continue

                if target_key == "fireguards":
                    rec = {
                        "name": _str("name", i, "MCE Fireguard"),
                        "guard_type": _str("guard_type", i, "graded"),
                        "condition": _str("condition", i, "fair"),
                        "geom": mapping(g),
                    }
                elif target_key == "roads":
                    rec = {
                        "name": _str("name", i, "Road"),
                        "road_class": _str("road_class", i, "range_road"),
                        "engine_access": _as_bool(_raw("engine_access", i), True),
                        "tender_access": _as_bool(_raw("tender_access", i), False),
                        "geom": mapping(g),
                    }
                elif target_key == "restricted_areas":
                    kind = _str("kind", i, "other")
                    if kind not in ("impact_area", "no_ground_access", "dudded", "other"):
                        kind = "other"
                    rec = {
                        "name": _str("name", i, "Restricted Area"),
                        "kind": kind,
                        "note": _str("note", i, f"[{source}]"),
                        "geom": mapping(g),
                    }
                elif target_key == "water_sources":
                    rec = {
                        "name": _str("name", i, "Water Source"),
                        "kind": _str("kind", i, "draft_site"),
                        "tender_access": _as_bool(_raw("tender_access", i), False),
                        "seasonal_note": _str("seasonal_note", i, f"[{source}]"),
                        "geom": mapping(g),
                    }
                elif target_key == "bivouacs":
                    rec = {
                        "name": _str("name", i, "Bivouac"),
                        "designated": _as_bool(_raw("designated", i), False),
                        "treatment_note": _str("treatment_note", i, f"[{source}]"),
                        "geom": mapping(g),
                    }
                else:
                    continue

                by_table[tbl].append(rec)

    tables = []
    for key, meta in LAYER_TARGETS.items():
        tbl = meta["table"]
        cnt = len(by_table[tbl])
        if cnt == 0:
            continue
        tables.append({
            "layer": key,
            "table": tbl,
            "title": meta["title"],
            "total": cnt,
            "release_id": None,
            "retired": 0,
        })

    out = {
        "dry_run": dry_run,
        "release": release,
        "source": source,
        "total_features": sum(t["total"] for t in tables),
        "skipped_filtered": skipped_filtered,
        "skipped_invalid": skipped_invalid,
        "reference_layers": ref_layers,
        "tables": tables,
    }
    if dry_run:
        return out

    change_note = f"{release} [{source}]"
    if open_db:
        db.open_pool()
    try:
        with db.tx() as c:
            # If MCE water_sources are excluded, retire any previously imported MCE water_sources so only real wells remain.
            if replace_source and not include_water_sources:
                old_ws = c.execute(
                    "select feature_id, greatest(lower(valid), %s::timestamptz) as retire_at from ops.water_source "
                    "where upper_inf(recorded) and upper_inf(valid) and change_note like %s",
                    (valid_from, f"%[{source}]%"),
                ).fetchall()
                for row in old_ws:
                    c.execute(
                        "select meta.vretire('ops.water_source'::regclass, %s::uuid, %s::timestamptz, %s, %s)",
                        (row["feature_id"], row["retire_at"], "Retired MCE water sources (wells only)", who),
                    )
            for tinfo in tables:
                tbl = tinfo["table"]
                recs = by_table[tbl]
                if replace_source:
                    old = c.execute(
                        f"select feature_id, greatest(lower(valid), %s::timestamptz) as retire_at from {tbl} "
                        "where upper_inf(recorded) and upper_inf(valid) "
                        "and change_note like %s",
                        (valid_from, f"%[{source}]%"),
                    ).fetchall()
                    for row in old:
                        c.execute(
                            f"select meta.vretire('{tbl}'::regclass, %s::uuid, %s::timestamptz, %s, %s)",
                            (row["feature_id"], row["retire_at"], f"Replaced by {release}", who),
                        )
                    tinfo["retired"] = len(old)

                rel = c.execute(
                    "insert into meta.release (layer, name, notes, created_by, published_at) "
                    "values (%s, %s, %s, %s, now()) returning id",
                    (tbl, release, f"Imported {len(recs)} {tinfo['title']} features from {src_path.name}", who),
                ).fetchone()
                rid = rel["id"]
                tinfo["release_id"] = rid

                for rec in recs:
                    c.execute(
                        f"select meta.vwrite('{tbl}'::regclass, null, %s, %s::timestamptz, %s, %s, %s)",
                        (db.jsonb(rec), valid_from, change_note, who, rid),
                    )
    finally:
        if open_db:
            db.pool.close()
    return out


def main(argv=None):
    ap = argparse.ArgumentParser(prog="manage.py import-mce")
    ap.add_argument("file", help="Path to MCE base map GeoPackage (.gpkg) or .zip")
    ap.add_argument("--release", default="MCE21 Ed.15 (CFB Shilo)", help="meta.release name")
    ap.add_argument("--source", default="MCE_021_15_SHILO_SYMBOLIZED.gdb", help="source tag for change_note / replace-source")
    ap.add_argument("--valid-from", default="2023-11-08", help="Valid-from date YYYY-MM-DD (default: 2023-11-08)")
    ap.add_argument("--include-cleared-ways", action="store_true", help="Also import cleared_ways (CEC040) into ops.fireguard")
    ap.add_argument("--skip-airspace", action="store_true", help="Exclude SYY002 restricted airspace polygons from ops.restricted_area")
    ap.add_argument("--skip-mce-wells", action="store_true", help="Exclude PBH230 MCE water wells (use if wells.shp is already loaded)")
    ap.add_argument("--replace-source", action="store_true", help="Retire existing current MCE features before loading")
    ap.add_argument("--dry-run", action="store_true", help="Inspect counts by table without writing to PostgreSQL")
    args = ap.parse_args(argv)

    res = import_file(
        Path(args.file),
        release=args.release,
        source=args.source,
        valid_from=args.valid_from,
        include_cleared_ways=args.include_cleared_ways,
        skip_airspace=args.skip_airspace,
        skip_mce_wells=args.skip_mce_wells,
        replace_source=args.replace_source,
        dry_run=args.dry_run,
        open_db=True,
    )
    print(
        f"Prepared {res['total_features']} MCE ops features across {len(res['tables'])} tables "
        f"(filtered {res['skipped_filtered']}, invalid {res['skipped_invalid']}):"
    )
    for t in res["tables"]:
        rel_s = f" | release #{t['release_id']}" if t["release_id"] else ""
        ret_s = f" | retired {t['retired']}" if t["retired"] else ""
        print(f"  {t['title']:18s} -> {t['table']:22s} | {t['total']:5d} features{ret_s}{rel_s}")
    if res["reference_layers"]:
        refs = ", ".join(f"{k}={v}" for k, v in res["reference_layers"].items())
        print(f"  Reference-only layers in GeoPackage (not imported): {refs}")
    if res["dry_run"]:
        print("Dry run complete; no database changes made.")
