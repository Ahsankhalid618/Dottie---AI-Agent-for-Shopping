import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, statSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { exportJWK, generateKeyPair, SignJWT } from "jose";
import { z } from "zod";
import { Account } from "../agent/account.ts";
import { startAgent } from "../agent/server.ts";
import { HOSTS, searchWeb, think, tool, type Brain } from "../src/ai.ts";

// A stand-in for OpenAI and Anthropic on this computer, so no real account is needed.
let fake: Server, nonce = "", granted = "openid chatgpt.tokens.use.direct", subject = "me", renewals = 0, renewError = "", revoked = "", asked: any[] = [], reply: (n: number) => [number, any[] | object] = () => [500, {}];
const keys = await generateKeyPair("RS256"), dir = () => mkdtempSync(join(tmpdir(), "dottie-test-")), real = { ...HOSTS }, GOOD = `sk-${"a".repeat(30)}WXYZ`;
before(async () => {
  fake = createServer(async (q, r) => {
    let body = ""; for await (const c of q) body += c; const json = (code: number, x: unknown) => { r.writeHead(code, { "content-type": "application/json" }); r.end(JSON.stringify(x)); }, form = new URLSearchParams(body), auth = q.headers.authorization ?? "";
    if (q.url === "/.well-known/jwks.json") return json(200, { keys: [{ ...(await exportJWK(keys.publicKey)), alg: "RS256", kid: "1" }] });
    if (q.url === "/api/accounts/oauth/token" && form.get("grant_type") === "refresh_token") { renewals++; await new Promise((ok) => setTimeout(ok, 30)); return renewError ? json(400, { error: renewError }) : json(200, { access_token: `new-${renewals}`, refresh_token: `r-${renewals}`, expires_in: 3600 }); }
    if (q.url === "/api/accounts/oauth/token") { assert.equal(form.get("client_id"), "oaiapp_1"); return json(200, { access_token: "plan-token", refresh_token: "r-0", expires_in: 60, scope: granted, id_token: await new SignJWT({ nonce, email: "me@example.com" }).setProtectedHeader({ alg: "RS256", kid: "1" }).setIssuer("https://auth.openai.com").setAudience("oaiapp_1").setSubject(subject).setExpirationTime("1h").sign(keys.privateKey) }); }
    if (q.url === "/api/accounts/oauth/revoke") { revoked = form.get("token")!; r.end(); return; }
    if (q.url?.startsWith("/models")) { if (q.headers["x-api-key"]) return json(200, { data: [{ id: "claude-sonnet-5-6" }] }); return auth === "Bearer plan-token" ? json(200, { models: [{ slug: "hidden", visibility: "hide" }, { slug: "gpt-plan", display_name: "GPT Plan", visibility: "list" }] }) : auth.endsWith("WXYZ") ? json(200, { data: [{ id: "gpt-6-luna" }, { id: "gpt-6.2-sol" }] }) : json(401, {}); }
    if (q.url?.startsWith("/v1/messages")) { asked.push({ ...JSON.parse(body), auth }); const [code, out] = reply(asked.length); if (!Array.isArray(out)) return json(code, out); r.writeHead(200, { "content-type": "text/event-stream" }); for (const e of out) r.write(`event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`); return void r.end(); }
    if (q.url === "/responses") { asked.push({ ...JSON.parse(body), auth }); const [code, out] = reply(asked.length); if (!Array.isArray(out)) return json(code, out); r.writeHead(200, { "content-type": "text/event-stream" }); for (const e of out) r.write(`event: ${e.type}\r\ndata: ${JSON.stringify(e)}\r\n\r\n`); return void r.end(); }
    json(404, {});
  }); await new Promise<void>((ok) => fake.listen(0, "127.0.0.1", ok)); const url = `http://127.0.0.1:${(fake.address() as AddressInfo).port}`; Object.assign(HOSTS, { openai: url, auth: url, anthropic: url });
});
after(() => { Object.assign(HOSTS, real); fake.closeAllConnections(); fake.close(); });
const signIn = async (a: Account, extra: Record<string, string> = {}, another = false) => { const u = new URL(a.signIn("http://127.0.0.1:1/auth/callback", another)), p = u.searchParams; nonce = p.get("nonce")!; return { p, r: await a.callback(new URLSearchParams({ code: "c", state: p.get("state")!, client_id: "oaiapp_1", ...extra })) }; };
const says = (text: string) => [{ type: "response.output_text.delta", delta: text }, { type: "response.output_item.done", item: { type: "message", content: [{ type: "output_text", text }] } }, { type: "response.completed", response: { usage: { input_tokens: 5, output_tokens: 2 } } }];

