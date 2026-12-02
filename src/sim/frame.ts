/** Parametric steel frame: grid, columns in tiers, girders, beams, infill, and the erection order. */
import { BASE_PLATE_LB, CAP_PLATE_LB, SHEAR_TAB_LB, memberWeight, shape } from "./shapes";

export type MemberKind = "column" | "girder" | "beam" | "infill";
export type StationId = "saw" | "drill" | "fitup" | "weld";
export type Vec3 = [number, number, number];

export interface FrameParams {
  /** bays in x (grid letters A, B, C …) */
  baysX: number;
  /** bays in z (grid numbers 1, 2, 3 …) */
  baysY: number;
  /** bay span along x, ft */
  spanX: number;
  /** bay span along z, ft */
  spanY: number;
  /** framed levels above grade (the top one is the roof) */
  levels: number;
  /** floor-to-floor height, ft */
  storyH: number;
  /** stories per column piece (column splice every N floors) */
  tier: number;
  /** infill beams per bay */
  infill: number;
}

export const DEFAULT_FRAME: FrameParams = {
  baysX: 3,
  baysY: 2,
  spanX: 30,
  spanY: 30,
  levels: 3,
  storyH: 14,
  tier: 2,
  infill: 2,
};

/** Column splices sit this far above the floor, where ironworkers can reach them. */
export const SPLICE_ABOVE_FLOOR = 4;

export interface Member {
  id: number;
  mark: string;
  kind: MemberKind;
  shape: string;
  lengthFt: number;
  weightLb: number;
  /** framing level (beams) or top level reached (columns) */
  level: number;
  /** column: level at its base (0 = grade); beams: same as level */
  baseLevel: number;
  /** column tier index (0 = bottom); for framing, the tier its level belongs to */
  tier: number;
  /** grid location text, e.g. "B-2" or "A–B/1" */
  grid: string;
  /** building-local ends in ft: x east, y up, z south */
  a: Vec3;
  b: Vec3;
  /** shear tabs welded on in the shop */
  tabs: number;
  basePlate: boolean;
  capPlate: boolean;
  /** field bolts (or anchor-rod nuts) to make up after it is set */
  bolts: number;
  /** shop route */
  route: StationId[];
  /** members that must be erected first */
  deps: number[];
  /** erection sequence number, 1-based */
  seq: number;
  /** x bay strip the erection sweep assigns it to */
  bx: number;
}

export interface Frame {
  params: FrameParams;
  members: Member[];
  /** members in erection order */
  order: number[];
  widthFt: number;
  depthFt: number;
  heightFt: number;
  totalWeightLb: number;
}

export function gridLetter(i: number): string {
  let s = "";
  let n = i;
  do {
    s = String.fromCharCode(65 + (n % 26)) + s;
    n = Math.floor(n / 26) - 1;
  } while (n >= 0);
  return s;
}

function girderShape(span: number): string {
  if (span <= 25) return "W21x44";
  if (span <= 32) return "W24x55";
  return "W24x68";
}
function beamShape(span: number): string {
  if (span <= 25) return "W16x26";
  if (span <= 32) return "W18x35";
  return "W21x44";
}
function infillShape(span: number): string {
  if (span <= 25) return "W12x26";
  if (span <= 32) return "W16x26";
  return "W18x35";
}
function columnShape(tier: number, tiers: number): string {
  const fromTop = tiers - 1 - tier;
  if (fromTop === 0) return tiers === 1 ? "W14x90" : "W14x68";
  if (fromTop === 1) return "W14x90";
  return "W14x120";
}

const PHASE: Record<MemberKind, number> = { column: 0, girder: 1, beam: 2, infill: 3 };

export function columnElevations(p: FrameParams, tier: number): { bottom: number; top: number; baseLevel: number; topLevel: number } {
  const baseLevel = tier * p.tier;
  const topLevel = Math.min(p.levels, (tier + 1) * p.tier);
  const bottom = tier === 0 ? 0 : baseLevel * p.storyH + SPLICE_ABOVE_FLOOR;
  const top = topLevel === p.levels ? p.levels * p.storyH : topLevel * p.storyH + SPLICE_ABOVE_FLOOR;
  return { bottom, top, baseLevel, topLevel };
}

