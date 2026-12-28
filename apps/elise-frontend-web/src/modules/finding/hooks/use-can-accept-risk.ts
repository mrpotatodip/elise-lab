import { useRouteContext } from "@tanstack/react-router";
import { hasAccessPower } from "@repo/contracts/elise";

export function useCanAcceptRisk() {
  const { user } = useRouteContext({ from: "/_app" });
  return hasAccessPower(user?.powers ?? [], "company:findings:accepted_risk:update");
}
