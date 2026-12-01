import { Effect } from "effect";
import { DbError } from "#/lib/effect-query";
import type { ScanResultsPort, ScanResultsToWrite } from "#/modules/scan-records/types";
import type { ScanState } from "#/schemas";

// -----
// An in-memory results port: Scans by id with their state, and the
// results written for each. `endsWhileSealing` ends every Scan in
// that state between the unlocked read and the locked write, the
// race the Neon port closes with its row lock.
// -----
export function memoryScanResults(states: Record<string, ScanState>, options: { endsWhileSealing?: ScanState } = {}) {
  const current = new Map(Object.entries(states));
  const written = new Map<string, ScanResultsToWrite>();

  const port: ScanResultsPort = {
    scanOf: (params) =>
      Effect.suspend(() => {
        const status = current.get(params.scanId);
        if (!status) return Effect.fail(new DbError({ cause: `scan ${params.scanId} has no row` }));
        return Effect.succeed({ repoId: "repo", status });
      }),
    write: (params, _target, results, mayWrite) =>
      Effect.sync(() => {
        if (options.endsWhileSealing) current.set(params.scanId, options.endsWhileSealing);
        const status = current.get(params.scanId) ?? results.status;
        if (!mayWrite(status)) return { written: false, status };
        written.set(params.scanId, results);
        current.set(params.scanId, results.status);
        return { written: true, status };
      }),
  };

  return { ...port, written: (scanId: string) => written.get(scanId) ?? null };
}
