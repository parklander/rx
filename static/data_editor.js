// GIS Dataset Editor (#data): browse, search, rename, batch find-and-replace, and retire features in state layers.
const DataEditor = (() => {
  const esc = RX.esc;

  const LAYER_COLS = {
    "ops.restricted_area": [
      { k: "name", l: "Name", type: "text", w: "28%" },
      { k: "kind", l: "Kind", type: "select", opts: ["impact_area", "no_ground_access", "dudded", "other"], w: "17%" },
      { k: "note", l: "Note / full description", type: "text" },
    ],
    "ops.road": [
      { k: "name", l: "Name", type: "text", w: "34%" },
      { k: "road_class", l: "Class", type: "select", opts: ["highway", "range_road", "trail"], w: "18%" },
      { k: "note", l: "Note", type: "text" },
    ],
    "ops.fireguard": [
      { k: "name", l: "Name", type: "text", w: "30%" },
      { k: "guard_type", l: "Type", type: "text", w: "18%" },
      { k: "condition", l: "Condition", type: "text", w: "16%" },
      { k: "note", l: "Note", type: "text" },
    ],
    "ops.water_source": [
      { k: "name", l: "Name", type: "text", w: "32%" },
      { k: "kind", l: "Kind", type: "select", opts: ["fill_point", "draft_site", "dugout", "hydrant", "well", "other"], w: "18%" },
      { k: "seasonal_note", l: "Note", type: "text" },
    ],
    "ops.bivouac": [
      { k: "name", l: "Name", type: "text", w: "34%" },
      { k: "treatment_note", l: "Note", type: "text" },
    ],
    "infra.asset": [
      { k: "name", l: "Name", type: "text", w: "30%" },
      { k: "kind", l: "Kind", type: "text", w: "20%" },
      { k: "vulnerability", l: "Vulnerability", type: "select", opts: ["high", "moderate", "low"], w: "16%" },
      { k: "note", l: "Note", type: "text" },
    ],
    "smoke.receptor": [
      { k: "name", l: "Name", type: "text", w: "30%" },
      { k: "kind", l: "Kind", type: "text", w: "20%" },
      { k: "sensitivity", l: "Sensitivity", type: "select", opts: ["high", "moderate", "low"], w: "16%" },
      { k: "note", l: "Note", type: "text" },
    ],
  };

  let curLayer = "ops.restricted_area";
  let allRows = [];
  let dirty = new Map(); // fid -> { ...editedAttrs }

  function colsFor(layer, rows) {
    if (LAYER_COLS[layer]) return LAYER_COLS[layer];
    const sample = (rows[0] && rows[0].attrs) || {};
    const keys = Object.keys(sample).filter((k) => !["source", "rta_id", "f_code", "source_layer"].includes(k));
    const pref = ["name", "species", "subtype", "kind", "status", "placement", "vulnerability", "note"];
    keys.sort((a, b) => {
      const ia = pref.indexOf(a), ib = pref.indexOf(b);
      return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib);
    });
    return keys.slice(0, 4).map((k) => ({ k, l: k.replace(/_/g, " "), type: "text" }));
  }

  async function show(layerName) {
    if (!can("planner")) {
      view.innerHTML = `<div class="page"><h2>Data editor</h2><p>Planner role or higher is needed to edit GIS datasets.</p></div>`;
      return;
    }
    if (layerName) curLayer = layerName;
    const layers = (S.layers || []).filter((l) => l.visible && l.kind === "state" && l.name !== "fuels.fuel_class");
    if (!layers.some((l) => l.name === curLayer) && layers.length) curLayer = layers[0].name;

    view.innerHTML = `<div class="page" style="max-width:1240px">
      <div class="page-head">
        <h2>GIS Data Editor</h2>
        <a class="btn small" href="#">‹ Burn program</a>
      </div>
      <div class="card-form" style="display:flex;flex-wrap:wrap;gap:10px;align-items:flex-end">
        <div class="ff" style="min-width:240px;flex:1">
          <label class="flabel" for="de-layer">Dataset layer</label>
          <select id="de-layer">${layers.map((l) => `<option value="${esc(l.name)}" ${l.name === curLayer ? "selected" : ""}>${esc(l.title)} (${esc(l.name)})</option>`).join("")}</select>
        </div>
        <div class="ff" style="min-width:200px;flex:1">
          <label class="flabel" for="de-q">Filter rows</label>
          <input id="de-q" type="search" placeholder="Search name, kind, note…">
        </div>
        <div class="row-actions" style="margin:0">
          <button type="button" class="btn primary small" id="de-save-all" disabled>Save all changes</button>
        </div>
      </div>
      <div class="card-form" style="display:flex;flex-wrap:wrap;gap:8px;align-items:flex-end;background:#fbfaf7">
        <div class="ff" style="min-width:160px;flex:1">
          <label class="flabel" for="de-find">Find in Name</label>
          <input id="de-find" placeholder="e.g. Range ">
        </div>
        <div class="ff" style="min-width:160px;flex:1">
          <label class="flabel" for="de-rep">Replace with</label>
          <input id="de-rep" placeholder="e.g. Area ">
        </div>
        <button type="button" class="btn small" id="de-apply-rep">Apply to matching rows</button>
        <span class="hint" id="de-rep-hint" style="align-self:center"></span>
      </div>
      <div id="de-body"><p class="hint">Loading features…</p></div>
    </div>`;

    document.getElementById("de-layer").onchange = (e) => show(e.target.value);
    document.getElementById("de-q").oninput = () => paintTable();
    document.getElementById("de-save-all").onclick = saveAll;
    document.getElementById("de-apply-rep").onclick = applyFindReplace;

    dirty.clear();
    const res = await call(() => RX.api(`/api/layers/${curLayer}/rows`));
    allRows = res.rows || [];
    paintTable();
  }

  function updateSaveAllBtn() {
    const b = document.getElementById("de-save-all");
    if (!b) return;
    b.disabled = dirty.size === 0;
    b.textContent = dirty.size ? `Save all changes (${dirty.size})` : "Save all changes";
  }

  function currentAttrs(r) {
    return { ...(r.attrs || {}), ...(dirty.get(r.feature_id) || {}) };
  }

  function visibleRows() {
    const q = (document.getElementById("de-q")?.value || "").trim().toLowerCase();
    if (!q) return allRows;
    return allRows.filter((r) => JSON.stringify(currentAttrs(r)).toLowerCase().includes(q));
  }

  function paintTable() {
    const body = document.getElementById("de-body");
    if (!body) return;
    const rows = visibleRows();
    const cols = colsFor(curLayer, allRows);
    if (!rows.length) {
      body.innerHTML = `<p class="hint">No matching features in ${esc(curLayer)}.</p>`;
      return;
    }
    body.innerHTML = `<div class="hint" style="margin-bottom:6px">${rows.length} of ${allRows.length} active features · Edits create a new bitemporal version and preserve exact map geometry.</div>
      <div class="tscroll"><table class="grid ftable">
        <thead><tr>${cols.map((c) => `<th${c.w ? ` style="width:${c.w}"` : ""}>${esc(c.l)}</th>`).join("")}<th style="width:120px">Actions</th></tr></thead>
        <tbody>${rows.map((r) => {
          const a = currentAttrs(r);
          const isDirty = dirty.has(r.feature_id);
          return `<tr data-fid="${esc(r.feature_id)}"${isDirty ? ' style="background:#fff8e6"' : ""}>
            ${cols.map((c) => {
              const v = a[c.k] == null ? "" : String(a[c.k]);
              if (c.type === "select") {
                const opts = c.opts.includes(v) || !v ? c.opts : [v, ...c.opts];
                return `<td><select data-k="${esc(c.k)}">${opts.map((o) => `<option value="${esc(o)}" ${o === v ? "selected" : ""}>${esc(o)}</option>`).join("")}</select></td>`;
              }
              return `<td><input type="text" data-k="${esc(c.k)}" value="${esc(v)}"></td>`;
            }).join("")}
            <td style="white-space:nowrap">
              <button type="button" class="btn small ${isDirty ? "primary" : ""}" data-save ${isDirty ? "" : "disabled"}>Save</button>
              <button type="button" class="btn small danger" data-retire title="Retire / remove feature">✕</button>
            </td>
          </tr>`;
        }).join("")}</tbody>
      </table></div>`;

    body.querySelectorAll("tr[data-fid]").forEach((tr) => {
      const fid = tr.dataset.fid;
      const orig = allRows.find((r) => r.feature_id === fid);
      const mark = (k, val) => {
        const patch = { ...(dirty.get(fid) || {}), [k]: val };
        // If every patched key equals original, clear dirty
        const changed = Object.entries(patch).some(([pk, pv]) => String((orig.attrs || {})[pk] ?? "") !== String(pv ?? ""));
        if (changed) dirty.set(fid, patch); else dirty.delete(fid);
        const sb = tr.querySelector("[data-save]");
        if (sb) { sb.disabled = !dirty.has(fid); sb.classList.toggle("primary", dirty.has(fid)); }
        tr.style.background = dirty.has(fid) ? "#fff8e6" : "";
        updateSaveAllBtn();
      };
      tr.querySelectorAll("[data-k]").forEach((el) => {
        el.oninput = () => mark(el.dataset.k, el.value);
        el.onchange = () => mark(el.dataset.k, el.value);
      });
      tr.querySelector("[data-save]").onclick = () => saveRow(fid);
      tr.querySelector("[data-retire]").onclick = () => retireRow(fid);
    });
    updateSaveAllBtn();
  }

  function applyFindReplace() {
    const find = document.getElementById("de-find").value;
    const rep = document.getElementById("de-rep").value;
    if (!find) return;
    let count = 0;
    for (const r of visibleRows()) {
      const a = currentAttrs(r);
      if (typeof a.name === "string" && a.name.includes(find)) {
        const next = a.name.split(find).join(rep);
        if (next !== a.name) {
          dirty.set(r.feature_id, { ...(dirty.get(r.feature_id) || {}), name: next });
          count++;
        }
      }
    }
    const hint = document.getElementById("de-rep-hint");
    if (hint) hint.textContent = count ? `Updated ${count} row${count === 1 ? "" : "s"} — click "Save all changes" to commit.` : "No matching names found.";
    paintTable();
  }

  async function saveRow(fid) {
    const patch = dirty.get(fid);
    if (!patch) return;
    const res = await call(() => RX.api(`/api/layers/${curLayer}/features/${fid}`, {
      method: "PATCH",
      body: { attrs: patch, note: "Edited in Data Editor" },
    }));
    const r = allRows.find((x) => x.feature_id === fid);
    if (r) r.attrs = res.attrs;
    dirty.delete(fid);
    toast("Feature saved");
    paintTable();
  }

  async function saveAll() {
    const entries = [...dirty.entries()];
    if (!entries.length) return;
    let ok = 0;
    for (const [fid, patch] of entries) {
      const res = await call(() => RX.api(`/api/layers/${curLayer}/features/${fid}`, {
        method: "PATCH",
        body: { attrs: patch, note: "Batch edited in Data Editor" },
      }));
      const r = allRows.find((x) => x.feature_id === fid);
      if (r) r.attrs = res.attrs;
      dirty.delete(fid);
      ok++;
    }
    toast(`Saved ${ok} feature${ok === 1 ? "" : "s"}`);
    paintTable();
  }

  async function retireRow(fid) {
    const r = allRows.find((x) => x.feature_id === fid);
    const nm = (r && r.attrs && (r.attrs.name || r.attrs.species)) || fid;
    if (!confirm(`Retire "${nm}" from ${curLayer}? It will no longer appear on current maps.`)) return;
    await call(() => RX.api(`/api/layers/${curLayer}/features/${fid}`, { method: "DELETE" }));
    allRows = allRows.filter((x) => x.feature_id !== fid);
    dirty.delete(fid);
    toast(`Retired ${nm}`);
    paintTable();
  }

  return { show };
})();
