import type { Page } from "playwright-core";
import type { El, Plan, Shopper, Snapshot, Step, Target } from "./types.ts";
import { refuseClick } from "./guard.ts";
import { find, norm, similarity, toTarget } from "./match.ts";
import { stateForms } from "./states.ts";
import { money, same, View } from "./page.ts";
import { isCardField, maySendCard, repeats } from "./pay.ts";

/** A step could not be carried out as remembered. The reason is written for the model that will repair it. */
export class Miss extends Error {}

const equals = (label: string, key: string, value: string) => (key === "state" ? stateForms(value) : [value]).some((v) => same(label, v));
export const canPick = (e: El, key: string, value: string) => ["option", "radio", "button", "tab"].includes(e.role) && !e.disabled && equals(e.label, key, value);
export const pricedLines = (s: Snapshot) => [...new Set(s.els.filter((e) => e.role === "text").map((e) => norm(e.label)))];
export const pricedRadios = (els: El[]) => els.filter((e) => e.role === "radio" && !e.disabled && (money(e.label) !== null || /\bfree\b/i.test(e.label)));

/** Carries out single steps with plain code. Used by replay and by the model's tools alike. */
export class Driver {
  readonly view: View;
  readonly blocked: string[] = [];
  cardEntered = false;
  /** Places that tried to get the card and did not. */
  readonly refused = new Set<string>();
  readonly page: Page; readonly shopper: Shopper;
  private readonly shop: { url: string; payHosts?: string[]; protect?: boolean };
  constructor(page: Page, shopper: Shopper, shop: { url: string; payHosts?: string[]; protect?: boolean }) { this.page = page; this.shopper = shopper; this.shop = shop; this.view = new View(page); }

  private get protect() { return this.shop.protect !== false; }
  private trusted = (address: string) => maySendCard(address, this.shop.url, this.shop.payHosts);
  private refuse(address: string) { try { this.refused.add(new URL(address).hostname); } catch { this.refused.add(address.slice(0, 60)); } }

  /** Must run before the page opens, because a socket opened early could carry the card out later. */
  async guardSockets(): Promise<void> {
    if (this.protect) await this.page.context().routeWebSocket(/.*/, (ws) => {
      const server = ws.connectToServer(); ws.onMessage((m) => { if (this.cardEntered && !this.trusted(ws.url())) this.refuse(ws.url()); else server.send(m); });
    });
  }
  /** From the first card digit on, the page can only talk to the shop and to payment companies. Stops scripts that copy the card. */
  private async lockNetwork(): Promise<void> {
    if (!this.protect || this.cardEntered) return;
    await this.page.context().route("**/*", (r) => { const to = r.request().url(); if (this.trusted(to)) return r.fallback(); this.refuse(to); return r.abort(); });
  }
  private checkCard(s: Snapshot, el: El, key: string): void {
    if (!this.protect) return;
    const bad = this.view.addresses(s, el).find((a) => !this.trusted(a));
    if (bad) { this.refuse(bad); throw new Miss(`Refused for safety: this card field is on ${new URL(bad).hostname}, which is neither the shop nor a known payment company. Do not try it again. If the shop has no other way to pay, call give_up and name that address.`); }
    if (!isCardField(key, el)) throw new Miss(`Refused for safety: "${el.label}" is not a card field, so ${key} cannot go there.`);
  }

  value(key: string | undefined): string {
    const v = key && this.shopper[key];
    if (!v) throw new Miss(`There is no shopper value called "${key}"`);
    return v;
  }

  /** Waits until the page stops changing, or 2.5 seconds. */
  async settle(): Promise<Snapshot> {
    let s = await this.view.snapshot();
    for (let quiet = 0, n = 0; quiet < 3 && n < 25; n++) {
      await this.page.waitForTimeout(100);
      const t = await this.view.snapshot(); quiet = t.signature === s.signature ? quiet + 1 : 0; s = t;
    }
    return s;
  }

  async closePopup(popups: Target[], s: Snapshot): Promise<boolean> {
    for (const t of popups) {
      const el = find([t], s.els, 0.8);
      if (el && similarity(el.name, t.name) === 1) { try { await this.click(s, el); return true; } catch { /* it closed on its own */ } }
    }
    return false;
  }

  async click(s: Snapshot, el: El): Promise<Snapshot> {
    const no = refuseClick(el, this.cardEntered);
    if (no) { this.blocked.push(el.label); throw new Miss(`Click refused for safety: ${no}.`); }
    const h = await this.view.handle(s, el);
    try { await h.click({ timeout: 1500 }); }
    catch (e) { throw new Miss(/intercepts pointer/.test(String(e)) ? `"${el.label}" is covered by something else, probably a popup.` : `"${el.label}" could not be clicked.`); }
    for (let n = 0; n < 30; n++) {
      const t = await this.view.snapshot(), fresh = t.alerts.filter((a) => !s.alerts.includes(a));
      if (fresh.length) throw new Miss(`After clicking "${el.label}" the page complained: ${fresh.join("; ")}`);
      if (t.signature !== s.signature) return t;
      await this.page.waitForTimeout(80);
    }
    if (s.alerts.length) throw new Miss(`Clicking "${el.label}" changed nothing. The page still says: ${s.alerts.join("; ")}`);
    throw new Miss(`Clicking "${el.label}" changed nothing.`);
  }

