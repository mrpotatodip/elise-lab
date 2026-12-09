import { HelperStatus } from "#/modules/helper";
import { ShellPageHeader } from "#/modules/shell";
import { SessionNewForm } from "./session-new-form";
import { SessionSuspensePastList } from "./session-suspense-past-list";

export function SessionHome() {
  return (
    <>
      <ShellPageHeader
        title="Sessions"
        description="Start a Session here, or run /grill-with-docs-ui in Claude Code and open the link it gives you."
      >
        <HelperStatus />
      </ShellPageHeader>
      <SessionNewForm />
      <SessionSuspensePastList />
    </>
  );
}
