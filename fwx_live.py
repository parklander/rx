"""Live weather station proxy from companion fwx.rtams.ca (e.g. WS90 crew station)
plus real-time check against a burn plan's Element 7 prescription & ignition variants."""
from datetime import datetime, timezone
import os
import time

from fastapi import APIRouter, Depends, HTTPException, Query
import httpx

import auth
import db
import forecast

router = APIRouter()

FWX_BASE = os.environ.get("RX_FWX_URL", "https://fwx.rtams.ca").rstrip("/")
_CACHE: dict[str, tuple[float, dict]] = {}
_CACHE_TTL = 20.0  # seconds

COMPASS = ["N", "NNE", "NE", "ENE", "E", "ESE", "SE", "SSE", "S", "SSW", "SW", "WSW", "W", "WNW", "NW", "NNW"]


def _compass(deg):
    if deg is None:
        return ""
    return COMPASS[round((float(deg) % 360) / 22.5) % 16]


def _normalize_station(s: dict, now_dt: datetime) -> dict:
    t_str = s.get("t")
    age_min = None
    if t_str:
        try:
            dt = datetime.fromisoformat(str(t_str).replace("Z", "+00:00"))
            age_min = max(0, round((now_dt - dt).total_seconds() / 60.0, 1))
        except Exception:
            pass
    wd = s.get("wd")
    return {
        "id": s.get("id"),
        "name": s.get("name") or s.get("id"),
        "src": s.get("src"),
        "owner": s.get("owner"),
        "provisional": bool(s.get("provisional")),
        "lat": s.get("lat"),
        "lon": s.get("lon"),
        "t": t_str,
        "age_min": age_min,
        "stale": age_min is not None and age_min > 30,
        "temp_c": s.get("temp"),
        "rh_pct": s.get("rh"),
        "wind_kmh": s.get("ws"),
        "gust_kmh": s.get("gust"),
        "wind_dir_deg": wd,
        "wind_compass": _compass(wd),
        "precip_mm": s.get("rain1h"),
        "pressure_hpa": s.get("pres"),
    }


def fetch_live_stations(src: str = "CREW") -> dict:
    key = f"obs:{src}"
    now_ts = time.monotonic()
    hit = _CACHE.get(key)
    if hit and (now_ts - hit[0]) < _CACHE_TTL:
        return hit[1]
    try:
        r = httpx.get(f"{FWX_BASE}/api/obs", params={"src": src}, timeout=10.0)
        r.raise_for_status()
        raw = r.json()
    except Exception as e:
        if hit:
            return {**hit[1], "cached_fallback": True, "error": str(e)}
        raise HTTPException(502, f"Could not reach fwx.rtams.ca: {e}")

    now_dt = datetime.now(timezone.utc)
    stations = [_normalize_station(s, now_dt) for s in (raw.get("stations") or [])]
    out = {
        "source": FWX_BASE,
        "fetched_at": now_dt.isoformat(),
        "stations": stations,
    }
    _CACHE[key] = (now_ts, out)
    return out


@router.get("/api/weather/live")
def weather_live(src: str = Query("CREW"), user=Depends(auth.current_user)):
    allowed = [x for x in src.split(",") if x in ("CREW", "MB", "ECCC")]
    use_src = ",".join(allowed) or "CREW"
    return fetch_live_stations(use_src)


@router.get("/api/weather/live/{sid:path}/history")
def weather_live_history(sid: str, user=Depends(auth.current_user)):
    try:
        r = httpx.get(f"{FWX_BASE}/api/obs/history/{sid}", timeout=10.0)
        r.raise_for_status()
        return r.json()
    except Exception as e:
        raise HTTPException(502, f"Could not fetch station history from fwx.rtams.ca: {e}")


@router.get("/api/plans/{pid}/live-wx-check")
def plan_live_wx_check(pid: int, src: str = Query("CREW"), user=Depends(auth.current_user)):
    """Compare live crew weather station(s) against this plan's Element 7 prescription & ignition variants."""
    if not db.one("select 1 from plans.plan where id = %s", (pid,)):
        raise HTTPException(404, "no such plan")
    params = db.all("select param, low, high, note from plans.prescription_param where plan_id = %s", (pid,))
    variants = db.all("select id, name, wind_dir_min, wind_dir_max from plans.ignition_variant where plan_id = %s order by id", (pid,))

    live = fetch_live_stations(src)
    checked = []
    for st in live["stations"]:
        checks = []
        fails = []
        for p in params:
            k = p["param"]
            if k not in forecast.WEATHER_PARAMS and k != "gust_kmh":
                continue
            val = st.get(k)
            lo = float(p["low"]) if p["low"] is not None else None
            hi = float(p["high"]) if p["high"] is not None else None
            ok = True
            if val is not None:
                v = float(val)
                if lo is not None and v < lo:
                    ok = False
                    fails.append(f"{k} {v:g} < {lo:g}")
                if hi is not None and v > hi:
                    ok = False
                    fails.append(f"{k} {v:g} > {hi:g}")
            checks.append({"param": k, "value": val, "low": lo, "high": hi, "ok": ok})

        wd = st.get("wind_dir_deg")
        matched_variants = [
            {"id": v["id"], "name": v["name"], "wind_dir_min": float(v["wind_dir_min"]), "wind_dir_max": float(v["wind_dir_max"])}
            for v in variants
            if forecast._in_sector(wd, float(v["wind_dir_min"]), float(v["wind_dir_max"]))
        ]
        if variants and wd is not None and not matched_variants:
            fails.append(f"wind from {round(wd)}° ({st['wind_compass']}) matches no approved variant")

        in_rx = (len(fails) == 0) and (len(checks) > 0 or len(variants) > 0)
        checked.append({
            **st,
            "in_rx": in_rx,
            "has_rx": len(checks) > 0 or len(variants) > 0,
            "checks": checks,
            "fails": fails,
            "matched_variants": matched_variants,
        })

    return {
        "source": live["source"],
        "fetched_at": live["fetched_at"],
        "stations": checked,
    }
