import { readProfile, replaceProfile } from "@/server/accounts";
import { accountFromRequest, json, readInput, safeRoute, sameOrigin } from "@/server/http";
import { profileSchema } from "@/server/validation";

export const GET = safeRoute(async (request) => {
  const account = await accountFromRequest(request);
  if (!account) return json({ error: "Sign in required." }, 401);
  const profile = await readProfile(account.userId);
  return profile ? json({ profile }) : json({ error: "Profile not found." }, 404);
});

export const PUT = safeRoute(async (request) => {
  if (!sameOrigin(request)) return json({ error: "Origin not allowed." }, 403);
  const account = await accountFromRequest(request);
  if (!account) return json({ error: "Sign in required." }, 401);
  const input = await readInput(request, profileSchema);
  if (input.error) return input.error;

  const profile = await replaceProfile(account.userId, input.data);
  return profile ? json({ profile }) : json({ error: "Profile not found." }, 404);
});
