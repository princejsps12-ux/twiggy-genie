import { isIP } from "node:net";
import { lt, sql } from "drizzle-orm";
import { getDatabase } from "../db/client";
import { rateLimits } from "../db/schema";
import { digestToken } from "./credentials";

const hourMs = 3_600_000;
export const limits = { signup: 30, login: 90, "eval-token": 600, "mcp-token": 30 } as const;

export function requestBucket(headers: Headers, onVercel = process.env.VERCEL === "1") {
  const candidate = onVercel ? headers.get("x-vercel-forwarded-for")?.trim() : undefined;
  return candidate && isIP(candidate) ? digestToken(candidate) : "local-or-unknown";
}

export function rateWindow(now = Date.now()) {
  const startsAt = new Date(Math.floor(now / hourMs) * hourMs);
  return { startsAt, retryAfter: Math.ceil((startsAt.getTime() + hourMs - now) / 1000) };
}

export async function consumeRateLimit(scope: keyof typeof limits, key: string) {
  const maximum = limits[scope];
  const { startsAt, retryAfter } = rateWindow();
  const [row] = await getDatabase().insert(rateLimits).values({
    scope, key, windowStart: startsAt, count: 1,
  }).onConflictDoUpdate({
    target: [rateLimits.scope, rateLimits.key, rateLimits.windowStart],
    set: { count: sql`${rateLimits.count} + 1` },
    setWhere: lt(rateLimits.count, maximum),
  }).returning({ count: rateLimits.count });
  return { allowed: Boolean(row), retryAfter };
}
