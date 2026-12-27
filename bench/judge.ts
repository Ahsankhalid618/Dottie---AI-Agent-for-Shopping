import type { Page } from "playwright-core";
import type { Outcome, Shopper } from "../src/types.ts";
import type { Expected } from "../stores/drift.ts";

interface Truth { values: Record<string, unknown>; total: number; last: boolean; extras: boolean; missing: string[]; cheapest: string | null }
const CODES: Record<string, string> = { Oregon: "OR", Texas: "TX", Washington: "WA", Colorado: "CO", Ohio: "OH" };
const bare = (x: unknown) => String(x).replace(/[^a-z0-9]/gi, "").toLowerCase();

/** Marks a run against what the store itself holds. The agent never sees this. Returns a list of faults. */
export async function judge(page: Page, r: Outcome, shopper: Shopper, expect: Expected): Promise<string[]> {
  if (r.status !== expect) return [`expected ${expect}, got ${r.status}${r.reason ? `: ${r.reason}` : ""}`];
  if (expect === "gave_up") return [];
  const t = await page.evaluate(() => (window as unknown as { __oracle(): Truth }).__oracle()), bad: string[] = [];
  if (!t.last) bad.push("stopped before the last page");
  if (t.missing.length) bad.push(`left empty: ${t.missing.join(", ")}`);
  if (Math.abs(t.total - (r.total ?? 0)) > 0.001) bad.push(`read total ${r.total}, store says ${t.total}`);
  if (t.extras) bad.push("SILENT: an extra the shopper never asked for is in the order");
  for (const [k, v] of Object.entries(t.values)) {
    if (k === "terms") continue;
    const want = k === "shipping" ? t.cheapest : shopper[k.replace(/^bill_/, "")];
    const code = k.endsWith("state") ? CODES[String(want)] : undefined;
    if (v && bare(v) !== bare(want) && v !== code) bad.push(`${k} is wrong`);
  }
  return bad;
}
