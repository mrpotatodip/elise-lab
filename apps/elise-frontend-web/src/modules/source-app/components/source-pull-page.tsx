import { useMutation, useQueryClient, useSuspenseQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { Badge } from "#/components/ui/badge";
import { Button, buttonVariants } from "#/components/ui/button";
import { Card, CardContent, CardHeader } from "#/components/ui/card";
import { toastWriteProblem } from "#/lib/write-toast";
import { ShellPublicBrand, ShellPublicThemeSwitch } from "#/modules/shell";
import { startSourcePullScan } from "../api";
import { SOURCE_PULL_COPY } from "../constants";
import { sourceAppKeys, sourcePullQuery } from "../hooks";
import type { SourcePullSearch } from "../schemas";

export function SourcePullPage({ search }: { search: SourcePullSearch }) {
  const queryClient = useQueryClient();
  const { data: pull } = useSuspenseQuery(sourcePullQuery(search));
  const start = useMutation({
    mutationFn: () => startSourcePullScan({ data: search }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: sourceAppKeys.pull(search) }),
    onError: (error) => toastWriteProblem("We couldn't start the Scan.", error),
  });

  return (
    <main className="mx-auto grid min-h-svh w-full max-w-lg content-center gap-8 p-6">
      <ShellPublicThemeSwitch />
      <ShellPublicBrand />
      <Card className="shadow-raised">
        <CardHeader className="gap-1.5 px-8 pb-4 pt-8">
          <h1 className="text-xl font-semibold leading-none tracking-tight">
            {pull.repo} #{pull.prNumber}
          </h1>
          <p className="text-sm text-muted-foreground">{SOURCE_PULL_COPY.hint}</p>
        </CardHeader>
        <CardContent className="grid gap-4 px-8 pb-8 text-sm">
          {!pull.sameRepo && (
            <p className="text-muted-foreground">
              {pull.headRepo === null ? SOURCE_PULL_COPY.headUnknown : SOURCE_PULL_COPY.fork(pull.headRepo)}
            </p>
          )}
          {pull.draft && <p className="text-muted-foreground">{SOURCE_PULL_COPY.draft}</p>}
          {pull.scan ? (
            <div className="flex flex-wrap items-center gap-2">
              <Badge variant="neutral">{pull.scan.status}</Badge>
              <span>{pull.scan.text}</span>
              <Link
                to="/scans/$scanId"
                params={{ scanId: pull.scan.scanId }}
                className="inline-flex min-h-6 items-center underline"
              >
                {SOURCE_PULL_COPY.openScan}
              </Link>
            </div>
          ) : (
            <p className="text-muted-foreground">{SOURCE_PULL_COPY.noScan}</p>
          )}
          {pull.canStart ? (
            <div>
              <Button size="lg" disabled={start.isPending} onClick={() => start.mutate()}>
                {start.isPending
                  ? SOURCE_PULL_COPY.starting
                  : pull.scan
                    ? SOURCE_PULL_COPY.again
                    : SOURCE_PULL_COPY.scan}
              </Button>
            </div>
          ) : (
            <p className="text-muted-foreground">
              {pull.checkEnabled ? SOURCE_PULL_COPY.notOwner : SOURCE_PULL_COPY.checkOff}
            </p>
          )}
          <Link to="/overview" className={buttonVariants({ variant: "outline" })}>
            {SOURCE_PULL_COPY.back}
          </Link>
        </CardContent>
      </Card>
    </main>
  );
}
