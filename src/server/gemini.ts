const defaultFlash = "gemini-3.8-flash";
const fallbackFlash = "gemini-3.5-flash-lite";

export async function verifyGeminiModel(
  apiKey: string,
  configuredModel?: string,
  send: typeof fetch = fetch,
) {
  const configured = configuredModel?.trim();
  const preferred = configured || defaultFlash;
  const candidates = [...new Set([preferred, defaultFlash, fallbackFlash])];
  let lastFailure = "No Flash model could be verified.";

  for (const model of candidates) {
    if (!/^gemini-[a-z0-9.-]+$/i.test(model)) continue;

    const response = await send(
      `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
        body: JSON.stringify({
          contents: [{ parts: [{ text: "Reply OK." }] }],
          generationConfig: { maxOutputTokens: 8 },
        }),
        signal: AbortSignal.timeout(15_000),
      },
    ).catch((error: unknown) => {
      if (error instanceof Error && error.name === "TimeoutError") return null;
      throw error;
    });

    if (!response) {
      lastFailure = `Gemini probe for ${model} timed out.`;
      continue;
    }

    if (response.ok) {
      const result = await response.json() as { candidates?: unknown[] };
      if (result.candidates?.length) return { model, usedFallback: model !== preferred };
      lastFailure = `Gemini returned no candidates for ${model}.`;
      continue;
    }

    await response.body?.cancel();
    lastFailure = `Gemini probe for ${model} returned HTTP ${response.status}.`;
    if (response.status !== 404 && response.status !== 503) throw new Error(lastFailure);
  }

  throw new Error(lastFailure);
}
