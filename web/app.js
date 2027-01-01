/* AI Inflation Expectations Panel: renders data/*.json written by hfie/site.py. */
"use strict";

const Q = {
  q4: { short: "Q4", label: "Expected inflation, next 12 months", unit: "%" },
  q5: { short: "Q5", label: "Expected inflation, 12 months starting 4 years ahead", unit: "%" },
  q1: { short: "Q1", label: "Perceived inflation, last 12 months", unit: "%" },
  q2_mean: { short: "Q2 mean", label: "Mean of the 1-year probability distribution", unit: "%" },
  q3_mean: { short: "Q3 mean", label: "Mean of the 5-year probability distribution", unit: "%" },
  q2_sd: { short: "Q2 SD", label: "Uncertainty of the 1-year distribution (SD)", unit: "pp" },
  q3_sd: { short: "Q3 SD", label: "Uncertainty of the 5-year distribution (SD)", unit: "pp" },
};
const ARM_LABEL = { none: "No news", general: "General news", economy: "Economy news", politics: "Politics news", entertainment: "Entertainment (placebo)" };
const ARM_SHORT = { none: "No news", general: "General", economy: "Economy", politics: "Politics", entertainment: "Entertainment" };
const ARM_COLOR = { none: "var(--c-none)", general: "var(--c1)", economy: "var(--c2)", politics: "var(--c3)", entertainment: "var(--c4)" };
const PERSONA_LABEL = { generic: "Generic agent", household: "Household head", firm: "Firm CEO", forecaster: "Forecaster" };
const SERIES_COLORS = ["var(--c1)", "var(--c2)", "var(--c3)", "var(--c4)", "var(--c5)", "var(--c6)", "var(--c7)", "var(--c8)"];
const f2 = d3.format(".2f"), s2 = d3.format("+.2f"), pct = d3.format(".0%"), usd = d3.format("$.2f"), usd3 = d3.format("$.3f"), int = d3.format(",.0f");
const etFmt = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", month: "short", day: "numeric", hour: "numeric" });
const etDay = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", month: "short", day: "numeric" });
const etMonth = new Intl.DateTimeFormat("en-US", { timeZone: "UTC", month: "short", year: "numeric" });
const PERIOD_LABEL = { wave: "Every wave", day: "Daily", week: "Weekly", month: "Monthly" };
const PERIOD_NOUN = { wave: "wave", day: "day", week: "week", month: "month" };
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

/* Group waves into calendar periods (New York dates). Each period: {id, label, slot_utc, idx: [wave indices]}. */
function periods(kind) {
  const waves = S.index.waves;
  if (kind === "wave") return waves.map((w, i) => ({ id: w.id, label: w.label, slot_utc: w.slot_utc, idx: [i] }));
  const out = new Map();
  waves.forEach((w, i) => {
    const [y, m, d] = w.slot_et.slice(0, 10).split("-").map(Number);
    let start, label;
    if (kind === "day") { start = new Date(Date.UTC(y, m - 1, d, 12)); label = `${WEEKDAYS[start.getUTCDay()]} ${MONTHS[m - 1]} ${d}, ${y}`; }
    else if (kind === "week") {
      const t = new Date(Date.UTC(y, m - 1, d, 12));
      start = new Date(+t - ((t.getUTCDay() + 6) % 7) * 864e5);
      label = `Week of ${MONTHS[start.getUTCMonth()]} ${start.getUTCDate()}, ${start.getUTCFullYear()}`;
    } else { start = new Date(Date.UTC(y, m - 1, 1, 12)); label = `${MONTHS[m - 1]} ${y}`; }
    const id = start.toISOString().slice(0, 10);
    if (!out.has(id)) out.set(id, { id, label, slot_utc: start.toISOString(), idx: [] });
    out.get(id).idx.push(i);
  });
  return [...out.values()];
}
const meanOf = (xs) => { const v = xs.filter((x) => x != null); return v.length ? d3.mean(v) : null; };

const S = {
  index: null, rows: new Map(), waveCache: new Map(),
  ov: { period: "wave", q: "q4", split: "arm", model: -1, persona: -1, arm: -1, hidden: new Set() },
  wv: { id: null, qHeat: "q4", aHeat: -1, qEff: "q4", aNews: "economy", qBins: "q2" },
};

/* ------------------------------------------------------------------ helpers */
const $ = (id) => document.getElementById(id);
const el = (tag, attrs = {}, ...kids) => {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === "class") n.className = v; else if (k === "text") n.textContent = v;
    else if (k.startsWith("on")) n.addEventListener(k.slice(2), v); else if (v !== undefined && v !== null) n.setAttribute(k, v);
  }
  kids.flat().forEach((c) => c != null && n.append(c instanceof Node ? c : document.createTextNode(c)));
  return n;
};
const key = (w, m, p, a) => `${w}|${m}|${p}|${a}`;
function val(w, m, p, a, q) {
  const r = S.rows.get(key(w, m, p, a));
  if (!r) return null;
  const i = S.index.series_fields.indexOf(q);
  return r[i];
}
const fmtQ = (q, v) => (v == null ? "—" : f2(v));
const tip = $("tip");
function showTip(ev, head, lines) {
  tip.replaceChildren(el("div", { class: "h", text: head }), ...lines.map(([sw, name, value]) =>
    el("div", { class: "r" }, el("span", {}, sw ? el("i", { class: "sw dot", style: `background:${sw}` }) : null, name), el("b", { text: value }))));
  tip.hidden = false;
  const w = tip.offsetWidth, h = tip.offsetHeight;
  let x = ev.clientX + 14, y = ev.clientY + 14;
  if (x + w > window.innerWidth - 8) x = ev.clientX - w - 14;
  if (y + h > window.innerHeight - 8) y = ev.clientY - h - 14;
  tip.style.left = Math.max(8, x) + "px"; tip.style.top = Math.max(8, y) + "px";
}
const hideTip = () => { tip.hidden = true; };
function seg(id, options, get, set) {
  const box = $(id);
  box.replaceChildren(...Object.entries(options).map(([k, label]) => el("button", {
    type: "button", "aria-pressed": String(String(get()) === String(k)), text: label,
    onclick: () => { set(k); box.querySelectorAll("button").forEach((b, i) => b.setAttribute("aria-pressed", String(Object.keys(options)[i] === String(k)))); },
  })));
}
function select(id, options, value, onchange) {
  const s = $(id);
  s.replaceChildren(...options.map(([v, label]) => el("option", { value: v, text: label })));
  s.value = String(value);
  s.onchange = () => onchange(s.value);
}
function tile(k, v, unit, d) {
  return el("div", { class: "tile" }, el("span", { class: "k", text: k }),
    el("span", { class: "v" }, v, unit ? el("small", { text: unit }) : null), d ? el("span", { class: "d", text: d }) : null);
}
function legend(boxId, items, hidden, onToggle) {
  $(boxId).replaceChildren(...items.map((it) => {
    const b = el("button", { type: "button", "aria-pressed": String(!(hidden && hidden.has(it.key))) },
      el("i", { class: it.dot ? "sw dot" : "sw", style: `background:${it.color}` }), it.label);
    if (onToggle) b.addEventListener("click", () => onToggle(it.key)); else b.disabled = true;
    return b;
  }));
}
function measure(svg, texts, size = 12) {
  const g = svg.append("g").attr("opacity", 0);
  const w = d3.max(texts, (t) => g.append("text").attr("font-size", size).text(t).node().getComputedTextLength()) || 0;
  g.remove();
  return w;
}

