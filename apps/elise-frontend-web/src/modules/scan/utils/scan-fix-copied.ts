import { scanPlural } from "./scan-format";

export function scanFixCopiedText(copied: number, skipped: number) {
  const done = `Copied ${scanPlural(copied, "finding", "findings")}. Paste into your coding agent.`;
  return skipped > 0 ? `${done} Skipped ${skipped} that the latest full scan checked and did not find.` : done;
}
