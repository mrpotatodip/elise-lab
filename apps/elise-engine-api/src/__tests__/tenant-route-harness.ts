import { buildApp } from "#/index";
import { realAppDeps } from "#/lib/app-deps";
import { tenantScanRepo } from "#/modules/scan-ledger";
import { fakeBindings, TEST_DATA_MASTER_KEY, TEST_TOKEN, testExecutionContext } from "#/__tests__/fake-bindings";
import { asTenant, type TestDb } from "#/__tests__/test-db";
import { testDeps } from "#/__tests__/test-deps";
import type { AppDeps, Bindings } from "#/types/variables";

export const TEST_USER_HEADER = "x-test-user";

const tenantScanDeps: Partial<AppDeps> = {
  sessionUserId: async (c) => c.req.header(TEST_USER_HEADER),
  scanRepo: (_env, db) => tenantScanRepo(db, TEST_DATA_MASTER_KEY),
  monthSpend: realAppDeps.monthSpend,
  holdCredit: realAppDeps.holdCredit,
  releaseCredit: realAppDeps.releaseCredit,
  linkArchive: realAppDeps.linkArchive,
};

export const tenantRouteApp = (openDb: () => TestDb, overrides: Partial<AppDeps> = {}) =>
  buildApp(
    testDeps({
      ...tenantScanDeps,
      runnerDb: () => openDb().http,
      withTenant: (_c, accountId, run) => asTenant(openDb(), accountId, run),
      withOwner: (_c, run) => run(openDb().pool),
      ...overrides,
    }),
  ).app;

export type TenantRouteApp = ReturnType<typeof tenantRouteApp>;

export const callAs = (
  app: TenantRouteApp,
  accountId: string,
  path: string,
  init: {
    method?: string;
    body?: unknown;
    env?: Partial<Bindings>;
    userId?: string;
    bearer?: string;
    headers?: Record<string, string>;
  } = {},
) => {
  const { env } = fakeBindings(init.env);
  const headers = new Headers({ "x-account-id": accountId });
  const bearer = init.bearer ?? (init.userId === undefined ? TEST_TOKEN : undefined);
  if (bearer !== undefined) headers.set("authorization", `Bearer ${bearer}`);
  if (init.userId !== undefined) headers.set(TEST_USER_HEADER, init.userId);
  for (const [name, value] of Object.entries(init.headers ?? {})) headers.set(name, value);
  if (init.body !== undefined) headers.set("content-type", "application/json");
  const body = init.body === undefined ? undefined : JSON.stringify(init.body);
  return app.fetch(
    new Request(`http://localhost${path}`, { method: init.method, headers, body }),
    env,
    testExecutionContext,
  );
};
