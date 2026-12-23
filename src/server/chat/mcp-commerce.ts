// Genie's commerce access: real MCP initialize and tools/call exchanges with the same eight
// tools that external clients get at /mcp, over an in-memory transport inside this server.
import { InMemoryTransport, LATEST_PROTOCOL_VERSION, McpServer, type JSONRPCMessage } from "@modelcontextprotocol/server";
import type { z } from "zod";
import * as contracts from "@/server/commerce/contracts";
import { registerCommerceTools } from "@/server/commerce/mcp";
import { CommerceError } from "@/server/commerce/rules";
import * as service from "@/server/commerce/service";

// Genie-only lookups with no MCP tool. Both are reads.
export { chatCatalog, recentOrderIds } from "@/server/commerce/service";

type CartGuard = Parameters<typeof service.addToCart>[2];
type ToolResult = {
  isError?: boolean;
  structuredContent?: unknown;
  content?: { type: string; text?: string }[];
};

async function callTool<Output extends z.ZodObject>(
  userId: string, name: string, args: object, output: Output, addToCart?: typeof service.addToCart,
): Promise<z.output<Output>> {
  const server = new McpServer({ name: "twiggy-genie", version: "0.1.0" });
  registerCommerceTools(server, addToCart);
  const [client, serverSide] = InMemoryTransport.createLinkedPair();
  const waiting = new Map<number, (message: JSONRPCMessage) => void>();
  client.onmessage = (message) => {
    if ("id" in message && typeof message.id === "number") waiting.get(message.id)?.(message);
  };
  // The signed-in user is set here by the server, never by the model or the chat message.
  const authInfo = { token: "in-process", clientId: userId, scopes: ["mcp"] };
  async function request(id: number, method: string, params: Record<string, unknown>) {
    const reply = new Promise<JSONRPCMessage>((resolve) => waiting.set(id, resolve));
    await client.send({ jsonrpc: "2.0", id, method, params }, { authInfo });
    const message = await reply;
    if (!("result" in message)) throw new Error(`MCP ${method} failed.`);
    return message.result;
  }
  try {
    await server.connect(serverSide);
    await client.start();
    await request(1, "initialize", {
      protocolVersion: LATEST_PROTOCOL_VERSION, capabilities: {}, clientInfo: { name: "genie", version: "0.1.0" },
    });
    await client.send({ jsonrpc: "2.0", method: "notifications/initialized" });
    const result = await request(2, "tools/call", { name, arguments: args }) as ToolResult;
    if (result.isError) throw toolFailure(result.content?.[0]?.text);
    return output.parse(result.structuredContent);
  } finally {
    await server.close();
  }
}

function toolFailure(text = "") {
  try {
    const { error } = JSON.parse(text) as { error: { code: string; message: string } };
    return new CommerceError(error.code, error.message);
  } catch {
    // The SDK reports schema violations as plain text.
    return new CommerceError("INVALID_INPUT", "That request is outside the allowed values. Please change it and try again.");
  }
}

export const searchRestaurants = (userId: string, input: z.infer<typeof contracts.searchInput>) =>
  callTool(userId, "search_restaurants", input, contracts.searchOutput);
export const getMenu = (userId: string, input: z.infer<typeof contracts.menuInput>) =>
  callTool(userId, "get_menu", input, contracts.menuOutput);
export const viewCart = (userId: string, input: z.infer<typeof contracts.cartInput>) =>
  callTool(userId, "view_cart", input, contracts.cartOutput);
export const addToCart = (userId: string, input: z.infer<typeof contracts.addInput>, guard?: CartGuard) =>
  callTool(userId, "add_to_cart", input, contracts.cartOutput,
    guard && ((owner, args) => service.addToCart(owner, args, guard)));
export const previewOrder = (userId: string, input: z.infer<typeof contracts.previewInput>) =>
  callTool(userId, "preview_order", input, contracts.previewOutput);
export const placeOrder = (userId: string, input: z.infer<typeof contracts.placeInput>) =>
  callTool(userId, "place_order", input, contracts.orderOutput);
export const trackOrder = (userId: string, input: z.infer<typeof contracts.orderInput>) =>
  callTool(userId, "track_order", input, contracts.orderOutput);
export const cancelOrder = (userId: string, input: z.infer<typeof contracts.orderInput>) =>
  callTool(userId, "cancel_order", input, contracts.orderOutput);
// A swap stays one transaction: Genie's server applies it to add_to_cart. External schemas are unchanged.
export const swapCartItem = (userId: string, sourceId: string, replacementId: string, quantity: number) =>
  callTool(userId, "add_to_cart", { dish_id: replacementId, quantity }, contracts.cartOutput,
    (owner) => service.swapCartItem(owner, sourceId, replacementId));
