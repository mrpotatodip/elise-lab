import { Link } from "@tanstack/react-router";
import { Suspense } from "react";
import { DecisionTree } from "#/modules/decision";
import { SpecView } from "#/modules/spec";
import { TicketList } from "#/modules/ticket";
import { useSuspenseSession } from "../hooks/use-session";
import { SessionAside } from "./session-aside";
import { SessionColumns } from "./session-columns";
import { SessionRoundRecord } from "./session-round-record";

type SessionSuspensePastProps = { sessionId: string };

export function SessionSuspensePast({ sessionId }: SessionSuspensePastProps) {
  return (
    <Suspense fallback={<p className="p-8 text-sm text-muted-foreground">Loading the Session…</p>}>
      <PastView sessionId={sessionId} />
    </Suspense>
  );
}

function PastView({ sessionId }: SessionSuspensePastProps) {
  const session = useSuspenseSession(sessionId);

  return (
    <>
      <header className="flex items-center justify-between gap-4 border-b border-border px-6 py-3">
        <h1 className="text-base font-semibold">Chef · {session.topic}</h1>
        <p className="text-sm text-muted-foreground">
          Read only ·{" "}
          <Link to="/sessions/$sessionId" params={{ sessionId }} className="underline">
            Continue this Session
          </Link>
        </p>
      </header>
      <SessionColumns
        aside={
          <SessionAside docs={session.docs}>
            <DecisionTree decisions={session.decisions} />
          </SessionAside>
        }
      >
        {session.rounds.length === 0 ? (
          <p className="text-sm text-muted-foreground">This Session has not asked a Round.</p>
        ) : (
          session.rounds.map((round) => <SessionRoundRecord key={round.number} round={round} />)
        )}
        <SpecView revisions={session.specs} />
        <TicketList tickets={session.tickets} />
      </SessionColumns>
    </>
  );
}
