import { CHEF_TOKEN_NAME_MAX, CHEF_TOKEN_SCOPE_VALUES } from "@repo/contracts/chef";
import { Schema } from "effect";
import { requiredText } from "#/lib/form-schema";

export const TokenNewSchema = Schema.standardSchemaV1(
  Schema.Struct({
    name: requiredText(CHEF_TOKEN_NAME_MAX, "Give the token a name."),
    scope: Schema.Literal(...CHEF_TOKEN_SCOPE_VALUES),
  }),
);
