import { randomUUID } from "node:crypto";
import type { Option, Where } from "./types.ts";

// Shopify's public catalog and checkout for shopping agents. Every request names a profile that says what the agent can do.
// This one is Shopify's own example. Set AGENT_PROFILE to your own hosted copy before real use.
const PROFILE = process.env.AGENT_PROFILE ?? "https://shopify.dev/ucp/agent-profiles/examples/2026-08-25/valid-with-capabilities.json";
const CATALOG = "https://catalog.shopify.com/api/ucp/mcp";

export class ShopError extends Error {}

async function call(url: string, name: string, args: Record<string, unknown>, meta: Record<string, unknown> = {}): Promise<any> {
  let r: Response;
  try {
    r = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, signal: AbortSignal.timeout(25_000), redirect: "error",
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: { meta: { "ucp-agent": { profile: PROFILE }, ...meta }, ...args } } }) });
  } catch { throw new ShopError("The shop did not answer in time."); }
  if (r.status === 429) throw new ShopError("Too many requests just now. Wait a minute and try again.");
  const body = await r.json().catch(() => null) as any, out = body?.result?.structuredContent;
  if (!out || body.result.isError) throw new ShopError(body?.result?.content?.[0]?.text ?? body?.error?.data ?? body?.error?.message ?? `The shop answered with an error (${r.status}).`);
  return out;
}

const context = (w: Where) => ({ address_country: w.country, currency: w.currency, ...(w.region ? { address_region: w.region } : {}), ...(w.zip ? { postal_code: w.zip } : {}) });
const shipsTo = (w: Where) => ({ country: w.country, ...(w.region ? { region: w.region } : {}), ...(w.zip ? { postal_code: w.zip } : {}) });

export interface Search { query: string; /** The same wish as someone would type it into Google. Only for web search. */ web?: string[] | undefined; minPrice?: number; maxPrice?: number; condition?: "new" | "secondhand"; /** Another country than the shopper's own. */ country?: string }
/** The catalog gives about ten products at a time, so this follows the cursor for a few pages. */
export async function searchCatalog(s: Search, w: Where, pages = 3): Promise<any[]> {
  const all = new Map<string, any>(); let cursor: string | undefined;
  for (let i = 0; i < pages; i++) {
    let r: any; try { r = await searchPage(s, w, cursor); } catch (e) { if (i) break; throw e; }
    for (const p of r.products ?? []) all.set(p.id, p);
    cursor = r.pagination?.cursor; if (!cursor || r.pagination.has_next_page === false) break;
  }
  return [...all.values()];
}
const searchPage = (s: Search, w: Where, cursor?: string) => call(CATALOG, "search_catalog", { catalog: {
  query: s.query, view: "compact", context: context(w), pagination: { limit: 25, ...(cursor ? { cursor } : {}) },
  filters: { available: true, ships_to: shipsTo(w), ...(s.condition ? { condition: [s.condition] } : {}),
    ...(s.minPrice || s.maxPrice ? { price: { ...(s.minPrice ? { min: s.minPrice } : {}), ...(s.maxPrice ? { max: s.maxPrice } : {}) } } : {}) },
} });

/** One product at one shop, with the shopper's size or colour chosen. It needs the product's id: with a variant's id the catalog ignores the choice. */
export const getProduct = async (productId: string, shopId: string, selected: Option[], w: Where): Promise<any> =>
  (await call(CATALOG, "get_product", { catalog: { id: productId, selected, view: "compact", context: context(w), filters: { shops: [shopId], ships_to: shipsTo(w) } } })).product;

/** Only real Shopify shop addresses, so a bad search result cannot point these calls somewhere else. */
export function shopEndpoint(domain: string): string {
  if (!/^[a-z0-9][a-z0-9-]*\.myshopify\.com$/.test(domain)) throw new ShopError("This shop has an address we do not trust.");
  return `https://${domain}/api/ucp/mcp`;
}
export const createCheckout = (domain: string, checkout: unknown) => call(shopEndpoint(domain), "create_checkout", { checkout });
export const updateCheckout = (domain: string, id: string, checkout: unknown) => call(shopEndpoint(domain), "update_checkout", { id, checkout });
export const getCheckout = (domain: string, id: string) => call(shopEndpoint(domain), "get_checkout", { id });
export const cancelCheckout = (domain: string, id: string) => call(shopEndpoint(domain), "cancel_checkout", { id }, { "idempotency-key": randomUUID() });
