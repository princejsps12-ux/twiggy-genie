import { PGlite } from "@electric-sql/pglite";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { NextRequest } from "next/server";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import * as schema from "@/db/schema";
import { evalLifetimeMs } from "@/server/accounts";
import { cityCenters } from "@/server/catalog";
import { digestToken } from "@/server/credentials";
import { rateWindow } from "@/server/rate-limit";
import { POST as mintEval } from "@/app/api/eval/token/route";
import { POST as login } from "@/app/api/login/route";
import { POST as logout } from "@/app/api/logout/route";
import { POST as mintAccountToken } from "@/app/api/mcp-token/route";
import { GET as readProfile, PUT as updateProfile } from "@/app/api/profile/route";
import { POST as signup } from "@/app/api/signup/route";
import { POST as mcp } from "@/app/mcp/route";

vi.mock("@/db/client", () => ({ getDatabase: () => database }));

const postgres = new PGlite();
const database = drizzle(postgres, { schema });
const origin = "http://localhost:3100";
const fixture = { city: "Delhi", diet: "veg", allergens: ["peanut"], budget: 350 };

function request(path: string, data?: unknown, headers?: HeadersInit, method = "POST") {
  const merged = new Headers(headers);
  if (data) merged.set("content-type", "application/json");
  return new NextRequest(origin + path, {
    method,
    headers: merged,
    body: data ? JSON.stringify(data) : undefined,
  });
}

function session(response: Response) {
  return response.headers.get("set-cookie")?.split(";")[0] ?? "";
}

function initialize(token?: string) {
  const headers = new Headers({ Accept: "application/json, text/event-stream" });
  if (token) headers.set("Authorization", `Bearer ${token}`);
  return mcp(request("/mcp", {
    jsonrpc: "2.0", id: 1, method: "initialize",
    params: { protocolVersion: "2025-11-25", capabilities: {}, clientInfo: { name: "vitest", version: "1.0.0" } },
  }, headers));
}

beforeAll(async () => {
  await migrate(database, { migrationsFolder: "drizzle" });
  await database.insert(schema.cities).values({ name: "Delhi", ...cityCenters.Delhi });
});
afterAll(async () => { await postgres.close(); });

describe("auth and the MCP endpoint against migrated Postgres", () => {
  it("isolates fresh eval users, hashes tokens, and expires eval credentials after seven days", async () => {
    const first = await mintEval(request("/api/eval/token", fixture));
    const second = await mintEval(request("/api/eval/token", fixture));
    const { token: firstToken } = await first.json();
    const { token: secondToken } = await second.json();

    expect(first.status).toBe(200);
    expect(second.status).toBe(200);
    expect(firstToken).not.toBe(secondToken);
    const [firstRecord] = await database.select().from(schema.mcpTokens).where(eq(schema.mcpTokens.tokenHash, digestToken(firstToken)));
    const [secondRecord] = await database.select().from(schema.mcpTokens).where(eq(schema.mcpTokens.tokenHash, digestToken(secondToken)));
    expect(firstRecord.userId).not.toBe(secondRecord.userId);
    const [user] = await database.select().from(schema.users).where(eq(schema.users.id, firstRecord.userId));
    expect(user.expiresAt?.getTime()).toBe(firstRecord.expiresAt.getTime());
    expect(firstRecord.expiresAt.getTime() - firstRecord.createdAt.getTime()).toBeGreaterThan(evalLifetimeMs - 10_000);

    expect((await initialize(firstToken)).status).toBe(200);
    expect((await initialize()).status).toBe(401);
    await database.update(schema.users).set({ expiresAt: new Date(0) }).where(eq(schema.users.id, firstRecord.userId));
    expect((await initialize(firstToken)).status).toBe(401);
    await database.update(schema.mcpTokens).set({ revokedAt: new Date() }).where(eq(schema.mcpTokens.id, secondRecord.id));
    expect((await initialize(secondToken)).status).toBe(401);
  });

  it("isolates profiles by session and keeps browser credentials out of the MCP trust boundary", async () => {
    const first = { email: "first@example.test", password: "testing-only-1", profile: fixture };
    const second = { email: "second@example.test", password: "testing-only-2", profile: fixture };
    const firstSignup = await signup(request("/api/signup", first));
    const secondSignup = await signup(request("/api/signup", second));
    const firstCookie = session(firstSignup);
    const secondCookie = session(secondSignup);

    expect(firstSignup.status).toBe(201);
    expect(secondSignup.status).toBe(201);
    expect(firstSignup.headers.get("set-cookie")).toMatch(/HttpOnly; SameSite=strict/i);
    expect((await signup(request("/api/signup", first))).status).toBe(409);
    expect((await login(request("/api/login", { ...first, password: "incorrect-password" }))).status).toBe(401);
    const loginResponse = await login(request("/api/login", { email: first.email, password: first.password }));
    expect(loginResponse.status).toBe(200);

    const forged = await updateProfile(request("/api/profile", { ...fixture, userId: "another" }, { Cookie: firstCookie }, "PUT"));
    expect(forged.status).toBe(400);
    const crossOrigin = await updateProfile(request("/api/profile", fixture, { Cookie: firstCookie, Origin: "https://other.example" }, "PUT"));
    expect(crossOrigin.status).toBe(403);
    const saved = await updateProfile(request("/api/profile", { ...fixture, address: "Demo address" }, { Cookie: firstCookie }, "PUT"));
    expect((await saved.json()).profile).toMatchObject({ address: "Demo address", version: 2 });
    const other = await readProfile(request("/api/profile", undefined, { Cookie: secondCookie }, "GET"));
    expect((await other.json()).profile).toMatchObject({ address: null, version: 1 });

    const accountToken = await mintAccountToken(request("/api/mcp-token", undefined, { Cookie: firstCookie }));
    expect((await initialize((await accountToken.json()).token)).status).toBe(200);
    expect((await initialize(firstCookie.split("=")[1])).status).toBe(401);
    await logout(request("/api/logout", undefined, { Cookie: firstCookie }));
    expect((await readProfile(request("/api/profile", undefined, { Cookie: firstCookie }, "GET"))).status).toBe(401);
  });

  it("rejects eval token requests once the database-backed window is full", async () => {
    const windowStart = rateWindow().startsAt;
    await database.update(schema.rateLimits).set({ count: 599 }).where(eq(schema.rateLimits.scope, "eval-token"));
    const allowed = await mintEval(request("/api/eval/token", fixture));
    const blocked = await mintEval(request("/api/eval/token", fixture));
    expect(allowed.status).toBe(200);
    expect(blocked.status).toBe(429);
    expect(Number(blocked.headers.get("Retry-After"))).toBeGreaterThan(0);
    const [counter] = await database.select().from(schema.rateLimits).where(eq(schema.rateLimits.scope, "eval-token"));
    expect(counter).toMatchObject({ count: 600, windowStart });
  });
});