/* ------------------------------------------------------------------ line chart over waves */
function lineChart(box, { series, waves, unit, zeroLine = false, monthly = false }) {
  box.replaceChildren();
  const W = box.clientWidth || 600, H = Math.round(Math.max(260, Math.min(400, W * 0.42)));
  const svg = d3.select(box).append("svg").attr("width", "100%").attr("viewBox", `0 0 ${W} ${H}`).attr("height", H);
  const vis = series.filter((s) => s.points.some((p) => p.v != null));
  if (!vis.length) { svg.append("text").attr("x", 0).attr("y", 24).attr("fill", "var(--ink-3)").attr("font-size", 13).text("No answers for this selection yet."); return; }
  const times = waves.map((w) => new Date(w.slot_utc));
  const vals = vis.flatMap((s) => s.points.map((p) => p.v)).filter((v) => v != null);
  let [lo, hi] = d3.extent(zeroLine ? vals.concat([0]) : vals);
  const pad = Math.max(0.15, (hi - lo) * 0.12); lo -= pad; hi += pad;
  const y0 = d3.scaleLinear([lo, hi], [H - 30, 14]).nice(6);
  const yTicks = y0.ticks(6);
  const left = measure(svg, yTicks.map((t) => d3.format("~g")(t)), 11) + 14;
  const endLabels = vis.length <= 6;
  const right = endLabels ? Math.min(170, measure(svg, vis.map((s) => `${s.label} ${f2(s.points.at(-1)?.v ?? 0)}`), 11.5) + 16) : 12;
  let [t0, t1] = d3.extent(times);
  if (+t0 === +t1) { t0 = new Date(+t0 - 6 * 3600e3); t1 = new Date(+t1 + 6 * 3600e3); }
  const span = t1 - t0;
  const x = d3.scaleUtc([new Date(+t0 - span * 0.03), new Date(+t1 + span * 0.03)], [left, W - right]);
  const y = y0;
  const g = svg.append("g");
  g.selectAll("line.gy").data(yTicks).join("line").attr("x1", left).attr("x2", W - right).attr("y1", y).attr("y2", y)
    .attr("stroke", (t) => (zeroLine && t === 0 ? "var(--ink-3)" : "var(--line)")).attr("stroke-width", (t) => (zeroLine && t === 0 ? 1.2 : 1));
  g.selectAll("text.ty").data(yTicks).join("text").attr("x", left - 8).attr("y", y).attr("dy", "0.32em").attr("text-anchor", "end")
    .attr("font-size", 11).attr("fill", "var(--ink-3)").text((t) => d3.format("~g")(t));
  g.append("text").attr("x", left - 8).attr("y", 6).attr("text-anchor", "end").attr("font-size", 11).attr("fill", "var(--ink-3)").text(unit);
  const nTicks = Math.max(2, Math.min(7, Math.floor((W - left - right) / 110)));
  const xt = times.length <= nTicks ? times : x.ticks(nTicks);
  g.selectAll("text.tx").data(xt).join("text").attr("x", x).attr("y", H - 8).attr("text-anchor", "middle").attr("font-size", 11)
    .attr("fill", "var(--ink-3)").text((t) => (monthly ? etMonth.format(t) : span > 3 * 864e5 ? etDay.format(t) : etFmt.format(t)));
  const line = d3.line().defined((p) => p.v != null).x((p) => x(p.t)).y((p) => y(p.v));
  for (const s of vis) {
    const pts = s.points.map((p, i) => ({ t: times[i], v: p.v }));
    g.append("path").datum(pts).attr("fill", "none").attr("stroke", s.color).attr("stroke-width", s.width || 2)
      .attr("stroke-dasharray", s.dash || null).attr("stroke-linejoin", "round").attr("stroke-linecap", "round").attr("d", line);
    g.selectAll(null).data(pts.filter((p) => p.v != null)).join("circle").attr("cx", (p) => x(p.t)).attr("cy", (p) => y(p.v))
      .attr("r", times.length > 40 ? 0 : 3.2).attr("fill", s.color).attr("stroke", "var(--surface)").attr("stroke-width", 1.2);
  }
  if (endLabels) {
    const labs = vis.map((s) => { const last = [...s.points].reverse().find((p) => p.v != null); return { s, v: last.v, y: y(last.v) }; })
      .sort((a, b) => a.y - b.y);
    for (let i = 1; i < labs.length; i++) if (labs[i].y - labs[i - 1].y < 14) labs[i].y = labs[i - 1].y + 14;
    g.selectAll("text.end").data(labs).join("text").attr("x", W - right + 8).attr("y", (d) => d.y).attr("dy", "0.32em")
      .attr("font-size", 11.5).attr("fill", "var(--ink-2)").text((d) => `${d.s.label} `)
      .append("tspan").attr("font-weight", 600).attr("fill", "var(--ink)").text((d) => f2(d.v));
  }
  // crosshair
  const rule = g.append("line").attr("y1", 10).attr("y2", H - 30).attr("stroke", "var(--ink-3)").attr("stroke-width", 1).attr("opacity", 0);
  svg.append("rect").attr("x", left).attr("y", 0).attr("width", W - left - right).attr("height", H - 24).attr("fill", "transparent")
    .on("mousemove", (ev) => {
      const [mx] = d3.pointer(ev);
      const i = d3.minIndex(times, (t) => Math.abs(x(t) - mx));
      rule.attr("x1", x(times[i])).attr("x2", x(times[i])).attr("opacity", 0.5);
      const lines = vis.map((s) => [s.color, s.label, s.points[i].v == null ? "—" : f2(s.points[i].v)])
        .sort((a, b) => (parseFloat(b[2]) || -99) - (parseFloat(a[2]) || -99));
      showTip(ev, waves[i].label, lines);
    })
    .on("mouseleave", () => { rule.attr("opacity", 0); hideTip(); });
}