test("nothing runs until someone connects an AI", async () => {
  const a = new Account(dir()); assert.equal(a.status().kind, null); assert.throws(() => a.brain(), /Connect your AI/);
  const app = await startAgent(0, a), r = await fetch(app.url + "/api/chat", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ chat: crypto.randomUUID(), message: "mug", practice: true, where: { country: "US", currency: "USD" } }) });
  assert.equal(r.status, 401); assert.equal((await r.json() as any).fix, "connect"); await app.close();
});
test("a key is checked, kept in a private file, and never shown again", async () => {
  const d = dir(), a = new Account(d); await assert.rejects(a.useKey("hello"), /does not look like/); await assert.rejects(a.useKey(`sk-ant-oat01-${"a".repeat(30)}`), /not an API key/); await assert.rejects(a.useKey(`sk-${"b".repeat(30)}`), /did not accept/);
  await a.useKey(` ${GOOD} `); assert.equal(statSync(join(d, "account.json")).mode & 0o777, 0o600); assert.ok(!JSON.stringify(a.status()).includes(GOOD)); assert.equal((a.status() as { who?: string }).who, "key ending WXYZ"); assert.equal(a.brain().model, "gpt-6.2-sol");
  a.setModel("gpt-6-luna"); assert.throws(() => a.setModel("other")); assert.equal(new Account(d).brain().model, "gpt-6-luna");
  await a.signOut(); assert.ok(!readFileSync(join(d, "account.json"), "utf8").includes(GOOD)); assert.throws(() => a.brain());
  await a.useKey(`sk-ant-api03-${"c".repeat(30)}`); assert.deepEqual([a.brain().kind, a.brain().model], ["claude", "claude-sonnet-5-6"]);
});
test("developer mode can be disconnected too, stays off after a restart, and nobody else can turn it on", async () => {
  const d = dir(), was = process.env.DOTTIE_LOCAL_CLAUDE;
  try {
    process.env.DOTTIE_LOCAL_CLAUDE = "1"; const a = new Account(d); assert.equal(a.status().kind, "local"); await a.signOut(); assert.equal(a.status().kind, null); assert.throws(() => a.brain(), /Connect your AI/);
    const b = new Account(d); assert.equal(b.status().kind, null); b.useHere(); assert.equal(b.status().kind, "local");
    await b.useKey(GOOD); await b.signOut(); assert.equal(b.status().kind, null);
    delete process.env.DOTTIE_LOCAL_CLAUDE; const c = new Account(d); assert.equal(c.status().kind, null); assert.throws(() => c.useHere(), /Connect your AI/);
  } finally { if (was === undefined) delete process.env.DOTTIE_LOCAL_CLAUDE; else process.env.DOTTIE_LOCAL_CLAUDE = was; }
});
test("Continue with ChatGPT asks for the right things and connects the plan", async () => {
  const d = dir(), a = new Account(d), { p, r } = await signIn(a); assert.ok(r.ok, r.text);
  assert.equal(p.get("client_id"), "dynamic_agent_client"); assert.equal(p.get("agent_name_hint"), "Dottie"); assert.match(p.get("ext_agent_host_id")!, /^urn:uuid:/); assert.match(p.get("scope")!, /chatgpt\.tokens\.use\.direct/); assert.equal(p.get("code_challenge_method"), "S256");
  const s = a.status(); assert.deepEqual([s.kind, "who" in s && s.who, "models" in s && s.models], ["chatgpt", "me@example.com", [{ id: "gpt-plan", name: "GPT Plan" }]]); assert.ok(!/plan-token|r-0/.test(JSON.stringify(s)));
  // Two requests at once must renew only once, or the second would use a spent token.
  const b = a.brain() as Extract<Brain, { kind: "chatgpt" }>; renewals = 0; assert.deepEqual(await Promise.all([b.token(), b.token()]), ["new-1", "new-1"]); assert.equal(renewals, 1); assert.match(readFileSync(join(d, "account.json"), "utf8"), /"r-1"/);
  await a.signOut(); assert.equal(revoked, "r-1"); assert.equal(a.status().kind, null);
  const again = await signIn(a); assert.equal(again.p.get("client_id"), "oaiapp_1"); assert.equal(again.p.get("agent_name_hint"), null); assert.ok(again.r.ok);
  await a.signOut(); subject = "someone else"; assert.match((await signIn(a)).r.text, /different ChatGPT account/); assert.ok((await signIn(a, {}, true)).r.ok); subject = "me";
});
test("a sign-in with the wrong state, a refusal, or no plan permission connects nothing", async () => {
  const a = new Account(dir()); a.signIn("http://127.0.0.1:1/auth/callback"); assert.ok(!(await a.callback(new URLSearchParams({ code: "c", state: "guess", client_id: "oaiapp_1" }))).ok);
  assert.match((await signIn(a, { error: "access_denied" })).r.text, /did not allow/); granted = "openid"; assert.match((await signIn(a)).r.text, /did not let Dottie/); granted = "openid chatgpt.tokens.use.direct"; assert.equal(a.status().kind, null);
});
test("a sign-in ended by ChatGPT asks to connect again, and a network problem does not", async () => {
  const a = new Account(dir()); await signIn(a); const b = a.brain() as Extract<Brain, { kind: "chatgpt" }>; renewError = "server_error"; await assert.rejects(b.token(), /try again in a minute/); assert.equal(a.status().kind, "chatgpt");
  renewError = "invalid_grant"; await assert.rejects(b.token(), (e: any) => e.fix === "connect"); assert.equal(a.status().kind, null); renewError = "";
});

