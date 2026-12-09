import {
  ChefSessionListResponseSchema,
  ChefSessionResponseSchema,
  ReopenChefDecisionBodySchema,
  SubmitChefRoundBodySchema,
} from "@repo/contracts/chef";
import { createServerFn } from "@tanstack/react-start";
import { Schema } from "effect";
import { chefApi } from "./chef-api";

const SessionInput = Schema.Struct({ sessionId: Schema.UUID });
const ReopenInput = Schema.Struct({ sessionId: Schema.UUID, body: ReopenChefDecisionBodySchema });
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

export const readSessionsFn = createServerFn({ method: "GET" }).handler(async () => {
  const answer = await chefApi("/sessions");
  return Schema.decodeUnknownSync(ChefSessionListResponseSchema)(answer).data;
});

export const reopenDecisionFn = createServerFn({ method: "POST" })
  .validator(Schema.decodeUnknownSync(ReopenInput))
  .handler(async ({ data }) => {
    await chefApi(`/sessions/${data.sessionId}/decisions/reopen`, data.body);
  });

export const submitRoundFn = createServerFn({ method: "POST" })
  .validator(Schema.decodeUnknownSync(SubmitInput))
  .handler(async ({ data }) => {
    await chefApi(`/sessions/${data.sessionId}/rounds/${data.round}/submit`, data.body);
  });
