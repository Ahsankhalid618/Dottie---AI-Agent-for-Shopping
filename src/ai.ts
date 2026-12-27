import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createSdkMcpServer, query, type SdkMcpToolDefinition } from "@anthropic-ai/claude-agent-sdk";
import { z } from "zod";

// One way to ask a model to work with tools, whichever account pays for it.
export const HOSTS = { openai: "https://api.openai.com/v1", auth: "https://auth.openai.com", anthropic: "https://api.anthropic.com/v1" };

/** Whose AI does the thinking. `local` is the Claude Code of the person running this code, for development only. */
export type Brain = { kind: "claude"; key: string; model: string } | { kind: "openai"; key: string; model: string } | { kind: "chatgpt"; token: () => Promise<string>; model: string } | { kind: "local"; model: string };
/** A problem the shopper can fix: connect again, or look at their usage. */
export class AiError extends Error { fix: "connect" | "usage" | undefined; constructor(message: string, fix?: "connect" | "usage") { super(message); this.fix = fix; } }

/** Any tool made with `tool()`, whatever its arguments are. */
type Tool = Omit<SdkMcpToolDefinition<any>, "handler"> & { handler(args: any, extra: unknown): Promise<any> };
export interface Job { brain: Brain; name: string; system: string; prompt: string; tools: Tool[]; effort: "low" | "medium" | "high"; turns: number; budget: number; signal?: AbortSignal | undefined; onTurn?: () => void; onText?: (t: string) => void }
export interface Done { text: string; problem?: string; turns: number; costUsd: number; inputTokens: number; outputTokens: number }

export const think = (j: Job): Promise<Done> => (j.brain.kind === "claude" || j.brain.kind === "local" ? claude(j) : openai(j));

const REFUSED = { claude: "Your Claude API key was refused. Please connect again.", openai: "Your OpenAI API key was refused. Please connect again.", chatgpt: "ChatGPT needs you to sign in again." };
const SPENT = { claude: "Your Claude account has no credit left, or reached its limit. Check it in the Claude Console.", openai: "Your OpenAI account has no credit left, or reached its limit. Check it on the OpenAI platform.", chatgpt: "You reached a usage limit. Review your plan or this app's limit in ChatGPT settings." };

/** Enough to run a search. It is fast and cheap. */
const SMALL = "claude-haiku-5-5";
let empty: string | undefined;
/** With a key, Claude Code gets a clean folder and no other sign-in, so it can never fall back to an account on this computer. */
function onlyKey(key: string): Record<string, string | undefined> {
  const env: Record<string, string | undefined> = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(ANTHROPIC_|CLAUDE_)/.test(k)));
  return { ...env, ANTHROPIC_API_KEY: key, CLAUDE_CONFIG_DIR: (empty ??= mkdtempSync(join(tmpdir(), "dottie-"))) };
}

