import { SCAN_MODEL_OPTIONS, SCAN_MODEL_RULE, SCAN_SPEND_LIMIT_DEFAULT_USD } from "../constants";
import { CreateScanInputSchema, type CreateScanInput } from "../schemas";
import { scanRepoName } from "./scan-repo-name";
import { scanScopeSentence } from "./scan-scope-paths";

const labelOf = (options: readonly { value: string; label: string }[], value: string) =>
  options.find((option) => option.value === value)?.label ?? value;

export function scanPlanSummary(
  input: CreateScanInput,
  runnerName?: string,
  archiveLabel?: string,
  limitUsd: number = SCAN_SPEND_LIMIT_DEFAULT_USD,
) {
  if (!CreateScanInputSchema.safeParse(input).success) return null;
  const { owner, name } = scanRepoName(input.repo, input.repo);
  const model = input.model === undefined ? SCAN_MODEL_RULE : `It uses ${labelOf(SCAN_MODEL_OPTIONS, input.model)}.`;
  const where = runnerName === undefined ? "" : ` It runs on ${runnerName}, with that computer's own Claude.`;
  const source = archiveLabel ? ` (zip ${archiveLabel})` : input.ref ? ` (branch ${input.ref})` : "";
  const scopeSentence = scanScopeSentence(input.scopePaths);
  const scope = scopeSentence === null ? "" : ` ${scopeSentence}`;
  return `You're about to audit ${owner ? `${owner}/${name}` : name}${source}.${where} ${model} It can spend up to $${limitUsd}.${scope}`;
}
