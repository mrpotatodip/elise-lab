import {
  ChefTokensResponseSchema,
  CreateChefTokenBodySchema,
  CreateChefTokenResponseSchema,
} from "@repo/contracts/chef";
import { createServerFn } from "@tanstack/react-start";
import { Schema } from "effect";
import { chefApi } from "#/lib/chef-api";

const RevokeInput = Schema.Struct({ tokenId: Schema.UUID });

export const listTokensFn = createServerFn({ method: "GET" }).handler(async () => {
  const answer = await chefApi("/tokens");
  return Schema.decodeUnknownSync(ChefTokensResponseSchema)(answer).data;
});

export const createTokenFn = createServerFn({ method: "POST" })
  .validator(Schema.decodeUnknownSync(CreateChefTokenBodySchema))
  .handler(async ({ data }) => {
    const answer = await chefApi("/tokens", data);
    return Schema.decodeUnknownSync(CreateChefTokenResponseSchema)(answer).data;
  });

export const revokeTokenFn = createServerFn({ method: "POST" })
  .validator(Schema.decodeUnknownSync(RevokeInput))
  .handler(async ({ data }) => {
    await chefApi(`/tokens/${data.tokenId}/revoke`, {});
  });
