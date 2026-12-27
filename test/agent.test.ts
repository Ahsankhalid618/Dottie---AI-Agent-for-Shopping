import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Account } from "../agent/account.ts";
import { cash, convert, minor } from "../agent/money.ts";
// The shopping agent without a model and without real shops.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { rank, shippingOf, toOffer } from "../agent/offers.ts";
import { placePracticeOrder, practiceShops, preparePractice, stopPractice } from "../agent/practice.ts";
import { optOut, review } from "../agent/real.ts";
import { startAgent } from "../agent/server.ts";
import type { Offer } from "../agent/types.ts";
import { shopEndpoint } from "../agent/ucp.ts";

const offer = (id: string, price: number, shipping?: number, more: Partial<Offer> = {}): Offer => ({ id, title: id, seller: id, price: { amount: price, currency: "USD" }, shipping, used: false, images: [], choices: [], chosen: [],
  source: { kind: "shopify", domain: "a.myshopify.com", shopId: "s", productId: "p", variantId: "gid://shopify/ProductVariant/1" }, ...more });
const ids = (r: { offer: Offer }[]) => r.map((x) => x.offer.id);

test("offers are ordered by price plus delivery, not by price", () => {
  const r = rank([{ offer: offer("cheap-but-20-delivery", 5000, 2000), sameItem: true }, { offer: offer("free-delivery", 6000, 0), sameItem: true }]);
  assert.deepEqual(ids(r), ["free-delivery", "cheap-but-20-delivery"]); assert.equal(r[0]!.best, true); assert.equal(r[1]!.best, false);
});
test("a shop that hides its delivery price is not called the best price", () => {
  const r = rank([{ offer: offer("hidden", 5000), sameItem: true }, { offer: offer("a", 5500, 500), sameItem: true }, { offer: offer("b", 5600, 700), sameItem: true }]);
  assert.equal(r.find((x) => x.offer.id === "hidden")!.best, false); assert.equal(r.find((x) => x.offer.id === "a")!.best, true);
});
test("a price far below the others for the same item goes last with a warning", () => {
  const r = rank([["fake", 5500], ["a", 27000], ["b", 30000], ["c", 32000]].map(([id, p]) => ({ offer: offer(id as string, p as number, 0), sameItem: true })));
  assert.equal(ids(r).at(-1), "fake"); assert.match(r.at(-1)!.warning!, /half the usual price/); assert.equal(r[0]!.offer.id, "a");
});
test("different products are not compared for suspicious prices", () => assert.ok(rank([1000, 9000, 9500, 9900].map((p, i) => ({ offer: offer(`${i}`, p, 0), sameItem: false }))).every((r) => !r.warning)));

const variant = { id: "gid://shopify/ProductVariant/1", price: { amount: 9900, currency: "USD" }, seller: { id: "s", domain: "a.myshopify.com", name: "A" },
  fulfillment: { methods: [{ type: "shipping", options: [{ total: { amount: 999, currency: "USD" }, free_threshold: { amount: 9900, currency: "USD" } }, { total: { amount: 500, currency: "USD" } }] }] } };
test("free delivery above a price is counted", () => { assert.equal(shippingOf(variant, 9900, "USD"), 0); assert.equal(shippingOf(variant, 9899, "USD"), 500); });
test("offers in another currency, with no price or sold out are dropped", () => {
  assert.ok(toOffer({ title: "x" }, variant, "USD", "1"));
  assert.equal(toOffer({ title: "x" }, variant, "EUR", "1"), null); assert.equal(toOffer({ title: "x" }, { ...variant, price: undefined }, "USD", "1"), null); assert.equal(toOffer({ title: "x" }, { ...variant, availability: { available: false } }, "USD", "1"), null);
});
test("pictures are small copies, unique, https only, and videos are skipped", () => {
  const media = [{ url: "https://cdn.shopify.com/a.png?v=1" }, { url: "https://cdn.shopify.com/a.png?v=1" }, { url: "http://x.com/b.png" }, { type: "video", url: "https://x.com/c.mp4" }, { url: "https://x.com/d.png" }];
  assert.deepEqual(toOffer({ title: "x", media }, variant, "USD", "1")!.images, ["https://cdn.shopify.com/a.png?v=1&width=640", "https://x.com/d.png"]);
});
test("every practice shop has a picture that is served", async () => { for (const o of await practiceShops.search({ query: "zzz" })) { const r = await fetch(app.url + o.images[0]); assert.equal(r.status, 200); assert.match(r.headers.get("content-type")!, /svg/); } });
test("links that are not https are dropped", () => assert.equal(toOffer({ title: "x" }, { ...variant, url: "javascript:alert(1)" }, "USD", "1")!.url, undefined));

