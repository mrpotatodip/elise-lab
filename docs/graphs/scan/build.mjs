// Builds the Scan graph data files; run: node build.mjs <outDir>
import fs from "node:fs";
import path from "node:path";

const E = "apps/elise-engine-api/src/modules/";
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
  title: "Scan: overview",
  summary:
    "A Scan audits one repo on the person's own computer. The Engine queues a job, a Runner (the elise CLI) claims it, runs Claude Code in four Phases, and sends the report back. Each card on the left opens one journey.",
  nodes: [
    {
      id: "dashboard",
      kind: "page",
      label: "Dashboard",
      summary: "The web app where a person starts, follows, stops and resumes Scans.",
      source: `${W}routes/_app/scans/$scanId.tsx:5`,
    },
    {
      id: "cli",
      kind: "page",
      label: "elise CLI",
      summary: "The Runner's command line: `elise scan` starts a Scan, `elise run` works on queued jobs.",
      source: `${R}cli/src/scan.rs:238`,
    },
    {
      id: "j-start",
      kind: "service",
      label: "1. Start a Scan",
      summary: "The Engine checks the plan and limits, writes a queued Scan and leaves a job for one Runner.",
      source: `${E}scans/handlers/create-scan-svc.ts:328`,
      href: "start.html",
      badges: ["POST /scans"],
    },
    {
      id: "j-claim",
      kind: "service",
      label: "2. Claim the job",
      summary: "A Runner asks for work, and the Engine hands it the sealed job with its Phase prompts.",
      source: `${E}runners/handlers/claim-svc.ts:9`,
      href: "claim.html",
      badges: ["POST /runners/claim"],
    },
    {
      id: "j-run",
      kind: "service",
      label: "3. Run the Scan",
      summary: "The Runner clones the repo and runs recon, hunt, check and report with Claude Code.",
      source: `${R}core/src/scan/audit.rs:31`,
      href: "run.html",
      badges: ["Runner only"],
    },
    {
      id: "j-keep",
      kind: "service",
      label: "4. Keep the results",
      summary: "The Runner sends progress and the result; the Workflow saves the files and records the findings.",
      source: `${E}scan-workflow/lib/run-scan.ts:19`,
      href: "keep.html",
      badges: ["Workflow"],
    },
    {
      id: "j-watch",
      kind: "service",
      label: "5. Follow a Scan",
      summary: "The Scan page and `elise scan` poll the Engine until the Scan ends, then show the report.",
      source: `${W}modules/scan/components/scan-detail.tsx:178`,
      href: "watch.html",
      badges: ["5 s poll"],
    },
    {
      id: "j-stop",
      kind: "service",
      label: "6. Stop or resume",
      summary: "Stop ends a live Scan and cancels its job; Resume queues a new Scan that continues the saved work.",
      source: `${E}scans/handlers/stop-scan-svc.ts:9`,
      href: "stop-resume.html",
      badges: ["2 endpoints"],
    },
    {
      id: "neon",
      kind: "data",
      label: "Neon tables",
      summary: "Postgres rows for Scans, Runner jobs, findings and the trace.",
      source: "packages/db-elise",
    },
    {
      id: "mailbox",
      kind: "data",
      label: "Runner mailbox",
      summary: "A Durable Object per Runner token that holds notes about waiting jobs.",
      source: `${E}runners/lib/runner-mailbox-object.ts:7`,
    },
    {
      id: "r2",
      kind: "data",
      label: "R2 reports",
      summary: "The sealed report files of each Scan, such as REPORT.md and findings.json.",
      source: `${E}scan-store/queries/scan-store-queries.ts:8`,
    },
    {
      id: "claude",
      kind: "external",
      label: "Claude Code",
      summary: "The coding agent the Runner starts on the person's computer, with their own sign-in.",
      source: `${R}core/src/scan/claude_code`,
    },
  ],
  edges: [
    edge("dashboard", "j-start", "New Scan form"),
    edge("cli", "j-start", "elise scan"),
    edge("cli", "j-claim", "elise run / scan --run"),
    edge("dashboard", "j-watch", "Scan page"),
    edge("dashboard", "j-stop", "Stop / Resume buttons"),
    edge("j-start", "mailbox", "note: job waiting"),
    edge("j-start", "neon", "queued Scan + job row"),
    edge("j-claim", "mailbox", "read note, mark taken"),
    edge("j-claim", "j-run", "RunnerJob", "link"),
    edge("j-run", "claude", "one run per Phase step"),
    edge("j-run", "j-keep", "progress + result", "link"),
    edge("j-keep", "neon", "status, findings"),
    edge("j-keep", "r2", "report files"),
    edge("j-watch", "neon", "status, trace, findings"),
    edge("j-watch", "r2", "REPORT.md"),
    edge("j-stop", "neon", "stopped / new Scan"),
  ],
};

