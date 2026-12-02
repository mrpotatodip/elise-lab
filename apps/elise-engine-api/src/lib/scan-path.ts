import type { ScanOptions } from "#/schemas";

export type ScanPath = "lite" | "full";

export const scanPathOf = (skill: ScanOptions["skill"]): ScanPath => (skill === "full" ? "full" : "lite");
