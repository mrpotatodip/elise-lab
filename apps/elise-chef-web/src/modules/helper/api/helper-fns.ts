import { ChefHelpersResponseSchema } from "@repo/contracts/chef";
import { createServerFn } from "@tanstack/react-start";
import { Schema } from "effect";
import { chefApi } from "#/lib/chef-api";

export const listHelpersFn = createServerFn({ method: "GET" }).handler(async () => {
  const answer = await chefApi("/helpers");
  return Schema.decodeUnknownSync(ChefHelpersResponseSchema)(answer).data;
});