// ---------------------------------------------------------------- 1. start
graphs.start = {
  title: "Scan 1: Start a Scan",
  summary:
    "A person starts a Scan from the dashboard or with `elise scan`. The Engine checks plan, limits and the Runner, writes a queued Scan, starts the Workflow, and leaves a job note for the Runner.",
  nodes: [
    {
      id: "scan-form",
      kind: "page",
      label: "New Scan form",
      summary: "The dashboard dialog where a person picks a repo, a branch and a connected Runner.",
      source: `${W}modules/scan/components/scan-new-form.tsx:279`,
      steps: [
        {
          n: 1,
          text: "Person picks a repo, a branch and a connected Runner.",
          source: `${W}modules/scan/components/scan-new-form.tsx:224`,
        },
        {
          n: 2,
          text: "Form refuses to send when no Runner is connected or the plan has errors.",
          error: true,
          source: `${W}modules/scan/components/scan-new-form.tsx:158`,
        },
        {
          n: 3,
          text: "Form sends the plan to createScan.",
          source: `${W}modules/scan/components/scan-new-form.tsx:280`,
        },
        {
          n: 22,
          text: 'On success, form shows "Audit started" and opens /scans/$scanId.',
          source: `${W}modules/scan/components/scan-new-form.tsx:283`,
          details: "Hand-off: **watch.html**.",
        },
        {
          n: 23,
          text: "On failure, form shows \"We couldn't start the audit.\" with the Engine's message.",
          error: true,
          source: `${W}modules/scan/components/scan-new-form.tsx:294`,
        },
      ],
    },
    {
      id: "create-fn",
      kind: "service",
      label: "createScan server fn",
      summary: "The dashboard server function that posts the form's plan to the Engine with the session.",
      source: `${W}modules/scan/server/scans.ts:80`,
      steps: [
        {
          n: 4,
          text: "Turns the plan into the request body and calls POST /scans.",
          source: `${W}modules/scan/utils/scan-create-body.ts`,
        },
      ],
    },
    {
      id: "cli-scan",
      kind: "page",
      label: "elise scan",
      summary: "The CLI command that starts a Scan from a terminal.",
      source: `${R}cli/src/scan.rs:238`,
      steps: [
        {
          n: 5,
          text: "Picks the Runner: the named one, then this computer, then the only one.",
          source: `${R}core/src/scan_start.rs:62`,
        },
        {
          n: 6,
          text: "Stops when no Runner fits, and lists the Runners.",
          error: true,
          source: `${R}cli/src/scan.rs:38`,
        },
        {
          n: 7,
          text: "Adds the repo first when the account does not have it yet.",
          source: `${R}core/src/scan_start.rs:125`,
        },
        {
          n: 8,
          text: "Calls POST /scans with repo, ref, runner_id, budget and folders.",
          source: `${R}core/src/scan_start.rs:150`,
        },
        {
          n: 24,
          text: "Prints the Scan id, then follows it (or runs it here with --run).",
          source: `${R}cli/src/scan.rs:413`,
          details: "Hand-off: **watch.html**, and **claim.html** with `--run`.",
        },
      ],
    },
    {
      id: "post-scans",
      kind: "endpoint",
      label: "Create a Scan",
      method: "POST",
      path: "/scans",
      summary: "The Engine route that validates the request and queues the Scan.",
      source: `${E}scans/api/create-scan.ts:13`,
      steps: [
        { n: 9, text: "Validates the x-account-id header and the body.", source: `${E}scans/api/create-scan.ts:16` },
        { n: 10, text: "Answers 400 when the header or the body is not valid.", error: true },
        { n: 21, text: 'Answers 201 with scanId and status "queued".', source: `${E}scans/api/create-scan.ts:24` },
      ],
    },
    {
      id: "submit-scan",
      kind: "service",
      label: "submitScanSvc",
      summary: "Loads the month's spend and the plan, then queues and starts the Scan.",
      source: `${E}scans/handlers/create-scan-svc.ts:328`,
      steps: [
        {
          n: 11,
          text: "Refuses a Scan without runner_id, because cloud Scans are not offered.",
          error: true,
          source: `${E}scans/handlers/create-scan-svc.ts:336`,
        },
        {
          n: 12,
          text: "Loads the month's spend and starts a trial when the account has no plan.",
          source: `${E}scans/handlers/create-scan-svc.ts:311`,
        },
        {
          n: 13,
          text: "On Free, refuses (403) when the caller is not the account owner.",
          error: true,
          source: `${E}scans/handlers/create-scan-svc.ts:53`,
        },
      ],
    },
    {
      id: "queue-scan",
      kind: "service",
      label: "queueScanSvc",
      summary: "Applies every rule that can refuse a Scan, then writes the queued Scan.",
      source: `${E}scans/handlers/create-scan-svc.ts:65`,
      details:
        "Refusals:\n- 400 `max_budget_usd` over the ceiling\n- 400 folders or fix check without a Runner\n- 429 plan block, active-Scan limit, Free daily use\n- 400 Runner not connected, cannot read zips, cannot verify fixes\n- 409 Free repo places full",
      steps: [
        {
          n: 14,
          text: "Checks the budget cap, the folders and the fix check options.",
          error: true,
          source: `${E}scans/handlers/create-scan-svc.ts:99`,
        },
        {
          n: 15,
          text: "Locks the active Scans and refuses when a plan or Free limit is reached.",
          error: true,
          source: `${E}scans/handlers/create-scan-svc.ts:133`,
        },
        {
          n: 16,
          text: "Refuses when the Runner is not connected or cannot do this kind of Scan.",
          error: true,
          source: `${E}scans/handlers/create-scan-svc.ts:158`,
        },
        {
          n: 17,
          text: "Adds the repo when needed and writes the Scan as queued.",
          source: `${E}scans/handlers/create-scan-svc.ts:230`,
        },
      ],
    },
    {
      id: "start-wf",
      kind: "service",
      label: "startScanSvc",
      summary: "Starts the Cloudflare Workflow that drives the Scan, with the Scan id as its id.",
      source: `${E}scans/handlers/create-scan-svc.ts:284`,
      steps: [
        {
          n: 18,
          text: "Creates the FullScanWorkflow instance with the Scan's params.",
          source: `${E}scans/handlers/create-scan-svc.ts:290`,
        },
        {
          n: 19,
          text: "If the Workflow does not start, marks the Scan failed and releases held credit.",
          error: true,
          source: `${E}scans/handlers/create-scan-svc.ts:259`,
        },
      ],
    },
    {
      id: "workflow",
      kind: "service",
      label: "FullScanWorkflow",
      summary: "The durable Workflow that takes the Scan from queued to an end.",
      source: `${E}scan-workflow/lib/full-scan-workflow.ts:24`,
      steps: [
        { n: 20, text: 'Marks the Scan running, at step "cloning".', source: `${E}scan-workflow/lib/run-scan.ts:135` },
        {
          n: 25,
          text: 'Marks step "auditing" and asks the Runner sandbox to launch the agent.',
          source: `${E}scan-workflow/lib/run-scan.ts:147`,
        },
      ],
    },
    {
      id: "runner-sandbox",
      kind: "service",
      label: "runnerSandbox",
      summary: "The Workflow's port to a Runner: it writes the job instead of starting a cloud sandbox.",
      source: `${E}runners/lib/runner-sandbox.ts:23`,
      steps: [
        {
          n: 26,
          text: "Seals the prompt and options with the account key and inserts the job row.",
          source: `${E}runners/lib/runner-sandbox.ts:41`,
        },
        {
          n: 27,
          text: "Puts a note in the Runner's mailbox, with retries.",
          source: `${E}runners/handlers/mailbox-svc.ts:23`,
        },
        {
          n: 28,
          text: "If no note can be added, marks the queued job failed.",
          error: true,
          source: `${E}runners/handlers/mailbox-svc.ts:30`,
        },
      ],
    },
    {
      id: "neon-scans",
      kind: "data",
      label: "scans table",
      summary: "The Neon rows for Scans and repos.",
      source: "packages/db-elise",
    },
    {
      id: "neon-jobs",
      kind: "data",
      label: "Runner jobs table",
      summary: "One sealed row per Runner job: prompt, options, state.",
      source: `${E}runners/queries`,
      details: "Hand-off: **claim.html**.",
    },
    {
      id: "mailbox",
      kind: "data",
      label: "Runner mailbox",
      summary: "A Durable Object per Runner token that holds the waiting-job note.",
      source: `${E}runners/lib/runner-mailbox-object.ts:7`,
      details: "Hand-off: **claim.html**.",
    },
  ],
  edges: [
    edge("scan-form", "create-fn", "plan"),
    edge("create-fn", "post-scans", "session + JSON"),
    edge("cli-scan", "post-scans", "CLI sign-in + JSON"),
    edge("post-scans", "submit-scan", "handled by", "link"),
    edge("submit-scan", "queue-scan", "spend + plan"),
    edge("queue-scan", "neon-scans", "insert queued Scan"),
    edge("submit-scan", "start-wf", "QueuedScan"),
    edge("start-wf", "workflow", "create(id = scanId)"),
    edge("start-wf", "neon-scans", "on error: failed"),
    edge("workflow", "neon-scans", "running / auditing"),
    edge("workflow", "runner-sandbox", "launchAgent"),
    edge("runner-sandbox", "neon-jobs", "insert job"),
    edge("runner-sandbox", "mailbox", "putNote(scanId)"),
  ],
};

