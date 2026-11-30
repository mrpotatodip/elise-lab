import { useSyncExternalStore } from "react";
import type { PlanCheckoutBody } from "@repo/contracts/elise";

const STORAGE_KEY = "elise-plan-checkout-interval";

export const rememberCheckoutInterval = (interval: PlanCheckoutBody["interval"]) => {
  try {
    sessionStorage.setItem(STORAGE_KEY, interval ?? "month");
  } catch {
    return;
  }
};

const readBoughtLifetime = () => {
  try {
    return sessionStorage.getItem(STORAGE_KEY) === "lifetime";
  } catch {
    return false;
  }
};

const subscribe = () => () => undefined;

export const useCheckoutWasLifetime = () => useSyncExternalStore(subscribe, readBoughtLifetime, () => false);
