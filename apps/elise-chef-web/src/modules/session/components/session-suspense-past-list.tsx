import { Link } from "@tanstack/react-router";
import { Suspense } from "react";
import { Skeleton } from "#/components/ui/skeleton";
import { useSuspenseSessions } from "../hooks/use-session";

export function SessionSuspensePastList() {
  return (
    <Suspense fallback={<Skeleton className="mt-8 h-32" />}>
      <PastList />
    </Suspense>
  );
}

function PastList() {
  const codebases = useSuspenseSessions();

  return codebases.map((codebase) => (
    <section key={codebase.remote} className="mt-8">
      <h2 className="text-sm font-semibold">{codebase.remote}</h2>
      <p className="text-xs text-muted-foreground">{codebase.path}</p>
      <ul className="mt-2 divide-y divide-border rounded-xl border border-border bg-card">
        {codebase.sessions.map((session) => (
          <li key={session.id}>
            <Link
              to="/sessions/$sessionId"
              params={{ sessionId: session.id }}
              search={session.openRound === null ? { readOnly: true } : {}}
              className="flex justify-between gap-4 px-4 py-2 text-sm hover:bg-accent"
            >
              <span>{session.topic}</span>
              <span className="shrink-0 text-muted-foreground">
                {session.openRound === null ? session.createdAt.slice(0, 10) : `Your turn · Round ${session.openRound}`}
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  ));
}
