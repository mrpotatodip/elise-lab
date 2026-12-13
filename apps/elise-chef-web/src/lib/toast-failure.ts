import { toast } from "sonner";
import { failureTextOf } from "./failure-text";

export const toastFailure = (error: Error) => toast.error(failureTextOf(error));
