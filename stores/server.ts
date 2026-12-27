import { createServer, type Server } from "node:http";
import { readFileSync } from "node:fs";
import { STORES, type Store } from "./catalog.ts";
import { DEV, HARD, HELDOUT } from "./drift.ts";

const clientJs = readFileSync(new URL("./client.js", import.meta.url), "utf8");
const css = (h: number) => `*{box-sizing:border-box}body,#app{font:16px/1.5 system-ui;margin:0;color:#1d2126}header{background:hsl(${h} 45% 28%);color:#fff;padding:14px 24px;font-weight:600}
section{max-width:560px;margin:20px auto;padding:20px 24px;border:1px solid #dde1e6;border-radius:8px}.shut{color:#6b7280;padding:4px 24px}.field{margin:12px 0}label,.lab{display:block}input:not([type=checkbox],[type=radio]),select,.combo{width:100%;padding:9px;font:inherit;border:1px solid #9aa3ad;border-radius:6px;background:#fff;text-align:left}
button{font:inherit;padding:9px 16px;margin:4px 8px 4px 0;border:1px solid #9aa3ad;border-radius:6px;background:#fff}.go{background:hsl(${h} 55% 32%);color:#fff}.go:disabled{opacity:.45}[aria-checked=true]{outline:3px solid hsl(${h} 60% 50%)}ul{list-style:none;margin:0;padding:6px;border:1px solid #9aa3ad;max-height:150px;overflow:auto}.err{color:#b42318;margin:4px 0}.tot{font-weight:700}
.veil{position:fixed;inset:0;background:#0008;display:grid;place-items:center}.pop{background:#fff;padding:24px;max-width:380px;border-radius:8px}.cookies{position:fixed;bottom:0;left:0;right:0;background:#1d2126;color:#fff;padding:12px 24px}.cookies button{color:#1d2126}.cardframe{border:0;width:100%;height:270px}.note{background:#fff4ce;margin:0;padding:10px 24px}`;

const cardHtml = `<!doctype html><title>Card</title><style>${css(260)}</style><div class="field"><label for=n>Card number</label><input id=n name=cardnumber autocomplete=cc-number></div>
<div class="field"><label for=e>Expiry (MM / YY)</label><input id=e name=exp autocomplete=cc-exp></div><div class="field"><label for=c>Security code</label><input id=c name=cvc autocomplete=cc-csc></div>
<script>const g=i=>document.getElementById(i).value;addEventListener("input",()=>parent.postMessage({card:{cardNumber:g("n"),cardExp:g("e"),cardCvc:g("c")}},"*"))</script>`;

export interface Running { url(store: string, drift?: string): string; orders(): number; close(): void;
  /** Where the card form lives. It plays the part of a payment company. */
  cardHost: string }

const listen = (s: Server, port: number) => new Promise<number>((ok, no) => {
  s.once("error", no); s.listen(port, "127.0.0.1", () => ok((s.address() as { port: number }).port)); });

/** Starts the shop and, on a second origin, the card form. Port 0 picks a free port. */
export async function startStores(port = 0): Promise<Running> {
  const runs = new Map<string, Store>(); let n = 0, orders = 0;
  const cards = createServer((_q, r) => { r.setHeader("content-type", "text/html"); r.end(cardHtml); });
  const cardPort = await listen(cards, port ? port + 1 : 0);
  const open = (store: string, drift?: string) => {
    const make = STORES[store]; if (!make) throw new Error(`No store called ${store}`);
    const s = make();
    if (drift) { const d = DEV[drift] ?? HELDOUT[drift] ?? HARD[drift]; if (!d) throw new Error(`No change called ${drift}`); d.apply(s); }
    const id = (++n).toString(36) + Math.random().toString(36).slice(2, 8); runs.set(id, s); return id;
  };
  const shop = createServer((q, r) => {
    const [, kind, id, extra] = new URL(q.url!, "http://x").pathname.split("/");
    if (kind === "order" && q.method === "POST") { orders++; r.end("{}"); return; }
    if (kind === "open") { try { r.writeHead(302, { location: `/shop/${open(id!, extra)}` }); } catch { r.writeHead(404); } r.end(); return; }
    const s = kind === "shop" && runs.get(id!);
    r.setHeader("content-type", "text/html; charset=utf-8");
    if (!s) { r.end(`<title>Demo stores</title><h1>Demo stores</h1>${Object.keys(STORES).map((k) => `<p><a href="/open/${k}">${k}</a></p>`).join("")}`); return; }
    r.end(`<!doctype html><html lang=en><meta charset=utf-8><title>${s.brand}</title><style>${css(s.hue)}</style><div id=app></div>
<script>window.__STORE=${JSON.stringify(s)};window.__RUN="${id}";window.__CARD="http://localhost:${cardPort}/"</script><script>${clientJs}</script></html>`);
  });
  const p = await listen(shop, port);
  return { url: (s, d) => `http://127.0.0.1:${p}/shop/${open(s, d)}`, orders: () => orders, cardHost: `localhost:${cardPort}`,
    close: () => { for (const s of [shop, cards]) { s.closeAllConnections(); s.close(); } } };
}

if (import.meta.main) { await startStores(4100); console.log("Demo stores: http://127.0.0.1:4100"); }
