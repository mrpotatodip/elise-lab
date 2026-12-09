import type { CreateChefTokenBody } from "@repo/contracts/chef";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { createTokenFn, revokeTokenFn } from "../api/token-fns";
import { tokenKeys } from "./token-queries";

export function useTokenActions() {
  const queryClient = useQueryClient();
  const onSettled = () => queryClient.invalidateQueries({ queryKey: tokenKeys.all });
  const createToken = useMutation({
    mutationFn: (body: CreateChefTokenBody) => createTokenFn({ data: body }),
    onSettled,
  });
  const revokeToken = useMutation({
    mutationFn: (tokenId: string) => revokeTokenFn({ data: { tokenId } }),
    onSettled,
  });
  return { createToken, revokeToken };
}
