import { Suspense, useDeferredValue, useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { useNavigate, useSearch } from "@tanstack/react-router";
import { useTable } from "@tanstack/react-table";
import { FileText, Search } from "lucide-react";
import { Button } from "#/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "#/components/ui/card";
import { DataTable } from "#/components/ui/data-table";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "#/components/ui/empty";
import { dataTableColumns, dataTableFeatures } from "#/lib/data-table";
import { cn } from "#/lib/utils";
import { repoName } from "#/modules/repo";
import { ScanRepoLink, ScanStatusBadge, ScanTime, scanBytes } from "#/modules/scan";
import { ShellListCount } from "#/modules/shell";
import { fetchFiles } from "../api";
import { FILE_LABELS } from "../constants";
import { useSuspenseFiles } from "../hooks";
import type { FileEntry, FilesSearch } from "../schemas";
import { hasFilters } from "../utils";
import { FileClearButton } from "./file-clear-button";
import { FileDownloadButton } from "./file-download-button";
import { FileFilters } from "./file-filters";
import { FileListSkeleton } from "./file-list-skeleton";
import { FileListSummary } from "./file-list-summary";

type FileListViewProps = {
  filters: FilesSearch;
  listed: FilesSearch;
  onChange: (next: FilesSearch) => void;
};

type FileRowsProps = Omit<FileListViewProps, "filters"> & {
  data: Awaited<ReturnType<typeof fetchFiles>>;
  reloading: boolean;
};

const rowKey = (file: FileEntry) => `${file.scanId}/${file.name}`;

// -----
// The button's accessible name says which file it fetches, so the
// rows of one repository can be told apart. The time is UTC, the
// same on the server and in the browser.
// -----
const downloadLabel = (file: FileEntry) =>
  `${FILE_LABELS[file.name].label} of ${repoName(file.repo)} on ${file.branch ?? "the default branch"}, saved ${file.createdAt.slice(0, 19).replace("T", " ")} UTC, scan ${file.scanId.slice(-6)}`;

const column = dataTableColumns<FileEntry>();

const columns = column.columns([
  column.display({
    id: "file",
    header: "File",
    meta: { head: "whitespace-nowrap px-3 sm:px-5", cell: "whitespace-nowrap px-3 sm:px-5" },
    cell: ({ row }) => (
      <>
        <span className="block font-medium">{FILE_LABELS[row.original.name].label}</span>
        <span className="block text-xs text-muted-foreground">{row.original.name}</span>
      </>
    ),
  }),
  column.display({
    id: "repository",
    header: "Repository",
    meta: { head: "whitespace-nowrap px-3 sm:px-5", cell: "min-w-36 max-w-[18rem] px-3 sm:min-w-44 sm:px-5" },
    cell: ({ row }) => (
      <>
        <ScanRepoLink scanId={row.original.scanId} repo={row.original.repo} />
        <span className="mt-0.5 block text-xs text-muted-foreground md:hidden">
          {row.original.branch ?? "Default branch"} · <ScanTime value={row.original.createdAt} utc /> UTC
        </span>
      </>
    ),
  }),
  column.display({
    id: "branch",
    header: "Branch",
    meta: {
      head: "hidden whitespace-nowrap md:table-cell",
      cell: "hidden min-w-24 break-words text-muted-foreground md:table-cell",
    },
    cell: ({ row }) => row.original.branch ?? "Default branch",
  }),
  column.display({
    id: "status",
    header: "Scan status",
    meta: { head: "hidden whitespace-nowrap lg:table-cell", cell: "hidden whitespace-nowrap lg:table-cell" },
    cell: ({ row }) => <ScanStatusBadge status={row.original.status} />,
  }),
  column.display({
    id: "size",
    header: "Size",
    meta: {
      head: "hidden whitespace-nowrap text-right lg:table-cell",
      cell: "hidden whitespace-nowrap text-right tabular-nums text-muted-foreground lg:table-cell",
    },
    cell: ({ row }) => scanBytes(row.original.sizeBytes),
  }),
  column.display({
    id: "saved",
    header: "Saved (UTC)",
    meta: { head: "hidden whitespace-nowrap md:table-cell", cell: "hidden whitespace-nowrap md:table-cell" },
    cell: ({ row }) => <ScanTime value={row.original.createdAt} utc />,
  }),
  column.display({
    id: "download",
    header: () => <span className="sr-only">Download</span>,
    meta: { head: "px-3 text-right sm:px-5", cell: "whitespace-nowrap px-3 text-right sm:px-5" },
    cell: ({ row }) => (
      <FileDownloadButton
        scanId={row.original.scanId}
        name={row.original.name}
        description={downloadLabel(row.original)}
      />
    ),
  }),
]);

type OlderPages = { files: readonly FileEntry[]; cursor: string | null };

function FileRows({ data, listed, reloading, onChange }: FileRowsProps) {
  const [pages, setPages] = useState<OlderPages | undefined>(undefined);
  const loadMore = useMutation({
    mutationFn: (cursor: string) => fetchFiles({ data: { filters: listed, cursor } }),
    onSuccess: (page) => {
      setPages((prev) => ({ files: [...(prev?.files ?? []), ...page.files], cursor: page.nextCursor }));
    },
  });

  const nextCursor = pages === undefined ? data.nextCursor : pages.cursor;
  const firstKeys = new Set(data.files.map(rowKey));
  const files = [...data.files, ...(pages?.files ?? []).filter((file) => !firstKeys.has(rowKey(file)))];
  const table = useTable({ features: dataTableFeatures, columns, data: files, getRowId: rowKey });
  const filtered = hasFilters(listed);

  return (
    <>
      <div aria-busy={reloading} className={cn("transition-opacity", reloading && "opacity-60")}>
        {files.length === 0 ? (
          <Empty className="py-14">
            <EmptyHeader>
              <EmptyMedia variant="icon">{filtered ? <Search /> : <FileText />}</EmptyMedia>
              <EmptyTitle>{filtered ? "No files match" : "No files yet"}</EmptyTitle>
              <EmptyDescription>
                {filtered
                  ? "Try another repository, file type or date range, or clear the filters."
                  : "The reports of your scans show up here once a scan saves them."}
              </EmptyDescription>
            </EmptyHeader>
            {filtered && (
              <EmptyContent>
                <FileClearButton variant="outline" onClick={() => onChange({})} />
              </EmptyContent>
            )}
          </Empty>
        ) : (
          <DataTable table={table} />
        )}
      </div>
      {nextCursor && (
        <div className="flex flex-col items-center gap-2 border-t p-4">
          {loadMore.isError && (
            <p role="alert" className="text-xs text-status-danger">
              We could not load more files. Try again.
            </p>
          )}
          <Button variant="outline" size="sm" disabled={loadMore.isPending} onClick={() => loadMore.mutate(nextCursor)}>
            {loadMore.isPending ? "Loading" : "Load more files"}
          </Button>
        </div>
      )}
    </>
  );
}

function FileListView({ filters, listed, onChange }: FileListViewProps) {
  const { data } = useSuspenseFiles(listed);
  const reloading = filters !== listed;
  const dim = cn("transition-opacity", reloading && "opacity-60");
  const counted = data.counts
    ?.filter((entry) => listed.name === undefined || entry.name === listed.name)
    .reduce((sum, entry) => sum + entry.count, 0);
  const emptyDrawsClear = data.files.length === 0 && hasFilters(listed);

  return (
    <>
      <div aria-busy={reloading} className={dim}>
        <FileListSummary files={data.files} counts={data.counts} more={Boolean(data.nextCursor)} />
      </div>
      <Card>
        <CardHeader className="flex-row items-center justify-between">
          <div className="grid gap-1.5">
            <CardTitle>All files</CardTitle>
            <p className="max-w-copy text-sm leading-relaxed text-muted-foreground">
              Reports and finding lists saved by each scan. Filter by type, repository or date.
            </p>
          </div>
          <div aria-busy={reloading} className={dim}>
            <ShellListCount
              shown={data.files.length}
              total={Math.max(counted ?? 0, data.files.length)}
              more={counted === undefined && Boolean(data.nextCursor)}
              noun="file"
              plural="files"
            />
          </div>
        </CardHeader>
        <CardContent className="overflow-hidden p-0">
          <FileFilters
            filters={filters}
            counts={data.counts}
            showClear={hasFilters(filters) && !emptyDrawsClear}
            onChange={onChange}
          />
          <FileRows
            key={JSON.stringify(listed)}
            data={data}
            listed={listed}
            reloading={reloading}
            onChange={onChange}
          />
        </CardContent>
      </Card>
    </>
  );
}

export function FileList() {
  const filters = useSearch({ from: "/_app/files" });
  const navigate = useNavigate({ from: "/files" });

  const listed = useDeferredValue(filters);

  return (
    <Suspense fallback={<FileListSkeleton />}>
      <FileListView
        filters={filters}
        listed={listed}
        onChange={(next) => void navigate({ search: next, replace: true })}
      />
    </Suspense>
  );
}
