// Objectives <-> Prescription <-> Pre/Post-Fire Assessment Nexus & AI assistant (desktop).
const Nexus = (() => {
  const esc = RX.esc;
  const OUTCOMES = [
    ["pending", "Pending"],
    ["met", "Met"],
    ["partial", "Partially met"],
    ["not_met", "Not met"],
  ];

  function rng(r) {
    if (r.low != null && r.high != null) return `${r.low}–${r.high}`;
    if (r.low != null) return `≥ ${r.low}`;
    if (r.high != null) return `≤ ${r.high}`;
    return "—";
  }

  function newObj(idx) {
    return {
      id: `obj-${idx}`,
      kind: "resource",
      why: "",
      objective: "",
      fire_effect: "",
      indicator: "",
      target: "",
      when: "Post-burn",
      rx_link: "",
      pre_method: "",
      during_method: "",
      post_method: "",
      pre_baseline: "",
      burn_observed: "",
      post_result: "",
      outcome: "pending",
      outcome_note: "",
    };
  }

  function readObjectives(root) {
    return [...root.querySelectorAll(".nx-card")].map((card, i) => {
      const val = (k) => (card.querySelector(`[data-f="${k}"]`)?.value ?? "").trim();
      return {
        id: card.dataset.oid || `obj-${i + 1}`,
        kind: val("kind") || "resource",
        why: val("why"),
        objective: val("objective"),
        fire_effect: val("fire_effect"),
        indicator: val("indicator"),
        target: val("target"),
        when: val("when"),
        rx_link: val("rx_link"),
        pre_method: val("pre_method"),
        during_method: val("during_method"),
        post_method: val("post_method"),
        pre_baseline: val("pre_baseline"),
        burn_observed: val("burn_observed"),
        post_result: val("post_result"),
        outcome: val("outcome") || "pending",
        outcome_note: val("outcome_note"),
      };
    });
  }

  function renderCard(o, i, roPlan, roAssess) {
    const disP = roPlan ? "disabled" : "";
    const roP = roPlan ? "readonly" : "";
    const disA = roAssess ? "disabled" : "";
    const roA = roAssess ? "readonly" : "";
    const outCls = o.outcome === "met" ? "approved" : o.outcome === "not_met" ? "cancelled" : o.outcome === "partial" ? "review" : "draft";
    return `<div class="nx-card" data-oid="${esc(o.id || `obj-${i + 1}`)}">
      <div class="nx-head">
        <span class="nx-id">${esc(o.id || `obj-${i + 1}`)}</span>
        <select data-f="kind" ${disP} aria-label="Objective type">
          <option value="resource" ${o.kind === "resource" ? "selected" : ""}>Resource objective (WHY)</option>
          <option value="fire" ${o.kind === "fire" ? "selected" : ""}>Prescribed fire objective (FIRE EFFECT)</option>
        </select>
        <span class="badge ${outCls}">${esc((OUTCOMES.find(([k]) => k === (o.outcome || "pending")) || ["", "Pending"])[1])}</span>
        <span class="spacer"></span>
        ${roPlan ? "" : '<button type="button" class="btn small danger" data-delobj>Remove</button>'}
      </div>

      <div class="nx-grid">
        <div class="ff wide">
          <label class="flabel">Why we are doing this (ecological / operational rationale)</label>
          <input type="text" data-f="why" value="${esc(o.why || "")}" ${roP} placeholder="e.g. Reduce cured fine fuels and woody encroachment to maintain training visibility and native prairie">
        </div>
        <div class="ff wide">
          <label class="flabel">PMS 484 Objective (SMART, measurable statement)</label>
          <input type="text" data-f="objective" value="${esc(o.objective || "")}" ${roP} placeholder="e.g. Reduce fine fuel loading across Unit A by 60–80% prior to summer training">
        </div>
        <div class="ff">
          <label class="flabel">Required fire effect</label>
          <input type="text" data-f="fire_effect" value="${esc(o.fire_effect || "")}" ${roP} placeholder="e.g. Moderate surface consumption, <20% oak crown scorch">
        </div>
        <div class="ff">
          <label class="flabel">Measured by (indicator &amp; units)</label>
          <input type="text" data-f="indicator" value="${esc(o.indicator || "")}" ${roP} placeholder="e.g. Clip-and-weigh fuel plots (kg/m²), % blackened">
        </div>
        <div class="ff">
          <label class="flabel">Target threshold</label>
          <input type="text" data-f="target" value="${esc(o.target || "")}" ${roP} placeholder="e.g. 60–80% consumption / >=75% blackened">
        </div>
        <div class="ff">
          <label class="flabel">Evaluation timing</label>
          <input type="text" data-f="when" value="${esc(o.when || "")}" ${roP} placeholder="e.g. Within 14 days post-burn / 1 year post-burn">
        </div>
        <div class="ff wide">
          <label class="flabel">Prescription link (how Element 7 low/high bounds achieve this safely)</label>
          <input type="text" data-f="rx_link" value="${esc(o.rx_link || "")}" ${roP} placeholder="e.g. FFMC 84–91 &amp; curing >=75% ensures clean carry; RH >=25% &amp; wind <=20 km/h keeps scorch and holding within limits">
        </div>
      </div>

      <div class="nx-sub">
        <div class="nx-sub-title">Monitoring Protocol (feeds Element 20)</div>
        <div class="nx-grid3">
          <div class="ff"><label class="flabel">Pre-burn baseline method</label><input type="text" data-f="pre_method" value="${esc(o.pre_method || "")}" ${roP} placeholder="e.g. 8 fuel plots + compass photo points"></div>
          <div class="ff"><label class="flabel">Burn-day verification</label><input type="text" data-f="during_method" value="${esc(o.during_method || "")}" ${roP} placeholder="e.g. Hourly belt wx, ROS &amp; flame length"></div>
          <div class="ff"><label class="flabel">Post-burn assessment method</label><input type="text" data-f="post_method" value="${esc(o.post_method || "")}" ${roP} placeholder="e.g. Repeat plots + perimeter &amp; photo points"></div>
        </div>
      </div>

      <div class="nx-sub assess">
        <div class="nx-sub-title">Landscape Assessment Scorecard (Pre-burn → Burn-day → Post-burn)</div>
        <div class="nx-grid4">
          <div class="ff"><label class="flabel">Pre-burn baseline</label><input type="text" data-f="pre_baseline" value="${esc(o.pre_baseline || "")}" ${roA} placeholder="Measured before ignition"></div>
          <div class="ff"><label class="flabel">Burn-day observed</label><input type="text" data-f="burn_observed" value="${esc(o.burn_observed || "")}" ${roA} placeholder="Observed Rx / fire behaviour"></div>
          <div class="ff"><label class="flabel">Post-burn result</label><input type="text" data-f="post_result" value="${esc(o.post_result || "")}" ${roA} placeholder="Measured after burn"></div>
          <div class="ff"><label class="flabel">Outcome</label>
            <select data-f="outcome" ${disA}>${OUTCOMES.map(([k, l]) => `<option value="${k}" ${(o.outcome || "pending") === k ? "selected" : ""}>${l}</option>`).join("")}</select>
          </div>
          <div class="ff wide"><label class="flabel">Assessment / adaptive management note</label><input type="text" data-f="outcome_note" value="${esc(o.outcome_note || "")}" ${roA} placeholder="What worked, what to adjust next rotation"></div>
        </div>
      </div>
    </div>`;
  }

  function renderAudit(rev) {
    if (!rev) return '<p class="hint">No compliance audit run yet. Click <b>Run PMS 484 Audit</b> to check Objectives, Prescription, Test Fire, and Monitoring alignment.</p>';
    const sc = rev.score === "ready" ? "approved" : rev.score === "gaps" ? "cancelled" : "review";
    const findings = rev.findings || [];
    return `<div class="nx-audit-head">
        <span class="badge ${sc}">${esc((rev.score || "review").replace("_", " "))}</span>
        <span>${esc(rev.summary || "")}</span>
        <span class="spacer"></span>
        <span class="hint">${esc(rev.provider || "")}${rev.model ? ` · ${esc(rev.model)}` : ""} · ${(rev.created_at || "").slice(0, 16).replace("T", " ")}</span>
      </div>
      ${findings.length ? findings.map((f) => {
        const sev = f.severity === "error" ? "cancelled" : f.severity === "warn" ? "review" : "draft";
        const els = (f.elements || []).map((c) => `<button type="button" class="btn small" data-jump="e-${esc(c)}">Element ${esc(c)}</button>`).join(" ");
        return `<div class="nx-finding sev-${esc(f.severity || "info")}">
          <div class="nx-f-top"><span class="badge ${sev}">${esc(f.severity || "info")}</span><b>${esc(f.title || "")}</b><span class="spacer"></span>${els}</div>
          <div class="nx-f-body">${esc(f.detail || "")}</div>
          ${f.suggestion ? `<div class="nx-f-fix"><b>Fix:</b> ${esc(f.suggestion)}</div>` : ""}
        </div>`;
      }).join("") : '<div class="ok-note">No PMS 484 Nexus issues flagged.</div>'}`;
  }

  function renderBrief(b) {
    if (!b || !b.headline) return '<p class="hint">No plain-language team brief yet. Click <b>Generate Team Brief</b> to translate Elements 5, 7, 14, and 20 into clear field cues for desktop &amp; mobile (/m).</p>';
    const list = (arr) => (arr && arr.length) ? `<ul>${arr.map((x) => `<li>${esc(x)}</li>`).join("")}</ul>` : '<p class="hint">—</p>';
    return `<div class="nx-brief">
      <div class="nx-brief-hl">${esc(b.headline)}</div>
      <p>${esc(b.why_burning || "")}</p>
      <div class="nx-brief-cols">
        <div class="nx-cue ok"><h5>Good fire (meeting objectives)</h5>${list(b.good_fire)}</div>
        <div class="nx-cue cool"><h5>Too cool (not meeting objectives)</h5>${list(b.too_cool)}</div>
        <div class="nx-cue hot"><h5>Too hot (risking control / values)</h5>${list(b.too_hot)}</div>
      </div>
      <h5>Pre / During / Post Monitoring Checklist</h5>
      ${list(b.monitoring_checklist)}
      <div class="hint">Generated by ${esc(b.generated_by || "planner")}${b.updated_at ? ` · ${b.updated_at.slice(0, 16).replace("T", " ")}` : ""} · Shown automatically on Mobile (/m) Summary.</div>
    </div>`;
  }

  async function render(root, lockHtml) {
    root.innerHTML = `<div class="doc wide">${lockHtml}<p class="hint">Loading Objectives &amp; Prescription Nexus…</p></div>`;
    const pid = S.plan.id;
    const data = await call(() => RX.api(`/api/plans/${pid}/nexus`));
    const isLocked = locked();
    const roPlan = !can("planner") || isLocked;
    const roAssess = !can("planner");
    const ai = data.ai_status || {};
    const rx = S.plan.prescription || [];

    const paint = () => {
      const objs = data.objectives || [];
      root.innerHTML = `<div class="doc wide">
        ${lockHtml}
        <div class="el-headbar">
          <div>
            <h2 class="doc-title">Objectives &amp; Prescription Nexus</h2>
            <p class="hint" style="margin:0">WHY we are burning → Element 5 Objectives → Element 7 Prescription → Element 14 Test Fire → Element 20 Pre/Post Assessment</p>
          </div>
          <div class="el-actions">
            <span class="pill">${ai.configured ? `AI: <b>${esc(ai.provider)}</b> (${esc(ai.model)})` : "AI: <b>rule-based</b> (set RX_AI_API_KEY for LLM)"}</span>
            ${can("planner") ? `<button type="button" class="btn primary" id="nx-save">${isLocked ? "Save assessment" : "Save Nexus"}</button>` : ""}
            ${roPlan ? "" : '<button type="button" class="btn" id="nx-sync">Sync → El 5 &amp; 20</button>'}
          </div>
        </div>

        <div class="card-form">
          <h3>1. Why are we burning ${esc(S.plan.name)}?</h3>
          <p class="hint" style="margin:0 0 8px">Describe the land management, fuel hazard, training, or habitat purpose in plain language. AI uses this together with your block's area, DEM terrain, fuels, critical habitat, and site visits to draft PMS 484-compliant Elements 5, 7, 14, 20, and a crew brief.</p>
          <textarea id="nx-intent" rows="3" style="width:100%" ${roPlan ? "readonly" : ""} placeholder="e.g. Clear cured grass and knock back encroaching shrubs in 2C - Romeo to reduce training wildfire hazard and keep open prairie structure without scorching adjacent trees or impacting critical habitat.">${esc(data.intent || "")}</textarea>
          <div style="display:flex;gap:8px;align-items:center;margin-top:8px;flex-wrap:wrap">
            ${roPlan ? "" : `<button type="button" class="btn primary" id="nx-draft" ${ai.configured ? "" : "disabled"} title="${ai.configured ? "Draft Objectives, Prescription, Test Fire, Monitoring & Team Brief" : "Configure RX_AI_PROVIDER & RX_AI_API_KEY in /etc/rx.env"}">AI Draft Nexus (El 5, 7, 14, 20)</button>`}
            ${can("planner") ? '<button type="button" class="btn" id="nx-audit">Run PMS 484 Audit</button>' : ""}
            ${can("planner") ? '<button type="button" class="btn" id="nx-brief-btn">Generate Team Brief</button>' : ""}
            <span class="hint" id="nx-busy"></span>
          </div>
        </div>

        <div class="card-form">
          <div style="display:flex;align-items:center;gap:8px;margin-bottom:8px;flex-wrap:wrap">
            <h3 style="margin:0">2. Linked Objectives, Prescription &amp; Pre/Post-Fire Scorecard</h3>
            <span class="spacer"></span>
            <button type="button" class="btn small" data-jump="e-5">Element 5</button>
            <button type="button" class="btn small" data-jump="e-7">Element 7 (Rx)</button>
            <button type="button" class="btn small" data-jump="e-14">Element 14</button>
            <button type="button" class="btn small" data-jump="e-20">Element 20</button>
            ${roPlan ? "" : '<button type="button" class="btn small primary" id="nx-add">+ Add objective</button>'}
          </div>
          <div class="nx-rx-strip">
            <b>Current Element 7 Rx:</b>
            ${rx.length ? rx.map((r) => `<span class="pill">${esc(RX.PARAMS[r.param] || r.param)}: <b>${rng(r)}</b></span>`).join(" ") : '<span class="hint">No prescription parameters set yet.</span>'}
          </div>
          ${data.seeded_from_e5 ? '<div class="hint" style="margin-bottom:8px">Seeded from existing Element 5 rows — edit and click <b>Save Nexus</b> to persist.</div>' : ""}
          <div id="nx-cards">
            ${objs.length ? objs.map((o, i) => renderCard(o, i, roPlan, roAssess)).join("") : '<p class="hint">No objectives yet. Use <b>AI Draft Nexus</b> above or click <b>+ Add objective</b>.</p>'}
          </div>
        </div>

        <div class="card-form">
          <h3>3. PMS 484 Compliance &amp; Consistency Audit</h3>
          <div id="nx-audit-out">${renderAudit(data.latest_review)}</div>
        </div>

        <div class="card-form">
          <div style="display:flex;align-items:center;gap:8px;margin-bottom:8px">
            <h3 style="margin:0">4. Plain-Language Team Brief</h3>
            <span class="spacer"></span>
            ${roPlan || !(data.brief && data.brief.headline) ? "" : '<button type="button" class="btn small" id="nx-to-e10">Copy into Element 10 Briefing</button>'}
          </div>
          <div id="nx-brief-out">${renderBrief(data.brief)}</div>
        </div>
      </div>`;

      root.querySelectorAll("[data-jump]").forEach((b) => (b.onclick = () => go(b.dataset.jump)));
      root.querySelectorAll("[data-delobj]").forEach((b) => {
        b.onclick = () => {
          data.objectives = readObjectives(root);
          const oid = b.closest(".nx-card").dataset.oid;
          data.objectives = data.objectives.filter((x) => x.id !== oid);
          paint();
        };
      });
      const addBtn = document.getElementById("nx-add");
      if (addBtn) addBtn.onclick = () => {
        data.intent = document.getElementById("nx-intent").value;
        data.objectives = readObjectives(root);
        data.objectives.push(newObj(data.objectives.length + 1));
        paint();
      };

      const busy = (msg) => {
        const el = document.getElementById("nx-busy");
        if (el) el.textContent = msg || "";
      };

      const saveBtn = document.getElementById("nx-save");
      if (saveBtn) saveBtn.onclick = async () => {
        data.intent = document.getElementById("nx-intent").value;
        data.objectives = readObjectives(root);
        await call(() => RX.api(`/api/plans/${pid}/nexus`, {
          method: "PUT",
          body: { intent: data.intent, objectives: data.objectives, brief: data.brief, sync_elements: false },
        }));
        delete data.seeded_from_e5;
        toast(isLocked ? "Assessment scorecard saved" : "Nexus saved");
        paint();
      };

      const syncBtn = document.getElementById("nx-sync");
      if (syncBtn) syncBtn.onclick = async () => {
        data.intent = document.getElementById("nx-intent").value;
        data.objectives = readObjectives(root);
        await call(() => RX.api(`/api/plans/${pid}/nexus`, {
          method: "PUT",
          body: { intent: data.intent, objectives: data.objectives, brief: data.brief, sync_elements: true },
        }));
        S.plan = await call(() => RX.api(`/api/plans/${pid}`));
        renderNav();
        toast("Synced Objectives → Element 5 and Monitoring → Element 20");
      };

      const draftBtn = document.getElementById("nx-draft");
      if (draftBtn) draftBtn.onclick = async () => {
        const intent = document.getElementById("nx-intent").value.trim();
        if (!intent) return toast("Write WHY you are burning this block first.", true);
        if ((S.plan.prescription || []).length && !confirm("AI Draft Nexus will update Elements 5, 7, 14, 20 and prescription parameters (previous revisions stay in History). Continue?")) return;
        draftBtn.disabled = true;
        busy("Drafting PMS 484 Nexus with AI…");
        try {
          await call(() => RX.api(`/api/plans/${pid}/nexus/draft`, { method: "POST", body: { intent, apply: true } }));
          S.plan = await call(() => RX.api(`/api/plans/${pid}`));
          renderNav();
          toast("Drafted Objectives, Prescription, Test Fire, Monitoring & Team Brief");
          return render(root, lockHtml);
        } finally {
          draftBtn.disabled = false;
          busy("");
        }
      };

      const auditBtn = document.getElementById("nx-audit");
      if (auditBtn) auditBtn.onclick = async () => {
        auditBtn.disabled = true;
        busy("Running PMS 484 compliance audit…");
        try {
          const rev = await call(() => RX.api(`/api/plans/${pid}/nexus/audit`, { method: "POST", body: { use_ai: true } }));
          data.latest_review = rev;
          document.getElementById("nx-audit-out").innerHTML = renderAudit(rev);
          document.getElementById("nx-audit-out").querySelectorAll("[data-jump]").forEach((b) => (b.onclick = () => go(b.dataset.jump)));
          toast("PMS 484 audit complete");
        } finally {
          auditBtn.disabled = false;
          busy("");
        }
      };

      const briefBtn = document.getElementById("nx-brief-btn");
      if (briefBtn) briefBtn.onclick = async () => {
        briefBtn.disabled = true;
        busy("Generating plain-language team brief…");
        try {
          const res = await call(() => RX.api(`/api/plans/${pid}/nexus/brief`, { method: "POST", body: { use_ai: true } }));
          data.brief = res.brief;
          S.plan.nexus = S.plan.nexus || {};
          S.plan.nexus.brief = res.brief;
          toast("Team brief updated (available on desktop & /m)");
          paint();
        } finally {
          briefBtn.disabled = false;
          busy("");
        }
      };

      const e10Btn = document.getElementById("nx-to-e10");
      if (e10Btn) e10Btn.onclick = async () => {
        const b = data.brief || {};
        const txt = [
          `WHY WE ARE BURNING: ${b.headline || ""}`,
          b.why_burning || "",
          b.good_fire?.length ? "GOOD FIRE:\n- " + b.good_fire.join("\n- ") : "",
          b.too_cool?.length ? "TOO COOL:\n- " + b.too_cool.join("\n- ") : "",
          b.too_hot?.length ? "TOO HOT:\n- " + b.too_hot.join("\n- ") : "",
          b.monitoring_checklist?.length ? "MONITORING:\n- " + b.monitoring_checklist.join("\n- ") : "",
        ].filter(Boolean).join("\n\n");
        const cur10 = (S.plan.elements["10"] && S.plan.elements["10"].content) ? { ...S.plan.elements["10"].content } : {};
        cur10.notes = txt;
        await call(() => RX.api(`/api/plans/${pid}/elements/10`, { method: "PUT", body: { content: cur10, status: "draft" } }));
        S.plan = await call(() => RX.api(`/api/plans/${pid}`));
        renderNav();
        toast("Copied team brief into Element 10 Briefing notes");
      };
    };

    paint();
  }

  return { render };
})();
