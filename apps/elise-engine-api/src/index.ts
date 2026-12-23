import { Scalar } from "@scalar/hono-api-reference";
import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";
import type { ContentfulStatusCode } from "hono/utils/http-status";
import { openAPIRouteHandler } from "hono-openapi";
import { realAppDeps } from "#/lib/app-deps";
import { AppError, TooManyRequestsError } from "#/lib/errors";
import { rateLimitByIp } from "#/lib/rate-limit";
import { openApiDocument, requireOpenApiEnabled, validationErrorResponse } from "#/lib/openapi-document";
import { log, withLogScope } from "#/lib/log";
import { requestLog } from "#/lib/request-log";
import { requestTracing } from "#/lib/request-tracing";
import { requireScanAccess } from "#/lib/require-scan-access";
import { requireTwoFactor } from "#/lib/require-two-factor";
import archivesRoutes, { runUploadRetention } from "#/modules/archives";
import authRoutes from "#/modules/auth";
import { runFreeAlert } from "#/modules/billing/api";
import cliAccessRoutes from "#/modules/cli-access";
import filesRoutes from "#/modules/files";
import { claimCrossCheckAPI, saveCrossCheckResultAPI, startCrossCheckAPI } from "#/modules/cross-check";
import findingCommentsRoutes from "#/modules/finding-comments";
import findingsRoutes from "#/modules/findings";
import groupsRoutes from "#/modules/groups";
import meRoutes from "#/modules/me";
import projectsRoutes, { moveRepoProjectAPI, setRepoRoleAPI } from "#/modules/projects";
import reposRoutes from "#/modules/repos";
import runnersRoutes from "#/modules/runners";
import scansRoutes from "#/modules/scans";
import scanTraceRoutes from "#/modules/scan-trace";
import signUpRoutes from "#/modules/sign-up";
import sourceAppRoutes, {
  recheckPullBases,
  recheckPullStatuses,
  SOURCE_PULL_BASE_CHECK_CRON,
} from "#/modules/source-app";
import stripeRoutes from "#/modules/stripe";
import teamRoutes from "#/modules/team";
import { handleEmailQueue, recordInviteStatusOf, type QueueBody } from "#/modules/email";
import anthropicKeyRoutes from "#/modules/anthropic-key";
import { findingSignalsAPI, signalsSettingsAPI } from "#/modules/signals";
import creditRoutes from "#/modules/credit/api";
import planRoutes from "#/modules/plan/api";
import usageRoutes from "#/modules/usage";
import verdictRoutes from "#/modules/verdict";
import type { AppEnv, AppDeps, Bindings } from "#/types/variables";

export { FullScanSandbox, Outbound } from "#/modules/scan-sandbox";
export { FullScanWorkflow } from "#/modules/scan-workflow";
export { RunnerMailboxObject } from "#/modules/runners/lib";

