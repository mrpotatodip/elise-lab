// -----
// Who settles a cloud Scan, and so where its outcome comes from:
// the Stop, or the Workflow with the status it ended on.
// -----
export type SettleSource = { by: "stop" } | { by: "workflow"; status: "succeeded" | "failed" };

// -----
// What settling did. left_to_stop: a Stopped Scan the Workflow
// reached. no_plan: the Account has none. missing_cost: a succeeded
// Scan the meter never read. nothing_held: no open hold, because the
// Scan ran on the Account's own key or was settled already.
// -----
export type ScanSettlement =
  | { settled: true; chargeUsd: number }
  | { settled: false; reason: "left_to_stop" | "no_plan" | "missing_cost" | "nothing_held" };
