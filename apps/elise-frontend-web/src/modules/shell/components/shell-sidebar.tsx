import { Link, useRouterState } from "@tanstack/react-router";
import {
  Bot,
  ChevronUp,
  ClipboardCheck,
  CreditCard,
  FileText,
  FolderGit2,
  GitBranch,
  LayoutDashboard,
  ListChecks,
  PanelLeftClose,
  PanelLeftOpen,
  Radio,
  ScanSearch,
  ShieldCheck,
  Sparkles,
  Users,
} from "lucide-react";
import { Avatar, AvatarFallback } from "#/components/ui/avatar";
import { Badge } from "#/components/ui/badge";
import { Button } from "#/components/ui/button";
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "#/components/ui/collapsible";
import { Tooltip, TooltipContent, TooltipTrigger } from "#/components/ui/tooltip";
import { AuthSignOutButton } from "#/modules/auth";
import { cn } from "#/lib/utils";
import { ShellBrand } from "./shell-brand";
import { useSidebarSectionOpen } from "../hooks";
import {
  NAV_ACTIVE as ACTIVE,
  NAV_CHEVRON as CHEVRON,
  NAV_ICON as ICON,
  NAV_ROW as ROW,
  NAV_TOGGLE as TOGGLE,
  NavHint as Hint,
} from "./shell-nav";
import { ShellRepoTree } from "./shell-repo-tree";
import { ShellTeamTree } from "./shell-team-tree";
import { ShellThemeSwitch } from "./shell-theme-switch";

const QUIET_ACTIVE = { className: "text-foreground" };
const SECTION_LABEL = "px-3 pb-0.5 pt-1.5 text-xs text-muted-foreground/80";

export type ShellRepo = {
  id: string;
  owner: string;
  name: string;
  status: "queued" | "running" | "succeeded" | "failed" | "stopped";
  isPrivate?: boolean;
};

type ShellSidebarProps = {
  accountName: string;
  userName?: string;
  email: string;
  scanCount: number;
  scansMore?: boolean;
  running: number;
  repos: readonly ShellRepo[];
  repoCount: number;
  showTeam: boolean;
  memberCount: number | null;
  groupCount: number | null;
  showRunners: boolean;
  showPlan: boolean;
  showSignals: boolean;
  showSourceApp: boolean;
  runnersPaired: number;
  runnersRunning: number;
  showDashboard: boolean;
  showGettingStarted: boolean;
  onReopenGettingStarted: () => void;
  collapsed: boolean;
  canToggle: boolean;
  onToggle: () => void;
};

const initials = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase())
    .join("");

const showCurrentItem = (marker: HTMLElement | null) => {
  const current = marker?.parentElement?.querySelectorAll('nav [aria-current="page"]') ?? [];
  Array.from(current).at(-1)?.scrollIntoView({ block: "nearest" });
};

