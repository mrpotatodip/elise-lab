import { describeRoute } from "hono-openapi";
import {
  SourceAppInstallsSchema,
  SourceAppWebhookResultSchema,
  SourceInstallReposSchema,
  SourceRepoCheckSchema,
} from "@repo/contracts/elise";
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
import { z } from "zod";

export const installSourceAppDoc = describeRoute({
  tags: ["source-app"],
  security: SERVICE_SECURITY,
  summary: "Tie a TanStack Source app install to the Account",
  description: routeText({
    context:
      "After an admin installs the Elise app on TanStack Source, Source sends them to the dashboard with a one-time setup code. The dashboard posts it here. Only the install ID is kept.",
    steps: [
      "The Worker checks that the login holds `company:source_app:create` in the account named by `x-account-id`.",
      "The Worker redeems the code with Source, using the app secret. A code that is wrong, used or older than 10 minutes gets a 400.",
      "The Worker saves the install ID for the Account. An install that belongs to another Account gets a 409 and nothing changes. Redeeming it again for the same Account answers 200 and adds no row.",
    ],
    example: [
      "Tie an install:",
      bash(
        `curl -X POST ${EXAMPLE_BASE_URL}/source-app/installs -H "x-account-id: ${EXAMPLE_ACCOUNT_ID}" -H "content-type: application/json" -d '{"code":"<setup code>"}'`,
      ),
    ],
  }),
  responses: {
    200: jsonResponse("The Account already held this install.", envelope(z.object({ installId: z.string() }))),
    201: jsonResponse("The install is now the Account's.", envelope(z.object({ installId: z.string() }))),
    ...errorResponses(400, 401, 403, 409),
  },
});

export const listSourceAppInstallsDoc = describeRoute({
  tags: ["source-app"],
  security: SERVICE_SECURITY,
  summary: "List the Account's TanStack Source app installs",
  description: routeText({
    context:
      "Lists the installs of the Elise app on TanStack Source that belong to the Account, with when each was removed.",
    steps: [
      "The Worker checks that the login holds a Role in the account named by `x-account-id`.",
      "The Worker returns its installs, oldest first. `uninstalledAt` is set when Source reported the uninstall.",
    ],
    example: [
      "List installs:",
      bash(`curl ${EXAMPLE_BASE_URL}/source-app/installs -H "x-account-id: ${EXAMPLE_ACCOUNT_ID}"`),
    ],
  }),
  responses: {
    200: jsonResponse("The installs.", envelope(SourceAppInstallsSchema)),
    ...errorResponses(401, 403),
  },
});

export const listInstallReposDoc = describeRoute({
  tags: ["source-app"],
  security: SERVICE_SECURITY,
  summary: "List the repos of an install with their pull request check",
  description: routeText({
    context:
      "Lists only the repos the install includes, so a check cannot be turned on for a repo that cannot report. Each repo carries its check, or null.",
    steps: [
      "The Worker checks that the login holds a Role in the account named by `x-account-id`, and that the install is the Account's and not removed (404 otherwise).",
      "The Worker asks Source which repos the install includes and adds each repo's check: the Runner, the Budget cap, and `enabled`, which is false when the check was turned off or its Runner was revoked.",
    ],
    example: [
      "List repos:",
      bash(
        `curl ${EXAMPLE_BASE_URL}/source-app/installs/<install id>/included-repos -H "x-account-id: ${EXAMPLE_ACCOUNT_ID}"`,
      ),
    ],
  }),
  responses: {
    200: jsonResponse("The repos of the install.", envelope(SourceInstallReposSchema)),
    ...errorResponses(401, 403, 404),
  },
});

export const setRepoCheckDoc = describeRoute({
  tags: ["source-app"],
  security: SERVICE_SECURITY,
  summary: "Turn on the pull request check of a repo",
  description: routeText({
    context:
      "A pull request of the repo then starts a diff Scan on the named Runner, and Source gets a status for it. Only the Runner's owner can turn it on, because their Claude plan pays. Turning it on again changes the Runner or the Budget cap.",
    steps: [
      "The Worker checks that the login holds a Role in the account named by `x-account-id`.",
      "The repo must be included in the install (400 otherwise), and the Runner must be the login's own connected Runner (403 otherwise).",
      "The Worker saves the check. `budgetCapUsd` is at most 24, which is also the default.",
    ],
    example: [
      "Turn it on:",
      bash(
        `curl -X PUT ${EXAMPLE_BASE_URL}/source-app/checks -H "x-account-id: ${EXAMPLE_ACCOUNT_ID}" -H "content-type: application/json" -d '{"installId":"<install id>","repo":"owner/name","runnerId":"<runner id>","budgetCapUsd":12}'`,
      ),
    ],
  }),
  responses: {
    200: jsonResponse("The check is on.", envelope(SourceRepoCheckSchema)),
    ...errorResponses(400, 401, 403, 404),
  },
});

export const turnOffRepoCheckDoc = describeRoute({
  tags: ["source-app"],
  security: SERVICE_SECURITY,
  summary: "Turn off the pull request check of a repo",
  description: routeText({
    context:
      "Automatic Scans of the repo stop. The Runner's owner or an Account admin can do it. Revoking the Runner turns the check off too, with no call.",
    steps: [
      "The Worker checks that the login holds a Role in the account named by `x-account-id`.",
      "The check must be the Account's (404 otherwise), and the login must own its Runner or hold `company:source_app:create` (403 otherwise).",
      "The Worker turns the check off and keeps its settings. A Scan that is running is not stopped.",
    ],
    example: [
      "Turn it off:",
      bash(`curl -X DELETE ${EXAMPLE_BASE_URL}/source-app/checks/<check id> -H "x-account-id: ${EXAMPLE_ACCOUNT_ID}"`),
    ],
  }),
  responses: {
    200: jsonResponse("The check, now off.", envelope(SourceRepoCheckSchema)),
    ...errorResponses(401, 403, 404),
  },
});

export const sourceAppWebhookDoc = describeRoute({
  tags: ["source-app"],
  summary: "TanStack Source's webhook",
  description: routeText({
    context:
      "Source calls this route for the app's events. The `x-source-signature-256` header is the only credential. The `installation` event with action `deleted` marks an install removed. A `pull_request` event of a repo whose check is on starts, replaces or stops a diff Scan; every other event gets a 200 and is ignored.",
    steps: [
      "The Worker checks the HMAC-SHA256 of the raw body against the webhook secret and refuses with 400 when it does not match.",
      "For an uninstall, the Worker marks the install removed on its Account. A repeated delivery or an unknown install changes nothing.",
      "For a pull request, `opened`, `reopened`, `ready_for_review`, `synchronize` and `edited` start a Scan of the head commit against the base branch, unless the pull request is a draft or a fork, or the check is off. A Scan already started for the same head and base is never started twice. A newer head or a changed base stops the running Scan first. `closed` stops the pull request's Scan.",
    ],
    example: ["Source sends a signed POST with the event as JSON."],
  }),
  responses: {
    200: jsonResponse(
      "The event was read; handled says whether it changed an install.",
      envelope(SourceAppWebhookResultSchema),
    ),
    ...errorResponses(400),
  },
});
