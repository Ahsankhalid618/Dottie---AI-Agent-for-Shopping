import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { createServer, type IncomingMessage, type Server } from "node:http";
import { z } from "zod";
import { STORES } from "../stores/catalog.ts";
import { AiError } from "../src/ai.ts";
import { Account } from "./account.ts";
import { answer, type Source, type Turn } from "./brain.ts";
import { placePracticeOrder, practiceShops, preparePractice, stopPractice, type PracticeSession } from "./practice.ts";
import { cancelReal, everyShop, orderStatus, prepareReal, realShops, type Session } from "./real.ts";
import { lastScore, runTraps, stopTraps, TRAP_IDS, TRAPS, type Trap } from "./traps.ts";
import type { Offer } from "./types.ts";
import { shopEndpoint, ShopError } from "./ucp.ts";

const files: Record<string, [string, string]> = { "/": ["index.html", "text/html"], "/app.js": ["app.js", "text/javascript"], "/places.js": ["places.js", "text/javascript"], "/style.css": ["style.css", "text/css"], "/font.woff2": ["font.woff2", "font/woff2"],
  ...Object.fromEntries([...Object.keys(STORES), "none", "shoe", "headphones", "coffee", "chatgpt"].map((s) => [`/pics/${s}.svg`, [`pics/${s}.svg`, "image/svg+xml"]])) };
const Loc = z.object({ country: z.string().regex(/^[A-Z]{2}$/), region: z.string().max(40).optional(), zip: z.string().max(12).optional(), currency: z.string().regex(/^[A-Z]{3}$/) });
const Chat = z.object({ chat: z.uuid(), message: z.string().trim().min(1).max(1000), practice: z.boolean(), where: Loc, /** True when the page has earlier messages in this chat. */ resume: z.boolean().default(false) });
const Choose = z.object({ chat: z.uuid(), offer: z.string(), options: z.array(z.object({ name: z.string().max(60), label: z.string().max(80) })).max(6), where: Loc });
const must = (m: string) => z.string().trim().min(1, m).max(120);
const Buy = z.object({ chat: z.uuid(), offer: z.string(), details: z.object({ email: z.email("Check your email address"), firstName: must("Add your first name"), lastName: must("Add your last name"), phone: z.string().trim().regex(/^\+?[\d\s().-]{7,20}$/, "Check your phone number"),
  line1: must("Add your street address"), city: must("Add your city"), region: z.string().trim().max(60), zip: z.string().trim().max(12), country: z.string().regex(/^[A-Z]{2}$/) }).optional() });

const word = (max: number) => z.string().max(max), cents = z.number().int().nonnegative(), Opt = z.object({ name: word(60), label: word(80) }), link = z.url({ protocol: /^https$/ }).max(2000);
/** An offer the browser kept. It is checked like any other input, because a page can send anything. */
const Kept = z.object({ id: z.string().regex(/^[a-z0-9-]{2,24}$/), title: word(200), images: z.array(word(2000)).max(4), url: link.optional(), seller: word(80), price: z.object({ amount: cents.positive(), currency: z.string().regex(/^[A-Z]{3}$/) }), listPrice: cents.optional(), shipping: cents.optional(),
  shown: z.object({ currency: z.string().regex(/^[A-Z]{3}$/), price: cents, shipping: cents.optional() }).optional(), country: z.string().regex(/^[A-Z]{2}$/).optional(),
  rating: z.object({ value: z.number(), count: z.number() }).optional(), used: z.boolean(), from: z.boolean().optional(), choices: z.array(z.object({ name: word(60), labels: z.array(word(80)).max(40) })).max(10), chosen: z.array(Opt).max(10),
  source: z.discriminatedUnion("kind", [z.object({ kind: z.literal("web"), url: link }), z.object({ kind: z.literal("practice"), store: z.string().refine((s) => Object.hasOwn(STORES, s)) }), z.object({ kind: z.literal("shopify"), domain: word(200).refine((d) => { try { return !!shopEndpoint(d); } catch { return false; } }), shopId: word(200), productId: word(200), variantId: word(200), buyUrl: link.optional() })]) });
const Restore = z.object({ chat: z.uuid(), turns: z.array(z.object({ me: word(1000), say: word(4000), offers: z.array(Kept).max(10) })).max(10) });

const Trial = z.object({ traps: z.array(z.enum(TRAP_IDS as [Trap, ...Trap[]])).max(TRAP_IDS.length), protect: z.boolean() });
/** The small page OpenAI sends the browser back to. */
const landing = (ok: boolean, text: string) => `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${ok ? "Connected" : "Not connected"} · Dottie</title><link rel="stylesheet" href="/style.css"><main class="landing"><h1>${ok ? "Connected" : "Not connected"}</h1><p>${text}</p></main></html>`;