// ---------------------------------------------------------------- 2. claim
graphs.claim = {
  title: "Scan 2: Claim the job",
  summary:
    "A Runner asks the Engine for work. The Engine reads the Runner's mailbox, claims the oldest fitting job, opens its sealed text, and answers with the job, its Phase prompts and the handover files.",
  nodes: [
    {
      id: "elise-run",
      kind: "page",
      label: "elise run",
      summary: "The CLI command that keeps this computer working on queued jobs.",
      source: `${R}cli/src/commands.rs:693`,
      steps: [
        { n: 1, text: "Starts the work loop, which stops cleanly on Ctrl-C.", source: `${R}cli/src/commands.rs:698` },
        {
          n: 2,
          text: "With `elise scan --run`, claims only that Scan and gives up after a few tries.",
          source: `${R}cli/src/commands.rs:669`,
        },
      ],
    },
    {
      id: "work-loop",
      kind: "service",
      label: "work_loop",
      summary: "Claims a job, runs it, and waits between empty claims.",
      source: `${R}core/src/scan/job.rs:124`,
      steps: [
        {
          n: 3,
          text: "Calls POST /runners/claim with the sources it reads and ownModel.",
          source: `${R}core/src/scan/job.rs:156`,
        },
        { n: 17, text: "With no job, waits the time in the idle-wait header.", source: `${R}core/src/scan/job.rs:118` },
        {
          n: 18,
          text: "On 401, forgets the token: the Runner was removed.",
          error: true,
          source: `${R}core/src/scan/job.rs:169`,
        },
        {
          n: 19,
          text: "When the Engine cannot be reached, tries again after the poll time.",
          error: true,
          source: `${R}core/src/scan/job.rs:159`,
        },
        {
          n: 20,
          text: "With a job, calls run_job.",
          source: `${R}core/src/scan/job.rs:131`,
          details: "Hand-off: **run.html**.",
        },
      ],
    },
    {
      id: "claim-ep",
      kind: "endpoint",
      label: "Claim a job",
      method: "POST",
      path: "/runners/claim",
      summary: "The route a Runner calls with its bearer token to get the next job.",
      source: `${E}runners/api/claim-job.ts:16`,
      steps: [
        { n: 4, text: "Validates the body: sources, scanId, ownModel.", source: `${E}runners/api/claim-job.ts:16` },
        {
          n: 15,
          text: "Answers 401 when the token belongs to no Runner.",
          error: true,
          source: `${E}runners/api/claim-job.ts:35`,
        },
        {
          n: 16,
          text: "Answers the job, or null with an idle-wait header.",
          source: `${E}runners/api/claim-job.ts:36`,
        },
      ],
    },
    {
      id: "claim-svc",
      kind: "service",
      label: "claimSvc",
      summary: "Reads the mailbox first, so an idle Runner costs no database query.",
      source: `${E}runners/handlers/claim-svc.ts:9`,
      steps: [
        {
          n: 5,
          text: "Reads the waiting note; with none, marks the Runner seen and answers null.",
          source: `${E}runners/handlers/claim-svc.ts:13`,
        },
        { n: 6, text: "Identifies the Runner from its token.", source: `${E}runners/handlers/claim-svc.ts:18` },
        { n: 14, text: "With no job found, marks the note read.", source: `${E}runners/handlers/claim-svc.ts:31` },
      ],
    },
    {
      id: "claim-next",
      kind: "service",
      label: "claimNextJob",
      summary: "Claims one queued job and turns its sealed row into the job the Runner runs.",
      source: `${E}runners/handlers/job-svc.ts:141`,
      details:
        "A job that fails a check is marked failed and the next one is tried:\n- prompt cannot be opened\n- options do not parse\n- zip was removed\n- Runner cannot verify fixes",
      steps: [
        {
          n: 7,
          text: "Records the Runner's sources and claims the next queued job.",
          source: `${E}runners/handlers/job-svc.ts:146`,
        },
        { n: 8, text: "Marks the job taken in the mailbox.", source: `${E}runners/handlers/job-svc.ts:148` },
        {
          n: 9,
          text: "Opens the sealed prompt and options with the account key.",
          source: `${E}runners/handlers/job-svc.ts:153`,
        },
        {
          n: 10,
          text: "Fails an unreadable or unsupported job and claims the next one.",
          error: true,
          source: `${E}runners/handlers/job-svc.ts:154`,
        },
        {
          n: 12,
          text: "Builds the job: repo, ref, model, cap, four Phase prompts.",
          source: `${E}runners/handlers/job-svc.ts:196`,
        },
        {
          n: 13,
          text: "Adds resume data when the job continues an earlier Scan.",
          source: `${E}runners/handlers/job-svc.ts:217`,
        },
      ],
    },
    {
      id: "handover",
      kind: "service",
      label: "Handover files",
      summary: "Gives the Runner earlier decisions and the previous repo map, so it repeats less work.",
      source: `${E}runners/handlers/job-svc.ts:179`,
      steps: [
        {
          n: 11,
          text: "Reads decided problems and the last map of this repo and branch.",
          source: `${E}runners/handlers/job-svc.ts:193`,
        },
      ],
    },
    {
      id: "mailbox",
      kind: "data",
      label: "Runner mailbox",
      summary: "A Durable Object per Runner token that holds waiting-job notes.",
      source: `${E}runners/lib/runner-mailbox-object.ts:7`,
    },
    {
      id: "neon-jobs",
      kind: "data",
      label: "Runner jobs table",
      summary: "The sealed job rows; claiming moves one from queued to claimed.",
      source: `${E}runners/queries`,
    },
    {
      id: "r2",
      kind: "data",
      label: "R2 previous maps",
      summary: "The repo maps that earlier Scans of the same branch left.",
      source: `${E}previous-map`,
    },
  ],
  edges: [
    edge("elise-run", "work-loop", "start"),
    edge("work-loop", "claim-ep", "bearer token"),
    edge("claim-ep", "claim-svc", "handled by", "link"),
    edge("claim-svc", "mailbox", "waitingNote / noteRead"),
    edge("claim-svc", "claim-next", "runnerId, sources"),
    edge("claim-next", "neon-jobs", "claim row"),
    edge("claim-next", "mailbox", "taken(scanId)"),
    edge("claim-next", "handover", "repo, ref, folders"),
    edge("handover", "r2", "previous map"),
    edge("handover", "neon-jobs", "decided problems"),
  ],
};

