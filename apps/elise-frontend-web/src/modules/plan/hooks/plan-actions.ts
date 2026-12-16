import { useRouteContext } from "@tanstack/react-router";
import { useMutation, useQuery } from "@tanstack/react-query";
import { toast } from "sonner";
import { hasAccessPower, type PlanChangeBody, type PlanCheckoutBody } from "@repo/contracts/elise";
import { retryRead, writeProblem } from "#/lib/engine-timeout";
import { changePlan, openBillingPortal, startPlanCheckout } from "../api";
import { planMayPay } from "../utils";
import { rememberCheckoutInterval } from "./plan-checkout-interval";
import { planQuery } from "./plan-queries";

const redirect = {
  onSuccess: ({ url }: { url: string }) => window.location.assign(url),
  onError: (error: Error) => toast.error(writeProblem("We couldn't open the payment page.", error)),
};

export const usePlanActions = () => {
  return {
    checkout: useMutation({
      mutationFn: (body: PlanCheckoutBody) => startPlanCheckout({ data: body }),
      onSuccess: (session, { interval }) => {
        rememberCheckoutInterval(interval);
        redirect.onSuccess(session);
      },
    }),
    portal: useMutation({ mutationFn: () => openBillingPortal(), ...redirect }),
    change: useMutation({ mutationFn: (body: PlanChangeBody) => changePlan({ data: body }) }),
  };
};

const usePlanRead = () => {
  const { user } = useRouteContext({ from: "/_app" });
  const enabled = hasAccessPower(user?.powers ?? [], "company:plan:read");
  return useQuery({ ...planQuery(), enabled, retry: retryRead }).data;
};

export const useAccountOwner = () => usePlanRead()?.owner;

export const useCanManagePlan = () => {
  const { user } = useRouteContext({ from: "/_app" });
  return planMayPay(hasAccessPower(user?.powers ?? [], "company:plan:manage"), usePlanRead());
};
