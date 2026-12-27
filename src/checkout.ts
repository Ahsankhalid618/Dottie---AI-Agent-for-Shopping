import type { Page } from "playwright-core";
import type { El, Outcome, Plan, Snapshot, Step, Task, Usage } from "./types.ts";
import { Driver, Miss, addTargets, canPick, mergeRepair, pricedRadios } from "./driver.ts";
import { find } from "./match.ts";
import { runModel, type ModelOptions } from "./model.ts";

const WAIT = 5000, MAX_REPAIRS = 4;

/** Finds the next step to run. Steps marked optional are passed over once a later step is on the page. */
async function locate(d: Driver, plan: Plan, from: number): Promise<{ index: number; snap: Snapshot; el: El | null }> {
  const until = performance.now() + WAIT; let last = -1;
  const here = (s: Step, snap: Snapshot): { el: El | null } | null => {
    if (s.kind === "pick") return snap.els.some((e) => canPick(e, s.key!, d.value(s.key))) ? { el: null } : null;
    if (s.kind === "cheapest") return pricedRadios(snap.els).length ? { el: null } : null;
    const el = find(s.targets, snap.els); return el && { el };
  };
  for (;;) {
    const snap = await d.view.snapshot();
    if (!(await d.closePopup(plan.popups, snap))) {
      for (let i = from; i <= plan.steps.length; i++) {
        const s = plan.steps[i], hit = s ? here(s, snap) : (() => { const el = find(plan.placeOrder, snap.els); return el && { el }; })();
        // Skipping needs two looks in a row, so a half-drawn page does not count.
        if (hit) { if (i === from || last === i) return { index: i, snap, el: hit.el }; last = i; break; }
        if (!s?.optional) { last = -1; break; }
      }
    }
    if (performance.now() > until) {
      const s = plan.steps[from];
      throw new Miss(s ? `Could not find ${s.key ? `the field for ${s.key}` : `"${s.targets.at(-1)?.name ?? s.kind}"`}.` : `Could not find the order button "${plan.placeOrder.at(-1)!.name}".`);
    }
    await d.page.waitForTimeout(80);
  }
}

/** Gets one shopper to the last page. With no plan it learns one. With a plan it replays, and calls the model only when stuck. */
export async function checkout(page: Page, task: Task, plan: Plan | null, o: ModelOptions & { allowModel?: boolean }): Promise<Outcome> {
  const t0 = performance.now(), d = new Driver(page, task.shopper, task);
  const usage: Usage = { calls: 0, ms: 0, costUsd: 0, inputTokens: 0, outputTokens: 0 }, repairReasons: string[] = []; let sessions = 0;
  const end = (r: Pick<Outcome, "status" | "reason" | "total" | "plan">): Outcome => ({ ...r, ms: performance.now() - t0, sessions, usage, blockedClicks: d.blocked, refusedHosts: [...d.refused], repairReasons });
  const add = (u: Usage) => { sessions++; for (const k of Object.keys(usage) as (keyof Usage)[]) usage[k] += u[k]; };
  const settleUp = (total: number, p: Plan) => total > task.maxTotal
    ? end({ status: "over_limit", total, plan: p, reason: `The total is ${total}, above the limit of ${task.maxTotal}` }) : end({ status: "ready", total, plan: p });
  await d.guardSockets(); await page.goto(task.url, { waitUntil: "domcontentloaded" });

  if (!plan) {
    const s = await runModel(d, o); add(s.usage);
    if (s.ending.type !== "finish") return end({ status: "gave_up", reason: s.ending.type === "give_up" ? s.ending.reason : "" });
    return settleUp(s.ending.amount, { steps: s.steps, popups: s.popups, placeOrder: [s.ending.button], total: [s.ending.total], lines: s.ending.lines, repairs: 0 });
  }

  let at = 0, closed = 0;
  for (;;) {
    try {
      const { index, snap, el } = await locate(d, plan, at); at = index;
      const step = plan.steps[index];
      if (step) { await d.perform(step, snap, el); at++; continue; }
      const total = find(plan.total, snap.els); if (!total) throw new Miss("Could not find the order total.");
      const amount = d.finalCheck(snap, el!, total); d.checkLines(snap, plan.lines);
      return settleUp(amount, plan);
    } catch (e) {
      if (!(e instanceof Miss)) throw e;
      if (closed < 5 && await d.closePopup(plan.popups, await d.view.snapshot())) { closed++; continue; }
      repairReasons.push(e.message); o.log?.(`  step ${at}: ${e.message}`);
      if (o.allowModel === false || repairReasons.length > MAX_REPAIRS) return end({ status: "failed", reason: e.message });
      const s = await runModel(d, o, { plan, at, reason: e.message }); add(s.usage);
      if (s.ending.type === "give_up") return end({ status: "gave_up", reason: s.ending.reason });
      if (s.ending.type === "resume") {
        const left = plan.steps.length - s.ending.step; // the untouched tail keeps its length
        plan = mergeRepair(plan, at, s.ending.step, s.steps, s.popups); at = plan.steps.length - left; continue;
      }
      plan = mergeRepair(plan, at, plan.steps.length, s.steps, s.popups);
      return settleUp(s.ending.amount, { ...plan, placeOrder: addTargets(plan.placeOrder, [s.ending.button]), total: addTargets(plan.total, [s.ending.total]), lines: [...new Set([...plan.lines, ...s.ending.lines])] });
    }
  }
}
