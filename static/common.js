// Shared by the desktop editor and the mobile review view.
const RX = {};

RX.api = async (path, opts = {}) => {
  const o = { credentials: "same-origin", headers: {}, ...opts };
  if (o.body && typeof o.body !== "string") { o.body = JSON.stringify(o.body); o.headers["Content-Type"] = "application/json"; }
  const r = await fetch(path, o);
  if (r.status === 401) { const e = new Error("login required"); e.status = 401; throw e; }
  if (!r.ok) {
    let msg = r.statusText;
    try { msg = (await r.json()).detail || msg; } catch (_) {}
    const e = new Error(msg); e.status = r.status; throw e;
  }
  const ct = r.headers.get("content-type") || "";
  return ct.includes("json") ? r.json() : r;
};

RX.esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

// Plan feature kinds: label, geometry to draw, style.
RX.KINDS = {
  burn_unit:        { label: "Burn unit",        draw: "Polygon", color: "#111111", weight: 3, fill: "#fbe7c6", fillOpacity: 0.25 },
  ignition_unit:    { label: "Ignition unit",    draw: "Polygon", color: "#c62828", weight: 2, dash: "8 5", fillOpacity: 0 },
  contingency_area: { label: "Contingency area", draw: "Polygon", color: "#e08a00", weight: 3, dash: "12 6", fill: "#e08a00", fillOpacity: 0.05 },
  holding_line:     { label: "Holding line",     draw: "Line",    color: "#8b5a2b", weight: 6 },
  contingency_line: { label: "Contingency line", draw: "Line",    color: "#e08a00", weight: 4, dash: "12 6" },
  firing_line:      { label: "Firing line",      draw: "Line",    color: "#c62828", weight: 3 },
  escape_route:     { label: "Escape route",     draw: "Line",    color: "#2e7d32", weight: 3, dash: "8 5" },
  trigger_point:    { label: "Trigger point",    draw: "Marker",  color: "#e08a00", symbol: "◆" },
  safety_zone:      { label: "Safety zone",      draw: "Marker",  color: "#2e7d32", symbol: "SZ" },
  anchor_point:     { label: "Anchor point",     draw: "Marker",  color: "#111111", symbol: "▲" },
  test_fire_site:   { label: "Test fire site",   draw: "Marker",  color: "#c62828", symbol: "★" },
  drop_point:       { label: "Drop point / ICP", draw: "Marker",  color: "#111111", symbol: "DP" },
  lookout:          { label: "Lookout",          draw: "Marker",  color: "#111111", symbol: "L" },
  other:            { label: "Other",            draw: "Marker",  color: "#555555", symbol: "•" },
};

RX.PARAMS = {
  temp_c: "Temperature °C", rh_pct: "RH %", wind_kmh: "10-m wind km/h", gust_kmh: "Gusts km/h", wind_dir_deg: "Wind dir °",
  ffmc: "FFMC", isi: "ISI", bui: "BUI", fwi: "FWI", dmc: "DMC", dc: "DC", curing_pct: "Curing %",
  mixing_height_m: "Mixing height m", vent_index: "Ventilation index", precip_mm: "Rain mm/h",
};

// Subtypes for holding_line (props.holding_type) and other points (props.subtype)
RX.HOLD_TYPES = {
  fireguard:      { label: "Fireguard / road", color: "#8b5a2b", weight: 5,   dash: null },
  wetline:        { label: "Wet line",         color: "#1d4ed8", weight: 4.5, dash: "8 5" },
  hose_line:      { label: "Hose line",        color: "#0284c7", weight: 4,   dash: null },
  sprinkler_line: { label: "Sprinkler line",   color: "#0ea5e9", weight: 4.5, dash: "2 6" },
  natural:        { label: "Natural barrier",  color: "#4b5563", weight: 4,   dash: "10 4" },
};
RX.POINT_SUBTYPES = {
  pump:           { label: "Pump",                    color: "#0369a1", symbol: "P" },
  water_bladder:  { label: "Water bladder / pumpkin", color: "#0d9488", symbol: "WB" },
  engine_staging: { label: "Engine / tender staging", color: "#b45309", symbol: "E" },
};

