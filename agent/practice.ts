import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import type { Browser, Page } from "playwright-core";
import { SHOPPERS } from "../bench/shoppers.ts";
import { openBrowser } from "../src/browser.ts";
import type { Brain } from "../src/ai.ts";
import { checkout } from "../src/checkout.ts";
import { find } from "../src/match.ts";
import { View } from "../src/page.ts";
import type { Plan } from "../src/types.ts";
import { STORES } from "../stores/catalog.ts";
import { startStores, type Running } from "../stores/server.ts";
import type { Source } from "./brain.ts";
import { matches } from "./offers.ts";
import type { Offer, Prepared } from "./types.ts";

// Practice mode: our own demo shops, an invented shopper and the public test card. The order button is pressed here and nowhere else.
let stores: Running | undefined, browser: Browser | undefined, n = 0; const run = randomUUID().slice(0, 4), newId = () => `d${run}-${++n}`;
const start = async () => { stores ??= await startStores(); if (!browser?.isConnected()) browser = await openBrowser(); return { stores, browser }; };
export const stopPractice = async () => { await browser?.close(); stores?.close(); browser = stores = undefined; };

const offers = (): Offer[] => Object.values(STORES).map((make) => {
  const s = make(), size = s.pages.flatMap((p) => p.fields).find((f) => f.key === "variant");
  return { id: newId(), title: s.product, images: [`/pics/${s.id}.svg`], seller: s.brand, price: { amount: s.price * 100, currency: "USD" }, used: false, choices: size ? [{ name: size.label, labels: size.options! }] : [], chosen: size ? [{ name: size.label, label: size.options![0]! }] : [], source: { kind: "practice", store: s.id } };
});
export const practiceShops: Source = {
  async search(s) { const words = s.query.toLowerCase().split(/\W+/).filter((w) => w.length > 2), all = offers(); const hit = all.filter((o) => words.some((w) => o.title.toLowerCase().includes(w))); return hit.length ? hit : all; },
  async choose(o, want) { const chosen = o.choices.map((c) => ({ name: c.name, label: want.find((w) => w.name.toLowerCase() === c.name.toLowerCase())?.label ?? c.labels[0]! })); return matches(chosen, want) && chosen.every((c) => o.choices.find((x) => x.name === c.name)!.labels.includes(c.label)) ? { ...o, id: newId(), chosen } : null; },
};

export interface PracticeSession { page: Page; plan: Plan }
export async function preparePractice(offer: Offer, id: string, brain: Brain): Promise<{ view: Prepared; session: PracticeSession }> {
  const s = offer.source; if (s.kind !== "practice" || !STORES[s.store]) throw new Error("Wrong kind of shop.");
  const { stores, browser } = await start(), page = await (await browser.newContext({ viewport: { width: 760, height: 900 } })).newPage();
  const shopper = { ...SHOPPERS[0]!, variant: offer.chosen[0]?.label ?? SHOPPERS[0]!.variant! };
  const plan: Plan = JSON.parse(readFileSync(new URL(`../plans/${s.store}.json`, import.meta.url), "utf8"));
  const r = await checkout(page, { url: stores.url(s.store), shopper, maxTotal: offer.price.amount / 100 + 15, payHosts: [stores.cardHost] }, plan, { brain, model: brain.model, effort: "low" });
  if (r.status !== "ready") { await page.context().close(); throw new Error(r.reason ?? "The checkout could not be finished."); }
  const total = Math.round(r.total! * 100), delivery = total - offer.price.amount;
  return { session: { page, plan: r.plan! }, view: { id, seller: offer.seller, practice: true, filled: true, currency: "USD", problems: [], lines: [{ title: [offer.title, ...offer.chosen.map((c) => c.label)].join(", "), quantity: 1, amount: offer.price.amount }],
    totals: [{ label: "Delivery", amount: delivery, final: false }, { label: "Total", amount: total, final: true }], notes: [`Filled in the whole checkout in ${(r.ms / 1000).toFixed(1)} seconds with a test card.`],
    screenshot: `data:image/jpeg;base64,${(await page.screenshot({ type: "jpeg", quality: 70, fullPage: true })).toString("base64")}` } };
}
/** Presses the order button, only on a page served by our own demo shops, and checks that the shop got the order. */
export async function placePracticeOrder({ page, plan }: PracticeSession): Promise<void> {
  if (!stores || new URL(page.url()).origin !== new URL(stores.url("plain")).origin) throw new Error("This is not a practice shop.");
  const view = new View(page), snap = await view.snapshot(), el = find(plan.placeOrder, snap.els); if (!el) throw new Error("The order button is not on the page.");
  const before = stores.orders(); await (await view.handle(snap, el)).click();
  await page.getByText("Thank you for your order").waitFor({ timeout: 5000 }); if (stores.orders() !== before + 1) throw new Error("The shop did not record the order.");
  await page.context().close();
}
