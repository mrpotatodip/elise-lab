// Builds the Runner pairing and login graph data files; run: node build.mjs <outDir>
import fs from "node:fs";
import path from "node:path";

const E = "apps/elise-engine-api/src/modules/runners/";
const R = "apps/elise-runner-cli/";
const W = "apps/elise-frontend-web/src/";
const out = process.argv[2];

const edge = (from, to, label, style) => ({
  id: `${from}--${to}`,
  from,
  to,
  ...(label && { label }),
  ...(style && { style }),
});

const graphs = {};

// ---------------------------------------------------------------- overview
graphs.index = {
  title: "Runner pairing and login: overview",
  summary:
    "A computer becomes a Runner when it holds a Runner token from the Engine. It gets one by `elise login` (approve in the browser) or `elise pair <code>` (a code made in the dashboard). Removing or unpairing closes the Runner's mailbox and drops the token. Each card on the left opens one journey.",
  nodes: [
    {
      id: "dashboard",
      kind: "page",
      label: "Dashboard",
      summary: "The web app: the /device approval page and the Runners card.",
      source: `${W}routes/device.tsx:8`,
    },
    {
      id: "cli",
      kind: "page",
      label: "elise CLI",
      summary: "The Runner's command line: `elise login`, `elise pair`, `elise unpair`.",
      source: `${R}cli/src/commands.rs:148`,
    },
    {
      id: "j-login",
      kind: "service",
      label: "1. Log in with a code",
      summary: "The CLI shows a code, a signed-in person approves it on /device, and the CLI collects the tokens.",
      source: `${E}handlers/login-svc.ts:41`,
      href: "login.html",
      badges: ["device flow"],
    },
    {
      id: "j-pair",
      kind: "service",
      label: "2. Pair with a code",
      summary: "The dashboard makes a one-time pairing code; `elise pair` trades it for a Runner token.",
      source: `${E}handlers/runner-svc.ts:35`,
      href: "pair.html",
      badges: ["POST /runners/enroll"],
    },
    {
      id: "j-remove",
      kind: "service",
      label: "3. Remove or unpair",
      summary: "The dashboard removes a Runner, or the CLI unpairs itself; the token stops working.",
      source: `${E}handlers/runner-svc.ts:118`,
      href: "remove.html",
      badges: ["2 endpoints"],
    },
    {
      id: "neon",
      kind: "data",
      label: "Neon tables",
      summary: "Runner rows, device logins and CLI access, each with token hashes only.",
      source: `${E}queries/runner-queries.ts:31`,
    },
    {
      id: "mailbox",
      kind: "data",
      label: "Runner mailbox",
      summary: "A Durable Object per Runner token; a closed mailbox makes the Runner's next claim answer 401.",
      source: `${E}lib/runner-mailbox-object.ts:7`,
    },
    {
      id: "keychain",
      kind: "data",
      label: "OS keychain",
      summary: "Where the CLI keeps the Runner token and the CLI access token on this computer.",
      source: `${R}core/src/store.rs:28`,
    },
    {
      id: "scan-claim",
      kind: "external",
      label: "Scan: claim",
      summary: "The Scan graphs: the Runner token is what `elise run` sends to claim jobs.",
      source: "docs/graphs/scan/claim.html",
    },
  ],
  edges: [
    edge("cli", "j-login", "elise login"),
    edge("dashboard", "j-login", "/device approve"),
    edge("dashboard", "j-pair", "Add a Runner"),
    edge("cli", "j-pair", "elise pair <code>"),
    edge("dashboard", "j-remove", "Remove"),
    edge("cli", "j-remove", "elise unpair"),
    edge("j-login", "neon", "login row, Runner row"),
    edge("j-pair", "neon", "pairing hash, token hash"),
    edge("j-login", "keychain", "save tokens"),
    edge("j-pair", "keychain", "save token"),
    edge("j-remove", "mailbox", "close"),
    edge("j-remove", "neon", "revoke"),
    edge("keychain", "scan-claim", "bearer token", "link"),
  ],
};

