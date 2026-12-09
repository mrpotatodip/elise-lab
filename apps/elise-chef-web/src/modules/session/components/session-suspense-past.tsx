import { Link } from "@tanstack/react-router";
import { Suspense } from "react";
import { DecisionTree } from "#/modules/decision";
import { useSuspenseSession } from "../hooks/use-session";
import { SessionFrame } from "./session-frame";
import { SessionRoundRecord } from "./session-round-record";
import { SessionViewSkeleton } from "./session-view-skeleton";

type SessionSuspensePastProps = { sessionId: string };

export function SessionSuspensePast({ sessionId }: SessionSuspensePastProps) {
  return (
    <Suspense fallback={<SessionViewSkeleton />}>
      <PastView sessionId={sessionId} />
    </Suspense>
  );
}

function PastView({ sessionId }: SessionSuspensePastProps) {
  const session = useSuspenseSession(sessionId);

  return (
    <SessionFrame
      session={session}
      status={
        <p className="text-sm text-muted-foreground">
          Read only ·{" "}
          <Link to="/sessions/$sessionId" params={{ sessionId }} className="underline">
            Continue this Session
          </Link>
        </p>
      }
      decisions={<DecisionTree decisions={session.decisions} />}
    >
      {session.rounds.length === 0 ? (
        <p className="text-sm text-muted-foreground">This Session has not asked a Round.</p>
      ) : (
        session.rounds.map((round) => <SessionRoundRecord key={round.number} round={round} />)
      )}
    </SessionFrame>
  );
}
