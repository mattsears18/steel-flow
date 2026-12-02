/** A small slice of the AISC Steel Construction Manual shape table (W shapes). */
export interface Shape {
  name: string;
  /** nominal weight, lb/ft */
  w: number;
  /** depth, in */
  d: number;
  /** flange width, in */
  bf: number;
  /** flange thickness, in */
  tf: number;
  /** web thickness, in */
  tw: number;
}

const rows: [string, number, number, number, number, number][] = [
  // name, w (lb/ft), d, bf, tf, tw (in) — AISC Manual, 15th/16th ed.
  ["W14x120", 120, 14.5, 14.7, 0.94, 0.59],
  ["W14x90", 90, 14.0, 14.5, 0.71, 0.44],
  ["W14x68", 68, 14.0, 10.0, 0.72, 0.415],
  ["W12x53", 53, 12.1, 10.0, 0.575, 0.345],
  ["W24x68", 68, 23.7, 8.97, 0.585, 0.415],
  ["W24x55", 55, 23.6, 7.01, 0.505, 0.395],
  ["W21x44", 44, 20.7, 6.5, 0.45, 0.35],
  ["W18x35", 35, 17.7, 6.0, 0.425, 0.3],
  ["W16x26", 26, 15.7, 5.5, 0.345, 0.25],
  ["W12x26", 26, 12.2, 6.49, 0.38, 0.23],
];

export const SHAPES: Record<string, Shape> = Object.fromEntries(
  rows.map(([name, w, d, bf, tf, tw]) => [name, { name, w, d, bf, tf, tw }]),
);

export function shape(name: string): Shape {
  const s = SHAPES[name];
  if (!s) throw new Error(`Unknown shape ${name}`);
  return s;
}

/** Steel density, lb/in³ (490 lb/ft³). */
export const STEEL_LB_PER_IN3 = 490 / 1728;

/** Plate weight in lb from thickness, width, length in inches. */
export function plateWeight(tIn: number, wIn: number, lIn: number): number {
  return tIn * wIn * lIn * STEEL_LB_PER_IN3;
}

/** Rolled member weight: AISC nominal lb/ft × length. */
export function memberWeight(shapeName: string, lengthFt: number): number {
  return shape(shapeName).w * lengthFt;
}

/** Shear tab PL 3/8 × 4 × 9. */
export const SHEAR_TAB_LB = plateWeight(0.375, 4, 9);
/** Column base plate PL 1½ × 18 × 18. */
export const BASE_PLATE_LB = plateWeight(1.5, 18, 18);
/** Column cap plate PL ¾ × 14 × 16. */
export const CAP_PLATE_LB = plateWeight(0.75, 14, 16);

/** Format decimal feet as ft-in to the nearest 1/16" (e.g. 28'-9 1/4"). */
export function feetInches(ft: number): string {
  const sixteenths = Math.round(ft * 12 * 16);
  const feet = Math.floor(sixteenths / (12 * 16));
  let rem = sixteenths - feet * 12 * 16;
  const inches = Math.floor(rem / 16);
  rem -= inches * 16;
  let frac = "";
  if (rem > 0) {
    let n = rem;
    let d = 16;
    while (n % 2 === 0) { n /= 2; d /= 2; }
    frac = ` ${n}/${d}`;
  }
  return `${feet}'-${inches}${frac}"`;
}
