import {
  type AddChefTicketBody,
  type ChefActionBody,
  ChefFailureResponseSchema,
  type CreateChefTokenBody,
  type ReopenChefDecisionBody,
  type SaveChefInstructionsBody,
  type StartChefSessionBody,
  type SubmitChefRoundBody,
} from "@repo/contracts/chef";
import { env } from "cloudflare:workers";
import { Option, Schema } from "effect";
import { FAILURE_TEXT } from "./failure-text";

export type ChefRequestBody =
  | AddChefTicketBody
  | ChefActionBody
  | CreateChefTokenBody
  | ReopenChefDecisionBody
  | SaveChefInstructionsBody
  | StartChefSessionBody
  | SubmitChefRoundBody
  | Record<string, never>;

const readFailure = Schema.decodeUnknownOption(ChefFailureResponseSchema);

async function request(path: string, body?: ChefRequestBody) {
  const response = await env.CHEF_API.fetch(`https://chef-api${path}`, {
    method: body ? "POST" : "GET",
    headers: body ? { "content-type": "application/json" } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  if (response.ok) return response;
  const failure = readFailure(await response.json().catch(() => null));
  throw new Error(FAILURE_TEXT[Option.isSome(failure) ? failure.value.error.code : "OTHER"]);
}

export async function chefRead<Answer extends { readonly data: unknown }, Encoded>(
  path: string,
  schema: Schema.Schema<Answer, Encoded>,
  body?: ChefRequestBody,
): Promise<Answer["data"]> {
  const response = await request(path, body);
  return Schema.decodeUnknownSync(schema)(await response.json()).data;
}

export async function chefSend(path: string, body: ChefRequestBody): Promise<void> {
  await request(path, body);
}
