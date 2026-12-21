import { NextRequest, NextResponse } from "next/server";
import type { z } from "zod";
import { sessions } from "../db/schema";
import { authenticateToken, sessionCookie, sessionLifetimeSeconds } from "./accounts";

export function json(data: unknown, status = 200, headers?: HeadersInit) {
  const responseHeaders = new Headers(headers);
  responseHeaders.set("Cache-Control", "no-store");
  return NextResponse.json(data, { status, headers: responseHeaders });
}

export function sameOrigin(request: Request) {
  const origin = request.headers.get("origin");
  return origin === null || origin === new URL(request.url).origin;
}

export async function readInput<T extends z.ZodType>(request: Request, schema: T) {
  const contentType = request.headers.get("content-type")?.split(";")[0]?.trim();
  if (contentType !== "application/json") {
    return { error: json({ error: "Expected application/json." }, 415) } as const;
  }

  const value: unknown = await request.json().catch(() => null);
  const result = schema.safeParse(value);
  if (!result.success) {
    const issue = result.error.issues[0];
    return { error: json({ error: "Invalid input.", field: issue?.path.join(".") || undefined }, 400) } as const;
  }

  return { data: result.data } as const;
}

export function setSession(response: NextResponse, token: string, request: Request) {
  response.cookies.set(sessionCookie, token, {
    httpOnly: true,
    secure: new URL(request.url).protocol === "https:" || process.env.VERCEL === "1",
    sameSite: "strict",
    path: "/",
    maxAge: token ? sessionLifetimeSeconds : 0,
  });
  return response;
}

export function accountFromRequest(request: NextRequest) {
  return authenticateToken(request.cookies.get(sessionCookie)?.value, sessions);
}

export function safeRoute(handler: (request: NextRequest) => Promise<Response>) {
  return async (request: NextRequest) => {
    try {
      return await handler(request);
    } catch (error) {
      console.error("Request failed", {
        path: request.nextUrl.pathname,
        code: (error as { code?: string }).code ?? "internal",
      });
      return json({ error: "Request could not be completed." }, 500);
    }
  };
}
