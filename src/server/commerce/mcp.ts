import type { McpServer } from "@modelcontextprotocol/server";
import type { z } from "zod";
import * as contracts from "./contracts";
import { CommerceError } from "./rules";
import * as service from "./service";

// addToCart can be replaced only by server code, to add a precondition for Genie. /mcp uses the default.
export function registerCommerceTools(server: McpServer, addToCart: typeof service.addToCart = service.addToCart) {
  function tool<Input extends z.ZodObject, Output extends z.ZodObject>(
    name: string,
    description: string,
    inputSchema: Input,
    outputSchema: Output,
    execute: (userId: string, input: z.output<Input>) => Promise<z.input<Output>>,
    readOnly: boolean,
  ) {
    server.registerTool<z.ZodObject, z.ZodObject>(name, {
      description, inputSchema, outputSchema,
      annotations: { readOnlyHint: readOnly, destructiveHint: !readOnly, openWorldHint: false },
    }, async (input, context) => {
      const userId = context.http?.authInfo?.clientId;
      if (!userId) return toolError("UNAUTHORIZED", "A valid MCP bearer token is required.");
      try {
        const structuredContent = outputSchema.parse(await execute(userId, inputSchema.parse(input)));
        return { structuredContent };
      } catch (error) {
        if (error instanceof CommerceError) return toolError(error.code, error.message);
        console.error("Commerce tool failed", { name, code: (error as { code?: string }).code ?? "internal" });
        return toolError("INTERNAL_ERROR", "The tool could not complete the request.");
      }
    });
  }

  tool("search_restaurants", "Find restaurants in the user's city with eligible dishes and estimated delivery times.", contracts.searchInput, contracts.searchOutput, service.searchRestaurants, true);
  tool("get_menu", "Get a restaurant menu filtered by the authenticated user's diet and allergens.", contracts.menuInput, contracts.menuOutput, service.getMenu, true);
  tool("add_to_cart", "Set a dish quantity in the user's cart. Quantity zero removes the dish.", contracts.addInput, contracts.cartOutput, addToCart, false);
  tool("view_cart", "View the authenticated user's active cart.", contracts.cartInput, contracts.cartOutput, service.viewCart, true);
  tool("preview_order", "Get a single-use confirmation ID and an order quote. Show the user the quote before placement.", contracts.previewInput, contracts.previewOutput, service.previewOrder, false);
  tool("place_order", "Place a previously previewed order after user confirmation. Orders above ₹2,000 require reconfirm_high_total: true.", contracts.placeInput, contracts.orderOutput, service.placeOrder, false);
  tool("track_order", "Read the current simulated status of an order owned by the authenticated user.", contracts.orderInput, contracts.orderOutput, service.trackOrder, true);
  tool("cancel_order", "Cancel the authenticated user's order before it reaches OUT_FOR_DELIVERY.", contracts.orderInput, contracts.orderOutput, service.cancelOrder, false);
}

function toolError(code: string, message: string) {
  return { isError: true as const, content: [{ type: "text" as const, text: JSON.stringify({ error: { code, message } }) }] };
}
