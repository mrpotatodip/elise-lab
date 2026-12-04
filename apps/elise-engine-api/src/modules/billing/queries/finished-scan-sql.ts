import { and, eq } from "drizzle-orm";
import { scans } from "@repo/db-elise/schema";

export const finishedScanSql = () => and(eq(scans.status, "succeeded"), eq(scans.isDemo, false));
