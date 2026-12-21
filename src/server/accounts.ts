import { eq, sql } from "drizzle-orm";
import type { z } from "zod";
import { getDatabase } from "../db/client";
import { mcpTokens, profiles, sessions, users } from "../db/schema";
import { credentialIsActive, digestToken, hashPassword, newToken, validTokenShape, verifyPassword } from "./credentials";
import { findArea, savedArea } from "./catalog";
import type { evalProfileSchema, profileSchema, signupSchema } from "./validation";

const dayMs = 86_400_000;
export const evalLifetimeMs = 7 * dayMs;
export const sessionLifetimeSeconds = 7 * dayMs / 1000;
export const sessionCookie = "twiggy_session";

type ProfileInput = z.infer<typeof profileSchema>;

function profileValues(input: ProfileInput) {
  const area = input.area && input.area !== "centre" ? findArea(input.city, input.area) : undefined;
  if (input.area && input.area !== "centre" && !area) throw new Error("Area must belong to the selected city.");
  return {
    city: input.city,
    diet: input.diet,
    allergens: input.allergens,
    address: input.address ?? null,
    lat: area?.[1] ?? null,
    lng: area?.[2] ?? null,
    defaultBudgetPaise: (input.budget ?? 500) * 100,
  };
}

export async function signup(input: z.infer<typeof signupSchema>) {
  const passwordHash = await hashPassword(input.password);
  const token = newToken();
  const expiresAt = new Date(Date.now() + sessionLifetimeSeconds * 1000);
  return getDatabase().transaction(async (tx) => {
    const [user] = await tx.insert(users).values({ email: input.email, passwordHash, kind: "regular" })
      .onConflictDoNothing({ target: users.email }).returning({ id: users.id });
    if (!user) return null;

    await tx.insert(profiles).values({ userId: user.id, ...profileValues(input.profile) });
    await tx.insert(sessions).values({ userId: user.id, tokenHash: digestToken(token), expiresAt });
    return token;
  });
}

export async function login(email: string, password: string) {
  const [user] = await getDatabase().select({ id: users.id, passwordHash: users.passwordHash })
    .from(users).where(eq(users.email, email));
  const valid = await verifyPassword(password, user?.passwordHash ?? null);
  if (!user || !valid) return null;

  const token = newToken();
  const expiresAt = new Date(Date.now() + sessionLifetimeSeconds * 1000);
  await getDatabase().insert(sessions).values({ userId: user.id, tokenHash: digestToken(token), expiresAt });
  return token;
}

export async function logout(token: string | undefined) {
  if (!validTokenShape(token)) return;
  await getDatabase().update(sessions).set({ revokedAt: new Date() }).where(eq(sessions.tokenHash, digestToken(token)));
}

export async function authenticateToken(
  token: string | null | undefined,
  store: typeof sessions | typeof mcpTokens,
) {
  if (!validTokenShape(token)) return null;
  const [result] = await getDatabase().select({
    userId: store.userId,
    kind: users.kind,
    expiresAt: store.expiresAt,
    revokedAt: store.revokedAt,
    userExpiresAt: users.expiresAt,
  }).from(store).innerJoin(users, eq(users.id, store.userId)).where(eq(store.tokenHash, digestToken(token)));

  return result && credentialIsActive(result) ? result : null;
}

export async function mintEvalToken(input: z.infer<typeof evalProfileSchema>) {
  const token = newToken();
  const expiresAt = new Date(Date.now() + evalLifetimeMs);
  await getDatabase().transaction(async (tx) => {
    const [user] = await tx.insert(users).values({ kind: "eval", expiresAt }).returning({ id: users.id });
    await tx.insert(profiles).values({ userId: user.id, ...profileValues(input) });
    await tx.insert(mcpTokens).values({ userId: user.id, tokenHash: digestToken(token), expiresAt });
  });
  return token;
}

export async function mintAccountMcpToken(userId: string) {
  const token = newToken();
  const expiresAt = new Date(Date.now() + 30 * dayMs);
  await getDatabase().insert(mcpTokens).values({ userId, tokenHash: digestToken(token), expiresAt });
  return token;
}

export async function readProfile(userId: string) {
  const [profile] = await getDatabase().select().from(profiles).where(eq(profiles.userId, userId));
  return profile ? { ...profile, area: savedArea(profile.city, profile.lat, profile.lng) } : undefined;
}

export async function replaceProfile(userId: string, input: ProfileInput) {
  const [profile] = await getDatabase().update(profiles).set({
    ...profileValues(input),
    version: sql`${profiles.version} + 1`,
  }).where(eq(profiles.userId, userId)).returning();
  return profile ? { ...profile, area: savedArea(profile.city, profile.lat, profile.lng) } : undefined;
}