// ---------------------------------------------------------------- 3. run
graphs.run = {
  title: "Scan 3: Run the Scan on the Runner",
  summary:
    "The Runner makes a private work folder, clones the repo, and runs four Phases with Claude Code: recon, hunt, check, report. A watch asks the Engine every poll whether the Scan was stopped.",
  nodes: [
    {
      id: "run-job",
      kind: "service",
      label: "run_job",
      summary: "Runs one job beside a watch, and sends the report when it ends.",
      source: `${R}core/src/scan/job.rs:222`,
      steps: [
        { n: 1, text: "Makes a private work folder and holds its lock.", source: `${R}core/src/scan/job.rs:256` },
        {
          n: 2,
          text: "Checks the model, finds the tools, then runs execute beside the watch.",
          source: `${R}core/src/scan/job.rs:263`,
        },
        {
          n: 30,
          text: "Turns an error into a failed report with the agent's log.",
          error: true,
          source: `${R}core/src/scan/job.rs:330`,
        },
        {
          n: 31,
          text: "Sends the report, then deletes the folder of a Scan that succeeded.",
          source: `${R}core/src/scan/job.rs:301`,
          details: "Hand-off: **keep.html**. A failed Scan keeps its folder so it can be resumed.",
        },
      ],
    },
    {
      id: "watch",
      kind: "service",
      label: "watch_job",
      summary: "Asks the Engine every poll whether this job is still wanted.",
      source: `${R}core/src/scan/job.rs:213`,
      steps: [
        { n: 3, text: "Calls GET /runners/jobs/:scanId every poll.", source: `${R}core/src/scan/job.rs:196` },
        {
          n: 28,
          text: 'On "cancelled" or 404, stops the run, sends what was spent, keeps the folder.',
          error: true,
          source: `${R}core/src/scan/job.rs:285`,
        },
        {
          n: 29,
          text: "On 401, stops the run and forgets the token.",
          error: true,
          source: `${R}core/src/scan/job.rs:203`,
        },
      ],
    },
    {
      id: "job-state",
      kind: "endpoint",
      label: "Job state",
      method: "GET",
      path: "/runners/jobs/:scanId",
      summary: "Tells a Runner the state of one of its own jobs.",
      source: `${E}runners/api/job-state.ts:13`,
      steps: [
        { n: 4, text: "Answers the job's state.", source: `${E}runners/handlers/job-svc.ts:248` },
        {
          n: 5,
          text: "Answers 404 when the job is not this Runner's.",
          error: true,
          source: `${E}runners/handlers/job-svc.ts:255`,
        },
      ],
    },
    {
      id: "execute",
      kind: "service",
      label: "execute",
      summary: "Gets the source into the work folder: a clone, a zip, or an earlier Scan's folder.",
      source: `${R}core/src/scan/audit.rs:31`,
      steps: [
        {
          n: 6,
          text: "Refuses a bad Scan id, and stops when Claude Code is not ready.",
          error: true,
          source: `${R}core/src/scan/audit.rs:41`,
        },
        {
          n: 7,
          text: "A resumed job takes over the earlier folder instead.",
          source: `${R}core/src/scan/audit.rs:47`,
          details: "See **stop-resume.html**.",
        },
        {
          n: 8,
          text: "Refuses an unsafe ref, and checks git access to the repo.",
          error: true,
          source: `${R}core/src/scan/audit.rs:55`,
        },
        {
          n: 9,
          text: "Writes earlier findings and handover files into out/.",
          source: `${R}core/src/scan/audit.rs:73`,
        },
        { n: 10, text: "Clones the repo at the ref, or downloads the zip.", source: `${R}core/src/scan/audit.rs:80` },
      ],
    },
    {
      id: "git-host",
      kind: "external",
      label: "Git host",
      summary: "GitHub, GitLab or a self-hosted GitLab, reached with the person's own git sign-in.",
      source: `${R}core/src/scan/clone.rs:11`,
    },
    {
      id: "prepare",
      kind: "service",
      label: "prepare",
      summary: "Makes the clone safe to give an agent and checks the folders asked for.",
      source: `${R}core/src/scan/audit.rs:107`,
      steps: [
        { n: 11, text: "Removes agent instruction files from the clone.", source: `${R}core/src/scan/audit.rs:108` },
        {
          n: 12,
          text: "Refuses folders that are unsafe or not in the repo.",
          error: true,
          source: `${R}core/src/scan/audit.rs:176`,
        },
        {
          n: 13,
          text: "Puts the security-audit skill where the agent reads it.",
          source: `${R}core/src/scan/audit.rs:110`,
        },
      ],
    },
    {
      id: "phases",
      kind: "service",
      label: "run_phases",
      summary: "Runs the four Phases in order and saves a checkpoint after each.",
      source: `${R}core/src/scan/phases.rs:56`,
      steps: [
        {
          n: 14,
          text: "Refuses a job whose Phases are not recon, hunt, check, report.",
          error: true,
          source: `${R}core/src/scan/phases.rs:64`,
        },
        { n: 15, text: "Writes the first checkpoint.", source: `${R}core/src/scan/phases.rs:75` },
        {
          n: 24,
          text: "Report Phase: code writes REPORT.md and findings.json.",
          source: `${R}core/src/scan/phases.rs:263`,
        },
        {
          n: 25,
          text: "After each Phase, saves the checkpoint and the money spent.",
          source: `${R}core/src/scan/phases.rs:222`,
        },
        {
          n: 26,
          text: "At the cap, ends as a Partial Scan when a report can be made.",
          error: true,
          source: `${R}core/src/scan/partial.rs:92`,
        },
        { n: 27, text: "Collects the files to send.", source: `${R}core/src/scan/files.rs:106` },
      ],
    },
    {
      id: "recon",
      kind: "service",
      label: "Recon Phase",
      summary: "Maps the repo: its parts, routes and where to look.",
      source: `${R}core/src/scan/recon.rs:18`,
      steps: [
        { n: 16, text: "Builds the repo index in code.", source: `${R}core/src/scan/recon.rs:27` },
        { n: 17, text: "Asks the agent for the map in a fixed answer shape.", source: `${R}core/src/scan/recon.rs:32` },
        {
          n: 18,
          text: "Refuses a bad answer and asks again within the budget.",
          error: true,
          source: `${R}core/src/scan/recon.rs:40`,
        },
      ],
    },
    {
      id: "hunt",
      kind: "service",
      label: "Hunt Phase",
      summary: "Hunters look for problems area by area, and a critic sends them back to gaps.",
      source: `${R}core/src/scan/hunt.rs:24`,
      steps: [
        {
          n: 19,
          text: "Keeps a share of the cap for the check, and spends the rest on hunting.",
          source: `${R}core/src/scan/hunt.rs:34`,
        },
        {
          n: 20,
          text: "Runs hunter waves, then a critic pass, until no area is open.",
          source: `${R}core/src/scan/hunt.rs:39`,
        },
      ],
    },
    {
      id: "check",
      kind: "service",
      label: "Check Phase",
      summary: "Checks each candidate problem and gives it a verdict.",
      source: `${R}core/src/scan/check.rs:38`,
      steps: [
        {
          n: 21,
          text: "Starts the live-findings push to the Engine.",
          source: `${R}core/src/scan/check.rs:42`,
          details: "See **keep.html** (POST /runners/jobs/:scanId/findings).",
        },
        {
          n: 22,
          text: "Checks each candidate: confirmed, needs_validation or rejected.",
          source: `${R}core/src/scan/check.rs:43`,
        },
        { n: 23, text: "Sends the last live findings when the Phase ends.", source: `${R}core/src/scan/check.rs:45` },
      ],
    },
    {
      id: "claude",
      kind: "external",
      label: "Claude Code",
      summary: "The `claude` CLI, run with the person's sign-in and model, one run per ask.",
      source: `${R}core/src/scan/claude_code`,
    },
  ],
  edges: [
    edge("run-job", "watch", "beside the run"),
    edge("watch", "job-state", "every poll"),
    edge("run-job", "execute", "job, tools"),
    edge("execute", "git-host", "git clone / fetch"),
    edge("execute", "prepare", "work folder"),
    edge("prepare", "phases", "ready folder"),
    edge("phases", "recon", "1"),
    edge("phases", "hunt", "2"),
    edge("phases", "check", "3"),
    edge("recon", "claude", "map ask"),
    edge("hunt", "claude", "hunter + critic runs"),
    edge("check", "claude", "checker runs"),
    edge("watch", "run-job", "stop on cancel"),
  ],
};

