import type { ElementHandle, Frame, Page } from "playwright-core";
import type { El, Line, Shopper, Snapshot } from "./types.ts";
import { norm } from "./match.ts";

type RawEl = Omit<El, "frame" | "frameIndex">;
interface Raw { els: RawEl[]; lines: Line[]; alerts: string[] }

/** Runs inside the page. Lists what a person could see and use, going through open shadow roots. */
function collect(id: number): Raw {
  const w = window as unknown as { __seen?: Record<number, Element[]> };
  const store = (w.__seen ??= {}); delete store[id - 6];
  const nodes: Element[] = (store[id] = []);
  const els: RawEl[] = [], lines: Line[] = [], alerts: string[] = [];
  const clean = (s: string | null | undefined) => (s ?? "").replace(/\s+/g, " ").trim();
  const money = /[$€£]\s?\d/;
  let section = "";
  const visible = (e: Element) => { const s = getComputedStyle(e); return s.display !== "none" && s.visibility !== "hidden" && e.getAttribute("aria-hidden") !== "true" && !(e as HTMLElement).inert; };
  const nameOf = (e: Element): string => {
    const root = e.getRootNode() as Document | ShadowRoot, by = e.getAttribute("aria-labelledby");
    if (e.getAttribute("aria-label")) return clean(e.getAttribute("aria-label"));
    if (by) return clean(by.split(/\s+/).map((i) => root.getElementById(i)?.textContent).join(" "));
    const labels = (e as HTMLInputElement).labels;
    if (labels?.length) return clean([...labels].map((l) => l.textContent).join(" "));
    if (e.matches("input,select,textarea")) return clean(e.getAttribute("placeholder") ?? e.getAttribute("title"));
    return clean((e as HTMLElement).innerText ?? e.textContent) || clean(e.getAttribute("title"));
  };
  const roleOf = (e: Element): string | null => {
    const r = e.getAttribute("role");
    if (r && ["button", "link", "radio", "checkbox", "combobox", "option", "textbox", "switch", "tab", "menuitem"].includes(r)) return r;
    if (e.matches("button,input[type=submit],input[type=button],summary")) return "button";
    if (e.matches("a[href]")) return "link";
    if (e.matches("select")) return "select";
    if (e.matches("input[type=checkbox]")) return "checkbox";
    if (e.matches("input[type=radio]")) return "radio";
    if (e.matches("input:not([type=hidden]),textarea")) return "textbox";
    return null;
  };
  const add = (e: Element, o: Partial<RawEl> & { role: string; name: string }) => {
    const ref = nodes.push(e) - 1; els.push({ ref, label: o.name, section, ...o }); lines.push({ ref }); };
  const walk = (n: Node) => {
    if (n.nodeType === 3) {
      const t = clean(n.textContent); if (!t) return;
      if (money.test(t)) {
        // "$24.00" means little alone: climb until there are words beside it.
        let box = n.parentElement!; while (!/[a-z]/i.test(box.textContent ?? "") && box.parentElement && clean(box.parentElement.textContent).length < 80) box = box.parentElement;
        const last = lines[lines.length - 1]; if (last && "text" in last && clean(box.textContent).startsWith(last.text)) lines.pop();
        add(box, { role: "text", name: clean(box.textContent) }); return;
      }
      lines.push({ text: t }); return;
    }
    if (n.nodeType !== 1) return;
    const e = n as HTMLElement;
    if (e.matches("script,style,noscript,template,svg,option") || !visible(e)) return;
    const role = roleOf(e);
    if (role) {
      if (!e.getClientRects().length && role !== "radio" && role !== "checkbox") return;
      const i = e as HTMLInputElement, a = (k: string) => e.getAttribute(k) || undefined;
      add(e, { role, name: nameOf(e), type: role === "textbox" ? i.type : undefined, auto: a("autocomplete"), attrName: a("name"), id: a("id"), placeholder: a("placeholder"),
        disabled: i.disabled || a("aria-disabled") === "true" || undefined, required: i.required || a("aria-required") === "true" || undefined,
        filled: role === "textbox" || role === "select" ? !!i.value : undefined,
        checked: role === "radio" || role === "checkbox" ? i.checked || a("aria-checked") === "true" : undefined,
        options: role === "select" ? [...(e as unknown as HTMLSelectElement).options].map((x) => clean(x.text)) : undefined });
      return;
    }
    if (e.matches("label") && e.querySelector("input")) { e.querySelectorAll("input").forEach(walk); return; }
    if (/^H[1-6]$/.test(e.tagName)) { section = clean(e.textContent); lines.push({ text: `# ${section}` }); return; }
    if (e.getAttribute("role") === "alert") { const t = clean(e.textContent); if (t) alerts.push(t); }
    const before = section;
    (e.shadowRoot ?? e).childNodes.forEach(walk);
    if (e.matches("section,dialog,[role=dialog],aside")) section = before;
  };
  if (document.body) walk(document.body);
  return { els, lines, alerts };
}

