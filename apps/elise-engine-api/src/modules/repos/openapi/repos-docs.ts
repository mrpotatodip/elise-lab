import { describeRoute } from "hono-openapi";
import {
  RepoBranchListSchema,
  RepoDetailSchema,
  RepoFindingListSchema,
  RepoListSchema,
  ScanDiffSchema,
} from "@repo/contracts/elise";
import {
  EXAMPLE_ACCOUNT_ID,
  EXAMPLE_BASE_URL,
  EXAMPLE_SCAN_ID,
  SERVICE_SECURITY,
  bash,
  envelope,
  errorResponses,
  jsonResponse,
  routeText,
} from "#/lib/openapi";

const REPO_ID = "5d1f0c9a-2b3e-4f60-9a71-8b92c3d4e5f6";
const AUTH = `  -H "authorization: Bearer $SCAN_API_TOKEN" \\`;
const ACCOUNT = `  -H "x-account-id: ${EXAMPLE_ACCOUNT_ID}"`;

export const listReposDoc = describeRoute({
  tags: ["repos"],
  security: SERVICE_SECURITY,
  summary: "List the repos an account scans",
  description: routeText({
    context:
      "Each repo has one record per account, however its URL was typed. This is the overview: how often it was scanned, its latest scan, and what is still open.",
    steps: [
      "The Worker reads the account's repos.",
      "For each it lists the names of the tracked branches (`branchNames`), counts the scans, finds the latest one, and counts the open problems by severity. Open means the history has not closed it and no person marked it fixed, a false positive or an accepted risk.",
      "`regressed` counts open problems that came back after being fixed. `unchecked` counts those the latest scan could not re-check.",
      "A Removed Repo is not listed. `?removed=true` lists the Removed Repos only, each with `removedAt`, and needs the Power `company:repos:delete` (403 without it).",
    ],
    example: ["List the repos:", bash(`curl ${EXAMPLE_BASE_URL}/repos \\`, AUTH, ACCOUNT)],
  }),
  responses: { 200: jsonResponse("The repos.", envelope(RepoListSchema)), ...errorResponses(400, 401, 403) },
});

export const restoreRepoDoc = describeRoute({
  tags: ["repos"],
  security: SERVICE_SECURITY,
  summary: "Restore a removed repo",
  description: routeText({
    context:
      "Brings a Removed Repo back to the list with its Scans, findings, Branches and decisions. Adding the repo again, or scanning it, does the same.",
    steps: [
      "The login must hold the Power `company:repos:delete`, else 403.",
      "The Worker finds the repo among the account's removed ones, 404 if there is none.",
      "It refuses with 409 when the account already has the most repos, as adding one does (on Free: `FREE_REPO_LIMIT`).",
      "It clears the removal and writes `repo.restored` to the Audit trail.",
    ],
    example: ["Restore a repo:", bash(`curl -X POST ${EXAMPLE_BASE_URL}/repos/${REPO_ID}/restore \\`, AUTH, ACCOUNT)],
  }),
  responses: {
    200: jsonResponse("The restored repo and its scans.", envelope(RepoDetailSchema)),
    ...errorResponses(400, 401, 403, 404, 409),
  },
});

export const getRepoDoc = describeRoute({
  tags: ["repos"],
  security: SERVICE_SECURITY,
  summary: "Show a repo and its scan history",
  description: routeText({
    context:
      "The history of one repo: its newest scans, each with the commit it read, its options, its cost and what it found.",
    steps: [
      "The Worker reads the repo, 404 if it is not in the account.",
      "It adds the 50 newest scans of the repo, newest first.",
    ],
    example: ["Open a repo:", bash(`curl ${EXAMPLE_BASE_URL}/repos/${REPO_ID} \\`, AUTH, ACCOUNT)],
  }),
  responses: {
    200: jsonResponse("The repo and its scans.", envelope(RepoDetailSchema)),
    ...errorResponses(400, 401, 403, 404),
  },
});

export const listRepoFindingsDoc = describeRoute({
  tags: ["repos"],
  security: SERVICE_SECURITY,
  summary: "List a repo's problems across all its scans",
  description: routeText({
    context:
      "Every problem the repo has had, with where it stands: `open`, `fixed_by_code` (a scan checked and it was gone) or `regressed` (it came back). Each has the scan that first saw it and the scan that last did.",
    steps: [
      "The Worker reads the repo's history and takes the words of each problem from the scan that last saw it.",
      "It adds the decision a person made, if any (`triage`).",
      "It filters by `state`, `severity` and `triage`, and returns the worst first.",
    ],
    example: [
      "List what has come back:",
      bash(`curl "${EXAMPLE_BASE_URL}/repos/${REPO_ID}/findings?state=regressed" \\`, AUTH, ACCOUNT),
    ],
  }),
  responses: {
    200: jsonResponse("A page of problems.", envelope(RepoFindingListSchema)),
    ...errorResponses(400, 401, 403, 404),
  },
});

