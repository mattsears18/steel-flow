import { Scene3D, STATUS_COLORS, STATUS_LABEL, type CamPreset } from "./render3d";
import { Sim, STATUSES, DEFAULT_PLAN, type Plan, type ShipSeq, type ShopSeq } from "./sim/engine";
import { DEFAULT_FRAME, type FrameParams } from "./sim/frame";
import { DAY, START_MIN, clockLabel, fieldOn, shiftAt, shopOn, tod } from "./sim/calendar";
import { scoreCard, type ScoreCard } from "./sim/score";
import { drawCrane, drawTrips, drawWip, WIP_COLORS, WIP_LABELS } from "./charts";
import { feetInches } from "./sim/shapes";
import { CRANES, chartCapacity, type CraneId } from "./sim/crane";
import { STATIONS } from "./sim/layout";
import { dist } from "./sim/layout";
import { initMobile, isMobile } from "./mobile";
import type { StationId } from "./sim/frame";

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const SPEEDS = [5, 15, 30, 60, 120, 240, 480, 960, 1920]; // sim minutes per real second

const frame: FrameParams = { ...DEFAULT_FRAME };
const plan: Plan = { ...DEFAULT_PLAN, crews: { ...DEFAULT_PLAN.crews } };
let sim = new Sim(frame, plan);
let mode: "sandbox" | "planner" = "sandbox";
document.body.dataset.mode = mode;
let running = true;
let speedIdx = 3;
let ffOff = true;
let fastRun: { until: "week" | "top"; started: number } | null = null;
let lastCard: ScoreCard | null = null;
let acc = 0;

const canvas = $<HTMLCanvasElement>("view");
let view: Scene3D | null = null;
try {
  view = new Scene3D(canvas);
} catch (e) {
  console.warn("WebGL unavailable", e);
  $("webgl-fail").hidden = false;
}

function resize(): void {
  const stage = $("stage");
  const r = stage.getBoundingClientRect();
  const w = Math.max(200, Math.floor(r.width));
  const h = Math.max(200, Math.floor(r.height));
  canvas.style.width = `${w}px`;
  canvas.style.height = `${h}px`;
  view?.resize(w, h);
}
const mobile = initMobile(resize);
window.addEventListener("resize", resize);

function rebuild(): void {
  sim = new Sim(frame, plan);
  view?.setSim(sim);
  acc = 0;
  $("piece").hidden = true;
  updateFrameSummary();
  refreshUi(true);
}

// ---------- controls ----------
function bindRange(id: string, get: () => number, set: (v: number) => void, fmt: (v: number) => string = String): void {
  const el = $<HTMLInputElement>(id);
  const val = $(`val-${id}`);
  el.value = String(get());
  val.textContent = fmt(get());
  el.addEventListener("input", () => {
    set(Number(el.value));
    val.textContent = fmt(Number(el.value));
  });
  el.addEventListener("change", rebuild);
}
for (const st of ["saw", "drill", "fitup", "weld"] as StationId[]) {
  bindRange(`crew-${st}`, () => plan.crews[st], (v) => { plan.crews[st] = v; });
}
bindRange("forklifts", () => plan.forklifts, (v) => { plan.forklifts = v; });
bindRange("trucks", () => plan.trucks, (v) => { plan.trucks = v; });
bindRange("connectors", () => plan.connectors, (v) => { plan.connectors = v; });
bindRange("bolters", () => plan.bolters, (v) => { plan.bolters = v; });
bindRange("bays-x", () => frame.baysX, (v) => { frame.baysX = v; });
bindRange("bays-y", () => frame.baysY, (v) => { frame.baysY = v; });
bindRange("span-x", () => frame.spanX, (v) => { frame.spanX = v; }, (v) => `${v} ft`);
bindRange("span-y", () => frame.spanY, (v) => { frame.spanY = v; }, (v) => `${v} ft`);
bindRange("levels", () => frame.levels, (v) => { frame.levels = v; });
bindRange("story", () => frame.storyH, (v) => { frame.storyH = v; }, (v) => `${v} ft`);

