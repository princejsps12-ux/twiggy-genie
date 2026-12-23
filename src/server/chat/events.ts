import type { ChatCart, ToolActivity } from "./policy";

export type ModelUsage = { model: string; inputTokens: number; outputTokens: number };

export type ChatEvent =
  | { type: "thread"; id: string }
  | { type: "text"; delta: string }
  | { type: "tool"; activity: ToolActivity }
  | { type: "cart"; cart: ChatCart }
  | { type: "done"; model?: string; text: string; tools: ToolActivity[]; cart: ChatCart; usage: { complete: boolean; steps: ModelUsage[] } };

export interface ChatMessage {
  id: string;
  role: string;
  text: string;
  tools?: ToolActivity[];
  model?: string;
}
