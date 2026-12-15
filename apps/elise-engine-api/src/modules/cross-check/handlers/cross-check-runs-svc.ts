import { Effect } from "effect";
import type { Project } from "@repo/contracts/elise";
import type { AppDbType } from "#/lib/db-connection";
import { toExternalError, type DbError, type ExternalError } from "#/lib/effect-query";
import { lastCrossCheckRunsEffect } from "#/modules/cross-check/queries";
import { unsealerEffect } from "#/modules/sealed-data";

export const attachCrossCheckRunsSvc = (
  db: AppDbType,
  tenantId: string,
  projects: readonly Project[],
  masterKey: string | undefined,
): Effect.Effect<Project[], DbError | ExternalError> =>
  Effect.gen(function* () {
    const runs = yield* lastCrossCheckRunsEffect(db, tenantId);
    if (runs.length === 0) return [...projects];
    const unsealer = yield* unsealerEffect(db, masterKey, tenantId);
    const opened = new Map<string, Project["crossCheck"]>();
    for (const run of runs) {
      const reason = yield* Effect.tryPromise({ try: () => unsealer.textOrNull(run.reason), catch: toExternalError });
      opened.set(run.projectId, { state: run.state, reason, at: new Date(run.at).toISOString() });
    }
    return projects.map((project) => ({ ...project, crossCheck: opened.get(project.id) ?? null }));
  });
