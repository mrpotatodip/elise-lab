import { useMemo } from "react";
import { useTable } from "@tanstack/react-table";
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "@ui-sdk/react/collapsible";
import { ChevronDown, ChevronRight } from "lucide-react";
import { CROSS_CHECK_MIN_REPOS } from "@repo/contracts/elise";
import { DataTable } from "#/components/ui/data-table";
import { dataTableFeatures } from "#/lib/data-table";
import type { Project } from "#/modules/project";
import { ScanSeverityDots } from "#/modules/scan";
import { useRepoCollapsedSections } from "../hooks/use-repo-collapsed-sections";
import type { Repo } from "../schemas";
import type { RepoSection } from "../utils";
import { readColumns, writeColumns } from "./repo-columns";
import { CrossCheckDialog, DeleteProjectDialog, RenameProjectDialog } from "./repo-project-dialogs";

type SectionTableProps = { repos: Repo[]; projects: readonly Project[]; canWrite: boolean };

export function RepoTable({ repos, projects, canWrite }: SectionTableProps) {
  const columns = useMemo(
    () => (canWrite && projects.length > 0 ? writeColumns(projects) : readColumns),
    [canWrite, projects],
  );
  const table = useTable({ features: dataTableFeatures, columns, data: repos, getRowId: (repo) => repo.id });
  return <DataTable table={table} tableProps={{ className: "min-w-[56rem] table-fixed" }} />;
}

type RepoSectionsListProps = { sections: RepoSection[]; projects: readonly Project[]; canWrite: boolean };

export function RepoSectionsList({ sections, projects, canWrite }: RepoSectionsListProps) {
  const { collapsed, toggle } = useRepoCollapsedSections();

  return (
    <div className="divide-y">
      {sections.map((section) => {
        const folded = collapsed.includes(section.key);
        return (
          <Collapsible
            key={section.key}
            open={!folded}
            onOpenChange={() => toggle(section.key)}
            render={<section aria-label={section.name} />}
          >
            <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2 bg-muted/40 px-5 py-3">
              <CollapsibleTrigger className="inline-flex min-h-8 items-center gap-2 rounded-sm text-left font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                {folded ? (
                  <ChevronRight aria-hidden="true" className="size-4" />
                ) : (
                  <ChevronDown aria-hidden="true" className="size-4" />
                )}
                {section.name}
                <span className="text-xs font-normal tabular-nums text-muted-foreground">
                  {section.repos.length} {section.repos.length === 1 ? "repository" : "repositories"}
                </span>
              </CollapsibleTrigger>
              <div className="flex flex-wrap items-center gap-x-6 gap-y-2 text-sm">
                {section.totals.total > 0 && (
                  <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
                    <span className="font-medium tabular-nums">{section.totals.total} open</span>
                    <ScanSeverityDots counts={section.totals.severity} />
                  </span>
                )}
                {section.project && section.repos.length >= CROSS_CHECK_MIN_REPOS && (
                  <CrossCheckDialog project={section.project} repoCount={section.repos.length} />
                )}
                {canWrite && section.project && (
                  <span className="flex items-center gap-1">
                    <RenameProjectDialog project={section.project} />
                    <DeleteProjectDialog project={section.project} />
                  </span>
                )}
              </div>
            </div>
            <CollapsiblePanel keepMounted>
              {section.repos.length === 0 ? (
                <p className="px-5 py-6 text-sm text-muted-foreground">No repositories yet.</p>
              ) : (
                <RepoTable repos={section.repos} projects={projects} canWrite={canWrite} />
              )}
            </CollapsiblePanel>
          </Collapsible>
        );
      })}
    </div>
  );
}
