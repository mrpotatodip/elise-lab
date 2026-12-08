import { createServerFn } from "@tanstack/react-start";
import { runEngine } from "#/lib/run-engine";
import { withSession } from "#/modules/auth/server/session";
import {
  CreateScanInputSchema,
  ScanCursorInputSchema,
  ScanFileInputSchema,
  ScanIdInputSchema,
  ScanTraceInputSchema,
  VerdictInputSchema,
} from "../schemas";
import {
  createScanEffect,
  fetchOverviewEffect,
  fetchScanDiffEffect,
  fetchScanEffect,
  fetchScanFileEffect,
  fetchScansEffect,
  fetchScanTraceEffect,
  fetchVerdictEffect,
  readFindingsEffect,
  resumeScanEffect,
  stopScanEffect,
} from "../server/scans";

export const fetchScans = createServerFn({ method: "GET" })
  .validator(ScanCursorInputSchema)
  .handler(async ({ data }) => runEngine(withSession((auth) => fetchScansEffect(auth, data))));

export const fetchScan = createServerFn({ method: "GET" })
  .validator(ScanIdInputSchema)
  .handler(async ({ data }) => runEngine(withSession((auth) => fetchScanEffect(auth, data))));

export const fetchScanTrace = createServerFn({ method: "GET" })
  .validator(ScanTraceInputSchema)
  .handler(async ({ data }) => runEngine(withSession((auth) => fetchScanTraceEffect(auth, data))));

export const stopScan = createServerFn({ method: "POST" })
  .validator(ScanIdInputSchema)
  .handler(async ({ data }) => runEngine(withSession((auth) => stopScanEffect(auth, data))));

export const resumeScan = createServerFn({ method: "POST" })
  .validator(ScanIdInputSchema)
  .handler(async ({ data }) => runEngine(withSession((auth) => resumeScanEffect(auth, data))));

export const fetchScanFile = createServerFn({ method: "GET" })
  .validator(ScanFileInputSchema)
  .handler(async ({ data }) => runEngine(withSession((auth) => fetchScanFileEffect(auth, data))));

export const createScan = createServerFn({ method: "POST" })
  .validator(CreateScanInputSchema)
  .handler(async ({ data }) => runEngine(withSession((auth) => createScanEffect(auth, data))));

export const fetchScanFindings = createServerFn({ method: "GET" })
  .validator(ScanIdInputSchema)
  .handler(async ({ data }) => runEngine(withSession((auth) => readFindingsEffect(auth, data.scanId))));

export const fetchOverview = createServerFn({ method: "GET" }).handler(async () =>
  runEngine(withSession((auth) => fetchOverviewEffect(auth))),
);

export const fetchScanDiff = createServerFn({ method: "GET" })
  .validator(ScanIdInputSchema)
  .handler(async ({ data }) => runEngine(withSession((auth) => fetchScanDiffEffect(auth, data))));

export const fetchVerdict = createServerFn({ method: "GET" })
  .validator(VerdictInputSchema)
  .handler(async ({ data }) => runEngine(withSession((auth) => fetchVerdictEffect(auth, data))));