// ---------------------------------------------------------------- 1. login
graphs.login = {
  title: "Runner 1: Log in with a code",
  summary:
    "`elise login` starts a device login, shows a short code and opens /device. A signed-in person chooses what the computer may do and approves or denies. The CLI polls /runners/login/check and saves the tokens it gets.",
  nodes: [
    {
      id: "elise-login",
      kind: "page",
      label: "elise login",
      summary: "The CLI command that logs this computer in through the browser.",
      source: `${R}cli/src/commands.rs:148`,
      steps: [
        {
          n: 1,
          text: "Refuses when the token comes from ELISE_RUNNER_TOKEN.",
          error: true,
          source: `${R}cli/src/commands.rs:149`,
        },
        {
          n: 2,
          text: "Says when this computer is already paired: approving Run Scans replaces it.",
          source: `${R}cli/src/commands.rs:161`,
        },
        {
          n: 7,
          text: "Prints the link and the code, and opens the browser unless --no-browser.",
          source: `${R}cli/src/commands.rs:177`,
        },
        {
          n: 22,
          text: "Ends with a message on expired, denied, refused or Ctrl-C.",
          error: true,
          source: `${R}cli/src/commands.rs:183`,
        },
        {
          n: 23,
          text: "Saves the Runner token; the old Runner's token is revoked.",
          source: `${R}cli/src/commands.rs:203`,
          details: "If the old token cannot be revoked, it says to remove that Runner in Elise.",
        },
        {
          n: 24,
          text: "If the token cannot be saved, tells Elise to drop it and fails.",
          error: true,
          source: `${R}core/src/pairing.rs:102`,
        },
        { n: 25, text: "Saves CLI access when it was granted.", source: `${R}cli/src/commands.rs:230` },
      ],
    },
    {
      id: "login-core",
      kind: "service",
      label: "login::start / wait",
      summary: "Starts the device login and polls until it ends.",
      source: `${R}core/src/login.rs:102`,
      steps: [
        { n: 3, text: "Posts the computer's name, OS, CPU and version.", source: `${R}core/src/login.rs:103` },
        {
          n: 6,
          text: "404 means this Engine has no login: use `elise pair`.",
          error: true,
          source: `${R}core/src/login.rs:108`,
        },
        {
          n: 18,
          text: "Checks every few seconds until approved, denied, expired or the code's time ends.",
          source: `${R}core/src/login.rs:191`,
        },
        { n: 19, text: "On slow_down, checks less often.", source: `${R}core/src/login.rs:208` },
        {
          n: 21,
          text: "Approved with no Runner and no CLI access counts as refused.",
          error: true,
          source: `${R}core/src/login.rs:136`,
        },
      ],
    },
    {
      id: "start-ep",
      kind: "endpoint",
      label: "Start a login",
      method: "POST",
      path: "/runners/login/start",
      summary: "Makes a user code and a device code, kept only as hashes, for 10 minutes.",
      source: `${E}api/start-runner-login.ts:13`,
      steps: [
        {
          n: 4,
          text: "Refuses with 429 past the per-IP or total start limit.",
          error: true,
          source: `${E}lib/require-login-limit.ts:7`,
        },
        {
          n: 5,
          text: "Deletes expired logins, saves the hashes, answers the codes and the /device link.",
          source: `${E}handlers/login-svc.ts:41`,
        },
      ],
    },
    {
      id: "device-route",
      kind: "page",
      label: "/device page",
      summary: "The dashboard route the link opens.",
      source: `${W}routes/device.tsx:8`,
      steps: [
        {
          n: 8,
          text: "Sends a person who is not signed in to /signin, then back here.",
          source: `${W}routes/device.tsx:11`,
        },
        { n: 9, text: "Loads the login for the code in the link.", source: `${W}routes/device.tsx:18` },
        {
          n: 11,
          text: 'Shows "unusable" when the code is missing, wrong or expired.',
          error: true,
          source: `${W}routes/device.tsx:21`,
        },
      ],
    },
    {
      id: "lookup-ep",
      kind: "endpoint",
      label: "Look up a login",
      method: "GET",
      path: "/runners/login/lookup",
      summary: "Answers the pending login a user code belongs to: computer name, OS, version.",
      source: `${E}api/lookup-runner-login.ts:13`,
      steps: [
        {
          n: 10,
          text: 'Needs a session; answers 403 "This login code is invalid or has expired".',
          error: true,
          source: `${E}handlers/login-svc.ts:79`,
        },
      ],
    },
    {
      id: "approval",
      kind: "component",
      label: "DeviceApproval",
      summary: "The form where the person names the computer and picks Run Scans and CLI access.",
      source: `${W}modules/device/components/device-approval.tsx:242`,
      steps: [
        {
          n: 12,
          text: "Person names the computer and picks Run Scans, CLI access, or both.",
          source: `${W}modules/device/components/device-approval.tsx:283`,
        },
        {
          n: 13,
          text: "Refuses to send when neither is picked.",
          error: true,
          source: `${W}modules/device/components/device-approval.tsx:293`,
        },
        {
          n: 17,
          text: 'Shows "connected" or "denied"; on an error, a toast.',
          source: `${W}modules/device/components/device-approval.tsx:258`,
        },
      ],
    },
    {
      id: "approve-ep",
      kind: "endpoint",
      label: "Approve a login",
      method: "POST",
      path: "/runners/login/approve",
      summary: "Checks the approver's powers for what they picked.",
      source: `${E}api/approve-runner-login.ts:19`,
      steps: [
        {
          n: 14,
          text: "Answers 400 with no choice, 403 without the power to add Runners or give that CLI scope.",
          error: true,
          source: `${E}api/approve-runner-login.ts:28`,
        },
      ],
    },
    {
      id: "approve-svc",
      kind: "service",
      label: "approveRunnerLoginSvc",
      summary: "Marks the login approved and, for Run Scans, adds the Runner row.",
      source: `${E}handlers/login-svc.ts:83`,
      steps: [
        {
          n: 15,
          text: "On Free, answers 409 when the account has no Runner place left.",
          error: true,
          source: `${E}handlers/runner-place-svc.ts:9`,
        },
        {
          n: 16,
          text: "Approves only a pending login; else 403. Adds the Runner and an audit entry.",
          source: `${E}queries/login-queries.ts:75`,
        },
      ],
    },
    {
      id: "deny-ep",
      kind: "endpoint",
      label: "Deny a login",
      method: "POST",
      path: "/runners/login/deny",
      summary: "Marks a pending login denied, so the CLI stops waiting.",
      source: `${E}api/deny-runner-login.ts:13`,
      details:
        "Needs the `company:runners:create` power. Handled by `denyRunnerLoginSvc` (`handlers/login-svc.ts:109`).",
      steps: [
        {
          n: 26,
          text: "Answers 403 when the code is not a pending login.",
          error: true,
          source: `${E}handlers/login-svc.ts:125`,
        },
      ],
    },
    {
      id: "check-ep",
      kind: "endpoint",
      label: "Check a login",
      method: "POST",
      path: "/runners/login/check",
      summary: "Answers the login's state to the device code; hands out the tokens once.",
      source: `${E}api/check-runner-login.ts:12`,
      details:
        "Handled by `checkRunnerLoginSvc` (`handlers/login-svc.ts:129`) and `collectLoginEffect` (`queries/login-queries.ts:140`). The tokens are made fresh on each check; only their hashes are saved, and only on the approved check.",
      steps: [
        {
          n: 20,
          text: "Answers pending, denied, expired, or slow_down when checked too early.",
          source: `${E}queries/login-queries.ts:181`,
        },
        {
          n: 27,
          text: "Approved: saves the token hashes and answers the tokens once.",
          source: `${E}handlers/login-svc.ts:145`,
        },
        {
          n: 28,
          text: "A collected or unknown device code answers 403.",
          error: true,
          source: `${E}handlers/login-svc.ts:140`,
        },
      ],
    },
    {
      id: "neon",
      kind: "data",
      label: "Device logins",
      summary: "Neon rows for device logins, Runners and CLI access, with hashes only.",
      source: `${E}queries/login-queries.ts:40`,
    },
    {
      id: "keychain",
      kind: "data",
      label: "OS keychain",
      summary: "Where the CLI keeps the Runner token and CLI access.",
      source: `${R}core/src/store.rs:28`,
      details: "Hand-off: **../scan/claim.html** (`elise run`).",
    },
  ],
  edges: [
    edge("elise-login", "login-core", "start, wait"),
    edge("login-core", "start-ep", "name, os, cpu, version"),
    edge("start-ep", "neon", "code hashes"),
    edge("elise-login", "device-route", "browser: /device?code="),
    edge("device-route", "lookup-ep", "session + code"),
    edge("device-route", "approval", "pending login"),
    edge("approval", "approve-ep", "name, runScans, cliScope"),
    edge("approval", "deny-ep", "Deny"),
    edge("approve-ep", "approve-svc", "handled by", "link"),
    edge("approve-svc", "neon", "approved + Runner row"),
    edge("deny-ep", "neon", "denied"),
    edge("lookup-ep", "neon", "pending login"),
    edge("login-core", "check-ep", "device code, every few s"),
    edge("check-ep", "neon", "collect"),
    edge("elise-login", "keychain", "save tokens"),
  ],
};