export const scanDiffDoc = describeRoute({
  tags: ["scans"],
  security: SERVICE_SECURITY,
  summary: "Compare a scan with the previous one",
  description: routeText({
    context:
      "What changed in a scan against the previous succeeded scan of the same Skill and branch: what is new, what is still open, what came back (older lite scans only), what was fixed and what disappeared without a check.",
    steps: [
      "The Worker finds the previous succeeded scan of the branch. With none, everything is new.",
      "It sorts the problems of this scan: `new`, `stillOpen` (also those an earlier scan saw) and `regressed`.",
      "It sorts the previous scan's missing ones: `fixed` only if the agent checked and found them gone, else `notRechecked`.",
      "A fix check is compared with the first Scan it names instead. It looked for no new problems, so `new`, `stillOpen`, `regressed` and `fixed` are empty.",
      "`fixCheck.answers` holds one answer for each problem: `fix_seen` (with the file and line of the code that stops it), `still_there` or `cant_tell` (with a reason when there is one). No answer closes a problem. `foundAgain`, `notFound` and `notRechecked` repeat them for an older app.",
      "A fix check run before 2026-12-17 has no `answers`: its three lists say found again, not found or not re-checked, and `new` and `stillOpen` hold what it reported.",
      "`sameCommit` is true when both Scans read the same commit. The code did not change then: a difference is between the Scans, and nothing is closed.",
      "Only a succeeded scan with recorded findings and a branch, or a fix check, can be compared; any other is a 400.",
    ],
    example: ["Compare a scan:", bash(`curl ${EXAMPLE_BASE_URL}/scans/${EXAMPLE_SCAN_ID}/diff \\`, AUTH, ACCOUNT)],
  }),
  responses: { 200: jsonResponse("The changes.", envelope(ScanDiffSchema)), ...errorResponses(400, 401, 403, 404) },
});

export const addRepoDoc = describeRoute({
  tags: ["repos"],
  security: SERVICE_SECURITY,
  summary: "Add a repo without scanning it",
  description: routeText({
    context:
      "Adds a repo and, if you name them, the branches to track. Nothing is scanned and nothing is checked on GitHub: a wrong name shows up as a failed scan. Adding a repo that is already there changes nothing except the branches you name.",
    steps: [
      "The Worker takes the repo in any spelling as one record per account, 409 past 200 repos. An account on Free holds 1, an upload app included, and gets a 409 with `FREE_REPO_LIMIT` past it.",
      "It tracks the branches you name, at most 25 per repo in all, 409 past that. A branch is known by its exact name.",
      "Without branches, the default branch is tracked when the first scan of the repo reads it, and any other real branch when a scan of it succeeds.",
      "Answers the repo as `GET /repos/:repoId` does.",
    ],
    example: [
      "Add a repo and two branches:",
      bash(
        `curl -X POST ${EXAMPLE_BASE_URL}/repos \\`,
        AUTH,
        ACCOUNT + " \\",
        `  -H "content-type: application/json" \\`,
        `  -d '${JSON.stringify({ repo: "https://github.com/octocat/Hello-World", branches: ["main", "release"] })}'`,
      ),
    ],
  }),
  responses: { 200: jsonResponse("The repo.", envelope(RepoDetailSchema)), ...errorResponses(400, 401, 403, 409) },
});

export const addBranchDoc = describeRoute({
  tags: ["repos"],
  security: SERVICE_SECURITY,
  summary: "Track a branch of a repo",
  description: routeText({
    context:
      "Adds one branch to track, with a History of its own that starts empty. You do not have to: a successful scan of a real branch tracks it by itself. A repo tracks at most 25 branches. Adding a branch that is already tracked changes nothing. A scan of a tag or a commit is a one-off scan with no History, and it saves the reason.",
    steps: [
      "The Worker reads the repo, 404 if it is not in the account.",
      "It locks the repo, counts its branches and adds the name, 409 past the limit.",
      "Answers every branch of the repo with its open counts and the commit of its newest succeeded scan.",
    ],
    example: [
      "Track `release`:",
      bash(
        `curl -X POST ${EXAMPLE_BASE_URL}/repos/${REPO_ID}/branches \\`,
        AUTH,
        ACCOUNT + " \\",
        `  -H "content-type: application/json" \\`,
        `  -d '${JSON.stringify({ name: "release" })}'`,
      ),
    ],
  }),
  responses: {
    200: jsonResponse("The repo's branches.", envelope(RepoBranchListSchema)),
    ...errorResponses(400, 401, 403, 404, 409),
  },
});
