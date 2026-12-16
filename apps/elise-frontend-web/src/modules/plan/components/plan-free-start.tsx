import { Alert, AlertDescription } from "#/components/ui/alert";
import { useAccountOwner } from "../hooks";
import type { PlanDetails } from "../schemas";
import { planFreeStartBlock } from "../utils";

export function PlanFreeStart({ free }: { free: NonNullable<PlanDetails["free"]> }) {
  const sentence = planFreeStartBlock(free, useAccountOwner());
  if (sentence === null) return null;

  return (
    <Alert variant="warning">
      <AlertDescription>{sentence}</AlertDescription>
    </Alert>
  );
}