// ---------------------------------------------------------------- 2. pair
graphs.pair = {
  title: "Runner 2: Pair with a code",
  summary:
    "A person with the power to add Runners makes a pairing code in the dashboard. On the computer, `elise pair <code>` trades it once for a Runner token, asks before it connects, and saves the token in the keychain.",
  nodes: [
    {
      id: "add-dialog",
      kind: "component",
      label: "Add a Runner dialog",
      summary: "The Runners card dialog that names a Runner and shows its pairing code.",
      source: `${W}modules/runner/components/runner-add-dialog.tsx:33`,
      steps: [
        {
          n: 1,
          text: "Person names the Runner; the dialog calls createRunner.",
          source: `${W}modules/runner/components/runner-add-dialog.tsx:39`,
        },
        {
          n: 6,
          text: 'Shows the code, its expiry and "elise pair", with a copy button.',
          source: `${W}modules/runner/components/runner-add-dialog.tsx:92`,
        },
        {
          n: 7,
          text: 'On an error, shows "We couldn\'t make the code."',
          error: true,
          source: `${W}modules/runner/components/runner-add-dialog.tsx:44`,
        },
      ],
    },
    {
      id: "create-ep",
      kind: "endpoint",
      label: "Add a Runner",
      method: "POST",
      path: "/runners",
      summary: "Adds a Runner row that waits for its pairing code.",
      source: `${E}api/create-runner.ts:14`,
      steps: [
        {
          n: 2,
          text: "Answers 403 without the company:runners:create power.",
          error: true,
          source: `${E}api/create-runner.ts:17`,
        },
        {
          n: 5,
          text: "Tells the account's people a Runner was added; answers 201 with the code.",
          source: `${E}lib/notify-runner-change.ts:20`,
        },
      ],
    },
    {
      id: "create-svc",
      kind: "service",
      label: "createRunnerSvc",
      summary: "Makes a one-time code that lasts 10 minutes and saves only its hash.",
      source: `${E}handlers/runner-svc.ts:35`,
      steps: [
        {
          n: 3,
          text: "On Free, answers 409 when no Runner place is left.",
          error: true,
          source: `${E}handlers/runner-place-svc.ts:16`,
        },
        { n: 4, text: "Saves the Runner with the code's hash and expiry.", source: `${E}queries/runner-queries.ts:31` },
      ],
    },
    {
      id: "elise-pair",
      kind: "page",
      label: "elise pair <code>",
      summary: "The CLI command that connects this computer with a pairing code.",
      source: `${R}cli/src/commands.rs:44`,
      steps: [
        {
          n: 8,
          text: "Without a terminal to ask in, refuses unless --yes.",
          error: true,
          source: `${R}cli/src/commands.rs:45`,
        },
        {
          n: 9,
          text: "Refuses when the token comes from ELISE_RUNNER_TOKEN, unless --print-token.",
          error: true,
          source: `${R}cli/src/commands.rs:56`,
        },
        { n: 10, text: "Asks the Engine who this computer is paired as now.", source: `${R}cli/src/commands.rs:138` },
        {
          n: 16,
          text: 'Wrong, used or expired code: "Make a new one in Elise."',
          error: true,
          source: `${R}cli/src/commands.rs:68`,
        },
        { n: 17, text: "Shows account and Runner, and asks before it connects.", source: `${R}cli/src/commands.rs:83` },
        {
          n: 18,
          text: 'On "no", tells Elise to drop the new token.',
          error: true,
          source: `${R}cli/src/commands.rs:90`,
        },
        {
          n: 19,
          text: "With --print-token, prints the token instead of saving it.",
          source: `${R}cli/src/commands.rs:101`,
        },
        { n: 20, text: "Saves the token; revokes the old Runner's token.", source: `${R}cli/src/commands.rs:114` },
        {
          n: 21,
          text: "If the save fails, tells Elise to drop the token.",
          error: true,
          source: `${R}core/src/pairing.rs:102`,
        },
      ],
    },
    {
      id: "me-ep",
      kind: "endpoint",
      label: "Who am I",
      method: "GET",
      path: "/runners/me",
      summary: "Answers the Runner a bearer token belongs to.",
      source: `${E}api/runner-me.ts:13`,
      steps: [
        { n: 11, text: "Answers the Runner's name and account.", source: `${E}handlers/runner-svc.ts:153` },
        {
          n: 12,
          text: "Answers 401 for an unknown token; the CLI forgets it.",
          error: true,
          source: `${R}core/src/pairing.rs:68`,
        },
      ],
    },
    {
      id: "enroll-ep",
      kind: "endpoint",
      label: "Enroll a Runner",
      method: "POST",
      path: "/runners/enroll",
      summary: "Trades a pairing code, once, for a new Runner token.",
      source: `${E}api/enroll-runner.ts:13`,
      steps: [
        {
          n: 13,
          text: "Refuses with 429 past the per-IP or total enroll limit.",
          error: true,
          source: `${E}lib/require-enroll-limit.ts:7`,
        },
        {
          n: 14,
          text: "Claims the unexpired, unused code and saves the token's hash.",
          source: `${E}queries/runner-queries.ts:74`,
        },
        {
          n: 15,
          text: 'Answers 403 "This pairing code is invalid or has expired".',
          error: true,
          source: `${E}handlers/runner-svc.ts:66`,
        },
      ],
    },
    {
      id: "disconnect-ep",
      kind: "endpoint",
      label: "Drop a token",
      method: "DELETE",
      path: "/runners/me",
      summary: "Revokes the bearer token; used for a declined or replaced pairing.",
      source: `${E}api/disconnect-runner.ts:13`,
      steps: [
        {
          n: 22,
          text: "Answers 401 for an unknown token, which the CLI counts as done.",
          error: true,
          source: `${R}core/src/pairing.rs:96`,
        },
      ],
    },
    {
      id: "neon",
      kind: "data",
      label: "Runners table",
      summary: "Runner rows with the pairing code hash, then the token hash.",
      source: `${E}queries/runner-queries.ts:31`,
    },
    {
      id: "keychain",
      kind: "data",
      label: "OS keychain",
      summary: "Where the CLI keeps the Runner token.",
      source: `${R}core/src/store.rs:28`,
      details: "Hand-off: **../scan/claim.html** (`elise run`).",
    },
  ],
  edges: [
    edge("add-dialog", "create-ep", "name (server fn createRunner)"),
    edge("create-ep", "create-svc", "handled by", "link"),
    edge("create-svc", "neon", "code hash, expiry"),
    edge("add-dialog", "elise-pair", "person copies the code"),
    edge("elise-pair", "me-ep", "old token"),
    edge("elise-pair", "enroll-ep", "code"),
    edge("enroll-ep", "neon", "claim code, token hash"),
    edge("me-ep", "neon", "token hash"),
    edge("elise-pair", "disconnect-ep", "declined / old token"),
    edge("disconnect-ep", "neon", "revoke"),
    edge("elise-pair", "keychain", "save token"),
  ],
};

