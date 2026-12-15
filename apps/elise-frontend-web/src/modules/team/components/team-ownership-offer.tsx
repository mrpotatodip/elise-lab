import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Alert, AlertDescription } from "#/components/ui/alert";
import { Button } from "#/components/ui/button";
import { retryRead, writeProblem } from "#/lib/engine-timeout";
import { planDateLabel } from "#/modules/plan";
import { answerOwnerTransfer } from "../api";
import { ownerTransferQuery, teamKeys } from "../hooks";

export function TeamOwnershipOffer() {
  const queryClient = useQueryClient();
  const { data } = useQuery({ ...ownerTransferQuery(), retry: retryRead });
  const answer = useMutation({
    mutationFn: (choice: "accept" | "decline") => answerOwnerTransfer({ data: { answer: choice } }),
    onSuccess: async (_ended, choice) => {
      if (choice === "accept") window.location.reload();
      else await queryClient.invalidateQueries({ queryKey: teamKeys.all });
    },
    onError: (error) => toast.error(writeProblem("We couldn't answer the offer.", error)),
  });

  const transfer = data?.ownerTransfer;
  if (!transfer?.forCaller) return null;
  const from = data?.owner?.name ?? "The account owner";

  return (
    <Alert variant="warning">
      <AlertDescription className="grid justify-items-start gap-3 text-left">
        <span>
          {from} wants to make you the account owner. Only the owner pays, so the plan and billing would be yours. A
          subscription keeps their card until you replace it in the Billing portal. The offer ends on{" "}
          {planDateLabel(transfer.expiresAt)}.
        </span>
        <span className="flex flex-wrap gap-2">
          <Button size="sm" disabled={answer.isPending || answer.isSuccess} onClick={() => answer.mutate("accept")}>
            Accept ownership
          </Button>
          <Button
            size="sm"
            variant="outline"
            disabled={answer.isPending || answer.isSuccess}
            onClick={() => answer.mutate("decline")}
          >
            Decline
          </Button>
        </span>
      </AlertDescription>
    </Alert>
  );
}
