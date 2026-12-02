/** Discrete-time (1-minute) simulation of a steel job: mill stock → shop → yard → trucks → jobsite → erected. */
import { DAY, START_MIN, fieldOn, receivingOn, shiftAt, shopOn, tod, type Shifts } from "./calendar";
import { CRANES, canPick, type CraneId, type CraneModel } from "./crane";
import { generateFrame, type Frame, type FrameParams, type Member, type StationId } from "./frame";
import { DOCK, LOAD_SPOTS, STATIONS, TRUCK_PARK, dist, jobsiteLayout, laydownSlot, rawSlot, storageSlot, type JobsiteLayout, type XZ } from "./layout";
import { makeRng } from "./rng";
import { FLATBED_48, planLoad, type Piece } from "./trucking";
import { shape } from "./shapes";

export type Status = "raw" | "cut" | "drilled" | "fitted" | "welded" | "stored" | "loaded" | "transit" | "laydown" | "erected" | "bolted";
export const STATUSES: Status[] = ["raw", "cut", "drilled", "fitted", "welded", "stored", "loaded", "transit", "laydown", "erected", "bolted"];

export type ShipSeq = "erection" | "fifo";
export type ShopSeq = "erection" | "batch";

export interface Plan {
  crews: Record<StationId, number>;
  forklifts: number;
  trucks: number;
  shifts: Shifts;
  crane: CraneId;
  /** connectors in the raising gang */
  connectors: number;
  /** bolt-up crew */
  bolters: number;
  shipSeq: ShipSeq;
  /** shop release order: by erection sequence, or batched by piece type for shop throughput */
  shopSeq: ShopSeq;
  rain: boolean;
  misfab: boolean;
  weigh: boolean;
  seed: number;
  /** one-way drive, minutes */
  driveMin: number;
}

export const DEFAULT_PLAN: Plan = {
  crews: { saw: 1, drill: 1, fitup: 2, weld: 3 },
  forklifts: 2,
  trucks: 2,
  shifts: 1,
  crane: "rt60",
  connectors: 2,
  bolters: 2,
  shipSeq: "erection",
  shopSeq: "erection",
  rain: false,
  misfab: false,
  weigh: false,
  seed: 7,
  driveMin: 60,
};

export const RATES = {
  shopHr: 62,
  operatorHr: 55,
  forkliftHr: 50,
  ironworkerHr: 105,
  foremanHr: 120,
  truckHr: 125,
  shift2: 1.1,
  shift3: 1.15,
};

export type Loc =
  | { k: "yard"; slot: number }
  | { k: "queue"; st: StationId }
  | { k: "work"; st: StationId; pos: number }
  | { k: "conveyor" }
  | { k: "dock" }
  | { k: "move"; mover: number }
  | { k: "storage"; slot: number }
  | { k: "truck"; truck: number; idx: number }
  | { k: "laydown"; slot: number }
  | { k: "hook" }
  | { k: "erected" };

export interface MState {
  status: Status;
  routeIdx: number;
  loc: Loc;
  storedAt: number;
  truck: number;
  rework: number;
  reworkPending: boolean;
  erectedAt: number;
  boltedAt: number;
  overChart: boolean;
}

export interface Job {
  m: number;
  worker: number;
  pos: number;
  remaining: number;
  total: number;
}

export interface Station {
  id: StationId;
  positions: number;
  crew: number;
  queue: number[];
  jobs: Job[];
  busyMin: number;
  availMin: number;
  queueMin: number;
  maxQueue: number;
  done: number;
}

export type MoverType = "forklift" | "bridge" | "tele";
export type Dest =
  | { k: "station"; st: StationId }
  | { k: "dock" }
  | { k: "storage" }
  | { k: "truck"; truck: number }
  | { k: "laydown" };

export interface MoveReq {
  m: number;
  from: XZ;
  dest: Dest;
  prio: number;
  at: number;
}

export interface MoveTask {
  m: number;
  from: XZ;
  to: XZ;
  start: XZ;
  dest: Dest;
  /** minutes: empty travel, pick, loaded travel, set */
  phases: [number, number, number, number];
  elapsed: number;
}

export interface Mover {
  id: number;
  type: MoverType;
  pos: XZ;
  home: XZ;
  task: MoveTask | null;
  busyMin: number;
  availMin: number;
}

export type TruckState = "idle" | "loading" | "secure" | "toSite" | "weigh" | "gate" | "unload" | "return";

export interface Truck {
  id: number;
  state: TruckState;
  spot: number;
  planned: number[];
  onboard: number[];
  remaining: number;
  driveTotal: number;
  holdAt: number;
  holdMin: number;
  weightLb: number;
  trips: number;
  waitSince: number;
  awayMin: number;
  lastPlanAt: number;
}

export type CranePhase = "rig" | "lift" | "connect" | "return";
export type IdleReason = "steel" | "boltup" | "rain" | "relocate" | "off" | "none" | "chart";

export interface CraneTask {
  m: number;
  phase: CranePhase;
  remaining: number;
  durations: Record<CranePhase, number>;
  pick: XZ;
}

export interface CraneState {
  model: CraneModel;
  pad: number;
  mobilizedAt: number;
  readyAt: number;
  task: CraneTask | null;
  relocate: { to: number; remaining: number; total: number } | null;
  busyMin: number;
  onsiteMin: number;
  idleMin: number;
  idleBy: Record<IdleReason, number>;
  lastIdle: IdleReason;
  picks: number;
  starvingSince: number;
  /** current boom target in world xz and hook height */
  target: XZ;
  hookY: number;
}

export interface BoltJob {
  m: number;
  worker: number;
  remaining: number;
}

