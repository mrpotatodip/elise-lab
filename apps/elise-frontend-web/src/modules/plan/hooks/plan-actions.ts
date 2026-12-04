import { useRouteContext } from "@tanstack/react-router";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { FREE_ADMIN_POWER, hasAccessPower, type PlanChangeBody, type PlanCheckoutBody } from "@repo/contracts/elise";
import { writeProblem } from "#/lib/engine-timeout";
import { creditKeys } from "#/modules/credit";
import { changePlan, openBillingPortal, saveFreePick, startPlanCheckout } from "../api";
import type { FreePickBody } from "../schemas";
import { rememberCheckoutInterval } from "./plan-checkout-interval";
import { planKeys } from "./plan-queries";

const redirect = {
  onSuccess: ({ url }: { url: string }) => window.location.assign(url),
  onError: (error: Error) => toast.error(writeProblem("We couldn't open the payment page.", error)),
};

export const usePlanActions = () => {
  const queryClient = useQueryClient();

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
    keepFree: useMutation({
      mutationFn: (pick: FreePickBody) => saveFreePick({ data: pick }),
      onSuccess: () =>
        Promise.all([
          queryClient.invalidateQueries({ queryKey: planKeys.all }),
          queryClient.invalidateQueries({ queryKey: creditKeys.all }),
        ]),
      onError: (error) => toast.error(writeProblem("We couldn't save the pick.", error)),
    }),
  };
};

export const useCanManagePlan = () => {
  const { user } = useRouteContext({ from: "/_app" });
  return hasAccessPower(user?.powers ?? [], "company:plan:manage");
};

export const useIsFreeAdmin = () => {
  const { user } = useRouteContext({ from: "/_app" });
  return hasAccessPower(user?.powers ?? [], FREE_ADMIN_POWER);
};
