import type { NextRequest } from "next/server";
import { z } from "zod";
import { readProfile } from "@/server/accounts";
import { commerceRoute, invalidCommerceInput } from "@/server/commerce/rest";
import { viewCart } from "@/server/commerce/service";
import type { ChatEvent, ModelUsage } from "@/server/chat/events";
import { streamGenieAnswer } from "@/server/chat/model";
import { runChatTurn, type ToolActivity } from "@/server/chat/policy";
import { beginTurn, chatHistory, finishTurn, storePending } from "@/server/chat/storage";
import { json, readInput } from "@/server/http";

export const maxDuration = 120;

const threadInput = z.strictObject({ thread_id: z.uuid().optional() });
const messageInput = threadInput.extend({ message: z.string().trim().min(1).max(1200) });

export function GET(request: NextRequest) {
  return commerceRoute(request, async (userId) => {
    const input = threadInput.safeParse(Object.fromEntries(request.nextUrl.searchParams));
    if (!input.success) return invalidCommerceInput();
    const history = await chatHistory(userId, input.data.thread_id);
    return json({ ...history, cart: await viewCart(userId, {}) });
  });
}

export function POST(request: NextRequest) {
  return commerceRoute(request, async (userId) => {
    const input = await readInput(request, messageInput);
    if (input.error) return input.error;
    const profile = await readProfile(userId);
    if (!profile) return json({ error: "Dining profile not found." }, 404);

    const { message, thread_id } = input.data;
    const turn = await beginTurn(userId, message, thread_id);
    const encoder = new TextEncoder();
    let cancelled = false;
    const stream = new ReadableStream<Uint8Array>({
      async start(controller) {
        const emit = (event: ChatEvent) => {
          if (!cancelled) controller.enqueue(encoder.encode(JSON.stringify(event) + "\n"));
        };
        let answer = "";
        let model: string | undefined;
        const tools: ToolActivity[] = [];
        const usage = { complete: true, steps: [] as ModelUsage[] };
        let selection = turn.selection;
        const text = (delta: string) => { answer += delta; emit({ type: "text", delta }); };
        const activity = (item: ToolActivity) => { tools.push(item); emit({ type: "tool", activity: item }); };
        emit({ type: "thread", id: turn.threadId });
        try {
          await runChatTurn({
            userId, profileDiet: profile.diet, message, pending: turn.pending, selection,
            setSelection: (value) => { selection = value; },
            setPending: (pending) => storePending(turn, pending),
            text, activity, cart: (cart) => emit({ type: "cart", cart }),
            readOnlyAnswer: async () => {
              model = await streamGenieAnswer({
                userId, profile, message, history: turn.history, text, activity,
                offer: (choices) => { selection = { choices, source: "browse", quantity: 1 }; },
                recordUsage: (step) => {
                  if (step) usage.steps.push(step);
                  else usage.complete = false;
                },
              });
            },
          });
        } catch (error) {
          console.error("genie.turn_failed", { code: (error as { code?: string }).code ?? "internal" });
          if (!answer) text("Genie couldn’t finish that reply. Your cart and any placed orders are available from their current status.");
        } finally {
          try {
            await finishTurn(turn, { text: answer, tools, model, selection });
            emit({ type: "done", model, text: answer, tools, cart: await viewCart(userId, {}), usage });
          } catch (error) {
            console.error("genie.transcript_failed", { code: (error as { code?: string }).code ?? "internal" });
          }
          if (!cancelled) controller.close();
        }
      },
      cancel() { cancelled = true; },
    });
    return new Response(stream, { headers: { "Content-Type": "application/x-ndjson; charset=utf-8", "Cache-Control": "no-store" } });
  });
}