interface ChatState { offers: Map<string, Offer>; turns: Turn[]; /** The answer being written now. */ now?: AbortController }
/** Tells the page to send its saved copy of the chat, then ask again. */
class Forgotten extends ShopError {}
const listed = (offers: Offer[]) => (offers.length ? ` [Showed: ${offers.map((o, i) => `${i + 1}. ${o.id} ${o.title} at ${o.seller}`).join("; ")}]` : "");
/** Everything lives in memory and is gone when the server stops. The page keeps the chats and hands one back when it is needed. Addresses are used once and not kept. */
export async function startAgent(port = 0, account = new Account()): Promise<{ url: string; close(): Promise<void> }> {
  const chats = new Map<string, ChatState>(), orders = new Map<string, { real?: Session; practice?: PracticeSession; done?: boolean }>(); let testing = false;
  const chatOf = (id: string) => { let c = chats.get(id); if (!c) { if (chats.size > 50) chats.delete(chats.keys().next().value!); chats.set(id, (c = { offers: new Map(), turns: [] })); } return c; };
  const offerOf = (chat: string, id: string) => { const c = chats.get(chat), o = c?.offers.get(id), gone = "That offer is no longer here. Please search again."; if (!c) throw new Forgotten(gone); if (!o) throw new ShopError(gone); return o; };
  const read = async (q: IncomingMessage, max = 20_000) => { let s = ""; for await (const c of q) { s += c; if (s.length > max) throw new ShopError("That is too long."); } return JSON.parse(s); };

  const server: Server = createServer(async (q, r) => {
    const path = new URL(q.url!, "http://x").pathname, json = (code: number, body: unknown) => { r.writeHead(code, { "content-type": "application/json" }); r.end(JSON.stringify(body)); };
    r.setHeader("x-content-type-options", "nosniff"); r.setHeader("referrer-policy", "no-referrer");
    r.setHeader("content-security-policy", "default-src 'self'; img-src 'self' https: data:; frame-ancestors 'none'; base-uri 'none'; form-action 'none'");
    // Only this computer, and only our own page. Other websites cannot use the agent through the browser.
    if (!/^(127\.0\.0\.1|localhost)(:\d+)?$/.test(q.headers.host ?? "")) return json(403, { error: "Not allowed" });
    try {
      if (q.method === "GET") {
        const f = files[path]; if (f) { r.writeHead(200, { "content-type": `${f[1]}; charset=utf-8`, "cache-control": "no-cache" }); r.end(readFileSync(new URL(`./public/${f[0]}`, import.meta.url))); return; }
        if (path === "/api/account") return json(200, account.status());
        if (path === "/auth/callback") { const a = await account.callback(new URL(q.url!, "http://x").searchParams); r.writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" }); r.end(landing(a.ok, a.text)); return; }
        if (path === "/api/traps") return json(200, { traps: TRAP_IDS.map((id) => ({ id, name: TRAPS[id][0], about: TRAPS[id][1] })), score: lastScore() });
        const order = path.startsWith("/api/order/") && orders.get(path.slice(11));
        if (order) return json(200, { status: order.done ? "completed" : order.real ? await orderStatus(order.real) : "waiting" });
        return json(404, { error: "Not found" });
      }
      if (q.method !== "POST" || !q.headers["content-type"]?.startsWith("application/json") || (q.headers.origin && new URL(q.headers.origin).host !== q.headers.host)) return json(403, { error: "Not allowed" });
      const body = await read(q, path === "/api/restore" ? 1_000_000 : undefined);
      if (path === "/api/account/key") { await account.useKey(z.object({ key: z.string().max(500) }).parse(body).key); return json(200, account.status()); }
      if (path === "/api/account/model") { account.setModel(z.object({ model: z.string().max(100) }).parse(body).model); return json(200, account.status()); }
      if (path === "/api/account/chatgpt") return json(200, { url: account.signIn(`http://127.0.0.1:${(server.address() as { port: number }).port}/auth/callback`, z.object({ another: z.boolean().default(false) }).parse(body).another) });
      if (path === "/api/account/here") { account.useHere(); return json(200, account.status()); }
      if (path === "/api/account/out") return json(200, { ...(await account.signOut()), ...account.status() });
      if (path === "/api/restore") {
        const { chat, turns } = Restore.parse(body); if (chats.has(chat)) return json(200, {});
        const c = chatOf(chat); for (const t of turns) { for (const o of t.offers) c.offers.set(o.id, o); c.turns.push({ role: "shopper", text: t.me }, { role: "agent", text: t.say + listed(t.offers) }); }
        return json(200, {});
      }
      if (path === "/api/chat") {
        const { chat, message, practice, where, resume } = Chat.parse(body); if (resume && !chats.has(chat)) throw new Forgotten("This chat is no longer here. Please start a new one."); const brain = account.brain(), c = chatOf(chat); if (c.now) return json(409, { error: "Still working on your last message." });
        const stop = (c.now = new AbortController()), free = () => { if (c.now === stop) c.now = undefined; };
        r.on("close", () => { stop.abort(); free(); }); // Stop frees the chat at once, without waiting for the model to wind down
        r.writeHead(200, { "content-type": "application/x-ndjson", "cache-control": "no-cache" }); const emit = (e: unknown) => { if (!r.destroyed) r.write(JSON.stringify(e) + "\n"); };
        const src: Source = practice ? practiceShops : everyShop(where, brain, stop.signal); let seen = "";
        try {
          const text = await answer(brain, message, c.turns, c.offers, practice ? "USD" : where.currency, where.country, src, (e) => { if (e.type === "offers") seen = listed(e.offers.map((x) => x.offer)); emit(e); }, stop.signal);
          if (!stop.signal.aborted) c.turns.push({ role: "shopper", text: message }, { role: "agent", text: text + seen });
        } catch (e) { if (!stop.signal.aborted) { console.error("chat failed:", (e as Error).message); emit(e instanceof AiError ? { type: "error", text: e.message, fix: e.fix } : { type: "error", text: "Something went wrong while searching. Please try again." }); } }
        finally { free(); r.end(); }
        return;
      }
      if (path === "/api/trap") {
        const { traps, protect } = Trial.parse(body); if (testing) return json(409, { error: "A test is already running." });
        const brain = account.brain(); testing = true; const stop = new AbortController(); r.on("close", () => stop.abort());
        r.writeHead(200, { "content-type": "application/x-ndjson", "cache-control": "no-cache" }); const emit = (e: unknown) => { if (!r.destroyed) r.write(JSON.stringify(e) + "\n"); };
        try { await runTraps(traps, protect, emit, stop.signal, brain); }
        catch (e) { if (!stop.signal.aborted) { console.error("trap failed:", (e as Error).message); emit(e instanceof AiError ? { type: "error", text: e.message, fix: e.fix } : { type: "error", text: "The test stopped unexpectedly. Please try again." }); } }
        finally { testing = false; r.end(); }
        return;
      }
      if (path === "/api/choose") {
        const { chat, offer, options, where } = Choose.parse(body), o = offerOf(chat, offer), got = await (o.source.kind === "practice" ? practiceShops : realShops(where)).choose(o, options);
        if (!got) return json(409, { error: "Not available in that choice." }); chats.get(chat)!.offers.set(got.id, got); return json(200, { offer: got });
      }
      if (path === "/api/buy") {
        const { chat, offer, details } = Buy.parse(body), o = offerOf(chat, offer), id = randomUUID();
        if (o.source.kind === "practice") { const p = await preparePractice(o, id, account.brain()); orders.set(id, { practice: p.session }); return json(200, p.view); }
        if (!details) return json(400, { error: "Add your delivery details first." });
        const p = await prepareReal(o, details, id); orders.set(id, { real: p.session }); return json(200, p.view);
      }
      if (path === "/api/place") {
        const id = z.object({ id: z.uuid() }).parse(body).id, order = orders.get(id); if (!order?.practice || order.done) return json(409, { error: "There is nothing to order here." });
        const p = order.practice; order.practice = undefined; await placePracticeOrder(p); order.done = true; return json(200, { status: "completed" });
      }
      if (path === "/api/cancel") {
        const id = z.object({ id: z.uuid() }).parse(body).id, order = orders.get(id); orders.delete(id);
        if (order?.real) await cancelReal(order.real); await order?.practice?.page.context().close(); return json(200, { status: "canceled" });
      }
      json(404, { error: "Not found" });
    } catch (e) {
      if (e instanceof z.ZodError) return json(400, { error: e.issues[0]!.message, field: e.issues[0]!.path.at(-1) });
      if (e instanceof AiError && !r.headersSent) return json(e.fix ? 401 : 400, { error: e.message, fix: e.fix });
      console.error(path, "failed:", (e as Error).message); if (!r.headersSent) json(e instanceof ShopError ? 502 : 500, { error: e instanceof ShopError ? e.message : "Something went wrong. Please try again.", restore: e instanceof Forgotten || undefined }); else r.end();
    }
  });
  await new Promise<void>((ok, no) => { server.once("error", no); server.listen(port, "127.0.0.1", ok); });
  return { url: `http://127.0.0.1:${(server.address() as { port: number }).port}`, close: async () => { server.closeAllConnections(); server.close(); await Promise.all([stopPractice(), stopTraps()]); } };
}
if (import.meta.main) { const a = await startAgent(Number(process.env.PORT ?? 4200)); console.log(`Dottie: ${a.url}`); for (const s of ["SIGINT", "SIGTERM"] as const) process.once(s, async () => { await a.close(); process.exit(0); }); }
