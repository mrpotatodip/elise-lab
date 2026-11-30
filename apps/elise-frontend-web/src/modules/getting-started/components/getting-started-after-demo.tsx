import { Link, useRouteContext } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { hasAccessPower } from "@repo/contracts/elise";
import { buttonVariants } from "#/components/ui/button";
import { Card } from "#/components/ui/card";
import { retryRead } from "#/lib/engine-timeout";
import { cn } from "#/lib/utils";
import { planQuery, PlanTrialNotice } from "#/modules/plan";
import { RUNNER_LOGIN_COMMAND, runnersQuery } from "#/modules/runner";
import { ScanNewDialog } from "#/modules/scan";
import { CopyCommand, INLINE_LINK_CLASS } from "#/modules/shared";
import {
  GETTING_STARTED_INSTALL_COMMAND,
  GETTING_STARTED_RELEASES_URL,
  GETTING_STARTED_WINDOWS_INSTALL_COMMAND,
} from "../constants";
import { demoCanScan, demoNextStep, type DemoNextStep } from "../utils";

const STEP_COPY = {
  plans: "Scans of your own code need a Plan. Pick one, then set up the Runner.",
  "set-up-runner":
    "Install the Runner on your computer, log it in, keep `elise run` open, then start your first Scan. Claude Code must be installed and signed in there.",
  "ask-admin":
    "Scans run on a Runner, and your account has none connected yet. Ask an admin of the account to set one up, then start a Scan.",
  "first-scan": "Start a Scan of your own repository.",
} as const satisfies Record<DemoNextStep, string>;

export function GettingStartedAfterDemo() {
  const { user } = useRouteContext({ from: "/_app" });
  const canSeePlan = !!user && hasAccessPower(user.powers, "company:plan:read");
  const { data: plan } = useQuery({ ...planQuery(), enabled: canSeePlan, retry: retryRead });
  const { data: runners } = useQuery({ ...runnersQuery(), refetchOnWindowFocus: "always", retry: retryRead });

  if (!plan) return null;
  const step = demoNextStep({
    canScan: demoCanScan(plan),
    runners,
    canSetUpRunners: !!user && hasAccessPower(user.powers, "company:runners:create"),
  });
  if (step === null) return null;

  return (
    <Card className="flex flex-wrap items-center justify-between gap-4 p-6">
      <div className="grid min-w-0 gap-2">
        <h2 className="text-[15px] font-semibold">Now try your own repo</h2>
        <p className="max-w-copy text-sm leading-relaxed text-muted-foreground">{STEP_COPY[step]}</p>
        <PlanTrialNotice />
        {step === "set-up-runner" && (
          <>
            <p className="text-sm text-muted-foreground">Install on macOS or Linux:</p>
            <CopyCommand command={GETTING_STARTED_INSTALL_COMMAND} />
            <p className="text-sm text-muted-foreground">Or on Windows, in PowerShell:</p>
            <CopyCommand command={GETTING_STARTED_WINDOWS_INSTALL_COMMAND} />
            <p className="text-sm text-muted-foreground">Then log it in:</p>
            <CopyCommand command={RUNNER_LOGIN_COMMAND} />
            <a
              href={GETTING_STARTED_RELEASES_URL}
              target="_blank"
              rel="noreferrer"
              className={cn(INLINE_LINK_CLASS, "min-h-6 justify-self-start")}
            >
              All downloads
            </a>
          </>
        )}
      </div>
      {step === "plans" ? (
        <Link to="/settings/plan" className={buttonVariants()}>
          See plans
        </Link>
      ) : step === "first-scan" ? (
        <ScanNewDialog label="Start a Scan" size="default" />
      ) : null}
    </Card>
  );
}
