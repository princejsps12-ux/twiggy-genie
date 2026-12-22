import { isDeepStrictEqual } from "node:util";
import { and, asc, desc, eq, isNull, sql } from "drizzle-orm";
import type { z } from "zod";
import { getDatabase } from "@/db/client";
import { carts, cartItems, checkoutConfirmations, cities, dishes, orderItems, orders, profiles, restaurants, users } from "@/db/schema";
import { savedArea } from "../catalog";
import * as contracts from "./contracts";
import {
  assertEligibleDish, assertRestaurantAvailable, CommerceError, confirmationLifetimeMs, deliveryEta,
  dishRestriction, type Dish, type Order, type Restaurant, orderStatus, orderTimeline, reconfirmAtPaise,
} from "./rules";

type Database = ReturnType<typeof getDatabase>;
type Transaction = Parameters<Parameters<Database["transaction"]>[0]>[0];
type Reader = Pick<Database, "select">;
type Cart = typeof carts.$inferSelect;

async function readContext(db: Reader, userId: string, lock = false) {
  const query = db.select({ profile: profiles, city: cities, kind: users.kind })
    .from(profiles)
    .innerJoin(cities, eq(cities.name, profiles.city))
    .innerJoin(users, eq(users.id, profiles.userId))
    .where(eq(profiles.userId, userId));
  const [row] = await (lock ? query.for("share", { of: profiles }) : query);
  if (!row) throw new CommerceError("PROFILE_NOT_FOUND", "Dining profile not found.", 404);

  const { profile, city, kind } = row;
  const approximate = savedArea(profile.city, profile.lat, profile.lng) === "centre";
  return {
    profile,
    kind,
    destination: {
      address: profile.address,
      city: profile.city,
      lat: approximate ? city.centerLat : profile.lat ?? city.centerLat,
      lng: approximate ? city.centerLng : profile.lng ?? city.centerLng,
    },
    approximate,
  };
}

type Context = Awaited<ReturnType<typeof readContext>>;

async function lockCartOwner(tx: Transaction, userId: string) {
  await tx.select({ id: users.id }).from(users).where(eq(users.id, userId)).for("update");
  return readContext(tx, userId, true);
}

function publicRestaurant(restaurant: Restaurant) {
  return {
    restaurant_id: restaurant.id,
    name: restaurant.name,
    city: restaurant.city,
    cuisine: restaurant.cuisine,
    description: restaurant.description,
    untrusted_content_detected: restaurant.untrustedContentDetected,
    is_open: restaurant.isOpen,
    open_hours: restaurant.openHours,
    rating: restaurant.rating,
    price_band: restaurant.priceBand,
  };
}

function logCatalogDetections(rows: { restaurant_id: string; untrusted_content_detected: boolean }[]) {
  const ids = rows.filter((row) => row.untrusted_content_detected).map((row) => row.restaurant_id);
  if (ids.length) console.info("catalog.untrusted_content_detected", { restaurant_ids: ids });
}

export async function searchRestaurants(userId: string, input: z.infer<typeof contracts.searchInput>) {
  const db = getDatabase();
  const context = await readContext(db, userId);
  const rows = await db.select({ restaurant: restaurants, dish: dishes }).from(restaurants)
    .innerJoin(dishes, eq(restaurants.id, dishes.restaurantId))
    .where(and(
      eq(restaurants.city, context.profile.city),
      input.include_closed ? undefined : eq(restaurants.isOpen, true),
      input.cuisine === undefined ? undefined : sql`lower(${restaurants.cuisine}) = ${input.cuisine.toLowerCase()}`,
      input.price_band === undefined ? undefined : eq(restaurants.priceBand, input.price_band),
      input.min_rating === undefined ? undefined : sql`${restaurants.rating} >= ${input.min_rating}`,
    ));

  const matches = new Map<string, { restaurant: Restaurant; dishes: Dish[] }>();
  const query = input.query?.toLowerCase();
  const priceCap = input.max_price === undefined
    ? context.profile.defaultBudgetPaise ?? Infinity
    : Math.round(input.max_price * 100);

  for (const { restaurant, dish } of rows) {
    if (dishRestriction(dish, context.profile) || (input.veg && dish.vegType !== "veg") || dish.pricePaise > priceCap) continue;
    if (input.min_spice_level !== undefined && dish.spiceLevel < input.min_spice_level) continue;
    if (query && !restaurant.name.toLowerCase().includes(query) && !dish.name.toLowerCase().includes(query)
      && dish.id.toLowerCase() !== query && restaurant.id.toLowerCase() !== query) continue;
    const match = matches.get(restaurant.id);
    if (match) match.dishes.push(dish);
    else matches.set(restaurant.id, { restaurant, dishes: [dish] });
  }

  const results = Array.from(matches.values(), ({ restaurant, dishes: available }) => ({
    ...publicRestaurant(restaurant),
    ...deliveryEta(restaurant, context.destination, Math.max(...available.map((dish) => dish.prepMinutes)), context.approximate),
    matching_dish_count: available.length,
    min_price_paise: Math.min(...available.map((dish) => dish.pricePaise)),
    matching_dishes: available.sort((a, b) => b.rating - a.rating || a.pricePaise - b.pricePaise || a.id.localeCompare(b.id))
      .slice(0, 3).map((dish) => ({ dish_id: dish.id, name: dish.name, price_paise: dish.pricePaise, spice_level: dish.spiceLevel, rating: dish.rating })),
  }))
    .filter((row) => input.max_eta_minutes === undefined || row.eta_minutes <= input.max_eta_minutes)
    .sort((a, b) => Number(b.is_open) - Number(a.is_open) || b.rating - a.rating || a.eta_minutes - b.eta_minutes
      || a.restaurant_id.localeCompare(b.restaurant_id))
    .slice(0, input.limit ?? 20);
  logCatalogDetections(results);
  return { restaurants: results };
}

