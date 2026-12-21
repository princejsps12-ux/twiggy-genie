import type { ChatCart, ToolActivity } from "./policy";

export type ChatEvent =
  | { type: "thread"; id: string }
  | { type: "text"; delta: string }
  | { type: "tool"; activity: ToolActivity }
  | { type: "cart"; cart: ChatCart }
  | { type: "done"; model?: string };

export interface ChatMessage {
  id: string;
  role: string;
  text: string;
  tools?: ToolActivity[];
  model?: string;
}
