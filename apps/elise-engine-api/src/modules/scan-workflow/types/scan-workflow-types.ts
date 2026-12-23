import type { HandoverFile, SaveTraceBody, ScanUsage, TraceEntry, TraceSaved } from "@repo/contracts/elise";
import type { ScanFiles } from "#/lib/scan-file-types";
import type { ScanOptions, ScanParams, ScanState } from "#/schemas";
import type { ScanRepo } from "#/modules/scan-ledger";
import type { Sealer } from "#/modules/sealed-data";
import type { FullPhase } from "#/modules/scan-phases";
import type { AgentState, OutboundAnthropicKey, ScanCheckout } from "#/modules/scan-sandbox";
import type { RunnerWait } from "#/modules/scan-workflow/schemas";

export type SandboxPort = {
  prepare: (repoUrl: string, ref?: string, anthropicKey?: OutboundAnthropicKey) => Promise<ScanCheckout>;
  launchAgent: (options: ScanOptions) => Promise<RunnerWait | void>;
  stillQueued?: (mailbox: string) => Promise<boolean>;
  putHandoverFiles: (files: HandoverFile[]) => Promise<void>;
  launchPhase: (options: ScanOptions, phase: FullPhase) => Promise<void>;
  capReached: () => Promise<boolean>;
  pollAgent: () => Promise<AgentState>;
  agentLogTail: () => Promise<string>;
  readUsage: () => Promise<ScanUsage | null>;
  drainTrace?: (ended: boolean) => Promise<TraceEntry[]>;
  readFiles: () => Promise<ScanFiles>;
  readCheckout: () => Promise<ScanCheckout | null>;
  destroy: () => Promise<void>;
};

export type ScanRunDeps = {
  sandbox: SandboxPort;
  maxPolls: number;
  phases?: readonly FullPhase[];
  ledger: ScanRepo;
  reports: R2Bucket;
  sealerFor: (accountId: string) => Promise<Sealer>;
  sealedKeyFor: (accountId: string) => Promise<string | null>;
  handoverFiles: (params: ScanParams) => Promise<HandoverFile[]>;
  recordScan: (params: ScanParams, status: ScanState, error: string | null, usage: ScanUsage | null) => Promise<void>;
  saveTrace: (params: ScanParams, body: SaveTraceBody) => Promise<TraceSaved>;
  detectSignals: (params: ScanParams) => Promise<void>;
  reportPullStatus: (params: ScanParams) => Promise<void>;
  settleCredit: (params: ScanParams, status: "succeeded" | "failed", usage: ScanUsage | null) => Promise<void>;
};

export type PollResult = { state: "running" | "succeeded" | "failed"; error?: string };
