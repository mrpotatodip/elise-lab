import { ArrowRight } from "lucide-react";
import { cn } from "#/lib/utils";
import type { Finding } from "../schemas";
import { FIX_STEP_KIND, scanProblemPicture, type ProblemPictureEnd, type ProblemPictureStep } from "../utils";

const GREEN_BOX = "border-status-success/25 bg-status-success-soft text-status-success";

const END_TONE = {
  harm: "border-status-danger/25 bg-status-danger-soft text-status-danger",
  unproven: "border-dashed border-border bg-muted text-muted-foreground",
  stopped: GREEN_BOX,
} as const satisfies Record<ProblemPictureEnd["tone"], string>;

const BOX = "grid min-w-0 content-start gap-1 rounded-md border px-3 py-2 text-sm";

function Arrow() {
  return <ArrowRight aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />;
}

type PictureRowProps = { steps: ProblemPictureStep[]; end: ProblemPictureEnd };

function PictureRow({ steps, end }: PictureRowProps) {
  return (
    <ol className="flex flex-wrap items-stretch gap-x-2 gap-y-3">
      {steps.map((step, index) => (
        <li key={`${step.kind}-${step.place}-${index}`} className="flex min-w-0 items-center gap-2">
          <div
            className={cn(
              BOX,
              "max-w-56",
              step.kind === FIX_STEP_KIND ? GREEN_BOX : "border-border bg-card text-foreground",
            )}
          >
            <span className="font-medium leading-snug">{step.label}</span>
            <span className="break-all font-mono text-xs text-muted-foreground">{step.place}</span>
          </div>
          <Arrow />
        </li>
      ))}
      <li className="flex min-w-0 items-center">
        <div className={cn(BOX, "max-w-64 font-medium leading-snug", END_TONE[end.tone])}>{end.text}</div>
      </li>
    </ol>
  );
}

export function ScanProblemPicture({ finding }: { finding: Finding }) {
  const picture = scanProblemPicture(finding);
  if (!picture) return null;
  return (
    <section className="grid content-start gap-2">
      <h3 className="text-xs font-medium uppercase tracking-wider text-muted-foreground">How it happens</h3>
      <PictureRow steps={picture.steps} end={picture.end} />
    </section>
  );
}

export function ScanFixPicture({ finding }: { finding: Finding }) {
  const fix = scanProblemPicture(finding)?.fix;
  if (!fix) return null;
  return (
    <section className="grid content-start gap-2">
      <h3 className="text-xs font-medium uppercase tracking-wider text-muted-foreground">Where the fix goes</h3>
      <PictureRow steps={fix.steps} end={fix.end} />
    </section>
  );
}
