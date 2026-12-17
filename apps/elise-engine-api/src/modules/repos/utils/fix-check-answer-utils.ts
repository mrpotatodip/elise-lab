import type { FixCheckEntry } from "@repo/contracts/elise";
import type { FixCheckProblem, StoredFixCheckAnswer } from "@repo/db-elise/schema";
import {
  REPOS_FIX_CHECK_NO_PLACE_REASON,
  REPOS_FIX_CHECK_NOT_HANDED_REASON,
  REPOS_FIX_CHECK_NOT_REACHED_REASON,
} from "#/modules/repos/constants";

export const fixCheckAnswerOf = (
  { given }: FixCheckProblem,
  stored: StoredFixCheckAnswer | undefined,
): Pick<FixCheckEntry, "answer" | "fix" | "reason"> => {
  if (!given) return { answer: "cant_tell", reason: REPOS_FIX_CHECK_NOT_HANDED_REASON };
  if (stored === undefined) return { answer: "cant_tell", reason: REPOS_FIX_CHECK_NOT_REACHED_REASON };
  const { answer, file, line, reason } = stored;
  if (answer === "fix_seen") {
    return file === undefined || line === undefined
      ? { answer: "cant_tell", reason: REPOS_FIX_CHECK_NO_PLACE_REASON }
      : { answer, fix: { file, line } };
  }
  return { answer, reason };
};
