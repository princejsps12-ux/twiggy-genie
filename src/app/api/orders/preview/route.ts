import type { NextRequest } from "next/server";
import { previewInput, previewOutput } from "@/server/commerce/contracts";
import { commerceRoute } from "@/server/commerce/rest";
import { previewOrder } from "@/server/commerce/service";
import { json, readInput } from "@/server/http";

export function POST(request: NextRequest) {
  return commerceRoute(request, async (userId) => {
    const input = await readInput(request, previewInput);
    if (input.error) return input.error;
    return json(previewOutput.parse(await previewOrder(userId, input.data)));
  });
}
