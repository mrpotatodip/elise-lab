import { Alert, AlertDescription } from "#/components/ui/alert";
import type { PlanDetails } from "../schemas";
import { planAskOwner } from "../utils";
import { PlanUpgradeButton } from "./plan-upgrade-button";

type PlanLimitAlertProps = {
  sentence: string;
  next: "upgrade" | "askOwner" | "none";
  owner?: PlanDetails["owner"];
  className?: string;
};

export function PlanLimitAlert({ sentence, next, owner, className }: PlanLimitAlertProps) {
  return (
    <Alert variant="warning" className={className}>
      <AlertDescription className="grid justify-items-start gap-3 text-left">
        <span>
          {sentence}
          {next === "askOwner" && ` ${planAskOwner(owner, "upgrade the plan")}`}
        </span>
        {next === "upgrade" && <PlanUpgradeButton />}
      </AlertDescription>
    </Alert>
  );
}
