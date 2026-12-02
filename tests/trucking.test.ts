import { describe, expect, it } from "vitest";
import { FLATBED_48, planIsLegal, planLoad, type Piece } from "../src/sim/trucking";

const pieces = (n: number, w: number, l: number, start = 0): Piece[] =>
  Array.from({ length: n }, (_, k) => ({ id: start + k, weightLb: w, lengthFt: l }));

describe("truck load planning", () => {
  it("never exceeds the 48,000 lb payload", () => {
    const ps = pieces(40, 3000, 20);
    const plan = planLoad(ps);
    expect(plan.weightLb).toBeLessThanOrEqual(48000);
    expect(plan.ids.length).toBe(16);
    expect(plan.blocked).toBe(true);
    expect(planIsLegal(plan, new Map(ps.map((p) => [p.id, p])))).toBe(true);
  });

  it("is limited by deck rows when pieces are light and long", () => {
    const ps = pieces(40, 500, 30);
    const plan = planLoad(ps);
    expect(plan.ids.length).toBe(FLATBED_48.lanes * FLATBED_48.layers);
    expect(plan.weightLb).toBe(500 * plan.ids.length);
    expect(plan.blocked).toBe(true);
  });

  it("puts short pieces end to end on one row", () => {
    const ps = pieces(4, 500, 23);
    const plan = planLoad(ps);
    expect(plan.rows.filter((r) => r.length > 0).length).toBe(2);
    expect(planIsLegal(plan, new Map(ps.map((p) => [p.id, p])))).toBe(true);
  });

  it("keeps priority order and skips what does not fit", () => {
    const ps: Piece[] = [
      { id: 1, weightLb: 30000, lengthFt: 30 },
      { id: 2, weightLb: 20000, lengthFt: 30 },
      { id: 3, weightLb: 15000, lengthFt: 30 },
    ];
    const plan = planLoad(ps);
    expect(plan.ids).toEqual([1, 3]);
    expect(plan.weightLb).toBe(45000);
  });

  it("refuses pieces longer than deck plus overhang", () => {
    const plan = planLoad([{ id: 9, weightLb: 2000, lengthFt: 60 }]);
    expect(plan.ids).toEqual([]);
    expect(plan.oversize).toEqual([9]);
  });

  it("allows one piece to use the rear overhang", () => {
    const plan = planLoad([{ id: 1, weightLb: 2000, lengthFt: 51 }]);
    expect(plan.ids).toEqual([1]);
  });
});