export class View {
  private n = 0;
  private frames = new Map<number, Frame[]>();
  readonly page: Page;
  constructor(page: Page) { this.page = page; }

  async snapshot(): Promise<Snapshot> {
    for (let tries = 0; ; tries++) {
      try { return await this.read(); }
      catch (e) { if (tries > 20) throw e; await this.page.waitForTimeout(80); } // the page was navigating
    }
  }
  private async read(): Promise<Snapshot> {
    const id = ++this.n, frames = this.page.frames(), out: Snapshot = { id, els: [], lines: [], alerts: [], signature: "" };
    this.frames.set(id, frames); this.frames.delete(id - 6);
    for (const [frameIndex, f] of frames.entries()) {
      if (f !== this.page.mainFrame()) { const box = await (await f.frameElement()).boundingBox(); if (!box || box.width < 30 || box.height < 20) continue; }
      const raw = await f.evaluate(collect, id), base = frameIndex * 1000;
      for (const e of raw.els) out.els.push({ ...e, ref: e.ref + base, frameIndex, frame: frameIndex ? "child" : "main" });
      for (const l of raw.lines) out.lines.push("ref" in l ? { ref: l.ref + base } : l);
      out.alerts.push(...raw.alerts);
    }
    out.signature = JSON.stringify([out.els.map((e) => [e.role, e.name, e.section, e.disabled, e.checked]), out.lines.filter((l) => "text" in l)]);
    return out;
  }
  /** Addresses of the page an element is on: its own frame first, then every frame around it. */
  addresses(s: Snapshot, el: El): string[] {
    const out: string[] = []; for (let f: Frame | null = this.frames.get(s.id)![el.frameIndex]!; f; f = f.parentFrame()) if (!f.url().startsWith("about:")) out.push(f.url());
    return out;
  }
  async handle(s: Snapshot, el: El): Promise<ElementHandle<HTMLElement>> {
    const h = await this.frames.get(s.id)![el.frameIndex]!.evaluateHandle(([i, r]) =>
      (window as unknown as { __seen: Record<number, Element[]> }).__seen[i!]![r!]!, [s.id, el.ref % 1000]);
    return h.asElement() as ElementHandle<HTMLElement>;
  }
}

/** The page as the model sees it. Anything the shopper typed is replaced with its key name. */
export function render(s: Snapshot, shopper: Shopper): string {
  const secrets = Object.entries(shopper).filter(([, v]) => v.length > 1).sort((a, b) => b[1].length - a[1].length);
  const hide = (t: string) => secrets.reduce((x, [k, v]) => x.replaceAll(v, `{{${k}}}`), t);
  const by = new Map(s.els.map((e) => [e.ref, e])), out: string[] = [];
  for (const l of s.lines) {
    if ("text" in l) { out.push(hide(l.text)); continue; }
    const e = by.get(l.ref)!, choice = e.role === "option" || e.role === "radio";
    const flags = [e.frame === "child" && "in iframe", e.required && "required", e.disabled && "disabled", e.filled === true && "filled", e.filled === false && "empty", e.checked && "selected",
      e.options && `options: ${e.options.slice(0, 15).join(" | ")}`].filter(Boolean);
    out.push(`[${e.ref}] ${e.role} "${choice ? e.label : hide(e.label)}"${flags.length ? ` (${flags.join(", ")})` : ""}`);
  }
  return out.join("\n");
}

export const money = (text: string): number | null => { const m = text.replace(/,/g, "").match(/[$€£]\s?(\d+(?:\.\d+)?)(?!.*[$€£]\s?\d)/); return m ? Number(m[1]) : null; };
export const same = (a: string, b: string) => norm(a) === norm(b) && a.replace(/\D/g, "") === b.replace(/\D/g, "");
