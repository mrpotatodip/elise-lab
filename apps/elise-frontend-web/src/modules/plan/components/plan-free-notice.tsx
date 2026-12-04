import { Alert, AlertDescription } from "#/components/ui/alert";
import { useCanManagePlan } from "../hooks";
import type { PlanDetails } from "../schemas";
import { planFreeView } from "../utils";
import { PlanLimitAlert } from "./plan-limit-alert";

export function PlanFreeNotice({ free }: { free: NonNullable<PlanDetails["free"]> }) {
  const view = planFreeView(free, useCanManagePlan());
  if (view.next !== "none") return <PlanLimitAlert sentence={view.sentence} next={view.next} />;

  return (
    <Alert variant="info">
      <AlertDescription>{view.sentence}</AlertDescription>
    </Alert>
  );
}
