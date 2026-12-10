"""Import separated utility classes from a GeoPackage (.gpkg) or zip into `utilities.<class>` tables.

Usage:
    python manage.py import-utilities data/utilities_8400.gpkg [--release "Utilities 8400 (CFB Shilo)"] [--skip-abandoned] [--replace-source] [--dry-run]

Reads every layer in the GeoPackage (e.g. electric_lines, electric_points, gas_fuel_lines, ...),
routes each feature to its versioned PostGIS table (`utilities.electric`, `utilities.gas_fuel`,
`utilities.comms`, `utilities.water`, `utilities.sewer`, `utilities.storm`, `utilities.environmental`),
reprojects to EPSG:4326 if needed, and records one `meta.release` per populated class.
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
from shapely.geometry import mapping
from shapely.ops import transform as shp_transform

import db

CLASS_META = {
    "electric":      {"table": "utilities.electric",      "title": "Electric power",   "apwa": "Red"},
    "gas_fuel":      {"table": "utilities.gas_fuel",      "title": "Gas & fuel (POL)", "apwa": "Yellow"},
    "comms":         {"table": "utilities.comms",         "title": "Communications",   "apwa": "Orange"},
    "water":         {"table": "utilities.water",         "title": "Water & hydrants", "apwa": "Blue"},
    "sewer":         {"table": "utilities.sewer",         "title": "Sanitary sewer",   "apwa": "Green"},
    "storm":         {"table": "utilities.storm",         "title": "Storm drainage",   "apwa": "Teal"},
    "environmental": {"table": "utilities.environmental", "title": "Wells & hazmat",   "apwa": "Purple"},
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


def _infer_class(layer_name: str) -> str | None:
    low = layer_name.lower()
    for cls in CLASS_META:
        if low == cls or low.startswith(cls + "_"):
            return cls
    return None


def import_file(
    src_path: Path,
    release: str = "Utilities 8400 (CFB Shilo)",
    source: str = "Utilities 8400.dwg",
    valid_from: str = "2026-08-21",
    skip_abandoned: bool = False,
    replace_source: bool = True,
    dry_run: bool = False,
    who: str = "import-utilities",
    open_db: bool = False,
) -> dict:
    src_path = Path(src_path)
    if not src_path.exists():
        raise FileNotFoundError(f"File not found: {src_path}")

    by_class = defaultdict(list)
    water_sources = []
    stats = defaultdict(lambda: {"active": 0, "abandoned": 0, "high": 0, "moderate": 0, "low": 0})
    skipped_abandoned = 0
    skipped_invalid = 0

    with tempfile.TemporaryDirectory() as tmp:
        gpkg_path = _open_gpkg(src_path, tmp)
        layers = pyogrio.list_layers(gpkg_path)
        for layer_name, _geom_type in layers:
            info = pyogrio.read_info(gpkg_path, layer=layer_name)
            src_crs = CRS.from_user_input(info["crs"]) if info.get("crs") else CRS.from_epsg(4326)
            to_wgs = None
            if src_crs.to_epsg() != 4326:
                to_wgs = Transformer.from_crs(src_crs, CRS.from_epsg(4326), always_xy=True).transform

            raw_fields = info.get("fields")
            avail = [str(x) for x in raw_fields] if raw_fields is not None else []
            want = [c for c in ("utility_class", "subtype", "name", "facility_type", "power_source", "mgrs", "placement", "status", "vulnerability", "cad_layer", "source") if c in avail]
            _, _, geom_arr, field_data = pyogrio.raw.read(gpkg_path, layer=layer_name, columns=want)
            col_idx = {c: i for i, c in enumerate(want)}
            inferred = _infer_class(layer_name)

            n = len(geom_arr)
            for i in range(n):
                wkb = geom_arr[i]
                if wkb is None:
                    skipped_invalid += 1
                    continue

                def _val(col, default=""):
                    idx = col_idx.get(col)
                    if idx is None:
                        return default
                    v = field_data[idx][i]
                    return default if v is None else str(v).strip()

                uclass = _val("utility_class", inferred or "").lower()
                if uclass not in CLASS_META:
                    continue
                status = _val("status", "active").lower()
                if status not in ("active", "abandoned"):
                    status = "active"
                if skip_abandoned and status == "abandoned":
                    skipped_abandoned += 1
                    continue

                vuln = _val("vulnerability", "low").lower()
                if vuln not in ("high", "moderate", "low"):
                    vuln = "low"
                placement = _val("placement", "surface").lower() or "surface"
                subtype = _val("subtype", "utility") or "utility"
                name = _val("name", "") or subtype.replace("_", " ").title()
                cad_layer = _val("cad_layer", "") or layer_name
                feat_source = source or _val("source", src_path.name)

                g = force_2d(from_wkb(wkb))
                if g is None or g.is_empty:
                    skipped_invalid += 1
                    continue
                if to_wgs is not None:
                    g = shp_transform(to_wgs, g)
                if not g.is_valid:
                    g = make_valid(g)
                if g.is_empty:
                    skipped_invalid += 1
                    continue

                by_class[uclass].append({
                    "name": name,
                    "subtype": subtype,
                    "placement": placement,
                    "status": status,
                    "vulnerability": vuln,
                    "cad_layer": cad_layer,
                    "source": feat_source,
                    "geom": mapping(g),
                })
                stats[uclass][status] += 1
                stats[uclass][vuln] += 1

                # Also mirror range water supply wells / overhead fill station into ops.water_source
                if subtype in ("overhead_fill_station", "range_well_grid", "range_well_generator") and g.geom_type == "Point":
                    pwr = _val("power_source", "Electric Grid" if subtype != "range_well_generator" else "Generator")
                    mgrs = _val("mgrs", "")
                    ftype = _val("facility_type", subtype.replace("_", " ").title())
                    kind = "fill_point" if subtype == "overhead_fill_station" else ("well_grid" if subtype == "range_well_grid" else "well_generator")
                    note_parts = [ftype, f"Power: {pwr}"]
                    if mgrs:
                        note_parts.append(f"MGRS {mgrs}")
                    water_sources.append({
                        "name": name,
                        "kind": kind,
                        "tender_access": True,
                        "seasonal_note": " · ".join(note_parts) + " [wells.shp]",
                        "geom": mapping(g),
                    })

    classes = []
    for cls, meta in CLASS_META.items():
        cnt = len(by_class[cls])
        if cnt == 0:
            continue
        st = stats[cls]
        classes.append({
            "utility_class": cls,
            "table": meta["table"],
            "title": meta["title"],
            "apwa": meta["apwa"],
            "total": cnt,
            "active": st["active"],
            "abandoned": st["abandoned"],
            "high": st["high"],
            "moderate": st["moderate"],
            "low": st["low"],
            "release_id": None,
            "retired": 0,
        })

    out = {
        "dry_run": dry_run,
        "release": release,
        "source": source,
        "total_features": sum(c["total"] for c in classes),
        "water_sources": len(water_sources),
        "skipped_abandoned": skipped_abandoned,
        "skipped_invalid": skipped_invalid,
        "classes": classes,
    }
    if dry_run:
        return out

    if open_db:
        db.open_pool()
    try:
        with db.tx() as c:
            for cinfo in classes:
                tbl = cinfo["table"]
                recs = by_class[cinfo["utility_class"]]
                if replace_source:
                    old = c.execute(
                        f"select feature_id from {tbl} where recorded @> now() and valid @> now() and source = %s",
                        (source,),
                    ).fetchall()
                    for row in old:
                        c.execute(
                            f"select meta.vretire('{tbl}'::regclass, %s::uuid, %s::timestamptz, %s, %s)",
                            (row["feature_id"], valid_from, f"Replaced by {release}", who),
                        )
                    cinfo["retired"] = len(old)

                rel = c.execute(
                    "insert into meta.release (layer, name, notes, created_by, published_at) values (%s, %s, %s, %s, now()) returning id",
                    (tbl, release, f"Imported {len(recs)} {cinfo['title']} features from {src_path.name}", who),
                ).fetchone()
                rid = rel["id"]
                cinfo["release_id"] = rid

                for rec in recs:
                    c.execute(
                        f"select meta.vwrite('{tbl}'::regclass, null, %s, %s::timestamptz, %s, %s, %s)",
                        (db.jsonb(rec), valid_from, release, who, rid),
                    )

            if water_sources:
                if replace_source:
                    old_ws = c.execute(
                        "select feature_id from ops.water_source where recorded @> now() and valid @> now() and seasonal_note like '%[wells.shp]'"
                    ).fetchall()
                    for row in old_ws:
                        c.execute(
                            "select meta.vretire('ops.water_source'::regclass, %s::uuid, %s::timestamptz, %s, %s)",
                            (row["feature_id"], valid_from, f"Replaced by {release}", who),
                        )
                rel_ws = c.execute(
                    "insert into meta.release (layer, name, notes, created_by, published_at) values ('ops.water_source', %s, %s, %s, now()) returning id",
                    (f"{release} — Range Wells", f"Imported {len(water_sources)} range water supply points from {src_path.name}", who),
                ).fetchone()
                for ws in water_sources:
                    c.execute(
                        "select meta.vwrite('ops.water_source'::regclass, null, %s, %s::timestamptz, %s, %s, %s)",
                        (db.jsonb(ws), valid_from, f"{release} — Range Wells", who, rel_ws["id"]),
                    )
    finally:
        if open_db:
            db.pool.close()
    return out


def main(argv=None):
    ap = argparse.ArgumentParser(prog="manage.py import-utilities")
    ap.add_argument("file", help="Path to separated utilities GeoPackage (.gpkg) or .zip")
    ap.add_argument("--release", default="Utilities 8400 (CFB Shilo)", help="meta.release name")
    ap.add_argument("--source", default="Utilities 8400.dwg", help="source attribute tag")
    ap.add_argument("--valid-from", default="2026-08-21", help="Valid-from date YYYY-MM-DD (default: 2026-08-21)")
    ap.add_argument("--skip-abandoned", action="store_true", help="Exclude abandoned/demolished utility features")
    ap.add_argument("--replace-source", action="store_true", help="Retire existing current features with the same source before loading")
    ap.add_argument("--dry-run", action="store_true", help="Inspect counts by class without writing to PostgreSQL")
    args = ap.parse_args(argv)

    res = import_file(
        Path(args.file),
        release=args.release,
        source=args.source,
        valid_from=args.valid_from,
        skip_abandoned=args.skip_abandoned,
        replace_source=args.replace_source,
        dry_run=args.dry_run,
        open_db=True,
    )
    print(f"Prepared {res['total_features']} utility features across {len(res['classes'])} classes (skipped {res['skipped_abandoned']} abandoned, {res['skipped_invalid']} invalid):")
    for c in res["classes"]:
        rel_s = f" | release #{c['release_id']}" if c["release_id"] else ""
        print(f"  {c['title']:18s} ({c['apwa']:6s}) -> {c['table']:22s} | {c['total']:5d} total ({c['active']:5d} active, {c['abandoned']:4d} aban) | vuln H={c['high']} M={c['moderate']} L={c['low']}{rel_s}")
    if res["dry_run"]:
        print("Dry run complete; no database changes made.")
