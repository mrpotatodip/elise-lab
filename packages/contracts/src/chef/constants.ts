import type { ChefJobKindValue } from "./enums";

// -----
// Sessions and Rounds
// -----
export const CHEF_SESSION_TOPIC_MAX = 200;
export const CHEF_ROUND_QUESTIONS_MAX = 40;
export const CHEF_QUESTION_ID_MAX = 20;
export const CHEF_QUESTION_TITLE_MAX = 300;
export const CHEF_TEXT_MAX = 10_000;

// -----
// Specs and Tickets
// -----
export const CHEF_SPEC_BODY_MAX = 100_000;
export const CHEF_TICKETS_MAX = 100;
export const CHEF_CRITERIA_MAX = 30;

// -----
// Instructions
// -----
export const CHEF_INSTRUCTIONS_MAX = 20_000;

// -----
// Chef tokens
// -----
export const CHEF_TOKEN_NAME_MAX = 100;

// -----
// The helper's protocol: the oldest version, and the first that understands each kind of job
// -----
export const CHEF_PROTOCOL_OLDEST = 1;
export const CHEF_JOB_NEEDS = { job: 1, import: 2 } as const satisfies Record<ChefJobKindValue, number>;
