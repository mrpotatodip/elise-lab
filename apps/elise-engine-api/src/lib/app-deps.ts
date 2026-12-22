import type { Context } from "hono";
import { ScanUsageSchema } from "@repo/contracts/elise";
import { createAuth, verifiedUserId } from "#/lib/auth";
import { dbConnect, withPool, withTenant } from "#/lib/db-connection";
import { runEffect } from "#/lib/effect-query";
import { otlpLogSender } from "#/lib/log-sender";
import { linkScanArchiveEffect } from "#/modules/archives/queries";
import { startTrialEffect } from "#/modules/billing";
import { cliAccessIdentitySvc } from "#/modules/cli-access";
import { holdCreditEffect, settleCreditEffect } from "#/modules/credit";
import { enqueueEmail } from "#/modules/email";
import { runnerIdentitySvc } from "#/modules/runners/handlers";
import { durableRunnerMailbox } from "#/modules/runners/lib";
import { findOwnedConnectedRunnerEffect } from "#/modules/runners/queries";
import { userHasAccountEffect, userHasPowerEffect } from "#/modules/me";
import { tenantScanRepo } from "#/modules/scan-ledger";
import { InternalServiceError } from "#/lib/errors";
import { STRIPE_NOT_CONFIGURED_MESSAGE } from "#/modules/stripe/constants";
import { verifyTurnstileToken } from "#/modules/sign-up/lib";
import { stripeGateway } from "#/modules/stripe/lib";
import { SOURCE_APP_NOT_CONFIGURED_MESSAGE } from "#/modules/source-app/constants";
import { sourceAppGateway } from "#/modules/source-app/lib";
import { twoFactorStatusEffect } from "#/modules/two-factor";
import { typesafeGateway } from "#/modules/typesafe";
import { monthSpendEffect, monthStartOf } from "#/modules/usage";
import type { AppEnv, AppDeps } from "#/types/variables";

const sessionUserId = async (c: Context<AppEnv>): Promise<string | undefined> => {
  const { auth, close } = createAuth(c);
  try {
    return verifiedUserId(await auth.api.getSession({ headers: c.req.raw.headers }));
  } finally {
    close();
  }
};

export const realAppDeps: AppDeps = {
  cloudScansOffered: false,
  telemetry: { enabled: false },
  logSender: otlpLogSender,
  scanRepo: (env, db) => tenantScanRepo(db, env.DATA_MASTER_KEY),
  monthSpend: (db, accountId) => monthSpendEffect(db, accountId, monthStartOf(new Date())),
  startTrial: (db, accountId) => startTrialEffect(db, accountId, new Date()),
  holdCredit: (db, accountId, scanId, holdUsd) => holdCreditEffect(db, { tenantId: accountId, scanId, holdUsd }),
  connectedRunnerSources: findOwnedConnectedRunnerEffect,
  linkArchive: linkScanArchiveEffect,
  releaseCredit: (db, accountId, scanId) => settleCreditEffect(db, { tenantId: accountId, scanId, chargeUsd: 0 }),
  teardownScan: async (env, scanId) => {
    await env.SCAN_WORKFLOW_FULL.get(scanId)
      .then((workflow) => workflow.terminate())
      .catch(() => undefined);
    const sandbox = env.SANDBOX_FULL.getByName(scanId);
    const usage = ScanUsageSchema.nullable().parse(await sandbox.readUsage());
    await sandbox.destroy();
    return usage;
  },
  sessionUserId,
  runnerIdentity: (c, token) => runEffect(runnerIdentitySvc(dbConnect(c.env.DATABASE_URL), token)),
  runnerMailbox: durableRunnerMailbox,
  runnerDb: (env) => dbConnect(env.DATABASE_URL),
  cliAccess: (c, token, needed) => runEffect(cliAccessIdentitySvc(dbConnect(c.env.DATABASE_URL), token, needed)),
  userHasAccount: (c, userId, accountId) =>
    runEffect(userHasAccountEffect(dbConnect(c.env.DATABASE_URL), userId, accountId)),
  userHasPower: (c, userId, accountId, power) =>
    runEffect(userHasPowerEffect(dbConnect(c.env.DATABASE_URL), userId, accountId, power)),
  twoFactorSetupRequired: async (c, userId) =>
    (await runEffect(twoFactorStatusEffect(dbConnect(c.env.DATABASE_URL), userId))).setupRequired,
  enqueueEmail,
  verifyTurnstile: (env, token, ip) => verifyTurnstileToken({ secret: env.TURNSTILE_SECRET_KEY, token, ip }),
  withTenant: (c, accountId, run) =>
    withTenant(
      c.env.HYPERDRIVE_TENANT.connectionString,
      (promise) => c.executionCtx.waitUntil(promise),
      accountId,
      run,
    ),
  withOwner: (c, run) => withPool(c.env.DATABASE_URL, (promise) => c.executionCtx.waitUntil(promise), run),
  stripe: (env) => {
    if (!env.STRIPE_SECRET_KEY) throw new InternalServiceError(STRIPE_NOT_CONFIGURED_MESSAGE);
    return stripeGateway(env.STRIPE_SECRET_KEY, {
      iconFileId: env.STRIPE_BRANDING_ICON_FILE_ID,
      logoFileId: env.STRIPE_BRANDING_LOGO_FILE_ID,
    });
  },
  typesafe: (env) => (env.TYPESAFE_API_KEY ? typesafeGateway(env.TYPESAFE_API_KEY) : null),
  sourceApp: (env) => {
    if (!env.SOURCE_APP_SECRET) throw new InternalServiceError(SOURCE_APP_NOT_CONFIGURED_MESSAGE);
    return sourceAppGateway(env.SOURCE_APP_SECRET, env.DASHBOARD_URL);
  },
};
