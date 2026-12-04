import { FREE_MEMBERS_MAX, type PlanDetails } from "@repo/contracts/elise";

export const teamPeopleCap = (plan: Pick<PlanDetails, "free" | "plan"> | undefined) => {
  if (plan?.free !== undefined) return { max: FREE_MEMBERS_MAX, onFree: true };
  return { max: plan?.plan?.maxMembers ?? null, onFree: false };
};
