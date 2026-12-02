/** Site plan in feet. x east, z south (toward the default camera), y up. */
import type { StationId } from "./frame";

export type XZ = [number, number];

export const SHOP = { x0: -380, x1: -40, z0: -50, z1: 50, eave: 36, runway: 30 };
export const RAW_YARD = { x0: -470, x1: -395, z0: -55, z1: 55 };
export const STORAGE = { x0: 10, x1: 160, z0: -62, z1: 30 };
export const DOCK: XZ = [-24, 26];

/** Infeed rack in front of each station, and its work positions. */
export const STATIONS: Record<StationId, { label: string; infeed: XZ; work: XZ[]; positions: number }> = {
  saw: { label: "Band saw", infeed: [-362, -20], work: [[-332, -20], [-332, 14]], positions: 2 },
  drill: { label: "Drill & cope line", infeed: [-300, -20], work: [[-270, -20], [-270, 14]], positions: 2 },
  fitup: { label: "Fit-up", infeed: [-236, 32], work: [[-212, -22], [-212, 10], [-176, -22], [-176, 10]], positions: 4 },
  weld: { label: "Weld bay", infeed: [-150, 32], work: [[-136, -26], [-136, 6], [-102, -26], [-102, 6], [-68, -26], [-68, 6]], positions: 6 },
};

export const LOAD_SPOTS: XZ[] = [[70, 70], [70, 92], [70, 114]];
export const TRUCK_PARK: XZ = [70, 140];

/** Jobsite: the building's grid A-1 corner sits west-north of JOB. */
export const JOB: XZ = [1150, 0];

/** Road from the shop gate to the jobsite gate. */
export const ROAD: XZ[] = [[180, 72], [260, 130], [560, 150], [860, 150], [1010, 120], [1080, 105]];

export function storageSlot(k: number): { x: number; z: number; layer: number } {
  const cols = 3;
  const rows = 14;
  const col = k % cols;
  const row = Math.floor(k / cols) % rows;
  const layer = Math.floor(k / (cols * rows));
  return { x: STORAGE.x0 + 24 + col * 50, z: STORAGE.z0 + 4 + row * 6.4, layer };
}

export function rawSlot(k: number): { x: number; z: number; layer: number } {
  const rows = 16;
  const row = k % rows;
  const layer = Math.floor(k / rows);
  return { x: (RAW_YARD.x0 + RAW_YARD.x1) / 2, z: RAW_YARD.z0 + 4 + row * 6.6, layer };
}

export function dist(a: XZ, b: XZ): number {
  return Math.hypot(a[0] - b[0], a[1] - b[1]);
}

export function roadLength(): number {
  let s = 0;
  for (let k = 1; k < ROAD.length; k++) s += dist(ROAD[k - 1], ROAD[k]);
  return s;
}

/** Point and heading along the road for progress 0..1. */
export function roadPoint(u: number): { p: XZ; heading: number } {
  const total = roadLength();
  let d = Math.max(0, Math.min(1, u)) * total;
  for (let k = 1; k < ROAD.length; k++) {
    const seg = dist(ROAD[k - 1], ROAD[k]);
    if (d <= seg || k === ROAD.length - 1) {
      const f = seg > 0 ? Math.min(1, d / seg) : 0;
      const a = ROAD[k - 1];
      const b = ROAD[k];
      return { p: [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f], heading: Math.atan2(b[1] - a[1], b[0] - a[0]) };
    }
    d -= seg;
  }
  return { p: ROAD[ROAD.length - 1], heading: 0 };
}

export interface JobsiteLayout {
  /** world position of grid A-1 */
  origin: XZ;
  width: number;
  depth: number;
  center: XZ;
  /** crane setup pads */
  pads: XZ[];
  /** staging point next to each pad where the hook picks (telehandler shuttles) */
  staging: XZ[];
  laydown: { x0: number; x1: number; z0: number; z1: number };
  unloadSpot: XZ;
}

export function jobsiteLayout(widthFt: number, depthFt: number): JobsiteLayout {
  const origin: XZ = [JOB[0] - widthFt / 2, JOB[1] - depthFt / 2];
  const center: XZ = [JOB[0], JOB[1]];
  const south = origin[1] + depthFt + 24;
  const north = origin[1] - 24;
  const pads: XZ[] = [];
  const staging: XZ[] = [];
  const nAlong = Math.max(1, Math.ceil(widthFt / 75));
  for (const [z, dz] of [[south, 14], [north, -14]] as const) {
    for (let k = 0; k < nAlong; k++) {
      const x = origin[0] + ((k + 0.5) * widthFt) / nAlong;
      pads.push([x, z]);
      staging.push([x + 22, z + dz]);
    }
  }
  const lz0 = south + 26;
  return {
    origin,
    width: widthFt,
    depth: depthFt,
    center,
    pads,
    staging,
    laydown: { x0: origin[0] - 30, x1: origin[0] + widthFt + 30, z0: lz0, z1: lz0 + 48 },
    unloadSpot: [JOB[0] - widthFt / 2 - 60, lz0 + 62],
  };
}

export function laydownSlot(j: JobsiteLayout, k: number): { x: number; z: number; layer: number } {
  const w = j.laydown.x1 - j.laydown.x0;
  const cols = Math.max(1, Math.floor(w / 44));
  const rows = 7;
  const col = k % cols;
  const row = Math.floor(k / cols) % rows;
  const layer = Math.floor(k / (cols * rows));
  return { x: j.laydown.x0 + 22 + col * 44, z: j.laydown.z0 + 4 + row * 6.4, layer };
}
