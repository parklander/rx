# CFB Shilo Prescribed Fire — Local PMS 484 & Fuel Ecology Guidance

This file is automatically appended to the AI system prompt for Objectives–Prescription–Monitoring drafting, PMS 484 technical review, and plain-language team briefs. Edit freely to match local standards and past burn lessons.

## 1. Local Fuel Complexes & FBP Reality (CFB Shilo RTA)
- **Mixed-grass prairie (`grass_100`, `grass_50`, `grass_20` → FBP `O-1a` / `O-1b`)**:
  - Spring burns (April – May 14) are primarily matted grass (`O-1a`); standing fall/winter-cured grass is `O-1b`.
  - Sparse sandhill grass (`grass_50` / `grass_20`) often contains patches of creeping juniper that burn hot and hold heat; note mop-up/holding implications.
  - Primary operational driver near ranges and bivouacs is removing cured fine fuel load prior to summer exercises to reduce wildfire starts and spread.
- **Aspen / Oak / Woodland Understory (`aspen` → FBP `D-1` leafless / `D-2` green)**:
  - During spring burn windows (pre-greenup), stands behave as `D-1` (leafless aspen) with accumulated leaf litter, cured grass, and shrub/woody understory.
  - Units frequently bivouac adjacent to unmanaged woodlands — reducing `D-1` understory fine fuel load while limiting overstory crown scorch/bole damage is a key objective.
- **Coniferous (`conifer_plantation` → mostly `C-6`, with important local exceptions)**:
  - Most conifer blocks at Shilo are **Scots pine and lodgepole pine plantations** (`C-6`), NOT solid boreal white/black spruce (`C-2`).
  - **Range G (wet/fen corridor)**: Conifer here is mostly **tamarack / larch** (deciduous conifer — needle-off in spring/late fall; behaves closer to `D-1` / `O-1b` sedge fen rather than crowning `C-2`).
  - **Southeast along the dunes**: Primarily **white spruce** (`C-2` Boreal Spruce).
  - **Scattered white spruce elsewhere**: Constitutes **mixedwood** (`M-1` leafless / `M-2` green), not solid `C-2`.
  - **Northeast**: Contains pockets of native **jack pine** (`C-3` / `C-4`).
  - Treat Sentinel-2 `Pine` polygons (`pine_unverified`) as needing field/imagery verification before relying on them for fire-behaviour modelling.
- **Wetlands / Riparian (`fen_marsh` → `O-1b` / Wetland; `riparian` → `D-1` / `M-1`)**:
  - Standing sedge/marsh grass can carry high-intensity fire in dry springs before thaw/flooding, or act as a natural holding boundary when wet.

## 2. Regulatory & Operational Constraints
- **Migratory Birds Convention Act (MBCA)**: Avoid ignition **May 15 – August 15** unless nesting surveys and approvals are explicitly documented.
- **Species at Risk (SARA)**: Respect Critical Habitat overlays (e.g., Red-headed Woodpecker, Prairie Skink, Sprague's Pipit, Loggerhead Shrike) — specify habitat-compatible fire intensity, snag retention, or patchy mosaic objectives where overlays intersect.
- **UXO / Range Safety**: Dud-producing / impact areas prohibit ground entry; holding lines, ignition access, and monitoring plots must stay on cleared routes or verified areas. Coordinate all burn windows with Range Control.

## 3. PMS 484 Nexus Standards (What "Good" Looks Like)
- **Element 5 (Objectives)**: Always separate **Resource Objectives** (ecological / fuel-hazard / training WHY) from **Prescribed Fire Objectives** (what the fire must physically do). Every objective MUST have a measurable indicator, quantitative target, and evaluation timeframe. Avoid vague words ("improve", "enhance") without numeric criteria.
- **Element 7 (Prescription)**: Every Canadian FWI & weather parameter (`Temp °C`, `RH %`, `10-m wind km/h`, `FFMC`, `DMC`, `DC`, `ISI`, `BUI`, `FWI`, `Curing %`, `Ventilation index`) must justify **both ends**:
  - **Low bound**: hot/dry/windy enough to achieve Element 5 consumption/blackening/top-kill targets.
  - **High bound**: cool/moist/calm enough to protect holding lines, adjacent woodlands/plantations, duff/soil, smoke receptors, and crew safety.
- **Element 14 (Test Fire)**: Acceptance criteria must verify both **containment safety** AND **objective achievement** (e.g., if the test fire won't carry across target `O-1a` or `D-1` litter, don't burn just to burn).
- **Element 20 (Monitoring) & Pre/Post Assessment**: Tie every Element 5 objective to a specific **pre-burn baseline** (e.g., clip-and-weigh fuel plots and geotagged compass photo points via mobile Site Visit), **burn-day verification** (belt weather, ROS/flame length), and **post-burn reassessment** (repeat plots/photo points + perimeter mapping).
