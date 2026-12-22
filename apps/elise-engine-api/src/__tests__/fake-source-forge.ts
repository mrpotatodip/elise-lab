import { Effect } from "effect";
import { Invalid } from "#/lib/effect-query";
import type { PullCard, PullStatus, SourceAppGateway } from "#/modules/source-app/types";

export const fakeSourceForge = () => {
  const codes = new Map<string, string>();
  const repos = new Map<string, string[]>();
  const statuses: PullStatus[] = [];
  const install = (installId: string, includedRepos: string[] = []) => {
    const code = `setup-${installId}-${codes.size + 1}`;
    codes.set(code, installId);
    repos.set(installId, includedRepos);
    return code;
  };
  const cards: PullCard[] = [];
  const gateway: SourceAppGateway = {
    dashboardUrl: "https://elise.test",
    setPullCard: (card) =>
      Effect.sync(() => {
        cards.push(card);
      }),
    redeemSetupCode: (code) => {
      const installId = codes.get(code);
      if (installId === undefined) return Effect.fail(new Invalid({ message: "The setup code is not valid" }));
      codes.delete(code);
      return Effect.succeed({ installId });
    },
    installRepos: (installId) => Effect.succeed(repos.get(installId) ?? []),
    setPullStatus: (status) =>
      Effect.sync(() => {
        statuses.push(status);
      }),
  };
  const statusOf = (repo: string, prNumber: number, sha: string) =>
    statuses.findLast((status) => status.repo === repo && status.prNumber === prNumber && status.sha === sha);
  const cardOf = (repo: string, prNumber: number) =>
    cards.findLast((card) => card.repo === repo && card.prNumber === prNumber);
  return { install, gateway, statuses, statusOf, cards, cardOf };
};
