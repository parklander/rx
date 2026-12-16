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

    let photos = res.photos || [];
    const plans = res.plans || [];
    const PHOTO_TAGS = ["fuel", "values", "holding", "hazard", "water", "access"];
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
        box.innerHTML = `<p class="hint" style="margin:4px 0 0">No site visit photos uploaded for this plan yet. Record photos on Mobile (Site visit) to manage and include them here.</p>`;
        return;
      }
      const otherPlans = plans.filter((pl) => pl.id !== pid);
      box.innerHTML = `<div class="hint" style="margin-bottom:8px">
          Select up to <b>2 Fuel</b> (${fuelPhotos.length}/2) and <b>2 Values at Risk</b> (${valuesPhotos.length}/2) photos to embed in <b>Export BSOP (.docx)</b>. Edit labels/tags, move to another plan, or delete below.
        </div>
        <div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(240px,1fr));gap:10px">${photos.map((ph) => {
          const isF = fuelPhotos.includes(ph.id);
          const isV = valuesPhotos.includes(ph.id);
          const cap = ph.caption || "";
          const tags = Array.isArray(ph.tags) ? ph.tags : [];
          const hdg = ph.heading_deg != null ? `Facing ${Math.round(ph.heading_deg)}°` : "";
          const dt = (ph.taken_at || ph.started_at || "").slice(0, 10);
          return `<div class="bs-ph-card" data-mid="${esc(ph.id)}" style="border:2px solid ${isF ? "#2e7d32" : isV ? "#c2410c" : "var(--line)"};border-radius:8px;padding:8px;background:#fff;display:flex;flex-direction:column;gap:6px">
            <a href="/api/media/${ph.id}" target="_blank" rel="noopener" title="Open full size">
              <img src="/api/media/${ph.id}?size=thumb" alt="${esc(cap || "Site photo")}" style="width:100%;height:135px;object-fit:cover;border-radius:5px;display:block">
            </a>
            <div style="display:flex;justify-content:space-between;align-items:center;gap:6px;font-size:11px;color:var(--muted)">
              <span>${esc([dt, hdg].filter(Boolean).join(" · ") || ph.record_kind || "photo")}</span>
              ${isF ? '<span class="badge approved" style="font-size:10px">BSOP Fuel</span>' : isV ? '<span class="badge review" style="font-size:10px">BSOP Values</span>' : ""}
            </div>
            ${roPlan ? `<div style="font-size:13px">${esc(cap || "—")}</div>` : `
            <div style="display:flex;gap:4px">
              <button type="button" class="btn small" data-pick="fuel" style="flex:1;min-height:26px;font-size:11.5px;${isF ? "background:#2e7d32;color:#fff;border-color:#2e7d32" : ""}">${isF ? "✓ BSOP Fuel" : "+ BSOP Fuel"}</button>
              <button type="button" class="btn small" data-pick="values" style="flex:1;min-height:26px;font-size:11.5px;${isV ? "background:#c2410c;color:#fff;border-color:#c2410c" : ""}">${isV ? "✓ BSOP Values" : "+ BSOP Values"}</button>
            </div>
            <div style="display:flex;gap:4px">
              <input type="text" data-cap value="${esc(cap)}" placeholder="Photo label / caption" style="flex:1;padding:4px 7px;font-size:12.5px">
              <button type="button" class="btn small" data-save-cap style="min-height:26px;font-size:11.5px">Save</button>
            </div>
            <div style="display:flex;flex-wrap:wrap;gap:4px">
              ${PHOTO_TAGS.map((t) => {
                const on = tags.includes(t);
                return `<button type="button" data-tag="${t}" style="border:1px solid ${on ? "#1d2329" : "#ccc8be"};background:${on ? "#1d2329" : "#f6f4ee"};color:${on ? "#fff" : "#444"};border-radius:999px;padding:1px 7px;font-size:10.5px;cursor:pointer">${t}</button>`;
              }).join("")}
            </div>
            <div style="display:flex;gap:4px;align-items:center;margin-top:2px;padding-top:6px;border-top:1px solid #efede6">
              ${otherPlans.length ? `<select data-move-sel aria-label="Move to burn plan" style="flex:1;min-width:0;padding:3px 5px;font-size:11.5px">
                <option value="">Move to plan…</option>
                ${otherPlans.map((pl) => `<option value="${pl.id}">${esc(pl.name)}</option>`).join("")}
              </select>
              <button type="button" class="btn small" data-move style="min-height:26px;font-size:11px">Move</button>` : '<span class="spacer"></span>'}
              <button type="button" class="btn small danger" data-del-ph title="Delete photo" style="min-height:26px;font-size:11px">Delete</button>
            </div>`}
          </div>`;
        }).join("")}</div>`;

      box.querySelectorAll(".bs-ph-card").forEach((card) => {
        const mid = card.dataset.mid;
        const ph = photos.find((x) => x.id === mid);
        card.querySelectorAll("button[data-pick]").forEach((b) => {
          b.onclick = () => {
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
        const saveCap = async () => {
          const inp = card.querySelector("[data-cap]");
          const caption = inp.value.trim();
          await call(() => RX.api(`/api/media/${mid}`, { method: "PATCH", body: { caption } }));
          if (ph) ph.caption = caption;
          toast("Photo label saved");
        };
        const scb = card.querySelector("[data-save-cap]");
        if (scb) scb.onclick = saveCap;
        const capInp = card.querySelector("[data-cap]");
        if (capInp) capInp.onkeydown = (e) => { if (e.key === "Enter") { e.preventDefault(); saveCap(); } };

        card.querySelectorAll("button[data-tag]").forEach((tb) => {
          tb.onclick = async () => {
            const t = tb.dataset.tag;
            const cur = Array.isArray(ph.tags) ? [...ph.tags] : [];
            const next = cur.includes(t) ? cur.filter((x) => x !== t) : [...cur, t];
            await call(() => RX.api(`/api/media/${mid}`, { method: "PATCH", body: { tags: next } }));
            ph.tags = next;
            paintPhotos();
          };
        });

        const mvBtn = card.querySelector("[data-move]");
        if (mvBtn) {
          mvBtn.onclick = async () => {
            const sel = card.querySelector("[data-move-sel]");
            if (!sel || !sel.value) return toast("Pick a destination burn plan first", true);
            const targetName = sel.options[sel.selectedIndex].textContent;
            if (!confirm(`Move this photo to "${targetName}"?`)) return;
            await call(() => RX.api(`/api/media/${mid}`, { method: "PATCH", body: { plan_id: +sel.value } }));
            photos = photos.filter((x) => x.id !== mid);
            fuelPhotos = fuelPhotos.filter((x) => x !== mid);
            valuesPhotos = valuesPhotos.filter((x) => x !== mid);
            markDirty();
            paintPhotos();
            toast(`Moved photo to ${targetName}`);
          };
        }

        const delBtn = card.querySelector("[data-del-ph]");
        if (delBtn) {
          delBtn.onclick = async () => {
            if (!confirm("Permanently delete this photo?")) return;
            await call(() => RX.api(`/api/media/${mid}`, { method: "DELETE" }));
            photos = photos.filter((x) => x.id !== mid);
            fuelPhotos = fuelPhotos.filter((x) => x !== mid);
            valuesPhotos = valuesPhotos.filter((x) => x !== mid);
            markDirty();
            paintPhotos();
            toast("Photo deleted");
          };
        }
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
