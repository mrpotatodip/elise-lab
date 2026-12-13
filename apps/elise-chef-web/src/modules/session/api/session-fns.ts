import {
  AddChefTicketBodySchema,
  AddChefTicketResponseSchema,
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
import { chefRead, chefSend } from "#/lib/chef-api";

const SessionInput = Schema.Struct({ sessionId: Schema.UUID });
const ReopenInput = Schema.Struct({ sessionId: Schema.UUID, body: ReopenChefDecisionBodySchema });
const ActionInput = Schema.Struct({ sessionId: Schema.UUID, body: ChefActionBodySchema });
const AddTicketInput = Schema.Struct({ sessionId: Schema.UUID, body: AddChefTicketBodySchema });
const SubmitInput = Schema.Struct({
  sessionId: Schema.UUID,
  round: Schema.Int,
  body: SubmitChefRoundBodySchema,
});

export const readSessionFn = createServerFn({ method: "GET" })
  .validator(Schema.decodeUnknownSync(SessionInput))
  .handler(({ data }) => chefRead(`/sessions/${data.sessionId}`, ChefSessionResponseSchema));

export const readSessionsFn = createServerFn({ method: "GET" }).handler(() =>
  chefRead("/sessions", ChefSessionListResponseSchema),
);

export const reopenDecisionFn = createServerFn({ method: "POST" })
  .validator(Schema.decodeUnknownSync(ReopenInput))
  .handler(({ data }) => chefSend(`/sessions/${data.sessionId}/decisions/reopen`, data.body));

export const confirmNoDocsFn = createServerFn({ method: "POST" })
  .validator(Schema.decodeUnknownSync(SessionInput))
  .handler(({ data }) => chefSend(`/sessions/${data.sessionId}/docs/none`, {}));

export const importDocsFn = createServerFn({ method: "POST" })
  .validator(Schema.decodeUnknownSync(SessionInput))
  .handler(({ data }) => chefSend(`/sessions/${data.sessionId}/docs/import`, {}));

export const sendActionFn = createServerFn({ method: "POST" })
  .validator(Schema.decodeUnknownSync(ActionInput))
  .handler(({ data }) => chefSend(`/sessions/${data.sessionId}/actions`, data.body));

export const addTicketFn = createServerFn({ method: "POST" })
  .validator(Schema.decodeUnknownSync(AddTicketInput))
  .handler(({ data }) => chefRead(`/sessions/${data.sessionId}/tickets`, AddChefTicketResponseSchema, data.body));

export const startSessionFn = createServerFn({ method: "POST" })
  .validator(Schema.decodeUnknownSync(StartChefSessionBodySchema))
  .handler(({ data }) => chefRead("/sessions", StartChefSessionResponseSchema, data));

export const submitRoundFn = createServerFn({ method: "POST" })
  .validator(Schema.decodeUnknownSync(SubmitInput))
  .handler(({ data }) => chefSend(`/sessions/${data.sessionId}/rounds/${data.round}/submit`, data.body));
