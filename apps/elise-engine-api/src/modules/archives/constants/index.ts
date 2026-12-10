import {
  FREE_ZIPS_MAX,
  UPLOAD_ARCHIVE_MAX_MB,
  UPLOAD_ARCHIVE_TOO_LARGE_MESSAGE,
  UPLOAD_NOT_A_ZIP_MESSAGE,
  UPLOAD_PATH_TOO_DEEP_MESSAGE,
  UPLOAD_STORAGE_FULL_MESSAGE,
  UPLOAD_TOO_MANY_ARCHIVES_MESSAGE,
  UPLOAD_TOO_MANY_FILES_MESSAGE,
  UPLOAD_UNPACKED_TOO_LARGE_MESSAGE,
} from "@repo/contracts/elise";

export const MB = 1024 * 1024;
export const DAY_MS = 24 * 60 * 60 * 1000;

export const RETENTION_BATCH = 1000;
export const ORPHAN_SWEEP_APPS = 50;
export const ORPHAN_MIN_AGE_MS = DAY_MS;

export const ARCHIVE_TOO_LARGE = UPLOAD_ARCHIVE_TOO_LARGE_MESSAGE;
export const UNPACKED_TOO_LARGE = UPLOAD_UNPACKED_TOO_LARGE_MESSAGE;
export const TOO_MANY_FILES = UPLOAD_TOO_MANY_FILES_MESSAGE;
export const PATH_TOO_DEEP = UPLOAD_PATH_TOO_DEEP_MESSAGE;
export const TOO_MANY_ARCHIVES = UPLOAD_TOO_MANY_ARCHIVES_MESSAGE;
export const STORAGE_FULL = UPLOAD_STORAGE_FULL_MESSAGE;
export const FREE_ZIPS_FULL = `Free holds ${FREE_ZIPS_MAX} saved zips of at most ${UPLOAD_ARCHIVE_MAX_MB} MB each. Remove one to upload another.`;
export const NOT_A_ZIP = UPLOAD_NOT_A_ZIP_MESSAGE;

export const REPO_HAS_ACTIVE_SCAN = "A Scan of this Repo is queued or running; stop it or wait for it first";
export const UPLOAD_APP_NOT_FOUND = "Upload app not found";
export const REPO_NOT_FOUND = "Repo not found";
export const UPLOAD_ARCHIVE_NOT_FOUND = "Upload not found";
export const ARCHIVE_NOT_IN_APP = "archive_id: no such zip in this upload app";
export const NOT_AN_UPLOAD_APP = "Only an Upload app can be renamed";
export const UPLOAD_APP_NAME_TAKEN = "Another Upload app in this Account already has that name";
export const UPLOAD_APP_NAME_TAKEN_BY_REMOVED =
  "A removed Upload app in this Account has that name: restore it with `elise repos restore`, or pick another name";
export const UPLOAD_APP_NAME_CONSTRAINT = "uq_scan_repos_tenant_identity";