// ---------------------------------------------------------------- 4. keep
graphs.keep = {
  title: "Scan 4: Keep the results",
  summary:
    "While the Runner works it streams the trace and live findings. At the end it posts the result. The Workflow, polling the job row, saves the files to R2, records the findings, settles credit and looks for duplicates.",
  nodes: [
    {
      id: "sinks",
      kind: "service",
      label: "Progress sinks",
      summary: "Runner tasks that push trace lines and live findings while the Scan runs.",
      source: `${R}core/src/trace.rs:84`,
      details: "Trace: `core/src/trace.rs:92`. Live findings: `core/src/live.rs:47`, during the Check Phase only.",
      steps: [
        { n: 1, text: "Posts trace batches to /runners/jobs/:scanId/trace.", source: `${R}core/src/trace.rs:99` },
        {
          n: 2,
          text: "Posts the live findings file to /runners/jobs/:scanId/findings.",
          source: `${R}core/src/live.rs:62`,
        },
      ],
    },
    {
      id: "trace-ep",
      kind: "endpoint",
      label: "Save trace",
      method: "POST",
      path: "/runners/jobs/:scanId/trace",
      summary: "Keeps a batch of trace lines for the Scan page; handled by saveTraceSvc.",
      source: `${E}runners/api/save-trace.ts:12`,
      steps: [
        {
          n: 3,
          text: "Validates the batch and saves it under the Runner's account.",
          source: `${E}scan-trace/handlers/save-trace-svc.ts:19`,
        },
        { n: 4, text: "Answers 400 for a bad batch, 401 for an unknown token.", error: true },
      ],
    },
    {
      id: "findings-ep",
      kind: "endpoint",
      label: "Save live findings",
      method: "POST",
      path: "/runners/jobs/:scanId/findings",
      summary: "Keeps the findings checked so far, so the page shows them early; handled by saveLiveFindingsSvc.",
      source: `${E}runners/api/save-live-findings.ts:12`,
      steps: [
        {
          n: 5,
          text: "Seals and saves the findings under the Runner's account.",
          source: `${E}live-findings/handlers/save-live-findings-svc.ts:19`,
        },
        { n: 6, text: "Answers 400 for a bad body, 401 for an unknown token.", error: true },
      ],
    },
    {
      id: "send-report",
      kind: "service",
      label: "send_report",
      summary: "Posts the Scan's end state, files, usage and model to the Engine.",
      source: `${R}core/src/scan/job.rs:383`,
      steps: [
        {
          n: 7,
          text: "Posts the report; tries again a few times on a network error.",
          source: `${R}core/src/scan/job.rs:387`,
        },
        {
          n: 13,
          text: "On 404, stops: the Scan already ended, so sending again cannot help.",
          error: true,
          source: `${R}core/src/scan/job.rs:391`,
        },
      ],
    },
    {
      id: "result-ep",
      kind: "endpoint",
      label: "Report a job",
      method: "POST",
      path: "/runners/jobs/:scanId/result",
      summary: "Takes the Runner's result for its own job.",
      source: `${E}runners/api/report-job.ts:13`,
      steps: [
        { n: 8, text: "Validates the body.", source: `${E}runners/api/report-job.ts:16` },
        {
          n: 12,
          text: "Answers 404 when the job is not this Runner's or is no longer open.",
          error: true,
          source: `${E}runners/handlers/job-svc.ts:288`,
        },
      ],
    },
    {
      id: "report-svc",
      kind: "service",
      label: "reportJobSvc",
      summary: "Seals the result and writes it on the job row.",
      source: `${E}runners/handlers/job-svc.ts:279`,
      steps: [
        {
          n: 9,
          text: "For a cancelled job, keeps only the money spent (spendOnly).",
          source: `${E}runners/handlers/job-svc.ts:292`,
        },
        {
          n: 10,
          text: "Keeps the allowed files; it is a success only with REPORT.md.",
          source: `${E}runners/handlers/job-svc.ts:299`,
        },
        {
          n: 11,
          text: "Seals files and error, and writes state, commit, branch and usage.",
          source: `${E}runners/handlers/job-svc.ts:304`,
        },
      ],
    },
    {
      id: "neon-jobs",
      kind: "data",
      label: "Runner jobs table",
      summary: "The job row the Runner writes and the Workflow polls.",
      source: `${E}runners/queries`,
    },
    {
      id: "workflow",
      kind: "service",
      label: "Scan Workflow",
      summary: "Polls the job until it ends, then drives the Scan to succeeded or failed.",
      source: `${E}scan-workflow/lib/run-scan.ts:19`,
      details:
        "Every `SCAN_WORKFLOW_POLL_SECONDS` it sleeps, sends a heartbeat now and then, and reads the job through `runnerSandbox.pollAgent` (`runners/lib/runner-sandbox.ts:78`).",
      steps: [
        {
          n: 14,
          text: "Polls the job row until it is succeeded, failed or cancelled.",
          source: `${E}scan-workflow/lib/run-scan.ts:155`,
        },
        {
          n: 15,
          text: "Fails the Scan when no Runner picked the job up in time.",
          error: true,
          source: `${E}runners/lib/runner-sandbox.ts:85`,
        },
        {
          n: 16,
          text: "Fails the Scan after maxPolls with the job's last error.",
          error: true,
          source: `${E}scan-workflow/lib/run-scan.ts:167`,
        },
        { n: 17, text: "Reads the usage the Runner reported.", source: `${E}scan-workflow/lib/run-scan.ts:166` },
        {
          n: 23,
          text: "Marks the Scan succeeded, settles credit, looks for duplicate findings.",
          source: `${E}scan-workflow/lib/run-scan.ts:207`,
        },
        {
          n: 24,
          text: "On any error: marks failed, records it, settles credit.",
          error: true,
          source: `${E}scan-workflow/lib/run-scan.ts:211`,
        },
        { n: 25, text: "Always cancels the job row at the end.", source: `${E}runners/lib/runner-sandbox.ts:114` },
      ],
    },
    {
      id: "save-files",
      kind: "service",
      label: "Save files",
      summary: "Copies the report files from the job row to R2, sealed.",
      source: `${E}scan-workflow/lib/run-scan.ts:188`,
      steps: [
        {
          n: 18,
          text: 'Marks step "saving" and reads the commit and branch.',
          source: `${E}scan-workflow/lib/run-scan.ts:189`,
        },
        {
          n: 19,
          text: "Fails the Scan when the job has no REPORT.md.",
          error: true,
          source: `${E}runners/lib/runner-sandbox.ts:105`,
        },
        {
          n: 20,
          text: "Seals each file, puts it in R2, adds the file rows.",
          source: `${E}scan-store/queries/scan-store-queries.ts:8`,
        },
      ],
    },
    {
      id: "r2",
      kind: "data",
      label: "R2 reports",
      summary: "Sealed REPORT.md, findings.json and the other kept files.",
      source: `${E}scan-store`,
    },
    {
      id: "record-scan",
      kind: "service",
      label: "recordScanSvc",
      summary: "Reads the saved findings and writes them as rows the dashboard lists.",
      source: `${E}scan-records/handlers/record-scan-svc.ts:13`,
      steps: [
        {
          n: 21,
          text: "Writes findings and results for the Scan.",
          source: `${E}scan-records/handlers/record-scan-svc.ts:48`,
        },
        {
          n: 22,
          text: "Drops the results when the Scan already ended (stopped).",
          error: true,
          source: `${E}scan-records/handlers/record-scan-svc.ts:43`,
        },
      ],
    },
    {
      id: "neon-scans",
      kind: "data",
      label: "Scan tables",
      summary: "Neon rows for the Scan, its findings, the trace and the live findings.",
      source: "packages/db-elise",
    },
  ],
  edges: [
    edge("sinks", "trace-ep", "trace batch"),
    edge("sinks", "findings-ep", "live findings"),
    edge("trace-ep", "neon-scans", "trace rows"),
    edge("findings-ep", "neon-scans", "live findings"),
    edge("send-report", "result-ep", "Report JSON"),
    edge("result-ep", "report-svc", "handled by", "link"),
    edge("report-svc", "neon-jobs", "state, files, usage"),
    edge("workflow", "neon-jobs", "poll"),
    edge("workflow", "save-files", "after success"),
    edge("save-files", "neon-jobs", "read files"),
    edge("save-files", "r2", "sealed files"),
    edge("save-files", "neon-scans", "file rows"),
    edge("workflow", "record-scan", "status, usage"),
    edge("record-scan", "neon-scans", "findings"),
    edge("workflow", "neon-scans", "status"),
  ],
};

