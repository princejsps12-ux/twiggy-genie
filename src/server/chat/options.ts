import type { z } from "zod";
import { formatPaise } from "@/lib/money";
import type { searchInput, searchOutput } from "@/server/commerce/contracts";
import { cuisineNames } from "@/server/catalog";
import { englishFrom } from "./hinglish";

export type SearchFilters = z.infer<typeof searchInput>;
type SearchResult = z.infer<typeof searchOutput>;

export type DishChoice = {
  id: string;
  name: string;
  restaurant: string;
  pricePaise: number;
  etaMinutes?: number;
  approximate?: boolean;
};

export type DishSelection = {
  choices: DishChoice[];
  quantity: number;
  filters?: SearchFilters;
  cart?: { id: string; version: number; dishId: string };
  maxTotal?: number;
  source: "browse" | "order";
};

export function normalized(text: string) {
  return " " + text.toLowerCase().replace(/\bbiryanis\b/g, "biryani").replace(/[^\p{L}\p{N}]+/gu, " ").trim() + " ";
}

export function searchPreferences(original: string) {
  const message = englishFrom(original);
  const budget = message.match(/\b(under|up to|within|max(?:imum)?(?: budget)?(?: of)?)\s*(?:₹|rs\.?\s*)?(\d{1,6})(?:\.(\d{1,2}))?\b(?![.\d]|\s*(?:minutes?\b|mins?\b|hours?\b))/i);
  const eta = message.match(/\b(?:within|in|under)\s+(\d{1,3})\s*(?:minutes?|mins?)\b/i);
  const maxPrice = budget ? Math.max(0, (Number(budget[2]) * 100 + Number((budget[3] ?? "").padEnd(2, "0")) - (budget[1].toLowerCase() === "under" ? 1 : 0)) / 100) : undefined;
  const spicy = /\bspicy\b/i.test(message) && !/\b(?:less|not|mildly) spicy\b/i.test(message);
  const cuisine = cuisineNames.find((name) => normalized(message).includes(normalized(name)));
  const filters: SearchFilters = {
    cuisine: cuisine ?? (/\bdessert\b/i.test(message) ? "Desserts" : undefined),
    max_price: maxPrice,
    max_eta_minutes: eta ? Number(eta[1]) : undefined,
    min_spice_level: spicy ? 3 : undefined,
    veg: /\b(?:vegetarian|veg|jain)\b/i.test(message) && !/\bnon[- ]?veg/i.test(message) ? true : undefined,
  };
  return { filters, maxPrice, totalSpecified: /\b(?:total|altogether|for (?:both|all))\b/i.test(message) };
}

export function searchableChoices(search: SearchResult) {
  const ranked = search.restaurants.filter((row) => row.is_open).flatMap((row) => row.matching_dishes.map((dish) => ({
    id: dish.dish_id, name: dish.name, restaurant: row.name,
    pricePaise: dish.price_paise, etaMinutes: row.eta_minutes, approximate: row.approximate_location,
    rating: dish.rating, restaurantRating: row.rating,
  }))).sort((a, b) => b.rating - a.rating || b.restaurantRating - a.restaurantRating
    || a.etaMinutes - b.etaMinutes || a.pricePaise - b.pricePaise || a.id.localeCompare(b.id));
  const uniqueNames = new Set<string>();
  return ranked.filter(({ name }) => {
    const key = normalized(name);
    if (uniqueNames.has(key)) return false;
    uniqueNames.add(key);
    return true;
  });
}

export function describeChoices(choices: DishChoice[]) {
  return choices.map((choice, index) => {
    const eta = choice.etaMinutes === undefined ? "" : ` · ${choice.approximate ? "about " : ""}${choice.etaMinutes} min`;
    return `${index + 1}. ${choice.name} (${choice.id}) at ${choice.restaurant} · ${formatPaise(choice.pricePaise)}${eta}`;
  }).join("\n");
}
