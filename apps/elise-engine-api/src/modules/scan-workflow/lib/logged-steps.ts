import type { WorkflowStep, WorkflowStepConfig } from "cloudflare:workers";
import { withLogScope, type LogSender } from "#/lib/log";

export const loggedSteps = (step: WorkflowStep, send: LogSender | null): Pick<WorkflowStep, "do" | "sleep"> => {
  const run = <T>(name: string, config: WorkflowStepConfig | (() => Promise<T>), work?: () => Promise<T>) => {
    const logged = (callback: () => Promise<T>) => () => withLogScope(send, null, null, callback);
    // SAFETY: `do` is (name, work) or (name, config, work), and both shapes are passed on as they came.
    const stub: { do: (...args: unknown[]) => Promise<T> } = step as never;
    if (work !== undefined) return stub.do(name, config, logged(work));
    // SAFETY: with no third argument the second one is the work.
    return stub.do(name, logged(config as () => Promise<T>));
  };
  // SAFETY: `run` takes both shapes of `do`, which TypeScript cannot say for an overload.
  const logged = run as WorkflowStep["do"];
  return { do: logged, sleep: (name, duration) => step.sleep(name, duration) };
};