export interface Sample {
  t: number;
  wip: { shop: number; stored: number; shipping: number; laydown: number; erected: number; raw: number };
  craneUtil: number;
  craneBusy: number;
  craneOnsite: number;
  trips: number;
}

export interface HeatGrid {
  x0: number;
  z0: number;
  cell: number;
  nx: number;
  nz: number;
  data: Float32Array;
  max: number;
}

function makeHeat(x0: number, z0: number, x1: number, z1: number, cell: number): HeatGrid {
  const nx = Math.ceil((x1 - x0) / cell);
  const nz = Math.ceil((z1 - z0) / cell);
  return { x0, z0, cell, nx, nz, data: new Float32Array(nx * nz), max: 0 };
}

export interface Events {
  topOutAt: number;
  boltedAt: number;
  fabDoneAt: number;
  shippedAt: number;
  firstDeliveryAt: number;
}

export interface Log {
  t: number;
  text: string;
}

export class Sim {
  readonly frame: Frame;
  readonly plan: Plan;
  readonly site: JobsiteLayout;
  readonly members: Member[];
  readonly ms: MState[];
  t = START_MIN;
  readonly stations: Record<StationId, Station>;
  readonly movers: Mover[] = [];
  readonly trucks: Truck[] = [];
  readonly crane: CraneState;
  readonly conveyor: { m: number; to: Dest; remaining: number; total: number; from: XZ; toXZ: XZ }[] = [];
  readonly reqs: Record<MoverType, MoveReq[]> = { forklift: [], bridge: [], tele: [] };
  readonly boltQueue: number[] = [];
  readonly boltJobs: BoltJob[] = [];
  readonly samples: Sample[] = [];
  readonly logs: Log[] = [];
  readonly heatShop: HeatGrid;
  readonly heatJob: HeatGrid;
  readonly events: Events = { topOutAt: -1, boltedAt: -1, fabDoneAt: -1, shippedAt: -1, firstDeliveryAt: -1 };
  readonly tripLog: { t: number; weightLb: number; pieces: number; util: number }[] = [];
  cost = { shop: 0, yard: 0, field: 0, crane: 0, trucks: 0 };
  raining = false;
  rainToday: { start: number; end: number } | null = null;
  weatherDay = -1;
  boltBusyMin = 0;
  boltAvailMin = 0;
  private rng: () => number;
  private rawSlots: (number | null)[] = [];
  private storeSlots: (number | null)[] = [];
  private laySlots: (number | null)[] = [];
  private erectedCount = 0;
  private boltedCount = 0;
  private shippedCount = 0;
  private fabCount = 0;
  private levelLeft = new Map<number, number>();
  private released = 0;
  private releaseOrder: number[];
  private craneDayCharged = new Set<number>();
  gateQueue: number[] = [];
  unloadingTruck = -1;

  constructor(frameParams: Partial<FrameParams> = {}, plan: Partial<Plan> = {}) {
    this.frame = generateFrame(frameParams);
    this.plan = { ...DEFAULT_PLAN, ...plan, crews: { ...DEFAULT_PLAN.crews, ...(plan.crews ?? {}) } };
    this.members = this.frame.members;
    this.site = jobsiteLayout(this.frame.widthFt, this.frame.depthFt);
    this.rng = makeRng(this.plan.seed);
    // Mill order arrives sorted by shape and length in the raw yard.
    const bySize = [...this.members].sort((a, b) => (a.shape < b.shape ? -1 : a.shape > b.shape ? 1 : b.lengthFt - a.lengthFt));
    this.ms = this.members.map(() => ({
      status: "raw" as Status, routeIdx: 0, loc: { k: "yard", slot: 0 } as Loc, storedAt: -1, truck: -1,
      rework: 0, reworkPending: false, erectedAt: -1, boltedAt: -1, overChart: false,
    }));
    bySize.forEach((m, k) => {
      this.ms[m.id].loc = { k: "yard", slot: k };
      this.rawSlots[k] = m.id;
    });
    if (this.plan.shopSeq === "batch") {
      // Shop-first: run all the beam-line work, then girders, then columns, by shape.
      const rank = { infill: 0, beam: 1, girder: 2, column: 3 } as const;
      this.releaseOrder = [...this.members].sort((a, b) => rank[a.kind] - rank[b.kind] || (a.shape < b.shape ? -1 : a.shape > b.shape ? 1 : a.seq - b.seq)).map((m) => m.id);
    } else this.releaseOrder = [...this.frame.order];
    const st = (id: StationId): Station => ({
      id, positions: STATIONS[id].positions, crew: Math.max(0, Math.round(this.plan.crews[id])),
      queue: [], jobs: [], busyMin: 0, availMin: 0, queueMin: 0, maxQueue: 0, done: 0,
    });
    this.stations = { saw: st("saw"), drill: st("drill"), fitup: st("fitup"), weld: st("weld") };
    for (let k = 0; k < Math.max(1, this.plan.forklifts); k++) {
      const home: XZ = [-20 + k * 30, 40];
      this.movers.push({ id: this.movers.length, type: "forklift", pos: [...home], home, task: null, busyMin: 0, availMin: 0 });
    }
    this.movers.push({ id: this.movers.length, type: "bridge", pos: [-250, 0], home: [-250, 0], task: null, busyMin: 0, availMin: 0 });
    const th: XZ = [this.site.unloadSpot[0] + 30, this.site.unloadSpot[1] - 20];
    this.movers.push({ id: this.movers.length, type: "tele", pos: [...th], home: th, task: null, busyMin: 0, availMin: 0 });
    for (let k = 0; k < Math.max(1, this.plan.trucks); k++) {
      this.trucks.push({
        id: k, state: "idle", spot: -1, planned: [], onboard: [], remaining: 0, driveTotal: this.plan.driveMin,
        holdAt: -1, holdMin: 0, weightLb: 0, trips: 0, waitSince: this.t, awayMin: 0, lastPlanAt: -999,
      });
    }
    const model = CRANES[this.plan.crane];
    this.crane = {
      model, pad: 0, mobilizedAt: -1, readyAt: Infinity, task: null, relocate: null, busyMin: 0, onsiteMin: 0, idleMin: 0,
      idleBy: { steel: 0, boltup: 0, rain: 0, relocate: 0, off: 0, none: 0, chart: 0 }, lastIdle: "off", picks: 0,
      starvingSince: -1, target: [...this.site.center], hookY: 30,
    };
    for (const m of this.members) {
      if (m.kind !== "column") this.levelLeft.set(m.level, (this.levelLeft.get(m.level) ?? 0) + 1);
    }
    // Pieces no crane setup can reach are flagged up front.
    for (const m of this.members) {
      if (this.padsFor(m).length === 0) this.ms[m.id].overChart = true;
    }
    this.heatShop = makeHeat(-480, -90, 240, 130, 4);
    this.heatJob = makeHeat(this.site.origin[0] - 120, this.site.origin[1] - 90, this.site.origin[0] + this.frame.widthFt + 120, this.site.laydown.z1 + 70, 4);
    this.log(`Job released: ${this.members.length} pieces, ${(this.frame.totalWeightLb / 2000).toFixed(1)} tons`);
  }

