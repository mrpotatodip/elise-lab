import { describeRoute } from "hono-openapi";
import {
  CreatedRunnerSchema,
  EnrolledRunnerSchema,
  RUNNER_IDLE_WAIT_HEADER,
  RunnerDisconnectedSchema,
  RunnerIdentitySchema,
  RunnerJobReportedSchema,
  RunnerJobStateSchema,
  RunnerJobSchema,
  RunnerRemovedSchema,
  RunnersSchema,
} from "@repo/contracts/elise";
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
import { RUNNER_IDLE_WAIT_SECONDS } from "#/modules/runners/constants";

const RUNNER_ID = "5b3f0d7e-61a4-4c2f-9d58-2f7a1c9e4b10";

export const createRunnerDoc = describeRoute({
  tags: ["runners"],
  security: SERVICE_SECURITY,
  summary: "Add a Runner and get its pairing code",
  description: routeText({
    context:
      "A member of the account adds a computer that will run Scans. The answer holds a pairing code, shown once. The person runs `elise pair` with it on that computer, within 10 minutes.",
    steps: [
      "The Worker checks the session and that the login holds a Role in the account named by `x-account-id`.",
      "An account on Free that already has a Runner, or a pairing code still waiting, gets a 409 with `FREE_RUNNER_LIMIT`.",
      "The Worker makes a pairing code and saves only its hash, with the name and an expiry 10 minutes away.",
      "The Worker returns the code once. It cannot be read again.",
    ],
    example: [
      "Add a Runner:",
      bash(
        `curl -X POST ${EXAMPLE_BASE_URL}/runners \\`,
        '  -H "authorization: Bearer $SESSION_TOKEN" \\',
        `  -H "x-account-id: ${EXAMPLE_ACCOUNT_ID}" \\`,
        '  -H "Content-Type: application/json" \\',
        `  -d '{"name":"Jayson MacBook"}'`,
      ),
      json(
        `{ "data": { "id": "${RUNNER_ID}", "name": "Jayson MacBook", "pairingCode": "K7QM-4TXD-9WPA", "expiresAt": "2026-11-11T09:10:00.000Z" }, "error": null }`,
      ),
    ],
  }),
  responses: {
    201: jsonResponse("The new Runner and its pairing code.", envelope(CreatedRunnerSchema)),
    ...errorResponses(400, 401, 403, 409),
  },
});

export const enrollRunnerDoc = describeRoute({
  tags: ["runners"],
  summary: "Pair a Runner with a pairing code",
  description: routeText({
    context:
      "The Runner trades the pairing code for a token. The token is the Runner's login from then on: the Runner keeps it in the computer's keychain and sends it as a bearer token. No session is needed, because the code is the proof.",
    steps: [
      "The Worker rate-limits by IP, then reads the code (any case, with or without the dash).",
      "In one UPDATE it finds a code that is unexpired, unused and not revoked, clears the code and saves the hash of a new token, so a code works once.",
      "Any code that does not match gets the same 403, whether it is wrong, expired or used.",
      "The Worker returns the token once. Only its hash is saved.",
    ],
    example: [
      "Pair:",
      bash(
        `curl -X POST ${EXAMPLE_BASE_URL}/runners/enroll \\`,
        '  -H "Content-Type: application/json" \\',
        `  -d '{"code":"K7QM-4TXD-9WPA"}'`,
      ),
      json(
        `{ "data": { "runnerId": "${RUNNER_ID}", "name": "Jayson MacBook", "accountId": "${EXAMPLE_ACCOUNT_ID}", "accountName": "Acme", "token": "elr_..." }, "error": null }`,
      ),
    ],
  }),
  responses: {
    200: jsonResponse("The Runner's identity and its token.", envelope(EnrolledRunnerSchema)),
    ...errorResponses(400, 403),
  },
});

export const runnerMeDoc = describeRoute({
  tags: ["runners"],
  security: SERVICE_SECURITY,
  summary: "Who is this Runner?",
  description: routeText({
    context:
      "A paired Runner asks who it is. A 401 means the Runner was revoked or never paired, so the app shows it as not connected. This call does not count as the Runner being seen: only claiming and working on a Scan do.",
    steps: [
      "The Worker reads the bearer token and finds a Runner whose token hash matches and that is not revoked.",
      "The Worker returns the Runner's name and account.",
    ],
    example: ["Ask:", bash(`curl ${EXAMPLE_BASE_URL}/runners/me \\`, '  -H "authorization: Bearer $RUNNER_TOKEN"')],
  }),
  responses: { 200: jsonResponse("The Runner's identity.", envelope(RunnerIdentitySchema)), ...errorResponses(401) },
});

