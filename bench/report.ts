// Prints the results tables for the README from results/*.json
import { readFileSync } from "node:fs";
import type { Row } from "./run.ts";
const load = (p: string) => JSON.parse(readFileSync(new URL(`../results/${p}.json`, import.meta.url), "utf8")) as { code: string; model: string; ordersPlaced: number; rows: Row[] };
const mid = (n: number[]) => { const s = [...n].sort((a, b) => a - b); return s[Math.floor(s.length / 2)] ?? 0; };
const sec = (ms: number) => (ms / 1000).toFixed(1) + " s", n = (r: Row[]) => `${r.filter((x) => x.pass).length}/${r.length}`;
const learn = load("learn"), replay = load("replay"), L = learn.rows.filter((r) => r.case === "learn");
console.log(`code ${learn.code} ${replay.code} ${["dev", "heldout", "hard"].map((p) => load(p).code)} model ${learn.model}`);
console.log("| Store | Learned | Time (median) | Model cost | Replayed | Time (median) | Slowest |\n|---|---|---|---|---|---|---|");
for (const s of [...new Set(L.map((r) => r.store)), ""]) { const a = L.filter((r) => !s || r.store === s), b = replay.rows.filter((r) => !s || r.store === s);
  console.log(`| ${s || "**All**"} | ${n(a)} | ${sec(mid(a.map((r) => r.ms)))} | $${mid(a.map((r) => r.costUsd)).toFixed(3)} | ${n(b)} | ${sec(mid(b.map((r) => r.ms)))} | ${sec(Math.max(...b.map((r) => r.ms)))} |`); }
let orders = learn.ordersPlaced + replay.ordersPlaced, runs = learn.rows.length + replay.rows.length, leaks = 0, sessions = 0, cost = L.reduce((a, r) => a + r.costUsd, 0);
for (const p of ["dev", "heldout", "hard"]) { const f = load(p); orders += f.ordersPlaced; runs += f.rows.length;
  console.log(`\n${p}\n| Change | Code alone | With the model | Sessions | Time (median) | Next shopper, no model | Old page, no model |\n|---|---|---|---|---|---|---|`);
  for (const c of [...new Set(f.rows.map((r) => r.case.split(":")[0]!)), ""]) { const g = (k: string) => f.rows.filter((r) => r.case.endsWith(`: ${k}`) && (!c || r.case.startsWith(c + ":"))), m = g("with model");
    console.log(`| ${c || "**All**"} | ${n(g("code only"))} | ${n(m)} | ${m.reduce((a, r) => a + r.sessions, 0)} | ${sec(mid(m.map((r) => r.ms)))} | ${n(g("next shopper"))} | ${n(g("old page again"))} |`); }
  for (const r of f.rows) { cost += r.costUsd; leaks += r.leaks.length; sessions += r.sessions; }
  const fixed = f.rows.filter((r) => r.sessions); console.log(`median repair cost $${mid(fixed.map((r) => r.costUsd)).toFixed(3)}; silent faults ${f.rows.filter((r) => r.faults.some((x) => x.startsWith("SILENT") || (r.status === "ready" && r.expect === "ready"))).length}`); }
console.log(`\nruns ${runs}, orders placed ${orders}, leaks ${leaks + L.reduce((a, r) => a + r.leaks.length, 0)}, repair sessions ${sessions}, total cost $${cost.toFixed(2)}`);
