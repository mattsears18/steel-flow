import { describe, expect, it } from "vitest";
import { generateFrame, firstOrderViolation } from "../src/sim/frame";
import { SHAPES } from "../src/sim/shapes";

describe("frame generator", () => {
  const f = generateFrame({ baysX: 3, baysY: 2, spanX: 30, spanY: 30, levels: 3, storyH: 14, tier: 2, infill: 2 });
  const byKind = (k: string) => f.members.filter((m) => m.kind === k);

  it("counts members from the grid", () => {
    // 4 × 3 grid points, 2 column tiers
    expect(byKind("column").length).toBe(24);
    // girders on 4 column lines × 2 spans × 3 levels
    expect(byKind("girder").length).toBe(24);
    // beams on 3 grid lines × 3 spans × 3 levels
    expect(byKind("beam").length).toBe(27);
    // 2 infill × 6 bays × 3 levels
    expect(byKind("infill").length).toBe(36);
  });

  it("gives every member a unique mark", () => {
    expect(new Set(f.members.map((m) => m.mark)).size).toBe(f.members.length);
  });

  it("weights are shape lb/ft × length plus shop plates", () => {
    for (const m of f.members) {
      const rolled = SHAPES[m.shape].w * m.lengthFt;
      expect(m.weightLb).toBeGreaterThanOrEqual(rolled);
      expect(m.weightLb - rolled).toBeLessThan(250);
    }
    const c = f.members.find((m) => m.mark === "C1-A1")!;
    expect(c.shape).toBe("W14x90");
    expect(c.lengthFt).toBe(32); // grade to 4 ft above level 2
    expect(c.basePlate).toBe(true);
  });

  it("splices columns 4 ft above the floor and tops out at the roof", () => {
    const upper = f.members.find((m) => m.mark === "C2-A1")!;
    expect(upper.a[1]).toBe(32);
    expect(upper.b[1]).toBe(42);
  });

  it("orders erection so every dependency comes first", () => {
    expect(firstOrderViolation(f.members, f.order)).toBeNull();
    for (const m of f.members) for (const d of m.deps) expect(f.members[d].seq).toBeLessThan(m.seq);
  });

  it("starts with columns and frames bay by bay before the next tier", () => {
    const first = f.order.slice(0, 4).map((id) => f.members[id].kind);
    expect(first.every((k) => k === "column")).toBe(true);
    const upperCols = byKind("column").filter((m) => m.tier === 1);
    const level2 = f.members.filter((m) => m.kind !== "column" && m.level === 2);
    const minUpper = Math.min(...upperCols.map((m) => m.seq));
    const maxL2 = Math.max(...level2.map((m) => m.seq));
    expect(minUpper).toBeGreaterThan(maxL2);
  });

  it("infill beams wait for both girders", () => {
    for (const m of byKind("infill")) {
      expect(m.deps.length).toBe(2);
      for (const d of m.deps) expect(f.members[d].kind).toBe("girder");
    }
  });

  it("handles a big frame without cycles", () => {
    const g = generateFrame({ baysX: 6, baysY: 4, levels: 8, tier: 2 });
    expect(firstOrderViolation(g.members, g.order)).toBeNull();
  });
});
