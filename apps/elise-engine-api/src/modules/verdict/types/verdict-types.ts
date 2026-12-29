import type { FindingSeverityValue, FindingTriageStatusValue, ProfileMetValue } from "@repo/contracts/elise";

export type JudgedScan = {
  id: string;
  createdAt: Date;
  skill: string;
  profile: string;
  partial: boolean | null;
  profileMet: ProfileMetValue | null;
  priorsGiven: number | null;
  priorsUnchecked: number | null;
  model: string;
};

export type JudgedFinding = {
  scanId: string;
  fingerprint: string;
  title: string;
  severity: FindingSeverityValue | null;
  class: string;
  file: string | null;
  line: number | null;
  impact?: string | null;
  evidence?: string | null;
  fix?: string | null;
  needs?: string | null;
};

export type JudgedTriage = {
  fingerprint: string;
  status: FindingTriageStatusValue;
  note: string | null;
  acceptedUntil: Date | null;
  duplicateOf: string | null;
};

export type JudgeInput = {
  commit: string;
  scans: JudgedScan[];
  findings: JudgedFinding[];
  triage: JudgedTriage[];
  now: Date;
};
