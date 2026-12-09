import { Link, useRouterState } from "@tanstack/react-router";
import { FileText, KeyRound, MessagesSquare, PanelLeftClose, PanelLeftOpen } from "lucide-react";
import { Button } from "#/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "#/components/ui/tooltip";
import { cn } from "#/lib/utils";
import { NAV_ACTIVE as ACTIVE, NAV_ICON as ICON, NAV_ROW as ROW, NavHint as Hint } from "./shell-nav";

type ShellSidebarProps = { collapsed: boolean; canToggle: boolean; onToggle: () => void };

// -----
// The dashboard's sidebar, with Chef's three places: Sessions, then Instructions
// and Tokens under a hairline (the dashboard's "Account" group).
// -----
export function ShellSidebar({ collapsed, canToggle, onToggle }: ShellSidebarProps) {
  const pathname = useRouterState({ select: (state) => state.location.pathname });
  const inSessions = pathname === "/" || pathname.startsWith("/sessions/");
  return (
    <aside
      className={cn(
        "sticky top-0 flex h-svh flex-col gap-6 overflow-y-auto overflow-x-hidden border-r bg-sidebar pb-4 pt-6",
        collapsed ? "px-2.5" : "px-3",
      )}
    >
      <div className={cn("flex items-center", collapsed ? "flex-col gap-3" : "justify-between pl-2 pr-1")}>
        <Link
          to="/"
          aria-label={collapsed ? "Chef home" : undefined}
          className="min-h-6 rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          {collapsed ? (
            <span className="text-base font-semibold tracking-tight">C</span>
          ) : (
            <span className="text-base font-semibold leading-tight tracking-tight">Chef</span>
          )}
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

      <nav aria-label="Main" className="grid grid-cols-[minmax(0,1fr)] gap-1">
        <Hint label="Sessions" collapsed={collapsed}>
          <Link
            to="/"
            aria-label="Sessions"
            className={cn(ROW, collapsed && "justify-center px-0", inSessions && ACTIVE.className)}
          >
            <MessagesSquare className={ICON} strokeWidth={1.5} />
            {!collapsed && "Sessions"}
          </Link>
        </Hint>
      </nav>

      <nav aria-label="Setup" className="grid grid-cols-[minmax(0,1fr)] gap-1 border-t pt-3">
        <Hint label="Instructions" collapsed={collapsed}>
          <Link
            to="/instructions"
            aria-label="Instructions"
            className={cn(ROW, collapsed && "justify-center px-0")}
            activeProps={ACTIVE}
          >
            <FileText className={ICON} strokeWidth={1.5} />
            {!collapsed && "Instructions"}
          </Link>
        </Hint>
        <Hint label="Tokens" collapsed={collapsed}>
          <Link
            to="/tokens"
            aria-label="Tokens"
            className={cn(ROW, collapsed && "justify-center px-0")}
            activeProps={ACTIVE}
          >
            <KeyRound className={ICON} strokeWidth={1.5} />
            {!collapsed && "Tokens"}
          </Link>
        </Hint>
      </nav>
    </aside>
  );
}
