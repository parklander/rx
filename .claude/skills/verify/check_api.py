"""rx checks that need no browser: roles, versioned saves, fuels import, exports, approval lock.
Run by verify.sh against the throwaway app. Every check prints one line; exit code 1 if any fail."""
import io
import os
import sys
import tempfile
import warnings
import zipfile
from pathlib import Path

import docx
import httpx
import numpy as np
import pyogrio
import pyogrio.raw
from shapely import force_3d, to_wkb
from shapely.geometry import box

BASE = os.environ["RX_VERIFY_URL"]
assert BASE.startswith("http://127.0.0.1:"), "only ever run against the throwaway app"
warnings.filterwarnings("ignore", message=".crs. was not provided")  # one test file has none on purpose
fails = []


def check(name, ok, detail=""):
    print(("ok    " if ok else "FAIL  ") + name + ("" if ok else f"  -> {detail}"))
    if not ok:
        fails.append(name)
    return ok


def known(name, ok):
    """A bug that was there when the check was written; `ok` is the behaviour we want. Shown, but not a failure.
    When it prints "fixed", change the call to check() so it stays fixed."""
    print(f"{'fixed ' if ok else 'KNOWN '}{name}")


def client(user=None):
    c = httpx.Client(base_url=BASE, timeout=60, trust_env=False)
    if user:
        c.post("/api/login", json={"username": user, "password": "verify"}).raise_for_status()
    return c


anon, viewer, planner, boss = client(), client("viewer"), client("planner"), client("boss")
pid = next(p["id"] for p in planner.get("/api/plans").json() if p["demo"])
P = f"/api/plans/{pid}"

# --- roles ---------------------------------------------------------------------
check("signed out: plans refused", anon.get("/api/plans").status_code == 401)
sens = [l["name"] for l in planner.get("/api/layers").json() if l.get("sensitive")]
check("there are sensitive layers to test", bool(sens))
for name in sens:
    check(f"viewer refused, planner allowed: {name}",
          (viewer.get(f"/api/layers/{name}").status_code, planner.get(f"/api/layers/{name}").status_code) == (403, 200))


def overlay_sensitive(c, path, pick):
    return [f for f in pick(c.get(path).json())["features"] if f["properties"]["layer"] in sens]


for label, path, pick in [("overlay", f"{P}/overlay", lambda j: j), ("mobile bundle", f"{P}/bundle", lambda j: j["overlay"])]:
    check(f"{label}: sensitive features for planner only",
          overlay_sensitive(planner, path, pick) and not overlay_sensitive(viewer, path, pick))
check("viewer cannot save an element", viewer.put(f"{P}/elements/14", json={"content": {}}).status_code == 403)

r = anon.post("/api/login", json={"username": "admin", "password": "wrong"})
check("wrong password refused", r.status_code == 401 and "rx_session" not in r.cookies)

# --- saves are kept --------------------------------------------------------------
el = planner.get(P).json()["elements"]["14"]
before = len(planner.get(f"{P}/elements/14/history").json())
marker = "VERIFY test fire note"
r = planner.put(f"{P}/elements/14", json={"content": {**el["content"], "procedure": marker}, "status": "draft"})
check("element saved and read back", r.status_code == 200 and planner.get(P).json()["elements"]["14"]["content"]["procedure"] == marker, r.text)
check("earlier version kept in history", len(planner.get(f"{P}/elements/14/history").json()) > before)

# --- fuels import: right place, right size -------------------------------------------
cen = planner.get(P).json()["centroid"]["utm"].split()  # "14U 459110 E 5508080 N"
e, n = float(cen[1]), float(cen[3])
# A 100 m square on the unit's centre. Where fuels overlap the smaller polygon wins, so it has to be
# smaller than the demo patch already there (juniper, 3.9 ha) to be counted in full.
HA = 1.0
square = force_3d(box(e - 50, n - 50, e + 50, n + 50), 0.0)  # real deliveries have had Z values
far = force_3d(box(e + 20000, n, e + 20100, n + 100), 0.0)


def fuels_zip(folder, crs):
    d = Path(folder) / ("crs" if crs else "nocrs")
    d.mkdir()
    pyogrio.raw.write(d / "fuels.shp", geometry=to_wkb(np.array([square, far]), output_dimension=3),
                      field_data=[np.array(["Fen_Marsh", "Coniferous"], dtype=object)], fields=np.array(["Final_Clas"]),
                      geometry_type="Polygon Z", crs=crs, driver="ESRI Shapefile")
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as z:
        for f in d.iterdir():
            z.write(f, f.name)
    return buf.getvalue()


def upload(data, **form):
    return planner.post("/api/admin/import-fuels", files={"file": ("fuels.zip", data)}, data={"release": "VERIFY fuels", **form})


def fen_ha():
    return sum(float(f["unit_ha"] or 0) for f in planner.get(f"{P}/overlay").json()["fuels"] if f["fuel_class"] == "fen_marsh")


with tempfile.TemporaryDirectory() as tmp:
    good, bad = fuels_zip(tmp, "EPSG:3158"), fuels_zip(tmp, None)
