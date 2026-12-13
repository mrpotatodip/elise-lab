export const CHEF_ANSWER_KIND_VALUES = ["accept", "own", "defer"] as const;
export const CHEF_DECISION_STATE_VALUES = ["open", "deferred", "settled", "to_check"] as const;
export const CHEF_FAILURE_CODE_VALUES = ["NOT_FOUND", "CONFLICT", "INVALID", "UNAUTHORIZED"] as const;
export const CHEF_TOKEN_SCOPE_VALUES = ["mcp", "helper"] as const;
export const CHEF_INSTRUCTIONS_KIND_VALUES = ["grill", "spec", "tickets"] as const;
export type ChefInstructionsKindValue = (typeof CHEF_INSTRUCTIONS_KIND_VALUES)[number];

export const CHEF_JOB_KIND_VALUES = ["job", "import"] as const;
export type ChefJobKindValue = (typeof CHEF_JOB_KIND_VALUES)[number];

export const CHEF_ACTION_VALUES = ["make_spec", "make_tickets", "keep_going"] as const;
export const CHEF_AGENT_STATE_VALUES = ["waiting", "working", "disconnected", "none"] as const;
export const CHEF_TICKET_STATUS_VALUES = ["open", "in_progress", "in_review", "done"] as const;

export type ChefActionValue = (typeof CHEF_ACTION_VALUES)[number];
export type ChefAgentStateValue = (typeof CHEF_AGENT_STATE_VALUES)[number];
export type ChefTicketStatusValue = (typeof CHEF_TICKET_STATUS_VALUES)[number];
export type ChefAnswerKindValue = (typeof CHEF_ANSWER_KIND_VALUES)[number];
export type ChefFailureCodeValue = (typeof CHEF_FAILURE_CODE_VALUES)[number];
export type ChefTokenScopeValue = (typeof CHEF_TOKEN_SCOPE_VALUES)[number];