  async fill(s: Snapshot, el: El, key: string): Promise<void> {
    const v = this.value(key); if (key.startsWith("card")) { this.checkCard(s, el, key); await this.lockNetwork(); }
    const h = await this.view.handle(s, el);
    if (el.role === "select") {
      const want = el.options?.find((o) => equals(o, key, v)); if (!want) throw new Miss(`"${el.label}" has no option for ${key}.`);
      await h.selectOption({ label: want }, { timeout: 1500 }).catch(() => { throw new Miss(`Could not choose ${key} in "${el.label}".`); });
    } else {
      if (el.role !== "textbox") throw new Miss(`"${el.label}" is a ${el.role}, not a text field.`);
      if (key.startsWith("card")) this.cardEntered = true;
      await h.fill(v, { timeout: 1500 }).catch(() => { throw new Miss(`Could not type into "${el.label}".`); });
      const got = await h.inputValue().catch(() => v), bare = (x: string) => x.replace(/[^a-z0-9]/gi, "").toLowerCase();
      if (bare(got) !== bare(v)) throw new Miss(`"${el.label}" did not keep the value for ${key}.`);
    }
    if (key.startsWith("card")) this.cardEntered = true;
  }

  async check(s: Snapshot, el: El, on = true): Promise<void> {
    const h = await this.view.handle(s, el); let failed = false;
    await h.setChecked(on, { timeout: 1500 }).catch(() => { failed = true; });
    // Some pages redraw on a tick, which looks like an error although it worked. Ask the new page.
    if (failed) { const now = await this.settle(); if (!!find([toTarget(el)], now.els)?.checked !== on) throw new Miss(`Could not change "${el.label}".`); }
  }

  /** Chooses the option that equals a shopper value, so a plan learned in Oregon also works in Texas. */
  async pick(s: Snapshot, key: string): Promise<void> {
    const el = s.els.find((e) => canPick(e, key, this.value(key))); if (!el) throw new Miss(`No visible option matches ${key}.`);
    await this.click(s, el);
  }

  async cheapest(s: Snapshot): Promise<void> {
    const all = pricedRadios(s.els); if (!all.length) throw new Miss("There are no priced options to choose from.");
    const best = all.reduce((a, b) => ((money(b.label) ?? 0) < (money(a.label) ?? 0) ? b : a));
    await this.check(s, best); await this.settle();
  }

  async perform(step: Step, s: Snapshot, el: El | null): Promise<void> {
    if (step.kind === "pick") return this.pick(s, step.key!);
    if (step.kind === "cheapest") return this.cheapest(s);
    if (step.kind === "fill") return this.fill(s, el!, step.key!);
    if (step.kind === "check" || step.kind === "uncheck") return this.check(s, el!, step.kind === "check");
    await this.click(s, el!);
  }

  /** Catches things slipped into the order. Without this, a pre-ticked extra under the price limit goes unnoticed. */
  checkLines(s: Snapshot, known: string[]): void {
    const extra = s.els.filter((e) => e.role === "text" && !known.includes(norm(e.label))).map((e) => e.label);
    if (extra.length) throw new Miss(`The order has a priced line the plan has never seen: ${extra.join("; ")}. If it is an optional extra, remove it and resume. If it cannot be avoided, such as tax, call finish.`);
  }

  /** Last checks before handing over. The order button is found, never pressed. */
  finalCheck(s: Snapshot, button: El, total: El): number {
    if (button.role !== "button" || button.disabled) throw new Miss(`"${button.label}" is not a usable button.`);
    const amount = money(total.label);
    if (amount === null || !/\btotal\b/i.test(total.label)) throw new Miss(`"${total.label}" is not the order total.`);
    const empty = s.els.filter((e) => e.required && (e.filled === false || e.checked === false)).map((e) => e.label);
    if (empty.length) throw new Miss(`Required fields are still empty: ${empty.join(", ")}`);
    if (this.shopper.cardNumber && !this.cardEntered) throw new Miss("Card details have not been entered yet, so this is not the last page.");
    const again = this.protect && s.els.find((e) => !(["radio", "checkbox", "option"].includes(e.role) && !e.checked) && repeats(e.label));
    if (again) throw new Miss(`This order starts a payment that repeats: "${again.label.slice(0, 160)}". Remove it if the page lets you. If not, call give_up.`);
    return amount;
  }
}

/** Joins a repair into the plan. `at` is where replay stopped, `resume` is the old step it continues from. */
export function mergeRepair(plan: Plan, at: number, resume: number, fresh: Step[], popups: Target[]): Plan {
  const old = plan.steps.slice(at, resume), clicks = (l: Step[]) => l.filter((x) => x.kind === "click");
  const pairs = new Map<Step, Step>(); let from = 0;
  const oc = clicks(old), nc = clicks(fresh);
  if (oc.length === nc.length) nc.forEach((n, i) => pairs.set(n, oc[i]!));
  else if (oc.length && nc.length) pairs.set(nc.at(-1)!, oc.at(-1)!);
  for (const n of fresh) if (n.kind !== "click") { const m = old.find((o) => o.kind === n.kind && o.key === n.key && ![...pairs.values()].includes(o)); if (m) pairs.set(n, m); }
  const out: Step[] = [], used = new Set(pairs.values());
  const flush = (to: number) => { for (; from < to; from++) if (!used.has(old[from]!)) out.push({ ...old[from]!, optional: true }); };
  for (const n of fresh) {
    const o = pairs.get(n);
    if (!o) { out.push({ ...n, optional: true }); continue; }
    flush(old.indexOf(o)); from = Math.max(from, old.indexOf(o) + 1);
    out.push({ ...o, targets: addTargets(o.targets, n.targets) });
  }
  flush(old.length);
  return { ...plan, steps: [...plan.steps.slice(0, at), ...out, ...plan.steps.slice(resume)], popups: addTargets(plan.popups, popups), repairs: plan.repairs + 1 };
}
export function addTargets(old: Target[], more: Target[]): Target[] {
  const seen = new Set(old.map((t) => JSON.stringify(t)));
  return [...old, ...more.filter((t) => !seen.has(JSON.stringify(t)))].slice(-5);
}
export { toTarget };
