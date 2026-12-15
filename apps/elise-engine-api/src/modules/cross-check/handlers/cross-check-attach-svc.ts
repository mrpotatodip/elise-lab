import { Effect } from "effect";
import type { CrossCheckVerdict } from "@repo/contracts/elise";
import type { AppDbType } from "#/lib/db-connection";
import { toExternalError, type DbError, type ExternalError } from "#/lib/effect-query";
import {
  findingOwnersEffect,
  lastRunFinishedEffect,
  newerScansEffect,
  repoNamesEffect,
  storedVerdictsEffect,
} from "#/modules/cross-check/queries";
import { CitationsSchema } from "#/modules/cross-check/schemas";
import { findingKey, outOfDateReasonOf } from "#/modules/cross-check/utils";
import { unsealerEffect } from "#/modules/sealed-data";

export const attachCrossChecksSvc = <Finding extends { id: string; fingerprint: string }>(
  db: AppDbType,
  tenantId: string,
  findings: readonly Finding[],
  masterKey: string | undefined,
): Effect.Effect<(Finding & { crossCheck: CrossCheckVerdict | null })[], DbError | ExternalError> =>
  Effect.gen(function* () {
    if (findings.length === 0) return [];
    const unsealer = yield* unsealerEffect(db, masterKey, tenantId);
    const owners = yield* findingOwnersEffect(
      db,
      tenantId,
      findings.map((finding) => finding.id),
    );
    const repoOf = new Map(owners.map((owner) => [owner.id, owner.repoId]));
    const stored = yield* storedVerdictsEffect(
      db,
      tenantId,
      [...new Set(owners.map((owner) => owner.repoId))],
      [...new Set(findings.map((finding) => finding.fingerprint))],
    );
    const rowOf = new Map(stored.map((row) => [findingKey(row.repoId, row.fingerprint), row]));
    const readRepoIds = [...new Set(stored.flatMap((row) => row.commitsJson.map((commit) => commit.repoId)))];
    const since = stored.reduce<Date | null>(
      (earliest, row) => (earliest === null || row.judgedAt < earliest ? row.judgedAt : earliest),
      null,
    );
    const newer = since && readRepoIds.length > 0 ? yield* newerScansEffect(db, tenantId, readRepoIds, since) : [];
    const lastRun =
      stored.length > 0
        ? yield* lastRunFinishedEffect(db, tenantId, [...new Set(stored.map((row) => row.repoId))])
        : new Map<string, Date>();
    const readable = [];
    for (const [key, row] of rowOf) {
      const note = yield* Effect.tryPromise({ try: () => unsealer.textOrNull(row.note), catch: toExternalError });
      const citationsText = yield* Effect.tryPromise({
        try: () => unsealer.text(row.citationsJson),
        catch: toExternalError,
      });
      const citations = yield* Effect.try(() => CitationsSchema.parse(JSON.parse(citationsText))).pipe(Effect.orDie);
      readable.push({ key, row, note, citations });
    }
    const named = yield* repoNamesEffect(db, tenantId, [
      ...new Set(
        readable.flatMap(({ row, citations }) => [
          row.repoId,
          ...row.commitsJson.map((commit) => commit.repoId),
          ...citations.map((citation) => citation.repoId),
        ]),
      ),
    ]);
    const opened = new Map<string, CrossCheckVerdict>();
    for (const { key, row, note, citations } of readable) {
      const used = new Set([row.repoId, ...row.commitsJson.map((c) => c.repoId), ...citations.map((c) => c.repoId)]);
      const reason = outOfDateReasonOf(row, newer, lastRun.get(row.repoId));
      opened.set(key, {
        verdict: row.verdict,
        citations,
        note,
        commits: row.commitsJson,
        repos: named.filter((name) => used.has(name.repoId)),
        outOfDate: reason !== null,
        outOfDateReason: reason,
        judgedAt: row.judgedAt.toISOString(),
      });
    }
    return findings.map((finding) => {
      const repoId = repoOf.get(finding.id);
      return { ...finding, crossCheck: (repoId && opened.get(findingKey(repoId, finding.fingerprint))) || null };
    });
  });
