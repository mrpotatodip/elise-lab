import type { Effect } from "effect";
import type {
  FindingSeverityValue,
  FindingStatusValue,
  ScanStateValue,
  SourcePullRequestEvent,
} from "@repo/contracts/elise";
import type { ExternalError, Invalid } from "#/lib/effect-query";
import type { TenantEffect } from "#/lib/tenant-effect";
import type { RunnerMailboxOf } from "#/modules/runners/types";
import type { SubmitScanDeps } from "#/modules/scans/types";
import type { AppDeps, Bindings } from "#/types/variables";

export type PullKey = { tenantId: string; installId: string; repo: string; prNumber: number };

export type KnownPull = PullKey & {
  headSha: string;
  headRef: string;
  baseRef: string;
  headRepo: string | null;
  sameRepo: boolean;
  draft: boolean;
  closed: boolean;
};

export type OpenPull = KnownPull & { updatedAt: Date };

export type PullRecheck = "base" | "status";

export type RecheckLimits = { pulls: number; startWithinMs: number };

export type PullOfScan = PullKey & {
  headSha: string;
  commitSha: string | null;
  newest: boolean;
  status: ScanStateValue;
  partial: boolean | null;
  stalled: boolean;
};

export type InstallRow = { installId: string; installedAt: Date; uninstalledAt: Date | null };

export type RepoCheckRow = {
  id: string;
  installId: string;
  repo: string;
  runnerId: string;
  ownerUserId: string;
  budgetCapUsd: number;
  enabled: boolean;
};

export type PathPoint = { file: string; line: number };

export type ScannedFinding = {
  fingerprint: string;
  status: FindingStatusValue;
  severity: FindingSeverityValue | null;
  estimatedSeverity: FindingSeverityValue | null;
  title: string;
  file: string | null;
  line: number | null;
  path: PathPoint[];
};

export type PullStatusInput = {
  status: ScanStateValue;
  partial: boolean | null;
  introduced: readonly ScannedFinding[] | null;
};

export type PullStatusStores = { reports: R2Bucket; masterKey: string | undefined };

export type PullScanRun = {
  env: Bindings;
  tenant: TenantEffect;
  deps: SubmitScanDeps & Pick<AppDeps, "teardownScan">;
  gateway: SourceAppGateway;
  mailboxOf: RunnerMailboxOf;
  accountId: string;
  now: Date;
};

export type PullRequestRun = PullScanRun & { event: SourcePullRequestEvent };

export type DiffTarget = { scanRepo: string; headSha: string; headRef: string; baseRef: string };

export type Started = { scanId: string } | { refused: string };

export type PullCardTarget = { installId: string; repo: string; prNumber: number };

export type PullCardView = {
  state: PullStatusState | null;
  text: string;
  introduced: readonly ScannedFinding[] | null;
  scanId: string | null;
  offerScan?: boolean;
};

export type PullCardInput = PullCardView & {
  dashboardUrl: string;
  install: string;
  repo: string;
  prNumber: number;
};

export type PullCardBody = { markdown: string; buttons: PullCardButton[] };

export type PullSyncEnv = Bindings;

export type PullSyncDeps = Pick<AppDeps, "sourceApp">;

export type PullStatusState = "pending" | "success" | "failure";

export type PullStatusVerdict = { state: PullStatusState; text: string };

export type PullStatus = {
  installId: string;
  repo: string;
  prNumber: number;
  sha: string;
  state: PullStatusState;
  text: string;
};

export type PullCardButton = { id: string; label: string; url: string };

export type PullCard = {
  installId: string;
  repo: string;
  prNumber: number;
  key: string;
  title: string;
  markdown: string;
  buttons: PullCardButton[];
};

export type SourceAppGateway = {
  dashboardUrl: string;
  setPullCard: (card: PullCard) => Effect.Effect<void, ExternalError>;
  redeemSetupCode: (code: string) => Effect.Effect<{ installId: string }, Invalid | ExternalError>;
  installRepos: (installId: string) => Effect.Effect<string[], ExternalError>;
  setPullStatus: (status: PullStatus) => Effect.Effect<void, ExternalError>;
  pullHead: (pull: {
    installId: string;
    repo: string;
    prNumber: number;
  }) => Effect.Effect<{ headSha: string; headRepo: string | null; baseRef: string }, ExternalError>;
};
