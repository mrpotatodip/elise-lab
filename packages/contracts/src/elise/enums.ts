// -----
// Keys of the system rows in
// party_master_types in db-elise.
// -----
export const PARTY_TYPE_VALUES = ["person", "organization"] as const;

export type PartyTypeValue = (typeof PARTY_TYPE_VALUES)[number];

// -----
// The Role keys the code itself relies on. Every
// other Role key is data in access_master_roles.
// -----
export const TENANT_ADMIN_ROLE_KEY = "tenant_admin";

// -----
// Last segment of a Power path. The tree of
// nodes in front of it lives in access/.
// -----
export const ACCESS_ACTION_VALUES = [
  "read",
  "create",
  "update",
  "delete",
  "archive",
  "reorder",
  "publish",
  "dismiss",
  "manage",
  "reset",
] as const;

export type AccessActionValue = (typeof ACCESS_ACTION_VALUES)[number];

export const INVITE_CODE_STATUS_VALUES = ["active", "used_up", "expired", "revoked"] as const;

export type InviteCodeStatusValue = (typeof INVITE_CODE_STATUS_VALUES)[number];

// -----
// Whether a Team invite's email went out. Twin of the CHECK
// constraint on tenant_team_invites in db-elise.
// -----
export const INVITE_EMAIL_STATUS_VALUES = ["not_sent", "sent", "failed"] as const;

export type InviteEmailStatusValue = (typeof INVITE_EMAIL_STATUS_VALUES)[number];

export const OWNER_TRANSFER_RESOLUTION_VALUES = ["accepted", "declined", "cancelled", "replaced", "expired"] as const;

export type OwnerTransferResolutionValue = (typeof OWNER_TRANSFER_RESOLUTION_VALUES)[number];

// -----
// Scans. Twins of the CHECK constraints on
// scans, scan_findings and scan_finding_triage in db-elise;
// change both together.
// -----
export const SCAN_STATE_VALUES = ["queued", "running", "succeeded", "failed", "stopped"] as const;
export const SCAN_KIND_VALUES = ["full", "diff"] as const;
export const FINDING_STATUS_VALUES = ["confirmed", "needs_validation"] as const;
export const FINDING_SEVERITY_VALUES = ["critical", "high", "medium", "low", "informational"] as const;
// -----
// A finding in a scan is new there, or carried: an
// earlier scan of the repo already held it.
// -----
export const FINDING_ORIGIN_VALUES = ["new", "carried"] as const;
export const FINDING_BLOCKER_VALUES = ["server_code_absent", "db_procedure_absent", "deployment_config"] as const;
export const FINDING_CLASS_VALUES = [
  "injection",
  "access_control",
  "resource_and_file_handling",
  "cryptography_and_secrets",
  "business_logic",
  "feature_abuse_and_data_leakage",
  "chained_trust_boundaries",
  "absent_or_uneven_controls",
  "state_and_lifecycle",
  "web_protocol_and_auth",
  "resource_exhaustion",
  "memory_safety",
  "protocols_and_messaging",
  "cloud_and_deployment",
  "client_side",
  "ai_and_llm",
  "supply_chain",
  "data_isolation",
  "desktop_mobile_and_local_ipc",
] as const;
export const ATTACK_PATH_KIND_VALUES = ["entrypoint", "propagation", "sink"] as const;
export const REPO_FINDING_STATE_VALUES = ["open", "fixed_by_code", "regressed"] as const;
export const FINDING_TRIAGE_STATUS_VALUES = ["open", "fixed", "false_positive", "accepted_risk", "duplicate"] as const;
export const FINDING_LATEST_SCAN_VALUES = ["seen", "checked_not_found", "not_rechecked"] as const;

// -----
// Which Anthropic key paid for a scan: the platform's, or the one
// the Account brought. Twin of the CHECK on scans.key_source.
// -----
export const SCAN_KEY_SOURCE_VALUES = ["platform", "account"] as const;

// -----
// How a Scan was started (the Start channel). Twin of the CHECK on
// scans.start_channel. A Scan from before it was kept has none.
// -----
export const SCAN_START_CHANNEL_VALUES = ["dashboard", "cli", "pull_request"] as const;

// -----
// Where a Scan that runs on a Runner has got to. queued: waiting for
// the Runner to claim it. claimed: the Runner is working. cancelled:
// the Scan ended (timed out or failed) before the Runner reported.
// Twin of the CHECK on scan_runner_jobs.state.
// -----
// -----
// Where a Runner login from the terminal has got to. pending: started,
// waiting for a member. approved: a member chose an Account and a name.
// denied: a member refused it. collected: the Runner took its token.
// Twin of the CHECK on platform_runner_device_logins.state.
// -----
export const RUNNER_LOGIN_STATE_VALUES = ["pending", "approved", "denied", "collected"] as const;

