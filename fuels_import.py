"""Import a land-cover shapefile/GeoPackage/zip into `fuels.fuel_class` with CFB Shilo FBP crosswalk.

Usage:
    python manage.py import-fuels Dillon_2025_landcover.zip [--release "Fuels 2025 (Dillon Sentinel-2)"] [--min-ha 0.05] [--simplify-m 4] [--dry-run]

Explodes giant dissolved multipolygons into individual stand polygons so PostGIS GIST indexing
and Leaflet rendering stay fast, applies light UTM simplification (removing 10 m Sentinel
stair-stepping), reprojects to EPSG:4326, and writes a versioned release via `meta.vwrite`.
"""
import argparse
from collections import defaultdict
import json
from pathlib import Path
import tempfile
import zipfile

import pyogrio
from pyproj import CRS, Transformer
from shapely import make_valid
from shapely.geometry import MultiPolygon, Polygon, mapping
from shapely.ops import transform as shp_transform

import db

# CFB Shilo crosswalk: Dillon 2025 Sentinel-2 Final_Clas -> (fuel_class, fbp_equiv)
# Notes reflect local ground knowledge:
# - Coniferous is predominantly Scots/lodgepole pine plantations (C-6), with Range G mostly
#   larch/tamarack (deciduous conifer), SE dunes mostly white spruce (C-2), scattered white
#   spruce as mixedwood (M-1/M-2), and some native jack pine (C-3) in the NE.
# - Dillon's `Pine` class is known to be misclassified and tagged for field/imagery verification.
DILLON_CROSSWALK = {
    "100% Grass":        ("grass_100",          "O-1a / O-1b"),
    "50% Grass":         ("grass_50",           "O-1a / O-1b (sparse)"),
    "20% Grass":         ("grass_20",           "O-1a (very sparse)"),
    "Aspen_Bush":        ("aspen",              "D-1 / D-2"),
    "Coniferous":        ("conifer_plantation", "C-6 (verify: plantations; SE C-2 spruce; Range G larch)"),
    "Pine":              ("pine_unverified",    "C-6 / C-3 (verify: Sentinel Pine class unreliable)"),
    "Fen_Marsh":         ("fen_marsh",          "O-1b / Wetland"),
    "Riparian":          ("riparian",           "D-1 / M-1"),
    "Burn":              ("recent_burn",        "Non-fuel (2025 burn)"),
    "Bare_Soil":         ("bare_soil",          "Non-fuel"),
    "Roadway_Bare_Soil": ("roadway",            "Non-fuel"),
    "Water":             ("water",              "Non-fuel (water)"),
}


def _iter_polygons(geom):
    if geom is None or geom.is_empty:
        return
    if isinstance(geom, Polygon):
        yield geom
    elif isinstance(geom, MultiPolygon):
        for g in geom.geoms:
            if not g.is_empty:
                yield g
    elif hasattr(geom, "geoms"):
        for g in geom.geoms:
            yield from _iter_polygons(g)


def _open_vector(path: Path, tmpdir: str) -> Path:
    if path.suffix.lower() == ".zip":
        with zipfile.ZipFile(path) as zf:
            zf.extractall(tmpdir)
        shps = list(Path(tmpdir).rglob("*.shp"))
        if not shps:
            gpkgs = list(Path(tmpdir).rglob("*.gpkg"))
            if not gpkgs:
                raise SystemExit("No .shp or .gpkg found inside zip archive")
            return gpkgs[0]
        return shps[0]
    return path


