/* PlaneIndustry — motor de recomendaciones y UI */

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

const state = {
  compareIds: new Set(),
  detailId: null,
};

// ─── Formatters ───────────────────────────────────────────

function formatUSD(n) {
  if (n >= 1_000_000) {
    const m = n / 1_000_000;
    return `USD ${m % 1 === 0 ? m.toFixed(0) : m.toFixed(1)}M`;
  }
  if (n >= 1_000) {
    return `USD ${Math.round(n / 1_000)}k`;
  }
  return `USD ${n.toLocaleString("es")}`;
}

function formatNum(n) {
  return n.toLocaleString("es");
}

function effectivePrice(plane, newness) {
  if (newness === "new") return plane.newPrice;
  if (newness === "used") return plane.usedPrice;
  // any: precio representativo (usado si hay, si no nuevo)
  return plane.usedPrice ?? plane.newPrice;
}

// ─── Scoring ──────────────────────────────────────────────

function getFilters() {
  const types = $$("#type-filters input:checked").map((el) => el.value);
  const budgetMinRaw = $("#budget-min").value;
  return {
    budget: Number($("#budget").value),
    budgetMin: budgetMinRaw === "" ? 0 : Number(budgetMinRaw),
    purpose: $("#purpose").value,
    types,
    seats: Number($("#seats").value),
    range: Number($("#range").value),
    speed: Number($("#speed").value),
    newness: $("#newness").value,
    priority: $("#priority").value,
    sort: $("#sort").value,
  };
}

function hardFilter(plane, f) {
  if (!f.types.includes(plane.type)) return false;
  if (plane.seats < f.seats) return false;
  if (plane.rangeNm < f.range) return false;
  if (plane.cruiseKt < f.speed) return false;

  const price = effectivePrice(plane, f.newness);
  if (price > f.budget) return false;
  if (f.budgetMin > 0 && price < f.budgetMin) return false;

  return true;
}

/**
 * Match 0–100. Componentes:
 *  - budget fit: más cerca del techo sin pasarse (valor residual)
 *  - purpose affinity
 *  - performance surplus (range/speed/seats over minimum)
 *  - operating economy
 *  - luxury/prestige proxy (price tier + type)
 */
function scorePlane(plane, f) {
  const price = effectivePrice(plane, f.newness);
  if (price > f.budget) return 0;

  // Budget fit: gastar ~55–85% del presupuesto suele ser "sweet spot"
  const ratio = price / f.budget;
  let budgetScore;
  if (ratio < 0.25) budgetScore = 55 + ratio * 80; // muy barato: ok pero subutiliza
  else if (ratio <= 0.85) budgetScore = 78 + (ratio - 0.25) * 35;
  else budgetScore = 100 - (ratio - 0.85) * 80;
  budgetScore = clamp(budgetScore, 40, 100);

  // Purpose
  let purposeScore = 70;
  if (f.purpose !== "any") {
    purposeScore = plane.purposes.includes(f.purpose) ? 100 : 35;
  }

  // Performance surplus (log-ish so huge jets don't auto-win for small needs)
  const rangeSurplus = Math.min(1.5, plane.rangeNm / Math.max(f.range, 1));
  const speedSurplus = Math.min(1.5, plane.cruiseKt / Math.max(f.speed, 1));
  const seatsSurplus = Math.min(1.4, plane.seats / Math.max(f.seats, 1));
  const perfScore = clamp(
    ((rangeSurplus + speedSurplus + seatsSurplus) / 3) * 70 + 30,
    40,
    100
  );

  // Economy: lower hourly cost relative to peers in budget band → higher
  // Normalize hourly roughly 150–7000
  const economyScore = clamp(100 - ((plane.hourlyCost - 150) / 6850) * 70, 30, 100);

  // Luxury / prestige proxy
  const luxuryMap = {
    piston: 40,
    turboprop: 55,
    "light-jet": 70,
    "midsize-jet": 85,
    "heavy-jet": 100,
    helicopter: 50,
  };
  const luxuryScore = clamp(
    (luxuryMap[plane.type] || 50) * 0.65 + (price / 75_000_000) * 35,
    20,
    100
  );

  // Value: performance per dollar (normalized against typical catalog band)
  const valueMetric = (plane.rangeNm * 0.4 + plane.cruiseKt * 2 + plane.seats * 40) / (price / 100_000);
  const valueScore = clamp(25 + Math.min(valueMetric, 90) * 0.75, 35, 100);

  const weights = weightsFor(f.priority);
  let total =
    budgetScore * weights.budget +
    purposeScore * weights.purpose +
    perfScore * weights.perf +
    economyScore * weights.economy +
    luxuryScore * weights.luxury +
    valueScore * weights.value;

  // Soft boost if purpose matches and type aligns with use
  if (f.purpose === "training" && plane.type === "piston") total += 3;
  if (f.purpose === "business" && ["light-jet", "midsize-jet", "heavy-jet", "turboprop"].includes(plane.type))
    total += 2;
  if (f.purpose === "utility" && plane.tags.some((t) => /STOL|bush|util/i.test(t))) total += 3;

  return Math.round(clamp(total, 0, 100));
}