export const disconnectRunnerDoc = describeRoute({
  tags: ["runners"],
  security: SERVICE_SECURITY,
  summary: "Disconnect this Runner",
  description: routeText({
    context:
      "A paired Runner removes itself, for example when the person presses Disconnect in the app. Its token stops working at once. Pairing again needs a new code.",
    steps: [
      "The Worker reads the bearer token and finds a Runner whose token hash matches and that is not revoked.",
      "The Worker closes the Runner's mailbox, then marks the Runner revoked. If none matches, the answer is 401, so a repeat call is safe. A mailbox that cannot close is 502, and the Runner stays paired.",
    ],
    example: [
      "Disconnect:",
      bash(`curl -X DELETE ${EXAMPLE_BASE_URL}/runners/me \\`, '  -H "authorization: Bearer $RUNNER_TOKEN"'),
    ],
  }),
  responses: {
    200: jsonResponse("The Runner is disconnected.", envelope(RunnerDisconnectedSchema)),
    ...errorResponses(401),
  },
});

export const claimJobDoc = describeRoute({
  tags: ["runners"],
  security: SERVICE_SECURITY,
  summary: "Claim the next Scan waiting for this Runner",
  description: routeText({
    context: `A paired Runner asks for work every few seconds. When a Scan was started on this Runner, the answer holds what to read (a git clone or an uploaded zip) and the prompt to give the agent. With nothing waiting, \`data\` is null and the \`${RUNNER_IDLE_WAIT_HEADER}\` response header says how many seconds to wait before asking again (${RUNNER_IDLE_WAIT_SECONDS}); an older Runner ignores it and asks every 5 seconds. Asking also records that the Runner is alive. The optional body lists the job sources the Runner reads (\`git\`, \`archive\`); no body means \`git\` only. A body with \`scanId\` asks for that Scan only (\`elise scan --run\`): no other Scan is taken, and an empty answer leaves the note for the next plain claim.`,
    steps: [
      "The Worker asks the Runner's mailbox for a note. With none, and the same job sources as last time, the answer is null and the database is not used.",
      "With a note the Worker reads the bearer token in the database and finds the Runner. A removed or unknown one is 401. A mailbox with no state, a closed one and one that cannot be read count as having a note.",
      "The Worker keeps the job sources the Runner listed, so an upload Scan can be refused before it is queued on a Runner that cannot read zips.",
      "In one UPDATE the Worker takes this Runner's oldest queued Scan it can read and marks it claimed, so a Scan is never claimed twice. A Runner that does not list `archive` never gets an upload Scan.",
      "An upload Scan whose zip was removed while it waited is failed with that reason, and the next one is taken.",
      "With nothing to take, the note is marked read. A note that arrived during the claim stays.",
      "The Worker returns the repository, the source, the ref, the model options, the prompt and the earlier findings, or null.",
    ],
    example: [
      "Claim:",
      bash(
        `curl -X POST ${EXAMPLE_BASE_URL}/runners/claim \\`,
        '  -H "authorization: Bearer $RUNNER_TOKEN" \\',
        '  -H "Content-Type: application/json" \\',
        `  -d '{"sources":["git","archive"]}'`,
      ),
    ],
  }),
  responses: {
    200: jsonResponse("The Scan to run, or null.", envelope(RunnerJobSchema.nullable())),
    ...errorResponses(400, 401),
  },
});

export const jobArchiveDoc = describeRoute({
  tags: ["runners"],
  security: SERVICE_SECURITY,
  summary: "Download the zip an upload Scan reads",
  description: routeText({
    context:
      "A Runner that claimed an upload Scan (its job's source is `archive`) downloads the zip here, then unpacks it in its own work folder.",
    steps: [
      "The Worker reads the bearer token and finds the Runner.",
      "The Worker checks the Scan's job is claimed by this Runner and reads a zip. Any other Runner, a job not claimed, or a git job is 404.",
      "A zip removed since the Scan started is 404, with a message that says so.",
      "The answer is the zip itself (`application/zip`).",
    ],
    example: [
      "Download:",
      bash(
        `curl ${EXAMPLE_BASE_URL}/runners/jobs/$SCAN_ID/archive \\`,
        '  -H "authorization: Bearer $RUNNER_TOKEN" -o archive.zip',
      ),
    ],
  }),
  responses: { 200: { description: "The zip." }, ...errorResponses(400, 401, 404) },
});

