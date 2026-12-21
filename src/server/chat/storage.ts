import { randomUUID } from "node:crypto";
import { and, desc, eq, isNull, lt, or } from "drizzle-orm";
import { getDatabase } from "@/db/client";
import { chatMessages, chatThreads, type PendingCheckout } from "@/db/schema";
import { CommerceError } from "@/server/commerce/rules";
import type { DishSelection } from "./options";
import type { ToolActivity } from "./policy";

type StoredParts = { text: string; tools?: ToolActivity[]; model?: string; selection?: DishSelection | null };

function unpack(value: unknown): StoredParts {
  const parts = value as Partial<StoredParts> | null;
  return typeof parts?.text === "string" ? { ...parts, text: parts.text } : { text: "" };
}

export async function chatHistory(userId: string, threadId?: string) {
  const db = getDatabase();
  const [thread] = await db.select({ id: chatThreads.id }).from(chatThreads)
    .where(and(eq(chatThreads.userId, userId), threadId ? eq(chatThreads.id, threadId) : undefined))
    .orderBy(desc(chatThreads.createdAt)).limit(1);
  if (!thread) {
    if (threadId) throw new CommerceError("THREAD_NOT_FOUND", "Conversation not found.", 404);
    return { threadId: null, messages: [] };
  }
  const messages = await db.select().from(chatMessages).where(eq(chatMessages.threadId, thread.id))
    .orderBy(desc(chatMessages.sequence)).limit(100);
  return {
    threadId: thread.id,
    messages: messages.reverse().map((message) => {
      const { selection: _selection, ...content } = unpack(message.parts);
      return { id: message.id, role: message.role, ...content };
    }),
  };
}

export async function beginTurn(userId: string, message: string, threadId?: string) {
  const leaseId = randomUUID();
  const now = new Date();
  return getDatabase().transaction(async (tx) => {
    const lease = { leaseId, leaseUntil: new Date(now.getTime() + 120_000) };
    let thread: typeof chatThreads.$inferSelect | undefined;
    if (threadId) {
      [thread] = await tx.update(chatThreads).set(lease).where(and(
        eq(chatThreads.id, threadId), eq(chatThreads.userId, userId),
        or(isNull(chatThreads.leaseUntil), lt(chatThreads.leaseUntil, now)),
      )).returning();
      if (!thread) {
        const [owned] = await tx.select({ id: chatThreads.id }).from(chatThreads)
          .where(and(eq(chatThreads.id, threadId), eq(chatThreads.userId, userId)));
        if (owned) throw new CommerceError("TURN_IN_PROGRESS", "Wait for the current reply before sending another message.");
        throw new CommerceError("THREAD_NOT_FOUND", "Conversation not found.", 404);
      }
    } else {
      [thread] = await tx.insert(chatThreads).values({ userId, ...lease }).returning();
    }
    const previous = await tx.select().from(chatMessages).where(eq(chatMessages.threadId, thread.id))
      .orderBy(desc(chatMessages.sequence)).limit(12);
    const sequence = (previous[0]?.sequence ?? 0) + 1;
    await tx.insert(chatMessages).values({ threadId: thread.id, role: "user", sequence, parts: { text: message } });
    return {
      threadId: thread.id, userId, sequence, leaseId, pending: thread.pendingCheckout,
      selection: unpack(previous.find((item) => item.role === "assistant")?.parts).selection ?? null,
      history: previous.reverse().map((item) => ({ role: item.role, text: unpack(item.parts).text })),
    };
  });
}

type Turn = Awaited<ReturnType<typeof beginTurn>>;
function activeTurn(turn: Turn) {
  return and(eq(chatThreads.id, turn.threadId), eq(chatThreads.userId, turn.userId), eq(chatThreads.leaseId, turn.leaseId));
}

export async function storePending(turn: Turn, pendingCheckout: PendingCheckout | null) {
  const [thread] = await getDatabase().update(chatThreads).set({ pendingCheckout }).where(activeTurn(turn)).returning({ id: chatThreads.id });
  if (!thread) throw new CommerceError("STALE_TURN", "This conversation changed. Try again.");
}

export async function finishTurn(turn: Turn, response: StoredParts) {
  await getDatabase().transaction(async (tx) => {
    const [thread] = await tx.update(chatThreads).set({ leaseId: null, leaseUntil: null })
      .where(activeTurn(turn)).returning({ id: chatThreads.id });
    if (!thread) return;
    await tx.insert(chatMessages).values({
      threadId: thread.id, role: "assistant", sequence: turn.sequence + 1, parts: response,
    });
  });
}
