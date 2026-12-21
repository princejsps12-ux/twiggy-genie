import { timingSafeEqual } from "node:crypto";
import { diagnoseGemini } from "@/server/gemini";
import { digestToken, readBearer } from "@/server/credentials";
import { json } from "@/server/http";

export const maxDuration = 60;

export async function POST(request: Request) {
  if (process.env.NODE_ENV === "production") return json({ error: "Not found." }, 404);
  const secret = process.env.MODEL_DIAGNOSTICS_TOKEN;
  const supplied = readBearer(request.headers.get("authorization"));
  if (process.env.MODEL_DIAGNOSTICS_ENABLED !== "1" || !secret || !supplied || !timingSafeEqual(Buffer.from(digestToken(secret)), Buffer.from(digestToken(supplied)))) {
    return json({ error: "Not found." }, 404);
  }
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) return json({ error: "Gemini key missing." }, 503);
  try {
    return json(await diagnoseGemini(apiKey));
  } catch (error) {
    console.warn("gemini.production_probe_failed", { message: error instanceof Error ? error.message.replaceAll(apiKey, "[redacted]") : "Unknown error" });
    return json({ error: "Gemini diagnostics did not complete." }, 502);
  }
}
