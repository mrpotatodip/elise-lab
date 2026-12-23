import { Effect } from "effect";
import { log } from "#/lib/log";
import { PULL_CARD_KEY, PULL_CARD_TITLE } from "#/modules/source-app/constants";
import type { PullCardTarget, PullCardView, SourceAppGateway } from "#/modules/source-app/types";
import { pullCardOf } from "#/modules/source-app/utils";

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