  // ---------- helpers ----------
  log(text: string): void {
    this.logs.push({ t: this.t, text });
    if (this.logs.length > 200) this.logs.shift();
  }

  setWorld(m: Member): { a: [number, number, number]; b: [number, number, number] } {
    const [ox, oz] = this.site.origin;
    return { a: [m.a[0] + ox, m.a[1], m.a[2] + oz], b: [m.b[0] + ox, m.b[1], m.b[2] + oz] };
  }

  setPointXZ(m: Member): XZ {
    const w = this.setWorld(m);
    return [(w.a[0] + w.b[0]) / 2, (w.a[2] + w.b[2]) / 2];
  }

  /** Pads from which the crane can pick this piece at the staging point and set it. */
  padsFor(m: Member): number[] {
    const out: number[] = [];
    const set = this.setPointXZ(m);
    const model = CRANES[this.plan.crane];
    this.site.pads.forEach((pad, k) => {
      const rPick = Math.max(20, dist(pad, this.site.staging[k]));
      const rSet = dist(pad, set);
      if (canPick(model, m.weightLb, rPick, rSet)) out.push(k);
    });
    return out;
  }

  get erected(): number { return this.erectedCount; }
  get bolted(): number { return this.boltedCount; }
  get done(): boolean { return this.boltedCount + this.overChartCount() >= this.members.length; }
  get toppedOut(): boolean { return this.events.topOutAt >= 0; }
  overChartCount(): number { return this.ms.filter((s) => s.overChart).length; }

  private heat(g: HeatGrid, x: number, z: number, amt: number): void {
    const ci = Math.floor((x - g.x0) / g.cell);
    const cj = Math.floor((z - g.z0) / g.cell);
    for (let dj = -2; dj <= 2; dj++) {
      for (let di = -2; di <= 2; di++) {
        const i = ci + di;
        const j = cj + dj;
        if (i < 0 || j < 0 || i >= g.nx || j >= g.nz) continue;
        const f = amt * Math.exp(-(di * di + dj * dj) / 2.5);
        const v = (g.data[j * g.nx + i] += f);
        if (v > g.max) g.max = v;
      }
    }
  }
  private heatAt(x: number, z: number, amt: number): void {
    if (x > 600) this.heat(this.heatJob, x, z, amt);
    else this.heat(this.heatShop, x, z, amt);
  }

  private stationOut(st: StationId): XZ {
    const s = STATIONS[st];
    return [s.work[0][0] + 14, s.work[0][1]];
  }

  locXZ(loc: Loc, m?: number): XZ {
    switch (loc.k) {
      case "yard": { const s = rawSlot(loc.slot); return [s.x, s.z]; }
      case "queue": return STATIONS[loc.st].infeed;
      case "work": return STATIONS[loc.st].work[loc.pos];
      case "dock": return DOCK;
      case "storage": { const s = storageSlot(loc.slot); return [s.x, s.z]; }
      case "truck": {
        const tr = this.trucks[loc.truck];
        return tr.spot >= 0 ? LOAD_SPOTS[tr.spot] : this.site.unloadSpot;
      }
      case "laydown": { const s = laydownSlot(this.site, loc.slot); return [s.x, s.z]; }
      case "erected":
      case "hook": return m !== undefined ? this.setPointXZ(this.members[m]) : this.site.center;
      default: return [0, 0];
    }
  }

  private destXZ(d: Dest, m: number): XZ {
    switch (d.k) {
      case "station": return STATIONS[d.st].infeed;
      case "dock": return DOCK;
      case "storage": return [STORAGE_X(), 0];
      case "truck": return LOAD_SPOTS[Math.max(0, this.trucks[d.truck].spot)];
      case "laydown": return [(this.site.laydown.x0 + this.site.laydown.x1) / 2, this.site.laydown.z0 + 20];
    }
    void m;
    return [0, 0];
  }

  private request(type: MoverType, m: number, dest: Dest, prio: number): void {
    this.reqs[type].push({ m, from: this.locXZ(this.ms[m].loc, m), dest, prio, at: this.t });
  }