export function generateFrame(params: Partial<FrameParams> = {}): Frame {
  const p: FrameParams = { ...DEFAULT_FRAME, ...params };
  const nx = Math.max(1, Math.round(p.baysX));
  const ny = Math.max(1, Math.round(p.baysY));
  p.baysX = nx;
  p.baysY = ny;
  p.levels = Math.max(1, Math.round(p.levels));
  p.tier = Math.max(1, Math.round(p.tier));
  p.infill = Math.max(0, Math.round(p.infill));
  const tiers = Math.ceil(p.levels / p.tier);
  const members: Member[] = [];
  const colAt = new Map<string, number>(); // `${i},${j},${tier}` -> id
  const girderAt = new Map<string, number>(); // `${i},${j},${L}` (line i, span j→j+1)
  const levelMembers = new Map<number, number[]>();
  const tierOfLevel = (L: number) => Math.floor((L - 1) / p.tier);

  const add = (m: Omit<Member, "id" | "seq" | "deps"> & { deps?: number[] }): Member => {
    const mm: Member = { ...m, id: members.length, seq: 0, deps: m.deps ?? [] };
    members.push(mm);
    if (mm.kind !== "column") {
      const arr = levelMembers.get(mm.level) ?? [];
      arr.push(mm.id);
      levelMembers.set(mm.level, arr);
    }
    return mm;
  };

  // Framing members that connect to column (i, j) at level L.
  const framesAt = (i: number, j: number) => (j > 0 ? 1 : 0) + (j < ny ? 1 : 0) + (i > 0 ? 1 : 0) + (i < nx ? 1 : 0);

  // Columns.
  for (let t = 0; t < tiers; t++) {
    const el = columnElevations(p, t);
    const sh = columnShape(t, tiers);
    for (let i = 0; i <= nx; i++) {
      for (let j = 0; j <= ny; j++) {
        const len = el.top - el.bottom;
        const levelsCovered = el.topLevel - el.baseLevel;
        const tabs = framesAt(i, j) * levelsCovered;
        const basePlate = t === 0;
        const capPlate = el.topLevel === p.levels;
        const w = memberWeight(sh, len) + tabs * SHEAR_TAB_LB + (basePlate ? BASE_PLATE_LB : 0) + (capPlate ? CAP_PLATE_LB : 0);
        const x = i * p.spanX;
        const z = j * p.spanY;
        const m = add({
          mark: `C${t + 1}-${gridLetter(i)}${j + 1}`,
          kind: "column",
          shape: sh,
          lengthFt: len,
          weightLb: w,
          level: el.topLevel,
          baseLevel: el.baseLevel,
          tier: t,
          grid: `${gridLetter(i)}-${j + 1}`,
          a: [x, el.bottom, z],
          b: [x, el.top, z],
          tabs,
          basePlate,
          capPlate,
          bolts: t === 0 ? 4 : 8,
          route: ["saw", "drill", "fitup", "weld"],
          bx: Math.max(i - 1, 0),
        });
        colAt.set(`${i},${j},${t}`, m.id);
      }
    }
  }

  const colDepthFt = (t: number) => shape(columnShape(t, tiers)).d / 12;
  const counters = new Map<number, { g: number; b: number }>();
  const nextNo = (L: number, k: "g" | "b") => {
    const c = counters.get(L) ?? { g: 0, b: 0 };
    c[k] += 1;
    counters.set(L, c);
    return String(c[k]).padStart(2, "0");
  };

  for (let L = 1; L <= p.levels; L++) {
    const t = tierOfLevel(L);
    // The column piece carrying level L is the one with baseLevel < L ≤ topLevel.
    const colFor = (i: number, j: number) => colAt.get(`${i},${j},${t}`)!;
    const y = L * p.storyH;
    const clr = colDepthFt(t) + 1 / 12; // half the column depth + ½" each end
    // Girders: on column lines i, spanning z from j to j+1. They carry the infill.
    for (let i = 0; i <= nx; i++) {
      for (let j = 0; j < ny; j++) {
        const sh = girderShape(p.spanY);
        const len = p.spanY - clr;
        const tabs = p.infill * ((i > 0 ? 1 : 0) + (i < nx ? 1 : 0));
        const m = add({
          mark: `${L}G${nextNo(L, "g")}`,
          kind: "girder",
          shape: sh,
          lengthFt: len,
          weightLb: memberWeight(sh, len) + tabs * SHEAR_TAB_LB,
          level: L,
          baseLevel: L,
          tier: t,
          grid: `${gridLetter(i)}/${j + 1}–${j + 2}`,
          a: [i * p.spanX, y, j * p.spanY],
          b: [i * p.spanX, y, (j + 1) * p.spanY],
          tabs,
          basePlate: false,
          capPlate: false,
          bolts: 8,
          route: ["saw", "drill", "fitup", "weld"],
          deps: [colFor(i, j), colFor(i, j + 1)],
          bx: Math.max(i - 1, 0),
        });
        girderAt.set(`${i},${j},${L}`, m.id);
      }
    }
    // Beams: on grid lines j, spanning x from i to i+1, framing to columns.
    for (let j = 0; j <= ny; j++) {
      for (let i = 0; i < nx; i++) {
        const sh = beamShape(p.spanX);
        const len = p.spanX - clr;
        add({
          mark: `${L}B${nextNo(L, "b")}`,
          kind: "beam",
          shape: sh,
          lengthFt: len,
          weightLb: memberWeight(sh, len),
          level: L,
          baseLevel: L,
          tier: t,
          grid: `${gridLetter(i)}–${gridLetter(i + 1)}/${j + 1}`,
          a: [i * p.spanX, y, j * p.spanY],
          b: [(i + 1) * p.spanX, y, j * p.spanY],
          tabs: 0,
          basePlate: false,
          capPlate: false,
          bolts: 6,
          route: ["saw", "drill"],
          deps: [colFor(i, j), colFor(i + 1, j)],
          bx: i,
        });
      }
    }
    // Infill: inside bay (i, j), spanning x between the girders on lines i and i+1.
    for (let i = 0; i < nx; i++) {
      for (let j = 0; j < ny; j++) {
        for (let k = 1; k <= p.infill; k++) {
          const sh = infillShape(p.spanX);
          const tw = shape(girderShape(p.spanY)).tw / 12;
          const len = p.spanX - tw - 1 / 12;
          const z = (j + k / (p.infill + 1)) * p.spanY;
          add({
            mark: `${L}B${nextNo(L, "b")}`,
            kind: "infill",
            shape: sh,
            lengthFt: len,
            weightLb: memberWeight(sh, len),
            level: L,
            baseLevel: L,
            tier: t,
            grid: `${gridLetter(i)}–${gridLetter(i + 1)}/${(j + 1 + k / (p.infill + 1)).toFixed(1)}`,
            a: [i * p.spanX, y, z],
            b: [(i + 1) * p.spanX, y, z],
            tabs: 0,
            basePlate: false,
            capPlate: false,
            bolts: 6,
            route: ["saw", "drill"],
            deps: [girderAt.get(`${i},${j},${L}`)!, girderAt.get(`${i + 1},${j},${L}`)!],
            bx: i,
          });
        }
      }
    }
  }

  // Upper column tiers need the column below and the floor at the splice level framed.
  for (const m of members) {
    if (m.kind !== "column" || m.tier === 0) continue;
    const [x, , z] = m.a;
    const i = Math.round(x / p.spanX);
    const j = Math.round(z / p.spanY);
    m.deps = [colAt.get(`${i},${j},${m.tier - 1}`)!, ...(levelMembers.get(m.baseLevel) ?? [])];
  }

  const order = erectionOrder(members);
  order.forEach((id, k) => { members[id].seq = k + 1; });

  return {
    params: p,
    members,
    order,
    widthFt: nx * p.spanX,
    depthFt: ny * p.spanY,
    heightFt: p.levels * p.storyH,
    totalWeightLb: members.reduce((s, m) => s + m.weightLb, 0),
  };
}

