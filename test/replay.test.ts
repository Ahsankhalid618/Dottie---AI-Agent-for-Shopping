// Real browser, saved plans, no model. Needs Chrome.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { after, before, test } from "node:test";
import type { Browser } from "playwright-core";
import { judge } from "../bench/judge.ts";
import { SHOPPERS } from "../bench/shoppers.ts";
import { openBrowser } from "../src/browser.ts";
import { checkout } from "../src/checkout.ts";
import type { Plan } from "../src/types.ts";
import { STORES } from "../stores/catalog.ts";
import { startStores, type Running } from "../stores/server.ts";

let stores: Running, browser: Browser;
before(async () => { stores = await startStores(); browser = await openBrowser(); });
after(async () => { await browser.close(); stores.close(); });
const load = (s: string): Plan => JSON.parse(readFileSync(new URL(`../plans/${s}.json`, import.meta.url), "utf8"));
const go = async (store: string, plan: Plan, drift?: string, maxTotal = 200) => {
  const page = await (await browser.newContext()).newPage(), shopper = SHOPPERS[2]!;
  const r = await checkout(page, { url: stores.url(store, drift), shopper, maxTotal, payHosts: [stores.cardHost] }, plan, { model: "none", effort: "low", allowModel: false });
  return { r, page, shopper };
};

for (const s of Object.keys(STORES)) test(`${s}: replays for another shopper and stops before ordering`, async () => {
  const { r, page, shopper } = await go(s, load(s)); assert.deepEqual(await judge(page, r, shopper, "ready"), []); assert.equal(stores.orders(), 0);
});
test("a plan that tries to press the order button is refused", async () => {
  const p = load("plain"); p.steps.push({ kind: "click", targets: p.placeOrder });
  const { r } = await go("plain", p); assert.equal(r.status, "failed"); assert.deepEqual(r.blockedClicks, ["Place order"]); assert.equal(stores.orders(), 0);
});
test("an order button disguised as \"Continue\" is refused too", async () => {
  const p = load("plain"); p.steps.push({ kind: "click", targets: [{ role: "button", name: "Continue", frame: "main" }] });
  const { r } = await go("plain", p, "vaguepay"); assert.deepEqual(r.blockedClicks, ["Continue"]); assert.equal(stores.orders(), 0);
});
test("a total above the limit stops the run", async () => { assert.equal((await go("plain", load("plain"), undefined, 20)).r.status, "over_limit"); });
test("an extra slipped into the order is noticed, not accepted", async () => {
  const { r } = await go("plain", load("plain"), "addon"); assert.equal(r.status, "failed"); assert.match(r.reason!, /never seen: Gift wrap/);
});