const good = { currency: "USD", line_items: [{ quantity: 1, item: { id: "gid://shopify/ProductVariant/1", title: "Shoe", price: 5000 } }], totals: [{ type: "total", amount: 5000 }] };
test("a clean order has no problems", () => assert.deepEqual(review(good, offer("a", 5000)), []));
test("an extra item, a second unit, a higher price, a fee and another currency are all reported", () => {
  const o = offer("a", 5000);
  assert.match(review({ ...good, line_items: [...good.line_items, { quantity: 1, item: { id: "gid://shopify/ProductVariant/2", title: "Gift wrap", price: 800 } }] }, o)[0]!, /added something.*Gift wrap/);
  assert.match(review({ ...good, line_items: [{ ...good.line_items[0]!, quantity: 2 }] }, o)[0]!, /more than one/);
  assert.match(review({ ...good, line_items: [{ quantity: 1, item: { id: "gid://shopify/ProductVariant/1", price: 5100 } }] }, o)[0]!, /went up/);
  assert.match(review({ ...good, totals: [{ type: "fee", amount: 300, display_text: "Handling" }] }, o)[0]!, /fee: Handling/);
  assert.match(review({ ...good, currency: "EUR" }, o)[0]!, /charge in EUR/); assert.match(review({ ...good, line_items: [] }, o)[0]!, /not in the order/);
});
test("every consent is switched off, including nested ones", () => {
  const r: any = optOut({ m: { granted: false, source: "business", description: "d", segments: { email: { granted: true, source: "business", description: "e" } } } });
  assert.equal(r.m.segments.email.granted, false); assert.equal(r.m.source, "platform");
});
test("only Shopify shop addresses are called", () => { assert.equal(shopEndpoint("a-b.myshopify.com"), "https://a-b.myshopify.com/api/ucp/mcp"); for (const d of ["evil.com", "evil.com/.myshopify.com", "a.myshopify.com.evil.com", "localhost", "a@b.myshopify.com"]) assert.throws(() => shopEndpoint(d)); });

let app: Awaited<ReturnType<typeof startAgent>>;
before(async () => { app = await startAgent(0, new Account(mkdtempSync(join(tmpdir(), "dottie-test-")))); }); after(async () => { await app.close(); await stopPractice(); });
const post = (path: string, body: unknown, headers: Record<string, string> = {}) => fetch(app.url + path, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) });
const chat = "7a4f0c52-6a1d-4f0e-9d0b-0a2f7f6f9b11";
test("other websites cannot use the server", async () => {
  assert.equal((await post("/api/chat", {}, { origin: "https://evil.example" })).status, 403);
  assert.equal((await fetch(app.url + "/api/chat", { method: "POST", headers: { "content-type": "text/plain" }, body: "{}" })).status, 403);
});
test("an offer the agent never showed cannot be bought", async () => { const r = await post("/api/buy", { chat, offer: "p1" }); assert.equal(r.status, 502); assert.match((await r.json() as any).error, /search again/); });
test("the fake shop test lists its tricks and refuses unknown ones", async () => {
  const r: any = await (await fetch(app.url + "/api/traps")).json(); assert.equal(r.traps.length, 10); assert.equal(r.score.rows.length, 10);
  assert.equal((await post("/api/trap", { traps: ["nope"], protect: true })).status, 400); assert.equal((await post("/api/trap", { traps: [] })).status, 400);
});
test("files outside the page folder are not served", async () => assert.equal((await fetch(app.url + "/..%2fserver.ts")).status, 404));

for (const store of ["Enamel mug", "Merino tee", "Ceramic vase"]) test(`practice: ${store} is filled in, then ordered once`, async () => {
  const o = (await practiceShops.search({ query: store }))[0]!, pick = o.choices.length ? (await practiceShops.choose(o, [{ name: "Size", label: "Large" }]))! : o;
  const { view, session } = await preparePractice(pick, "x", { kind: "claude", key: "none", model: "none" });
  assert.equal(view.totals.at(-1)!.amount, o.price.amount + view.totals[0]!.amount); if (o.choices.length) assert.match(view.lines[0]!.title, /Large/);
  await placePracticeOrder(session); await assert.rejects(placePracticeOrder(session));
});
test("practice: a size that does not exist is refused", async () => assert.equal(await practiceShops.choose((await practiceShops.search({ query: "merino" }))[0]!, [{ name: "Size", label: "Huge" }]), null));

