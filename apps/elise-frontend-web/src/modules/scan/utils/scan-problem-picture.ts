import type { Finding } from "../schemas";

export type ProblemPictureStep = { kind: string; label: string; place: string };

export type ProblemPictureEnd = { tone: "harm" | "unproven"; text: string };

export type ProblemPicture = { steps: ProblemPictureStep[]; end: ProblemPictureEnd };

export const UNPROVEN_END_TEXT = "Not proven yet";
const HARM_FALLBACK_TEXT = "The harm happens here";

export function scanProblemPicture({ state, detail }: Finding): ProblemPicture | null {
  const path = detail?.attackPath;
  if (!path || path.length === 0) return null;
  const steps = path.map(({ kind, label, file, line }) => ({ kind, label, place: `${file}:${line}` }));
  const end: ProblemPictureEnd =
    state === "needs_validation"
      ? { tone: "unproven", text: UNPROVEN_END_TEXT }
      : { tone: "harm", text: detail?.plain?.what_happens ?? HARM_FALLBACK_TEXT };
  return { steps, end };
}
