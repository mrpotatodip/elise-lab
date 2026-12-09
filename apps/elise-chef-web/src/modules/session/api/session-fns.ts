import {
  ChefActionBodySchema,
  ChefSessionListResponseSchema,
  ChefSessionResponseSchema,
  ReopenChefDecisionBodySchema,
  StartChefSessionBodySchema,
  StartChefSessionResponseSchema,
  SubmitChefRoundBodySchema,
} from "@repo/contracts/chef";
import { createServerFn } from "@tanstack/react-start";
import { Schema } from "effect";
import { chefApi } from "#/lib/chef-api";

const SessionInput = Schema.Struct({ sessionId: Schema.UUID });
const ReopenInput = Schema.Struct({ sessionId: Schema.UUID, body: ReopenChefDecisionBodySchema });
const ActionInput = Schema.Struct({ sessionId: Schema.UUID, body: ChefActionBodySchema });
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

export const sendActionFn = createServerFn({ method: "POST" })
  .validator(Schema.decodeUnknownSync(ActionInput))
  .handler(async ({ data }) => {
    await chefApi(`/sessions/${data.sessionId}/actions`, data.body);
  });

export const startSessionFn = createServerFn({ method: "POST" })
  .validator(Schema.decodeUnknownSync(StartChefSessionBodySchema))
  .handler(async ({ data }) => {
    const answer = await chefApi("/sessions", data);
    return Schema.decodeUnknownSync(StartChefSessionResponseSchema)(answer).data;
  });

export const submitRoundFn = createServerFn({ method: "POST" })
  .validator(Schema.decodeUnknownSync(SubmitInput))
  .handler(async ({ data }) => {
    await chefApi(`/sessions/${data.sessionId}/rounds/${data.round}/submit`, data.body);
  });
