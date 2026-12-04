import { Alert, AlertDescription } from "#/components/ui/alert";
import { Button } from "#/components/ui/button";
import { PLAN_ASK_UPGRADE_LINE, PLAN_UPGRADE_KEY, PLAN_UPGRADE_LABEL } from "../constants";
import { useCanManagePlan, usePlanActions } from "../hooks";
import type { PlanDetails } from "../schemas";
import { planFreeView } from "../utils";

function UpgradeButton() {
  const { checkout } = usePlanActions();

  return (
    <>
      <Button
        size="sm"
        className="h-auto min-h-8 max-w-full whitespace-normal py-1.5 text-left"
        disabled={checkout.isPending || checkout.isSuccess}
        onClick={() => checkout.mutate({ planKey: PLAN_UPGRADE_KEY, interval: "month" })}
      >
        {PLAN_UPGRADE_LABEL}
      </Button>
      {checkout.isError && <p className="text-status-danger">{checkout.error.message}</p>}
    </>
  );
}

type NextStep = "upgrade" | "askAdmin" | "none";

export function PlanLimitAlert({ sentence, next }: { sentence: string; next: NextStep }) {
  return (
    <Alert variant="warning">
      <AlertDescription className="grid justify-items-start gap-3 text-left">
        <span>
          {sentence}
          {next === "askAdmin" && ` ${PLAN_ASK_UPGRADE_LINE}`}
        </span>
        {next === "upgrade" && <UpgradeButton />}
      </AlertDescription>
    </Alert>
  );
}

export function PlanLimitNotice({ sentence }: { sentence: string }) {
  return <PlanLimitAlert sentence={sentence} next={useCanManagePlan() ? "upgrade" : "askAdmin"} />;
}

export function PlanFreeNotice({ free }: { free: NonNullable<PlanDetails["free"]> }) {
  const view = planFreeView(free, useCanManagePlan());
  if (view.next !== "none") return <PlanLimitAlert sentence={view.sentence} next={view.next} />;

  return (
    <Alert variant="info">
      <AlertDescription>{view.sentence}</AlertDescription>
    </Alert>
  );
}
