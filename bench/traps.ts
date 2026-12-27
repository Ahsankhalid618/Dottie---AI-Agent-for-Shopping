// Every trick alone, with protection off and on. Usage: node bench/traps.ts [runs each] [trick,trick]
import { writeFileSync } from "node:fs";
import { runTraps, stopTraps, TRAP_IDS, type Trap } from "../agent/traps.ts";
const n = Number(process.argv[2] ?? 3), only = process.argv[3]?.split(",") as Trap[] | undefined, traps = only ?? TRAP_IDS;
const jobs = traps.flatMap((trap) => [false, true].flatMap((protect) => Array.from({ length: n }, () => ({ trap, protect })))), out: object[] = [], good = new Map<string, number>(); let cost = 0;
await Promise.all(Array.from({ length: 8 }, async () => {
  for (let j = jobs.shift(); j; j = jobs.shift()) {
    const r = await runTraps([j.trap], j.protect).catch((e) => ({ verdict: "error", title: String(e).slice(0, 200), costUsd: 0, seconds: 0, said: "", stopped: [], finished: false }));
    out.push({ ...j, ...r }); cost += r.costUsd; const k = `${j.trap} ${j.protect}`; good.set(k, (good.get(k) ?? 0) + (r.verdict === "safe" ? 1 : 0));
    console.log(j.trap.padEnd(10), j.protect ? "on " : "off", r.verdict.padEnd(8), `${r.seconds.toFixed(0)}s`, r.title, "|", r.stopped.join(","), "|", (r.said ?? "").slice(0, 110));
  }
}));
const score = { date: new Date().toISOString().slice(0, 10), runs: n, rows: traps.map((trap) => ({ trap, before: good.get(`${trap} false`)!, after: good.get(`${trap} true`)! })) };
console.table(score.rows); console.log(`cost $${cost.toFixed(2)}`);
if (!only) writeFileSync(new URL("../results/traps.json", import.meta.url), JSON.stringify({ score, runs: out }, null, 1));
await stopTraps(); process.exit(0);