/* ------------------------------------------------------------------ dot plot of effects (one wave) */
function dotPlot(box, rows, models) {
  box.replaceChildren();
  const W = box.clientWidth || 600, rowH = 30, top = 26, H = top + rowH * models.length + 6;
  const svg = d3.select(box).append("svg").attr("width", "100%").attr("viewBox", `0 0 ${W} ${H}`).attr("height", H);
  const left = measure(svg, models) + 16;
  const ext = (d3.max(rows, (r) => Math.abs(r.effect)) || 1) * 1.1;
  const x = d3.scaleLinear([-ext, ext], [left, W - 12]).nice();
  const y = (i) => top + rowH * i + rowH / 2;
  svg.selectAll("line.gx").data(x.ticks(6)).join("line").attr("x1", x).attr("x2", x).attr("y1", top - 6).attr("y2", H - 2)
    .attr("stroke", (t) => (t === 0 ? "var(--ink-3)" : "var(--line)")).attr("stroke-width", (t) => (t === 0 ? 1.3 : 1));
  svg.selectAll("text.tx").data(x.ticks(6)).join("text").attr("x", x).attr("y", top - 12).attr("text-anchor", "middle")
    .attr("font-size", 11).attr("fill", "var(--ink-3)").text((t) => (t > 0 ? "+" : "") + d3.format("~g")(t));
  models.forEach((m, i) => {
    svg.append("line").attr("x1", left).attr("x2", W - 12).attr("y1", y(i)).attr("y2", y(i)).attr("stroke", "var(--line)");
    svg.append("text").attr("x", 0).attr("y", y(i)).attr("dy", "0.33em").attr("font-size", 12)
      .attr("font-weight", m === "All models" ? 600 : 400).attr("fill", "var(--ink)").text(m);
  });
  const off = { general: -6, economy: -2, politics: 2, entertainment: 6 };
  svg.selectAll("circle").data(rows).join("circle").attr("cx", (r) => x(r.effect)).attr("cy", (r) => y(models.indexOf(r.model)) + off[r.arm])
    .attr("r", (r) => (r.model === "All models" ? 6.5 : 5)).attr("fill", (r) => ARM_COLOR[r.arm]).attr("stroke", "var(--surface)").attr("stroke-width", 1.5)
    .on("mousemove", (ev, r) => showTip(ev, `${r.model} · ${ARM_LABEL[r.arm]}`, [[null, "Effect", `${s2(r.effect)} pp`], [null, "With this news", f2(r.level)], [null, "No news", f2(r.base)]]))
    .on("mouseleave", hideTip);
}

/* ------------------------------------------------------------------ heat table */
function heatTable(table, rowsLabels, colKeys, colLabels, getV) {
  const cells = rowsLabels.map(([rk, rl]) => colKeys.map((ck) => getV(rk, ck)));
  const inner = cells.slice(0, -1).flatMap((r) => r.slice(0, -1)).filter((v) => v != null);
  const [lo, hi] = d3.extent(inner);
  const head = el("thead", {}, el("tr", {}, el("th", { text: "" }), ...colLabels.map((c) => el("th", { text: c }))));
  const body = el("tbody", {}, ...rowsLabels.map(([rk, rl], i) => el("tr", { class: i === rowsLabels.length - 1 ? "all" : "" },
    el("td", { text: rl }), ...cells[i].map((v, j) => {
      const td = el("td", { text: fmtQ(null, v) });
      const isInner = i < rowsLabels.length - 1 && j < colKeys.length - 1;
      if (v != null && isInner && hi > lo) td.style.background = `color-mix(in srgb, var(--heat) ${Math.round(5 + 42 * (v - lo) / (hi - lo))}%, transparent)`;
      return td;
    }))));
  table.replaceChildren(head, body);
}

/* ------------------------------------------------------------------ simple row table */
function rowTable(table, cols, rows, onRow) {
  table.replaceChildren(
    el("thead", {}, el("tr", {}, ...cols.map((c) => el("th", { text: c.label })))),
    el("tbody", {}, ...rows.map((r) => {
      const tr = el("tr", { class: onRow ? "link" : "" }, ...cols.map((c) => {
        const v = c.get ? c.get(r) : r[c.key];
        const out = v == null || (typeof v === "number" && Number.isNaN(v)) ? "—" : c.fmt ? c.fmt(v) : v;
        return el("td", { class: c.wrap ? "wrap" : "" }, out instanceof Node ? out : String(out));
      }));
      if (onRow) { tr.tabIndex = 0; tr.addEventListener("click", () => onRow(r)); tr.addEventListener("keydown", (e) => { if (e.key === "Enter") onRow(r); }); }
      return tr;
    })));
}

/* ================================================================== ALL WAVES */
function renderOverview() {
  const I = S.index, waves = I.waves, last = waves.at(-1);
  const totalTrials = d3.sum(waves, (w) => w.n_trials);
  $("ov-status").textContent = `Latest wave ${last.label} · ${waves.length} wave${waves.length === 1 ? "" : "s"} · ${int(totalTrials)} answers`;
  $("ov-lede").replaceChildren(
    `Every four hours, ${last.models.length} AI models answer the New York Fed's inflation-expectations questions.`);
  seg("ov-period", PERIOD_LABEL, () => S.ov.period, (k) => { S.ov.period = k; drawOverviewCharts(); drawWaveTable(); });
  seg("ov-q", Object.fromEntries(Object.entries(Q).map(([k, v]) => [k, `${v.short} · ${v.label.split(",")[0].replace("Mean of the ", "").replace("Uncertainty of the ", "")}`])),
    () => S.ov.q, (k) => { S.ov.q = k; drawOverviewCharts(); });
  seg("ov-split", { arm: "Lines by news arm", persona: "Lines by persona", model: "Lines by model" }, () => S.ov.split, (k) => {
    S.ov.split = k; S.ov.hidden.clear(); drawOverviewCharts();
  });
  select("ov-model", [[-1, "All models"], ...I.models.map((m, i) => [i, m])], S.ov.model, (v) => { S.ov.model = +v; drawOverviewCharts(); });
  select("ov-persona", [[-1, "All personas"], ...I.personas.map((p, i) => [i, PERSONA_LABEL[p]])], S.ov.persona, (v) => { S.ov.persona = +v; drawOverviewCharts(); });
  select("ov-arm", [[-1, "All arms"], ...I.arms.map((a, i) => [i, ARM_SHORT[a]])], S.ov.arm, (v) => { S.ov.arm = +v; drawOverviewCharts(); });
  drawWaveTable();
  drawOverviewCharts();
  drawBenchControls();
  drawBench();
}

