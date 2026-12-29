# EliseLAB Engine API Glossary

The words used by the scan service: a Worker that clones a public GitHub repo into a sandbox, runs an AI security review, and keeps the report. Use these words in route text, tickets and lessons.

## Parts

**Scan**:
One run that clones a repo, has the agent read it, and saves a report. An ordinary Scan audits the code to find problems. A Fix check only verifies known ones.
_Avoid_: Job, task, run (when you mean the whole thing)

**Scan ID**:
A random UUID that names one scan and its sandbox, and is the folder name in the R2 bucket.
_Avoid_: Job ID, request ID

**Worker**:
The Cloudflare program in `src/index.ts` that receives HTTP requests and starts scans.
_Avoid_: Server, backend, API

**Sandbox**:
One Durable Object plus the container it starts, used for exactly one scan (class `FullScanSandbox`).
_Avoid_: VM, box

**Durable Object**:
A named Cloudflare object with its own storage that controls the container for one scan.
_Avoid_: Actor, session

**Container**:
A Linux machine that starts from the image and runs the agent.
_Avoid_: Docker, VM, pod

**Image**:
The frozen file system a container starts from, built from the Dockerfile.
_Avoid_: Docker image (say "image"), snapshot

**Instance type**:
The size of a container: vCPU, memory, and disk. We use `standard-1`.
_Avoid_: Plan, tier

**R2 bucket**:
The Cloudflare storage that holds each scan's saved files.
_Avoid_: Database, S3

## The agent

**Agent**:
The coding agent program that reads the repo during a Scan: inside the container in our cloud, and on the person's computer for an Agent run of a Runner. Today it is Claude Code; the aim is that a Runner starts whichever coding agent program the person already uses, on that person's own login. The Agent is the program, not the company whose model it calls.
_Avoid_: Bot, AI, engine (that is the Worker), provider (that is where the code comes from)

**Coding agent**:
An AI program a person works in on their own code, which drives the Elise CLI for them: it starts a Scan, reports the Findings, and may fix the code. It does not decide about risk; the person does.
_Avoid_: Agent (that is the one inside a Scan), bot, assistant