function sortKey(m: Member): number[] {
  const [x, , z] = m.a;
  return [m.tier, m.bx, PHASE[m.kind], m.level, z, x];
}

function cmp(a: number[], b: number[]): number {
  for (let k = 0; k < a.length; k++) if (a[k] !== b[k]) return a[k] - b[k];
  return 0;
}

/**
 * Erection order: a topological sort of the dependency graph that prefers, in order,
 * the lower column tier, the next bay strip in the sweep, columns before girders before
 * beams before infill, and the lower level.
 */
export function erectionOrder(members: Member[]): number[] {
  const indeg = members.map((m) => m.deps.length);
  const out: number[][] = members.map(() => []);
  for (const m of members) for (const d of m.deps) out[d].push(m.id);
  const keys = members.map(sortKey);
  const ready: number[] = members.filter((m) => indeg[m.id] === 0).map((m) => m.id);
  const order: number[] = [];
  while (ready.length) {
    let best = 0;
    for (let k = 1; k < ready.length; k++) if (cmp(keys[ready[k]], keys[ready[best]]) < 0) best = k;
    const id = ready.splice(best, 1)[0];
    order.push(id);
    for (const n of out[id]) if (--indeg[n] === 0) ready.push(n);
  }
  if (order.length !== members.length) throw new Error("Erection dependency cycle");
  return order;
}

/** Check an order against every member's dependencies. Returns the first violation or null. */
export function firstOrderViolation(members: Member[], order: number[]): string | null {
  const pos = new Map<number, number>();
  order.forEach((id, k) => pos.set(id, k));
  for (const m of members) {
    for (const d of m.deps) {
      if ((pos.get(d) ?? Infinity) >= (pos.get(m.id) ?? -1)) return `${m.mark} before ${members[d].mark}`;
    }
  }
  return null;
}
