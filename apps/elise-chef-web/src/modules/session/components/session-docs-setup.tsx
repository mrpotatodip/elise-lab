import { Alert, AlertDescription } from "#/components/ui/alert";
import { Button } from "#/components/ui/button";
import { Info } from "lucide-react";
import { useSessionActions } from "../hooks/use-session-actions";

type SessionDocsSetupProps = { sessionId: string };

export function SessionDocsSetup({ sessionId }: SessionDocsSetupProps) {
  const { importDocs, confirmNoDocs } = useSessionActions(sessionId);
  const busy = importDocs.isPending || confirmNoDocs.isPending;

  return (
    <div className="flex flex-col items-start gap-3">
      <Alert variant="info">
        <Info />
        <AlertDescription>
          This Codebase's docs are not Imported, so Chef writes no term or ADR. If it has docs, Import them. If it has
          none, say so here.
        </AlertDescription>
      </Alert>
      <div className="flex flex-wrap gap-2">
        <Button size="sm" disabled={busy} onClick={() => importDocs.mutate()}>
          {importDocs.isPending ? "Importing…" : "Import docs"}
        </Button>
        <Button size="sm" variant="outline" disabled={busy} onClick={() => confirmNoDocs.mutate()}>
          This Codebase has no docs
        </Button>
      </div>
    </div>
  );
}
