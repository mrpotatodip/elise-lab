import { HelperStatus } from "#/modules/helper";
import { SessionNewForm } from "./session-new-form";
import { SessionSuspensePastList } from "./session-suspense-past-list";

export function SessionHome() {
  return (
    <main className="mx-auto max-w-3xl px-6 py-10">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-base font-semibold">Chef</h1>
        <HelperStatus />
      </div>
      <p className="mt-2 text-sm text-muted-foreground">
        Start a Session here, or run /grill-with-docs-ui in Claude Code and open the link it gives you.
      </p>
      <SessionNewForm />
      <SessionSuspensePastList />
    </main>
  );
}
