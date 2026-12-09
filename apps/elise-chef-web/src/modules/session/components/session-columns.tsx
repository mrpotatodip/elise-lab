import type { ReactNode } from "react";

type SessionColumnsProps = { children: ReactNode; aside: ReactNode };

export function SessionColumns({ children, aside }: SessionColumnsProps) {
  return (
    <div className="mx-auto flex max-w-6xl flex-col gap-6 px-6 py-6 lg:flex-row lg:items-start">
      <main className="flex min-w-0 flex-1 flex-col gap-4">{children}</main>
      <aside className="lg:w-80 lg:shrink-0">{aside}</aside>
    </div>
  );
}
