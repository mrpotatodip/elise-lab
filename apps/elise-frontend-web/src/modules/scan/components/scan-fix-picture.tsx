import type { Finding } from "../schemas";
import { scanProblemPicture } from "../utils";
import { ScanPictureRow } from "./scan-picture-row";

type ScanFixPictureProps = { finding: Finding };

export function ScanFixPicture({ finding }: ScanFixPictureProps) {
  const fix = scanProblemPicture(finding)?.fix;
  if (!fix) return null;
  return (
    <section className="grid content-start gap-2">
      <h3 className="text-xs font-medium uppercase tracking-wider text-muted-foreground">Where the fix goes</h3>
      <ScanPictureRow steps={fix.steps} end={fix.end} />
    </section>
  );
}
