import {
  CHEF_INSTRUCTIONS_KIND_VALUES,
  ChefInstructionsResponseSchema,
  SaveChefInstructionsBodySchema,
} from "@repo/contracts/chef";
import { createServerFn } from "@tanstack/react-start";
import { Schema } from "effect";
import { chefRead, chefSend } from "#/lib/chef-api";

const KindInput = Schema.Struct({ kind: Schema.Literal(...CHEF_INSTRUCTIONS_KIND_VALUES) });
const SaveInput = Schema.Struct({ ...KindInput.fields, body: SaveChefInstructionsBodySchema });

export const listInstructionsFn = createServerFn({ method: "GET" }).handler(() =>
  chefRead("/instructions", ChefInstructionsResponseSchema),
);

export const saveInstructionsFn = createServerFn({ method: "POST" })
  .validator(Schema.decodeUnknownSync(SaveInput))
  .handler(({ data }) => chefSend(`/instructions/${data.kind}`, data.body));

export const resetInstructionsFn = createServerFn({ method: "POST" })
  .validator(Schema.decodeUnknownSync(KindInput))
  .handler(({ data }) => chefSend(`/instructions/${data.kind}/reset`, {}));
