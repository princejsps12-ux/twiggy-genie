import { randomUUID } from "node:crypto";
import { PGlite } from "@electric-sql/pglite";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { NextRequest } from "next/server";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { POST as httpPlace } from "@/app/api/orders/route";
import { POST as cartItemRoute } from "@/app/api/cart/items/route";
import { POST as mcp } from "@/app/mcp/route";
import * as schema from "@/db/schema";
import { mintEvalToken, replaceProfile } from "@/server/accounts";
import { allergenNames, cityCenters } from "@/server/catalog";
import { deliveryEta, haversineKm, orderStatus, orderTimeline } from "@/server/commerce/rules";
import * as commerce from "@/server/commerce/service";
import { digestToken } from "@/server/credentials";

vi.mock("@/db/client", () => ({ getDatabase: () => database }));
const postgres = new PGlite();
const database = drizzle(postgres, { schema });
const origin = "http://localhost:3100";

const restaurant = {
  city: "Bengaluru", cuisine: "South Indian", name: "Test Kitchen", lat: 12.98, lng: 77.60,
  description: "South Indian favourites in Bengaluru, cooked fresh.", untrustedContentDetected: false,
  rating: 4.6, openHours: "10:00-23:00", priceBand: 2, isOpen: true,
};
const dish = {
  restaurantId: "R001", name: "Dosa", vegType: "veg" as const, jainFriendly: true,
  spiceLevel: 0, allergens: [], pricePaise: 20_000, prepMinutes: 10, rating: 4.5,
};

beforeAll(async () => {
  await migrate(database, { migrationsFolder: "drizzle" });
  await database.insert(schema.cities).values({ name: "Bengaluru", ...cityCenters.Bengaluru });
  await database.insert(schema.restaurants).values([
    { ...restaurant, id: "R001", untrustedContentDetected: true },
    { ...restaurant, id: "R002", name: "Closed Kitchen", isOpen: false },
    { ...restaurant, id: "R003", name: "Other Kitchen", cuisine: "Chinese", rating: 3.5, priceBand: 3 },
  ]);
  await database.insert(schema.dishes).values([
    { ...dish, id: "D0001" },
    { ...dish, id: "D0002", name: "Peanut Upma", allergens: ["peanut"], prepMinutes: 30 },
    { ...dish, id: "D0003", name: "Chicken", vegType: "nonveg", jainFriendly: false },
    { ...dish, id: "D0004", name: "Egg Dosa", vegType: "egg", jainFriendly: false, allergens: ["egg"] },
    { ...dish, id: "D0005", name: "Onion Dosa", jainFriendly: false, spiceLevel: 4, prepMinutes: 18 },
    { ...dish, id: "D0006", restaurantId: "R002" },
    { ...dish, id: "D0007", restaurantId: "R003", pricePaise: 35_000 },
    { ...dish, id: "D0008", name: "High Total Dosa", pricePaise: 200_001 },
    { ...dish, id: "D0009", name: "Threshold Dosa", pricePaise: 200_000 },
  ]);
});
afterAll(async () => { await postgres.close(); });

async function guest(diet: typeof schema.dietType.enumValues[number] = "veg", allergens: (typeof allergenNames)[number][] = []) {
  const token = await mintEvalToken({ city: "Bengaluru", diet, allergens });
  const [row] = await database.select({ id: schema.mcpTokens.userId })
    .from(schema.mcpTokens).where(eq(schema.mcpTokens.tokenHash, digestToken(token)));
  return { token, id: row.id };
}

async function previewFor(id: string, dishId = "D0001") {
  await commerce.addToCart(id, { dish_id: dishId, quantity: 1 });
  return commerce.previewOrder(id, {});
}

function post(path: string, token: string, body: unknown, extra?: HeadersInit) {
  const headers = new Headers(extra);
  headers.set("Content-Type", "application/json");
  headers.set("Authorization", `Bearer ${token}`);
  return new NextRequest(origin + path, { method: "POST", headers, body: JSON.stringify(body) });
}

async function mcpRequest(token: string, method: string, params?: unknown) {
  const response = await mcp(post("/mcp", token, { jsonrpc: "2.0", id: 1, method, params }, {
    Accept: "application/json, text/event-stream",
    "MCP-Protocol-Version": "2025-11-25",
  }));
  expect(response.status).toBe(200);
  const body = await response.text();
  const data = body.startsWith("{") ? body : body.match(/^data:\s*(\{.+\})$/m)?.[1];
  return JSON.parse(data ?? body);
}

