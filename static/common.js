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

RX.featureLayer = (fc, onEach) => L.geoJSON(fc, {
  style: (f) => {
    const k = RX.KINDS[f.properties.kind] || RX.KINDS.other;
    return { color: k.color, weight: k.weight || 2, dashArray: k.dash, fillColor: k.fill || k.color, fillOpacity: k.fillOpacity ?? 0.1 };
  },
  pointToLayer: (f, ll) => {
    const k = RX.KINDS[f.properties.kind] || RX.KINDS.other;
    return L.marker(ll, { icon: L.divIcon({ className: "rx-pt", html: `<span style="background:${k.color}">${RX.esc(k.symbol)}</span><b>${RX.esc(f.properties.label || "")}</b>`, iconSize: null }) });
  },
  onEachFeature: (f, l) => {
    const p = f.properties, k = RX.KINDS[p.kind] || RX.KINDS.other;
    const m = p.area_ha ? `${p.area_ha} ha` : (p.length_m ? `${Math.round(p.length_m)} m` : "");
    l.bindTooltip(`<b>${RX.esc(p.label || k.label)}</b><br>${RX.esc(k.label)}${m ? " · " + m : ""}`, { sticky: true });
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

RX.wellMarker = (ll, name, mode) => {
  const shortName = String(name || "Well")
    .replace(/\s*\((Overhead Fill Station|Grid Power|Generator Required)\)\s*$/i, "")
    .replace(/\s+Well$/i, "")
    .trim() || "Well";
  const isFill = mode === "fill";
  const isGen = mode === "gen";
  const dotColor = isFill ? "#38bdf8" : (isGen ? "#f59e0b" : "#3b82f6");
  const badge = isFill ? '<span class="tag fill">FILL</span>' : (isGen ? '<span class="tag gen">GEN</span>' : "");
  return L.marker(ll, {
    zIndexOffset: isFill ? 600 : 500,
    icon: L.divIcon({
      className: "rx-well-pill",
      html: `<span class="pill"><span class="dot" style="background:${dotColor}"></span>${RX.esc(shortName)}${badge}</span>`,
      iconSize: [0, 0],
      iconAnchor: [0, 0],
    }),
  });
};

RX.landscapeLayer = (meta, fc) => L.geoJSON(fc, {
  style: RX.layerStyle(meta),
  pointToLayer: (f, ll) => {
    const st = RX.layerStyle(meta)(f);
    const p = f.properties || {};
    if (meta.name === "ops.water_source" && ["fill_point", "well_grid", "well_generator"].includes(p.kind)) {
      const mode = p.kind === "fill_point" ? "fill" : (p.kind === "well_generator" ? "gen" : "grid");
      return RX.wellMarker(ll, p.name, mode);
    }
    if (meta.name.startsWith("utilities.")) {
      if (["overhead_fill_station", "range_well_grid", "range_well_generator"].includes(p.subtype)) {
        const mode = p.subtype === "overhead_fill_station" ? "fill" : (p.subtype === "range_well_generator" ? "gen" : "grid");
        return RX.wellMarker(ll, p.name, mode);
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
    const name = p.name || p.species || p.fuel_class || p.plot_code || p.kind || meta.title;
    const custom = RX.popupLines(meta, p);
    const bits = custom != null ? custom : Object.entries(p).filter(([k, v]) => v !== null && v !== "" && !["feature_id", "row_id", "valid", "release_id", "changed_by", "source_event", "id", "event_id", "recorded_by", "recorded_at"].includes(k))
      .slice(0, 8).map(([k, v]) => `${RX.esc(k)}: ${RX.esc(typeof v === "object" ? JSON.stringify(v) : v)}`).join("<br>");
    l.bindPopup(`<b>${RX.esc(name)}</b><br><span style="color:#666">${RX.esc(meta.title)}</span><br>${bits}`);
  },
});

RX.basemaps = () => ({
  "Imagery": L.tileLayer("https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}", { maxZoom: 19, attribution: "Esri, Maxar, Earthstar Geographics" }),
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

// A staging copy says so on every page, so it can't be mistaken for the live site.
if (location.hostname.startsWith("staging.")) {
  document.title = "STAGING · " + document.title;
  const showBanner = () => {
    const b = document.createElement("div");
    b.textContent = "STAGING: a test copy of rx. Changes here do not affect the live burn plans.";
    b.style.cssText = "position:fixed;left:0;right:0;bottom:0;z-index:100000;background:#b26a00;color:#fff;font:600 12px/1.6 system-ui,sans-serif;text-align:center;padding:2px 8px;pointer-events:none";
    document.body.appendChild(b);
  };
  if (document.body) showBanner(); else document.addEventListener("DOMContentLoaded", showBanner);
}
