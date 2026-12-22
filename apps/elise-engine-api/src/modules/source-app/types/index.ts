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

export type PullCardButton = { id: string; label: string; url: string };

export type PullCard = {
  installId: string;
  repo: string;
  prNumber: number;
  key: string;
  title: string;
  markdown: string;
  buttons: PullCardButton[];
};

export type SourceAppGateway = {
  dashboardUrl: string;
  setPullCard: (card: PullCard) => Effect.Effect<void, ExternalError>;
  redeemSetupCode: (code: string) => Effect.Effect<{ installId: string }, Invalid | ExternalError>;
  installRepos: (installId: string) => Effect.Effect<string[], ExternalError>;
  setPullStatus: (status: PullStatus) => Effect.Effect<void, ExternalError>;
};
