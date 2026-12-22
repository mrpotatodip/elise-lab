import { describeRoute } from "hono-openapi";
import { SourceAppInstallsSchema, SourceAppWebhookResultSchema } from "@repo/contracts/elise";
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

export const sourceAppWebhookDoc = describeRoute({
  tags: ["source-app"],
  summary: "TanStack Source's webhook",
  description: routeText({
    context:
      "Source calls this route for the app's events. The `x-source-signature-256` header is the only credential. Only the `installation` event with action `deleted` changes anything; every other event gets a 200 and is ignored.",
    steps: [
      "The Worker checks the HMAC-SHA256 of the raw body against the webhook secret and refuses with 400 when it does not match.",
      "For an uninstall, the Worker marks the install removed on its Account. A repeated delivery or an unknown install changes nothing.",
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
