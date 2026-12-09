import { Schema } from "effect";
import { CHEF_TOKEN_NAME_MAX } from "../constants";
import { CHEF_TOKEN_SCOPE_VALUES } from "../enums";

export const ChefTokenSchema = Schema.Struct({
  id: Schema.UUID,
  name: Schema.String,
  scope: Schema.Literal(...CHEF_TOKEN_SCOPE_VALUES),
  createdAt: Schema.String,
  revokedAt: Schema.NullOr(Schema.String),
});

export const ChefTokensResponseSchema = Schema.Struct({ data: Schema.Array(ChefTokenSchema), error: Schema.Null });

export const CreateChefTokenBodySchema = Schema.Struct({
  name: Schema.NonEmptyTrimmedString.pipe(Schema.maxLength(CHEF_TOKEN_NAME_MAX)),
  scope: Schema.Literal(...CHEF_TOKEN_SCOPE_VALUES),
});

export const CreateChefTokenResponseSchema = Schema.Struct({
  data: Schema.Struct({ id: Schema.UUID, token: Schema.String }),
  error: Schema.Null,
});

export type ChefToken = Schema.Schema.Type<typeof ChefTokenSchema>;
export type ChefTokensResponse = Schema.Schema.Type<typeof ChefTokensResponseSchema>;
export type CreateChefTokenBody = Schema.Schema.Type<typeof CreateChefTokenBodySchema>;
export type CreateChefTokenResponse = Schema.Schema.Type<typeof CreateChefTokenResponseSchema>;
