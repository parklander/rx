// PMS 484-1 Appendix A — 6 Print-Ready 11x17 Map Products
(() => {
  const esc = RX.esc;

  const FUEL_COLORS = {
    mixed_grass: "#e4d482",
    grass_juniper: "#a5ba68",
    juniper: "#476e42",
    aspen: "#73a29a",
    shrub: "#b98b63",
    grass_100: "#d8de7e",
    grass_50: "#c7db88",
    grass_20: "#dce6b0",
    conifer_plantation: "#3b6e3c",
    pine_unverified: "#4f8f76",
    fen_marsh: "#caa2bf",
    riparian: "#9b87b8",
    recent_burn: "#d88a78",
    bare_soil: "#e8cfa9",
    roadway: "#b8aea2",
    water: "#95bddb",
  };

  const FUEL_LABELS = {
    mixed_grass: "Mixed-grass",
    grass_juniper: "Grass + juniper",
    juniper: "Juniper-dominant",
    aspen: "Aspen",
    shrub: "Shrub",
    grass_100: "Grass (100% cured)",
    grass_50: "Grass (50% cured)",
    grass_20: "Grass (20% cured)",
    conifer_plantation: "Conifer plantation",
    pine_unverified: "Pine (unverified)",
    fen_marsh: "Fen / marsh",
    riparian: "Riparian",
    recent_burn: "Recent burn",
    bare_soil: "Bare soil",
    roadway: "Roadway",
    water: "Water",
  };

  const FUEL_LOADS = {
    mixed_grass: "0.3",
    grass_juniper: "0.6",
    juniper: "1.2",
    grass_100: "0.35",
    grass_50: "0.25",
    grass_20: "0.15",
  };

  const HFI_COLORS = {
    1: "#7f8c8d",
    2: "#6b8e3d",
    3: "#d49b1a",
    4: "#d96b16",
    5: "#1f5a99",
    6: "#8c1d18",
  };

  const FUEL_HFI = {
    mixed_grass:        { lo: 3, hi: 4, ros: "8 → 25", fl: "1.6 → 2.7", hfi: "720 → 2,250" },
    grass_100:          { lo: 3, hi: 4, ros: "10 → 28", fl: "1.7 → 2.9", hfi: "850 → 2,600" },
    grass_50:           { lo: 2, hi: 3, ros: "4 → 14", fl: "1.0 → 1.9", hfi: "320 → 1,250" },
    grass_20:           { lo: 2, hi: 3, ros: "2 → 8", fl: "0.6 → 1.3", hfi: "150 → 650" },
    grass_juniper:      { lo: 3, hi: 4, ros: "3 → 15", fl: "1.4 → 2.9", hfi: "540 → 2,700" },
    juniper:            { lo: 2, hi: 4, ros: "0.5 → 6", fl: "0.9 → 2.7", hfi: "180 → 2,160" },
    conifer_plantation: { lo: 3, hi: 5, ros: "2 → 12", fl: "1.5 → 3.6", hfi: "650 → 4,500" },
    aspen:              { lo: 1, hi: 2, ros: "0.5 → 3", fl: "0.3 → 0.9", hfi: "40 → 350" },
    shrub:              { lo: 2, hi: 3, ros: "1 → 6", fl: "0.7 → 1.7", hfi: "180 → 1,100" },
  };

  function fuelColor(cls) { return FUEL_COLORS[cls] || "#d4ccb4"; }
  function fuelLabel(cls) { return FUEL_LABELS[cls] || String(cls || "Other").replace(/_/g, " "); }

  // Metric UTM 14N -> SVG projector (preserves 1:1 aspect ratio)
  function makeProj(bbox, W, H, padFrac = 0.14) {
    const [x0, y0, x1, y1] = bbox;
    const dx = Math.max(100, x1 - x0);
    const dy = Math.max(100, y1 - y0);
    const cx = (x0 + x1) / 2;
    const cy = (y0 + y1) / 2;
    const spanX = dx * (1 + padFrac * 2);
    const spanY = dy * (1 + padFrac * 2);
    const mpp = Math.max(spanX / W, spanY / H);
    const x = (e) => W / 2 + (e - cx) / mpp;
    const y = (n) => H / 2 - (n - cy) / mpp;
    const rfRaw = (W * mpp) / 0.295; // map frame ~11.6 in = 0.295 m wide on 11x17
    const rfStep = rfRaw > 50000 ? 5000 : rfRaw > 15000 ? 2500 : 500;
    const rf = Math.max(500, Math.round(rfRaw / rfStep) * rfStep);
    return { x, y, mpp, W, H, cx, cy, rf };
  }

  function bboxAround(cx, cy, radiusM, aspect = 1080 / 790) {
    return [cx - radiusM * aspect, cy - radiusM, cx + radiusM * aspect, cy + radiusM];
  }

  function ringPath(coords, p, close) {
    if (!coords || !coords.length) return "";
    let d = "";
    for (let i = 0; i < coords.length; i++) {
      const [e, n] = coords[i];
      d += (i === 0 ? "M" : "L") + p.x(e).toFixed(1) + " " + p.y(n).toFixed(1);
    }
    return close ? d + "Z" : d;
  }

  function gjToPath(gj, p) {
    if (!gj) return "";
    const t = gj.type, c = gj.coordinates;
    if (t === "LineString") return ringPath(c, p, false);
    if (t === "MultiLineString") return c.map((l) => ringPath(l, p, false)).join(" ");
    if (t === "Polygon") return c.map((r) => ringPath(r, p, true)).join(" ");
    if (t === "MultiPolygon") return c.map((poly) => poly.map((r) => ringPath(r, p, true)).join(" ")).join(" ");
    if (t === "GeometryCollection") return (gj.geometries || []).map((g) => gjToPath(g, p)).join(" ");
    return "";
  }

  function gjPoint(gj) {
    if (!gj) return null;
    if (gj.type === "Point") return gj.coordinates;
    if (gj.type === "MultiPoint" && gj.coordinates.length) return gj.coordinates[0];
    // Fallback centroid for polygons/lines
    const pts = [];
    const walk = (arr) => {
      if (!Array.isArray(arr) || !arr.length) return;
      if (typeof arr[0] === "number") pts.push(arr);
      else arr.forEach(walk);
    };
    walk(gj.coordinates);
    if (!pts.length) return null;
    const s = pts.reduce((a, b) => [a[0] + b[0], a[1] + b[1]], [0, 0]);
    return [s[0] / pts.length, s[1] / pts.length];
  }

  function gjStartPoint(gj) {
    if (!gj) return null;
    if (gj.type === "LineString" && gj.coordinates && gj.coordinates.length) return gj.coordinates[0];
    if (gj.type === "MultiLineString" && gj.coordinates && gj.coordinates.length && gj.coordinates[0].length) return gj.coordinates[0][0];
    return gjPoint(gj);
  }

  function gjBbox(gj) {
    if (!gj) return null;
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    const walk = (arr) => {
      if (!Array.isArray(arr) || !arr.length) return;
      if (typeof arr[0] === "number") {
        if (arr[0] < x0) x0 = arr[0];
        if (arr[1] < y0) y0 = arr[1];
        if (arr[0] > x1) x1 = arr[0];
        if (arr[1] > y1) y1 = arr[1];
      } else arr.forEach(walk);
    };
    walk(gj.coordinates);
    return isFinite(x0) ? [x0, y0, x1, y1] : null;
  }

  function hatchDefs(prefix) {
    return `<defs>
      <pattern id="${prefix}-impact" width="8" height="8" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
        <line x1="0" y1="0" x2="0" y2="8" stroke="#a63a3a" stroke-width="1.4" opacity="0.65"/>
      </pattern>
      <pattern id="${prefix}-ch" width="8" height="8" patternUnits="userSpaceOnUse" patternTransform="rotate(-45)">
        <line x1="0" y1="0" x2="0" y2="8" stroke="#7b52ab" stroke-width="1.3" opacity="0.55"/>
      </pattern>
      <marker id="${prefix}-firearr" viewBox="0 0 10 10" refX="7" refY="5" markerWidth="6" markerHeight="6" orient="auto">
        <path d="M1 1.5L8.5 5L1 8.5Z" fill="#c62828"/>
      </marker>
      <marker id="${prefix}-escarr" viewBox="0 0 10 10" refX="7" refY="5" markerWidth="6" markerHeight="6" orient="auto">
        <path d="M1 1.5L8.5 5L1 8.5Z" fill="#2e7d32"/>
      </marker>
    </defs>`;
  }

  function northArrowSvg() {
    return `<div class="north-wrap">
      <svg width="18" height="30" viewBox="0 0 18 30" aria-hidden="true">
        <path d="M9 1 L15 24 L9 19 L3 24 Z" fill="#1c1f22"/>
      </svg>
      <span>N</span>
    </div>`;
  }

  function scaleBarHtml(proj, barPxTarget = 115) {
    const rawM = proj.mpp * barPxTarget;
    const steps = [100, 200, 250, 500, 1000, 2000, 5000, 10000, 20000];
    const totalM = steps.find((s) => s >= rawM * 0.72) || 10000;
    const px = Math.max(60, Math.min(165, Math.round(totalM / proj.mpp)));
    const half = totalM / 2;
    const fmt = (m) => (totalM >= 2000 ? `${m / 1000}` : `${m}`);
    const unit = totalM >= 2000 ? "km" : "m";
    return `<div class="scale-wrap" style="width:${px}px">
      <svg width="${px}" height="7" viewBox="0 0 ${px} 7">
        <rect x="0" y="1" width="${px / 2}" height="5" fill="#1c1f22"/>
        <rect x="${px / 2}" y="1" width="${px / 2}" height="5" fill="#fff" stroke="#1c1f22" stroke-width="1"/>
      </svg>
      <div class="scale-labels"><span>0</span><span>${fmt(half)}</span><span>${fmt(totalM)} ${unit}</span></div>
    </div>`;
  }

  function windArrowHtml(degFrom, label = "Rx wind") {
    const rot = ((degFrom + 180) % 360); // arrow points in direction wind blows
    return `<div class="wind-wrap">
      <svg width="30" height="30" viewBox="0 0 30 30" aria-hidden="true">
        <g transform="rotate(${rot} 15 15)">
          <line x1="15" y1="26" x2="15" y2="6" stroke="#1c1f22" stroke-width="2.2"/>
          <path d="M15 2 L20 11 L10 11 Z" fill="#1c1f22"/>
        </g>
      </svg>
      <span>${esc(label)}</span>
    </div>`;
  }

  function sigFooterHtml(data, extraLeft = "") {
    const dt = new Date().toISOString().slice(0, 10);
    const prep = data.user ? data.user.name : "Planner";
    const ver = `v${data.plan.version_no || 1}.0`;
    return `<div class="sig-foot">
      <div>Prepared: ${esc(prep)} · ${dt}</div>
      <div class="sig-line"><span>Burn boss:</span><i></i></div>
      <div>${extraLeft || `Map: RTA GIS · ${ver}`}</div>
      <div class="sig-line"><span>Approved:</span><i></i></div>
    </div>`;
  }

  function parseWindRange(data, variant) {
    if (variant && variant.wind_dir_min != null && variant.wind_dir_max != null) {
      return { min: +variant.wind_dir_min, max: +variant.wind_dir_max, source: variant.name, isDefault: false };
    }
    const wd = (data.prescription || []).find((p) => p.param === "wind_dir_deg");
    if (wd && wd.low != null && wd.high != null) {
      return { min: +wd.low, max: +wd.high, source: "El. 7 Prescription", isDefault: false };
    }
    const e19 = (data.elements && data.elements["19"]) || {};
    const m = String(e19.transport || "").match(/(\d{1,3})\D+(\d{1,3})/);
    if (m) return { min: +m[1], max: +m[2], source: "Element 19", isDefault: false };
    return { min: 200, max: 250, source: "Default SW (not set)", isDefault: true };
  }

  function rxSummaryLine(data) {
    const parts = [];
    const t = rxParam(data, "temp_c"), rh = rxParam(data, "rh_pct"), ff = rxParam(data, "ffmc"), isi = rxParam(data, "isi");
    if (t) parts.push(`T ${fmtRange(t, "°C")}`);
    if (rh) parts.push(`RH ${fmtRange(rh, "%")}`);
    if (ff) parts.push(`FFMC ${fmtRange(ff)}`);
    if (isi) parts.push(`ISI ${fmtRange(isi)}`);
    return parts.length ? parts.join(" · ") : "Set bounds in Element 7 Prescription";
  }

  // On-map cartographic wind direction banner + arrow (top-right inside map frame)
  function windOverlaySvg(W, wind, wSpd) {
    const mid = (wind.min + wind.max) / 2;
    const rot = (mid + 180) % 360; // points in direction wind blows
    const bw = 206, bh = 74, bx = W - bw - 14, by = 14;
    const strokeCol = wind.isDefault ? "#b26a00" : "#1c1f22";
    return `<g transform="translate(${bx}, ${by})">
      <rect x="0" y="0" width="${bw}" height="${bh}" rx="6" fill="rgba(255,255,255,0.93)" stroke="${strokeCol}" stroke-width="1.5"/>
      <g transform="translate(30, 37) rotate(${rot})">
        <circle cx="0" cy="0" r="21" fill="#f3f1ea" stroke="#c9c4b8" stroke-width="1"/>
        <line x1="0" y1="15" x2="0" y2="-9" stroke="#1c1f22" stroke-width="3" stroke-linecap="round"/>
        <path d="M0 -17 L7 -5 L-7 -5 Z" fill="#c2410c"/>
      </g>
      <text x="60" y="21" font-size="9.5" font-weight="800" letter-spacing="0.6" fill="#9a4b2a">RX WIND DIRECTION</text>
      <text x="60" y="38" font-size="13" font-weight="800" fill="#1c1f22">${degToCompass(mid)} ${wind.min}–${wind.max}° · ${esc(fmtRange(wSpd, " km/h"))}</text>
      <text x="60" y="53" font-size="9.8" fill="#3d444b">Blows toward ${degToCompass(mid + 180)} (${Math.round((mid + 180) % 360)}°)</text>
      <text x="60" y="66" font-size="8.8" font-weight="600" fill="${wind.isDefault ? "#b26a00" : "#5d6670"}">${esc(wind.source)}</text>
    </g>`;
  }

  const FIRE_TYPE_LABELS = {
    blackline: "Blackline",
    backing: "Backing",
    flanking: "Flanking",
    strip_head: "Strip head",
    spot_grid: "Spot / grid",
    head: "Head fire",
  };

  function sortFiringLines(lines) {
    return [...(lines || [])].sort((a, b) => {
      const sa = +((a.props || {}).seq || 999);
      const sb = +((b.props || {}).seq || 999);
      if (sa !== sb) return sa - sb;
      return String(a.label || "").localeCompare(String(b.label || ""));
    });
  }

  function renderHoldingLinesSvg(lines, p) {
    let out = "";
    for (const f of lines || []) {
      const d = gjToPath(f.gj, p);
      if (!d) continue;
      const ht = (f.props || {}).holding_type || "fireguard";
      if (ht === "wetline") {
        out += `<path d="${d}" fill="none" stroke="#1d4ed8" stroke-width="4.2" stroke-dasharray="8 4" stroke-linecap="round"/>`;
      } else if (ht === "hose_line") {
        out += `<path d="${d}" fill="none" stroke="#fff" stroke-width="6" stroke-linecap="round" opacity="0.7"/>`;
        out += `<path d="${d}" fill="none" stroke="#0284c7" stroke-width="3.8" stroke-linecap="round"/>`;
      } else if (ht === "sprinkler_line") {
        out += `<path d="${d}" fill="none" stroke="#0284c7" stroke-width="2.4" stroke-linecap="round"/>`;
        out += `<path d="${d}" fill="none" stroke="#0ea5e9" stroke-width="6" stroke-dasharray="2 10" stroke-linecap="round"/>`;
      } else if (ht === "natural") {
        out += `<path d="${d}" fill="none" stroke="#4b5563" stroke-width="4" stroke-dasharray="10 4" stroke-linecap="round"/>`;
      } else {
        out += `<path d="${d}" fill="none" stroke="#8b5a2b" stroke-width="5.5" stroke-linecap="round"/>`;
      }
    }
    return out;
  }

  function renderEquipmentPointsSvg(data, p, vid = null) {
    let out = "";
    for (const f of featsByKind(data, "other", vid)) {
      const sub = (f.props || {}).subtype;
      if (!sub) continue;
      const pt = gjPoint(f.gj);
      if (!pt) continue;
      const x = p.x(pt[0]), y = p.y(pt[1]);
      const lbl = f.label || "";
      if (sub === "pump") {
        out += `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="8.5" fill="#0369a1" stroke="#fff" stroke-width="1.5"/>
          <text x="${x.toFixed(1)}" y="${(y + 3.3).toFixed(1)}" text-anchor="middle" font-size="9.5" font-weight="800" fill="#fff">P</text>`;
        if (lbl) out += `<text x="${(x + 11).toFixed(1)}" y="${(y + 3.5).toFixed(1)}" font-size="10" font-weight="700" fill="#075985" stroke="#f3f1ea" stroke-width="2.8" paint-order="stroke">${esc(lbl)}</text>`;
      } else if (sub === "water_bladder") {
        out += `<rect x="${(x - 8).toFixed(1)}" y="${(y - 7).toFixed(1)}" width="16" height="14" rx="3" fill="#0d9488" stroke="#fff" stroke-width="1.5"/>
          <text x="${x.toFixed(1)}" y="${(y + 3.2).toFixed(1)}" text-anchor="middle" font-size="8" font-weight="800" fill="#fff">WB</text>`;
        if (lbl) out += `<text x="${(x + 11).toFixed(1)}" y="${(y + 3.5).toFixed(1)}" font-size="10" font-weight="700" fill="#115e59" stroke="#f3f1ea" stroke-width="2.8" paint-order="stroke">${esc(lbl)}</text>`;
      } else if (sub === "engine_staging") {
        out += `<rect x="${(x - 7).toFixed(1)}" y="${(y - 7).toFixed(1)}" width="14" height="14" rx="2" fill="#b45309" stroke="#fff" stroke-width="1.5"/>
          <text x="${x.toFixed(1)}" y="${(y + 3.3).toFixed(1)}" text-anchor="middle" font-size="9.5" font-weight="800" fill="#fff">E</text>`;
        if (lbl) out += `<text x="${(x + 10).toFixed(1)}" y="${(y + 3.5).toFixed(1)}" font-size="10" font-weight="700" fill="#92400e" stroke="#f3f1ea" stroke-width="2.8" paint-order="stroke">${esc(lbl)}</text>`;
      }
    }
    return out;
  }

  function offsetLinePath(gj, p, offsetPx) {
    const shiftLine = (coords) => {
      if (!coords || coords.length < 2) return "";
      const pts = coords.map(([e, n]) => [p.x(e), p.y(n)]);
      const out = pts.map((pt, i) => {
        const a = pts[Math.max(0, i - 1)], b = pts[Math.min(pts.length - 1, i + 1)];
        const dx = b[0] - a[0], dy = b[1] - a[1];
        const len = Math.hypot(dx, dy) || 1;
        return [pt[0] - (dy / len) * offsetPx, pt[1] + (dx / len) * offsetPx];
      });
      return out.map((pt, i) => (i === 0 ? "M" : "L") + pt[0].toFixed(1) + " " + pt[1].toFixed(1)).join("");
    };
    if (!gj) return "";
    if (gj.type === "LineString") return shiftLine(gj.coordinates);
    if (gj.type === "MultiLineString") return gj.coordinates.map(shiftLine).join(" ");
    return "";
  }

  function renderFiringLinesSvg(lines, p, prefix, showBadges = true) {
    let out = "";
    sortFiringLines(lines).forEach((f, idx) => {
      const d = gjToPath(f.gj, p);
      if (!d) return;
      const pr = f.props || {};
      const ft = pr.fire_type || "strip_head";
      const seq = pr.seq || (idx + 1);
      // Paired wetline parallel to the firing line (prevents head fire where no fuel-free barrier exists)
      if (pr.paired_wetline) {
        const wd = offsetLinePath(f.gj, p, 5.5) || d;
        out += `<path d="${wd}" fill="none" stroke="#1d4ed8" stroke-width="2.6" stroke-dasharray="6 4" stroke-linecap="round"/>`;
      }
      if (ft === "blackline") {
        out += `<path d="${d}" fill="none" stroke="#1c1f22" stroke-width="6" stroke-linecap="round" opacity="0.35"/>`;
        out += `<path d="${d}" fill="none" stroke="#7f1d1d" stroke-width="3.2" marker-end="url(#${prefix}-firearr)"/>`;
      } else if (ft === "backing") {
        out += `<path d="${d}" fill="none" stroke="#991b1b" stroke-width="3" marker-end="url(#${prefix}-firearr)"/>`;
      } else if (ft === "flanking") {
        out += `<path d="${d}" fill="none" stroke="#ea580c" stroke-width="2.8" stroke-dasharray="8 4" marker-end="url(#${prefix}-firearr)"/>`;
      } else if (ft === "spot_grid") {
        out += `<path d="${d}" fill="none" stroke="#c62828" stroke-width="3" stroke-dasharray="2 6" stroke-linecap="round" marker-end="url(#${prefix}-firearr)"/>`;
      } else if (ft === "head") {
        out += `<path d="${d}" fill="none" stroke="#b91c1c" stroke-width="4" marker-end="url(#${prefix}-firearr)"/>`;
      } else {
        out += `<path d="${d}" fill="none" stroke="#dc2626" stroke-width="2.8" stroke-dasharray="8 4" marker-end="url(#${prefix}-firearr)"/>`;
      }
      if (showBadges) {
        const pt = gjStartPoint(f.gj);
        if (pt) {
          const x = p.x(pt[0]), y = p.y(pt[1]);
          const lbl = [f.label || "", FIRE_TYPE_LABELS[ft] || "", pr.paired_wetline ? "+Wet" : ""].filter(Boolean).join(" · ");
          out += `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="9.5" fill="#991b1b" stroke="#fff" stroke-width="1.6"/>
            <text x="${x.toFixed(1)}" y="${(y + 3.5).toFixed(1)}" text-anchor="middle" font-size="10" font-weight="800" fill="#fff">${esc(String(seq))}</text>`;
          if (lbl) {
            out += `<text x="${(x + 12).toFixed(1)}" y="${(y + 3.5).toFixed(1)}" font-size="10" font-weight="700" fill="#7f1d1d" stroke="#f3f1ea" stroke-width="3" paint-order="stroke">${esc(lbl)}</text>`;
          }
        }
      }
    });
    return out;
  }

  function degToCompass(deg) {
    const dirs = ["N", "NE", "E", "SE", "S", "SW", "W", "NW"];
    return dirs[Math.round((((deg % 360) + 360) % 360) / 45) % 8];
  }

  function angleDiff(a, b) {
    return ((a - b + 540) % 360) - 180;
  }

  function rxParam(data, key) {
    return (data.prescription || []).find((p) => p.param === key) || null;
  }
  function fmtRange(p, unit = "") {
    if (!p || (p.low == null && p.high == null)) return "—";
    if (p.low != null && p.high != null) return `${p.low}–${p.high}${unit}`;
    if (p.low != null) return `≥ ${p.low}${unit}`;
    return `≤ ${p.high}${unit}`;
  }

  function featsByKind(data, kind, variantId = null) {
    return (data.features || []).filter((f) => f.kind === kind && (!variantId || !f.variant_id || f.variant_id === variantId));
  }

  function roadStroke(rc) {
    if (rc === "highway" || rc === "primary" || rc === "provincial") return { col: "#d49b1a", w: 4, casing: "#4a463d", cw: 6 };
    if (rc === "trail") return { col: "#8a857b", w: 1.2, dash: "4 3" };
    return { col: "#7a756c", w: 2.2 };
  }

  function renderRoadsSvg(roads, p, labelLimit = 6) {
    let out = "";
    let labeled = 0;
    const seen = new Set();
    for (const r of roads || []) {
      const d = gjToPath(r.gj, p);
      if (!d) continue;
      const st = roadStroke(r.road_class);
      if (st.casing) out += `<path d="${d}" fill="none" stroke="${st.casing}" stroke-width="${st.cw}" stroke-linecap="round"/>`;
      out += `<path d="${d}" fill="none" stroke="${st.col}" stroke-width="${st.w}" ${st.dash ? `stroke-dasharray="${st.dash}"` : ""} stroke-linecap="round"/>`;
      if (r.name && labeled < labelLimit && !seen.has(r.name)) {
        const pt = gjPoint(r.gj);
        if (pt) {
          const sx = p.x(pt[0]), sy = p.y(pt[1]);
          if (sx > 40 && sx < p.W - 40 && sy > 25 && sy < p.H - 25) {
            seen.add(r.name);
            labeled++;
            out += `<text x="${sx.toFixed(1)}" y="${(sy - 5).toFixed(1)}" font-size="10.5" font-weight="600" fill="#3b3832" stroke="#f3f1ea" stroke-width="3" paint-order="stroke">${esc(r.name)}</text>`;
          }
        }
      }
    }
    return out;
  }

  function isCyr(name) { return /^CYR\b|CYR\d/i.test(String(name || "")); }
  function isBoundary(name) { return /shilo.*boundary|canadian forces base shilo|rta.*boundary|base.*boundary/i.test(String(name || "")); }

  function renderRestrictedSvg(items, p, prefix, showLabels = false, isSmoke = false) {
    let out = "";
    const drawOrder = [...(items || [])].sort((a, b) => {
      const rank = (x) => (isBoundary(x.name) ? 2 : isCyr(x.name) ? 1 : 0);
      return rank(a) - rank(b);
    });
    for (const r of drawOrder) {
      const d = gjToPath(r.gj, p);
      if (!d) continue;
      if (isCyr(r.name)) {
        out += `<path d="${d}" fill="none" stroke="#1d4ed8" stroke-width="2.2" stroke-dasharray="8 5"/>`;
        if (showLabels && r.name) {
          const pt = gjPoint(r.gj);
          if (pt) out += `<text x="${p.x(pt[0]).toFixed(1)}" y="${(p.y(pt[1]) - 6).toFixed(1)}" text-anchor="middle" font-size="10.5" font-weight="700" fill="#1d4ed8" stroke="#f3f1ea" stroke-width="3" paint-order="stroke">${esc(r.name)}</text>`;
        }
      } else if (isBoundary(r.name)) {
        out += `<path d="${d}" fill="${isSmoke ? "#ece7d8" : "none"}" ${isSmoke ? 'fill-opacity="0.45"' : ""} stroke="#1c1f22" stroke-width="2.5" stroke-dasharray="12 5 2 5"/>`;
        if (showLabels) {
          const pt = gjPoint(r.gj);
          if (pt) out += `<text x="${p.x(pt[0]).toFixed(1)}" y="${(p.y(pt[1]) + 18).toFixed(1)}" text-anchor="middle" font-size="11" font-weight="700" fill="#1c1f22" stroke="#f3f1ea" stroke-width="3" paint-order="stroke">CFB Shilo RTA Boundary</text>`;
        }
      } else {
        if (isSmoke) continue;
        out += `<path d="${d}" fill="none" stroke="#b3261e" stroke-width="2.8"/>`;
        if (showLabels && r.name) {
          const pt = gjPoint(r.gj);
          if (pt) out += `<text x="${p.x(pt[0]).toFixed(1)}" y="${p.y(pt[1]).toFixed(1)}" text-anchor="middle" font-size="11" font-weight="700" fill="#8c1d18" stroke="#f3f1ea" stroke-width="3" paint-order="stroke">${esc(r.name)}</text>`;
        }
      }
    }
    return out;
  }

  function draftWatermarkHtml(data) {
    const st = String((data.plan && data.plan.status) || "draft").toLowerCase();
    if (st === "approved" || st === "implemented" || st === "closed") return "";
    return `<div class="draft-wm" aria-hidden="true">DRAFT</div>`;
  }

  function legSym(kind) {
    const map = {
      burn_solid: `<svg width="20" height="12"><rect x="2" y="2" width="16" height="8" fill="#b3261e" stroke="#1c1f22" stroke-width="1.2"/></svg>`,
      burn_line: `<svg width="20" height="12"><line x1="1" y1="6" x2="19" y2="6" stroke="#1c1f22" stroke-width="2.5"/></svg>`,
      ign_unit: `<svg width="20" height="12"><line x1="1" y1="6" x2="19" y2="6" stroke="#c62828" stroke-width="1.8" stroke-dasharray="4 2"/></svg>`,
      blackline: `<svg width="20" height="12"><line x1="1" y1="6" x2="19" y2="6" stroke="#1c1f22" stroke-width="5" opacity="0.3"/><line x1="1" y1="6" x2="19" y2="6" stroke="#7f1d1d" stroke-width="2.4"/></svg>`,
      fire_dir: `<svg width="20" height="12"><line x1="1" y1="6" x2="14" y2="6" stroke="#dc2626" stroke-width="2" stroke-dasharray="4 2"/><path d="M13 3L19 6L13 9Z" fill="#dc2626"/></svg>`,
      holding_fg: `<svg width="20" height="12"><line x1="1" y1="6" x2="19" y2="6" stroke="#8b5a2b" stroke-width="4"/></svg>`,
      holding_wet: `<svg width="20" height="12"><line x1="1" y1="6" x2="19" y2="6" stroke="#1d4ed8" stroke-width="2.6" stroke-dasharray="4 2"/></svg>`,
      hose: `<svg width="20" height="12"><line x1="1" y1="6" x2="19" y2="6" stroke="#0284c7" stroke-width="3"/></svg>`,
      sprinkler: `<svg width="20" height="12"><line x1="1" y1="6" x2="19" y2="6" stroke="#0284c7" stroke-width="1.6"/><line x1="2" y1="6" x2="18" y2="6" stroke="#0ea5e9" stroke-width="5" stroke-dasharray="2 5" stroke-linecap="round"/></svg>`,
      pump: `<svg width="20" height="12"><circle cx="10" cy="6" r="5" fill="#0369a1"/><text x="10" y="8.8" text-anchor="middle" font-size="7.5" font-weight="800" fill="#fff">P</text></svg>`,
      bladder: `<svg width="20" height="12"><rect x="4" y="1" width="12" height="10" rx="2" fill="#0d9488"/><text x="10" y="8.5" text-anchor="middle" font-size="6.5" font-weight="800" fill="#fff">WB</text></svg>`,
      contingency: `<svg width="20" height="12"><line x1="1" y1="6" x2="19" y2="6" stroke="#e08a00" stroke-width="2.6" stroke-dasharray="5 3"/></svg>`,
      cont_area: `<svg width="20" height="12"><rect x="2" y="2" width="16" height="8" fill="rgba(224,138,0,0.12)" stroke="#e08a00" stroke-width="1.5" stroke-dasharray="4 2"/></svg>`,
      trigger: `<svg width="20" height="12"><path d="M10 1L15 6L10 11L5 6Z" fill="#e08a00" stroke="#1c1f22" stroke-width="1"/></svg>`,
      escape: `<svg width="20" height="12"><line x1="1" y1="6" x2="14" y2="6" stroke="#2e7d32" stroke-width="2" stroke-dasharray="3 2"/><path d="M13 3L19 6L13 9Z" fill="#2e7d32"/></svg>`,
      safety: `<svg width="20" height="12"><circle cx="10" cy="6" r="4.5" fill="#d8f0da" stroke="#2e7d32" stroke-width="1.5"/></svg>`,
      anchor: `<svg width="20" height="12"><path d="M5 10L9 2L13 10Z" fill="#1c1f22"/><circle cx="15" cy="6" r="2.5" fill="#c62828"/></svg>`,
      dp: `<svg width="20" height="12"><rect x="6" y="2" width="8" height="8" fill="#1c1f22"/></svg>`,
      water: `<svg width="20" height="12"><circle cx="10" cy="6" r="4.5" fill="#2563eb"/></svg>`,
      lookout: `<svg width="20" height="12"><circle cx="10" cy="6" r="4.5" fill="#1c1f22"/></svg>`,
      road: `<svg width="20" height="12"><line x1="1" y1="6" x2="19" y2="6" stroke="#7a756c" stroke-width="2.2"/></svg>`,
      highway: `<svg width="20" height="12"><line x1="1" y1="6" x2="19" y2="6" stroke="#4a463d" stroke-width="4.5"/><line x1="1" y1="6" x2="19" y2="6" stroke="#d49b1a" stroke-width="2.5"/></svg>`,
      power: `<svg width="20" height="12"><line x1="1" y1="6" x2="19" y2="6" stroke="#333" stroke-width="1.3"/><circle cx="10" cy="6" r="2" fill="#333"/></svg>`,
      impact: `<svg width="20" height="12"><line x1="1" y1="6" x2="19" y2="6" stroke="#b3261e" stroke-width="3"/></svg>`,
      cyr: `<svg width="20" height="12"><line x1="1" y1="6" x2="19" y2="6" stroke="#1d4ed8" stroke-width="2.2" stroke-dasharray="5 3"/></svg>`,
      boundary: `<svg width="20" height="12"><line x1="1" y1="6" x2="19" y2="6" stroke="#1c1f22" stroke-width="2.2" stroke-dasharray="6 2 2 2"/></svg>`,
      ch: `<svg width="20" height="12"><rect x="2" y="2" width="16" height="8" fill="#efe6fa" stroke="#7b52ab" stroke-width="1"/><line x1="4" y1="2" x2="12" y2="10" stroke="#7b52ab" stroke-width="1"/></svg>`,
      ring: `<svg width="20" height="12"><circle cx="10" cy="6" r="4.5" fill="none" stroke="#7a756c" stroke-width="1.2" stroke-dasharray="2 2"/></svg>`,
      plot: `<svg width="20" height="12"><circle cx="10" cy="6" r="4" fill="#fff" stroke="#1c1f22" stroke-width="1.4"/></svg>`,
      tf: `<svg width="20" height="12"><path d="M5 10L10 2L15 10Z" fill="#c62828" stroke="#1c1f22" stroke-width="0.9"/></svg>`,
      prevburn: `<svg width="20" height="12"><line x1="1" y1="6" x2="19" y2="6" stroke="#1c1f22" stroke-width="1.6" stroke-dasharray="2 3"/></svg>`,
      cultural: `<svg width="20" height="12"><circle cx="10" cy="6" r="4.5" fill="none" stroke="#8b5a2b" stroke-width="1.3" stroke-dasharray="2 2"/><circle cx="10" cy="6" r="1.5" fill="#8b5a2b"/></svg>`,
      nest: `<svg width="20" height="12"><circle cx="10" cy="6" r="3.5" fill="#6b46c1"/></svg>`,
      monplot: `<svg width="20" height="12"><rect x="6" y="2" width="8" height="8" fill="#fff" stroke="#1c1f22" stroke-width="1.3"/></svg>`,
      fan: `<svg width="20" height="12"><rect x="2" y="2" width="16" height="8" fill="rgba(120,124,130,0.32)" stroke="#5d6670" stroke-width="1"/></svg>`,
      rec_hi: `<svg width="20" height="12"><rect x="6" y="2" width="8" height="8" fill="#d84315" stroke="#1c1f22" stroke-width="1"/></svg>`,
      rec_mod: `<svg width="20" height="12"><rect x="6" y="2" width="8" height="8" fill="#f2a900" stroke="#1c1f22" stroke-width="1"/></svg>`,
      vul_hi: `<svg width="16" height="12"><circle cx="8" cy="6" r="4.5" fill="#d84315" stroke="#1c1f22" stroke-width="1"/></svg>`,
      vul_mod: `<svg width="16" height="12"><circle cx="8" cy="6" r="4.5" fill="#f2a900" stroke="#1c1f22" stroke-width="1"/></svg>`,
      vul_lo: `<svg width="16" height="12"><circle cx="8" cy="6" r="4.5" fill="#b8bcc2" stroke="#1c1f22" stroke-width="1"/></svg>`,
    };
    return map[kind] || "";
  }

  function legItem(sym, label) {
    return `<div class="leg-item">${legSym(sym)}<span>${esc(label)}</span></div>`;
  }

  // --- 1. VICINITY MAP -------------------------------------------------------------------
  function renderVicinity(data) {
    const W = 1080, H = 790;
    const c = data.plan.centroid || { e: 454000, n: 5517000, lat: 49.805, lon: -99.637, utm: "—" };
    const p = makeProj(bboxAround(c.e, c.n, 6500, W / H), W, H, 0);
    const e4 = data.elements["4"] || {};
    const e12 = data.elements["12"] || {};
    const e13 = data.elements["13"] || {};
    const units = featsByKind(data, "burn_unit");
    const dps = featsByKind(data, "drop_point");

    let svg = hatchDefs("vic");
    // Restricted / impact areas, CYR (blue dashed, no fill), and CFB Shilo Boundary (black dash-dot)
    svg += renderRestrictedSvg(data.layers.vicinity_restricted, p, "vic", true, false);
    // Roads
    svg += renderRoadsSvg(data.layers.vicinity_roads, p, 10);
    // Distance rings: 2 km and 5 km
    const cx = p.x(c.e), cy = p.y(c.n);
    for (const km of [2, 5]) {
      const rPx = (km * 1000) / p.mpp;
      svg += `<circle cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="${rPx.toFixed(1)}" fill="none" stroke="#6f6a60" stroke-width="1.2" stroke-dasharray="5 4"/>
        <text x="${(cx + rPx * 0.68).toFixed(1)}" y="${(cy + rPx * 0.72).toFixed(1)}" font-size="11" font-weight="600" fill="#4f4b44" stroke="#f3f1ea" stroke-width="3" paint-order="stroke">${km} km</text>`;
    }
    // Bivouacs / high-vuln infra
    for (const b of data.layers.vicinity_bivouac || []) {
      const pt = gjPoint(b.gj);
      if (!pt) continue;
      const x = p.x(pt[0]), y = p.y(pt[1]);
      svg += `<rect x="${(x - 4).toFixed(1)}" y="${(y - 4).toFixed(1)}" width="8" height="8" fill="#5d6670" stroke="#fff" stroke-width="1"/>`;
      if (b.name) svg += `<text x="${(x + 7).toFixed(1)}" y="${(y + 3).toFixed(1)}" font-size="10" font-weight="600" fill="#333" stroke="#f3f1ea" stroke-width="2.5" paint-order="stroke">${esc(b.name)}</text>`;
    }
    // Fire suppression wells
    for (const w of data.layers.water || []) {
      const pt = gjPoint(w.gj);
      if (!pt) continue;
      const x = p.x(pt[0]), y = p.y(pt[1]);
      if (x < 8 || x > W - 8 || y < 8 || y > H - 8) continue;
      svg += `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="6.5" fill="#2563eb" stroke="#fff" stroke-width="1.4"/>
        <text x="${x.toFixed(1)}" y="${(y + 2.8).toFixed(1)}" text-anchor="middle" font-size="7.5" font-weight="800" fill="#fff">W</text>`;
      if (w.name) {
        svg += `<text x="${(x + 9).toFixed(1)}" y="${(y + 3.5).toFixed(1)}" font-size="9.5" font-weight="700" fill="#1e3a8a" stroke="#f3f1ea" stroke-width="2.8" paint-order="stroke">${esc(w.name)}</text>`;
      }
    }
    // Burn unit
    for (const u of units) {
      const d = gjToPath(u.gj, p);
      if (d) svg += `<path d="${d}" fill="#b3261e" fill-opacity="0.88" stroke="#1c1f22" stroke-width="2"/>`;
    }
    svg += `<text x="${(cx + 16).toFixed(1)}" y="${(cy - 14).toFixed(1)}" font-size="13" font-weight="800" fill="#8a1c1c" stroke="#f3f1ea" stroke-width="3.5" paint-order="stroke">${esc(data.plan.name.toUpperCase())}</text>`;
    // DP / ICP
    for (const dp of dps) {
      const pt = gjPoint(dp.gj);
      if (!pt) continue;
      const x = p.x(pt[0]), y = p.y(pt[1]);
      svg += `<rect x="${(x - 5).toFixed(1)}" y="${(y - 5).toFixed(1)}" width="10" height="10" fill="#1c1f22" stroke="#fff" stroke-width="1.2"/>
        <text x="${(x + 8).toFixed(1)}" y="${(y + 4).toFixed(1)}" font-size="11" font-weight="700" fill="#1c1f22" stroke="#f3f1ea" stroke-width="3" paint-order="stroke">${esc(dp.label || "DP / ICP")}</text>`;
    }
    // Schematic Manitoba locator inset (bottom right)
    svg += `<g transform="translate(${W - 155}, ${H - 165})">
      <rect x="0" y="0" width="140" height="150" fill="#ffffff" stroke="#1c1f22" stroke-width="1.2"/>
      <path d="M36 14 L88 14 L112 42 L112 126 L36 126 Z" fill="#e8e4d8" stroke="#5d6670" stroke-width="1.2"/>
      <circle cx="58" cy="108" r="5" fill="#b3261e" stroke="#fff" stroke-width="1"/>
      <text x="72" y="74" text-anchor="middle" font-size="11" font-weight="600" fill="#5d6670">Manitoba</text>
      <text x="70" y="142" text-anchor="middle" font-size="9" fill="#5d6670">Locator (CFB Shilo)</text>
    </g>`;

    const rcPhone = ((e12.phones || []).find((x) => /range/i.test(x.who || "")) || {}).number || "—";
    const rcChan = ((e12.radio || []).find((x) => /range/i.test(x.function || "")) || {}).channel || "—";
    const fdPhone = ((e12.phones || []).find((x) => /fire/i.test(x.who || "")) || {}).number || "—";
    const hosp = e13.hospital ? `${e13.hospital}${e13.hospital_km ? `, ${e13.hospital_km} km` : ""}` : "Brandon Regional Health Centre";

    return `<section class="sheet" data-sheet="vicinity">
      <div class="map-col">
        <div class="map-frame"><svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="xMidYMid meet">${svg}</svg>${draftWatermarkHtml(data)}</div>
        <div class="map-foot">
          <span>${data.plan.demo ? '<span class="note-tag">DEMO</span> — notional geometry. ' : ""}Generated from live rx GIS layers.</span>
          <span>NAD83 / UTM 14N · approx. 1:${p.rf.toLocaleString()} at 11×17 · Sources: Base GIS, range roads</span>
        </div>
      </div>
      <div class="info-col">
        <div class="eyebrow">APPENDIX A · MAPS · VICINITY MAP</div>
        <h1 class="sheet-title">${esc(data.plan.name)} — Vicinity</h1>
        <div class="sheet-sub">${esc(data.plan.admin_unit)} · ${esc(data.plan.planned_window || "Planned window TBD")} · Plan #${data.plan.id}</div>
        <dl class="kv">
          <dt>Unit centroid</dt><dd>${c.lat != null ? `${c.lat}° N, ${Math.abs(c.lon)}° W · ${esc(c.utm)}` : "—"}</dd>
          <dt>Area</dt><dd>${data.plan.area_ha ? `${data.plan.area_ha} ha` : "—"}</dd>
          <dt>Range / area</dt><dd>${esc(e4.range_area || data.plan.unit_name || "CFB Shilo RTA")}</dd>
        </dl>
        <div class="sec-h">Access</div>
        <ol class="steps-ol">
          <li>Enter via main gate or designated RTA range access.</li>
          <li>Follow range roads to the burn unit DP / ICP.</li>
          <li>Check in with Range Control on ${esc(rcChan)} before entering.</li>
        </ol>
        <div class="sec-h">Emergency</div>
        <dl class="kv">
          <dt>Fire hall</dt><dd>Base fire hall · ${esc(fdPhone)}</dd>
          <dt>Hospital</dt><dd>${esc(hosp)}</dd>
          <dt>Range Control</dt><dd>${esc(rcPhone)} · ${esc(rcChan)}</dd>
          <dt>Medevac LZ</dt><dd>${esc(e13.lz || "At DP / ICP")}</dd>
        </dl>
        <div class="sec-h">Legend</div>
        <div class="leg-grid">
          ${legItem("burn_solid", "Burn unit")}
          ${legItem("boundary", "CFB Shilo boundary")}
          ${legItem("cyr", "CYR airspace")}
          ${legItem("impact", "Impact area")}
          ${legItem("highway", "Highway")}
          ${legItem("road", "Range road")}
          ${legItem("ring", "Distance ring (2 / 5 km)")}
          ${legItem("water", "Water well")}
          ${legItem("dp", "Drop point / ICP")}
        </div>
        <div class="scale-row">${northArrowSvg()}${scaleBarHtml(p)}</div>
        ${sigFooterHtml(data)}
      </div>
    </section>`;
  }

  // --- 2. PROJECT / IGNITION PLAN MAP ----------------------------------------------------
  function renderProject(data, variant) {
    const W = 1080, H = 790;
    const p = makeProj(data.plan.bbox_unit, W, H, 0.28);
    const vid = variant ? variant.id : null;
    const e15 = data.elements["15"] || {};
    const e16 = data.elements["16"] || {};
    const wind = parseWindRange(data, variant);
    const windMid = (wind.min + wind.max) / 2;
    const wSpd = rxParam(data, "wind_kmh");

    let svg = hatchDefs("prj");
    // Subtle fuel tint underneath
    for (const f of data.layers.fuels || []) {
      const d = gjToPath(f.gj, p);
      if (d) svg += `<path d="${d}" fill="${fuelColor(f.fuel_class)}" fill-opacity="0.24" stroke="none"/>`;
    }
    // Restricted areas, CYR, and CFB Shilo Boundary
    svg += renderRestrictedSvg(data.layers.restricted, p, "prj", false, false);
    // Critical habitat exclusions
    for (const ch of data.layers.critical_habitat || []) {
      const d = gjToPath(ch.gj, p);
      if (d) svg += `<path d="${d}" fill="url(#prj-ch)" stroke="#7b52ab" stroke-width="1.1" stroke-dasharray="5 3"/>`;
    }
    // Roads & fireguards & electric
    svg += renderRoadsSvg(data.layers.roads, p, 8);
    for (const fg of data.layers.fireguards || []) {
      const d = gjToPath(fg.gj, p);
      if (d) svg += `<path d="${d}" fill="none" stroke="#8b5a2b" stroke-width="4.2" stroke-linecap="round" opacity="0.75"/>`;
    }
    for (const el of data.layers.electric || []) {
      const d = gjToPath(el.gj, p);
      if (d) svg += `<path d="${d}" fill="none" stroke="#333" stroke-width="1.4" stroke-dasharray="${el.placement === "underground" ? "6 4" : ""}"/>`;
    }
    // Water sources
    for (const w of data.layers.water || []) {
      const pt = gjPoint(w.gj);
      if (!pt) continue;
      const x = p.x(pt[0]), y = p.y(pt[1]);
      svg += `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="7" fill="#60a5fa" stroke="#1d4ed8" stroke-width="1.5"/>
        <text x="${(x + 9).toFixed(1)}" y="${(y + 4).toFixed(1)}" font-size="10" font-weight="600" fill="#1e3a8a" stroke="#f3f1ea" stroke-width="2.5" paint-order="stroke">${esc(w.name || "Water")}</text>`;
    }
    // Plan features: contingency area, burn unit, ignition units
    for (const f of featsByKind(data, "contingency_area", vid)) {
      const d = gjToPath(f.gj, p);
      if (d) svg += `<path d="${d}" fill="none" stroke="#e08a00" stroke-width="3" stroke-dasharray="10 5"/>`;
    }
    for (const f of featsByKind(data, "burn_unit")) {
      const d = gjToPath(f.gj, p);
      if (d) svg += `<path d="${d}" fill="none" stroke="#1c1f22" stroke-width="3.2"/>`;
    }
    const ignUnits = featsByKind(data, "ignition_unit", vid);
    ignUnits.forEach((f, idx) => {
      const d = gjToPath(f.gj, p);
      if (d) svg += `<path d="${d}" fill="none" stroke="#c62828" stroke-width="2" stroke-dasharray="7 4"/>`;
      const pt = gjPoint(f.gj);
      if (pt) {
        const x = p.x(pt[0]), y = p.y(pt[1]);
        const badge = (f.label || String.fromCharCode(65 + idx)).slice(0, 3);
        svg += `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="12" fill="#8c1d18" stroke="#fff" stroke-width="1.5"/>
          <text x="${x.toFixed(1)}" y="${(y + 4).toFixed(1)}" text-anchor="middle" font-size="11" font-weight="700" fill="#fff">${esc(badge)}</text>`;
      }
    });
    // Lines: holding (fireguard & wetline), contingency, sequenced firing lines + paired wetlines, escape
    svg += renderHoldingLinesSvg(featsByKind(data, "holding_line", vid), p);
    for (const f of featsByKind(data, "contingency_line", vid)) {
      const d = gjToPath(f.gj, p);
      if (d) svg += `<path d="${d}" fill="none" stroke="#e08a00" stroke-width="3.6" stroke-dasharray="8 5" stroke-linecap="round"/>`;
    }
    svg += renderFiringLinesSvg(featsByKind(data, "firing_line", vid), p, "prj", true);
    for (const f of featsByKind(data, "escape_route", vid)) {
      const d = gjToPath(f.gj, p);
      if (d) svg += `<path d="${d}" fill="none" stroke="#2e7d32" stroke-width="2.6" stroke-dasharray="6 4" marker-end="url(#prj-escarr)"/>`;
    }
    // On-map wind direction overlay badge
    svg += windOverlaySvg(W, wind, wSpd);
    // Point features
    const drawPt = (kind, fn) => {
      for (const f of featsByKind(data, kind, vid)) {
        const pt = gjPoint(f.gj);
        if (pt) svg += fn(p.x(pt[0]), p.y(pt[1]), f.label || "");
      }
    };
    drawPt("safety_zone", (x, y, l) => `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="14" fill="#d8f0da" stroke="#2e7d32" stroke-width="2"/><text x="${x.toFixed(1)}" y="${(y + 3.5).toFixed(1)}" text-anchor="middle" font-size="10" font-weight="700" fill="#1b5e20">${esc(l || "SZ")}</text>`);
    drawPt("anchor_point", (x, y, l) => `<path d="M${(x - 7).toFixed(1)} ${(y + 6).toFixed(1)} L${x.toFixed(1)} ${(y - 7).toFixed(1)} L${(x + 7).toFixed(1)} ${(y + 6).toFixed(1)} Z" fill="#1c1f22" stroke="#fff" stroke-width="1"/><text x="${(x + 9).toFixed(1)}" y="${(y - 4).toFixed(1)}" font-size="10.5" font-weight="700" fill="#1c1f22" stroke="#f3f1ea" stroke-width="2.5" paint-order="stroke">${esc(l || "AP")}</text>`);
    drawPt("test_fire_site", (x, y, l) => `<path d="M${(x - 7).toFixed(1)} ${(y + 6).toFixed(1)} L${x.toFixed(1)} ${(y - 7).toFixed(1)} L${(x + 7).toFixed(1)} ${(y + 6).toFixed(1)} Z" fill="#c62828" stroke="#fff" stroke-width="1"/><text x="${(x - 10).toFixed(1)}" y="${(y - 7).toFixed(1)}" text-anchor="end" font-size="10.5" font-weight="700" fill="#8c1d18" stroke="#f3f1ea" stroke-width="2.5" paint-order="stroke">${esc(l || "TF")}</text>`);
    drawPt("drop_point", (x, y, l) => `<rect x="${(x - 5.5).toFixed(1)}" y="${(y - 5.5).toFixed(1)}" width="11" height="11" fill="#1c1f22" stroke="#fff" stroke-width="1.2"/><text x="${(x + 8).toFixed(1)}" y="${(y + 4).toFixed(1)}" font-size="10.5" font-weight="700" fill="#1c1f22" stroke="#f3f1ea" stroke-width="2.5" paint-order="stroke">${esc(l || "DP / ICP")}</text>`);
    drawPt("lookout", (x, y, l) => `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="8" fill="#1c1f22" stroke="#fff" stroke-width="1.2"/><text x="${x.toFixed(1)}" y="${(y + 3.5).toFixed(1)}" text-anchor="middle" font-size="10" font-weight="700" fill="#fff">L</text>${l ? `<text x="${x.toFixed(1)}" y="${(y + 19).toFixed(1)}" text-anchor="middle" font-size="10" font-weight="600" fill="#1c1f22" stroke="#f3f1ea" stroke-width="2.5" paint-order="stroke">${esc(l)}</text>` : ""}`);
    svg += renderEquipmentPointsSvg(data, p, vid);

    const fuelStr = (data.fuels_summary || []).slice(0, 3).map((f) => fuelLabel(f.fuel_class)).join(", ") || "See Fuels map";
    const holdList = featsByKind(data, "holding_line", vid).map((f) => f.label).filter(Boolean).join(" · ") || e16.procedures || "Disced fireguards & roads";
    const contList = featsByKind(data, "contingency_line", vid).map((f) => f.label).filter(Boolean).join(" · ") || "Outer fireguards & range roads";
    const seqSteps = (variant && Array.isArray(variant.firing_sequence) && variant.firing_sequence.length)
      ? variant.firing_sequence.map((s) => s.step || String(s))
      : [
          "Test fire at TF. Confirm fire behaviour is within prescription before continuing.",
          e15.notes || "Establish blackline from anchor point with backing fire along downwind holding lines.",
          "Complete interior ignition using planned firing pattern while holding lines are staffed.",
        ];

    return `<section class="sheet" data-sheet="project">
      <div class="map-col">
        <div class="map-frame"><svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="xMidYMid meet">${svg}</svg>${draftWatermarkHtml(data)}</div>
        <div class="map-foot">
          <span>${data.plan.demo ? '<span class="note-tag">DEMO</span> — notional geometry. ' : ""}${variant ? `Ignition variant: ${esc(variant.name)}.` : "Project & ignition plan."}</span>
          <span>NAD83 / UTM 14N · approx. 1:${p.rf.toLocaleString()} at 11×17 · Sources: Plan features, fireguard inventory</span>
        </div>
      </div>
      <div class="info-col">
        <div class="eyebrow">APPENDIX A · MAPS · PROJECT MAP</div>
        <h1 class="sheet-title">${esc(data.plan.name)} — Ignition Plan</h1>
        <div class="sheet-sub">${esc(data.plan.admin_unit)} · ${esc(data.plan.planned_window || "Planned window TBD")} · Plan #${data.plan.id}${variant ? ` · ${esc(variant.name)}` : ""}</div>
        <dl class="kv">
          <dt>Area</dt><dd>${data.plan.area_ha ? `${data.plan.area_ha} ha` : "—"}</dd>
          <dt>Fuels</dt><dd>${esc(fuelStr)}</dd>
          <dt>Holding</dt><dd>${esc(holdList.slice(0, 110))}</dd>
          <dt>Contingency</dt><dd>${esc(contList.slice(0, 90))}</dd>
          <dt>Rx wind</dt><dd><b>${degToCompass(windMid)} ${wind.min}–${wind.max}° · ${fmtRange(wSpd, " km/h")}</b> (smoke ${degToCompass(windMid + 180)})</dd>
          <dt>Rx bounds</dt><dd>${esc(rxSummaryLine(data))}</dd>
        </dl>
        <div class="sec-h">Firing sequence</div>
        <ol class="steps-ol">${seqSteps.slice(0, 5).map((s) => `<li>${esc(s)}</li>`).join("")}</ol>
        <div class="sec-h">Legend</div>
        <div class="leg-grid">
          ${legItem("burn_line", "Burn unit boundary")}
          ${legItem("ign_unit", "Ignition unit")}
          ${legItem("blackline", "Blackline / backing")}
          ${legItem("fire_dir", "Strip head / firing")}
          ${legItem("holding_fg", "Holding – fireguard")}
          ${legItem("holding_wet", "Wetline (holding/paired)")}
          ${legItem("hose", "Hose line")}
          ${legItem("sprinkler", "Sprinkler line")}
          ${legItem("pump", "Pump (P)")}
          ${legItem("bladder", "Water bladder (WB)")}
          ${legItem("contingency", "Contingency line")}
          ${legItem("escape", "Escape route")}
          ${legItem("safety", "Safety zone")}
          ${legItem("anchor", "Anchor pt / test fire")}
          ${legItem("water", "Water fill point")}
          ${legItem("dp", "Drop point / ICP")}
          ${legItem("road", "Road")}
          ${legItem("impact", "Impact area – no access")}
        </div>
        <div class="scale-row">${northArrowSvg()}${scaleBarHtml(p)}${windArrowHtml(windMid, "Rx wind")}</div>
        ${sigFooterHtml(data)}
      </div>
    </section>`;
  }

  // --- 2b. PER-IGNITION-UNIT MAP ---------------------------------------------------------
  function renderIgnitionUnit(data, iu, idx, totalUnits, variant) {
    const W = 1080, H = 790;
    const ub = gjBbox(iu.gj) || data.plan.bbox_unit;
    const p = makeProj(ub, W, H, 0.30);
    const vid = variant ? variant.id : null;
    const wind = parseWindRange(data, variant);
    const windMid = (wind.min + wind.max) / 2;
    const wSpd = rxParam(data, "wind_kmh");
    const unitName = iu.label || `Ignition Unit ${String.fromCharCode(65 + idx)}`;
    const sheetKey = `iu-${iu.id}`;
    const prefix = `iu${idx}`;

    const allLines = featsByKind(data, "firing_line", vid);
    const linkedLines = allLines.filter((f) => String((f.props || {}).ignition_unit_id || "") === String(iu.id));
    let usedFallback = false;
    let activeLines = linkedLines;
    if (!activeLines.length && allLines.length) {
      // Fallback: show firing lines whose midpoint falls within this unit's bbox
      const pad = 40;
      const nearby = allLines.filter((f) => {
        const pt = gjPoint(f.gj);
        return pt && pt[0] >= ub[0] - pad && pt[0] <= ub[2] + pad && pt[1] >= ub[1] - pad && pt[1] <= ub[3] + pad;
      });
      if (nearby.length) { activeLines = nearby; usedFallback = true; }
    }

    let svg = hatchDefs(prefix);
    for (const f of data.layers.fuels || []) {
      const d = gjToPath(f.gj, p);
      if (d) svg += `<path d="${d}" fill="${fuelColor(f.fuel_class)}" fill-opacity="0.24" stroke="none"/>`;
    }
    svg += renderRestrictedSvg(data.layers.restricted, p, prefix, false, false);
    for (const ch of data.layers.critical_habitat || []) {
      const d = gjToPath(ch.gj, p);
      if (d) svg += `<path d="${d}" fill="url(#${prefix}-ch)" stroke="#7b52ab" stroke-width="1.1" stroke-dasharray="5 3"/>`;
    }
    svg += renderRoadsSvg(data.layers.roads, p, 8);
    for (const fg of data.layers.fireguards || []) {
      const d = gjToPath(fg.gj, p);
      if (d) svg += `<path d="${d}" fill="none" stroke="#8b5a2b" stroke-width="4.2" stroke-linecap="round" opacity="0.75"/>`;
    }
    for (const el of data.layers.electric || []) {
      const d = gjToPath(el.gj, p);
      if (d) svg += `<path d="${d}" fill="none" stroke="#333" stroke-width="1.4" stroke-dasharray="${el.placement === "underground" ? "6 4" : ""}"/>`;
    }
    for (const w of data.layers.water || []) {
      const pt = gjPoint(w.gj);
      if (!pt) continue;
      const x = p.x(pt[0]), y = p.y(pt[1]);
      svg += `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="7" fill="#60a5fa" stroke="#1d4ed8" stroke-width="1.5"/>`;
    }
    // Burn unit context outline
    for (const f of featsByKind(data, "burn_unit")) {
      const d = gjToPath(f.gj, p);
      if (d) svg += `<path d="${d}" fill="none" stroke="#1c1f22" stroke-width="2.2" opacity="0.55"/>`;
    }
    // Other ignition units (dimmed for context)
    for (const other of featsByKind(data, "ignition_unit", vid)) {
      if (String(other.id) === String(iu.id)) continue;
      const d = gjToPath(other.gj, p);
      if (d) svg += `<path d="${d}" fill="none" stroke="#c62828" stroke-width="1.4" stroke-dasharray="5 5" opacity="0.35"/>`;
    }
    // Active ignition unit (highlighted)
    const iud = gjToPath(iu.gj, p);
    if (iud) svg += `<path d="${iud}" fill="#c62828" fill-opacity="0.08" stroke="#c62828" stroke-width="3.2" stroke-dasharray="9 5"/>`;
    const iupt = gjPoint(iu.gj);
    if (iupt) {
      const x = p.x(iupt[0]), y = p.y(iupt[1]);
      svg += `<text x="${x.toFixed(1)}" y="${y.toFixed(1)}" text-anchor="middle" font-size="14" font-weight="800" fill="#8c1d18" stroke="#f3f1ea" stroke-width="4" paint-order="stroke">${esc(unitName)}</text>`;
    }
    // Holding (fireguard & wetline), contingency, escape lines
    svg += renderHoldingLinesSvg(featsByKind(data, "holding_line", vid), p);
    for (const f of featsByKind(data, "contingency_line", vid)) {
      const d = gjToPath(f.gj, p);
      if (d) svg += `<path d="${d}" fill="none" stroke="#e08a00" stroke-width="3.5" stroke-dasharray="8 5" stroke-linecap="round"/>`;
    }
    for (const f of featsByKind(data, "escape_route", vid)) {
      const d = gjToPath(f.gj, p);
      if (d) svg += `<path d="${d}" fill="none" stroke="#2e7d32" stroke-width="2.6" stroke-dasharray="6 4" marker-end="url(#${prefix}-escarr)"/>`;
    }
    // Sequenced firing lines + paired wetlines for this ignition unit
    const sortedActive = sortFiringLines(activeLines);
    svg += renderFiringLinesSvg(sortedActive, p, prefix, true);
    // On-map wind direction overlay badge
    svg += windOverlaySvg(W, wind, wSpd);
    // Point features
    const drawPt = (kind, fn) => {
      for (const f of featsByKind(data, kind, vid)) {
        const pt = gjPoint(f.gj);
        if (pt) svg += fn(p.x(pt[0]), p.y(pt[1]), f.label || "");
      }
    };
    drawPt("safety_zone", (x, y, l) => `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="13" fill="#d8f0da" stroke="#2e7d32" stroke-width="2"/><text x="${x.toFixed(1)}" y="${(y + 3.5).toFixed(1)}" text-anchor="middle" font-size="10" font-weight="700" fill="#1b5e20">${esc(l || "SZ")}</text>`);
    drawPt("anchor_point", (x, y, l) => `<path d="M${(x - 7).toFixed(1)} ${(y + 6).toFixed(1)} L${x.toFixed(1)} ${(y - 7).toFixed(1)} L${(x + 7).toFixed(1)} ${(y + 6).toFixed(1)} Z" fill="#1c1f22" stroke="#fff" stroke-width="1"/><text x="${(x + 9).toFixed(1)}" y="${(y - 4).toFixed(1)}" font-size="10.5" font-weight="700" fill="#1c1f22" stroke="#f3f1ea" stroke-width="2.5" paint-order="stroke">${esc(l || "AP")}</text>`);
    drawPt("test_fire_site", (x, y, l) => `<path d="M${(x - 7).toFixed(1)} ${(y + 6).toFixed(1)} L${x.toFixed(1)} ${(y - 7).toFixed(1)} L${(x + 7).toFixed(1)} ${(y + 6).toFixed(1)} Z" fill="#c62828" stroke="#fff" stroke-width="1"/><text x="${(x - 10).toFixed(1)}" y="${(y - 7).toFixed(1)}" text-anchor="end" font-size="10.5" font-weight="700" fill="#8c1d18" stroke="#f3f1ea" stroke-width="2.5" paint-order="stroke">${esc(l || "TF")}</text>`);
    drawPt("drop_point", (x, y, l) => `<rect x="${(x - 5.5).toFixed(1)}" y="${(y - 5.5).toFixed(1)}" width="11" height="11" fill="#1c1f22" stroke="#fff" stroke-width="1.2"/><text x="${(x + 8).toFixed(1)}" y="${(y + 4).toFixed(1)}" font-size="10.5" font-weight="700" fill="#1c1f22" stroke="#f3f1ea" stroke-width="2.5" paint-order="stroke">${esc(l || "DP / ICP")}</text>`);
    drawPt("lookout", (x, y, l) => `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="8" fill="#1c1f22" stroke="#fff" stroke-width="1.2"/><text x="${x.toFixed(1)}" y="${(y + 3.5).toFixed(1)}" text-anchor="middle" font-size="10" font-weight="700" fill="#fff">L</text>`);
    svg += renderEquipmentPointsSvg(data, p, vid);

    const lineRows = sortedActive.map((f, li) => {
      const pr = f.props || {};
      const seq = pr.seq || (li + 1);
      const ft = FIRE_TYPE_LABELS[pr.fire_type] || "Strip head";
      const wet = pr.paired_wetline ? '<b style="color:#1d4ed8">Yes</b>' : "—";
      return `<tr><td><b>${seq}</b></td><td>${esc(f.label || `Line ${seq}`)}</td><td>${esc(ft)}</td><td>${wet}</td><td class="num">${f.length_m ? Math.round(f.length_m) + " m" : "—"}</td></tr>`;
    }).join("") || `<tr><td colspan="5" style="color:#5d6670">No firing lines linked yet. Link lines in Map features.</td></tr>`;

    return `<section class="sheet" data-sheet="${esc(sheetKey)}">
      <div class="map-col">
        <div class="map-frame"><svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="xMidYMid meet">${svg}</svg>${draftWatermarkHtml(data)}</div>
        <div class="map-foot">
          <span>Ignition unit ${idx + 1} of ${totalUnits}: <b>${esc(unitName)}</b>${usedFallback ? " (showing nearby unlinked firing lines)" : ""}.</span>
          <span>NAD83 / UTM 14N · approx. 1:${p.rf.toLocaleString()} at 11×17 · Sources: Plan features, Element 7 Prescription</span>
        </div>
      </div>
      <div class="info-col">
        <div class="eyebrow">APPENDIX A · MAPS · IGNITION UNIT ${idx + 1} OF ${totalUnits}</div>
        <h1 class="sheet-title">${esc(data.plan.name)} — ${esc(unitName)}</h1>
        <div class="sheet-sub">${esc(data.plan.admin_unit)} · ${esc(data.plan.planned_window || "Planned window TBD")} · Plan #${data.plan.id}${variant ? ` · ${esc(variant.name)}` : ""}</div>
        <dl class="kv">
          <dt>Ignition unit</dt><dd><b>${esc(unitName)}</b> (${idx + 1} of ${totalUnits}) · ${iu.area_ha ? `${iu.area_ha} ha` : "—"}</dd>
          <dt>Rx wind</dt><dd><b>${degToCompass(windMid)} ${wind.min}–${wind.max}° · ${fmtRange(wSpd, " km/h")}</b> (smoke ${degToCompass(windMid + 180)})</dd>
          <dt>Rx bounds</dt><dd>${esc(rxSummaryLine(data))}</dd>
        </dl>
        <div class="sec-h">Sequenced firing lines (${sortedActive.length})</div>
        <table class="mtable">
          <thead><tr><th>#</th><th>Line</th><th>Pattern</th><th>Wetline</th><th class="num">Len</th></tr></thead>
          <tbody>${lineRows}</tbody>
        </table>
        <div class="sec-h">Legend</div>
        <div class="leg-grid">
          ${legItem("ign_unit", "Active ignition unit")}
          ${legItem("blackline", "Blackline / backing")}
          ${legItem("fire_dir", "Strip head / firing")}
          ${legItem("holding_wet", "Wetline (holding/paired)")}
          ${legItem("burn_line", "Burn unit boundary")}
          ${legItem("holding_fg", "Holding – fireguard")}
          ${legItem("contingency", "Contingency line")}
          ${legItem("escape", "Escape route")}
          ${legItem("safety", "Safety zone")}
          ${legItem("anchor", "Anchor pt / test fire")}
          ${legItem("water", "Water fill point")}
          ${legItem("dp", "Drop point / ICP")}
        </div>
        <div class="scale-row">${northArrowSvg()}${scaleBarHtml(p)}${windArrowHtml(windMid, "Rx wind")}</div>
        ${sigFooterHtml(data)}
      </div>
    </section>`;
  }

  // --- 2c. CONTINGENCY & WATER SUPPLY MAP ------------------------------------------------
  function renderContingency(data) {
    const W = 1080, H = 790;
    const baseBbox = data.plan.bbox_contingency || data.plan.bbox_unit;
    // Ensure a generous contingency extent (at least ~3.5 km wide) so water sources & fallback lines show
    const [bx0, by0, bx1, by1] = baseBbox;
    const bSpan = Math.max(bx1 - bx0, by1 - by0);
    const padFrac = bSpan < 2600 ? 0.55 : 0.25;
    const p = makeProj(baseBbox, W, H, padFrac);
    const e17 = data.elements["17"] || {};
    const e16 = data.elements["16"] || {};
    const waterList = data.layers.water || [];

    let svg = hatchDefs("cnt");
    // Fuel classes underneath
    for (const f of data.layers.fuels || []) {
      const d = gjToPath(f.gj, p);
      if (d) svg += `<path d="${d}" fill="${fuelColor(f.fuel_class)}" fill-opacity="0.28" stroke="none"/>`;
    }
    // Restricted areas, CYR (blue dashed), CFB Shilo Boundary (black dash-dot)
    svg += renderRestrictedSvg(data.layers.vicinity_restricted || data.layers.restricted, p, "cnt", true, false);
    // Roads & Fireguards (critical for contingency access & fallback lines)
    svg += renderRoadsSvg(data.layers.roads, p, 12);
    for (const fg of data.layers.fireguards || []) {
      const d = gjToPath(fg.gj, p);
      if (d) svg += `<path d="${d}" fill="none" stroke="#8b5a2b" stroke-width="3.6" stroke-dasharray="2 5" stroke-linecap="round" opacity="0.9"/>`;
    }
    // Electric utilities
    for (const el of data.layers.electric || []) {
      const d = gjToPath(el.gj, p);
      if (d) svg += `<path d="${d}" fill="none" stroke="#333" stroke-width="1.3" stroke-dasharray="${el.placement === "underground" ? "6 4" : ""}"/>`;
    }
    // Contingency area(s)
    for (const f of featsByKind(data, "contingency_area")) {
      const d = gjToPath(f.gj, p);
      if (d) svg += `<path d="${d}" fill="#e08a00" fill-opacity="0.08" stroke="#e08a00" stroke-width="3.2" stroke-dasharray="10 5"/>`;
    }
    // Burn unit
    for (const f of featsByKind(data, "burn_unit")) {
      const d = gjToPath(f.gj, p);
      if (d) svg += `<path d="${d}" fill="#b3261e" fill-opacity="0.10" stroke="#1c1f22" stroke-width="2.8"/>`;
    }
    // Holding & contingency lines & escape routes
    svg += renderHoldingLinesSvg(featsByKind(data, "holding_line"), p);
    for (const f of featsByKind(data, "contingency_line")) {
      const d = gjToPath(f.gj, p);
      if (d) svg += `<path d="${d}" fill="none" stroke="#e08a00" stroke-width="4" stroke-dasharray="9 5" stroke-linecap="round"/>`;
    }
    for (const f of featsByKind(data, "escape_route")) {
      const d = gjToPath(f.gj, p);
      if (d) svg += `<path d="${d}" fill="none" stroke="#2e7d32" stroke-width="2.6" stroke-dasharray="6 4" marker-end="url(#cnt-escarr)"/>`;
    }
    // Bivouacs / staging
    for (const b of data.layers.vicinity_bivouac || data.layers.bivouac || []) {
      const pt = gjPoint(b.gj);
      if (!pt) continue;
      const x = p.x(pt[0]), y = p.y(pt[1]);
      if (x < 0 || x > W || y < 0 || y > H) continue;
      svg += `<rect x="${(x - 4.5).toFixed(1)}" y="${(y - 4.5).toFixed(1)}" width="9" height="9" fill="#5d6670" stroke="#fff" stroke-width="1"/>`;
      if (b.name) svg += `<text x="${(x + 7).toFixed(1)}" y="${(y + 3.5).toFixed(1)}" font-size="9.5" font-weight="600" fill="#333" stroke="#f3f1ea" stroke-width="2.5" paint-order="stroke">${esc(b.name)}</text>`;
    }
    // Water sources (numbered W1, W2... sorted by distance)
    waterList.forEach((w, idx) => {
      const pt = gjPoint(w.gj);
      if (!pt) return;
      const x = p.x(pt[0]), y = p.y(pt[1]);
      if (x < -10 || x > W + 10 || y < -10 || y > H + 10) return;
      const tag = `W${idx + 1}`;
      svg += `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="9" fill="#2563eb" stroke="#fff" stroke-width="1.6"/>
        <text x="${x.toFixed(1)}" y="${(y + 3.3).toFixed(1)}" text-anchor="middle" font-size="8.8" font-weight="700" fill="#fff">${tag}</text>`;
      if (w.name && idx < 12) {
        svg += `<text x="${(x + 11).toFixed(1)}" y="${(y + 3.5).toFixed(1)}" font-size="10" font-weight="700" fill="#1e3a8a" stroke="#f3f1ea" stroke-width="3" paint-order="stroke">${esc(w.name)}${w.km != null ? ` (${w.km} km)` : ""}</text>`;
      }
    });
    // Trigger points, safety zones, DP/ICP, lookouts
    const drawPt = (kind, fn) => {
      for (const f of featsByKind(data, kind)) {
        const pt = gjPoint(f.gj);
        if (pt) svg += fn(p.x(pt[0]), p.y(pt[1]), f.label || "");
      }
    };
    drawPt("trigger_point", (x, y, l) => `<path d="M${x.toFixed(1)} ${(y - 9).toFixed(1)} L${(x + 9).toFixed(1)} ${y.toFixed(1)} L${x.toFixed(1)} ${(y + 9).toFixed(1)} L${(x - 9).toFixed(1)} ${y.toFixed(1)} Z" fill="#e08a00" stroke="#1c1f22" stroke-width="1.4"/><text x="${(x + 11).toFixed(1)}" y="${(y + 3.5).toFixed(1)}" font-size="10.5" font-weight="700" fill="#92400e" stroke="#f3f1ea" stroke-width="3" paint-order="stroke">${esc(l || "MAP")}</text>`);
    drawPt("safety_zone", (x, y, l) => `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="12" fill="#d8f0da" stroke="#2e7d32" stroke-width="2"/><text x="${x.toFixed(1)}" y="${(y + 3.5).toFixed(1)}" text-anchor="middle" font-size="9.5" font-weight="700" fill="#1b5e20">${esc(l || "SZ")}</text>`);
    drawPt("drop_point", (x, y, l) => `<rect x="${(x - 5.5).toFixed(1)}" y="${(y - 5.5).toFixed(1)}" width="11" height="11" fill="#1c1f22" stroke="#fff" stroke-width="1.2"/><text x="${(x + 8).toFixed(1)}" y="${(y + 4).toFixed(1)}" font-size="10.5" font-weight="700" fill="#1c1f22" stroke="#f3f1ea" stroke-width="2.5" paint-order="stroke">${esc(l || "DP / ICP")}</text>`);
    drawPt("lookout", (x, y, l) => `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="8" fill="#1c1f22" stroke="#fff" stroke-width="1.2"/><text x="${x.toFixed(1)}" y="${(y + 3.5).toFixed(1)}" text-anchor="middle" font-size="9.5" font-weight="700" fill="#fff">L</text>`);
    svg += renderEquipmentPointsSvg(data, p);

    const waterRows = waterList.slice(0, 7).map((w, i) =>
      `<tr><td><b>W${i + 1}</b></td><td>${esc(w.name || "Water source")}</td><td>${esc((w.kind || "").replace(/_/g, " ") || "—")}</td><td class="num">${w.km != null ? w.km + " km" : "—"}</td></tr>`
    ).join("") || `<tr><td colspan="4" style="color:#5d6670">No water sources within 5 km in database.</td></tr>`;

    const mapsTable = e17.maps_table || [];
    const tpts = featsByKind(data, "trigger_point");
    const mapRows = mapsTable.length
      ? mapsTable.slice(0, 4).map((m) => `<tr><td>${esc(m.map || "—")}</td><td>${esc((m.condition || "").slice(0, 42))}</td><td>${esc((m.actions || "").slice(0, 42))}</td></tr>`).join("")
      : (tpts.length
        ? tpts.slice(0, 4).map((t, i) => `<tr><td>${esc(t.label || `TP-${i + 1}`)}</td><td>Trigger reached</td><td>Execute contingency</td></tr>`).join("")
        : `<tr><td colspan="3" style="color:#5d6670">Add trigger points / MAPs in Element 17.</td></tr>`);

    const minRes = (e17.resources || []).map((r) => `${r.resource}${r.response_min ? ` (${r.response_min} min)` : ""}`).filter(Boolean).join(" · ");
    const cfRows = (data.contingency_fuels && data.contingency_fuels.length)
      ? data.contingency_fuels
      : (data.fuels_summary || []).map((r) => ({ fuel_class: r.fuel_class, ha: r.unit_ha }));
    const cfTotal = cfRows.reduce((a, r) => a + (+r.ha || 0), 0);
    const cfLegend = cfRows.filter((r) => (+r.ha || 0) > 0).slice(0, 8).map((r) => {
      const pct = cfTotal ? Math.round(((+r.ha || 0) / cfTotal) * 100) : 0;
      return `<div class="leg-item"><span class="sw-cell" style="background:${fuelColor(r.fuel_class)}"></span><span>${esc(fuelLabel(r.fuel_class))} · <b>${pct}%</b></span></div>`;
    }).join("");

    return `<section class="sheet" data-sheet="contingency">
      <div class="map-col">
        <div class="map-frame"><svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="xMidYMid meet">${svg}</svg>${draftWatermarkHtml(data)}</div>
        <div class="map-foot">
          <span>Contingency zone, fallback lines, trigger points &amp; water fill sites within 5 km.</span>
          <span>NAD83 / UTM 14N · approx. 1:${p.rf.toLocaleString()} at 11×17 · Sources: Plan features, ops.water_source, ops.fireguard</span>
        </div>
      </div>
      <div class="info-col">
        <div class="eyebrow">APPENDIX A · MAPS · CONTINGENCY &amp; WATER</div>
        <h1 class="sheet-title">${esc(data.plan.name)} — Contingency</h1>
        <div class="sheet-sub">${esc(data.plan.admin_unit)} · ${esc(data.plan.planned_window || "Planned window TBD")} · Plan #${data.plan.id}</div>
        <dl class="kv">
          <dt>Burn / Cont.</dt><dd>${data.plan.area_ha || "—"} ha unit${data.plan.contingency_ha ? ` · ${data.plan.contingency_ha} ha contingency` : ""}</dd>
          <dt>Trigger pts</dt><dd>${tpts.length} on map · ${mapsTable.length} MAPs in El. 17</dd>
          <dt>Water sites</dt><dd>${waterList.length} within 5 km</dd>
        </dl>
        <div class="sec-h">Water sources &amp; fill points</div>
        <table class="mtable">
          <thead><tr><th>ID</th><th>Source</th><th>Type</th><th class="num">Dist</th></tr></thead>
          <tbody>${waterRows}</tbody>
        </table>
        <div class="sec-h">Management action points (El. 17)</div>
        <table class="mtable">
          <thead><tr><th>MAP</th><th>Trigger / condition</th><th>Action</th></tr></thead>
          <tbody>${mapRows}</tbody>
        </table>
        ${minRes ? `<div class="note-box"><b>Contingency resources:</b> ${esc(minRes.slice(0, 180))}</div>` : (e16.procedures ? `<div class="note-box"><b>Holding:</b> ${esc(e16.procedures.slice(0, 160))}</div>` : "")}
        <div class="sec-h">Legend</div>
        <div class="leg-grid">
          ${legItem("cont_area", "Contingency area")}
          ${legItem("contingency", "Contingency line")}
          ${legItem("trigger", "Trigger point (MAP)")}
          ${legItem("holding_fg", "Holding / fireguard")}
          ${legItem("water", "Water source (W#)")}
          ${legItem("hose", "Hose / sprinkler line")}
          ${legItem("pump", "Pump (P)")}
          ${legItem("bladder", "Water bladder (WB)")}
          ${legItem("escape", "Escape route")}
          ${legItem("safety", "Safety zone")}
          ${legItem("dp", "Drop point / ICP")}
          ${legItem("road", "Road / access")}
          ${legItem("cyr", "CYR airspace")}
        </div>
        ${cfLegend ? `<div class="sec-h">Fuel types (contingency area)</div><div class="leg-grid">${cfLegend}</div>` : ""}
        <div class="scale-row">${northArrowSvg()}${scaleBarHtml(p)}</div>
        ${sigFooterHtml(data)}
      </div>
    </section>`;
  }

  // --- 3. FUELS MAP ----------------------------------------------------------------------
  function renderFuels(data) {
    const W = 1080, H = 790;
    const p = makeProj(data.plan.bbox_unit, W, H, 0.24);
    const e4 = data.elements["4"] || {};
    const units = featsByKind(data, "burn_unit");

    let svg = hatchDefs("ful");
    // Fuel polygons
    for (const f of data.layers.fuels || []) {
      const d = gjToPath(f.gj, p);
      if (d) svg += `<path d="${d}" fill="${fuelColor(f.fuel_class)}" fill-opacity="0.78" stroke="rgba(0,0,0,0.18)" stroke-width="0.7"/>`;
    }
    // Previous burn treatments
    for (const t of data.layers.treatments || []) {
      const d = gjToPath(t.gj, p);
      if (d) svg += `<path d="${d}" fill="none" stroke="#1c1f22" stroke-width="1.8" stroke-dasharray="3 4"/>`;
    }
    svg += renderRoadsSvg(data.layers.roads, p, 6);
    // Burn unit outline
    for (const u of units) {
      const d = gjToPath(u.gj, p);
      if (d) svg += `<path d="${d}" fill="none" stroke="#1c1f22" stroke-width="3"/>`;
    }
    // Fuel plots
    (data.layers.plots || []).forEach((pl, idx) => {
      const pt = gjPoint(pl.gj);
      if (!pt) return;
      const x = p.x(pt[0]), y = p.y(pt[1]);
      svg += `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="9" fill="#fff" stroke="#1c1f22" stroke-width="1.6"/>
        <text x="${x.toFixed(1)}" y="${(y + 3.5).toFixed(1)}" text-anchor="middle" font-size="10" font-weight="700" fill="#1c1f22">${esc(pl.plot_code || String(idx + 1))}</text>`;
    });
    // Test fire sites
    const tfs = [...featsByKind(data, "test_fire_site"), ...(data.layers.test_fires || [])];
    tfs.forEach((tf, idx) => {
      const pt = gjPoint(tf.gj);
      if (!pt) return;
      const x = p.x(pt[0]), y = p.y(pt[1]);
      const lbl = tf.label || `TF-${idx + 1}`;
      svg += `<path d="M${(x - 7).toFixed(1)} ${(y + 6).toFixed(1)} L${x.toFixed(1)} ${(y - 7).toFixed(1)} L${(x + 7).toFixed(1)} ${(y + 6).toFixed(1)} Z" fill="#c62828" stroke="#1c1f22" stroke-width="1"/>
        <text x="${x.toFixed(1)}" y="${(y + 18).toFixed(1)}" text-anchor="middle" font-size="10" font-weight="700" fill="#8c1d18" stroke="#f3f1ea" stroke-width="2.5" paint-order="stroke">${esc(lbl)}</text>`;
    });

    const frows = data.fuels_summary || [];
    const totalHa = frows.reduce((a, r) => a + (+r.unit_ha || 0), 0) || data.plan.area_ha || 0;
    const fuelTableRows = frows.slice(0, 7).map((r) => {
      const ha = +r.unit_ha || 0;
      const pct = totalHa ? Math.round((ha / totalHa) * 100) : 0;
      return `<tr><td><span class="sw-cell" style="background:${fuelColor(r.fuel_class)}"></span>${esc(fuelLabel(r.fuel_class))}</td><td class="num">${ha.toFixed(1)}</td><td class="num">${pct}</td><td class="num">${FUEL_LOADS[r.fuel_class] || "—"}</td></tr>`;
    }).join("") || `<tr><td colspan="4" class="hint">No fuel layer polygons intersecting burn unit.</td></tr>`;

    const plots = (data.layers.plots || []).slice(0, 4);
    const plotRows = plots.map((pl, i) =>
      `<tr><td>${esc(pl.plot_code || `P-${i + 1}`)}</td><td>${esc(fuelLabel(pl.fuel_class))}</td><td class="num">${pl.curing_pct != null ? pl.curing_pct + "%" : "—"}</td><td class="num">${pl.load_kg_m2 != null ? pl.load_kg_m2 : "—"}</td></tr>`
    ).join("") || `<tr><td colspan="4" style="color:#5d6670">No field fuel plots recorded in unit yet.</td></tr>`;

    return `<section class="sheet" data-sheet="fuels">
      <div class="map-col">
        <div class="map-frame"><svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="xMidYMid meet">${svg}</svg>${draftWatermarkHtml(data)}</div>
        <div class="map-foot">
          <span>${data.plan.demo ? '<span class="note-tag">DEMO</span> — notional fuels. ' : ""}Fuel classes from versioned fuels layer.</span>
          <span>NAD83 / UTM 14N · approx. 1:${p.rf.toLocaleString()} at 11×17 · Sources: fuels.fuel_class, fuels.plot</span>
        </div>
      </div>
      <div class="info-col">
        <div class="eyebrow">APPENDIX A · MAPS · FUELS MAP</div>
        <h1 class="sheet-title">${esc(data.plan.name)} — Fuels</h1>
        <div class="sheet-sub">${esc(data.plan.admin_unit)} · ${esc(data.plan.planned_window || "Planned window TBD")} · Plan #${data.plan.id}</div>
        <div class="sec-h">Fuel classes</div>
        <table class="mtable">
          <thead><tr><th>Class</th><th class="num">ha</th><th class="num">%</th><th class="num">Load kg/m²</th></tr></thead>
          <tbody>${fuelTableRows}
            <tr class="tot"><td>Total</td><td class="num">${totalHa.toFixed(1)}</td><td class="num">100</td><td class="num"></td></tr>
          </tbody>
        </table>
        <div class="sec-h">Plots and test fires</div>
        <table class="mtable">
          <thead><tr><th>ID</th><th>Class</th><th class="num">Curing</th><th class="num">Load</th></tr></thead>
          <tbody>${plotRows}</tbody>
        </table>
        <div class="note-box">
          <b>Fuel models:</b> ${esc((e4.fuel_models || []).join(", ") || "Local classification / FBP")}<br>
          ${e4.fuels_notes ? `<b>Notes:</b> ${esc(e4.fuels_notes.slice(0, 180))}` : "<b>Juniper:</b> acts as a conditional fuelbreak; carries fire only under dry / low-RH thresholds."}
        </div>
        <div class="leg-grid">
          ${legItem("plot", "Fuel plot")}
          ${legItem("tf", "Test fire site")}
          ${legItem("prevburn", "Previous burn")}
          ${legItem("burn_line", "Burn unit")}
        </div>
        <div class="scale-row">${northArrowSvg()}${scaleBarHtml(p)}</div>
        ${sigFooterHtml(data)}
      </div>
    </section>`;
  }

  // --- 4. SENSITIVE FEATURES / VALUES AT RISK MAP ----------------------------------------
  function imageryLayerSvg(p, opacity = 0.88) {
    const spanE = p.W * p.mpp;
    const xmin = (p.cx - spanE / 2).toFixed(1);
    const xmax = (p.cx + spanE / 2).toFixed(1);
    const ymin = (p.cy - (p.H / 2) * p.mpp).toFixed(1);
    const ymax = (p.cy + (p.H / 2) * p.mpp).toFixed(1);
    // Keep ground resolution >= 0.90 m/px so Esri serves recent z=17 tiles (never old z=18)
    const reqW = Math.min(p.W, Math.max(256, Math.floor(spanE / 0.90)));
    const reqH = Math.max(180, Math.round(reqW * (p.H / p.W)));
    const url = `https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/export?bbox=${xmin},${ymin},${xmax},${ymax}&bboxSR=32614&imageSR=32614&size=${reqW},${reqH}&format=jpg&f=image`;
    return `<image href="${esc(url)}" x="0" y="0" width="${p.W}" height="${p.H}" preserveAspectRatio="none" opacity="${opacity}"/>`;
  }

  function renderValues(data) {
    const W = 1080, H = 790;
    const p = makeProj(data.plan.bbox_unit, W, H, 0.24);
    const e4 = data.elements["4"] || {};

    let svg = hatchDefs("val");
    // Esri World Imagery basemap projected directly to NAD83 / UTM 14N
    svg += imageryLayerSvg(p, 0.90);
    // Critical habitat
    for (const ch of data.layers.critical_habitat || []) {
      const d = gjToPath(ch.gj, p);
      if (d) svg += `<path d="${d}" fill="url(#val-ch)" stroke="#b388eb" stroke-width="1.8"/>`;
    }
    // Restricted / impact areas, CYR, and CFB Shilo Boundary
    svg += renderRestrictedSvg(data.layers.restricted, p, "val", false, false);
    // Roads & power lines
    svg += renderRoadsSvg(data.layers.roads, p, 5);
    for (const el of data.layers.electric || []) {
      const d = gjToPath(el.gj, p);
      if (d) svg += `<path d="${d}" fill="none" stroke="#fff" stroke-width="3.2" opacity="0.75"/><path d="${d}" fill="none" stroke="#e53935" stroke-width="1.6"/>`;
    }
    // Burn unit (white halo + bold dark outline so it reads clearly on imagery)
    for (const u of featsByKind(data, "burn_unit")) {
      const d = gjToPath(u.gj, p);
      if (d) svg += `<path d="${d}" fill="none" stroke="#ffffff" stroke-width="5.2" opacity="0.85"/><path d="${d}" fill="none" stroke="#1c1f22" stroke-width="3"/>`;
    }
    // Generalized sensitive features (cultural / rare plants)
    for (const s of data.layers.sensitive || []) {
      const d = gjToPath(s.gj, p);
      if (d) svg += `<path d="${d}" fill="rgba(139,90,43,0.08)" stroke="#8b5a2b" stroke-width="1.6" stroke-dasharray="5 4"/>`;
      const pt = gjPoint(s.gj);
      if (pt) {
        svg += `<circle cx="${p.x(pt[0]).toFixed(1)}" cy="${p.y(pt[1]).toFixed(1)}" r="3.5" fill="#8b5a2b"/>`;
      }
    }
    // Observations / nest surveys
    for (const o of data.layers.observations || []) {
      const pt = gjPoint(o.gj);
      if (!pt) continue;
      svg += `<circle cx="${p.x(pt[0]).toFixed(1)}" cy="${p.y(pt[1]).toFixed(1)}" r="4.5" fill="#6b46c1" stroke="#fff" stroke-width="1"/>`;
    }
    // Monitoring plots
    for (const pl of data.layers.plots || []) {
      const pt = gjPoint(pl.gj);
      if (!pt) continue;
      const x = p.x(pt[0]), y = p.y(pt[1]);
      svg += `<rect x="${(x - 4.5).toFixed(1)}" y="${(y - 4.5).toFixed(1)}" width="9" height="9" fill="#fff" stroke="#1c1f22" stroke-width="1.4"/>`;
    }
    // Infrastructure assets colored by vulnerability
    const vulCol = { high: "#d84315", moderate: "#f2a900", low: "#b8bcc2" };
    (data.layers.infra || []).forEach((inf, idx) => {
      const pt = gjPoint(inf.gj);
      if (!pt) return;
      const x = p.x(pt[0]), y = p.y(pt[1]);
      const col = vulCol[inf.vulnerability] || "#b8bcc2";
      svg += `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="6" fill="${col}" stroke="#1c1f22" stroke-width="1.2"/>`;
      if (inf.name && idx < 12) {
        svg += `<text x="${(x + 8).toFixed(1)}" y="${(y + 3.5).toFixed(1)}" font-size="10" font-weight="600" fill="#1c1f22" stroke="#f3f1ea" stroke-width="2.5" paint-order="stroke">${esc(inf.name)}</text>`;
      }
    });

    // Dynamic values summary table
    const chSpecies = [...new Set((data.layers.critical_habitat || []).map((x) => x.species).filter(Boolean))];
    const hiInfra = (data.layers.infra || []).filter((x) => x.vulnerability === "high").length;
    const modInfra = (data.layers.infra || []).filter((x) => x.vulnerability === "moderate").length;
    const valRows = [
      chSpecies.length ? `<tr><td>Critical habitat (${esc(chSpecies.slice(0, 2).join(", "))})</td><td>Check season</td><td>MBCA / habitat window</td></tr>` : "",
      (data.layers.sensitive || []).length ? `<tr><td>Sensitive / cultural (${data.layers.sensitive.length})</td><td>Generalized</td><td>No line building in buffer</td></tr>` : "",
      (data.layers.observations || []).length ? `<tr><td>Wildlife / nests (${data.layers.observations.length})</td><td>Active nests</td><td>Pre-burn nest sweep</td></tr>` : "",
      (data.layers.plots || []).length ? `<tr><td>Monitoring plots (${data.layers.plots.length})</td><td>Plot markers</td><td>Protect stakes, photo points</td></tr>` : "",
      hiInfra ? `<tr><td>High-vuln. infrastructure (${hiInfra})</td><td>High</td><td>Mow / gravel ring, pre-wet</td></tr>` : "",
      (data.layers.electric || []).length || modInfra ? `<tr><td>Power lines / mod. assets</td><td>Moderate</td><td>Notify utility, avoid heavy smoke</td></tr>` : "",
    ].filter(Boolean).join("") || `<tr><td colspan="3" style="color:#5d6670">No sensitive layers intersecting local extent.</td></tr>`;

    return `<section class="sheet" data-sheet="values">
      <div class="map-col">
        <div class="map-frame"><svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="xMidYMid meet">${svg}</svg>${draftWatermarkHtml(data)}</div>
        <div class="map-foot">
          <span><span class="note-tag">HANDLING</span> — Sensitive species &amp; cultural locations generalized for print.</span>
          <span>NAD83 / UTM 14N · approx. 1:${p.rf.toLocaleString()} at 11×17 · Sources: Esri World Imagery, ECCC critical habitat, asset register</span>
        </div>
      </div>
      <div class="info-col">
        <div class="eyebrow">APPENDIX A · MAPS · SENSITIVE FEATURES</div>
        <h1 class="sheet-title">${esc(data.plan.name)} — Values at Risk</h1>
        <div class="sheet-sub">${esc(data.plan.admin_unit)} · ${esc(data.plan.planned_window || "Planned window TBD")} · Plan #${data.plan.id}</div>
        <div class="sec-h">Values and protection measures</div>
        <table class="mtable">
          <thead><tr><th>Value</th><th>Risk / effect</th><th>Measure</th></tr></thead>
          <tbody>${valRows}</tbody>
        </table>
        ${e4.values_notes ? `<div class="note-box"><b>Notes:</b> ${esc(e4.values_notes.slice(0, 180))}</div>` : ""}
        <div class="sec-h">Legend</div>
        <div class="leg-grid">
          ${legItem("ch", "Critical habitat")}
          ${legItem("nest", "Wildlife / nest obs.")}
          ${legItem("cultural", "Sensitive (generalized)")}
          ${legItem("monplot", "Monitoring plot")}
          ${legItem("impact", "Impact area")}
          ${legItem("power", "Power line")}
        </div>
        <div class="sec-h">Infrastructure vulnerability</div>
        <div style="display:flex;gap:12px;margin-bottom:7px;font-size:9.8px">
          ${legItem("vul_hi", "High")}
          ${legItem("vul_mod", "Moderate")}
          ${legItem("vul_lo", "Low")}
        </div>
        <div class="note-box"><b>Handling:</b> Exact species and cultural locations stay in the restricted GIS layer. Print copies show generalized locations only.</div>
        <div class="scale-row">${northArrowSvg()}${scaleBarHtml(p)}</div>
        ${sigFooterHtml(data)}
      </div>
    </section>`;
  }

  // --- 5. SMOKE IMPACT AREAS MAP ---------------------------------------------------------
  function renderSmoke(data, variant) {
    const W = 1080, H = 790;
    const c = data.plan.centroid || { e: 454000, n: 5517000 };
    const p = makeProj(bboxAround(c.e, c.n, 16000, W / H), W, H, 0);
    const e19 = data.elements["19"] || {};
    const wind = parseWindRange(data, variant);
    const wSpd = rxParam(data, "wind_kmh");
    const mixH = rxParam(data, "mixing_height_m");
    const ventI = rxParam(data, "vent_index");

    // Downwind fan (wind blows FROM wind.min..wind.max TOWARD +180°)
    const dwMin = (wind.min + 180) % 360;
    const dwMax = (wind.max + 180) % 360;
    let span = (dwMax - dwMin + 360) % 360;
    if (span < 10 || span > 180) span = 50;
    const dwMid = (dwMin + span / 2) % 360;
    const fanHalf = span / 2 + 8; // +8° dispersion margin
    const fanR = 20000 / p.mpp;
    const cx = p.x(c.e), cy = p.y(c.n);
    const polar = (deg, r) => {
      const rad = (deg - 90) * Math.PI / 180;
      return [cx + r * Math.cos(rad), cy + r * Math.sin(rad)];
    };
    const [fx1, fy1] = polar(dwMid - fanHalf, fanR);
    const [fx2, fy2] = polar(dwMid + fanHalf, fanR);
    const [fmx, fmy] = polar(dwMid, fanR);

    let svg = hatchDefs("smk");
    svg += renderRestrictedSvg(data.layers.smoke_restricted, p, "smk", true, true);
    svg += renderRoadsSvg(data.layers.smoke_roads, p, 8);
    // Distance rings: 5, 10, 20 km
    for (const km of [5, 10, 20]) {
      const rPx = (km * 1000) / p.mpp;
      svg += `<circle cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="${rPx.toFixed(1)}" fill="none" stroke="#7a756c" stroke-width="1.1" stroke-dasharray="5 4"/>
        <text x="${(cx + rPx * 0.72).toFixed(1)}" y="${(cy + rPx * 0.68).toFixed(1)}" font-size="10.5" font-weight="600" fill="#5d6670" stroke="#f3f1ea" stroke-width="2.5" paint-order="stroke">${km} km</text>`;
    }
    // Smoke transport fan wedge
    svg += `<path d="M ${cx.toFixed(1)} ${cy.toFixed(1)} L ${fx1.toFixed(1)} ${fy1.toFixed(1)} A ${fanR.toFixed(1)} ${fanR.toFixed(1)} 0 0 1 ${fx2.toFixed(1)} ${fy2.toFixed(1)} Z" fill="rgba(120,124,130,0.24)" stroke="#4a5056" stroke-width="1.4"/>
      <line x1="${cx.toFixed(1)}" y1="${cy.toFixed(1)}" x2="${fmx.toFixed(1)}" y2="${fmy.toFixed(1)}" stroke="#4a5056" stroke-width="1.2" stroke-dasharray="5 4"/>
      <text x="${((cx + fmx) / 2).toFixed(1)}" y="${((cy + fmy) / 2).toFixed(1)}" text-anchor="middle" font-size="11" font-weight="700" fill="#2d3339" stroke="#f3f1ea" stroke-width="3" paint-order="stroke">Predicted smoke transport (${wind.min}–${wind.max}°)</text>`;

    // Receptors
    const recs = (data.receptors || []).map((r) => {
      const diff = Math.abs(angleDiff(+r.bearing || 0, dwMid));
      const inFan = diff <= fanHalf ? "Yes" : diff <= fanHalf + 15 ? "Edge" : "No";
      return { ...r, inFan };
    });
    for (const r of recs) {
      if (r.e == null || r.n == null) continue;
      const x = p.x(r.e), y = p.y(r.n);
      const col = r.sensitivity === "high" ? "#d84315" : "#f2a900";
      svg += `<rect x="${(x - 5.5).toFixed(1)}" y="${(y - 5.5).toFixed(1)}" width="11" height="11" fill="${col}" stroke="#1c1f22" stroke-width="1.2"/>
        <text x="${(x + 9).toFixed(1)}" y="${(y + 4).toFixed(1)}" font-size="10.5" font-weight="700" fill="#1c1f22" stroke="#f3f1ea" stroke-width="3" paint-order="stroke">${esc(r.name)} (${esc(r.sensitivity || "mod")})</text>`;
    }
    // Burn unit marker
    svg += `<rect x="${(cx - 7).toFixed(1)}" y="${(cy - 7).toFixed(1)}" width="14" height="14" fill="#b3261e" stroke="#1c1f22" stroke-width="1.5"/>
      <text x="${(cx + 12).toFixed(1)}" y="${(cy + 14).toFixed(1)}" font-size="11.5" font-weight="800" fill="#8a1c1c" stroke="#f3f1ea" stroke-width="3" paint-order="stroke">${esc(data.plan.name.toUpperCase())}</text>`;

    const recRows = recs.slice(0, 7).map((r) => {
      const act = r.inFan === "Yes" ? (r.sensitivity === "high" ? "Notify, monitor" : "Signage / monitor") : (r.inFan === "Edge" ? "Notify" : "Monitor shift");
      return `<tr><td>${esc(r.name)}</td><td class="num">${r.km} / ${r.bearing}°</td><td><b>${r.inFan}</b></td><td>${act}</td></tr>`;
    }).join("") || `<tr><td colspan="4" style="color:#5d6670">No smoke receptors within 30 km.</td></tr>`;

    return `<section class="sheet" data-sheet="smoke">
      <div class="map-col">
        <div class="map-frame"><svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="xMidYMid meet">${svg}</svg>${draftWatermarkHtml(data)}</div>
        <div class="map-foot">
          <span>Fan drawn from prescribed transport wind range (${wind.min}–${wind.max}° → downwind ${Math.round(dwMid)}°).</span>
          <span>NAD83 / UTM 14N · approx. 1:${p.rf.toLocaleString()} at 11×17 · Sources: smoke.receptor, range roads</span>
        </div>
      </div>
      <div class="info-col">
        <div class="eyebrow">APPENDIX A · MAPS · SMOKE IMPACT AREAS</div>
        <h1 class="sheet-title">${esc(data.plan.name)} — Smoke</h1>
        <div class="sheet-sub">${esc(data.plan.admin_unit)} · ${esc(data.plan.planned_window || "Planned window TBD")} · Plan #${data.plan.id}</div>
        <dl class="kv">
          <dt>Transport wind</dt><dd>From ${wind.min}–${wind.max}°, ${fmtRange(wSpd, " km/h")}</dd>
          <dt>Mixing height</dt><dd>${fmtRange(mixH, " m AGL")}</dd>
          <dt>Ventilation idx</dt><dd>${fmtRange(ventI, " m²/s")}</dd>
        </dl>
        <div class="sec-h">Smoke-sensitive receptors</div>
        <table class="mtable">
          <thead><tr><th>Receptor</th><th class="num">km / °</th><th>In fan</th><th>Action</th></tr></thead>
          <tbody>${recRows}</tbody>
        </table>
        <div class="note-box"><b>Mitigation:</b> ${esc((e19.mitigation || []).join("; ") || e19.mitigation_notes || "Notify Base PA & RM 24 h ahead. Place highway smoke signage. Cease ignition if wind shifts toward high-sensitivity receptors.")}</div>
        <div class="sec-h">Legend</div>
        <div class="leg-grid">
          ${legItem("fan", "Smoke fan")}
          ${legItem("ring", "Distance ring (5/10/20 km)")}
          ${legItem("rec_hi", "Receptor – high")}
          ${legItem("rec_mod", "Receptor – moderate")}
          ${legItem("burn_solid", "Burn unit")}
          ${legItem("boundary", "CFB Shilo boundary")}
          ${legItem("cyr", "CYR airspace")}
          ${legItem("highway", "Highway")}
        </div>
        <div class="scale-row">${northArrowSvg()}${scaleBarHtml(p)}</div>
        ${sigFooterHtml(data)}
      </div>
    </section>`;
  }

  // --- 6. EXPECTED FIRE BEHAVIOUR MAP ----------------------------------------------------
  function renderBehaviour(data) {
    const W = 500, H = 360;
    const p = makeProj(data.plan.bbox_unit, W, H, 0.12);
    const e7 = data.elements["7"] || {};
    const ffmc = rxParam(data, "ffmc");
    const wind = rxParam(data, "wind_kmh");
    const rh = rxParam(data, "rh_pct");

    const unitMap = (mode) => {
      let s = "";
      for (const f of data.layers.fuels || []) {
        const d = gjToPath(f.gj, p);
        if (!d) continue;
        const est = FUEL_HFI[f.fuel_class] || { lo: 2, hi: 3 };
        const cls = mode === "lo" ? est.lo : est.hi;
        s += `<path d="${d}" fill="${HFI_COLORS[cls]}" fill-opacity="0.88" stroke="rgba(0,0,0,0.22)" stroke-width="0.8"/>`;
      }
      for (const u of featsByKind(data, "burn_unit")) {
        const d = gjToPath(u.gj, p);
        if (d) s += `<path d="${d}" fill="none" stroke="#1c1f22" stroke-width="2.6"/>`;
      }
      return `<svg class="beh-svg" viewBox="0 0 ${W} ${H}" preserveAspectRatio="xMidYMid meet">${s}</svg>`;
    };

    // Flame length bar chart from Element 7 behaviour rows (or sensible defaults)
    const behRows = e7.behaviour || [];
    const parseFl = (ft, defLo, defHi) => {
      const r = behRows.find((x) => (x.fire_type || "").toLowerCase().includes(ft));
      if (!r || !r.fl) return [defLo, defHi];
      const nums = String(r.fl).match(/\d+(?:\.\d+)?/g);
      if (!nums) return [defLo, defHi];
      return nums.length >= 2 ? [+nums[0], +nums[1]] : [+nums[0] * 0.7, +nums[0]];
    };
    const bars = [
      { lbl: "Backing", vals: parseFl("back", 0.45, 0.65) },
      { lbl: "Flanking", vals: parseFl("flank", 0.9, 1.35) },
      { lbl: "Strip head (short run)", vals: parseFl("strip", 1.2, 1.85) },
      { lbl: "Head fire (free run)", vals: parseFl("head", 1.6, 2.7) },
    ];
    const CW = 980, CH = 290, x0 = 175, xMax = 920, maxM = 3.6;
    const xOf = (m) => x0 + (Math.min(m, maxM) / maxM) * (xMax - x0);
    let chart = "";
    // Threshold lines
    for (const [m, lbl, col] of [[1.2, "1.2 m hand tools", "#2e7d32"], [2.4, "2.4 m engines", "#c98216"], [3.4, "3.4 m", "#b3261e"]]) {
      const x = xOf(m).toFixed(1);
      chart += `<line x1="${x}" y1="22" x2="${x}" y2="236" stroke="${col}" stroke-width="2" stroke-dasharray="5 4"/>
        <text x="${(+x + 5).toFixed(1)}" y="34" font-size="11.5" font-weight="700" fill="${col}">${lbl}</text>`;
    }
    bars.forEach((b, i) => {
      const y = 46 + i * 48;
      const wLo = Math.max(4, xOf(b.vals[0]) - x0);
      const wHi = Math.max(4, xOf(b.vals[1]) - x0);
      chart += `<text x="${x0 - 12}" y="${y + 20}" text-anchor="end" font-size="13" font-weight="600" fill="#1c1f22">${b.lbl}</text>
        <rect x="${x0}" y="${y}" width="${wLo.toFixed(1)}" height="14" fill="#9ea6ae" rx="2"/>
        <text x="${(x0 + wLo + 6).toFixed(1)}" y="${y + 11}" font-size="11" fill="#4f565e">${b.vals[0].toFixed(2).replace(/0$/, "")}</text>
        <rect x="${x0}" y="${y + 17}" width="${wHi.toFixed(1)}" height="15" fill="#3a4c5e" rx="2"/>
        <text x="${(x0 + wHi + 6).toFixed(1)}" y="${y + 29}" font-size="11.5" font-weight="700" fill="#1c1f22">${b.vals[1].toFixed(2).replace(/0$/, "")}</text>`;
    });
    // Axis
    chart += `<line x1="${x0}" y1="236" x2="${xMax}" y2="236" stroke="#b9b4a8" stroke-width="1"/>`;
    for (const t of [0, 1, 2, 3]) {
      const x = xOf(t).toFixed(1);
      chart += `<text x="${x}" y="254" text-anchor="middle" font-size="11.5" fill="#5d6670">${t}${t === 3 ? " m" : ""}</text>`;
    }
    // Legend
    chart += `<rect x="${x0}" y="266" width="12" height="10" fill="#9ea6ae"/><text x="${x0 + 17}" y="275" font-size="11" fill="#5d6670">Low Rx</text>
      <rect x="${x0 + 78}" y="266" width="12" height="10" fill="#3a4c5e"/><text x="${x0 + 95}" y="275" font-size="11" fill="#5d6670">High Rx</text>`;

    const frows = (data.fuels_summary || []).slice(0, 5);
    const behTable = frows.map((r) => {
      const est = FUEL_HFI[r.fuel_class] || { ros: "—", fl: "—", hfi: "—" };
      return `<tr><td>${esc(fuelLabel(r.fuel_class))}</td><td class="num">${est.ros}</td><td class="num">${est.fl}</td><td class="num">${est.hfi}</td></tr>`;
    }).join("") || `<tr><td colspan="4" style="color:#5d6670">Add burn unit &amp; fuels to populate.</td></tr>`;

    return `<section class="sheet" data-sheet="behaviour">
      <div class="map-col">
        <div class="beh-wrap" style="position:relative">
          ${draftWatermarkHtml(data)}
          <div class="beh-top">
            <div class="beh-cell">
              <div class="beh-h">Low end of prescription</div>
              <div class="beh-sub">FFMC ${ffmc && ffmc.low != null ? ffmc.low : "85"} · wind ${wind && wind.low != null ? wind.low : "10"} km/h · RH ${rh && rh.high != null ? rh.high : "45"}%</div>
              ${unitMap("lo")}
              <div class="beh-cap">Lower intensity end of prescription window.</div>
            </div>
            <div class="beh-cell">
              <div class="beh-h">High end of prescription</div>
              <div class="beh-sub">FFMC ${ffmc && ffmc.high != null ? ffmc.high : "90"} · wind ${wind && wind.high != null ? wind.high : "20"} km/h · RH ${rh && rh.low != null ? rh.low : "25"}%</div>
              ${unitMap("hi")}
              <div class="beh-cap">Upper intensity limit; verify holding &amp; strip spacing.</div>
            </div>
          </div>
          <div class="beh-bot">
            <div class="beh-h" style="margin-bottom:2px">Flame length by firing technique</div>
            <svg viewBox="0 0 ${CW} ${CH}" preserveAspectRatio="xMidYMid meet">${chart}</svg>
          </div>
        </div>
        <div class="map-foot">
          <span>Model: ${esc(e7.model || "FBP (CFFDRS)")} · Byram flame length.</span>
          <span>Unit maps approx. 1:${p.rf.toLocaleString()} · Run ref: ${esc(e7.run_ref || "Element 7")}</span>
        </div>
      </div>
      <div class="info-col">
        <div class="eyebrow">APPENDIX A · MAPS · FIRE BEHAVIOUR</div>
        <h1 class="sheet-title">${esc(data.plan.name)} — Expected Fire Behaviour</h1>
        <div class="sheet-sub">${esc(data.plan.admin_unit)} · ${esc(data.plan.planned_window || "Planned window TBD")} · Plan #${data.plan.id}</div>
        <div class="sec-h">Head fire by fuel class (low → high Rx)</div>
        <table class="mtable">
          <thead><tr><th>Fuel class</th><th class="num">ROS m/min</th><th class="num">FL m</th><th class="num">HFI kW/m</th></tr></thead>
          <tbody>${behTable}</tbody>
        </table>
        <div class="sec-h">Head fire intensity class</div>
        <div class="leg-grid">
          <div class="leg-item"><span class="sw-cell" style="background:${HFI_COLORS[1]}"></span><span>1 · under 10 kW/m</span></div>
          <div class="leg-item"><span class="sw-cell" style="background:${HFI_COLORS[2]}"></span><span>2 · 10–500</span></div>
          <div class="leg-item"><span class="sw-cell" style="background:${HFI_COLORS[3]}"></span><span>3 · 500–2,000</span></div>
          <div class="leg-item"><span class="sw-cell" style="background:${HFI_COLORS[4]}"></span><span>4 · 2,000–4,000</span></div>
          <div class="leg-item"><span class="sw-cell" style="background:${HFI_COLORS[5]}"></span><span>5 · 4,000–10,000</span></div>
          <div class="leg-item"><span class="sw-cell" style="background:${HFI_COLORS[6]}"></span><span>6 · over 10,000</span></div>
        </div>
        <div class="sec-h">Holding interpretation</div>
        <dl class="kv">
          <dt>&lt; 1.2 m</dt><dd>Hand tools can hold the fire edge</dd>
          <dt>1.2–2.4 m</dt><dd>Engines and equipment needed</dd>
          <dt>2.4–3.4 m</dt><dd>Control problems likely</dd>
          <dt>&gt; 3.4 m</dt><dd>Direct attack ineffective</dd>
        </dl>
        <div class="note-box" style="margin-top:auto"><b>Plan check:</b> ${esc((e7.narrative || "Backing and flanking fire stay under 1.2 m across the prescription; keep head-fire runs short with strip ignition.").slice(0, 240))}</div>
        ${sigFooterHtml(data, `Model run: ${esc(e7.run_ref || "Element 7")}`)}
      </div>
    </section>`;
  }

  // --- Bootstrap -------------------------------------------------------------------------
  async function init() {
    const hashId = (location.hash || "").replace(/^#/, "").split("/")[0];
    const qId = new URLSearchParams(location.search).get("plan");
    const pid = +(hashId || qId);
    const desk = document.getElementById("desk");
    if (!pid) {
      desk.innerHTML = `<div class="loading">No plan selected. <a href="/">Return to burn program</a> and open a plan's Maps button.</div>`;
      return;
    }
    document.getElementById("back-link").href = `/#plan/${pid}`;
    const gpkgBtn = document.getElementById("btn-gpkg");
    if (gpkgBtn) gpkgBtn.href = `/api/plans/${pid}/export.gpkg`;
    let data;
    try {
      data = await RX.api(`/api/plans/${pid}/map-pack`);
    } catch (e) {
      desk.innerHTML = `<div class="loading">Could not load map pack: ${esc(e.message)}. <a href="/">Sign in / back to plans</a></div>`;
      return;
    }

    document.title = `${data.plan.name} — Appendix A Map Products`;
    document.getElementById("mbar-name").textContent = `${data.plan.name} · Map Products`;
    document.getElementById("mbar-sub").textContent = `Plan #${data.plan.id} · ${data.plan.area_ha || "—"} ha · 11×17 Landscape`;

    const variants = data.variants || [];
    let curVariant = variants[0] || null;
    if (variants.length > 1) {
      const vw = document.getElementById("mvar-wrap");
      const vs = document.getElementById("mvar-sel");
      vw.hidden = false;
      vs.innerHTML = variants.map((v, i) => `<option value="${i}">${esc(v.name)} (${v.wind_dir_min}–${v.wind_dir_max}°)</option>`).join("");
      vs.onchange = () => { curVariant = variants[+vs.value]; paintSheets(); };
    }

    let activeSheet = "all";
    const applyFilter = () => {
      desk.querySelectorAll(".sheet").forEach((s) => {
        s.classList.toggle("hidden-sheet", activeSheet !== "all" && s.dataset.sheet !== activeSheet);
      });
    };

    const buildTabs = (ignUnits) => {
      const total = 7 + ignUnits.length;
      const iuTabs = ignUnits.map((iu, i) => {
        const lbl = iu.label || `Unit ${String.fromCharCode(65 + i)}`;
        return `<button type="button" class="mtab" data-sheet="iu-${esc(iu.id)}">2${String.fromCharCode(65 + i)} · ${esc(lbl)}</button>`;
      }).join("");
      document.getElementById("mtabs").innerHTML = `
        <button type="button" class="mtab ${activeSheet === "all" ? "active" : ""}" data-sheet="all">All ${total} Maps</button>
        <button type="button" class="mtab ${activeSheet === "vicinity" ? "active" : ""}" data-sheet="vicinity">1 · Vicinity</button>
        <button type="button" class="mtab ${activeSheet === "project" ? "active" : ""}" data-sheet="project">2 · Ignition</button>
        ${iuTabs}
        <button type="button" class="mtab ${activeSheet === "contingency" ? "active" : ""}" data-sheet="contingency">3 · Contingency</button>
        <button type="button" class="mtab ${activeSheet === "fuels" ? "active" : ""}" data-sheet="fuels">4 · Fuels</button>
        <button type="button" class="mtab ${activeSheet === "values" ? "active" : ""}" data-sheet="values">5 · Values</button>
        <button type="button" class="mtab ${activeSheet === "smoke" ? "active" : ""}" data-sheet="smoke">6 · Smoke</button>
        <button type="button" class="mtab ${activeSheet === "behaviour" ? "active" : ""}" data-sheet="behaviour">7 · Behaviour</button>`;
      document.querySelectorAll(".mtab").forEach((x) => x.classList.toggle("active", x.dataset.sheet === activeSheet));
    };

    const paintSheets = () => {
      const vid = curVariant ? curVariant.id : null;
      const ignUnits = featsByKind(data, "ignition_unit", vid);
      buildTabs(ignUnits);
      const iuSheets = ignUnits.map((iu, i) => renderIgnitionUnit(data, iu, i, ignUnits.length, curVariant));
      desk.innerHTML = [
        renderVicinity(data),
        renderProject(data, curVariant),
        ...iuSheets,
        renderContingency(data),
        renderFuels(data),
        renderValues(data),
        renderSmoke(data, curVariant),
        renderBehaviour(data),
      ].join("");
      applyFilter();
    };

    document.getElementById("mtabs").addEventListener("click", (e) => {
      const b = e.target.closest("[data-sheet]");
      if (!b) return;
      activeSheet = b.dataset.sheet;
      document.querySelectorAll(".mtab").forEach((x) => x.classList.toggle("active", x === b));
      applyFilter();
    });
    document.getElementById("btn-print").onclick = () => window.print();

    paintSheets();
  }

  init();
})();
