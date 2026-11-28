import { Link, useRouteContext } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { hasAccessPower } from "@repo/contracts/elise";
import { buttonVariants } from "#/components/ui/button";
import { Card } from "#/components/ui/card";
import { planQuery } from "#/modules/plan";
import { ScanNewDialog } from "#/modules/scan";
import { useGettingStarted, useGettingStartedFlag } from "../hooks";
import { demoHasPlan, demoNextStep, type DemoNextStep } from "../utils";

const STEP_COPY = {
  plans: "Scans of your own code need a Plan. Pick one, then set up the Runner.",
  install: "Install the Runner on your computer and log it in. Getting started has the two commands.",
  login: "Log the Runner in. Getting started has the command.",
  "first-scan": "Start a Scan of your own repository.",
} as const satisfies Record<DemoNextStep, string>;

export function GettingStartedAfterDemo() {
  const { user } = useRouteContext({ from: "/_app" });
  const canSeePlan = !!user && hasAccessPower(user.powers, "company:plan:read");
  const { data: plan } = useQuery({ ...planQuery(), enabled: canSeePlan });
  const result = useGettingStarted();
  const [, setDismissed] = useGettingStartedFlag(user?.accountId ?? "", "dismissed");

  if (!plan) return null;
  const step = demoNextStep(demoHasPlan(plan), result?.tasks ?? null);

  return (
    <Card className="flex flex-wrap items-center justify-between gap-4 p-6">
      <div className="grid gap-2">
        <h2 className="text-[15px] font-semibold">Now try your own repo</h2>
        <p className="max-w-copy text-sm leading-relaxed text-muted-foreground">{STEP_COPY[step]}</p>
      </div>
      {step === "plans" ? (
        <Link to="/settings/plan" className={buttonVariants()}>
          See plans
        </Link>
      ) : step === "first-scan" ? (
        <ScanNewDialog label="Start a Scan" size="default" />
      ) : (
        <Link to="/overview" className={buttonVariants()} onClick={() => setDismissed(false)}>
          Go to Getting started
        </Link>
      )}
    </Card>
  );
}
