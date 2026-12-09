import { createFileRoute } from "@tanstack/react-router";
import { SessionHome, sessionQueries } from "#/modules/session";

export const Route = createFileRoute("/")({
  loader: ({ context }) => context.queryClient.ensureQueryData(sessionQueries.list()),
  head: () => ({ meta: [{ title: "Sessions · Chef" }] }),
  component: SessionHome,
});
