// -----
// Agent
// -----
export type AgentState = { state: "running" } | { state: "succeeded" } | { state: "failed"; error: string };
export type OutboundExport = (options: { props: OutboundProps }) => Fetcher;
export type OutboundTarget = "anthropic" | "github" | null;

export type ScanCheckout = { commitSha: string | null; branch: string | null };

// -----
// Meter
// -----
export type MeteredTokens = {
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
};
export type Meter = MeteredTokens & { budgetUsd: number; spentUsd: number; reservedUsd?: number; refused?: boolean };

// -----
// Outbound
// -----
export type OutboundAnthropicKey = { accountId: string; sealed: string };
export type OutboundProps = { sandboxId: string; repo: string; anthropicKey?: OutboundAnthropicKey };
