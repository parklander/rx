// Interactive Planning Workflow DAG (right rail on wide screens).
// Ordered by actual prescribed fire planning dependencies, not archival PMS 484 numbering.
const PlanDAG = (() => {
  const esc = RX.esc;

  // Stages & nodes: explicit grid placement (cols, row, col) so dependencies flow cleanly
  // top-to-bottom or left-to-right without random flex wrapping or edge crossings.
  const STAGES = [
    {
      title: "1. Landscape & Purpose",
      cols: 2,
      nodes: [
        { k: "map", lbl: "Plan Map", deps: [], r: 1, c: 1 },
        { k: "e-4", lbl: "4 · Area & Fuels", deps: ["map"], r: 1, c: 2 },
        { k: "nexus", lbl: "NX · Why & Obj.", deps: ["map", "e-4"], r: 2, c: 1 },
        { k: "e-5", lbl: "5 · Objectives", deps: ["nexus"], r: 2, c: 2 },
      ],
    },
    {
      title: "2. Prescription & Constraints",
      cols: 3,
      nodes: [
        { k: "e-7", lbl: "7 · Prescription", deps: ["e-4", "e-5"], r: 1, c: 2 },
        { k: "e-E", lbl: "E · Fire Models", deps: ["e-7"], r: 2, c: 1 },
        { k: "e-8", lbl: "8 · Scheduling", deps: ["e-5", "e-7"], r: 2, c: 2 },
        { k: "e-19", lbl: "19 · Smoke & AQ", deps: ["e-4", "e-7"], r: 2, c: 3 },
      ],
    },
    {
      title: "3. Field Ops & Monitoring",
      cols: 3,
      nodes: [
        { k: "e-14", lbl: "14 · Test Fire", deps: ["e-7"], r: 1, c: 1 },
        { k: "e-16", lbl: "16 · Holding", deps: ["map", "e-7"], r: 1, c: 2 },
        { k: "e-20", lbl: "20 · Monitoring", deps: ["e-5", "e-7"], r: 1, c: 3 },
        { k: "e-15", lbl: "15 · Ignition", deps: ["e-7", "e-14"], r: 2, c: 1 },
        { k: "e-17", lbl: "17 · Contingency", deps: ["e-16"], r: 2, c: 2 },
        { k: "e-18", lbl: "18 · Wildfire", deps: ["e-17"], r: 3, c: 2 },
      ],
    },
    {
      title: "4. Prep, People & Safety",
      cols: 3,
      nodes: [
        { k: "prep", lbl: "Pre-burn Work", deps: ["map", "e-16"], r: 1, c: 1 },
        { k: "e-11", lbl: "11 · Org & Equip", deps: ["e-15", "e-16", "e-17"], r: 1, c: 2 },
        { k: "e-9", lbl: "9 · Pre-burn/Wx", deps: ["prep", "e-8"], r: 2, c: 1 },
        { k: "e-12", lbl: "12 · Comms", deps: ["e-11"], r: 2, c: 2 },
        { k: "e-13", lbl: "13 · Safety/Med", deps: ["e-11"], r: 2, c: 3 },
        { k: "e-6", lbl: "6 · Funding", deps: ["e-11", "prep"], r: 3, c: 1 },
        { k: "e-D", lbl: "D · JHA", deps: ["e-13"], r: 3, c: 3 },
      ],
    },
    {
      title: "5. Complexity & Briefing",
      cols: 3,
      nodes: [
        { k: "e-3", lbl: "3 · Complexity", deps: ["e-7", "e-16", "e-19", "prep"], r: 1, c: 1 },
        { k: "e-A", lbl: "A · Maps", deps: ["map", "e-15", "e-19"], r: 1, c: 2 },
        { k: "e-10", lbl: "10 · Briefing", deps: ["e-5", "e-7", "e-15", "e-16", "e-13"], r: 1, c: 3 },
      ],
    },
    {
      title: "6. Review & Sign-off",
      cols: 3,
      nodes: [
        { k: "e-B", lbl: "B · Tech Review", deps: ["e-3", "e-10", "e-20"], r: 1, c: 1 },
        { k: "e-1", lbl: "1 · Signatures", deps: ["e-B", "e-3"], r: 1, c: 2 },
        { k: "e-2A", lbl: "2A · Ign. Auth", deps: ["e-1"], r: 1, c: 3 },
      ],
    },
    {
      title: "7. Burn Day & Evaluation",
      cols: 3,
      nodes: [
        { k: "e-2B", lbl: "2B · Go/No-Go", deps: ["e-2A", "e-9"], r: 1, c: 1 },
        { k: "burn", lbl: "Burn Days", deps: ["e-2B"], r: 1, c: 2 },
        { k: "e-21", lbl: "21 · Post-burn", deps: ["burn", "e-20"], r: 1, c: 3 },
      ],
    },
  ];

  const ALL_NODES = STAGES.flatMap((s, si) => s.nodes.map((n) => ({ ...n, stage: si })));
  const NODE_MAP = Object.fromEntries(ALL_NODES.map((n) => [n.k, n]));
  const EDGES = ALL_NODES.flatMap((n) => n.deps.map((d) => [d, n.k]));

  let userPref = localStorage.getItem("rx_dag_open"); // "1" | "0" | null (auto)

  function isVisible() {
    if (!S.plan || MAP_VIEWS.has(S.sel)) return false;
    if (userPref === "0") return false;
    if (userPref === "1") return true;
    return window.innerWidth >= 1460;
  }

  function toggle() {
    userPref = isVisible() ? "0" : "1";
    localStorage.setItem("rx_dag_open", userPref);
    render();
  }

  function nodeState(k) {
    const p = S.plan;
    if (!p) return "empty";
    if (k === "map") {
      const feats = (S.featuresFC && S.featuresFC.features) || [];
      const hasUnit = feats.some((f) => f.properties.kind === "burn_unit");
      const hasOps = feats.some((f) => ["holding_line", "ignition_unit", "test_fire_site"].includes(f.properties.kind));
      return hasUnit && hasOps ? "complete" : hasUnit ? "draft" : "empty";
    }
    if (k === "nexus") {
      const nx = p.nexus || {};
      const objs = nx.objectives || [];
      if (objs.length && objs.every((o) => o.objective && o.target && o.post_method)) return "complete";
      if ((nx.intent || "").trim() || objs.length) return "draft";
      return "empty";
    }
    if (k === "prep") {
      const pr = p.prep || {};
      if (!pr.total) return "empty";
      return pr.outstanding_for_ignition && pr.outstanding_for_ignition.length === 0 ? "complete" : "draft";
    }
    if (k === "burn") {
      const bds = p.burn_days || [];
      if (bds.some((b) => b.decision === "go")) return "complete";
      return bds.length ? "draft" : "empty";
    }
    if (k === "e-1") {
      const sigs = p.signatures || [];
      if (sigs.length >= 3) return "complete";
      const el = p.elements["1"];
      return (el && el.status) || (sigs.length ? "draft" : "empty");
    }
    if (k === "e-7") {
      const el = p.elements["7"];
      if (el && el.status === "complete") return "complete";
      if ((p.prescription || []).length || (el && el.status === "draft")) return "draft";
      return "empty";
    }
    if (k.startsWith("e-")) {
      const el = p.elements[k.slice(2)];
      return (el && el.status) || "empty";
    }
    return "empty";
  }

  function edgePath(a, b, p1, p2, width) {
    const n1 = NODE_MAP[a], n2 = NODE_MAP[b];
    // Same horizontal row: connect side-to-side cleanly
    if (Math.abs(p1.cy - p2.cy) < 10) {
      const ltr = p1.cx < p2.cx;
      const x1 = ltr ? p1.right : p1.left;
      const x2 = ltr ? p2.left - 4 : p2.right + 4;
      return `M ${x1.toFixed(1)} ${p1.cy.toFixed(1)} L ${x2.toFixed(1)} ${p2.cy.toFixed(1)}`;
    }
    // Long-span edge (skipping 1+ full stages or tall jump): route around the outer gutter
    const stageSpan = Math.abs((n2 ? n2.stage : 0) - (n1 ? n1.stage : 0));
    const vGap = p2.top - p1.bot;
    if (stageSpan > 1 || vGap > 150) {
      const useLeft = (p1.cx + p2.cx) <= width;
      const x1 = useLeft ? p1.left : p1.right;
      const x2 = useLeft ? p2.left - 4 : p2.right + 4;
      const gx = useLeft ? 6 : width - 6;
      return `M ${x1.toFixed(1)} ${p1.cy.toFixed(1)} C ${gx.toFixed(1)} ${p1.cy.toFixed(1)}, ${gx.toFixed(1)} ${p2.cy.toFixed(1)}, ${x2.toFixed(1)} ${p2.cy.toFixed(1)}`;
    }
    // Standard downward flow: smooth vertical S-curve
    const dy = Math.max(12, Math.min(36, vGap * 0.55));
    const y2 = p2.top - 4;
    return `M ${p1.cx.toFixed(1)} ${p1.bot.toFixed(1)} C ${p1.cx.toFixed(1)} ${(p1.bot + dy).toFixed(1)}, ${p2.cx.toFixed(1)} ${(y2 - dy).toFixed(1)}, ${p2.cx.toFixed(1)} ${y2.toFixed(1)}`;
  }

  function updateFocus(aside, activeKey) {
    const box = aside.querySelector("#dag-focus");
    if (!box) return;
    if (!activeKey || !NODE_MAP[activeKey]) {
      box.hidden = true;
      box.innerHTML = "";
      return;
    }
    const n = NODE_MAP[activeKey];
    const ins = n.deps.map((k) => NODE_MAP[k]).filter(Boolean);
    const outs = EDGES.filter(([a]) => a === activeKey).map(([, b]) => NODE_MAP[b]).filter(Boolean);
    const chip = (x, cls) => `<button type="button" class="dag-fchip ${cls}" data-k="${x.k}">${esc(x.lbl)}</button>`;
    box.hidden = false;
    box.innerHTML = `<div class="dag-focus-title">${esc(n.lbl)}</div>
      <div class="dag-focus-row"><span class="dag-leg-up">In:</span> ${ins.length ? ins.map((x) => chip(x, "up")).join("") : '<span class="hint">Starting step</span>'}</div>
      <div class="dag-focus-row"><span class="dag-leg-dn">Out:</span> ${outs.length ? outs.map((x) => chip(x, "dn")).join("") : '<span class="hint">Final step</span>'}</div>`;
    box.querySelectorAll("[data-k]").forEach((b) => { b.onclick = () => go(b.dataset.k); });
  }

  function drawEdges(wrap, activeKey) {
    const svg = wrap.querySelector("svg.dag-edges");
    if (!svg) return;
    const rect = wrap.getBoundingClientRect();
    const w = Math.max(1, Math.round(rect.width));
    const h = Math.max(1, Math.round(wrap.scrollHeight));
    svg.setAttribute("width", w);
    svg.setAttribute("height", h);
    const boxes = {};
    wrap.querySelectorAll(".dag-node").forEach((el) => {
      const r = el.getBoundingClientRect();
      const left = r.left - rect.left;
      const top = r.top - rect.top + wrap.scrollTop;
      boxes[el.dataset.k] = {
        left,
        right: left + r.width,
        cx: left + r.width / 2,
        top,
        bot: top + r.height,
        cy: top + r.height / 2,
      };
    });
    const upEdges = new Set(), dnEdges = new Set();
    const upNodes = new Set(), dnNodes = new Set();
    if (activeKey) {
      EDGES.forEach(([a, b]) => {
        if (b === activeKey) { upEdges.add(`${a}>${b}`); upNodes.add(a); }
        if (a === activeKey) { dnEdges.add(`${a}>${b}`); dnNodes.add(b); }
      });
    }
    wrap.querySelectorAll(".dag-node").forEach((el) => {
      const k = el.dataset.k;
      el.classList.toggle("is-up", upNodes.has(k));
      el.classList.toggle("is-dn", dnNodes.has(k));
      el.classList.toggle("is-dim", !!activeKey && k !== activeKey && !upNodes.has(k) && !dnNodes.has(k));
    });
    const defs = `<defs>
      <marker id="dag-arr-def" viewBox="0 0 8 8" refX="6" refY="4" markerWidth="5" markerHeight="5" orient="auto-start-reverse"><path d="M1 1.5L6.5 4L1 6.5Z" fill="#c9c4b8"/></marker>
      <marker id="dag-arr-up" viewBox="0 0 8 8" refX="6" refY="4" markerWidth="5.5" markerHeight="5.5" orient="auto-start-reverse"><path d="M1 1.5L6.5 4L1 6.5Z" fill="#1565c0"/></marker>
      <marker id="dag-arr-dn" viewBox="0 0 8 8" refX="6" refY="4" markerWidth="5.5" markerHeight="5.5" orient="auto-start-reverse"><path d="M1 1.5L6.5 4L1 6.5Z" fill="#c2410c"/></marker>
    </defs>`;
    const bgPaths = [], hiPaths = [];
    EDGES.forEach(([a, b]) => {
      const p1 = boxes[a], p2 = boxes[b];
      if (!p1 || !p2) return;
      const d = edgePath(a, b, p1, p2, w);
      const key = `${a}>${b}`;
      if (upEdges.has(key)) {
        hiPaths.push(`<path class="dag-edge up" d="${d}" marker-end="url(#dag-arr-up)"/>`);
      } else if (dnEdges.has(key)) {
        hiPaths.push(`<path class="dag-edge down" d="${d}" marker-end="url(#dag-arr-dn)"/>`);
      } else {
        const cls = activeKey ? "dim" : "";
        bgPaths.push(`<path class="dag-edge ${cls}" d="${d}"${activeKey ? "" : ' marker-end="url(#dag-arr-def)"'}/>`);
      }
    });
    svg.innerHTML = defs + bgPaths.join("") + hiPaths.join("");
  }

  function render() {
    const pv = document.getElementById("pv");
    const aside = document.getElementById("dag");
    if (!pv || !aside) return;
    const show = isVisible();
    pv.classList.toggle("has-dag", show);
    aside.hidden = !show;
    const tbtn = document.getElementById("dag-toggle");
    if (tbtn) tbtn.setAttribute("aria-pressed", show ? "true" : "false");
    if (!show) return;

    const states = Object.fromEntries(ALL_NODES.map((n) => [n.k, nodeState(n.k)]));
    const done = ALL_NODES.filter((n) => states[n.k] === "complete").length;
    const ready = ALL_NODES.filter((n) => {
      if (states[n.k] === "complete") return false;
      return n.deps.every((d) => states[d] === "complete" || states[d] === "draft");
    });
    const readySet = new Set(ready.map((n) => n.k));

    aside.innerHTML = `<div class="dag-head">
        <div>
          <div class="dag-title">Planning Workflow DAG</div>
          <div class="hint">${done} / ${ALL_NODES.length} complete · ${ready.length} ready next</div>
        </div>
        <button type="button" class="btn small" id="dag-close" title="Hide workflow DAG">✕</button>
      </div>
      ${ready.length ? `<div class="dag-next"><span class="hint">Next up:</span> ${ready.slice(0, 3).map((n) => `<button type="button" class="dag-pill" data-k="${n.k}">${esc(n.lbl)}</button>`).join("")}</div>` : ""}
      <div class="dag-legend">
        <span><i class="dot complete"></i> Done</span>
        <span><i class="dot draft"></i> Draft</span>
        <span><i class="dot empty"></i> Empty</span>
        <span class="dag-leg-up">→ Feeds in</span>
        <span class="dag-leg-dn">→ Feeds out</span>
      </div>
      <div class="dag-focus" id="dag-focus" hidden></div>
      <div class="dag-canvas" id="dag-canvas">
        <svg class="dag-edges" aria-hidden="true"></svg>
        <div class="dag-stages">
          ${STAGES.map((st) => {
            const stDone = st.nodes.filter((n) => states[n.k] === "complete").length;
            return `<div class="dag-stage">
              <div class="dag-st-head">
                <span class="dag-st-lbl">${esc(st.title)}</span>
                <span class="dag-st-cnt">${stDone}/${st.nodes.length}</span>
              </div>
              <div class="dag-grid" style="grid-template-columns:repeat(${st.cols}, minmax(0, 1fr))">
                ${st.nodes.map((n) => {
                  const stc = states[n.k];
                  const cur = S.sel === n.k ? "cur" : "";
                  const rdy = readySet.has(n.k) && stc === "empty" ? "ready" : "";
                  return `<button type="button" class="dag-node st-${stc} ${cur} ${rdy}" data-k="${n.k}" style="grid-row:${n.r};grid-column:${n.c}" title="${esc(n.lbl)} (${stc})">
                    <span class="dot ${stc}"></span><span class="dag-lbl">${esc(n.lbl)}</span>
                  </button>`;
                }).join("")}
              </div>
            </div>`;
          }).join("")}
        </div>
      </div>`;

    const canvas = document.getElementById("dag-canvas");
    const defaultKey = NODE_MAP[S.sel] ? S.sel : null;
    document.getElementById("dag-close").onclick = toggle;
    aside.querySelectorAll("[data-k]").forEach((b) => {
      b.onclick = () => go(b.dataset.k);
    });
    canvas.querySelectorAll(".dag-node").forEach((b) => {
      b.onmouseenter = () => { drawEdges(canvas, b.dataset.k); updateFocus(aside, b.dataset.k); };
      b.onmouseleave = () => { drawEdges(canvas, defaultKey); updateFocus(aside, defaultKey); };
    });
    updateFocus(aside, defaultKey);
    requestAnimationFrame(() => drawEdges(canvas, defaultKey));
  }

  window.addEventListener("resize", () => {
    if (S.view === "plan") render();
  });

  return { render, toggle, isVisible };
})();
