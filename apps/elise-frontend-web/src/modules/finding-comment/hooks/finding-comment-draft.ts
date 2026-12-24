import { useQueryClient } from "@tanstack/react-query";

const DRAFT_ROOT = ["finding-comment-draft"] as const;

export function useFindingCommentDraft(repo: string, fingerprint: string) {
  const queryClient = useQueryClient();
  const draftKey = [...DRAFT_ROOT, repo, fingerprint];
  return {
    read: () => queryClient.getQueryData<string>(draftKey) ?? "",
    write: (body: string) => {
      queryClient.setQueryDefaults(DRAFT_ROOT, { gcTime: Number.POSITIVE_INFINITY });
      queryClient.setQueryData<string>(draftKey, body);
    },
  };
}
