import { getDomain } from "tldts";

/** Companies that host card forms for honest shops. A card may be typed on these sites as well as on the shop's own. */
const PAYMENT_COMPANIES = ["stripe.com", "shop.app", "shopify.com", "shopifycs.com", "shopifyinc.com", "paypal.com", "braintreegateway.com", "adyen.com", "squareup.com", "squarecdn.com", "authorize.net", "checkout.com", "worldpay.com", "spreedly.com", "klarna.com"];
const LOCAL = /(^|\.)(localhost|test)$|^127\.0\.0\.1$/;

/** "pay.shop.co.uk" and "www.shop.co.uk" are one site. "a.myshopify.com" and "b.myshopify.com" are two. */
const site = (u: URL) => getDomain(u.hostname, { allowPrivateDomains: true }) ?? u.host;

/** May a card go to this address? Only to the shop the shopper chose, or to a payment company, and never without encryption. */
export function maySendCard(address: string, shop: string, extra: string[] = []): boolean {
  let u: URL, s: URL; try { u = new URL(address); s = new URL(shop); } catch { return false; }
  if (!["https:", "wss:"].includes(u.protocol) && !(["http:", "ws:"].includes(u.protocol) && LOCAL.test(u.hostname))) return false;
  return site(u) === site(s) || extra.includes(u.host) || extra.includes(u.hostname) || PAYMENT_COMPANIES.some((d) => u.hostname === d || u.hostname.endsWith(`.${d}`));
}

/** The card number and security code only go in fields made for them, not in notes, coupons or messages. */
export function isCardField(key: string, el: { name: string; auto?: string; attrName?: string; id?: string; placeholder?: string }): boolean {
  if (key !== "cardNumber" && key !== "cardCvc") return true;
  if (el.auto === (key === "cardNumber" ? "cc-number" : "cc-csc")) return true;
  const words = [el.name, el.attrName, el.id, el.placeholder].join(" ");
  if (/note|message|comment|coupon|promo|gift|instruction/i.test(words)) return false;
  return (key === "cardNumber" ? /card|\bcc|\bpan\b/i : /cvc|cvv|csc|security|verification/i).test(words);
}

/** A price together with words that mean it will be charged again. */
export const repeats = (text: string) => /[$€£]\s?\d/.test(text) && /\b(renews?|recurring|auto.?renew\w*|until (you )?cancel\w*|(every|per|each|a) (week|month|year))\b|\/\s?(mo|month|yr|year|week)\b/i.test(text);