  private takeSlot(arr: (number | null)[], m: number): number {
    let k = arr.indexOf(null);
    if (k < 0) { k = arr.length; arr.push(m); } else arr[k] = m;
    return k;
  }
  private freeSlot(arr: (number | null)[], m: number): void {
    const k = arr.indexOf(m);
    if (k >= 0) arr[k] = null;
  }

  private releaseFromLoc(m: number): void {
    const loc = this.ms[m].loc;
    if (loc.k === "yard") this.rawSlots[loc.slot] = null;
    else if (loc.k === "storage") this.freeSlot(this.storeSlots, m);
    else if (loc.k === "laydown") this.freeSlot(this.laySlots, m);
    else if (loc.k === "queue") {
      const q = this.stations[loc.st].queue;
      const k = q.indexOf(m);
      if (k >= 0) q.splice(k, 1);
    }
  }

  // ---------- arrival handlers ----------
  private arrive(m: number, dest: Dest): void {
    const s = this.ms[m];
    switch (dest.k) {
      case "station": {
        const q = this.stations[dest.st].queue;
        if (s.reworkPending) q.unshift(m); else q.push(m);
        s.loc = { k: "queue", st: dest.st };
        break;
      }
      case "dock":
        s.loc = { k: "dock" };
        this.request("forklift", m, { k: "storage" }, 1);
        break;
      case "storage": {
        const slot = this.takeSlot(this.storeSlots, m);
        s.loc = { k: "storage", slot };
        s.status = "stored";
        s.storedAt = this.t;
        this.fabCount++;
        if (this.fabCount === this.members.length) {
          this.events.fabDoneAt = this.t;
          this.log("Shop complete: every piece is in the yard");
        }
        break;
      }
      case "truck": {
        const tr = this.trucks[dest.truck];
        s.loc = { k: "truck", truck: tr.id, idx: tr.onboard.length };
        s.status = "loaded";
        tr.onboard.push(m);
        break;
      }
      case "laydown": {
        const slot = this.takeSlot(this.laySlots, m);
        s.loc = { k: "laydown", slot };
        s.status = "laydown";
        break;
      }
    }
  }

  private stationTime(st: StationId, m: Member): number {
    const d = shape(m.shape).d;
    const rw = this.ms[m.id].reworkPending ? 0.6 : 1;
    switch (st) {
      case "saw": return 8 + 0.6 * d;
      case "drill": return m.kind === "column" ? 12 + 1.5 * m.tabs : m.kind === "girder" ? 16 + 2 * m.tabs : 14;
      case "fitup": return rw * (m.kind === "column" ? 25 + 9 * m.tabs + (m.basePlate ? 20 : 0) + (m.capPlate ? 10 : 0) : 18 + 9 * m.tabs);
      case "weld": return rw * (m.kind === "column" ? 20 + 13 * m.tabs + (m.basePlate ? 30 : 0) + (m.capPlate ? 12 : 0) : 14 + 11 * m.tabs);
    }
  }

  private finishStation(st: StationId, m: number): void {
    const s = this.ms[m];
    const mem = this.members[m];
    const status: Record<StationId, Status> = { saw: "cut", drill: "drilled", fitup: "fitted", weld: "welded" };
    s.status = status[st];
    s.routeIdx = mem.route.indexOf(st) + 1;
    this.stations[st].done++;
    const last = s.routeIdx >= mem.route.length;
    if (last) {
      // QC at the end of the route.
      if (this.plan.misfab && s.rework === 0 && this.rng() < 0.07) {
        s.rework++;
        s.reworkPending = true;
        const back: StationId = mem.route.includes("fitup") ? "fitup" : "drill";
        s.status = back === "fitup" ? "drilled" : "cut";
        this.log(`QC rejected ${mem.mark} (${mem.shape}) — back to ${STATIONS[back].label.toLowerCase()}`);
        if (back === "fitup") this.request("bridge", m, { k: "station", st: "fitup" }, 0);
        else this.toConveyor(m, { k: "station", st: "drill" }, this.stationOut(st));
        return;
      }
      s.reworkPending = false;
      if (st === "weld") this.request("bridge", m, { k: "dock" }, 1);
      else this.toConveyor(m, { k: "dock" }, this.stationOut(st));
      return;
    }
    const next = mem.route[s.routeIdx];
    if (st === "saw" && next === "drill") this.toConveyor(m, { k: "station", st: "drill" }, this.stationOut(st));
    else this.request("bridge", m, { k: "station", st: next }, 1);
  }

  private toConveyor(m: number, to: Dest, from: XZ): void {
    const toXZ = to.k === "dock" ? DOCK : STATIONS[(to as { st: StationId }).st].infeed;
    const total = 3 + dist(from, toXZ) / 60;
    this.ms[m].loc = { k: "conveyor" };
    this.conveyor.push({ m, to, remaining: total, total, from, toXZ });
  }

