import { useTable } from "@tanstack/react-table";
import { Button } from "#/components/ui/button";
import { DataTable } from "#/components/ui/data-table";
import { dataTableFeatures } from "#/lib/data-table";
import { cn } from "#/lib/utils";
import type { repoFindingColumns, RepoFindingRow } from "./repo-finding-columns";

type RepoFindingListProps = {
  title: string;
  note: string;
  empty: string;
  count: number;
  columns: typeof repoFindingColumns;
  rows: RepoFindingRow[];
};

export function RepoFindingList({ title, note, empty, count, columns, rows }: RepoFindingListProps) {
  const table = useTable({
    features: dataTableFeatures,
    columns,
    data: rows,
    getRowId: (row) => row.finding.id,
  });
  const tickable = rows.filter((row) => row.onTick);
  const allTicked = tickable.every((row) => row.ticked);

  return (
    <section aria-label={title} className="border-t">
      <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2 bg-muted px-6 py-3">
        <div className="grid gap-1">
          <h3 className="text-sm font-semibold">
            {title} <span className="font-normal tabular-nums text-muted-foreground">({count})</span>
          </h3>
          <p className="text-sm leading-relaxed text-muted-foreground">{note}</p>
        </div>
        {tickable.length > 0 && (
          <Button
            variant="ghost"
            size="sm"
            aria-label={`${allTicked ? "Clear selection" : "Select all"} in ${title}`}
            onClick={() => {
              for (const row of tickable) row.onTick?.(!allTicked);
            }}
          >
            {allTicked ? "Clear selection" : "Select all"}
          </Button>
        )}
      </div>
      {rows.length === 0 ? (
        <p className="px-6 py-4 text-sm text-muted-foreground">{empty}</p>
      ) : (
        <DataTable
          table={table}
          tableProps={{ className: "min-w-[56rem] table-fixed" }}
          rowProps={(row) => ({
            className: cn("relative", (row.original.selected || row.original.ticked) && "bg-accent"),
          })}
        />
      )}
    </section>
  );
}
