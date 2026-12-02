# Steel Flow

**Live:** https://mattsears18.github.io/steel-flow/

A 3D browser simulator of a structural steel job, from the mill order to top-out. It's a sibling of
[Desire Paths](https://github.com/mattsears18/desire-paths): instead of people wearing trails into a lawn,
steel pieces queue up at whatever resource is short, and the waiting shows up as a glowing heat map on the ground.

Inspired by the fabricators and erectors at shops like Cooper Steel.

## The flow

1. **Raw yard.** The mill order arrives sorted by shape and length: wide-flange columns, girders, beams, and plate.
2. **Shop.** Forklifts feed the **band saw**. Roller conveyor carries pieces to the **drill & cope line**. Columns and
   girders then ride the **overhead bridge crane** to **fit-up** (shear tabs, base and cap plates) and the **weld bay**.
   Beams and infill only need holes and copes, so they skip fit-up and welding. QC sits at the end of each route.
3. **Finished-goods yard.** Forklifts stack pieces on dunnage.
4. **Shipping.** Each flatbed gets a greedy first-fit load plan, either by erection sequence or FIFO: at most
   48,000 lb legal payload, a 48 ft deck in 6 lanes × 4 layers, and up to 4 ft of rear overhang for one long piece.
   Trucks wait for a good load, unless the crane is starving for steel, in which case they leave with a partial load.
5. **Road.** About 45 miles and a 60 minute drive, time-compressed in 3D. Weigh-station holds can be switched on.
6. **Jobsite.** The crane mobilizes when the first load arrives. A telehandler unloads trucks to laydown during
   receiving hours (06:00–15:30).
7. **Erection.** A mobile crane, its raising gang (connectors), and a rigger set the steel in dependency order.
   Columns go first, then girders, beams, and infill bay by bay, sweeping across the building. Each column tier
   waits until the floor at its splice level is **bolted up**. Every pick is checked against the crane's **load chart**
   (net of hook block and rigging) at the worse of pick and set radius. If no setup pad works, the crane walks to
   another pad, and a piece no pad can reach is flagged as over the chart.

## Model

- **Frame generator** (`src/sim/frame.ts`): bays in x and y, spans, levels, story height, and a column tier
  (splices 4 ft above the floor every 2 stories). It produces grid-lettered columns (`C1-B2`), girders on the column
  lines that carry the infill (`2G03`), framing beams (`2B05`), and infill beams.
- **Shapes** (`src/sim/shapes.ts`): a small AISC W-shape table (d, bf, tf, tw, lb/ft). Weight is lb/ft × length,
  plus shop plates (PL ⅜×4×9 shear tabs, PL 1½×18×18 base plates, PL ¾×14×16 cap plates) at 490 lb/ft³.
  Lengths account for column depth and ½" clearance, shown in ft-in to the sixteenth.
- **Status pipeline** (each status has a color): raw → cut → drilled/coped → fit-up → welded → in yard → loaded → in transit →
  laydown → erected → bolted up. Rework shows red.
- **Resources** (`src/sim/engine.ts`): a 1-minute discrete-time simulation. Shop stations are queues with work
  positions and crew; each worker is an agent assigned to a job. Cycle times scale with depth, tabs, and plates.
  Material handling (forklifts, bridge crane, telehandler) runs on priority request queues with travel, pick, and set times.
- **Calendar:** shop runs Mon–Fri on 1 shift (06:00–14:30), 2 shifts (to 22:30), or 24 h. Ironworkers work 07:00–15:30.
- **Erection order:** a topological sort of the dependency graph, preferring lower tier, then bay strip, then
  columns → girders → beams → infill, then lower level.
- **Crane charts** (`src/sim/crane.ts`): 40-ton RT, 60-ton RT, and 90-ton AT, each with a simplified capacity vs. radius
  table, rigging deduction, day rate, and mobilization. These charts are illustrative and are not any manufacturer's chart.
- **Score card** (`src/sim/score.ts`): days and workdays to top-out (or pace), idle crane hours by reason (waiting
  for steel, bolt-up, rain, setup/walking), crane utilization, truck trips, average truck utilization, estimated cost
  (shop and yard labor with shift differential, trucking by the hour, crane day rate and mobilization, ironworkers and foreman),
  cost per ton, and the most-utilized resource.

## Using it

- **Sandbox:** the job runs live. Orbit, pan, and zoom, or use the Overview, Shop, Yard, and Jobsite cameras. Click a piece to
  see its mark, shape, length, weight, status, erection sequence, and crane chart percent.
- **Planner:** set crew per station, forklifts, trucks, shop shifts, crane model, connectors, bolt-up crew,
  ship sequence, and shop release order. Then click **Run 1 week** or **Run to top-out**. The score card compares each run
  with the previous one.
- **Disruptions:** rain (stops erection and bolt-up), mis-fabs (QC sends about 7% back to rework), and weigh-station holds.
- **Live charts:** WIP by stage, rolling crane utilization, and truck trips with each load's percent of payload.
- **Heat map:** queue minutes at station infeeds, the dock, truck spots and the gate, plus idle-crew and idle-crane minutes.

Try this: the default 1-shift plan just misses topping out in the first week, and the score card names the band saw as
the bottleneck. Add a saw operator, or run 2 shifts, and the bottleneck moves to the erection crane. Switch shop release
to "batched by piece type" and ship FIFO, and the crane sits waiting for columns while beams pile up in laydown.

Phones are supported. In landscape, the controls sit in a slim drawer, and in portrait they're in a bottom sheet. Pinch and
double-tap zoom are blocked. On iPhone, which can't put websites into full screen, the app tells you how to use
**Add to Home Screen** instead, and from the home screen it opens full screen in landscape.

## Develop

```bash
npm install
npm run dev        # http://localhost:5174
npm test           # vitest: weights, load limits, erection order, crane chart, full job
npm run headless   # run several plans to completion in Node and print results
npm run build      # type-check and build to site/
```

Vite + TypeScript + Three.js. The sim modules in `src/sim/` are pure TypeScript with no DOM, so they run in Node.
Pushing to `main` deploys to GitHub Pages via `.github/workflows/pages.yml`.

## Limits (v1)

- One building, one crane, and one jobsite. Steel only: no deck, joists, stairs, or misc metals.
- Connections are represented by tab counts and bolt counts, not detailed. No moment frames or bracing.
- Crane charts and cycle times are plausible, not from a specific machine. There's no tip-height, wind, or outrigger-pad check.
- Load planning is 1-D by lanes and layers. It doesn't model stacking stability, permits, or oversize loads.
- Costs are rough planning numbers, not an estimate.