def main(argv=None):
    ap = argparse.ArgumentParser(prog="manage.py import-fuels")
    ap.add_argument("file", help="Path to zipped shapefile (.zip), .shp, or .gpkg")
    ap.add_argument("--field", default="Final_Clas", help="Attribute column with land-cover class (default: Final_Clas)")
    ap.add_argument("--release", default="Fuels 2025 (Dillon Sentinel-2)", help="meta.release name")
    ap.add_argument("--source", default="Dillon 2025 Sentinel-2 land cover (crosswalked to FBP)", help="fuels.fuel_class.source value")
    ap.add_argument("--valid-from", default="2025-09-01", help="Valid-from date YYYY-MM-DD (default: 2025-09-01)")
    ap.add_argument("--min-ha", type=float, default=0.05, help="Drop sliver polygons smaller than this area in ha (default: 0.05)")
    ap.add_argument("--simplify-m", type=float, default=4.0, help="Topology-preserving simplification in metres (default: 4.0)")
    ap.add_argument("--skip-nonfuel", action="store_true", help="Exclude Bare_Soil, Roadway_Bare_Soil, and Water")
    ap.add_argument("--replace-source", action="store_true", help="Retire existing current features with the same source before loading")
    ap.add_argument("--dry-run", action="store_true", help="Inspect counts and hectares without writing to PostgreSQL")
    args = ap.parse_args(argv)

    src_path = Path(args.file)
    if not src_path.exists():
        raise SystemExit(f"File not found: {src_path}")

    min_m2 = args.min_ha * 10000.0
    nonfuel_raw = {"Bare_Soil", "Roadway_Bare_Soil", "Water"}

    with tempfile.TemporaryDirectory() as tmp:
        vec_path = _open_vector(src_path, tmp)
        info = pyogrio.read_info(vec_path)
        src_crs = CRS.from_user_input(info["crs"]) if info.get("crs") else CRS.from_epsg(2957)
        utm_crs = src_crs if src_crs.is_projected else CRS.from_epsg(2957)
        to_utm = None if src_crs == utm_crs else Transformer.from_crs(src_crs, utm_crs, always_xy=True).transform
        to_wgs = Transformer.from_crs(utm_crs, CRS.from_epsg(4326), always_xy=True).transform

        meta_cols, geom_arr, field_data = pyogrio.raw.read(vec_path, columns=[args.field])
        from shapely import from_wkb

        records = []
        stats_ha = defaultdict(float)
        stats_cnt = defaultdict(int)
        dropped = 0

        raw_vals = field_data[0]
        for wkb, raw_cls in zip(geom_arr, raw_vals):
            cls_name = str(raw_cls or "").strip()
            if args.skip_nonfuel and cls_name in nonfuel_raw:
                continue
            fc, fbp = DILLON_CROSSWALK.get(cls_name, (cls_name.lower().replace(" ", "_") or "other", "Unmapped"))
            g = from_wkb(wkb)
            if to_utm:
                g = shp_transform(to_utm, g)
            g = make_valid(g)
            for poly in _iter_polygons(g):
                area_m2 = poly.area
                if area_m2 < min_m2:
                    dropped += 1
                    continue
                if args.simplify_m > 0:
                    poly = poly.simplify(args.simplify_m, preserve_topology=True)
                    poly = make_valid(poly)
                for clean_p in _iter_polygons(poly):
                    if clean_p.area < min_m2:
                        continue
                    wgs = shp_transform(to_wgs, clean_p)
                    mp = MultiPolygon([wgs])
                    stats_ha[(cls_name, fc, fbp)] += clean_p.area / 10000.0
                    stats_cnt[(cls_name, fc, fbp)] += 1
                    records.append({
                        "fuel_class": fc,
                        "fbp_equiv": fbp,
                        "source": args.source,
                        "geom": mapping(mp),
                    })

    print(f"Prepared {len(records)} stand polygons (dropped {dropped} slivers < {args.min_ha} ha):")
    for (raw, fc, fbp), ha in sorted(stats_ha.items(), key=lambda kv: -kv[1]):
        print(f"  {raw:20s} -> {fc:20s} | {fbp:56s} | {stats_cnt[(raw, fc, fbp)]:5d} polys | {ha:8.1f} ha")

    if args.dry_run:
        print("Dry run complete; no database changes made.")
        return

    db.open_pool()
    try:
        with db.tx() as c:
            if args.replace_source:
                old = c.execute(
                    "select feature_id from fuels.fuel_class where recorded @> now() and valid @> now() and source = %s",
                    (args.source,),
                ).fetchall()
                for row in old:
                    c.execute(
                        "select meta.vretire('fuels.fuel_class'::regclass, %s::uuid, %s::timestamptz, %s, %s)",
                        (row["feature_id"], args.valid_from, f"Replaced by {args.release}", "import-fuels"),
                    )
                if old:
                    print(f"Retired {len(old)} existing polygons from source '{args.source}'.")

            rel = c.execute(
                "insert into meta.release (layer, name, notes, created_by, published_at) values ('fuels.fuel_class', %s, %s, 'import-fuels', now()) returning id",
                (args.release, f"Imported {len(records)} polygons from {src_path.name} (min_ha={args.min_ha}, simplify_m={args.simplify_m})"),
            ).fetchone()
            rid = rel["id"]

            for rec in records:
                c.execute(
                    "select meta.vwrite('fuels.fuel_class'::regclass, null, %s, %s::timestamptz, %s, 'import-fuels', %s)",
                    (db.jsonb(rec), args.valid_from, args.release, rid),
                )
        print(f"Loaded {len(records)} polygons into fuels.fuel_class as release #{rid} ('{args.release}').")
    finally:
        db.pool.close()
