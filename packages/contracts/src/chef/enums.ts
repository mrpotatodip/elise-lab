export const CHEF_ANSWER_KIND_VALUES = ["accept", "own", "defer"] as const;
export const CHEF_DECISION_STATE_VALUES = ["open", "deferred", "settled", "to_check"] as const;
export const CHEF_FAILURE_CODE_VALUES = ["NOT_FOUND", "CONFLICT", "INVALID"] as const;

export type ChefAnswerKindValue = (typeof CHEF_ANSWER_KIND_VALUES)[number];
export type ChefFailureCodeValue = (typeof CHEF_FAILURE_CODE_VALUES)[number];