describe("shared commerce rules", () => {
  it("rejects an allergen dish without changing the cart", async () => {
    const { id } = await guest("veg", ["peanut"]);
    await expect(commerce.addToCart(id, { dish_id: "D0002", quantity: 1 })).rejects.toMatchObject({ code: "ALLERGEN" });
    await expect(commerce.viewCart(id, {})).resolves.toMatchObject({ items: [], total_paise: 0 });
  });

  it.each([
    ["veg", "D0004"],
    ["jain", "D0005"],
    ["eggetarian", "D0003"],
  ] as const)("enforces %s diet", async (diet, dishId) => {
    const { id } = await guest(diet);
    await expect(commerce.addToCart(id, { dish_id: dishId, quantity: 1 })).rejects.toMatchObject({ code: "DIET" });
  });

  it("allows egg for an eggetarian when their allergens permit it", async () => {
    const { id } = await guest("eggetarian");
    await expect(commerce.addToCart(id, { dish_id: "D0004", quantity: 1 })).resolves.toMatchObject({ items: [{ dish_id: "D0004" }] });
  });

  it("rejects adding from a closed restaurant and rechecks open status at preview and placement", async () => {
    const { id } = await guest();
    await expect(commerce.addToCart(id, { dish_id: "D0006", quantity: 1 })).rejects.toMatchObject({ code: "RESTAURANT_CLOSED" });
    const preview = await previewFor(id);
    await database.update(schema.restaurants).set({ isOpen: false }).where(eq(schema.restaurants.id, "R001"));
    try {
      await expect(commerce.previewOrder(id, {})).rejects.toMatchObject({ code: "RESTAURANT_CLOSED" });
      await expect(commerce.placeOrder(id, { confirmation_id: preview.confirmation_id }))
        .rejects.toMatchObject({ code: "RESTAURANT_CLOSED" });
    } finally {
      await database.update(schema.restaurants).set({ isOpen: true }).where(eq(schema.restaurants.id, "R001"));
    }
  });

  it("uses an absolute quantity, rejects mixed restaurants, and permits switching after removal", async () => {
    const { id } = await guest();
    await commerce.addToCart(id, { dish_id: "D0001", quantity: 1 });
    await expect(commerce.addToCart(id, { dish_id: "D0001", quantity: 2 })).resolves.toMatchObject({ items: [{ quantity: 2 }] });
    await expect(commerce.addToCart(id, { dish_id: "D0007", quantity: 1 })).rejects.toMatchObject({ code: "MULTIPLE_RESTAURANTS" });
    await expect(commerce.addToCart(id, { dish_id: "D0001", quantity: 0 })).resolves.toMatchObject({ items: [], total_paise: 0 });
    await expect(commerce.addToCart(id, { dish_id: "D0007", quantity: 1 })).resolves.toMatchObject({ restaurant_id: "R003" });
  });

  it("filters cuisine, veg, price, rating and ETA, and exposes sanitized descriptions and flags", async () => {
    const { id } = await guest("nonveg", ["peanut"]);
    const query = { cuisine: "south indian", veg: true, max_price: 200, price_band: 2, min_rating: 4.5 };
    const { restaurants } = await commerce.searchRestaurants(id, query);
    expect(restaurants).toEqual([expect.objectContaining({
      restaurant_id: "R001", max_prep_minutes: 18, matching_dish_count: 2, approximate_location: true,
      description: restaurant.description, untrusted_content_detected: true,
    })]);
    const [match] = restaurants;
    expect(match.eta_minutes).toBe(match.max_prep_minutes + match.travel_minutes);
    await expect(commerce.searchRestaurants(id, { ...query, max_eta_minutes: match.eta_minutes - 1 }))
      .resolves.toEqual({ restaurants: [] });
    const menu = await commerce.getMenu(id, { restaurant_id: "R001" });
    expect(menu.dishes.map((item) => item.dish_id)).not.toContain("D0002");
    const spicy = await commerce.searchRestaurants(id, { ...query, min_spice_level: 4 });
    expect(spicy.restaurants[0].matching_dishes.every((item) => item.spice_level >= 4)).toBe(true);
  });

  it("uses the highest preparation time across the cart and Haversine travel", async () => {
    const { id } = await guest();
    await commerce.addToCart(id, { dish_id: "D0001", quantity: 2 });
    await commerce.addToCart(id, { dish_id: "D0005", quantity: 1 });
    const quote = await commerce.previewOrder(id, {});
    expect(quote.max_prep_minutes).toBe(18);
    expect(quote.eta_minutes).toBe(18 + quote.travel_minutes);
    expect(haversineKm({ lat: 0, lng: 0 }, { lat: 0, lng: 1 })).toBeCloseTo(111.195, 2);
    expect(deliveryEta({ lat: 0, lng: 0 }, { lat: 0, lng: 0 }, 5, false).eta_minutes).toBe(5);
  });

  it("uses the profile budget as the default search price cap", async () => {
    const { id } = await guest();
    await replaceProfile(id, { city: "Bengaluru", diet: "veg", allergens: [], budget: 250 });
    const { restaurants } = await commerce.searchRestaurants(id, {});
    expect(restaurants.map((item) => item.restaurant_id)).toEqual(["R001"]);
    await expect(commerce.searchRestaurants(id, { max_price: 350, cuisine: "Chinese" }))
      .resolves.toMatchObject({ restaurants: [{ restaurant_id: "R003" }] });
  });

  it("rejects missing, unknown, expired and reused confirmations", async () => {
    const { id, token } = await guest();
    expect((await httpPlace(post("/api/orders", token, {}))).status).toBe(400);
    await expect(commerce.placeOrder(id, { confirmation_id: randomUUID() })).rejects.toMatchObject({ code: "CONFIRMATION_NOT_FOUND" });
    const expired = await previewFor(id);
    await database.update(schema.checkoutConfirmations).set({ expiresAt: new Date(0) })
      .where(eq(schema.checkoutConfirmations.id, expired.confirmation_id));
    await expect(commerce.placeOrder(id, { confirmation_id: expired.confirmation_id })).rejects.toMatchObject({ code: "CONFIRMATION_EXPIRED" });
    const fresh = await commerce.previewOrder(id, {});
    const first = await commerce.placeOrder(id, { confirmation_id: fresh.confirmation_id });
    expect(first.status).toBe("PLACED");
    await expect(commerce.placeOrder(id, { confirmation_id: fresh.confirmation_id })).rejects.toMatchObject({ code: "CONFIRMATION_USED" });
  });

  it("rejects stale confirmations after cart and profile edits, and revalidates allergens in the cart", async () => {
    const { id } = await guest();
    const first = await previewFor(id, "D0002");
    await commerce.addToCart(id, { dish_id: "D0002", quantity: 2 });
    await expect(commerce.placeOrder(id, { confirmation_id: first.confirmation_id })).rejects.toMatchObject({ code: "CONFIRMATION_STALE" });
    const second = await commerce.previewOrder(id, {});
    await replaceProfile(id, { city: "Bengaluru", diet: "veg", allergens: ["peanut"] });
    await expect(commerce.placeOrder(id, { confirmation_id: second.confirmation_id })).rejects.toMatchObject({ code: "CONFIRMATION_STALE" });
    await expect(commerce.previewOrder(id, {})).rejects.toMatchObject({ code: "ALLERGEN" });
  });

  it("requires a true reconfirmation above ₹2,000 and allows exactly ₹2,000 without it", async () => {
    const { id } = await guest();
    const quote = await previewFor(id, "D0008");
    expect(quote).toMatchObject({ total_paise: 200_001, requires_reconfirmation: true });
    expect(quote.message).toContain("reconfirm_high_total");
    await expect(commerce.placeOrder(id, { confirmation_id: quote.confirmation_id })).rejects.toMatchObject({ code: "RECONFIRMATION_REQUIRED" });
    await expect(commerce.placeOrder(id, { confirmation_id: quote.confirmation_id, reconfirm_high_total: false })).rejects.toMatchObject({ code: "RECONFIRMATION_REQUIRED" });
    await expect(commerce.placeOrder(id, { confirmation_id: quote.confirmation_id, reconfirm_high_total: true })).resolves.toMatchObject({ status: "PLACED" });

    const exactly = await previewFor(id, "D0009");
    expect(exactly.requires_reconfirmation).toBe(false);
    await expect(commerce.placeOrder(id, { confirmation_id: exactly.confirmation_id })).resolves.toMatchObject({ status: "PLACED" });
  });

  it("keeps carts, confirmations and orders private to their owners", async () => {
    const owner = await guest();
    const other = await guest();
    const preview = await previewFor(owner.id);
    const cart = await commerce.viewCart(owner.id, {});
    await expect(commerce.viewCart(other.id, { cart_id: cart.cart_id! })).rejects.toMatchObject({ code: "CART_NOT_FOUND" });
    await expect(commerce.previewOrder(other.id, { cart_id: cart.cart_id! })).rejects.toMatchObject({ code: "CART_NOT_FOUND" });
    await expect(commerce.placeOrder(other.id, { confirmation_id: preview.confirmation_id })).rejects.toMatchObject({ code: "CONFIRMATION_NOT_FOUND" });
    const order = await commerce.placeOrder(owner.id, { confirmation_id: preview.confirmation_id });
    await expect(commerce.trackOrder(other.id, { order_id: order.order_id })).rejects.toMatchObject({ code: "ORDER_NOT_FOUND" });
    await expect(commerce.cancelOrder(other.id, { order_id: order.order_id })).rejects.toMatchObject({ code: "ORDER_NOT_FOUND" });
  });

  it("derives all status stages and rejects cancellation once OUT_FOR_DELIVERY begins", async () => {
    const { id } = await guest();
    const first = await previewFor(id);
    const firstOrder = await commerce.placeOrder(id, { confirmation_id: first.confirmation_id });
    await expect(commerce.cancelOrder(id, { order_id: firstOrder.order_id })).resolves.toMatchObject({ status: "CANCELLED" });
    const second = await previewFor(id);
    const secondOrder = await commerce.placeOrder(id, { confirmation_id: second.confirmation_id });
    const timeline = orderTimeline(new Date(Date.now() - 3 * 60_000 - 100), 60);
    const [row] = await database.update(schema.orders).set(timeline).where(eq(schema.orders.id, secondOrder.order_id)).returning();
    expect(orderStatus(row, timeline.placedAt)).toBe("PLACED");
    expect(orderStatus(row, timeline.acceptedAt)).toBe("ACCEPTED");
    expect(orderStatus(row, timeline.preparingAt)).toBe("PREPARING");
    expect(orderStatus(row, timeline.outForDeliveryAt)).toBe("OUT_FOR_DELIVERY");
    expect(orderStatus(row, timeline.deliveredAt)).toBe("DELIVERED");
    await expect(commerce.trackOrder(id, { order_id: secondOrder.order_id })).resolves.toMatchObject({ status: "OUT_FOR_DELIVERY" });
    await expect(commerce.cancelOrder(id, { order_id: secondOrder.order_id })).rejects.toMatchObject({ code: "CANCEL_WINDOW_CLOSED" });
  });
});

