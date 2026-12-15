import { describeRoute } from "hono-openapi";
import { CrossCheckResultSavedSchema } from "@repo/contracts/elise";
import {
  EXAMPLE_BASE_URL,
  SERVICE_SECURITY,
  bash,
  envelope,
  errorResponses,
  jsonResponse,
  routeText,
} from "#/lib/openapi";

export const saveCrossCheckResultDoc = describeRoute({
  tags: ["runners"],
  security: SERVICE_SECURITY,
  summary: "Send the result of a Cross-check",
  description: routeText({
    context:
      "A Cross-check reads the open Findings of the Repos of one Project against each other on a Runner. A verdict is a hint beside a Finding (ADR 0038): it never changes a Finding, a decision, the Verdict or `--fail-on`. A new result replaces the verdict of each Finding it judges, and a Finding it skips keeps its old verdict.",
    steps: [
      "The Worker reads the bearer token and finds the Runner. A Project of another account is 404.",
      "A run with outcome `failed` or `stopped` writes and changes nothing (`recorded: false`).",
      "Every Repo the result names (a Finding's Repo, a citation, a commit) must be a Repo of the Project, or the whole result is refused with 400 and nothing is written. So is a verdict for a Finding its Repo does not hold.",
      "A verdict other than `unverified` with no citation is stored as `unverified` and counted in `downgraded`.",
      "The note and the citations are sealed at rest. Each verdict keeps the commit of each Repo in `repos`.",
    ],
    example: [
      "Send one verdict:",
      bash(
        `curl -X POST ${EXAMPLE_BASE_URL}/runners/cross-checks/$PROJECT_ID/result \\`,
        '  -H "authorization: Bearer $RUNNER_TOKEN" \\',
        '  -H "Content-Type: application/json" \\',
        `  -d '{"outcome":"succeeded","repos":[{"repoId":"$WEB_ID","branch":"main","commit":"abc123"},{"repoId":"$API_ID","branch":"main","commit":"def456"}],"verdicts":[{"repoId":"$WEB_ID","fingerprint":"$FINGERPRINT","verdict":"mitigated","citations":[{"repoId":"$API_ID","file":"src/auth.ts","line":12}],"note":"The API checks the user id."}]}'`,
      ),
    ],
  }),
  responses: {
    200: jsonResponse("How many verdicts were stored.", envelope(CrossCheckResultSavedSchema)),
    ...errorResponses(400, 401, 404),
  },
});
