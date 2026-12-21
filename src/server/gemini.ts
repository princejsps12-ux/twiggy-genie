const defaultFlash = "gemini-3.8-flash";
const fallbackModels = ["gemini-3.5-flash", "gemini-3.5-flash-lite"];
const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

function retryDelay(response: Response, attempt: number) {
  const retryAfter = response.headers.get("Retry-After");
  if (!retryAfter) return 500 * 2 ** attempt;
  const seconds = Number(retryAfter);
  const ms = Number.isFinite(seconds) ? seconds * 1000 : Date.parse(retryAfter) - Date.now();
  return Number.isFinite(ms) ? Math.min(5000, Math.max(500 * 2 ** attempt, ms)) : 500 * 2 ** attempt;
}

export async function verifyGeminiModel(
  apiKey: string,
  configuredModel = process.env.GEMINI_MODEL,
  send: typeof fetch = fetch,
  pause = wait,
) {
  const preferred = configuredModel?.trim() || defaultFlash;
  const candidates = [...new Set([preferred, ...fallbackModels])];
  let lastFailure = "No Flash model could be verified.";

  for (const model of candidates) {
    if (!/^gemini-[a-z0-9.-]+$/i.test(model)) continue;

    for (let attempt = 0; attempt < 3; attempt++) {
      const response = await send(
        `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
          body: JSON.stringify({
            contents: [{ parts: [{ text: "Reply OK." }] }],
            generationConfig: { maxOutputTokens: 8 },
          }),
          signal: AbortSignal.timeout(12_000),
        },
      ).catch((error: unknown) => {
        if (error instanceof Error && error.name === "TimeoutError") return null;
        throw error;
      });

      if (!response) {
        lastFailure = `Gemini probe for ${model} timed out.`;
        break;
      }

      if (response.ok) {
        const result = await response.json() as { candidates?: unknown[] };
        if (result.candidates?.length) return { model, usedFallback: model !== preferred };
        lastFailure = `Gemini returned no candidates for ${model}.`;
        break;
      }

      await response.body?.cancel();
      lastFailure = `Gemini probe for ${model} returned HTTP ${response.status}.`;
      if (response.status === 404) break;
      if (response.status !== 429 && response.status !== 503) throw new Error(lastFailure);
      if (attempt < 2) await pause(retryDelay(response, attempt));
    }
  }

  throw new Error(lastFailure);
}

export function safeModelError(error: unknown, apiKey: string) {
  const source = error as { statusCode?: number; status?: number; message?: string; responseBody?: string };
  const raw = source?.message ?? "Provider request failed.";
  return { status: source?.statusCode ?? source?.status ?? null, message: apiKey ? raw.replaceAll(apiKey, "[redacted]") : raw };
}

export async function diagnoseGemini(apiKey: string) {
  const root = "https://generativelanguage.googleapis.com/v1beta/models";
  const headers = { "Content-Type": "application/json", "x-goog-api-key": apiKey };
  const inventory: string[] = [];
  let pageToken: string | undefined;
  do {
    const query = new URLSearchParams({ pageSize: "100" });
    if (pageToken) query.set("pageToken", pageToken);
    const response = await fetch(root + "?" + query, { headers, signal: AbortSignal.timeout(10_000) });
    const list = await response.json() as { models?: { name: string; supportedGenerationMethods?: string[] }[]; nextPageToken?: string; error?: { message: string } };
    if (!response.ok) console.warn("gemini.inventory_failed", { status: response.status, message: list.error?.message.replaceAll(apiKey, "[redacted]") });
    inventory.push(...(list.models ?? []).filter((model) => model.supportedGenerationMethods?.includes("generateContent")).map((model) => model.name.replace(/^models\//, "")));
    pageToken = list.nextPageToken;
  } while (pageToken);
  const fullFlash = inventory.filter((name) => /^gemini-\d+\.\d+-flash$/.test(name))
    .sort((left, right) => right.localeCompare(left, undefined, { numeric: true }));
  const candidates = [...new Set([process.env.GEMINI_MODEL || defaultFlash, "gemini-3.5-flash", ...fullFlash, "gemini-3-flash-preview", "gemini-3.5-flash-lite"])];
  const results = await Promise.all(candidates.filter((name) => /^gemini-[a-z0-9.-]+$/i.test(name)).map(async (model) => {
    let record;
    try {
      const response = await fetch(`${root}/${model}:generateContent`, {
        method: "POST", headers, signal: AbortSignal.timeout(22_000),
        body: JSON.stringify({ contents: [{ parts: [{ text: "Reply OK." }] }], generationConfig: { maxOutputTokens: 8 } }),
      });
      const payload = await response.json() as { candidates?: unknown[]; error?: { status?: string; message: string } };
      record = {
        model, status: response.status, provider_status: payload.error?.status ?? null,
        message: (payload.error?.message ?? (payload.candidates?.length ? "Generated a response." : "No candidates returned.")).replaceAll(apiKey, "[redacted]"),
        answered: response.ok && Boolean(payload.candidates?.length),
      };
    } catch (error) {
      record = { model, ...safeModelError(error, apiKey), provider_status: error instanceof Error ? error.name : null, answered: false };
    }
    console.info("gemini.production_probe", record);
    return record;
  }));
  return { inventory, results };
}
