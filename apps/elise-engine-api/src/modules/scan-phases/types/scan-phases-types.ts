import type { SCAN_PHASES_ORDER } from "#/modules/scan-phases/constants";

// -----
// The Phases of a full Scan. They run in order and share one pool.
// -----
export type FullPhase = (typeof SCAN_PHASES_ORDER)[number];

// -----
// The files of one run of the agent in the container: the prompt it
// reads, the log and error it writes, the file that holds its exit
// code, and the lock that stops a retry from starting a second agent.
// -----
export type AgentFiles = { prompt: string; log: string; err: string; exit: string; lock: string };

// -----
// Where the agent finds the repo and writes its files, and what it
// is told about the network. The container has fixed paths and no
// network. A Runner works in a folder of its own, with paths
// relative to it.
// -----
export type PromptPlace = {
  repoDir: string;
  outDir: string;
  networkRule: string;
  validatedBy: "agent" | "runner";
  metered: boolean;
  agentsAtOnce?: number;
};
