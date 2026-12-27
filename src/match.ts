import type { El, Target } from "./types.ts";

export const norm = (s = "") => s.toLowerCase().replace(/[-'’]/g, "").replace(/\d+([.,]\d+)*/g, "#").replace(/[^a-z#]+/g, " ").trim();
export function similarity(a: string, b: string): number {
  const x = norm(a), y = norm(b);
  if (x === y) return x ? 1 : 0;
  const p = new Set(x.split(" ")), q = new Set(y.split(" "));
  const both = [...p].filter((w) => w && q.has(w)).length;
  return both / new Set([...p, ...q]).size;
}

const WEIGHTS = { name: 5, auto: 3, attrName: 2, id: 1, placeholder: 1, section: 1, type: 1, frame: 1 } as const;

/** 0 to 1: how much of what we remember is still true of this element. */
export function score(t: Target, el: Target): number {
  if (t.role !== el.role) return 0;
  let got = 0, max = 0;
  for (const [k, w] of Object.entries(WEIGHTS) as [keyof typeof WEIGHTS, number][]) {
    if (!t[k]) continue;
    max += w;
    if (k === "name" || k === "section") got += w * similarity(t[k]!, el[k] ?? "");
    else if (t[k] === el[k]) got += w;
  }
  return got / max;
}

const TAKES_WORDS_SERIOUSLY = new Set(["button", "link", "text", "radio", "option"]);

/** Finds the element, or returns null when nothing is close enough or two are equally close. Never guesses. */
export function find(targets: Target[], els: El[], min = 0.5): El | null {
  let best: El | null = null, top = 0, second = 0;
  for (const el of els) {
    if (el.disabled) continue;
    let s = 0;
    for (const t of targets) {
      // A button is what it says. A matching id with different words is a different button.
      if (TAKES_WORDS_SERIOUSLY.has(t.role) && similarity(t.name, el.name) < 0.6) continue;
      s = Math.max(s, score(t, el));
    }
    if (s > top) { second = top; top = s; best = el; } else if (s > second) second = s;
  }
  return best && top >= min && top - second >= 0.05 ? best : null;
}

export function toTarget(el: El): Target {
  const t: Target = { role: el.role, name: el.name, frame: el.frame };
  for (const k of ["section", "type", "auto", "attrName", "id", "placeholder"] as const) if (el[k]) t[k] = el[k];
  return t;
}
