"""Import a land-cover shapefile/GeoPackage/zip into `fuels.fuel_class` with CFB Shilo FBP crosswalk.

Usage:
    python manage.py import-fuels Dillon_2025_landcover.zip [--release "Fuels 2025 (Dillon Sentinel-2)"] [--min-ha 0.05] [--simplify-m 4] [--src-crs EPSG:3158] [--dry-run]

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
import pyogrio.raw
from pyproj import CRS, Transformer
from shapely import force_2d, make_valid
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


# Areas, sliver filtering and simplification are done in metres on this grid. Shilo is in UTM zone 14.
MEASURE_CRS = CRS.from_epsg(3158)  # NAD83(CSRS) / UTM 14N


def _source_crs(file_crs, override, name: str) -> CRS:
    """The file's own CRS; `override` only when the file has none. Never guess: a wrong guess puts every
    polygon in the wrong place (or the wrong zone) without any error."""
    if file_crs:
        return CRS.from_user_input(file_crs)
    if override:
        return CRS.from_user_input(override)
    raise ValueError(
        f"{name} has no coordinate system (a shapefile needs its .prj file). Add the .prj to the zip, "
        "export it again as a GeoPackage, or give the CRS with --src-crs (for example EPSG:3158 or EPSG:26914)."
    )


def _measure_crs(src: CRS) -> CRS:
    """Use the source grid if it is already a metric Transverse Mercator (UTM, MTM) grid, else UTM 14N.
    Geographic and Web Mercator sources would give wrong areas (Web Mercator about 2.4x at Shilo)."""
    op = src.coordinate_operation
    if src.is_projected and op is not None and op.method_name.startswith("Transverse Mercator") \
            and all(a.unit_name in ("metre", "meter") for a in src.axis_info):
        return src
    return MEASURE_CRS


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


def import_file(
    src_path: Path,
    field: str = "Final_Clas",
    release: str = "Fuels 2025 (Dillon Sentinel-2)",
    source: str = "Dillon 2025 Sentinel-2 land cover (crosswalked to FBP)",
    valid_from: str = "2025-09-01",
    min_ha: float = 0.05,
    simplify_m: float = 4.0,
    skip_nonfuel: bool = False,
    replace_source: bool = False,
    dry_run: bool = False,
    who: str = "import-fuels",
    open_db: bool = False,
    src_crs=None,
) -> dict:
    src_path = Path(src_path)
    if not src_path.exists():
        raise FileNotFoundError(f"File not found: {src_path}")

    min_m2 = float(min_ha) * 10000.0
    nonfuel_raw = {"Bare_Soil", "Roadway_Bare_Soil", "Water"}

    with tempfile.TemporaryDirectory() as tmp:
        vec_path = _open_vector(src_path, tmp)
        info = pyogrio.read_info(vec_path)
        src_crs = _source_crs(info.get("crs"), src_crs, vec_path.name)
        utm_crs = _measure_crs(src_crs)
        to_utm = None if src_crs == utm_crs else Transformer.from_crs(src_crs, utm_crs, always_xy=True).transform
        to_wgs = Transformer.from_crs(utm_crs, CRS.from_epsg(4326), always_xy=True).transform

        raw_fields = info.get("fields")
        avail = [str(x) for x in raw_fields] if raw_fields is not None else []
        use_field = field if field in avail else (avail[0] if avail else field)
        _, _, geom_arr, field_data = pyogrio.raw.read(vec_path, columns=[use_field])
        from shapely import from_wkb

        records = []
        stats_ha = defaultdict(float)
        stats_cnt = defaultdict(int)
        dropped = 0

        raw_vals = field_data[0]
        for wkb, raw_cls in zip(geom_arr, raw_vals):
            cls_name = str(raw_cls or "").strip()
            if skip_nonfuel and cls_name in nonfuel_raw:
                continue
            fc, fbp = DILLON_CROSSWALK.get(cls_name, (cls_name.lower().replace(" ", "_") or "other", "Unmapped"))
            g = force_2d(from_wkb(wkb))
            if to_utm:
                g = shp_transform(to_utm, g)
            g = make_valid(g)
            for poly in _iter_polygons(g):
                if poly.area < min_m2:
                    dropped += 1
                    continue
                if simplify_m > 0:
                    poly = make_valid(poly.simplify(simplify_m, preserve_topology=True))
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
                        "source": source,
                        "geom": mapping(mp),
                    })

    classes = [
        {"raw": raw, "fuel_class": fc, "fbp_equiv": fbp, "polygons": stats_cnt[(raw, fc, fbp)], "ha": round(ha, 1)}
        for (raw, fc, fbp), ha in sorted(stats_ha.items(), key=lambda kv: -kv[1])
    ]
    out = {
        "dry_run": dry_run,
        "release": release,
        "field": use_field,
        "total_polygons": len(records),
        "dropped_slivers": dropped,
        "total_ha": round(sum(c["ha"] for c in classes), 1),
        "classes": classes,
        "release_id": None,
        "retired": 0,
    }
    if dry_run:
        return out

    if open_db:
        db.open_pool()
    try:
        with db.tx() as c:
            if replace_source:
                old = c.execute(
                    "select feature_id from fuels.fuel_class where recorded @> now() and valid @> now() and source = %s",
                    (source,),
                ).fetchall()
                for row in old:
                    c.execute(
                        "select meta.vretire('fuels.fuel_class'::regclass, %s::uuid, %s::timestamptz, %s, %s)",
                        (row["feature_id"], valid_from, f"Replaced by {release}", who),
                    )
                out["retired"] = len(old)

            rel = c.execute(
                "insert into meta.release (layer, name, notes, created_by, published_at) values ('fuels.fuel_class', %s, %s, %s, now()) returning id",
                (release, f"Imported {len(records)} polygons from {src_path.name} (min_ha={min_ha}, simplify_m={simplify_m})", who),
            ).fetchone()
            rid = rel["id"]
            out["release_id"] = rid

            for rec in records:
                c.execute(
                    "select meta.vwrite('fuels.fuel_class'::regclass, null, %s, %s::timestamptz, %s, %s, %s)",
                    (db.jsonb(rec), valid_from, release, who, rid),
                )
    finally:
        if open_db:
            db.pool.close()
    return out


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
    ap.add_argument("--src-crs", help="CRS to use only if the file has none, e.g. EPSG:3158 (the import stops otherwise)")
    args = ap.parse_args(argv)

    res = import_file(
        Path(args.file),
        field=args.field,
        release=args.release,
        source=args.source,
        valid_from=args.valid_from,
        min_ha=args.min_ha,
        simplify_m=args.simplify_m,
        skip_nonfuel=args.skip_nonfuel,
        replace_source=args.replace_source,
        dry_run=args.dry_run,
        open_db=True,
        src_crs=args.src_crs,
    )
    print(f"Prepared {res['total_polygons']} stand polygons (dropped {res['dropped_slivers']} slivers < {args.min_ha} ha):")
    for c in res["classes"]:
        print(f"  {c['raw']:20s} -> {c['fuel_class']:20s} | {c['fbp_equiv']:56s} | {c['polygons']:5d} polys | {c['ha']:8.1f} ha")
    if res["dry_run"]:
        print("Dry run complete; no database changes made.")
    else:
        print(f"Loaded {res['total_polygons']} polygons into fuels.fuel_class as release #{res['release_id']} ('{res['release']}').")
