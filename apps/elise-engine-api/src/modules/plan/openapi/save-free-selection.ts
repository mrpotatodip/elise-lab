import { describeRoute } from "hono-openapi";
import { FreeKeepSchema } from "@repo/contracts/elise";
import {
  EXAMPLE_ACCOUNT_ID,
  EXAMPLE_BASE_URL,
  SERVICE_SECURITY,
  bash,
  envelope,
  errorResponses,
  json,
  jsonResponse,
  routeText,
} from "#/lib/openapi";

const REPO_ID = "5d1f0c52-8a37-4f0e-9b6a-2c4d7e8f9a01";

export const saveFreeSelectionDoc = describeRoute({
  tags: ["usage"],
  summary: "Pick the Repo and Runner a Free account keeps using",
  security: SERVICE_SECURITY,
  description: routeText({
    context:
      "An account whose paid plan ended may hold more Repos or Runners than Free does. Nothing is deleted, but a Scan starts only on the picked Repo and the picked Runner.",
    steps: [
      "The Worker checks that the signed-in login's role in the account holds the Repo delete Power, which only admins do.",
      "The Worker checks that the Repo is listed and the Runner connected in this account, and answers 404 otherwise.",
      "The Worker saves the pick and returns what the account keeps. A key is there only while its kind is over the Free limit, and is null while that pick is missing.",
    ],
    example: [
      "Pick a Repo:",
      bash(
        `curl -X PUT ${EXAMPLE_BASE_URL}/usage/plan/free-selection \\`,
        '  -H "cookie: $SESSION_COOKIE" \\',
        `  -H "x-account-id: ${EXAMPLE_ACCOUNT_ID}" \\`,
        '  -H "content-type: application/json" \\',
        `  -d '{ "repoId": "${REPO_ID}" }'`,
      ),
      json(`{ "data": { "repoId": "${REPO_ID}" }, "error": null }`),
    ],
  }),
  responses: {
    200: jsonResponse("What the account keeps using.", envelope(FreeKeepSchema)),
    ...errorResponses(400, 401, 403, 404),
  },
});
