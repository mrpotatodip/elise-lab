import type { ReactNode } from "react";
import { Link, useRouteContext } from "@tanstack/react-router";
import { Check, Circle, Minus } from "lucide-react";
import { Button } from "#/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "#/components/ui/card";
import { cn } from "#/lib/utils";
import { useDemoActions } from "#/modules/demo";
import { repoKeys } from "#/modules/repo";
import { RUNNER_LOGIN_COMMAND } from "#/modules/runner";
import { ScanNewDialog } from "#/modules/scan";
import { CopyCommand, INLINE_LINK_CLASS } from "#/modules/shared";
import {
  GETTING_STARTED_RELEASES_URL,
  GETTING_STARTED_DOCTOR_COMMAND,
  GETTING_STARTED_INSTALL_COMMAND,
  GETTING_STARTED_RUN_COMMAND,
  GETTING_STARTED_WINDOWS_INSTALL_COMMAND,
} from "../constants";
import { useDemoStep, useGettingStarted, useGettingStartedFlag } from "../hooks";
import type { GettingStartedTaskKey } from "../utils";

type TaskProps = {
  done: boolean;
  skipped?: boolean;
  title: string;
  children: ReactNode;
};

function Task({ done, skipped = false, title, children }: TaskProps) {
  const Icon = skipped ? Minus : done ? Check : Circle;
  return (
    <li className="flex gap-3 py-4 first:pt-0 last:pb-0">
      <span
        aria-hidden="true"
        className={cn(
          "mt-0.5 grid size-5 shrink-0 place-items-center rounded-full",
          done && !skipped ? "bg-status-success-soft text-status-success" : "text-muted-foreground",
        )}
      >
        <Icon className="size-3.5" />
      </span>
      <div className="flex min-w-0 flex-1 flex-col gap-2">
        <h3 className={cn("text-sm font-semibold leading-snug", done && "text-muted-foreground")}>
          {title}
          {skipped ? (
            <>
              {" "}
              <span className="ml-1 text-xs font-normal">Skipped</span>
            </>
          ) : (
            <span className="sr-only">{done ? " (done)" : " (open)"}</span>
          )}
        </h3>
        {children}
      </div>
    </li>
  );
}

export function GettingStartedCard() {
  const { user } = useRouteContext({ from: "/_app" });
  const accountId = user?.accountId ?? "";
  const result = useGettingStarted();
  const [, setGitSkipped] = useGettingStartedFlag(accountId, "git-skipped");
  const [, setDismissed] = useGettingStartedFlag(accountId, "dismissed");
  const demo = useDemoStep();
  const { openDemo } = useDemoActions(repoKeys.all);

  if (!result?.show) return null;
  const task = (key: GettingStartedTaskKey) => result.tasks.find((item) => item.key === key);
  const done = (key: GettingStartedTaskKey) => task(key)?.done ?? false;
  const skip = () => setGitSkipped(true);

  return (
    <Card>
      <CardHeader className="flex-row items-start justify-between gap-3">
        <div className="grid gap-1.5">
          <CardTitle>Getting started</CardTitle>
          <p className="max-w-copy text-sm leading-relaxed text-muted-foreground">
            These tasks take you to your first Report. The demo is optional, and the others tick themselves as Elise
            sees your Runner and Scans.
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-3">
          <a
            href={GETTING_STARTED_RELEASES_URL}
            target="_blank"
            rel="noreferrer"
            className={cn(INLINE_LINK_CLASS, "min-h-6")}
          >
            All downloads
          </a>
          <Button type="button" size="sm" variant="ghost" onClick={() => setDismissed(true)}>
            Dismiss
          </Button>
        </div>
      </CardHeader>
      <CardContent>
        <ol className="flex flex-col divide-y">
          <Task done={done("demo")} skipped={task("demo")?.skipped} title="See a demo Scan">
            <p className="max-w-copy text-sm leading-relaxed text-muted-foreground">
              A Replay of one real, earlier Scan of a vulnerable app, with its Report. Nothing new runs.
            </p>
            <div className="flex gap-2">
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={openDemo.isPending}
                onClick={() => openDemo.mutate()}
              >
                {demo.hasDemo ? "Open the demo" : "Run demo scan"}
              </Button>
              {done("demo") ? null : (
                <Button type="button" size="sm" variant="ghost" onClick={demo.skip}>
                  Skip
                </Button>
              )}
            </div>
          </Task>
          <Task done={done("install")} title="Install the Runner">
            <p className="max-w-copy text-sm leading-relaxed text-muted-foreground">On macOS or Linux:</p>
            <CopyCommand command={GETTING_STARTED_INSTALL_COMMAND} />
            <p className="max-w-copy text-sm leading-relaxed text-muted-foreground">
              On Windows, in PowerShell (new: it needs Git for Windows, and Windows may show a SmartScreen warning
              because the file is not signed yet):
            </p>
            <CopyCommand command={GETTING_STARTED_WINDOWS_INSTALL_COMMAND} />
            <p className="max-w-copy text-sm leading-relaxed text-muted-foreground">
              Claude Code must be installed and signed in on that computer.
            </p>
          </Task>
          <Task done={done("login")} title="Log the Runner in">
            <CopyCommand command={RUNNER_LOGIN_COMMAND} />
            <p className="max-w-copy text-sm leading-relaxed text-muted-foreground">
              It opens this site so you can approve the computer on the device page.
            </p>
          </Task>
          <Task done={done("git-access")} title="Check git access (private repositories only)">
            <CopyCommand command={GETTING_STARTED_DOCTOR_COMMAND} />
            {done("git-access") ? null : (
              <div>
                <Button type="button" size="sm" variant="outline" onClick={skip}>
                  Skip
                </Button>
              </div>
            )}
          </Task>
          <Task done={done("run")} title="Start the Runner">
            <CopyCommand command={GETTING_STARTED_RUN_COMMAND} />
            <p className="max-w-copy text-sm leading-relaxed text-muted-foreground">
              Keep it open. This task is done once the Runner has asked Elise for work.
            </p>
          </Task>
          <Task done={done("first-scan")} title="Start a first Scan">
            <p className="max-w-copy text-sm leading-relaxed text-muted-foreground">
              Keep <code className="font-mono">elise run</code> open on the computer so it picks the Scan up.
            </p>
            <div>
              <ScanNewDialog label="Start a Scan" variant="outline" />
            </div>
          </Task>
          <Task done={done("report")} title="Read the Report">
            <p className="max-w-copy text-sm leading-relaxed text-muted-foreground">
              When the Scan finishes, open it from{" "}
              <Link to="/scans" className={INLINE_LINK_CLASS}>
                Scans
              </Link>
              . This card goes away once you have a Report.
            </p>
          </Task>
        </ol>
      </CardContent>
    </Card>
  );
}
