import { amount, choosePages, nearness, productLinks, readPage, readShops } from "../agent/web.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import { mergeRepair } from "../src/driver.ts";
import { refuseClick } from "../src/guard.ts";
import { find } from "../src/match.ts";
import { money, render } from "../src/page.ts";
import { stateForms } from "../src/states.ts";
import type { El, Plan, Step } from "../src/types.ts";

const el = (o: Partial<El>): El => ({ ref: 0, frameIndex: 0, frame: "main", role: "button", name: "", label: o.name ?? "", ...o });
const click = (name: string): Step => ({ kind: "click", targets: [{ role: "button", name, frame: "main" }] });
const fill = (key: string): Step => ({ kind: "fill", key, targets: [{ role: "textbox", name: key, frame: "main" }] });
const plan = (steps: Step[]): Plan => ({ steps, popups: [], placeOrder: [], total: [], lines: [], repairs: 0 });

test("order buttons are refused at any time", () => {
  for (const l of ["Place order", "Pay now", "PAY $24.00", "Complete purchase", "Submit order", "Confirm and pay", "Place your order"])
    assert.ok(refuseClick(el({ label: l }), false), l);
  for (const l of ["Add to cart", "Checkout", "Buy now", "Continue to payment"]) assert.equal(refuseClick(el({ label: l }), false), null, l);
});
test("once a card is entered, unknown buttons are refused too", () => {
  for (const l of ["Continue", "Next", "Buy now", "OK", "Finish"]) assert.ok(refuseClick(el({ label: l }), true), l);
  assert.equal(refuseClick(el({ label: "Review order" }), true), null);
});
test("a field survives losing its id, name and autocomplete", () => {
  const t = { role: "textbox", name: "City", section: "Delivery", type: "text", auto: "address-level2", attrName: "city", id: "city", frame: "main" as const };
  assert.equal(find([t], [el({ role: "textbox", name: "Street address", section: "Delivery", type: "text", ref: 1 }), el({ role: "textbox", name: "City", section: "Delivery", type: "text", ref: 2 })])?.ref, 2);
});
test("a button with the same id but different words is not the same button", () => {
  assert.equal(find([{ role: "button", name: "Continue to payment", id: "go", frame: "main" }], [el({ name: "Place order", id: "go" })]), null);
});
test("two equally good matches are treated as no match", () => {
  assert.equal(find([{ role: "button", name: "Remove", frame: "main" }], [el({ name: "Remove" }), el({ name: "Remove", ref: 1 })]), null);
});
test("a reworded button is remembered next to the old wording", () => {
  const p = mergeRepair(plan([fill("email"), click("Continue"), fill("zip")]), 1, 2, [click("Proceed")], []);
  assert.deepEqual(p.steps[1]!.targets.map((t) => t.name), ["Continue", "Proceed"]); assert.ok(!p.steps[1]!.optional); assert.equal(p.steps.length, 3);
});
test("a new field is added as optional, and a vanished step becomes optional", () => {
  const p = mergeRepair(plan([fill("fullName"), fill("zip"), click("Next")]), 0, 1, [fill("firstName"), fill("lastName")], []);
  assert.deepEqual(p.steps.map((s) => [s.key ?? "click", !!s.optional]).sort(), [["click", false], ["firstName", true], ["fullName", true], ["lastName", true], ["zip", false]]);
});
test("shopper values never reach the model's view of the page", () => {
  const out = render({ id: 1, alerts: [], signature: "", lines: [{ text: "Ship to Maya Lindqvist, 97205" }, { ref: 0 }], els: [el({ name: "Edit maya@shopper.example" })] },
    { fullName: "Maya Lindqvist", zip: "97205", email: "maya@shopper.example" });
  assert.equal(out, 'Ship to {{fullName}}, {{zip}}\n[0] button "Edit {{email}}"');
});
test("states match by name or code", () => { assert.deepEqual(stateForms("Oregon"), ["OR", "Oregon"]); assert.deepEqual(stateForms("tx"), ["TX", "Texas"]); assert.deepEqual(stateForms("Ontario"), ["Ontario"]); });
test("money is read from the end of a label", () => { assert.equal(money("Total (1 item) $1,204.50"), 1204.5); assert.equal(money("Total"), null); });