RX.featureLayer = (fc, onEach) => L.geoJSON(fc, {
  style: (f) => {
    const p = f.properties || {}, pr = p.props || {};
    const k = RX.KINDS[p.kind] || RX.KINDS.other;
    if (p.kind === "holding_line") {
      const ht = RX.HOLD_TYPES[pr.holding_type] || RX.HOLD_TYPES.fireguard;
      return { color: ht.color, weight: ht.weight, dashArray: ht.dash, lineCap: "round", opacity: 0.95 };
    }
    if (p.kind === "firing_line") {
      const ft = pr.fire_type || "strip_head";
      const dash = ft === "blackline" || ft === "backing" || ft === "head" ? null : ft === "spot_grid" ? "2 6" : "8 5";
      const color = ft === "blackline" ? "#7f1d1d" : ft === "flanking" ? "#ea580c" : "#c62828";
      const weight = ft === "blackline" || ft === "head" ? 4 : 3;
      return { color, weight, dashArray: dash, opacity: 0.95 };
    }
    return { color: k.color, weight: k.weight || 2, dashArray: k.dash, fillColor: k.fill || k.color, fillOpacity: k.fillOpacity ?? 0.1 };
  },
  pointToLayer: (f, ll) => {
    const p = f.properties || {}, pr = p.props || {};
    const sub = p.kind === "other" && pr.subtype ? RX.POINT_SUBTYPES[pr.subtype] : null;
    const k = sub || RX.KINDS[p.kind] || RX.KINDS.other;
    return L.marker(ll, { icon: L.divIcon({ className: "rx-pt", html: `<span style="background:${k.color}">${RX.esc(k.symbol)}</span><b>${RX.esc(p.label || "")}</b>`, iconSize: null }) });
  },
  onEachFeature: (f, l) => {
    const p = f.properties, pr = p.props || {}, k = RX.KINDS[p.kind] || RX.KINDS.other;
    const sub = p.kind === "other" && pr.subtype ? RX.POINT_SUBTYPES[pr.subtype] : null;
    const ht = p.kind === "holding_line" && pr.holding_type ? RX.HOLD_TYPES[pr.holding_type] : null;
    const m = p.area_ha ? `${p.area_ha} ha` : (p.length_m ? `${Math.round(p.length_m)} m` : "");
    const extra = [];
    if (pr.seq) extra.push(`Step ${pr.seq}`);
    if (pr.fire_type) extra.push(pr.fire_type.replace(/_/g, " "));
    if (pr.paired_wetline) extra.push("paired wetline");
    if (ht && pr.holding_type !== "fireguard") extra.push(ht.label);
    const kindLbl = sub ? sub.label : k.label;
    l.bindTooltip(`<b>${RX.esc(p.label || kindLbl)}</b><br>${RX.esc(kindLbl)}${extra.length ? " · " + RX.esc(extra.join(" · ")) : ""}${m ? " · " + m : ""}`, { sticky: true });
    if (onEach) onEach(f, l);
  },
});

RX.UTIL_ORDER = [
  "utilities.electric",
  "utilities.gas_fuel",
  "utilities.comms",
  "utilities.water",
  "utilities.sewer",
  "utilities.storm",
  "utilities.environmental",
];

RX.UTIL_STYLE = {
  "utilities.electric":      { color: "#e53935", label: "Electric (APWA Red)" },
  "utilities.gas_fuel":      { color: "#eab308", label: "Gas & Fuel / POL (APWA Yellow)" },
  "utilities.comms":         { color: "#f97316", label: "Communications (APWA Orange)" },
  "utilities.water":         { color: "#1e88e5", label: "Water & Hydrants (APWA Blue)" },
  "utilities.sewer":         { color: "#2e7d32", label: "Sanitary Sewer (APWA Green)" },
  "utilities.storm":         { color: "#00897b", label: "Storm Drainage (APWA Teal)" },
  "utilities.environmental": { color: "#7b1fa2", label: "Wells & Hazmat (APWA Purple)" },
};

RX.layerStyle = (meta) => (f) => {
  const s = meta.style || {}, p = f.properties || {};
  let color = s.color || "#555";
  if (meta.name.startsWith("utilities.")) {
    color = (RX.UTIL_STYLE[meta.name] || {}).color || color;
    const aban = p.status === "abandoned";
    const ug = p.placement === "underground";
    const oh = p.placement === "overhead" || p.placement === "above_ground";
    const high = p.vulnerability === "high";
    const weight = aban ? 1.5 : (oh || high ? 3 : 2.2);
    const dashArray = aban ? "2 5" : (ug ? "7 4" : null);
    const opacity = aban ? 0.45 : 0.92;
    const fillOpacity = aban ? 0.08 : (s.fill ? (high ? 0.28 : 0.18) : 0.12);
    return { color, weight, dashArray, opacity, fillColor: color, fillOpacity };
  }
  if (meta.name === "ops.fireguard") {
    return { color: s.color || "#8b5a2b", weight: 3.5, dashArray: "2 6", lineCap: "round", opacity: 0.95 };
  }
  if (meta.name === "ops.road") {
    const rc = p.road_class || "range_road";
    if (rc === "highway") return { color: "#444", weight: 3.5, opacity: 0.95 };
    if (rc === "trail") return { color: s.color || "#6e6e6e", weight: 1.8, dashArray: "5 4", opacity: 0.85 };
    return { color: s.color || "#5a5a5a", weight: 2.5, opacity: 0.9 };
  }
  if (meta.name === "ops.restricted_area") {
    const nm = String(p.name || "");
    if (/^CYR\b|CYR\d/i.test(nm)) {
      return { color: "#1d4ed8", weight: 2.2, dashArray: "8 5", fill: false, fillOpacity: 0, opacity: 0.95 };
    }
    if (/shilo.*boundary|canadian forces base shilo|rta.*boundary|base.*boundary/i.test(nm)) {
      return { color: "#1c1f22", weight: 2.6, dashArray: "12 5 2 5", fill: false, fillOpacity: 0, opacity: 0.95 };
    }
    return { color: "#b3261e", weight: 3, fill: false, fillOpacity: 0, opacity: 0.92 };
  }
  if (meta.name === "infra.asset") color = { high: "#d84315", moderate: "#f2a900", low: "#888" }[p.vulnerability] || color;
  if (meta.name === "fuels.fuel_class") color = {
    mixed_grass: "#c9b458", grass_juniper: "#8fa83a", juniper: "#3f6b3a", aspen: "#8c9428", shrub: "#a87a50",
    grass_100: "#9ee035", grass_50: "#c7eb6b", grass_20: "#dceca0",
    conifer_plantation: "#2f6e32", pine_unverified: "#1b9e77",
    fen_marsh: "#e377c2", riparian: "#9467bd", recent_burn: "#d62728",
    bare_soil: "#f0c088", roadway: "#8c564b", water: "#1f77b4",
  }[p.fuel_class] || color;
  if (meta.name === "smoke.receptor") color = { high: "#b3261e", moderate: "#b26a00", low: "#666" }[p.sensitivity] || color;
  const proposed = meta.name === "habitat.critical_habitat" && p.status === "proposed";
  const w = meta.name === "fuels.fuel_class" ? 0.8 : (s.weight || 2);
  return { color, weight: w, dashArray: proposed ? "6 4" : s.dash, fillColor: color,
           fillOpacity: s.fill ? (meta.name === "fuels.fuel_class" ? 0.42 : proposed ? 0.08 : 0.18) : 0.05 };
};

