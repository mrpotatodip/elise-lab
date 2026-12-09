import { Suspense } from "react";
import { Skeleton } from "#/components/ui/skeleton";
import { useSuspenseInstructions } from "../hooks/use-instructions";
import { InstructionsForm } from "./instructions-form";

export function InstructionsSuspenseMain() {
  return (
    <main className="mx-auto flex max-w-3xl flex-col gap-4 px-6 py-10">
      <h1 className="text-base font-semibold">Instructions</h1>
      <p className="text-sm text-muted-foreground">
        What Chef tells the agent. Changed grill instructions still have to say when to call export_docs, or no file is
        written.
      </p>
      <Suspense fallback={<Skeleton className="h-96" />}>
        <InstructionsView />
      </Suspense>
    </main>
  );
}

function InstructionsView() {
  return useSuspenseInstructions().map((instructions) => (
    <InstructionsForm key={`${instructions.kind} ${instructions.body}`} instructions={instructions} />
  ));
}
