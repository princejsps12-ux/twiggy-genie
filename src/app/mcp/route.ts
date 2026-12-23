import { createMcpHandler, withMcpAuth } from "mcp-handler";
import { mcpTokens } from "@/db/schema";
import { authenticateToken } from "@/server/accounts";
import { registerCommerceTools } from "@/server/commerce/mcp";
import { readBearer } from "@/server/credentials";
import { json, safeRoute, sameOrigin } from "@/server/http";

export const runtime = "nodejs";

const handler = createMcpHandler((server) => registerCommerceTools(server), {
  serverInfo: { name: "twiggy-genie", version: "0.1.0" },
  maxSubscriptions: 0,
  telemetry: false,
});

const authenticatedHandler = withMcpAuth(handler, async (request) => {
  const token = readBearer(request.headers.get("authorization"));
  if (!token) return undefined;

  const account = await authenticateToken(token, mcpTokens);
  if (!account) return undefined;
  return {
    token,
    clientId: account.userId,
    scopes: ["mcp"],
    expiresAt: Math.floor(account.expiresAt.getTime() / 1000),
  };
}, { required: true, requiredScopes: ["mcp"] });

const route = safeRoute(async (request) => {
  if (!sameOrigin(request)) return json({ error: "Origin not allowed." }, 403);
  return authenticatedHandler(request);
});

export { route as GET, route as POST, route as DELETE };
