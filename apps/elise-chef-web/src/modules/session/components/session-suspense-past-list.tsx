import { Link } from "@tanstack/react-router";
import { MessagesSquare } from "lucide-react";
import { Suspense } from "react";
import { Badge } from "#/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "#/components/ui/card";
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "#/components/ui/empty";
import { SkeletonCard } from "#/components/ui/skeleton";
import { useSuspenseSessions } from "../hooks/use-session";

export function SessionSuspensePastList() {
  return (
    <Suspense fallback={<SkeletonCard rows={3} rowClassName="h-10" />}>
      <PastList />
    </Suspense>
  );
}

function PastList() {
  const codebases = useSuspenseSessions();

  if (codebases.length === 0) {
    return (
      <Card>
        <Empty>
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <MessagesSquare />
            </EmptyMedia>
            <EmptyTitle>No Sessions yet</EmptyTitle>
            <EmptyDescription>Start one above, and it shows up here with the Codebase it belongs to.</EmptyDescription>
          </EmptyHeader>
        </Empty>
      </Card>
    );
  }

  return codebases.map((codebase) => (
    <Card key={codebase.remote}>
      <CardHeader>
        <CardTitle>{codebase.remote}</CardTitle>
        <CardDescription className="font-mono text-xs">{codebase.path}</CardDescription>
      </CardHeader>
      <CardContent className="overflow-hidden p-0">
        <ul className="divide-y divide-border">
          {codebase.sessions.map((session) => (
            <li key={session.id}>
              <Link
                to="/sessions/$sessionId"
                params={{ sessionId: session.id }}
                search={session.openRound === null ? { readOnly: true } : {}}
                className="flex items-center justify-between gap-4 px-5 py-3.5 text-sm transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
              >
                <span className="min-w-0 font-medium">{session.topic}</span>
                {session.openRound === null ? (
                  <span className="shrink-0 text-xs tabular-nums text-muted-foreground">
                    {session.createdAt.slice(0, 10)}
                  </span>
                ) : (
                  <Badge variant="warning" className="shrink-0">
                    Your turn · Round {session.openRound}
                  </Badge>
                )}
              </Link>
            </li>
          ))}
        </ul>
      </CardContent>
    </Card>
  ));
}
