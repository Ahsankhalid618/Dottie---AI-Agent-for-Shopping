import { chromium, type Browser } from "playwright-core";
import { AiError } from "./ai.ts";
/** Uses the Chrome already installed, with a fresh empty profile. Set CHROME_PATH to use another build. */
export const openBrowser = (headless = true, args: string[] = []): Promise<Browser> =>
  chromium.launch(process.env.CHROME_PATH ? { headless, args, executablePath: process.env.CHROME_PATH } : { headless, args, channel: "chrome" })
    .catch((e: Error) => { throw /is not found|doesn't exist/.test(e.message) ? new AiError("This part needs Google Chrome. Install it, or set CHROME_PATH to another Chromium browser.") : e; });
