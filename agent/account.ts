import { createHash, randomBytes, randomUUID } from "node:crypto";
import { chmodSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { createRemoteJWKSet, jwtVerify } from "jose";
import { AiError, HOSTS, type Brain } from "../src/ai.ts";

// Each person brings their own AI: a ChatGPT plan, or an API key from Claude or OpenAI. It is kept in a file only they can read.
// A Claude plan is not offered. Anthropic allows only API keys in apps like this: https://code.claude.com/docs/en/legal-and-compliance
export interface Model { id: string; name: string }
interface Plan { clientId: string; sub?: string; email?: string; idToken?: string; access?: string; refresh?: string; until?: number }
interface Kept { host: string; off?: boolean; use?: "claude" | "openai" | "chatgpt"; key?: string; plan?: Plan; model?: string; models?: Model[] }

const SCOPES = "openid profile email offline_access resource.invoke chatgpt.tokens.use.direct", RESOURCE = "https://api.openai.com/v1", ISSUER = "https://auth.openai.com";
/** The first one is used until the shopper chooses. */
const CLAUDE: Model[] = [{ id: "claude-opus-5-6", name: "Claude Opus 5.6" }, { id: "claude-sonnet-5-6", name: "Claude Sonnet 5.6, cheaper" }, { id: "claude-haiku-5-5", name: "Claude Haiku 5.5, cheapest" }];
const OPENAI: Model[] = [{ id: "gpt-6.2-sol", name: "GPT-6.2 Sol" }, { id: "gpt-6.1-terra", name: "GPT-6.1 Terra" }, { id: "gpt-6.3-astra", name: "GPT-6.3 Astra" }, { id: "gpt-6-luna", name: "GPT-6 Luna" }];

const secret = () => randomBytes(32).toString("base64url");
const get = (url: string, headers: Record<string, string>) => fetch(url, { headers, redirect: "error", signal: AbortSignal.timeout(15_000) }).catch(() => { throw new AiError("Could not reach the AI company. Check your internet and try again."); });

export class Account {
  private file: string; private kept: Kept; private trying: { state: string; nonce: string; verifier: string; redirect: string; at: number; again: Plan | undefined } | undefined; private problem: string | undefined; private refreshing: Promise<string> | undefined;
  constructor(dir = process.env.DOTTIE_HOME ?? join(process.env.XDG_CONFIG_HOME ?? join(homedir(), ".config"), "dottie")) {
    mkdirSync(dir, { recursive: true, mode: 0o700 }); chmodSync(dir, 0o700); this.file = join(dir, "account.json");
    try { this.kept = JSON.parse(readFileSync(this.file, "utf8")); } catch { this.kept = { host: `urn:uuid:${randomUUID()}` }; }
  }
  private save() { const t = `${this.file}.${process.pid}`; writeFileSync(t, JSON.stringify(this.kept, null, 1), { mode: 0o600 }); renameSync(t, this.file); }
  private get mine() { return process.env.DOTTIE_LOCAL_CLAUDE === "1"; }
  private get local() { return this.mine && !this.kept.off; }
  /** Developer mode only: goes back to the Claude Code sign-in on this computer after a disconnect. */
  useHere(): void { if (!this.mine) throw new AiError("Connect your AI first.", "connect"); delete this.kept.off; this.save(); }

  /** What the page may know. Never a key or a token. */
  status() {
    const k = this.kept, waiting = !!this.trying && Date.now() - this.trying.at < 15 * 60e3, base = { waiting, problem: this.problem, known: k.plan?.email };
    if (!k.use) return { ...base, kind: this.local ? "local" : null, here: this.mine && !this.local };
    return { ...base, kind: k.use, who: k.use === "chatgpt" ? k.plan?.email : `key ending ${k.key!.slice(-4)}`, models: k.models ?? [], model: k.model };
  }
  /** The account to think with. Throws when there is none, so nothing ever runs on someone else's. */
  brain(): Brain {
    const k = this.kept, model = k.model ?? k.models?.[0]?.id;
    if (k.use === "chatgpt" && k.plan?.refresh && model) return { kind: "chatgpt", model, token: () => this.token() };
    if ((k.use === "claude" || k.use === "openai") && k.key && model) return { kind: k.use, key: k.key, model };
    if (!k.use && this.local) return { kind: "local", model: process.env.MODEL ?? CLAUDE[0]!.id };
    throw new AiError("Connect your AI first.", "connect");
  }

  /** Checks a key with a free request, then keeps it. */
  async useKey(raw: string): Promise<void> {
    const key = raw.trim(), kind = /^sk-ant-/.test(key) ? "claude" : /^sk-/.test(key) ? "openai" : null;
    if (/^sk-ant-(oat|ort|sid)/.test(key)) throw new AiError("That is a Claude sign-in token, not an API key. Create an API key in the Claude Console.");
    if (!kind || !/^[\w-]{20,400}$/.test(key)) throw new AiError("That does not look like a Claude or OpenAI API key. They start with “sk-”.");
    const r = await (kind === "claude" ? get(`${HOSTS.anthropic}/models?limit=1000`, { "x-api-key": key, "anthropic-version": "2023-06-01" }) : get(`${HOSTS.openai}/models`, { authorization: `Bearer ${key}` }));
    if (r.status === 401 || r.status === 403) throw new AiError(`${kind === "claude" ? "Anthropic" : "OpenAI"} did not accept that key. Check it and try again.`);
    if (!r.ok) throw new AiError("Could not check that key just now. Please try again.");
    const has = new Set(((await r.json()) as any).data?.map((m: any) => m.id)), list = kind === "claude" ? CLAUDE : OPENAI, models = list.filter((m) => has.has(m.id));
    if (!models.length) throw new AiError("That key cannot use any model Dottie works with.");
    this.kept = { ...this.kept, use: kind, key, models, model: models[0]!.id }; this.trying = undefined; this.problem = undefined; this.save();
  }
  setModel(id: string): void { if (!this.kept.models?.some((m) => m.id === id)) throw new AiError("That model is not in your account."); this.kept.model = id; this.save(); }

  /** Starts “Continue with ChatGPT” and returns OpenAI's page to open. */
  signIn(redirect: string, another = false): string {
    const again = another ? undefined : this.kept.plan, t = (this.trying = { state: secret(), nonce: secret(), verifier: secret(), redirect, at: Date.now(), again }); this.problem = undefined; this.save();
    return `${HOSTS.auth}/api/accounts/authorize?${new URLSearchParams({ client_id: again?.clientId ?? "dynamic_agent_client", ...(again ? { ...(again.idToken ? { id_token_hint: again.idToken } : {}), ...(again.email ? { login_hint: again.email } : {}) } : { agent_name_hint: "Dottie" }), ext_agent_host_id: this.kept.host,
      response_type: "code", redirect_uri: redirect, scope: SCOPES, resource: RESOURCE, state: t.state, nonce: t.nonce, code_challenge_method: "S256", code_challenge: createHash("sha256").update(t.verifier).digest("base64url") })}`;
  }
  /** OpenAI sends the browser back here. Returns what to tell the shopper. */
  async callback(q: URLSearchParams): Promise<{ ok: boolean; text: string }> {
    const t = this.trying, no = (text: string) => { this.problem = text; return { ok: false, text }; };
    if (!t || q.get("state") !== t.state) return { ok: false, text: "This sign-in is no longer open. Go back to Dottie and press Continue with ChatGPT again." };
    this.trying = undefined; const code = q.get("code"), given = q.get("client_id"), clientId = t.again?.clientId ?? given;
    if (q.get("error") === "access_denied") return no("You did not allow Dottie to use your ChatGPT plan, so nothing was connected.");
    if (!code || !clientId || (t.again && given && given !== clientId)) return no("ChatGPT did not finish the sign-in. Please try again.");
    try {
      const plan: Plan = { clientId }; // Kept even if the next step fails, so a new try does not register Dottie twice
      if (!t.again) { this.kept.plan = plan; if (this.kept.use === "chatgpt") delete this.kept.use; this.save(); }
      const d = await this.ask({ grant_type: "authorization_code", client_id: clientId, code, code_verifier: t.verifier, redirect_uri: t.redirect, resource: RESOURCE });
      const { payload } = await jwtVerify(d.id_token, createRemoteJWKSet(new URL(`${HOSTS.auth}/.well-known/jwks.json`)), { issuer: ISSUER, audience: clientId });
      if (payload.nonce !== t.nonce || !payload.sub || (t.again?.sub && t.again.sub !== payload.sub)) return no("That was a different ChatGPT account. Choose “Use another ChatGPT account” to switch.");
      Object.assign(plan, { sub: payload.sub, email: payload.email, idToken: d.id_token });
      if (!String(d.scope ?? "").split(" ").includes("chatgpt.tokens.use.direct") || !d.refresh_token) { this.kept.plan = plan; this.save(); return no("You signed in, but did not let Dottie use your ChatGPT plan. Try again and allow it, or use an API key."); }
      const models = await this.planModels(d.access_token); if (!models.length) return no("Your ChatGPT plan has no model Dottie can use.");
      Object.assign(plan, { access: d.access_token, refresh: d.refresh_token, until: Date.now() + (d.expires_in ?? 3600) * 1000 });
      const { key: _, ...rest } = this.kept; this.kept = { ...rest, use: "chatgpt", plan, models, model: models[0]!.id }; this.problem = undefined; this.save();
      return { ok: true, text: "Dottie now uses your ChatGPT plan. You can close this tab and go back." };
    } catch (e) { console.error("ChatGPT sign-in failed:", (e as any).code ?? (e as Error).name); return no(e instanceof AiError ? e.message : "ChatGPT did not finish the sign-in. Please try again."); }
  }
  private async planModels(token: string): Promise<Model[]> {
    const r = await get(`${HOSTS.openai}/models`, { authorization: `Bearer ${token}` }); if (!r.ok) throw new AiError("Could not see which models your ChatGPT plan has. Please try again.");
    return (((await r.json()) as any).models ?? []).filter((m: any) => m.visibility === "list").map((m: any) => ({ id: String(m.slug), name: String(m.display_name ?? m.slug) }));
  }
  private async ask(form: Record<string, string>): Promise<any> {
    const r = await fetch(`${HOSTS.auth}/api/accounts/oauth/token`, { method: "POST", body: new URLSearchParams(form), redirect: "error", signal: AbortSignal.timeout(20_000) }), d = (await r.json().catch(() => ({}))) as any;
    if (!r.ok) throw Object.assign(new Error("token request failed"), { code: String(d.error?.code ?? d.error ?? r.status) }); return d;
  }
  /** A working token. The renewing token changes each time, so only one renewal runs at once. */
  private token(): Promise<string> {
    const p = this.kept.plan!; if (p.access && Date.now() < (p.until ?? 0) - 120_000) return Promise.resolve(p.access);
    return (this.refreshing ??= (async () => {
      try {
        const d = await this.ask({ grant_type: "refresh_token", client_id: p.clientId, refresh_token: p.refresh!, resource: RESOURCE });
        Object.assign(p, { access: d.access_token, refresh: d.refresh_token ?? p.refresh, until: Date.now() + (d.expires_in ?? 3600) * 1000 }); this.save(); return p.access!;
      } catch (e) {
        if (!/invalid_grant|refresh_token|token_expired/.test((e as any).code ?? "")) throw new AiError("Could not reach ChatGPT. Please try again in a minute.");
        delete p.access; delete p.refresh; if (this.kept.plan === p && this.kept.use === "chatgpt") delete this.kept.use; this.save(); throw new AiError("ChatGPT needs you to sign in again.", "connect");
      } finally { this.refreshing = undefined; }
    })());
  }
  /** Forgets the key, or ends the ChatGPT sign-in. The app's registration stays, so signing in again does not make a second one. */
  async signOut(): Promise<{ note?: string }> {
    const { host, plan } = this.kept, was = this.kept.use; let note: string | undefined;
    if (was === "chatgpt" && plan?.refresh) {
      const ok = await fetch(`${HOSTS.auth}/api/accounts/oauth/revoke`, { method: "POST", body: new URLSearchParams({ token: plan.refresh, token_type_hint: "refresh_token", client_id: plan.clientId }), redirect: "error", signal: AbortSignal.timeout(8000) }).then((r) => r.ok, () => false);
      if (!ok) note = "Signed out here, but ChatGPT did not confirm it. You can also disconnect Dottie in ChatGPT settings.";
    }
    this.trying = undefined; this.problem = undefined; this.kept = { host, ...(this.mine ? { off: true } : {}), ...(plan ? { plan: { clientId: plan.clientId, ...(plan.sub ? { sub: plan.sub } : {}), ...(plan.email ? { email: plan.email } : {}) } } : {}) }; this.save(); return note ? { note } : {};
  }
}
