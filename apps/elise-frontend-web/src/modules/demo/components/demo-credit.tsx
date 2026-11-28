import type { ReactNode } from "react";
import type { DemoApp } from "@repo/contracts/elise";
import { Badge } from "#/components/ui/badge";
import { Card } from "#/components/ui/card";

const LINK =
  "inline-flex min-h-6 items-center rounded-sm font-medium underline underline-offset-4 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

type DemoCreditProps = { app: DemoApp; status?: string; children?: ReactNode };

export function DemoCredit({ app, status, children }: DemoCreditProps) {
  return (
    <Card className="flex flex-wrap items-center justify-between gap-4 p-6">
      <div className="grid gap-2">
        <h2 className="flex flex-wrap items-center gap-2 text-[15px] font-semibold">
          <Badge variant="info">Demo</Badge>A Replay of a real scan
        </h2>
        <p className="max-w-copy text-sm leading-relaxed text-muted-foreground">
          Elise scanned{" "}
          <a href={app.url} target="_blank" rel="noreferrer" className={LINK}>
            {app.name}
          </a>{" "}
          once, earlier. No new scan runs here. {app.name} is by {app.authors}, under the{" "}
          <a href={app.licenseUrl} target="_blank" rel="noreferrer" className={LINK}>
            {app.license} licence
          </a>
          .
        </p>
        <output className="block text-sm font-medium">{status}</output>
      </div>
      <div className="flex items-center gap-2">{children}</div>
    </Card>
  );
}
