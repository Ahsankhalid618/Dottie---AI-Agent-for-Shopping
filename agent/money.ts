import type { Offer } from "./types.ts";

// Every shop sells in its own currency. The shopper sees one, so different shops can be compared.
type Rates = Record<string, number>;
let kept: { at: number; rates: Promise<Rates | null> } | undefined;
/** Today's exchange rates, asked for at most twice a day. Nothing about the shopper is sent. */
export function rates(): Promise<Rates | null> {
  if (!kept || Date.now() - kept.at > 432e5) {
    const mine = (kept = { at: Date.now(), rates: fetch("https://open.er-api.com/v6/latest/USD", { signal: AbortSignal.timeout(8000) }).then((r) => r.json()).then((r: any) => (r?.result === "success" ? (r.rates as Rates) : null)).catch(() => null) });
    void mine.rates.then((r) => { if (!r && kept === mine) kept = undefined; });
  }
  return kept.rates;
}
/** How many decimals shops count in (ISO 4217). Not taken from Intl, which says rupees have none and would be wrong by 100 times. */
const digits = (currency: string) => ("BIF CLP DJF GNF ISK JPY KMF KRW PYG RWF UGX VND XAF XOF".includes(currency) ? 0 : "BHD IQD JOD KWD LYD OMR TND".includes(currency) ? 3 : 2);
/** Currencies people write with cents. The others, such as rupees and yen, are shown in whole units. */
const CENTS = ["USD", "GBP", "EUR", "CAD", "AUD"];
/** Amounts are in the smallest unit: cents, or whole yen, which has no smaller one. */
export const minor = (value: number, currency: string) => Math.round(value * 10 ** digits(currency));
export function cash(n: number, currency: string): string {
  const show = (currencyDisplay: "narrowSymbol" | "symbol") => new Intl.NumberFormat("en-US", { style: "currency", currency, currencyDisplay, ...(CENTS.includes(currency) ? {} : { maximumFractionDigits: 0 }) }).format(n / 10 ** digits(currency)), short = show("narrowSymbol");
  return (/[$£¥]|kr/.test(short) ? show("symbol") : short).replace(/\u00a0/g, " ");
}

/** What the shopper sees for an offer: the shop's own amounts, or those amounts converted. */
export const seen = (o: Offer) => o.shown ?? { currency: o.price.currency, price: o.price.amount, shipping: o.shipping };
/** Adds converted amounts when the shop sells in another currency. Returns null when there is no rate, because it could not be compared. */
export function convert(o: Offer, currency: string, r: Rates | null): Offer | null {
  const { shown: _, ...plain } = o, from = o.price.currency; if (from === currency) return plain;
  if (!r?.[from] || !r[currency]) return null;
  const turn = (n: number) => { const v = (n / 10 ** digits(from) / r[from]!) * r[currency]!; return minor(CENTS.includes(currency) ? v : Math.round(v), currency); };
  return { ...plain, shown: { currency, price: turn(o.price.amount), shipping: o.shipping === undefined ? undefined : turn(o.shipping) } };
}
