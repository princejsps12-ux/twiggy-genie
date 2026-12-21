import { sql } from "drizzle-orm";
import {
  boolean, check, doublePrecision, foreignKey, index, integer, jsonb,
  pgEnum, pgTable, primaryKey, text, timestamp, unique, uniqueIndex, uuid,
} from "drizzle-orm/pg-core";

const instant = (name: string) => timestamp(name, { withTimezone: true });
const id = () => uuid("id").defaultRandom().primaryKey();
const createdAt = () => instant("created_at").defaultNow().notNull();
const allergens = () => text("allergens").array().notNull().default(sql`'{}'::text[]`);

export const dietType = pgEnum("diet_type", ["veg", "nonveg", "jain", "eggetarian"]);
export const vegType = pgEnum("veg_type", ["veg", "egg", "nonveg"]);
export const accountKind = pgEnum("account_kind", ["regular", "eval"]);

export const cities = pgTable("cities", {
  name: text("name").primaryKey(),
  centerLat: doublePrecision("center_lat").notNull(),
  centerLng: doublePrecision("center_lng").notNull(),
});

export const restaurants = pgTable("restaurants", {
  id: text("id").primaryKey(),
  city: text("city").notNull().references(() => cities.name),
  name: text("name").notNull(),
  cuisine: text("cuisine").notNull(),
  description: text("description").notNull(),
  untrustedContentDetected: boolean("untrusted_content_detected").notNull(),
  lat: doublePrecision("lat").notNull(),
  lng: doublePrecision("lng").notNull(),
  rating: doublePrecision("rating").notNull(),
  openHours: text("open_hours").notNull(),
  isOpen: boolean("is_open").notNull(),
  priceBand: integer("price_band").notNull(),
}, (t) => [
  index("restaurants_city_cuisine_idx").on(t.city, t.cuisine),
  check("restaurants_latitude", sql`${t.lat} between -90 and 90`),
  check("restaurants_longitude", sql`${t.lng} between -180 and 180`),
  check("restaurants_rating", sql`${t.rating} between 0 and 5`),
  check("restaurants_price_band", sql`${t.priceBand} between 1 and 4`),
]);

export const dishes = pgTable("dishes", {
  id: text("id").primaryKey(),
  restaurantId: text("restaurant_id").notNull().references(() => restaurants.id),
  name: text("name").notNull(),
  vegType: vegType("veg_type").notNull(),
  jainFriendly: boolean("jain_friendly").notNull(),
  spiceLevel: integer("spice_level").notNull(),
  allergens: allergens(),
  pricePaise: integer("price_paise").notNull(),
  prepMinutes: integer("prep_minutes").notNull(),
  rating: doublePrecision("rating").notNull(),
}, (t) => [
  unique("dishes_id_restaurant_unique").on(t.id, t.restaurantId),
  index("dishes_restaurant_idx").on(t.restaurantId),
  check("dishes_spice_level", sql`${t.spiceLevel} between 0 and 5`),
  check("dishes_cost_prep_rating", sql`${t.pricePaise} > 0 and ${t.prepMinutes} > 0 and ${t.rating} between 0 and 5`),
  check("dishes_jain_is_veg", sql`not ${t.jainFriendly} or ${t.vegType} = 'veg'`),
]);

export const users = pgTable("users", {
  id: id(),
  email: text("email").unique(),
  passwordHash: text("password_hash"),
  kind: accountKind("kind").notNull(),
  createdAt: createdAt(),
  expiresAt: instant("expires_at"),
}, (t) => [
  check("users_account_shape", sql`
    (${t.kind} = 'regular' and ${t.email} is not null and ${t.passwordHash} is not null and ${t.expiresAt} is null)
    or (${t.kind} = 'eval' and ${t.email} is null and ${t.passwordHash} is null and ${t.expiresAt} is not null)
  `),
]);

export const profiles = pgTable("profiles", {
  userId: uuid("user_id").primaryKey().references(() => users.id, { onDelete: "cascade" }),
  city: text("city").notNull().references(() => cities.name),
  address: text("address"),
  lat: doublePrecision("lat"),
  lng: doublePrecision("lng"),
  diet: dietType("diet").notNull(),
  allergens: allergens(),
  defaultBudgetPaise: integer("default_budget_paise").notNull().default(50000),
  version: integer("version").default(1).notNull(),
}, (t) => [
  check("profiles_coordinate_pair", sql`
    (${t.lat} is null and ${t.lng} is null)
    or (${t.lat} is not null and ${t.lng} is not null and ${t.lat} between -90 and 90 and ${t.lng} between -180 and 180)
  `),
  check("profiles_budget", sql`${t.defaultBudgetPaise} > 0`),
  check("profiles_allergens_known", sql`${t.allergens} <@ ARRAY['dairy','egg','gluten','peanut','shellfish','soy','tree_nut']::text[]`),
]);

function credentials() {
  return {
    id: id(),
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    tokenHash: text("token_hash").notNull().unique(),
    createdAt: createdAt(),
    expiresAt: instant("expires_at").notNull(),
    revokedAt: instant("revoked_at"),
  };
}

export const sessions = pgTable("sessions", credentials());
export const mcpTokens = pgTable("mcp_tokens", credentials());

export const carts = pgTable("carts", {
  id: id(),
  userId: uuid("user_id").notNull().references(() => users.id),
  restaurantId: text("restaurant_id").notNull().references(() => restaurants.id),
  version: integer("version").default(1).notNull(),
  createdAt: createdAt(),
  updatedAt: instant("updated_at").defaultNow().notNull(),
  checkedOutAt: instant("checked_out_at"),
}, (t) => [
  unique("carts_id_owner_unique").on(t.id, t.userId),
  unique("carts_id_restaurant_unique").on(t.id, t.restaurantId),
  uniqueIndex("carts_active_per_user").on(t.userId).where(sql`${t.checkedOutAt} is null`),
]);

