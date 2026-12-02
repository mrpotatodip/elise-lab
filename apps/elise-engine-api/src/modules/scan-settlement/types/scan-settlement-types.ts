export type SettleSource = { by: "stop" } | { by: "workflow"; status: "succeeded" | "failed" };

export type ScanSettlement =
  | { settled: true; chargeUsd: number }
  | { settled: false; reason: "left_to_stop" | "no_plan" | "missing_cost" | "nothing_held" };
