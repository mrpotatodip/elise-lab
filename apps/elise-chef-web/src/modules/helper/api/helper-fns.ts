import { ChefHelpersResponseSchema } from "@repo/contracts/chef";
import { createServerFn } from "@tanstack/react-start";
import { chefRead } from "#/lib/chef-api";

export const listHelpersFn = createServerFn({ method: "GET" }).handler(() =>
  chefRead("/helpers", ChefHelpersResponseSchema),
);
