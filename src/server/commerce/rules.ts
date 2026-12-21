import type { dishes, orders, profiles, restaurants } from "@/db/schema";
import { simulatorStageGapSeconds } from "../config";

export class CommerceError extends Error {
  constructor(readonly code: string, message: string, readonly status = 409) { super(message); }
}

export type Restaurant = typeof restaurants.$inferSelect;
export type Dish = typeof dishes.$inferSelect;
export type Profile = typeof profiles.$inferSelect;
export type Order = typeof orders.$inferSelect;
export const reconfirmAtPaise = 200_000;
export const confirmationLifetimeMs = 5 * 60_000;

export function dishRestriction(dish: Dish, profile: Profile) {
  if (dish.allergens.some((allergen) => profile.allergens.includes(allergen))) return "ALLERGEN";
  switch (profile.diet) {
    case "veg": return dish.vegType === "veg" ? null : "DIET";
    case "jain": return dish.vegType === "veg" && dish.jainFriendly ? null : "DIET";
    case "eggetarian": return dish.vegType !== "nonveg" ? null : "DIET";
    case "nonveg": return null;
  }
}

export function assertEligibleDish(dish: Dish, profile: Profile) {
  const restriction = dishRestriction(dish, profile);
  if (restriction === "ALLERGEN") throw new CommerceError("ALLERGEN", "This dish contains an allergen in your profile.");
  if (restriction === "DIET") throw new CommerceError("DIET", "This dish does not meet your profile diet.");
}

export function assertRestaurantAvailable(restaurant: Restaurant, profile: Profile) {
  if (restaurant.city !== profile.city) throw new CommerceError("RESTAURANT_NOT_FOUND", "Restaurant not found in your city.", 404);
  if (!restaurant.isOpen) throw new CommerceError("RESTAURANT_CLOSED", "This restaurant is closed.");
}

interface Coordinates { lat: number; lng: number }

export function haversineKm(from: Coordinates, to: Coordinates) {
  const rad = Math.PI / 180;
  const a = Math.sin((to.lat - from.lat) * rad / 2) ** 2
    + Math.cos(from.lat * rad) * Math.cos(to.lat * rad) * Math.sin((to.lng - from.lng) * rad / 2) ** 2;
  return 6371 * 2 * Math.asin(Math.sqrt(Math.min(1, a)));
}

export function deliveryEta(restaurant: Coordinates, destination: Coordinates, prep: number, approximate: boolean) {
  const distance = haversineKm(restaurant, destination);
  const travel = Math.ceil(distance * 60 / 25);
  return {
    distance_km: Math.round(distance * 100) / 100,
    max_prep_minutes: prep,
    travel_minutes: travel,
    eta_minutes: prep + travel,
    approximate_location: approximate,
  };
}

export function orderTimeline(placedAt: Date, gapSeconds = simulatorStageGapSeconds()) {
  const stage = (offset: number) => new Date(placedAt.getTime() + offset * gapSeconds * 1000);
  return {
    placedAt,
    acceptedAt: stage(1),
    preparingAt: stage(2),
    outForDeliveryAt: stage(3),
    deliveredAt: stage(4),
  };
}

export function orderStatus(order: Order, now: Date) {
  if (order.cancelledAt) return "CANCELLED" as const;
  if (now >= order.deliveredAt) return "DELIVERED" as const;
  if (now >= order.outForDeliveryAt) return "OUT_FOR_DELIVERY" as const;
  if (now >= order.preparingAt) return "PREPARING" as const;
  if (now >= order.acceptedAt) return "ACCEPTED" as const;
  return "PLACED" as const;
}