// Readable popup lines for layers whose raw attributes are noisy.
RX.popupLines = (meta, p) => {
  if (meta.name.startsWith("utilities.")) {
    const sub = (p.subtype || "").replace(/_/g, " ");
    const pl = (p.placement || "").replace(/_/g, " ");
    const st = p.status === "abandoned" ? "Abandoned" : "Active";
    const vuln = p.vulnerability ? `Fire vulnerability: <b>${RX.esc(p.vulnerability)}</b>` : "";
    const apwa = (RX.UTIL_STYLE[meta.name] || {}).label || meta.title;
    return [
      `${RX.esc(sub)}${pl ? " · " + RX.esc(pl) : ""} · ${st}`,
      vuln,
      p.cad_layer ? `CAD layer: <code>${RX.esc(p.cad_layer)}</code>` : "",
      `${RX.esc(apwa)}${p.source ? " · " + RX.esc(p.source) : ""}`,
    ].filter(Boolean).join("<br>");
  }
  if (meta.name !== "habitat.critical_habitat") return null;
  const v = p.valid && p.valid.from ? p.valid.from.slice(0, 10) : "";
  return [p.population && p.population !== p.species ? RX.esc(p.population) : "", p.sci_name ? `<i>${RX.esc(p.sci_name)}</i>` : "",
    `${p.status === "proposed" ? "Proposed" : "Final"} critical habitat${p.site_name ? " · " + RX.esc(p.site_name) : ""}${p.grid_id ? " · " + RX.esc(p.grid_id) : ""}`,
    p.source_doc ? RX.esc(p.source_doc) : "", p.sensitivity ? `Sensitivity: ${RX.esc(p.sensitivity)}` : "",
    p.source === "eccc_national" ? `ECCC national dataset${v ? ", in force from " + v : ""}` : (p.source_doc ? "" : "Loaded by hand")]
    .filter(Boolean).join("<br>");
};

// "ECCC 2026-06-15 · checked 2026-11-23" for synced layers.
RX.layerNote = (l) => l.note ? ` <span class="hint">(${RX.esc(l.note)})</span>` : l.sync ? ` <span class="hint">(ECCC ${RX.esc((l.sync.remote_modified || "").slice(0, 10) || "?")}, checked ${l.sync.checked_at.slice(0, 10)}${l.sync.status === "failed" ? ", last check failed" : ""})</span>` : "";

RX.wellMarker = (ll, p, mode) => {
  const shortName = String(p.name || "Well")
    .replace(/\s*\((Overhead Fill Station|Grid Power|Generator Required)\)\s*$/i, "")
    .replace(/\s+Well$/i, "")
    .trim() || "Well";
  const isFill = mode === "fill";
  const isGen = mode === "gen";
  const st = p.well_status || "operational";
  const dotColor = st === "out_of_service" ? "#ef4444" : (isFill ? "#38bdf8" : (isGen ? "#f59e0b" : "#3b82f6"));
  const gpmTxt = p.latest_gpm != null ? `<span class="gpm">${Math.round(p.latest_gpm)}</span>` : "";
  const badges = [];
  if (st === "out_of_service") badges.push('<span class="tag oos">OOS</span>');
  else if (st === "degraded") badges.push('<span class="tag deg">LOW</span>');
  if (isFill) badges.push('<span class="tag fill">FILL</span>');
  else if (isGen) badges.push('<span class="tag gen">GEN</span>');
  return L.marker(ll, {
    zIndexOffset: isFill ? 600 : 500,
    icon: L.divIcon({
      className: "rx-well-pill",
      html: `<span class="pill${st === "out_of_service" ? " oos" : ""}"><span class="dot" style="background:${dotColor}"></span>${RX.esc(shortName)}${gpmTxt}${badges.join("")}</span>`,
      iconSize: [0, 0],
      iconAnchor: [0, 0],
    }),
  });
};

