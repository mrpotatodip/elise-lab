import type { AttackPathKindValue } from "@repo/contracts/elise";

// -----
// The words in the Attack path graph of a Finding.
// -----
export const UNPROVEN_END_TEXT = "Not proven yet";
export const FIX_STEP_LABEL = "Fix goes here";
export const HARM_FALLBACK_TEXT = "The harm happens here";
export const HARM_END_LABEL = "What goes wrong";
export const FIX_BADGE_LABEL = "changed";
export const STOPPED_BADGE_LABEL = "Stopped";
export const GRAPH_TITLE = "How it happens";
export const GRAPH_OPEN_LABEL = "Open full screen";
export const DETAILS_BUTTON_LABEL = "Show details";

export const DETAIL_HEADINGS = {
  kind: "Kind of step",
  fix: "How to fix it",
  fixDetail: "Fix in detail",
  harm: "What would happen",
} as const;

export const ATTACK_PATH_KIND_LABELS = {
  entrypoint: "Where it starts",
  propagation: "Passed along",
  sink: "Where the harm happens",
} as const satisfies Record<AttackPathKindValue, string>;
