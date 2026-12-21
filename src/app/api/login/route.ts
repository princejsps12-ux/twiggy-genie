import { login } from "@/server/accounts";
import { json, readInput, safeRoute, sameOrigin, setSession } from "@/server/http";
import { consumeRateLimit, requestBucket } from "@/server/rate-limit";
import { credentialSchema } from "@/server/validation";

export const POST = safeRoute(async (request) => {
  if (!sameOrigin(request)) return json({ error: "Origin not allowed." }, 403);
  const input = await readInput(request, credentialSchema);
  if (input.error) return input.error;

  const limit = await consumeRateLimit("login", requestBucket(request.headers));
  if (!limit.allowed) return json({ error: "Try again later." }, 429, { "Retry-After": String(limit.retryAfter) });

  const token = await login(input.data.email, input.data.password);
  if (!token) return json({ error: "Email or password is incorrect." }, 401);
  return setSession(json({ ok: true }), token, request);
});
