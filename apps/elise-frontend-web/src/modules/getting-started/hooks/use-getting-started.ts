import { useRouteContext } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { hasAccessPower } from "@repo/contracts/elise";
import { retryRead } from "#/lib/engine-timeout";
import { runnersQuery } from "#/modules/runner";
import { scansQuery } from "#/modules/scan";
import { gettingStarted, hasOwnReport, hasSeenRunner, type GettingStartedResult } from "../utils";
import { useDemoStep } from "./use-demo-step";
import { useGettingStartedFlag } from "./use-getting-started-flag";

export function useGettingStarted(): GettingStartedResult | null {
  const { user } = useRouteContext({ from: "/_app" });
  const accountId = user?.accountId ?? "";
  const canSeeRunners = !!user && hasAccessPower(user.powers, "company:runners:create");
  const { data: list } = useQuery({ ...scansQuery(), refetchOnWindowFocus: "always", retry: retryRead });
  const [gitSkipped] = useGettingStartedFlag(accountId, "git-skipped");
  const [dismissed] = useGettingStartedFlag(accountId, "dismissed");
  const { hasDemo, demoSkipped } = useDemoStep();
  const cardShown = !dismissed && !!list && !hasOwnReport(list.scans);
  const { data: runners } = useQuery({
    ...runnersQuery((items) => cardShown && !hasSeenRunner(items)),
    enabled: canSeeRunners,
    refetchOnWindowFocus: "always",
    retry: retryRead,
  });

  if (!canSeeRunners || !runners || !list) return null;
  return gettingStarted({ runners, scans: list.scans, hasDemo, demoSkipped, gitSkipped, dismissed });
}
