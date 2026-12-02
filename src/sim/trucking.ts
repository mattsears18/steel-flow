/** Flatbed load planning: greedy first-fit by a priority order within weight and length limits. */
export interface TrailerSpec {
  /** legal payload, lb (80,000 lb GVW less tractor and trailer) */
  payloadLb: number;
  /** deck length, ft */
  deckFt: number;
  /** allowed rear overhang for a single long piece, ft */
  overhangFt: number;
  /** pieces side by side across the 8'-6" deck */
  lanes: number;
  /** layers of dunnage-separated pieces */
  layers: number;
}

export const FLATBED_48: TrailerSpec = { payloadLb: 48000, deckFt: 48, overhangFt: 4, lanes: 6, layers: 4 };

export interface Piece {
  id: number;
  weightLb: number;
  lengthFt: number;
}

export interface LoadPlan {
  ids: number[];
  weightLb: number;
  /** rows (lane × layer), each a list of ids end to end */
  rows: number[][];
  rowUsedFt: number[];
  weightUtil: number;
  /** a piece in the look-ahead window did not fit */
  blocked: boolean;
  /** pieces too long for this trailer at all */
  oversize: number[];
}

export function maxPieceLength(t: TrailerSpec): number {
  return t.deckFt + t.overhangFt;
}

/**
 * Walk the candidates in priority order (erection sequence or FIFO) and put each one on
 * the first row it fits, as long as the payload stays legal. Only the first `window`
 * candidates are considered, so the load stays close to the priority order.
 */
export function planLoad(candidates: Piece[], spec: TrailerSpec = FLATBED_48, window = 40): LoadPlan {
  const nRows = spec.lanes * spec.layers;
  const rows: number[][] = Array.from({ length: nRows }, () => []);
  const used: number[] = new Array(nRows).fill(0);
  const ids: number[] = [];
  const oversize: number[] = [];
  let weight = 0;
  let blocked = false;
  const maxLen = maxPieceLength(spec);
  let seen = 0;
  for (const p of candidates) {
    if (seen >= window) break;
    if (p.lengthFt > maxLen) { oversize.push(p.id); continue; }
    seen++;
    if (weight + p.weightLb > spec.payloadLb) { blocked = true; continue; }
    let placed = -1;
    for (let r = 0; r < nRows; r++) {
      const room = used[r] === 0 ? maxLen : spec.deckFt - used[r];
      if (p.lengthFt <= room + 1e-9) { placed = r; break; }
    }
    if (placed < 0) { blocked = true; continue; }
    rows[placed].push(p.id);
    used[placed] += p.lengthFt + (used[placed] > 0 ? 0.5 : 0);
    ids.push(p.id);
    weight += p.weightLb;
  }
  return { ids, weightLb: weight, rows, rowUsedFt: used, weightUtil: weight / spec.payloadLb, blocked, oversize };
}

/** True if a plan is legal: under payload and every row within the deck (plus overhang for one piece). */
export function planIsLegal(plan: LoadPlan, pieces: Map<number, Piece>, spec: TrailerSpec = FLATBED_48): boolean {
  if (plan.weightLb > spec.payloadLb + 1e-6) return false;
  let w = 0;
  for (const row of plan.rows) {
    let len = 0;
    for (const id of row) len += pieces.get(id)!.lengthFt;
    len += Math.max(0, row.length - 1) * 0.5;
    const limit = row.length === 1 ? maxPieceLength(spec) : spec.deckFt;
    if (len > limit + 1e-6) return false;
    for (const id of row) w += pieces.get(id)!.weightLb;
  }
  return Math.abs(w - plan.weightLb) < 1e-6;
}
