// Starts Dottie and opens it in the browser. Plain JavaScript, so an old Node gets a clear message instead of a crash.
import { spawn } from "node:child_process";

const [major, minor] = process.versions.node.split(".").map(Number);
if (major < 24 || (major === 24 && minor < 2)) { console.error(`Dottie needs Node 24.2 or later. You have ${process.versions.node}. Get it from https://nodejs.org`); process.exit(1); }

const { startAgent } = await import("./agent/server.ts").catch((e) => { if (e.code !== "ERR_MODULE_NOT_FOUND") throw e; console.error("Run this first: npm ci --omit=dev"); process.exit(1); });
const first = Number(process.env.PORT ?? 4200); let app;
// If the usual port is taken, use the next free one.
for (let port = first; !app; port++) try { app = await startAgent(port); } catch (e) { if (e.code !== "EADDRINUSE" || process.env.PORT || port > first + 20) { console.error(`Dottie could not start: ${e.message}`); process.exit(1); } }
console.log(`\n  Dottie is running at ${app.url}\n  Connect your AI at the top left, then type what you want to buy.\n  Press Ctrl+C to stop.\n`);
if (!process.env.CI && !process.env.NO_OPEN) {
  const [cmd, ...args] = process.platform === "darwin" ? ["open"] : process.platform === "win32" ? ["cmd", "/c", "start", ""] : ["xdg-open"];
  spawn(cmd, [...args, app.url], { stdio: "ignore", detached: true }).on("error", () => { /* the address is printed above */ }).unref();
}
for (const s of ["SIGINT", "SIGTERM"]) process.once(s, async () => { await app.close(); process.exit(0); });
