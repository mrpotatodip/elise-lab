import type { AddChefTicketBody, ChefSession } from "@repo/contracts/chef";
import type { ReactNode } from "react";
import { ShellPageHeader } from "#/modules/shell";
import { SpecView } from "#/modules/spec";
import { TicketList } from "#/modules/ticket";
import { SessionAside } from "./session-aside";
import { SessionColumns } from "./session-columns";

type SessionFrameProps = {
  session: ChefSession;
  status: ReactNode;
  decisions: ReactNode;
  docsSetup?: ReactNode;
  onAddTicket?: (body: AddChefTicketBody) => Promise<unknown>;
  children: ReactNode;
};

export function SessionFrame({ session, status, decisions, docsSetup, onAddTicket, children }: SessionFrameProps) {
  return (
    <>
      <ShellPageHeader title={session.topic} description={session.codebase.path}>
        {status}
      </ShellPageHeader>
      <SessionColumns
        aside={
          <SessionAside docs={session.docs} docsSetup={docsSetup}>
            {decisions}
          </SessionAside>
        }
      >
        {children}
        <SpecView revisions={session.specs} />
        <TicketList
          tickets={session.tickets}
          decisions={session.decisions}
          hasSpec={session.specs.length > 0}
          onAdd={onAddTicket}
        />
      </SessionColumns>
    </>
  );
}
