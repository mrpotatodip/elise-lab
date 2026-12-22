import type { Effect } from "effect";
import type { ExternalError, Invalid } from "#/lib/effect-query";

export type PullStatusState = "pending" | "success" | "failure";

export type PullStatusVerdict = { state: PullStatusState; text: string };

export type PullStatus = {
  installId: string;
  repo: string;
  prNumber: number;
  sha: string;
  state: PullStatusState;
  text: string;
};

export type SourceAppGateway = {
  redeemSetupCode: (code: string) => Effect.Effect<{ installId: string }, Invalid | ExternalError>;
  installRepos: (installId: string) => Effect.Effect<string[], ExternalError>;
  setPullStatus: (status: PullStatus) => Effect.Effect<void, ExternalError>;
};
