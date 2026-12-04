import { Alert, AlertDescription } from "#/components/ui/alert";
import { useIsFreeAdmin } from "../hooks";
import type { PlanDetails } from "../schemas";
import { planFreeStartView } from "../utils";
import { PlanFreePick } from "./plan-free-pick";

export function PlanFreeStart({ free }: { free: NonNullable<PlanDetails["free"]> }) {
  const view = planFreeStartView(free, useIsFreeAdmin());
  if (view === null) return null;

  return (
    <Alert variant={view.blocked ? "warning" : "info"}>
      <AlertDescription className="grid gap-3 text-left">
        <span>{view.sentence}</span>
        {view.pick !== null && <PlanFreePick keep={view.pick} />}
      </AlertDescription>
    </Alert>
  );
}