RX.bindWellPopup = (layer, props) => {
  const wk = props.well_key;
  if (!wk) return false;
  const el = document.createElement("div");
  el.className = "well-pop";
  el.innerHTML = `<p class="hint">Loading well history…</p>`;
  layer.bindPopup(el, { maxWidth: 360, minWidth: 290 });
  const render = async (popup, mode = null) => {
    let data;
    try { data = await RX.api(`/api/wells/${wk}/history`); }
    catch (e) { el.innerHTML = `<p class="err">${RX.esc(e.message)}</p>`; popup.update(); return; }
    const sp = data.spec || {};
    const st = sp.well_status || "operational";
    const stLbl = { operational: "Operational", degraded: "Degraded / Below Target", out_of_service: "Out of Service" }[st] || st;
    const stCol = { operational: "#15803d", degraded: "#b45309", out_of_service: "#b91c1c" }[st] || "#555";
    const pwr = sp.power_source === "Electric Grid"
      ? (sp.gen_backup ? "Electric Grid (+ Gen Backup)" : "Electric Grid")
      : "Generator Required";
    const monHtml = sp.tested_this_month
      ? `<span style="color:#15803d;font-weight:600">✓ Tested this month</span> (${RX.esc(sp.latest_monthly_on)})`
      : `<span style="color:#b45309;font-weight:600">⚠ Not tested this month</span>${sp.latest_monthly_on ? ` · last: ${RX.esc(sp.latest_monthly_on)}` : " · no monthly log yet"}`;

    const annuals = (data.tests || []).filter((t) => t.test_type === "annual_flow").slice(0, 5);
    const monthlies = (data.tests || []).filter((t) => t.test_type === "monthly_check").slice(0, 3);
    const maints = (data.maintenance || []).slice(0, 6);
    const today = new Date().toISOString().slice(0, 10);

    let formHtml = "";
    if (mode === "monthly") {
      formHtml = `<form class="wp-form" id="wp-f">
        <div class="wp-ftitle">Log Monthly Readiness Check</div>
        <div class="wp-row"><label>Date <input name="tested_on" type="date" value="${today}" required></label>
        <label>Status <select name="status"><option value="operational">Operational</option><option value="degraded">Degraded</option><option value="out_of_service">Out of Service</option></select></label></div>
        <label>Notes <input name="notes" placeholder="Pump ran OK, access clear, breaker/gen tested…"></label>
        <div class="wp-btns"><button type="submit" class="wp-btn pri">Save Check</button><button type="button" class="wp-btn" data-act="cancel">Cancel</button></div>
      </form>`;
    } else if (mode === "annual") {
      formHtml = `<form class="wp-form" id="wp-f">
        <div class="wp-ftitle">Log Annual Pump Test</div>
        <div class="wp-row"><label>Date <input name="tested_on" type="date" value="${today}" required></label>
        <label>Pump Rate (GPM) <input name="pump_rate_gpm" type="number" step="0.1" required></label></div>
        <div class="wp-row"><label>Static WL (ft) <input name="static_wl_ft" type="number" step="0.01"></label>
        <label>Pumping WL (ft) <input name="pumping_wl_ft" type="number" step="0.01"></label></div>
        <div class="wp-row"><label>Spec. Cap (gal/ft) <input name="specific_capacity" type="number" step="0.1"></label>
        <label>Status <select name="status"><option value="operational">Operational</option><option value="degraded">Degraded</option><option value="out_of_service">Out of Service</option></select></label></div>
        <label>Notes <input name="notes" placeholder="Mineral build-up, drop pipe, recommendations…"></label>
        <div class="wp-btns"><button type="submit" class="wp-btn pri">Save Test</button><button type="button" class="wp-btn" data-act="cancel">Cancel</button></div>
      </form>`;
    } else if (mode === "maint") {
      formHtml = `<form class="wp-form" id="wp-f">
        <div class="wp-ftitle">Log Maintenance / Rehab</div>
        <div class="wp-row"><label>Type <select name="kind"><option value="repair">Repair</option><option value="acidization">Acidization</option><option value="pump_upgrade">Pump upgrade</option><option value="electrical">Electrical</option><option value="preventive">Preventive</option><option value="winterize">Winterize</option><option value="other">Other</option></select></label>
        <label>Status <select name="status"><option value="open">Open</option><option value="planned">Planned</option><option value="done">Done</option></select></label></div>
        <label>Summary <input name="summary" required placeholder="e.g. Acid wash submersible / replace breaker"></label>
        <label>Notes <input name="notes" placeholder="Optional details…"></label>
        <div class="wp-btns"><button type="submit" class="wp-btn pri">Save</button><button type="button" class="wp-btn" data-act="cancel">Cancel</button></div>
      </form>`;
    }

    el.innerHTML = `
      <div class="wp-head">
        <div><b>${RX.esc(sp.display_name || props.name)}</b><div class="wp-sub">${RX.esc(pwr)}${props.seasonal_note && props.seasonal_note.includes("MGRS") ? " · " + RX.esc((props.seasonal_note.match(/MGRS\s+[0-9A-Z ]+/) || [""])[0].trim()) : ""}</div></div>
        <span class="wp-badge" style="background:${stCol}">${RX.esc(stLbl)}</span>
      </div>
      <div class="wp-mon">${monHtml}</div>
      ${sp.latest_gpm != null ? `<div class="wp-kpi"><b>${Math.round(sp.latest_gpm)} US GPM</b> (${sp.latest_lpm} L/min) <span class="wp-sub">· latest annual test ${RX.esc(sp.latest_annual_on || "")}</span></div>` : ""}
      ${annuals.length ? `<table class="wp-tbl"><thead><tr><th>Year</th><th>GPM</th><th>Static</th><th>Pump</th><th>SC</th></tr></thead><tbody>
        ${annuals.map((t) => `<tr><td>${RX.esc((t.tested_on || "").slice(0, 4))}</td><td><b>${t.pump_rate_gpm ?? "—"}</b></td><td>${t.static_wl_ft ?? "—"} ft</td><td>${t.pumping_wl_ft ?? "—"} ft</td><td>${t.specific_capacity ?? "—"}</td></tr>`).join("")}
      </tbody></table>` : ""}
      ${sp.pump_model ? `<div class="wp-spec"><b>Pump:</b> ${RX.esc(sp.pump_model)}${sp.factory_rate ? " (factory " + RX.esc(sp.factory_rate) + ")" : ""}${sp.total_depth_ft ? ` · TD ${sp.total_depth_ft} ft · Set ${sp.pump_set_ft} ft` : ""}</div>` : ""}
      ${monthlies.length ? `<div class="wp-sec">Recent monthly checks</div>${monthlies.map((m) => `<div class="wp-item"><b>${RX.esc(m.tested_on)}</b> · ${RX.esc(m.status)}${m.notes ? " — " + RX.esc(m.notes) : ""}</div>`).join("")}` : ""}
      ${maints.length ? `<div class="wp-sec">Maintenance &amp; rehab</div>${maints.map((m) => `<div class="wp-item">
        <span class="wp-mtag ${m.status}">${RX.esc(m.status)}</span> <b>${RX.esc(m.summary)}</b> <span class="wp-sub">(${RX.esc((m.event_date || "").slice(0, 10))})</span>
        ${m.status !== "done" ? ` <button type="button" class="wp-done" data-mid="${m.id}">Mark done</button>` : ""}
      </div>`).join("")}` : ""}
      ${formHtml || `<div class="wp-btns" style="margin-top:8px">
        <button type="button" class="wp-btn" data-act="monthly">+ Monthly check</button>
        <button type="button" class="wp-btn" data-act="annual">+ Flow test</button>
        <button type="button" class="wp-btn" data-act="maint">+ Maintenance</button>
      </div>`}
    `;

    el.querySelectorAll("button[data-act]").forEach((b) => {
      b.onclick = (ev) => {
        ev.stopPropagation();
        const act = b.dataset.act;
        render(popup, act === "cancel" ? null : act);
      };
    });
    el.querySelectorAll("button[data-mid]").forEach((b) => {
      b.onclick = async (ev) => {
        ev.stopPropagation();
        try {
          await RX.api(`/api/wells/maintenance/${b.dataset.mid}`, { method: "PATCH", body: { status: "done" } });
          render(popup, null);
        } catch (e) { alert(e.message); }
      };
    });
    const form = el.querySelector("#wp-f");
    if (form) {
      form.onsubmit = async (ev) => {
        ev.preventDefault();
        const fd = Object.fromEntries(new FormData(form).entries());
        try {
          if (mode === "maint") {
            await RX.api(`/api/wells/${wk}/maintenance`, { method: "POST", body: fd });
          } else {
            fd.test_type = mode === "annual" ? "annual_flow" : "monthly_check";
            await RX.api(`/api/wells/${wk}/tests`, { method: "POST", body: fd });
          }
          render(popup, null);
        } catch (e) { alert(e.message); }
      };
    }
    popup.update();
  };
  layer.on("popupopen", (e) => render(e.popup, null));
  return true;
};