const job = (run: (a: any) => string, brain: Brain = { kind: "openai", key: "k", model: "m" }) => ({ brain, name: "shop", system: "S", prompt: "P", effort: "low" as const, turns: 4, budget: 1, tools: [tool("look", "Look", { q: z.string(), max: z.number().optional() }, async (a) => ({ content: [{ type: "text" as const, text: run(a) }] }))] });
const call = (args: string) => [{ type: "response.output_item.done", item: { type: "reasoning", encrypted_content: "x" } }, { type: "response.output_item.done", item: { type: "function_call", namespace: "shop", name: "look", call_id: "1", arguments: args } }, { type: "response.completed", response: {} }];
test("OpenAI: tools run, results go back, and the answer streams", async () => {
  asked = []; reply = (n) => [200, n === 1 ? call('{"q":"mug"}') : says("Here é")]; let text = "", got: any; const r = await think({ ...job((a) => { got = a; return "a mug"; }), onText: (t) => (text += t) });
  assert.deepEqual(got, { q: "mug" }); assert.equal(r.text, "Here é"); assert.equal(text, "Here é"); assert.equal(r.turns, 2);
  assert.equal(asked[0].store, false); assert.equal(asked[0].stream, true); assert.equal(asked[0].tools[0].type, "namespace"); assert.deepEqual(asked[0].tools[0].tools[0].parameters.required, ["q"]);
  assert.deepEqual(asked[1].input.slice(1).map((x: any) => x.type), ["reasoning", "function_call", "function_call_output"]); assert.equal(asked[1].input.at(-1).output, "a mug");
  for (const k of ["max_output_tokens", "temperature", "metadata", "previous_response_id", "user"]) assert.ok(!(k in asked[0])); // refused with a ChatGPT plan
});
test("OpenAI: wrong tool arguments go back to the model, and it cannot loop for ever", async () => {
  asked = []; reply = () => [200, call('{"q":5}')]; let ran = 0; const r = await think(job(() => { ran++; return ""; })); assert.equal(ran, 0); assert.match(asked[1].input.at(-1).output, /^Error/); assert.equal(asked.length, 4); assert.equal(r.problem, "error_max_turns");
});
test("OpenAI: limits, refused keys and lost connections are explained", async () => {
  const plan: Brain = { kind: "chatgpt", token: async () => "t", model: "m" };
  reply = () => [429, { error: { code: "subscription_sharing_usage_limit_exceeded" } }]; await assert.rejects(think(job(() => "", plan)), (e: any) => e.fix === "usage" && /usage limit/.test(e.message));
  reply = () => [200, [{ type: "response.failed", response: { error: { code: "subscription_sharing_usage_limit_exceeded" } } }]]; await assert.rejects(think(job(() => "", plan)), (e: any) => e.fix === "usage");
  reply = () => [401, { detail: "no" }]; await assert.rejects(think(job(() => "")), (e: any) => e.fix === "connect"); reply = () => [200, says("half").slice(0, 1)]; await assert.rejects(think(job(() => "")), /connection to OpenAI was lost/);
});

const claude: Brain = { kind: "claude", key: "sk-ant-k", model: "claude-opus-5-6" };
/** One Claude answer as it is streamed. */
const speaks = (stop: string, ...blocks: any[]) => [{ type: "message_start", message: { id: "m", type: "message", role: "assistant", model: "claude-opus-5-6", content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 1000, output_tokens: 1, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 } } },
  ...blocks.flatMap((b, index) => { const { delta, ...content_block } = b; return [{ type: "content_block_start", index, content_block }, ...(delta ? [{ type: "content_block_delta", index, delta }] : []), { type: "content_block_stop", index }]; }), { type: "message_delta", delta: { stop_reason: stop, stop_sequence: null }, usage: { output_tokens: 100 } }, { type: "message_stop" }];
