import type { ChefInstructionsKindValue } from "@repo/contracts/chef";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { toastFailure } from "#/lib/toast-failure";
import { resetInstructionsFn, saveInstructionsFn } from "../api/instructions-fns";
import { instructionsKeys } from "./instructions-queries";

export function useInstructionsActions(kind: ChefInstructionsKindValue) {
  const queryClient = useQueryClient();
  const onSettled = () => queryClient.invalidateQueries({ queryKey: instructionsKeys.all });
  const saveInstructions = useMutation({
    mutationFn: (body: string) => saveInstructionsFn({ data: { kind, body: { body } } }),
    onSettled,
    onError: toastFailure,
  });
  const resetInstructions = useMutation({
    mutationFn: () => resetInstructionsFn({ data: { kind } }),
    onSettled,
    onError: toastFailure,
  });
  return { saveInstructions, resetInstructions };
}
