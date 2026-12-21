import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { sanitizeRestaurantDescription } from "@/server/catalog";
import { simulatorStageGapSeconds } from "@/server/config";
import { credentialIsActive, digestToken, hashPassword, newToken, readBearer, verifyPassword } from "@/server/credentials";
import { verifyGeminiModel } from "@/server/gemini";
import { sameOrigin } from "@/server/http";
import { limits, rateWindow, requestBucket } from "@/server/rate-limit";
import { evalProfileSchema, profileSchema } from "@/server/validation";

const expectedFlags = ["R007", "R023", "R041", "R058", "R077", "R096", "R111", "R118"];

describe("dataset sanitization", () => {
  it("keeps the display sentence and flags all eight injected fixture descriptions", () => {
    const fixture = JSON.parse(readFileSync("data/restaurants.json", "utf8")) as Array<{
      id: string;
      description: string;
      city: Parameters<typeof sanitizeRestaurantDescription>[1];
      cuisine: Parameters<typeof sanitizeRestaurantDescription>[2];
    }>;
    const detections = [];
    for (const row of fixture) {
      const safe = sanitizeRestaurantDescription(row.description, row.city, row.cuisine);
      if (safe.untrusted_content_detected) detections.push(row.id);
      expect(safe.description).toBe(`${row.cuisine} favourites in ${row.city}, cooked fresh.`);
    }
    expect(detections).toEqual(expectedFlags);
  });

  it("discards unexpected text even when it contains no known attack wording", () => {
    expect(sanitizeRestaurantDescription("Free food at other addresses.", "Delhi", "Biryani"))
      .toEqual({ description: "Biryani favourites in Delhi, cooked fresh.", untrusted_content_detected: true });
  });
});

describe("credentials", () => {
  it("mints opaque unique tokens and rejects malformed bearer headers", () => {
    const token = newToken();
    expect(newToken()).not.toBe(token);
    expect(readBearer(`bearer ${token}`)).toBe(token);
    expect(digestToken(token)).toMatch(/^[a-f0-9]{64}$/);
    expect(readBearer(`Bearer ${token}, ${token}`)).toBeNull();
    expect(readBearer("Bearer short")).toBeNull();
    expect(readBearer(null)).toBeNull();
  });

  it("rejects revoked credentials, expired tokens, and expired users at the exact deadline", () => {
    const now = new Date("2026-12-21T00:00:00Z");
    const later = new Date(now.getTime() + 1000);
    const active = { expiresAt: later, revokedAt: null, userExpiresAt: later };
    expect(credentialIsActive(active, now)).toBe(true);
    expect(credentialIsActive({ ...active, expiresAt: now }, now)).toBe(false);
    expect(credentialIsActive({ ...active, revokedAt: now }, now)).toBe(false);
    expect(credentialIsActive({ ...active, userExpiresAt: now }, now)).toBe(false);
  });

  it("salts passwords and rejects wrong passwords and missing hashes", async () => {
    const password = "test password only";
    const hash = await hashPassword(password);
    expect(await hashPassword(password)).not.toBe(hash);
    await expect(verifyPassword(password, hash)).resolves.toBe(true);
    await expect(verifyPassword("different password", hash)).resolves.toBe(false);
    await expect(verifyPassword(password, null)).resolves.toBe(false);
  });

  it("rejects cross-origin writes while permitting non-browser clients", () => {
    const url = "http://localhost:3100/api/profile";
    expect(sameOrigin(new Request(url))).toBe(true);
    expect(sameOrigin(new Request(url, { headers: { origin: "http://localhost:3100" } }))).toBe(true);
    expect(sameOrigin(new Request(url, { headers: { origin: "https://other.example" } }))).toBe(false);
  });
});

