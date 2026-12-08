"""Objectives-Prescription-Assessment Nexus & provider-agnostic AI assistant for rx.

Supports Anthropic, OpenAI, and Google Gemini via existing `httpx` (no extra SDKs).
Configuration (environment variables / /etc/rx.env):
  RX_AI_PROVIDER   anthropic | openai | gemini (auto-detected from API key env vars if unset)
  RX_AI_API_KEY    API key (falls back to ANTHROPIC_API_KEY / OPENAI_API_KEY / GEMINI_API_KEY)
  RX_AI_MODEL      Optional model override
  RX_AI_BASE_URL   Optional base URL override (e.g. OpenAI-compatible self-hosted endpoint)
"""
from datetime import datetime, timezone
import json
import logging
import os
from pathlib import Path
import re
from typing import Any

from fastapi import APIRouter, Body, Depends, HTTPException
import httpx

import auth
import db

log = logging.getLogger("rx.ai")
router = APIRouter()

LOCKED = ("approved", "implemented", "closed")
VALID_PARAMS = {
    "temp_c", "rh_pct", "wind_kmh", "gust_kmh", "wind_dir_deg",
    "ffmc", "isi", "bui", "fwi", "dmc", "dc", "curing_pct",
    "mixing_height_m", "vent_index", "rain_mm",
}
DEFAULT_MODELS = {
    "anthropic": "claude-sonnet-5-5",
    "openai": "gpt-4.1",
    "gemini": "gemini-2.5-flash",
}
ASSESSMENT_KEYS = ("pre_baseline", "burn_observed", "post_result", "outcome", "outcome_note")


# --- LLM provider config & call -----------------------------------------------
def ai_config() -> dict:
    prov = (os.environ.get("RX_AI_PROVIDER") or "").strip().lower()
    key = (os.environ.get("RX_AI_API_KEY") or "").strip()
    if not prov:
        if os.environ.get("ANTHROPIC_API_KEY"):
            prov = "anthropic"
        elif os.environ.get("OPENAI_API_KEY"):
            prov = "openai"
        elif os.environ.get("GEMINI_API_KEY"):
            prov = "gemini"
    if not key:
        if prov == "anthropic":
            key = (os.environ.get("ANTHROPIC_API_KEY") or "").strip()
        elif prov == "openai":
            key = (os.environ.get("OPENAI_API_KEY") or "").strip()
        elif prov == "gemini":
            key = (os.environ.get("GEMINI_API_KEY") or "").strip()
    model = (os.environ.get("RX_AI_MODEL") or "").strip() or DEFAULT_MODELS.get(prov, "")
    base_url = (os.environ.get("RX_AI_BASE_URL") or "").strip().rstrip("/")
    return {
        "configured": bool(prov in DEFAULT_MODELS and key),
        "provider": prov or None,
        "model": model or None,
        "api_key": key or None,
        "base_url": base_url or None,
    }


def _public_ai_status() -> dict:
    cfg = ai_config()
    return {"configured": cfg["configured"], "provider": cfg["provider"], "model": cfg["model"]}


def _extract_json(text: str) -> dict:
    s = (text or "").strip()
    if s.startswith("```"):
        s = re.sub(r"^```(?:json)?\s*", "", s)
        s = re.sub(r"\s*```\s*$", "", s)
    i, j = s.find("{"), s.rfind("}")
    if i >= 0 and j > i:
        s = s[i : j + 1]
    return json.loads(s)


def _load_local_guidance() -> str:
    p = Path(__file__).resolve().parent / "guidance" / "pms484_nexus.md"
    try:
        txt = p.read_text(encoding="utf-8").strip()
        return f"\n\n--- LOCAL PROGRAM & PMS 484 GUIDANCE ---\n{txt}" if txt else ""
    except OSError:
        return ""


def _call_llm(system_prompt: str, user_prompt: str, max_tokens: int = 8000) -> tuple[dict, dict]:
    system_prompt = system_prompt + _load_local_guidance()
    cfg = ai_config()
    if not cfg["configured"]:
        raise HTTPException(
            503,
            "AI is not configured on the server. Set RX_AI_PROVIDER (anthropic|openai|gemini) and RX_AI_API_KEY in /etc/rx.env.",
        )
    prov, key, model, base = cfg["provider"], cfg["api_key"], cfg["model"], cfg["base_url"]
    timeout = httpx.Timeout(120.0, connect=15.0)
    stop_reason = None
    try:
        with httpx.Client(timeout=timeout) as client:
            if prov == "anthropic":
                url = f"{base or 'https://api.anthropic.com'}/v1/messages"
                r = client.post(
                    url,
                    headers={
                        "x-api-key": key,
                        "anthropic-version": "2023-06-01",
                        "content-type": "application/json",
                    },
                    json={
                        "model": model,
                        "max_tokens": max(max_tokens, 16000),
                        "system": system_prompt,
                        "messages": [{"role": "user", "content": user_prompt}],
                    },
                )
                r.raise_for_status()
                data = r.json()
                stop_reason = data.get("stop_reason")
                text = "".join(b.get("text", "") for b in data.get("content", []) if b.get("type") == "text")
            elif prov == "openai":
                url = f"{base or 'https://api.openai.com'}/v1/chat/completions"
                r = client.post(
                    url,
                    headers={"Authorization": f"Bearer {key}", "Content-Type": "application/json"},
                    json={
                        "model": model,
                        "temperature": 0.2,
                        "response_format": {"type": "json_object"},
                        "messages": [
                            {"role": "system", "content": system_prompt},
                            {"role": "user", "content": user_prompt},
                        ],
                    },
                )
                r.raise_for_status()
                data = r.json()
                text = data["choices"][0]["message"]["content"]
            elif prov == "gemini":
                root = base or "https://generativelanguage.googleapis.com"
                url = f"{root}/v1beta/models/{model}:generateContent?key={key}"
                r = client.post(
                    url,
                    headers={"Content-Type": "application/json"},
                    json={
                        "system_instruction": {"parts": [{"text": system_prompt}]},
                        "contents": [{"role": "user", "parts": [{"text": user_prompt}]}],
                        "generationConfig": {"temperature": 0.2, "responseMimeType": "application/json"},
                    },
                )
                r.raise_for_status()
                data = r.json()
                parts = data["candidates"][0]["content"]["parts"]
                text = "".join(p.get("text", "") for p in parts)
            else:
                raise HTTPException(400, f"Unsupported AI provider: {prov}")
    except httpx.HTTPStatusError as e:
        log.warning("AI HTTP error (%s): %s %s", prov, e.response.status_code, e.response.text[:400])
        detail = ""
        try:
            err = e.response.json().get("error")
            detail = err.get("message") if isinstance(err, dict) else str(err or "")
        except Exception:
            detail = e.response.text[:200]
        raise HTTPException(502, f"AI provider ({prov}, model={model}) HTTP {e.response.status_code}: {detail}")
    except httpx.RequestError as e:
        log.warning("AI request failed (%s): %s", prov, e)
        raise HTTPException(502, f"Could not reach AI provider ({prov}): {e}")
    try:
        return _extract_json(text), {"provider": prov, "model": model}
    except Exception as e:
        log.warning("AI returned non-JSON (stop=%s): %s | %s", stop_reason, e, (text or "")[:400])
        raise HTTPException(502, f"AI response was not valid JSON (stop={stop_reason}): {e}")