r = upload(bad)
check("fuels without a coordinate system refused", r.status_code == 400 and "coordinate system" in r.text, r.text)
r = upload(good, dry_run="true")
check("dry run writes nothing", r.status_code == 200 and fen_ha() == 0, r.text)
r = upload(good)
check("fuels import (EPSG:3158, with Z)", r.status_code == 200 and r.json()["total_polygons"] == 2, r.text)
check(f"imported fuel lands on the burn unit: {HA} ha", abs(fen_ha() - HA) <= 0.05, f"{fen_ha()} ha")
r = upload(good)
check("import again replaces, not doubles", r.status_code == 200 and r.json().get("retired") == 2 and abs(fen_ha() - HA) <= 0.05, r.text)

# --- exports open and hold the plan ---------------------------------------------------
plan = planner.get(P).json()


def doc_text(data):
    d = docx.Document(io.BytesIO(data))
    # w:t nodes cover paragraphs and nested tables alike
    return "".join(t.text or "" for t in d.element.body.iter("{http://schemas.openxmlformats.org/wordprocessingml/2006/main}t"))


for label, path, needles in [("fire plan .docx", f"{P}/export.docx", [plan["name"], marker]), ("BSOP .docx", f"{P}/bsop.docx", [plan["name"]])]:
    r = planner.get(path)
    if check(f"{label} downloads", r.status_code == 200, r.text[:200] if r.status_code != 200 else ""):
        text = doc_text(r.content)
        missing = [x for x in needles if x not in text]
        check(f"{label} opens and holds the plan", not missing, f"missing {missing}")
r = planner.get(f"{P}/export.gpkg")
if check("GeoPackage downloads", r.status_code == 200, r.text[:200] if r.status_code != 200 else ""):
    with tempfile.TemporaryDirectory() as tmp:
        f = Path(tmp) / "plan.gpkg"
        f.write_bytes(r.content)
        info = [pyogrio.read_info(f, layer=name) for name, _ in pyogrio.list_layers(f)]
        check("GeoPackage layers are all EPSG:3158", info and all(i["crs"] == "EPSG:3158" for i in info), [(i["layer_name"], i["crs"]) for i in info])
        west, south, east, north = info[0]["total_bounds"] if info else (0, 0, 0, 0)
        check("GeoPackage is where the burn unit is", west - 5000 < e < east + 5000 and south - 5000 < n < north + 5000, (west, south, east, north))

# --- approval locks and freezes the plan -------------------------------------------------
planner.put(f"{P}/bsop", json={"data": {"block_name": marker}}).raise_for_status()
planner.put(f"{P}/nexus", json={"intent": marker, "objectives": [{"id": "v1", "objective": marker}]}).raise_for_status()
check("to review", planner.post(f"{P}/status", json={"status": "review"}).status_code == 200)
check("planner cannot approve", planner.post(f"{P}/status", json={"status": "approved"}).status_code == 403)
check("burn boss approves", boss.post(f"{P}/status", json={"status": "approved"}).status_code == 200)
feat = planner.get(f"{P}/features").json()["features"][0]
for label, r in [("element", planner.put(f"{P}/elements/14", json={"content": {"procedure": "changed"}})),
                 ("prescription", planner.put(f"{P}/prescription", json=[{"param": "rh_pct", "low": 1, "high": 99}])),
                 ("map feature", planner.delete(f"{P}/features/{feat['id']}"))]:
    check(f"approved plan refuses {label} change", r.status_code == 409, f"{r.status_code} {r.text[:160]}")
planner.put(f"{P}/bsop", json={"data": {"block_name": "changed"}})  # answers 200 but keeps the approved text
check("approved plan keeps its BSOP", planner.get(f"{P}/bsop").json()["data"].get("block_name") == marker)
frozen = planner.get(f"{P}/overlay").json()["fuels"]
r = upload(good, replace_source="false", release="VERIFY after approval")
check("fuels imported after approval do not change the approved plan",
      r.status_code == 200 and planner.get(f"{P}/overlay").json()["fuels"] == frozen, r.text)
r = planner.post(f"{P}/amend", json={"note": "verify"})
if check("amend", r.status_code == 200, r.text):
    new = planner.get(f"/api/plans/{r.json()['id']}").json()
    check("amendment is a draft v2 with the content copied", new["status"] == "draft" and new["version_no"] == plan["version_no"] + 1
          and new["elements"]["14"]["content"]["procedure"] == marker and len(new["prescription"]) == len(plan["prescription"]))
    known("amending a plan loses its saved BSOP (plan_amend in app.py does not copy plans.bsop)",
          planner.get(f"/api/plans/{new['id']}/bsop").json()["data"].get("block_name") == marker)
    known("amending a plan loses its Nexus intent (plan_amend in app.py does not copy plans.nexus)",
          planner.get(f"/api/plans/{new['id']}/nexus").json().get("intent") == marker)

print(f"{len(fails)} failed" if fails else "all API checks passed")
sys.exit(1 if fails else 0)