function bindSeg(attr: string, set: (v: string) => void): void {
  const btns = Array.from(document.querySelectorAll<HTMLButtonElement>(`[data-${attr}]`));
  for (const b of btns) {
    b.addEventListener("click", () => {
      btns.forEach((x) => x.classList.toggle("active", x === b));
      set(b.dataset[attr === "shopseq" ? "shopseq" : attr]!);
      rebuild();
    });
  }
}
bindSeg("shifts", (v) => { plan.shifts = Number(v) as 1 | 2 | 3; });
bindSeg("ship", (v) => { plan.shipSeq = v as ShipSeq; });
bindSeg("shopseq", (v) => { plan.shopSeq = v as ShopSeq; });
$<HTMLSelectElement>("crane").addEventListener("change", (e) => { plan.crane = (e.target as HTMLSelectElement).value as CraneId; rebuild(); });
for (const [id, key] of [["dis-rain", "rain"], ["dis-misfab", "misfab"], ["dis-weigh", "weigh"]] as const) {
  $<HTMLInputElement>(id).addEventListener("change", (e) => { plan[key] = (e.target as HTMLInputElement).checked; rebuild(); });
}
const seedEl = $<HTMLInputElement>("seed");
seedEl.value = String(plan.seed);
seedEl.addEventListener("change", () => { plan.seed = Math.abs(parseInt(seedEl.value, 10) || 1); seedEl.value = String(plan.seed); rebuild(); });
$("new-seed").addEventListener("click", () => { plan.seed = 1 + Math.floor(Math.random() * 99999); seedEl.value = String(plan.seed); rebuild(); });

const speedEl = $<HTMLInputElement>("speed");
const fmtSpeed = (m: number) => (m < 60 ? `${m} min/s` : `${m / 60} h/s`);
speedEl.addEventListener("input", () => { speedIdx = Number(speedEl.value); $("val-speed").textContent = fmtSpeed(SPEEDS[speedIdx]); });
$("val-speed").textContent = fmtSpeed(SPEEDS[speedIdx]);
$("play").addEventListener("click", () => { running = !running; $("play").textContent = running ? "Pause" : "Play"; });
$("reset").addEventListener("click", rebuild);
$<HTMLInputElement>("show-heat").addEventListener("change", (e) => { if (view) view.showHeat = (e.target as HTMLInputElement).checked; });
$<HTMLInputElement>("show-labels").addEventListener("change", (e) => { if (view) view.showLabels = (e.target as HTMLInputElement).checked; });
$<HTMLInputElement>("ff-off").addEventListener("change", (e) => { ffOff = (e.target as HTMLInputElement).checked; });
document.querySelectorAll<HTMLButtonElement>("[data-cam]").forEach((b) => b.addEventListener("click", () => view?.setPreset(b.dataset.cam as CamPreset)));

function setMode(m: "sandbox" | "planner"): void {
  mode = m;
  document.body.dataset.mode = mode;
  $("mode-sandbox").classList.toggle("active", m === "sandbox");
  $("mode-planner").classList.toggle("active", m === "planner");
  $("actions-sandbox").hidden = m !== "sandbox";
  $("actions-planner").hidden = m !== "planner";
  $("speed-wrap").hidden = m !== "sandbox";
  if (m === "planner") { running = false; rebuild(); }
  else { running = true; $("play").textContent = "Pause"; }
}
$("mode-sandbox").addEventListener("click", () => setMode("sandbox"));
$("mode-planner").addEventListener("click", () => setMode("planner"));

function startFast(until: "week" | "top"): void {
  rebuild();
  fastRun = { until, started: performance.now() };
  $("run-progress").hidden = false;
  if (isMobile()) mobile.setSheet("collapsed");
}
$("run-week").addEventListener("click", () => startFast("week"));
$("run-top").addEventListener("click", () => startFast("top"));
$("score-close").addEventListener("click", () => { $("score-overlay").hidden = true; });

// Legends.
$("status-legend").innerHTML = STATUSES.map((s) => `<span><i style="background:#${STATUS_COLORS[s].toString(16).padStart(6, "0")}"></i>${STATUS_LABEL[s]}</span>`).join("") + `<span><i style="background:#e0503c"></i>Rework</span>`;
$("wip-legend").innerHTML = (Object.keys(WIP_COLORS) as (keyof typeof WIP_COLORS)[]).map((k) => `<span><i style="background:${WIP_COLORS[k]}"></i>${WIP_LABELS[k]}</span>`).join("");

function updateFrameSummary(): void {
  const f = sim.frame;
  const kinds = { column: 0, girder: 0, beam: 0, infill: 0 };
  for (const m of f.members) kinds[m.kind]++;
  const over = sim.overChartCount();
  $("frame-summary").innerHTML =
    `${f.widthFt}′ × ${f.depthFt}′ × ${f.heightFt}′ tall · ${f.members.length} pieces · ${(f.totalWeightLb / 2000).toFixed(1)} tons<br>` +
    `${kinds.column} columns (${f.params.tier}-story tiers), ${kinds.girder} girders, ${kinds.beam} beams, ${kinds.infill} infill` +
    (over ? `<br><b class="warn">${over} pieces are beyond the ${CRANES[plan.crane].name} chart from every setup. Pick a bigger crane.</b>` : "");
}

