import { CREDIT_LIFETIME_PLACES, CREDIT_SUPPORT_EMAIL } from "@repo/contracts/elise";

// -----
// Why a checkout or a Plan change is refused
// -----
export const planNoPriceMessage = (label: string) => `The ${label} plan has no Stripe price yet`;
export const planNoYearlyPriceMessage = (label: string) => `The ${label} plan has no yearly price`;
export const planNoLifetimePriceMessage = (label: string) => `The ${label} plan has no lifetime price`;
export const PLAN_LIFETIME_HOLDER_MESSAGE = `This account has a lifetime purchase. To change it, contact support at ${CREDIT_SUPPORT_EMAIL}.`;
export const PLAN_LIFETIME_SOLD_OUT_MESSAGE = `Lifetime is sold out. It is limited to ${CREDIT_LIFETIME_PLACES}.`;