**Skill**:
A folder of written instructions the agent follows. We have one, `full`. Every new Scan runs it, a Runner Scan included, whatever the request sent, and does the same work of it (see Profile). `lite` was the first Skill and is gone from the code (#141, #178); it stays only as a value, with its display name, in old rows. Nothing starts, records or writes the History for a Scan of it.
_Avoid_: Prompt, plugin

**Profile**:
The amount of work a Scan was asked for. Every new Scan is `standard`. `quick` and `deep` exist only as labels on old Scans. People never choose one: a request that names `quick` or `deep` is refused, and one that names `standard`, as released CLIs do, is accepted (ADR 0039).
_Avoid_: Tier, level, Effort (how hard the agent thinks), Skill

**Effort**:
How hard the Agent thinks. Every new Scan uses `high`, and a request that names another is refused. An old Scan keeps the one it ran with. A Runner refuses a model that cannot run at `high` before the first Agent run.
_Avoid_: Profile (how much work), quality, depth

**Step**:
Where a running Scan is: `cloning`, `auditing` or `saving`. It is null when the Scan has not started or has ended. A full Scan is in the `auditing` Step through all four of its Phases: a Phase is a part of the audit, never a Step.
_Avoid_: Phase (a Phase is one of recon, hunt, check or report)

**Trace**:
The ordered list of Trace entries of one Scan, kept for as long as the Scan. It tells a person what kind of work the agent is doing, never what it read or wrote.
_Avoid_: Activity (the dashboard uses that for the per-day Scan count), log, event stream

**Trace entry**:
One line of a Trace: a label such as Reasoning, Reading files, Searching, Running a command or Writing, or the start or end of a Phase. Consecutive entries of one Phase with the same label merge into one with a count and a time span; entries of Phases that overlap do not merge with each other. It holds no text, path, pattern, command or tool result from the agent. A Trace entry is never a Step, and a Phase is never a Trace entry.
_Avoid_: Event, log line

**Telemetry trace**:
The timed record of one request through the engine, made of spans and sent to a tracing backend (spec #917). Each request gets one, with a root span named after its route pattern; a valid incoming `traceparent` continues the caller's trace. It holds names, timings and codes, never customer data. "Trace" and "Trace entry" keep their Scan meaning (ADR 0009): say "telemetry trace" for this one.
_Avoid_: Trace (that is the Scan's list of Trace entries), log

**Span**:
One timed step inside a telemetry trace, such as a request, a database call or a Workflow step. It has a name, a start and end, a parent and a few attributes. It is never a Step, a Phase or a Trace entry.
_Avoid_: Step, Trace entry

**Phase**:
One of the four runs of a full Scan, in order: `recon`, `hunt`, `check` and `report`. In the cloud each is a Detached run; on a Runner a Phase has any number of Agent runs that the app starts, and `report` has none (ADR 0028). A Runner Scan has Phases when its job carries Phase prompts (`phasePrompts`); from Runner 0.13.0 the app writes its own prompts and ignores their text. They share the one Pool, of which `hunt` leaves 30% for `check`. Each has its own time slot (10, 45, 25 and 10 minutes). Runner 0.12.1 and older run each Phase as one run on the engine's prompt, with one repair run, in a 5-minute slot of its own, when the validators fail after `check`. Only a full Scan has Phases; a lite Scan is one run, and so is a Runner Scan whose job carries no Phase prompts (an older engine). ADR 0006 holds the rules.
_Avoid_: Step (that is cloning, auditing or saving), stage

**Agent run**:
One start of the Agent by a Runner, from its prompt to its answer. It belongs to one Phase, spends from the Pool and reports its own cost.
_Avoid_: Phase (a part of the Scan, not one start of the Agent), session, worker

**Scan phases**:
The engine module (`src/modules/scan-phases`) that owns what a Phase is: the Phase order, the Phase prompts, the Phase files in the container and the reading of the agent's usage report. The Runner job, the cloud Sandbox and the Workflow take them from it. The Sandbox module keeps the container, the outbound guard and the meter.
_Avoid_: putting Phase code in the Sandbox module (a Runner Scan has Phases and no Sandbox)

**Scan lifecycle**:
The engine module (`src/modules/scan-lifecycle`) that says which Scan states are live (queued and running), when a live Scan is Stalled, and what an Ended Scan may still have written: only what it spent. The ledger, the results and the routes ask it instead of listing states themselves. ADR 0021 holds the rules.
_Avoid_: listing `queued` and `running` by hand in a query or a check

**Repo index**:
The list of a Repo's files, with the size and line count of each, that a Runner makes from its clone before `recon`, so the agent reads one file instead of listing folders. A very large Repo gets one line per folder instead. With scope paths, each file says whether it is inside them. It never holds a file from outside the clone, and it is not a Scan file. An older Runner makes none, and `recon` then works without it.
_Avoid_: Map (that is `architecture.md`), file list, manifest

**Hunt pack**:
The text of the files one hunter group starts from, put in one file by a Runner before `hunt`, so a hunter reads its group's code in one turn and opens other files only to follow a call. It holds whole files up to a line limit, only inside the scope, and lists the rest by path. A file in a pack counts as reviewed only when the hunter says it judged it. It is not a Scan file, and an older Runner makes none.
_Avoid_: Bundle (an Archive is a zip), context, snapshot

**More to check block**:
An extra checklist in the Skill's list of attack classes, with the words that select it. A Runner adds one to a hunter group's Hunt pack when that group's code uses enough of its words. It is never the attack class of a Coverage unit, and it makes no unit of its own.
_Avoid_: Attack class, companion class

**Route list**:
The routes a Runner finds in a Repo's code for Hono, Express, Next.js and TanStack Start (server routes and server functions), only inside the scope. It is a floor for `recon`: each route is in the agent's map or left out with a reason, and the Runner adds the others to the map, so each gets Coverage units. The new flow makes it, behind the Runner setting. It is not a Scan file, and a Repo of another framework has none.
_Avoid_: Map (that is `architecture.md`), sitemap, endpoint inventory

**Runner**:
A program on a person's computer (`apps/elise-runner-cli`) that claims a Scan and runs it there: it clones the repo (or unpacks the Archive of an Upload app, which only a Runner that reports it can read), runs `claude` on the person's own login under its own permission rules, and sends back what the agent wrote. It is the Elise CLI's `elise run`, a command line for a laptop, a server or a terminal, on macOS, Linux and Windows x64, and a computer has one Runner. It shows in the Runners list and is picked in the dashboard. A Runner gets its Runner token one of three ways: a Runner login (the Elise CLI's `elise login`, approved on the dashboard), a pairing code (`pair <code>`), or `ELISE_RUNNER_TOKEN` set from outside, for CI and containers. A Runner Scan takes no credit. It has no server meter: the Runner holds the Pool itself, through the agent's own `--max-budget-usd`. ADR 0006 holds the rules.
_Avoid_: Worker (that is the Cloudflare Worker), agent (that is the program it starts)

**Paired Runner**:
A Runner that holds a Runner token for an Account. Says nothing about whether the program runs.

**Runner owner**:
The person who approved a Runner's login or pairing. Only the owner can start a Scan on that Runner, from the dashboard or the Elise CLI, whatever their Role.
_Avoid_: creator, admin of a Runner

**Connected Runner**:
A Paired Runner that is running: it has asked Elise for work in the last 5 minutes. Logging in or pairing alone does not make it Connected. In the code and the contract, `connected` (a Runner's state, the connected Runner list) means Paired, not this.

**Runner mailbox**:
One Runner's own small store, outside the database: a Durable Object found by the hash of the Runner token (`AppDeps.runnerMailbox`; the rules are in `runnerMailboxOn`, which the in-memory fake runs too). It keeps when the Runner was last seen, saved at most once a minute, and the Runners list reads that time from it; `tenant_runners.last_seen_at` is no longer written and shows only until the mailbox has a time. Removing or disconnecting a Runner closes its mailbox first, and a closed mailbox keeps nothing. It also holds the **note** that a Scan may wait: queuing a Runner job puts one (`tellRunnerSvc`), and so does a job that goes back to the queue. A claim with no note is answered "nothing" by the mailbox alone; one with a note goes to the database, which checks the Runner token, and marks the note read when it finds nothing. A mailbox with no state, a closed one and one that cannot be read count as having a note, and so do other job sources than the last read had. Adding a note is tried 3 times, then the queued job fails with `RUNNER_JOB_NOT_TOLD` and so does its Scan. A Scan that waits for its Runner asks here too: the note names the Scan, a claim that takes the job removes the name, and while the name is there the Workflow neither reads the database nor sends a heartbeat (`stillQueued`). It reads the database again once the name is gone, the mailbox cannot be read or `RUNNER_JOB_QUEUE_TIMEOUT_MS` has passed, so a Scan nobody picks up fails there as before. The mailbox keeps the newest 20 names. ADR 0030 holds the reason.
_Avoid_: queue (that is the email queue), inbox

**Elise CLI**:
The command-line program `elise` (`apps/elise-runner-cli`), for people and for agents. Its `run` mode runs Scans. With `--json` every command prints one object with a `schemaVersion` on standard output and prose on standard error, `run --json` prints one event per line, and it never prompts when no terminal is attached or with `--no-input`. Its `--json` output, its events and its exit codes are a contract that agents rely on, so they change only by addition. ADR 0017 holds the rule.
_Avoid_: elise-runner (the old command name), desktop app (it was deleted)

**CLI access**:
What a person lets one Elise CLI do for them in one Account: a scope of `read` (list and read), `start` (read, plus start, stop and resume a Scan, add repos and Branches, upload and delete Archives) or `admin` (`start`, plus managing repos, Projects, the budget, the Anthropic key and the Signals settings; given only to a person whose Role holds all those Powers, and never preselected). It is its own credential, an `elc_` token the approval on the dashboard's `/device` page hands the CLI once, stored hashed and tied to one person and one Account. Whether it **may record decisions** (set or change a decision on a Finding, dismiss a Signal) is a separate choice at that approval, off by default and offered only with `start` or `admin`. Without it Elise refuses and says to record it in the dashboard; Comments still work. CLI access approved before the choice existed kept it. It works only on the repos, projects, Scans, findings, files, usage and current-user routes, acts as that person so their Role limits it (a Watcher gets `read` at most), and an admin can revoke it from the Runners area, where it is listed with who approved it and when. It can also revoke itself, at any scope and never another: a computer holds one at a time, so a new `elise login` that stores one revokes the one it held, and `elise unpair` revokes it. One given through `ELISE_TOKEN` is never revoked by the CLI. It is not behind the two-factor gate, because it is created from an approval by a signed-in member. ADR 0019 holds the reason, as an exception to ADR 0007.
_Avoid_: token (that is the Runner token), API key, session (a CLI never holds a person's session)

**Start channel**:
How a Scan was started: from the dashboard, through a CLI access, or by a pull request (`scans.start_channel`: `dashboard`, `cli`, `pull_request`). It says nothing about whether a person or their Coding agent ran the CLI, because a Coding agent uses the person's own CLI access. A Scan started through a CLI access also keeps which one (`scans.cli_access_id`). A Scan started before Elise kept it, or by the shared API token with no person, has no Start channel: not known. The engine takes it from the caller it checked, never from a request.
_Avoid_: source (where the code comes from), origin

**Starter**:
The Person who started a Scan (`scans.started_by`). A Scan that a push to a pull request started has none, and a member who presses start on the pull request page is the Starter of that Scan. A Resume and a Fix check carry the member who started them, never the first Scan's Starter. Not the Runner owner, although for a Runner Scan started by a person they are the same.
_Avoid_: creator, author, owner

**Runner login**:
How a Runner is connected from the terminal with no code to copy: `elise login` starts a login with the engine (`POST /runners/login/start`), which returns a user code, a link to the dashboard's `/device` page and a device code. A signed-in member opens the link, sees the computer's name, OS, CPU, version and the IP that asked, picks an Account and a Runner name, and approves or denies. The Runner checks (`/runners/login/check`) until it is approved, then collects its own Runner token, once. It never holds a person's session. The user code and the device code are stored as hashes, both work once and both expire after 10 minutes (`RUNNER_LOGIN_TTL_MS`). A check sooner than the interval (5 seconds) is answered `slow_down` and lengthens the interval it must keep, as RFC 8628 says. Starts are limited per IP and in total. A login is in one state: `pending`, `approved`, `denied` or `collected`, and an expired one is read as `expired`. Approving writes an Audit trail entry and the Runners list shows who added the Runner. `pair <code>` and `ELISE_RUNNER_TOKEN` stay for CI and containers. ADR 0007 holds the reason.
_Avoid_: device login (a login of a person from a device is a different thing, and is not built), session (a Runner never gets one)

**Getting started**:
The checklist that takes an Account from no Runner to its first Report, made of setup tasks: install the Runner, log it in, check git access (private repos only), start the Runner (done once any of the Account's Runners has asked for work), run a first Scan, read the Report. Its progress comes from the Account's own Runners and Scans, so it is the same for every member, and it is done once the Account has a Report.
_Avoid_: onboarding, tutorial, steps (a Step is the agent's)

**Stopped Scan**:
A Scan a person ended on purpose before it finished, from the dashboard: by stopping it, or by removing the Runner that runs it. It is not a failure and not a Partial Scan: it keeps no Report and no findings, weighs 0 in a Verdict and adds nothing to a Branch. A cloud Scan is charged what was metered up to the stop; a Runner Scan takes no credit.
_Avoid_: Cancelled Scan, aborted Scan, killed Scan

**Ended Scan**:
A Scan that succeeded, failed or was stopped. The first of these it reaches is the one it keeps: its status, step and Findings never change again, and only what it spent may still be written. Results that arrive after a Scan has ended are dropped.
_Avoid_: Finished Scan (a failed or stopped Scan did not finish), closed Scan

**Stalled Scan**:
A queued or running Scan that has shown no sign of life for the stall window. It no longer counts as active, and the next request for its Repo ends it as failed. If its run was in fact still alive, the results it sends later are dropped, because it is an Ended Scan.
_Avoid_: Expired Scan, dead Scan, timed-out Scan

**Resumed Scan**:
A new Runner Scan that carries on from the kept work folder of an earlier Runner Scan that failed, was stopped by the Runner, or was a Stopped Scan, instead of starting from the clone. It is its own Scan with its own Scan ID, and it points at the Scan it resumes; the earlier Scan stays as it ended. It runs on the same Runner that ran the earlier one, on the same commit, and spends from the Pool left after what the earlier Scan already spent. A Scan that ended because the Pool was spent cannot be resumed, and neither can a `quick` or `deep` Scan: the person starts a new one.
_Avoid_: Retry (that starts over), restart, continued Scan

**Partial Scan**:
A Scan that ran out of money while the Skill could still write its files, so it ended with a Report that starts `PARTIAL: money ran out;` and a findings file, both naming the units it did not cover. A Runner Scan whose Phase the Budget cap or its time slot stopped is partial too: the Runner sends the earlier Phases' files with a Report that starts `PARTIAL: money ran out;` or `PARTIAL: a phase ran out of time;`. Money and time set the flag: a Scan is partial when the Report's first line is one of those two lines, a ledger unit holds `money_exhausted`, or `run-metadata.json` says `incomplete_reason: "money_exhausted"`. A Scan stopped on time counts the same way in the Verdict as one stopped on money: weight 0, findings still open. Any other first line that starts with `PARTIAL:` (the agent could not verify something, say) does not make a Partial Scan, on a Runner or in the cloud. It is charged only what was metered. It is not a failed Scan. It weighs 0 in a Verdict (whatever its Profile), and its findings still count as open. It is not given a Profile check, so it stores no `profile_met` (null), apart from the `partial` flag, which says that money ran out or a Phase ran out of time. A Scan that spends its whole Budget cap with no Report fails instead.
_Avoid_: Incomplete, failed Scan

**Profile check**:
What the engine says a succeeded Runner Scan did: `met` (the `standard` work) or `unmet` (less than that). `lesser` (the work of a smaller Profile, which is named) exists only on old rows. It is a pure function of the files the agent wrote (`coverage-ledger.json`, `run-metadata.json`, `findings.json`), `checkRunnerProfile`, and reads the one table in the `scan-records` constants (`SCAN_RECORDS_PROFILE_CHECK_ROWS`: each row names its requirement, file and field). Each row is tagged with a Profile, and `standard` requires its own rows and the `quick` ones. The files are the agent's own account: the check measures what the agent says it did, and no file proves a sub-agent was fresh. A ledger the agent could not have written honestly (a verifier recorded on a unit with no wave or no owner, an attempt out of order, a critic pass after a wave that never ran) is `unmet`. A Partial Scan (money ran out) is not checked, and a cloud Scan is not checked. The result is stored as `profile_met` on the Scan row, set with the findings of a succeeded Runner Scan (a Scan whose params carry a `runnerId`): `met` stores `standard`, `unmet` stores `none`, and a Scan that was not checked (a cloud Scan, a Partial Scan, a Scan that did not succeed, an old row) stores null, which reads as today. It is plain text, not a database enum, and the Scan's response carries it as `profileMet`. A ledger unit still `planned` or `in_progress` (row `no-unit-unfinished`) fails the check, with or without Findings: the dashboard and the CLI then say the search was not complete and never show the Scan as clean. A verification shortfall is `run_status: "incomplete"` with `incomplete_reason: "verification_unavailable"`, which fails the Profile check (never `money_exhausted`, never a `PARTIAL:` line). Rows that need a fact only the edited Skill records (`critic_passes` and `final_verifiers` in `run-metadata.json`) are not shown by a Scan from an app built before that change, which therefore reads `unmet` for that reason, until the Runner is rebuilt. Left out of the table, because no file shows them: that each of the Skill's six phases ran, an independent second pass over units covered in a prior run (a Runner Scan has no prior run), and that a sub-agent was a fresh one. "Coverage" is not the word for this check: on a Scan's page it labels the Profile, and the coverage ledger is a list of units.
_Avoid_: Coverage check, coverage

**Coverage unit**:
One reviewable piece of a repo in a Scan's coverage ledger, such as one route and one kind of attack. It moves from planned to covered, candidate, blocked or deferred as the Scan works on it.
_Avoid_: Task, item, entry

**Candidate unit**:
A Coverage unit where an agent found a possible problem that is not yet verified. It is not a Finding until the check Phase decides it.
_Avoid_: Candidate finding, draft finding

**Early lead**:
A place in the code that a short Agent run names as a likely problem while `recon` still maps the Repo: a file, a line, a class and one sentence. It goes straight to its Independent check, and nobody sees it unless that check confirms it. When no hunted Coverage unit covers its file, the Runner adds one for it.
_Avoid_: Lead (alone, that is a Finding that needs validation), First look, candidate

**Owner**:
The agent a Coverage unit is assigned to; for a hunted unit, the hunter. A verifier does not take a unit over: it adds a check and the Owner stays. A prior record carried into a new Scan is the one case where its verifier becomes the Owner.
_Avoid_: Assignee, author

**Independent check**:
A check on a Candidate unit by an agent other than its Owner. The Profile check needs one on every Candidate unit.
_Avoid_: Second opinion, review

**Full worker**:
The only path a Scan takes, since each runs the `full` Skill: its own Workflow, its own Sandbox class and its own Image, inside the Worker. It has limits of its own. Every Scan on it has a Profile, records its findings with the Scan and writes no History. ADR 0006 holds the decisions.
_Avoid_: Full server, second Worker (it is one Worker with two paths)

**Usage**:
What a Scan spent: tokens, a cost estimate, turns and duration. The Agent reports it when it ends; a Scan that fails after the Agent started keeps it.

**Scan file**:
A file a Scan saved. Its bytes are in R2; its row in `scan_files` (Neon) holds the name, size and R2 key.

**File**:
An entry in the Account's Files list (`GET /files`): one of the written Scan files (`REPORT.md`, `FINDINGS-DETAIL.md`, `NEEDS-VALIDATION.md`) with the Repo, Branch and Scan it came from. The machine-readable Scan files are not listed there.
_Avoid_: Document, upload (no one uploads a File; the zips of an Upload app are Archives)

**Report**:
The `REPORT.md` file the agent writes for people to read.
_Avoid_: Output, result

**Repo**:
One source of code an Account scans, kept once per Account (`scan_repos`) however its address was typed. It is known by Provider, host and path, so a GitLab `acme/app` is never the GitHub `acme/app`: the path is lowercase, without `.git` or a trailing slash, and the host is lowercase (`github.com` for GitHub, none for an Upload app). It can be added without a Scan. Its Scans, Branches and decisions hang off it. An Account has one active Scan per Repo and at most 200 Repos, an Upload app included. A Repo belongs to at most one Project.
_Avoid_: target

**Project**:
A named set of Repos in one Account, kept together so they can be reviewed together. A Repo is in at most one Project, or in none. A Project grants nothing and scans nothing: Powers still come from a Role, and a Scan is still started per Repo. It shows the sum of its Repos' open findings, per severity, and the latest Scan. Names are unique per Account, ignoring case. Deleting a Project leaves its Repos ungrouped and deletes none of them. Not a Group, which is a set of people. Each Repo in a Project can carry a role such as `frontend` or `api`, which a Cross-check reads.
_Avoid_: Group (people only), folder, workspace, link

**Cross-check**:
A step that reads the open Findings of the Repos in one Project against each other, on a Runner with all those Repos checked out on the person's computer. For each Finding that depends on a control in another Repo, it gives a verdict: `confirmed` (the control is missing), `mitigated` (the control exists) or `unverified`. A verdict other than `unverified` cites a file and a line in the other Repo, and one with no citation is stored as `unverified`. It is a hint, like a Signal: it never changes a Finding, a decision, the Verdict or what a Scan reports, and a person records any decision. Limited to Repos of one Account.
_Avoid_: Link, merge, second Scan

**Removed Repo**:
A Repo a person took off the list. Its History stays, but it is not in the Repo list, the findings across Repos, the overview's Repo count and findings tiles, the Verdict or the Signals, and it does not take one of the 200 places. Its Scans still show on the Scans page and in the overview's Scan counts. Only an admin removes one, and not while a Scan of it is queued or running. Adding it again, or a Scan of it, brings it back with its History, if the Account has a free place.
_Avoid_: Deleted Repo, soft delete, archived Repo

**Provider**:
Where the code of a Scan comes from: `github`, `gitlab`, `gitlab-sh`, `tanstack` (shown as **TanStack Source**, `https://source.tanstack.com/@owner/name`, cloned with the login that `src auth setup-git` gives git) or `upload`. The user picks it first, and each Provider is its own flow with its own address or file rules, contract schemas and dashboard screens. Core knows only the `SourceProvider` port and one registry, and lint fails when core reads a Provider's folder or one Provider reads another. A request with no `provider` means `github`. On a Runner the clone happens on the user's computer with their own git login, so EliseLAB stores no token for any Provider. `gitlab-sh` takes only hosts the user listed in their own Runner settings: a host that only the job names is refused. ADR 0008 (git providers) holds the rules.
_Avoid_: Source (too loose), host (that is the server inside an address)

**Git login**:
The credentials the git on a Runner's computer already holds for a host (a credential helper, the keychain, or a token the person sets for a Runner with no keychain). A Runner clones with it, so a private repo or a locked GitLab server works when the person's own git can read it. EliseLAB never sees or stores it. A public repo needs none, though a saved login that the host rejects can still fail a public clone.
_Avoid_: Connection, token (that is the Runner token)

**Upload app**:
A named app whose code comes from zips the user uploaded, not from a git host: a Repo with Provider `upload`, the name as its path, no host and one hidden Branch named `upload`. The name is unique inside an Account and can be changed with `elise archives rename`. All its zips are versions of the same code and share one History, with the Archive's content hash standing in for the commit.
_Avoid_: upload (as a noun for the zip: that is an Archive)

**Archive**:
One stored zip of an Upload app: an ID, a label, its R2 key under the Account, size, content hash and upload time. A Scan of an Upload app reads one Archive, chosen by ID, and a link row records which. An Archive can be scanned many times or never. Limits: 50 MB zipped, 250 MB unpacked, 20,000 files, 20 path levels, 20 per app and 500 MB per Account. One no Scan has read is deleted 30 days after upload. Removing an Archive or an app deletes its files and rows, and past Scans stay in the History with a note that the file is gone. The server serves the zip only to the Runner that claimed that job.
_Avoid_: Upload (the act), bundle, snapshot

**Branch**:
A line of code of a Repo (`scan_repo_branches`). It is known by its exact name, and case counts, so `main` typed and `main` read from GitHub are one Branch. A Repo tracks at most 25. Any real branch becomes a Branch when a Scan of it succeeds and the Repo has a free slot, or when a person adds it. Its findings are the merge of every succeeded full Scan of the Branch, of any profile and age: one finding per fingerprint, with the words of the newest Scan that saw it, first seen at the oldest Scan and last seen at the newest. An old `lite` Scan adds nothing, because its fingerprints are made another way. A Scan never closes a problem, so one the latest Scan did not see stays open and is "not in the latest Scan" (ADR 0004). The latest Scan is the newest one with a Verdict weight: a Partial Scan, a Scan that met no profile and an older full Scan whose findings were never recorded are never the latest Scan. A Scan never reopens a problem either: one that the History closed stays closed, and a person's decision, `fixed` included, stands, even when a later Scan sees the problem again. The Repo's default branch is a pointer (`default_branch`) to the name git last reported, not a row.
_Avoid_: Ref (a ref can also be a tag or a commit)

**One-off Scan**:
A Scan that ends with no Branch: its `ref` is a tag or a commit that is not the latest of exactly one tracked Branch, the clone was on a detached HEAD, or the Repo has no free slot. It records its Findings and can count toward a Verdict, but it adds nothing to any Branch's findings, and it saves the reason (`untracked_reason`). A `ref` is fetched as a branch first (`refs/heads/NAME`), so a tag with the same name as a branch is never read by mistake. A Fix check is always one, but it records no Findings and counts toward no Verdict.

**Fix check**:
A one-off Scan that names a first Scan and verifies whether open problems of the Branch that Scan read are fixed. It looks for no new problems. Each problem is answered Fix seen, Still there or Can't tell. It closes, reopens and decides nothing: "Fix seen" is not the decision `fixed`. ADR 0004 holds the rules.
_Avoid_: Retest, rescan

**Fix seen**:
A Fix check's answer that names the code which now stops the problem: the vulnerable code deleted, or a guard at the place or elsewhere. Code that only moved is not a fix.
_Avoid_: Fixed (a person's decision), not found

**Still there**:
A Fix check's answer that the flaw remains.
_Avoid_: Found again

**Can't tell**:
A Fix check's answer for everything else, including code it could not find and a problem it did not reach.
_Avoid_: Not re-checked

**Pull request check**:
What a Runner owner turns on for one Repo of an installed TanStack Source app: a pull request starts a diff Scan on the owner's Runner, and Elise writes a status and a card on the pull request. The status can be required by a branch rule. ADR 0042 holds the rules.
_Avoid_: CI check, gate, review

**Diff Scan**:
A Scan started by a pull request, or by its Scan button, that reads the changed code with its callers and callees. It adds nothing to a Branch or History and counts toward no Verdict.
_Avoid_: Pull request scan, incremental Scan

**Introduced Finding**:
A diff Scan's Finding whose cause the pull request's diff adds, changes or removes, judged by Elise's code from the changed line numbers and the Finding's Attack path. Only introduced Findings can fail the pull request's status.
_Avoid_: New finding (a Finding can be new to Elise and not introduced)

**Untrusted author**:
The author of a pull request who has no write access to the Repo. Not built yet (#1160): the check scans every pull request from a branch of the Repo, whoever wrote it.
_Avoid_: External contributor, stranger

**History**:
What the older `lite` Scans recorded about a Branch's problems (`scan_repo_findings`), one row per fingerprint. The state is `open`, `fixed_by_code` (a Scan checked and it was gone) or `regressed` (it was fixed and came back). It is frozen: no Scan writes it any more and its rows are never changed. It is read for state only: a Branch's finding that has a History row takes its state from it, even when a later Scan saw the problem again. Any other finding is `open`. The Branch's findings, not the History, are what the pages list and count (see Branch). The "not re-checked" flag stored on its rows is no longer read.

**Prior finding**:
An unresolved problem from the History that the older `lite` Scans were handed (`prior-findings.json`, at most 50, worst first) to re-check before they hunted for new ones. Its `priorId` is its fingerprint. No Scan is given any now (#178): the step that read them and the code that judged the answer are gone. It survives in old rows: a Scan's `priors_given`, `priors_carried`, `priors_closed` and `priors_unchecked` columns, which the Verdict still reads, and the two saved files, which an old Scan still serves.

**Carried finding**:
A Finding whose fingerprint a succeeded Scan of the Repo that started earlier, on any Branch, already holds: it is stored with `origin` `carried`, the others with `new`, and a Scan's summary and its "new" badges count the two (#699). The dashboard's comparison with the previous Scan stays per Branch. Rows stored before are not corrected. In older `lite` Scans it meant a Prior finding that the agent re-checked and still saw.

**Verdict**:
The answer to "can this commit ship?": `pass`, `fail`, `needs_review` or `cannot_tell`. It belongs to one commit and is computed on each request from the Scans of that commit. `pass` means the Scans found nothing over the limit, never that the commit is safe. `fail` means proven problems are over the limit. `needs_review` means nothing proven is over the limit, but an open Finding is unproven (`needs_validation`) and a person has to check it. `cannot_tell` means the Scans cannot be trusted yet (their Verdict weight is below 1, or a Prior finding was left unchecked), and it wins over the others. Only `pass` ships.
_Avoid_: Acceptance rate, score, safe

**Verdict weight**:
How much one succeeded Scan adds to the Verdict of its commit: 1 for a Scan that met the standard work, 0 for one that didn't. Old Scans keep theirs (`VERDICT_SCAN_WEIGHTS`: `quick`, `deep` and `lite` also weigh 1). The weight is read from the Skill first, so a `lite` Scan weighs 1 whatever its Profile. A Scan with a `profile_met` weighs the profile it MET (an old `lesser` row weighs what the smaller profile weighs), and a Scan that met `none` weighs 0. A Scan with no `profile_met` (a cloud Scan, an old row) weighs the profile it asked for. A Partial Scan weighs 0 (checked before `profile_met`), and so does an older full Scan whose findings were never recorded. A Scan that met `none` is still read: it is listed in the Verdict's `scans.ids` and its findings count as open, so alone it gives `cannot_tell` with the reason `too_few_scans`, not `not_scanned`. A commit has a Verdict when its Scans weigh 1 or more (`VERDICT_MIN_SCANS`). A Scan on an opencode model (kept as `opencode:provider/model`) weighs 0 whatever it met, is still read, and is never a Branch's latest Scan: no such model has passed the benchmark. The first one that does needs "proven" stored on each Scan when it is recorded, so that no recorded Scan changes its Verdict.
_Avoid_: Points, score

**Accepted risk**:
A Finding that a signed-in `tenant_admin` or `workspace_admin` chose to ship with. It has a reason, a name in the Audit trail and an end date of at most 90 days. The Verdict lists it until the end date, and after that it blocks again. Until the end date only an admin can change it.
_Avoid_: Waiver, exception

**Finding**:
One security problem a Scan's verifier decided, with a status of `confirmed` or `needs_validation`. A `needs_validation` record names its blocker (`server_code_absent`, `db_procedure_absent` or `deployment_config`) and what is missing; the engine keeps both at the top of the Finding's `needs` text.
_Avoid_: Bug, issue, vulnerability (until a person checks it)

**Blocker**:
The missing thing that keeps a Finding at `needs_validation`, from a closed list of three: `server_code_absent`, `db_procedure_absent` and `deployment_config` (`FINDING_BLOCKER_VALUES`). Proof from the source is enough for `confirmed`, so not being able to run the code, or a sandbox that is missing, is never a blocker. The Finding names its blocker and what is missing (ADR 0040).
_Avoid_: Reason, caveat, validation gap

**Finding identity**:
The class, the file and the function that make two Findings one: the class comes from a closed list (`FINDING_CLASS_VALUES`), the file is the file of the sink, and the function is written the same way every time. Outside a function, the squashed quoted text takes the function's place. The Runner writes it and the engine keeps its keyed hash (`identity_hmac`), so a Scan's Finding that matches a held one takes its fingerprint. Anything short of an exact match stays separate; a person may still mark a `duplicate`. A record from an older Runner has none and keeps its own fingerprint. One rule, one fixture set read by both sides: `packages/contracts/fixtures/finding-identity` (ADR 0040).
_Avoid_: Fingerprint (the key a Finding is saved under; an identity match makes two fingerprints one), duplicate (a person's decision)

**Earlier decision**:
The decision a person made on an earlier Finding whose quoted code differs from this one's. The decision holds only for the code it was made on, so this Finding is open again and shows what was decided, by whom and when, and the end date of an accepted risk (`earlierDecision` on a Finding).
_Avoid_: Carried decision, inherited decision

**Attack path**:
The ordered steps through the code that lead from an entry point to the harm, kept with a Finding (`trace` in the record, `attackPath` in the response). Each step has a kind, a short label, a file and a line. The confirmed Finding marks the step where the fix goes. The finding sheet draws it as the Attack path graph: one graph that shows the steps, the harm and, for a confirmed Finding, where the fix goes. The `elise` CLI shows it in `elise finding`. It is never called a Trace, and it is not the Scan's Trace.
_Avoid_: Trace (that is the Scan's list of Trace entries), call chain, data flow

**Plain words**:
The short explanation a Scan's verifier writes into a Finding record for a reader who does not code: a summary, who could do it, what would happen, and the fix (confirmed) or what to check (`needs_validation`). The Skill's findings check refuses a record whose plain words are missing, too long or use a word from its jargon list. A Finding stored without them shows only its technical text.
_Avoid_: Summary (the Report has one), simple view

**Live finding**:
A Finding of a running Scan, shown before the Scan ends. The Scan's final Findings replace it when the Scan succeeds, and it is dropped when the Scan is stopped or fails. No one can make a decision or write a Comment on it.
_Avoid_: Candidate, draft finding, preliminary finding

**decision**:
A triage change to a Finding: its status (`open`, `fixed`, `false_positive`, `accepted_risk` or `duplicate`) and its note (`scan_finding_triage`). A `duplicate` points to another Finding of the same Branch that is not itself a duplicate, and that Finding carries the problem. It is not the Finding's own `confirmed` or `needs_validation` state, which the Scan wrote.
_Avoid_: Verdict (that answers a whole commit), status (a Finding has two)

**Signal**:
A hint about a Finding or a decision from a model other than the Scan's agent, such as "possible duplicate" or "weak reason". It is shown to people and never changes a Finding, a decision or the Verdict; a person acts on it or ignores it. Signals are off for a new Account; an admin can turn them on or off for the Account, and only people who can make decisions see them.
_Avoid_: Oracle (in security, a feature that leaks secrets), second opinion, check (the Phase and the Profile check), Jev (the model's name)

**Fold**:
How the dashboard shows a Finding with a "possible duplicate" Signal: under the older Finding it may repeat, one level deep, in the "Needs action" list only. Both stay open and both still count, until a person decides.
_Avoid_: merge, group (the engine's `/groups` are teams of people)

**Comment**:
Plain text a signed-in member wrote about a Finding (`scan_finding_comments`), at most 4,000 characters, kept with its author's Party. It belongs to the Repo and the Finding's fingerprint, so a rescan shows it again. It stays in the database and dashboard, never in the Report, a Scan file or GitHub. Writing one needs the Power `company:findings:comments:create`; the service token cannot.
_Avoid_: Note (the decision has a note), reply

**Fix prompt**:
Instructions a person copies to hand to their own coding agent, built from the Findings that still need work, in the words the Scans recorded. It carries no Comment and no decision note. It asks for a change to the code and is not a patch. Copying it records nothing: a Finding stays as it was until a person decides it, since no Scan closes one.
_Avoid_: Patch prompt, patch, Prompt alone (those are the Phase prompts of a Scan)

**Discussion**:
The thread of a Finding in the dashboard: its Comments and the decisions people made, oldest first, in a side sheet of its own that the "Discussion" button on each Finding row opens. Reading it needs the Dashboard Power (`GET /findings/comments`), so a Watcher never sees it.
_Avoid_: Chat, conversation

**Detached run**:
Starting the agent in the background with its output in files, then polling for its exit code.
_Avoid_: Async run

## Safety and cost

**Outbound handler**:
Worker code that sees every network request the container makes and decides to block it or pass it on. It also adds the credential the container never holds: the Anthropic key. Git may read only that Scan's own public repo, with no credential (the GitHub App token of ADR 0005 is retired).
_Avoid_: Proxy, firewall

**Allowlist**:
The short list of hosts the container may reach: `github.com` (only the read steps of git) and `api.anthropic.com`.
_Avoid_: Whitelist

**Private Scan**:
A Scan of a private repo. It runs only on a Runner, which clones with the person's own Git login (ADR 0010); the cloud never reads a private repo, and there are no Installs or GitHub App any more (retired, #277). `scans.is_private` and `scan_repos.is_private` are kept for old rows and nothing writes them.
_Avoid_: Authenticated scan, Install

**Secret**:
A value stored in the Worker, not in git, such as `ANTHROPIC_API_KEY` or `SCAN_API_TOKEN`.
_Avoid_: Env var (an env var is not always secret)

**Budget cap**:
The most dollars the agent may spend in one Scan (`--max-budget-usd`), and the one pool that all its Phases spend from. The cap is $24 for every new Scan (`SCAN_CAP_USD`), whatever the model. A request may lower it, never raise it, except a Runner Scan's, which may raise it up to `RUNNER_MAX_BUDGET_USD` ($50, its own ceiling). `MAX_BUDGET_FULL_USD` ($50) is the ceiling that guards that cap for cloud Scans. ADR 0006 holds the rules.
_Avoid_: Limit, quota

**Pool**:
The Budget cap shared by all the Phases of one Scan: no Phase has a share of its own, and nothing moves between Phases. In the cloud the meter holds it. On a Runner the app holds it: each Phase is started with `--max-budget-usd` set to the cap less what the earlier Phases reported in their own results. A Phase that finds the Pool spent does not start, and a Phase the limit stops ends the Scan with the cap-reached error naming that Phase. ADR 0006 holds the rules.
_Avoid_: Budget (a Budget cap is the whole Pool), share, slice

**Monthly budget**:
An optional guard on the dollars an Account may spend on scans in a UTC calendar month: `tenants.monthly_scan_budget_usd`. On a Plan it applies only once an admin with the Power `company:usage:budget:update` sets it, and it counts in credit dollars (cost times the Plan's markup). A new scan is refused with `MONTHLY_BUDGET_EXCEEDED` when spent plus the cap of running scans plus its own cap would pass it. The refusal says how much of the budget is left. The default monthly budget (`MONTHLY_BUDGET_USD`) no longer applies to a new Scan: a Plan Account has only the admin's override, and an Account with no Plan and no key of its own is refused before the budget is read.
_Avoid_: Quota

**Budget allowance**:
The most an admin may set as the Monthly budget: `tenants.monthly_scan_budget_allowance_usd`, or `BUDGET_ALLOWANCE_USD` (a sanity maximum) when unset. Only the operator changes it. It does not decide what the platform's key may spend: the credit balance does.
_Avoid_: Ceiling (the ceiling of a Budget cap is in its own entry), limit

**Plan**:
What an Account pays for. One paid Plan is offered, through Stripe and on the Account's own key (agreed 2026-12-13): Team (`runner`, $12 a month or $120 a year, 20 members); the yearly price needs its Stripe yearly price ID on the row before it is offered. Every other Account is on **Free**. Older rows stay because subscriptions may still point to them: Starter (`solo`, $6 a month or $60 a year, 3 members, no longer sold), Duo (`starter`, $15 a month or $150 a year, 2 members, no longer sold; an Account that holds it keeps it), Pro (`pro`, $49 a month, $49 of Included credit) and Bring your own key (`byok`, $19 a month, no credit, 300 Scans a month). A Plan is a row of `platform_master_plans` with a monthly price, an Included credit, a credit markup (1.5), a carry cap, a Key source and a member cap. The Plan decides the key: Pro always uses the platform's key and takes credit, Bring your own key needs the Account's own key and takes none. An Account's Plan is its `tenant_subscriptions` row; no row means no Plan. A full Scan on the platform's key needs a Plan (`NO_ACTIVE_PLAN` otherwise, whatever `BILLING_ENFORCED` says); an Account with no Plan that has its own key, and any Runner Scan, runs without one. A `grant` row is a Plan the operator gave, never charged. Hosted Team (`team`) is a disabled row, labelled Team until 2026-12-13. This is the subscription, not the Instance type.
_Avoid_: Tier, subscription (for the Plan itself)

**Subscription**:
An Account's hold on a Plan: its one `tenant_subscriptions` row, with a status (active, past due, canceled and so on). No row means no Plan. A `stripe` Subscription is paid by card and changes only when Stripe tells the engine so, never when the person comes back from paying. A `grant` Subscription is one the operator gave, never charged; paying by card replaces it.
_Avoid_: Plan (for the hold itself), membership

**Billing interval**:
How a Subscription is charged: `month`, `year` or `lifetime` (`tenant_subscriptions.billing_interval`; see **Lifetime**). It belongs to the Subscription, not the Plan: a Plan row holds both a monthly and a nullable yearly price, and a Plan with no yearly price is monthly-only. The webhook sets the interval from the Stripe price that Stripe reports; existing Stripe rows read as `month`, and an operator grant has none. Checkout takes an optional `interval` (default `month`). A Plan change keeps the interval; `POST /usage/plan/change` with `interval: "year"` moves the same Plan from monthly to yearly, and yearly to monthly is refused (cancel at the end of the paid period and subscribe again).
_Avoid_: Annual plan, yearly tier

**Lifetime**:
A third Billing interval, agreed 2026-11-30 (ADR 0020): one payment for a Plan, with no renewal, for as long as the product exists. It is not a Plan of its own. The member cap never goes down. It covers the Plan's normal dashboard features, and never AI usage, hosted scans or a future paid add-on. At most 100 are sold. It is on sale only for a Plan whose row has both `lifetime_price_usd` and `stripe_lifetime_price_id`; no row has either (since 2026-12-13), so none is on sale. Each paid payment is a `tenant_lifetime_purchases` row; a full refund or a dispute that holds the money revokes it, which ends access and frees the place (a won dispute gives it back). A holder has no checkout and no Plan change (the answer says to contact support), and its monthly or yearly Stripe subscription ends with the paid period, or at once when a payment is owed. Two payments for the last place are both honoured.
_Avoid_: Lifetime plan, lifetime deal, forever

**Trial**:
Agreed 2026-11-30: 7 days of Starter's limits, but for 1 person, with no card, one per Account, starting at its first Scan request. When it ends, no new Scan starts and earlier results stay readable. It is not a Subscription: it is `tenants.trial_ends_at`, set once, and only an Account with no `tenant_subscriptions` row has one, so any Subscription replaces it. The first Scan request that starts it is a Runner Scan (a hosted one cannot run on it). While it runs, no invite goes past 1 person; people and invites already there stay.
_Avoid_: Demo, free plan, free tier

**Free**:
Changed 2026-12-16 (ADR 0041), built in the engine (#994): only the **Account owner** starts Scans or a Resume (`FREE_OWNER_ONLY`; a call with the service token is not asked), 5 a UTC day that succeeded or are queued or running, with no monthly limit and no limit on starts (`free.period` is `day`, `free.resetsAt` the next UTC midnight); up to 10 Repos and 10 Runners, and an Account above either keeps what it has; there is no pick (its route and `free.keep` are removed, #996; the two `tenants` columns stay until a later cleanup); 3 Runner Scans live at once (10 on a paid Plan). Where the history below disagrees, this wins. Agreed 2026-12-04: the Plan of an Account that is not paying and has no grant. Built so far (#709), behind the Worker var `FREE_PLAN` (`"false"` until it is turned on): the rule `isOnFree` (the switch is on, and the Account has no Subscription or a canceled or incomplete one; past due and unpaid are not Free), no Trial, the 5 Scans a month (3 until 2026-12-13) and at most 10 Scan starts a UTC day (`FREE_SCAN_LIMIT`, `FREE_DAILY_START_LIMIT`), and `free` on `GET /usage/plan` and `GET /usage/credit`; the operator's pause (#713, one row, `platform_free_settings.paused`): while it is on, an Account on Free that has never finished a Scan (succeeded, any month) needs a paid Plan for its first one (`FREE_PLAN_PAUSED`, `free.paused`), sign-up stays open, and one that has finished a Scan stays on Free, as does one whose Subscription has ended (canceled). The daily cron sends `OPERATOR_EMAIL` one email once 100 Accounts on Free have finished a Scan. And the places (#710): 1 member (no invite sent or accepted), 1 listed Repo (an Upload app included), 1 Runner (a pairing code still waiting counts) and 3 saved zips, refused with `FREE_MEMBER_LIMIT`, `FREE_REPO_LIMIT`, `FREE_RUNNER_LIMIT` and `FREE_ZIP_LIMIT`. And who starts (#711): only a person with the Power `company:repos:delete` (`FREE_ADMIN_ONLY`; a call with the service token is the operator's and is not asked). An Account that holds more than 1 listed Repo or more than 1 connected Runner, as one whose paid plan ended may, starts a Scan or a Resume only on the one of each an admin picked (`PUT /usage/plan/free-selection`, stored in `tenants.free_repo_id` and `free_runner_id`; `free.keep` on both reads): `FREE_PICK_NEEDED` while a pick is missing or its Repo or Runner was removed, `FREE_NOT_PICKED` for another. Scans already queued still run. Paying again lifts all of it. It costs nothing, does not expire and replaces the Trial. It holds 1 member, 1 Repo and 1 Runner, and runs 5 succeeded Scans a month (reset on the 1st, UTC), at any Profile, with every Finding, fix and Report shown. A live Scan holds a place; a failed or Stopped Scan uses none. An Account whose paid Subscription has ended is on Free and loses no data: its people still read everything, and only its admins start Scans, on the one Repo and Runner an admin picks.
_Avoid_: Free tier, Trial

**Starter**:
Agreed 2026-12-04: the label of the Plan whose key is `solo` (labelled Solo before), which holds 3 members at $6 a month or $60 a year. It is not the older Plan whose key is `starter`, now labelled Duo. It has no Lifetime. No longer sold since 2026-12-13; an Account that holds it keeps it.
_Avoid_: Solo, Team

**Team (Plan)**:
The label (agreed 2026-12-13, Business before) of the Plan whose key is `runner`: the one paid Plan on sale, $12 a month or $120 a year, for 1 to 20 members. The Runner program keeps its name. Write "the Team plan" for the Plan, because the Team alone is the people in an Account.
_Avoid_: Business, Runner plan

**Billing portal**:
Stripe's hosted page, opened through `POST /usage/plan/portal`, where an admin manages the card, the invoices and the cancel. A cancel takes effect at the end of the paid period (a month or a year, by the Billing interval), and the Subscription stays active until then.

**Plan change**:
Moving an Account with an active Stripe Subscription from one Plan to another through `POST /usage/plan/change`. It keeps the Billing interval, and never changes the Plan and the interval in one step. It is refused when the target Plan holds fewer people than the Account has people plus pending invites (the message names the counts), and refused for an Account whose Plan is an operator `grant`. The call only swaps the price in Stripe: the webhook alone changes the Subscription. A first Checkout for a Plan is refused on the same member cap.
_Avoid_: Upgrade, downgrade, switch

**Included credit**:
The dollars a paid period of a Plan adds to the Account's credit balance (`tenant_credit_ledger`, one signed sum of grants, top-ups, holds and charges). A balance may not be pushed past the Plan's carry cap ($100 on Pro) by a grant. A new scan on the platform's key holds its Budget cap times the markup and is refused with `INSUFFICIENT_CREDIT` when the balance is lower; when it ends it is charged its metered cost times the markup. Scans on the Account's own key take no credit.
_Avoid_: Allowance, quota

**Key source**:
Which Anthropic key paid for a scan, `platform` or `account`, kept in `scans.key_source` and set when the scan is accepted. A scan from before the column is `platform`.
_Avoid_: Key type

**Effort**:
How hard the agent thinks: `low`, `medium`, `high`, `xhigh`, or `max`.
_Avoid_: Quality, depth

**Sealed**:
Text of an Account that is stored locked with that Account's Data key, so a copy of the database does not show it. Only a signed-in member of that Account sees it unlocked.
_Avoid_: Encrypted blob, hashed (a hash cannot be read again)

**Data key**:
The one key that seals the text of one Account. The master key, which lives only in the Worker, locks it.
_Avoid_: Secret, account key

## Ambiguities

- "Sandbox" means the Durable Object and the container together. "Container" means the Linux machine only.
- A finding is not a confirmed vulnerability until a person checks it.

**Account**:
The customer that owns scans. In the database an Account is a Tenant row, and the Account ID is the Tenant's UUID. The dashboard server sends it in the `x-account-id` header, taken from the signed-in session.
_Avoid_: user, org

**Account owner**:
Agreed 2026-12-16 (ADR 0041), built in spec #991: the one person of an Account who pays and, on Free, the only one who starts Scans. It is the person who signed up and created the Account, until they transfer ownership to another member, who must accept. The owner stays an admin and cannot leave before transferring. Not the **Owner** of a Coverage unit.
_Avoid_: Owner (alone), payer, account admin

**Tenant**:
The database row of an Account (`tenants`). It belongs to one Party. Scans, Findings and team invites carry its ID.

**Team**:
Everyone who holds a Role in an Account, plus the invites still waiting. A `tenant_admin` or `workspace_admin` manages it (a `workspace_admin` cannot change or remove a member).
_Avoid_: Members list (when you mean the whole Team), Group

**Team invite**:
An email, a Role and a one-time link that lets one person join an Account. The Worker emails the link through a queue (`EMAIL_QUEUE`, then Cloudflare Email Service), and the create answer also holds the token so the admin can share the link by hand. Only the hash of its token is stored. It lasts 7 days, works once, and a new invite for the same email replaces the old one. It can never give `tenant_admin`.
_Avoid_: Invitation

**Open sign-up**:
Anyone can start a new Account at `/sign-up` with a name, Account name, email and password, and no code. A Plan still gates every Scan. The old invite code is retired: the `platform_invite_codes` tables stay in the database as history, and nothing reads or writes them.
_Avoid_: Invite code

**Group**:
A named set of people in one Account, for example "Backend". It grants nothing: Powers still come from a Role. Names are unique per Account, ignoring case. Losing the Role in the Account removes the person from its Groups.
_Avoid_: Team (the Team is the whole roster), squad

**Power**:
An action a Role may take, written as a colon path to a leaf of the access catalogue (`@repo/contracts/elise`), for example `company:team:groups:create`. A Role holds exact Powers: no wildcards, and a parent path grants nothing below it. A route asks for one and the Role's grants decide.
_Avoid_: Permission, scope

**Watcher**:
A login whose Role is `workspace_watcher`: it holds only `company:summary:read`. It sees the Summary page and nothing behind the Dashboard Power, so it cannot read a Scan, a Discussion or a Verdict.
_Avoid_: Viewer, guest

**Audit trail**:
`access_audit_log`. It holds every kind of change an Account makes to itself, each with the actor's Party and the Tenant in `after`: Team invites, Groups, triage decisions (`finding.triage.set`, `finding.risk.accepted`), comment deletes (`finding.comment.deleted`), the monthly budget and the Anthropic key.

**Security notice**:
An email that tells people about a change to a Login or an Account that they did not undo, for example a password reset, a new Runner, a changed Anthropic key or a changed Monthly budget. It is always sent and has no unsubscribe link. It goes to every Login that holds the Power behind the change, the person who made it included; a password notice goes only to that Login.
_Avoid_: alert, security email

**Notification**:
An email about activity in an Account, for example a finished Scan or an accepted Team invite. A person can turn it off.
_Avoid_: alert, digest (a digest groups many events and is not built)

**Party**:
Any actor that the system knows. Its type is a row in `party_master_types`: a Person or an Organization.

**Person**:
A Party of the type `person`. It has a first name and a last name (`party_persons`).

**Organization**:
A Party of the type `organization`. It has one name (`party_organizations`).

**Login**:
A way to sign in (`auth_user`). It belongs to one Party. Its `name` column always has a value; first and last name exist only for a Person.

**Session**:
One signed-in browser of one Login (`auth_session`): created by a sign-in, ended by sign-out, expiry, a password reset or a Two-factor reset. A Runner never has one.
_Avoid_: instance, device login

**Session limit**:
The most Sessions one Login may hold at once: 3, the same for every Plan and Role. A sign-in over the limit signs out that Login's oldest Session (the newest wins); it is never refused. It counts only Sessions, so Runners are untouched. It makes sharing one Login awkward and does not stop it: people who work together are meant to join the Team by invite.

**Verified Login**:
A Login whose email has been confirmed. Only a Verified Login can sign in. A person confirms by opening the link in a Verification email, by accepting a Team invite sent to that address, or by completing a password reset. A new sign-up for an email held by an unverified Login replaces that Login.
_Avoid_: confirmed email, activated user

**Verification email**:
The email that holds the one-time link that makes a Login a Verified Login. The link lasts 24 hours and works once. It is always sent, has no unsubscribe link, and is neither a Security notice nor an Activity email.
_Avoid_: confirmation email, welcome email

**Two-factor**:
A second step at sign-in: after the password, a Login types a code from its Authenticator, or a Backup code. A Login has Two-factor only once it has typed one valid code at enrolment; an abandoned setup leaves it off. A Login with `tenant_admin` or `workspace_admin` in any Account must have it and is sent to set it up at its next sign-in, with no skip. Every other Login chooses, unless its Account has a Two-factor requirement. A Runner token never passes through it.
_Avoid_: MFA, 2FA (in text people read), device login

**Authenticator**:
The app on a person's phone or computer (a TOTP app) that holds a Login's Two-factor secret and shows the six-digit code. Emailed codes are not a second factor here.
_Avoid_: token, OTP app

**Backup code**:
One of ten single-use codes shown once when a Login enrols in Two-factor, each good in place of an Authenticator code. A Login can regenerate them with its password and a current code (an Authenticator code or a Backup code), which voids the old ten. Replacing the Authenticator of a Login that has Two-factor asks for the same.
_Avoid_: recovery code, reset code

**Two-factor requirement**:
An Account setting a `tenant_admin` turns on so that every Login in the Account must have Two-factor. A member without it is sent to set it up at the next sign-in.
_Avoid_: enforce MFA, mandatory 2FA

**2FA reset**:
An admin clearing another member's Two-factor because the Login lost both its Authenticator and its Backup codes. A `tenant_admin` can reset any other member, a `workspace_admin` only a non-admin, and nobody their own. A Login that also holds a Role outside the Account is reset only by the operator. It writes an Audit trail entry, sends a Security notice and signs the Login out everywhere.
_Avoid_: unlock, disable (for an admin's action)

**Checked, not found**:
What the Branch shows for an open problem the latest full Scan did not see, when that Scan's check Phase looked at it again and answered `gone`. Without that answer the problem shows as not re-checked. It changes no state and no Verdict. When that Scan read the same commit as a Scan that saw the problem, it shows as Scans disagree instead.
_Avoid_: closed, fixed, resolved

**Scans disagree**:
Two Scans of one commit answer differently about a problem: one reported it and a later one checked and called it gone. The code did not change, so it stays open until a person decides it. A problem the earlier Scan did not report reads "Found for the first time", not "New". Comparisons across commits keep their own words.
_Avoid_: fixed, new, regression (for two Scans of one commit)

**Commit total**:
The problems all succeeded Scans of one commit reported, each counted once, with how many of those Scans reported each ("Reported by X of Y Scans"). Failed and Stopped Scans are left out, and a Partial Scan is counted and noted. It exists from two Scans of a commit on, and changes no severity and no Verdict.
_Avoid_: confirmed by

**Service token**:
The secret `SCAN_API_TOKEN`. Only a server holds it, and every `/scans` route needs it as a bearer token.
_Avoid_: API key, password
