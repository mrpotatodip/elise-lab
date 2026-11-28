import { describeRoute } from "hono-openapi";
import { DemoSchema } from "@repo/contracts/elise";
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

export const openDemoDoc = describeRoute({
  tags: ["repos"],
  summary: "Open the demo",
  security: SERVICE_SECURITY,
  description: routeText({
    context:
      "Gives the account its Demo Repo: a copy of one stored Scan with its Findings, Report files and Trace. No model is called and no plan is needed. A new or resumed Scan of the Demo Repo is refused.",
    steps: [
      "The Worker checks the session and that the login's Role in the account named by `x-account-id` holds the Power `company:dashboard:read`. The service token alone is refused (401).",
      "If the account has a Demo Repo, the Worker changes nothing.",
      "Otherwise it makes a copy. After an admin removed the Demo Repo, the copy is fresh, with none of the earlier decisions or comments.",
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
    ...errorResponses(401, 403),
  },
});
