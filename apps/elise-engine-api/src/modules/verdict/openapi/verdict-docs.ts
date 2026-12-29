import { describeRoute } from "hono-openapi";
import { VerdictSchema } from "@repo/contracts/elise";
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

const REPO_ID = "5d1f0c9a-2b3e-4f60-9a71-8b92c3d4e5f6";
const COMMIT = "0123456789abcdef0123456789abcdef01234567";
const AUTH = `  -H "authorization: Bearer $SCAN_API_TOKEN" \\`;
const ACCOUNT = `  -H "x-account-id: ${EXAMPLE_ACCOUNT_ID}"`;

export const getVerdictDoc = describeRoute({
  tags: ["repos"],
  security: SERVICE_SECURITY,
  summary: "Can this commit ship?",
  description: routeText({
    context:
      'A verdict for one commit of a repo: `pass`, `fail`, `needs_review` or `cannot_tell`. A `pass` means the scans of this commit found nothing over the limit. It does not mean the commit is safe: the findings come from an AI agent that reads the repo, and text planted in the repo can steer it to leave a problem out, so no check here proves the list is complete. The response says so in `basis: "ai_audit"`. Treat a verdict as advice next to your own review and deterministic checks. Only `pass` ships.',
    steps: [
      "The Worker reads the succeeded scans of the commit (a scan of a branch counts too) and merges their findings: a problem any scan found is open. The History is not read.",
      "Scans count by weight: `quick` 1, `standard` 1, `deep` 1 and an old lite scan 1. A scan weighs the profile it met when that was checked (a scan that met none weighs 0), otherwise the profile it asked for. `scans.required` is the weight a commit needs (1) and `scans.counted` the weight it has. A partial scan, a scan that met no profile and an old full scan whose findings were never recorded weigh 0; a partial scan and a scan that met no profile are still listed in `scans.ids` and their findings stay open. So does a Scan on an opencode model, which weighs 0 until that model has passed our benchmark.",
      "`cannot_tell` when the weights of the scans add up to less than the required weight, or the newest scans that make up the required weight did not check every problem the History had open, or the History had 50 or more open problems.",
      "Otherwise `fail` when more than 0 critical, 0 high or 3 medium problems are open. Problems not yet validated are listed too.",
      "Otherwise `needs_review` when any open problem is not yet validated: nothing proven is over the limits, and a person checks each one. Otherwise `pass`. Low and informational problems never block.",
      "The reason `over_limit` is listed with `fail` and with `needs_review`, and beside the others with `cannot_tell`.",
      "A problem a person marked a false positive is listed under `dismissed`. An accepted risk is listed under `accepted` until its end date, and blocks again after it.",
      "Nothing is stored: every call computes the answer again.",
    ],
    example: [
      "Ask about a commit:",
      bash(`curl "${EXAMPLE_BASE_URL}/repos/${REPO_ID}/verdict?commit=${COMMIT}" \\`, AUTH, ACCOUNT),
    ],
  }),
  responses: {
    200: jsonResponse("The verdict, with the reasons and the problems behind it.", envelope(VerdictSchema)),
    ...errorResponses(400, 401, 403, 404),
  },
});
