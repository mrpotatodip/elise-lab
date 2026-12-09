import { createFileRoute } from "@tanstack/react-router";
import { SessionSuspenseMain, sessionQueries } from "#/modules/session";

export const Route = createFileRoute("/sessions/$sessionId")({
  loader: ({ context, params }) => context.queryClient.ensureQueryData(sessionQueries.one(params.sessionId)),
  component: SessionPage,
});

function SessionPage() {
  const { sessionId } = Route.useParams();
  return <SessionSuspenseMain sessionId={sessionId} />;
}