function weightsFor(priority) {
  const base = {
    budget: 0.22,
    purpose: 0.22,
    perf: 0.18,
    economy: 0.12,
    luxury: 0.08,
    value: 0.18,
  };
  switch (priority) {
    case "value":
      return { budget: 0.18, purpose: 0.15, perf: 0.15, economy: 0.12, luxury: 0.05, value: 0.35 };
    case "performance":
      return { budget: 0.12, purpose: 0.15, perf: 0.4, economy: 0.08, luxury: 0.1, value: 0.15 };
    case "economy":
      return { budget: 0.2, purpose: 0.15, perf: 0.1, economy: 0.35, luxury: 0.05, value: 0.15 };
    case "luxury":
      return { budget: 0.15, purpose: 0.15, perf: 0.15, economy: 0.05, luxury: 0.35, value: 0.15 };
    default:
      return base;
  }
}

function clamp(n, min, max) {
  return Math.max(min, Math.min(max, n));
}

function matchTier(score) {
  if (score >= 90) return { label: "Excelente", className: "tier-excellent" };
  if (score >= 75) return { label: "Muy bueno", className: "tier-great" };
  if (score >= 60) return { label: "Bueno", className: "tier-good" };
  if (score >= 45) return { label: "Aceptable", className: "tier-ok" };
  return { label: "Bajo", className: "tier-low" };
}

// ─── Recommend pipeline ───────────────────────────────────

function recommend() {
  const f = getFilters();
  const ranked = AIRCRAFT.filter((p) => hardFilter(p, f)).map((p) => ({
    plane: p,
    score: scorePlane(p, f),
    price: effectivePrice(p, f.newness),
  }));

  ranked.sort((a, b) => {
    switch (f.sort) {
      case "price-asc":
        return a.price - b.price;
      case "price-desc":
        return b.price - a.price;
      case "range":
        return b.plane.rangeNm - a.plane.rangeNm;
      case "speed":
        return b.plane.cruiseKt - a.plane.cruiseKt;
      default:
        return b.score - a.score || a.price - b.price;
    }
  });

  return { ranked, filters: f };
}

// ─── Render ───────────────────────────────────────────────

function typeBadge(type) {
  return `<span class="type-badge type-${type}">${TYPE_LABELS[type] || type}</span>`;
}

