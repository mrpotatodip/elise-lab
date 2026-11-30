import { CircleAlert } from "lucide-react";
import { Badge } from "#/components/ui/badge";
import type { ScanStatus } from "../schemas";
import { scanPartialNote, scanProfileNote } from "../utils";

export function ScanProfileBadge({
  scan,
}: {
  scan: Pick<ScanStatus, "status" | "profile" | "profileMet" | "partial">;
}) {
  const note =
    scan.status === "succeeded" ? (scanProfileNote(scan.profile, scan.profileMet) ?? scanPartialNote(scan)) : null;
  if (!note) return null;

  return (
    <Badge variant="warning" title={`${note.title} ${note.detail}`}>
      <CircleAlert aria-hidden="true" className="size-3" />
      {note.badge}
    </Badge>
  );
}