export const buildApp = (deps: AppDeps = realAppDeps) => {
  const app = new Hono<AppEnv>();

  app.use("*", requestLog(deps));
  app.use("*", requestTracing(deps));

  app.use("*", async (c, next) => {
    c.set("deps", deps);
    await next();
    c.header("strict-transport-security", "max-age=31536000");
    c.header("x-content-type-options", "nosniff");
  });

  app.use("*", requireTwoFactor);

  // -----
  // /stripe/webhook is public: Stripe sends no
  // session, and the route checks the
  // stripe-signature header itself. So does
  // /source-app/webhook (x-source-signature-256).
  // -----
  app.use("/scans/*", requireScanAccess);
  app.use("/usage/*", requireScanAccess);
  app.use("/findings/*", requireScanAccess);
  app.use("/files/*", requireScanAccess);
  app.use("/repos/*", requireScanAccess);
  app.use("/projects/*", requireScanAccess);
  app.use(
    "/auth/sign-in/*",
    rateLimitByIp(
      "SIGN_IN_LIMITER",
      () => new TooManyRequestsError("Too many sign-in attempts. Wait a minute and try again.", "SIGN_IN_RATE_LIMITED"),
    ),
  );

  app.use(
    "/auth/request-password-reset",
    rateLimitByIp(
      "PASSWORD_RESET_LIMITER",
      () =>
        new TooManyRequestsError(
          "Too many reset requests. Wait a minute and try again.",
          "PASSWORD_RESET_RATE_LIMITED",
        ),
    ),
  );

  app.onError((err, c) => {
    if (err instanceof HTTPException) {
      // SAFETY: an error response always has a body, so its status is never 1xx, 204 or 304.
      return c.json(
        { data: null, error: { code: "HTTP_ERROR", message: err.message } },
        err.status as ContentfulStatusCode,
      );
    }

    if (err instanceof AppError) {
      const internal = err.statusCode >= 500;
      if (internal) log.error("AppError reached app.onError", { error: err });
      // SAFETY: AppError subclasses only use 4xx and 5xx codes, never a no-content status.
      return c.json(
        { data: null, error: { code: err.code, message: internal ? "Internal server error" : err.message } },
        err.statusCode as ContentfulStatusCode,
      );
    }

    log.error("Unclassified error reached app.onError", { error: err });
    return c.json({ data: null, error: { code: "INTERNAL_ERROR", message: "Internal server error" } }, 500);
  });

  const routes = app
    .route("/scans", scansRoutes)
    .route("/scans", scanTraceRoutes)
    .route("/auth", authRoutes)
    .route("/sign-up", signUpRoutes)
    .route("/me", meRoutes)
    .route("/usage", usageRoutes)
    .route("/usage/anthropic-key", anthropicKeyRoutes)
    .route("/usage/signals", signalsSettingsAPI)
    .route("/findings/signals", findingSignalsAPI)
    .route("/usage/credit", creditRoutes)
    .route("/usage/plan", planRoutes)
    .route("/findings", findingsRoutes)
    .route("/findings/comments", findingCommentsRoutes)
    .route("/files", filesRoutes)
    .route("/team", teamRoutes)
    .route("/groups", groupsRoutes)
    .route("/projects", projectsRoutes)
    .route("/projects", startCrossCheckAPI)
    .route("/repos", moveRepoProjectAPI)
    .route("/repos", setRepoRoleAPI)
    .route("/repos", reposRoutes)
    .route("/repos", verdictRoutes)
    .route("/repos", archivesRoutes)
    .route("/runners", saveCrossCheckResultAPI)
    .route("/runners", claimCrossCheckAPI)
    .route("/runners", runnersRoutes)
    .route("/cli-access", cliAccessRoutes)
    .route("/stripe", stripeRoutes)
    .route("/source-app", sourceAppRoutes);

  app.get(
    "/openapi.json",
    requireOpenApiEnabled,
    openAPIRouteHandler(app, {
      documentation: openApiDocument,
      defaultValidationErrorResponse: validationErrorResponse,
    }),
  );

  app.get("/docs", requireOpenApiEnabled, Scalar({ url: "/openapi.json" }));

  app.notFound((c) => c.json({ data: null, error: { code: "NOT_FOUND", message: "Route not found" } }, 404));

  return { app, routes };
};

const backgroundRun = <A>(env: Bindings, ctx: ExecutionContext, failed: string, work: () => Promise<A>) =>
  withLogScope(realAppDeps.logSender(env), (promise) => ctx.waitUntil(promise), { message: failed }, work);

export default {
  fetch: buildApp().app.fetch,
  queue: (batch: MessageBatch<QueueBody>, env: Bindings, ctx: ExecutionContext) =>
    backgroundRun(env, ctx, "email queue batch failed", () =>
      handleEmailQueue(
        batch,
        env,
        recordInviteStatusOf(env, (promise) => ctx.waitUntil(promise)),
      ),
    ),
  scheduled: (controller: ScheduledController, env: Bindings, ctx: ExecutionContext) => {
    if (controller.cron === SOURCE_PULL_BASE_CHECK_CRON) {
      ctx.waitUntil(
        backgroundRun(env, ctx, "pull request base check failed", () =>
          recheckPullBases(env, realAppDeps, (promise) => ctx.waitUntil(promise)),
        ),
      );
      return;
    }
    ctx.waitUntil(
      backgroundRun(env, ctx, "upload retention failed", () =>
        runUploadRetention(env, (promise) => ctx.waitUntil(promise)),
      ),
    );
    ctx.waitUntil(
      backgroundRun(env, ctx, "free plan alert failed", () => runFreeAlert(env, (promise) => ctx.waitUntil(promise))),
    );
    ctx.waitUntil(
      backgroundRun(env, ctx, "pull request status recheck failed", () =>
        recheckPullStatuses(env, (promise) => ctx.waitUntil(promise)),
      ),
    );
  },
};

export type AppType = ReturnType<typeof buildApp>["routes"];
