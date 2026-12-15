// Streamlined Block Specific Operational Plan (Annex M / BSOP) & After Action Review.
const BSOP = (() => {
  const esc = RX.esc;

  async function render(main, lockHtml) {
    const pid = S.plan.id;
    const roPlan = locked() || !can("planner");
    const roAar = !can("planner");
    main.innerHTML = `<div class="doc"><p class="hint">Loading Block Specific Operational Plan…</p></div>`;
    const res = await call(() => RX.api(`/api/plans/${pid}/bsop`));
    const fields = res.fields || [];
    const aarFields = res.aar_fields || [];
    const saved = res.data || {};
    const sugg = res.suggestions || {};
    const aar = res.aar || {};
    const isFresh = Object.keys(saved).length === 0;
    const valOf = (k) => (saved[k] !== undefined ? saved[k] : (isFresh ? (sugg[k] || "") : ""));

    const photos = res.photos || [];
    const photoGrid = photos.length
      ? `<div style="display:flex;flex-wrap:wrap;gap:8px;margin-top:6px">${photos.map((ph) =>
          `<a href="/api/media/${ph.id}" target="_blank" rel="noopener" style="text-decoration:none;color:inherit;border:1px solid var(--line);border-radius:6px;padding:4px;background:#fff;width:130px">
            <img src="/api/media/${ph.id}" alt="${esc(ph.caption || ph.record_kind || "Site photo")}" style="width:120px;height:84px;object-fit:cover;border-radius:4px;display:block">
            <div class="hint" style="font-size:11px;margin-top:3px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(ph.caption || ph.record_kind || "Site photo")}</div>
          </a>`
        ).join("")}</div>`
      : `<p class="hint" style="margin:4px 0 0">No site visit photos uploaded yet. Record photos on Mobile (Site visit) to show them here.</p>`;

    main.innerHTML = `<div class="doc">${lockHtml}
      <div class="el-headbar">
        <div>
          <div class="owner">Annex M · Streamlined Block Plan</div>
          <h2 class="doc-title">Block Specific Operational Plan</h2>
        </div>
        <div class="el-actions">
          <a class="btn small" href="/maps#${pid}" target="_blank" rel="noopener">Maps (11×17) ↗</a>
          <a class="btn small" href="/api/plans/${pid}/bsop.docx">Export BSOP (.docx)</a>
          ${roPlan ? "" : `<button type="button" class="btn small" id="bs-fill" title="Fill any blank boxes from live map, wells, receptors &amp; elements">Auto-fill empty</button>
            <select id="bs-st"><option value="draft">Draft</option><option value="complete">Complete</option></select>`}
          ${roAar ? "" : `<button type="button" class="btn primary" id="bs-save">Save</button>`}
        </div>
      </div>
      <p class="hint" style="margin-top:0">
        Streamlined 24-item operational plan (Annex M) for quick initial block planning — pre-filled from your drawn map, fuels, fire suppression wells, smoke receptors, and ignition sequence.
        ${res.updated_at ? `Last saved ${res.updated_at.slice(0, 16).replace("T", " ")} by ${esc(res.updated_by || "")}.` : ""}
      </p>
      ${isFresh && !roPlan ? `<div class="ok-note">Pre-filled from live plan &amp; GIS data — review, tweak what you need, and click <b>Save</b> or <b>Export BSOP (.docx)</b>.</div>` : ""}

      <div class="card-form" id="bs-plan-card">
        <div class="bsop-grid">
          ${fields.map((f) => {
            const v = valOf(f.key);
            const ctl = f.type === "text"
              ? `<input type="text" data-bs="${f.key}" value="${esc(v)}" placeholder="${esc(f.hint)}" ${roPlan ? "readonly" : ""}>`
              : `<textarea data-bs="${f.key}" rows="3" placeholder="${esc(f.hint)}" ${roPlan ? "readonly" : ""}>${esc(v)}</textarea>`;
            return `<div class="bsop-row">
              <div class="bsop-lbl"><label>${esc(f.label)}</label><span class="hint">${esc(f.hint)}</span></div>
              <div class="bsop-val">${ctl}${f.key === "site_pictures_note" ? photoGrid : ""}</div>
            </div>`;
          }).join("")}
        </div>
      </div>

      <div class="card-form" id="bs-aar-card">
        <h3 style="margin-top:0">After Action Review (Post-Burn)</h3>
        <p class="hint" style="margin-top:-4px">Remains editable after plan approval to capture post-burn lessons learned.</p>
        <div class="ef" style="margin-bottom:12px">
          <div class="ff"><label class="flabel" for="aar-date">Date</label><input id="aar-date" type="date" data-aar="date" value="${esc(aar.date || "")}" ${roAar ? "readonly" : ""}></div>
          <div class="ff"><label class="flabel" for="aar-by">Completed by</label><input id="aar-by" type="text" data-aar="completed_by" value="${esc(aar.completed_by || (S.user && S.user.display_name) || "")}" ${roAar ? "readonly" : ""}></div>
        </div>
        <div class="bsop-grid">
          ${aarFields.map((f) => `<div class="bsop-row">
            <div class="bsop-lbl"><label>${esc(f.label)}</label></div>
            <div class="bsop-val"><textarea data-aar="${f.key}" rows="2" ${roAar ? "readonly" : ""}>${esc(aar[f.key] || "")}</textarea></div>
          </div>`).join("")}
        </div>
      </div>
    </div>`;

    const st = document.getElementById("bs-st");
    if (st) st.value = res.status === "complete" ? "complete" : "draft";

    const markDirty = () => {
      S.dirty = true;
      const sb = document.getElementById("bs-save");
      if (sb) sb.textContent = "Save*";
    };
    main.querySelectorAll("[data-bs],[data-aar]").forEach((el) => (el.oninput = markDirty));
    if (st) st.onchange = markDirty;

    const fillBtn = document.getElementById("bs-fill");
    if (fillBtn) {
      fillBtn.onclick = () => {
        let filled = 0;
        main.querySelectorAll("[data-bs]").forEach((el) => {
          const k = el.dataset.bs;
          if (!el.value.trim() && sugg[k]) {
            el.value = sugg[k];
            filled++;
          }
        });
        if (filled) { markDirty(); toast(`Filled ${filled} empty field${filled === 1 ? "" : "s"} from live GIS/plan data`); }
        else toast("All auto-fillable fields already have text");
      };
    }

    const save = async () => {
      const data = {};
      main.querySelectorAll("[data-bs]").forEach((el) => { data[el.dataset.bs] = el.value; });
      const aarOut = {};
      main.querySelectorAll("[data-aar]").forEach((el) => { aarOut[el.dataset.aar] = el.value; });
      await call(() => RX.api(`/api/plans/${pid}/bsop`, {
        method: "PUT",
        body: { data, aar: aarOut, status: st ? st.value : "draft" },
      }));
      S.dirty = false;
      const sb = document.getElementById("bs-save");
      if (sb) sb.textContent = "Save";
      toast("Block Specific Operational Plan saved");
    };
    const saveBtn = document.getElementById("bs-save");
    if (saveBtn) saveBtn.onclick = save;
    main.onkeydown = (ev) => {
      if ((ev.ctrlKey || ev.metaKey) && ev.key === "s" && saveBtn) { ev.preventDefault(); save(); }
    };
  }

  return { render };
})();
