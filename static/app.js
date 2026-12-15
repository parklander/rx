// rx desktop editor.
const S = { user: null, defs: [], layers: [], plan: null, featuresFC: null, overlay: null, map: null,
            planLayer: null, landscape: {}, asOf: "", tab: "elements", el: "4", drawKind: null };
const view = document.getElementById("view");
const ROLE_RANK = { viewer: 0, planner: 1, burn_boss: 2, admin: 3 };
const can = (role) => S.user && ROLE_RANK[S.user.role] >= ROLE_RANK[role];
const locked = () => S.plan && ["approved", "implemented", "closed", "cancelled"].includes(S.plan.status);
const esc = RX.esc;

function toast(msg, bad) {
  let t = document.getElementById("toast");
  if (!t) { t = document.createElement("div"); t.id = "toast"; document.body.appendChild(t);
    Object.assign(t.style, { position: "fixed", bottom: "18px", left: "50%", transform: "translateX(-50%)", padding: "9px 14px", borderRadius: "6px", color: "#fff", zIndex: 9999, fontSize: "14px", maxWidth: "90vw" }); }
  t.textContent = msg; t.style.background = bad ? "#b3261e" : "#1d2329"; t.hidden = false;
  clearTimeout(t._h); t._h = setTimeout(() => (t.hidden = true), 3500);
}
async function call(fn) { try { return await fn(); } catch (e) { if (e.status === 401) return showLogin(); toast(e.message, true); throw e; } }