  // ---------- step ----------
  step(): void {
    const t = this.t;
    const shop = shopOn(t, this.plan.shifts);
    const shift = shiftAt(t, this.plan.shifts);
    this.weather();
    const field = fieldOn(t);
    const fieldWork = field && !this.raining;

    // Shop release: feed the saw from the raw yard in erection order.
    if (shop) {
      const sawQ = this.stations.saw.queue.length + this.reqs.forklift.filter((r) => r.dest.k === "station").length
        + this.movers.filter((mv) => mv.task?.dest.k === "station").length;
      if (sawQ < 2 && this.released < this.releaseOrder.length) {
        const m = this.releaseOrder[this.released++];
        this.request("forklift", m, { k: "station", st: "saw" }, 2);
      }
    }

    // Stations.
    for (const st of Object.values(this.stations)) {
      const lanes = Math.min(st.positions, st.crew);
      if (shop) {
        if (this.events.fabDoneAt < 0) st.availMin += st.crew;
        for (const j of st.jobs) j.remaining -= 1;
        const finished = st.jobs.filter((j) => j.remaining <= 0);
        st.jobs = st.jobs.filter((j) => j.remaining > 0);
        for (const j of finished) this.finishStation(st.id, j.m);
        while (st.jobs.length < lanes && st.queue.length > 0) {
          const m = st.queue.shift()!;
          const used = new Set(st.jobs.map((j) => j.pos));
          let pos = 0;
          while (used.has(pos)) pos++;
          const workers = new Set(st.jobs.map((j) => j.worker));
          let w = 0;
          while (workers.has(w)) w++;
          const total = this.stationTime(st.id, this.members[m]);
          st.jobs.push({ m, worker: w, pos, remaining: total, total });
          this.ms[m].loc = { k: "work", st: st.id, pos };
        }
        if (this.events.fabDoneAt < 0) st.busyMin += st.jobs.length;
        st.queueMin += st.queue.length;
        st.maxQueue = Math.max(st.maxQueue, st.queue.length);
        const inf = STATIONS[st.id].infeed;
        st.queue.forEach((_, k) => this.heatAt(inf[0] - (k % 4) * 3, inf[1] + Math.floor(k / 4) * 3, 1));
        const idle = st.crew - st.jobs.length;
        if (idle > 0) {
          const w = STATIONS[st.id].work[0];
          this.heatAt(w[0], w[1] + 8, 0.6 * idle);
        }
      }
    }
    if (shop) {
      const rate = shift === 2 ? RATES.shift2 : shift === 3 ? RATES.shift3 : 1;
      if (this.events.fabDoneAt < 0) {
        const c = this.stations;
        this.cost.shop += ((c.saw.crew + c.drill.crew) * RATES.operatorHr + (c.fitup.crew + c.weld.crew) * RATES.shopHr) / 60 * rate;
      }
      if (this.events.shippedAt < 0) this.cost.yard += (this.plan.forklifts * RATES.forkliftHr) / 60 * rate;
    }

    // Conveyors run with the shop.
    if (shop) {
      for (const c of this.conveyor) c.remaining -= 1;
      const arrived = this.conveyor.filter((c) => c.remaining <= 0);
      for (let k = this.conveyor.length - 1; k >= 0; k--) if (this.conveyor[k].remaining <= 0) this.conveyor.splice(k, 1);
      for (const c of arrived) this.arrive(c.m, c.to);
      for (const s of this.ms) if (s.loc.k === "dock") this.heatAt(DOCK[0], DOCK[1], 0.8);
    }

    // Movers.
    for (const mv of this.movers) {
      const on = mv.type === "tele" ? receivingOn(t) && (this.crane.mobilizedAt >= 0) : shop;
      if (!on) continue;
      const counting = mv.type === "tele" ? this.events.topOutAt < 0 : this.events.shippedAt < 0;
      if (counting) mv.availMin += 1;
      if (!mv.task) this.assignMove(mv);
      if (mv.task) {
        if (counting) mv.busyMin += 1;
        const task = mv.task;
        task.elapsed += 1;
        const [a, b, c, d] = task.phases;
        if (task.elapsed <= a) mv.pos = lerpXZ(task.start, task.from, task.elapsed / Math.max(1, a));
        else if (task.elapsed <= a + b) mv.pos = [...task.from];
        else if (task.elapsed <= a + b + c) mv.pos = lerpXZ(task.from, task.to, (task.elapsed - a - b) / Math.max(1, c));
        else mv.pos = [...task.to];
        if (task.elapsed >= a + b + c + d) {
          mv.task = null;
          this.arrive(task.m, task.dest);
        }
      }
    }

    this.stepTrucks(shop);
    this.stepCrane(field, fieldWork);
    this.stepBolting(fieldWork);

    if (this.crane.mobilizedAt >= 0 && this.events.boltedAt < 0 && field) {
      this.cost.field += ((this.plan.connectors + this.plan.bolters + 1) * RATES.ironworkerHr + RATES.foremanHr) / 60;
    }

    if (t % 15 === 0) this.sample();
    this.t += 1;
  }

  private weather(): void {
    const day = Math.floor(this.t / DAY);
    if (day !== this.weatherDay) {
      this.weatherDay = day;
      this.rainToday = null;
      if (this.plan.rain && this.rng() < 0.4) {
        const start = day * DAY + 420 + Math.floor(this.rng() * 300);
        const len = 120 + Math.floor(this.rng() * 300);
        this.rainToday = { start, end: start + len };
      }
    }
    const r = this.rainToday;
    const was = this.raining;
    this.raining = !!r && this.t >= r.start && this.t < r.end;
    if (this.raining && !was && fieldOn(this.t)) this.log("Rain: erection and bolt-up stopped");
  }

