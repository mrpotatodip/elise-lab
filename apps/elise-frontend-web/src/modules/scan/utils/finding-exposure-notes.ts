import type { FindingDetail } from "../schemas";

type Exposure = Pick<FindingDetail, "needsLogin" | "estimatedSeverity" | "missingRepo">;

export const findingExposureNotes = ({ needsLogin, estimatedSeverity, missingRepo }: Exposure): string[] => [
  ...(needsLogin === false ? ["Needs no login: anyone can reach it."] : []),
  ...(needsLogin === true ? ["Needs a login."] : []),
  ...(estimatedSeverity
    ? [`Likely severity: ${estimatedSeverity}. This is an estimate, and the Verdict ignores it.`]
    : []),
  ...(missingRepo
    ? [
        `The server code looks to be in ${missingRepo.name}, named at ${missingRepo.file}:${missingRepo.line}: ${missingRepo.quote}`,
      ]
    : []),
];
