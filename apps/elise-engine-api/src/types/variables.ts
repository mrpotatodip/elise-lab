import type { Context } from "hono";
import type { Effect, Tracer } from "effect";
import type { AccessPower, CliAccessScope, RunnerIdentity, ScanUsage } from "@repo/contracts/elise";
import type { DbConnectType, PoolDbType, TenantDbType } from "#/lib/db-connection";
import type { StripeGateway } from "#/modules/stripe/types";
import type { TypeSafeGateway } from "#/modules/typesafe";
import type { SourceAppGateway } from "#/modules/source-app/types";
import type { DbError, Invalid } from "#/lib/effect-query";
import type { LogSender } from "#/lib/log";
import type { PlanState } from "#/modules/billing";
import type { CliAccessIdentity, CliCaller } from "#/modules/cli-access";
import type { ScanArchiveLink } from "#/modules/archives/queries";
import type { HoldResult, SettleResult } from "#/modules/credit";
import type { RunnerMailboxObject } from "#/modules/runners/lib";
import type { RunnerMailbox } from "#/modules/runners/types";
import type { ScanRepo } from "#/modules/scan-ledger";
import type { MonthSpend } from "#/modules/usage";
import type { FullScanSandbox } from "#/modules/scan-sandbox";
import type { QueuedEmail } from "#/modules/email";
import type { ScanParams } from "#/schemas";

export type Bindings = {
  ENVIRONMENT: string;
  MODEL: string;
  EFFORT: string;
  MAX_BUDGET_FULL_USD: string;
  MAX_ACTIVE_SCANS: string;
  MAX_ACTIVE_FREE_SCANS: string;
  MAX_ACTIVE_FULL_SCANS: string;
  MONTHLY_BUDGET_USD: string;
  BUDGET_ALLOWANCE_USD: string;
  BILLING_ENFORCED: string;
  FREE_PLAN: string;
  OPERATOR_EMAIL?: string;
  ANTHROPIC_API_KEY: string;
  KEY_ENCRYPTION_SECRET?: string;
  DATA_MASTER_KEY: string;
  AXIOM_TOKEN?: string;
  AXIOM_LOGS_URL?: string;
  AXIOM_LOGS_DATASET?: string;
  TYPESAFE_API_KEY?: string;
  STRIPE_SECRET_KEY?: string;
  STRIPE_WEBHOOK_SECRET?: string;
  TURNSTILE_SECRET_KEY?: string;
  SOURCE_APP_SECRET?: string;
  SOURCE_APP_WEBHOOK_SECRET?: string;
  STRIPE_BRANDING_ICON_FILE_ID?: string;
  STRIPE_BRANDING_LOGO_FILE_ID?: string;
  SCAN_API_TOKEN: string;
  DATABASE_URL: string;
  HYPERDRIVE_TENANT: Hyperdrive;
  AUTH_SECRET: string;
  AUTH_BASE_URL: string;
  AUTH_TRUSTED_ORIGINS: string;
  SIGN_UP_LIMITER?: RateLimit;
  SIGN_UP_TOTAL_LIMITER?: RateLimit;
  SIGN_IN_LIMITER?: RateLimit;
  TEAM_INVITE_LIMITER?: RateLimit;
  RUNNER_ENROLL_LIMITER?: RateLimit;
  RUNNER_ENROLL_TOTAL_LIMITER?: RateLimit;
  RUNNER_LOGIN_START_LIMITER?: RateLimit;
  RUNNER_LOGIN_START_TOTAL_LIMITER?: RateLimit;
  PASSWORD_RESET_LIMITER?: RateLimit;
  PASSWORD_RESET_ADDRESS_LIMITER?: RateLimit;
  VERIFICATION_RESEND_LIMITER?: RateLimit;
  VERIFICATION_RESEND_ADDRESS_LIMITER?: RateLimit;
  DASHBOARD_URL: string;
  EMAIL_FROM: string;
  EMAIL: SendEmail;
  EMAIL_QUEUE: Queue<QueuedEmail>;
  REPORTS: R2Bucket;
  SANDBOX_FULL: DurableObjectNamespace<FullScanSandbox>;
  SCAN_WORKFLOW_FULL: Workflow<ScanParams>;
  RUNNER_MAILBOX: DurableObjectNamespace<RunnerMailboxObject>;
};

export type Telemetry =
  | { enabled: false }
  | {
      enabled: true;
      tracer: Tracer.Tracer;
      sampleRate: number;
      exportSpans: (spans: ReadonlyArray<Tracer.Span>) => Promise<void>;
      accountIdOnSpans?: boolean;
    };

// -----
// The two questions the access checks ask, so a
// test can answer them without a database.
// -----
export type AppDeps = {
  cloudScansOffered: boolean;
  telemetry: Telemetry;
  logSender: (env: Bindings) => LogSender | null;
  scanRepo: (env: Bindings, db: TenantDbType) => ScanRepo;
  monthSpend: (db: TenantDbType, accountId: string) => Effect.Effect<MonthSpend, DbError>;
  startTrial: (db: TenantDbType, accountId: string) => Effect.Effect<PlanState | null, DbError>;
  holdCredit: (
    db: TenantDbType,
    accountId: string,
    scanId: string,
    holdUsd: number,
  ) => Effect.Effect<HoldResult, DbError>;
  connectedRunnerSources: (
    db: TenantDbType,
    accountId: string,
    runnerId: string,
    ownerUserId?: string,
  ) => Effect.Effect<string[] | null, DbError>;
  linkArchive: (db: TenantDbType, accountId: string, link: ScanArchiveLink) => Effect.Effect<void, Invalid | DbError>;
  releaseCredit: (db: TenantDbType, accountId: string, scanId: string) => Effect.Effect<SettleResult, DbError>;
  teardownScan: (env: Bindings, scanId: string) => Promise<ScanUsage | null>;
  sessionUserId: (c: Context<AppEnv>) => Promise<string | undefined>;
  runnerIdentity: (c: Context<AppEnv>, token: string) => Promise<RunnerIdentity | null>;
  runnerMailbox: (env: Bindings, tokenHash: string) => RunnerMailbox;
  runnerDb: (env: Bindings) => DbConnectType;
  cliAccess: (c: Context<AppEnv>, token: string, needed: CliAccessScope | null) => Promise<CliAccessIdentity | null>;
  userHasAccount: (c: Context<AppEnv>, userId: string, accountId: string) => Promise<boolean>;
  userHasPower: (c: Context<AppEnv>, userId: string, accountId: string, power: AccessPower) => Promise<boolean>;
  twoFactorSetupRequired: (c: Context<AppEnv>, userId: string) => Promise<boolean>;
  enqueueEmail: (env: Bindings, mail: QueuedEmail) => Promise<void>;
  verifyTurnstile: (env: Bindings, token: string | undefined, ip: string | undefined) => Promise<boolean>;
  withTenant: <T>(c: Context<AppEnv>, accountId: string, run: (db: TenantDbType) => Promise<T>) => Promise<T>;
  withOwner: <T>(c: Context<AppEnv>, run: (db: PoolDbType) => Promise<T>) => Promise<T>;
  stripe: (env: Bindings) => StripeGateway;
  typesafe: (env: Bindings) => TypeSafeGateway | null;
  sourceApp: (env: Bindings) => SourceAppGateway;
};

export type Variables = { userId?: string; cliCaller?: CliCaller; deps: AppDeps };

export type AppEnv = { Bindings: Bindings; Variables: Variables };
