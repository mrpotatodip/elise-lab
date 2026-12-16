import { describeRoute } from "hono-openapi";
import { CrossCheckJobSchema, CrossCheckResultSavedSchema, CrossCheckStartedSchema } from "@repo/contracts/elise";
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
      "The Runner must hold the claimed job named by `jobId` for this Project, or the result is refused with 409 and nothing is written.",
      "A run with outcome `failed` or `stopped` writes no verdict (`recorded: false`). It keeps its `reason`, sealed, to show on the Project.",
      "A successful run makes the verdict of every Finding of the Project it did not judge read as out of date.",
      "A Repo the result names that the job read but that left the Project since is dropped, with its verdicts and commits (`dropped`). A Repo the job never held is refused with 400 and nothing is written. So is a verdict for a Finding its Repo does not hold. A verdict for a Finding that is no longer open is dropped.",
      "A verdict other than `unverified` with no citation is stored as `unverified` and counted in `downgraded`.",
      "The note and the citations are sealed at rest. Each verdict keeps the commit of each Repo in `repos`.",
    ],
    example: [
      "Send one verdict:",
      bash(
        `curl -X POST ${EXAMPLE_BASE_URL}/runners/cross-checks/$PROJECT_ID/result \\`,
        '  -H "authorization: Bearer $RUNNER_TOKEN" \\',
        '  -H "Content-Type: application/json" \\',
        `  -d '{"jobId":"$JOB_ID","outcome":"succeeded","repos":[{"repoId":"$WEB_ID","branch":"main","commit":"abc123"},{"repoId":"$API_ID","branch":"main","commit":"def456"}],"verdicts":[{"repoId":"$WEB_ID","fingerprint":"$FINGERPRINT","verdict":"mitigated","citations":[{"repoId":"$API_ID","file":"src/auth.ts","line":12}],"note":"The API checks the user id."}]}'`,
      ),
    ],
  }),
  responses: {
    200: jsonResponse("How many verdicts were stored.", envelope(CrossCheckResultSavedSchema)),
    ...errorResponses(400, 401, 404, 409),
  },
});

export const startCrossCheckDoc = describeRoute({
  tags: ["projects"],
  security: SERVICE_SECURITY,
  summary: "Start a Cross-check for a Project",
  description: routeText({
    context:
      "A Cross-check reads the open Findings of the Repos of one Project against each other on a Runner (ADR 0038). It starts only when a person asks, with the same Plan gate and the person's own Claude as a Scan.",
    steps: [
      "The login needs the Power to start a Scan. A Project of another account is 404.",
      "A Project with fewer than two Repos is refused with 400.",
      "On Free only the account owner starts one: another person gets a 403 with `FREE_OWNER_ONLY`. It does not count toward the Scans of the day.",
      "An account with no active Plan (and not on Free) is refused with 429, as a Scan is.",
      "The Runner must belong to the account and list `cross_check` in its claim sources, or the request is refused with 400 and the person is told to update the Runner. Nothing is queued.",
      "The job holds the Project's Repos, their roles and their open Findings, sealed at rest. The start is recorded in the Audit trail.",
    ],
    example: [
      "Start one:",
      bash(
        `curl -X POST ${EXAMPLE_BASE_URL}/projects/$PROJECT_ID/cross-check \\`,
        '  -H "x-account-id: $ACCOUNT_ID" \\',
        '  -H "Content-Type: application/json" \\',
        `  -d '{"runner_id":"$RUNNER_ID"}'`,
      ),
    ],
  }),
  responses: {
    201: jsonResponse("The ID of the Runner job.", envelope(CrossCheckStartedSchema)),
    ...errorResponses(400, 403, 404, 429),
  },
});

export const claimCrossCheckDoc = describeRoute({
  tags: ["runners"],
  security: SERVICE_SECURITY,
  summary: "Claim a Cross-check job",
  description: routeText({
    context:
      "A Runner that lists `cross_check` in its claim sources asks for the next queued Cross-check job addressed to it. `data` is null when none waits. The Runner then sends its result to the Project's result route.",
    steps: [
      "The Worker reads the bearer token and finds the Runner.",
      "The oldest queued job of that Runner becomes claimed and is opened for it.",
    ],
    example: [
      "Claim one:",
      bash(
        `curl -X POST ${EXAMPLE_BASE_URL}/runners/cross-checks/claim \\`,
        '  -H "authorization: Bearer $RUNNER_TOKEN"',
      ),
    ],
  }),
  responses: {
    200: jsonResponse("The job, or null.", envelope(CrossCheckJobSchema.nullable())),
    ...errorResponses(401),
  },
});
