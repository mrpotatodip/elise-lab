import type { WorkflowStep, WorkflowStepConfig } from "cloudflare:workers";
import { withLogScope, type LogSender } from "#/lib/log";

type StepWork<T> = () => Promise<T>;

export const loggedSteps = (step: WorkflowStep, send: LogSender | null): WorkflowStep => {
  const run = <T>(name: string, config: WorkflowStepConfig | StepWork<T>, work?: StepWork<T>) => {
    const logged = (callback: StepWork<T>) => () => withLogScope(send, null, null, callback);
    // SAFETY: `do` is (name, work) or (name, config, work), and both shapes are passed on as they came.
    const call: (...args: unknown[]) => Promise<T> = step.do.bind(step) as never;
    if (work !== undefined) return call(name, config, logged(work));
    // SAFETY: with no third argument the second one is the work.
    return call(name, logged(config as StepWork<T>));
  };
  // SAFETY: runScan calls only do and sleep, and both are here.
  const steps: WorkflowStep = { do: run, sleep: step.sleep.bind(step) } as never;
  return steps;
};