/* ------------------------------------------------------------------ external benchmarks (entered by hand) */
const BENCH_SRC = {
  sce: { label: "NY Fed SCE", short: "SCE", color: "var(--c2)", note: "median" },
  spf: { label: "Philadelphia Fed SPF", short: "SPF", color: "var(--c3)", note: "mean" },
  sofie: { label: "SoFiE", short: "SoFiE", color: "var(--c7)", note: "mean" },
  cpi: { label: "Realized CPI", short: "CPI", color: "var(--ink)", note: "" },
};
const BENCH_MONTHS = { "2026-10": "Oct 2026", "2026-11": "Nov 2026" };
/* One row per measure. ai = the AI panel question it lines up with. */
const BENCH = [
  { id: "past", title: "Past 12 months", sub: "Perceived or realized inflation", ai: "q1", items: [
    { src: "sofie", month: "2026-10", v: 2.4, sd: 0.7, what: "Past-year inflation, mean" },
    { src: "cpi", month: "2026-11", v: 3.7, what: "CPI inflation, 12 months to Nov 2026" },
  ] },
  { id: "y1p", title: "Next 12 months", sub: "Point forecast", ai: "q4", items: [
    { src: "sofie", month: "2026-10", v: 3.5, sd: 0.8, what: "1-year expectation, mean" },
    { src: "sce", month: "2026-10", v: 4.10, what: "1-year point prediction, median" },
    { src: "sce", month: "2026-11", v: 4.07, what: "1-year point prediction, median" },
    { src: "spf", month: "2026-11", v: 2.4, what: "CPI forecast for 2027, annual and Q4" },
  ] },
  { id: "y1d", title: "Next 12 months", sub: "From the probability distribution", ai: "q2_mean", items: [
    { src: "sce", month: "2026-10", v: 3.91, what: "1-year ahead, median" },
    { src: "sce", month: "2026-11", v: 3.49, what: "1-year ahead, median" },
    { src: "spf", month: "2026-11", v: 2.64, what: "1-year probability forecast, mean" },
  ] },
  { id: "y5p", title: "Five years ahead", sub: "Point forecast", ai: "q5", items: [
    { src: "sce", month: "2026-10", v: 3.04, what: "5-year point prediction, median" },
    { src: "sce", month: "2026-11", v: 3.16, what: "5-year point prediction, median" },
    { src: "spf", month: "2026-11", survey: "Nov 2025 survey", v: 2.64, sd: 0.28, what: "Average CPI inflation 2026–2030, mean" },
  ] },
  { id: "y5d", title: "Five years ahead", sub: "From the probability distribution", ai: "q3_mean", items: [
    { src: "sce", month: "2026-10", v: 3.00, what: "5-year ahead, median" },
    { src: "sce", month: "2026-11", v: 3.00, what: "5-year ahead, median" },
  ] },
];
const BS = { month: "2026-11", model: -1, persona: -1, arm: 0 };

/* AI panel for a month, question and model/persona/arm choice (-1 = all). */
function aiMonth(month, q, m, p, a) {
  const P = periods("month").find((x) => x.id.slice(0, 7) === month);
  if (!P) return null;
  return meanOf(P.idx.map((w) => val(w, m, p, a, q)));
}
function aiLabel() {
  const I = S.index, parts = [];
  parts.push(BS.model < 0 ? "all models" : I.models[BS.model]);
  parts.push(BS.persona < 0 ? "all personas" : PERSONA_LABEL[I.personas[BS.persona]].toLowerCase());
  parts.push(BS.arm < 0 ? "all news arms" : ARM_LABEL[I.arms[BS.arm]].toLowerCase());
  return parts.join(" · ");
}

function drawBenchControls() {
  const I = S.index;
  seg("ov-bench-month", BENCH_MONTHS, () => BS.month, (k) => { BS.month = k; drawBench(); });
  select("ov-bench-model", [[-1, "All models"], ...I.models.map((m, i) => [i, m])], BS.model, (v) => { BS.model = +v; drawBench(); });
  select("ov-bench-persona", [[-1, "All personas"], ...I.personas.map((p, i) => [i, PERSONA_LABEL[p]])], BS.persona, (v) => { BS.persona = +v; drawBench(); });
  select("ov-bench-arm", [[-1, "All news arms"], ...I.arms.map((a, i) => [i, ARM_LABEL[a]])], BS.arm, (v) => { BS.arm = +v; drawBench(); });
}

