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
