export interface Option { name: string; label: string }
export interface Money { amount: number; currency: string } // amount is in cents
export interface Offer {
  id: string; title: string; /** Pictures to try, best first. Some shops list ones that no longer load. */ images: string[]; url?: string; seller: string;
  price: Money; listPrice?: number;
  /** Cheapest delivery in cents. Undefined means the shop did not say. */
  shipping?: number;
  /** The same amounts in the shopper's currency, when the shop sells in another one. Rough: the shop charges `price`. */
  shown?: { currency: string; price: number; shipping?: number | undefined };
  /** Set when the shopper asked about a country other than their own. */ country?: string;
  rating?: { value: number; count: number }; used: boolean; /** Other sizes or versions on the page cost more. */ from?: boolean;
  /** Everything the shopper can choose, and what this exact variant is. */
  choices: { name: string; labels: string[] }[]; chosen: Option[];
  source: { kind: "shopify"; domain: string; shopId: string; productId: string; variantId: string; buyUrl?: string } | { kind: "practice"; store: string } | { /** Any other shop. The shopper buys on its own page. */ kind: "web"; url: string };
}
/** A shop that seems to sell it, but whose price could not be read. */
export interface Link { id: string; title: string; site: string; url: string }
/** What the page shows. `rank` is decided by code, never by the model. */
export interface Ranked { offer: Offer; total: number; shippingKnown: boolean; best: boolean; /** The agent's own choice, shown large. */ pick?: boolean; warning?: string; reason?: string }
export interface Details {
  email: string; firstName: string; lastName: string; phone: string; line1: string; city: string; region: string; zip: string; country: string;
}
export interface Where { country: string; region?: string; zip?: string; currency: string }
export interface Prepared {
  id: string; seller: string; practice: boolean; /** False when the shop has to be filled in by hand. */ filled: boolean; currency: string;
  lines: { title: string; quantity: number; amount: number }[]; totals: { label: string; amount: number; final: boolean }[];
  /** Things the shopper should see before paying, such as an item they did not ask for. */
  problems: string[]; notes: string[]; payUrl?: string; screenshot?: string;
}
