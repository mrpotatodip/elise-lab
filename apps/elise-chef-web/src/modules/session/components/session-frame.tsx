import type { ChefSession } from "@repo/contracts/chef";
import type { ReactNode } from "react";
import { SpecView } from "#/modules/spec";
import { TicketList } from "#/modules/ticket";
import { SessionAside } from "./session-aside";
import { SessionColumns } from "./session-columns";

type SessionFrameProps = {
  session: ChefSession;
  status: ReactNode;
  decisions: ReactNode;
  docsSetup?: ReactNode;
  children: ReactNode;
};

export function SessionFrame({ session, status, decisions, docsSetup, children }: SessionFrameProps) {
  return (
    <>
      <header className="flex items-center justify-between gap-4 border-b border-border px-6 py-3">
        <h1 className="text-base font-semibold">Chef · {session.topic}</h1>
        {status}
      </header>
      <SessionColumns
        aside={
          <SessionAside docs={session.docs} docsSetup={docsSetup}>
            {decisions}
          </SessionAside>
        }
      >
        {children}
        <SpecView revisions={session.specs} />
        <TicketList tickets={session.tickets} />
      </SessionColumns>
    </>
  );
}
