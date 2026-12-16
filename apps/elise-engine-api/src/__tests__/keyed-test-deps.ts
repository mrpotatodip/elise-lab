import type { DbConnectType } from "#/lib/db-connection";
import {
  claimJobSvc as claimJob,
  jobArchiveSvc as jobArchive,
  reportJobSvc as reportJob,
} from "#/modules/runners/handlers";
import { runnerSandbox as sandbox } from "#/modules/runners/lib";
import type { RunnerMailboxOf } from "#/modules/runners/types";
import { neonScanRepo as neonRepo } from "#/modules/scan-ledger";
import { fakeBindings, TEST_DATA_MASTER_KEY } from "./fake-bindings";
import { memoryRunnerMailboxes } from "./memory-runner-mailbox";

const mailboxes = memoryRunnerMailboxes();
const mailboxOf: RunnerMailboxOf = (tokenHash) => mailboxes.mailbox(fakeBindings().env, tokenHash);

export const neonScanRepo = (db: DbConnectType) => neonRepo(db, TEST_DATA_MASTER_KEY);

export const runnerSandbox = (
  db: DbConnectType,
  params: Parameters<typeof sandbox>[1],
  runnerId: string,
  now?: () => Date,
) => sandbox(db, params, runnerId, mailboxOf, now, TEST_DATA_MASTER_KEY);

export const claimJobSvc = (
  db: DbConnectType,
  runnerId: string,
  reported?: readonly string[],
  previousMaps?: Parameters<typeof claimJob>[4],
  ownModel?: boolean,
) => claimJob(db, mailboxOf(runnerId), runnerId, reported, previousMaps, TEST_DATA_MASTER_KEY, undefined, ownModel);

export const reportJobSvc = (
  db: DbConnectType,
  runnerId: string,
  scanId: string,
  body: Parameters<typeof reportJob>[3],
) => reportJob(db, runnerId, scanId, body, TEST_DATA_MASTER_KEY);

export const jobArchiveSvc = (db: DbConnectType, reports: R2Bucket, runnerId: string, scanId: string) =>
  jobArchive(db, reports, runnerId, scanId, TEST_DATA_MASTER_KEY);
