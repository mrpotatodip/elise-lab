import type { Demo } from "@repo/contracts/elise";

export type DemoCopy = { repoId: string; scanId: string };
export type DemoRefill = { demo: Demo; staleKeys: string[] };