export const jobStateDoc = describeRoute({
  tags: ["runners"],
  security: SERVICE_SECURITY,
  summary: "Read the state of a job the Runner holds",
  description: routeText({
    context:
      "A Runner that runs a Scan asks every few seconds whether the Scan is still wanted. A `cancelled` job means the Scan was stopped from Elise: the Runner kills its agent and sends nothing.",
    steps: [
      "The Worker reads the bearer token and finds the Runner. A removed Runner's token is 401.",
      "The Worker reads the job. Another Runner's job, or one that does not exist, is 404.",
      "The answer is the job's state: `queued`, `claimed`, `succeeded`, `failed` or `cancelled`.",
    ],
    example: [
      "Read:",
      bash(`curl ${EXAMPLE_BASE_URL}/runners/jobs/$SCAN_ID \\`, '  -H "authorization: Bearer $RUNNER_TOKEN"'),
    ],
  }),
  responses: {
    200: jsonResponse("The job's state.", envelope(RunnerJobStateSchema)),
    ...errorResponses(400, 401, 404),
  },
});

export const reportJobDoc = describeRoute({
  tags: ["runners"],
  security: SERVICE_SECURITY,
  summary: "Report the result of a Scan the Runner ran",
  description: routeText({
    context:
      "The Runner sends what its agent wrote and what git said about the clone. The Scan then moves on as if the container had finished: the files are saved, the findings recorded, the History updated. A Scan on a Runner costs EliseLAB nothing, so its cost is recorded as zero.",
    steps: [
      "The Worker reads the bearer token and finds the Runner.",
      "The Worker checks the Scan was claimed by this Runner. A Scan that has ended (stopped, or timed out) takes only what the report's `usage` field says it spent; with no such field it is refused with 404.",
      "The Worker keeps only the file names a Scan may have. A succeeded report with no `REPORT.md` is a failure.",
      "The Worker takes the usage from the `usage` field, summed for each Phase, or reads it from the agent's own report when there is none, and saves it with the files and the commit on the job.",
    ],
    example: [
      "Report success:",
      bash(
        `curl -X POST ${EXAMPLE_BASE_URL}/runners/jobs/$SCAN_ID/result \\`,
        '  -H "authorization: Bearer $RUNNER_TOKEN" \\',
        '  -H "Content-Type: application/json" \\',
        `  -d '{"state":"succeeded","checkout":{"commitSha":"7fd1a60b01f91b314f59955a4e4d4e80d8edf11d","headBranch":"main","kind":null},"files":{"REPORT.md":"# Report","findings.json":"{}"}}'`,
      ),
    ],
  }),
  responses: {
    200: jsonResponse("The report was accepted.", envelope(RunnerJobReportedSchema)),
    ...errorResponses(400, 401, 404),
  },
});

export const listRunnersDoc = describeRoute({
  tags: ["runners"],
  security: SERVICE_SECURITY,
  summary: "List the account's Runners",
  description: routeText({
    context:
      "The dashboard shows each Runner of the account: waiting for its code to be used, expired, or connected, with when it was last seen. A removed Runner is not listed.",
    steps: [
      "The Worker checks the session and that the login holds a Role in the account named by `x-account-id`.",
      "The Worker reads the account's Runners that are not removed, newest first.",
      "The Worker reads when each was last seen from the Runner's mailbox, which saves it at most once a minute. A mailbox that has no time yet leaves the one on record.",
      "A Runner with a token is `connected`. One with an unexpired pairing code is `waiting`. Any other is `expired`.",
    ],
    example: [
      "List the Runners:",
      bash(
        `curl ${EXAMPLE_BASE_URL}/runners \\`,
        '  -H "authorization: Bearer $SESSION_TOKEN" \\',
        `  -H "x-account-id: ${EXAMPLE_ACCOUNT_ID}"`,
      ),
    ],
  }),
  responses: { 200: jsonResponse("The Runners.", envelope(RunnersSchema)), ...errorResponses(400, 401, 403) },
});

export const removeRunnerDoc = describeRoute({
  tags: ["runners"],
  security: SERVICE_SECURITY,
  summary: "Remove a Runner",
  description: routeText({
    context:
      "A member removes a Runner of the account. A connected computer stops working at once, and its app shows that it was removed. A pairing code that was not used stops working.",
    steps: [
      "The Worker checks the session and that the login holds a Role in the account named by `x-account-id`.",
      "The Worker closes the Runner's mailbox first. If that fails, the answer is 502, the Runner stays, and the same request can be sent again.",
      "The Worker marks the Runner removed and clears its pairing code, but only if it belongs to the account and is not already removed.",
      "A Runner of another account, or one already removed, is 404.",
    ],
    example: [
      "Remove a Runner:",
      bash(
        `curl -X DELETE ${EXAMPLE_BASE_URL}/runners/${RUNNER_ID} \\`,
        '  -H "authorization: Bearer $SESSION_TOKEN" \\',
        `  -H "x-account-id: ${EXAMPLE_ACCOUNT_ID}"`,
      ),
    ],
  }),
  responses: {
    200: jsonResponse("The Runner is removed.", envelope(RunnerRemovedSchema)),
    ...errorResponses(400, 401, 403, 404),
  },
});