// Piece inspector.
if (view) {
  view.onPick = (id) => {
    if (id < 0) { $("piece").hidden = true; return; }
    showPiece(id);
  };
}
$("piece-close").addEventListener("click", () => { $("piece").hidden = true; if (view) view.selected = -1; });
function showPiece(id: number): void {
  const m = sim.members[id];
  const s = sim.ms[id];
  const pads = sim.padsFor(m);
  const set = sim.setPointXZ(m);
  const bestR = Math.min(...sim.site.pads.map((p) => dist(p, set)));
  const model = CRANES[plan.crane];
  const cap = chartCapacity(model, bestR);
  $("piece-body").innerHTML = `
    <div class="pm">${m.mark} <small>${m.shape}</small></div>
    <dl>
      <dt>Grid</dt><dd>${m.grid}${m.kind === "column" ? "" : ` · level ${m.level}`}</dd>
      <dt>Type</dt><dd>${m.kind === "infill" ? "infill beam" : m.kind}</dd>
      <dt>Length</dt><dd>${feetInches(m.lengthFt)}</dd>
      <dt>Weight</dt><dd>${Math.round(m.weightLb).toLocaleString()} lb${m.tabs ? ` · ${m.tabs} shear tabs` : ""}${m.basePlate ? " · base plate" : ""}${m.capPlate ? " · cap plate" : ""}</dd>
      <dt>Status</dt><dd>${STATUS_LABEL[s.status]}${s.rework ? " · reworked" : ""}</dd>
      <dt>Erection seq</dt><dd>#${m.seq} of ${sim.members.length}${m.deps.length ? ` · after ${m.deps.slice(0, 3).map((d) => sim.members[d].mark).join(", ")}${m.deps.length > 3 ? "…" : ""}` : ""}</dd>
      <dt>Crane</dt><dd>${Math.round(bestR)} ft radius · chart ${Math.round(cap).toLocaleString()} lb · ${pads.length ? `${Math.round((100 * (m.weightLb + model.deductLb)) / Math.max(1, cap))}% of chart` : "<b class='warn'>over chart</b>"}</dd>
      <dt>Route</dt><dd>${m.route.map((r) => STATIONS[r].label).join(" → ")}</dd>
    </dl>`;
  $("piece").hidden = false;
}

// ---------- UI refresh ----------
let lastUi = 0;
let fps = 0;
let frames = 0;
let fpsAt = performance.now();
let lastStepMs = 0;
function pct(x: number): string { return `${Math.round(x * 100)}%`; }

