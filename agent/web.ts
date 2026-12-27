import { lookup } from "node:dns/promises";
import { BlockList } from "node:net";
import type { Found } from "../src/ai.ts";
import { minor } from "./money.ts";
import type { Link, Offer } from "./types.ts";

// Any shop on the web. A search finds the pages, then this code opens each one and reads the price the shop publishes for search engines.
// The model never supplies a price. A shop that refuses automatic visits is left alone and shown as a plain link.
const AGENT = "Mozilla/5.0 (compatible; Dottie/1.0; shopping agent)", LIMIT = 4_000_000;
const priv = new BlockList(); for (const [a, n] of [["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16], ["172.16.0.0", 12], ["192.168.0.0", 16], ["198.18.0.0", 15], ["224.0.0.0", 3]] as const) priv.addSubnet(a, n);
for (const [a, n] of [["::", 127], ["fc00::", 7], ["fe80::", 10], ["ff00::", 8]] as const) priv.addSubnet(a, n, "ipv6");

/** A search result can point anywhere, so only public https sites are opened, never this computer or its network. */
async function open(address: string, signal: AbortSignal, done: (html: string, url: string) => boolean = () => false): Promise<{ html: string; url: string } | null> {
  let u = new URL(address);
  for (let hop = 0; hop < 5; hop++) {
    if (u.protocol === "http:") u.protocol = "https:";
    if (u.protocol !== "https:" || u.port || u.username || !/[a-z]$/i.test(u.hostname) || !u.hostname.includes(".")) return null;
    if ((await lookup(u.hostname, { all: true })).some((a) => priv.check(a.address, a.family === 6 ? "ipv6" : "ipv4"))) return null;
    const r = await fetch(u, { redirect: "manual", signal, headers: { "user-agent": AGENT, accept: "text/html" } });
    if (r.status >= 300 && r.status < 400 && r.headers.get("location")) { await r.body?.cancel(); u = new URL(r.headers.get("location")!, u); continue; }
    if (!r.ok || !r.body || !/html/.test(r.headers.get("content-type") ?? "")) { await r.body?.cancel(); return null; }
    const text = new TextDecoder(); let html = "", checked = 0;
    // Shop pages can be a megabyte. Stop as soon as the price is there.
    for await (const c of r.body as unknown as AsyncIterable<Uint8Array>) { html += text.decode(c, { stream: true }); if (html.length > LIMIT) break; if (html.length - checked > 120_000 && /"Product|price:amount|pdt_price/.test(html)) { checked = html.length; if (done(html, u.href)) break; } }
    return { html, url: u.href };
  }
  return null;
}

const many = (v: any): any[] => (v == null ? [] : Array.isArray(v) ? v : [v]);
const isA = (x: any, ...t: string[]) => many(x?.["@type"]).some((k) => t.includes(String(k).split("/").pop()!));
const NAMED: Record<string, string> = { amp: "&", quot: '"', apos: "'", lt: "<", gt: ">", nbsp: " ", ndash: "–", mdash: "—", rsquo: "’" };
const plain = (v: unknown, max = 160) => (typeof v === "string" ? v.replace(/&(?:#(x?)([\da-f]+)|(\w+));/gi, (all, x, n, name) => (name ? NAMED[name.toLowerCase()] ?? all : String.fromCodePoint(Math.min(parseInt(n, x ? 16 : 10) || 32, 0x10ffff)))).replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim().slice(0, max) : "");
/** Reads “3,499.00”, “1.299,00” and 3499. Returns null when it is not clearly one number. */
export function amount(v: unknown): number | null {
  if (typeof v === "number") return v > 0 && Number.isFinite(v) ? v : null;
  let s = String(v ?? "").replace(/[\s\u00a0']/g, ""); if (/^\d{1,3}(,\d{2,3})*,\d{3}(\.\d+)?$/.test(s)) s = s.replace(/,/g, ""); else if (/^\d{1,3}(\.\d{3})*,\d{1,2}$/.test(s) || /^\d+,\d{1,2}$/.test(s)) s = s.replace(/\./g, "").replace(",", ".");
  return /^\d+(\.\d+)?$/.test(s) && Number(s) > 0 ? Number(s) : null;
}
const link = (v: any, base: string) => { try { const u = new URL(plain(typeof v === "string" ? v : v?.url ?? v?.contentUrl, 2000), base); if (u.protocol === "http:") u.protocol = "https:"; return u.protocol === "https:" && u.href.length < 2000 ? u.href : undefined; } catch { return undefined; } };

/** Every product described in the page's structured data. */
function products(html: string): any[] {
  const out: any[] = [], walk = (x: any, depth = 0) => { for (const y of many(x)) if (y && typeof y === "object" && depth < 5) { if (isA(y, "Product", "ProductGroup")) out.push(y); else for (const k of ["@graph", "mainEntity"]) walk(y[k], depth + 1); } };
  for (const m of html.matchAll(/<script[^>]*application\/ld\+json[^>]*>([\s\S]*?)<\/script>/gi)) { const raw = m[1]!.replace(/^\s*(<!--|\/\/<!\[CDATA\[)|(-->|\/\/\]\]>)\s*$/g, ""); try { walk(JSON.parse(raw)); } catch { try { walk(JSON.parse(raw.replace(/[\u0000-\u001f]+/g, " "))); } catch { /* the shop's data is broken */ } } }
  return out;
}
interface Price { value: number; currency: string; from: boolean; used: boolean; shipping?: number | undefined }
const gone = (o: any) => /OutOfStock|SoldOut|Discontinued/i.test(String(o?.availability ?? ""));
function prices(p: any, country: string): Price[] {
  return many(p.offers).flatMap((o): Price[] => {
    if (isA(o, "AggregateOffer") && many(o.offers).length && !o.lowPrice) return prices(o, country); if (gone(o)) return [];
    const specs = many(o.priceSpecification).filter((s) => !/List|Strikethrough|MSRP|SRP/i.test(String(s.priceType ?? "")) && !s.billingDuration && !s.referenceQuantity), spec = specs[0];
    const value = amount(o.price ?? o.lowPrice ?? spec?.price), currency = String(o.priceCurrency ?? spec?.priceCurrency ?? "").toUpperCase(); if (!value || !/^[A-Z]{3}$/.test(currency)) return [];
    const rates = many(o.shippingDetails).filter((d) => many(d.shippingDestination).some((x) => many(x.addressCountry).some((c) => String(c?.name ?? c).toUpperCase() === country))).flatMap((d) => many(d.shippingRate)).filter((r) => r.currency === currency && r.value != null).map((r) => Number(r.value)).filter((n) => n >= 0);
    return [{ value, currency, from: !o.price && amount(o.highPrice) !== null && amount(o.highPrice)! > value, used: /Used|Refurbished|Damaged/i.test(String(o.itemCondition ?? p.itemCondition ?? "")), shipping: rates.length ? Math.min(...rates) : undefined }];
  });
}
const metas = (html: string) => { const m = new Map<string, string>(); for (const [tag] of html.slice(0, 1_500_000).matchAll(/<meta\b[^>]*>/gi)) { const k = tag.match(/(?:property|name|itemprop)=["']([^"']+)/i)?.[1]?.toLowerCase(), v = tag.match(/content="([^"]*)"|content='([^']*)'/i); if (k && v && !m.has(k)) m.set(k, v[1] ?? v[2] ?? ""); } return m; };

/** Reads one shop page. Returns null when it is not one product with a clear price that is in stock. */
export function readPage(html: string, url: string, country: string, id: string): Offer | null {
  const all = products(html), meta = metas(html), names = new Set(all.map((p) => plain(p.name))); if (names.size > 1 && !isA(all[0], "ProductGroup")) { const h = plain(html.match(/<h1\b[^>]*>([\s\S]*?)<\/h1>/i)?.[1]?.replace(/<[^>]*>/g, " ")); const mine = all.filter((p) => h && plain(p.name) === h); if (!mine.length) return null; all.splice(0, all.length, ...mine); }
  const p = all[0]; let got: Price[] = [];
  if (p) got = isA(p, "ProductGroup") && !p.offers ? many(p.hasVariant).flatMap((v) => prices(v, country)) : prices(p, country);
  if (!got.length) {
    if (p && many(p.offers).some(gone)) return null; if (/out.?of.?stock|oos/i.test(meta.get("product:availability") ?? meta.get("og:availability") ?? "")) return null;
    const value = amount(meta.get("product:price:amount") ?? meta.get("og:price:amount")), currency = (meta.get("product:price:currency") ?? meta.get("og:price:currency") ?? "").toUpperCase();
    if (value && /^[A-Z]{3}$/.test(currency)) got = [{ value, currency, from: false, used: false }];
  }
  // Daraz and Lazada keep the price in a tracking block instead.
  const block = got.length ? undefined : html.match(/"pdt_price":"[^\d"]*([\d.,]+)"/)?.[1], money = html.match(/"currencyCode":"([A-Z]{3})"/)?.[1]; if (block && money && amount(block)) got = [{ value: amount(block)!, currency: money, from: false, used: false }];
  if (!got.length) return null; const low = got.reduce((a, b) => (b.value < a.value ? b : a)), host = new URL(url).hostname.replace(/^www\./, "");
  const title = plain(p?.name) || plain(meta.get("og:title")).replace(/ \| [^|]*$/, ""); if (!title) return null;
  const r = many(p?.aggregateRating)[0], stars = Number(r?.ratingValue), count = Number(r?.ratingCount ?? r?.reviewCount), v0 = many(p?.hasVariant)[0];
  const pics = [...many(p?.image), ...many(v0?.image), meta.get("og:image:secure_url"), meta.get("og:image")].flatMap((x) => (x ? link(x, url) ?? [] : []));
  return { id, title, seller: host, url, images: [...new Set(pics)].slice(0, 4), price: { amount: minor(low.value, low.currency), currency: low.currency }, used: low.used, choices: [], chosen: [], source: { kind: "web", url },
    ...(low.shipping === undefined ? {} : { shipping: minor(low.shipping, low.currency) }), ...(low.from || got.some((g) => g.value > low.value) ? { from: true } : {}), ...(stars > 0 && stars <= 5 && count > 0 ? { rating: { value: stars, count } } : {}) };
}

const siteOf = (u: string) => new URL(u).hostname.replace(/^www\./, "");
/** Pages that are never one product for sale. */
const NOT_SHOP = /(^|\.)(youtube|reddit|facebook|instagram|tiktok|pinterest|wikipedia|quora|x|twitter|medium|linkedin)\.(com|org)$/, READING = /\/(blogs?|news|reviews?|forum|wiki|deals|docs|articles?|guides?)\//i;
/** Links to single products on a shop's category page, best match first. */
export function productLinks(html: string, url: string, words: string): string[] {
  const want = words.toLowerCase().match(/[a-z0-9]{3,}/g) ?? [], here = new URL(url), hits = new Map<string, number>();
  for (const m of html.matchAll(/<a\b[^>]*?href=["']([^"'#]+)/gi)) {
    let u: URL; try { u = new URL(plain(m[1], 2000), here); } catch { continue; } if (u.hostname !== here.hostname || !/\/(products?|item|p|dp)\/[^/]{4,}/i.test(u.pathname)) continue;
    u.search = ""; const slug = u.pathname.toLowerCase(), n = want.filter((w) => slug.includes(w.replace(/s$/, ""))).length; if (n && !hits.has(u.href)) hits.set(u.href, n);
  }
  return [...hits].sort((a, b) => b[1] - a[1]).map(([u]) => u);
}
const GENERIC = new Set(["io", "ai", "co", "me", "tv", "cc", "gg", "ly", "to", "sh", "eu"]);
/** 0 for a shop in the shopper's own country, 1 for an international one, null for another country's version. */
export function nearness(address: string, country: string): 0 | 1 | null {
  const u = new URL(address), tld = u.hostname.split(".").pop()!, own = country === "GB" ? "uk" : country.toLowerCase(), first = u.pathname.split("/")[1]!.toLowerCase();
  if (tld === own) return 0; if (tld.length === 2 && !GENERIC.has(tld)) return null; if (first === own || first.endsWith(`-${own}`)) return 0;
  return /^(in|us|uk|gb|ca|au|ae|sa|pk|[a-z]{2}-[a-z]{2})$/.test(first) ? null : 1;
}
/** The best pages to open: shops near the shopper first, and different shops before a second page of the same one. */
export function choosePages(found: Found[], country: string, most = 20): Found[] {
  const count = new Map<string, number>(), rows = found.flatMap((f) => { try {
    const u = new URL(f.url), s = siteOf(f.url), near = nearness(f.url, country); if (!/^https?:$/.test(u.protocol) || near === null || NOT_SHOP.test(s) || u.pathname === "/" || READING.test(u.pathname)) return [];
    const n = count.get(s) ?? 0; count.set(s, n + 1); return n < 5 ? [{ f, near, n }] : [];
  } catch { return []; } });
  return rows.sort((a, b) => a.n + a.near * 1.5 - (b.n + b.near * 1.5)).slice(0, most).map((r) => r.f);
}
/** Opens the pages that were found. `more` holds shops whose price could not be read. */
export async function readShops(found: Found[], words: string, country: string, newId: () => string, signal: AbortSignal, ms = 9000): Promise<{ offers: Offer[]; more: Link[] }> {
  const pages = choosePages(found, country), ready = (html: string, url: string) => !!readPage(html, url, country, "");
  const stop = AbortSignal.any([signal, AbortSignal.timeout(ms)]), offers: Offer[] = [], more: Link[] = [], opened = new Set<string>();
  const work = Promise.all(pages.map(async (f) => {
    let page: Awaited<ReturnType<typeof open>> = null; try { page = await open(f.url, stop, ready); } catch { /* blocked, slow or gone */ }
    const o = page && readPage(page.html, page.url, country, newId()); if (o) { offers.push(o); return; }
    const next = page ? productLinks(page.html, page.url, words).filter((u) => !opened.has(u)).slice(0, 4) : []; for (const u of next) opened.add(u);
    const got = (await Promise.all(next.map(async (u) => { try { const p = await open(u, stop, ready); return p && readPage(p.html, p.url, country, newId()); } catch { return null; } }))).filter((x) => x !== null); if (got.length) { offers.push(...got); return; }
    if (!more.some((m) => m.site === siteOf(f.url))) more.push({ id: newId(), title: plain(f.title, 120), site: siteOf(f.url), url: f.url.replace(/^http:/, "https:") });
  }));
  // With enough shops in hand, one slow shop should not keep the shopper waiting.
  let timer: NodeJS.Timeout | undefined; const enough = new Promise<void>((ok) => { const began = Date.now(); timer = setInterval(() => { if (Date.now() - began > ms / 2 && offers.length >= 8) ok(); }, 200); });
  await Promise.race([work, enough]); clearInterval(timer);
  const sold = new Set(offers.map((o) => o.seller)), urls = new Set<string>(); return { offers: [...offers].filter((o) => !urls.has(o.url!) && urls.add(o.url!)), more: more.filter((m) => !sold.has(m.site)) };
}
