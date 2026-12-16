import type { FixCheckEntry } from "@repo/contracts/elise";
import type { FixCheckProblem, StoredFixCheckAnswer } from "@repo/db-elise/schema";

export const fixCheckAnswerOf = (
  { given }: FixCheckProblem,
  stored: StoredFixCheckAnswer | undefined,
): Pick<FixCheckEntry, "answer" | "fix" | "reason"> => {
  if (!given) return { answer: "cant_tell", reason: "not handed to the Scan" };
  if (stored === undefined) return { answer: "cant_tell", reason: "not reached" };
  const { answer, file, line, reason } = stored;
  if (answer === "fix_seen") {
    return file === undefined || line === undefined
      ? { answer: "cant_tell", reason: "the answer named no file and line" }
      : { answer, fix: { file, line } };
  }
  return { answer, reason };
};