// ---------------------------------------------------------------- 3. remove
graphs.remove = {
  title: "Runner 3: Remove or unpair",
  summary:
    "A person removes a Runner in the dashboard, or the computer runs `elise unpair`. Both close the Runner's mailbox and revoke its token, so its next claim answers 401 and `elise run` forgets the token.",
  nodes: [
    {
      id: "runners-card",
      kind: "component",
      label: "Runners card",
      summary: "The dashboard list of Runners, with a Remove dialog per row.",
      source: `${W}modules/runner/components/runners-card.tsx:69`,
      steps: [
        {
          n: 1,
          text: "Person confirms Remove; the card calls removeRunner.",
          source: `${W}modules/runner/components/runner-remove-dialog.tsx:33`,
        },
        { n: 8, text: "On success, refreshes the list.", source: `${W}modules/runner/components/runners-card.tsx:71` },
      ],
    },
    {
      id: "remove-ep",
      kind: "endpoint",
      label: "Remove a Runner",
      method: "DELETE",
      path: "/runners/:runnerId",
      summary: "Removes one Runner of the account.",
      source: `${E}api/remove-runner.ts:16`,
      steps: [
        {
          n: 2,
          text: "Answers 403 without the company:runners:delete power.",
          error: true,
          source: `${E}api/remove-runner.ts:19`,
        },
        { n: 7, text: "Tells the account's people; answers removed.", source: `${E}api/remove-runner.ts:28` },
      ],
    },
    {
      id: "remove-svc",
      kind: "service",
      label: "removeRunnerSvc",
      summary: "Closes the mailbox first, then removes the row, so no job slips in between.",
      source: `${E}handlers/runner-svc.ts:118`,
      steps: [
        {
          n: 3,
          text: "Answers 404 when the Runner is not the account's.",
          error: true,
          source: `${E}handlers/runner-svc.ts:126`,
        },
        { n: 4, text: "Closes the Runner's mailbox.", source: `${E}handlers/runner-svc.ts:128` },
        {
          n: 5,
          text: "Removes the row; if that fails, reopens the mailbox (409 when it cannot).",
          error: true,
          source: `${E}handlers/runner-svc.ts:129`,
        },
        {
          n: 6,
          text: "Closes a newer mailbox when the token changed meanwhile.",
          source: `${E}handlers/runner-svc.ts:133`,
        },
      ],
    },
    {
      id: "elise-unpair",
      kind: "page",
      label: "elise unpair",
      summary: "The CLI command that disconnects this computer.",
      source: `${R}cli/src/commands.rs:562`,
      steps: [
        {
          n: 9,
          text: "Refuses when the token comes from ELISE_RUNNER_TOKEN.",
          error: true,
          source: `${R}cli/src/commands.rs:564`,
        },
        { n: 10, text: "Asks Elise to drop the token, then forgets it.", source: `${R}core/src/pairing.rs:144` },
        {
          n: 14,
          text: "Offline: keeps the token so unpair can run again.",
          error: true,
          source: `${R}cli/src/commands.rs:575`,
        },
        { n: 15, text: "Revokes the CLI access too, when one is kept.", source: `${R}cli/src/commands.rs:585` },
      ],
    },
    {
      id: "disconnect-ep",
      kind: "endpoint",
      label: "Drop a token",
      method: "DELETE",
      path: "/runners/me",
      summary: "Revokes the Runner of the bearer token.",
      source: `${E}api/disconnect-runner.ts:13`,
      steps: [
        { n: 11, text: "Answers 401 for an unknown token.", error: true, source: `${E}api/disconnect-runner.ts:17` },
        { n: 12, text: "Closes the mailbox, then revokes the token.", source: `${E}handlers/runner-svc.ts:138` },
        {
          n: 13,
          text: "If the revoke fails, reopens the mailbox.",
          error: true,
          source: `${E}handlers/runner-svc.ts:149`,
        },
      ],
    },
    {
      id: "work-loop",
      kind: "service",
      label: "work_loop (elise run)",
      summary: "A running Runner learns it was removed on its next claim.",
      source: `${R}core/src/scan/job.rs:124`,
      steps: [
        {
          n: 16,
          text: "Claims; a closed mailbox always has a note, so the Engine checks the token.",
          source: `${E}utils/runner-mailbox-rules.ts:39`,
        },
        {
          n: 17,
          text: "Gets 401 and forgets the token; a running Scan stops too.",
          error: true,
          source: `${R}core/src/scan/job.rs:169`,
        },
      ],
    },
    {
      id: "claim-ep",
      kind: "endpoint",
      label: "Claim a job",
      method: "POST",
      path: "/runners/claim",
      summary: "The claim route; see the Scan graphs.",
      source: `${E}api/claim-job.ts:16`,
      details: "See **../scan/claim.html**.",
      steps: [
        {
          n: 18,
          text: "Answers 401 when the token belongs to no Runner.",
          error: true,
          source: `${E}api/claim-job.ts:35`,
        },
      ],
    },
    {
      id: "mailbox",
      kind: "data",
      label: "Runner mailbox",
      summary: "Closed: takes no new notes and always shows one waiting.",
      source: `${E}lib/runner-mailbox-object.ts:43`,
    },
    {
      id: "neon",
      kind: "data",
      label: "Runners table",
      summary: "The Runner row and its token hash.",
      source: `${E}queries/runner-queries.ts:153`,
    },
    {
      id: "keychain",
      kind: "data",
      label: "OS keychain",
      summary: "Where the CLI kept the token.",
      source: `${R}core/src/store.rs:28`,
    },
  ],
  edges: [
    edge("runners-card", "remove-ep", "runnerId (server fn removeRunner)"),
    edge("remove-ep", "remove-svc", "handled by", "link"),
    edge("remove-svc", "mailbox", "close / reopen"),
    edge("remove-svc", "neon", "remove row"),
    edge("elise-unpair", "disconnect-ep", "bearer token"),
    edge("disconnect-ep", "mailbox", "close / reopen"),
    edge("disconnect-ep", "neon", "revoke"),
    edge("elise-unpair", "keychain", "forget"),
    edge("work-loop", "claim-ep", "bearer token"),
    edge("claim-ep", "mailbox", "waitingNote"),
    edge("work-loop", "keychain", "forget on 401"),
  ],
};

fs.mkdirSync(out, { recursive: true });
for (const [name, g] of Object.entries(graphs))
  fs.writeFileSync(path.join(out, `${name}.json`), JSON.stringify(g, null, 2));
console.log(Object.keys(graphs).join(" "));
