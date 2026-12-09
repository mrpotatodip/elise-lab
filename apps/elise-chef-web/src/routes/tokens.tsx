import { createFileRoute } from "@tanstack/react-router";
import { TokenSuspenseMain, tokenQueries } from "#/modules/token";

export const Route = createFileRoute("/tokens")({
  loader: ({ context }) => context.queryClient.ensureQueryData(tokenQueries.list()),
  head: () => ({ meta: [{ title: "Tokens · Chef" }] }),
  component: TokenSuspenseMain,
});