  private assignMove(mv: Mover): void {
    const q = mv.type === "forklift" ? this.reqs.forklift : mv.type === "bridge" ? this.reqs.bridge : this.reqs.tele;
    if (!q.length) return;
    // Lowest priority number first, then oldest, then nearest.
    let best = 0;
    for (let k = 1; k < q.length; k++) {
      const a = q[k];
      const b = q[best];
      if (a.prio < b.prio || (a.prio === b.prio && a.at < b.at)) best = k;
    }
    const r = q.splice(best, 1)[0];
    const from = this.locXZ(this.ms[r.m].loc, r.m);
    let to = this.destXZ(r.dest, r.m);
    if (r.dest.k === "storage") {
      const k = this.storeSlots.indexOf(null);
      const s = storageSlot(k < 0 ? this.storeSlots.length : k);
      to = [s.x, s.z];
    } else if (r.dest.k === "laydown") {
      const k = this.laySlots.indexOf(null);
      const s = laydownSlot(this.site, k < 0 ? this.laySlots.length : k);
      to = [s.x, s.z];
    }
    const speeds = mv.type === "bridge" ? [150, 120, 3, 3] : mv.type === "tele" ? [250, 180, 2.5, 2.5] : [300, 200, 2, 2];
    const phases: [number, number, number, number] = [
      Math.ceil(dist(mv.pos, from) / speeds[0]),
      speeds[2],
      Math.max(1, Math.ceil(dist(from, to) / speeds[1])),
      speeds[3],
    ];
    this.releaseFromLoc(r.m);
    this.ms[r.m].loc = { k: "move", mover: mv.id };
    mv.task = { m: r.m, from, to, start: [...mv.pos], dest: r.dest, phases, elapsed: 0 };
  }

  // ---------- trucks ----------
  private stepTrucks(shop: boolean): void {
    const spotsUsed = new Set(this.trucks.filter((tr) => tr.spot >= 0).map((tr) => tr.spot));
    const noMoreComing = this.released >= this.members.length && this.fabCount === this.members.length;
    const starving = this.crane.starvingSince >= 0 && this.t - this.crane.starvingSince > 30;
    for (const tr of this.trucks) {
      if (tr.state !== "idle") tr.awayMin += 1;
      if (tr.state !== "idle" && tr.state !== "loading" && tr.state !== "secure") this.cost.trucks += RATES.truckHr / 60;
      switch (tr.state) {
        case "idle": {
          if (!shop) break;
          if (tr.spot < 0) {
            for (let s = 0; s < LOAD_SPOTS.length; s++) {
              if (!spotsUsed.has(s)) { tr.spot = s; spotsUsed.add(s); break; }
            }
            if (tr.spot < 0) break;
          }
          if (this.t - tr.lastPlanAt < 10) break;
          tr.lastPlanAt = this.t;
          const cands = this.shipCandidates();
          if (!cands.length) {
            this.heatAt(LOAD_SPOTS[tr.spot][0], LOAD_SPOTS[tr.spot][1], 0.3);
            break;
          }
          const plan = planLoad(cands, FLATBED_48);
          const waited = this.t - tr.waitSince;
          const unassigned = this.ms.filter((x) => x.status === "stored" && x.truck < 0).length;
          const takesAll = plan.ids.length >= unassigned;
          const go = plan.ids.length > 0 && (plan.weightUtil >= 0.8 || plan.blocked
            || (noMoreComing && (takesAll || waited > 60))
            || (starving && plan.weightUtil >= 0.3) || (waited > 240 && plan.weightUtil >= 0.3));
          if (!go) {
            this.heatAt(LOAD_SPOTS[tr.spot][0], LOAD_SPOTS[tr.spot][1], 0.3);
            break;
          }
          tr.planned = plan.ids;
          tr.weightLb = plan.weightLb;
          tr.onboard = [];
          for (const id of plan.ids) {
            this.ms[id].truck = tr.id;
            this.request("forklift", id, { k: "truck", truck: tr.id }, 0);
          }
          tr.state = "loading";
          break;
        }
        case "loading":
          if (shop) this.heatAt(LOAD_SPOTS[tr.spot][0], LOAD_SPOTS[tr.spot][1] + 6, 0.4);
          if (tr.onboard.length === tr.planned.length) { tr.state = "secure"; tr.remaining = 20; }
          break;
        case "secure":
          if (--tr.remaining <= 0) {
            tr.state = "toSite";
            tr.remaining = this.plan.driveMin;
            tr.driveTotal = this.plan.driveMin;
            tr.trips++;
            tr.spot = -1;
            spotsUsed.clear();
            for (const x of this.trucks) if (x.spot >= 0) spotsUsed.add(x.spot);
            for (const id of tr.onboard) this.ms[id].status = "transit";
            this.shippedCount += tr.onboard.length;
            if (this.shippedCount === this.members.length) this.events.shippedAt = this.t;
            this.tripLog.push({ t: this.t, weightLb: tr.weightLb, pieces: tr.onboard.length, util: tr.weightLb / FLATBED_48.payloadLb });
            tr.holdAt = this.plan.weigh && this.rng() < 0.35 ? Math.floor(this.plan.driveMin / 2) : -1;
            tr.holdMin = 45 + Math.floor(this.rng() * 75);
            this.log(`Truck ${tr.id + 1} out: ${tr.onboard.length} pcs, ${Math.round(tr.weightLb).toLocaleString()} lb (${Math.round((100 * tr.weightLb) / FLATBED_48.payloadLb)}%)`);
          }
          break;
        case "toSite":
          tr.remaining -= 1;
          if (tr.holdAt >= 0 && tr.remaining <= tr.holdAt) {
            tr.state = "weigh";
            tr.holdAt = -1;
            this.log(`Truck ${tr.id + 1} held at the weigh station for ${tr.holdMin} min`);
          } else if (tr.remaining <= 0) {
            tr.state = "gate";
            this.gateQueue.push(tr.id);
            if (this.events.firstDeliveryAt < 0) this.events.firstDeliveryAt = this.t;
            if (this.crane.mobilizedAt < 0) this.mobilizeCrane();
          }
          break;
        case "weigh":
          if (--tr.holdMin <= 0) tr.state = "toSite";
          break;
        case "gate":
          this.heatAt(this.site.unloadSpot[0] - 30, this.site.unloadSpot[1] + 10, 0.5);
          if (this.unloadingTruck < 0 && this.gateQueue[0] === tr.id && receivingOn(this.t)) {
            this.gateQueue.shift();
            this.unloadingTruck = tr.id;
            tr.state = "unload";
            for (const id of tr.onboard) this.request("tele", id, { k: "laydown" }, 0);
          }
          break;
        case "unload": {
          const left = tr.onboard.filter((id) => this.ms[id].loc.k === "truck").length
            + this.movers.filter((mv) => mv.task && tr.onboard.includes(mv.task.m) && mv.task.elapsed < mv.task.phases[0] + mv.task.phases[1]).length;
          if (left === 0) {
            this.unloadingTruck = -1;
            tr.state = "return";
            tr.remaining = this.plan.driveMin;
            tr.onboard = [];
            tr.planned = [];
          }
          break;
        }
        case "return":
          if (--tr.remaining <= 0) {
            tr.state = "idle";
            tr.waitSince = this.t;
            tr.awayMin = 0;
          }
          break;
      }
    }
  }

