import { createFileRoute } from "@tanstack/react-router";
import { SessionSuspenseMain, SessionSuspensePast, sessionQueries } from "#/modules/session";

export const Route = createFileRoute("/sessions/$sessionId")({
  validateSearch: (search): { readOnly?: boolean } => (search.readOnly === true ? { readOnly: true } : {}),
  loader: ({ context, params }) => context.queryClient.ensureQueryData(sessionQueries.one(params.sessionId)),
  head: () => ({ meta: [{ title: "Session · Chef" }] }),
  component: SessionPage,
});

function SessionPage() {
  const { sessionId } = Route.useParams();
  const { readOnly } = Route.useSearch();
  return readOnly ? <SessionSuspensePast sessionId={sessionId} /> : <SessionSuspenseMain sessionId={sessionId} />;
}
