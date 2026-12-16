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
    let fuelPhotos = Array.isArray(saved.fuel_photos) ? [...saved.fuel_photos] : [];
    let valuesPhotos = Array.isArray(saved.values_photos) ? [...saved.values_photos] : [];
    const photoPickerHtml = `<div id="bs-photos" style="margin-top:8px"></div>`;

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
              <div class="bsop-val">${ctl}${f.key === "site_pictures_note" ? photoPickerHtml : ""}</div>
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

    const paintPhotos = () => {
      const box = document.getElementById("bs-photos");
      if (!box) return;
      if (!photos.length) {
        box.innerHTML = `<p class="hint" style="margin:4px 0 0">No site visit photos uploaded yet. Record photos on Mobile (Site visit) to select them here for the BSOP Word export.</p>`;
        return;
      }
      box.innerHTML = `<div class="hint" style="margin-bottom:6px">Pick up to <b>2 Fuel</b> and <b>2 Values at Risk</b> site visit photos to embed in <b>Export BSOP (.docx)</b>:</div>
        <div style="display:flex;flex-wrap:wrap;gap:8px">${photos.map((ph) => {
          const isF = fuelPhotos.includes(ph.id);
          const isV = valuesPhotos.includes(ph.id);
          const cap = ph.caption || (ph.record_kind || "Site photo").replace(/_/g, " ");
          const hdg = ph.heading_deg != null ? ` · ${Math.round(ph.heading_deg)}°` : "";
          return `<div style="border:2px solid ${isF ? "#2e7d32" : isV ? "#c2410c" : "var(--line)"};border-radius:6px;padding:5px;background:#fff;width:144px;display:flex;flex-direction:column;gap:4px">
            <a href="/api/media/${ph.id}" target="_blank" rel="noopener" title="Open full size">
              <img src="/api/media/${ph.id}?size=thumb" alt="${esc(cap)}" style="width:130px;height:90px;object-fit:cover;border-radius:4px;display:block">
            </a>
            <div class="hint" style="font-size:11px;line-height:1.25;white-space:nowrap;overflow:hidden;text-overflow:ellipsis" title="${esc(cap + hdg)}">${esc(cap + hdg)}</div>
            ${roPlan ? "" : `<div style="display:flex;gap:4px">
              <button type="button" class="btn small" data-pick="fuel" data-mid="${esc(ph.id)}" style="flex:1;padding:2px 4px;font-size:11px;min-height:24px;${isF ? "background:#2e7d32;color:#fff;border-color:#2e7d32" : ""}">${isF ? "✓ Fuel" : "+ Fuel"}</button>
              <button type="button" class="btn small" data-pick="values" data-mid="${esc(ph.id)}" style="flex:1;padding:2px 4px;font-size:11px;min-height:24px;${isV ? "background:#c2410c;color:#fff;border-color:#c2410c" : ""}">${isV ? "✓ Val" : "+ Val"}</button>
            </div>`}
          </div>`;
        }).join("")}</div>`;
      box.querySelectorAll("button[data-pick]").forEach((b) => {
        b.onclick = () => {
          const mid = b.dataset.mid;
          if (b.dataset.pick === "fuel") {
            if (fuelPhotos.includes(mid)) fuelPhotos = fuelPhotos.filter((x) => x !== mid);
            else { if (fuelPhotos.length >= 2) fuelPhotos.shift(); fuelPhotos.push(mid); }
          } else {
            if (valuesPhotos.includes(mid)) valuesPhotos = valuesPhotos.filter((x) => x !== mid);
            else { if (valuesPhotos.length >= 2) valuesPhotos.shift(); valuesPhotos.push(mid); }
          }
          markDirty();
          paintPhotos();
        };
      });
    };
    paintPhotos();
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
      const data = { fuel_photos: fuelPhotos, values_photos: valuesPhotos };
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
