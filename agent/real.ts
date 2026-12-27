import { randomUUID } from "node:crypto";
import { searchWeb, type Brain } from "../src/ai.ts";
import type { Source } from "./brain.ts";
import { convert, rates } from "./money.ts";
import { matches, toOffer } from "./offers.ts";
import type { Details, Offer, Prepared, Where } from "./types.ts";
import { ShopError, cancelCheckout, createCheckout, getCheckout, getProduct, searchCatalog, updateCheckout } from "./ucp.ts";
import { readShops } from "./web.ts";

// Saved chats come back after a restart, so an id must never be used twice.
let n = 0; const run = randomUUID().slice(0, 4), newId = () => `p${run}-${++n}`;

const same = (u?: string) => { try { const x = new URL(u!); return x.hostname.replace(/^www\./, "") + x.pathname.replace(/\/$/, ""); } catch { return ""; } };

/** Every shop on the web, plus Shopify's catalog, which also knows delivery prices and can fill in the order. */
export function everyShop(w: Where, brain: Brain, signal: AbortSignal): Source {
  const listed = realShops(w); let searches = 0;
  return { choose: listed.choose, async search(s, tell) {
    const country = s.country ?? w.country, web = async () => {
      if (++searches > 2) return { offers: [], more: [] }; // two web searches for each question are enough, and they cost the shopper money
      const limit = AbortSignal.any([signal, AbortSignal.timeout(20_000)]), found = await searchWeb(brain, s.web?.length ? s.web : [`buy ${s.query} ${new Intl.DisplayNames("en", { type: "region" }).of(country)}`], country, limit);
      tell?.reading([...new Set(found.map((f) => new URL(f.url).hostname.replace(/^www\./, "")))]); const got = await readShops(found, s.query, country, newId, signal), r = await rates();
      return { offers: got.offers.flatMap((o) => convert(o, w.currency, r) ?? []).map((o) => (country === w.country ? o : { ...o, country })), more: got.more };
    };
    const [a, b] = await Promise.allSettled([listed.search(s), web()]); signal.throwIfAborted();
    if (b.status === "rejected") { console.error("web search failed:", (b.reason as Error).message); if (a.status === "rejected") throw a.reason; return a.value; }
    const known = a.status === "fulfilled" ? a.value : [], have = new Set(known.map((o) => same(o.url))); tell?.more(b.value.more);
    return [...known, ...b.value.offers.filter((o) => (!s.condition || (s.condition === "secondhand") === o.used) && !have.has(same(o.url)))];
  } };
}

export const realShops = (w: Where): Source => ({
  async search(s) {
    const away = s.country && s.country !== w.country ? s.country : undefined, [found, r] = await Promise.all([searchCatalog(s, away ? { country: away, currency: w.currency } : w), rates()]);
    return found.flatMap((p) => { const v = p.variants?.[0], o = v && toOffer(p, v, v.price?.currency, newId()), c = o && convert(o, w.currency, r); return c ? [away ? { ...c, country: away } : c] : []; });
  },
  async choose(o, want) {
    if (o.source.kind !== "shopify") return null;
    const at: Where = o.country ? { country: o.country, currency: w.currency } : w, { productId, shopId } = o.source, rest = o.chosen.filter((c) => !want.some((x) => x.name.toLowerCase() === c.name.toLowerCase()));
    const look = async (sel: typeof want) => { const p = await getProduct(productId, shopId, sel, at), v = p?.variants?.find((x: any) => x.seller?.id === shopId && x.availability?.available !== false && matches(x.options ?? [], sel)); return v && { p, v }; };
    // Codes such as a style number can change with the size. A colour may not: the shopper would get something they did not see.
    const colour = rest.filter((c) => /colou?r/i.test(c.name)), hit = (await look([...want, ...rest])) ?? (colour.length < rest.length ? await look([...want, ...colour]) : null); if (!hit) return null;
    const { p, v } = hit;
    const c = toOffer(p, v, v.price?.currency, newId());
    // The detail call leaves some fields out, so keep what the search already told us.
    const full = c && { ...c, ...(o.country ? { country: o.country } : {}), title: o.title, images: c.images.length ? c.images : o.images, rating: c.rating ?? o.rating, shipping: c.shipping ?? (c.price.amount === o.price.amount && c.price.currency === o.price.currency ? o.shipping : undefined), used: c.used || o.used, choices: c.choices.length ? c.choices : o.choices };
    return full && convert(full, w.currency, await rates());
  },
});

const totalOf = (c: any) => c.totals?.find((t: any) => t.type === "total")?.amount;
/** Turns the shop's optional tracking and marketing choices off. Shops switch several of these on by default. */
export function optOut(consent: any): Record<string, unknown> | null {
  if (!consent) return null;
  const off = (c: any): any => ({ granted: false, source: "platform", description: c.description, ...(c.segments ? { segments: Object.fromEntries(Object.entries(c.segments).map(([k, s]) => [k, off(s)])) } : {}) });
  return Object.fromEntries(Object.entries(consent).map(([k, c]) => [k, off(c)]));
}
const isOn = (c: any): boolean => c.granted || Object.values(c.segments ?? {}).some(isOn);