const GENERIC_ROAD_NAMES = new Set([
  "road", "range road", "trail", "cart track", "foot trail", "tank trail", "street",
  "fair weather", "hard surface 1lane", "hard surface 2lane", "hard surface 4lane",
  "loose surface 1lane", "loose surface 2lane", "loose surface 4lane", "divided highway",
]);
function _lineLength(geom) {
  if (!geom || !geom.coordinates) return 0;
  const lines = geom.type === "MultiLineString" ? geom.coordinates : geom.type === "LineString" ? [geom.coordinates] : [];
  let sum = 0;
  for (const pts of lines) {
    for (let i = 1; i < pts.length; i++) {
      const dx = pts[i][0] - pts[i - 1][0], dy = pts[i][1] - pts[i - 1][1];
      sum += Math.hypot(dx, dy);
    }
  }
  return sum;
}

RX.landscapeLayer = (meta, fc) => {
  const labeledRoads = new Set();
  if (meta.name === "ops.road" && fc && Array.isArray(fc.features)) {
    const best = new Map();
    fc.features.forEach((f, idx) => {
      const nm = String((f.properties || {}).name || "").trim();
      if (!nm || GENERIC_ROAD_NAMES.has(nm.toLowerCase())) return;
      const len = _lineLength(f.geometry);
      const prev = best.get(nm.toLowerCase());
      if (!prev || len > prev.len) best.set(nm.toLowerCase(), { idx, len });
    });
    for (const v of best.values()) labeledRoads.add(fc.features[v.idx]);
  }
  return L.geoJSON(fc, {
  style: RX.layerStyle(meta),
  pointToLayer: (f, ll) => {
    const st = RX.layerStyle(meta)(f);
    const p = f.properties || {};
    if (meta.name === "ops.water_source" && ["fill_point", "well_grid", "well_generator"].includes(p.kind)) {
      const mode = p.kind === "fill_point" ? "fill" : (p.kind === "well_generator" ? "gen" : "grid");
      return RX.wellMarker(ll, p, mode);
    }
    if (meta.name.startsWith("utilities.")) {
      if (["overhead_fill_station", "range_well_grid", "range_well_generator"].includes(p.subtype)) {
        const mode = p.subtype === "overhead_fill_station" ? "fill" : (p.subtype === "range_well_generator" ? "gen" : "grid");
        return RX.wellMarker(ll, p, mode);
      }
      const aban = p.status === "abandoned";
      const high = p.vulnerability === "high" || p.subtype === "fire_hydrant";
      const r = aban ? 3 : (high ? 6 : (p.vulnerability === "moderate" ? 4.5 : 3.5));
      return L.circleMarker(ll, {
        radius: r,
        fillColor: st.fillColor,
        color: aban ? "#666" : "#ffffff",
        weight: high && !aban ? 2 : 1.2,
        opacity: aban ? 0.45 : 0.95,
        fillOpacity: aban ? 0.35 : 0.9,
      });
    }
    return L.circleMarker(ll, { radius: 6, ...st, fillOpacity: 0.85, weight: 1.5, color: "#222" });
  },
  onEachFeature: (f, l) => {
    const p = f.properties;
    if ((meta.name === "ops.water_source" || meta.name === "utilities.water") && p.well_key && RX.bindWellPopup(l, p)) {
      return;
    }
    if (meta.name === "ops.road" && labeledRoads.has(f)) {
      l.bindTooltip(RX.esc(p.name), { permanent: true, direction: "center", className: "road-label" });
    }
    const name = p.name || p.species || p.fuel_class || p.plot_code || p.kind || meta.title;
    const custom = RX.popupLines(meta, p);
    const bits = custom != null ? custom : Object.entries(p).filter(([k, v]) => v !== null && v !== "" && !["feature_id", "row_id", "valid", "release_id", "changed_by", "source_event", "id", "event_id", "recorded_by", "recorded_at"].includes(k))
      .slice(0, 8).map(([k, v]) => `${RX.esc(k)}: ${RX.esc(typeof v === "object" ? JSON.stringify(v) : v)}`).join("<br>");
    l.bindPopup(`<b>${RX.esc(name)}</b><br><span style="color:#666">${RX.esc(meta.title)}</span><br>${bits}`);
  },
});
};