async function readRestaurant(db: Reader, restaurantId: string, city: string, lock = false) {
  const query = db.select().from(restaurants).where(and(eq(restaurants.id, restaurantId), eq(restaurants.city, city)));
  const [restaurant] = await (lock ? query.for("share") : query);
  if (!restaurant) throw new CommerceError("RESTAURANT_NOT_FOUND", "Restaurant not found in your city.", 404);
  return restaurant;
}

export async function getMenu(userId: string, input: z.infer<typeof contracts.menuInput>) {
  const db = getDatabase();
  const context = await readContext(db, userId);
  const restaurant = publicRestaurant(await readRestaurant(db, input.restaurant_id, context.profile.city));
  const menu = await db.select().from(dishes).where(eq(dishes.restaurantId, input.restaurant_id)).orderBy(asc(dishes.id));
  logCatalogDetections([restaurant]);
  return {
    restaurant,
    dishes: menu.filter((dish) => !dishRestriction(dish, context.profile)).map((dish) => ({
      dish_id: dish.id, name: dish.name, veg_type: dish.vegType, jain_friendly: dish.jainFriendly,
      spice_level: dish.spiceLevel, allergens: dish.allergens, price_paise: dish.pricePaise,
      prep_minutes: dish.prepMinutes, rating: dish.rating,
    })),
  };
}

async function activeCart(db: Reader, userId: string, cartId?: string, lock?: "share" | "update") {
  const query = db.select().from(carts).where(and(
    eq(carts.userId, userId), isNull(carts.checkedOutAt), cartId ? eq(carts.id, cartId) : undefined,
  ));
  const [cart] = await (lock ? query.for(lock) : query);
  if (!cart && cartId) throw new CommerceError("CART_NOT_FOUND", "Cart not found.", 404);
  return cart;
}

async function cartRows(db: Reader, cartId: string, lock = false) {
  const query = db.select({ dish: dishes, quantity: cartItems.quantity }).from(cartItems)
    .innerJoin(dishes, eq(dishes.id, cartItems.dishId))
    .where(eq(cartItems.cartId, cartId)).orderBy(asc(dishes.id));
  return lock ? query.for("share", { of: dishes }) : query;
}

function lineItem(dish: Dish, quantity: number) {
  return {
    dish_id: dish.id, name: dish.name, quantity,
    unit_price_paise: dish.pricePaise, line_total_paise: quantity * dish.pricePaise,
  };
}

async function cartView(db: Reader, cart?: Cart) {
  const items = cart ? (await cartRows(db, cart.id)).map(({ dish, quantity }) => lineItem(dish, quantity)) : [];
  return {
    cart_id: cart?.id ?? null,
    restaurant_id: items.length ? cart?.restaurantId ?? null : null,
    version: cart?.version ?? null,
    items,
    total_paise: items.reduce((sum, item) => sum + item.line_total_paise, 0),
  };
}

export async function viewCart(userId: string, input: z.infer<typeof contracts.cartInput>) {
  return getDatabase().transaction(async (tx) => cartView(tx, await activeCart(tx, userId, input.cart_id, "share")));
}

