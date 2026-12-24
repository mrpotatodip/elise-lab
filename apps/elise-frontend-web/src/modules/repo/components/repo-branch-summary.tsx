import type { ReactNode } from "react";
import { Link } from "@tanstack/react-router";
import { Badge } from "#/components/ui/badge";
import { Card } from "#/components/ui/card";
import { ScanSeverityDots, ScanStatusBadge, ScanTime, type ScanStatus } from "#/modules/scan";
import type { RepoBranch } from "../schemas";

type ColumnProps = { label: string; children: ReactNode };

function Column({ label, children }: ColumnProps) {
  return (
    <section aria-label={label} className="grid grid-cols-1 content-start gap-4 p-6">
      <h2 className="text-sm font-medium text-muted-foreground">{label}</h2>
      {children}
    </section>
  );
}

function Count({ label, value }: { label: string; value: number }) {
  return (
    <p className="grid gap-1.5">
      <span className="text-[40px] font-semibold leading-none tracking-tight tabular-nums">{value}</span>
      <span className="text-sm text-muted-foreground">{label}</span>
    </p>
  );
}

function Line({ label, value }: { label: string; value: number }) {
  return (
    <li className="flex items-baseline justify-between gap-4">
      <span>{label}</span>
      <span className="font-semibold tabular-nums">{value}</span>
    </li>
  );
}

type RepoBranchSummaryProps = { open: RepoBranch["open"]; verdict: ReactNode; scans: readonly ScanStatus[] };

export function RepoBranchSummary({ open, verdict, scans }: RepoBranchSummaryProps) {
  const proven = open.total - open.needsValidation;

  return (
    <section aria-label="Summary of this branch">
      <Card className="grid overflow-hidden lg:grid-cols-3 lg:divide-x">
        {verdict}

        <Column label="What is open">
          <div className="grid grid-cols-2 gap-4">
            <Count label="Proven problems" value={proven} />
            <Count label="To check" value={open.needsValidation} />
          </div>
          {open.total === 0 ? (
            <p className="max-w-copy text-sm leading-relaxed text-muted-foreground">Nothing is open on this branch.</p>
          ) : (
            <>
              <ScanSeverityDots counts={open.severity} />
              <ul className="grid gap-3 text-sm leading-relaxed">
                <Line label="Came back after a fix" value={open.regressed} />
                <Line label="Not in the latest full scan" value={open.unchecked} />
              </ul>
            </>
          )}
        </Column>

        <Column label="Latest scans">
          {scans.length === 0 ? (
            <p className="max-w-copy text-sm leading-relaxed text-muted-foreground">No scan of this branch yet.</p>
          ) : (
            <ul className="divide-y rounded-lg border">
              {scans.slice(0, 3).map((scan) => (
                <li key={scan.scanId}>
                  <Link
                    to="/scans/$scanId"
                    params={{ scanId: scan.scanId }}
                    className="flex items-center justify-between gap-4 px-4 py-3 transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                  >
                    <span className="grid gap-0.5 text-sm">
                      <ScanTime value={scan.createdAt} />
                      <span className="text-xs text-muted-foreground">
                        {scan.commitSha ? `Commit ${scan.commitSha.slice(0, 7)}` : "Commit not read"}
                      </span>
                    </span>
                    <span className="flex flex-wrap items-center justify-end gap-2">
                      {scan.summary && scan.summary.total > 0 && (
                        <Badge variant="outline">{scan.summary.total} found</Badge>
                      )}
                      <ScanStatusBadge status={scan.status} />
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </Column>
      </Card>
    </section>
  );
}
