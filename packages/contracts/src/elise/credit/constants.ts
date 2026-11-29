// -----
// The plan a checkout that names none starts: an older dashboard
// posts no body.
// -----
export const CREDIT_DEFAULT_PLAN_KEY = "runner";

// -----
// The most Accounts that may hold a Lifetime at once, across all
// Plans (ADR 0020). Two payments racing for the last place are both
// honoured, so the real count may pass it.
// -----
export const CREDIT_LIFETIME_PLACES = 100;
