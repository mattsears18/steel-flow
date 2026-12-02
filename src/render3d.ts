import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { tod, shopOn, fieldOn } from "./sim/calendar";
import type { HeatGrid, Sim, Status } from "./sim/engine";
import { DOCK, JOB, LOAD_SPOTS, RAW_YARD, ROAD, SHOP, STATIONS, STORAGE, TRUCK_PARK, laydownSlot, rawSlot, roadPoint, storageSlot, type XZ } from "./sim/layout";
import { shape } from "./sim/shapes";
import type { Member, StationId } from "./sim/frame";

export const STATUS_COLORS: Record<Status, number> = {
  raw: 0x7a4a32,
  cut: 0xb4703c,
  drilled: 0xd59a3a,
  fitted: 0xc9c246,
  welded: 0x8cc152,
  stored: 0x45b0a8,
  loaded: 0x4a86d8,
  transit: 0x7d63d6,
  laydown: 0xc464b8,
  erected: 0xe8e2d2,
  bolted: 0x8f9aa6,
};

export const STATUS_LABEL: Record<Status, string> = {
  raw: "Raw stock", cut: "Cut", drilled: "Drilled/coped", fitted: "Fit-up", welded: "Welded", stored: "In yard",
  loaded: "Loaded", transit: "In transit", laydown: "Laydown", erected: "Erected", bolted: "Bolted up",
};

export type CamPreset = "overview" | "shop" | "yard" | "jobsite";

type V3 = THREE.Vector3;
const UP = new THREE.Vector3(0, 1, 0);
const ZAX = new THREE.Vector3(0, 0, 1);

function iShapeGeometry(name: string): THREE.BufferGeometry {
  const s = shape(name);
  const d = s.d / 12;
  const bf = s.bf / 12;
  const tf = Math.max(s.tf / 12, 0.05);
  const tw = Math.max(s.tw / 12, 0.04);
  const p = new THREE.Shape();
  const hx = bf / 2;
  const hy = d / 2;
  p.moveTo(-hx, -hy);
  p.lineTo(hx, -hy);
  p.lineTo(hx, -hy + tf);
  p.lineTo(tw / 2, -hy + tf);
  p.lineTo(tw / 2, hy - tf);
  p.lineTo(hx, hy - tf);
  p.lineTo(hx, hy);
  p.lineTo(-hx, hy);
  p.lineTo(-hx, hy - tf);
  p.lineTo(-tw / 2, hy - tf);
  p.lineTo(-tw / 2, -hy + tf);
  p.lineTo(-hx, -hy + tf);
  p.closePath();
  const g = new THREE.ExtrudeGeometry(p, { depth: 1, bevelEnabled: false });
  g.translate(0, 0, -0.5);
  g.computeVertexNormals();
  return g;
}

/** Screen-space label scale; shrinks on tall (portrait) viewports. */
let labelK = 1;

function textSprite(text: string, opts: { size?: number; color?: string; bg?: string } = {}): THREE.Sprite {
  const c = document.createElement("canvas");
  const ctx = c.getContext("2d")!;
  const font = 44;
  ctx.font = `600 ${font}px system-ui, -apple-system, Segoe UI, sans-serif`;
  const w = Math.ceil(ctx.measureText(text).width) + 36;
  c.width = w;
  c.height = font + 26;
  ctx.font = `600 ${font}px system-ui, -apple-system, Segoe UI, sans-serif`;
  ctx.fillStyle = opts.bg ?? "rgba(20,22,26,0.78)";
  const r = 14;
  ctx.beginPath();
  ctx.roundRect(0, 0, c.width, c.height, r);
  ctx.fill();
  ctx.fillStyle = opts.color ?? "#f2ead6";
  ctx.textBaseline = "middle";
  ctx.fillText(text, 18, c.height / 2 + 2);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  // Screen-space labels: the same size at any camera distance.
  const mat = new THREE.SpriteMaterial({ map: tex, depthTest: false, transparent: true, sizeAttenuation: false });
  const sp = new THREE.Sprite(mat);
  const size = (opts.size ?? 10) * 0.0034;
  sp.userData.base = [(size * c.width) / c.height, size];
  sp.scale.set(sp.userData.base[0] * labelK, sp.userData.base[1] * labelK, 1);
  sp.renderOrder = 10;
  sp.userData.text = text;
  return sp;
}

function setSpriteText(sp: THREE.Sprite, text: string, size = 10): void {
  if (sp.userData.text === text) return;
  const old = sp.material.map;
  const fresh = textSprite(text, { size });
  sp.material.map = fresh.material.map;
  sp.material.needsUpdate = true;
  sp.scale.copy(fresh.scale);
  sp.userData.base = fresh.userData.base;
  sp.userData.text = text;
  old?.dispose();
}

function box(w: number, h: number, d: number, color: number, opts: Partial<THREE.MeshStandardMaterialParameters> = {}): THREE.Mesh {
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), new THREE.MeshStandardMaterial({ color, flatShading: true, roughness: 0.85, ...opts }));
  m.castShadow = true;
  m.receiveShadow = true;
  return m;
}

function flat(x0: number, z0: number, x1: number, z1: number, color: number, y = 0.05): THREE.Mesh {
  const m = new THREE.Mesh(new THREE.PlaneGeometry(x1 - x0, z1 - z0), new THREE.MeshStandardMaterial({ color, roughness: 1 }));
  m.rotation.x = -Math.PI / 2;
  m.position.set((x0 + x1) / 2, y, (z0 + z1) / 2);
  m.receiveShadow = true;
  return m;
}

interface WorkerFig {
  g: THREE.Group;
  body: THREE.Mesh;
  hat: THREE.Mesh;
}

function makeWorker(vest: number, hat: number): WorkerFig {
  const g = new THREE.Group();
  const legs = box(1.1, 2.8, 0.7, 0x2f3a4a);
  legs.position.y = 1.4;
  const body = box(1.4, 2.2, 0.9, vest);
  body.position.y = 3.9;
  const head = new THREE.Mesh(new THREE.SphereGeometry(0.45, 8, 6), new THREE.MeshStandardMaterial({ color: 0xd9a77c, flatShading: true }));
  head.position.y = 5.4;
  const hatM = new THREE.Mesh(new THREE.CylinderGeometry(0.55, 0.62, 0.35, 10), new THREE.MeshStandardMaterial({ color: hat, flatShading: true }));
  hatM.position.y = 5.8;
  g.add(legs, body, head, hatM);
  return { g, body, hat: hatM };
}

export interface Picked {
  id: number;
}