function refreshUi(force = false): void {
  const now = performance.now();
  if (!force && now - lastUi < 250) return;
  lastUi = now;
  const t = sim.t;
  const sh = shiftAt(t, plan.shifts);
  const field = fieldOn(t);
  const day = Math.floor((t - START_MIN) / DAY) + 1;
  $("hud-clock").textContent = clockLabel(t);
  $("hud-day").textContent = `Day ${Math.max(1, Math.floor(t / DAY) + 1)}`;
  $("hud-shop").textContent = sh ? `Shop: ${["", "1st", "2nd", "3rd"][sh]} shift` : "Shop: closed";
  const c = sim.crane;
  const fieldText = sim.events.topOutAt >= 0 ? "Field: topped out" : c.mobilizedAt < 0 ? "Field: waiting for first load" : !field ? "Field: off" : sim.raining ? "Field: rain, stood down" : "Field: erecting";
  $("hud-field").textContent = fieldText;
  $("hud-weather").textContent = sim.raining ? "🌧 Rain" : sim.rainToday && t < sim.rainToday.start && plan.rain ? "⛅ Rain later" : "☀ Dry";
  $("hud-prog").textContent = `${sim.erected}/${sim.members.length} erected · ${sim.tripLog.length} trips`;
  $("sheet-clock").textContent = clockLabel(t);
  $("sheet-status").textContent = sim.events.topOutAt >= 0 ? "Topped out" : sh ? "Shop on" : field ? "Field on" : "Off hours";
  $("sheet-prog").textContent = `${sim.erected}/${sim.members.length} up`;
  void day;
  drawWip($<HTMLCanvasElement>("chart-wip"), sim);
  drawCrane($<HTMLCanvasElement>("chart-crane"), sim);
  drawTrips($<HTMLCanvasElement>("chart-trips"), sim);
  $("crane-util").textContent = c.onsiteMin ? pct(c.busyMin / c.onsiteMin) : "—";
  $("truck-trips").textContent = String(sim.tripLog.length);
  // Stations table.
  const sc = scoreCard(sim);
  const top = sc.utilization[0][0];
  const rows: string[] = [];
  const names: Record<StationId, string> = { saw: "Band saw", drill: "Drill & cope", fitup: "Fit-up", weld: "Weld bay" };
  for (const st of Object.values(sim.stations)) {
    const u = st.availMin ? st.busyMin / st.availMin : 0;
    rows.push(row(names[st.id], String(st.crew), String(st.queue.length), u, top === STATIONS[st.id].label));
  }
  const fork = sim.movers.filter((m) => m.type === "forklift");
  const fu = fork.reduce((s, m) => s + m.busyMin, 0) / Math.max(1, fork.reduce((s, m) => s + m.availMin, 0));
  rows.push(row("Yard forklifts", String(fork.length), String(sim.reqs.forklift.length), fu, top === "Yard forklifts"));
  const br = sim.movers.find((m) => m.type === "bridge")!;
  rows.push(row("Bridge crane", "1", String(sim.reqs.bridge.length), br.busyMin / Math.max(1, br.availMin), top === "Shop bridge crane"));
  const waiting = sim.trucks.filter((tr) => tr.state === "idle").length;
  rows.push(row("Trucks", String(plan.trucks), `${waiting} idle`, sim.trucks.reduce((s, tr) => s + (tr.state !== "idle" ? 1 : 0), 0) / plan.trucks, false));
  const lay = sim.ms.filter((s) => s.status === "laydown").length;
  rows.push(row("Erection crane", `${plan.connectors}+rig`, `${lay} laid`, c.onsiteMin ? c.busyMin / c.onsiteMin : 0, top === "Erection crane"));
  rows.push(row("Bolt-up", String(plan.bolters), String(sim.boltQueue.length), sim.boltAvailMin ? sim.boltBusyMin / sim.boltAvailMin : 0, top === "Bolt-up crew"));
  $("stations").querySelector("tbody")!.innerHTML = rows.join("");
  // Log.
  const logs = sim.logs.slice(-14).reverse();
  $("log").innerHTML = logs.map((l) => `<li><time>${clockLabel(l.t)}</time> ${l.text}</li>`).join("");
  $("stat-t").textContent = `${((t - START_MIN) / DAY).toFixed(2)} d`;
  $("stat-n").textContent = String(sim.members.length);
  $("stat-step").textContent = `${lastStepMs.toFixed(1)} ms`;
  $("stat-fps").textContent = String(Math.round(fps));
  if (view && view.selected >= 0 && !$("piece").hidden) showPiece(view.selected);
}

function row(name: string, crew: string, q: string, u: number, hot: boolean): string {
  return `<tr class="${hot ? "hot" : ""}"><td>${name}</td><td>${crew}</td><td>${q}</td><td><span class="ubar"><i style="width:${Math.min(100, u * 100).toFixed(0)}%"></i></span>${pct(u)}</td></tr>`;
}

function money(x: number): string { return `$${Math.round(x).toLocaleString()}`; }