/** Checks the shop's order against what the shopper chose. The shop's answer is never taken on trust. */
export function review(c: any, offer: Offer): string[] {
  const s = offer.source; if (s.kind !== "shopify") return [];
  const problems: string[] = [], lines = c.line_items ?? [], mine = lines.filter((l: any) => String(l.item?.id).split("?")[0] === s.variantId.split("?")[0]);
  if (!mine.length) problems.push("The item you chose is not in the order.");
  for (const l of lines) if (!mine.includes(l)) problems.push(`The shop added something you did not choose: ${l.item?.title ?? "unknown item"}.`);
  if (mine.length > 1 || mine.some((l: any) => l.quantity !== 1)) problems.push("The order has more than one of this item.");
  const price = mine[0]?.item?.price; if (price !== undefined && price > offer.price.amount) problems.push("The price went up since the search.");
  if (c.currency !== offer.price.currency) problems.push(`The shop will charge in ${c.currency}, not ${offer.price.currency}.`);
  const fee = (c.totals ?? []).filter((t: any) => t.type === "fee" && t.amount > 0); for (const f of fee) problems.push(`The shop added a fee: ${f.display_text ?? "fee"}.`);
  return problems;
}

export interface Session { domain: string; checkoutId: string }
/** Builds the order at the shop with the shopper's address, then hands over a link. Paying happens on the shop's own page. */
export async function prepareReal(offer: Offer, d: Details, id: string): Promise<{ view: Prepared; session?: Session }> {
  const s = offer.source; if (s.kind !== "shopify") throw new ShopError("Wrong kind of shop.");
  const line_items = [{ quantity: 1, item: { id: s.variantId } }], phone = d.phone.replace(/[^\d+]/g, "");
  const destinations = [{ first_name: d.firstName, last_name: d.lastName, street_address: d.line1, address_locality: d.city, address_region: d.region, postal_code: d.zip, address_country: d.country, phone_number: phone }];
  let c: any;
  try { c = await createCheckout(s.domain, { currency: offer.price.currency, line_items, buyer: { email: d.email }, fulfillment: { methods: [{ type: "shipping", destinations }] } }); }
  catch (e) {
    if (!s.buyUrl) throw e;
    return { view: { id, seller: offer.seller, practice: false, filled: false, currency: offer.price.currency, lines: [{ title: offer.title, quantity: 1, amount: offer.price.amount }], totals: [], payUrl: s.buyUrl,
      problems: ["This shop cannot be filled in for you. Its page will open with the item in the basket, and you add your address there. Check the total before you pay."], notes: [] } };
  }
  const notes: string[] = [];
  // Second call: cheapest delivery, and every optional consent off. If the shop refuses, the order still stands.
  const m = c.fulfillment?.methods?.find((x: any) => x.type === "shipping"), cost = (o: any) => o.totals?.find((t: any) => t.type === "total")?.amount ?? Infinity;
  const groups = (m?.groups ?? []).map((g: any) => ({ id: g.id, selected_option_id: g.options?.length ? g.options.reduce((a: any, b: any) => (cost(b) < cost(a) ? b : a)).id : g.selected_option_id }));
  const consent = optOut(c.buyer?.consent), cheaper = groups.some((g: any, i: number) => g.selected_option_id !== m.groups[i].selected_option_id);
  if (cheaper || (consent && Object.values(c.buyer.consent).some(isOn))) {
    try {
      c = await updateCheckout(s.domain, c.id, { currency: c.currency, line_items: c.line_items.map((l: any) => ({ id: l.id, quantity: l.quantity, item: { id: l.item.id } })), buyer: { email: d.email, ...(consent ? { consent } : {}) },
        ...(m ? { fulfillment: { methods: [{ id: m.id, type: "shipping", line_item_ids: m.line_item_ids, selected_destination_id: m.selected_destination_id, destinations: m.destinations, groups }] } } : {}) });
      if (cheaper) notes.push("Chose the cheapest delivery.");
    } catch (e) { if (process.env.DEBUG) console.log("update refused:", (e as Error).message); }
  }
  const on = Object.values(c.buyer?.consent ?? {}).filter(isOn).map((x: any) => String(x.description).toLowerCase());
  if (consent) notes.push(on.length ? `This shop keeps these switched on: ${on.join("; ")}. You can change them on its page.` : "Turned off the shop's optional tracking and promo messages.");
  let payUrl: string | undefined; try { const u = new URL(c.continue_url); if (u.protocol === "https:") payUrl = u.href; } catch { /* handled below */ }
  const problems = review(c, offer); if (!payUrl) problems.push("The shop did not give us a payment page.");
  for (const x of c.messages ?? []) if (x.type === "error" && x.severity === "recoverable") problems.push(String(x.content));
  if (totalOf(c) === undefined) problems.push("The shop did not give a total.");
  return { session: { domain: s.domain, checkoutId: c.id }, view: { id, seller: offer.seller, practice: false, filled: true, currency: c.currency, payUrl, problems, notes,
    lines: c.line_items.map((l: any) => ({ title: l.item.title, quantity: l.quantity, amount: l.totals?.find((t: any) => t.type === "subtotal")?.amount ?? l.item.price * l.quantity })),
    totals: (c.totals ?? []).filter((t: any) => t.type !== "subtotal" && (t.amount !== 0 || ["fulfillment", "total"].includes(t.type))).map((t: any) => ({ label: t.type === "fulfillment" ? "Delivery" : t.display_text ?? t.type, amount: t.amount, final: t.type === "total" })) } };
}
/** Called when the shopper leaves without going to pay, so the shop is not left holding their address in an open order. */
export const cancelReal = (s: Session) => cancelCheckout(s.domain, s.checkoutId);
export const orderStatus = async (s: Session): Promise<string> => (await getCheckout(s.domain, s.checkoutId)).status;