// ---------------------------------------------------------------- 5. watch
graphs.watch = {
  title: "Scan 5: Follow a Scan",
  summary:
    "The Scan page and `elise scan` ask the Engine for the Scan every 5 seconds while it is queued or running. The page shows the trace and live findings during the run, and the report and findings after it.",
  nodes: [
    {
      id: "scan-route",
      kind: "page",
      label: "Scan page",
      summary: "The /scans/$scanId route that loads one Scan.",
      source: `${W}routes/_app/scans/$scanId.tsx:5`,
      steps: [
        {
          n: 1,
          text: "Loader fetches the Scan and prefetches its report.",
          source: `${W}routes/_app/scans/$scanId.tsx:6`,
        },
      ],
    },
    {
      id: "scan-detail",
      kind: "component",
      label: "ScanDetail",
      summary: "Shows the Scan's status, progress, report and findings.",
      source: `${W}modules/scan/components/scan-detail.tsx:178`,
      steps: [
        {
          n: 2,
          text: "While queued or running, shows the trace and live findings.",
          source: `${W}modules/scan/components/scan-detail.tsx:227`,
        },
        {
          n: 14,
          text: "After the end, shows REPORT.md, the findings and the trace.",
          source: `${W}modules/scan/components/scan-detail.tsx:341`,
        },
      ],
    },
    {
      id: "queries",
      kind: "service",
      label: "Scan queries",
      summary: "React Query options that poll while the Scan is live and stop after.",
      source: `${W}modules/scan/hooks/scan-queries.ts:38`,
      steps: [
        {
          n: 3,
          text: "Polls the Scan every 5 s while queued or running.",
          source: `${W}modules/scan/hooks/scan-queries.ts:42`,
        },
        { n: 4, text: "Polls the findings every 5 s while live.", source: `${W}modules/scan/hooks/scan-queries.ts:67` },
        { n: 5, text: "Polls the trace every 5 s while live.", source: `${W}modules/scan/hooks/use-scan-trace.ts:21` },
      ],
    },
    {
      id: "server-fns",
      kind: "service",
      label: "Scan server fns",
      summary: "Dashboard server functions that call the Engine with the session.",
      source: `${W}modules/scan/server/scans.ts:46`,
      steps: [
        {
          n: 6,
          text: "Calls the Engine routes for the Scan, trace, findings and files.",
          source: `${W}modules/scan/server/scans.ts:46`,
        },
        {
          n: 13,
          text: "For an older Scan with no finding rows, reads findings.json.",
          source: `${W}modules/scan/server/scans.ts:101`,
        },
      ],
    },
    {
      id: "cli-follow",
      kind: "page",
      label: "elise scan (follow)",
      summary: "The CLI waits for the Scan it started and prints the outcome.",
      source: `${R}cli/src/scan.rs:70`,
      steps: [
        {
          n: 7,
          text: "Calls GET /scans/:scanId until the status is over or the timeout passes.",
          source: `${R}core/src/scan_start.rs:209`,
        },
        {
          n: 15,
          text: "Prints status, cost and a Partial note, and sets the exit code.",
          source: `${R}cli/src/scan.rs:461`,
        },
      ],
    },
    {
      id: "detail-ep",
      kind: "endpoint",
      label: "Scan detail",
      method: "GET",
      path: "/scans/:scanId",
      summary: "Answers one Scan's status, step, usage and summary.",
      source: `${E}scans/api/detail-scan.ts:13`,
      steps: [
        { n: 8, text: "Reads the Scan for the account.", source: `${E}scans/handlers/detail-scan-svc.ts:13` },
        {
          n: 9,
          text: 'Answers 404 "Scan not found".',
          error: true,
          source: `${E}scans/handlers/detail-scan-svc.ts:16`,
        },
      ],
    },
    {
      id: "trace-ep",
      kind: "endpoint",
      label: "Scan trace",
      method: "GET",
      path: "/scans/:scanId/trace",
      summary: "Answers the trace lines the Runner sent.",
      source: `${E}scan-trace/api/read-trace.ts:12`,
      steps: [
        {
          n: 10,
          text: "Answers 404 when the Scan is not the account's.",
          error: true,
          source: `${E}scan-trace/handlers/read-trace-svc.ts:15`,
        },
      ],
    },
    {
      id: "findings-ep",
      kind: "endpoint",
      label: "Findings",
      method: "GET",
      path: "/findings",
      summary: "Answers the findings of a Scan, a page at a time.",
      source: `${E}findings/api/findings.ts:16`,
      steps: [
        {
          n: 11,
          text: "Answers 400 for a bad query; pages with a cursor.",
          error: true,
          source: `${E}findings/api/findings.ts:20`,
        },
      ],
    },
    {
      id: "file-ep",
      kind: "endpoint",
      label: "Scan file",
      method: "GET",
      path: "/scans/:scanId/files/:file",
      summary: "Streams one report file from R2, opened with the account key.",
      source: `${E}scans/api/read-scan-file.ts:13`,
      steps: [
        {
          n: 12,
          text: "Answers 404 when the file is unknown or no longer stored.",
          error: true,
          source: `${E}scans/handlers/read-scan-file-svc.ts:20`,
        },
      ],
    },
    {
      id: "neon",
      kind: "data",
      label: "Scan tables",
      summary: "Neon rows for Scans, findings and the trace.",
      source: "packages/db-elise",
    },
    { id: "r2", kind: "data", label: "R2 reports", summary: "The sealed report files.", source: `${E}scan-store` },
  ],
  edges: [
    edge("scan-route", "scan-detail", "scanId"),
    edge("scan-detail", "queries", "useSuspenseQuery"),
    edge("queries", "server-fns", "fetch"),
    edge("server-fns", "detail-ep", "session"),
    edge("server-fns", "trace-ep", "session"),
    edge("server-fns", "findings-ep", "scan filter"),
    edge("server-fns", "file-ep", "REPORT.md"),
    edge("cli-follow", "detail-ep", "CLI sign-in"),
    edge("detail-ep", "neon", "scan row"),
    edge("trace-ep", "neon", "trace rows"),
    edge("findings-ep", "neon", "finding rows"),
    edge("file-ep", "r2", "sealed file"),
    edge("file-ep", "neon", "file row"),
  ],
};