RX.basemaps = () => ({
  "Imagery": L.tileLayer("https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}", { maxZoom: 20, maxNativeZoom: 17, attribution: "Esri, Maxar, Earthstar Geographics" }),
  "Topographic": L.tileLayer("https://server.arcgisonline.com/ArcGIS/rest/services/World_Topo_Map/MapServer/tile/{z}/{y}/{x}", { maxZoom: 19, attribution: "Esri" }),
  "OpenStreetMap": L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", { maxZoom: 19, attribution: "© OpenStreetMap contributors" }),
});

// Field-of-view wedge for a photo taken at (lat, lon) facing `heading` (deg from north) with a horizontal `fov`.
RX.fovWedge = (lat, lon, heading, fov, radiusM = 80, style = {}) => {
  const pts = [[lat, lon]], mLat = 111320, mLon = 111320 * Math.cos(lat * Math.PI / 180);
  for (let a = heading - fov / 2; a <= heading + fov / 2 + 0.01; a += fov / 12) {
    const r = a * Math.PI / 180;
    pts.push([lat + (radiusM * Math.cos(r)) / mLat, lon + (radiusM * Math.sin(r)) / mLon]);
  }
  return L.polygon(pts, { color: "#00838f", weight: 1.5, fillColor: "#00e5ff", fillOpacity: 0.25, ...style });
};
RX.compassName = (d) => d == null ? "" : ["N", "NE", "E", "SE", "S", "SW", "W", "NW"][Math.round(((d % 360) + 360) % 360 / 45) % 8];

