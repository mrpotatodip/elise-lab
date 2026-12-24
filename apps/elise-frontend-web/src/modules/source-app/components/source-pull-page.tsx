import { useMutation, useQueryClient, useSuspenseQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { ExternalLink } from "lucide-react";
import { Badge } from "#/components/ui/badge";
import { Button, buttonVariants } from "#/components/ui/button";
import { Card, CardContent, CardHeader } from "#/components/ui/card";
import { toastWriteProblem } from "#/lib/write-toast";
import { ShellPublicBrand, ShellPublicThemeSwitch } from "#/modules/shell";
import { startSourcePullScan } from "../api";
import { SOURCE_PULL_COPY } from "../constants";
import { sourceAppKeys, sourcePullQuery } from "../hooks";
import type { SourcePullSearch } from "../schemas";
import { sourcePullResult, sourcePullUrl } from "../utils";
import { SourceConfirmDialog } from "./source-confirm-dialog";

export function SourcePullPage({ search }: { search: SourcePullSearch }) {
  const queryClient = useQueryClient();
  const { data: pull } = useSuspenseQuery(sourcePullQuery(search));
  const start = useMutation({
    mutationFn: () => startSourcePullScan({ data: search }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: sourceAppKeys.pull(search) }),
    onError: (error) => toastWriteProblem("We couldn't start the Scan.", error),
  });
  const result = sourcePullResult(pull);

  return (
    <main className="mx-auto grid min-h-svh w-full max-w-lg content-center gap-8 p-6">
      <ShellPublicThemeSwitch />
      <ShellPublicBrand />
      <Card className="shadow-raised">
        <CardHeader className="gap-2 px-8 pb-8 pt-8">
          <h1 className="break-words text-xl font-semibold leading-tight tracking-tight">
            {pull.repo} #{pull.prNumber}
          </h1>
          <p className="text-sm leading-relaxed text-muted-foreground">{SOURCE_PULL_COPY.hint}</p>
          <a
            href={sourcePullUrl(pull.repo, pull.prNumber)}
            target="_blank"
            rel="noreferrer"
            className="inline-flex min-h-6 w-fit items-center gap-1.5 text-sm underline underline-offset-4"
          >
            {SOURCE_PULL_COPY.onSource}
            <ExternalLink aria-hidden="true" className="size-3.5" />
          </a>
        </CardHeader>
        <CardContent className="grid gap-5 px-8 py-6 text-sm leading-relaxed">
          {!pull.sameRepo && (
            <p>{pull.headRepo === null ? SOURCE_PULL_COPY.headUnknown : SOURCE_PULL_COPY.fork(pull.headRepo)}</p>
          )}
          {pull.draft && <p className="text-muted-foreground">{SOURCE_PULL_COPY.draft}</p>}
          {result ? (
            <div className="grid justify-items-start gap-2">
              <Badge variant={result.variant}>{result.label}</Badge>
              <p>{result.text}</p>
            </div>
          ) : (
            pull.sameRepo && <p className="text-muted-foreground">{SOURCE_PULL_COPY.noScan}</p>
          )}
          {(pull.scan || pull.canStart) && (
            <div className="flex flex-wrap items-center gap-3">
              {pull.scan && (
                <Link
                  to="/scans/$scanId"
                  params={{ scanId: pull.scan.scanId }}
                  className={buttonVariants({ size: "lg" })}
                >
                  {SOURCE_PULL_COPY.openScan}
                </Link>
              )}
              {pull.canStart && pull.scan && (
                <SourceConfirmDialog
                  trigger={start.isPending ? SOURCE_PULL_COPY.starting : SOURCE_PULL_COPY.again}
                  title={SOURCE_PULL_COPY.againTitle}
                  description={SOURCE_PULL_COPY.againHint}
                  cancel={SOURCE_PULL_COPY.cancel}
                  action={SOURCE_PULL_COPY.again}
                  disabled={start.isPending}
                  onConfirm={() => start.mutate()}
                />
              )}
              {pull.canStart && !pull.scan && (
                <Button size="lg" disabled={start.isPending} onClick={() => start.mutate()}>
                  {start.isPending ? SOURCE_PULL_COPY.starting : SOURCE_PULL_COPY.scan}
                </Button>
              )}
            </div>
          )}
          {!pull.canStart && pull.sameRepo && (
            <p className="text-muted-foreground">
              {pull.checkEnabled ? SOURCE_PULL_COPY.notOwner : SOURCE_PULL_COPY.checkOff}
            </p>
          )}
        </CardContent>
      </Card>
      <Link
        to="/overview"
        className="inline-flex min-h-6 items-center justify-self-center text-sm text-muted-foreground underline underline-offset-4"
      >
        {SOURCE_PULL_COPY.back}
      </Link>
    </main>
  );
}
