import { ChefSessionResponseSchema, SubmitChefRoundBodySchema } from "@repo/contracts/chef";
import { createServerFn } from "@tanstack/react-start";
import { Schema } from "effect";
import { chefApi } from "./chef-api";

const SessionInput = Schema.Struct({ sessionId: Schema.UUID });
const SubmitInput = Schema.Struct({
  sessionId: Schema.UUID,
  round: Schema.Int,
  body: SubmitChefRoundBodySchema,
});

export const readSessionFn = createServerFn({ method: "GET" })
  .validator(Schema.decodeUnknownSync(SessionInput))
  .handler(async ({ data }) => {
    const answer = await chefApi(`/sessions/${data.sessionId}`);
    return Schema.decodeUnknownSync(ChefSessionResponseSchema)(answer).data;
  });

export const submitRoundFn = createServerFn({ method: "POST" })
  .validator(Schema.decodeUnknownSync(SubmitInput))
  .handler(async ({ data }) => {
    await chefApi(`/sessions/${data.sessionId}/rounds/${data.round}/submit`, data.body);
  });
