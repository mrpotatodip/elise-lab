import type { AttackPathKindValue } from "@repo/contracts/elise";
import { FIX_STEP_LABEL, HARM_FALLBACK_TEXT, STOPPED_END_TEXT, UNPROVEN_END_TEXT } from "../constants";
import type { Finding } from "../schemas";

export const FIX_STEP_KIND = "fix";

export type ProblemPictureStep = { kind: AttackPathKindValue | typeof FIX_STEP_KIND; label: string; place: string };

export type ProblemPictureEnd = { tone: "harm" | "unproven" | "stopped"; text: string };

export type FixPicture = { steps: ProblemPictureStep[]; end: ProblemPictureEnd };

export type ProblemPicture = { steps: ProblemPictureStep[]; end: ProblemPictureEnd; fix: FixPicture | null };

export function scanProblemPicture({ state, detail }: Finding): ProblemPicture | null {
  const path = detail?.attackPath;
  if (!path || path.length === 0) return null;
  const steps = path.map(({ kind, label, file, line }) => ({ kind, label, place: `${file}:${line}` }));
  const end: ProblemPictureEnd =
    state === "needs_validation"
      ? { tone: "unproven", text: UNPROVEN_END_TEXT }
      : { tone: "harm", text: detail?.plain?.what_happens ?? HARM_FALLBACK_TEXT };
  const fixAt = state === "needs_validation" ? -1 : path.findIndex((step) => step.fix);
  const fix: FixPicture | null =
    fixAt < 0
      ? null
      : {
          steps: steps.flatMap((step, index) =>
            index === fixAt ? [step, { kind: FIX_STEP_KIND, label: FIX_STEP_LABEL, place: step.place }] : [step],
          ),
          end: { tone: "stopped", text: STOPPED_END_TEXT },
        };
  return { steps, end, fix };
}