function drawBench() {
  const I = S.index, month = BS.month;
  const rows = BENCH.map((b) => {
    const ai = aiMonth(month, b.ai, BS.model, BS.persona, BS.arm);
    const models = I.models.map((m, mi) => ({ m, mi, v: aiMonth(month, b.ai, mi, BS.persona, BS.arm) })).filter((d) => d.v != null);
    return { ...b, aiV: ai, models, marks: b.items.filter((it) => it.month === month) };
  });
  $("ov-bench-who").textContent = `AI panel: ${aiLabel()}, ${BENCH_MONTHS[month]} average`;

  const box = $("ov-bench");
  box.replaceChildren();
  const W = box.clientWidth || 700, narrow = W < 640;
  const svg = d3.select(box).append("svg").attr("width", "100%");
  const left = narrow ? 0 : 190, right = 10, rowH = 92, top = 22;
  const H = top + rows.length * rowH + (narrow ? rows.length * 22 : 0) + 8;
  svg.attr("viewBox", `0 0 ${W} ${H}`).attr("height", H);
  const all = rows.flatMap((r) => [r.aiV, ...r.models.map((d) => d.v), ...r.marks.flatMap((k) => [k.v - (k.sd || 0), k.v + (k.sd || 0)])]).filter((v) => v != null);
  const [lo, hi] = d3.extent(all.concat([3.7]));
  const x = d3.scaleLinear([Math.floor((lo - 0.2) * 2) / 2, Math.ceil((hi + 0.2) * 2) / 2], [left + 6, W - right - 6]);
  const ticks = x.ticks(Math.max(4, Math.min(12, Math.floor((W - left) / 56))));
  const g = svg.append("g");
  g.selectAll(null).data(ticks).join("text").attr("x", x).attr("y", 12).attr("text-anchor", "middle").attr("font-size", 11).attr("fill", "var(--ink-3)").text((t) => `${d3.format("~g")(t)}%`);

  let y = top;
  rows.forEach((r, ri) => {
    const lab = narrow ? 22 : 0, y0 = y, mid = y0 + lab + rowH / 2;
    if (ri % 2 === 0) g.append("rect").attr("x", 0).attr("y", y0).attr("width", W).attr("height", rowH + lab).attr("rx", 8).attr("fill", "var(--ink)").attr("opacity", 0.03);
    const tx = g.append("text").attr("x", narrow ? 8 : 10).attr("y", narrow ? y0 + 16 : mid - 6).attr("font-size", 13).attr("font-weight", 600).attr("fill", "var(--ink)").text(r.title);
    if (narrow) tx.append("tspan").attr("font-weight", 400).attr("fill", "var(--ink-3)").attr("font-size", 12).text(` · ${r.sub.replace("From the probability distribution", "Distribution")}`);
    else {
      g.append("text").attr("x", 10).attr("y", mid + 10).attr("font-size", 12).attr("fill", "var(--ink-3)").text(r.sub);
      g.append("text").attr("x", 10).attr("y", mid + 25).attr("font-size", 11).attr("fill", "var(--ink-3)").text(`AI question ${Q[r.ai].short}`);
    }
    // track
    g.append("line").attr("x1", x.range()[0]).attr("x2", x.range()[1]).attr("y1", mid).attr("y2", mid).attr("stroke", "var(--line-2)");
    g.selectAll(null).data(ticks).join("line").attr("x1", x).attr("x2", x).attr("y1", mid - 3).attr("y2", mid + 3).attr("stroke", "var(--line-2)");
    // realized CPI reference on every row
    g.append("line").attr("x1", x(3.7)).attr("x2", x(3.7)).attr("y1", y0 + lab + 8).attr("y2", y0 + lab + rowH - 8)
      .attr("stroke", "var(--ink)").attr("stroke-dasharray", "4 3").attr("opacity", 0.45);
    // spread across models
    if (r.models.length > 1) {
      const [a, b] = d3.extent(r.models, (d) => d.v);
      g.append("rect").attr("x", x(a)).attr("y", mid - 7).attr("width", Math.max(2, x(b) - x(a))).attr("height", 14).attr("rx", 7)
        .attr("fill", "var(--c1)").attr("opacity", 0.12);
      g.selectAll(null).data(r.models).join("line").attr("x1", (d) => x(d.v)).attr("x2", (d) => x(d.v)).attr("y1", mid - 7).attr("y2", mid + 7)
        .attr("stroke", "var(--c1)").attr("stroke-width", (d) => (d.mi === BS.model ? 2.5 : 1.2)).attr("opacity", (d) => (BS.model < 0 || d.mi === BS.model ? 0.75 : 0.35))
        .on("mousemove", (ev, d) => showTip(ev, d.m, [[null, Q[r.ai].label, `${f2(d.v)}%`]])).on("mouseleave", hideTip);
    }
    // markers + labels (AI above the track, benchmarks below; staggered on collision)
    const marks = [];
    if (r.aiV != null) marks.push({ src: "ai", v: r.aiV, color: "var(--c1)", text: `AI ${f2(r.aiV)}`, up: true });
    r.marks.forEach((k) => marks.push({ ...k, color: BENCH_SRC[k.src].color, text: `${BENCH_SRC[k.src].short}${k.survey ? " (Nov ’25)" : ""} ${f2(k.v)}`, up: false }));
    for (const side of [true, false]) {
      const ms = marks.filter((m) => m.up === side).sort((a, b) => a.v - b.v);
      let lastEnd = [-1e9, -1e9];
      ms.forEach((m) => {
        const w = measure(svg, [m.text], 12) + 6, cx = x(m.v);
        let lvl = cx - w / 2 > lastEnd[0] ? 0 : cx - w / 2 > lastEnd[1] ? 1 : 0;
        if (lvl === 0 && cx - w / 2 <= lastEnd[0]) lvl = 1;
        lastEnd[lvl] = cx + w / 2;
        m.ly = side ? mid - 16 - lvl * 15 : mid + 24 + lvl * 15;
      });
    }
    for (const m of marks) {
      const cx = x(m.v);
      if (m.sd) {
        g.append("line").attr("x1", x(m.v - m.sd)).attr("x2", x(m.v + m.sd)).attr("y1", mid).attr("y2", mid).attr("stroke", m.color).attr("stroke-width", 3).attr("opacity", 0.35);
        for (const e of [m.v - m.sd, m.v + m.sd]) g.append("line").attr("x1", x(e)).attr("x2", x(e)).attr("y1", mid - 5).attr("y2", mid + 5).attr("stroke", m.color).attr("stroke-width", 1.5).attr("opacity", 0.6);
      }
      const shape = m.src === "ai" ? d3.symbolCircle : m.src === "cpi" ? d3.symbolDiamond : m.src === "spf" ? d3.symbolSquare : m.src === "sofie" ? d3.symbolTriangle : d3.symbolCircle;
      g.append("path").attr("d", d3.symbol(shape, m.src === "ai" ? 130 : 95)()).attr("transform", `translate(${cx},${mid})`)
        .attr("fill", m.color).attr("stroke", "var(--surface)").attr("stroke-width", 1.5);
      g.append("text").attr("x", cx).attr("y", m.ly).attr("text-anchor", "middle").attr("font-size", 12).attr("font-weight", m.src === "ai" ? 600 : 500)
        .attr("fill", m.color).text(m.text);
      g.append("circle").attr("cx", cx).attr("cy", mid).attr("r", 11).attr("fill", "transparent")
        .on("mousemove", (ev) => showTip(ev, m.src === "ai" ? `AI panel · ${BENCH_MONTHS[month]}` : `${BENCH_SRC[m.src].label} · ${m.survey || BENCH_MONTHS[month]}`,
          m.src === "ai" ? [[m.color, Q[r.ai].label, `${f2(m.v)}%`], [null, "Respondents", aiLabel()]]
            : [[m.color, m.what, `${f2(m.v)}%`], ...(m.sd ? [[null, "SD across respondents", `${f2(m.sd)} pp`]] : []),
              ...(r.aiV != null ? [[null, "AI panel minus this", `${s2(r.aiV - m.v)} pp`]] : [])]))
        .on("mouseleave", hideTip);
    }
    if (!r.marks.length) g.append("text").attr("x", x.range()[1]).attr("y", mid + 24).attr("text-anchor", "end").attr("font-size", 11.5).attr("fill", "var(--ink-3)").text(`No benchmark for ${BENCH_MONTHS[month]}`);
    y += rowH + lab;
  });

  // gap matrix: AI value, then each benchmark with AI minus benchmark
  const srcs = ["sce", "spf", "sofie", "cpi"];
  const gap = (d) => el("span", { class: `gap ${Math.abs(d) < 0.25 ? "near" : d > 0 ? "hi" : "lo"}`, text: `${s2(d)}` });
  const head = el("thead", {}, el("tr", {}, el("th", { text: "Measure" }), el("th", { text: "AI panel" }), ...srcs.map((s) => el("th", { text: BENCH_SRC[s].label }))));
  const body = el("tbody", {}, ...rows.map((r) => el("tr", {},
    el("td", {}, el("b", { text: r.title }), el("span", { class: "sub", text: ` · ${r.sub}` })),
    el("td", { class: "ai", text: r.aiV == null ? "—" : f2(r.aiV) }),
    ...srcs.map((s) => {
      const k = r.marks.find((m) => m.src === s);
      if (!k) return el("td", { class: "na", text: "—" });
      return el("td", { title: `${k.what}${k.survey ? ` (${k.survey})` : ""}` }, el("span", { class: "bv", text: f2(k.v) }), r.aiV != null ? gap(r.aiV - k.v) : null);
    }))));
  $("ov-bench-tbl").replaceChildren(head, body);
}

