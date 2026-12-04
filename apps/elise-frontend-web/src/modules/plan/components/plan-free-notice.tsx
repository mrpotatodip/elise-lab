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

export function PlanFreeNotice({ free }: { free: NonNullable<PlanDetails["free"]> }) {
  const view = planFreeView(free, useCanManagePlan());

  return (
    <Alert variant={view.next === "none" ? "info" : "warning"}>
      <AlertDescription className="grid justify-items-start gap-3">
        <span>
          {view.sentence}
          {view.next === "askAdmin" && ` ${PLAN_ASK_UPGRADE_LINE}`}
        </span>
        {view.next === "upgrade" && <UpgradeButton />}
      </AlertDescription>
    </Alert>
  );
}