export function ShellSidebar({
  accountName,
  userName,
  email,
  scanCount,
  scansMore = false,
  running,
  repos,
  repoCount,
  showTeam,
  memberCount,
  groupCount,
  showRunners,
  showPlan,
  showSignals,
  showSourceApp,
  runnersPaired,
  runnersRunning,
  showDashboard,
  showGettingStarted,
  onReopenGettingStarted,
  collapsed,
  canToggle,
  onToggle,
}: ShellSidebarProps) {
  const { open: reposOpen, setOpen: setReposOpen } = useSidebarSectionOpen("repos");
  const { open: teamOpen, setOpen: setTeamOpen } = useSidebarSectionOpen("team");
  const showWorkspace = showRunners || showTeam || showSignals || showSourceApp;
  const scansLabel = running > 0 ? `Scans, ${running} in progress` : "Scans";
  const runnersMark = runnersPaired === 0 ? null : runnersRunning > 0 ? "bg-mark-success" : "bg-mark-warning";
  const runnersLabel =
    runnersPaired === 0
      ? "Runners"
      : runnersRunning > 0
        ? `Runners, ${runnersRunning} running`
        : "Runners, none running";
  const hasRepoChildren = repoCount >= 2;
  const empty = scanCount === 0;
  const personName = userName || accountName;
  const personDetail = userName ? accountName : email;
  const pathname = useRouterState({ select: (state) => state.location.pathname });

  return (
    <aside
      className={cn(
        "sticky top-0 flex h-svh flex-col gap-6 overflow-hidden border-r bg-sidebar pb-4 pt-6",
        collapsed ? "px-2.5" : "px-3",
      )}
    >
      <div className={cn("flex items-center", collapsed ? "flex-col gap-3" : "justify-between pl-2 pr-1")}>
        <Link
          to={showDashboard ? "/overview" : "/summary"}
          aria-label={collapsed ? "Elise home" : undefined}
          className="min-h-6 rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          {collapsed ? <span className="text-base font-semibold tracking-tight">E</span> : <ShellBrand />}
        </Link>
        {canToggle && (
          <Tooltip>
            <TooltipTrigger
              render={
                <Button
                  variant="ghost"
                  size="icon-sm"
                  aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
                  aria-expanded={!collapsed}
                  className="text-muted-foreground"
                  onClick={onToggle}
                />
              }
            >
              {collapsed ? <PanelLeftOpen strokeWidth={1.5} /> : <PanelLeftClose strokeWidth={1.5} />}
            </TooltipTrigger>
            <TooltipContent side={collapsed ? "right" : "bottom"}>
              {collapsed ? "Expand" : "Collapse"} sidebar (Ctrl B)
            </TooltipContent>
          </Tooltip>
        )}
      </div>

      <div
        className={cn(
          "flex min-h-0 flex-1 flex-col gap-6 overflow-y-auto overflow-x-hidden py-0.5",
          collapsed ? "-mx-2.5 px-2.5" : "-mx-3 px-3",
        )}
      >
        <nav aria-label="Main" className="grid grid-cols-[minmax(0,1fr)] gap-1">
          {showDashboard && (
            <Hint label="Overview" collapsed={collapsed}>
              <Link
                to="/overview"
                aria-label="Overview"
                className={cn(ROW, collapsed && "justify-center px-0")}
                activeProps={ACTIVE}
              >
                <LayoutDashboard className={ICON} strokeWidth={1.5} />
                {!collapsed && "Overview"}
              </Link>
            </Hint>
          )}

          {showDashboard && showGettingStarted && (
            <Hint label="Getting started" collapsed={collapsed}>
              <Link
                to="/overview"
                aria-label="Getting started"
                className={cn(ROW, collapsed && "justify-center px-0")}
                onClick={onReopenGettingStarted}
              >
                <ListChecks className={ICON} strokeWidth={1.5} />
                {!collapsed && "Getting started"}
              </Link>
            </Hint>
          )}

          <Hint label="Security status" collapsed={collapsed}>
            <Link
              to="/summary"
              aria-label="Security status"
              className={cn(ROW, collapsed && "justify-center px-0")}
              activeProps={ACTIVE}
            >
              <ClipboardCheck className={ICON} strokeWidth={1.5} />
              {!collapsed && "Security status"}
            </Link>
          </Hint>

          {showDashboard && (
            <>
              {collapsed || !hasRepoChildren ? (
                <Hint label="Repositories" collapsed={collapsed}>
                  <Link
                    to="/repos"
                    aria-label="Repositories"
                    className={cn(ROW, collapsed && "justify-center px-0")}
                    activeProps={ACTIVE}
                  >
                    <FolderGit2 className={ICON} strokeWidth={1.5} />
                    {!collapsed && "Repositories"}
                  </Link>
                </Hint>
              ) : (
                <Collapsible open={reposOpen} onOpenChange={setReposOpen}>
                  <div className="relative">
                    <Link to="/repos" activeOptions={{ exact: true }} className={cn(ROW, "pr-10")} activeProps={ACTIVE}>
                      <FolderGit2 className={ICON} strokeWidth={1.5} />
                      Repositories
                    </Link>
                    <CollapsibleTrigger
                      aria-label={reposOpen ? "Hide recent repositories" : "Show recent repositories"}
                      className={TOGGLE}
                    >
                      <ChevronUp className={CHEVRON} strokeWidth={1.5} />
                    </CollapsibleTrigger>
                  </div>
                  <CollapsiblePanel>
                    <ShellRepoTree repos={repos} />
                  </CollapsiblePanel>
                </Collapsible>
              )}

              <Hint label={scansLabel} collapsed={collapsed}>
                <Link
                  to="/scans"
                  aria-label={collapsed ? scansLabel : undefined}
                  className={cn(ROW, collapsed && "justify-center px-0")}
                  activeProps={ACTIVE}
                >
                  <ScanSearch className={ICON} strokeWidth={1.5} />
                  {collapsed ? (
                    running > 0 && (
                      <span
                        aria-hidden="true"
                        className="absolute right-2.5 top-2 size-2 animate-pulse rounded-full bg-mark-info"
                      />
                    )
                  ) : (
                    <>
                      <span className="flex-1">Scans</span>
                      {running > 0 && (
                        <>
                          <span aria-hidden="true" className="size-2 animate-pulse rounded-full bg-mark-info" />
                          <span className="sr-only">{running} in progress</span>
                        </>
                      )}
                      {scanCount > 0 && (
                        <Badge variant="secondary" className="h-5 min-w-5 justify-center px-1.5 tabular-nums">
                          {scanCount}
                          {scansMore && "+"}
                        </Badge>
                      )}
                    </>
                  )}
                </Link>
              </Hint>

              <Hint label="Files" collapsed={collapsed}>
                <Link
                  to="/files"
                  aria-label="Files"
                  className={cn(ROW, collapsed && "justify-center px-0")}
                  activeProps={ACTIVE}
                >
                  <FileText className={ICON} strokeWidth={1.5} />
                  {!collapsed && "Files"}
                </Link>
              </Hint>
            </>
          )}
        </nav>

        <nav aria-label="Account" className="grid grid-cols-[minmax(0,1fr)] gap-1 border-t pt-3 empty:hidden">
          {showWorkspace && !collapsed && <div className={SECTION_LABEL}>Workspace</div>}
          {showRunners && (
            <Hint label={runnersLabel} collapsed={collapsed}>
              <Link
                to="/settings/providers"
                aria-label={collapsed ? runnersLabel : undefined}
                className={cn(ROW, collapsed && "justify-center px-0")}
                activeProps={ACTIVE}
              >
                <Bot className={ICON} strokeWidth={1.5} />
                {collapsed ? (
                  runnersMark && (
                    <span
                      aria-hidden="true"
                      className={cn("absolute right-2.5 top-2 size-2 rounded-full", runnersMark)}
                    />
                  )
                ) : (
                  <>
                    <span className="flex-1">Runners</span>
                    {runnersMark && (
                      <>
                        <span aria-hidden="true" className={cn("size-2 rounded-full", runnersMark)} />
                        <span className="sr-only">
                          {runnersRunning > 0 ? `${runnersRunning} running` : "none running"}
                        </span>
                      </>
                    )}
                  </>
                )}
              </Link>
            </Hint>
          )}

          {showTeam &&
            (collapsed ? (
              <Hint label="Team" collapsed={collapsed}>
                <Link to="/team" aria-label="Team" className={cn(ROW, "justify-center px-0")} activeProps={ACTIVE}>
                  <Users className={ICON} strokeWidth={1.5} />
                </Link>
              </Hint>
            ) : (
              <Collapsible open={teamOpen} onOpenChange={setTeamOpen}>
                <div className="relative">
                  <Link
                    to="/team"
                    activeOptions={{ exact: true }}
                    className={cn(ROW, "pr-10")}
                    activeProps={teamOpen ? QUIET_ACTIVE : ACTIVE}
                  >
                    <Users className={ICON} strokeWidth={1.5} />
                    Team
                  </Link>
                  <CollapsibleTrigger aria-label={teamOpen ? "Hide team pages" : "Show team pages"} className={TOGGLE}>
                    <ChevronUp className={CHEVRON} strokeWidth={1.5} />
                  </CollapsibleTrigger>
                </div>
                <CollapsiblePanel>
                  <ShellTeamTree memberCount={memberCount} groupCount={groupCount} />
                </CollapsiblePanel>
              </Collapsible>
            ))}

          {showSignals && (
            <Hint label="Signals" collapsed={collapsed}>
              <Link
                to="/settings/signals"
                aria-label="Signals"
                className={cn(ROW, collapsed && "justify-center px-0")}
                activeProps={ACTIVE}
              >
                <Radio className={ICON} strokeWidth={1.5} />
                {!collapsed && "Signals"}
              </Link>
            </Hint>
          )}

          {showSourceApp && (
            <Hint label="TanStack Source" collapsed={collapsed}>
              <Link
                to="/settings/source-app"
                aria-label="TanStack Source"
                className={cn(ROW, collapsed && "justify-center px-0")}
                activeProps={ACTIVE}
              >
                <GitBranch className={ICON} strokeWidth={1.5} />
                {!collapsed && "TanStack Source"}
              </Link>
            </Hint>
          )}

          {showPlan && !collapsed && showWorkspace && <div className={SECTION_LABEL}>Billing</div>}
          {showPlan && (
            <Hint label="Plan and billing" collapsed={collapsed}>
              <Link
                to="/settings/plan"
                aria-label="Plan and billing"
                className={cn(ROW, collapsed && "justify-center px-0")}
                activeProps={ACTIVE}
              >
                <CreditCard className={ICON} strokeWidth={1.5} />
                {!collapsed && "Plan and billing"}
              </Link>
            </Hint>
          )}

          {showDashboard && (
            <Hint label="Security" collapsed={collapsed}>
              <Link
                to="/settings/security"
                aria-label="Security"
                className={cn(ROW, collapsed && "justify-center px-0")}
                activeProps={ACTIVE}
              >
                <ShieldCheck className={ICON} strokeWidth={1.5} />
                {!collapsed && "Security"}
              </Link>
            </Hint>
          )}
        </nav>
        <span key={pathname} ref={showCurrentItem} className="hidden" />

        {empty && !collapsed && showDashboard && !showGettingStarted && (
          <Link
            to="/scans"
            className="mx-1 grid gap-1 rounded-xl border border-dashed border-input p-4 text-sm transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <span className="flex items-center gap-2 font-medium">
              <Sparkles className="size-4 text-primary-ink" strokeWidth={1.5} />
              Run your first audit
            </span>
            <span className="text-xs text-muted-foreground">Paste a GitHub repository link to get a report.</span>
          </Link>
        )}
      </div>
      <div className="grid gap-3">
        {collapsed ? (
          <div className="grid justify-items-center gap-2">
            <ShellThemeSwitch collapsed />
            <Tooltip>
              <TooltipTrigger render={<div />}>
                <Avatar className="size-10">
                  <AvatarFallback>{initials(personName)}</AvatarFallback>
                </Avatar>
              </TooltipTrigger>
              <TooltipContent side="right">
                {personName}
                <span className="block text-muted-foreground">{personDetail}</span>
                <span className="block text-muted-foreground">{email}</span>
              </TooltipContent>
            </Tooltip>
            <AuthSignOutButton />
          </div>
        ) : (
          <>
            <ShellThemeSwitch />
            <div className="flex items-center gap-3 rounded-xl bg-card p-2.5 shadow-card" title={email}>
              <Avatar className="size-10">
                <AvatarFallback>{initials(personName)}</AvatarFallback>
              </Avatar>
              <div className="grid min-w-0 flex-1 leading-tight">
                <span className="truncate text-sm font-medium">{personName}</span>
                <span className="truncate text-xs text-muted-foreground">{personDetail}</span>
              </div>
              <AuthSignOutButton />
            </div>
          </>
        )}
      </div>
    </aside>
  );
}
