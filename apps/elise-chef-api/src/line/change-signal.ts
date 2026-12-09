export const createChangeSignal = () => {
  const waiting = new Set<() => void>();
  return {
    next: (timeoutMs: number) =>
      new Promise<void>((resolve) => {
        const wake = () => {
          clearTimeout(timer);
          waiting.delete(wake);
          resolve();
        };
        const timer = setTimeout(wake, timeoutMs);
        waiting.add(wake);
      }),
    fire: () => {
      for (const wake of waiting) wake();
    },
  };
};