const uses = (id: string, args: string) => ({ type: "tool_use", id, name: "look", input: {}, delta: { type: "input_json_delta", partial_json: args } }), writes = (text: string) => ({ type: "text", text: "", delta: { type: "text_delta", text } });
test("Claude: tools run, results go back, the answer streams, and only the given key is used", async () => {
  const was = process.env.ANTHROPIC_AUTH_TOKEN; process.env.ANTHROPIC_AUTH_TOKEN = "someone-else";
  try {
    asked = []; reply = (n) => [200, n === 1 ? speaks("tool_use", { type: "thinking", thinking: "", signature: "", delta: { type: "signature_delta", signature: "sig" } }, uses("t1", '{"q":"mug"}')) : speaks("end_turn", writes("Here é"))]; let text = "", got: any;
    const r = await think({ ...job((a) => { got = a; return "a mug"; }, claude), onText: (t) => (text += t) }); assert.deepEqual(got, { q: "mug" }); assert.equal(r.text, "Here é"); assert.equal(text, "Here é"); assert.equal(r.turns, 2); assert.ok(Math.abs(r.costUsd - 0.012) < 1e-9);
    assert.equal(asked[0].auth, "Bearer sk-ant-k"); assert.equal(asked[0].output_config.effort, "low"); assert.deepEqual(asked[0].tools[0].input_schema.required, ["q"]); for (const k of ["temperature", "tool_choice"]) assert.ok(!(k in asked[0]));
    assert.deepEqual(asked[1].messages[0], asked[0].messages[0]); assert.deepEqual(asked[1].messages[1].content.map((x: any) => x.type), ["thinking", "tool_use"]); assert.equal(asked[1].messages[1].content[0].signature, "sig"); assert.deepEqual(asked[1].messages[2].content, [{ type: "tool_result", tool_use_id: "t1", content: "a mug", is_error: false }]);
  } finally { if (was === undefined) delete process.env.ANTHROPIC_AUTH_TOKEN; else process.env.ANTHROPIC_AUTH_TOKEN = was; }
});
test("Claude: wrong arguments go back to the model, and it cannot loop for ever or overspend", async () => {
  asked = []; reply = () => [200, speaks("tool_use", uses("t1", '{"q":5}'))]; let ran = 0; const r = await think(job(() => { ran++; return ""; }, claude)); assert.equal(ran, 0); assert.equal(asked[1].messages[2].content[0].is_error, true); assert.equal(asked.length, 4); assert.equal(r.problem, "error_max_turns");
  asked = []; assert.equal((await think({ ...job(() => "", claude), budget: 0.001 })).problem, "error_max_budget_usd"); assert.equal(asked.length, 1);
});
test("Claude: refused keys, empty accounts, refusals and cut-off answers are explained", async () => {
  const no = (type: string, message = "no") => ({ type: "error", error: { type, message } });
  reply = () => [401, no("authentication_error")]; await assert.rejects(think(job(() => "", claude)), (e: any) => e.fix === "connect");
  reply = () => [400, no("invalid_request_error", "Your credit balance is too low to access the Anthropic API.")]; await assert.rejects(think(job(() => "", claude)), (e: any) => e.fix === "usage");
  reply = () => [200, speaks("refusal", writes("I"))]; await assert.rejects(think(job(() => "", claude)), /declined/); let ran = 0; reply = () => [200, speaks("max_tokens", uses("t1", '{"q":"mug"}'))]; await assert.rejects(think(job(() => { ran++; return ""; }, claude)), /cut off/); assert.equal(ran, 0);
});
test("Claude: a web search returns only links, and stops when it has them", async () => {
  const hit = (url: string) => ({ type: "web_search_result", url, title: "Mug", encrypted_content: "x", page_age: null }), use = (id: string) => ({ type: "server_tool_use", id, name: "web_search", input: {} });
  asked = []; reply = () => [200, speaks("end_turn", use("a"), use("b"), { type: "web_search_tool_result", tool_use_id: "a", content: [hit("https://a.example/1"), hit("https://a.example/1")] }, { type: "web_search_tool_result", tool_use_id: "b", content: { type: "web_search_tool_result_error", error_code: "unavailable" } }, writes("https://invented.example"))];
  assert.deepEqual(await searchWeb(claude, ["buy mug", "mug shop"], "PK", new AbortController().signal), [{ url: "https://a.example/1", title: "Mug" }]); assert.equal(asked[0].tools[0].max_uses, 2); assert.equal(asked[0].messages[0].content, "buy mug\nmug shop");
});
