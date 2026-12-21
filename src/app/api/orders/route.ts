import type { NextRequest } from "next/server";
import { orderOutput, placeInput } from "@/server/commerce/contracts";
import { commerceRoute } from "@/server/commerce/rest";
import { placeOrder } from "@/server/commerce/service";
import { json, readInput } from "@/server/http";

export function POST(request: NextRequest) {
  return commerceRoute(request, async (userId) => {
    const input = await readInput(request, placeInput);
    if (input.error) return input.error;
    return json(orderOutput.parse(await placeOrder(userId, input.data)), 201);
  });
}
