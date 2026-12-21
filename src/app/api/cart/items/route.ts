import type { NextRequest } from "next/server";
import { addInput, cartOutput } from "@/server/commerce/contracts";
import { commerceRoute } from "@/server/commerce/rest";
import { addToCart } from "@/server/commerce/service";
import { json, readInput } from "@/server/http";

export function POST(request: NextRequest) {
  return commerceRoute(request, async (userId) => {
    const input = await readInput(request, addInput);
    if (input.error) return input.error;
    return json(cartOutput.parse(await addToCart(userId, input.data)));
  });
}
