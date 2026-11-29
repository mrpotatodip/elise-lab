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

// -----
// Where a Lifetime holder asks for a change or a refund: the public
// address on the marketing site.
// -----
export const CREDIT_SUPPORT_EMAIL = "admin@eliselab.com";
