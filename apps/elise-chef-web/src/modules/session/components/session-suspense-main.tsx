import { Suspense } from "react";
import { DecisionTree } from "#/modules/decision";
import { useHelpers } from "#/modules/helper";
import { useSessionActions } from "../hooks/use-session-actions";
import { useSessionLine } from "../hooks/use-session-line";
import { useSuspenseSession } from "../hooks/use-session";
import { SessionAside } from "./session-aside";
import { SessionColumns } from "./session-columns";
import { SessionRoundForm } from "./session-round-form";

type SessionSuspenseMainProps = { sessionId: string };

export function SessionSuspenseMain({ sessionId }: SessionSuspenseMainProps) {
  return (
    <Suspense fallback={<p className="p-8 text-sm text-muted-foreground">Loading the Session…</p>}>
      <SessionView sessionId={sessionId} />
    </Suspense>
  );
}

function SessionView({ sessionId }: SessionSuspenseMainProps) {
  const session = useSuspenseSession(sessionId);
  const connected = useSessionLine(sessionId);
  const { reopenDecision } = useSessionActions(sessionId);
  const open = session.rounds.find((round) => round.answers === null);
  const helper = useHelpers()?.find((candidate) => candidate.id === session.helperId);
  const waiting = helper && !helper.connected ? "No agent connected" : "Waiting for the agent…";

  return (
    <>
      <header className="flex items-center justify-between gap-4 border-b border-border px-6 py-3">
        <h1 className="text-base font-semibold">Chef · {session.topic}</h1>
        <output className="text-sm text-muted-foreground">
          {connected ? (open ? `Your turn · Round ${open.number}` : waiting) : "Reconnecting…"}
        </output>
      </header>
      <SessionColumns
        aside={
          <SessionAside docs={session.docs}>
            <DecisionTree
              decisions={session.decisions}
              onReopen={(id) => reopenDecision.mutate(id)}
              reopening={reopenDecision.isPending}
            />
            {reopenDecision.isError ? (
              <p role="alert" className="mt-2 text-sm text-destructive">
                {reopenDecision.error.message}
              </p>
            ) : null}
          </SessionAside>
        }
      >
        {session.agentError ? (
          <p role="alert" className="whitespace-pre-wrap text-sm text-destructive">
            The agent could not do the last step. {session.agentError}
          </p>
        ) : null}
        {open ? (
          <SessionRoundForm key={open.number} sessionId={sessionId} round={open} />
        ) : (
          <p className="py-10 text-sm text-muted-foreground">
            No open Round. The agent is thinking, or the Session has not asked one yet.
          </p>
        )}
      </SessionColumns>
    </>
  );
}
