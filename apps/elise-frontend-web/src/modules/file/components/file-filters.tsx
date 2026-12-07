import { Suspense } from "react";
import { useSuspenseQuery } from "@tanstack/react-query";
import { Input as AgentInput } from "@ui-sdk/react/input";
import { Input } from "#/components/ui/input";
import { Label } from "#/components/ui/label";
import { Skeleton } from "#/components/ui/skeleton";
import { repoName } from "#/modules/repo";
import { repoQuery, reposQuery } from "#/lib/repo-reads";
import { ShellFilterBar } from "#/modules/shell";
import { FILE_FILTER_LABELS, FILE_LABELS, FILE_TIME_HINT } from "../constants";
import { FILE_LISTED_NAMES, type FileCount, type FilesSearch } from "../schemas";
import { FileClearButton } from "./file-clear-button";
import { FileSearchField } from "./file-search-field";
import { FileSelect } from "./file-select";
import { FileTab } from "./file-tab";
import { FileTabs } from "./file-tabs";

const ALL = "all";

type FileFiltersProps = {
  filters: FilesSearch;
  counts: readonly FileCount[] | undefined;
  showClear: boolean;
  onChange: (next: FilesSearch) => void;
};

// -----
// A tab says how many files it would show. An engine that does not
// send counts leaves the number out; a type with none is dimmed.
// -----
function FileTabCount({ count }: { count: number | undefined }) {
  if (count === undefined) return null;
  return <span className={count === 0 ? "tabular-nums opacity-50" : "tabular-nums opacity-80"}>{count}</span>;
}

type FileBranchSelectProps = {
  repoId: string;
  branch: string | undefined;
  onPick: (branch: string | undefined) => void;
};

function FileBranchSelect({ repoId, branch, onPick }: FileBranchSelectProps) {
  const { data } = useSuspenseQuery(repoQuery(repoId));
  const items = [
    { value: ALL, label: "All branches" },
    ...data.branches.map((item) => ({ value: item.name, label: item.name })),
  ];
  return (
    <FileSelect
      id="file-branch"
      value={branch ?? ALL}
      items={items}
      onValueChange={(next) => onPick(next === null || next === ALL ? undefined : next)}
      className="w-44"
    />
  );
}

export function FileFilters({ filters, counts, showClear, onChange }: FileFiltersProps) {
  const { data: repoList } = useSuspenseQuery(reposQuery());
  const repoItems = [
    { value: ALL, label: "All repositories" },
    ...repoList.repos.map((repo) => ({ value: repo.id, label: repoName(repo.url) })),
  ];
  const countOf = (name: string) => counts?.find((item) => item.name === name)?.count;
  const total = counts?.reduce((sum, item) => sum + item.count, 0);

  return (
    <ShellFilterBar className="grid">
      <FileTabs
        value={filters.name ?? ALL}
        onValueChange={(value) => {
          const next = FILE_LISTED_NAMES.find((name) => name === value);
          onChange({ ...filters, name: next });
        }}
      >
        <FileTab value={ALL}>
          All files
          <FileTabCount count={total} />
        </FileTab>
        {FILE_LISTED_NAMES.map((name) => (
          <FileTab key={name} value={name} title={FILE_LABELS[name].hint}>
            {FILE_LABELS[name].label}
            <FileTabCount count={countOf(name)} />
          </FileTab>
        ))}
      </FileTabs>
      <p className="max-w-copy text-sm leading-relaxed text-muted-foreground">
        {filters.name ? `${FILE_LABELS[filters.name].hint}. ` : ""}
        {FILE_TIME_HINT}
      </p>

      <div className="flex flex-wrap items-end gap-3">
        <div className="grid gap-1.5">
          <Label htmlFor="file-repo" className="text-xs text-muted-foreground">
            {FILE_FILTER_LABELS.repo}
          </Label>
          <FileSelect
            id="file-repo"
            value={filters.repoId ?? ALL}
            items={repoItems}
            onValueChange={(next) =>
              onChange({ ...filters, repoId: next === null || next === ALL ? undefined : next, branch: undefined })
            }
            className="w-56"
          />
        </div>

        {filters.repoId && (
          <div className="grid gap-1.5">
            <Label htmlFor="file-branch" className="text-xs text-muted-foreground">
              {FILE_FILTER_LABELS.branch}
            </Label>
            <Suspense fallback={<Skeleton className="h-9 w-44" />}>
              <FileBranchSelect
                repoId={filters.repoId}
                branch={filters.branch}
                onPick={(branch) => onChange({ ...filters, branch })}
              />
            </Suspense>
          </div>
        )}

        <div className="grid gap-1.5">
          <Label htmlFor="file-from" className="text-xs text-muted-foreground">
            {FILE_FILTER_LABELS.from}
          </Label>
          <AgentInput
            id="file-from"
            type="date"
            value={filters.from ?? ""}
            max={filters.to}
            onValueChange={(value) => onChange({ ...filters, from: value || undefined })}
            render={<Input className="w-40" />}
          />
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor="file-to" className="text-xs text-muted-foreground">
            {FILE_FILTER_LABELS.to}
          </Label>
          <AgentInput
            id="file-to"
            type="date"
            value={filters.to ?? ""}
            min={filters.from}
            onValueChange={(value) => onChange({ ...filters, to: value || undefined })}
            render={<Input className="w-40" />}
          />
        </div>

        <form
          key={filters.q ?? ""}
          className="w-full sm:w-80"
          onSubmit={(event) => {
            event.preventDefault();
            const text = String(new FormData(event.currentTarget).get("q") ?? "").trim();
            onChange({ ...filters, q: text === "" ? undefined : text });
          }}
        >
          <FileSearchField defaultValue={filters.q ?? ""} />
        </form>

        {showClear && <FileClearButton variant="ghost" size="sm" onClick={() => onChange({})} />}
      </div>
    </ShellFilterBar>
  );
}