# --- DB helpers ---------------------------------------------------------------
def _plan(pid: int) -> dict:
    p = db.one("select * from plans.plan where id = %s", (pid,))
    if not p:
        raise HTTPException(404, "no such plan")
    return p


def _editable(pid: int) -> dict:
    p = _plan(pid)
    if p["status"] in LOCKED:
        raise HTTPException(409, f"plan is {p['status']}: amend it to make changes")
    return p


def _seed_objectives_from_e5(e5_content: dict) -> list[dict]:
    rows = (e5_content or {}).get("objectives") or []
    out = []
    for i, r in enumerate(rows, 1):
        if not any((r.get("objective"), r.get("measure"), r.get("target"))):
            continue
        out.append({
            "id": f"obj-{i}",
            "kind": r.get("type") or "resource",
            "why": "",
            "objective": r.get("objective") or "",
            "fire_effect": "",
            "indicator": r.get("measure") or "",
            "target": r.get("target") or "",
            "when": r.get("when") or "",
            "rx_link": "",
            "pre_method": "",
            "during_method": "",
            "post_method": "",
            "pre_baseline": "",
            "burn_observed": "",
            "post_result": "",
            "outcome": "pending",
            "outcome_note": "",
        })
    return out


def summarize_for_plan(pid: int) -> dict:
    """Compact nexus payload attached to plan_get() for desktop, mobile (/m), and Word export."""
    try:
        row = db.one("select intent, objectives, brief, updated_at, updated_by from plans.nexus where plan_id = %s", (pid,))
        rev = db.one(
            "select id, kind, provider, model, score, summary, findings, created_at, created_by "
            "from plans.ai_review where plan_id = %s and kind = 'audit' order by id desc limit 1",
            (pid,),
        )
    except Exception:
        return {"intent": "", "objectives": [], "brief": {}, "latest_review": None}
    return {
        "intent": (row or {}).get("intent") or "",
        "objectives": (row or {}).get("objectives") or [],
        "brief": (row or {}).get("brief") or {},
        "updated_at": db._plain(row)["updated_at"] if row else None,
        "updated_by": (row or {}).get("updated_by"),
        "latest_review": db._plain(rev) if rev else None,
    }


