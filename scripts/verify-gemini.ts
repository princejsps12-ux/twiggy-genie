import nextEnv from "@next/env";
import { verifyGeminiModel } from "../src/server/gemini";

nextEnv.loadEnvConfig(process.cwd(), true);
try {
  const key = process.env.GEMINI_API_KEY;
  if (!key) throw new Error("GEMINI_API_KEY is required.");
  const result = await verifyGeminiModel(key, process.env.GEMINI_MODEL);
  console.log(`Verified ${result.model}${result.usedFallback ? " (Flash fallback)" : ""}.`);
} catch (error) {
  console.error(error instanceof Error ? error.message : "Gemini verification failed.");
  process.exitCode = 1;
}
