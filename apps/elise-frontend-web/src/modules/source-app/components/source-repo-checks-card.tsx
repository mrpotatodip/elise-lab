import { Suspense, useState } from "react";
import { useMutation, useQueryClient, useSuspenseQuery } from "@tanstack/react-query";
import { SOURCE_REPO_CHECK_MAX_CAP_USD } from "@repo/contracts/elise";
import { Badge } from "#/components/ui/badge";
import { Button } from "#/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "#/components/ui/card";
import { Input } from "#/components/ui/input";
import { toastWriteProblem } from "#/lib/write-toast";
import { runnerPickable, runnersQuery } from "#/modules/runner";
import { setSourceRepoCheck, turnOffSourceRepoCheck } from "../api";
import { SOURCE_APP_COPY } from "../constants";
import { sourceAppInstallsQuery, sourceAppKeys, sourceInstallReposQuery } from "../hooks";
import type { SourceRepoCheck } from "../schemas";
import { sourceCheckCapOf } from "../utils";

const SELECT_CLASS =
  "h-10 rounded-lg border border-input bg-background/60 px-3 text-sm shadow-control focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

type Runners = ReturnType<typeof useRunnerChoices>;

function useRunnerChoices() {
  const { data } = useSuspenseQuery(runnersQuery());
  return data.filter(runnerPickable);
}

function RepoCheckRow({
  installId,
  repo,
  check,
  runners,
}: {
  installId: string;
  repo: string;
  check: SourceRepoCheck | null;
  runners: Runners;
}) {
  const queryClient = useQueryClient();
  const [runnerId, setRunnerId] = useState(check?.runnerId ?? runners[0]?.id ?? "");
  const [capText, setCapText] = useState(String(check?.budgetCapUsd ?? SOURCE_REPO_CHECK_MAX_CAP_USD));
  const cap = sourceCheckCapOf(capText);
  const refresh = () => queryClient.invalidateQueries({ queryKey: sourceAppKeys.repos(installId) });

  const turnOn = useMutation({
    mutationFn: () =>
      setSourceRepoCheck({ data: { installId, repo, runnerId, budgetCapUsd: cap ?? SOURCE_REPO_CHECK_MAX_CAP_USD } }),
    onSuccess: refresh,
    onError: (error) => toastWriteProblem("We couldn't turn the check on.", error),
  });
  const turnOff = useMutation({
    mutationFn: (checkId: string) => turnOffSourceRepoCheck({ data: { checkId } }),
    onSuccess: refresh,
    onError: (error) => toastWriteProblem("We couldn't turn the check off.", error),
  });

  const on = check?.enabled === true;
  const runnerGone = check !== null && !check.enabled;
  const busy = turnOn.isPending || turnOff.isPending;

  return (
    <li className="grid gap-3 py-3 text-sm sm:grid-cols-[1fr_auto] sm:items-center">
      <span>
        <span className="block font-medium">{repo}</span>
        {runnerGone && <span className="block text-xs text-muted-foreground">{SOURCE_APP_COPY.checkOffHint}</span>}
      </span>
      <div className="flex flex-wrap items-center gap-2">
        <Badge variant={on ? "success" : "neutral"}>{on ? SOURCE_APP_COPY.checkOn : SOURCE_APP_COPY.checkOff}</Badge>
        <select
          aria-label={`Runner for ${repo}`}
          className={SELECT_CLASS}
          value={runnerId}
          onChange={(event) => setRunnerId(event.target.value)}
        >
          {runners.length === 0 && <option value="">{SOURCE_APP_COPY.noRunner}</option>}
          {runners.map((runner) => (
            <option key={runner.id} value={runner.id}>
              {runner.name}
            </option>
          ))}
        </select>
        <Input
          aria-label={`Budget cap in dollars for ${repo}`}
          aria-invalid={cap === null}
          className="w-24"
          inputMode="decimal"
          value={capText}
          onChange={(event) => setCapText(event.target.value)}
        />
        <Button disabled={busy || cap === null || runnerId === ""} onClick={() => turnOn.mutate()}>
          {on ? SOURCE_APP_COPY.save : SOURCE_APP_COPY.turnOn}
        </Button>
        {on && check && (
          <Button variant="outline" disabled={busy} onClick={() => turnOff.mutate(check.id)}>
            {SOURCE_APP_COPY.turnOff}
          </Button>
        )}
      </div>
    </li>
  );
}

export function SourceRepoChecks() {
  const { data } = useSuspenseQuery(sourceAppInstallsQuery());
  return data.installs
    .filter((install) => install.uninstalledAt === null)
    .map((install) => (
      <Suspense key={install.installId} fallback={null}>
        <SourceRepoChecksCard installId={install.installId} />
      </Suspense>
    ));
}

function SourceRepoChecksCard({ installId }: { installId: string }) {
  const { data } = useSuspenseQuery(sourceInstallReposQuery(installId));
  const runners = useRunnerChoices();

  return (
    <Card>
      <CardHeader className="gap-1.5">
        <CardTitle>{SOURCE_APP_COPY.checksTitle(installId)}</CardTitle>
        <p className="max-w-copy text-sm leading-relaxed text-muted-foreground">{SOURCE_APP_COPY.checksHint}</p>
      </CardHeader>
      <CardContent>
        {data.repos.length === 0 ? (
          <p className="text-sm text-muted-foreground">{SOURCE_APP_COPY.noRepos}</p>
        ) : (
          <ul className="divide-y">
            {data.repos.map(({ repo, check }) => (
              <RepoCheckRow key={repo} installId={installId} repo={repo} check={check} runners={runners} />
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}
