import type {
  AddChefTicketBody,
  ChefActionBody,
  StartChefSessionBody,
  SubmitChefRoundBody,
} from "@repo/contracts/chef";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { toastFailure } from "#/lib/toast-failure";
import {
  addTicketFn,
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
    onError: toastFailure,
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
    onError: toastFailure,
  });
  const reopenDecision = useMutation({
    mutationFn: (id: string) => reopenDecisionFn({ data: { sessionId, body: { id } } }),
    onSettled,
    onError: toastFailure,
  });
  const sendAction = useMutation({
    mutationFn: (body: ChefActionBody) => sendActionFn({ data: { sessionId, body } }),
    onSettled,
    onError: toastFailure,
  });
  const confirmNoDocs = useMutation({
    mutationFn: () => confirmNoDocsFn({ data: { sessionId } }),
    onSettled,
    onError: toastFailure,
  });
  const importDocs = useMutation({
    mutationFn: () => importDocsFn({ data: { sessionId } }),
    onSettled,
    onError: toastFailure,
  });
  const addTicket = useMutation({
    mutationFn: (body: AddChefTicketBody) => addTicketFn({ data: { sessionId, body } }),
    onSettled,
    onError: toastFailure,
  });
  return { submitRound, reopenDecision, sendAction, confirmNoDocs, importDocs, addTicket };
}
