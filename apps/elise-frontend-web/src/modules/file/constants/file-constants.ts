import type { FileName } from "../schemas";

export const FILE_LABELS = {
  "REPORT.md": { label: "Report", hint: "The written summary of the audit" },
  "FINDINGS-DETAIL.md": { label: "Finding details", hint: "Each finding, with its evidence" },
  "NEEDS-VALIDATION.md": {
    label: "To check by hand",
    hint: "Findings a person should confirm; the scan could not decide",
  },
} as const satisfies Record<FileName, { label: string; hint: string }>;

export const FILE_TIME_HINT = "Dates and times on this page are in UTC.";

export const FILE_TABS_LABEL = "Filter files by type";

export const FILE_FILTER_LABELS = {
  repo: "Repository",
  branch: "Branch",
  from: "From (UTC)",
  to: "To (UTC)",
  search: "Search files by repository",
  clear: "Clear filters",
} as const;