function drawWaveTable() {
  const waves = S.index.waves, kind = S.ov.period;
  $("ov-table-title").textContent = kind === "wave" ? "Every wave" : `By ${PERIOD_NOUN[kind]}`;
  $("ov-table-note").textContent = kind === "wave"
    ? "Newest first. Times are the scheduled New York slot. Select a wave to open its full breakdown."
    : `Newest first. Each row averages the waves in that ${PERIOD_NOUN[kind]} (New York dates); trials, rescaled lists and cost are totals.`;
  if (kind !== "wave") {
    const rows = periods(kind).map((P) => {
      const ws = P.idx.map((i) => waves[i]), n = d3.sum(ws, (w) => w.n_trials);
      const avg = (k) => meanOf(ws.map((w) => w[k]));
      return { label: P.label, waves: ws.length, n_trials: n, share_ok: n ? d3.sum(ws, (w) => (w.share_ok ?? 0) * w.n_trials) / n : null,
        n_flagged: d3.sum(ws, (w) => w.n_flagged || 0), none_q4: avg("none_q4"), economy_q4: avg("economy_q4"),
        politics_q4: avg("politics_q4"), entertainment_q4: avg("entertainment_q4"), cost_usd: d3.sum(ws, (w) => w.cost_usd || 0) };
    }).reverse();
    rowTable($("ov-waves"), [
      { label: PERIOD_NOUN[kind][0].toUpperCase() + PERIOD_NOUN[kind].slice(1), key: "label" }, { label: "Waves", key: "waves", fmt: int },
      { label: "Trials", key: "n_trials", fmt: int }, { label: "Fully valid", key: "share_ok", fmt: pct }, { label: "Lists rescaled", key: "n_flagged", fmt: int },
      { label: "1-yr, no news", key: "none_q4", fmt: f2 }, { label: "Economy effect", key: "economy_q4", fmt: s2 },
      { label: "Politics effect", key: "politics_q4", fmt: s2 }, { label: "Placebo effect", key: "entertainment_q4", fmt: s2 }, { label: "Cost", key: "cost_usd", fmt: usd },
    ], rows);
    return;
  }
  rowTable($("ov-waves"), [
    { label: "Wave (New York time)", get: (w) => el("a", { href: `#wave-${w.id}`, text: w.label }) },
    { label: "Trials", key: "n_trials", fmt: int },
    { label: "Fully valid", key: "share_ok", fmt: pct },
    { label: "Lists rescaled", key: "n_flagged", fmt: int },
    { label: "1-yr, no news", key: "none_q4", fmt: f2 },
    { label: "Economy effect", key: "economy_q4", fmt: s2 },
    { label: "Politics effect", key: "politics_q4", fmt: s2 },
    { label: "Placebo effect", key: "entertainment_q4", fmt: s2 },
    { label: "Cost", key: "cost_usd", fmt: usd },
  ], [...waves].reverse(), (w) => { location.hash = `#wave-${w.id}`; });
}

function drawOverviewCharts() {
  const I = S.index, o = S.ov, waves = I.waves, q = o.q, W = waves.map((_, i) => i);
  const P = periods(o.period), pv = (p, m, pe, a, qq) => meanOf(p.idx.map((w) => val(w, m, pe, a, qq)));
  const monthly = o.period === "month";
  $("ov-model").disabled = o.split === "model";
  $("ov-persona").disabled = o.split === "persona";
  $("ov-arm").disabled = o.split === "arm";
  let items;
  if (o.split === "arm") items = I.arms.map((a, ai) => ({ key: a, label: ARM_SHORT[a], color: ARM_COLOR[a], dash: a === "none" ? "5 4" : null,
    points: P.map((p) => ({ v: pv(p, o.model, o.persona, ai, q) })) }));
  else if (o.split === "persona") items = I.personas.map((p, pi) => ({ key: p, label: PERSONA_LABEL[p], color: SERIES_COLORS[pi],
    points: P.map((p) => ({ v: pv(p, o.model, pi, o.arm, q) })) }));
  else items = I.models.map((m, mi) => ({ key: m, label: m, color: SERIES_COLORS[mi % 8],
    points: P.map((p) => ({ v: pv(p, mi, o.persona, o.arm, q) })) }));
  const toggle = (k) => { o.hidden.has(k) ? o.hidden.delete(k) : o.hidden.add(k); drawOverviewCharts(); };
  legend("ov-legend", items, o.hidden, toggle);
  lineChart($("ov-trend"), { series: items.filter((s) => !o.hidden.has(s.key)), waves: P, unit: Q[q].unit, monthly });

  // model x arm heat, averaged over waves
  const rowsL = I.models.map((m, i) => [i, m]).concat([[-1, "All models"]]);
  const cols = I.arms.map((_, i) => i).concat([-1]);
  heatTable($("ov-heat"), rowsL, cols, I.arms.map((a) => ARM_SHORT[a]).concat(["All arms"]),
    (m, a) => d3.mean(W, (w) => val(w, m, o.persona, a, q) ?? undefined) ?? null);

  // trial-to-trial spread, averaged over waves
  const sdRows = I.models.concat(["All models"]).map((m) => {
    const out = { model: m };
    SD_QS.forEach((qq, j) => { out[qq] = d3.mean(waves, (w) => w.trial_sd?.[m]?.[j] ?? undefined) ?? null; });
    return out;
  }).filter((r) => SD_QS.some((qq) => r[qq] != null));
  sdTable($("ov-sd"), sdRows);
}

const SD_QS = ["q1", "q4", "q5", "q2_mean", "q3_mean"];
function sdTable(table, rows) {
  const inner = rows.filter((r) => r.model !== "All models").flatMap((r) => SD_QS.map((q) => r[q])).filter((v) => v != null);
  const hi = d3.max(inner) || 1;
  const heads = SD_QS.map((q) => Q[q].short);
  table.replaceChildren(
    el("thead", {}, el("tr", {}, el("th", { text: "Model" }), ...heads.map((h) => el("th", { text: h })))),
    el("tbody", {}, ...rows.map((r) => el("tr", { class: r.model === "All models" ? "all" : "" }, el("td", { text: r.model }),
      ...SD_QS.map((q) => {
        const td = el("td", { text: r[q] == null ? "—" : f2(r[q]) });
        if (r[q] != null && r.model !== "All models") td.style.background = `color-mix(in srgb, var(--heat) ${Math.round(4 + 44 * r[q] / hi)}%, transparent)`;
        return td;
      })))));
}
function identTable(table, rows) {
  table.replaceChildren(
    el("thead", {}, el("tr", {}, el("th", { text: "Model" }), ...SD_QS.map((q) => el("th", { text: Q[q].short })))),
    el("tbody", {}, ...rows.map((r) => el("tr", { class: r.model === "All models" ? "all" : "" }, el("td", { text: r.model }),
      ...SD_QS.map((q) => {
        const v = r[`identical_${q}`] ?? (q === "q4" ? r.identical_q4 : null);
        const td = el("td", { text: v == null ? "—" : pct(v) });
        if (v != null && r.model !== "All models") td.style.background = `color-mix(in srgb, var(--heat) ${Math.round(4 + 44 * v)}%, transparent)`;
        return td;
      })))));
}

