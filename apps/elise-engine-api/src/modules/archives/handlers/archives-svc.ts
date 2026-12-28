import { Effect } from "effect";
import {
  FREE_LIMIT_CODES,
  FREE_ZIPS_MAX,
  UPLOAD_ARCHIVES_PER_APP_MAX,
  UPLOAD_FILES_MAX,
  UPLOAD_PATH_DEPTH_MAX,
  UPLOAD_STORAGE_PER_TENANT_MAX_MB,
  UPLOAD_UNPACKED_MAX_MB,
  type RenamedUploadApp,
  type UploadArchive,
  type UploadArchiveList,
  type UploadArchiveRemoved,
} from "@repo/contracts/elise";
import { lockAccountEffect } from "#/lib/account-lock";
import type { AppDbType, TenantDbType } from "#/lib/db-connection";
import { holdFreePlacesEffect, type FreeSwitch } from "#/modules/billing";
import {
  Conflict,
  Invalid,
  toExternalError,
  type DbError,
  type ExternalError,
  type NotFound,
} from "#/lib/effect-query";
import {
  FREE_ZIPS_FULL,
  MB,
  NOT_A_ZIP,
  PATH_TOO_DEEP,
  STORAGE_FULL,
  TOO_MANY_ARCHIVES,
  TOO_MANY_FILES,
  UNPACKED_TOO_LARGE,
} from "#/modules/archives/constants";
import { deleteObjectsEffect, listObjectsEffect } from "#/modules/archives/lib";
import {
  archiveUsageEffect,
  deleteArchiveEffect,
  findUploadAppEffect,
  insertArchiveEffect,
  listArchivesEffect,
  removeUploadAppEffect,
  renameUploadAppEffect,
} from "#/modules/archives/queries";
import { SEALED_OBJECT_METADATA, sealerEffect, unsealerEffect } from "#/modules/sealed-data";
import { archiveKeyOf, archivePrefixOf, isZip, sha256HexOf, zipContentsOf } from "#/modules/archives/utils";

export const listArchivesSvc = (
  db: AppDbType,
  accountId: string,
  repoId: string,
  masterKey?: string,
): Effect.Effect<UploadArchiveList, NotFound | DbError> =>
  findUploadAppEffect(db, accountId, repoId).pipe(
    Effect.flatMap(() => unsealerEffect(db, masterKey, accountId)),
    Effect.flatMap((unsealer) => listArchivesEffect(db, accountId, repoId, unsealer)),
    Effect.map((archives) => ({ archives })),
  );

const zipRefusalOf = (bytes: Uint8Array): Effect.Effect<void, Invalid> => {
  const contents = isZip(bytes) ? zipContentsOf(bytes) : null;
  if (contents === null) return Effect.fail(new Invalid({ message: NOT_A_ZIP }));
  if (contents.files > UPLOAD_FILES_MAX) return Effect.fail(new Invalid({ message: TOO_MANY_FILES }));
  if (contents.deepestPath > UPLOAD_PATH_DEPTH_MAX) return Effect.fail(new Invalid({ message: PATH_TOO_DEEP }));
  if (contents.unpackedBytes > UPLOAD_UNPACKED_MAX_MB * MB)
    return Effect.fail(new Invalid({ message: UNPACKED_TOO_LARGE }));
  return Effect.void;
};

export const uploadArchiveSvc = (
  env: FreeSwitch,
  db: AppDbType & Pick<TenantDbType, "execute">,
  reports: R2Bucket,
  accountId: string,
  repoId: string,
  label: string,
  bytes: ArrayBuffer,
  masterKey?: string,
): Effect.Effect<UploadArchive, Invalid | Conflict | NotFound | DbError | ExternalError> =>
  Effect.gen(function* () {
    yield* findUploadAppEffect(db, accountId, repoId);
    yield* zipRefusalOf(new Uint8Array(bytes));
    const onFree = yield* holdFreePlacesEffect(db, env, accountId);
    yield* lockAccountEffect(db, "uploads", accountId);
    const usage = yield* archiveUsageEffect(db, accountId, repoId);
    if (onFree && usage.inAccount >= FREE_ZIPS_MAX)
      return yield* new Conflict({ message: FREE_ZIPS_FULL, code: FREE_LIMIT_CODES.zip });
    if (usage.inApp >= UPLOAD_ARCHIVES_PER_APP_MAX) return yield* new Conflict({ message: TOO_MANY_ARCHIVES });
    if (usage.storedBytes + bytes.byteLength > UPLOAD_STORAGE_PER_TENANT_MAX_MB * MB)
      return yield* new Conflict({ message: STORAGE_FULL });
    const contentSha256 = yield* Effect.tryPromise({ try: () => sha256HexOf(bytes), catch: toExternalError });
    const id = crypto.randomUUID();
    const r2Key = archiveKeyOf(accountId, repoId, id);
    const sealer = yield* sealerEffect(db, masterKey, accountId);
    const sealedLabel = yield* Effect.tryPromise({ try: () => sealer.text(label), catch: toExternalError });
    const archive = yield* insertArchiveEffect(db, {
      id,
      tenantId: accountId,
      repoId,
      label: sealedLabel,
      r2Key,
      sizeBytes: bytes.byteLength,
      contentSha256,
    });
    yield* Effect.tryPromise({
      try: async () =>
        reports.put(r2Key, await sealer.bytes(bytes), {
          httpMetadata: { contentType: "application/zip" },
          customMetadata: SEALED_OBJECT_METADATA,
        }),
      catch: toExternalError,
    });
    return { ...archive, label };
  });

export const removeArchiveSvc = (
  db: AppDbType,
  reports: R2Bucket,
  accountId: string,
  repoId: string,
  archiveId: string,
): Effect.Effect<UploadArchiveRemoved, NotFound | DbError | ExternalError> =>
  Effect.gen(function* () {
    const r2Key = yield* deleteArchiveEffect(db, accountId, repoId, archiveId);
    yield* Effect.tryPromise({ try: () => reports.delete(r2Key), catch: toExternalError });
    return { removed: true as const };
  });

export const renameUploadAppSvc = (
  db: AppDbType,
  accountId: string,
  repoId: string,
  userId: string,
  name: string,
): Effect.Effect<RenamedUploadApp, NotFound | Conflict | DbError> =>
  renameUploadAppEffect(db, accountId, repoId, userId, name);

export const removeUploadAppSvc = (
  db: AppDbType,
  reports: R2Bucket,
  accountId: string,
  repoId: string,
  userId: string,
): Effect.Effect<UploadArchiveRemoved, NotFound | Conflict | DbError | ExternalError> =>
  Effect.gen(function* () {
    const rowKeys = yield* removeUploadAppEffect(db, accountId, repoId, userId);
    const stored = yield* listObjectsEffect(reports, archivePrefixOf(accountId, repoId));
    yield* deleteObjectsEffect(reports, [...new Set([...rowKeys, ...stored.map((object) => object.key)])]);
    return { removed: true as const };
  });
