import Anthropic from "@anthropic-ai/sdk";
import { z } from "zod";

// One way to ask a model to work with tools, whichever account pays for it.
export const HOSTS = { openai: "https://api.openai.com/v1", auth: "https://auth.openai.com", anthropic: "https://api.anthropic.com/v1" };

/** Whose AI does the thinking. `local` is the Claude Code of the person running this code, for development only. */
export type Brain = { kind: "claude"; key: string; model: string } | { kind: "openai"; key: string; model: string } | { kind: "chatgpt"; token: () => Promise<string>; model: string } | { kind: "local"; model: string };
/** A problem the shopper can fix: connect again, or look at their usage. */
export class AiError extends Error { fix: "connect" | "usage" | undefined; constructor(message: string, fix?: "connect" | "usage") { super(message); this.fix = fix; } }

interface Result { content: { type: "text"; text: string }[]; isError?: boolean }
export interface Tool { name: string; description: string; shape: z.ZodRawShape; run: (args: any) => Promise<Result>; /** Only reads, so several can run at the same time. */ reads: boolean }
/** Something the model may do. Its arguments are checked before `run` sees them. */
export const tool = <S extends z.ZodRawShape>(name: string, description: string, shape: S, run: (args: z.infer<z.ZodObject<S>>) => Promise<Result>, reads = false): Tool => ({ name, description, shape, run, reads });
export interface Job { brain: Brain; name: string; system: string; prompt: string; tools: Tool[]; effort: "low" | "medium" | "high"; turns: number; budget: number; signal?: AbortSignal | undefined; onTurn?: () => void; onText?: (t: string) => void }
export interface Done { text: string; problem?: string; turns: number; costUsd: number; inputTokens: number; outputTokens: number }

export const think = (j: Job): Promise<Done> => (j.brain.kind === "claude" ? claude(j, j.brain) : j.brain.kind === "local" ? import("./local.ts").then((l) => l.think(j)) : openai(j));
/** For the benchmarks: the key in ANTHROPIC_API_KEY, or else the developer's own Claude Code. */
export const devBrain = (model: string): Brain => (process.env.ANTHROPIC_API_KEY ? { kind: "claude", key: process.env.ANTHROPIC_API_KEY, model } : { kind: "local", model });

const REFUSED = { claude: "Your Claude API key was refused. Please connect again.", openai: "Your OpenAI API key was refused. Please connect again.", chatgpt: "ChatGPT needs you to sign in again." };
const SPENT = { claude: "Your Claude account has no credit left, or reached its limit. Check it in the Claude Console.", openai: "Your OpenAI account has no credit left, or reached its limit. Check it on the OpenAI platform.", chatgpt: "You reached a usage limit. Review your plan or this app's limit in ChatGPT settings." };

/** Enough to run a search. It is fast and cheap. */
export const SMALL = "claude-haiku-5-5";
/** Dollars for a million tokens: input, output, read from cache. Writing to the cache costs a quarter more than input. */
const PRICE: Record<string, [number, number, number]> = { "claude-opus-5-6": [4, 20, 0.2], "claude-sonnet-5-6": [2, 10, 0.1], "claude-haiku-5-5": [0.1, 0.5, 0.01] };
/** Only this key is ever used, never another sign-in on this computer. */
const anthropic = (key: string) => new Anthropic({ apiKey: key, authToken: null, baseURL: HOSTS.anthropic.replace(/\/v1$/, "") });

/** Turns a Claude error into plain words. Only the status goes to the log. */
function claudeTrouble(e: unknown): unknown {
  if (!(e instanceof Anthropic.APIError) || e instanceof Anthropic.APIUserAbortError) return e; console.error(`Claude error: ${e.status ?? "no answer"} ${e.type ?? ""}`);
  if (e.status === 401 || e.status === 403) return new AiError(REFUSED.claude, "connect");
  if (e.status === 402 || e.status === 429 || /credit balance|usage limit/i.test(e.message)) return new AiError(SPENT.claude, "usage"); // no credit left comes back as an ordinary 400
  if (e.status === 404) return new AiError("Your account cannot use this model. Choose another one.", "connect");
  return new AiError(!e.status || e.status >= 500 ? "Claude is not answering just now. Please try again in a minute." : "Claude refused the request. Please try again, or choose another model.");
}

