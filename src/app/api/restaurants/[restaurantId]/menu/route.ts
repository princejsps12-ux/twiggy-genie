import type { NextRequest } from "next/server";
import { menuInput, menuOutput } from "@/server/commerce/contracts";
import { commerceRoute, invalidCommerceInput } from "@/server/commerce/rest";
import { getMenu } from "@/server/commerce/service";
import { json } from "@/server/http";

export function GET(request: NextRequest, context: RouteContext<"/api/restaurants/[restaurantId]/menu">) {
  return commerceRoute(request, async (userId) => {
    const input = menuInput.safeParse({ restaurant_id: (await context.params).restaurantId });
    if (!input.success) return invalidCommerceInput();
    return json(menuOutput.parse(await getMenu(userId, input.data)));
  });
}