async function claude(j: Job): Promise<Done> {
  const b = j.brain, abort = new AbortController(), out: Done = { text: "", turns: 0, costUsd: 0, inputTokens: 0, outputTokens: 0 }; if (j.signal?.aborted) abort.abort(); j.signal?.addEventListener("abort", () => abort.abort(), { once: true });
  const known = (m: string) => { if (b.kind === "claude") { if (/credit|billing|usage limit|rate.?limit/i.test(m)) throw new AiError(SPENT.claude, "usage"); if (/api key|authenticat|log ?in|401|403/i.test(m)) throw new AiError(REFUSED.claude, "connect"); } };
  const q = query({ prompt: j.prompt, options: {
    model: b.model, effort: j.effort, systemPrompt: j.system, tools: [], settingSources: [], strictMcpConfig: true, persistSession: false, includePartialMessages: !!j.onText, maxTurns: j.turns, maxBudgetUsd: j.budget, abortController: abort,
    ...(b.kind === "claude" ? { env: onlyKey(b.key) } : {}), ...(process.env.CLAUDE_PATH ? { pathToClaudeCodeExecutable: process.env.CLAUDE_PATH } : {}),
    mcpServers: { [j.name]: createSdkMcpServer({ name: j.name, tools: j.tools as SdkMcpToolDefinition<any>[] }) }, allowedTools: j.tools.map((t) => `mcp__${j.name}__${t.name}`),
  } });
  try {
    for await (const m of q) if (m.type === "stream_event") {
      if (m.event.type === "message_start") j.onTurn?.();
      else if (m.event.type === "content_block_delta" && m.event.delta.type === "text_delta") j.onText?.(m.event.delta.text);
    } else if (m.type === "result") {
      out.turns += m.num_turns; out.costUsd += m.total_cost_usd;
      for (const u of Object.values(m.modelUsage)) { out.inputTokens += u.inputTokens + u.cacheReadInputTokens + u.cacheCreationInputTokens; out.outputTokens += u.outputTokens; }
      if (m.subtype !== "success") out.problem = m.subtype; else if (m.is_error) { known(m.result); out.problem = m.result; } else out.text = m.result.trim();
    }
  } catch (e) { if (!(e instanceof AiError)) known((e as Error).message); throw e; }
  return out;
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
  const shapes = new Map(j.tools.map((t) => [t.name, z.object(t.inputSchema)]));
  // A ChatGPT plan accepts tools only inside a named group.
  const tools = [{ type: "namespace", name: j.name, description: "The tools for this task.", tools: j.tools.map((t) => { const { $schema: _, ...parameters } = z.toJSONSchema(shapes.get(t.name)!, { io: "input" }); return { type: "function", name: t.name, description: t.description, parameters, strict: false }; }) }];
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
    input.push(...items);
    const run = async (c: any) => {
      const t = j.tools.find((x) => x.name === c.name); let output: string;
      try {
        if (!t) throw new Error("There is no such tool.");
        const res = await t.handler(shapes.get(t.name)!.parse(JSON.parse(c.arguments || "{}")), {}); output = `${res.isError ? "Error: " : ""}${res.content.map((x: any) => x.text ?? "").join("\n")}`;
      } catch (e) { output = `Error: ${e instanceof z.ZodError ? z.prettifyError(e) : (e as Error).message}`; }
      return { type: "function_call_output", call_id: c.call_id, output };
    };
    // Searches can run side by side. Anything else goes one at a time, because several actions may touch the same page.
    if (calls.every((c) => j.tools.find((t) => t.name === c.name)?.annotations?.readOnlyHint)) input.push(...(await Promise.all(calls.map(run)))); else for (const c of calls) input.push(await run(c));
    j.signal?.throwIfAborted();
  }
  out.problem = "error_max_turns"; return out;
}

export interface Found { title: string; url: string }
const LOOK = "Each line you get is one web search. Run them all at the same time, with exactly those words, in standard mode. After the results arrive, reply only: done.";
/** Searches the whole web with the shopper's own AI and returns the pages it found. Only the links are used, never what the model says about them. */
export async function searchWeb(brain: Brain, lines: string[], country: string, signal: AbortSignal): Promise<Found[]> {
  const words = lines.map((l) => l.replace(/\s+/g, " ").trim()).join("\n"), found = new Map<string, Found>(), add = (url: unknown, title: unknown) => { if (typeof url === "string" && /^https?:/.test(url) && !found.has(url)) found.set(url, { url, title: typeof title === "string" ? title : "" }); };
  if (brain.kind === "claude" || brain.kind === "local") {
    const abort = new AbortController(), stop = () => abort.abort(); if (signal.aborted) stop(); signal.addEventListener("abort", stop, { once: true });
    const q = query({ prompt: words, options: { model: SMALL, effort: "low", systemPrompt: LOOK, tools: ["WebSearch"], allowedTools: ["WebSearch"], settingSources: [], strictMcpConfig: true, persistSession: false, maxTurns: 2, maxBudgetUsd: 0.1, abortController: abort,
      ...(brain.kind === "claude" ? { env: onlyKey(brain.key) } : {}), ...(process.env.CLAUDE_PATH ? { pathToClaudeCodeExecutable: process.env.CLAUDE_PATH } : {}) } });
    let asked = 0, back = 0;
    try {
      for await (const m of q) {
        if (m.type === "assistant") asked += m.message.content.filter((c) => c.type === "tool_use").length;
        if (m.type === "result" && m.is_error) throw new Error("the web search did not run");
        if (m.type !== "user") continue;
        const text = JSON.stringify(m.message.content).replace(/\\"/g, '"'); for (const l of text.matchAll(/\{"title":"((?:[^"\\]|\\.)*)","url":"(https?:[^"\\]+)"/g)) add(l[2], l[1]);
        if (Array.isArray(m.message.content)) back += m.message.content.filter((c) => c.type === "tool_result").length; if (found.size && back >= asked) break; // the links are all we need
      }
    } finally { signal.removeEventListener("abort", stop); abort.abort(); }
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