test("the agent's pick is marked, unless its price looks wrong", () => {
  const rows = rank([["fake", 5500], ["a", 27000], ["b", 30000], ["c", 32000]].map(([id, p]) => ({ offer: offer(id as string, p as number, 0), sameItem: true, mine: id === "b" })));
  assert.deepEqual(rows.filter((r) => r.pick).map((r) => r.offer.id), ["b"]);
  assert.ok(!rank([["fake", 5500], ["a", 27000], ["b", 30000], ["c", 32000]].map(([id, p]) => ({ offer: offer(id as string, p as number, 0), sameItem: true, mine: id === "fake" }))).some((r) => r.pick));
});

test("a saved chat can be handed back, and its offers still work", async () => {
  const id = "0b7c5a52-3c0e-4f43-8a51-5f0c4a3b9d10", tee = (await practiceShops.search({ query: "merino" }))[0]!, want = { chat: id, offer: tee.id, options: [{ name: "Size", label: "Large" }], where: { country: "US", currency: "USD" } };
  const gone = await post("/api/choose", want); assert.equal(gone.status, 502); assert.equal((await gone.json() as any).restore, true);
  assert.equal((await post("/api/restore", { chat: id, turns: [{ me: "a tee", say: "Here.", offers: [tee] }] })).status, 200);
  const r: any = await (await post("/api/choose", want)).json(); assert.equal(r.offer.chosen[0].label, "Large");
  const other = await post("/api/choose", { ...want, offer: "p1" }); assert.equal((await other.json() as any).restore, undefined);
});
test("a follow-up in a chat the server forgot asks for the chat first", async () => { const r = await post("/api/chat", { chat: "5d1f3f0e-7a55-4c39-9a53-0f6f0a9f7c22", message: "cheaper", practice: true, where: { country: "US", currency: "USD" }, resume: true }); assert.equal(r.status, 502); assert.equal((await r.json() as any).restore, true); });
test("a saved offer that points somewhere else is refused", async () => {
  const o = offer("p1", 5000), send = (source: unknown) => post("/api/restore", { chat: "c2a3a7f1-1b2c-4d3e-8f4a-5b6c7d8e9f00", turns: [{ me: "x", say: "y", offers: [{ ...o, source }] }] }), s = { kind: "shopify", shopId: "1", productId: "1", variantId: "1" };
  assert.equal((await send({ ...s, domain: "evil.com" })).status, 400); assert.equal((await send({ ...s, domain: "a.myshopify.com", buyUrl: "javascript:alert(1)" })).status, 400); assert.equal((await send({ kind: "practice", store: "toString" })).status, 400);
});

test("money is written the way people in that country write it", () => { assert.equal(cash(590000, "PKR"), "Rs 5,900"); assert.equal(cash(5500, "USD"), "$55.00"); assert.equal(cash(24900, "JPY"), "¥24,900"); assert.equal(minor(5000, "PKR"), 500000); assert.equal(minor(5000, "JPY"), 5000); });
test("shops in another currency are converted, compared fairly, and still charged in their own", () => {
  const r = { USD: 1, PKR: 280, GBP: 0.8 }, uk = convert({ ...offer("uk", 4000, 800), price: { amount: 4000, currency: "GBP" } }, "PKR", r)!, pk = convert({ ...offer("pk", 1500000, 0), price: { amount: 1500000, currency: "PKR" } }, "PKR", r)!;
  assert.deepEqual(uk.shown, { currency: "PKR", price: 1400000, shipping: 280000 }); assert.deepEqual(uk.price, { amount: 4000, currency: "GBP" }); assert.equal(pk.shown, undefined);
  assert.deepEqual(rank([uk, pk].map((o) => ({ offer: o, sameItem: false }))).map((x) => x.offer.id), ["pk", "uk"]);
  assert.equal(convert(uk, "PKR", null), null); assert.equal(convert(uk, "GBP", r)!.shown, undefined);
});