def _gather_context(pid: int) -> dict:
    p = db._plain(_plan(pid))
    els = {r["code"]: (r["content"] or {}) for r in db.all("select code, content from plans.element where plan_id = %s", (pid,))}
    rx = [db._plain(r) for r in db.all("select param, low, high, note from plans.prescription_param where plan_id = %s order by id", (pid,))]
    feats = db.all(
        "select kind, label, round((ST_Area(geom::geography)/10000)::numeric, 2) area_ha, "
        "round(ST_Length(geom::geography)::numeric) length_m from plans.feature where plan_id = %s",
        (pid,),
    )
    unit_ha = round(sum(float(f["area_ha"] or 0) for f in feats if f["kind"] == "burn_unit"), 1)
    fuels = []
    values = []
    try:
        ov = db.all("select layer, zone, props from plans.overlay(%s)", (pid,))
        for r in ov:
            pr = r["props"] or {}
            if r["layer"] == "fuels.fuel_class":
                fuels.append({"fuel_class": pr.get("fuel_class"), "zone": r["zone"]})
            elif r["layer"] not in ("ops.road", "ops.fireguard"):
                values.append({
                    "layer": r["layer"],
                    "zone": r["zone"],
                    "name": pr.get("name") or pr.get("species") or pr.get("kind"),
                    "detail": pr.get("status") or pr.get("vulnerability") or pr.get("measure") or "",
                })
    except Exception:
        pass
    receptors = []
    try:
        receptors = [
            db._plain(r)
            for r in db.all(
                """with u as (select ST_Centroid(ST_Union(geom)) g from plans.feature where plan_id = %s and kind = 'burn_unit'),
                        k as (select coalesce(as_of, now()) t from plans.plan where id = %s)
                   select r.name, r.kind, r.sensitivity,
                          round((ST_Distance(r.geom::geography, u.g::geography)/1000)::numeric, 1) km,
                          round(degrees(ST_Azimuth(u.g, r.geom))::numeric) bearing
                   from smoke.receptor r, u, k
                   where u.g is not null and r.recorded @> k.t and r.valid @> k.t
                     and ST_DWithin(r.geom::geography, u.g::geography, 40000)
                   order by km limit 12""",
                (pid, pid),
            )
        ]
    except Exception:
        pass
    visits = []
    try:
        vrows = db.all(
            "select v.kind, v.title, v.started_at, r.kind as rec_kind, r.topic, r.status, r.note, r.data "
            "from field.visit v left join field.record r on r.visit_id = v.id "
            "where v.plan_id in (select plans.lineage(%s)) order by v.started_at desc limit 30",
            (pid,),
        )
        visits = [db._plain(r) for r in vrows]
    except Exception:
        pass
    nex = summarize_for_plan(pid)
    return {
        "plan": {
            "id": p["id"],
            "name": p["name"],
            "unit_name": p.get("unit_name"),
            "admin_unit": p.get("admin_unit") or "CFB Shilo",
            "planned_window": p.get("planned_window"),
            "complexity": p.get("complexity"),
            "area_ha": unit_ha,
        },
        "features_summary": {
            "ignition_units": [f["label"] for f in feats if f["kind"] == "ignition_unit"],
            "holding_lines_m": sum(int(f["length_m"] or 0) for f in feats if f["kind"] == "holding_line"),
            "test_fire_sites": [f["label"] for f in feats if f["kind"] == "test_fire_site"],
        },
        "fuels": fuels[:20],
        "values": values[:25],
        "smoke_receptors_40km": receptors,
        "elements": {k: els.get(k) or {} for k in ("4", "5", "7", "8", "14", "15", "19", "20", "21")},
        "prescription_params": rx,
        "nexus": {"intent": nex["intent"], "objectives": nex["objectives"]},
        "field_visits": visits[:20],
    }


# --- Deterministic PMS 484 Nexus checks (always runs, even without AI key) ----
VAGUE_RE = re.compile(r"\b(improve|enhance|maintain|promote|benefit|better|good|healthy)\b", re.I)


def _deterministic_audit(ctx: dict) -> list[dict]:
    findings = []
    els = ctx["elements"]
    e5_rows = (els.get("5") or {}).get("objectives") or []
    nex_objs = (ctx.get("nexus") or {}).get("objectives") or []
    rx = ctx.get("prescription_params") or []
    e7 = els.get("7") or {}
    e8 = els.get("8") or {}
    e14 = els.get("14") or {}
    e20_rows = (els.get("20") or {}).get("monitoring") or []

    if not e5_rows and not nex_objs:
        findings.append({
            "severity": "error",
            "elements": ["5"],
            "title": "No objectives defined",
            "detail": "Element 5 has no resource or prescribed fire objectives.",
            "suggestion": "Use the Nexus Draft Wizard or add measurable resource and fire objectives explaining WHY this block is being burned.",
        })
    else:
        for idx, r in enumerate(e5_rows, 1):
            obj = (r.get("objective") or "").strip()
            tgt = str(r.get("target") or "").strip()
            meas = (r.get("measure") or "").strip()
            if obj and (not tgt or not meas):
                findings.append({
                    "severity": "error",
                    "elements": ["5"],
                    "title": f"Objective #{idx} is not measurable",
                    "detail": f"'{obj}' is missing a concrete measurement method or quantitative target.",
                    "suggestion": "PMS 484 requires measurable objectives: specify the indicator (e.g. % fine fuel consumption, stem top-kill %) and pass/fail threshold.",
                })
            elif obj and VAGUE_RE.search(obj) and not re.search(r"\d", obj + " " + tgt):
                findings.append({
                    "severity": "warn",
                    "elements": ["5"],
                    "title": f"Objective #{idx} uses vague language without numeric threshold",
                    "detail": f"'{obj}' (target: '{tgt}') may be hard to evaluate post-burn.",
                    "suggestion": "Replace subjective wording with a measurable landscape indicator and numeric range.",
                })

    if not (e7.get("narrative") or "").strip():
        findings.append({
            "severity": "error",
            "elements": ["7", "5"],
            "title": "Missing Element 7A prescription narrative",
            "detail": "Element 7A must explain how the prescribed fire behaviour will achieve Element 5 objectives.",
            "suggestion": "Describe why the low end of the prescription is hot/dry enough to meet objectives and why the high end stays within control and ecological limits.",
        })

    if not rx:
        findings.append({
            "severity": "error",
            "elements": ["7"],
            "title": "No prescription parameters set",
            "detail": "Element 7B has no weather or FWI parameter bounds.",
            "suggestion": "Add temperature, RH, wind, and Canadian FWI parameters (FFMC, ISI, BUI, curing %) tied to your objectives.",
        })
    else:
        rx_map = {r["param"]: r for r in rx}
        for r in rx:
            lo, hi = r.get("low"), r.get("high")
            if lo is not None and hi is not None and float(lo) > float(hi):
                findings.append({
                    "severity": "error",
                    "elements": ["7"],
                    "title": f"Inverted range for {r['param']}",
                    "detail": f"Low ({lo}) is greater than High ({hi}).",
                    "suggestion": "Swap or correct the Low and High bounds.",
                })
        missing_core = [k for k in ("temp_c", "rh_pct", "wind_kmh", "ffmc") if k not in rx_map]
        if missing_core:
            findings.append({
                "severity": "warn",
                "elements": ["7"],
                "title": "Core weather/FWI parameters missing",
                "detail": f"Missing standard parameters: {', '.join(missing_core)}.",
                "suggestion": "Include Temperature, RH, 10-m wind, and FFMC (plus ISI/BUI/curing % as needed for the fuel type).",
            })
        no_note = [r["param"] for r in rx if not (r.get("note") or "").strip()]
        if len(no_note) == len(rx):
            findings.append({
                "severity": "info",
                "elements": ["7", "5"],
                "title": "Prescription parameters lack rationale notes",
                "detail": "None of the Element 7B parameters explain how their bounds tie to objectives or containment.",
                "suggestion": "Add concise rationale notes so the burn boss and crew know why each bound matters.",
            })

    # Element 20 monitoring check
    mon_whats = {(m.get("what") or "").lower() for m in e20_rows}
    if "objectives" not in mon_whats:
        findings.append({
            "severity": "error",
            "elements": ["20", "5"],
            "title": "No objective-assessment monitoring in Element 20",
            "detail": "Element 20 has no monitoring row with What = 'objectives' to verify whether Element 5 targets were met.",
            "suggestion": "Add pre-burn baseline and post-burn evaluation rows linked directly to each Element 5 objective.",
        })
    has_pre = any("pre" in (m.get("when") or "").lower() for m in e20_rows)
    has_post = any("post" in (m.get("when") or "").lower() or "week" in (m.get("when") or "").lower() or "year" in (m.get("when") or "").lower() for m in e20_rows)
    if e5_rows and (not has_pre or not has_post):
        findings.append({
            "severity": "warn",
            "elements": ["20", "5"],
            "title": "Incomplete pre-burn / post-burn monitoring cycle",
            "detail": "Objectives cannot be rigorously evaluated without both a pre-burn baseline and a post-burn measurement.",
            "suggestion": "Define both pre-burn baseline sampling (e.g. fuel plots / photo points) and post-burn reassessment timing in Element 20.",
        })

    # Element 14 test fire criteria
    crit = [c for c in (e14.get("criteria") or []) if (c.get("acceptable") or "").strip()]
    if not crit:
        findings.append({
            "severity": "warn",
            "elements": ["14", "7"],
            "title": "Element 14 test fire acceptance criteria are blank",
            "detail": "No acceptable ranges are entered for ROS, flame length, spotting, or smoke.",
            "suggestion": "Populate test fire acceptance ranges matching Element 7 expected fire behaviour so the burn boss has clear GO/NO-GO cues.",
        })

    # Element 8 MBCA nesting window check (May 15 - Aug 15)
    for w in (e8.get("windows") or []):
        wf, wt = (w.get("from") or ""), (w.get("to") or "")
        if len(wf) >= 10 and len(wt) >= 10:
            mf, mt = wf[5:10], wt[5:10]
            if mf <= "08-15" and mt >= "05-15":
                findings.append({
                    "severity": "warn",
                    "elements": ["8"],
                    "title": "Burn window overlaps MBCA nesting period (May 15 – Aug 15)",
                    "detail": f"Window {wf} to {wt} intersects the migratory bird nesting restriction.",
                    "suggestion": "Confirm mitigation/nesting survey requirements or adjust the burn window.",
                })

    return findings