// ---------------------------------------------------------------- 6. stop / resume
graphs["stop-resume"] = {
  title: "Scan 6: Stop or resume",
  summary:
    "Stop marks a live Scan stopped and cancels its job; the Runner sees it on its next watch and stops. Resume queues a new Scan on the same Runner that continues the earlier work folder after its last finished Phase.",
  nodes: [
    {
      id: "stop-btn",
      kind: "component",
      label: "Stop button",
      summary: "Asks the Engine to stop a live Scan.",
      source: `${W}modules/scan/components/scan-stop-button.tsx:36`,
      steps: [
        {
          n: 1,
          text: "Person clicks Stop; the button calls the stop server fn.",
          source: `${W}modules/scan/server/scans.ts:60`,
        },
        {
          n: 8,
          text: "On success, refreshes the Scan.",
          source: `${W}modules/scan/components/scan-stop-button.tsx:38`,
        },
      ],
    },
    {
      id: "stop-ep",
      kind: "endpoint",
      label: "Stop a Scan",
      method: "POST",
      path: "/scans/:scanId/stop",
      summary: "Ends a live Scan for the account.",
      source: `${E}scans/api/stop-scan.ts:14`,
      steps: [
        { n: 2, text: "Validates the header and the Scan id.", source: `${E}scans/api/stop-scan.ts:17` },
        { n: 7, text: "Answers the stopped Scan.", source: `${E}scans/api/stop-scan.ts:37` },
      ],
    },
    {
      id: "stop-svc",
      kind: "service",
      label: "stopScanSvc",
      summary: "Marks the Scan stopped and clears the way for the Runner to notice.",
      source: `${E}scans/handlers/stop-scan-svc.ts:9`,
      steps: [
        {
          n: 3,
          text: "Marks the Scan stopped, deletes its findings, cancels the open job.",
          source: `${E}scan-ledger/queries/scan-ledger-queries.ts:532`,
        },
        {
          n: 4,
          text: 'Answers 404 "Scan not found".',
          error: true,
          source: `${E}scan-ledger/queries/scan-ledger-queries.ts:567`,
        },
        {
          n: 5,
          text: 'Answers 409 "This Scan already ended".',
          error: true,
          source: `${E}scan-ledger/queries/scan-ledger-queries.ts:568`,
        },
        {
          n: 6,
          text: "Marks the job taken in the Runner's mailbox.",
          source: `${E}scans/handlers/stop-scan-svc.ts:21`,
        },
      ],
    },
    {
      id: "watch",
      kind: "service",
      label: "watch_job (Runner)",
      summary: "The Runner's check of its job every poll.",
      source: `${R}core/src/scan/job.rs:213`,
      steps: [
        {
          n: 9,
          text: 'Reads state "cancelled" from GET /runners/jobs/:scanId.',
          source: `${R}core/src/scan/job.rs:206`,
        },
        {
          n: 10,
          text: "Stops the run, sends only the money spent, keeps the work folder.",
          source: `${R}core/src/scan/job.rs:285`,
          details: "The Engine keeps the spend as `spendOnly` (see **keep.html**).",
        },
      ],
    },
    {
      id: "resume-btn",
      kind: "component",
      label: "Resume button",
      summary: "Asks the Engine to continue a Scan that stopped or failed.",
      source: `${W}modules/scan/components/scan-resume-button.tsx:22`,
      steps: [
        {
          n: 11,
          text: "Person clicks Resume; the button calls the resume server fn.",
          source: `${W}modules/scan/server/scans.ts:66`,
        },
        {
          n: 20,
          text: "On success, opens the new Scan's page.",
          source: `${W}modules/scan/components/scan-resume-button.tsx:24`,
        },
      ],
    },
    {
      id: "resume-ep",
      kind: "endpoint",
      label: "Resume a Scan",
      method: "POST",
      path: "/scans/:scanId/resume",
      summary: "Queues a new Scan that continues an earlier one.",
      source: `${E}scans/api/resume-scan.ts:12`,
      steps: [
        { n: 12, text: "Validates the header and the Scan id.", source: `${E}scans/api/resume-scan.ts:15` },
        { n: 19, text: "Answers 201 with the new Scan, queued.", source: `${E}scans/api/resume-scan.ts:23` },
      ],
    },
    {
      id: "resume-svc",
      kind: "service",
      label: "submitResumeSvc",
      summary: "Checks that the Scan can be resumed, then queues a new one on the same Runner.",
      source: `${E}scans/handlers/resume-scan-svc.ts:26`,
      steps: [
        {
          n: 13,
          text: "Answers 404 when the Scan is not found.",
          error: true,
          source: `${E}scans/handlers/resume-scan-svc.ts:39`,
        },
        {
          n: 14,
          text: "Answers 409 or 400 when the Scan cannot be resumed.",
          error: true,
          source: `${E}scans/handlers/resume-scan-svc.ts:40`,
        },
        {
          n: 15,
          text: "Answers 400 when the job options cannot be read or the Runner is gone.",
          error: true,
          source: `${E}scans/handlers/resume-scan-svc.ts:43`,
        },
        {
          n: 16,
          text: "Queues and starts a new Scan with the same settings and resumesScanId.",
          source: `${E}scans/handlers/resume-scan-svc.ts:52`,
          details: "Same rules and Workflow as **start.html**.",
        },
      ],
    },
    {
      id: "neon",
      kind: "data",
      label: "Scan tables",
      summary: "Neon rows for Scans and Runner jobs.",
      source: "packages/db-elise",
    },
    {
      id: "mailbox",
      kind: "data",
      label: "Runner mailbox",
      summary: "The Runner's job notes.",
      source: `${E}runners/lib/runner-mailbox-object.ts:7`,
    },
    {
      id: "runner-resume",
      kind: "service",
      label: "execute_resume (Runner)",
      summary: "Continues the earlier Scan's work folder after its last finished Phase.",
      source: `${R}core/src/scan/resume.rs:236`,
      steps: [
        {
          n: 17,
          text: "Takes over the earlier folder and renames its checkpoint.",
          source: `${R}core/src/scan/resume.rs:245`,
        },
        {
          n: 18,
          text: "Fails when the folder cannot be taken over, and puts it back.",
          error: true,
          source: `${R}core/src/scan/resume.rs:251`,
        },
      ],
    },
  ],
  edges: [
    edge("stop-btn", "stop-ep", "POST"),
    edge("stop-ep", "stop-svc", "handled by", "link"),
    edge("stop-svc", "neon", "stopped + job cancelled"),
    edge("stop-svc", "mailbox", "taken(scanId)"),
    edge("watch", "neon", "job state (via GET /runners/jobs/:scanId)"),
    edge("resume-btn", "resume-ep", "POST"),
    edge("resume-ep", "resume-svc", "handled by", "link"),
    edge("resume-svc", "neon", "new queued Scan"),
    edge("resume-svc", "mailbox", "job note (Workflow)"),
    edge("runner-resume", "neon", "claims the resume job"),
  ],
};

fs.mkdirSync(out, { recursive: true });
for (const [name, g] of Object.entries(graphs))
  fs.writeFileSync(path.join(out, `${name}.json`), JSON.stringify(g, null, 2));
console.log(Object.keys(graphs).join(" "));
