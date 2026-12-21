import { logout, sessionCookie } from "@/server/accounts";
import { json, safeRoute, sameOrigin, setSession } from "@/server/http";

export const POST = safeRoute(async (request) => {
  if (!sameOrigin(request)) return json({ error: "Origin not allowed." }, 403);
  await logout(request.cookies.get(sessionCookie)?.value);
  return setSession(json({ ok: true }), "", request);
});
