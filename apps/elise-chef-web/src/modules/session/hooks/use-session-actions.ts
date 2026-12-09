import type { ChefActionBody, SubmitChefRoundBody } from "@repo/contracts/chef";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { reopenDecisionFn, sendActionFn, submitRoundFn } from "../api/session-fns";
import { sessionKeys } from "./session-queries";

export function useSessionActions(sessionId: string) {
  const queryClient = useQueryClient();
  const submitRound = useMutation({
    mutationFn: ({ round, body }: { round: number; body: SubmitChefRoundBody }) =>
      submitRoundFn({ data: { sessionId, round, body } }),
    onSettled: () => queryClient.invalidateQueries({ queryKey: sessionKeys.one(sessionId) }),
  });
  const reopenDecision = useMutation({
    mutationFn: (id: string) => reopenDecisionFn({ data: { sessionId, body: { id } } }),
    onSettled: () => queryClient.invalidateQueries({ queryKey: sessionKeys.one(sessionId) }),
  });
  const sendAction = useMutation({
    mutationFn: (body: ChefActionBody) => sendActionFn({ data: { sessionId, body } }),
    onSettled: () => queryClient.invalidateQueries({ queryKey: sessionKeys.one(sessionId) }),
  });
  return { submitRound, reopenDecision, sendAction };
}
