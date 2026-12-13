import { Fragment, type ReactNode } from "react";
import { Link, useRouterState } from "@tanstack/react-router";
import { useIsFetching, useQueryClient } from "@tanstack/react-query";
import { RefreshCw } from "lucide-react";
import { Button } from "#/components/ui/button";
import {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbList,
  BreadcrumbPage,
  BreadcrumbSeparator,
} from "#/components/ui/breadcrumb";
import { Tooltip, TooltipContent, TooltipTrigger } from "#/components/ui/tooltip";
import { useHydrated } from "#/lib/use-hydrated";
import { cn } from "#/lib/utils";

type Crumb = { label: string; to?: "/" };

const crumbs = (pathname: string): Crumb[] => {
  if (pathname.startsWith("/sessions/")) return [{ label: "Sessions", to: "/" }, { label: "Session" }];
  if (pathname.startsWith("/instructions")) return [{ label: "Instructions" }];
  if (pathname.startsWith("/tokens")) return [{ label: "Tokens" }];
  return [{ label: "Sessions" }];
};

export function ShellTopbar({ actions }: { actions?: ReactNode }) {
  const pathname = useRouterState({ select: (state) => state.location.pathname });
  const queryClient = useQueryClient();
  const fetching = useIsFetching() > 0;
  const hydrated = useHydrated();
  const trail = crumbs(pathname);

  return (
    <header className="sticky top-0 z-10 border-b bg-background/75 backdrop-blur-md">
      <div className="mx-auto flex h-14 w-full max-w-7xl items-center justify-between gap-4 px-4 sm:px-8">
        <Breadcrumb className="min-w-0">
          <BreadcrumbList className="flex-nowrap">
            {trail.map((crumb, index) => (
              <Fragment key={crumb.label}>
                {index > 0 && <BreadcrumbSeparator />}
                <BreadcrumbItem className="min-w-0">
                  {crumb.to ? (
                    <Link
                      to={crumb.to}
                      className="inline-flex min-h-6 items-center rounded-sm transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    >
                      {crumb.label}
                    </Link>
                  ) : (
                    <BreadcrumbPage className="truncate" title={crumb.label}>
                      {crumb.label}
                    </BreadcrumbPage>
                  )}
                </BreadcrumbItem>
              </Fragment>
            ))}
          </BreadcrumbList>
        </Breadcrumb>
        <div className="flex items-center gap-2">
          <Tooltip>
            <TooltipTrigger
              render={
                <Button
                  variant="outline"
                  size="sm"
                  aria-label="Refresh"
                  onClick={() => queryClient.invalidateQueries()}
                />
              }
            >
              <RefreshCw className={cn("size-3.5", hydrated && fetching && "animate-spin")} />
              <span className="hidden sm:inline">Refresh</span>
            </TooltipTrigger>
            <TooltipContent>Reload this page's data</TooltipContent>
          </Tooltip>
          {actions}
        </div>
      </div>
    </header>
  );
}
