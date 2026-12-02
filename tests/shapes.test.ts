import { describe, expect, it } from "vitest";
import { BASE_PLATE_LB, SHAPES, SHEAR_TAB_LB, feetInches, memberWeight, plateWeight } from "../src/sim/shapes";

describe("shape table and weights", () => {
  it("uses AISC nominal lb/ft", () => {
    expect(SHAPES["W14x90"].w).toBe(90);
    expect(SHAPES["W24x55"].d).toBeCloseTo(23.6);
    expect(SHAPES["W18x35"].bf).toBeCloseTo(6.0);
  });
  it("weight is lb/ft times length", () => {
    expect(memberWeight("W14x90", 28)).toBe(2520);
    expect(memberWeight("W24x55", 30)).toBe(1650);
    expect(memberWeight("W18x35", 28.75)).toBeCloseTo(1006.25);
  });
  it("plate weight uses 490 lb/ft³", () => {
    // 1 ft³ of plate: 12 × 12 × 12 in
    expect(plateWeight(12, 12, 12)).toBeCloseTo(490);
    expect(BASE_PLATE_LB).toBeCloseTo(137.8, 1);
    expect(SHEAR_TAB_LB).toBeCloseTo(3.83, 2);
  });
  it("formats feet and inches to the sixteenth", () => {
    expect(feetInches(28)).toBe(`28'-0"`);
    expect(feetInches(28.8125)).toBe(`28'-9 3/4"`);
    expect(feetInches(29.885416666)).toBe(`29'-10 5/8"`);
  });
});
