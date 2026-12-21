import type { NextRequest } from "next/server";
import { searchInput, searchOutput } from "@/server/commerce/contracts";
import { commerceRoute, invalidCommerceInput } from "@/server/commerce/rest";
import { searchRestaurants } from "@/server/commerce/service";
import { json } from "@/server/http";

const numbers = new Set(["price_band", "max_price", "min_rating", "max_eta_minutes", "min_spice_level", "limit"]);
const flags = new Set(["veg", "include_closed"]);

export function GET(request: NextRequest) {
  return commerceRoute(request, async (userId) => {
    const input: Record<string, unknown> = {};
    for (const [key, value] of request.nextUrl.searchParams) {
      if (Object.hasOwn(input, key) || key === "__proto__") return invalidCommerceInput();
      if (numbers.has(key) && value.trim()) input[key] = Number(value);
      else if (flags.has(key) && (value === "true" || value === "false")) input[key] = value === "true";
      else input[key] = value;
    }
    const result = searchInput.safeParse(input);
    if (!result.success) return invalidCommerceInput();
    return json(searchOutput.parse(await searchRestaurants(userId, result.data)));
  });
}
