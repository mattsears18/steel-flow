import { describe, expect, it } from "vitest";
import { Sim } from "../src/sim/engine";
import { scoreCard } from "../src/sim/score";
import { DAY, START_MIN } from "../src/sim/calendar";
import { FLATBED_48 } from "../src/sim/trucking";

describe("full job", () => {
  const sim = new Sim({}, {});
  sim.runToCompletion(40);
  it("tops out and finishes bolt-up", () => {
    expect(sim.toppedOut).toBe(true);
    expect(sim.events.boltedAt).toBeGreaterThan(0);
    expect(sim.ms.every((s) => s.status === "bolted")).toBe(true);
  });
  it("erects in dependency order", () => {
    for (const m of sim.members) for (const d of m.deps) expect(sim.ms[d].erectedAt).toBeLessThanOrEqual(sim.ms[m.id].erectedAt);
  });
  it("stands upper columns only after the splice floor is bolted up", () => {
    for (const m of sim.members.filter((x) => x.kind === "column" && x.baseLevel > 0)) {
      const floor = sim.members.filter((x) => x.kind !== "column" && x.level === m.baseLevel);
      const lastBolt = Math.max(...floor.map((x) => sim.ms[x.id].boltedAt));
      expect(sim.ms[m.id].erectedAt).toBeGreaterThanOrEqual(lastBolt);
    }
  });
  it("never ships an overweight truck", () => {
    expect(sim.tripLog.length).toBeGreaterThan(0);
    for (const trip of sim.tripLog) expect(trip.weightLb).toBeLessThanOrEqual(FLATBED_48.payloadLb);
    expect(sim.tripLog.reduce((s, x) => s + x.pieces, 0)).toBe(sim.members.length);
  });
  it("only sets pieces the crane chart allows", () => {
    expect(sim.overChartCount()).toBe(0);
  });
  it("makes a score card", () => {
    const sc = scoreCard(sim);
    expect(sc.daysToTopOut).toBeGreaterThan(1);
    expect(sc.truckTrips).toBe(sim.tripLog.length);
    expect(sc.cost).toBeGreaterThan(10000);
  });
  it("is deterministic for a seed", () => {
    const a = new Sim({}, { rain: true, misfab: true, weigh: true, seed: 3 });
    const b = new Sim({}, { rain: true, misfab: true, weigh: true, seed: 3 });
    a.runUntil(START_MIN + 3 * DAY);
    b.runUntil(START_MIN + 3 * DAY);
    expect(a.erected).toBe(b.erected);
    expect(a.tripLog.length).toBe(b.tripLog.length);
  });
  it("flags pieces beyond the chart of a too-small crane", () => {
    const big = new Sim({ baysX: 5, baysY: 4, spanX: 40, spanY: 40, levels: 4 }, { crane: "rt40" });
    expect(big.overChartCount()).toBeGreaterThan(0);
  });
  it("rain stops erection", () => {
    const s = new Sim({}, { rain: true, seed: 11 });
    let rainPicks = 0;
    let erected = 0;
    while (!s.done && s.t < START_MIN + 20 * DAY) {
      s.step();
      if (s.raining && s.erected > erected) rainPicks++;
      erected = s.erected;
    }
    expect(rainPicks).toBe(0);
  });
});