// Raster layers (terrain tiles drawn from the DEM).
RX.rasterLayer = (meta) => L.tileLayer(meta.tiles, { opacity: (meta.style || {}).opacity ?? 0.6, minZoom: 0, maxZoom: 20,
  minNativeZoom: meta.min_zoom, maxNativeZoom: meta.native_zoom, bounds: meta.bounds, zIndex: 250,
  attribution: "Terrain: NRCan HRDEM / MRDEM; GEM-15 by Google (CC-BY 4.0)" });

// Live crew weather stations from fwx.rtams.ca (e.g. WS90)
RX.liveWxLayer = (data) => {
  const grp = L.layerGroup();
  for (const s of (data.stations || [])) {
    if (s.lat == null || s.lon == null) continue;
    const dotCol = s.stale ? "#f59e0b" : "#22c55e";
    const tStr = s.temp_c != null ? `${s.temp_c.toFixed(1)}°C` : "—";
    const rhStr = s.rh_pct != null ? `${Math.round(s.rh_pct)}%` : "";
    const wStr = s.wind_kmh != null ? `${s.wind_compass ? s.wind_compass + " " : ""}${Math.round(s.wind_kmh)} km/h` : "";
    const m = L.marker([s.lat, s.lon], {
      zIndexOffset: 700,
      icon: L.divIcon({
        className: "rx-wx-pill",
        html: `<span class="pill${s.stale ? " stale" : ""}"><span class="dot" style="background:${dotCol}"></span><b>${RX.esc(s.name)}</b> <span class="wxv">${RX.esc([tStr, rhStr, wStr].filter(Boolean).join(" · "))}</span></span>`,
        iconSize: [0, 0],
        iconAnchor: [0, 0],
      }),
    });
    const el = document.createElement("div");
    el.className = "well-pop";
    const ageTxt = s.age_min != null ? `${Math.round(s.age_min)} min ago` : "";
    const baseHtml = `
      <div class="wp-head">
        <div><b>${RX.esc(s.name)}</b> <span class="wp-sub">(${RX.esc(s.owner || s.src || "CREW")})</span><div class="wp-sub">Live via <a href="https://fwx.rtams.ca" target="_blank" rel="noopener">fwx.rtams.ca</a>${ageTxt ? " · " + RX.esc(ageTxt) : ""}</div></div>
        <span class="wp-badge" style="background:${s.stale ? "#b45309" : "#15803d"}">${s.stale ? "Stale" : "Live"}</span>
      </div>
      <div class="wp-kpi">
        <b>${tStr}</b> · RH <b>${rhStr || "—"}</b> · Wind <b>${s.wind_kmh != null ? s.wind_kmh.toFixed(1) : "—"} km/h</b>${s.gust_kmh != null ? ` (gust ${s.gust_kmh.toFixed(1)})` : ""} ${s.wind_dir_deg != null ? `from <b>${s.wind_compass} (${Math.round(s.wind_dir_deg)}°)</b>` : ""}
        ${s.precip_mm != null ? `<div class="wp-sub">Rain (1 h): ${s.precip_mm} mm</div>` : ""}
      </div>
      <div class="wx-hist"><span class="wp-sub">Loading 24 h trend…</span></div>`;
    el.innerHTML = baseHtml;
    m.bindPopup(el, { maxWidth: 340, minWidth: 260 });
    m.on("popupopen", async (ev) => {
      const hbox = el.querySelector(".wx-hist");
      if (!hbox) return;
      try {
        const h = await RX.api(`/api/weather/live/${encodeURIComponent(s.id)}/history`);
        const pts = (h.readings || h.history || h.obs || (Array.isArray(h) ? h : [])).slice(-6).reverse();
        if (!pts.length) { hbox.innerHTML = ""; ev.popup.update(); return; }
        hbox.innerHTML = `<div class="wp-sec">Recent readings</div><table class="wp-tbl"><thead><tr><th>Time</th><th>Temp</th><th>RH</th><th>Wind</th><th>Dir</th></tr></thead><tbody>
          ${pts.map((r) => {
            const tm = String(r.t || r.time || "").slice(11, 16);
            const tp = r.temp ?? r.temp_c;
            const rh = r.rh ?? r.rh_pct;
            const ws = r.ws ?? r.wind_kmh;
            const wd = r.wd ?? r.wind_dir_deg;
            return `<tr><td>${RX.esc(tm)}Z</td><td>${tp != null ? Number(tp).toFixed(1) + "°" : "—"}</td><td>${rh != null ? Math.round(rh) + "%" : "—"}</td><td>${ws != null ? Math.round(ws) : "—"}</td><td>${wd != null ? RX.compassName(wd) : "—"}</td></tr>`;
          }).join("")}
        </tbody></table>`;
      } catch (_) {
        hbox.innerHTML = "";
      }
      ev.popup.update();
    });
    grp.addLayer(m);
  }
  return grp;
};

