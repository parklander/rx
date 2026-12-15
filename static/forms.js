// Structured forms for the plan elements: renders a schema (from schema.py) and reads it back.
const Forms = (() => {
  const esc = RX.esc;
  const YNA = [["yes", "Yes"], ["no", "No"], ["n/a", "N/A"]];
  const mdSelected = {};
  let uid = 0;

  function input(type, name, value, ro, extra = "") {
    const v = value == null ? "" : value;
    if (type === "textarea") return `<textarea name="${name}" ${ro ? "readonly" : ""} ${extra}>${esc(v)}</textarea>`;
    const t = { number: "number", date: "date", time: "time" }[type] || "text";
    return `<input type="${t}" name="${name}" value="${esc(v)}" ${t === "number" ? 'step="any"' : ""} ${ro ? "readonly" : ""} ${extra}>`;
  }
  const select = (name, options, value, ro) => `<select name="${name}" ${ro ? "disabled" : ""}><option value=""></option>${options.map((o) => `<option ${o === value ? "selected" : ""}>${esc(o)}</option>`).join("")}</select>`;

  function cell(col, value, ro) {
    if (col.list) return input(col.type, col.key, value, ro, `aria-label="${esc(col.label)}" list="dl-${col.list}"`);
    if (col.type === "fixed") return `<span class="fixed">${esc(value)}</span>`;
    if (col.type === "select") return select(col.key, col.options, value, ro);
    if (col.type === "bool") return `<input type="checkbox" name="${col.key}" ${value ? "checked" : ""} ${ro ? "disabled" : ""} aria-label="${esc(col.label)}">`;
    return input(col.type, col.key, value, ro, `aria-label="${esc(col.label)}"`);
  }
  const rowHtml = (f, r, ro) => `<tr>${f.columns.map((c) => `<td class="c-${c.type}">${cell(c, r[c.key], ro)}</td>`).join("")}${ro || f.fixed ? "" : '<td><button type="button" class="btn small danger" data-delrow aria-label="Remove row">✕</button></td>'}</tr>`;

  function fieldHtml(f, content, ro) {
    const id = `f${++uid}`;
    const val = content[f.key] !== undefined ? content[f.key] : f.default;
    const lab = f.label ? `<label class="flabel" for="${id}">${esc(f.label)}</label>` : "";
    switch (f.type) {
      case "info": return `<p class="hint info">${esc(f.text)}</p>`;
      case "auto": return `<div class="ff" data-auto="${f.source}"><span class="flabel">${esc(f.label)} <span class="auto-tag">${f.tag || (["complexity_summary", "cost_total", "mbca"].includes(f.source) ? "calculated" : "from the map and database")}</span></span><div class="auto" data-src="${f.source}"></div></div>`;
      case "component": return `<div class="ff"><span class="flabel">${esc(f.label)}</span><div class="component" data-component="${f.component}"></div></div>`;
      case "select": return `<div class="ff" data-key="${f.key}" data-type="select">${lab}${select(f.key, f.options, val, ro).replace("<select", `<select id="${id}"`)}</div>`;
      case "multi": return `<div class="ff" data-key="${f.key}" data-type="multi"><span class="flabel">${esc(f.label)}</span><div class="chips">${f.options.map((o) => `<label class="chipbox"><input type="checkbox" value="${esc(o)}" ${(val || []).includes(o) ? "checked" : ""} ${ro ? "disabled" : ""}><span>${esc(o)}</span></label>`).join("")}</div></div>`;
      case "bool": return `<div class="ff" data-key="${f.key}" data-type="bool"><label class="chipbox"><input type="checkbox" ${val ? "checked" : ""} ${ro ? "disabled" : ""}><span>${esc(f.label)}</span></label></div>`;
      case "table": {
        if (f.layout === "master-detail") {
          return `<div class="ff" data-key="${f.key}" data-type="table" data-layout="master-detail"><div class="md-split" data-md></div></div>`;
        }
        const rows = Array.isArray(val) ? val : (f.rows || []);
        const fixedRows = f.fixed ? (f.rows || []).map((fr) => ({ ...fr, ...(rows.find((r) => r[f.columns[0].key] === fr[f.columns[0].key]) || {}) })) : rows;
        return `<div class="ff" data-key="${f.key}" data-type="table"><span class="flabel">${esc(f.label)}</span><div class="tscroll"><table class="grid ftable"><thead><tr>${f.columns.map((c) => `<th${c.w ? ` style="width:${c.w}"` : ""}>${esc(c.label)}</th>`).join("")}${ro || f.fixed ? "" : "<th></th>"}</tr></thead>
          <tbody>${fixedRows.map((r) => rowHtml(f, r, ro)).join("")}</tbody></table></div>${ro || f.fixed ? "" : '<button type="button" class="btn small" data-addrow>Add row</button>'}</div>`;
      }
      case "checklist": {
        const v = val || {};
        return `<div class="ff" data-key="${f.key}" data-type="checklist"><span class="flabel">${esc(f.label)}</span><div class="clist">${f.items.map(([k, l]) => {
          const a = (v[k] || {}).a || "", note = (v[k] || {}).note || "";
          return `<div class="crow" data-item="${k}"><span class="cl">${esc(l)}</span><span class="seg small" role="radiogroup" aria-label="${esc(l)}">${YNA.map(([o, ol]) => `<label><input type="radio" name="${id}-${k}" value="${o}" ${a === o ? "checked" : ""} ${ro ? "disabled" : ""}><span>${ol}</span></label>`).join("")}</span>
            <input type="text" class="cnote" placeholder="Note" value="${esc(note)}" ${ro ? "readonly" : ""} aria-label="Note: ${esc(l)}"></div>`; }).join("")}</div></div>`;
      }
      default: return `<div class="ff ${f.type === "textarea" ? "wide" : ""}" data-key="${f.key}" data-type="${f.type}">${lab}${input(f.type, f.key, val, ro, `id="${id}"${f.list ? ` list="dl-${f.list}"` : ""}`)}</div>`;
    }
  }

  function mountMasterDetail(ff, f, content, ro, opts) {
    const val = content && content[f.key] !== undefined ? content[f.key] : f.default;
    const rows = (Array.isArray(val) ? val : (f.rows || [])).map((r) => ({ ...r }));
    const itemLabel = f.item_label || "Item";
    const titleKey = f.title_key || (f.columns.find((c) => c.type !== "select") || f.columns[0]).key;
    const badgeKey = f.badge_key || null;
    const badgeCol = badgeKey ? f.columns.find((c) => c.key === badgeKey) : null;
    const detailCols = f.columns.filter((c) => c.key !== badgeKey);
    const wrap = ff.querySelector("[data-md]");
    let sel = rows.length ? Math.min(Math.max(0, mdSelected[f.key] || 0), rows.length - 1) : -1;

    const badgeText = (r) => (badgeKey && r[badgeKey] ? String(r[badgeKey]) : "");
    const badgeCls = (v) => (v ? `md-badge md-badge-${v.toLowerCase().replace(/[^a-z0-9]+/g, "-")}` : "md-badge");

    const listItemHtml = (r, i) => {
      const t = (r[titleKey] || "").trim();
      const b = badgeText(r);
      return `<button type="button" class="md-item" data-md-idx="${i}" role="option" aria-selected="${i === sel ? "true" : "false"}">
        <div class="md-item-top"><span class="md-num">#${i + 1}</span>${badgeKey ? `<span class="${badgeCls(b)}">${esc(b || "—")}</span>` : ""}</div>
        <div class="md-item-title">${t ? esc(t) : `<span class="md-empty-text">Untitled ${esc(itemLabel.toLowerCase())}</span>`}</div>
      </button>`;
    };

    const detailHtml = () => {
      if (sel < 0 || !rows[sel]) {
        return `<div class="md-empty">
          <p class="hint">No ${esc(f.label.toLowerCase())} yet.</p>
          ${ro ? "" : `<button type="button" class="btn small primary" data-md-add>+ Add ${esc(itemLabel.toLowerCase())}</button>`}
        </div>`;
      }
      const r = rows[sel];
      const baseId = `md${++uid}`;
      let typeControl = "";
      if (badgeCol) {
        const cur = r[badgeKey] || "";
        if (badgeCol.options && badgeCol.options.length <= 3) {
          typeControl = `<div class="md-type-ctl"><span class="md-type-lbl">${esc(badgeCol.label)}</span>
            <span class="seg small" role="radiogroup" aria-label="${esc(badgeCol.label)}">${badgeCol.options.map((o) =>
              `<label><input type="radio" name="${baseId}-type" value="${esc(o)}" ${cur === o ? "checked" : ""} ${ro ? "disabled" : ""}><span>${esc(o[0].toUpperCase() + o.slice(1))}</span></label>`
            ).join("")}</span></div>`;
        } else {
          typeControl = `<div class="md-type-ctl"><label class="md-type-lbl" for="${baseId}-type">${esc(badgeCol.label)}</label>${select(badgeKey, badgeCol.options || [], cur, ro).replace("<select", `<select id="${baseId}-type"`)}</div>`;
        }
      }
      const fieldsHtml = detailCols.map((c) => {
        const fid = `${baseId}-${c.key}`;
        const v = r[c.key] == null ? "" : r[c.key];
        const ph = c.placeholder ? ` placeholder="${esc(c.placeholder)}"` : "";
        const ctl = c.type === "select"
          ? select(c.key, c.options || [], v, ro).replace("<select", `<select id="${fid}" data-md-field="${c.key}"`)
          : c.type === "textarea"
            ? `<textarea id="${fid}" name="${c.key}" data-md-field="${c.key}" rows="${c.rows || 3}"${ph} ${ro ? "readonly" : ""}>${esc(v)}</textarea>`
            : input(c.type, c.key, v, ro, `id="${fid}" data-md-field="${c.key}"${ph}`);
        return `<div class="md-field"><label class="flabel" for="${fid}">${esc(c.label)}</label>${ctl}</div>`;
      }).join("");
      return `<div class="md-detail-head">
          <div class="md-detail-title">${esc(itemLabel)} ${sel + 1} <span class="hint">of ${rows.length}</span></div>
          <div class="md-detail-tools">${typeControl}${ro ? "" : `<button type="button" class="btn small danger" data-md-del>Remove</button>`}</div>
        </div>
        <div class="md-detail-body">${fieldsHtml}</div>`;
    };

    const paint = (focusFirst = false) => {
      mdSelected[f.key] = sel;
      wrap.innerHTML = `<div class="md-list-pane">
          <div class="md-list-head">
            <span class="md-list-title">${esc(f.label)} <span class="md-count">${rows.length}</span></span>
            ${ro ? "" : `<button type="button" class="btn small" data-md-add>+ Add</button>`}
          </div>
          <div class="md-list" role="listbox" aria-label="${esc(f.label)}">
            ${rows.length ? rows.map(listItemHtml).join("") : `<div class="md-list-empty hint">No ${esc(f.label.toLowerCase())}</div>`}
          </div>
        </div>
        <div class="md-detail-pane">${detailHtml()}</div>`;
      if (focusFirst) {
        const first = wrap.querySelector(".md-detail-body textarea, .md-detail-body input");
        if (first) first.focus();
      }
    };

    wrap.addEventListener("click", (e) => {
      const item = e.target.closest("[data-md-idx]");
      if (item) {
        sel = +item.dataset.mdIdx;
        paint();
        return;
      }
      if (e.target.closest("[data-md-add]")) {
        const blank = {};
        if (badgeCol && badgeCol.options && badgeCol.options.length) blank[badgeKey] = badgeCol.options[0];
        rows.push(blank);
        sel = rows.length - 1;
        paint(true);
        const active = wrap.querySelector(`.md-item[data-md-idx="${sel}"]`);
        if (active) active.scrollIntoView({ block: "nearest" });
        opts.onChange && opts.onChange();
        return;
      }
      if (e.target.closest("[data-md-del]")) {
        if (sel < 0 || !rows[sel]) return;
        rows.splice(sel, 1);
        sel = rows.length ? Math.min(sel, rows.length - 1) : -1;
        paint();
        opts.onChange && opts.onChange();
      }
    });

    const syncField = (el) => {
      if (sel < 0 || !rows[sel]) return;
      if (badgeKey && (el.name === badgeKey || (el.type === "radio" && el.name.endsWith("-type")))) {
        rows[sel][badgeKey] = el.value || null;
        const b = wrap.querySelector(`.md-item[data-md-idx="${sel}"] .md-badge`);
        if (b) {
          const v = badgeText(rows[sel]);
          b.className = badgeCls(v);
          b.textContent = v || "—";
        }
        return;
      }
      const key = el.dataset.mdField;
      if (!key) return;
      rows[sel][key] = el.value;
      if (key === titleKey) {
        const t = wrap.querySelector(`.md-item[data-md-idx="${sel}"] .md-item-title`);
        if (t) {
          const v = el.value.trim();
          t.innerHTML = v ? esc(v) : `<span class="md-empty-text">Untitled ${esc(itemLabel.toLowerCase())}</span>`;
        }
      }
    };
    wrap.addEventListener("input", (e) => syncField(e.target));
    wrap.addEventListener("change", (e) => syncField(e.target));

    ff._readTable = () => rows.map((r) => {
      const out = {};
      f.columns.forEach((c) => {
        if (c.type === "select") out[c.key] = r[c.key] || null;
        else if (c.type === "bool") out[c.key] = !!r[c.key];
        else if (c.type === "number") out[c.key] = r[c.key] === "" || r[c.key] == null ? null : +r[c.key];
        else out[c.key] = r[c.key] == null ? "" : String(r[c.key]);
      });
      return out;
    }).filter((r) => f.fixed || detailCols.some((c) => r[c.key] !== null && r[c.key] !== "" && r[c.key] !== false));

    paint();
  }

  function render(root, fields, content, ro, opts = {}) {
    root.innerHTML = fields.map((f) => fieldHtml(f, content || {}, ro)).join("");
    root.querySelectorAll('.ff[data-layout="master-detail"]').forEach((ff) => {
      const f = fields.find((x) => x.key === ff.dataset.key);
      if (f) mountMasterDetail(ff, f, content, ro, opts);
    });
    root.addEventListener("click", (e) => {
      if (e.target.matches("[data-addrow]")) {
        const ff = e.target.closest(".ff"); const f = fields.find((x) => x.key === ff.dataset.key);
        ff.querySelector("tbody").insertAdjacentHTML("beforeend", rowHtml(f, {}, ro)); opts.onChange && opts.onChange();
      }
      if (e.target.matches("[data-delrow]")) { e.target.closest("tr").remove(); opts.onChange && opts.onChange(); }
    });
    root.addEventListener("input", () => opts.onChange && opts.onChange());
    root.addEventListener("change", () => opts.onChange && opts.onChange());
    const read = () => {
      const out = {};
      for (const ff of root.querySelectorAll(".ff[data-key]")) {
        const k = ff.dataset.key, t = ff.dataset.type, f = fields.find((x) => x.key === k);
        if (t === "select") out[k] = ff.querySelector("select").value || null;
        else if (t === "multi") out[k] = [...ff.querySelectorAll("input:checked")].map((i) => i.value);
        else if (t === "bool") out[k] = ff.querySelector("input").checked;
        else if (t === "number") { const v = ff.querySelector("input").value; out[k] = v === "" ? null : +v; }
        else if (t === "table") {
          if (ff._readTable) { out[k] = ff._readTable(); continue; }
          out[k] = [...ff.querySelectorAll("tbody tr")].map((tr) => {
            const r = {};
            f.columns.forEach((c, i) => {
              const td = tr.children[i];
              if (c.type === "fixed") r[c.key] = td.textContent;
              else if (c.type === "bool") r[c.key] = td.querySelector("input").checked;
              else if (c.type === "select") r[c.key] = td.querySelector("select").value || null;
              else if (c.type === "number") { const v = td.querySelector("input").value; r[c.key] = v === "" ? null : +v; }
              else r[c.key] = td.querySelector("input,textarea").value;
            });
            return r;
          }).filter((r) => f.fixed || Object.values(r).some((v) => v !== null && v !== "" && v !== false));
        } else if (t === "checklist") {
          out[k] = {};
          for (const row of ff.querySelectorAll(".crow")) {
            const a = row.querySelector("input[type=radio]:checked"); const note = row.querySelector(".cnote").value;
            if (a || note) out[k][row.dataset.item] = { a: a ? a.value : null, note };
          }
        } else out[k] = ff.querySelector("input,textarea").value;
      }
      return out;
    };
    return read;
  }
  // Plain read-only view of an element's content (mobile).
  function view(fields, content) {
    const c = content || {}, out = [];
    for (const f of fields) {
      const v = c[f.key];
      if (["info", "auto", "component"].includes(f.type)) continue;
      if (v == null || v === "" || (Array.isArray(v) && !v.length)) continue;
      let html;
      if (f.type === "multi") html = esc(v.join(", "));
      else if (f.type === "bool") html = v ? "Yes" : "No";
      else if (f.type === "table") html = `<table class="grid">${v.map((r) => `<tr>${f.columns.map((col) => `<td>${esc(typeof r[col.key] === "boolean" ? (r[col.key] ? "✓" : "") : r[col.key] ?? "")}</td>`).join("")}</tr>`).join("")}</table>`;
      else if (f.type === "checklist") html = f.items.filter(([k]) => v[k]).map(([k, l]) => `<div>${esc(l)}: <b>${esc(v[k].a || "")}</b>${v[k].note ? " · " + esc(v[k].note) : ""}</div>`).join("");
      else html = `<p>${esc(v)}</p>`;
      out.push(`<h5>${esc(f.label)}</h5>${html}`);
    }
    const known = new Set(fields.map((f) => f.key));
    for (const [k, v] of Object.entries(c)) if (!known.has(k) && v) out.push(`<h5>${esc(k)}</h5><p>${esc(typeof v === "string" ? v : JSON.stringify(v))}</p>`);
    return out.join("") || "<p>—</p>";
  }
  return { render, view };
})();
