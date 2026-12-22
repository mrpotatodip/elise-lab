import type { Effect } from "effect";
import type { ExternalError, Invalid } from "#/lib/effect-query";

export type SourceAppGateway = {
  redeemSetupCode: (code: string) => Effect.Effect<{ installId: string }, Invalid | ExternalError>;
};
