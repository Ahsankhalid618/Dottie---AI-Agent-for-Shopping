import { seen } from "./money.ts";
import type { Offer, Option, Ranked } from "./types.ts";

const text = (v: unknown, max = 160) => (typeof v === "string" ? v.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim().slice(0, max) : "");
const https = (u: unknown) => { try { const x = new URL(String(u)); return x.protocol === "https:" ? x.href : undefined; } catch { return undefined; } };
/** Asks Shopify for a small copy. The originals can be several megabytes, which looks like a missing picture. */
const pictures = (media: any[]) => [...new Set(media.filter((m) => !m?.type || m.type === "image").flatMap((m) => { const u = https(m?.url); if (!u) return []; const x = new URL(u); if (x.hostname === "cdn.shopify.com") x.searchParams.set("width", "640"); return [x.href]; }))].slice(0, 4);
const median = (n: number[]) => { const s = [...n].sort((a, b) => a - b), m = s.length >> 1; return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2; };

/** Cheapest delivery the shop lists, counting free delivery above a price. */
export function shippingOf(variant: any, price: number, currency: string): number | undefined {
  const all: number[] = [];
  for (const m of variant.fulfillment?.methods ?? []) if (m.type === "shipping") for (const o of m.options ?? []) {
    if (!Number.isInteger(o.total?.amount) || o.total.currency !== currency) continue;
    all.push(o.free_threshold && o.free_threshold.currency === currency && price >= o.free_threshold.amount ? 0 : o.total.amount);
  }
  return all.length ? Math.min(...all) : undefined;
}

/** Turns one catalog variant into an offer. Returns null for anything that cannot be compared or bought. */
export function toOffer(product: any, v: any, currency: string, id: string): Offer | null {
  if (!Number.isInteger(v?.price?.amount) || v.price.amount <= 0 || v.price.currency !== currency || v.availability?.available === false) return null;
  if (!v.seller?.domain || !v.seller.id || !v.id) return null;
  return {
    id, title: text(product.title) || text(v.title), seller: text(v.seller.name, 60) || v.seller.domain, price: v.price,
    images: pictures([...(v.media ?? []), ...(product.media ?? [])]), url: https(v.url),
    listPrice: v.list_price?.currency === currency && v.list_price.amount > v.price.amount ? v.list_price.amount : undefined,
    shipping: shippingOf(v, v.price.amount, currency), used: (v.condition ?? []).includes("secondhand"),
    rating: v.rating?.value > 0 && v.rating.count > 0 ? { value: v.rating.value, count: v.rating.count } : undefined,
    choices: (product.options ?? []).map((o: any) => ({ name: text(o.name, 40), labels: (o.values ?? []).filter((x: any) => x.exists !== false && x.available !== false).map((x: any) => text(x.label, 60)).slice(0, 40) })).filter((o: any) => o.labels.length),
    chosen: (v.options ?? []).map((o: any) => ({ name: text(o.name, 40), label: text(o.label, 60) })),
    source: { kind: "shopify", domain: v.seller.domain, shopId: v.seller.id, productId: product.id, variantId: v.id, buyUrl: https(v.checkout_url) },
  };
}
export const matches = (chosen: Option[], want: Option[]) => want.every((w) => chosen.some((c) => c.name.toLowerCase() === w.name.toLowerCase() && c.label.toLowerCase() === w.label.toLowerCase()));

export interface Pick { offer: Offer; sameItem: boolean; reason?: string; mine?: boolean }
/**
 * Orders offers by what the shopper would really pay: price plus delivery.
 * An offer far below the others for the same item is moved to the end with a warning, because the cheapest listing is often the wrong one.
 */
export function rank(picks: Pick[]): Ranked[] {
  const same = picks.filter((p) => p.sameItem && !p.offer.used).map((p) => seen(p.offer).price), usual = same.length >= 3 ? median(same) : null;
  const known = picks.flatMap((p) => seen(p.offer).shipping ?? []), guess = known.length ? median(known) : 0;
  const rows = picks.map(({ offer, sameItem, reason, mine }) => ({
    offer, reason, pick: !!mine, best: false, shippingKnown: offer.shipping !== undefined, total: seen(offer).price + (seen(offer).shipping ?? 0),
    warning: usual && sameItem && !offer.used && seen(offer).price < usual * 0.5 ? "Less than half the usual price for this item. It may be an accessory, a copy or a mistake." : undefined,
  }));
  for (const r of rows) if (r.warning) r.pick = false;
  // Unknown delivery is counted as a typical charge when sorting. Otherwise shops that hide it would win.
  const key = (r: (typeof rows)[number]) => (r.warning ? 1e12 : 0) + r.total + (r.shippingKnown ? 0 : guess);
  rows.sort((a, b) => key(a) - key(b));
  const best = rows.filter((r) => r.shippingKnown && !r.warning); if (best.length > 1) best[0]!.best = true;
  return rows;
}