def _fallback_brief(ctx: dict) -> dict:
    """Deterministic plain-language team brief when no LLM key is configured."""
    p = ctx["plan"]
    nex = ctx["nexus"]
    e5 = (ctx["elements"].get("5") or {}).get("objectives") or []
    rx = ctx["prescription_params"] or []
    e7 = ctx["elements"].get("7") or {}
    e20 = (ctx["elements"].get("20") or {}).get("monitoring") or []
    objs = nex.get("objectives") or []
    why = nex.get("intent") or "; ".join(r.get("objective", "") for r in e5 if r.get("objective")) or "Complete the Objectives & Prescription Nexus to explain why this block is being burned."
    good = [f"{r.get('fire_type', 'Fire')}: ROS {r.get('ros', '—')} m/min, FL {r.get('fl', '—')} m" for r in (e7.get("behaviour") or []) if any(r.values())]
    if not good:
        good = ["Steady surface fire meeting Element 5 fuel/consumption targets within Element 7 prescription bounds."]
    rx_str = ", ".join(f"{r['param']} {r.get('low', '')}–{r.get('high', '')}" for r in rx[:6])
    too_cool = ["Fire fails to carry across target fuels or falls below Element 7 low bounds" + (f" ({rx_str})" if rx_str else "") + "."]
    too_hot = ["Flame lengths, ROS, or spotting exceed Element 7/14 limits, threaten holding lines, or cause undesired overstory/duff consumption."]
    mon = [f"{m.get('when', '—')}: {m.get('what', '')} — {m.get('method', '')}" for m in e20 if m.get("method")]
    if not mon and objs:
        mon = [f"Pre: {o.get('pre_method', '—')} | Post: {o.get('post_method', '—')}" for o in objs]
    return {
        "headline": f"{p['name']} ({p['area_ha']} ha): {why[:160]}",
        "why_burning": why,
        "good_fire": good,
        "too_cool": too_cool,
        "too_hot": too_hot,
        "monitoring_checklist": mon or ["Record pre-burn plots/photos, hourly burn-day weather & fire behaviour, and post-burn objective plots."],
        "updated_at": datetime.now(timezone.utc).isoformat(),
        "generated_by": "fallback",
    }


