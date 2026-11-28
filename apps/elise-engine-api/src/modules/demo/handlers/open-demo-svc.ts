import { Effect } from "effect";
import type { Demo } from "@repo/contracts/elise";
import type { AppDbType } from "#/lib/db-connection";
import { toExternalError, type DbError, type ExternalError } from "#/lib/effect-query";
import {
  answerDemoPromptEffect,
  deleteStaleDemoEffect,
  findDemoEffect,
  insertDemoFilesEffect,
  insertDemoRepoEffect,
  insertDemoScanEffect,
} from "#/modules/demo/queries";
import { demoFixture } from "#/modules/demo/utils";
import { sealFindingRowsSvc } from "#/modules/scan-records/handlers";
import { fullFindingRowOf } from "#/modules/scan-records/utils";
import { newScanId, saveScanFilesEffect } from "#/modules/scan-store";
import { upsertTraceEntriesEffect } from "#/modules/scan-trace/queries";
import { uuidV7 } from "#/modules/scan-trace/utils";
import { sealerEffect } from "#/modules/sealed-data";

export const openDemoSvc = (
  db: AppDbType,
  reports: R2Bucket,
  accountId: string,
  masterKey?: string,
): Effect.Effect<Demo, DbError | ExternalError> =>
  Effect.gen(function* () {
    const fixture = demoFixture();
    const { app, scan } = fixture;
    yield* answerDemoPromptEffect(db, accountId);
    const existing = yield* findDemoEffect(db, accountId);
    if (existing) return { ...existing, created: false, app };

    const staleKeys = yield* deleteStaleDemoEffect(db, accountId, fixture.repoUrl);
    const repo = yield* insertDemoRepoEffect(db, accountId, fixture.repoUrl, scan.branch);
    if (repo === null) {
      const winner = yield* findDemoEffect(db, accountId);
      if (winner === null) return yield* Effect.die(new Error("the demo's address is taken by no Demo Repo"));
      return { ...winner, created: false, app };
    }

    const scanId = newScanId();
    const sealer = yield* sealerEffect(db, masterKey, accountId);
    const records = fixture.findings.filter((record) => record.verdict !== "rejected");
    const rows = yield* Effect.tryPromise({
      try: () =>
        Promise.all(
          records.map(async (record) => ({
            ...(await fullFindingRowOf(record, { accountId, scanId })),
            createdAt: new Date(fixture.foundAt[record.fingerprint] ?? scan.finishedAt),
          })),
        ),
      catch: toExternalError,
    });
    const findings = yield* sealFindingRowsSvc(db, sealer, accountId, repo.repoId, rows);
    const usage = scan.usage;
    yield* insertDemoScanEffect(
      db,
      {
        id: scanId,
        tenantId: accountId,
        repo: fixture.repoUrl,
        repoId: repo.repoId,
        isDemo: true,
        commitSha: scan.commitSha,
        branch: scan.branch,
        branchId: repo.branchId,
        status: "succeeded",
        skill: "full",
        model: scan.model,
        effort: scan.effort,
        profile: scan.profile,
        maxBudgetUsd: scan.maxBudgetUsd.toFixed(2),
        keySource: "account",
        partial: false,
        traceCandidateFindings: fixture.candidateFindings,
        inputTokens: usage?.inputTokens ?? null,
        outputTokens: usage?.outputTokens ?? null,
        cacheReadTokens: usage?.cacheReadTokens ?? null,
        cacheWriteTokens: usage?.cacheWriteTokens ?? null,
        costUsd: usage ? usage.costUsd.toFixed(4) : null,
        phaseUsage: usage?.phases ?? null,
        turns: usage?.turns ?? null,
        durationMs: usage?.durationMs ?? null,
        createdAt: new Date(scan.startedAt),
        finishedAt: new Date(scan.finishedAt),
        updatedAt: new Date(scan.finishedAt),
      },
      findings,
    );
    yield* upsertTraceEntriesEffect(
      db,
      accountId,
      scanId,
      fixture.trace.map((entry, index) => ({ ...entry, id: uuidV7(Date.parse(entry.startedAt), index) })),
    );
    const saved = yield* saveScanFilesEffect(reports, sealer, accountId, scanId, {
      ...fixture.files,
      "findings.json": fixture.findingsText,
    });
    yield* insertDemoFilesEffect(db, accountId, scanId, saved);
    if (staleKeys.length > 0)
      yield* Effect.tryPromise({ try: () => reports.delete(staleKeys), catch: toExternalError });
    return { repoId: repo.repoId, scanId, created: true, app };
  });
