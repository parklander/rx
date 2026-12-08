// Interactive Planning Workflow DAG (right rail on wide screens).
// Ordered by actual prescribed fire planning dependencies, not archival PMS 484 numbering.
const PlanDAG = (() => {
  const esc = RX.esc;

  // Stages & nodes: [key, shortLabel, deps[]]
  const STAGES = [
    {
      title: "1. Landscape & Purpose",
      nodes: [
        { k: "map", lbl: "Plan Map", deps: [] },
        { k: "e-4", lbl: "4 · Area & Fuels", deps: ["map"] },
        { k: "nexus", lbl: "NX · Why & Obj.", deps: ["map", "e-4"] },
        { k: "e-5", lbl: "5 · Objectives", deps: ["nexus"] },
      ],
    },
    {
      title: "2. Prescription & Constraints",
      nodes: [
        { k: "e-7", lbl: "7 · Prescription", deps: ["e-4", "e-5"] },
        { k: "e-E", lbl: "E · Fire Models", deps: ["e-7"] },
        { k: "e-8", lbl: "8 · Scheduling", deps: ["e-5", "e-7"] },
        { k: "e-19", lbl: "19 · Smoke & AQ", deps: ["e-4", "e-7"] },
      ],
    },
    {
      title: "3. Field Ops & Monitoring",
      nodes: [
        { k: "e-14", lbl: "14 · Test Fire", deps: ["e-7"] },
        { k: "e-15", lbl: "15 · Ignition", deps: ["e-7", "e-14"] },
        { k: "e-16", lbl: "16 · Holding", deps: ["map", "e-7"] },
        { k: "e-17", lbl: "17 · Contingency", deps: ["e-16"] },
        { k: "e-18", lbl: "18 · Wildfire", deps: ["e-17"] },
        { k: "e-20", lbl: "20 · Monitoring", deps: ["e-5", "e-7"] },
      ],
    },
    {
      title: "4. Prep, People & Safety",
      nodes: [
        { k: "prep", lbl: "Pre-burn Work", deps: ["map", "e-16"] },
        { k: "e-9", lbl: "9 · Pre-burn/Wx", deps: ["prep", "e-8"] },
        { k: "e-11", lbl: "11 · Org & Equip", deps: ["e-15", "e-16", "e-17"] },
        { k: "e-12", lbl: "12 · Comms", deps: ["e-11"] },
        { k: "e-13", lbl: "13 · Safety/Med", deps: ["e-11"] },
        { k: "e-D", lbl: "D · JHA", deps: ["e-13"] },
        { k: "e-6", lbl: "6 · Funding", deps: ["e-11", "prep"] },
      ],
    },
    {
      title: "5. Complexity & Briefing",
      nodes: [
        { k: "e-3", lbl: "3 · Complexity", deps: ["e-7", "e-16", "e-19", "prep"] },
        { k: "e-A", lbl: "A · Maps", deps: ["map", "e-15", "e-19"] },
        { k: "e-10", lbl: "10 · Briefing", deps: ["e-5", "e-7", "e-15", "e-16", "e-13"] },
      ],
    },
    {
      title: "6. Review & Sign-off",
      nodes: [
        { k: "e-B", lbl: "B · Tech Review", deps: ["e-3", "e-10", "e-20"] },
        { k: "e-1", lbl: "1 · Signatures", deps: ["e-B", "e-3"] },
        { k: "e-2A", lbl: "2A · Ign. Auth", deps: ["e-1"] },
      ],
    },
    {
      title: "7. Burn Day & Evaluation",
      nodes: [
        { k: "e-2B", lbl: "2B · Go/No-Go", deps: ["e-2A", "e-9"] },
        { k: "burn", lbl: "Burn Days", deps: ["e-2B"] },
        { k: "e-21", lbl: "21 · Post-burn", deps: ["burn", "e-20"] },
      ],
    },
  ];

  const ALL_NODES = STAGES.flatMap((s) => s.nodes);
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

  function drawEdges(wrap, activeKey) {
    const svg = wrap.querySelector("svg.dag-edges");
    if (!svg) return;
    const rect = wrap.getBoundingClientRect();
    svg.setAttribute("width", Math.max(1, Math.round(rect.width)));
    svg.setAttribute("height", Math.max(1, Math.round(wrap.scrollHeight)));
    const boxes = {};
    wrap.querySelectorAll(".dag-node").forEach((el) => {
      const r = el.getBoundingClientRect();
      boxes[el.dataset.k] = {
        cx: r.left - rect.left + r.width / 2,
        top: r.top - rect.top + wrap.scrollTop,
        bot: r.bottom - rect.top + wrap.scrollTop,
      };
    });
    const up = new Set();
    const down = new Set();
    if (activeKey) {
      EDGES.forEach(([a, b]) => {
        if (b === activeKey) up.add(`${a}>${b}`);
        if (a === activeKey) down.add(`${a}>${b}`);
      });
    }
    const paths = EDGES.map(([a, b]) => {
      const p1 = boxes[a], p2 = boxes[b];
      if (!p1 || !p2) return "";
      const dy = Math.max(14, (p2.top - p1.bot) * 0.55);
      const d = `M ${p1.cx.toFixed(1)} ${p1.bot.toFixed(1)} C ${p1.cx.toFixed(1)} ${(p1.bot + dy).toFixed(1)}, ${p2.cx.toFixed(1)} ${(p2.top - dy).toFixed(1)}, ${p2.cx.toFixed(1)} ${p2.top.toFixed(1)}`;
      const key = `${a}>${b}`;
      const cls = up.has(key) ? "up" : down.has(key) ? "down" : activeKey ? "dim" : "";
      return `<path class="dag-edge ${cls}" d="${d}"/>`;
    });
    svg.innerHTML = paths.join("");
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
        <span class="dag-leg-up">━ Feeds in</span>
        <span class="dag-leg-dn">━ Feeds out</span>
      </div>
      <div class="dag-canvas" id="dag-canvas">
        <svg class="dag-edges" aria-hidden="true"></svg>
        <div class="dag-stages">
          ${STAGES.map((st) => `<div class="dag-stage">
            <div class="dag-st-lbl">${esc(st.title)}</div>
            <div class="dag-row">
              ${st.nodes.map((n) => {
                const stc = states[n.k];
                const cur = S.sel === n.k ? "cur" : "";
                const rdy = readySet.has(n.k) && stc === "empty" ? "ready" : "";
                return `<button type="button" class="dag-node st-${stc} ${cur} ${rdy}" data-k="${n.k}" title="${esc(n.lbl)} (${stc})">
                  <span class="dot ${stc}"></span><span>${esc(n.lbl)}</span>
                </button>`;
              }).join("")}
            </div>
          </div>`).join("")}
        </div>
      </div>`;

    const canvas = document.getElementById("dag-canvas");
    document.getElementById("dag-close").onclick = toggle;
    aside.querySelectorAll("[data-k]").forEach((b) => {
      b.onclick = () => go(b.dataset.k);
    });
    canvas.querySelectorAll(".dag-node").forEach((b) => {
      b.onmouseenter = () => drawEdges(canvas, b.dataset.k);
      b.onmouseleave = () => drawEdges(canvas, NODE_MAP[S.sel] ? S.sel : null);
    });
    requestAnimationFrame(() => drawEdges(canvas, NODE_MAP[S.sel] ? S.sel : null));
  }

  window.addEventListener("resize", () => {
    if (S.view === "plan") render();
  });

  return { render, toggle, isVisible };
})();