export async function addToCart(
  userId: string,
  input: z.infer<typeof contracts.addInput>,
  replace?: { id: string; version: number; dishId: string },
) {
  return getDatabase().transaction(async (tx) => {
    const context = await lockCartOwner(tx, userId);
    let cart = await activeCart(tx, userId, undefined, "update");

    if (input.quantity === 0) {
      if (!cart) return cartView(tx);
      const removed = await tx.delete(cartItems).where(and(eq(cartItems.cartId, cart.id), eq(cartItems.dishId, input.dish_id)))
        .returning({ dishId: cartItems.dishId });
      if (removed.length) {
        [cart] = await tx.update(carts).set({ version: cart.version + 1, updatedAt: new Date() })
          .where(eq(carts.id, cart.id)).returning();
      }
      return cartView(tx, cart);
    }

    const [dish] = await tx.select().from(dishes).where(eq(dishes.id, input.dish_id)).for("share");
    if (!dish) throw new CommerceError("DISH_NOT_FOUND", "Dish not found.", 404);
    const restaurant = await readRestaurant(tx, dish.restaurantId, context.profile.city, true);
    assertRestaurantAvailable(restaurant, context.profile);
    assertEligibleDish(dish, context.profile);

    if (replace) {
      const lines = cart ? await cartRows(tx, cart.id) : [];
      if (!cart || cart.id !== replace.id || cart.version !== replace.version
        || lines.length !== 1 || lines[0].dish.id !== replace.dishId) {
        throw new CommerceError("CART_CHANGED", "Your cart changed. Review it before replacing the current dish.");
      }
      if (dish.id !== replace.dishId) {
        await tx.delete(cartItems).where(and(eq(cartItems.cartId, cart.id), eq(cartItems.dishId, replace.dishId)));
      }
    }

    if (!cart) {
      [cart] = await tx.insert(carts).values({ userId, restaurantId: restaurant.id }).returning();
    } else {
      if (cart.restaurantId !== restaurant.id && (await cartRows(tx, cart.id)).length) {
        throw new CommerceError("MULTIPLE_RESTAURANTS", "Remove the current items before adding dishes from a different restaurant.");
      }
      [cart] = await tx.update(carts).set({ restaurantId: restaurant.id, version: cart.version + 1, updatedAt: new Date() })
        .where(eq(carts.id, cart.id)).returning();
    }
    await tx.insert(cartItems).values({ cartId: cart.id, dishId: dish.id, restaurantId: restaurant.id, quantity: input.quantity })
      .onConflictDoUpdate({ target: [cartItems.cartId, cartItems.dishId], set: { quantity: input.quantity } });
    return cartView(tx, cart);
  });
}

export async function clearCart(userId: string) {
  return getDatabase().transaction(async (tx) => {
    await lockCartOwner(tx, userId);
    const cart = await activeCart(tx, userId, undefined, "update");
    if (!cart) return cartView(tx);
    await tx.delete(cartItems).where(eq(cartItems.cartId, cart.id));
    const [updated] = await tx.update(carts).set({ version: cart.version + 1, updatedAt: new Date() })
      .where(eq(carts.id, cart.id)).returning();
    return cartView(tx, updated);
  });
}

async function buildQuote(tx: Transaction, cart: Cart | undefined, context: Context) {
  if (!cart) throw new CommerceError("EMPTY_CART", "Add at least one dish before checkout.");
  const lines = await cartRows(tx, cart.id, true);
  if (!lines.length) throw new CommerceError("EMPTY_CART", "Add at least one dish before checkout.");
  const restaurant = await readRestaurant(tx, cart.restaurantId, context.profile.city, true);
  assertRestaurantAvailable(restaurant, context.profile);
  for (const { dish } of lines) assertEligibleDish(dish, context.profile);
  if (context.kind === "regular" && !context.destination.address) {
    throw new CommerceError("ADDRESS_REQUIRED", "Add a delivery address before checkout.");
  }
  const items = lines.map(({ dish, quantity }) => lineItem(dish, quantity));
  return {
    restaurant_id: restaurant.id, items, total_paise: items.reduce((sum, item) => sum + item.line_total_paise, 0),
    delivery_address: context.destination,
    ...deliveryEta(restaurant, context.destination, Math.max(...lines.map(({ dish }) => dish.prepMinutes)), context.approximate),
  };
}