  private shipCandidates(): Piece[] {
    const out: { p: Piece; key: number }[] = [];
    // Ship by sequence: only pieces within a look-ahead of the earliest piece not yet on a truck.
    let front = Infinity;
    if (this.plan.shipSeq === "erection") {
      this.ms.forEach((s, id) => { if (s.truck < 0 && s.status !== "laydown" && s.status !== "erected" && s.status !== "bolted") front = Math.min(front, this.members[id].seq); });
    }
    this.ms.forEach((s, id) => {
      if (s.status !== "stored" || s.truck >= 0 || s.loc.k !== "storage") return;
      const m = this.members[id];
      if (m.seq > front + SHIP_LOOKAHEAD * (this.fabCount === this.members.length ? 3 : 1)) return;
      out.push({ p: { id, weightLb: m.weightLb, lengthFt: m.lengthFt }, key: this.plan.shipSeq === "erection" ? m.seq : s.storedAt * 10000 + m.seq });
    });
    out.sort((a, b) => a.key - b.key);
    return out.map((o) => o.p);
  }

  private mobilizeCrane(): void {
    this.crane.mobilizedAt = this.t;
    this.crane.readyAt = this.t + 180;
    this.cost.crane += this.crane.model.mobilization;
    this.log(`${this.crane.model.name} crane mobilizing (setup 3 h)`);
  }

  // ---------- crane ----------
  private depsMet(m: Member): boolean {
    for (const d of m.deps) {
      const s = this.ms[d].status;
      if (s !== "erected" && s !== "bolted") return false;
    }
    if (m.kind === "column" && m.baseLevel > 0 && (this.levelLeft.get(m.baseLevel) ?? 0) > 0) return false;
    return true;
  }

  private stepCrane(field: boolean, fieldWork: boolean): void {
    const c = this.crane;
    if (c.mobilizedAt < 0) return;
    const day = Math.floor(this.t / DAY);
    if (field && this.events.topOutAt < 0 && !this.craneDayCharged.has(day)) {
      this.craneDayCharged.add(day);
      this.cost.crane += c.model.dayRate;
    }
    if (!field || this.events.topOutAt >= 0) { c.lastIdle = "off"; return; }
    c.onsiteMin += 1;
    const idle = (why: IdleReason) => {
      c.idleMin += 1;
      c.idleBy[why] += 1;
      c.lastIdle = why;
      const pad = this.site.pads[c.pad];
      this.heatAt(pad[0], pad[1], 0.8);
    };
    if (this.t < c.readyAt) { idle("relocate"); return; }
    if (!fieldWork) { idle("rain"); return; }
    if (c.relocate) {
      c.relocate.remaining -= 1;
      idle("relocate");
      if (c.relocate.remaining <= 0) { c.pad = c.relocate.to; c.relocate = null; }
      return;
    }
    if (c.task) {
      c.busyMin += 1;
      c.lastIdle = "none";
      const task = c.task;
      task.remaining -= 1;
      if (task.remaining <= 0) {
        if (task.phase === "rig") { task.phase = "lift"; task.remaining = task.durations.lift; this.releaseFromLoc(task.m); this.ms[task.m].loc = { k: "hook" }; }
        else if (task.phase === "lift") { task.phase = "connect"; task.remaining = task.durations.connect; }
        else if (task.phase === "connect") {
          this.setErected(task.m);
          task.phase = "return";
          task.remaining = task.durations.return;
        } else c.task = null;
      }
      if (c.task) this.updateCraneTarget();
      return;
    }
    // Choose the next pick.
    const cands: Member[] = [];
    let gatedByBolt = false;
    this.ms.forEach((s, id) => {
      if (s.status !== "laydown" || s.loc.k !== "laydown" || s.overChart) return;
      const m = this.members[id];
      if (this.depsMet(m)) cands.push(m);
      else if (m.kind === "column" && m.deps.every((d) => this.ms[d].status === "erected" || this.ms[d].status === "bolted")) gatedByBolt = true;
    });
    if (!cands.length) {
      if (c.starvingSince < 0) c.starvingSince = this.t;
      idle(gatedByBolt ? "boltup" : "steel");
      return;
    }
    c.starvingSince = -1;
    cands.sort((a, b) => a.seq - b.seq);
    let pick: Member | null = null;
    for (const m of cands) if (this.padsFor(m).includes(c.pad)) { pick = m; break; }
    if (!pick) {
      const pads = this.padsFor(cands[0]);
      const to = pads.reduce((best, p) => (dist(this.site.pads[p], this.site.pads[c.pad]) < dist(this.site.pads[best], this.site.pads[c.pad]) ? p : best), pads[0]);
      const total = 75 + Math.ceil(dist(this.site.pads[to], this.site.pads[c.pad]) / 20);
      c.relocate = { to, remaining: total, total };
      this.log(`Crane walking to pad ${to + 1} to reach ${cands[0].mark}`);
      idle("relocate");
      return;
    }
    const pad = this.site.pads[c.pad];
    const lay = this.locXZ(this.ms[pick.id].loc, pick.id);
    const setXZ = this.setPointXZ(pick);
    const far = dist(lay, pad) > 60;
    const conn = Math.pow(2 / Math.max(1, this.plan.connectors), 0.6);
    const top = this.setWorld(pick).b[1];
    const durations: Record<CranePhase, number> = {
      rig: Math.round(2 + (far ? 3 : 0)),
      lift: Math.round(1.5 + top / 30 + dist(pad, setXZ) / 60),
      connect: Math.max(2, Math.round((pick.kind === "column" ? 8 : pick.kind === "girder" ? 5 : pick.kind === "beam" ? 4 : 3) * conn)),
      return: 2,
    };
    c.task = { m: pick.id, phase: "rig", remaining: durations.rig, durations, pick: lay };
    c.picks++;
    c.busyMin += 1;
    this.updateCraneTarget();
  }

