// -----
// Hand-over files (ADR 0006)
// -----
export const DECIDED_PROBLEMS_LIMIT = 50;
export const DECIDED_PROBLEMS_STATUSES = ["false_positive", "accepted_risk", "duplicate"] as const;
export const DECIDED_PROBLEMS_FILE = "decided-problems.json";
export const OPEN_PROBLEMS_LIMIT = 50;
export const OPEN_PROBLEMS_FILE = "open-problems.json";
export const OPEN_PROBLEM_ANSWERS = ["still_there", "gone", "not_reached"] as const;
