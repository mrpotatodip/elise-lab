import { useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { writeProblem } from "#/lib/engine-timeout";
import { reportEvent } from "#/lib/reload-rules";
import { setFindingTriage } from "../api";
import { saveDecisions, type BulkDecision, type SavedDecision } from "../utils";

type FindingBulkInput = {
  repoId: string;
  repo: string;
  onSaved: (saved: readonly SavedDecision[]) => void;
};

const decisions = (count: number) => `${count} ${count === 1 ? "decision" : "decisions"}`;

export function useFindingBulkDecisions({ repoId, repo, onSaved }: FindingBulkInput) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (batch: readonly BulkDecision[]) =>
      saveDecisions(batch, (decision) => setFindingTriage({ data: { repo, ...decision } })),
    onSuccess: ({ saved, failures }) => {
      if (failures.length > 0)
        toast.error(writeProblem(`${decisions(failures.length)} not saved, ${saved.length} saved.`, failures[0]));
      else toast.success(`${decisions(saved.length)} saved.`);
      if (saved.length === 0) return;
      onSaved(saved);
      void reportEvent(queryClient, {
        type: "decision-saved",
        repoId,
        repo,
        fingerprints: saved.map(({ fingerprint }) => fingerprint),
      });
    },
  });
}
