import type { NextRequest } from "next/server";
import { cartInput, cartOutput } from "@/server/commerce/contracts";
import { commerceRoute, invalidCommerceInput } from "@/server/commerce/rest";
import { clearCart, viewCart } from "@/server/commerce/service";
import { json } from "@/server/http";

export function GET(request: NextRequest) {
  return commerceRoute(request, async (userId) => {
    const input = cartInput.safeParse(Object.fromEntries(request.nextUrl.searchParams));
    if (!input.success) return invalidCommerceInput();
    return json(cartOutput.parse(await viewCart(userId, input.data)));
  });
}

export function DELETE(request: NextRequest) {
  return commerceRoute(request, async (userId) => json(cartOutput.parse(await clearCart(userId))));
}