function planeCard(item, { showScore = true, rank = null } = {}) {
  const { plane, score, price } = item;
  const tier = matchTier(score);
  const inCompare = state.compareIds.has(plane.id);

  return `
    <article class="plane-card card" data-id="${plane.id}">
      ${rank != null ? `<span class="rank-badge">#${rank}</span>` : ""}
      <div class="plane-card-top">
        ${typeBadge(plane.type)}
        ${showScore ? `<span class="match-pill ${tier.className}" title="Compatibilidad">${score}% · ${tier.label}</span>` : ""}
      </div>
      <h3 class="plane-name">${escapeHtml(plane.name)}</h3>
      <p class="plane-mfr">${escapeHtml(plane.manufacturer)}</p>
      <p class="plane-summary">${escapeHtml(plane.summary)}</p>
      <dl class="plane-specs">
        <div><dt>Precio ref.</dt><dd>${formatUSD(price)}</dd></div>
        <div><dt>Asientos</dt><dd>${plane.seats}</dd></div>
        <div><dt>Autonomía</dt><dd>${formatNum(plane.rangeNm)} nm</dd></div>
        <div><dt>Crucero</dt><dd>${plane.cruiseKt} kt</dd></div>
      </dl>
      <div class="plane-tags">
        ${plane.tags.slice(0, 3).map((t) => `<span class="tag">${escapeHtml(t)}</span>`).join("")}
      </div>
      <div class="plane-actions">
        <button type="button" class="btn btn-primary btn-sm" data-action="detail" data-id="${plane.id}">Ver detalle</button>
        <button type="button" class="btn btn-secondary btn-sm ${inCompare ? "is-active" : ""}" data-action="compare-toggle" data-id="${plane.id}">
          ${inCompare ? "En comparador" : "Comparar"}
        </button>
      </div>
    </article>
  `;
}

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function renderResults() {
  const { ranked } = recommend();
  const grid = $("#results-grid");
  const empty = $("#empty-state");
  const summary = $("#results-summary");

  if (ranked.length === 0) {
    grid.innerHTML = "";
    empty.hidden = false;
    summary.textContent = "0 coincidencias";
    return;
  }

  empty.hidden = true;
  summary.textContent = `${ranked.length} aeronave${ranked.length === 1 ? "" : "s"} · ordenadas por tu criterio`;
  grid.innerHTML = ranked.map((item, i) => planeCard(item, { showScore: true, rank: i + 1 })).join("");
}

function renderCatalog() {
  const q = ($("#search").value || "").trim().toLowerCase();
  const f = getFilters();
  let list = AIRCRAFT.map((p) => ({
    plane: p,
    score: 0,
    price: effectivePrice(p, f.newness),
  }));

  if (q) {
    list = list.filter(({ plane }) => {
      const hay = [
        plane.name,
        plane.manufacturer,
        plane.type,
        TYPE_LABELS[plane.type],
        ...plane.tags,
        ...plane.purposes,
      ]
        .join(" ")
        .toLowerCase();
      return hay.includes(q);
    });
  }

  list.sort((a, b) => a.price - b.price);
  $("#catalog-grid").innerHTML = list
    .map((item) => planeCard(item, { showScore: false }))
    .join("");
}

function openDetail(id) {
  const plane = AIRCRAFT.find((p) => p.id === id);
  if (!plane) return;
  const f = getFilters();
  const price = effectivePrice(plane, f.newness);
  const score = hardFilter(plane, f) ? scorePlane(plane, f) : null;
  const tier = score != null ? matchTier(score) : null;

  $("#modal-body").innerHTML = `
    <div class="detail-hero">
      ${typeBadge(plane.type)}
      ${tier ? `<span class="match-pill ${tier.className}">${score}% · ${tier.label}</span>` : `<span class="match-pill tier-low">Fuera de filtros actuales</span>`}
      <h2>${escapeHtml(plane.name)}</h2>
      <p class="plane-mfr">${escapeHtml(plane.manufacturer)} · desde ${plane.yearIntro}</p>
    </div>
    <p class="detail-summary">${escapeHtml(plane.summary)}</p>
    <div class="detail-prices">
      <div class="price-box">
        <span>Nuevo (est.)</span>
        <strong>${formatUSD(plane.newPrice)}</strong>
      </div>
      <div class="price-box">
        <span>Usado típico (est.)</span>
        <strong>${formatUSD(plane.usedPrice)}</strong>
      </div>
      <div class="price-box">
        <span>Costo horario (est.)</span>
        <strong>${formatUSD(plane.hourlyCost)}/h</strong>
      </div>
    </div>
    <dl class="detail-grid">
      <div><dt>Asientos</dt><dd>${plane.seats}</dd></div>
      <div><dt>Autonomía</dt><dd>${formatNum(plane.rangeNm)} nm</dd></div>
      <div><dt>Crucero</dt><dd>${plane.cruiseKt} kt</dd></div>
      <div><dt>Techo</dt><dd>${formatNum(plane.ceilingFt)} ft</dd></div>
      <div><dt>Motores</dt><dd>${plane.engines}</dd></div>
      <div><dt>Usos ideales</dt><dd>${plane.purposes.map((p) => PURPOSE_LABELS[p] || p).join(", ")}</dd></div>
    </dl>
    <div class="pros-cons">
      <div>
        <h4>Ventajas</h4>
        <ul>${plane.pros.map((x) => `<li>${escapeHtml(x)}</li>`).join("")}</ul>
      </div>
      <div>
        <h4>A considerar</h4>
        <ul>${plane.cons.map((x) => `<li>${escapeHtml(x)}</li>`).join("")}</ul>
      </div>
    </div>
    <div class="plane-tags detail-tags">
      ${plane.tags.map((t) => `<span class="tag">${escapeHtml(t)}</span>`).join("")}
    </div>
    <div class="plane-actions detail-actions">
      <button type="button" class="btn btn-secondary" data-action="compare-toggle" data-id="${plane.id}">
        ${state.compareIds.has(plane.id) ? "Quitar del comparador" : "Sumar al comparador"}
      </button>
    </div>
  `;

  const modal = $("#detail-modal");
  if (!modal.open) modal.showModal();
  state.detailId = id;
}

function updateCompareUI() {
  const btn = $("#btn-compare");
  const n = state.compareIds.size;
  $("#compare-count").textContent = String(n);
  btn.hidden = n === 0;
}

function openCompare() {
  const ids = [...state.compareIds];
  if (ids.length === 0) return;
  const f = getFilters();
  const planes = ids.map((id) => AIRCRAFT.find((p) => p.id === id)).filter(Boolean);

  const rows = [
    ["Modelo", (p) => escapeHtml(p.name)],
    ["Fabricante", (p) => escapeHtml(p.manufacturer)],
    ["Tipo", (p) => TYPE_LABELS[p.type]],
    ["Precio ref.", (p) => formatUSD(effectivePrice(p, f.newness))],
    ["Nuevo est.", (p) => formatUSD(p.newPrice)],
    ["Usado est.", (p) => formatUSD(p.usedPrice)],
    ["Asientos", (p) => p.seats],
    ["Autonomía (nm)", (p) => formatNum(p.rangeNm)],
    ["Crucero (kt)", (p) => p.cruiseKt],
    ["Techo (ft)", (p) => formatNum(p.ceilingFt)],
    ["Costo/hora", (p) => formatUSD(p.hourlyCost)],
    ["Match actual", (p) => (hardFilter(p, f) ? `${scorePlane(p, f)}%` : "—")],
    ["Usos", (p) => p.purposes.map((x) => PURPOSE_LABELS[x] || x).join(", ")],
  ];

  let html = `<table class="compare-table"><thead><tr><th></th>`;
  planes.forEach((p) => {
    html += `<th>${escapeHtml(p.name)} <button type="button" class="link-btn" data-action="compare-remove" data-id="${p.id}">Quitar</button></th>`;
  });
  html += `</tr></thead><tbody>`;
  rows.forEach(([label, fn], i) => {
    html += `<tr class="${i % 2 ? "alt" : ""}"><th scope="row">${label}</th>`;
    planes.forEach((p) => {
      html += `<td>${fn(p)}</td>`;
    });
    html += `</tr>`;
  });
  html += `</tbody></table>`;

  if (planes.length < 2) {
    html += `<p class="compare-hint">Sumá al menos 2 aviones para comparar lado a lado. Máximo 3.</p>`;
  }

  $("#compare-body").innerHTML = html;
  const modal = $("#compare-modal");
  if (!modal.open) modal.showModal();
}

// ─── Labels for sliders ───────────────────────────────────

function syncLabels() {
  $("#budget-label").textContent = formatUSD(Number($("#budget").value));
  $("#seats-label").textContent = $("#seats").value;
  $("#range-label").textContent = formatNum(Number($("#range").value));
  $("#speed-label").textContent = $("#speed").value;
}

function refresh() {
  syncLabels();
  renderResults();
  renderCatalog();
  updateCompareUI();
}

function resetFilters() {
  $("#budget").value = 2000000;
  $("#budget-min").value = "";
  $("#purpose").value = "any";
  $$("#type-filters input").forEach((el) => {
    el.checked = true;
  });
  $("#seats").value = 2;
  $("#range").value = 300;
  $("#speed").value = 100;
  $("#newness").value = "any";
  $("#priority").value = "balanced";
  $("#sort").value = "match";
  refresh();
}

// ─── Events ───────────────────────────────────────────────

function onDelegatedClick(e) {
  const btn = e.target.closest("[data-action]");
  if (!btn) return;
  const action = btn.dataset.action;
  const id = btn.dataset.id;

  if (action === "detail") {
    openDetail(id);
  } else if (action === "compare-toggle") {
    if (state.compareIds.has(id)) {
      state.compareIds.delete(id);
    } else {
      if (state.compareIds.size >= 3) {
        alert("Podés comparar hasta 3 aviones. Quitá uno del comparador primero.");
        return;
      }
      state.compareIds.add(id);
    }
    updateCompareUI();
    // re-render cards to update button state
    renderResults();
    renderCatalog();
    if ($("#detail-modal").open && state.detailId) openDetail(state.detailId);
    if ($("#compare-modal").open) openCompare();
  } else if (action === "compare-remove") {
    state.compareIds.delete(id);
    updateCompareUI();
    renderResults();
    renderCatalog();
    if (state.compareIds.size === 0) $("#compare-modal").close();
    else openCompare();
  }
}

function init() {
  $("#stat-count").textContent = String(AIRCRAFT.length);

  const filterInputs = [
    "#budget",
    "#budget-min",
    "#purpose",
    "#seats",
    "#range",
    "#speed",
    "#newness",
    "#priority",
    "#sort",
  ];
  filterInputs.forEach((sel) => {
    $(sel).addEventListener("input", refresh);
    $(sel).addEventListener("change", refresh);
  });
  $$("#type-filters input").forEach((el) => el.addEventListener("change", refresh));
  $("#search").addEventListener("input", renderCatalog);
  $("#btn-reset").addEventListener("click", resetFilters);
  $("#btn-compare").addEventListener("click", openCompare);

  document.addEventListener("click", onDelegatedClick);

  $("#modal-close").addEventListener("click", () => $("#detail-modal").close());
  $("#compare-close").addEventListener("click", () => $("#compare-modal").close());

  // Close dialog on backdrop click
  ["#detail-modal", "#compare-modal"].forEach((sel) => {
    $(sel).addEventListener("click", (e) => {
      if (e.target === e.currentTarget) e.currentTarget.close();
    });
  });

  refresh();
}

document.addEventListener("DOMContentLoaded", init);