// -----
// What one CLI access may do. read: list and read. start: read plus
// start, stop, resume, add repos and upload zips. admin: start plus
// removing repos, Projects, the budget, the Anthropic key and the
// Signals settings. A Role limits every scope. Twin of the CHECK on
// tenant_cli_access.scope.
// The engine can grant all three at a login. The dashboard approval
// page offers admin to a Role that holds the CLI_ADMIN_POWERS.
// -----
export const CLI_ACCESS_SCOPE_VALUES = ["read", "start", "admin"] as const;
export const CLI_ACCESS_GRANTABLE_SCOPE_VALUES = ["read", "start", "admin"] as const;

export const RUNNER_JOB_STATE_VALUES = ["queued", "claimed", "succeeded", "failed", "cancelled"] as const;

// -----
// Subscriptions. Twins of the CHECKs on tenant_subscriptions. status
// follows Stripe's own words. source says who made the row: a Stripe
// subscription, or a grant by the operator that Stripe does not know.
// -----
export const SUBSCRIPTION_STATUS_VALUES = ["active", "past_due", "canceled", "unpaid", "incomplete"] as const;
export const SUBSCRIPTION_SOURCE_VALUES = ["stripe", "grant"] as const;

// -----
// Billing interval: how a Subscription is charged. Twin of the CHECK
// on tenant_subscriptions.billing_interval. An operator grant has
// none. "lifetime" is one payment with no renewal (ADR 0020), so a
// Plan change takes only the recurring ones.
// -----
export const RECURRING_BILLING_INTERVAL_VALUES = ["month", "year"] as const;
export const BILLING_INTERVAL_VALUES = [...RECURRING_BILLING_INTERVAL_VALUES, "lifetime"] as const;

// -----
// The free Trial of an Account with no Subscription: running, or
// already used up. Derived from the date, not stored.
// -----
export const TRIAL_STATUS_VALUES = ["active", "used"] as const;

// -----
// What a credit ledger entry is. grant and topup add credit; scan_hold
// takes what a running scan may spend; scan_settle gives back the hold
// and takes the real charge; expiry takes credit that lapsed; adjustment
// is the operator's correction, up or down.
// -----
export const CREDIT_ENTRY_KIND_VALUES = ["grant", "topup", "scan_hold", "scan_settle", "expiry", "adjustment"] as const;

export type ScanStateValue = (typeof SCAN_STATE_VALUES)[number];
export type ScanKindValue = (typeof SCAN_KIND_VALUES)[number];
export type AttackPathKindValue = (typeof ATTACK_PATH_KIND_VALUES)[number];
export type FindingOriginValue = (typeof FINDING_ORIGIN_VALUES)[number];
export type RepoFindingStateValue = (typeof REPO_FINDING_STATE_VALUES)[number];
export type FindingStatusValue = (typeof FINDING_STATUS_VALUES)[number];
export type FindingSeverityValue = (typeof FINDING_SEVERITY_VALUES)[number];
export type FindingTriageStatusValue = (typeof FINDING_TRIAGE_STATUS_VALUES)[number];
export type FindingLatestScanValue = (typeof FINDING_LATEST_SCAN_VALUES)[number];
export type ScanKeySourceValue = (typeof SCAN_KEY_SOURCE_VALUES)[number];
export type ScanStartChannelValue = (typeof SCAN_START_CHANNEL_VALUES)[number];
export type RunnerLoginStateValue = (typeof RUNNER_LOGIN_STATE_VALUES)[number];
export type CliAccessScopeValue = (typeof CLI_ACCESS_SCOPE_VALUES)[number];
export type RunnerJobStateValue = (typeof RUNNER_JOB_STATE_VALUES)[number];
export type SubscriptionStatusValue = (typeof SUBSCRIPTION_STATUS_VALUES)[number];
export type SubscriptionSourceValue = (typeof SUBSCRIPTION_SOURCE_VALUES)[number];
export type BillingIntervalValue = (typeof BILLING_INTERVAL_VALUES)[number];
export type RecurringBillingIntervalValue = (typeof RECURRING_BILLING_INTERVAL_VALUES)[number];
export type CreditEntryKindValue = (typeof CREDIT_ENTRY_KIND_VALUES)[number];

// -----
// Where a running scan is: cloning the repo, the agent
// auditing it, or saving its files.
// -----
export const SCAN_STEP_VALUES = ["cloning", "auditing", "saving"] as const;

// -----
// The four Phases of a full audit, in the order they run. The Runner
// job's phasePrompts carry them, and so does a Trace entry: twin of
// the CHECK on scan_trace_entries.phase.
// -----
export const RUNNER_JOB_PHASE_VALUES = ["recon", "hunt", "check", "report"] as const;

