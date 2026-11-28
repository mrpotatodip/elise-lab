import { useRouteContext } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { hasAccessPower, isWatcher } from "@repo/contracts/elise";
import { demoKeys, demoPromptQuery, skipDemoPrompt } from "#/modules/demo";
import { reposQuery } from "#/modules/repo";
import { useGettingStartedFlag } from "./use-getting-started-flag";

export function useDemoStep() {
  const { user } = useRouteContext({ from: "/_app" });
  const enabled = !!user && !isWatcher(user.powers);
  const queryClient = useQueryClient();
  const { data: list } = useQuery({ ...reposQuery(), enabled });
  const { data: prompt } = useQuery({ ...demoPromptQuery(), enabled });
  const [skippedHere, setSkippedHere] = useGettingStartedFlag(user?.accountId ?? "", "demo-skipped");
  const skipForAccount = useMutation({
    mutationFn: () => skipDemoPrompt(),
    onSuccess: (answer) => queryClient.setQueryData(demoKeys.prompt(), answer),
    onError: (error) => toast.error(`We couldn't save your Skip for the account. ${error.message}`),
  });

  return {
    known: !!list && !!prompt,
    hasDemo: list?.repos.some((repo) => repo.isDemo) ?? false,
    demoSkipped: skippedHere || (prompt?.answered ?? false),
    skip: () => {
      setSkippedHere(true);
      if (user && hasAccessPower(user.powers, "company:runners:create")) skipForAccount.mutate();
    },
  };
}