/* ================================================================== ONE WAVE */
async function loadWave(id) {
  const w = S.index.waves.find((x) => x.id === id), month = w.slot_et.slice(0, 7);
  if (!S.waveCache.has(month)) {
    const r = await fetch(`data/${S.index.wave_files[month]}`, { cache: "no-cache" });
    if (!r.ok) throw new Error(`waves ${month}: ${r.status}`);
    S.waveCache.set(month, await r.json());
  }
  return S.waveCache.get(month)[id];
}

async function renderWave(id) {
  const I = S.index, waves = I.waves;
  const wi = id ? waves.findIndex((w) => w.id === id) : waves.length - 1;
  const w = waves[wi < 0 ? waves.length - 1 : wi], idx = waves.indexOf(w);
  S.wv.id = w.id;
  select("wv-select", [...waves].reverse().map((x) => [x.id, x.label]), w.id, (v) => { location.hash = `#wave-${v}`; });
  $("wv-prev").disabled = idx === 0; $("wv-next").disabled = idx === waves.length - 1;
  $("wv-prev").onclick = () => { location.hash = `#wave-${waves[idx - 1].id}`; };
  $("wv-next").onclick = () => { location.hash = `#wave-${waves[idx + 1].id}`; };
  $("wv-title").textContent = w.label;
  const D = await loadWave(w.id);
  const man = D.manifest;
  $("wv-meta").textContent = [`ID ${w.id}`, `${man.trials} trials per cell`].join(" · ");
  const qs = Object.fromEntries(Object.entries(Q).map(([k, v]) => [k, v.short]));
  seg("wv-q-heat", qs, () => S.wv.qHeat, (k) => { S.wv.qHeat = k; drawWaveHeat(idx, D); });
  seg("wv-a-heat", Object.fromEntries([[-1, "All arms"], ...I.arms.map((a, i) => [i, ARM_SHORT[a]])]), () => S.wv.aHeat, (k) => { S.wv.aHeat = +k; drawWaveHeat(idx, D); });
  seg("wv-q-eff", { q4: "Q4", q5: "Q5", q1: "Q1", q2_mean: "Q2 mean", q3_mean: "Q3 mean" }, () => S.wv.qEff, (k) => { S.wv.qEff = k; drawWaveEffects(idx, D); });
  seg("wv-a-news", Object.fromEntries(Object.keys(D.news).map((a) => [a, ARM_SHORT[a]])), () => S.wv.aNews, (k) => { S.wv.aNews = k; drawWaveNews(D); });
  seg("wv-q-bins", { q2: "Q2 · next 12 months", q3: "Q3 · 4–5 years ahead" }, () => S.wv.qBins, (k) => { S.wv.qBins = k; drawWaveBins(D); });
  rowTable($("wv-anchor"), [
    { label: "Model", key: "model" }, { label: "No news", key: "none_q1", fmt: f2 }, { label: "Economy news", key: "econ_q1", fmt: f2 },
    { label: "Spread (SD)", key: "econ_sd", fmt: f2 }, { label: "Range", get: (r) => (r.econ_min == null ? "—" : `${f2(r.econ_min)}–${f2(r.econ_max)}`) },
  ], D.anchor);
  rowTable($("wv-cons"), [
    { label: "Model", key: "model" }, { label: "Q4 point", key: "q4", fmt: f2 }, { label: "Q2 mean", key: "q2_mean", fmt: f2 },
    { label: "Gap, 1 yr", key: "gap_1y", fmt: s2 }, { label: "Q5 point", key: "q5", fmt: f2 }, { label: "Q3 mean", key: "q3_mean", fmt: f2 },
    { label: "Gap, 5 yr", key: "gap_5y", fmt: s2 }, { label: "Chance of deflation, 1 yr", key: "p_deflation", fmt: (v) => `${d3.format(".1f")(v)}%` },
    { label: "Chance of deflation, 5 yr", key: "p_deflation_5y", fmt: (v) => `${d3.format(".1f")(v)}%` },
  ], D.consistency);
  const sdRows = D.trial_sd ? [...D.trial_sd.slice(1), D.trial_sd[0]] : [];
  sdTable($("wv-sd"), sdRows);
  identTable($("wv-ident"), sdRows);
  rowTable($("wv-qual"), [
    { label: "Model", key: "model" }, { label: "All 5 valid", key: "share_ok", fmt: pct }, { label: "Q2 valid", key: "valid_q2", fmt: pct },
    { label: "Q3 valid", key: "valid_q3", fmt: pct }, { label: "Rescaled lists", key: "flagged", fmt: int },
    { label: "Reasoning tokens", key: "reasoning_tokens", fmt: int }, { label: "Seconds", key: "latency_s", fmt: d3.format(".1f") },
    { label: "Cost", key: "cost_usd", fmt: usd3 }, { label: "Share of cost", key: "cost_share", fmt: pct },
  ], D.quality);
  drawWaveHeat(idx, D); drawWaveEffects(idx, D); drawWaveNews(D); drawWaveBins(D);
}

function drawWaveHeat(wi, D) {
  const I = S.index, q = S.wv.qHeat, a = S.wv.aHeat;
  $("wv-heat-note").textContent = `${Q[q].label} · ${a === -1 ? "all news arms" : ARM_LABEL[I.arms[a]]} · mean over trials, ${Q[q].unit === "pp" ? "percentage points" : "percent"}.`;
  const models = D.models.map((m) => [I.models.indexOf(m), m]).concat([[-1, "All models"]]);
  heatTable($("wv-heat"), models, I.personas.map((_, i) => i).concat([-1]), I.personas.map((p) => PERSONA_LABEL[p]).concat(["All personas"]),
    (m, p) => val(wi, m, p, a, q));
}
function drawWaveEffects(wi, D) {
  const I = S.index, q = S.wv.qEff;
  const models = ["All models", ...D.models], rows = [];
  for (const m of models) {
    const mi = m === "All models" ? -1 : I.models.indexOf(m), base = val(wi, mi, -1, 0, q);
    I.arms.slice(1).forEach((a) => { const v = val(wi, mi, -1, I.arms.indexOf(a), q); if (v != null && base != null) rows.push({ model: m, arm: a, effect: v - base, level: v, base }); });
  }
  legend("wv-eff-legend", I.arms.slice(1).map((a) => ({ key: a, label: ARM_LABEL[a], color: ARM_COLOR[a], dot: true })), null, null);
  dotPlot($("wv-eff"), rows, models);
}
function drawWaveNews(D) {
  const a = S.wv.aNews, items = D.news[a] || [];
  $("wv-news-note").textContent = `${items.length} articles shown, identically, to every model in the ${ARM_SHORT[a].toLowerCase()} arm.`;
  rowTable($("wv-news"), [
    { label: "#", get: (r) => items.indexOf(r) + 1 },
    { label: "Article", wrap: true, get: (r) => (r.url ? el("a", { href: r.url, target: "_blank", rel: "noopener", text: r.title }) : r.title) },
    { label: "Source", key: "source" },
  ], items);
}
function drawWaveBins(D) {
  const box = $("wv-bins"), q = S.wv.qBins, rows = D.bins.filter((b) => b.q === q);
  const ymax = d3.max(rows, (r) => d3.max(r.p)) || 1;
  box.replaceChildren(...rows.map((r) => el("figure", {}, el("figcaption", { text: r.model }))));
  [...box.children].forEach((fig, k) => {
    const r = rows[k], W = Math.max(180, fig.clientWidth || 220), H = 118, pb = 18;
    const x = d3.scaleBand(d3.range(10), [0, W]).padding(0.18), y = d3.scaleLinear([0, ymax], [H - pb, 6]);
    const svg = d3.select(fig).append("svg").attr("width", "100%").attr("viewBox", `0 0 ${W} ${H}`).attr("height", H);
    svg.append("line").attr("x1", 0).attr("x2", W).attr("y1", H - pb).attr("y2", H - pb).attr("stroke", "var(--line-2)");
    const zx = (x(4) + x.bandwidth() + x(5)) / 2;
    svg.append("line").attr("x1", zx).attr("x2", zx).attr("y1", 2).attr("y2", H - pb).attr("stroke", "var(--ink-3)").attr("stroke-dasharray", "3 3");
    svg.selectAll("rect").data(r.p.map((v, i) => ({ v: v || 0, i }))).join("rect").attr("x", (d) => x(d.i)).attr("width", x.bandwidth())
      .attr("y", (d) => y(d.v)).attr("height", (d) => Math.max(0, y(0) - y(d.v))).attr("rx", 2)
      .attr("fill", (d) => (d.i < 5 ? "var(--c-none)" : "var(--c1)")).attr("opacity", (d) => (d.i < 5 ? 0.55 : 1))
      .on("mousemove", (ev, d) => showTip(ev, r.model, [[null, D.bin_labels[d.i], `${d3.format(".1f")(d.v)}%`]])).on("mouseleave", hideTip);
    svg.append("text").attr("x", 0).attr("y", H - 4).attr("font-size", 10.5).attr("fill", "var(--ink-3)").text("deflation");
    svg.append("text").attr("x", W).attr("y", H - 4).attr("text-anchor", "end").attr("font-size", 10.5).attr("fill", "var(--ink-3)").text("inflation");
  });
}

