import { mintAccountMcpToken } from "@/server/accounts";
import { accountFromRequest, json, safeRoute, sameOrigin } from "@/server/http";
import { consumeRateLimit } from "@/server/rate-limit";

export const POST = safeRoute(async (request) => {
  if (!sameOrigin(request)) return json({ error: "Origin not allowed." }, 403);
  const account = await accountFromRequest(request);
  if (!account) return json({ error: "Sign in required." }, 401);

  const limit = await consumeRateLimit("mcp-token", account.userId);
  if (!limit.allowed) return json({ error: "Try again later." }, 429, { "Retry-After": String(limit.retryAfter) });
  return json({ token: await mintAccountMcpToken(account.userId) });
});
