import { createFileRoute } from "@tanstack/react-router";
import { InstructionsSuspenseMain, instructionsQueries } from "#/modules/instructions";

export const Route = createFileRoute("/instructions")({
  loader: ({ context }) => context.queryClient.ensureQueryData(instructionsQueries.list()),
  head: () => ({ meta: [{ title: "Instructions · Chef" }] }),
  component: InstructionsSuspenseMain,
});
