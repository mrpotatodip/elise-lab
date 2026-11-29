export const withTimeLimit = async <A>(
  call: string,
  limitMs: number,
  run: (signal: AbortSignal) => Promise<A>,
): Promise<A> => {
  try {
    return await run(AbortSignal.timeout(limitMs));
  } catch (cause) {
    if (cause instanceof Error && cause.name === "TimeoutError") {
      throw new Error(`${call} timed out after ${limitMs} ms`, { cause });
    }
    throw cause;
  }
};