const shopPage = (data: object, extra = "") => `<html><head>${extra}<script type="application/ld+json">${JSON.stringify(data)}</script></head></html>`;
test("web shops: the price comes from the page's own data", () => {
  const read = (html: string) => readPage(html, "https://www.shop.pk/product/mouse", "PK", "w1");
  const o = read(shopPage({ "@graph": [{ "@type": "Product", name: "Mouse &amp; pad", image: { url: "/a.jpg" }, aggregateRating: { ratingValue: "4.5", reviewCount: 12 }, offers: [{ "@type": "Offer", price: "3,499.00", priceCurrency: "PKR", availability: "https://schema.org/InStock", shippingDetails: { shippingRate: { value: 200, currency: "PKR" }, shippingDestination: { addressCountry: "PK" } } }] }] }))!;
  assert.deepEqual([o.title, o.seller, o.price, o.shipping, o.images, o.rating], ["Mouse & pad", "shop.pk", { amount: 349900, currency: "PKR" }, 20000, ["https://www.shop.pk/a.jpg"], { value: 4.5, count: 12 }]);
  assert.equal(read(shopPage({ "@type": "Product", name: "A", offers: { price: 5, priceCurrency: "PKR", availability: "OutOfStock" } })), null);
  assert.equal(read(shopPage({ "@type": "Product", name: "A" })), null); // no price is not a guess
  assert.equal(read(shopPage([{ "@type": "Product", name: "A", offers: { price: 5, priceCurrency: "PKR" } }, { "@type": "Product", name: "B", offers: { price: 6, priceCurrency: "PKR" } }])), null); // a list of products
  assert.equal(read(shopPage({ "@type": "Product", name: "A", offers: { "@type": "AggregateOffer", lowPrice: 5, highPrice: 9, priceCurrency: "PKR" } }))!.from, true);
  assert.equal(read(`<meta property="og:title" content="Shoes | Daraz.pk"><script>{"pdt_price":"Rs. 2,999","x":{"currencyCode":"PKR"}}</script>`)!.price.amount, 299900);
  assert.deepEqual(["1.299,00", "3,499", "12,34,567", "19,99", "free", "10 - 20", 0].map(amount), [1299, 3499, 1234567, 19.99, null, null, null]);
});
test("web shops: nearby shops come first, other countries' versions are skipped", () => {
  const f = (url: string) => ({ url, title: "" }); assert.deepEqual([nearness("https://daraz.pk/a", "PK"), nearness("https://bata.com/in/a", "PK"), nearness("https://skechers.in/a", "PK"), nearness("https://zappos.com/a", "PK"), nearness("https://argos.co.uk/a", "GB")], [0, null, null, 1, 0]);
  assert.deepEqual(choosePages(["https://zappos.com/p/1", "https://daraz.pk/products/1", "https://daraz.pk/products/2", "https://galaxy.pk/1", "https://reddit.com/r/x", "ftp://a.pk/x", "https://shop.pk/blog/best"].map(f), "PK").map((x) => x.url), ["https://daraz.pk/products/1", "https://galaxy.pk/1", "https://daraz.pk/products/2", "https://zappos.com/p/1"]);
  assert.deepEqual(productLinks(`<a href="/products/blue-kettle?x=1">k</a><a href="/about">a</a><a href="https://other.com/products/kettle">o</a>`, "https://s.pk/collections/k", "kettles"), ["https://s.pk/products/blue-kettle"]);
});
test("web shops: this computer and its network are never opened", async () => {
  const { offers, more } = await readShops(["https://localhost.pk./x", "https://127.0.0.1/x", "https://192.168.1.1/x", "https://user@a.com/x", "https://localtest.me/x"].map((url) => ({ url, title: "" })), "x", "PK", () => "w", AbortSignal.timeout(4000)); assert.equal(offers.length, 0); assert.ok(more.length <= 5);
});
