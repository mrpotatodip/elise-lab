import { freeLimitOf } from "#/lib/engine-failure";
import { useCanManagePlan } from "../hooks";
import { PlanLimitAlert } from "./plan-limit-alert";

type PlanLimitNoticeProps = { error: Error | null; className?: string };

export function PlanLimitNotice({ error, className }: PlanLimitNoticeProps) {
  const canManage = useCanManagePlan();
  const sentence = freeLimitOf(error);
  if (sentence === null) return null;

  return <PlanLimitAlert sentence={sentence} next={canManage ? "upgrade" : "askAdmin"} className={className} />;
}
