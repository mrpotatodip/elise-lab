import { Suspense } from "react";
import { SkeletonCard } from "#/components/ui/skeleton";
import { ShellPageHeader } from "#/modules/shell";
import { useSuspenseInstructions } from "../hooks/use-instructions";
import { InstructionsForm } from "./instructions-form";

export function InstructionsSuspenseMain() {
  return (
    <>
      <ShellPageHeader
        title="Instructions"
        description="What Chef tells the agent. Changed grill instructions still have to say when to call export_docs, or no file is written."
      />
      <Suspense fallback={<SkeletonCard rows={1} rowClassName="h-56" />}>
        <InstructionsView />
      </Suspense>
    </>
  );
}

function InstructionsView() {
  return useSuspenseInstructions().map((instructions) => (
    <InstructionsForm key={`${instructions.kind} ${instructions.body}`} instructions={instructions} />
  ));
}