# --- Sync helper: Nexus -> PMS 484 Elements -----------------------------------
def _sync_nexus_to_elements(c, pid: int, user: str, nexus_obj: list[dict], draft_payload: dict | None = None):
    """Write structured Nexus data into Elements 5, 7, 14, 20 and plans.prescription_param."""
    def _upsert_el(code: str, patch: dict):
        cur = c.execute("select content, status from plans.element where plan_id = %s and code = %s", (pid, code)).fetchone()
        content = dict((cur or {}).get("content") or {})
        content.update(patch)
        status = (cur or {}).get("status") or "draft"
        if status == "empty":
            status = "draft"
        c.execute(
            """insert into plans.element (plan_id, code, content, status, updated_at, updated_by)
               values (%s,%s,%s,%s,now(),%s)
               on conflict (plan_id, code) do update set content = excluded.content, status = excluded.status,
                 updated_at = now(), updated_by = excluded.updated_by""",
            (pid, code, db.jsonb(content), status, user),
        )

    # Element 5: Objectives
    if nexus_obj:
        e5_rows = [
            {
                "type": o.get("kind") if o.get("kind") in ("resource", "fire") else "resource",
                "objective": o.get("objective") or "",
                "measure": o.get("indicator") or "",
                "target": o.get("target") or "",
                "when": o.get("when") or "",
            }
            for o in nexus_obj
            if (o.get("objective") or "").strip()
        ]
        if e5_rows:
            _upsert_el("5", {"objectives": e5_rows})

    # Element 20: Monitoring (built from draft monitoring or derived from nexus objectives)
    mon_rows = []
    if draft_payload and draft_payload.get("monitoring"):
        for m in draft_payload["monitoring"]:
            what = (m.get("what") or "").lower()
            if what not in ("fuels", "forecast weather", "observed weather", "fire behaviour", "objectives", "smoke"):
                what = "objectives"
            mon_rows.append({
                "what": what,
                "method": m.get("method") or "",
                "when": m.get("when") or "",
                "who": m.get("who") or "",
            })
    elif nexus_obj:
        for o in nexus_obj:
            if o.get("pre_method"):
                mon_rows.append({"what": "fuels", "method": f"[Pre-burn · {o.get('id', '')}] {o['pre_method']}", "when": "Pre-burn", "who": "Planner / FEMP"})
            if o.get("during_method"):
                mon_rows.append({"what": "fire behaviour", "method": f"[Burn day · {o.get('id', '')}] {o['during_method']}", "when": "During ignition", "who": "FEMP / Burn boss"})
            if o.get("post_method"):
                mon_rows.append({"what": "objectives", "method": f"[Post-burn · {o.get('id', '')}] {o['post_method']} (Target: {o.get('target', '—')})", "when": o.get("when") or "Post-burn", "who": "Planner / FEMP"})
        mon_rows.append({"what": "observed weather", "method": "On-site belt weather kit & FWI check", "when": "Hourly", "who": "FEMP"})
        mon_rows.append({"what": "smoke", "method": "Visual column height, drift direction & road patrol", "when": "Each ignition phase", "who": "Lookout / Holding"})
    if mon_rows:
        _upsert_el("20", {"monitoring": mon_rows})

    # Draft-only writes: Element 7, plans.prescription_param, Element 14
    if draft_payload:
        e7_patch = {}
        if draft_payload.get("prescription_narrative"):
            e7_patch["narrative"] = draft_payload["prescription_narrative"]
        if draft_payload.get("model"):
            e7_patch["model"] = draft_payload["model"]
        if draft_payload.get("expected_behaviour"):
            beh = []
            for b in draft_payload["expected_behaviour"]:
                ft = (b.get("fire_type") or "head").lower()
                if ft not in ("backing", "flanking", "strip head", "head"):
                    ft = "strip head"
                beh.append({
                    "fire_type": ft,
                    "fuel": str(b.get("fuel") or ""),
                    "ros": str(b.get("ros") or ""),
                    "fl": str(b.get("fl") or ""),
                    "hfi": str(b.get("hfi") or ""),
                })
            if beh:
                e7_patch["behaviour"] = beh
        if e7_patch:
            _upsert_el("7", e7_patch)

        rx_params = [r for r in (draft_payload.get("prescription_params") or []) if r.get("param") in VALID_PARAMS]
        if rx_params:
            c.execute("delete from plans.prescription_param where plan_id = %s", (pid,))
            seen = set()
            for r in rx_params:
                k = r["param"]
                if k in seen:
                    continue
                seen.add(k)
                lo = r.get("low")
                hi = r.get("high")
                try:
                    lo = float(lo) if lo not in (None, "") else None
                except (TypeError, ValueError):
                    lo = None
                try:
                    hi = float(hi) if hi not in (None, "") else None
                except (TypeError, ValueError):
                    hi = None
                c.execute(
                    "insert into plans.prescription_param (plan_id, param, low, high, note) values (%s,%s,%s,%s,%s)",
                    (pid, k, lo, hi, (r.get("note") or "")[:300]),
                )

        if draft_payload.get("test_fire_criteria"):
            crit = [
                {"what": str(x.get("what") or ""), "acceptable": str(x.get("acceptable") or "")}
                for x in draft_payload["test_fire_criteria"]
                if x.get("what")
            ]
            if crit:
                _upsert_el("14", {"criteria": crit})

    c.execute("update plans.plan set updated_at = now() where id = %s", (pid,))


