import { z } from "zod";
import { DEFAULT_SOURCE_PROVIDER_ID, SOURCE_PROVIDER_IDS } from "#/providers/registry";

export const SCANS_PROVIDER = z.enum(SOURCE_PROVIDER_IDS).optional().meta({
  example: DEFAULT_SOURCE_PROVIDER_ID,
  description:
    "Where the repository lives. Leave it out for github. A gitlab, gitlab-sh or tanstack Scan runs only on a Runner.",
});
export const SCANS_RUNNER_ONLY_MESSAGE =
  "runner_id: Scans of this provider run only on a Runner, which clones with your own git login. Pick a connected Runner.";
export const SCANS_NO_CLOUD_MESSAGE =
  "runner_id: cloud Scans are not offered. Connect a Runner and pick it to start the Scan.";
export const SCANS_SCOPE_RUNNER_ONLY_MESSAGE =
  "scope_paths: a Scan of some folders runs only on a Runner. Pick a connected Runner, or leave the folders out.";
export const SCANS_DIFF_NEEDS_RUNNER_AND_REF_MESSAGE =
  "A diff Scan needs a connected Runner, the pull request's branch as ref, and a valid base branch.";
export const SCANS_FIX_CHECK_RUNNER_ONLY_MESSAGE =
  "fix_check_of: a fix check runs only on a Runner. Pick a connected Runner.";
export const SCANS_FIX_CHECK_NO_FOLDERS_MESSAGE =
  "scope_paths: a fix check takes no folders. Leave the folders out, or name the problems to check.";
export const SCANS_FINDINGS_NEED_FIX_CHECK_MESSAGE =
  "fix_check_findings: naming problems goes with fix_check_of. Add it, or leave the problems out.";
export const SCANS_FIX_CHECK_FINGERPRINT = /^[0-9a-f]{8,64}$/;
export const SCANS_FIX_CHECK_FINGERPRINT_MESSAGE = "a finding is named by its fingerprint: 8 to 64 hex characters";

const fixCheckOfRefusal = (why: string) => `fix_check_of: ${why}`;
export const SCANS_FIX_CHECK_REFUSALS = {
  noScan: (scanId: string) => fixCheckOfRefusal(`this account has no Scan ${scanId}`),
  otherRepo: (scanId: string) => fixCheckOfRefusal(`Scan ${scanId} read another repo`),
  isFixCheck: (scanId: string, firstScanId: string) =>
    fixCheckOfRefusal(`Scan ${scanId} is itself a fix check, a one-off Scan. Name Scan ${firstScanId} instead`),
  notSucceeded: (scanId: string) => fixCheckOfRefusal(`Scan ${scanId} has not succeeded. Name a Scan that succeeded`),
  oneOff: (scanId: string, reason: string | null) =>
    fixCheckOfRefusal(
      `Scan ${scanId} is a one-off Scan${reason ? ` (${reason})` : ""}. Name a Scan of a tracked branch`,
    ),
  tooOld: (scanId: string) =>
    fixCheckOfRefusal(`Scan ${scanId} is too old to check. Scan its branch again and name that Scan`),
  notOpen: (name: string) => `fix_check_findings: ${name} is not an open problem of that Scan's branch`,
  ambiguous: (name: string) =>
    `fix_check_findings: ${name} fits more than one open problem. Give more of the fingerprint`,
};
export const SCANS_EFFORT_MESSAGE = "every Scan runs at high effort. Leave the effort out.";
export const SCANS_PROFILE_MESSAGE = "quick and deep were removed. Leave the profile out.";
export const SCANS_GIT_REF = /^[\w][\w./-]{0,99}$/;

export const RESUME_CLOUD_MESSAGE =
  "Only a Scan that ran on a Runner can be resumed, and this Scan has no Runner job (it ran in the cloud, or it ended before a Runner took it). Start a new Scan.";
export const JOB_OPTIONS_UNREADABLE =
  "This Scan's job options cannot be read, so it cannot be resumed. Start a new Scan.";
export const RESUME_ACTIVE_MESSAGE = "This Scan is still active. Stop it or wait for it to end before resuming it.";
export const RESUME_SUCCEEDED_MESSAGE = "This Scan succeeded, so there is nothing to resume.";
export const RESUME_POOL_SPENT_MESSAGE =
  "This Scan spent its whole Budget cap, so there is no money left to resume with. Start a new Scan with a higher spend limit.";
export const RESUME_PROFILE_REMOVED_MESSAGE =
  "The quick and deep profiles were removed, so this Scan cannot be resumed. Start a new Scan.";
export const RESUME_ARCHIVE_MESSAGE =
  "A Scan of an uploaded zip cannot be resumed, because the Runner resumes only a Scan of a git repository. Upload the zip again as a new Scan.";
export const RESUME_DIFF_MESSAGE =
  "A diff Scan of a pull request cannot be resumed, because a resumed Scan would lose the base it compares against. Scan the pull request again.";
export const RESUME_RUNNER_GONE_MESSAGE =
  "A Scan can only resume on the Runner that ran it, and only that Runner's owner can start it. That Runner was removed or belongs to someone else. Start a new Scan on your own Runner.";

// -----
// Listing and limits
// -----
export const SCANS_PAGE_SIZE = 50;

// -----
// Start hint
// -----
export const START_HINT_HEADER = "x-elise-start-hint";
export const START_HINT_MAX_LENGTH = 200;