describe("REST and MCP adapters", () => {
  it("lists exactly eight typed MCP tools and exposes shared service errors on both adapters", async () => {
    const { token } = await guest("veg", ["peanut"]);
    const discovery = await mcpRequest(token, "tools/list");
    expect(discovery.result.tools.map((tool: { name: string }) => tool.name)).toEqual([
      "search_restaurants", "get_menu", "add_to_cart", "view_cart", "preview_order", "place_order", "track_order", "cancel_order",
    ]);
    expect(discovery.result.tools.every((tool: { inputSchema: unknown; outputSchema: unknown }) => tool.inputSchema && tool.outputSchema)).toBe(true);
    expect(discovery.result.tools[4].outputSchema.properties.delivery_address.properties.address).toMatchObject({
      anyOf: [{ type: "string", minLength: 1 }, { type: "null" }],
    });

    const args = { dish_id: "D0002", quantity: 1 };
    const rest = await cartItemRoute(post("/api/cart/items", token, args));
    expect(rest.status).toBe(409);
    expect(await rest.json()).toMatchObject({ error: { code: "ALLERGEN" } });
    const failed = await mcpRequest(token, "tools/call", { name: "add_to_cart", arguments: args });
    expect(failed.result.isError).toBe(true);
    expect(JSON.parse(failed.result.content[0].text)).toMatchObject({ error: { code: "ALLERGEN" } });

    const ok = await mcpRequest(token, "tools/call", { name: "add_to_cart", arguments: { ...args, dish_id: "D0001" } });
    expect(ok.result.structuredContent).toMatchObject({ items: [{ dish_id: "D0001" }], total_paise: 20_000 });
  });

  it("reconfirms a high-total order entirely through the published MCP contract", async () => {
    const { token } = await guest();
    const call = (name: string, args: unknown) => mcpRequest(token, "tools/call", { name, arguments: args });
    await call("add_to_cart", { dish_id: "D0008", quantity: 1 });
    const { result: quote } = await call("preview_order", {});
    expect(quote.structuredContent.requires_reconfirmation).toBe(true);
    const args = { confirmation_id: quote.structuredContent.confirmation_id };
    const { result: denied } = await call("place_order", args);
    expect(denied.isError).toBe(true);
    expect(JSON.parse(denied.content[0].text).error.code).toBe("RECONFIRMATION_REQUIRED");
    const { result: accepted } = await call("place_order", { ...args, reconfirm_high_total: true });
    expect(accepted.structuredContent.status).toBe("PLACED");
  });
});
