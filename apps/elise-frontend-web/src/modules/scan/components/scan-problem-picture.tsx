import { ArrowRight } from "lucide-react";
import { cn } from "#/lib/utils";
import type { Finding } from "../schemas";
import { scanProblemPicture, type ProblemPictureEnd } from "../utils";

const END_TONE = {
  harm: "border-status-danger/25 bg-status-danger-soft text-status-danger",
  unproven: "border-dashed border-border bg-muted text-muted-foreground",
} as const satisfies Record<ProblemPictureEnd["tone"], string>;

const BOX = "grid min-w-0 content-start gap-1 rounded-md border px-3 py-2 text-sm";

function Arrow() {
  return <ArrowRight aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />;
}

export function ScanProblemPicture({ finding }: { finding: Finding }) {
  const picture = scanProblemPicture(finding);
  if (!picture) return null;
  return (
    <section className="grid content-start gap-2">
      <h3 className="text-xs font-medium uppercase tracking-wider text-muted-foreground">How it happens</h3>
      <ol className="flex flex-wrap items-stretch gap-x-2 gap-y-3">
        {picture.steps.map((step, index) => (
          <li key={`${step.place}-${index}`} className="flex min-w-0 items-center gap-2">
            <div className={cn(BOX, "max-w-56 border-border bg-card text-foreground")}>
              <span className="font-medium leading-snug">{step.label}</span>
              <span className="break-all font-mono text-xs text-muted-foreground">{step.place}</span>
            </div>
            <Arrow />
          </li>
        ))}
        <li className="flex min-w-0 items-center">
          <div className={cn(BOX, "max-w-64 font-medium leading-snug", END_TONE[picture.end.tone])}>
            {picture.end.text}
          </div>
        </li>
      </ol>
    </section>
  );
}
