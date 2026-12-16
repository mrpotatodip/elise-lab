import { useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { writeProblem } from "#/lib/engine-timeout";
import { answerOwnerTransfer, cancelOwnerTransfer, startOwnerTransfer } from "../api";
import { teamKeys } from "./team-queries";

export const useTeamActions = () => {
  const queryClient = useQueryClient();
  const refresh = () => queryClient.invalidateQueries({ queryKey: teamKeys.all });

  return {
    startOwnerTransfer: useMutation({
      mutationFn: (partyId: string) => startOwnerTransfer({ data: { partyId } }),
      onSuccess: refresh,
      onError: (error) => toast.error(writeProblem("We couldn't start the transfer.", error)),
    }),
    cancelOwnerTransfer: useMutation({
      mutationFn: () => cancelOwnerTransfer(),
      onSuccess: refresh,
      onError: (error) => toast.error(writeProblem("We couldn't cancel the transfer.", error)),
    }),
    answerOwnerTransfer: useMutation({
      mutationFn: (answer: "accept" | "decline") => answerOwnerTransfer({ data: { answer } }),
      onSuccess: async (_ended, answer) => {
        if (answer === "accept") window.location.reload();
        else await refresh();
      },
      onError: (error) => toast.error(writeProblem("We couldn't answer the offer.", error)),
    }),
  };
};
