import { toast } from "sonner";
import { freeLimitOf } from "#/lib/engine-failure";
import { writeProblem } from "#/lib/engine-timeout";

export const toastWriteProblem = (intro: string, error: Error) => {
  if (freeLimitOf(error) === null) toast.error(writeProblem(intro, error));
};
