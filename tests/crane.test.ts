import { describe, expect, it } from "vitest";
import { CRANES, canPick, chartCapacity, netCapacity, maxRadius } from "../src/sim/crane";

describe("crane load chart", () => {
  const rt40 = CRANES.rt40;
  it("reads chart points and interpolates between them", () => {
    expect(chartCapacity(rt40, 30)).toBe(27000);
    expect(chartCapacity(rt40, 35)).toBeCloseTo((27000 + 18500) / 2);
    expect(chartCapacity(rt40, 5)).toBe(80000);
  });
  it("has no capacity beyond the chart", () => {
    expect(chartCapacity(rt40, maxRadius(rt40) + 1)).toBe(0);
  });
  it("deducts hook block and rigging", () => {
    expect(netCapacity(rt40, 30)).toBe(27000 - rt40.deductLb);
  });
  it("capacity falls with radius for every model", () => {
    for (const c of Object.values(CRANES)) {
      for (let k = 1; k < c.chart.length; k++) expect(c.chart[k][1]).toBeLessThan(c.chart[k - 1][1]);
    }
  });
  it("checks the worse of pick and set radius", () => {
    // 3,000 lb column: fine at 60 ft, not at 88 ft on the 40-ton
    expect(canPick(rt40, 3000, 30, 60)).toBe(true);
    expect(canPick(rt40, 3000, 30, 88)).toBe(true);
    expect(canPick(rt40, 3600, 30, 88)).toBe(false);
    expect(canPick(rt40, 3600, 88, 30)).toBe(false);
    expect(canPick(CRANES.rt60, 3600, 30, 88)).toBe(true);
  });
});