# --- Prompts ------------------------------------------------------------------
DRAFT_SYSTEM_PROMPT = """You are a senior wildland prescribed fire planner and fire ecologist specializing in NWCG PMS 484 / PMS 484-1 prescribed fire plans in Canada (using Canadian FWI / CFFDRS parameters: Temp °C, RH %, 10-m wind km/h, FFMC, DMC, DC, ISI, BUI, FWI, grass curing %, mixing height m, ventilation index).

Your job is to build the central **Objectives → Prescription → Pre/Post-Fire Assessment Nexus** for a burn block so that:
1. Language is strictly compliant with PMS 484 (SMART, quantitative, unambiguous) AND immediately comprehensible to the entire burn team (Burn Boss, Firing Boss, Holding, Range Control, Monitors).
2. Every Resource Objective (WHY we are burning) links to a Prescribed Fire Objective (WHAT the fire must do), which links to Element 7 Prescription bounds (WHY the Low bound is hot/dry enough to meet objectives and the High bound keeps fire safe and avoids undesired effects), which links to Element 14 Test Fire acceptance criteria and Element 20 Pre-burn / Burn-day / Post-burn monitoring.
3. Never invent fake site measurements; work from the provided block context (area, fuels, values, critical habitat, receptors, site visits) and the planner's plain-language intent.

Return ONLY valid JSON matching this exact schema:
{
  "objectives": [
    {
      "id": "obj-1",
      "kind": "resource" | "fire",
      "why": "Clear 1-2 sentence ecological or operational rationale",
      "objective": "PMS 484 SMART objective statement",
      "fire_effect": "Specific fire effect required (e.g. % fine-fuel consumption, woody stem top-kill, max crown scorch)",
      "indicator": "Measurable metric with units (e.g. Fine fuel load kg/m², % unit blackened, % woody stems <2m top-killed)",
      "target": "Quantitative pass/fail threshold (e.g. 60-80% consumption, >=75% blackened)",
      "when": "Evaluation timeframe (e.g. Day of burn, Within 14 days post-burn, 1 year post-burn)",
      "rx_link": "How the Element 7 prescription bounds achieve this effect without undesired impacts",
      "pre_method": "Exact pre-burn baseline method (e.g. 10 clip-and-weigh fuel plots + 4 compass photo points via mobile Site Visit)",
      "during_method": "Burn-day verification (e.g. hourly belt weather, ROS/flame length check per ignition phase)",
      "post_method": "Post-burn assessment protocol matching pre_method to prove objective met"
    }
  ],
  "prescription_narrative": "PMS 484 Element 7A narrative clearly explaining how fire behaviour within this window meets Element 5 objectives (low end = sufficient intensity/consumption; high end = containment, safety, smoke, and ecological protection).",
  "model": "FBP (CFFDRS)",
  "prescription_params": [
    {"param": "temp_c", "low": 5, "high": 24, "note": "Rationale linking low/high bounds to objectives & control"},
    {"param": "rh_pct", "low": 25, "high": 55, "note": "..."},
    {"param": "wind_kmh", "low": 5, "high": 20, "note": "..."},
    {"param": "ffmc", "low": 82, "high": 91, "note": "..."},
    {"param": "isi", "low": 3, "high": 12, "note": "..."},
    {"param": "bui", "low": 15, "high": 60, "note": "..."},
    {"param": "curing_pct", "low": 75, "high": 100, "note": "..."}
  ],
  "expected_behaviour": [
    {"fire_type": "backing", "fuel": "O-1a / cured grass", "ros": "0.5–2", "fl": "0.3–0.8", "hfi": "50–250"},
    {"fire_type": "strip head", "fuel": "O-1a / cured grass", "ros": "3–10", "fl": "1.0–2.2", "hfi": "400–1800"}
  ],
  "test_fire_criteria": [
    {"what": "Rate of spread", "acceptable": "..."},
    {"what": "Flame length", "acceptable": "..."},
    {"what": "Spotting", "acceptable": "..."},
    {"what": "Smoke column / direction", "acceptable": "..."},
    {"what": "Fuel consumption / objective fit", "acceptable": "..."}
  ],
  "monitoring": [
    {"what": "fuels" | "forecast weather" | "observed weather" | "fire behaviour" | "objectives" | "smoke", "method": "...", "when": "...", "who": "..."}
  ],
  "brief": {
    "headline": "One plain-language sentence summarizing WHY we are burning this block",
    "why_burning": "2-3 sentences in plain crew language explaining the purpose and values at stake",
    "good_fire": ["Visual cue 1 of fire meeting objectives", "Visual cue 2"],
    "too_cool": ["Visual cue that fire is too cool to meet objectives"],
    "too_hot": ["Visual cue that fire is too hot / exceeding bounds or risking escape/scorch"],
    "monitoring_checklist": ["Pre-burn: ...", "Burn day: ...", "Post-burn: ..."]
  }
}
Allowed param keys ONLY: temp_c, rh_pct, wind_kmh, gust_kmh, wind_dir_deg, ffmc, isi, bui, fwi, dmc, dc, curing_pct, mixing_height_m, vent_index, rain_mm."""

AUDIT_SYSTEM_PROMPT = """You are a qualified NWCG PMS 484 Technical Reviewer auditing a prescribed fire plan (Canadian CFFDRS/FWI context).
Focus specifically on the **Objectives (Element 5) ↔ Prescription (Element 7) ↔ Test Fire (Element 14) ↔ Monitoring (Element 20)** nexus, plus plain-language clarity for the burn team.
Identify:
1. Vague, unmeasurable, or missing resource/fire objectives.
2. Prescription-vs-objective mismatches (e.g., FWI/RH/wind/flame-length window too cool to achieve target consumption/mortality, or too hot for holding/habitat/overstory).
3. Monitoring gaps (no pre-burn baseline, no burn-day Rx verification, or no post-burn protocol capable of grading Element 5).
4. Clarity issues where field crew could misinterpret intent or GO/NO-GO cues.

Return ONLY valid JSON:
{
  "score": "ready" | "needs_work" | "gaps",
  "summary": "2-3 sentence executive technical review summary",
  "findings": [
    {
      "severity": "error" | "warn" | "info",
      "elements": ["5", "7"],
      "title": "Short issue title",
      "detail": "Concrete observation referencing this plan's actual values",
      "suggestion": "Specific actionable fix in PMS 484 language"
    }
  ]
}"""

