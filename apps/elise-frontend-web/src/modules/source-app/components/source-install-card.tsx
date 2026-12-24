import { useQuery } from "@tanstack/react-query";
import { Button } from "#/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "#/components/ui/card";
import { SkeletonCard } from "#/components/ui/skeleton";
import { hydratedTimeZone, useHydrated } from "#/lib/use-hydrated";
import { useNow } from "#/lib/use-now";
import { runnersQuery, runnerWhen } from "#/modules/runner";
import { SOURCE_APP_COPY } from "../constants";
import { sourceInstallReposQuery } from "../hooks";
import type { SourceAppInstall } from "../schemas";
import { sourceInstallName } from "../utils";
import { SourceCheckRow } from "./source-check-row";

export function SourceInstallCard({ install }: { install: SourceAppInstall }) {
  const { installId, installedAt } = install;
  const repos = useQuery(sourceInstallReposQuery(installId));
  const runners = useQuery(runnersQuery());
  const zone = hydratedTimeZone(useHydrated());
  const nowMs = useNow();

  if (repos.isPending || runners.isPending) return <SkeletonCard rows={2} rowClassName="h-24" />;

  const failed = repos.isError || runners.isError;

  return (
    <Card>
      <CardHeader>
        <CardTitle>{sourceInstallName(installId, repos.data?.repos ?? [])}</CardTitle>
        <p className="text-sm leading-relaxed text-muted-foreground">Installed {runnerWhen(installedAt, zone)}.</p>
      </CardHeader>
      <CardContent>
        {failed ? (
          <div role="alert" className="grid justify-items-start gap-3">
            <p className="text-sm leading-relaxed">{SOURCE_APP_COPY.reposFailed}</p>
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                void repos.refetch();
                void runners.refetch();
              }}
            >
              {SOURCE_APP_COPY.tryAgain}
            </Button>
          </div>
        ) : repos.data.repos.length === 0 ? (
          <p className="max-w-copy text-sm leading-relaxed text-muted-foreground">{SOURCE_APP_COPY.noRepos}</p>
        ) : (
          <ul className="divide-y">
            {repos.data.repos.map(({ repo, check }) => (
              <SourceCheckRow
                key={repo}
                installId={installId}
                repo={repo}
                check={check}
                runners={runners.data}
                nowMs={nowMs}
              />
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}
