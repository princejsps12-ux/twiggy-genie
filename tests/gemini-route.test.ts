import { expect, it, vi } from "vitest";
import { POST } from "@/app/api/internal/gemini/route";
import { newToken } from "@/server/credentials";

it("keeps the diagnostics route locked in production even if its opt-in and token are configured", async () => {
  const token = newToken();
  vi.stubEnv("NODE_ENV", "production");
  vi.stubEnv("MODEL_DIAGNOSTICS_ENABLED", "1");
  vi.stubEnv("MODEL_DIAGNOSTICS_TOKEN", token);
  vi.stubEnv("GEMINI_API_KEY", "synthetic");
  const fetchMock = vi.fn(async () => new Response(JSON.stringify({ models: [], candidates: [{}] })));
  vi.stubGlobal("fetch", fetchMock);
  try {
    const response = await POST(new Request("https://example.com/api/internal/gemini", { method: "POST", headers: { Authorization: `Bearer ${token}` } }));
    expect(response.status).toBe(404);
    expect(fetchMock).not.toHaveBeenCalled();
  } finally {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  }
});