BRIEF_SYSTEM_PROMPT = """You are a prescribed fire Burn Boss writing a 1-page **Plain-Language Team Brief** from a formal PMS 484 burn plan.
Translate technical PMS 484 Elements 4, 5, 7, 14, 15, 19, and 20 into clear, direct field language comprehensible to the entire team (Firing Boss, Holding, Range Control, Lookouts, Monitors) without losing accuracy.

Return ONLY valid JSON:
{
  "headline": "One crisp sentence: what this burn is for",
  "why_burning": "2-3 plain-language sentences explaining WHY this block is being burned and what values/habitat we are protecting",
  "good_fire": ["Concrete visual cue of fire meeting objectives (flame length, consumption, behaviour)", "..."],
  "too_cool": ["Concrete sign fire is too cool to meet objectives and needs firing adjustment or wait", "..."],
  "too_hot": ["Concrete sign fire is too intense / approaching holding, scorch, or smoke limits", "..."],
  "monitoring_checklist": ["Pre-burn: ...", "During burn: ...", "Post-burn: ..."]
}"""


# --- Routes -------------------------------------------------------------------
@router.get("/api/ai/status")
def ai_status(user=Depends(auth.current_user)):
    return _public_ai_status()


@router.get("/api/plans/{pid}/nexus")
def nexus_get(pid: int, user=Depends(auth.current_user)):
    _plan(pid)
    data = summarize_for_plan(pid)
    if not data["objectives"]:
        e5 = db.one("select content from plans.element where plan_id = %s and code = '5'", (pid,))
        if e5 and e5.get("content"):
            data["objectives"] = _seed_objectives_from_e5(e5["content"])
            data["seeded_from_e5"] = True
    reviews = []
    try:
        reviews = [
            db._plain(r)
            for r in db.all(
                "select id, kind, provider, model, score, summary, findings, created_at, created_by "
                "from plans.ai_review where plan_id = %s order by id desc limit 10",
                (pid,),
            )
        ]
    except Exception:
        pass
    data["reviews"] = reviews
    data["ai_status"] = _public_ai_status()
    return data


@router.put("/api/plans/{pid}/nexus")
def nexus_put(pid: int, body: dict = Body(...), user=Depends(auth.require("planner"))):
    p = _plan(pid)
    cur = db.one("select intent, objectives, brief from plans.nexus where plan_id = %s", (pid,))
    if p["status"] in LOCKED:
        # Locked plans still allow recording pre/during/post-burn assessment results on existing objectives!
        existing_objs = list((cur or {}).get("objectives") or [])
        incoming = {o.get("id"): o for o in (body.get("objectives") or []) if o.get("id")}
        merged = []
        for o in existing_objs:
            inc = incoming.get(o.get("id"))
            if inc:
                o = dict(o)
                for k in ASSESSMENT_KEYS:
                    if k in inc:
                        o[k] = inc[k]
            merged.append(o)
        with db.tx() as c:
            c.execute(
                """insert into plans.nexus (plan_id, intent, objectives, brief, updated_at, updated_by)
                   values (%s,%s,%s,%s,now(),%s)
                   on conflict (plan_id) do update set objectives = excluded.objectives,
                     updated_at = now(), updated_by = excluded.updated_by""",
                (pid, (cur or {}).get("intent") or "", db.jsonb(merged), db.jsonb((cur or {}).get("brief") or {}), user["username"]),
            )
        return {"ok": True, "mode": "assessment_only"}

    intent = body.get("intent") if "intent" in body else ((cur or {}).get("intent") or "")
    objectives = body.get("objectives") if "objectives" in body else ((cur or {}).get("objectives") or [])
    brief = body.get("brief") if "brief" in body else ((cur or {}).get("brief") or {})
    sync_elements = bool(body.get("sync_elements"))

    # Normalize objective IDs
    norm_objs = []
    for i, o in enumerate(objectives, 1):
        item = dict(o)
        item.setdefault("id", f"obj-{i}")
        item.setdefault("outcome", "pending")
        norm_objs.append(item)

    with db.tx() as c:
        c.execute(
            """insert into plans.nexus (plan_id, intent, objectives, brief, updated_at, updated_by)
               values (%s,%s,%s,%s,now(),%s)
               on conflict (plan_id) do update set intent = excluded.intent, objectives = excluded.objectives,
                 brief = excluded.brief, updated_at = now(), updated_by = excluded.updated_by""",
            (pid, intent, db.jsonb(norm_objs), db.jsonb(brief), user["username"]),
        )
        if sync_elements:
            _sync_nexus_to_elements(c, pid, user["username"], norm_objs)
    return {"ok": True, "synced": sync_elements}


@router.post("/api/plans/{pid}/nexus/sync")
def nexus_sync(pid: int, body: dict = Body(default={}), user=Depends(auth.require("planner"))):
    _editable(pid)
    row = db.one("select objectives, brief from plans.nexus where plan_id = %s", (pid,))
    if not row or not row.get("objectives"):
        raise HTTPException(400, "No Nexus objectives to sync yet.")
    with db.tx() as c:
        _sync_nexus_to_elements(c, pid, user["username"], row["objectives"])
    return {"ok": True}


