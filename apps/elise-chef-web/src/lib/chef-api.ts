import { ChefFailureResponseSchema } from "@repo/contracts/chef";
import { env } from "cloudflare:workers";
import { Option, Schema } from "effect";

const readFailure = Schema.decodeUnknownOption(ChefFailureResponseSchema);

export async function chefApi(path: string, body?: object): Promise<unknown> {
  const response = await env.CHEF_API.fetch(`https://chef-api${path}`, {
    method: body ? "POST" : "GET",
    headers: body ? { "content-type": "application/json" } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  const answer: unknown = await response.json().catch(() => null);
  if (response.ok) return answer;
  const failure = readFailure(answer);
  throw new Error(Option.isSome(failure) ? failure.value.error.message : "Chef could not do that. Try again.");
}
