import { DAY, START_MIN, isWeekday } from "./calendar";
import type { Sim } from "./engine";
import { FLATBED_48 } from "./trucking";

const STATION_NAMES: Record<string, string> = { saw: "Band saw", drill: "Drill & cope line", fitup: "Fit-up", weld: "Weld bay" };

export interface ScoreCard {
  toppedOut: boolean;
  daysToTopOut: number | null;
  workdaysToTopOut: number | null;
  projectedDays: number | null;
  erectedPct: number;
  idleCraneHours: number;
  idleBy: Record<string, number>;
  craneUtil: number;
  truckTrips: number;
  avgTruckUtil: number;
  cost: number;
  costBy: Record<string, number>;
  tons: number;
  pieces: number;
  overChart: number;
  bottleneck: string;
  utilization: [string, number][];
  costPerTon: number;
}

export function workdaysBetween(t0: number, t1: number): number {
  let n = 0;
  for (let d = Math.floor(t0 / DAY); d <= Math.floor(t1 / DAY); d++) if (isWeekday(d * DAY)) n++;
  return n;
}

export function scoreCard(sim: Sim): ScoreCard {
  const ev = sim.events;
  const topped = ev.topOutAt >= 0;
  const elapsed = (sim.t - START_MIN) / DAY;
  const erectedPct = sim.erected / sim.members.length;
  let projected: number | null = null;
  if (!topped && erectedPct > 0.02 && sim.crane.mobilizedAt >= 0) {
    // Linear from the first erected piece.
    const first = Math.min(...sim.ms.filter((s) => s.erectedAt >= 0).map((s) => s.erectedAt));
    const rate = sim.erected / Math.max(1, sim.t - first);
    projected = (first - START_MIN + (sim.members.length - sim.erected) / rate + (sim.t - first)) / DAY;
  }
  const trips = sim.tripLog.length;
  const util = trips ? sim.tripLog.reduce((s, x) => s + x.weightLb, 0) / (trips * FLATBED_48.payloadLb) : 0;
  const costBy = { ...sim.cost };
  const cost = Object.values(costBy).reduce((s, x) => s + x, 0);
  const tons = sim.frame.totalWeightLb / 2000;
  // Bottleneck: the most utilized resource over the time it was needed.
  const c = sim.crane;
  const cands: [string, number][] = [];
  for (const st of Object.values(sim.stations)) cands.push([STATION_NAMES[st.id], st.availMin ? st.busyMin / st.availMin : 0]);
  const fork = sim.movers.filter((m) => m.type === "forklift");
  cands.push(["Yard forklifts", fork.reduce((s, m) => s + m.busyMin, 0) / Math.max(1, fork.reduce((s, m) => s + m.availMin, 0))]);
  const br = sim.movers.find((m) => m.type === "bridge")!;
  cands.push(["Shop bridge crane", br.busyMin / Math.max(1, br.availMin)]);
  cands.push(["Erection crane", c.onsiteMin ? c.busyMin / c.onsiteMin : 0]);
  cands.push(["Bolt-up crew", sim.boltAvailMin ? sim.boltBusyMin / sim.boltAvailMin : 0]);
  cands.sort((a, b) => b[1] - a[1]);
  const bottleneck = `${cands[0][0]} (${Math.round(cands[0][1] * 100)}% busy)`;
  return {
    toppedOut: topped,
    daysToTopOut: topped ? (ev.topOutAt - START_MIN) / DAY : null,
    workdaysToTopOut: topped ? workdaysBetween(START_MIN, ev.topOutAt) : null,
    projectedDays: topped ? (ev.topOutAt - START_MIN) / DAY : projected ?? (elapsed > 0 ? null : null),
    erectedPct,
    idleCraneHours: c.idleMin / 60,
    idleBy: Object.fromEntries(Object.entries(c.idleBy).map(([k, v]) => [k, v / 60])),
    craneUtil: c.onsiteMin ? c.busyMin / c.onsiteMin : 0,
    truckTrips: trips,
    avgTruckUtil: util,
    cost,
    costBy,
    tons,
    pieces: sim.members.length,
    overChart: sim.overChartCount(),
    bottleneck,
    utilization: cands,
    costPerTon: cost / Math.max(1, tons),
  };
}
