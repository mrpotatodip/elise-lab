import type { ChefActionBody, StartChefSessionBody, SubmitChefRoundBody } from "@repo/contracts/chef";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  confirmNoDocsFn,
  importDocsFn,
  reopenDecisionFn,
  sendActionFn,
  startSessionFn,
  submitRoundFn,
} from "../api/session-fns";
import { sessionKeys } from "./session-queries";

export function useSessionStartActions() {
  const startSession = useMutation({
    mutationFn: (body: StartChefSessionBody) => startSessionFn({ data: body }),
  });
  return { startSession };
}

export function useSessionActions(sessionId: string) {
  const queryClient = useQueryClient();
  const onSettled = () => queryClient.invalidateQueries({ queryKey: sessionKeys.one(sessionId) });
  const submitRound = useMutation({
    mutationFn: ({ round, body }: { round: number; body: SubmitChefRoundBody }) =>
      submitRoundFn({ data: { sessionId, round, body } }),
    onSettled,
  });
  const reopenDecision = useMutation({
    mutationFn: (id: string) => reopenDecisionFn({ data: { sessionId, body: { id } } }),
    onSettled,
  });
  const sendAction = useMutation({
    mutationFn: (body: ChefActionBody) => sendActionFn({ data: { sessionId, body } }),
    onSettled,
  });
  const confirmNoDocs = useMutation({
    mutationFn: () => confirmNoDocsFn({ data: { sessionId } }),
    onSettled,
  });
  const importDocs = useMutation({
    mutationFn: () => importDocsFn({ data: { sessionId } }),
    onSettled,
  });
  return { submitRound, reopenDecision, sendAction, confirmNoDocs, importDocs };
}
