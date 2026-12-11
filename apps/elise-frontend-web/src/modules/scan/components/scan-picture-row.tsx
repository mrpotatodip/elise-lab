import { ArrowRight } from "lucide-react";
import { cn } from "#/lib/utils";
import { HARM_END_LABEL } from "../constants";
import { FIX_STEP_KIND, type ProblemPictureEnd, type ProblemPictureStep } from "../utils";

const GREEN_BOX = "border-status-success/25 bg-status-success-soft text-status-success";

const END_TONE = {
  harm: "border-status-danger/25 bg-status-danger-soft text-status-danger",
  unproven: "border-dashed border-border bg-muted text-muted-foreground",
  stopped: GREEN_BOX,
} as const satisfies Record<ProblemPictureEnd["tone"], string>;

const BOX = "grid min-w-0 flex-1 content-start gap-1 rounded-md border px-3 py-2 text-sm";

function Arrow() {
  return <ArrowRight aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />;
}

type ScanPictureRowProps = { steps: ProblemPictureStep[]; end: ProblemPictureEnd };

export function ScanPictureRow({ steps, end }: ScanPictureRowProps) {
  const endOnOwnRow = end.tone === "harm";
  return (
    // oxlint-disable-next-line jsx-a11y/no-redundant-roles
    <ol role="list" className="grid auto-rows-fr grid-cols-[repeat(auto-fill,minmax(10rem,1fr))] gap-x-2 gap-y-3">
      {steps.map((step, index) => (
        <li key={`${step.kind}-${step.place}-${index}`} className="flex min-w-0 items-center gap-2">
          <div
            className={cn(
              BOX,
              "h-full",
              step.kind === FIX_STEP_KIND ? GREEN_BOX : "border-border bg-card text-foreground",
            )}
          >
            <span className="font-medium leading-snug">{step.label}</span>
            <span className="break-all font-mono text-xs text-muted-foreground">{step.place}</span>
          </div>
          {!endOnOwnRow || index < steps.length - 1 ? (
            <Arrow />
          ) : (
            <span aria-hidden="true" className="size-4 shrink-0" />
          )}
        </li>
      ))}
      <li className={cn("flex min-w-0 items-center gap-2", endOnOwnRow && "col-span-full")}>
        <div className={cn(BOX, "h-full font-medium leading-snug", END_TONE[end.tone])}>
          {end.tone === "harm" && <span className="text-xs uppercase tracking-wider">{HARM_END_LABEL}</span>}
          {end.text}
        </div>
        {!endOnOwnRow && <span aria-hidden="true" className="size-4 shrink-0" />}
      </li>
    </ol>
  );
}