RX.renderLiveWxCard = async (container, pid, opts = {}) => {
  if (!container) return;
  container.innerHTML = `<div class="wx-card"><span class="hint">Fetching live WS90 weather from fwx.rtams.ca…</span></div>`;
  let res;
  try { res = await RX.api(`/api/plans/${pid}/live-wx-check`); }
  catch (e) { container.innerHTML = `<div class="wx-card"><span class="hint">Live weather unavailable (${RX.esc(e.message)}).</span></div>`; return; }
  const sts = res.stations || [];
  if (!sts.length) {
    container.innerHTML = `<div class="wx-card"><span class="hint">No active crew weather stations currently reporting on fwx.rtams.ca.</span></div>`;
    return;
  }
  const s = sts[0];
  const badgeCol = !s.has_rx ? "#475569" : (s.in_rx ? "#15803d" : "#b91c1c");
  const badgeTxt = !s.has_rx ? "LIVE" : (s.in_rx ? "IN PRESCRIPTION" : "OUT OF PRESCRIPTION");
  const checkBy = {};
  (s.checks || []).forEach((c) => (checkBy[c.param] = c));
  const pill = (lbl, val, param) => {
    const c = checkBy[param];
    const cls = c ? (c.ok ? "ok" : "bad") : "";
    const rng = c ? ` (Rx: ${c.low ?? "—"}–${c.high ?? "—"})` : "";
    return `<span class="wx-stat ${cls}" title="${RX.esc(lbl + rng)}"><small>${RX.esc(lbl)}</small><b>${RX.esc(val)}</b></span>`;
  };
  const vTxt = s.matched_variants?.length
    ? `Matches variant: <b>${s.matched_variants.map((v) => RX.esc(v.name)).join(", ")}</b>`
    : (s.has_rx && s.fails?.some((f) => f.includes("variant")) ? `<span style="color:#b91c1c">Wind direction outside approved ignition variants</span>` : "");

  container.innerHTML = `<div class="wx-card">
    <div class="wp-head">
      <div><b>Live Crew Weather · ${RX.esc(s.name)}</b> <span class="wp-sub">(${RX.esc(s.owner || "CREW")}${s.age_min != null ? ` · ${Math.round(s.age_min)} min ago` : ""})</span></div>
      <span class="wp-badge" style="background:${badgeCol}">${badgeTxt}</span>
    </div>
    <div class="wx-grid">
      ${pill("Temp", s.temp_c != null ? s.temp_c.toFixed(1) + " °C" : "—", "temp_c")}
      ${pill("RH", s.rh_pct != null ? Math.round(s.rh_pct) + " %" : "—", "rh_pct")}
      ${pill("Wind", s.wind_kmh != null ? s.wind_kmh.toFixed(1) + " km/h" : "—", "wind_kmh")}
      ${pill("Gust", s.gust_kmh != null ? s.gust_kmh.toFixed(1) + " km/h" : "—", "gust_kmh")}
      ${pill("Dir", s.wind_dir_deg != null ? `${s.wind_compass} (${Math.round(s.wind_dir_deg)}°)` : "—", "wind_dir_deg")}
      ${pill("Rain 1h", s.precip_mm != null ? s.precip_mm + " mm" : "—", "precip_mm")}
    </div>
    ${vTxt ? `<div class="wp-sub" style="margin-top:4px">${vTxt}</div>` : ""}
    ${s.fails?.length ? `<div class="wp-sub" style="color:#b91c1c;margin-top:3px">Out of bounds: ${RX.esc(s.fails.join(" · "))}</div>` : ""}
    <div class="wp-btns" style="margin-top:7px">
      <button type="button" class="wp-btn" data-wxact="refresh">Refresh</button>
      ${opts.onRecord ? `<button type="button" class="wp-btn pri" data-wxact="record">Record live obs to burn day</button>` : ""}
      ${opts.onCopyTestFire ? `<button type="button" class="wp-btn" data-wxact="copytf">Copy to test fire</button>` : ""}
    </div>
  </div>`;
  const rbtn = container.querySelector('[data-wxact="refresh"]');
  if (rbtn) rbtn.onclick = () => RX.renderLiveWxCard(container, pid, opts);
  const recBtn = container.querySelector('[data-wxact="record"]');
  if (recBtn && opts.onRecord) recBtn.onclick = () => opts.onRecord(s);
  const tfBtn = container.querySelector('[data-wxact="copytf"]');
  if (tfBtn && opts.onCopyTestFire) tfBtn.onclick = () => opts.onCopyTestFire(s);
};

// A staging copy says so on every page (except print map products), so it can't be mistaken for the live site.
if (location.hostname.startsWith("staging.") && !location.pathname.startsWith("/maps")) {
  document.title = "STAGING · " + document.title;
  const showBanner = () => {
    const b = document.createElement("div");
    b.className = "no-print";
    b.textContent = "STAGING: a test copy of rx. Changes here do not affect the live burn plans.";
    b.style.cssText = "position:fixed;left:0;right:0;bottom:0;z-index:100000;background:#b26a00;color:#fff;font:600 12px/1.6 system-ui,sans-serif;text-align:center;padding:2px 8px;pointer-events:none";
    document.body.appendChild(b);
  };
  if (document.body) showBanner(); else document.addEventListener("DOMContentLoaded", showBanner);
}
