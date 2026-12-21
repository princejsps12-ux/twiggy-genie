import type { NextRequest } from "next/server";
import { mcpTokens } from "@/db/schema";
import { authenticateToken } from "../accounts";
import { readBearer } from "../credentials";
import { accountFromRequest, json, sameOrigin } from "../http";
import { CommerceError } from "./rules";

export async function commerceRoute(request: NextRequest, execute: (userId: string) => Promise<Response>) {
  if (!sameOrigin(request)) return json({ error: { code: "ORIGIN_NOT_ALLOWED", message: "Origin not allowed." } }, 403);
  try {
    const authorization = request.headers.get("authorization");
    const account = authorization === null
      ? await accountFromRequest(request)
      : await authenticateToken(readBearer(authorization), mcpTokens);
    if (!account) return json({ error: { code: "UNAUTHORIZED", message: "Sign in or send a valid bearer token." } }, 401);
    return await execute(account.userId);
  } catch (error) {
    if (error instanceof CommerceError) return json({ error: { code: error.code, message: error.message } }, error.status);
    console.error("Commerce route failed", {
      path: request.nextUrl.pathname, code: (error as { code?: string }).code ?? "internal",
    });
    return json({ error: { code: "INTERNAL_ERROR", message: "Request could not be completed." } }, 500);
  }
}

export const invalidCommerceInput = () => json({ error: { code: "INVALID_INPUT", message: "Invalid commerce input." } }, 400);