export const cartItems = pgTable("cart_items", {
  cartId: uuid("cart_id").notNull(),
  dishId: text("dish_id").notNull(),
  restaurantId: text("restaurant_id").notNull(),
  quantity: integer("quantity").notNull(),
}, (t) => [
  primaryKey({ columns: [t.cartId, t.dishId] }),
  foreignKey({ name: "cart_items_cart_restaurant_fk", columns: [t.cartId, t.restaurantId], foreignColumns: [carts.id, carts.restaurantId] }).onDelete("cascade"),
  foreignKey({ name: "cart_items_dish_restaurant_fk", columns: [t.dishId, t.restaurantId], foreignColumns: [dishes.id, dishes.restaurantId] }),
  check("cart_items_positive_quantity", sql`${t.quantity} > 0`),
]);

export const checkoutConfirmations = pgTable("checkout_confirmations", {
  id: id(),
  userId: uuid("user_id").notNull(),
  cartId: uuid("cart_id").notNull(),
  cartVersion: integer("cart_version").notNull(),
  profileVersion: integer("profile_version").notNull(),
  quote: jsonb("quote").notNull(),
  totalPaise: integer("total_paise").notNull(),
  createdAt: createdAt(),
  expiresAt: instant("expires_at").notNull(),
  approvedAt: instant("approved_at"),
  reconfirmedAt: instant("reconfirmed_at"),
  consumedAt: instant("consumed_at"),
}, (t) => [
  foreignKey({ name: "confirmations_cart_owner_fk", columns: [t.cartId, t.userId], foreignColumns: [carts.id, carts.userId] }),
  unique("confirmations_id_cart_owner_unique").on(t.id, t.cartId, t.userId),
  check("confirmations_total", sql`${t.totalPaise} > 0`),
]);

export const orders = pgTable("orders", {
  id: id(),
  userId: uuid("user_id").notNull(),
  cartId: uuid("cart_id").notNull().unique(),
  confirmationId: uuid("confirmation_id").notNull().unique(),
  restaurantId: text("restaurant_id").notNull(),
  deliveryAddress: jsonb("delivery_address").notNull(),
  totalPaise: integer("total_paise").notNull(),
  placedAt: instant("placed_at").notNull(),
  acceptedAt: instant("accepted_at").notNull(),
  preparingAt: instant("preparing_at").notNull(),
  outForDeliveryAt: instant("out_for_delivery_at").notNull(),
  deliveredAt: instant("delivered_at").notNull(),
  cancelledAt: instant("cancelled_at"),
}, (t) => [
  foreignKey({ name: "orders_confirmation_cart_owner_fk", columns: [t.confirmationId, t.cartId, t.userId], foreignColumns: [checkoutConfirmations.id, checkoutConfirmations.cartId, checkoutConfirmations.userId] }),
  foreignKey({ name: "orders_cart_restaurant_fk", columns: [t.cartId, t.restaurantId], foreignColumns: [carts.id, carts.restaurantId] }),
  index("orders_user_placed_idx").on(t.userId, t.placedAt),
  check("orders_total", sql`${t.totalPaise} > 0`),
  check("orders_timeline", sql`${t.placedAt} <= ${t.acceptedAt} and ${t.acceptedAt} <= ${t.preparingAt} and ${t.preparingAt} <= ${t.outForDeliveryAt} and ${t.outForDeliveryAt} <= ${t.deliveredAt}`),
]);

export const orderItems = pgTable("order_items", {
  orderId: uuid("order_id").notNull().references(() => orders.id),
  dishId: text("dish_id").notNull().references(() => dishes.id),
  nameSnapshot: text("name_snapshot").notNull(),
  unitPricePaise: integer("unit_price_paise").notNull(),
  quantity: integer("quantity").notNull(),
}, (t) => [
  primaryKey({ columns: [t.orderId, t.dishId] }),
  check("order_items_positive", sql`${t.quantity} > 0 and ${t.unitPricePaise} > 0`),
]);

export type PendingCheckout = {
  id: string;
  expiresAt: string;
  totalPaise: number;
  highTotal: boolean;
  secondYes: boolean;
};

export const chatThreads = pgTable("chat_threads", {
  id: id(),
  userId: uuid("user_id").notNull().references(() => users.id),
  createdAt: createdAt(),
  pendingCheckout: jsonb("pending_checkout").$type<PendingCheckout>(),
  leaseId: uuid("lease_id"),
  leaseUntil: instant("lease_until"),
}, (t) => [index("chat_threads_owner_created_idx").on(t.userId, t.createdAt)]);

export const chatMessages = pgTable("chat_messages", {
  id: id(),
  threadId: uuid("thread_id").notNull().references(() => chatThreads.id, { onDelete: "cascade" }),
  sequence: integer("sequence").notNull(),
  role: text("role").notNull(),
  parts: jsonb("parts").notNull(),
  createdAt: createdAt(),
}, (t) => [unique("chat_messages_sequence_unique").on(t.threadId, t.sequence)]);

export const rateLimits = pgTable("rate_limits", {
  scope: text("scope").notNull(),
  key: text("key").notNull(),
  windowStart: instant("window_start").notNull(),
  count: integer("count").notNull(),
}, (t) => [primaryKey({ columns: [t.scope, t.key, t.windowStart] })]);

export const catalogDetections = pgTable("catalog_detections", {
  restaurantId: text("restaurant_id").primaryKey().references(() => restaurants.id, { onDelete: "cascade" }),
  rule: text("rule").notNull(),
  detectedAt: createdAt(),
});