@router.post("/api/plans/{pid}/nexus/draft")
def nexus_draft(pid: int, body: dict = Body(...), user=Depends(auth.require("planner"))):
    _editable(pid)
    intent = (body.get("intent") or "").strip()
    if not intent:
        raise HTTPException(400, "Describe WHY you are burning this block first.")
    apply_now = bool(body.get("apply", True))
    ctx = _gather_context(pid)
    user_prompt = (
        f"PLANNER INTENT (WHY WE ARE BURNING THIS BLOCK):\n{intent}\n\n"
        f"BLOCK & PLAN CONTEXT (JSON):\n{json.dumps(ctx, default=str)}"
    )
    draft, meta = _call_llm(DRAFT_SYSTEM_PROMPT, user_prompt, max_tokens=4000)

    # Normalize objective IDs and assessment fields
    objs = []
    for i, o in enumerate(draft.get("objectives") or [], 1):
        item = dict(o)
        item["id"] = item.get("id") or f"obj-{i}"
        for k in ASSESSMENT_KEYS:
            item.setdefault(k, "pending" if k == "outcome" else "")
        objs.append(item)
    draft["objectives"] = objs

    brief = draft.get("brief") or {}
    if brief:
        brief["updated_at"] = datetime.now(timezone.utc).isoformat()
        brief["generated_by"] = f"{meta['provider']}:{meta['model']}"

    with db.tx() as c:
        c.execute(
            """insert into plans.ai_review (plan_id, kind, provider, model, score, summary, findings, raw_output, created_by)
               values (%s,'draft_nexus',%s,%s,'draft',%s,'[]'::jsonb,%s,%s)""",
            (pid, meta["provider"], meta["model"], f"Drafted {len(objs)} objectives & prescription nexus", db.jsonb(draft), user["username"]),
        )
        if apply_now:
            c.execute(
                """insert into plans.nexus (plan_id, intent, objectives, brief, updated_at, updated_by)
                   values (%s,%s,%s,%s,now(),%s)
                   on conflict (plan_id) do update set intent = excluded.intent, objectives = excluded.objectives,
                     brief = excluded.brief, updated_at = now(), updated_by = excluded.updated_by""",
                (pid, intent, db.jsonb(objs), db.jsonb(brief), user["username"]),
            )
            _sync_nexus_to_elements(c, pid, user["username"], objs, draft_payload=draft)

    return {"ok": True, "applied": apply_now, "meta": meta, "draft": draft}


@router.post("/api/plans/{pid}/nexus/audit")
def nexus_audit(pid: int, body: dict = Body(default={}), user=Depends(auth.require("planner"))):
    _plan(pid)
    ctx = _gather_context(pid)
    det_findings = _deterministic_audit(ctx)
    use_ai = bool(body.get("use_ai", True)) and ai_config()["configured"]

    provider, model = "deterministic", "pms484-rules"
    summary = ""
    ai_findings = []
    score = "ready"

    if use_ai:
        user_prompt = (
            f"DETERMINISTIC PRE-CHECKS ALREADY FOUND:\n{json.dumps(det_findings)}\n\n"
            f"FULL PLAN CONTEXT (JSON):\n{json.dumps(ctx, default=str)}\n\n"
            "Add deeper PMS 484 technical review findings (do not repeat deterministic items verbatim)."
        )
        res, meta = _call_llm(AUDIT_SYSTEM_PROMPT, user_prompt, max_tokens=2500)
        provider, model = meta["provider"], meta["model"]
        summary = res.get("summary") or ""
        ai_findings = res.get("findings") or []
        score = res.get("score") or "needs_work"

    all_findings = det_findings + ai_findings
    errs = sum(1 for f in all_findings if f.get("severity") == "error")
    warns = sum(1 for f in all_findings if f.get("severity") == "warn")
    if not use_ai:
        score = "gaps" if errs else ("needs_work" if warns else "ready")
        summary = (
            f"Rule-based PMS 484 Nexus check found {errs} error(s) and {warns} warning(s)."
            + (" Configure an AI provider in /etc/rx.env for deep fire-behaviour & ecological review." if not ai_config()["configured"] else "")
        )
    elif errs and score == "ready":
        score = "gaps"

    with db.tx() as c:
        row = c.execute(
            """insert into plans.ai_review (plan_id, kind, provider, model, score, summary, findings, created_by)
               values (%s,'audit',%s,%s,%s,%s,%s,%s) returning id, created_at""",
            (pid, provider, model, score, summary, db.jsonb(all_findings), user["username"]),
        ).fetchone()
    return {
        "id": row["id"],
        "created_at": row["created_at"].isoformat(),
        "provider": provider,
        "model": model,
        "score": score,
        "summary": summary,
        "findings": all_findings,
    }


@router.post("/api/plans/{pid}/nexus/brief")
def nexus_brief(pid: int, body: dict = Body(default={}), user=Depends(auth.require("planner"))):
    _plan(pid)
    ctx = _gather_context(pid)
    use_ai = bool(body.get("use_ai", True)) and ai_config()["configured"]
    if use_ai:
        user_prompt = f"PLAN CONTEXT (JSON):\n{json.dumps(ctx, default=str)}"
        brief, meta = _call_llm(BRIEF_SYSTEM_PROMPT, user_prompt, max_tokens=1800)
        brief["updated_at"] = datetime.now(timezone.utc).isoformat()
        brief["generated_by"] = f"{meta['provider']}:{meta['model']}"
    else:
        brief = _fallback_brief(ctx)

    cur = db.one("select intent, objectives from plans.nexus where plan_id = %s", (pid,))
    with db.tx() as c:
        c.execute(
            """insert into plans.nexus (plan_id, intent, objectives, brief, updated_at, updated_by)
               values (%s,%s,%s,%s,now(),%s)
               on conflict (plan_id) do update set brief = excluded.brief,
                 updated_at = now(), updated_by = excluded.updated_by""",
            (pid, (cur or {}).get("intent") or "", db.jsonb((cur or {}).get("objectives") or []), db.jsonb(brief), user["username"]),
        )
    return {"ok": True, "brief": brief}
