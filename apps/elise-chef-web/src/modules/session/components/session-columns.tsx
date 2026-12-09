import type { ReactNode } from "react";

type SessionColumnsProps = { children: ReactNode; aside: ReactNode };

export function SessionColumns({ children, aside }: SessionColumnsProps) {
  return (
    <div className="grid gap-8 lg:grid-cols-[minmax(0,1fr)_20rem] lg:items-start">
      <div className="flex min-w-0 flex-col gap-8">{children}</div>
      <aside className="min-w-0 lg:sticky lg:top-20">{aside}</aside>
    </div>
  );
}
