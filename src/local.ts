import { LOOK, SMALL, type Done, type Found, type Job } from "./ai.ts";

// Development only: thinks with the Claude Code of the person running this code. Nothing here runs unless DOTTIE_LOCAL_CLAUDE is set,
// or a benchmark runs without a key. The package is large, so it is not installed with Dottie.
const NAME = "@anthropic-ai/claude-agent-sdk";
const sdk = async (): Promise<any> => { try { return await import(NAME); } catch { throw new Error(`Set ANTHROPIC_API_KEY, or run: npm install --no-save ${NAME}`); } };
const base = () => ({ settingSources: [], strictMcpConfig: true, persistSession: false, ...(process.env.CLAUDE_PATH ? { pathToClaudeCodeExecutable: process.env.CLAUDE_PATH } : {}) });
const linked = (signal?: AbortSignal) => { const c = new AbortController(); if (signal?.aborted) c.abort(); signal?.addEventListener("abort", () => c.abort(), { once: true }); return c; };

export async function think(j: Job): Promise<Done> {
  const { query, createSdkMcpServer, tool } = await sdk(), out: Done = { text: "", turns: 0, costUsd: 0, inputTokens: 0, outputTokens: 0 };
  const tools = j.tools.map((t) => tool(t.name, t.description, t.shape, t.run, { alwaysLoad: true, ...(t.reads ? { annotations: { readOnlyHint: true } } : {}) }));
  for await (const m of query({ prompt: j.prompt, options: { ...base(), model: j.brain.model, effort: j.effort, systemPrompt: j.system, tools: [], includePartialMessages: !!j.onText, maxTurns: j.turns, maxBudgetUsd: j.budget, abortController: linked(j.signal),
    mcpServers: { [j.name]: createSdkMcpServer({ name: j.name, tools }) }, allowedTools: j.tools.map((t) => `mcp__${j.name}__${t.name}`) } })) {
    if (m.type === "stream_event") { if (m.event.type === "message_start") j.onTurn?.(); else if (m.event.type === "content_block_delta" && m.event.delta.type === "text_delta") j.onText?.(m.event.delta.text); }
    else if (m.type === "result") {
      out.turns += m.num_turns; out.costUsd += m.total_cost_usd;
      for (const u of Object.values(m.modelUsage) as any[]) { out.inputTokens += u.inputTokens + u.cacheReadInputTokens + u.cacheCreationInputTokens; out.outputTokens += u.outputTokens; }
      if (m.subtype !== "success") out.problem = m.subtype; else if (m.is_error) out.problem = m.result; else out.text = m.result.trim();
    }
  }
  return out;
}

export async function searchWeb(words: string, signal: AbortSignal): Promise<Found[]> {
  const { query } = await sdk(), abort = linked(signal), found = new Map<string, Found>(); let asked = 0, back = 0;
  try {
    for await (const m of query({ prompt: words, options: { ...base(), model: SMALL, effort: "low", systemPrompt: LOOK, tools: ["WebSearch"], allowedTools: ["WebSearch"], maxTurns: 2, maxBudgetUsd: 0.1, abortController: abort } })) {
      if (m.type === "assistant") asked += m.message.content.filter((c: any) => c.type === "tool_use").length;
      if (m.type === "result" && m.is_error) throw new Error("the web search did not run");
      if (m.type !== "user") continue;
      const text = JSON.stringify(m.message.content).replace(/\\"/g, '"'); for (const l of text.matchAll(/\{"title":"((?:[^"\\]|\\.)*)","url":"(https?:[^"\\]+)"/g)) if (!found.has(l[2]!)) found.set(l[2]!, { url: l[2]!, title: l[1]! });
      if (Array.isArray(m.message.content)) back += m.message.content.filter((c: any) => c.type === "tool_result").length; if (found.size && back >= asked) break; // the links are all we need
    }
  } finally { abort.abort(); }
  return [...found.values()];
}
