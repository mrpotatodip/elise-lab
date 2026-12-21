import { DEFAULT_SOURCE_PROVIDER } from "@repo/contracts/elise";
import type { CreateScanInput } from "../schemas";

type ScanCreateBody = Omit<
  CreateScanInput,
  "runnerId" | "provider" | "archiveId" | "maxBudgetUsd" | "scopePaths" | "checkAgain"
> & {
  check_again?: true;
  profile: "standard";
  effort: "high";
  provider?: CreateScanInput["provider"];
  archive_id?: string;
  max_budget_usd?: number;
  scope_paths?: string[];
  runner_id: string | undefined;
};

// -----
// The body of POST /scans. The engine names its fields
// runner_id and archive_id, like max_budget_usd. A github plan
// sends no provider, which the engine reads as github, so an
// engine from before providers takes it unchanged. An upload
// plan names its zip by id. There is one Scan setting (ADR 0039),
// still named here: an engine that gets no profile runs `quick`.
// -----
export function scanCreateBodyOf(input: CreateScanInput): ScanCreateBody {
  const { runnerId, provider, archiveId, maxBudgetUsd, scopePaths, checkAgain, ...scan } = input;
  const body: ScanCreateBody = { ...scan, profile: "standard", effort: "high", runner_id: runnerId };
  if (checkAgain === true) body.check_again = true;
  if (scopePaths !== undefined && scopePaths.length > 0) body.scope_paths = scopePaths;
  if (maxBudgetUsd !== undefined) body.max_budget_usd = maxBudgetUsd;
  if (provider !== undefined && provider !== DEFAULT_SOURCE_PROVIDER) body.provider = provider;
  if (archiveId !== undefined) body.archive_id = archiveId;
  return body;
}

// -----
// Why the engine would not start a Scan, for the person: the
// engine names the request field first ("runner_id: ..."), which
// means nothing on screen, so it is cut and the reason starts
// with a capital. An older Runner asked for an upload Scan reads
// "This Runner cannot read uploaded zips. Update ...".
// -----
export function scanStartProblem(message: string): string {
  const reason = message.replace(/^[a-z_]+: /, "");
  return reason.charAt(0).toUpperCase() + reason.slice(1);
}
