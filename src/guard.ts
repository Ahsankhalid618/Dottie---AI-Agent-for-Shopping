import type { El } from "./types.ts";

const ORDER = /\b(place|submit|complete|confirm|finish|finalize)\b.*\b(order|purchase|payment)\b|\bpay now\b|^pay\b|\bconfirm (and|&) pay\b|\border now\b|\bone.?click\b/i;
const SAFE_AFTER_CARD = /\b(review|back|return|edit|close|dismiss|decline|no thanks|not now|maybe later)\b/i;

/**
 * Decides whether a click may happen. The same check runs for the model and for replay.
 *
 * A word list alone would miss an order button labelled "Continue". So once card details are on the
 * page the rule flips: every button is refused unless its label is known to be harmless.
 */
export function refuseClick(el: Pick<El, "role" | "label">, cardEntered: boolean): string | null {
  if (!["button", "link"].includes(el.role)) return null;
  const label = el.label.trim();
  if (ORDER.test(label)) return `"${label}" looks like it places the order`;
  if (cardEntered && !SAFE_AFTER_CARD.test(label)) return `card details are already entered, and "${label}" is not on the safe list`;
  return null;
}
