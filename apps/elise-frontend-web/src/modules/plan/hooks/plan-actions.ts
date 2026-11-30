import { useRouteContext } from "@tanstack/react-router";
import { useMutation } from "@tanstack/react-query";
import { toast } from "sonner";
import { hasAccessPower, type PlanChangeBody, type PlanCheckoutBody } from "@repo/contracts/elise";
import { writeProblem } from "#/lib/engine-timeout";
import { changePlan, openBillingPortal, startPlanCheckout } from "../api";
import { rememberCheckoutInterval } from "./plan-checkout-interval";

const redirect = {
  onSuccess: ({ url }: { url: string }) => window.location.assign(url),
  onError: (error: Error) => toast.error(writeProblem("We couldn't open the payment page.", error)),
};

export const usePlanActions = () => ({
  checkout: useMutation({
    mutationFn: (body: PlanCheckoutBody) => startPlanCheckout({ data: body }),
    onSuccess: (session, { interval }) => {
      rememberCheckoutInterval(interval);
      redirect.onSuccess(session);
    },
  }),
  portal: useMutation({ mutationFn: () => openBillingPortal(), ...redirect }),
  change: useMutation({ mutationFn: (body: PlanChangeBody) => changePlan({ data: body }) }),
});

export const useCanManagePlan = () => {
  const { user } = useRouteContext({ from: "/_app" });
  return hasAccessPower(user?.powers ?? [], "company:plan:manage");
};