// --- routing -----------------------------------------------------------------------
async function route() {
  const m = location.hash.match(/^#plan\/(\d+)(?:\/([\w-]+))?/);
  if (!S.user) {
    try { S.user = await RX.api("/api/me"); } catch (e) { return showLogin(); }
    document.getElementById("who").textContent = `${S.user.display_name} · ${S.user.role.replace("_", " ")}`;
    document.getElementById("logout").hidden = false;
    document.getElementById("account-link").hidden = false;
    document.getElementById("data-link").hidden = !can("planner");
    document.getElementById("users-link").hidden = !can("admin");
    [S.defs, S.layers] = await Promise.all([RX.api("/api/element-defs"), RX.api("/api/layers")]);
    await Program.loadPeople();
  }
  if (location.hash === "#data") { S.view = "data"; S.plan = null; return DataEditor.show(); }
  if (location.hash === "#users") { S.view = "users"; S.plan = null; return Users.show(); }
  if (location.hash === "#account") { S.view = "account"; S.plan = null; return Users.account(); }
  if (m) return showPlan(+m[1], m[2]);
  const pg = location.hash.match(/^#program\/(opord|meetings|people)(?:\/(\d+))?/);
  if (pg) return Program.show(pg[1], pg[2] ? +pg[2] : null);
  return showList();
}
window.addEventListener("hashchange", route);
document.getElementById("logout").onclick = async () => { await RX.api("/api/logout", { method: "POST" }); location.hash = ""; location.reload(); };

// --- login ---------------------------------------------------------------------------
function showLogin() {
  S.user = null;
  view.innerHTML = `<div class="login-wrap"><form class="login" id="lf">
    <h2>Sign in</h2><p>Prescribed fire plans and the landscape database.</p>
    <div class="field"><label for="u">Username</label><input id="u" autocomplete="username" required></div>
    <div class="field"><label for="p">Password</label><input id="p" type="password" autocomplete="current-password" required></div>
    <div class="err" id="le" role="alert"></div>
    <button class="btn primary" style="width:100%">Sign in</button></form></div>`;
  document.getElementById("lf").onsubmit = async (e) => {
    e.preventDefault();
    try { await RX.api("/api/login", { method: "POST", body: { username: u.value, password: p.value } }); route(); }
    catch (err) { document.getElementById("le").textContent = err.message; }
  };
  document.getElementById("u").focus();
}

// --- program view: every burn block on one map ---------------------------------------
const STATUS_COLOR = { draft: "#9e9e9e", review: "#e0a100", approved: "#2e7d32", implemented: "#1565c0", closed: "#6d4c41" };
const STATUS_ORDER = ["draft", "review", "approved", "implemented", "closed"];
async function showList() {
  S.view = "program"; S.mode = "program"; S.plan = null;
  const fc = await call(() => RX.api("/api/blocks"));
  const plans = await call(() => RX.api("/api/plans"));
  const noBlock = plans.filter((p) => p.area_ha == null && p.status !== "cancelled");
  view.innerHTML = `<div class="ws-bar"><h2>Burn program</h2>${Program.tabs("map")}<span class="meta" id="pstats"></span><span class="spacer"></span>
      ${can("planner") ? '<button class="btn small" id="loaddata" aria-haspopup="menu" aria-expanded="false">Load data ▾</button><button class="btn primary small" id="addblock">Add burn block</button>' : ""}</div>
    <div class="ws"><div id="map"></div><div class="side"><div class="tabpanel" id="panel"></div></div></div>`;
  buildMap();
  const filt = new Set(STATUS_ORDER);
  const ha = (st) => fc.features.filter((f) => f.properties.status === st).reduce((a, f) => a + (f.properties.area_ha || 0), 0);
  document.getElementById("pstats").textContent = `${fc.features.length} blocks · ${Math.round(fc.features.reduce((a, f) => a + (f.properties.area_ha || 0), 0))} ha`;
  S.blockLayer = L.geoJSON(fc, {
    style: (f) => ({ color: "#111", weight: 2, fillColor: STATUS_COLOR[f.properties.status] || "#999", fillOpacity: 0.45 }),
    onEachFeature: (f, l) => {
      l.bindTooltip(esc(f.properties.name), { permanent: true, direction: "center", className: "block-label" });
      l.on("click", () => selectBlock(f.properties.id, false));
    },
  }).addTo(S.map);
  const b = S.blockLayer.getBounds(); if (b.isValid()) S.map.fitBounds(b, { padding: [40, 40], maxZoom: 14 }); else S.map.setView([49.72, -99.55], 11);
  const panel = document.getElementById("panel");
  const render = () => {
    const rows = fc.features.map((f) => f.properties).filter((p) => filt.has(p.status));
    panel.innerHTML = `<div class="legend-chips">${STATUS_ORDER.map((st) => `<button class="chip-f ${filt.has(st) ? "on" : ""}" data-st="${st}" aria-pressed="${filt.has(st)}">
        <span class="sw" style="background:${STATUS_COLOR[st]}"></span>${st[0].toUpperCase() + st.slice(1)} <span class="hint">${Math.round(ha(st))} ha</span></button>`).join("")}</div>
      <p class="hint">Click a block on the map or in the list. ${can("planner") ? "Add burn block draws a new one and starts its fire plan." : ""}</p>
      ${rows.map((p) => `<div class="block-row" data-id="${p.id}" tabindex="0" role="button" aria-label="Select ${esc(p.name)}">
        <div class="br-top"><span class="sw" style="background:${STATUS_COLOR[p.status]}"></span><b>${esc(p.name)}</b> ${p.demo ? '<span class="badge demo">DEMO</span>' : ""}
          <span class="spacer"></span><span class="badge ${p.status}">${p.status}</span></div>
        <div class="br-meta">${p.area_ha} ha · v${p.version_no} · ${esc(p.planned_window || "window not set")}</div>
        <div class="br-meta">Last fire: ${p.last_fire || "none on record"}${p.burned_on ? ` · burned ${p.burned_on}` : ""} · ${p.visits} site visit${p.visits === 1 ? "" : "s"}</div>
        <div class="br-meta"><span class="bar"><i style="width:${Math.round(100 * p.complete / p.total)}%"></i></span> ${p.complete} / ${p.total} elements</div>
        <div class="br-actions" hidden><a class="btn primary small" href="#plan/${p.id}">Open fire plan ›</a></div></div>`).join("") || '<p class="hint">No burn blocks shown.</p>'}
      ${noBlock.length ? `<h4>Plans without a burn block drawn</h4>${noBlock.map((p) => `<div class="feat"><span class="lbl">${esc(p.name)}</span><a class="btn small" href="#plan/${p.id}">Open</a></div>`).join("")}` : ""}`;
    panel.querySelectorAll(".chip-f").forEach((c) => (c.onclick = () => { filt.has(c.dataset.st) ? filt.delete(c.dataset.st) : filt.add(c.dataset.st); applyFilter(); render(); }));
    panel.querySelectorAll(".block-row").forEach((r) => { r.onclick = (e) => { if (e.target.closest("a")) return; selectBlock(+r.dataset.id, true); }; r.onkeydown = (e) => e.key === "Enter" && selectBlock(+r.dataset.id, true); });
    if (S.selBlock) selectBlock(S.selBlock, false);
  };
  const applyFilter = () => S.blockLayer.eachLayer((l) => {
    const on = filt.has(l.feature.properties.status);
    l.setStyle({ opacity: on ? 1 : 0, fillOpacity: on ? 0.45 : 0 }); on ? l.openTooltip() : l.closeTooltip();
  });
  render();
  const add = document.getElementById("addblock");
  if (add) add.onclick = () => { S.map.pm.enableDraw("Polygon", { continueDrawing: false }); toast("Draw the burn block on the map. Click the first point to finish; Esc cancels."); };
  const ld = document.getElementById("loaddata");
  if (ld) ld.onclick = (e) => {
    e.stopPropagation();
    const existing = document.getElementById("load-menu");
    if (existing) { existing.remove(); ld.setAttribute("aria-expanded", "false"); return; }
    const rect = ld.getBoundingClientRect();
    const menu = document.createElement("div");
    menu.id = "load-menu";
    menu.className = "load-menu";
    menu.setAttribute("role", "menu");
    menu.style.top = `${rect.bottom + 4}px`;
    menu.style.right = `${Math.max(8, window.innerWidth - rect.right)}px`;
    menu.innerHTML = `<button type="button" role="menuitem" data-act="fuels">Fuel map (.zip)<span>Crosswalked FBP fuel classes</span></button>
      <button type="button" role="menuitem" data-act="util">Utilities (.gpkg)<span>APWA utilities &amp; range wells</span></button>
      <button type="button" role="menuitem" data-act="mce">MCE base map (.gpkg)<span>Fireguards, roads, ranges, water, bivouacs</span></button>`;
    const close = () => { menu.remove(); ld.setAttribute("aria-expanded", "false"); document.removeEventListener("click", close); document.removeEventListener("keydown", onKey); };
    const onKey = (ev) => { if (ev.key === "Escape") close(); };
    menu.onclick = (ev) => {
      const b = ev.target.closest("button[data-act]");
      if (!b) return;
      close();
      if (b.dataset.act === "fuels") showImportFuels();
      else if (b.dataset.act === "util") showImportUtilities();
      else if (b.dataset.act === "mce") showImportMce();
    };
    document.body.appendChild(menu);
    ld.setAttribute("aria-expanded", "true");
    setTimeout(() => { document.addEventListener("click", close); document.addEventListener("keydown", onKey); }, 0);
  };
}
function showImportFuels() {
  const panel = document.getElementById("panel");
  panel.innerHTML = `<div class="card-form">
    <h3>Import Fuel Map (.zip shapefile)</h3>
    <p class="hint">Upload a zipped land-cover shapefile (e.g. <code>Dillon_2025_landcover.zip</code>). Polygons are exploded, simplified (4 m), crosswalked to CFB Shilo FBP fuel types, and saved as a versioned release in <code>fuels.fuel_class</code>.</p>
    <div class="field"><label>Zipped shapefile (.zip or .gpkg)</label><input type="file" id="fi-file" accept=".zip,.gpkg"></div>
    <div class="field"><label>Release name</label><input type="text" id="fi-rel" value="Fuels 2025 (Dillon Sentinel-2)"></div>
    <div style="display:flex;gap:12px;margin:8px 0;font-size:13px">
      <label><input type="checkbox" id="fi-skip"> Skip non-fuel (bare/road/water)</label>
      <label><input type="checkbox" id="fi-rep" checked> Replace prior Dillon import</label>
    </div>
    <div style="display:flex;gap:8px;flex-wrap:wrap">
      <button type="button" class="btn small" id="fi-dry">Preview (Dry run)</button>
      <button type="button" class="btn primary small" id="fi-go">Import into Fuels Layer</button>
      <button type="button" class="btn small" id="fi-cancel">Cancel</button>
    </div>
    <div id="fi-out" style="margin-top:10px"></div>
  </div>`;
  document.getElementById("fi-cancel").onclick = () => showList();
  const run = async (dry) => {
    const f = document.getElementById("fi-file").files[0];
    if (!f) return toast("Choose a .zip shapefile first.", true);
    const out = document.getElementById("fi-out");
    out.innerHTML = `<p class="hint">${dry ? "Previewing" : "Importing"} ${esc(f.name)}… (takes ~15–30 s for 13 MB shapefile)</p>`;
    const fd = new FormData();
    fd.append("file", f);
    fd.append("release", document.getElementById("fi-rel").value || "Fuels 2025");
    fd.append("skip_nonfuel", document.getElementById("fi-skip").checked ? "true" : "false");
    fd.append("replace_source", document.getElementById("fi-rep").checked ? "true" : "false");
    fd.append("dry_run", dry ? "true" : "false");
    try {
      const r = await fetch("/api/admin/import-fuels", { method: "POST", body: fd });
      const res = await r.json();
      if (!r.ok) throw new Error(res.detail || `HTTP ${r.status}`);
      out.innerHTML = `<div class="ok-note">${dry ? "Dry run" : `Loaded release #${res.release_id}`}: <b>${res.total_polygons}</b> stand polygons · <b>${res.total_ha} ha</b> (dropped ${res.dropped_slivers} slivers)</div>
        <table class="grid"><thead><tr><th>Class</th><th>FBP</th><th class="num">Polys</th><th class="num">ha</th></tr></thead><tbody>
        ${res.classes.map((c) => `<tr><td>${esc(c.raw)}</td><td>${esc(c.fbp_equiv)}</td><td class="num">${c.polygons}</td><td class="num">${c.ha}</td></tr>`).join("")}</tbody></table>`;
      if (!dry) toast(`Loaded ${res.total_polygons} fuel polygons into fuels.fuel_class`);
    } catch (e) {
      out.innerHTML = `<p class="err">${esc(e.message)}</p>`;
    }
  };
  document.getElementById("fi-dry").onclick = () => run(true);
  document.getElementById("fi-go").onclick = () => run(false);
}
function showImportUtilities() {
  const panel = document.getElementById("panel");
  panel.innerHTML = `<div class="card-form">
    <h3>Import Utilities (.gpkg)</h3>
    <p class="hint">Upload a separated utilities GeoPackage (e.g. <code>utilities_8400.gpkg</code> extracted from <code>Utilities 8400.dwg</code>). Each APWA / CSA S250 class is loaded into its own versioned layer and checked automatically in <b>Values and fuels</b>.</p>
    <div class="field"><label>Utilities GeoPackage (.gpkg or .zip)</label><input type="file" id="ui-file" accept=".gpkg,.zip"></div>
    <div class="field"><label>Release name</label><input type="text" id="ui-rel" value="Utilities 8400 (CFB Shilo)"></div>
    <div style="display:flex;gap:12px;margin:8px 0;font-size:13px;flex-wrap:wrap">
      <label><input type="checkbox" id="ui-skip"> Skip abandoned lines/equipment</label>
      <label><input type="checkbox" id="ui-rep" checked> Replace prior Utilities 8400 import</label>
    </div>
    <div style="display:flex;gap:8px;flex-wrap:wrap">
      <button type="button" class="btn small" id="ui-dry">Preview (Dry run)</button>
      <button type="button" class="btn primary small" id="ui-go">Import Utilities Layers</button>
      <button type="button" class="btn small" id="ui-cancel">Cancel</button>
    </div>
    <div id="ui-out" style="margin-top:10px"></div>
  </div>`;
  document.getElementById("ui-cancel").onclick = () => showList();
  const run = async (dry) => {
    const f = document.getElementById("ui-file").files[0];
    if (!f) return toast("Choose a .gpkg file first.", true);
    const out = document.getElementById("ui-out");
    out.innerHTML = `<p class="hint">${dry ? "Previewing" : "Importing"} ${esc(f.name)}…</p>`;
    const fd = new FormData();
    fd.append("file", f);
    fd.append("release", document.getElementById("ui-rel").value || "Utilities 8400 (CFB Shilo)");
    fd.append("skip_abandoned", document.getElementById("ui-skip").checked ? "true" : "false");
    fd.append("replace_source", document.getElementById("ui-rep").checked ? "true" : "false");
    fd.append("dry_run", dry ? "true" : "false");
    try {
      const r = await fetch("/api/admin/import-utilities", { method: "POST", body: fd });
      const res = await r.json();
      if (!r.ok) throw new Error(res.detail || `HTTP ${r.status}`);
      out.innerHTML = `<div class="ok-note">${dry ? "Dry run" : "Imported"}: <b>${res.total_features}</b> features across <b>${res.classes.length}</b> utility classes${res.skipped_abandoned ? ` (skipped ${res.skipped_abandoned} abandoned)` : ""}</div>
        <table class="grid"><thead><tr><th>Class</th><th>APWA</th><th class="num">Active</th><th class="num">Aban</th><th class="num">High vuln</th></tr></thead><tbody>
        ${res.classes.map((c) => `<tr><td>${esc(c.title)}</td><td>${esc(c.apwa)}</td><td class="num">${c.active}</td><td class="num">${c.abandoned}</td><td class="num">${c.high}</td></tr>`).join("")}</tbody></table>`;
      if (!dry) toast(`Loaded ${res.total_features} utility features into utilities.* layers`);
    } catch (e) {
      out.innerHTML = `<p class="err">${esc(e.message)}</p>`;
    }
  };
  document.getElementById("ui-dry").onclick = () => run(true);
  document.getElementById("ui-go").onclick = () => run(false);
}
function showImportMce() {
  const panel = document.getElementById("panel");
  panel.innerHTML = `<div class="card-form">
    <h3>Import MCE Base Map (.gpkg)</h3>
    <p class="hint">Upload an extracted MCE GeoPackage (e.g. <code>mce_shilo_basemap.gpkg</code>). Loads fireguards, roads &amp; trails, restricted areas, water sources, and bivouacs into versioned <code>ops.*</code> layers.</p>
    <div class="field"><label>MCE GeoPackage (.gpkg or .zip)</label><input type="file" id="mc-file" accept=".gpkg,.zip"></div>
    <div class="field"><label>Release name</label><input type="text" id="mc-rel" value="MCE21 Ed.15 (CFB Shilo)"></div>
    <div style="display:flex;gap:12px;margin:8px 0;font-size:13px;flex-wrap:wrap">
      <label><input type="checkbox" id="mc-wells" checked> Skip MCE wells (keep wells.shp)</label>
      <label><input type="checkbox" id="mc-air"> Skip CYR airspace</label>
      <label><input type="checkbox" id="mc-cw"> Include cleared ways as fireguards</label>
      <label><input type="checkbox" id="mc-rep" checked> Replace prior MCE import</label>
    </div>
    <div style="display:flex;gap:8px;flex-wrap:wrap">
      <button type="button" class="btn small" id="mc-dry">Preview (Dry run)</button>
      <button type="button" class="btn primary small" id="mc-go">Import MCE Ops Layers</button>
      <button type="button" class="btn small" id="mc-cancel">Cancel</button>
    </div>
    <div id="mc-out" style="margin-top:10px"></div>
  </div>`;
  document.getElementById("mc-cancel").onclick = () => showList();
  const run = async (dry) => {
    const f = document.getElementById("mc-file").files[0];
    if (!f) return toast("Choose a .gpkg file first.", true);
    const out = document.getElementById("mc-out");
    out.innerHTML = `<p class="hint">${dry ? "Previewing" : "Importing"} ${esc(f.name)}…</p>`;
    const fd = new FormData();
    fd.append("file", f);
    fd.append("release", document.getElementById("mc-rel").value || "MCE21 Ed.15 (CFB Shilo)");
    fd.append("skip_mce_wells", document.getElementById("mc-wells").checked ? "true" : "false");
    fd.append("skip_airspace", document.getElementById("mc-air").checked ? "true" : "false");
    fd.append("include_cleared_ways", document.getElementById("mc-cw").checked ? "true" : "false");
    fd.append("replace_source", document.getElementById("mc-rep").checked ? "true" : "false");
    fd.append("dry_run", dry ? "true" : "false");
    try {
      const r = await fetch("/api/admin/import-mce", { method: "POST", body: fd });
      const res = await r.json();
      if (!r.ok) throw new Error(res.detail || `HTTP ${r.status}`);
      const refs = res.reference_layers ? Object.entries(res.reference_layers).map(([k, v]) => `${k} (${v})`).join(", ") : "";
      out.innerHTML = `<div class="ok-note">${dry ? "Dry run" : "Imported"}: <b>${res.total_features}</b> features across <b>${res.tables.length}</b> ops layers${res.skipped_filtered ? ` (filtered ${res.skipped_filtered})` : ""}</div>
        <table class="grid"><thead><tr><th>Layer</th><th>Table</th><th class="num">Features</th><th class="num">Retired</th></tr></thead><tbody>
        ${res.tables.map((t) => `<tr><td>${esc(t.title)}</td><td><code>${esc(t.table)}</code></td><td class="num">${t.total}</td><td class="num">${t.retired || 0}</td></tr>`).join("")}</tbody></table>
        ${refs ? `<p class="hint" style="margin-top:6px">Reference-only in GeoPackage (not imported): ${esc(refs)}</p>` : ""}`;
      if (!dry) toast(`Loaded ${res.total_features} MCE features into ops.* layers`);
    } catch (e) {
      out.innerHTML = `<p class="err">${esc(e.message)}</p>`;
    }
  };
  document.getElementById("mc-dry").onclick = () => run(true);
  document.getElementById("mc-go").onclick = () => run(false);
}
function selectBlock(id, zoom) {
  S.selBlock = id;
  document.querySelectorAll(".block-row").forEach((r) => { const on = +r.dataset.id === id; r.classList.toggle("sel", on); r.querySelector(".br-actions").hidden = !on; if (on && !zoom) r.scrollIntoView({ block: "nearest" }); });
  S.blockLayer.eachLayer((l) => l.setStyle({ weight: l.feature.properties.id === id ? 5 : 2, color: l.feature.properties.id === id ? "#c2410c" : "#111" }));
  const l = S.blockLayer.getLayers().find((x) => x.feature.properties.id === id);
  if (l && zoom) S.map.fitBounds(l.getBounds(), { padding: [60, 60], maxZoom: 15 });
}
async function createBlock(gj) {
  const name = prompt("Name for the new burn block (e.g. Burn Unit 12)");
  if (!name) return showList();
  const win = prompt("Planned burn window (optional, e.g. Apr 15 – May 14, 2027)", "") || null;
  const r = await call(() => RX.api("/api/plans", { method: "POST", body: { name, planned_window: win, geom: gj } }));
  toast("Burn block created: now build its fire plan"); location.hash = `#plan/${r.id}/map`;
}

// --- fire plan view: elements on the left, the selected element on the right -------------
const NAV_GROUPS = [["Map and data", [["map", "Plan map"], ["prep", "Pre-burn work"], ["values", "Values and fuels"], ["visits", "Site visits"]]],
                    ["Implementation", [["burn", "Burn days"], ["versions", "Versions and signatures"]]]];
const MAP_VIEWS = new Set(["map", "prep", "values", "visits"]);
async function showPlan(id, sel) {
  S.sel = sel || (S.planId === id && S.sel) || "e-4";
  const [plan, fc, ov] = await call(() => Promise.all([RX.api(`/api/plans/${id}`), RX.api(`/api/plans/${id}/features`), RX.api(`/api/plans/${id}/overlay`)]));
  S.plan = plan; S.featuresFC = fc; S.overlay = ov;
  S.terrain = await RX.api(`/api/plans/${id}/terrain`).catch(() => null);
  const fresh = S.view !== "plan" || S.planId !== id || !document.getElementById("pv");
  S.view = "plan"; S.mode = "plan"; S.planId = id; S.dirty = false;
  if (fresh) {
    view.innerHTML = `<div class="ws-bar" id="bar"></div><div class="pv" id="pv"><nav class="pv-nav" id="nav" aria-label="Plan sections"></nav><section class="pv-main" id="main"></section><aside class="pv-dag" id="dag" aria-label="Planning workflow DAG" hidden></aside></div>`;
    S.mapEl = document.createElement("div"); S.mapEl.id = "map";
    document.getElementById("main").appendChild(S.mapEl); buildMap();
  }
  renderBar(); drawPlanFeatures(); renderNav(); renderMain();
}
function go(key) {
  if (S.dirty && !confirm("This element has unsaved changes. Leave without saving?")) return;
  S.dirty = false; location.hash = `#plan/${S.plan.id}/${key}`;
}
window.addEventListener("beforeunload", (e) => { if (S.dirty) { e.preventDefault(); e.returnValue = ""; } });

function renderNav() {
  const els = S.plan.elements;
  const done = S.defs.filter((d) => (els[d.code] || {}).status === "complete").length;
  const item = (key, inner) => `<button type="button" class="nav-item" data-k="${key}" aria-current="${S.sel === key ? "page" : "false"}">${inner}</button>`;
  const nav = document.getElementById("nav");
  const nxCount = ((S.plan.nexus && S.plan.nexus.objectives) || []).length;
  nav.innerHTML = `<div class="nav-sec">Core workflow</div>
    ${item("bsop", `<span class="dot draft"></span><span class="nc">BS</span><span class="nt">Block Operational Plan</span>`)}
    ${item("nexus", `<span class="dot ${nxCount ? "complete" : "draft"}"></span><span class="nc">NX</span><span class="nt">Objectives &amp; Rx Nexus</span>`)}
    <div class="nav-sec">Plan elements <span class="hint">${done} of ${S.defs.length} complete</span></div>
    ${S.defs.map((d) => { const st = (els[d.code] || {}).status || "empty";
      return item("e-" + d.code, `<span class="dot ${st}" title="${st}"><span class="sr">${st}</span></span><span class="nc">${d.code}</span><span class="nt">${esc(d.title.replace(/^Appendix [A-F]: /, ""))}</span>`); }).join("")}
    ${NAV_GROUPS.map(([g, items]) => `<div class="nav-sec">${g}</div>` + items.map(([k, l]) => item(k, `<span class="dot tool"></span><span class="nt">${l}</span>`)).join("")).join("")}`;
  nav.querySelectorAll(".nav-item").forEach((b) => (b.onclick = () => go(b.dataset.k)));
  const cur = nav.querySelector('[aria-current="page"]'); if (cur) cur.scrollIntoView({ block: "nearest" });
  if (typeof PlanDAG !== "undefined") PlanDAG.render();
}

function placeMap(slotId) {
  document.getElementById(slotId).appendChild(S.mapEl);
  setTimeout(() => { S.map.invalidateSize(); fitPlan(); }, 0);
}
function renderMain() {
  const main = document.getElementById("main");
  S.mapEl.remove(); main.innerHTML = "";
  if (S.visitLayer) { S.map.removeLayer(S.visitLayer); S.visitLayer = null; }
  if (S.prepLayer) { S.map.removeLayer(S.prepLayer); S.prepLayer = null; }
  S.mode = "plan";
  const lock = locked() ? `<div class="locked">This plan is ${S.plan.status} and locked. Use <b>Amend</b> to make a new version.</div>` : "";
  if (S.sel === "bsop") return BSOP.render(main, lock);
  if (S.sel === "nexus") return Nexus.render(main, lock);
  if (S.sel.startsWith("e-")) return renderElement(main, S.sel.slice(2), lock);
  if (MAP_VIEWS.has(S.sel)) {
    main.innerHTML = `<div class="split"><div class="map-slot" id="mslot"></div><div class="split-side" id="side">${lock}</div></div>`;
    placeMap("mslot");
    return ({ map: panelFeatures, prep: panelPrep, values: panelValues, visits: panelVisits })[S.sel](document.getElementById("side"));
  }
  main.innerHTML = `<div class="doc">${lock}<h2 class="doc-title">${S.sel === "burn" ? "Burn days" : "Versions and signatures"}</h2><div id="docbody"></div></div>`;
  ({ burn: panelBurn, versions: panelVersions })[S.sel](document.getElementById("docbody"));
}

// Copy the burn unit's DEM figures into the Element 4 fields (they stay editable).
function fillTerrain(form) {
  const u = S.terrain && S.terrain.unit; if (!u) return;
  const set = (k, v) => { const i = form.querySelector(`.ff[data-key="${k}"] input, .ff[data-key="${k}"] textarea`); if (i) i.value = v; };
  set("elev_min", Math.round(u.elev_min)); set("elev_max", Math.round(u.elev_max));
  set("slope", `mean ${u.slope_mean}%, 90% of the unit under ${u.slope_p90}%, max ${u.slope_max}% (DEM v${S.terrain.dem.id}, ${S.terrain.dem.res_m} m)`);
  const a = Object.entries(u.aspects || {}).filter(([, v]) => v >= 10).map(([k]) => k);
  const keep = a.length ? a : [Object.entries(u.aspects).sort((x, y) => y[1] - x[1])[0][0]];
  form.querySelectorAll('.ff[data-key="aspect"] input[type=checkbox]').forEach((c) => (c.checked = keep.includes(c.value)));
  form.dispatchEvent(new Event("change"));
}

// The plan's own data, shown read-only inside elements.
function autoHtml(src, live) {
  const p = S.plan, feats = S.featuresFC.features.map((f) => f.properties);
  const list = (kind, unit) => feats.filter((f) => f.kind === kind).map((f) => `<li>${esc(f.label || RX.KINDS[kind].label)}${unit === "ha" && f.area_ha ? ` · ${f.area_ha} ha` : ""}${unit === "m" && f.length_m ? ` · ${Math.round(f.length_m)} m` : ""}</li>`).join("");
  const none = (what) => `<span class="hint">None drawn yet. Add ${what} on the <a href="#plan/${p.id}/map">plan map</a>.</span>`;
  const sum = (kind) => feats.filter((f) => f.kind === kind).reduce((a, f) => a + (f.area_ha || 0), 0);
  switch (src) {
    case "plan_name": return esc(p.name);
    case "ignition_units": { const l = list("ignition_unit", "ha"); return l ? `<ul>${l}</ul>` : none("ignition units"); }
    case "location": return p.centroid ? `Centre ${p.centroid.lat}, ${p.centroid.lon} · ${esc(p.centroid.utm)}` : none("the burn unit");
    case "size": return sum("burn_unit") ? `Burn unit ${sum("burn_unit").toFixed(1)} ha${sum("contingency_area") ? ` · contingency area ${(sum("contingency_area") - sum("burn_unit")).toFixed(1)} ha outside the unit` : ""}` : none("the burn unit");
    case "fuels": return S.overlay.fuels.length ? `<table class="grid"><thead><tr><th>Fuel class</th><th class="num">Burn unit ha</th><th class="num">Contingency ha</th></tr></thead><tbody>${S.overlay.fuels.map((f) => `<tr><td>${esc(f.fuel_class)}</td><td class="num">${f.unit_ha ?? 0}</td><td class="num">${f.contingency_ha ?? 0}</td></tr>`).join("")}</tbody></table>` : '<span class="hint">No fuel classes under the unit.</span>';
    case "values": {
      const v = S.overlay.features.map((f) => f.properties).filter((x) => !["fuels.fuel_class", "ops.road", "ops.fireguard"].includes(x.layer));
      const title = (n) => (S.layers.find((l) => l.name === n) || {}).title || n;
      const groups = new Map();
      for (const x of v) {
        const val = `${x.name || x.species || x.kind || ""}${x.grid_id ? " · " + x.grid_id : ""}`;
        const lyr = title(x.layer);
        const det = x.vulnerability || x.measure || x.status || "";
        const z = x.zone || "";
        const key = `${val}\0${lyr}\0${det}\0${z}`;
        const g = groups.get(key);
        if (g) g.count++; else groups.set(key, { val, lyr, det, z, count: 1 });
      }
      const rows = [...groups.values()];
      return rows.length ? `<table class="grid"><thead><tr><th>Value</th><th>Layer</th><th>Detail</th><th>Where</th></tr></thead><tbody>${rows.map((g) => `<tr><td>${esc(g.val)}${g.count > 1 ? ` <span class="badge draft">[${g.count}]</span>` : ""}</td><td>${esc(g.lyr)}</td><td>${esc(g.det)}</td><td>${esc(g.z)}</td></tr>`).join("")}</tbody></table>` : '<span class="hint">Nothing recorded in the unit or contingency area.</span>';
    }
    case "terrain": {
      const t = S.terrain;
      if (!t || !t.dem) return '<span class="hint">No elevation model loaded yet. Run <code>manage.py sync-dem</code> on the server.</span>';
      if (t.error) return `<span class="warn">Terrain could not be worked out: ${esc(t.error)}</span>`;
      if (!t.unit) return none("the burn unit");
      const asp = (a) => Object.entries(a || {}).filter(([, v]) => v >= 5).sort((x, y) => y[1] - x[1]).map(([k, v]) => `${k} ${Math.round(v)}%`).join(", ");
      const row = (name, x) => x && x.elev_min != null ? `<tr><td>${esc(name)}</td><td class="num">${x.elev_min}</td><td class="num">${x.elev_max}</td><td class="num">${x.relief}</td><td class="num">${x.slope_mean}</td><td class="num">${x.slope_p90}</td><td class="num">${x.slope_max}</td><td>${asp(x.aspects)}</td></tr>`
        : `<tr><td>${esc(name)}</td><td colspan="7" class="hint">outside the elevation model</td></tr>`;
      const src = Object.entries(t.unit.sources || {}).map(([k, v]) => `${esc(k)} ${v}%`).join(", ");
      const ro = locked() || !can("planner");
      return `<table class="grid"><thead><tr><th>Area</th><th class="num">Low m</th><th class="num">High m</th><th class="num">Relief m</th><th class="num">Mean slope %</th><th class="num">90% of area under %</th><th class="num">Max slope %</th><th>Aspects (≥5% of area)</th></tr></thead>
        <tbody>${row("Burn unit", t.unit)}${t.ignition_units.map((u) => row("Ignition unit " + u.label, u)).join("")}</tbody></table>
        <div class="hint">DEM version ${t.dem.id}, built ${esc(t.dem.built)}, ${t.dem.res_m} m cells; under the burn unit: ${src || "?"}. Heights ${esc(t.dem.vertical || "")}${t.dem.sources.filter((x) => x.datum_shift_m != null).map((x) => `; ${esc(x.title)} shifted ${x.datum_shift_m > 0 ? "+" : ""}${x.datum_shift_m} m to match`).join("")}. Flat = slope under ${t.unit.flat_below_pct}%.</div>
        ${ro ? "" : '<button type="button" class="btn small" data-fill-terrain>Fill elevation, slope and aspect from the DEM</button>'}`;
    }
    case "receptors": return p.receptors.length ? `<table class="grid"><thead><tr><th>Receptor</th><th>Type</th><th>Sensitivity</th><th class="num">km</th><th class="num">Bearing</th></tr></thead><tbody>${p.receptors.map((r) => `<tr><td>${esc(r.name)}</td><td>${esc(r.kind || "")}</td><td>${esc(r.sensitivity || "")}</td><td class="num">${r.km}</td><td class="num">${r.bearing}°</td></tr>`).join("")}</tbody></table>` : '<span class="hint">No receptors within 40 km in the database.</span>';
    case "test_fire_site": { const l = list("test_fire_site"); return l ? `<ul>${l}</ul>` : none("a test fire site"); }
    case "holding_lines": { const h = list("holding_line", "m"), c = list("contingency_line", "m"); return h || c ? `<b>Holding</b><ul>${h || "<li>none</li>"}</ul><b>Contingency</b><ul>${c || "<li>none</li>"}</ul>` : none("holding lines"); }
    case "trigger_points": { const l = list("trigger_point"); return l ? `<ul>${l}</ul>` : none("trigger points"); }
    case "mitigation": {
      const s = p.prep; if (!s || !s.total) return `<span class="hint">No pre-burn work recorded. Add it under <a href="#plan/${p.id}/prep">Pre-burn work</a>; post-plan ratings assume it is done and verified.</span>`;
      return `${s.total} job${s.total > 1 ? "s" : ""}: ${s.by_status.verified} verified, ${s.by_status.done} done, ${s.by_status.assigned} assigned, ${s.by_status.planned} planned.
        ${s.outstanding_for_ignition.length ? `<div class="warn">Not yet verified (needed before ignition): ${s.outstanding_for_ignition.map((w) => esc(w.title)).join(", ")}</div>` : ""}
        <div class="hint">Post-plan risk assumes this work is done. <a href="#plan/${p.id}/prep">Open pre-burn work ›</a></div>`;
    }
    case "quals_check": {
      const rows = (live.positions || []).flatMap((r) => (r.name || "").split(/[,;/]/).map((n) => n.trim()).filter(Boolean).map((n) => ({ pos: r.position, n })));
      if (!rows.length) return '<span class="hint">Add names to the positions to check them.</span>';
      return `<table class="grid"><thead><tr><th>Position</th><th>Name</th><th>Needs</th><th>Recorded</th><th></th></tr></thead><tbody>${rows.map(({ pos, n }) => {
        const q = Program.check(n, pos), cls = q.ok === true ? "ok" : q.ok === false ? "warn" : "hint";
        return `<tr><td>${esc(pos || "")}</td><td>${esc(n)}</td><td>${esc(q.needs || "—")}</td><td>${esc(q.quals || "")}</td><td class="${cls}">${q.text}</td></tr>`; }).join("")}</tbody></table>
        <div class="hint">Qualifications come from <a href="#program/people">People</a>. Record each person's quals there; a person can be the default for a role (e.g. burn boss) on every new plan.</div>`;
    }
    case "cost_total": { const t = (live.costs || []).reduce((a, r) => a + (+r.amount || 0), 0); return `$${t.toLocaleString()}`; }
    case "mbca": {
      const w = (live.windows || []).filter((r) => r.from && r.to);
      if (!w.length) return '<span class="hint">Add burn windows to check them.</span>';
      const bad = w.filter((r) => { const md = (d) => d.slice(5); return !(md(r.to) < "05-15" || md(r.from) > "08-15") || r.from.slice(0, 4) !== r.to.slice(0, 4); });
      return bad.length ? `<span class="warn">${bad.length} window${bad.length > 1 ? "s overlap" : " overlaps"} May 15 – Aug 15 (no prescribed ignition at Shilo during the MBCA period).</span>` : '<span class="ok">No window overlaps May 15 – Aug 15.</span>';
    }
    case "complexity_summary": {
      const rows = live.elements || []; const c = (k) => ({ low: 0, moderate: 0, high: 0, ...rows.reduce((a, r) => (r[k] ? { ...a, [r[k]]: (a[r[k]] || 0) + 1 } : a), {}) });
      const r = c("post_risk"), d = c("difficulty"), rated = rows.filter((x) => x.post_risk && x.difficulty).length;
      return `${rated} of ${rows.length} elements rated. Post-plan risk: ${r.high} high, ${r.moderate} moderate, ${r.low} low. Technical difficulty: ${d.high} high, ${d.moderate} moderate, ${d.low} low.
        <div class="hint">Use the PMS 424-1 worksheet to calculate the summary rating; the agency administrator sets the final rating below.</div>`;
    }
  }
  return "";
}

function renderElement(main, code, lock) {
  const d = S.defs.find((x) => x.code === code) || S.defs[0];
  const e = S.plan.elements[d.code] || { content: {}, status: "empty" };
  const ro = locked() || !can("planner");
  const known = new Set(d.fields.map((f) => f.key));
  const legacy = Object.entries(e.content || {}).filter(([k, v]) => !known.has(k) && v);
  main.innerHTML = `<div class="doc">${lock}
    <div class="el-headbar"><div><div class="owner">${/^\d/.test(d.code) ? "Element " + d.code : "Appendix " + d.code} · drafted by ${d.owner_role.replace("_", " ")}</div><h2 class="doc-title">${esc(d.title)}</h2></div>
      <div class="el-actions">${ro ? `<span class="badge ${e.status === "complete" ? "approved" : "draft"}">${e.status}</span>` : `<label class="hint" for="est">Status</label><select id="est"><option value="draft">Draft</option><option value="complete">Complete</option></select>
        <button class="btn primary" id="esave">Save</button>`}</div></div>
    ${d.guidance ? `<p class="hint">${esc(d.guidance)}</p>` : ""}
    ${d.map ? '<div class="map-slot small" id="mslot"></div>' : ""}
    <form id="ef" class="ef" onsubmit="return false"></form>
    ${legacy.length ? `<div class="legacy"><b>Text from the earlier version of this element</b> <span class="hint">(kept with the plan; copy it into the fields above)</span>${legacy.map(([k, v]) => `<p><b>${esc(k)}</b>: ${esc(typeof v === "string" ? v : JSON.stringify(v))}</p>`).join("")}</div>` : ""}
    <div class="row-actions"><button type="button" class="btn small" id="ehist">History</button><span class="hint">${e.updated_at ? "Last saved " + e.updated_at.slice(0, 16).replace("T", " ") + " by " + esc(e.updated_by) : "Not saved yet"}</span></div><div id="hist"></div></div>`;
  if (d.map) placeMap("mslot");
  const form = document.getElementById("ef");
  const refreshAuto = () => { const live = read(); form.querySelectorAll(".auto[data-src]").forEach((a) => (a.innerHTML = autoHtml(a.dataset.src, live))); };
  form.addEventListener("click", (ev) => { if (ev.target.matches("[data-fill-terrain]")) { fillTerrain(form); toast("Filled from the DEM. Save to keep."); } });
  const read = Forms.render(form, d.fields, e.content, ro, { onChange: () => { S.dirty = true; const b = document.getElementById("esave"); if (b) b.textContent = "Save*"; refreshAuto(); } });
  refreshAuto();
  // Element 4: fill the terrain fields from the DEM the first time, if they are still empty
  const c4 = e.content || {};
  if (d.code === "4" && !ro && S.terrain && S.terrain.unit && c4.elev_min == null && c4.elev_max == null && !c4.slope && !(c4.aspect || []).length) {
    fillTerrain(form); toast("Elevation, slope and aspect filled from the DEM. Save to keep.");
  }
  form.querySelectorAll(".component").forEach((c) => {
    const box = document.createElement("div"); c.appendChild(box);
    ({ prescription: panelRx, variants: panelVariants, signatures: panelSignatures, prep_tasks: panelPrepComponent })[c.dataset.component](box);
  });
  const st = document.getElementById("est"); if (st) st.value = e.status === "complete" ? "complete" : "draft";
  if (st) st.onchange = () => { S.dirty = true; };
  const save = async () => {
    const content = { ...Object.fromEntries(legacy), ...read() };
    await call(() => RX.api(`/api/plans/${S.plan.id}/elements/${d.code}`, { method: "PUT", body: { content, status: st.value } }));
    S.plan.elements[d.code] = { content, status: st.value, updated_at: new Date().toISOString(), updated_by: S.user.username };
    S.dirty = false; toast(`${d.code}. ${d.title}: saved`); renderNav(); renderMain();
  };
  const sv = document.getElementById("esave"); if (sv) sv.onclick = save;
  main.onkeydown = (ev) => { if ((ev.ctrlKey || ev.metaKey) && ev.key === "s" && sv) { ev.preventDefault(); save(); } };
  document.getElementById("ehist").onclick = async () => {
    const h = await call(() => RX.api(`/api/plans/${S.plan.id}/elements/${d.code}/history`));
    document.getElementById("hist").innerHTML = `<h4>Saved versions</h4>` + (h.map((r) => `<details><summary class="hint">${r.saved_at.slice(0, 16).replace("T", " ")} · ${esc(r.saved_by)} · ${r.status}</summary><pre class="hist">${esc(JSON.stringify(r.content, null, 1))}</pre></details>`).join("") || '<p class="hint">No saves yet.</p>');
  };
}

function renderBar() {
  const p = S.plan;
  const btn = (id, label, cls = "") => `<button class="btn small ${cls}" id="${id}">${label}</button>`;
  let actions = "";
  if (p.status === "draft" && can("planner")) actions += btn("to-review", "Submit for review");
  if (p.status === "review" && can("planner")) actions += btn("to-draft", "Back to draft");
  if (p.status === "review" && can("burn_boss")) actions += btn("approve", "Approve", "primary");
  if (["approved", "implemented", "closed"].includes(p.status) && can("planner") && !p.successor) actions += btn("amend", "Amend");
  if (p.successor) actions += `<a class="btn small" href="#plan/${p.successor.id}">Go to the amendment ›</a>`;
  document.getElementById("bar").innerHTML = `<a class="btn small" href="#">‹ Burn program</a>
    <h2>${esc(p.name)}</h2> ${p.demo ? '<span class="badge demo">DEMO</span>' : ""}<span class="badge ${p.status}">${p.status}</span>
    <span class="meta">v${p.version_no} · ${esc(p.complexity || "complexity —")} · ${esc(p.min_burn_boss || "")}${p.as_of ? " · data frozen " + p.as_of.slice(0, 16).replace("T", " ") : ""}</span>
    <span class="spacer"></span>${actions}
    <button type="button" class="btn small" id="dag-toggle" aria-pressed="false" title="Show or hide the planning workflow DAG">Workflow DAG</button>
    <a class="btn small" href="/maps#${p.id}" target="_blank" rel="noopener">Maps (11×17) ↗</a>
    <a class="btn small" href="/api/plans/${p.id}/export.gpkg" title="Download ArcGIS Pro GeoPackage (EPSG:3158)">Export .gpkg</a>
    <a class="btn small" href="/api/plans/${p.id}/export.docx">Export .docx</a>
    <a class="btn small" href="/m#${p.id}" target="_blank" rel="noopener">Mobile ↗</a>`;
  const on = (id, fn) => { const b = document.getElementById(id); if (b) b.onclick = fn; };
  on("dag-toggle", () => typeof PlanDAG !== "undefined" && PlanDAG.toggle());
  const status = (s) => async () => { await call(() => RX.api(`/api/plans/${p.id}/status`, { method: "POST", body: { status: s } })); showPlan(p.id); };
  on("to-review", status("review")); on("to-draft", status("draft"));
  on("approve", async () => { if (confirm("Approve this plan? It will be locked and the data it uses frozen as of now.")) status("approved")(); });
  on("amend", async () => {
    const note = prompt("What does the amendment change?"); if (!note) return;
    const r = await call(() => RX.api(`/api/plans/${p.id}/amend`, { method: "POST", body: { note } })); location.hash = `#plan/${r.id}`;
  });
}

// --- map ---------------------------------------------------------------------------------
function buildMap() {
  S.map = L.map("map", { zoomControl: true });
  const bm = RX.basemaps(); bm["Imagery"].addTo(S.map);
  S.landscape = {};
  const panel = L.control({ position: "topright" });
  panel.onAdd = () => {
    const wrap = L.DomUtil.create("div");
    const tb = L.DomUtil.create("button", "layer-toggle", wrap); tb.type = "button"; tb.textContent = "Layers ▾"; tb.setAttribute("aria-expanded", "false");
    const d = L.DomUtil.create("div", "layer-panel", wrap); d.hidden = true;
    tb.onclick = () => { d.hidden = !d.hidden; tb.setAttribute("aria-expanded", String(!d.hidden)); tb.textContent = d.hidden ? "Layers ▾" : "Layers ▴"; };
    L.DomEvent.disableClickPropagation(wrap); L.DomEvent.disableScrollPropagation(wrap);
    const utilLayers = S.layers
      .filter((l) => l.visible && l.name.startsWith("utilities."))
      .sort((a, b) => RX.UTIL_ORDER.indexOf(a.name) - RX.UTIL_ORDER.indexOf(b.name));
    const otherLayers = S.layers.filter((l) => l.visible && l.kind !== "raster" && !l.name.startsWith("utilities."));
    const utilBlock = utilLayers.length ? `<details class="util-sub"><summary>Utilities (APWA / CSA S250)</summary>${utilLayers.map((l) => {
      const col = (RX.UTIL_STYLE[l.name] || l.style || {}).color || "#555";
      return `<label><input type="checkbox" data-layer="${l.name}"> <span class="sw" style="background:${col};display:inline-block;width:10px;height:10px;border-radius:2px;margin-right:3px;vertical-align:middle"></span>${esc(l.title)}${RX.layerNote(l)}</label>`;
    }).join("")}<div class="hint" style="margin:2px 0 4px">Solid: overhead/above-ground · Dashed: underground · Dotted: abandoned</div></details>` : "";
    const hasInfra = otherLayers.some((l) => l.name === "infra.asset");
    const landscapeHtml = otherLayers.map((l) => {
      const row = `<label><input type="checkbox" data-layer="${l.name}"> ${esc(l.title)}${l.kind === "event" ? ' <span class="hint">(records)</span>' : ""}${RX.layerNote(l)}</label>`;
      return l.name === "infra.asset" ? row + utilBlock : row;
    }).join("") + (hasInfra ? "" : utilBlock);
    d.innerHTML = `<div class="sec">Basemap</div>${Object.keys(bm).map((k, i) => `<label><input type="radio" name="bm" value="${k}" ${i === 0 ? "checked" : ""}> ${k}</label>`).join("")}
      ${S.layers.some((l) => l.kind === "raster") ? `<div class="sec">Terrain</div>${S.layers.filter((l) => l.kind === "raster").map((l) => `<label><input type="checkbox" data-layer="${l.name}"> ${esc(l.title)}${RX.layerNote(l)}</label>`).join("")}` : ""}
      <div class="sec">Live weather</div>
      <label><input type="checkbox" id="livewx-cb"> Crew stations (WS90 · fwx)</label>
      <div class="sec">Landscape layers</div>
      ${landscapeHtml}
      <div class="sec">Show layers as on</div><input type="date" id="asof" aria-label="Show landscape layers as they were on this date">
      <div class="hint" style="margin-top:4px">Blank = current.</div>`;
    d.querySelectorAll('input[name="bm"]').forEach((r) => (r.onchange = () => { Object.values(bm).forEach((b) => S.map.removeLayer(b)); bm[r.value].addTo(S.map).bringToBack(); }));
    d.querySelectorAll("input[data-layer]").forEach((c) => (c.onchange = () => toggleLandscape(c.dataset.layer, c.checked)));
    d.querySelector("#livewx-cb").onchange = (e) => toggleLiveWx(e.target.checked);
    d.querySelector("#asof").onchange = (e) => { S.asOf = e.target.value; Object.keys(S.landscape).forEach((n) => toggleLandscape(n, true)); };
    return wrap;
  };
  panel.addTo(S.map);
  S.map.pm.setGlobalOptions({ snappable: true, snapDistance: 15 });
  S.map.on("pm:create", onDrawn);
  let _mvTimer = null;
  S.map.on("moveend", () => {
    const bboxLayers = Object.keys(S.landscape).filter((n) => n === "fuels.fuel_class" || n.startsWith("utilities."));
    if (!bboxLayers.length) return;
    clearTimeout(_mvTimer);
    _mvTimer = setTimeout(() => bboxLayers.forEach((n) => toggleLandscape(n, true)), 250);
  });
}

async function toggleLandscape(name, on) {
  if (S.landscape[name]) { S.map.removeLayer(S.landscape[name]); delete S.landscape[name]; }
  if (!on) return;
  const meta = S.layers.find((l) => l.name === name);
  if (meta.kind === "raster") { S.landscape[name] = RX.rasterLayer(meta).addTo(S.map); return; }
  const qs = [];
  if (S.asOf) qs.push(`on_ground=${S.asOf}T12:00:00Z`);
  if ((name === "fuels.fuel_class" || name.startsWith("utilities.")) && S.map) {
    const b = S.map.getBounds().pad(0.2);
    qs.push(`bbox=${b.getWest().toFixed(5)},${b.getSouth().toFixed(5)},${b.getEast().toFixed(5)},${b.getNorth().toFixed(5)}`);
  }
  const q = qs.length ? `?${qs.join("&")}` : "";
  const fc = await call(() => RX.api(`/api/layers/${name}${q}`));
  if (S.landscape[name]) { S.map.removeLayer(S.landscape[name]); delete S.landscape[name]; }
  S.landscape[name] = RX.landscapeLayer(meta, fc).addTo(S.map);
  if (S.planLayer) S.planLayer.bringToFront();
}

async function toggleLiveWx(on) {
  if (S._liveWxTimer) { clearInterval(S._liveWxTimer); S._liveWxTimer = null; }
  if (S.liveWxLayer) { S.map.removeLayer(S.liveWxLayer); S.liveWxLayer = null; }
  if (!on) return;
  const load = async () => {
    try {
      const data = await RX.api("/api/weather/live?src=CREW");
      if (S.liveWxLayer) S.map.removeLayer(S.liveWxLayer);
      S.liveWxLayer = RX.liveWxLayer(data).addTo(S.map);
    } catch (e) { toast(e.message, true); }
  };
  await load();
  S._liveWxTimer = setInterval(load, 60000);
}

function drawPlanFeatures() {
  if (S.planLayer) S.map.removeLayer(S.planLayer);
  S.planLayer = RX.featureLayer(S.featuresFC, (f, l) => { l.featureId = f.id; }).addTo(S.map);
}
function fitPlan() {
  const b = S.planLayer.getBounds();
  if (b.isValid()) S.map.fitBounds(b, { padding: [20, 20] }); else S.map.setView([49.75, -99.5], 11);
}

async function onDrawn(e) {
  const gj = e.layer.toGeoJSON().geometry; S.map.removeLayer(e.layer);
  if (S.mode === "program") return createBlock(gj);
  if (S.mode === "prep" && S.prepPending) { const fn = S.prepPending; S.prepPending = null; S.mode = "plan"; return fn(gj); }
  const kind = S.drawKind; S.drawKind = null;
  if (!kind) return;
  const subLabel = S.drawPointSubtype && RX.POINT_SUBTYPES[S.drawPointSubtype]
    ? RX.POINT_SUBTYPES[S.drawPointSubtype].label
    : (kind === "holding_line" && S.drawHoldType && RX.HOLD_TYPES[S.drawHoldType] ? RX.HOLD_TYPES[S.drawHoldType].label : RX.KINDS[kind].label);
  const label = prompt(`Label for this ${subLabel.toLowerCase()}`, "") ?? "";
  const props = {};
  let variant_id = null;
  if (kind === "firing_line") {
    if (S.drawUnitId) props.ignition_unit_id = S.drawUnitId;
    if (S.drawFireType) props.fire_type = S.drawFireType;
    if (S.drawSeq) props.seq = +S.drawSeq;
    if (S.drawWetline) props.paired_wetline = true;
    if (S.drawVariantId) variant_id = +S.drawVariantId;
  } else if (kind === "holding_line" && S.drawHoldType) {
    props.holding_type = S.drawHoldType;
  } else if (kind === "other" && S.drawPointSubtype) {
    props.subtype = S.drawPointSubtype;
  }
  S.drawUnitId = S.drawFireType = S.drawSeq = S.drawWetline = S.drawVariantId = S.drawHoldType = S.drawPointSubtype = null;
  await call(() => RX.api(`/api/plans/${S.plan.id}/features`, { method: "POST", body: { kind, label, variant_id, props, geom: gj } }));
  toast("Saved"); showPlan(S.plan.id);
}

// Map features
function panelFeatures(root) {
  const ro = locked() || !can("planner");
  const feats = S.featuresFC.features;
  const ignUnits = feats.filter((f) => f.properties.kind === "ignition_unit");
  const variants = S.plan.variants || [];
  const FIRE_TYPES = [
    ["blackline", "Blackline"],
    ["backing", "Backing fire"],
    ["flanking", "Flanking"],
    ["strip_head", "Strip head"],
    ["spot_grid", "Spot / grid"],
    ["head", "Head fire"],
  ];
  const HOLD_TYPES = Object.entries(RX.HOLD_TYPES).map(([k, v]) => [k, v.label]);
  const PT_SUBTYPES = [["", "Other point"], ...Object.entries(RX.POINT_SUBTYPES).map(([k, v]) => [k, v.label])];
  const DRAW_CHOICES = [
    ["Burn & ignition", [
      ["burn_unit", "Burn unit"],
      ["ignition_unit", "Ignition unit"],
      ["firing_line", "Firing line"],
      ["anchor_point", "Anchor point"],
      ["test_fire_site", "Test fire site"],
    ]],
    ["Holding & water equipment", [
      ["holding_line:fireguard", "Holding line — Fireguard / road"],
      ["holding_line:wetline", "Wet line"],
      ["holding_line:hose_line", "Hose line"],
      ["holding_line:sprinkler_line", "Sprinkler line"],
      ["holding_line:natural", "Natural barrier"],
      ["other:pump", "Pump"],
      ["other:water_bladder", "Water bladder / pumpkin"],
      ["other:engine_staging", "Engine / tender staging"],
    ]],
    ["Contingency & safety", [
      ["contingency_area", "Contingency area"],
      ["contingency_line", "Contingency line"],
      ["trigger_point", "Trigger point"],
      ["escape_route", "Escape route"],
      ["safety_zone", "Safety zone"],
      ["drop_point", "Drop point / ICP"],
      ["lookout", "Lookout"],
      ["other", "Other point"],
    ]],
  ];
  const iuOpts = (selId) => `<option value="">— Unit —</option>` + ignUnits.map((u, idx) =>
    `<option value="${u.id}" ${String(selId || "") === String(u.id) ? "selected" : ""}>${esc(u.properties.label || `Unit ${idx + 1}`)}</option>`
  ).join("");
  const varOpts = (selId) => `<option value="">All winds</option>` + variants.map((v) =>
    `<option value="${v.id}" ${String(selId || "") === String(v.id) ? "selected" : ""}>${esc(v.name)} (${v.wind_dir_min}–${v.wind_dir_max}°)</option>`
  ).join("");
  const ftOpts = (sel) => FIRE_TYPES.map(([k, l]) => `<option value="${k}" ${sel === k ? "selected" : ""}>${l}</option>`).join("");
  const htOpts = (sel) => HOLD_TYPES.map(([k, l]) => `<option value="${k}" ${(sel || "fireguard") === k ? "selected" : ""}>${l}</option>`).join("");
  const ptOpts = (sel) => PT_SUBTYPES.map(([k, l]) => `<option value="${k}" ${(sel || "") === k ? "selected" : ""}>${l}</option>`).join("");
  const nextSeq = feats.filter((f) => f.properties.kind === "firing_line").length + 1;

  root.insertAdjacentHTML("beforeend", `${ro ? "" : `<div class="row-actions"><select id="nk" aria-label="Feature type">${DRAW_CHOICES.map(([grp, items]) =>
      `<optgroup label="${esc(grp)}">${items.map(([k, l]) => `<option value="${k}">${esc(l)}</option>`).join("")}</optgroup>`
    ).join("")}</select>
      <button class="btn primary" id="draw">Draw on map</button></div>
      <div class="feat-draw-opts" id="nk-fl-opts" hidden>
        ${ignUnits.length ? `<select id="nk-iu" aria-label="Ignition unit">${iuOpts("")}</select>` : ""}
        <input id="nk-seq" type="number" min="1" max="99" value="${nextSeq}" title="Ignition sequence #" aria-label="Sequence #" style="width:58px">
        <select id="nk-ft" aria-label="Firing pattern">${ftOpts("blackline")}</select>
        ${variants.length ? `<select id="nk-var" aria-label="Wind variant">${varOpts("")}</select>` : ""}
        <label class="chipbox" style="padding:3px 8px;font-size:12px"><input type="checkbox" id="nk-wet"><span>Pair wetline</span></label>
      </div>
      <p class="hint">Pick a type, then click on the map to draw it. Lines and polygons finish on the first or last point.</p>`}
    ${Object.keys(RX.KINDS).map((k) => {
      let fs = feats.filter((f) => f.properties.kind === k); if (!fs.length) return "";
      if (k === "firing_line") fs = [...fs].sort((a, b) => (+((a.properties.props || {}).seq || 999)) - (+((b.properties.props || {}).seq || 999)));
      const heading = k === "other" ? "Holding equipment & other points" : RX.KINDS[k].label;
      return `<h4>${heading}</h4>` + fs.map((f) => {
        const pr = f.properties.props || {};
        const flMeta = k === "firing_line" ? `<div class="feat-meta">
          <input type="number" min="1" max="99" class="feat-seq" data-act="fl-seq" value="${pr.seq || ""}" placeholder="#" title="Ignition sequence #" ${ro ? "disabled" : ""}>
          <select class="feat-iu" data-act="fl-type" aria-label="Firing pattern" ${ro ? "disabled" : ""}>${ftOpts(pr.fire_type || "strip_head")}</select>
          ${ignUnits.length ? `<select class="feat-iu" data-act="link-iu" aria-label="Ignition unit" ${ro ? "disabled" : ""}>${iuOpts(pr.ignition_unit_id || "")}</select>` : ""}
          ${variants.length ? `<select class="feat-iu" data-act="fl-var" aria-label="Wind variant" ${ro ? "disabled" : ""}>${varOpts(f.properties.variant_id || "")}</select>` : ""}
          <label class="feat-wet" title="Pair a wetline along this ignition line"><input type="checkbox" data-act="fl-wet" ${pr.paired_wetline ? "checked" : ""} ${ro ? "disabled" : ""}> Wetline</label>
        </div>` : "";
        const hlMeta = k === "holding_line" ? `<select class="feat-iu" data-act="hl-type" aria-label="Holding type" ${ro ? "disabled" : ""}>${htOpts(pr.holding_type)}</select>` : "";
        const ptMeta = k === "other" ? `<select class="feat-iu" data-act="pt-sub" aria-label="Equipment type" ${ro ? "disabled" : ""}>${ptOpts(pr.subtype)}</select>` : "";
        const swCol = k === "holding_line"
          ? (RX.HOLD_TYPES[pr.holding_type] || RX.HOLD_TYPES.fireguard).color
          : (k === "other" && pr.subtype && RX.POINT_SUBTYPES[pr.subtype] ? RX.POINT_SUBTYPES[pr.subtype].color : RX.KINDS[k].color);
        return `<div class="feat-wrap" data-id="${f.id}"><div class="feat" data-id="${f.id}"><span class="sw" style="background:${swCol}"></span>
        <span class="lbl">${esc(f.properties.label || "—")}</span>${hlMeta}${ptMeta}<span class="m">${f.properties.area_ha ? f.properties.area_ha + " ha" : f.properties.length_m ? Math.round(f.properties.length_m) + " m" : ""}</span>
        <button class="btn small" data-act="zoom">Zoom</button>${ro ? "" : `<button class="btn small" data-act="edit">Edit shape</button><button class="btn small danger" data-act="del" aria-label="Delete">✕</button>`}</div>${flMeta}</div>`;
      }).join("");
    }).join("")}`);
  const nk = document.getElementById("nk");
  const flOpts = document.getElementById("nk-fl-opts");
  if (nk) {
    const syncOpts = () => { if (flOpts) flOpts.hidden = nk.value !== "firing_line"; };
    nk.onchange = syncOpts;
    syncOpts();
  }
  const draw = document.getElementById("draw");
  if (draw) draw.onclick = () => {
    const [baseKind, sub] = nk.value.split(":");
    S.drawKind = baseKind;
    S.drawUnitId = (document.getElementById("nk-iu") || {}).value || null;
    S.drawFireType = (document.getElementById("nk-ft") || {}).value || "blackline";
    S.drawSeq = (document.getElementById("nk-seq") || {}).value || null;
    S.drawWetline = !!(document.getElementById("nk-wet") || {}).checked;
    S.drawVariantId = (document.getElementById("nk-var") || {}).value || null;
    S.drawHoldType = baseKind === "holding_line" ? (sub || "fireguard") : null;
    S.drawPointSubtype = baseKind === "other" ? (sub || null) : null;
    const shape = RX.KINDS[S.drawKind].draw;
    S.map.pm.enableDraw(shape, { continueDrawing: false });
    const lbl = nk.options[nk.selectedIndex]?.textContent || RX.KINDS[S.drawKind].label;
    toast(`Drawing ${lbl.toLowerCase()}. Esc cancels.`);
  };
  const saveFeatMeta = async (el, patch) => {
    const id = el.closest("[data-id]").dataset.id;
    const feat = feats.find((x) => String(x.id) === String(id));
    const props = { ...((feat && feat.properties && feat.properties.props) || {}), ...(patch.props || {}) };
    Object.keys(props).forEach((k) => { if (props[k] === null || props[k] === "" || props[k] === false) delete props[k]; });
    const body = { props };
    if ("variant_id" in patch) body.variant_id = patch.variant_id ? +patch.variant_id : null;
    await call(() => RX.api(`/api/plans/${S.plan.id}/features/${id}`, { method: "PUT", body }));
    if (feat) {
      feat.properties.props = props;
      if ("variant_id" in patch) feat.properties.variant_id = body.variant_id;
    }
    drawPlanFeatures();
    toast("Updated");
  };
  root.querySelectorAll('[data-act="link-iu"]').forEach((el) => (el.onchange = () => saveFeatMeta(el, { props: { ignition_unit_id: el.value || null } })));
  root.querySelectorAll('[data-act="fl-type"]').forEach((el) => (el.onchange = () => saveFeatMeta(el, { props: { fire_type: el.value } })));
  root.querySelectorAll('[data-act="fl-seq"]').forEach((el) => (el.onchange = () => saveFeatMeta(el, { props: { seq: el.value ? +el.value : null } })));
  root.querySelectorAll('[data-act="fl-wet"]').forEach((el) => (el.onchange = () => saveFeatMeta(el, { props: { paired_wetline: el.checked } })));
  root.querySelectorAll('[data-act="fl-var"]').forEach((el) => (el.onchange = () => saveFeatMeta(el, { variant_id: el.value || null })));
  root.querySelectorAll('[data-act="hl-type"]').forEach((el) => (el.onchange = () => saveFeatMeta(el, { props: { holding_type: el.value } })));
  root.querySelectorAll('[data-act="pt-sub"]').forEach((el) => (el.onchange = () => saveFeatMeta(el, { props: { subtype: el.value || null } })));
  root.querySelectorAll(".feat button").forEach((b) => (b.onclick = async () => {
    const id = b.closest(".feat").dataset.id;
    const layer = S.planLayer.getLayers().find((l) => l.featureId === id);
    if (b.dataset.act === "zoom") { layer.getBounds ? S.map.fitBounds(layer.getBounds(), { maxZoom: 16 }) : S.map.setView(layer.getLatLng(), 16); layer.openTooltip(); }
    if (b.dataset.act === "del" && confirm("Delete this feature?")) {
      await call(() => RX.api(`/api/plans/${S.plan.id}/features/${id}`, { method: "DELETE" })); showPlan(S.plan.id);
    }
    if (b.dataset.act === "edit") {
      if (layer.pm.enabled()) {
        layer.pm.disable();
        await call(() => RX.api(`/api/plans/${S.plan.id}/features/${id}`, { method: "PUT", body: { geom: layer.toGeoJSON().geometry } }));
        toast("Shape saved"); showPlan(S.plan.id);
      } else { layer.pm.enable({ snappable: true }); b.textContent = "Save shape"; b.classList.add("primary"); }
    }
  }));
}

// Values & fuels (overlay)
function panelValues(root) {
  const ov = S.overlay;
  const by = {};
  ov.features.forEach((f) => { const k = f.properties.layer; (by[k] = by[k] || []).push(f); });
  const title = (n) => (S.layers.find((l) => l.name === n) || {}).title || n;
  root.insertAdjacentHTML("beforeend", `<p class="hint">What the database holds inside the burn unit and the contingency area
    ${ov.as_of ? `as known when the plan was approved (${ov.as_of.slice(0, 16).replace("T", " ")})` : "right now (draft plans follow the live layers)"}.</p>
    <h4>Fuel classes</h4><table class="grid"><thead><tr><th>Class</th><th class="num">Burn unit ha</th><th class="num">Contingency ha</th></tr></thead>
    <tbody>${ov.fuels.map((f) => `<tr><td>${esc(f.fuel_class)}</td><td class="num">${f.unit_ha ?? 0}</td><td class="num">${f.contingency_ha ?? 0}</td></tr>`).join("") || '<tr><td colspan="3" class="hint">No fuel data under the unit.</td></tr>'}</tbody></table>
    ${Object.entries(by).filter(([k]) => k !== "fuels.fuel_class").map(([k, fs]) => {
      const ucol = (RX.UTIL_STYLE[k] || {}).color;
      const sw = ucol ? `<span class="sw" style="background:${ucol};display:inline-block;width:10px;height:10px;border-radius:2px;margin-right:5px;vertical-align:middle"></span>` : "";
      return `<h4>${sw}${esc(title(k))} <span class="hint">(${fs.length})</span></h4>` + fs.map((f, i) => {
        const p = f.properties; const name = p.name || p.species || p.grid_id || p.kind || "—";
        const extra = k.startsWith("utilities.")
          ? [p.placement ? p.placement.replace(/_/g, " ") : "", p.status === "abandoned" ? "abandoned" : "", p.vulnerability || ""].filter(Boolean).join(" · ")
          : (p.vulnerability || p.sensitivity || p.condition || p.status || p.guard_type || "");
        return `<div class="feat"><span class="lbl">${esc(name)}${p.grid_id && p.species ? " · " + esc(p.grid_id) : ""}</span><span class="m">${esc(extra)}</span>
          <span class="badge ${p.zone === "unit" ? "review" : "draft"}">${p.zone}</span><button class="btn small" data-k="${k}" data-i="${i}">Show</button></div>`;
      }).join("");
    }).join("")}`);
  root.querySelectorAll("button[data-k]").forEach((b) => (b.onclick = () => {
    const f = by[b.dataset.k][+b.dataset.i];
    const l = L.geoJSON(f, { style: { color: "#00e5ff", weight: 4, fillOpacity: 0.1 }, pointToLayer: (_, ll) => L.circleMarker(ll, { radius: 10, color: "#00e5ff", weight: 4 }) }).addTo(S.map);
    S.map.fitBounds(l.getBounds(), { maxZoom: 15 }); setTimeout(() => S.map.removeLayer(l), 4000);
  }));
}

// Prescription
function panelRx(root) {
  const ro = locked() || !can("planner");
  const rows = S.plan.prescription.length ? S.plan.prescription : [];
  root.insertAdjacentHTML("beforeend", `<p class="hint">Limits checked against burn-day forecasts. Leave a side blank for a one-sided limit.</p>
    <table class="grid" id="rxt"><thead><tr><th>Parameter</th><th>Low</th><th>High</th><th>Note</th>${ro ? "" : "<th></th>"}</tr></thead><tbody>
    ${rows.map((r) => rxRow(r, ro)).join("")}</tbody></table>
    ${ro ? "" : `<div class="row-actions"><button class="btn small" id="rxadd">Add parameter</button><button class="btn primary" id="rxsave">Save prescription</button></div>`}`);
  if (ro) return;
  document.getElementById("rxadd").onclick = () => document.querySelector("#rxt tbody").insertAdjacentHTML("beforeend", rxRow({}, false));
  root.addEventListener("click", (e) => { if (e.target.dataset.del) e.target.closest("tr").remove(); });
  document.getElementById("rxsave").onclick = async () => {
    const body = [...document.querySelectorAll("#rxt tbody tr")].map((tr) => {
      const v = (n) => tr.querySelector(`[name=${n}]`).value; const num = (n) => (v(n) === "" ? null : +v(n));
      return { param: v("param"), low: num("low"), high: num("high"), note: v("note") };
    });
    await call(() => RX.api(`/api/plans/${S.plan.id}/prescription`, { method: "PUT", body })); toast("Prescription saved"); showPlan(S.plan.id);
  };
}
function rxRow(r, ro) {
  const dis = ro ? "disabled" : "";
  return `<tr><td><select name="param" ${dis}>${Object.entries(RX.PARAMS).map(([k, l]) => `<option value="${k}" ${r.param === k ? "selected" : ""}>${l}</option>`).join("")}</select></td>
    <td><input name="low" type="number" step="any" value="${r.low ?? ""}" ${dis}></td><td><input name="high" type="number" step="any" value="${r.high ?? ""}" ${dis}></td>
    <td><input name="note" value="${esc(r.note || "")}" ${dis}></td>${ro ? "" : '<td><button class="btn small danger" data-del="1" aria-label="Remove">✕</button></td>'}</tr>`;
}

// Ignition variants + Firing line sequencer (Element 15)
function panelVariants(root) {
  const ro = locked() || !can("planner");
  const feats = (S.featuresFC && S.featuresFC.features) || [];
  const ignUnits = feats.filter((f) => f.properties.kind === "ignition_unit");
  const variants = S.plan.variants || [];
  const FIRE_TYPES = [
    ["blackline", "Blackline"],
    ["backing", "Backing fire"],
    ["flanking", "Flanking"],
    ["strip_head", "Strip head"],
    ["spot_grid", "Spot / grid"],
    ["head", "Head fire"],
  ];

  root.innerHTML = `<div id="fl-seq-box"></div>
    <h4 style="margin-top:14px">Wind-direction ignition variants</h4>
    <p class="hint">Pre-approved ignition plans by wind direction (the direction the wind comes from).
    On a burn day the forecast picks the variant; a wind outside every variant is a NO-GO until the plan is amended.</p>
    ${variants.map((v) => variantForm(v, ro)).join("")}${ro ? "" : variantForm({ name: "", wind_dir_min: "", wind_dir_max: "", description: "", firing_sequence: [] }, false, true)}`;

  // Firing line sequencer
  const seqBox = root.querySelector("#fl-seq-box");
  let filterIu = "";
  const renderSequencer = () => {
    const allLines = feats.filter((f) => f.properties.kind === "firing_line");
    if (!allLines.length) {
      seqBox.innerHTML = `<h4 style="margin-top:0">Firing line sequence</h4>
        <p class="hint">No firing lines drawn on the map yet. Draw firing lines in <b>Map features</b>, then sequence them here.</p>`;
      return;
    }
    const filtered = allLines
      .filter((f) => !filterIu || String((f.properties.props || {}).ignition_unit_id || "") === String(filterIu))
      .sort((a, b) => {
        const sa = +((a.properties.props || {}).seq || 999);
        const sb = +((b.properties.props || {}).seq || 999);
        if (sa !== sb) return sa - sb;
        return String(a.properties.label || "").localeCompare(String(b.properties.label || ""));
      });

    const iuOpts = (selId) => `<option value="">— Unit —</option>` + ignUnits.map((u, idx) =>
      `<option value="${u.id}" ${String(selId || "") === String(u.id) ? "selected" : ""}>${esc(u.properties.label || `Unit ${idx + 1}`)}</option>`
    ).join("");
    const varOpts = (selId) => `<option value="">All winds</option>` + variants.map((v) =>
      `<option value="${v.id}" ${String(selId || "") === String(v.id) ? "selected" : ""}>${esc(v.name)} (${v.wind_dir_min}–${v.wind_dir_max}°)</option>`
    ).join("");
    const ftOpts = (sel) => FIRE_TYPES.map(([k, l]) => `<option value="${k}" ${sel === k ? "selected" : ""}>${l}</option>`).join("");

    seqBox.innerHTML = `<div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:6px">
        <h4 style="margin:0">Firing line sequence (${filtered.length})</h4>
        <span class="spacer"></span>
        ${ignUnits.length ? `<select id="fl-iu-filter" aria-label="Filter by ignition unit" style="width:auto;padding:3px 7px;font-size:12.5px">
          <option value="">All ignition units</option>
          ${ignUnits.map((u, idx) => `<option value="${u.id}" ${String(filterIu) === String(u.id) ? "selected" : ""}>${esc(u.properties.label || `Unit ${idx + 1}`)}</option>`).join("")}
        </select>` : ""}
      </div>
      <p class="hint" style="margin:0 0 8px">Use ↑ / ↓ to order ignition lines (blacklines first, then strip headfires). Order updates the 11×17 maps and .gpkg export.</p>
      <div class="fl-seq-list">
        ${filtered.map((f, i) => {
          const pr = f.properties.props || {};
          const seqNum = pr.seq || (i + 1);
          return `<div class="fl-seq-row" data-id="${f.id}">
            <span class="fl-seq-badge">${seqNum}</span>
            ${ro ? "" : `<span class="fl-seq-mv">
              <button type="button" class="btn small" data-mv="-1" ${i === 0 ? "disabled" : ""} title="Move up">↑</button>
              <button type="button" class="btn small" data-mv="1" ${i === filtered.length - 1 ? "disabled" : ""} title="Move down">↓</button>
            </span>`}
            <span class="fl-seq-lbl"><b>${esc(f.properties.label || `Line ${i + 1}`)}</b> <span class="hint">${f.properties.length_m ? Math.round(f.properties.length_m) + " m" : ""}</span></span>
            <select data-fl="fire_type" aria-label="Pattern" ${ro ? "disabled" : ""}>${ftOpts(pr.fire_type || "strip_head")}</select>
            ${ignUnits.length ? `<select data-fl="ignition_unit_id" aria-label="Ignition unit" ${ro ? "disabled" : ""}>${iuOpts(pr.ignition_unit_id || "")}</select>` : ""}
            ${variants.length ? `<select data-fl="variant_id" aria-label="Wind variant" ${ro ? "disabled" : ""}>${varOpts(f.properties.variant_id || "")}</select>` : ""}
            <label class="feat-wet"><input type="checkbox" data-fl="paired_wetline" ${pr.paired_wetline ? "checked" : ""} ${ro ? "disabled" : ""}> Wetline</label>
            <button type="button" class="btn small" data-zoom="${f.id}">Zoom</button>
          </div>`;
        }).join("")}
      </div>`;

    const flt = seqBox.querySelector("#fl-iu-filter");
    if (flt) flt.onchange = () => { filterIu = flt.value; renderSequencer(); };

    seqBox.querySelectorAll("button[data-zoom]").forEach((b) => (b.onclick = () => {
      const layer = S.planLayer && S.planLayer.getLayers().find((l) => String(l.featureId) === String(b.dataset.zoom));
      if (layer && layer.getBounds) { S.map.fitBounds(layer.getBounds(), { maxZoom: 16 }); layer.openTooltip(); }
    }));

    seqBox.querySelectorAll("button[data-mv]").forEach((b) => (b.onclick = async () => {
      const id = b.closest(".fl-seq-row").dataset.id;
      const idx = filtered.findIndex((x) => String(x.id) === String(id));
      const target = idx + (+b.dataset.mv);
      if (idx < 0 || target < 0 || target >= filtered.length) return;
      const reordered = [...filtered];
      const [moved] = reordered.splice(idx, 1);
      reordered.splice(target, 0, moved);
      // Persist sequential numbers 1..N for the reordered lines
      await Promise.all(reordered.map((f, pos) => {
        const props = { ...(f.properties.props || {}), seq: pos + 1 };
        f.properties.props = props;
        return call(() => RX.api(`/api/plans/${S.plan.id}/features/${f.id}`, { method: "PUT", body: { props } }));
      }));
      drawPlanFeatures();
      renderSequencer();
      toast("Firing sequence updated");
    }));

    seqBox.querySelectorAll("[data-fl]").forEach((el) => (el.onchange = async () => {
      const id = el.closest(".fl-seq-row").dataset.id;
      const feat = feats.find((x) => String(x.id) === String(id));
      if (!feat) return;
      const field = el.dataset.fl;
      const props = { ...(feat.properties.props || {}) };
      const body = { props };
      if (field === "variant_id") {
        body.variant_id = el.value ? +el.value : null;
      } else if (field === "paired_wetline") {
        if (el.checked) props.paired_wetline = true; else delete props.paired_wetline;
      } else {
        if (el.value) props[field] = el.value; else delete props[field];
      }
      await call(() => RX.api(`/api/plans/${S.plan.id}/features/${id}`, { method: "PUT", body }));
      feat.properties.props = props;
      if (field === "variant_id") feat.properties.variant_id = body.variant_id;
      drawPlanFeatures();
      toast("Updated");
    }));
  };
  renderSequencer();

  root.querySelectorAll("form.variant").forEach((f) => (f.onsubmit = async (e) => {
    e.preventDefault();
    const body = { name: f.vname.value, wind_dir_min: +f.dmin.value, wind_dir_max: +f.dmax.value, description: f.desc.value,
      firing_sequence: f.steps.value.split("\n").map((s) => s.trim()).filter(Boolean).map((step) => ({ step })) };
    const id = f.dataset.id;
    await call(() => RX.api(id ? `/api/plans/${S.plan.id}/variants/${id}` : `/api/plans/${S.plan.id}/variants`, { method: id ? "PUT" : "POST", body }));
    toast("Variant saved"); showPlan(S.plan.id);
  }));
  root.querySelectorAll("button[data-vdel]").forEach((b) => (b.onclick = async () => {
    if (!confirm("Delete this variant?")) return;
    await call(() => RX.api(`/api/plans/${S.plan.id}/variants/${b.dataset.vdel}`, { method: "DELETE" })); showPlan(S.plan.id);
  }));
}
function variantForm(v, ro, isNew) {
  const dis = ro ? "disabled" : "";
  return `<form class="variant" data-id="${v.id || ""}" style="border:1px solid var(--line);border-radius:8px;padding:10px 12px;margin-bottom:12px">
    <h4 style="margin-top:0">${isNew ? "Add a variant" : esc(v.name)}</h4>
    <div class="field"><label>Name</label><input name="vname" value="${esc(v.name)}" required ${dis}></div>
    <div style="display:flex;gap:10px"><div class="field" style="flex:1"><label>Wind from (°)</label><input name="dmin" type="number" min="0" max="360" value="${v.wind_dir_min}" required ${dis}></div>
    <div class="field" style="flex:1"><label>to (°)</label><input name="dmax" type="number" min="0" max="360" value="${v.wind_dir_max}" required ${dis}></div></div>
    <div class="field"><label>Description</label><input name="desc" value="${esc(v.description || "")}" ${dis}></div>
    <div class="field"><label>Firing sequence (one step per line)</label><textarea name="steps" ${dis}>${esc((v.firing_sequence || []).map((s) => s.step).join("\n"))}</textarea></div>
    ${ro ? "" : `<div class="row-actions"><button class="btn primary">${isNew ? "Add variant" : "Save"}</button>${isNew ? "" : `<button type="button" class="btn small danger" data-vdel="${v.id}">Delete</button>`}</div>`}</form>`;
}

// Site visits (recorded on the mobile view)
const VKIND = { pre_burn_recce: "Pre-burn recce", burn_day: "Burn day", post_burn: "Post-burn", monitoring: "Monitoring", fuel_survey: "Fuel survey", other: "Other" };
const RSTYLE = { note: ["#1f6fb2", "N"], photo: ["#455a64", "P"], fuel_plot: ["#7a8b3a", "F"], check: ["#2e7d32", "✓"], hazard: ["#b3261e", "!"] };
async function panelVisits(root) {
  if (!S.recce) S.recce = await call(() => RX.api("/api/field/recce-items"));
  const vs = await call(() => RX.api(`/api/visits?plan_id=${S.plan.id}`));
  root.insertAdjacentHTML("beforeend", `<p class="hint">Site visits are recorded in the field on the mobile view (Site visit tab): recce checks, photos, hazards and fuel plots.
    Fuel plots with a position are also added to the fuels database.</p>
    ${vs.map((v) => `<div class="feat"><span class="lbl"><b>${VKIND[v.kind] || v.kind}</b> · ${v.started_at.slice(0, 16).replace("T", " ")}<br>
      <span class="hint">${v.crew ? esc(v.crew) + " · " : ""}${v.n_records} record${v.n_records === 1 ? "" : "s"} · ${v.n_photos} photo${v.n_photos === 1 ? "" : "s"}${v.n_issues ? ` · <b style="color:var(--bad)">${v.n_issues} issue${v.n_issues > 1 ? "s" : ""}</b>` : ""}</span></span>
      <button class="btn small" data-v="${v.id}">Open</button></div>`).join("") || '<p class="hint">No visits yet.</p>'}<div id="vview"></div>`);
  root.querySelectorAll("button[data-v]").forEach((b) => (b.onclick = () => openVisit(b.dataset.v)));
}
async function openVisit(id) {
  const { visit: v, records } = await call(() => RX.api(`/api/visits/${id}`));
  if (S.visitLayer) S.map.removeLayer(S.visitLayer);
  S.visitLayer = L.geoJSON(records, { pointToLayer: (f, ll) => {
    const p = f.properties, [c, sym] = RSTYLE[p.kind] || ["#555", "•"];
    return L.marker(ll, { icon: L.divIcon({ className: "rx-pt", html: `<span style="background:${p.status === "issue" ? "#b3261e" : c}">${sym}</span>`, iconSize: null }) });
  }, onEachFeature: (f, l) => { const p = f.properties; l.bindPopup(`<b>${esc(recLabel(p))}</b><br>${esc(p.text || "")}${p.media.map((m) => `<br><a href="/api/media/${m.id}" target="_blank"><img src="/api/media/${m.id}?size=thumb" style="width:160px;margin-top:4px" alt=""></a>${m.heading != null ? `<br><span style="color:#666">facing ${Math.round(m.heading)}° ${RX.compassName(m.heading)}</span>` : ""}`).join("")}`); } }).addTo(S.map);
  // photo directions: a wedge per photo showing what it looks at
  records.features.forEach((f) => { if (!f.geometry) return; const [lon, lat] = f.geometry.coordinates;
    f.properties.media.filter((m) => m.heading != null).forEach((m) => RX.fovWedge(lat, lon, m.heading, m.fov || 60)
      .bindPopup(`<a href="/api/media/${m.id}" target="_blank"><img src="/api/media/${m.id}?size=thumb" style="width:200px" alt="Photo facing ${Math.round(m.heading)}°"></a><br>facing ${Math.round(m.heading)}° ${RX.compassName(m.heading)}`)
      .addTo(S.visitLayer)); });
  const recs = records.features.map((f) => f.properties);
  const plots = recs.filter((r) => r.kind === "fuel_plot");
  document.getElementById("vview").innerHTML = `<h4>${VKIND[v.kind] || v.kind} · ${v.started_at.slice(0, 10)}</h4>
    <div class="hint">${esc(v.crew || "")}${v.weather ? " · " + esc(v.weather) : ""}${v.ended_at ? " · ended " + v.ended_at.slice(11, 16) : " · in progress"}</div>
    ${v.notes ? `<p>${esc(v.notes)}</p>` : ""}
    ${recs.some((r) => r.status === "issue") ? `<h4 style="color:var(--bad)">Issues</h4>` + recs.filter((r) => r.status === "issue").map(recRow).join("") : ""}
    ${plots.length ? `<h4>Fuel plots</h4><table class="grid"><thead><tr><th>Plot</th><th>Class</th><th class="num">kg/m²</th><th class="num">Curing</th><th class="num">Height</th><th>Method</th></tr></thead><tbody>
      ${plots.map((r) => `<tr><td>${esc(r.data.plot_code || "")}</td><td>${esc(r.data.fuel_class || "")}</td><td class="num">${r.data.load_kg_m2 ?? "—"}</td><td class="num">${r.data.curing_pct ?? "—"}</td><td class="num">${r.data.height_cm ?? "—"}</td><td>${esc(r.data.method || "")}</td></tr>`).join("")}</tbody></table>` : ""}
    <h4>All records</h4>${recs.map(recRow).join("")}
    ${can("planner") && !locked() ? `<div class="row-actions"><button class="btn small" id="v2e9">Copy issues into Element 9 (pre-burn considerations)</button></div>` : ""}`;
  document.querySelectorAll("#vview [data-zoom]").forEach((b) => (b.onclick = () => { const l = S.visitLayer.getLayers().find((x) => x.feature.id === b.dataset.zoom); if (l) { S.map.setView(l.getLatLng(), 17); l.openPopup(); } }));
  const e9 = document.getElementById("v2e9");
  if (e9) e9.onclick = async () => {
    const cur = (S.plan.elements["9"] || { content: {} }).content;
    const lines = recs.filter((r) => r.status === "issue").map((r) => `- ${recLabel(r)}: ${r.text || ""}`).join("\n");
    if (!lines) return toast("No issues to copy");
    const content = { ...cur, onsite: ((cur.onsite || "") + `\n\nFrom the ${VKIND[v.kind] || v.kind} on ${v.started_at.slice(0, 10)}:\n` + lines).trim() };
    await call(() => RX.api(`/api/plans/${S.plan.id}/elements/9`, { method: "PUT", body: { content, status: "draft" } }));
    S.plan.elements["9"] = { content, status: "draft" }; toast("Added to Element 9");
  };
  const b = S.visitLayer.getBounds(); if (b.isValid()) S.map.fitBounds(b.pad(0.3), { maxZoom: 16 });
}
const recLabel = (p) => p.kind === "check" ? `${((S.recce || []).find((i) => i.key === p.item)?.label || p.item).split(":")[0]} · ${p.status}` : p.kind === "fuel_plot" ? `Fuel plot ${p.data.plot_code || ""}` : p.kind === "hazard" ? `Hazard: ${p.item}` : p.kind;
const recRow = (r) => `<div class="feat"><span class="lbl"><b>${esc(recLabel(r))}</b> <span class="m">${r.observed_at.slice(11, 16)} · ${esc(r.created_by || "")}</span>${r.text ? `<br>${esc(r.text)}` : ""}
  ${r.media.length ? `<div style="display:flex;gap:4px;flex-wrap:wrap;margin-top:4px">${r.media.map((m) => `<a href="/api/media/${m.id}" target="_blank" title="${m.heading != null ? "facing " + Math.round(m.heading) + "° " + RX.compassName(m.heading) : "direction not recorded"}"><img src="/api/media/${m.id}?size=thumb" style="width:64px;height:64px;object-fit:cover;border-radius:4px" alt="Photo${m.heading != null ? " facing " + RX.compassName(m.heading) : ""}"></a>`).join("")}</div>` : ""}</span>
  <button class="btn small" data-zoom="${r.id}">Map</button></div>`;

// Burn days
const CHECKLIST = [["permits", "Permits and notifications complete"], ["prep", "Pre-burn preparation (lines, wet lines, mowing) complete"],
  ["weather", "Spot / burn-morning forecast obtained and within prescription"], ["prescription", "On-site weather within prescription"],
  ["smoke", "Smoke specifications can be met"], ["personnel", "Required personnel and equipment on site"],
  ["contingency", "Contingency resources available and staged"], ["briefing", "Briefing completed"], ["range", "Range Control clearance received"]];
function panelBurn(root) {
  const p = S.plan;
  const canAdd = ["approved", "implemented"].includes(p.status) && can("planner");
  root.insertAdjacentHTML("beforeend", `<p class="hint">Burn days are added to approved plans. Each one freezes the forecast it was decided on and records the go / no-go.</p>
    ${canAdd ? `<div class="row-actions"><input type="date" id="bdd" aria-label="Burn date"><button class="btn primary" id="bdadd">Add burn day</button></div>` : ""}
    <div id="bdl">${p.burn_days.map((b) => `<div class="feat"><span class="lbl"><b>${b.burn_date}</b></span><span class="badge ${b.decision === "go" ? "approved" : b.decision === "no_go" ? "cancelled" : "draft"}">${b.decision.replace("_", "-")}</span>
      <button class="btn small" data-bd="${b.id}">Open</button></div>`).join("") || '<p class="hint">None yet.</p>'}</div><div id="bdv"></div>`);
  const add = document.getElementById("bdadd");
  if (add) add.onclick = async () => {
    const d = document.getElementById("bdd").value; if (!d) return toast("Pick a date", true);
    await call(() => RX.api(`/api/plans/${p.id}/burn-days`, { method: "POST", body: { burn_date: d } })); showPlan(p.id);
  };
  root.querySelectorAll("button[data-bd]").forEach((b) => (b.onclick = () => openBurnDay(+b.dataset.bd)));
}
async function openBurnDay(id) {
  const bd = await call(() => RX.api(`/api/burn-days/${id}`));
  const fc = bd.forecast;
  const cls = !fc ? "" : fc.verdict.startsWith("GO") ? "go" : fc.verdict.startsWith("PARTIAL") ? "part" : "no";
  const v = S.plan.variants;
  const obs = bd.observed_wx;
  const obsHtml = obs ? `<div class="ok-note" style="margin:6px 0"><b>Recorded live obs (${esc(obs.station || "WS90")} · ${esc((obs.t || "").slice(0, 16).replace("T", " "))}Z):</b>
    ${obs.temp_c != null ? obs.temp_c + "°C" : "—"} · RH ${obs.rh_pct ?? "—"}% · Wind ${obs.wind_kmh ?? "—"} km/h${obs.gust_kmh != null ? ` (gust ${obs.gust_kmh})` : ""} ${obs.wind_compass ? `from ${esc(obs.wind_compass)} (${obs.wind_dir_deg}°)` : ""}</div>` : "";
  document.getElementById("bdv").innerHTML = `<h4>Burn day ${bd.burn_date}</h4>
    <div id="bd-livewx"></div>
    ${obsHtml}
    <div class="row-actions">${can("planner") ? '<button class="btn" id="fx">Get burn-day forecast</button>' : ""}<span class="hint">${fc ? `${esc(fc.source)} · ${esc(fc.stage)} · issued ${fc.issued_at.slice(0, 16).replace("T", " ")}` : "No forecast frozen yet."}</span></div>
    ${fc ? `<div class="verdict ${cls}" style="margin-top:8px">${esc(fc.verdict)}</div>
      <div class="hours" aria-label="Hourly check 06:00 to 21:00">${fc.hours.map((h) => `<div class="${h.ok_for_variant ? "go" : "no"} ${h.ignition_period ? "ign" : ""}" title="${h.hour}:00 · ${h.temp_c}°C ${h.rh_pct}% ${h.wind_kmh} km/h from ${h.wind_dir_deg}°${h.fails.length ? " · " + h.fails.join("; ") : ""}">${h.hour}</div>`).join("")}</div>
      <p class="hint">Outlined hours are the ignition period. GO windows: ${fc.go_windows.join(", ") || "none"}. Suggested variant: <b>${esc(fc.suggested_variant || "none")}</b>.
      ${fc.unchecked_params.length ? `Not in the forecast, check separately: ${fc.unchecked_params.map((k) => RX.PARAMS[k] || k).join(", ")}.` : ""}</p>` : ""}
    <h4>Pre-burn work</h4>${S.plan.prep && S.plan.prep.total ? (S.plan.prep.outstanding_for_ignition.length
      ? `<div class="locked">Not yet verified: ${S.plan.prep.outstanding_for_ignition.map((w) => esc(w.title) + " (" + w.status + ")").join(", ")}. GO is blocked until verified.</div>`
      : '<div class="ok-note">All pre-burn work needed before ignition is verified.</div>') : '<p class="hint">No pre-burn work in the plan.</p>'}
    <h4>Go / no-go checklist (Element 2B)</h4>
    ${CHECKLIST.map(([k, l]) => `<label style="display:flex;gap:8px;padding:3px 0;font-size:14px"><input type="checkbox" data-ck="${k}" ${bd.checklist?.[k]?.ok ? "checked" : ""}> ${l}</label>`).join("")}
    <div class="field" style="margin-top:8px"><label for="bdvar">Ignition variant</label><select id="bdvar"><option value="">—</option>${v.map((x) => `<option value="${x.id}" ${bd.variant_id === x.id ? "selected" : ""}>${esc(x.name)} (${x.wind_dir_min}–${x.wind_dir_max}°)</option>`).join("")}</select></div>
    <div class="field"><label for="bdtf">Test fire result</label><input id="bdtf" value="${esc(bd.test_fire_result || "")}"></div>
    <div class="field"><label for="bdn">Notes</label><textarea id="bdn">${esc(bd.notes || "")}</textarea></div>
    <div class="row-actions"><button class="btn" id="bdsave">Save</button>
      ${can("burn_boss") ? '<button class="btn primary" id="bdgo">Decision: GO</button><button class="btn danger" id="bdno">Decision: NO-GO</button>' : ""}
      <span class="hint">${bd.decided_at ? `Decided ${bd.decision} by ${esc(bd.decided_by)} at ${bd.decided_at.slice(0, 16).replace("T", " ")}` : ""}</span></div>`;
  const body = (decision) => {
    const checklist = {}; document.querySelectorAll("[data-ck]").forEach((c) => (checklist[c.dataset.ck] = { ok: c.checked }));
    const vv = document.getElementById("bdvar").value;
    return { checklist, variant_id: vv ? +vv : null, test_fire_result: document.getElementById("bdtf").value, notes: document.getElementById("bdn").value, ...(decision ? { decision } : {}) };
  };
  const save = (decision) => async () => {
    if (decision === "go" && !confirm("Record a GO decision for this burn day?")) return;
    try { await RX.api(`/api/burn-days/${id}`, { method: "PUT", body: body(decision) }); }
    catch (e) {
      if (e.status !== 409) return toast(e.message, true);
      const why = prompt(`${e.message}.\n\nTo record GO anyway, give the reason (it is kept with the burn day):`);
      if (!why) return;
      await call(() => RX.api(`/api/burn-days/${id}`, { method: "PUT", body: { ...body(decision), override_reason: why } }));
    }
    toast("Burn day saved");
    if (decision) { await showPlan(S.plan.id, "burn"); } openBurnDay(id);
  };
  document.getElementById("bdsave").onclick = save();
  const g = document.getElementById("bdgo"); if (g) g.onclick = save("go");
  const n = document.getElementById("bdno"); if (n) n.onclick = save("no_go");
  const fx = document.getElementById("fx");
  if (fx) fx.onclick = async () => { fx.disabled = true; fx.textContent = "Fetching…"; await call(() => RX.api(`/api/burn-days/${id}/forecast`, { method: "POST", body: {} })).finally(() => (fx.disabled = false)); openBurnDay(id); };
  RX.renderLiveWxCard(document.getElementById("bd-livewx"), S.plan.id, {
    onRecord: can("planner") ? async (s) => {
      const snap = { station: s.name, id: s.id, t: s.t, temp_c: s.temp_c, rh_pct: s.rh_pct, wind_kmh: s.wind_kmh, gust_kmh: s.gust_kmh, wind_dir_deg: s.wind_dir_deg, wind_compass: s.wind_compass, precip_mm: s.precip_mm, in_rx: s.in_rx };
      await call(() => RX.api(`/api/burn-days/${id}`, { method: "PUT", body: { observed_wx: snap } }));
      toast(`Recorded live ${s.name} weather to burn day`);
      openBurnDay(id);
    } : null,
    onCopyTestFire: can("planner") ? (s) => {
      const tf = document.getElementById("bdtf");
      if (!tf) return;
      const wx = `${s.name} ${String(s.t || "").slice(11, 16)}Z: ${s.temp_c ?? "—"}°C, RH ${s.rh_pct ?? "—"}%, ${s.wind_compass || ""} ${s.wind_kmh ?? "—"} km/h (gust ${s.gust_kmh ?? "—"})`;
      tf.value = tf.value ? `${tf.value} | ${wx}` : wx;
      tf.focus();
      toast("Copied live WS90 weather to Test fire result");
    } : null,
  });
}

// Versions
function panelVersions(root) {
  const p = S.plan;
  root.insertAdjacentHTML("beforeend", `<p class="hint">Approved plans are locked. An amendment copies the plan into a new draft version; the approved version keeps the data it was approved on.</p>
    <table class="grid"><thead><tr><th>Version</th><th>Status</th><th>Amendment</th><th></th></tr></thead><tbody>
    ${p.versions.map((v) => `<tr><td>v${v.version_no}</td><td><span class="badge ${v.status}">${v.status}</span></td><td>${esc(v.amendment_note || "")}</td>
      <td>${v.id === p.id ? "<b>this</b>" : `<a href="#plan/${v.id}">open</a>`}</td></tr>`).join("")}
    ${p.successor ? `<tr><td colspan="3">A newer version exists.</td><td><a href="#plan/${p.successor.id}">open</a></td></tr>` : ""}</tbody></table>
    <h4>Signatures (Element 1)</h4><div id="sigbox"></div>`);
  panelSignatures(document.getElementById("sigbox"));
}
function panelSignatures(root) {
  const p = S.plan;
  root.insertAdjacentHTML("beforeend", `${p.signatures.map((s) => `<div class="feat"><span class="lbl">${esc(s.role.replace(/_/g, " "))}: <b>${esc(s.name)}</b> ${esc(s.qualification || "")}</span><span class="m">${s.signed_at.slice(0, 10)}</span></div>`).join("") || '<p class="hint">None recorded.</p>'}
    ${can("planner") ? `<form id="sig" class="row-actions"><select name="role"><option value="preparer">Preparer</option><option value="technical_reviewer">Technical reviewer</option><option value="agency_administrator">Agency administrator</option><option value="burn_boss">Burn boss</option></select>
      <input name="sname" placeholder="Name" list="dl-people" required style="flex:1;border:1px solid #b9b4a8;border-radius:6px;padding:6px"><input name="qual" placeholder="Qualification" style="width:110px;border:1px solid #b9b4a8;border-radius:6px;padding:6px"><button class="btn small">Record</button></form>` : ""}`);
  const f = root.querySelector("#sig");
  if (f) f.onsubmit = async (e) => { e.preventDefault(); await call(() => RX.api(`/api/plans/${p.id}/signatures`, { method: "POST", body: { role: f.role.value, name: f.sname.value, qualification: f.qual.value } })); showPlan(p.id); };
}

route();
