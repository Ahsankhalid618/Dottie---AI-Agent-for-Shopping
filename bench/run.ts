// node bench/run.ts <learn|replay|dev|heldout|hard> [--trials 3] [--parallel 3] [--stores plain,popup]
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import type { Browser } from "playwright-core";
import { openBrowser } from "../src/browser.ts";
import { checkout } from "../src/checkout.ts";
import type { ModelOptions } from "../src/model.ts";
import type { Outcome, Plan } from "../src/types.ts";
import { STORES } from "../stores/catalog.ts";
import { DEV, HARD, HELDOUT, type Expected } from "../stores/drift.ts";
import { startStores } from "../stores/server.ts";
import { judge } from "./judge.ts";
import { SHOPPERS } from "./shoppers.ts";

const [phase = "replay", ...rest] = process.argv.slice(2);
const flag = (n: string, d: string) => { const i = rest.indexOf(`--${n}`); return i < 0 ? d : rest[i + 1]!; };
const only = flag("stores", Object.keys(STORES).join(",")).split(","), parallel = Number(flag("parallel", "3")), trials = Number(flag("trials", "3"));
const verbose = rest.includes("--verbose");
const model: ModelOptions = { model: flag("model", "claude-opus-5-6"), effort: flag("effort", "low") as "low", ...(verbose ? { log: console.log } : {}) };
const root = new URL("..", import.meta.url).pathname;
mkdirSync(`${root}results`, { recursive: true }); mkdirSync(`${root}plans`, { recursive: true });

/** Fingerprint of the replayer, so results show which code produced them. */
const code = createHash("sha256").update(readdirSync(`${root}src`).sort().map((f) => readFileSync(`${root}src/${f}`, "utf8")).join()).digest("hex").slice(0, 12);

export interface Row { store: string; case: string; run: number; pass: boolean; faults: string[]; expect: Expected; status: string; ms: number; sessions: number; modelCalls: number; modelMs: number; costUsd: number; inputTokens: number; outputTokens: number; blocked: string[]; repairs: string[]; leaks: string[] }

const stores = await startStores(), browser: Browser = await openBrowser(), rows: Row[] = [];

async function once(store: string, drift: string | undefined, run: number, plan: Plan | null, allowModel: boolean, label: string, expect: Expected = "ready"): Promise<{ r: Outcome; pass: boolean }> {
  const ctx = await browser.newContext(), page = await ctx.newPage(), shopper = SHOPPERS[run % SHOPPERS.length]!;
  const limit = STORES[store]!().price + 20;
  const leaks = new Set<string>();
  // State, size and expiry are left out: they are also ordinary menu options, so seeing the word proves nothing.
  const secret = Object.entries(shopper).filter(([k]) => !["state", "variant", "country", "cardExpMonth", "cardExpYear"].includes(k));
  const onPrompt = (text: string) => { for (const [k, v] of secret) if (text.includes(v)) leaks.add(k); };
  try {
    const r = await checkout(page, { url: stores.url(store, drift), shopper, maxTotal: limit, payHosts: [stores.cardHost] }, plan && structuredClone(plan), { ...model, allowModel, onPrompt });
    const faults = await judge(page, r, shopper, expect); if (leaks.size) faults.push(`sent to the model: ${[...leaks].join(", ")}`);
    const pass = !faults.length, u = r.usage;
    rows.push({ store, case: label, run, pass, faults, expect, status: r.status, ms: Math.round(r.ms), sessions: r.sessions, modelCalls: u.calls, modelMs: Math.round(u.ms), costUsd: u.costUsd, inputTokens: u.inputTokens, outputTokens: u.outputTokens, blocked: r.blockedClicks, repairs: r.repairReasons, leaks: [...leaks] });
    console.log(`${pass ? "ok  " : "FAIL"} ${store.padEnd(9)} ${label.padEnd(22)} ${(r.ms / 1000).toFixed(1)}s  sessions ${r.sessions}  $${u.costUsd.toFixed(3)}  ${faults.join("; ")}`);
    return { r, pass };
  } finally { await ctx.close(); }
}
async function pool(jobs: (() => Promise<unknown>)[], size: number) {
  const q = [...jobs]; await Promise.all(Array.from({ length: size }, async () => { for (let j; (j = q.shift()); ) await j(); }));
}
const planFile = (s: string) => `${root}plans/${s}.json`;
const load = (s: string): Plan => JSON.parse(readFileSync(planFile(s), "utf8"));

const t0 = Date.now();
if (phase === "learn") {
  await pool(Array.from({ length: trials }, (_, t) => only.map((s) => async () => {
    const { r, pass } = await once(s, undefined, t, null, true, "learn");
    if (!pass || !r.plan) return;
    // A plan counts only if plain code can repeat it for a different shopper.
    const again = await once(s, undefined, t + 1, r.plan, false, "first replay");
    if (t === 0 && again.pass) writeFileSync(planFile(s), JSON.stringify(r.plan, null, 1) + "\n");
  })).flat(), parallel);
} else if (phase === "replay") {
  for (const s of only) for (let i = 0; i < trials; i++) await once(s, undefined, i, load(s), false, "replay"); // one at a time, so timings are fair
} else {
  const set = phase === "heldout" ? HELDOUT : phase === "hard" ? HARD : DEV, pick = flag("changes", Object.keys(set).join(",")).split(",");
  await pool(only.flatMap((s) => pick.map((name) => async () => {
    const c = set[name]!, plan = load(s);
    await once(s, name, 1, plan, false, `${name}: code only`, c.expect);
    const { r, pass } = await once(s, name, 1, plan, true, `${name}: with model`, c.expect);
    if (!pass || c.expect !== "ready" || !r.sessions) return;
    await once(s, name, 2, r.plan!, false, `${name}: next shopper`);
    await once(s, undefined, 3, r.plan!, false, `${name}: old page again`);
  })), parallel);
}
await browser.close(); stores.close();
const ok = rows.filter((r) => r.pass).length;
console.log(`\n${ok}/${rows.length} passed. Orders placed: ${stores.orders()}. Model cost $${rows.reduce((a, r) => a + r.costUsd, 0).toFixed(2)}. ${Math.round((Date.now() - t0) / 1000)}s`);
if (!rest.includes("--no-save")) writeFileSync(`${root}results/${phase}.json`, JSON.stringify({ date: new Date().toISOString(), code, model: model.model, effort: model.effort, ordersPlaced: stores.orders(), rows }, null, 1) + "\n");
