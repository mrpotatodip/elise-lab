import { Alert, AlertDescription } from "#/components/ui/alert";
import { PLAN_ASK_UPGRADE_LINE } from "../constants";
import { PlanUpgradeButton } from "./plan-upgrade-button";

type PlanLimitAlertProps = {
  sentence: string;
  next: "upgrade" | "askAdmin" | "none";
  className?: string;
};

export function PlanLimitAlert({ sentence, next, className }: PlanLimitAlertProps) {
  return (
    <Alert variant="warning" className={className}>
      <AlertDescription className="grid justify-items-start gap-3 text-left">
        <span>
          {sentence}
          {next === "askAdmin" && ` ${PLAN_ASK_UPGRADE_LINE}`}
        </span>
        {next === "upgrade" && <PlanUpgradeButton />}
      </AlertDescription>
    </Alert>
  );
}