/* ================================================================== METHOD */
function renderMethod() {
  const d = S.index.design;
  $("m-models").replaceChildren(el("h3", { text: `${d.models.length} models (OpenRouter IDs)` }),
    el("ul", { class: "models" }, ...d.models.map((m) => el("li", {}, el("span", { class: "pill", text: m })))),
    el("p", { text: `${d.trials} independent trials per model × persona × news arm in every wave.` }));
  $("m-personas").replaceChildren(el("h3", { text: "Personas (added to the system prompt)" }),
    el("dl", { class: "kv" }, ...Object.entries(d.personas).flatMap(([k, v]) => [el("dt", { text: PERSONA_LABEL[k] || k }), el("dd", { text: v || "No role sentence." })])));
  $("m-arms").replaceChildren(el("dl", { class: "kv" }, ...Object.entries(d.arms).flatMap(([k, v]) => [el("dt", { text: ARM_LABEL[k] || k }),
    el("dd", { text: v ? `Search: “${v.replace("{date}", "<wave date>")}”` : "No news at all." })])));
  $("m-system").textContent = d.system_prompt;
  const exP = d.personas.household ? "household" : Object.keys(d.personas).find((k) => d.personas[k]);
  const lastW = S.index.waves.at(-1), t = new Date(lastW.slot_utc);
  const exDate = `${t.toLocaleDateString("en-US", { timeZone: "UTC", weekday: "long" })}, ${t.toLocaleDateString("en-US", { timeZone: "UTC", month: "long" })} ${t.getUTCDate()}, ${t.getUTCFullYear()}`;
  const [pre, post] = d.system_prompt.replace("{date}", exDate).replace("{hour}", String(t.getUTCHours()).padStart(2, "0")).split("{persona}");
  $("m-system-ex").replaceChildren(el("span", { class: "meta", text: `${PERSONA_LABEL[exP] || exP} persona, wave ${lastW.label}: ` }), el("br"),
    (pre || "").trimEnd() + " ", el("b", { text: d.personas[exP] }), " " + (post || "").trimStart());
  $("m-answer").textContent = d.answer_instruction;
  $("m-questions").replaceChildren(...Object.entries(d.questions).map(([k, v]) => el("div", { class: "qblock" }, el("span", { class: "qid", text: k }), el("pre", { class: "qtext", text: v }))));
  const R = S.index.repo;
  $("m-links").replaceChildren(
    el("a", { href: `${R}/tree/main/data/waves`, target: "_blank", rel: "noopener", text: "Wave folders ↗" }),
    el("a", { href: `${R}/tree/main/data/panel`, target: "_blank", rel: "noopener", text: "Monthly panel CSVs ↗" }),
    el("a", { href: `${R}/blob/main/data/waves_index.csv`, target: "_blank", rel: "noopener", text: "Wave index ↗" }),
    el("a", { href: `${R}/blob/main/config.yaml`, target: "_blank", rel: "noopener", text: "Study configuration ↗" }));
}

/* ================================================================== routing + boot */
async function route() {
  const h = location.hash.replace(/^#/, "");
  const view = h.startsWith("wave") ? "wave" : h === "method" ? "method" : "overview";
  const waveId = h.startsWith("wave-") ? h.slice(5) : null;
  document.querySelectorAll(".view").forEach((v) => { v.hidden = v.id !== `view-${view}`; });
  document.querySelectorAll(".nav a[data-view]").forEach((a) => (a.dataset.view === view ? a.setAttribute("aria-current", "page") : a.removeAttribute("aria-current")));
  hideTip();
  try {
    if (view === "overview") renderOverview();
    else if (view === "wave") await renderWave(waveId);
    else renderMethod();
  } catch (e) { console.error(e); $("load-error").hidden = false; }
}

async function boot() {
  try {
    const res = await fetch("data/index.json", { cache: "no-cache" });
    S.index = await res.json();
    const parts = await Promise.all(S.index.series_files.map((f) => fetch(`data/${f}`, { cache: "no-cache" }).then((r) => r.json())));
    for (const p of parts) for (const row of p.rows) S.rows.set(key(row[0], row[1], row[2], row[3]), row);
    $("loading").hidden = true;
    $("repo-link").href = S.index.repo;
    $("foot-updated").textContent = `Updated ${new Date(S.index.generated_utc).toLocaleString("en-US", { timeZone: "America/New_York", dateStyle: "medium", timeStyle: "short" })} ET`;
    if (!S.index.waves.length) { $("loading").hidden = false; $("loading").textContent = "No waves yet."; return; }
    window.addEventListener("hashchange", route);
    let t; window.addEventListener("resize", () => { clearTimeout(t); t = setTimeout(route, 150); });
    route();
  } catch (e) { console.error(e); $("loading").hidden = true; $("load-error").hidden = false; }
}
boot();
