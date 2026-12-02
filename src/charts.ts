import type { Sim } from "./sim/engine";
import { DAY, START_MIN } from "./sim/calendar";

const WIP_COLORS = { shop: "#d59a3a", stored: "#45b0a8", shipping: "#5a86d8", laydown: "#c464b8", erected: "#e8e2d2" };
export const WIP_LABELS: Record<keyof typeof WIP_COLORS, string> = { shop: "In shop", stored: "In yard", shipping: "On trucks", laydown: "Laydown", erected: "Erected" };
export { WIP_COLORS };

function prep(c: HTMLCanvasElement): CanvasRenderingContext2D {
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const w = c.clientWidth || 280;
  const h = c.clientHeight || 80;
  if (c.width !== Math.round(w * dpr) || c.height !== Math.round(h * dpr)) {
    c.width = Math.round(w * dpr);
    c.height = Math.round(h * dpr);
  }
  const ctx = c.getContext("2d")!;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, w, h);
  return ctx;
}

function dayTicks(ctx: CanvasRenderingContext2D, w: number, h: number, tMax: number): void {
  ctx.strokeStyle = "rgba(255,255,255,0.07)";
  ctx.fillStyle = "rgba(255,255,255,0.35)";
  ctx.font = "9px system-ui, sans-serif";
  const span = tMax - START_MIN;
  for (let d = 1; d * DAY < span; d++) {
    const x = ((d * DAY) / span) * w;
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, h);
    ctx.stroke();
    if (span / DAY < 16 || d % 2 === 0) ctx.fillText(`d${d}`, x + 2, h - 3);
  }
}

export function drawWip(c: HTMLCanvasElement, sim: Sim): void {
  const ctx = prep(c);
  const w = c.clientWidth || 280;
  const h = c.clientHeight || 80;
  const S = sim.samples;
  if (S.length < 2) return;
  const total = sim.members.length;
  const tMax = Math.max(S[S.length - 1].t, START_MIN + DAY);
  const keys = ["erected", "laydown", "shipping", "stored", "shop"] as const;
  const xOf = (t: number) => ((t - START_MIN) / (tMax - START_MIN)) * w;
  const step = Math.max(1, Math.floor(S.length / 400));
  let base = S.map(() => 0);
  for (const k of keys) {
    ctx.beginPath();
    for (let i = 0; i < S.length; i += step) ctx.lineTo(xOf(S[i].t), h - ((base[i] + S[i].wip[k]) / total) * (h - 4));
    for (let i = Math.floor((S.length - 1) / step) * step; i >= 0; i -= step) ctx.lineTo(xOf(S[i].t), h - (base[i] / total) * (h - 4));
    ctx.closePath();
    ctx.fillStyle = WIP_COLORS[k];
    ctx.globalAlpha = 0.85;
    ctx.fill();
    base = base.map((b, i) => b + S[i].wip[k]);
  }
  ctx.globalAlpha = 1;
  dayTicks(ctx, w, h, tMax);
}

export function drawCrane(c: HTMLCanvasElement, sim: Sim): void {
  const ctx = prep(c);
  const w = c.clientWidth || 280;
  const h = c.clientHeight || 60;
  const S = sim.samples;
  if (S.length < 2) return;
  const tMax = Math.max(S[S.length - 1].t, START_MIN + DAY);
  const xOf = (t: number) => ((t - START_MIN) / (tMax - START_MIN)) * w;
  // Utilization over the last 2 on-site hours.
  ctx.strokeStyle = "#f0c22c";
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  let started = false;
  for (let i = 8; i < S.length; i++) {
    const a = S[i - 8];
    const b = S[i];
    const on = b.craneOnsite - a.craneOnsite;
    if (on < 30) { started = false; continue; }
    const u = (b.craneBusy - a.craneBusy) / on;
    const x = xOf(b.t);
    const y = h - 2 - u * (h - 6);
    if (!started) { ctx.moveTo(x, y); started = true; } else ctx.lineTo(x, y);
  }
  ctx.stroke();
  ctx.fillStyle = "rgba(255,255,255,0.4)";
  ctx.font = "9px system-ui, sans-serif";
  ctx.fillText("100%", 2, 9);
  dayTicks(ctx, w, h, tMax);
}

export function drawTrips(c: HTMLCanvasElement, sim: Sim): void {
  const ctx = prep(c);
  const w = c.clientWidth || 280;
  const h = c.clientHeight || 60;
  const S = sim.samples;
  const tMax = Math.max(S.length ? S[S.length - 1].t : START_MIN, START_MIN + DAY);
  const xOf = (t: number) => ((t - START_MIN) / (tMax - START_MIN)) * w;
  const trips = sim.tripLog;
  const maxTrips = Math.max(4, trips.length);
  // Bars: each trip's weight utilization.
  for (const tr of trips) {
    const x = xOf(tr.t);
    const bh = tr.util * (h - 8);
    ctx.fillStyle = tr.util > 0.8 ? "#6fcf6a" : tr.util > 0.5 ? "#5a86d8" : "#c46a4a";
    ctx.fillRect(x - 1.5, h - bh, 3, bh);
  }
  ctx.strokeStyle = "#e8e2d2";
  ctx.lineWidth = 1.2;
  ctx.beginPath();
  ctx.moveTo(0, h);
  let n = 0;
  for (const tr of trips) {
    const x = xOf(tr.t);
    ctx.lineTo(x, h - (n / maxTrips) * (h - 4));
    n++;
    ctx.lineTo(x, h - (n / maxTrips) * (h - 4));
  }
  ctx.lineTo(w, h - (n / maxTrips) * (h - 4));
  ctx.stroke();
  dayTicks(ctx, w, h, tMax);
}
