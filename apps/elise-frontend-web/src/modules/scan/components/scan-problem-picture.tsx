import type { Finding } from "../schemas";
import { scanProblemPicture } from "../utils";
import { ScanPictureRow } from "./scan-picture-row";

type ScanProblemPictureProps = { finding: Finding };

export function ScanProblemPicture({ finding }: ScanProblemPictureProps) {
  const picture = scanProblemPicture(finding);
  if (!picture) return null;
  return (
    <section className="grid content-start gap-2">
      <h3 className="text-xs font-medium uppercase tracking-wider text-muted-foreground">How it happens</h3>
      <ScanPictureRow steps={picture.steps} end={picture.end} />
    </section>
  );
}