  private updateCraneTarget(): void {
    const c = this.crane;
    if (!c.task) return;
    const m = this.members[c.task.m];
    const w = this.setWorld(m);
    const set = this.setPointXZ(m);
    const top = Math.max(w.a[1], w.b[1]);
    if (c.task.phase === "rig") { c.target = c.task.pick; c.hookY = 4; }
    else if (c.task.phase === "lift") {
      const f = 1 - c.task.remaining / Math.max(1, c.task.durations.lift);
      c.target = lerpXZ(c.task.pick, set, f);
      c.hookY = 4 + (top + 6 - 4) * Math.min(1, f * 1.6);
    } else if (c.task.phase === "connect") { c.target = set; c.hookY = top + 3; }
    else { c.target = set; c.hookY = top + 12; }
  }

  private setErected(m: number): void {
    const s = this.ms[m];
    s.status = "erected";
    s.loc = { k: "erected" };
    s.erectedAt = this.t;
    this.erectedCount++;
    this.boltQueue.push(m);
    const mem = this.members[m];
    if (this.erectedCount + this.overChartCount() >= this.members.length && this.events.topOutAt < 0) {
      this.events.topOutAt = this.t;
      this.log(`Topped out! Last piece ${mem.mark} set`);
    }
  }

  private stepBolting(fieldWork: boolean): void {
    if (this.crane.mobilizedAt < 0 || this.events.boltedAt >= 0) return;
    if (!fieldWork) return;
    this.boltAvailMin += this.plan.bolters;
    for (const j of this.boltJobs) j.remaining -= 1;
    for (let k = this.boltJobs.length - 1; k >= 0; k--) {
      const j = this.boltJobs[k];
      if (j.remaining > 0) continue;
      this.boltJobs.splice(k, 1);
      const s = this.ms[j.m];
      s.status = "bolted";
      s.boltedAt = this.t;
      this.boltedCount++;
      const mem = this.members[j.m];
      if (mem.kind !== "column") {
        const left = (this.levelLeft.get(mem.level) ?? 0) - 1;
        this.levelLeft.set(mem.level, left);
        if (left === 0) this.log(`Level ${mem.level} bolted up`);
      }
      if (this.boltedCount + this.overChartCount() >= this.members.length) {
        this.events.boltedAt = this.t;
        this.log("Bolt-up complete");
      }
    }
    // Bolt lower levels first.
    while (this.boltJobs.length < this.plan.bolters && this.boltQueue.length) {
      let best = 0;
      for (let k = 1; k < this.boltQueue.length; k++) {
        if (this.members[this.boltQueue[k]].level < this.members[this.boltQueue[best]].level) best = k;
      }
      const m = this.boltQueue.splice(best, 1)[0];
      const used = new Set(this.boltJobs.map((j) => j.worker));
      let w = 0;
      while (used.has(w)) w++;
      this.boltJobs.push({ m, worker: w, remaining: Math.round(this.members[m].bolts * 2.2) });
    }
    this.boltBusyMin += this.boltJobs.length;
  }

  private sample(): void {
    const wip = { shop: 0, stored: 0, shipping: 0, laydown: 0, erected: 0, raw: 0 };
    for (const s of this.ms) {
      if (s.status === "raw" && s.loc.k === "yard") wip.raw++;
      else if (s.status === "stored") wip.stored++;
      else if (s.status === "loaded" || s.status === "transit") wip.shipping++;
      else if (s.status === "laydown") wip.laydown++;
      else if (s.status === "erected" || s.status === "bolted") wip.erected++;
      else wip.shop++;
    }
    const c = this.crane;
    this.samples.push({
      t: this.t,
      wip,
      craneUtil: c.onsiteMin > 0 ? c.busyMin / c.onsiteMin : 0,
      craneBusy: c.busyMin,
      craneOnsite: c.onsiteMin,
      trips: this.tripLog.length,
    });
  }

  /** Run until a time or a condition, with a safety cap. */
  runUntil(tEnd: number): void {
    while (this.t < tEnd && !this.done) this.step();
  }

  runToCompletion(capDays = 60): void {
    const cap = START_MIN + capDays * DAY;
    while (!this.done && this.t < cap) this.step();
  }
}

function STORAGE_X(): number { return 80; }
const SHIP_LOOKAHEAD = 36;

export function lerpXZ(a: XZ, b: XZ, f: number): XZ {
  const u = Math.max(0, Math.min(1, f));
  return [a[0] + (b[0] - a[0]) * u, a[1] + (b[1] - a[1]) * u];
}

export function minutesToHours(m: number): number { return m / 60; }
export { TRUCK_PARK, tod };
