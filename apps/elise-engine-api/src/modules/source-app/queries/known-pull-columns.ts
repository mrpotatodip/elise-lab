import { and, eq } from "drizzle-orm";
import { tenantSourcePulls } from "@repo/db-elise/schema";
import type { PullKey } from "#/modules/source-app/types";

export const isPull = (key: PullKey) =>
  and(
    eq(tenantSourcePulls.tenantId, key.tenantId),
    eq(tenantSourcePulls.installId, key.installId),
    eq(tenantSourcePulls.repo, key.repo),
    eq(tenantSourcePulls.prNumber, key.prNumber),
  );

export const knownPullColumns = {
  tenantId: tenantSourcePulls.tenantId,
  installId: tenantSourcePulls.installId,
  repo: tenantSourcePulls.repo,
  prNumber: tenantSourcePulls.prNumber,
  headSha: tenantSourcePulls.headSha,
  headRef: tenantSourcePulls.headRef,
  baseRef: tenantSourcePulls.baseRef,
  headRepo: tenantSourcePulls.headRepo,
  sameRepo: tenantSourcePulls.sameRepo,
  draft: tenantSourcePulls.draft,
  closed: tenantSourcePulls.closed,
};