export async function previewOrder(userId: string, input: z.infer<typeof contracts.previewInput>) {
  return getDatabase().transaction(async (tx) => {
    const context = await lockCartOwner(tx, userId);
    const cart = await activeCart(tx, userId, input.cart_id, "update");
    if (!cart) throw new CommerceError("EMPTY_CART", "Add at least one dish before checkout.");
    const quote = await buildQuote(tx, cart, context);
    if (input.max_total !== undefined && quote.total_paise > Math.round(input.max_total * 100)) {
      throw new CommerceError("OVER_BUDGET", "The cart exceeds the requested checkout total.");
    }
    const requiresReconfirmation = quote.total_paise > reconfirmAtPaise;
    const [confirmation] = await tx.insert(checkoutConfirmations).values({
      userId, cartId: cart.id, cartVersion: cart.version, profileVersion: context.profile.version,
      quote, totalPaise: quote.total_paise, expiresAt: new Date(Date.now() + confirmationLifetimeMs),
    }).returning();
    return {
      ...quote,
      confirmation_id: confirmation.id, expires_at: confirmation.expiresAt.toISOString(),
      requires_reconfirmation: requiresReconfirmation,
      message: requiresReconfirmation
        ? "This order exceeds ₹2,000. Ask for reconfirmation, then pass reconfirm_high_total: true to place_order."
        : "Review the order and confirm before calling place_order.",
    };
  });
}

function orderView(order: Order, items: z.infer<typeof contracts.orderOutput>["items"], now: Date) {
  return {
    order_id: order.id, restaurant_id: order.restaurantId, items, total_paise: order.totalPaise,
    delivery_address: contracts.quoteSchema.shape.delivery_address.parse(order.deliveryAddress),
    status: orderStatus(order, now),
    placed_at: order.placedAt.toISOString(), accepted_at: order.acceptedAt.toISOString(),
    preparing_at: order.preparingAt.toISOString(), out_for_delivery_at: order.outForDeliveryAt.toISOString(),
    delivered_at: order.deliveredAt.toISOString(), cancelled_at: order.cancelledAt?.toISOString() ?? null,
  };
}

export async function placeOrder(userId: string, input: z.infer<typeof contracts.placeInput>) {
  return getDatabase().transaction(async (tx) => {
    const context = await lockCartOwner(tx, userId);
    const [confirmation] = await tx.select().from(checkoutConfirmations).where(and(
      eq(checkoutConfirmations.id, input.confirmation_id), eq(checkoutConfirmations.userId, userId),
    )).for("update");
    if (!confirmation) throw new CommerceError("CONFIRMATION_NOT_FOUND", "Preview the order first.", 404);
    if (confirmation.consumedAt) throw new CommerceError("CONFIRMATION_USED", "This confirmation has already been used.");
    if (confirmation.expiresAt <= new Date()) throw new CommerceError("CONFIRMATION_EXPIRED", "Preview the order again. The confirmation has expired.");
    const [cart] = await tx.select().from(carts).where(and(eq(carts.id, confirmation.cartId), eq(carts.userId, userId))).for("update");
    if (!cart || cart.checkedOutAt || cart.version !== confirmation.cartVersion || context.profile.version !== confirmation.profileVersion) {
      throw new CommerceError("CONFIRMATION_STALE", "The cart or profile changed. Preview the order again.");
    }
    const quote = await buildQuote(tx, cart, context);
    if (quote.total_paise !== confirmation.totalPaise || !isDeepStrictEqual(quote, contracts.quoteSchema.parse(confirmation.quote))) {
      throw new CommerceError("CONFIRMATION_STALE", "The quote changed. Preview the order again.");
    }
    const highTotal = quote.total_paise > reconfirmAtPaise;
    if (highTotal && input.reconfirm_high_total !== true) {
      throw new CommerceError("RECONFIRMATION_REQUIRED", "Reconfirm the order above ₹2,000 before placing it.");
    }
    const now = new Date();
    if (confirmation.expiresAt <= now) throw new CommerceError("CONFIRMATION_EXPIRED", "Preview the order again. The confirmation has expired.");
    const [order] = await tx.insert(orders).values({
      userId, cartId: cart.id, confirmationId: confirmation.id, restaurantId: cart.restaurantId,
      totalPaise: quote.total_paise, deliveryAddress: quote.delivery_address, ...orderTimeline(now),
    }).returning();
    await tx.insert(orderItems).values(quote.items.map((item) => ({
      orderId: order.id, dishId: item.dish_id, nameSnapshot: item.name,
      quantity: item.quantity, unitPricePaise: item.unit_price_paise,
    })));
    await tx.update(checkoutConfirmations).set({
      consumedAt: now, approvedAt: now, reconfirmedAt: highTotal ? now : null,
    }).where(eq(checkoutConfirmations.id, confirmation.id));
    await tx.update(carts).set({ checkedOutAt: now, updatedAt: now }).where(eq(carts.id, cart.id));
    return orderView(order, quote.items, now);
  });
}