function showScore(kind: "week" | "top"): void {
  const sc = scoreCard(sim);
  const prev = lastCard;
  lastCard = sc;
  $("score-title").textContent = kind === "week" ? "Week 1 score card" : "Job score card";
  $("score-headline").innerHTML = sc.toppedOut
    ? `Topped out in <b>${sc.daysToTopOut!.toFixed(1)}</b> days <small>(${sc.workdaysToTopOut} workdays, ${clockLabel(sim.events.topOutAt)})</small>`
    : `Not topped out · <b>${pct(sc.erectedPct)}</b> erected${sc.projectedDays ? ` <small>· on pace for day ${sc.projectedDays.toFixed(1)}</small>` : ""}`;
  const delta = (cur: number, old: number | undefined | null, lowerBetter = true, fmt = (v: number) => v.toFixed(1)) => {
    if (old === undefined || old === null || !prev) return "";
    const d = cur - old;
    if (Math.abs(d) < 1e-6) return ` <span class="d">=</span>`;
    const good = lowerBetter ? d < 0 : d > 0;
    return ` <span class="d ${good ? "good" : "bad"}">${d > 0 ? "+" : "−"}${fmt(Math.abs(d))}</span>`;
  };
  const idle = Object.entries(sc.idleBy).filter(([, v]) => v > 0.05).map(([k, v]) => `${({ steel: "waiting for steel", boltup: "waiting on bolt-up", rain: "rain", relocate: "setup/walking", chart: "chart" } as Record<string, string>)[k] ?? k} ${v.toFixed(1)} h`).join(", ");
  const days = sc.daysToTopOut ?? sc.projectedDays ?? 0;
  const items: [string, string][] = [
    ["Days to top-out", sc.toppedOut ? `${sc.daysToTopOut!.toFixed(1)}${delta(days, prev?.daysToTopOut ?? prev?.projectedDays)}` : `—${sc.projectedDays ? ` (pace ${sc.projectedDays.toFixed(1)})` : ""}`],
    ["Idle crane hours", `${sc.idleCraneHours.toFixed(1)} h${delta(sc.idleCraneHours, prev?.idleCraneHours)}<small>${idle ? `<br>${idle}` : ""}</small>`],
    ["Crane utilization", `${pct(sc.craneUtil)}${delta(sc.craneUtil * 100, prev ? prev.craneUtil * 100 : null, false, (v) => `${v.toFixed(0)} pts`)}`],
    ["Truck trips", `${sc.truckTrips}${delta(sc.truckTrips, prev?.truckTrips, true, (v) => v.toFixed(0))}`],
    ["Avg truck utilization", `${pct(sc.avgTruckUtil)} of 48,000 lb${delta(sc.avgTruckUtil * 100, prev ? prev.avgTruckUtil * 100 : null, false, (v) => `${v.toFixed(0)} pts`)}`],
    ["Estimated cost", `${money(sc.cost)}${delta(sc.cost, prev?.cost, true, (v) => money(v))}<small><br>shop ${money(sc.costBy.shop)} · yard ${money(sc.costBy.yard)} · trucks ${money(sc.costBy.trucks)} · crane ${money(sc.costBy.crane)} · field ${money(sc.costBy.field)}</small>`],
    ["Cost per ton", `${money(sc.costPerTon)} / ton · ${sc.tons.toFixed(1)} t`],
    ["Bottleneck", sc.bottleneck],
  ];
  if (sc.overChart) items.push(["Over the crane chart", `<b class="warn">${sc.overChart} pieces can't be set</b>`]);
  $("score-list").innerHTML = items.map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join("");
  $("score-note").textContent = prev ? "Deltas compare with your previous run." : "Change the plan and run again to compare.";
  $("score-overlay").hidden = false;
}

// ---------- loop ----------
let last = performance.now();
function loop(now: number): void {
  const dt = Math.min(0.1, (now - last) / 1000);
  last = now;
  frames++;
  if (now - fpsAt > 1000) { fps = (frames * 1000) / (now - fpsAt); frames = 0; fpsAt = now; }
  const t0 = performance.now();
  if (fastRun) {
    const end = fastRun.until === "week" ? START_MIN + 7 * DAY : START_MIN + 60 * DAY;
    const budget = 14; // ms per frame
    while (performance.now() - t0 < budget && sim.t < end && !(fastRun.until === "top" && sim.toppedOut) && !sim.done) sim.step();
    const span = end - START_MIN;
    const f = fastRun.until === "top" ? Math.max(sim.erected / sim.members.length, (sim.t - START_MIN) / span) : (sim.t - START_MIN) / span;
    $("run-bar").style.width = `${Math.min(100, f * 100)}%`;
    if (sim.t >= end || (fastRun.until === "top" && sim.toppedOut) || sim.done) {
      const kind = fastRun.until;
      fastRun = null;
      $("run-progress").hidden = true;
      refreshUi(true);
      showScore(kind);
    }
  } else if (running && !sim.done) {
    let rate = SPEEDS[speedIdx];
    const t = sim.t;
    const quiet = !shopOn(t, plan.shifts) && !fieldOn(t) && !sim.trucks.some((tr) => tr.state === "toSite" || tr.state === "return" || tr.state === "weigh");
    if (ffOff && quiet) rate = Math.max(rate, 1440 * 2);
    acc += rate * dt;
    let n = Math.floor(acc);
    acc -= n;
    n = Math.min(n, 6000);
    for (let k = 0; k < n && !sim.done; k++) sim.step();
  }
  lastStepMs = lastStepMs * 0.9 + (performance.now() - t0) * 0.1;
  view?.update(dt);
  refreshUi();
  requestAnimationFrame(loop);
}

view?.setSim(sim);
updateFrameSummary();
resize();
refreshUi(true);
requestAnimationFrame(loop);
void tod;

// Expose for debugging and automated checks.
(window as unknown as { steel: unknown }).steel = {
  get sim() { return sim; },
  get view() { return view; },
  scoreCard: () => scoreCard(sim),
  runTo: (days: number) => { sim.runUntil(START_MIN + days * DAY); refreshUi(true); },
  showScore,
  setMode,
};
