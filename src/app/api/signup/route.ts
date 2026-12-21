import { signup } from "@/server/accounts";
import { json, readInput, safeRoute, sameOrigin, setSession } from "@/server/http";
import { consumeRateLimit, requestBucket } from "@/server/rate-limit";
import { signupSchema } from "@/server/validation";

export const POST = safeRoute(async (request) => {
  if (!sameOrigin(request)) return json({ error: "Origin not allowed." }, 403);
  const input = await readInput(request, signupSchema);
  if (input.error) return input.error;

  const limit = await consumeRateLimit("signup", requestBucket(request.headers));
  if (!limit.allowed) return json({ error: "Try again later." }, 429, { "Retry-After": String(limit.retryAfter) });

  const token = await signup(input.data);
  if (!token) return json({ error: "This email is already registered." }, 409);
  return setSession(json({ ok: true }, 201), token, request);
});