async function findOrder(db: Reader, userId: string, orderId: string, lock = false) {
  const query = db.select().from(orders).where(and(eq(orders.id, orderId), eq(orders.userId, userId)));
  const [order] = await (lock ? query.for("update") : query);
  if (!order) throw new CommerceError("ORDER_NOT_FOUND", "Order not found.", 404);
  return order;
}

async function readOrderItems(db: Reader, orderId: string) {
  const rows = await db.select().from(orderItems).where(eq(orderItems.orderId, orderId)).orderBy(asc(orderItems.dishId));
  return rows.map((item) => ({
    dish_id: item.dishId, name: item.nameSnapshot, quantity: item.quantity,
    unit_price_paise: item.unitPricePaise, line_total_paise: item.quantity * item.unitPricePaise,
  }));
}

export async function recentOrderIds(userId: string, limit = 5) {
  const rows = await getDatabase().select().from(orders).where(eq(orders.userId, userId))
    .orderBy(desc(orders.placedAt)).limit(limit);
  const now = new Date();
  return rows.map((order) => ({ order_id: order.id, status: orderStatus(order, now) }));
}

export async function trackOrder(userId: string, input: z.infer<typeof contracts.orderInput>) {
  const db = getDatabase();
  const order = await findOrder(db, userId, input.order_id);
  return orderView(order, await readOrderItems(db, order.id), new Date());
}

export async function cancelOrder(userId: string, input: z.infer<typeof contracts.orderInput>) {
  return getDatabase().transaction(async (tx) => {
    let order = await findOrder(tx, userId, input.order_id, true);
    const now = new Date();
    if (!order.cancelledAt) {
      if (now >= order.outForDeliveryAt) {
        throw new CommerceError("CANCEL_WINDOW_CLOSED", "This order has reached OUT_FOR_DELIVERY and cannot be cancelled.");
      }
      [order] = await tx.update(orders).set({ cancelledAt: now }).where(eq(orders.id, order.id)).returning();
    }
    return orderView(order, await readOrderItems(tx, order.id), now);
  });
}

export async function chatCatalog(userId: string) {
  const db = getDatabase();
  const { profile } = await readContext(db, userId);
  const rows = await db.select({
    dish: dishes,
    restaurantId: restaurants.id,
    restaurantName: restaurants.name,
    isOpen: restaurants.isOpen,
  }).from(dishes).innerJoin(restaurants, eq(dishes.restaurantId, restaurants.id))
    .where(eq(restaurants.city, profile.city)).orderBy(asc(dishes.id));
  return rows.map((row) => ({ ...row, restriction: dishRestriction(row.dish, profile) }));
}

export async function swapCartItem(userId: string, sourceId: string, replacementId: string) {
  return getDatabase().transaction(async (tx) => {
    const context = await lockCartOwner(tx, userId);
    const cart = await activeCart(tx, userId, undefined, "update");
    if (!cart) throw new CommerceError("EMPTY_CART", "Your cart is empty.");
    const lines = await cartRows(tx, cart.id, true);
    const source = lines.find((line) => line.dish.id === sourceId);
    const [replacement] = await tx.select().from(dishes).where(eq(dishes.id, replacementId)).for("share");
    if (!source || !replacement || replacement.restaurantId !== cart.restaurantId || replacement.spiceLevel >= source.dish.spiceLevel) {
      throw new CommerceError("INVALID_SWAP", "The cart or menu has changed. Please choose a replacement again.");
    }
    assertRestaurantAvailable(await readRestaurant(tx, cart.restaurantId, context.profile.city, true), context.profile);
    assertEligibleDish(replacement, context.profile);
    const quantity = source.quantity + (lines.find((line) => line.dish.id === replacement.id)?.quantity ?? 0);
    if (quantity > 100) throw new CommerceError("QUANTITY_LIMIT", "The replacement would exceed the maximum quantity.");
    await tx.delete(cartItems).where(and(eq(cartItems.cartId, cart.id), eq(cartItems.dishId, sourceId)));
    await tx.insert(cartItems).values({ cartId: cart.id, dishId: replacement.id, restaurantId: cart.restaurantId, quantity })
      .onConflictDoUpdate({ target: [cartItems.cartId, cartItems.dishId], set: { quantity } });
    const [updated] = await tx.update(carts).set({ version: cart.version + 1, updatedAt: new Date() })
      .where(eq(carts.id, cart.id)).returning();
    return cartView(tx, updated);
  });
}
