import type { Effect } from "effect";
import type { scanFindings, scans, StoredFixCheckAnswer } from "@repo/db-elise/schema";
import type { ProfileMetValue, SCAN_PROFILES, ScanUsage } from "@repo/contracts/elise";
import type { DbError, ExternalError, ParseError } from "#/lib/effect-query";
import type { ScanParams, ScanState } from "#/schemas";
import type {
  SCAN_RECORDS_PROFILE_CHECK_FILES,
  SCAN_RECORDS_PROFILE_CHECK_ROW_IDS,
} from "#/modules/scan-records/constants";
import type {
  OpenProblemCheck,
  ProfileCheckFinding,
  ProfileCheckMetadata,
  ProfileCheckUnit,
} from "#/modules/scan-records/schemas";
import type { Bindings } from "#/types/variables";

// -----
// Rows to write
// -----
export type NewScanRow = typeof scans.$inferInsert;
export type NewFindingRow = typeof scanFindings.$inferInsert;
export type ReportedFindingRow = NewFindingRow & { evidenceFiles?: readonly string[] };
export type IdentifiedFindingRow = ReportedFindingRow & { identityKey?: string; codeText?: string };
export type HeldFinding = Pick<
  typeof scanFindings.$inferSelect,
  | "fingerprint"
  | "fingerprintHmac"
  | "earlierFingerprint"
  | "findingId"
  | "file"
  | "evidenceFilesJson"
  | "identityHmac"
  | "codeHmac"
> & { decision: string | null };
export type ScanBranch = { id: string | null; name: string | null; reason: string | null };
export type ScanRecord = { scan: NewScanRow; findings: NewFindingRow[] };
export type ScanResults = {
  findings: ReportedFindingRow[];
  partial: boolean;
  profileMet: ProfileMetValue | null;
  openProblemChecks: OpenProblemCheck[] | null;
  fixCheckAnswers: StoredFixCheckAnswer[] | null;
};
export type SealedScanResults = { profile: ScanResults | null; findings: NewFindingRow[]; error: string | null };

// -----
// Service inputs
// -----
export type RecordScanEnv = Pick<Bindings, "REPORTS" | "DATABASE_URL" | "DATA_MASTER_KEY">;

// -----
// Results port
// -----
export type ScanResultsToWrite = { status: ScanState; error: string | null; usage: ScanUsage | null };
export type ScanResultsTarget = { repoId: string; status: ScanState };
export type ScanResultsWrite = { written: boolean; status: ScanState };
export type ScanResultsPort = {
  scanOf: (params: ScanParams) => Effect.Effect<ScanResultsTarget, DbError>;
  write: (
    params: ScanParams,
    target: ScanResultsTarget,
    results: ScanResultsToWrite,
    mayWrite: (state: ScanState) => boolean,
  ) => Effect.Effect<ScanResultsWrite, DbError | ExternalError | ParseError>;
};

// -----
// Profile check
// -----
export type ScanProfile = (typeof SCAN_PROFILES)[number];
export type ProfileCheckRowId = (typeof SCAN_RECORDS_PROFILE_CHECK_ROW_IDS)[number];
export type ProfileCheckRow = {
  id: ProfileCheckRowId;
  profile: ScanProfile;
  requirement: string;
  file: (typeof SCAN_RECORDS_PROFILE_CHECK_FILES)[number];
  field: string;
  needsSkillChange: boolean;
};
export type ProfileCheck = { result: "met" } | { result: "lesser"; profile: ScanProfile } | { result: "unmet" };
export type ProfileCheckFiles = {
  report: string | null;
  ledger: string | null;
  metadata: string | null;
  findings: string | null;
};
export type ProfileCheckFacts = {
  units: ProfileCheckUnit[];
  metadata: ProfileCheckMetadata;
  findings: ProfileCheckFinding[];
  maxWave: number;
};
