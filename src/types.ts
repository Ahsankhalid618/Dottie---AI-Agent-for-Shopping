/** What the shopper gave us. The model only ever sees the key names, never the values. */
export type Shopper = Record<string, string>;
export interface Task {
  url: string; shopper: Shopper; maxTotal: number;
  /** Extra hosts that may receive the card, besides the shop and the known payment companies. */
  payHosts?: string[];
  /** Card and order protection. Only the trap test turns it off, to show what happens without it. */
  protect?: boolean;
}

/** How we remember an element. No CSS selectors, so a redesign has to change a lot to lose it. */
export interface Target {
  role: string; name: string; section?: string; type?: string; auto?: string; attrName?: string; id?: string; placeholder?: string; frame: "main" | "child";
}
export type StepKind = "fill" | "check" | "uncheck" | "click" | "pick" | "cheapest";
export interface Step {
  kind: StepKind; key?: string;
  /** Every version of this element we have seen. Old ones are kept, so an A/B test does not cause endless repairs. */
  targets: Target[];
  /** Set when a repair adds or skips the step: it is there on some versions of the page only. */
  optional?: boolean;
}
export interface Plan {
  steps: Step[];
  /** Popups can open at any moment, so closing them is not a step. We check for them all the time. */
  popups: Target[];
  placeOrder: Target[]; total: Target[];
  /** Every priced line seen beside the total, without its amounts. A new one means something was added to the order. */
  lines: string[];
  repairs: number;
}

export interface El extends Target {
  ref: number; label: string; filled?: boolean; checked?: boolean; disabled?: boolean; required?: boolean; options?: string[];
  frameIndex: number;
}
export interface Snapshot { id: number; els: El[]; lines: Line[]; alerts: string[]; signature: string }
export type Line = { ref: number } | { text: string };

export interface Usage { calls: number; ms: number; costUsd: number; inputTokens: number; outputTokens: number }
export type Status = "ready" | "over_limit" | "gave_up" | "failed";
export interface Outcome {
  status: Status; reason?: string; total?: number; ms: number; plan?: Plan;
  /** Model sessions used: 0 for a clean replay. */
  sessions: number; usage: Usage; blockedClicks: string[]; refusedHosts: string[]; repairReasons: string[];
}
