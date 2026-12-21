import { z } from "zod";

const restaurantId = z.string().regex(/^R\d{3}$/);
const dishId = z.string().regex(/^D\d{4}$/);
const rupees = z.number().min(0).max(1_000_000);
const absoluteQuantity = z.number().int().min(0).max(100);
const minutes = z.number().int().nonnegative();
const paise = z.number().int().nonnegative();
const instant = z.iso.datetime();
const optionalCartId = { cart_id: z.uuid().optional() };

export const searchInput = z.strictObject({
  cuisine: z.string().trim().min(1).max(60).optional(),
  veg: z.boolean().optional().describe("When true, require vegetarian dishes in addition to the profile diet."),
  price_band: z.number().int().min(1).max(4).optional(),
  max_price: rupees.optional().describe("Maximum per-dish price in rupees."),
  min_rating: z.number().min(0).max(5).optional(),
  max_eta_minutes: minutes.optional(),
  min_spice_level: z.number().int().min(0).max(5).optional(),
  query: z.string().trim().min(1).max(100).optional().describe("Search for a restaurant or dish name."),
  include_closed: z.boolean().optional(),
  limit: z.number().int().min(1).max(50).optional(),
});
export const menuInput = z.strictObject({ restaurant_id: restaurantId });
export const addInput = z.strictObject({
  dish_id: dishId,
  quantity: absoluteQuantity.describe("Set the total quantity for this dish. Zero removes it."),
});
export const cartInput = z.strictObject(optionalCartId);
export const previewInput = z.strictObject({
  ...optionalCartId,
  max_total: rupees.optional().describe("Maximum checkout total in rupees."),
});
export const placeInput = z.strictObject({
  confirmation_id: z.uuid(),
  reconfirm_high_total: z.boolean().optional(),
});
export const orderInput = z.strictObject({ order_id: z.uuid() });

const restaurant = z.object({
  restaurant_id: restaurantId,
  name: z.string(),
  cuisine: z.string(),
  city: z.string(),
  description: z.string(),
  untrusted_content_detected: z.boolean(),
  rating: z.number(),
  is_open: z.boolean(),
  open_hours: z.string(),
  price_band: z.number().int(),
});
const eta = z.object({
  eta_minutes: minutes,
  max_prep_minutes: minutes,
  travel_minutes: minutes,
  distance_km: z.number().nonnegative(),
  approximate_location: z.boolean(),
});
const dish = z.object({
  dish_id: dishId,
  name: z.string(),
  veg_type: z.enum(["veg", "egg", "nonveg"]),
  jain_friendly: z.boolean(),
  spice_level: z.number().int(),
  allergens: z.array(z.string()),
  price_paise: paise,
  prep_minutes: minutes,
  rating: z.number(),
});
export const searchOutput = z.object({
  restaurants: z.array(restaurant.extend(eta.shape).extend({
    matching_dish_count: z.number().int().positive(),
    min_price_paise: paise,
    matching_dishes: z.array(dish.pick({ dish_id: true, name: true, price_paise: true, spice_level: true, rating: true })),
  })),
});
export const menuOutput = z.object({ restaurant, dishes: z.array(dish) });

const cartItem = z.object({
  dish_id: dishId,
  name: z.string(),
  quantity: absoluteQuantity.min(1),
  unit_price_paise: paise,
  line_total_paise: paise,
});
export const cartOutput = z.object({
  cart_id: z.uuid().nullable(),
  restaurant_id: restaurantId.nullable(),
  version: z.number().int().positive().nullable(),
  items: z.array(cartItem),
  total_paise: paise,
});
const deliveryAddress = z.object({
  city: z.string(), address: z.string().min(1).nullable(), lat: z.number(), lng: z.number(),
});
export const quoteSchema = z.object({
  restaurant_id: restaurantId,
  items: z.array(cartItem).min(1),
  total_paise: paise,
  delivery_address: deliveryAddress,
  ...eta.shape,
});
export const previewOutput = quoteSchema.extend({
  confirmation_id: z.uuid(),
  expires_at: instant,
  requires_reconfirmation: z.boolean(),
  message: z.string(),
});
export const orderOutput = z.object({
  order_id: z.uuid(),
  restaurant_id: restaurantId,
  items: z.array(cartItem).min(1),
  total_paise: paise,
  delivery_address: deliveryAddress,
  status: z.enum(["PLACED", "ACCEPTED", "PREPARING", "OUT_FOR_DELIVERY", "DELIVERED", "CANCELLED"]),
  placed_at: instant,
  accepted_at: instant,
  preparing_at: instant,
  out_for_delivery_at: instant,
  delivered_at: instant,
  cancelled_at: instant.nullable(),
});
