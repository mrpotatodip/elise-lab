import { Button } from "#/components/ui/button";
import { useSessionActions } from "../hooks/use-session-actions";

type SessionDocsSetupProps = { sessionId: string };

export function SessionDocsSetup({ sessionId }: SessionDocsSetupProps) {
  const { importDocs, confirmNoDocs } = useSessionActions(sessionId);
  const failed = importDocs.error ?? confirmNoDocs.error;
  const busy = importDocs.isPending || confirmNoDocs.isPending;

  return (
    <div className="flex flex-col items-start gap-3">
      <p className="text-sm text-muted-foreground">
        This Codebase's docs are not Imported, so Chef writes no term or ADR. If it has docs, Import them. If it has
        none, say so here.
      </p>
      <div className="flex flex-wrap gap-2">
        <Button disabled={busy} onClick={() => importDocs.mutate()}>
          {importDocs.isPending ? "Importing…" : "Import docs"}
        </Button>
        <Button variant="outline" disabled={busy} onClick={() => confirmNoDocs.mutate()}>
          This Codebase has no docs
        </Button>
      </div>
      {failed ? (
        <p role="alert" className="text-sm text-destructive">
          {failed.message}
        </p>
      ) : null}
    </div>
  );
}
