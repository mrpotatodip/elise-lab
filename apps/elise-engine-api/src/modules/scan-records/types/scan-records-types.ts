import type { Effect } from "effect";
import type { scanFindings, scans } from "@repo/db-elise/schema";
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
// -----
// The branch a scan belongs to: id is null for a one-off scan
// (no History) and reason says why; name is the branch it read,
// when known.
// -----
export type ScanBranch = { id: string | null; name: string | null; reason: string | null };
export type ScanRecord = { scan: NewScanRow; findings: NewFindingRow[] };
// -----
// A succeeded full Scan: the nested records, one row for each
// confirmed or needs_validation one (the skill's validator
// gives each fingerprint one record; a repeat is dropped so
// the unique index cannot fail the whole record), whether
// money ran out, and, for a Scan that ran on a Runner, the
// profile it met (null for a cloud Scan and a Partial Scan).
// -----
export type ScanResults = {
  findings: NewFindingRow[];
  partial: boolean;
  profileMet: ProfileMetValue | null;
  openProblemChecks: OpenProblemCheck[] | null;
};
export type SealedScanResults = { profile: ScanResults | null; findings: NewFindingRow[]; error: string | null };

// -----
// Service inputs
// -----
export type RecordScanEnv = Pick<Bindings, "REPORTS" | "DATABASE_URL" | "DATA_MASTER_KEY">;

// -----
// Results port: where a Scan's results (status, error, spend and
// findings) are written. `scanOf` reads the Scan with no lock held.
// `write` seals the results with no lock held, then locks the Scan,
// asks `mayWrite` with the state it finds under that lock, writes
// only on yes, and returns that state.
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
// Profile check: the table of what each profile requires, what a
// check reads of a Runner Scan and what it says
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
