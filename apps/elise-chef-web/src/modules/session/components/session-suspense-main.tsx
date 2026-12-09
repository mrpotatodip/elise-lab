import { Suspense } from "react";
import { DecisionTree } from "#/modules/decision";
import { useSessionActions } from "../hooks/use-session-actions";
import { useSessionLine } from "../hooks/use-session-line";
import { useSuspenseSession } from "../hooks/use-session";
import { SessionFrame } from "./session-frame";
import { SessionNextStep } from "./session-next-step";
import { SessionRoundForm } from "./session-round-form";
import { SessionViewSkeleton } from "./session-view-skeleton";

type SessionSuspenseMainProps = { sessionId: string };

export function SessionSuspenseMain({ sessionId }: SessionSuspenseMainProps) {
  return (
    <Suspense fallback={<SessionViewSkeleton />}>
      <SessionView sessionId={sessionId} />
    </Suspense>
  );
}

function SessionView({ sessionId }: SessionSuspenseMainProps) {
  const session = useSuspenseSession(sessionId);
  const connected = useSessionLine(sessionId);
  const { reopenDecision, confirmNoDocs } = useSessionActions(sessionId);
  const open = session.rounds.find((round) => round.answers === null);
  const status = {
    working: "The agent is working…",
    waiting: session.helperId ? "The agent has finished its turn" : "The agent is waiting for you",
    disconnected: "No agent connected",
    none: "No agent is waiting",
  }[session.agent];
  const failed = reopenDecision.error ?? confirmNoDocs.error;

  return (
    <SessionFrame
      session={session}
      status={
        <output className="text-sm text-muted-foreground">
          {connected ? (open ? `Your turn · Round ${open.number}` : status) : "Reconnecting…"}
        </output>
      }
      onNoDocs={() => confirmNoDocs.mutate()}
      decisions={
        <>
          <DecisionTree
            decisions={session.decisions}
            onReopen={(id) => reopenDecision.mutate(id)}
            reopening={reopenDecision.isPending}
          />
          {failed ? (
            <p role="alert" className="mt-2 text-sm text-destructive">
              {failed.message}
            </p>
          ) : null}
        </>
      }
    >
      {session.agentError ? (
        <p role="alert" className="whitespace-pre-wrap text-sm text-destructive">
          The agent could not do the last step. {session.agentError}
        </p>
      ) : null}
      {session.answersUnconfirmed ? (
        <p role="alert" className="text-sm text-destructive">
          Your Answers are saved, but the agent has not confirmed them. Keep going sends them again.
        </p>
      ) : null}
      {open ? (
        <SessionRoundForm key={open.number} sessionId={sessionId} round={open} />
      ) : (
        <>
          <SessionNextStep session={session} />
          {session.rounds.length === 0 ? (
            <p className="py-10 text-sm text-muted-foreground">The Session has not asked a Round yet.</p>
          ) : null}
        </>
      )}
    </SessionFrame>
  );
}
