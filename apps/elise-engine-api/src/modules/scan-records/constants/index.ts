import type { ProfileCheckRow } from "#/modules/scan-records/types";

// -----
// Reading findings.json
// -----
export const SCAN_RECORDS_FINDINGS_FILE = "findings.json";
export const SCAN_RECORDS_FULL_CLASS = "full-audit";
export const SCAN_RECORDS_REPORT_FILE = "REPORT.md";
export const SCAN_RECORDS_LEDGER_FILE = "coverage-ledger.json";
export const SCAN_RECORDS_METADATA_FILE = "run-metadata.json";

export const SCAN_RECORDS_PRIOR_LIMIT = 50;

// -----
// Partial Scan
// -----
export const SCAN_RECORDS_MONEY_FIRST_LINE = "PARTIAL: money ran out;";
export const SCAN_RECORDS_TIME_FIRST_LINE = "PARTIAL: a phase ran out of time;";

// -----
// Profile check
// -----
export const SCAN_RECORDS_PROFILE_CHECK_QUICK_SUBSYSTEM = "profile/quick/all-in-scope-subsystems";
export const SCAN_RECORDS_PROFILE_CHECK_FOCUSED_DEFERRED_REASON = "quick_profile_final_critic";
export const SCAN_RECORDS_PROFILE_CHECK_HUNTED_STATUSES = ["covered", "blocked", "candidate"];
export const SCAN_RECORDS_PROFILE_CHECK_FINAL_VERDICTS = ["confirmed", "needs_validation"];
export const SCAN_RECORDS_PROFILE_CHECK_ROW_IDS = [
  "hunter-wave",
  "fresh-verifier-per-candidate",
  "final-critic-pass",
  "not-declared-incomplete",
  "no-unit-unfinished",
  "units-not-coarsened",
  "final-records-fresh-verifier",
  "units-per-lifecycle-mode",
  "critic-waves-to-clean",
  "final-records-separate-verifier",
] as const;
export const SCAN_RECORDS_PROFILE_CHECK_FILES = ["coverage-ledger.json", "run-metadata.json", "findings.json"] as const;
export const SCAN_RECORDS_PROFILE_CHECK_ROWS: readonly ProfileCheckRow[] = [
  {
    id: "hunter-wave",
    profile: "quick",
    requirement:
      "One hunter wave ran: a unit with an owner is covered, blocked or a candidate, with a wave of 1 or more",
    file: "coverage-ledger.json",
    field: "wave, agent_id and status of each unit",
    needsSkillChange: false,
  },
  {
    id: "fresh-verifier-per-candidate",
    profile: "quick",
    requirement:
      "Every candidate unit has a check by an agent that is not the unit's owner, and every finding record sits on such a unit",
    file: "coverage-ledger.json",
    field: "local_checks[].agent_id against agent_id, result_fingerprints and unresolved; fingerprint in findings.json",
    needsSkillChange: false,
  },
  {
    id: "final-critic-pass",
    profile: "quick",
    requirement:
      "One final critic pass ran (a unit deferred as quick_profile_final_critic is the critic's own output and counts)",
    file: "run-metadata.json",
    field: "critic_passes[], or unresolved of a deferred unit in coverage-ledger.json",
    needsSkillChange: true,
  },
  {
    id: "not-declared-incomplete",
    profile: "quick",
    requirement: "The run does not say it is incomplete",
    file: "run-metadata.json",
    field: "run_status is not incomplete (incomplete_reason says why when it is)",
    needsSkillChange: true,
  },
  {
    id: "no-unit-unfinished",
    profile: "quick",
    requirement: "No unit is still planned or in progress, with or without Findings",
    file: "coverage-ledger.json",
    field: "status of each unit",
    needsSkillChange: false,
  },
  {
    id: "units-not-coarsened",
    profile: "standard",
    requirement: "Units are not coarsened to the Focused profile's one all-in-scope subsystem",
    file: "coverage-ledger.json",
    field: "canonical_refs.subsystem of each unit",
    needsSkillChange: false,
  },
  {
    id: "final-records-fresh-verifier",
    profile: "standard",
    requirement:
      "Each confirmed or needs_validation record was verified in the final pass by an agent that is not the owner of its unit",
    file: "run-metadata.json",
    field: "final_verifiers[].fingerprint and agent_id, against agent_id in coverage-ledger.json",
    needsSkillChange: true,
  },
  {
    id: "units-per-lifecycle-mode",
    profile: "deep",
    requirement: "Units are split per subsystem and lifecycle mode: at least one unit names a lifecycle mode",
    file: "coverage-ledger.json",
    field: "canonical_refs.lifecycle of each unit",
    needsSkillChange: false,
  },
  {
    id: "critic-waves-to-clean",
    profile: "deep",
    requirement:
      "Critic waves ran until one accepted nothing, and each wave that accepted work was followed by a later hunter wave, or two critic passes in a row were converged",
    file: "run-metadata.json",
    field: "critic_passes[].wave, accepted and converged, against wave in coverage-ledger.json",
    needsSkillChange: true,
  },
  {
    id: "final-records-separate-verifier",
    profile: "deep",
    requirement:
      "The final verifier of each confirmed or needs_validation record is not the owner or a validation verifier of its unit",
    file: "run-metadata.json",
    field: "final_verifiers[].agent_id, against every local_checks[].agent_id in coverage-ledger.json",
    needsSkillChange: true,
  },
];