/** Checks the arguments, runs one tool, and turns any problem into words for the model. */
async function use(t: Tool | undefined, args: () => unknown): Promise<{ text: string; bad: boolean }> {
  try { if (!t) throw new Error("There is no such tool."); const r = await t.run(z.object(t.shape).parse(args())); return { text: r.content.map((x) => x.text).join("\n"), bad: !!r.isError }; }
  catch (e) { return { text: e instanceof z.ZodError ? z.prettifyError(e) : (e as Error).message, bad: true }; }
}
/** Reading tools run side by side. Anything else goes one at a time, because several actions may touch the same page. */
async function each<C, R>(calls: C[], find: (c: C) => Tool | undefined, run: (c: C) => Promise<R>): Promise<R[]> {
  if (calls.every((c) => find(c)?.reads)) return Promise.all(calls.map(run)); const out: R[] = []; for (const c of calls) out.push(await run(c)); return out;
}
const parameters = (t: Tool) => { const { $schema: _, ...p } = z.toJSONSchema(z.object(t.shape), { io: "input" }); return p; };

/** Claude's Messages API. The conversation only ever grows, so Claude's thinking stays valid and earlier turns are read from the cache. */
async function claude(j: Job, b: Extract<Brain, { kind: "claude" }>): Promise<Done> {
  const out: Done = { text: "", turns: 0, costUsd: 0, inputTokens: 0, outputTokens: 0 }, client = anthropic(b.key), messages: Anthropic.Beta.BetaMessageParam[] = [{ role: "user", content: j.prompt }];
  const tools = j.tools.map((t): Anthropic.Beta.BetaTool => ({ name: t.name, description: t.description, input_schema: parameters(t) as Anthropic.Beta.BetaTool.InputSchema, eager_input_streaming: true })), byName = (c: { name: string }) => j.tools.find((t) => t.name === c.name);
  let broken = 0;
  while (out.turns < j.turns) {
    if (out.costUsd >= j.budget) { out.problem = "error_max_budget_usd"; return out; }
    out.turns++; j.onTurn?.(); let m: Anthropic.Beta.BetaMessage;
    try {
      const s = client.beta.messages.stream({ model: b.model, max_tokens: 16_000, system: j.system, messages, tools, thinking: { type: "adaptive" }, output_config: { effort: j.effort }, cache_control: { type: "ephemeral" },
        // If a safety check stops the chosen model, another Claude model answers inside the same request.
        ...(b.model === SMALL ? {} : { betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" as const }) }, { signal: j.signal });
      if (j.onText) s.on("text", j.onText); m = await s.finalMessage(); broken = 0;
    } catch (e) { j.signal?.throwIfAborted(); if (e instanceof Anthropic.APIError) throw claudeTrouble(e); if (broken++ < 2) continue; throw new AiError("The connection to Claude was lost. Please try again."); }
    const u = m.usage, wrote = u.cache_creation_input_tokens ?? 0, read = u.cache_read_input_tokens ?? 0, [i, o, c] = PRICE[m.model] ?? PRICE[b.model] ?? [0, 0, 0];
    out.inputTokens += u.input_tokens + wrote + read; out.outputTokens += u.output_tokens; out.costUsd += (u.input_tokens * i + wrote * i * 1.25 + read * c + u.output_tokens * o) / 1e6;
    if (m.stop_reason === "refusal") throw new AiError("Claude declined this request. Try different words.");
    if (m.stop_reason === "end_turn") { out.text = m.content.flatMap((x) => (x.type === "text" ? x.text : [])).join("").trim(); return out; }
    if (m.stop_reason !== "tool_use") throw new AiError("The answer was cut off. Please try again.");
    messages.push({ role: "assistant", content: m.content as Anthropic.Beta.BetaContentBlockParam[] }); const calls = m.content.filter((x) => x.type === "tool_use");
    messages.push({ role: "user", content: await each(calls, byName, async (c) => { const r = await use(byName(c), () => c.input); return { type: "tool_result" as const, tool_use_id: c.id, content: r.text || "Done.", is_error: r.bad }; }) }); j.signal?.throwIfAborted();
  }
  out.problem = "error_max_turns"; return out;
}

/** Turns an OpenAI error into plain words. Their text can repeat what was sent, so only the code goes to the log. */
function trouble(kind: "openai" | "chatgpt", status: number, error: any): AiError {
  const code = String(error?.code ?? error?.type ?? ""); console.error(`OpenAI error: ${status} ${code} ${error?.param ?? ""}`);
  if (/usage_limit|insufficient_quota|rate_limit|billing/.test(code) || status === 429) return new AiError(SPENT[kind], "usage");
  if (code === "subscription_sharing_user_not_eligible") return new AiError("This ChatGPT account cannot use its plan in other apps. Try another account, or an API key.", "connect");
  if (code === "model_not_found") return new AiError("Your account cannot use this model. Choose another one.", "connect");
  if (status === 401) return new AiError(REFUSED[kind], "connect");
  return new AiError(status === 503 || status >= 500 ? "OpenAI is not answering just now. Please try again in a minute." : "OpenAI refused the request. Please try again, or choose another model.");
}

/** Server-sent events, one JSON object at a time. */
async function* events(body: ReadableStream<Uint8Array>): AsyncGenerator<any> {
  const text = new TextDecoder(); let buf = "";
  for await (const chunk of body as unknown as AsyncIterable<Uint8Array>) {
    buf += text.decode(chunk, { stream: true }).replace(/\r/g, ""); const parts = buf.split("\n\n"); buf = parts.pop()!;
    for (const p of parts) { const data = p.split("\n").filter((l) => l.startsWith("data:")).map((l) => l.slice(5).trim()).join("\n"); if (data && data !== "[DONE]") yield JSON.parse(data); }
  }
}

/** OpenAI's Responses API. A key and a ChatGPT plan use the same address. Nothing is stored there, so every turn sends the whole conversation. */
async function openai(j: Job): Promise<Done> {
  const b = j.brain as Extract<Brain, { kind: "openai" | "chatgpt" }>, out: Done = { text: "", turns: 0, costUsd: 0, inputTokens: 0, outputTokens: 0 }, input: any[] = [{ role: "user", content: j.prompt }];
  // A ChatGPT plan accepts tools only inside a named group.
  const tools = [{ type: "namespace", name: j.name, description: "The tools for this task.", tools: j.tools.map((t) => ({ type: "function", name: t.name, description: t.description, parameters: parameters(t), strict: false })) }], byName = (c: any) => j.tools.find((t) => t.name === c.name);
  while (out.turns < j.turns) {
    out.turns++; j.onTurn?.();
    const signal = AbortSignal.any([AbortSignal.timeout(180_000), ...(j.signal ? [j.signal] : [])]), key = b.kind === "chatgpt" ? await b.token() : b.key;
    const r = await fetch(`${HOSTS.openai}/responses`, { method: "POST", signal, redirect: "error", headers: { authorization: `Bearer ${key}`, "content-type": "application/json", accept: "text/event-stream" },
      body: JSON.stringify({ model: b.model, instructions: j.system, input, tools, reasoning: { effort: j.effort }, include: ["reasoning.encrypted_content"], store: false, stream: true }) });
    if (!r.ok || !r.body) throw trouble(b.kind, r.status, (await r.json().catch(() => null) as any)?.error);
    const items: any[] = []; let text = "", done = false;
    for await (const e of events(r.body)) {
      if (e.type === "response.output_text.delta") { text += e.delta; j.onText?.(e.delta); }
      else if (e.type === "response.output_item.done") items.push(e.item);
      else if (e.type === "response.failed" || e.type === "error") throw trouble(b.kind, r.status, e.response?.error ?? e.error ?? e);
      else if (e.type === "response.incomplete") throw new AiError("The answer was cut off. Please try again.");
      else if (e.type === "response.completed") { done = true; out.inputTokens += e.response?.usage?.input_tokens ?? 0; out.outputTokens += e.response?.usage?.output_tokens ?? 0; }
    }
    if (!done) throw new AiError("The connection to OpenAI was lost. Please try again.");
    const calls = items.filter((i) => i.type === "function_call"); if (!calls.length) { out.text = text.trim(); return out; }
    input.push(...items, ...(await each(calls, byName, async (c) => { const r = await use(byName(c), () => JSON.parse(c.arguments || "{}")); return { type: "function_call_output", call_id: c.call_id, output: `${r.bad ? "Error: " : ""}${r.text}` }; })));
    j.signal?.throwIfAborted();
  }
  out.problem = "error_max_turns"; return out;
}

export interface Found { title: string; url: string }
export const LOOK = "Each line you get is one web search. Run them all at the same time, with exactly those words. After the results arrive, reply only: done.";
/** Searches the whole web with the shopper's own AI and returns the pages it found. Only the links are used, never what the model says about them. */
export async function searchWeb(brain: Brain, lines: string[], country: string, signal: AbortSignal): Promise<Found[]> {
  const words = lines.map((l) => l.replace(/\s+/g, " ").trim()).join("\n"), found = new Map<string, Found>(), add = (url: unknown, title: unknown) => { if (typeof url === "string" && /^https?:/.test(url) && !found.has(url)) found.set(url, { url, title: typeof title === "string" ? title : "" }); };
  if (brain.kind === "local") return (await import("./local.ts")).searchWeb(words, signal);
  if (brain.kind === "claude") {
    const s = anthropic(brain.key).beta.messages.stream({ model: SMALL, max_tokens: 2000, system: LOOK, thinking: { type: "disabled" }, output_config: { effort: "low" }, messages: [{ role: "user", content: words }], tools: [{ type: "web_search_20250305", name: "web_search", max_uses: lines.length }] }, { signal });
    let asked = 0, back = 0;
    try {
      for await (const e of s) {
        if (e.type === "message_delta" && back >= asked) break; if (e.type !== "content_block_start") continue; const c = e.content_block;
        if (c.type === "server_tool_use") asked++;
        if (c.type === "web_search_tool_result") { back++; if (Array.isArray(c.content)) for (const x of c.content) add(x.url, x.title); if (found.size && back >= lines.length) break; } // the links are all we need
      }
    } catch (e) { signal.throwIfAborted(); throw claudeTrouble(e); } finally { s.abort(); }
    return [...found.values()];
  }
  const key = brain.kind === "chatgpt" ? await brain.token() : brain.key;
  const r = await fetch(`${HOSTS.openai}/responses`, { method: "POST", signal: AbortSignal.any([signal, AbortSignal.timeout(30_000)]), redirect: "error", headers: { authorization: `Bearer ${key}`, "content-type": "application/json", accept: "text/event-stream" },
    body: JSON.stringify({ model: brain.model, instructions: LOOK, input: [{ role: "user", content: words }], tools: [{ type: "web_search", search_context_size: "low", user_location: { type: "approximate", country } }], reasoning: { effort: "low" }, include: ["web_search_call.action.sources"], store: false, stream: true }) });
  if (!r.ok || !r.body) throw trouble(brain.kind, r.status, (await r.json().catch(() => null) as any)?.error);
  for await (const e of events(r.body)) if (e.type === "response.output_item.done") {
    for (const s of e.item?.action?.sources ?? []) add(s.url, s.title);
    for (const c of e.item?.content ?? []) for (const a of c.annotations ?? []) if (a.type === "url_citation") add(a.url, a.title);
  } else if (e.type === "response.failed" || e.type === "error") throw trouble(brain.kind, r.status, e.response?.error ?? e.error ?? e);
  return [...found.values()];
}
