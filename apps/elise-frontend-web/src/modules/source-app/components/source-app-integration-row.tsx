import { useQueries, useQuery, useSuspenseQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { GitPullRequest } from "lucide-react";
import { Badge } from "#/components/ui/badge";
import { buttonVariants } from "#/components/ui/button";
import { SkeletonBar } from "#/components/ui/skeleton";
import { useNow } from "#/lib/use-now";
import { cn } from "#/lib/utils";
import { runnersQuery } from "#/modules/runner";
import { SOURCE_APP_COPY } from "../constants";
import { sourceAppInstallsQuery, sourceInstallReposQuery } from "../hooks";
import { sourceChecksSummary } from "../utils";

function SourceChecksStatus({ installIds }: { installIds: string[] }) {
  const installs = useQueries({ queries: installIds.map((installId) => sourceInstallReposQuery(installId)) });
  const runners = useQuery(runnersQuery());
  const nowMs = useNow();

  if (runners.isPending || installs.some((install) => install.isPending))
    return (
      <output aria-label="Loading" className="flex items-center gap-3">
        <SkeletonBar className="h-6 w-32 rounded-full" />
      </output>
    );

  const failed = runners.isError || installs.some((install) => install.isError);
  const summary = failed
    ? ({ variant: "neutral", label: SOURCE_APP_COPY.installed, detail: SOURCE_APP_COPY.statusUnknown } as const)
    : sourceChecksSummary(
        installs.flatMap((install) => install.data?.repos ?? []),
        runners.data,
        nowMs,
      );

  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
      <Badge variant={summary.variant}>{summary.label}</Badge>
      {summary.detail && <span className="text-sm text-muted-foreground">{summary.detail}</span>}
    </div>
  );
}

export function SourceAppIntegrationRow() {
  const { data } = useSuspenseQuery(sourceAppInstallsQuery());
  const active = data.installs.flatMap(({ installId, uninstalledAt }) => (uninstalledAt === null ? [installId] : []));
  const action = active.length > 0 ? SOURCE_APP_COPY.manage : SOURCE_APP_COPY.setUp;

  return (
    <li className="relative flex flex-wrap items-center justify-between gap-4 px-5 py-5 transition-colors hover:bg-accent/40">
      <div className="flex min-w-0 items-start gap-4">
        <span aria-hidden="true" className="grid size-10 shrink-0 place-items-center rounded-lg border bg-muted/50">
          <GitPullRequest className="size-5 text-muted-foreground" />
        </span>
        <div className="grid gap-2">
          <div className="grid gap-1">
            <h2 className="text-sm font-medium">{SOURCE_APP_COPY.name}</h2>
            <p className="max-w-copy text-sm leading-relaxed text-muted-foreground">{SOURCE_APP_COPY.summary}</p>
          </div>
          {active.length > 0 ? (
            <SourceChecksStatus installIds={active} />
          ) : (
            <Badge variant="neutral" className="w-fit">
              {SOURCE_APP_COPY.notInstalled}
            </Badge>
          )}
        </div>
      </div>
      <Link
        to="/settings/integrations/tanstack-source"
        aria-label={`${action} ${SOURCE_APP_COPY.name}`}
        className={cn(buttonVariants({ variant: "outline" }), "after:absolute after:inset-0")}
      >
        {action}
      </Link>
    </li>
  );
}
