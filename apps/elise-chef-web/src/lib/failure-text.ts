import type { ChefFailureCodeValue } from "@repo/contracts/chef";

export const FAILURE_TEXT = {
  NOT_FOUND: "Chef could not find that. Reload the page.",
  CONFLICT: "Chef cannot do that right now. Check the agent's status and try again.",
  INVALID: "Chef did not accept that. Check what you entered and try again.",
  UNAUTHORIZED: "Chef did not let you in. Reload the page.",
  OTHER: "Chef could not do that. Try again.",
} satisfies Record<ChefFailureCodeValue | "OTHER", string>;

const KNOWN = new Set(Object.values(FAILURE_TEXT));

export const failureTextOf = (error: Error) => (KNOWN.has(error.message) ? error.message : FAILURE_TEXT.OTHER);
