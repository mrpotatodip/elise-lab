import { Effect } from "effect";
import { NotFound, Unreadable, type DbError, type ExternalError } from "#/lib/effect-query";
import type { ScanRepo } from "#/modules/scan-ledger";
import { readScanFileEffect, scanPrefix } from "#/modules/scan-store";
import { CANNOT_READ } from "#/modules/sealed-data";

export const readScanFileSvc = (
  reports: R2Bucket,
  repo: Pick<ScanRepo, "file" | "unsealer">,
  accountId: string,
  scanId: string,
  file: string,
): Effect.Effect<
  { body: ReadableStream | ArrayBuffer | string; contentType: string },
  NotFound | Unreadable | DbError | ExternalError
> =>
  Effect.gen(function* () {
    const unsealer = yield* repo.unsealer(accountId);
    const ref = yield* repo.file(accountId, scanId, file);
    if (!ref || !ref.r2Key.startsWith(scanPrefix(accountId))) return yield* new NotFound({ message: "File not found" });
    const stored = yield* readScanFileEffect(reports, ref.r2Key);
    if (!stored) return yield* new NotFound({ message: "This file is no longer stored" });
    const body = yield* Effect.promise(() => unsealer.object(stored));
    if (body === null) return yield* new Unreadable({ message: CANNOT_READ });
    return { body, contentType: ref.contentType };
  });
