import { and, eq } from "drizzle-orm";
import { scans } from "./scans";

export const finishedScanSql = () => and(eq(scans.status, "succeeded"), eq(scans.isDemo, false));
