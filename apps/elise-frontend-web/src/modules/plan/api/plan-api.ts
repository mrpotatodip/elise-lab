import { createServerFn } from "@tanstack/react-start";
import { engineJson, jsonPost } from "#/lib/engine-client";
import { engineAuth } from "#/modules/auth/server/session";
import {
  FreeKeepSchema,
  FreePickBodySchema,
  PlanChangeBodySchema,
  PlanChangeResultSchema,
  PlanCheckoutBodySchema,
  PlanDetailsSchema,
  PlanOffersSchema,
  PlanSessionUrlSchema,
  RepoListSchema,
} from "../schemas";

export const fetchPickRepos = createServerFn({ method: "GET" }).handler(async () =>
  engineJson(RepoListSchema, "/repos", {}, await engineAuth()),
);

export const startPlanCheckout = createServerFn({ method: "POST" })
  .validator(PlanCheckoutBodySchema)
  .handler(async ({ data }) =>
    engineJson(PlanSessionUrlSchema, "/usage/plan/checkout", jsonPost(JSON.stringify(data)), await engineAuth()),
  );

export const changePlan = createServerFn({ method: "POST" })
  .validator(PlanChangeBodySchema)
  .handler(async ({ data }) =>
    engineJson(PlanChangeResultSchema, "/usage/plan/change", jsonPost(JSON.stringify(data)), await engineAuth()),
  );

export const saveFreePick = createServerFn({ method: "POST" })
  .validator(FreePickBodySchema)
  .handler(async ({ data }) =>
    engineJson(
      FreeKeepSchema,
      "/usage/plan/free-selection",
      { ...jsonPost(JSON.stringify(data)), method: "PUT" },
      await engineAuth(),
    ),
  );

export const openBillingPortal = createServerFn({ method: "POST" }).handler(async () =>
  engineJson(PlanSessionUrlSchema, "/usage/plan/portal", { method: "POST" }, await engineAuth()),
);

export const fetchPlan = createServerFn({ method: "GET" }).handler(async () =>
  engineJson(PlanDetailsSchema, "/usage/plan", {}, await engineAuth()),
);

export const fetchPlanOffers = createServerFn({ method: "GET" }).handler(async () =>
  engineJson(PlanOffersSchema, "/usage/plan/offers", {}, await engineAuth()),
);
