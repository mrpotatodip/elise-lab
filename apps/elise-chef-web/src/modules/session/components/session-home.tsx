import { SessionSuspensePastList } from "./session-suspense-past-list";

export function SessionHome() {
  return (
    <main className="mx-auto max-w-3xl px-6 py-10">
      <h1 className="text-base font-semibold">Chef</h1>
      <p className="mt-2 text-sm text-muted-foreground">
        Run /grill-with-docs-ui in Claude Code, then open the Session link it gives you.
      </p>
      <SessionSuspensePastList />
    </main>
  );
}
