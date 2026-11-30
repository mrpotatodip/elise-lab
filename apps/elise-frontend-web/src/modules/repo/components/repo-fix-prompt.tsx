import { useState } from "react";
import { Copy } from "lucide-react";
import { toast } from "sonner";
import { Button } from "#/components/ui/button";
import { fromRecorded, scanFindingsPrompt, scanFixCopiedText } from "#/modules/scan";
import type { RepoFinding } from "../schemas";

type RepoFixPromptProps = {
  findings: readonly RepoFinding[];
  hasMore: boolean;
  loadAll: () => Promise<readonly RepoFinding[]>;
  repo: string;
  branch: string | undefined;
};

export function RepoFixPrompt({ findings, hasMore, loadAll, repo, branch }: RepoFixPromptProps) {
  const [copying, setCopying] = useState(false);
  const promptOf = (list: readonly RepoFinding[]) => scanFindingsPrompt(list.map(fromRecorded), { repo, branch });
  const count = promptOf(findings)?.copied ?? 0;

  if (count === 0 && !hasMore && !copying) return null;

  const copyInsideClick = () => {
    setCopying(true);
    const loaded = loadAll().then(promptOf);
    const blob = loaded.then((prompt) => {
      if (!prompt) throw new Error("No finding needs work");
      return new Blob([prompt.text], { type: "text/plain" });
    });
    void navigator.clipboard
      .write([new ClipboardItem({ "text/plain": blob })])
      .then(async () => {
        const prompt = await loaded;
        if (prompt) toast.success(scanFixCopiedText(prompt.copied, prompt.skipped));
      })
      .catch(() =>
        loaded.then(
          (prompt) =>
            toast.error(
              prompt
                ? "Could not copy. Allow clipboard access and try again."
                : "No finding on this branch needs work. Nothing was copied.",
            ),
          () => toast.error("Could not load every finding, so nothing was copied. Try again."),
        ),
      )
      .finally(() => setCopying(false));
  };

  const size = `${count}${hasMore ? "+" : ""} ${count === 1 && !hasMore ? "finding" : "findings"}`;
  const label = count === 0 ? "Copy fix prompt" : `Copy fix prompt (${size})`;

  return (
    <Button variant="outline" size="sm" className="w-fit" disabled={copying} onClick={copyInsideClick}>
      <Copy aria-hidden="true" className="size-3.5" />
      {copying ? "Loading findings" : label}
    </Button>
  );
}
