import { freeLimitOf } from "#/lib/engine-failure";
import { useAccountOwner, useCanManagePlan } from "../hooks";
import { PlanLimitAlert } from "./plan-limit-alert";

type PlanLimitNoticeProps = { error: Error | null; className?: string };

export function PlanLimitNotice({ error, className }: PlanLimitNoticeProps) {
  const canManage = useCanManagePlan();
  const owner = useAccountOwner();
  const sentence = freeLimitOf(error);
  if (sentence === null) return null;

  return (
    <PlanLimitAlert sentence={sentence} next={canManage ? "upgrade" : "askOwner"} owner={owner} className={className} />
  );
}