// -----
// What a Trace entry says the agent did. A closed set: the producer
// keeps the label and drops everything else the agent wrote. A tool
// it does not know is calling_tool. Twin of the CHECK on
// scan_trace_entries.label.
// -----
export const TRACE_LABEL_VALUES = [
  "reasoning",
  "reading_files",
  "searching",
  "running_command",
  "writing",
  "calling_tool",
  "phase_started",
  "phase_ended",
] as const;

// -----
// Why a failed scan failed, as the engine reads it from the error text it
// holds. The dashboard picks its advice from the code, never from the words.
// A new value needs the dashboard deployed first (contracts.md 5.2). Not
// stored: the engine works it out each time a scan is read.
// -----
export const SCAN_FAILURE_CODE_VALUES = [
  "out_of_memory",
  "plan_usage_limit",
  "ref_not_found",
  "clone_timeout",
  "repo_unreadable",
  "clone_failed",
  "no_report",
  "budget_spent",
  "timed_out",
] as const;

export type ScanStepValue = (typeof SCAN_STEP_VALUES)[number];
export type ScanFailureCodeValue = (typeof SCAN_FAILURE_CODE_VALUES)[number];
export type RunnerJobPhaseValue = (typeof RUNNER_JOB_PHASE_VALUES)[number];
export type TraceLabelValue = (typeof TRACE_LABEL_VALUES)[number];

// -----
// Where the code of a Scan comes from (docs/adr/0008-git-providers.md).
// A Repo is known by (provider, host, path); upload has no host. A
// request without a provider means github. Twin of the CHECK on
// scan_repos.provider.
// -----
export const SOURCE_PROVIDER_VALUES = ["github", "gitlab", "gitlab-sh", "tanstack", "upload"] as const;

export type SourceProviderValue = (typeof SOURCE_PROVIDER_VALUES)[number];

export const DEFAULT_SOURCE_PROVIDER = "github" satisfies SourceProviderValue;

// -----
// What a Runner job reads: a git clone, or an uploaded zip (an
// archive). cross_check is not a source but a job kind: a Runner
// that lists it in its claim knows how to run a Cross-check, and
// the engine starts one only on such a Runner. verify_fix likewise:
// the Runner can run a fix check that only verifies. tanstack: the
// Runner clones a TanStack Source repo (provider `tanstack`); the
// job's `source` stays `git`, and its `repo` is the address
// https://source.tanstack.com/@owner/name. The engine hands such a
// job only to a Runner that lists it. diff_scan: the Runner can run a
// diff Scan (the job's `diffBase`) and report its changed lines; the
// engine hands such a job only to a Runner that lists it. Not a
// database enum: only the job carries it.
// -----
export const RUNNER_JOB_SOURCE_VALUES = [
  "git",
  "archive",
  "cross_check",
  "verify_fix",
  "tanstack",
  "diff_scan",
] as const;

export type RunnerJobSourceValue = (typeof RUNNER_JOB_SOURCE_VALUES)[number];

export const FIX_CHECK_ANSWER_VALUES = ["fix_seen", "still_there", "cant_tell"] as const;

export type FixCheckAnswerValue = (typeof FIX_CHECK_ANSWER_VALUES)[number];

// -----
// What a Cross-check says of a Finding (ADR 0038). Twin of the CHECK
// constraint on scan_cross_check_verdicts in db-elise. A closed set,
// so an agent can branch on it.
// -----
export const CROSS_CHECK_VERDICT_VALUES = ["confirmed", "mitigated", "unverified"] as const;

export type CrossCheckVerdictValue = (typeof CROSS_CHECK_VERDICT_VALUES)[number];

// -----
// How a Cross-check run ended, as the Runner reports it. Only a
// succeeded one writes verdicts.
// -----
export const CROSS_CHECK_OUTCOME_VALUES = ["succeeded", "failed", "stopped"] as const;

export type CrossCheckOutcomeValue = (typeof CROSS_CHECK_OUTCOME_VALUES)[number];

// -----
// Why the engine refused to start a Cross-check, as the code of the
// refusal. The dashboard picks its words from the code, never from
// the message. A new value needs the dashboard deployed first
// (contracts.md 5.2).
// -----
export const CROSS_CHECK_REFUSAL_CODE_VALUES = [
  "cross_check_needs_two_repos",
  "cross_check_runner_not_connected",
  "cross_check_runner_too_old",
  "cross_check_already_running",
] as const;

export type CrossCheckRefusalCodeValue = (typeof CROSS_CHECK_REFUSAL_CODE_VALUES)[number];

// -----
// Why a verdict reads as out of date: a newer Scan of a branch the
// run read, or a later run that did not judge the Finding again.
// -----
export const CROSS_CHECK_OUT_OF_DATE_REASON_VALUES = ["newer_scan", "not_judged_again"] as const;

export type CrossCheckOutOfDateReasonValue = (typeof CROSS_CHECK_OUT_OF_DATE_REASON_VALUES)[number];
