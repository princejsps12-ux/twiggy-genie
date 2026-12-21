import type { NextRequest } from "next/server";
import { orderInput, orderOutput } from "@/server/commerce/contracts";
import { commerceRoute, invalidCommerceInput } from "@/server/commerce/rest";
import { trackOrder } from "@/server/commerce/service";
import { json } from "@/server/http";

export function GET(request: NextRequest, context: RouteContext<"/api/orders/[orderId]">) {
  return commerceRoute(request, async (userId) => {
    const input = orderInput.safeParse({ order_id: (await context.params).orderId });
    if (!input.success) return invalidCommerceInput();
    return json(orderOutput.parse(await trackOrder(userId, input.data)));
  });
}
