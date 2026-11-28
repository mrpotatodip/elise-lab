import { describeRoute } from "hono-openapi";
import { DemoPromptSchema, DemoSchema } from "@repo/contracts/elise";
import {
  EXAMPLE_ACCOUNT_ID,
  EXAMPLE_BASE_URL,
  SERVICE_SECURITY,
  bash,
  envelope,
  errorResponses,
  jsonResponse,
  routeText,
} from "#/lib/openapi";

export const getDemoPromptDoc = describeRoute({
  tags: ["repos"],
  summary: "Read the demo prompt",
  security: SERVICE_SECURITY,
  description: routeText({
    context:
      "Says whether the account has answered the demo prompt. The dashboard shows the prompt only while it has not.",
    steps: [
      "The Worker checks the session and that the login's Role in the account named by `x-account-id` holds the Power `company:dashboard:read`.",
      "The answer is true once a Skip was saved for the account or the demo was opened.",
    ],
    example: [
      "Read it:",
      bash(
        `curl ${EXAMPLE_BASE_URL}/repos/demo/prompt \\`,
        '  -H "authorization: Bearer $SESSION_TOKEN" \\',
        `  -H "x-account-id: ${EXAMPLE_ACCOUNT_ID}"`,
      ),
    ],
  }),
  responses: {
    200: jsonResponse("Whether the prompt is answered.", envelope(DemoPromptSchema)),
    ...errorResponses(401, 403),
  },
});

export const skipDemoPromptDoc = describeRoute({
  tags: ["repos"],
  summary: "Skip the demo for the account",
  security: SERVICE_SECURITY,
  description: routeText({
    context: "Saves the Skip of the demo prompt for the whole account. It takes no body.",
    steps: [
      "The Worker checks the session and that the login's Role in the account named by `x-account-id` holds the Power `company:runners:create`. Anyone else is refused (403), and the dashboard keeps their Skip in the browser.",
      "The first answer is kept, so a second call changes nothing.",
    ],
    example: [
      "Skip it:",
      bash(
        `curl -X PUT ${EXAMPLE_BASE_URL}/repos/demo/prompt \\`,
        '  -H "authorization: Bearer $SESSION_TOKEN" \\',
        `  -H "x-account-id: ${EXAMPLE_ACCOUNT_ID}"`,
      ),
    ],
  }),
  responses: {
    200: jsonResponse("The prompt is answered.", envelope(DemoPromptSchema)),
    ...errorResponses(401, 403),
  },
});

export const openDemoDoc = describeRoute({
  tags: ["repos"],
  summary: "Open the demo",
  security: SERVICE_SECURITY,
  description: routeText({
    context:
      "Gives the account its Demo Repo: a copy of one stored Scan with its Findings, Report files and Trace. No model is called and no plan is needed. A new or resumed Scan of the Demo Repo is refused.",
    steps: [
      "The Worker checks the session and that the login's Role in the account named by `x-account-id` holds the Power `company:dashboard:read`. The service token alone is refused (401).",
      "If the account has a Demo Repo of the stored Scan, the Worker changes nothing.",
      "Otherwise it makes a copy. After an admin removed the Demo Repo, or after the stored Scan was replaced by one of another app, the copy is fresh, with none of the earlier decisions or comments.",
      "A Repo of the account's own that uses the demo's address and holds Scans, decisions or comments is never deleted: the call is refused (409).",
      "The answer says where the Demo Repo and its Scan are, whether this call made them, and which app to credit.",
    ],
    example: [
      "Open the demo:",
      bash(
        `curl -X POST ${EXAMPLE_BASE_URL}/repos/demo \\`,
        '  -H "authorization: Bearer $SESSION_TOKEN" \\',
        `  -H "x-account-id: ${EXAMPLE_ACCOUNT_ID}"`,
      ),
    ],
  }),
  responses: {
    200: jsonResponse("Where the Demo Repo is.", envelope(DemoSchema)),
    ...errorResponses(401, 403, 409),
  },
});
