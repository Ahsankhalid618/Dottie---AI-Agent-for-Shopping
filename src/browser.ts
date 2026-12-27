import { chromium, type Browser } from "playwright-core";
/** Uses the Chrome already installed, with a fresh empty profile. Set CHROME_PATH to use another build. */
export const openBrowser = (headless = true, args: string[] = []): Promise<Browser> =>
  chromium.launch(process.env.CHROME_PATH ? { headless, args, executablePath: process.env.CHROME_PATH } : { headless, args, channel: "chrome" });
