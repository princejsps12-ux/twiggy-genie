import { mintEvalToken } from "@/server/accounts";
import { json, readInput, safeRoute } from "@/server/http";
import { consumeRateLimit, requestBucket } from "@/server/rate-limit";
import { evalProfileSchema } from "@/server/validation";

export const POST = safeRoute(async (request) => {
  const input = await readInput(request, evalProfileSchema);
  if (input.error) return input.error;

  const limit = await consumeRateLimit("eval-token", requestBucket(request.headers));
  if (!limit.allowed) return json({ error: "Try again later." }, 429, { "Retry-After": String(limit.retryAfter) });
  return json({ token: await mintEvalToken(input.data) });
});
