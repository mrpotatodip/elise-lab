import { Effect } from "effect";
import { noopTracer } from "#/lib/request-tracing";
import type { AppDeps } from "#/types/variables";
import { fakeStripe } from "./fake-stripe";
import { fakeTypeSafe } from "./fake-typesafe";
import { memoryRunnerMailboxes } from "./memory-runner-mailbox";
import { memoryScanRepo } from "./memory-scan-repo";
import { noOwnerDb, noRunnerDb, noTenantDb } from "./no-tenant-db";

export const testDeps = (overrides: Partial<AppDeps> = {}): AppDeps => ({
  tracer: noopTracer,
  traceSampleRate: 1,
  exportSpans: async () => undefined,
  accountIdOnSpans: false,
  scanRepo: () => memoryScanRepo().repo,
  monthSpend: () =>
    Effect.succeed({
      spentUsd: 0,
      scans: 0,
      tokens: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
      budgetOverrideUsd: null,
      budgetAllowanceUsd: null,
      platformSpentUsd: 0,
      platformReservedUsd: 0,
      ownKey: true,
      plan: null,
    }),
  startTrial: () => Effect.succeed(null),
  cloudScansOffered: true,
  holdCredit: () => Effect.succeed({ held: true, balanceUsd: 0 }),
  connectedRunnerSources: () => Effect.succeed(["git", "archive"]),
  linkArchive: () => Effect.void,
  releaseCredit: () => Effect.succeed({ settled: true, chargeUsd: 0 }),
  teardownScan: async () => null,
  sessionUserId: async () => undefined,
  runnerIdentity: async () => null,
  runnerMailbox: memoryRunnerMailboxes().mailbox,
  runnerDb: noRunnerDb,
  cliAccess: async () => null,
  userHasAccount: async () => true,
  userHasPower: async () => true,
  twoFactorSetupRequired: async () => false,
  enqueueEmail: async () => undefined,
  verifyTurnstile: async () => true,
  withTenant: noTenantDb,
  withOwner: noOwnerDb,
  stripe: () => fakeStripe().gateway,
  typesafe: () => fakeTypeSafe().gateway,
  ...overrides,
});
