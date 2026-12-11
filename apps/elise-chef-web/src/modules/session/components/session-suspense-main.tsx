import { MessageCircleQuestion, TriangleAlert } from "lucide-react";
import { Suspense } from "react";
import { Alert, AlertDescription } from "#/components/ui/alert";
import { Badge } from "#/components/ui/badge";
import { Card } from "#/components/ui/card";
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "#/components/ui/empty";
import { DecisionTree } from "#/modules/decision";
import { HelperStatus } from "#/modules/helper";
import { useSessionActions } from "../hooks/use-session-actions";
import { useSessionLine } from "../hooks/use-session-line";
import { useSuspenseSession } from "../hooks/use-session";
import { SessionDocsSetup } from "./session-docs-setup";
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
  const { reopenDecision, addTicket } = useSessionActions(sessionId);
  const open = session.rounds.find((round) => round.answers === null);
  const status = {
    working: "The agent is working…",
    waiting: session.helperId ? "The agent has finished its turn" : "The agent is waiting for you",
    disconnected: "No agent connected",
    none: "No agent is waiting",
  }[session.agent];

  return (
    <SessionFrame
      session={session}
      status={
        <Badge variant={connected ? (open ? "warning" : session.agent === "working" ? "info" : "neutral") : "outline"}>
          <output className="flex items-center gap-1.5">
            <span aria-hidden="true" className="size-1.5 rounded-full bg-current" />
            {connected ? (open ? `Your turn · Round ${open.number}` : status) : "Reconnecting…"}
          </output>
        </Badge>
      }
      docsSetup={<SessionDocsSetup sessionId={sessionId} />}
      onAddTicket={async (body) => {
        await addTicket.mutateAsync(body);
      }}
      decisions={
        <DecisionTree
          decisions={session.decisions}
          onReopen={(id) => reopenDecision.mutate(id)}
          reopening={reopenDecision.isPending}
        />
      }
    >
      {session.helperId ? <HelperStatus helperId={session.helperId} /> : null}
      {session.agentError ? (
        <Alert variant="destructive">
          <TriangleAlert />
          <AlertDescription className="whitespace-pre-wrap">
            The agent could not do the last step. {session.agentError}
          </AlertDescription>
        </Alert>
      ) : null}
      {session.answersUnconfirmed ? (
        <Alert variant="destructive">
          <TriangleAlert />
          <AlertDescription>
            Your Answers are saved, but the agent has not confirmed them. Keep going sends them again.
          </AlertDescription>
        </Alert>
      ) : null}
      {open ? (
        <SessionRoundForm key={open.number} sessionId={sessionId} round={open} />
      ) : (
        <>
          <SessionNextStep session={session} />
          {session.rounds.length === 0 ? (
            <Card>
              <Empty>
                <EmptyHeader>
                  <EmptyMedia variant="icon">
                    <MessageCircleQuestion />
                  </EmptyMedia>
                  <EmptyTitle>No Round yet</EmptyTitle>
                  <EmptyDescription>
                    The Session has not asked a Round. Its questions show up here as soon as the agent asks.
                  </EmptyDescription>
                </EmptyHeader>
              </Empty>
            </Card>
          ) : null}
        </>
      )}
    </SessionFrame>
  );
}
