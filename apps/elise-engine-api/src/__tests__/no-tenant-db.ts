import type { AppDeps } from "#/types/variables";

const missing = () => {
  throw new Error("this test has no tenant database");
};

export const noTenantDb: AppDeps["withTenant"] = async (_c, _accountId, run) =>
  // SAFETY: every use of the stand-in throws, so no query runs on it.
  run(new Proxy({}, { get: missing }) as never);

export const noOwnerDb: AppDeps["withOwner"] = async (_c, run) =>
  // SAFETY: every use of the stand-in throws, so no query runs on it.
  run(new Proxy({}, { get: missing }) as never);

export const noRunnerDb: AppDeps["runnerDb"] = () =>
  // SAFETY: every use of the stand-in throws, so no query runs on it.
  new Proxy({}, { get: missing }) as never;