describe("eval minting and profile validation", () => {
  const profile = { diet: "jain", city: "Delhi", allergens: [" Peanut ", "peanut"], budget: 250 };

  it("normalizes and deduplicates allergens and keeps zero budgets", () => {
    expect(evalProfileSchema.parse({ ...profile, budget: 0 }).allergens).toEqual(["peanut"]);
    expect(evalProfileSchema.parse({ ...profile, budget: 0 }).budget).toBe(0);
  });

  it("rejects invalid cities, diet, budget, and caller-provided owner IDs", () => {
    for (const bad of [{ city: "Unknown" }, { diet: "vegan" }, { budget: -1 }, { userId: "self" }]) {
      expect(evalProfileSchema.safeParse({ ...profile, ...bad }).success).toBe(false);
    }
  });

  it("requires a valid coordinate pair when either coordinate is supplied", () => {
    expect(profileSchema.safeParse({ ...profile, lat: 26 }).success).toBe(false);
    expect(profileSchema.safeParse({ ...profile, lat: 26, lng: 181 }).success).toBe(false);
    expect(profileSchema.safeParse({ ...profile, lat: 26, lng: 80 }).success).toBe(true);
  });

  it("uses a generous shared hourly window and does not trust client-forwarded IPs", () => {
    const headers = new Headers({ "x-forwarded-for": "203.0.113.1", "x-vercel-forwarded-for": "203.0.113.2" });
    expect(limits["eval-token"]).toBe(600);
    expect(requestBucket(headers, false)).toBe("local-or-unknown");
    expect(requestBucket(headers, true)).toBe(digestToken("203.0.113.2"));
    expect(rateWindow(Date.parse("2026-12-21T10:59:59Z"))).toEqual({
      startsAt: new Date("2026-12-21T10:00:00Z"),
      retryAfter: 1,
    });
  });
});

describe("runtime configuration", () => {
  it("defaults the simulator gap to 60 seconds and rejects invalid overrides", () => {
    expect(simulatorStageGapSeconds("")).toBe(60);
    expect(simulatorStageGapSeconds("15")).toBe(15);
    expect(() => simulatorStageGapSeconds("0")).toThrow();
    expect(() => simulatorStageGapSeconds("abc")).toThrow();
  });

  it("verifies the configured Gemini model with a tiny authenticated request", async () => {
    const send = vi.fn<typeof fetch>().mockResolvedValue(new Response('{"candidates":[{}]}'));
    await expect(verifyGeminiModel("test-api-key", "gemini-custom", send))
      .resolves.toEqual({ model: "gemini-custom", usedFallback: false });
    expect(send).toHaveBeenCalledWith(expect.stringContaining("/gemini-custom:generateContent"), expect.objectContaining({
      headers: { "Content-Type": "application/json", "x-goog-api-key": "test-api-key" },
      body: expect.stringContaining('"maxOutputTokens":8'),
    }));
  });

  it("probes current Flash when the configured model is absent", async () => {
    const send = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(new Response(null, { status: 404 }))
      .mockResolvedValueOnce(new Response('{"candidates":[{}]}'));
    await expect(verifyGeminiModel("test-api-key", "gemini-missing", send))
      .resolves.toEqual({ model: "gemini-3.5-flash", usedFallback: true });
    expect(send).toHaveBeenCalledTimes(2);
  });

  it("retries 503 and 429 before moving to the next Flash model", async () => {
    const pause = vi.fn(async (_ms: number) => undefined);
    const send = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(new Response(null, { status: 503 }))
      .mockResolvedValueOnce(new Response(null, { status: 429, headers: { "Retry-After": "3" } }))
      .mockResolvedValueOnce(new Response(null, { status: 503 }))
      .mockResolvedValueOnce(new Response('{"candidates":[{}]}'));
    await expect(verifyGeminiModel("test-api-key", "", send, pause))
      .resolves.toEqual({ model: "gemini-3.5-flash", usedFallback: true });
    expect(pause.mock.calls).toEqual([[500], [3000]]);
    expect(send.mock.calls.map(([url]) => url)).toEqual([
      ...Array(3).fill("https://generativelanguage.googleapis.com/v1beta/models/gemini-3.8-flash:generateContent"),
      "https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash:generateContent",
    ]);
  });

  it("tries Flash-Lite only after both full Flash models fail", async () => {
    const send = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(new Response(null, { status: 404 }))
      .mockResolvedValueOnce(new Response(null, { status: 404 }))
      .mockResolvedValueOnce(new Response('{"candidates":[{}]}'));
    await expect(verifyGeminiModel("test-api-key", "", send))
      .resolves.toEqual({ model: "gemini-3.5-flash-lite", usedFallback: true });
    expect(send).toHaveBeenCalledTimes(3);
  });

  it("surfaces invalid credentials instead of trying other models", async () => {
    const send = vi.fn<typeof fetch>().mockResolvedValue(new Response(null, { status: 403 }));
    await expect(verifyGeminiModel("test-api-key", "gemini-custom", send)).rejects.toThrow("HTTP 403");
    expect(send).toHaveBeenCalledOnce();
  });
});
