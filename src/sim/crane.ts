/** Mobile crane models with simplified load charts (capacity vs. radius). */
export type CraneId = "rt40" | "rt60" | "at90";

export interface CraneModel {
  id: CraneId;
  name: string;
  /** [radius ft, gross capacity lb] at the boom used on this job, outriggers fully extended, 360° */
  chart: [number, number][];
  /** hook block, ball and rigging deducted from the chart, lb */
  deductLb: number;
  dayRate: number;
  mobilization: number;
  /** main boom length shown in 3D, ft */
  boomFt: number;
}

export const CRANES: Record<CraneId, CraneModel> = {
  rt40: {
    id: "rt40",
    name: "40-ton rough-terrain",
    chart: [[10, 80000], [20, 44000], [30, 27000], [40, 18500], [50, 13000], [60, 9500], [70, 7000], [80, 5200], [90, 3800]],
    deductLb: 600,
    dayRate: 1650,
    mobilization: 2500,
    boomFt: 102,
  },
  rt60: {
    id: "rt60",
    name: "60-ton rough-terrain",
    chart: [[10, 120000], [20, 68000], [30, 42000], [40, 30000], [50, 22000], [60, 16500], [70, 12500], [80, 9800], [90, 7600], [100, 6000], [110, 4600]],
    deductLb: 900,
    dayRate: 2100,
    mobilization: 3500,
    boomFt: 125,
  },
  at90: {
    id: "at90",
    name: "90-ton all-terrain",
    chart: [[10, 180000], [20, 105000], [30, 66000], [40, 47000], [50, 35000], [60, 27000], [70, 21500], [80, 17500], [90, 14200], [100, 11600], [110, 9400], [120, 7600], [130, 6000]],
    deductLb: 1400,
    dayRate: 3200,
    mobilization: 6000,
    boomFt: 150,
  },
};

/** Gross chart capacity at a radius (linear between chart points). 0 beyond the chart. */
export function chartCapacity(model: CraneModel, radiusFt: number): number {
  const c = model.chart;
  if (radiusFt <= c[0][0]) return c[0][1];
  for (let k = 1; k < c.length; k++) {
    const [r1, w1] = c[k];
    if (radiusFt <= r1) {
      const [r0, w0] = c[k - 1];
      return w0 + ((w1 - w0) * (radiusFt - r0)) / (r1 - r0);
    }
  }
  return 0;
}

export function maxRadius(model: CraneModel): number {
  return model.chart[model.chart.length - 1][0];
}

/** Net capacity available for the piece after deducting the hook block and rigging. */
export function netCapacity(model: CraneModel, radiusFt: number): number {
  return Math.max(0, chartCapacity(model, radiusFt) - model.deductLb);
}

/** Can this crane pick a piece at the pick radius and set it at the set radius? */
export function canPick(model: CraneModel, weightLb: number, pickRadiusFt: number, setRadiusFt: number): boolean {
  const r = Math.max(pickRadiusFt, setRadiusFt);
  return weightLb <= netCapacity(model, r);
}

/** Percent of the chart a pick uses (for display). */
export function chartPercent(model: CraneModel, weightLb: number, radiusFt: number): number {
  const cap = chartCapacity(model, radiusFt);
  return cap > 0 ? (100 * (weightLb + model.deductLb)) / cap : Infinity;
}
