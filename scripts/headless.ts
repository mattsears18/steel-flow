import { Sim, type Plan } from "../src/sim/engine";
import { scoreCard } from "../src/sim/score";
import { clockLabel, DAY, START_MIN } from "../src/sim/calendar";
import type { FrameParams } from "../src/sim/frame";

function run(name: string, frame: Partial<FrameParams>, plan: Partial<Plan>) {
  const t0 = performance.now();
  const sim = new Sim(frame, plan);
  sim.runToCompletion(60);
  const ms = performance.now() - t0;
  const sc = scoreCard(sim);
  const d = (t: number) => (t < 0 ? "—" : `${((t - START_MIN) / DAY).toFixed(2)}d (${clockLabel(t)})`);
  console.log(`\n== ${name}: ${sim.members.length} pcs, ${sc.tons.toFixed(1)} t, sim ${((sim.t - START_MIN) / DAY).toFixed(1)} d in ${ms.toFixed(0)} ms`);
  console.log(`  fab done ${d(sim.events.fabDoneAt)}  first delivery ${d(sim.events.firstDeliveryAt)}  shipped ${d(sim.events.shippedAt)}`);
  console.log(`  TOP-OUT ${d(sim.events.topOutAt)}  bolted ${d(sim.events.boltedAt)}  workdays ${sc.workdaysToTopOut}`);
  console.log(`  crane util ${(sc.craneUtil * 100).toFixed(0)}% idle ${sc.idleCraneHours.toFixed(1)} h ` + Object.entries(sc.idleBy).filter(([, v]) => v > 0).map(([k, v]) => `${k}=${v.toFixed(1)}`).join(" "));
  console.log(`  trips ${sc.truckTrips} avg util ${(sc.avgTruckUtil * 100).toFixed(0)}%  cost $${Math.round(sc.cost).toLocaleString()} ` + Object.entries(sc.costBy).map(([k, v]) => `${k}=${Math.round(v)}`).join(" "));
  for (const st of Object.values(sim.stations)) console.log(`  ${st.id.padEnd(6)} util ${(100 * st.busyMin / Math.max(1, st.availMin)).toFixed(0)}% queue-h ${(st.queueMin / 60).toFixed(1)} max ${st.maxQueue}`);
  console.log("  " + sim.movers.map((mv) => `${mv.type}${mv.id} ${(100 * mv.busyMin / Math.max(1, mv.availMin)).toFixed(0)}%`).join(" "));
  console.log("  trips: " + sim.tripLog.map((x) => `${x.pieces}pc/${Math.round(x.util * 100)}%`).join(" "));
  console.log(`  overChart ${sc.overChart} bottleneck ${sc.bottleneck} picks ${sim.crane.picks}`);
  return sim;
}

run("default", {}, {});
run("2 shifts, 3 fitters, 3 trucks", {}, { shifts: 2, crews: { saw: 1, drill: 1, fitup: 3, weld: 3 }, trucks: 3 });
run("fifo", {}, { shipSeq: "fifo" });
run("batch shop + fifo", {}, { shopSeq: "batch", shipSeq: "fifo" });
run("batch shop + erection ship", {}, { shopSeq: "batch" });
run("40t", {}, { crane: "rt40" });
run("disruptions", {}, { rain: true, misfab: true, weigh: true });
run("big 5x3x6", { baysX: 5, baysY: 3, levels: 6, spanX: 32, spanY: 30 }, { shifts: 2, trucks: 3, crane: "at90", crews: { saw: 2, drill: 2, fitup: 4, weld: 5 } });
const s = new Sim({}, {});
s.runUntil(START_MIN + 7 * DAY);
console.log("\nweek:", JSON.stringify(scoreCard(s), null, 0).slice(0, 400));