export class Scene3D {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly camera: THREE.PerspectiveCamera;
  readonly controls: OrbitControls;
  private sim!: Sim;
  private memberMeshes: THREE.Mesh[] = [];
  private memberGroup = new THREE.Group();
  private geoCache = new Map<string, THREE.BufferGeometry>();
  private statusMats = new Map<Status, THREE.MeshStandardMaterial>();
  private reworkMat = new THREE.MeshStandardMaterial({ color: 0xe0503c, flatShading: true, emissive: 0x501010 });
  private selMat = new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0xffc640, emissiveIntensity: 0.8, flatShading: true });
  private jobGroup = new THREE.Group();
  private sun: THREE.DirectionalLight;
  private hemi: THREE.HemisphereLight;
  private sky = new THREE.Color();
  private forklifts: THREE.Group[] = [];
  private tele!: THREE.Group;
  private bridge!: THREE.Group;
  private trolley!: THREE.Mesh;
  private bridgeLine!: THREE.Line;
  private bridgeHook!: THREE.Mesh;
  private trucks: THREE.Group[] = [];
  private truckLabels: THREE.Sprite[] = [];
  private crane!: { base: THREE.Group; upper: THREE.Group; boom: THREE.Mesh; boomPivot: THREE.Group; line: THREE.Line; hook: THREE.Mesh; label: THREE.Sprite };
  private shopWorkers = new Map<StationId, WorkerFig[]>();
  private fieldWorkers: WorkerFig[] = [];
  private boltWorkers: WorkerFig[] = [];
  private rigger!: WorkerFig;
  private heatShop!: { tex: THREE.DataTexture; mesh: THREE.Mesh; data: Uint8Array };
  private heatJob!: { tex: THREE.DataTexture; mesh: THREE.Mesh; data: Uint8Array };
  private labels = new Map<string, THREE.Sprite>();
  private weldGlows: THREE.Mesh[] = [];
  private rain!: THREE.Points;
  private shopLights: THREE.Mesh[] = [];
  private frameNo = 0;
  private raycaster = new THREE.Raycaster();
  selected = -1;
  showHeat = true;
  showLabels = true;
  onPick: (id: number) => void = () => {};
  private tmpV = new THREE.Vector3();
  private lastFork: XZ[] = [];

  constructor(private canvas: HTMLCanvasElement) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: "high-performance" });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.camera = new THREE.PerspectiveCamera(42, 1, 2, 9000);
    this.controls = new OrbitControls(this.camera, canvas);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.12;
    this.controls.maxPolarAngle = Math.PI * 0.48;
    this.controls.minDistance = 25;
    this.controls.maxDistance = 3200;
    this.controls.touches = { ONE: THREE.TOUCH.ROTATE, TWO: THREE.TOUCH.DOLLY_PAN };
    this.scene.background = this.sky;
    this.scene.fog = new THREE.Fog(0xb9cfe0, 1800, 5200);
    this.hemi = new THREE.HemisphereLight(0xdfeaf5, 0x4a4638, 1.2);
    this.scene.add(this.hemi);
    this.sun = new THREE.DirectionalLight(0xfff1dd, 2.2);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(2048, 2048);
    const sc = this.sun.shadow.camera;
    sc.left = -900; sc.right = 900; sc.top = 600; sc.bottom = -600; sc.near = 10; sc.far = 4000;
    this.scene.add(this.sun, this.sun.target);
    this.buildStatic();
    this.scene.add(this.memberGroup, this.jobGroup);
    this.setPreset("overview");
    this.installPicking();
  }

  private installPicking(): void {
    let down: { x: number; y: number } | null = null;
    this.canvas.addEventListener("pointerdown", (e) => { down = { x: e.clientX, y: e.clientY }; });
    this.canvas.addEventListener("pointerup", (e) => {
      if (!down) return;
      const moved = Math.hypot(e.clientX - down.x, e.clientY - down.y);
      down = null;
      if (moved > 6) return;
      const r = this.canvas.getBoundingClientRect();
      const ndc = new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
      this.raycaster.setFromCamera(ndc, this.camera);
      const hits = this.raycaster.intersectObjects(this.memberMeshes.filter((m) => m.visible), false);
      const id = hits.length ? (hits[0].object.userData.id as number) : -1;
      this.selected = id;
      this.onPick(id);
    });
  }

  resize(w: number, h: number): void {
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / Math.max(1, h);
    this.camera.updateProjectionMatrix();
    labelK = Math.max(0.55, Math.min(1, this.camera.aspect / 1.3));
    this.scene.traverse((o) => {
      if (o instanceof THREE.Sprite && o.userData.base) o.scale.set(o.userData.base[0] * labelK, o.userData.base[1] * labelK, 1);
    });
  }

  setPreset(p: CamPreset): void {
    const presets: Record<CamPreset, { pos: [number, number, number]; target: [number, number, number] }> = {
      overview: { pos: [390, 1150, 900], target: [390, 0, 30] },
      shop: { pos: [-200, 150, 260], target: [-200, 8, 0] },
      yard: { pos: [110, 160, 300], target: [80, 0, 30] },
      jobsite: { pos: [JOB[0] + 40, 170, JOB[1] + 260], target: [JOB[0], 22, JOB[1] + 10] },
    };
    const v = presets[p];
    // Pull back on narrow (portrait) screens so the same ground fits across.
    const k = Math.max(1, 1.5 / Math.max(0.3, this.camera.aspect));
    const tgt = new THREE.Vector3(...v.target);
    const pos = new THREE.Vector3(...v.pos).sub(tgt).multiplyScalar(k).add(tgt);
    this.camera.position.copy(pos);
    this.controls.target.copy(tgt);
    this.controls.update();
  }

  // ---------- static scene ----------
  private buildStatic(): void {
    const s = this.scene;
    const ground = flat(-1200, -900, 2200, 900, 0x6f7f4e, 0);
    s.add(ground);
    // Shop slab, yards, gravel.
    s.add(flat(SHOP.x0 - 10, SHOP.z0 - 10, SHOP.x1 + 50, SHOP.z1 + 50, 0x9a9890, 0.06));
    s.add(flat(RAW_YARD.x0 - 8, RAW_YARD.z0 - 8, RAW_YARD.x1 + 8, RAW_YARD.z1 + 8, 0x8a8472, 0.07));
    s.add(flat(STORAGE.x0 - 10, STORAGE.z0 - 10, STORAGE.x1 + 70, 160, 0x8d8775, 0.07));
    // Road.
    for (let k = 1; k < ROAD.length; k++) {
      const a = ROAD[k - 1];
      const b = ROAD[k];
      const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
      const m = new THREE.Mesh(new THREE.PlaneGeometry(len + 14, 24), new THREE.MeshStandardMaterial({ color: 0x3c3f44, roughness: 1 }));
      m.rotation.x = -Math.PI / 2;
      m.rotation.z = -Math.atan2(b[1] - a[1], b[0] - a[0]);
      m.position.set((a[0] + b[0]) / 2, 0.1, (a[1] + b[1]) / 2);
      m.receiveShadow = true;
      s.add(m);
      const stripe = new THREE.Mesh(new THREE.PlaneGeometry(len, 0.8), new THREE.MeshBasicMaterial({ color: 0xd8c05a }));
      stripe.rotation.copy(m.rotation);
      stripe.position.set(m.position.x, 0.14, m.position.z);
      s.add(stripe);
    }
    const mid = roadPoint(0.5).p;
    const sign = textSprite("≈ 45 mi to the jobsite · 60 min drive, time-compressed", { size: 9 });
    sign.position.set(mid[0], 24, mid[1] + 30);
    s.add(sign);
    this.labels.set("road", sign);

    this.buildShop();
    this.buildYards();
    // Movers.
    for (let k = 0; k < 4; k++) {
      const f = this.makeForklift();
      f.visible = false;
      this.forklifts.push(f);
      s.add(f);
    }
    this.tele = this.makeTelehandler();
    s.add(this.tele);
    for (let k = 0; k < 6; k++) {
      const t = this.makeTruck(k);
      t.visible = false;
      this.trucks.push(t);
      s.add(t);
      const lab = textSprite(`Truck ${k + 1}`, { size: 6 });
      lab.visible = false;
      this.truckLabels.push(lab);
      s.add(lab);
    }
    // Rain.
    const n = 2400;
    const pos = new Float32Array(n * 3);
    for (let k = 0; k < n; k++) {
      pos[k * 3] = JOB[0] - 260 + Math.random() * 520;
      pos[k * 3 + 1] = Math.random() * 140;
      pos[k * 3 + 2] = JOB[1] - 200 + Math.random() * 420;
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    this.rain = new THREE.Points(g, new THREE.PointsMaterial({ color: 0xaac8ee, size: 1.4, transparent: true, opacity: 0.7 }));
    this.rain.visible = false;
    s.add(this.rain);
  }

  private buildShop(): void {
    const s = this.scene;
    const { x0, x1, z0, z1, eave, runway } = SHOP;
    const steel = 0x5d6670;
    // Building columns every 25 ft on both long walls.
    for (let x = x0; x <= x1 + 0.1; x += 34) {
      for (const z of [z0, z1]) {
        const c = box(1.4, eave, 1.4, steel);
        c.position.set(x, eave / 2, z);
        s.add(c);
      }
      // Roof truss line.
      const t = box(1, 1.6, z1 - z0, 0x6d7680);
      t.position.set(x, eave + 0.8, 0);
      s.add(t);
    }
    // Back wall (north), end walls half-height; the south side is open.
    const wallMat = { color: 0x9fa9a8, transparent: true, opacity: 0.92 };
    const back = new THREE.Mesh(new THREE.BoxGeometry(x1 - x0, eave, 0.6), new THREE.MeshStandardMaterial({ ...wallMat, flatShading: true }));
    back.position.set((x0 + x1) / 2, eave / 2, z0 - 0.5);
    back.receiveShadow = true;
    s.add(back);
    for (const x of [x0, x1]) {
      const end = new THREE.Mesh(new THREE.BoxGeometry(0.6, eave, z1 - z0), new THREE.MeshStandardMaterial({ ...wallMat, opacity: 0.35, flatShading: true }));
      end.position.set(x, eave / 2, 0);
      s.add(end);
    }
    const roof = new THREE.Mesh(new THREE.BoxGeometry(x1 - x0 + 4, 0.4, z1 - z0 + 6), new THREE.MeshStandardMaterial({ color: 0xb9c0c4, transparent: true, opacity: 0.18, depthWrite: false }));
    roof.position.set((x0 + x1) / 2, eave + 1.8, 0);
    s.add(roof);
    // Crane runway beams.
    for (const z of [z0 + 4, z1 - 4]) {
      const rw = box(x1 - x0, 1.6, 1.0, 0xc79a2a);
      rw.position.set((x0 + x1) / 2, runway, z);
      s.add(rw);
    }
    // Light fixtures.
    for (let x = x0 + 20; x < x1; x += 40) {
      const l = new THREE.Mesh(new THREE.BoxGeometry(6, 0.4, 2), new THREE.MeshStandardMaterial({ color: 0x333333, emissive: 0xfff1c4, emissiveIntensity: 0 }));
      l.position.set(x, eave - 1, 0);
      s.add(l);
      this.shopLights.push(l);
    }
    // Bridge crane.
    const bridge = new THREE.Group();
    const girder = box(3, 2.4, z1 - z0 - 6, 0xe0b02c);
    girder.position.y = runway + 2;
    bridge.add(girder);
    const trolley = box(5, 2.6, 5, 0x3b3f45);
    trolley.position.y = runway + 4.2;
    bridge.add(trolley);
    const lineGeo = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3(0, -10, 0)]);
    const line = new THREE.Line(lineGeo, new THREE.LineBasicMaterial({ color: 0x111111 }));
    bridge.add(line);
    const hook = box(1.2, 1.6, 1.2, 0xf0c020);
    bridge.add(hook);
    s.add(bridge);
    this.bridge = bridge;
    this.trolley = trolley;
    this.bridgeLine = line;
    this.bridgeHook = hook;
    // Stations.
    const sawM = box(10, 7, 8, 0x3f6fa8);
    sawM.position.set(STATIONS.saw.work[0][0] - 12, 3.5, STATIONS.saw.work[0][1] - 9);
    const sawM2 = sawM.clone();
    sawM2.position.z = STATIONS.saw.work[1][1] - 9;
    s.add(sawM, sawM2);
    const drill = new THREE.Group();
    for (const z of [STATIONS.drill.work[0][1], STATIONS.drill.work[1][1]]) {
      const g1 = box(2, 12, 2, 0x2f7d5a);
      g1.position.set(STATIONS.drill.work[0][0] - 4, 6, z - 6);
      const g2 = g1.clone();
      g2.position.z = z + 6;
      const top = box(2.4, 2, 14, 0x2f7d5a);
      top.position.set(STATIONS.drill.work[0][0] - 4, 12, z);
      drill.add(g1, g2, top);
    }
    s.add(drill);
    // Roller conveyors along the saw→drill line.
    for (const z of [STATIONS.saw.work[0][1], STATIONS.saw.work[1][1]]) {
      const conv = box(120, 1.6, 3.2, 0x55595e);
      conv.position.set(-310, 1.4, z);
      s.add(conv);
    }
    for (const w of STATIONS.fitup.work) {
      const tbl = box(34, 2.4, 5, 0x6b5a48);
      tbl.position.set(w[0], 1.2, w[1]);
      s.add(tbl);
    }
    for (const w of STATIONS.weld.work) {
      const tbl = box(32, 2.2, 5, 0x5a4a3c);
      tbl.position.set(w[0], 1.1, w[1]);
      s.add(tbl);
      const curtain = new THREE.Mesh(new THREE.BoxGeometry(32, 8, 0.3), new THREE.MeshStandardMaterial({ color: 0xc23b2a, transparent: true, opacity: 0.45 }));
      curtain.position.set(w[0], 4, w[1] - 6);
      s.add(curtain);
      const glow = new THREE.Mesh(new THREE.SphereGeometry(1.1, 8, 6), new THREE.MeshBasicMaterial({ color: 0x9fd8ff }));
      glow.position.set(w[0] + 3, 3.6, w[1] + 1.5);
      glow.visible = false;
      s.add(glow);
      this.weldGlows.push(glow);
    }
    const dock = box(16, 0.8, 24, 0x7c776b);
    dock.position.set(DOCK[0], 0.4, DOCK[1] + 2);
    s.add(dock);
    const add = (key: string, text: string, x: number, y: number, z: number, size = 8) => {
      const sp = textSprite(text, { size });
      sp.position.set(x, y, z);
      s.add(sp);
      this.labels.set(key, sp);
    };
    add("shopname", "Fab shop", (SHOP.x0 + SHOP.x1) / 2, SHOP.eave + 30, 0, 10);
    add("raw", "Raw stock · mill order", (RAW_YARD.x0 + RAW_YARD.x1) / 2, 22, RAW_YARD.z1 + 4);
    add("saw", STATIONS.saw.label, STATIONS.saw.work[0][0], 24, 40);
    add("drill", STATIONS.drill.label, STATIONS.drill.work[0][0], 24, 40);
    add("fitup", STATIONS.fitup.label, (STATIONS.fitup.work[0][0] + STATIONS.fitup.work[2][0]) / 2, 24, 40);
    add("weld", STATIONS.weld.label, STATIONS.weld.work[2][0], 24, 40);
    add("dock", "Shipping dock · QC", DOCK[0] + 10, 16, DOCK[1] + 16, 7);
    add("storage", "Finished-goods yard", (STORAGE.x0 + STORAGE.x1) / 2, 20, STORAGE.z0 - 6);
    add("load", "Truck loading", LOAD_SPOTS[1][0] - 40, 14, LOAD_SPOTS[1][1], 7);
    // Shop crew.
    for (const id of ["saw", "drill", "fitup", "weld"] as StationId[]) {
      const arr: WorkerFig[] = [];
      for (let k = 0; k < 6; k++) {
        const w = makeWorker(id === "weld" ? 0x4a5a78 : 0x3a6fb0, 0x2a5fcf);
        w.g.visible = false;
        s.add(w.g);
        arr.push(w);
      }
      this.shopWorkers.set(id, arr);
    }
  }

  private buildYards(): void {
    const s = this.scene;
    // Dunnage rows in the raw yard and finished-goods yard.
    for (let k = 0; k < 16; k++) {
      const sl = rawSlot(k);
      for (const dx of [-14, 0, 14]) {
        const d = box(1, 0.6, 5.6, 0x6b4b2e);
        d.position.set(sl.x + dx, 0.3, sl.z);
        s.add(d);
      }
    }
    // Plate rack.
    for (let k = 0; k < 6; k++) {
      const p = box(10, 0.35, 5, 0x6e4a36);
      p.position.set(RAW_YARD.x0 + 8, 0.6 + k * 0.45, RAW_YARD.z0 - 2);
      s.add(p);
    }
    for (let k = 0; k < 42; k++) {
      const sl = storageSlot(k);
      for (const dx of [-12, 0, 12]) {
        const d = box(1, 0.6, 5.6, 0x6b4b2e);
        d.position.set(sl.x + dx, 0.3, sl.z);
        s.add(d);
      }
    }
  }

  private makeForklift(): THREE.Group {
    const g = new THREE.Group();
    const body = box(8, 4, 5, 0xe8a522);
    body.position.y = 3;
    const cab = box(4, 4, 4.4, 0x2b2b2b, { transparent: true, opacity: 0.7 });
    cab.position.set(-1, 7, 0);
    const mast = box(0.6, 9, 4, 0x333333);
    mast.position.set(4.4, 4.5, 0);
    const forks = box(5, 0.4, 3.4, 0x222222);
    forks.position.set(7, 1.2, 0);
    g.add(body, cab, mast, forks);
    return g;
  }

  private makeTelehandler(): THREE.Group {
    const g = new THREE.Group();
    const body = box(12, 4, 7, 0xd8d24a);
    body.position.y = 3.4;
    const boom = box(18, 1.6, 1.6, 0x444444);
    boom.position.set(6, 7, 0);
    boom.rotation.z = 0.25;
    g.add(body, boom);
    return g;
  }

  private makeTruck(k: number): THREE.Group {
    const g = new THREE.Group();
    const colors = [0xb83a2e, 0x2e6bb8, 0x2f8a4a, 0x6b4bb0, 0xc07a20, 0x404a55];
    const cab = box(9, 9, 8.2, colors[k % colors.length]);
    cab.position.set(30, 5.4, 0);
    const hood = box(5, 5, 7.6, colors[k % colors.length]);
    hood.position.set(36.5, 3.6, 0);
    const deck = box(48, 1.2, 8.5, 0x2c2c2c);
    deck.position.set(0, 4.2, 0);
    g.add(cab, hood, deck);
    for (const x of [-20, -16, 26, 36]) {
      for (const z of [-3.6, 3.6]) {
        const w = new THREE.Mesh(new THREE.CylinderGeometry(1.7, 1.7, 1.2, 10), new THREE.MeshStandardMaterial({ color: 0x151515 }));
        w.rotation.x = Math.PI / 2;
        w.position.set(x, 1.7, z);
        g.add(w);
      }
    }
    return g;
  }

  // ---------- per-sim setup ----------
  setSim(sim: Sim): void {
    this.sim = sim;
    this.selected = -1;
    for (const m of this.memberMeshes) this.memberGroup.remove(m);
    this.memberMeshes = [];
    this.jobGroup.clear();
    for (const m of sim.members) {
      let g = this.geoCache.get(m.shape);
      if (!g) { g = iShapeGeometry(m.shape); this.geoCache.set(m.shape, g); }
      const mesh = new THREE.Mesh(g, this.mat(sim.ms[m.id].status));
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      mesh.userData.id = m.id;
      this.memberMeshes.push(mesh);
      this.memberGroup.add(mesh);
    }
    const site = sim.site;
    const [ox, oz] = site.origin;
    const J = this.jobGroup;
    J.add(flat(ox - 140, oz - 110, ox + site.width + 140, site.laydown.z1 + 90, 0x8b7d62, 0.06));
    J.add(flat(ox - 6, oz - 6, ox + site.width + 6, oz + site.depth + 6, 0xa8a59c, 0.25));
    J.add(flat(site.laydown.x0, site.laydown.z0, site.laydown.x1, site.laydown.z1, 0x9a8f78, 0.12));
    const p = sim.frame.params;
    for (let i = 0; i <= p.baysX; i++) {
      for (let j = 0; j <= p.baysY; j++) {
        const pier = box(3, 1.4, 3, 0xb6b2a8);
        pier.position.set(ox + i * p.spanX, 0.7, oz + j * p.spanY);
        J.add(pier);
      }
    }
    for (let k = 0; k < 28; k++) {
      const sl = laydownSlot(site, k);
      if (sl.layer > 0) break;
      for (const dx of [-12, 0, 12]) {
        const d = box(1, 0.6, 5.6, 0x6b4b2e);
        d.position.set(sl.x + dx, 0.3, sl.z);
        J.add(d);
      }
    }
    site.pads.forEach((pad) => {
      const m = new THREE.Mesh(new THREE.PlaneGeometry(30, 30), new THREE.MeshStandardMaterial({ color: 0x6a6252 }));
      m.rotation.x = -Math.PI / 2;
      m.position.set(pad[0], 0.18, pad[1]);
      J.add(m);
    });
    const lab = (text: string, x: number, y: number, z: number, size = 8) => {
      const sp = textSprite(text, { size });
      sp.position.set(x, y, z);
      J.add(sp);
      return sp;
    };
    lab("Laydown", site.laydown.x1 + 10, 12, (site.laydown.z0 + site.laydown.z1) / 2);
    this.labels.set("job", lab("Jobsite", site.center[0], p.levels * p.storyH + 40, oz - 20, 10));
    lab("Gate", site.unloadSpot[0] - 30, 12, site.unloadSpot[1] + 14, 6);
    // Crane.
    this.crane = this.makeCrane(sim);
    // Field crew.
    this.fieldWorkers = [];
    this.boltWorkers = [];
    for (let k = 0; k < 4; k++) {
      const w = makeWorker(0xf07a1c, 0xf2c21a);
      J.add(w.g);
      this.fieldWorkers.push(w);
    }
    for (let k = 0; k < 6; k++) {
      const w = makeWorker(0xe8e04a, 0xf2f2f2);
      J.add(w.g);
      this.boltWorkers.push(w);
    }
    this.rigger = makeWorker(0xf07a1c, 0xf2c21a);
    J.add(this.rigger.g);
    // Heat textures.
    const mk = (g: HeatGrid) => {
      const data = new Uint8Array(g.nx * g.nz * 4);
      const tex = new THREE.DataTexture(data, g.nx, g.nz, THREE.RGBAFormat);
      tex.magFilter = THREE.LinearFilter;
      tex.minFilter = THREE.LinearFilter;
      tex.needsUpdate = true;
      const mesh = new THREE.Mesh(new THREE.PlaneGeometry(g.nx * g.cell, g.nz * g.cell), new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false }));
      mesh.rotation.x = -Math.PI / 2;
      mesh.position.set(g.x0 + (g.nx * g.cell) / 2, 0.4, g.z0 + (g.nz * g.cell) / 2);
      mesh.renderOrder = 2;
      return { tex, mesh, data };
    };
    if (this.heatShop) { this.scene.remove(this.heatShop.mesh); this.heatShop.tex.dispose(); }
    this.heatShop = mk(sim.heatShop);
    this.heatJob = mk(sim.heatJob);
    this.scene.add(this.heatShop.mesh);
    J.add(this.heatJob.mesh);
    this.lastFork = [];
  }

  private makeCrane(sim: Sim) {
    const J = this.jobGroup;
    const base = new THREE.Group();
    const carrier = box(36, 6, 11, 0xe3b51e);
    carrier.position.y = 5;
    base.add(carrier);
    for (const x of [-15, 15]) {
      for (const z of [-1, 1]) {
        const o = box(1.2, 5, 9, 0x333333);
        o.position.set(x, 2.5, z * 9);
        base.add(o);
        const pad = box(3, 0.6, 3, 0x222222);
        pad.position.set(x, 0.3, z * 13);
        base.add(pad);
      }
    }
    const upper = new THREE.Group();
    upper.position.y = 8;
    const house = box(16, 7, 10, 0xf0c22c);
    house.position.set(-4, 3.5, 0);
    const cw = box(5, 6, 9, 0x404040);
    cw.position.set(-12, 4, 0);
    const cab = box(5, 6, 4, 0x2d3640, { transparent: true, opacity: 0.8 });
    cab.position.set(4, 4, 6);
    upper.add(house, cw, cab);
    const boomPivot = new THREE.Group();
    boomPivot.position.set(4, 6, 0);
    const L = sim.crane.model.boomFt;
    const boom = new THREE.Mesh(new THREE.BoxGeometry(L, 2.6, 2.6), new THREE.MeshStandardMaterial({ color: 0xf0c22c, flatShading: true }));
    boom.position.x = L / 2;
    boom.castShadow = true;
    boomPivot.add(boom);
    upper.add(boomPivot);
    base.add(upper);
    J.add(base);
    const line = new THREE.Line(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3(0, -1, 0)]), new THREE.LineBasicMaterial({ color: 0x111111 }));
    line.frustumCulled = false;
    J.add(line);
    const hook = box(1.6, 2.2, 1.6, 0xe03a2a);
    J.add(hook);
    const label = textSprite(sim.crane.model.name, { size: 6 });
    J.add(label);
    return { base, upper, boom, boomPivot, line, hook, label };
  }

  private mat(st: Status): THREE.MeshStandardMaterial {
    let m = this.statusMats.get(st);
    if (!m) {
      m = new THREE.MeshStandardMaterial({ color: STATUS_COLORS[st], flatShading: true, roughness: 0.6, metalness: 0.15 });
      this.statusMats.set(st, m);
    }
    return m;
  }

  // ---------- per-frame ----------
  private placeLying(mesh: THREE.Mesh, x: number, y: number, z: number, len: number, along: "x" | "z" | number = "x"): void {
    mesh.visible = true;
    mesh.position.set(x, y, z);
    mesh.scale.set(1, 1, len);
    const ang = along === "x" ? Math.PI / 2 : along === "z" ? 0 : along;
    mesh.quaternion.setFromAxisAngle(UP, ang);
  }

  private placeBetween(mesh: THREE.Mesh, a: V3, b: V3, yOffset = 0): void {
    mesh.visible = true;
    const dir = this.tmpV.subVectors(b, a);
    const len = dir.length();
    mesh.position.addVectors(a, b).multiplyScalar(0.5);
    mesh.position.y += yOffset;
    mesh.scale.set(1, 1, len);
    dir.normalize();
    if (Math.abs(dir.y) > 0.99) {
      mesh.quaternion.setFromUnitVectors(ZAX, dir);
    } else {
      // Keep the web vertical for beams.
      mesh.quaternion.setFromAxisAngle(UP, Math.atan2(dir.x, dir.z));
    }
  }

  update(dtSec: number): void {
    const sim = this.sim;
    if (!sim) return;
    this.frameNo++;
    const t = sim.t;
    this.updateLighting(t);
    const shop = shopOn(t, sim.plan.shifts);
    const field = fieldOn(t);
    // Members.
    const queueIdx = new Map<number, number>();
    for (const st of Object.values(sim.stations)) st.queue.forEach((m, k) => queueIdx.set(m, k));
    let dockK = 0;
    const truckPos = sim.trucks.map((tr) => this.truckPose(tr.id));
    sim.members.forEach((m, id) => this.placeMember(m, id, queueIdx, () => dockK++, truckPos));
    // Shop bridge crane.
    const br = sim.movers.find((mv) => mv.type === "bridge")!;
    this.bridge.position.x = THREE.MathUtils.lerp(this.bridge.position.x, br.pos[0], 0.35);
    this.trolley.position.z = THREE.MathUtils.lerp(this.trolley.position.z, br.pos[1], 0.35);
    const carrying = br.task && br.task.elapsed > br.task.phases[0] + br.task.phases[1] * 0.5;
    const hookY = carrying ? 12 : br.task ? 6 : 22;
    const curHook = this.bridgeHook.position.y || 22;
    const hy = THREE.MathUtils.lerp(curHook, hookY, 0.25);
    this.bridgeHook.position.set(0, hy, this.trolley.position.z);
    const lp = this.bridgeLine.geometry.attributes.position as THREE.BufferAttribute;
    lp.setXYZ(0, 0, SHOP.runway + 3, this.trolley.position.z);
    lp.setXYZ(1, 0, hy + 0.8, this.trolley.position.z);
    lp.needsUpdate = true;
    // Forklifts.
    const forks = sim.movers.filter((mv) => mv.type === "forklift");
    this.forklifts.forEach((f, k) => {
      const mv = forks[k];
      f.visible = !!mv;
      if (!mv) return;
      const prev = this.lastFork[k] ?? mv.pos;
      f.position.x = THREE.MathUtils.lerp(f.position.x || mv.pos[0], mv.pos[0], 0.4);
      f.position.z = THREE.MathUtils.lerp(f.position.z || mv.pos[1], mv.pos[1], 0.4);
      const dx = mv.pos[0] - prev[0];
      const dz = mv.pos[1] - prev[1];
      if (Math.hypot(dx, dz) > 0.3) f.rotation.y = -Math.atan2(dz, dx);
      this.lastFork[k] = [...mv.pos];
    });
    const tele = sim.movers.find((mv) => mv.type === "tele")!;
    this.tele.position.set(tele.pos[0], 0, tele.pos[1]);
    // Trucks.
    this.trucks.forEach((g, k) => {
      const tr = sim.trucks[k];
      g.visible = !!tr;
      this.truckLabels[k].visible = !!tr && this.showLabels;
      if (!tr) return;
      const p = truckPos[k];
      g.position.set(p.x, 0, p.z);
      g.rotation.y = -p.heading;
      const label = tr.state === "weigh" ? `Truck ${k + 1} · weigh-station hold` : tr.state === "loading" ? `Truck ${k + 1} · loading ${tr.onboard.length}/${tr.planned.length}` : tr.state === "gate" ? `Truck ${k + 1} · waiting at gate` : `Truck ${k + 1}`;
      setSpriteText(this.truckLabels[k], label, 6);
      this.truckLabels[k].position.set(p.x, 22, p.z);
    });
    // Erection crane.
    this.updateCrane(field);
    // Workers.
    this.updateWorkers(shop, field, dtSec);
    // Weld glow flicker.
    const weld = sim.stations.weld;
    this.weldGlows.forEach((gl, k) => {
      const job = weld.jobs.find((j) => j.pos === k);
      gl.visible = shop && !!job && Math.random() > 0.25;
      if (gl.visible) gl.scale.setScalar(0.7 + Math.random() * 0.8);
    });
    // Rain.
    this.rain.visible = sim.raining;
    if (sim.raining) {
      const pa = this.rain.geometry.attributes.position as THREE.BufferAttribute;
      for (let k = 0; k < pa.count; k++) {
        let y = pa.getY(k) - 140 * Math.min(0.05, dtSec);
        if (y < 0) y += 140;
        pa.setY(k, y);
      }
      pa.needsUpdate = true;
    }
    // Labels: far away, only the area names.
    const far = this.camera.position.distanceTo(this.controls.target) > 900;
    const areaOnly = new Set(["shopname", "storage", "road", "job", "raw"]);
    for (const [k, sp] of this.labels) sp.visible = this.showLabels && (!far || areaOnly.has(k)) && !(k === "shopname" && !far);
    this.crane.label.visible = this.showLabels && !far && this.crane.base.visible;
    if (far) this.truckLabels.forEach((l) => { l.visible = false; });
    if (this.frameNo % 20 === 0) this.updateLabels();
    // Heat.
    this.heatShop.mesh.visible = this.showHeat;
    this.heatJob.mesh.visible = this.showHeat;
    if (this.showHeat && this.frameNo % 15 === 0) {
      this.paintHeat(sim.heatShop, this.heatShop);
      this.paintHeat(sim.heatJob, this.heatJob);
    }
    this.controls.update();
    this.renderer.render(this.scene, this.camera);
  }

  private updateLabels(): void {
    const sim = this.sim;
    const st = sim.stations;
    const lbl = (id: StationId) => {
      const s = st[id];
      return `${STATIONS[id].label} · ${s.jobs.length}/${s.crew} busy · ${s.queue.length} waiting`;
    };
    for (const id of ["saw", "drill", "fitup", "weld"] as StationId[]) setSpriteText(this.labels.get(id)!, lbl(id), 8);
    const raw = sim.ms.filter((s) => s.loc.k === "yard").length;
    setSpriteText(this.labels.get("raw")!, `Raw stock · ${raw} pcs`, 8);
    const stored = sim.ms.filter((s) => s.loc.k === "storage").length;
    setSpriteText(this.labels.get("storage")!, `Finished-goods yard · ${stored} pcs`, 8);
    const dock = sim.ms.filter((s) => s.loc.k === "dock").length;
    setSpriteText(this.labels.get("dock")!, `Dock & QC · ${dock} waiting`, 7);
    setSpriteText(this.labels.get("job")!, `Jobsite · ${sim.erected}/${sim.members.length} erected`, 10);
  }

  private truckPose(k: number): { x: number; z: number; heading: number } {
    const tr = this.sim.trucks[k];
    const site = this.sim.site;
    switch (tr.state) {
      case "idle":
      case "loading":
      case "secure": {
        const p = tr.spot >= 0 ? LOAD_SPOTS[tr.spot] : [TRUCK_PARK[0], TRUCK_PARK[1] + (k - LOAD_SPOTS.length) * 20] as XZ;
        return { x: p[0], z: p[1], heading: 0 };
      }
      case "toSite":
      case "weigh": {
        const r = roadPoint(1 - tr.remaining / Math.max(1, tr.driveTotal));
        return { x: r.p[0], z: r.p[1], heading: r.heading };
      }
      case "gate": {
        const qi = Math.max(0, this.sim.gateQueue.indexOf(k));
        return { x: site.unloadSpot[0] - 70 - qi * 62, z: site.unloadSpot[1] + 16, heading: 0 };
      }
      case "unload":
        return { x: site.unloadSpot[0], z: site.unloadSpot[1], heading: 0 };
      case "return": {
        const r = roadPoint(tr.remaining / Math.max(1, tr.driveTotal));
        return { x: r.p[0], z: r.p[1] + 12, heading: r.heading + Math.PI };
      }
    }
  }

  private placeMember(m: Member, id: number, queueIdx: Map<number, number>, nextDock: () => number, truckPos: { x: number; z: number; heading: number }[]): void {
    const sim = this.sim;
    const s = sim.ms[id];
    const mesh = this.memberMeshes[id];
    const d = shape(m.shape).d / 12;
    mesh.material = id === this.selected ? this.selMat : s.reworkPending ? this.reworkMat : this.mat(s.status);
    const L = m.lengthFt;
    const loc = s.loc;
    switch (loc.k) {
      case "yard": {
        const sl = rawSlot(loc.slot);
        this.placeLying(mesh, sl.x, 0.6 + d / 2 + sl.layer * (d + 0.3), sl.z, L);
        break;
      }
      case "queue": {
        const k = queueIdx.get(id) ?? 0;
        const inf = STATIONS[loc.st].infeed;
        this.placeLying(mesh, inf[0], 0.6 + d / 2 + Math.floor(k / 4) * (d + 0.3), inf[1] + (k % 4) * 2.4 - 3, L);
        break;
      }
      case "work": {
        const w = STATIONS[loc.st].work[loc.pos];
        this.placeLying(mesh, w[0], 2.6 + d / 2, w[1], L);
        break;
      }
      case "conveyor": {
        const c = sim.conveyor.find((x) => x.m === id);
        if (c) {
          const f = 1 - c.remaining / c.total;
          this.placeLying(mesh, c.from[0] + (c.toXZ[0] - c.from[0]) * f, 2.4 + d / 2, c.from[1] + (c.toXZ[1] - c.from[1]) * f, L);
        }
        break;
      }
      case "dock": {
        const k = nextDock();
        this.placeLying(mesh, DOCK[0], 0.9 + d / 2 + Math.floor(k / 5) * (d + 0.3), DOCK[1] - 8 + (k % 5) * 2.6, L, "z");
        break;
      }
      case "move": {
        const mv = sim.movers[loc.mover];
        const task = mv.task;
        if (!task) break;
        const picked = task.elapsed >= task.phases[0] + task.phases[1];
        const p = picked ? mv.pos : task.from;
        const y = mv.type === "bridge" ? (picked ? 12 - d / 2 - 1 : 3) : mv.type === "tele" ? 7 : 3 + d / 2;
        const bridgeP = mv.type === "bridge" && picked ? [this.bridge.position.x, this.trolley.position.z] : p;
        this.placeLying(mesh, bridgeP[0], y, bridgeP[1], L);
        break;
      }
      case "storage": {
        const sl = storageSlot(loc.slot);
        this.placeLying(mesh, sl.x, 0.6 + d / 2 + sl.layer * (d + 0.3), sl.z, L);
        break;
      }
      case "truck": {
        const p = truckPos[loc.truck];
        const lane = loc.idx % 6;
        const layer = Math.floor(loc.idx / 6);
        const off = (lane - 2.5) * 1.35;
        const along = -1 + (L < 22 ? (layer % 2 ? 12 : -12) : 0);
        const ch = Math.cos(p.heading);
        const sh = Math.sin(p.heading);
        this.placeLying(mesh, p.x + along * ch - off * sh, 4.8 + d / 2 + layer * (d + 0.2), p.z + along * sh + off * ch, L, Math.PI / 2 - p.heading);
        break;
      }
      case "laydown": {
        const sl = laydownSlot(sim.site, loc.slot);
        this.placeLying(mesh, sl.x, 0.6 + d / 2 + sl.layer * (d + 0.3), sl.z, L);
        break;
      }
      case "hook": {
        const c = sim.crane;
        const w = sim.setWorld(m);
        const a = new THREE.Vector3(...w.a);
        const b = new THREE.Vector3(...w.b);
        const cx = (a.x + b.x) / 2;
        const cz = (a.z + b.z) / 2;
        const tx = this.crane.hook.position.x;
        const tz = this.crane.hook.position.z;
        const hy = this.crane.hook.position.y;
        if (m.kind === "column") {
          const len = b.y - a.y;
          a.set(a.x - cx + tx, hy - 2 - len, a.z - cz + tz);
          b.set(b.x - cx + tx, hy - 2, b.z - cz + tz);
          this.placeBetween(mesh, a, b);
        } else {
          a.set(a.x - cx + tx, hy - 6, a.z - cz + tz);
          b.set(b.x - cx + tx, hy - 6, b.z - cz + tz);
          this.placeBetween(mesh, a, b);
        }
        void c;
        break;
      }
      case "erected": {
        const w = sim.setWorld(m);
        const a = new THREE.Vector3(...w.a);
        const b = new THREE.Vector3(...w.b);
        // Beams hang with top of steel at the floor elevation.
        this.placeBetween(mesh, a, b, m.kind === "column" ? 0 : -d / 2);
        break;
      }
    }
  }

  private updateCrane(field: boolean): void {
    const sim = this.sim;
    const c = sim.crane;
    const cr = this.crane;
    const onsite = c.mobilizedAt >= 0 && sim.t >= c.mobilizedAt;
    cr.base.visible = onsite;
    cr.line.visible = onsite;
    cr.hook.visible = onsite;
    cr.label.visible = onsite && this.showLabels;
    if (!onsite) return;
    let pad = sim.site.pads[c.pad];
    if (c.relocate) {
      const to = sim.site.pads[c.relocate.to];
      const f = 1 - c.relocate.remaining / c.relocate.total;
      pad = [pad[0] + (to[0] - pad[0]) * f, pad[1] + (to[1] - pad[1]) * f];
    }
    cr.base.position.set(pad[0], 0, pad[1]);
    const target = c.task ? c.target : c.target;
    const tx = target[0] - pad[0];
    const tz = target[1] - pad[1];
    const r = Math.max(14, Math.min(c.model.boomFt * 0.93, Math.hypot(tx, tz) - 4));
    const az = Math.atan2(-tz, tx);
    cr.upper.rotation.y = THREE.MathUtils.lerp(cr.upper.rotation.y, az, 0.2);
    const ang = Math.acos(Math.min(0.99, r / c.model.boomFt));
    cr.boomPivot.rotation.z = THREE.MathUtils.lerp(cr.boomPivot.rotation.z || ang, ang, 0.2);
    // Boom tip in world.
    const tip = new THREE.Vector3(c.model.boomFt, 0, 0);
    cr.boom.updateWorldMatrix(true, false);
    cr.boomPivot.localToWorld(tip);
    const hookY = field || c.task ? c.hookY : 30;
    const hook = cr.hook.position;
    hook.x = THREE.MathUtils.lerp(hook.x || tip.x, tip.x, 0.35);
    hook.z = THREE.MathUtils.lerp(hook.z || tip.z, tip.z, 0.35);
    hook.y = THREE.MathUtils.lerp(hook.y || hookY, Math.min(tip.y - 4, hookY), 0.25);
    const lp = cr.line.geometry.attributes.position as THREE.BufferAttribute;
    lp.setXYZ(0, tip.x, tip.y, tip.z);
    lp.setXYZ(1, hook.x, hook.y + 1, hook.z);
    lp.needsUpdate = true;
    cr.label.position.set(pad[0], 28, pad[1] + 14);
    const idleText: Record<string, string> = { steel: "waiting for steel", boltup: "waiting on bolt-up", rain: "rain — stood down", relocate: "walking/setting up", off: "off shift", none: "picking", chart: "over chart" };
    const status = c.task ? `picking ${sim.members[c.task.m].mark}` : idleText[c.lastIdle] ?? "";
    setSpriteText(cr.label, `${c.model.name} · ${status}`, 6);
  }

  private updateWorkers(shop: boolean, field: boolean, dt: number): void {
    const sim = this.sim;
    const time = performance.now() / 1000;
    for (const [id, arr] of this.shopWorkers) {
      const st = sim.stations[id];
      const work = STATIONS[id].work;
      arr.forEach((w, k) => {
        w.g.visible = shop && k < st.crew;
        if (!w.g.visible) return;
        const job = st.jobs.find((j) => j.worker === k);
        let tx: number;
        let tz: number;
        if (job) {
          const p = work[job.pos];
          const prog = 1 - job.remaining / job.total;
          tx = p[0] - 12 + prog * 24;
          tz = p[1] + 3.6;
          w.g.position.y = Math.abs(Math.sin(time * 6 + k)) * 0.4;
          w.body.rotation.x = 0.3;
        } else {
          tx = work[0][0] - 6 + k * 3;
          tz = work[0][1] + 13;
          w.g.position.y = 0;
          w.body.rotation.x = 0;
        }
        w.g.position.x = THREE.MathUtils.lerp(w.g.position.x || tx, tx, Math.min(1, dt * 4));
        w.g.position.z = THREE.MathUtils.lerp(w.g.position.z || tz, tz, Math.min(1, dt * 4));
      });
    }
    // Ironworkers.
    const c = sim.crane;
    const onsite = c.mobilizedAt >= 0 && sim.t >= c.mobilizedAt;
    const visible = onsite && field && sim.events.boltedAt < 0;
    const site = sim.site;
    const lastErected = (() => {
      let best = -1;
      let bt = -1;
      sim.ms.forEach((s, k) => { if (s.erectedAt > bt) { bt = s.erectedAt; best = k; } });
      return best;
    })();
    this.fieldWorkers.forEach((w, k) => {
      w.g.visible = visible && k < sim.plan.connectors;
      if (!w.g.visible) return;
      let p: THREE.Vector3;
      const focus = c.task ? c.task.m : lastErected;
      if (focus >= 0) {
        const ww = sim.setWorld(sim.members[focus]);
        const end = k % 2 === 0 ? ww.a : ww.b;
        const col = sim.members[focus].kind === "column";
        p = new THREE.Vector3(end[0] + (k > 1 ? 2 : -1.5), col ? ww.a[1] + (k % 2 ? 0 : 0) : end[1], end[2] + 1.5);
        if (col) p.y = Math.max(0, ww.a[1]);
      } else p = new THREE.Vector3(site.laydown.x0 + 10 + k * 3, 0, site.laydown.z0 - 6);
      w.g.position.lerp(p, Math.min(1, dt * 3));
    });
    this.boltWorkers.forEach((w, k) => {
      w.g.visible = visible && k < sim.plan.bolters;
      if (!w.g.visible) return;
      const job = sim.boltJobs.find((j) => j.worker === k);
      let p: THREE.Vector3;
      if (job) {
        const ww = sim.setWorld(sim.members[job.m]);
        const m = sim.members[job.m];
        p = m.kind === "column" ? new THREE.Vector3(ww.a[0] + 1.6, ww.a[1], ww.a[2] + 1.6) : new THREE.Vector3(ww.b[0], ww.b[1], ww.b[2] + 1.4);
        w.g.position.y += Math.sin(time * 9 + k) * 0.02;
      } else p = new THREE.Vector3(site.laydown.x1 - 10 - k * 3, 0, site.laydown.z0 - 6);
      w.g.position.lerp(p, Math.min(1, dt * 3));
    });
    this.rigger.g.visible = visible;
    if (visible) {
      const tp = c.task ? c.task.pick : site.staging[c.pad] ?? site.center;
      this.rigger.g.position.lerp(new THREE.Vector3(tp[0] + 3, 0, tp[1] + 3), Math.min(1, dt * 3));
    }
  }

  private updateLighting(t: number): void {
    const m = tod(t);
    // Sun: rises ~05:30, sets ~19:30 (a summer day).
    const dayF = (m - 330) / (1170 - 330);
    const up = Math.sin(Math.PI * Math.max(0, Math.min(1, dayF)));
    const az = Math.PI * dayF;
    this.sun.position.set(380 + Math.cos(az) * -1600, 120 + up * 1500, 600 - up * 200);
    this.sun.target.position.set(380, 0, 0);
    this.sun.intensity = 0.15 + up * 2.3;
    const day = new THREE.Color(0xa9c6e0);
    const dusk = new THREE.Color(0xd88f5e);
    const night = new THREE.Color(0x0c1220);
    const c = new THREE.Color();
    if (up > 0.3) c.copy(day);
    else if (up > 0) c.copy(dusk).lerp(day, up / 0.3);
    else c.copy(night);
    if (dayF < 0 || dayF > 1) c.copy(night);
    this.sky.copy(c);
    (this.scene.fog as THREE.Fog).color.copy(c);
    this.hemi.intensity = 0.35 + up * 1.0;
    const shopLit = shopOn(t, this.sim.plan.shifts);
    for (const l of this.shopLights) (l.material as THREE.MeshStandardMaterial).emissiveIntensity = shopLit ? 1.2 : 0;
  }

  private paintHeat(g: HeatGrid, h: { tex: THREE.DataTexture; data: Uint8Array }): void {
    const max = g.max;
    const d = h.data;
    if (max <= 0) { d.fill(0); h.tex.needsUpdate = true; return; }
    const lm = Math.log1p(max);
    for (let j = 0; j < g.nz; j++) {
      const row = g.nz - 1 - j; // plane v runs north→south flipped
      for (let i = 0; i < g.nx; i++) {
        const v = g.data[j * g.nx + i];
        const o = (row * g.nx + i) * 4;
        if (v < 0.5) { d[o + 3] = 0; continue; }
        const f = Math.log1p(v) / lm;
        // yellow → orange → red
        d[o] = 255;
        d[o + 1] = Math.round(230 * (1 - f) + 30 * f);
        d[o + 2] = Math.round(60 * (1 - f));
        d[o + 3] = Math.round(40 + 175 * f);
      }
    }
    h.tex.needsUpdate = true;
  }

  dispose(): void {
    this.renderer.dispose();
  }
}
