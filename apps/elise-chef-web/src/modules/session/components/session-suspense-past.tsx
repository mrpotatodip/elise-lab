import { Link } from "@tanstack/react-router";
import { MessageCircleQuestion } from "lucide-react";
import { Suspense } from "react";
import { Badge } from "#/components/ui/badge";
import { buttonVariants } from "#/components/ui/button";
import { Card } from "#/components/ui/card";
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "#/components/ui/empty";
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
        <>
          <Badge variant="neutral">Read only</Badge>
          <Link
            to="/sessions/$sessionId"
            params={{ sessionId }}
            className={buttonVariants({ variant: "outline", size: "sm" })}
          >
            Continue this Session
          </Link>
        </>
      }
      decisions={<DecisionTree decisions={session.decisions} />}
    >
      {session.rounds.length === 0 ? (
        <Card>
          <Empty>
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <MessageCircleQuestion />
              </EmptyMedia>
              <EmptyTitle>No Round</EmptyTitle>
              <EmptyDescription>This Session has not asked a Round.</EmptyDescription>
            </EmptyHeader>
          </Empty>
        </Card>
      ) : (
        session.rounds.map((round) => <SessionRoundRecord key={round.number} round={round} />)
      )}
    </SessionFrame>
  );
}
