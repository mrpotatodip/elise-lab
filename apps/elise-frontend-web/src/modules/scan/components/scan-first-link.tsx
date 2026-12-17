import { Link } from "@tanstack/react-router";
import { scanFirstLead } from "../utils";

export function ScanFirstLink({ scanId, verifyOnly }: { scanId: string; verifyOnly?: boolean }) {
  return (
    <>
      {scanFirstLead(verifyOnly)}{" "}
      <Link
        to="/scans/$scanId"
        params={{ scanId }}
        className="inline-flex min-h-6 items-center rounded-sm font-mono text-foreground underline underline-offset-4 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        {scanId.slice(0, 8)}
      </Link>
    </>
  );
}
