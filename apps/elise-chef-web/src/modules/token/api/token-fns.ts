import {
  ChefTokensResponseSchema,
  CreateChefTokenBodySchema,
  CreateChefTokenResponseSchema,
} from "@repo/contracts/chef";
import { createServerFn } from "@tanstack/react-start";
import { Schema } from "effect";
import { chefRead, chefSend } from "#/lib/chef-api";

const RevokeInput = Schema.Struct({ tokenId: Schema.UUID });

export const listTokensFn = createServerFn({ method: "GET" }).handler(() =>
  chefRead("/tokens", ChefTokensResponseSchema),
);

export const createTokenFn = createServerFn({ method: "POST" })
  .validator(Schema.decodeUnknownSync(CreateChefTokenBodySchema))
  .handler(({ data }) => chefRead("/tokens", CreateChefTokenResponseSchema, data));

export const revokeTokenFn = createServerFn({ method: "POST" })
  .validator(Schema.decodeUnknownSync(RevokeInput))
  .handler(({ data }) => chefSend(`/tokens/${data.tokenId}/revoke`, {}));
