import { useRouteContext } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { hasAccessPower, isWatcher } from "@repo/contracts/elise";
import { retryRead } from "#/lib/engine-timeout";
import { demoPromptQuery, useDemoActions } from "#/modules/demo";
import { repoKeys, reposQuery } from "#/modules/repo";
import { useGettingStartedFlag } from "./use-getting-started-flag";

export function useDemoStep() {
  const { user } = useRouteContext({ from: "/_app" });
  const enabled = !!user && !isWatcher(user.powers);
  const { skipPrompt } = useDemoActions(repoKeys.all);
  const { data: list } = useQuery({ ...reposQuery(), enabled, retry: retryRead });
  const { data: prompt } = useQuery({ ...demoPromptQuery(), enabled, retry: retryRead });
  const [skippedHere, setSkippedHere] = useGettingStartedFlag(user?.accountId ?? "", "demo-skipped");

  return {
    known: !!list && !!prompt,
    hasDemo: list?.repos.some((repo) => repo.isDemo) ?? false,
    demoSkipped: skippedHere || (prompt?.answered ?? false),
    skip: () => {
      setSkippedHere(true);
      if (user && hasAccessPower(user.powers, "company:runners:create")) skipPrompt.mutate();
    },
  };
}
