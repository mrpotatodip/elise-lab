import { Effect } from "effect";
import { log } from "#/lib/log";
import type { PullStatusState, SourceAppGateway } from "#/modules/source-app/types";
import { PULL_CARD_KEY, PULL_CARD_TITLE, pullCardOf, type ScannedFinding } from "#/modules/source-app/utils";

export type PullCardTarget = { installId: string; repo: string; prNumber: number };

export type PullCardView = {
  state: PullStatusState | null;
  text: string;
  introduced: readonly ScannedFinding[] | null;
  scanId: string | null;
  offerScan?: boolean;
};

export const writePullCardSvc = (
  gateway: SourceAppGateway,
  target: PullCardTarget,
  view: PullCardView,
): Effect.Effect<void> =>
  gateway
    .setPullCard({
      ...target,
      key: PULL_CARD_KEY,
      title: PULL_CARD_TITLE,
      ...pullCardOf({
        ...view,
        dashboardUrl: gateway.dashboardUrl,
        install: target.installId,
        repo: target.repo,
        prNumber: target.prNumber,
      }),
    })
    .pipe(
      Effect.catchTag("ExternalError", (error) =>
        Effect.sync(() => log.warn("source app: the card was not written", { error })),
      ),
    );
