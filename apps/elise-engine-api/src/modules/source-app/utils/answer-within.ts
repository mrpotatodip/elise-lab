import { log } from "#/lib/log";

export const answerWithin = <T, F>(
  work: Promise<T>,
  ms: number,
  late: F,
  waitUntil: (promise: Promise<unknown>) => void,
): Promise<T | F> => {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const limit = new Promise<F>((resolve) => {
    timer = setTimeout(() => {
      waitUntil(
        work.then(
          () => undefined,
          (error) => log.warn("source app: a webhook answered early then failed", { error }),
        ),
      );
      resolve(late);
    }, ms);
  });
  return Promise.race([work, limit]).finally(() => clearTimeout(timer));
};
