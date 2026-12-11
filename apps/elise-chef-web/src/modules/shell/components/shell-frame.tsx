import { useCallback, useState, type ReactNode } from "react";
import { TooltipProvider } from "#/components/ui/tooltip";
import { useNarrow } from "#/lib/use-hydrated";
import { useWindowEvent } from "#/lib/use-window-event";
import { cn } from "#/lib/utils";
import { useSidebarCollapsed } from "../hooks/use-sidebar-collapsed";
import { ShellSidebar } from "./shell-sidebar";
import { ShellTopbar } from "./shell-topbar";

export function ShellFrame({ children }: { children: ReactNode }) {
  const { collapsed: preferred, toggle: flip } = useSidebarCollapsed();
  const [animate, setAnimate] = useState(false);
  const narrow = useNarrow();
  const collapsed = preferred || narrow;

  const toggle = useCallback(() => {
    setAnimate(true);
    flip();
  }, [flip]);

  const onKey = useCallback(
    (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "b") {
        event.preventDefault();
        toggle();
      }
    },
    [toggle],
  );
  useWindowEvent("keydown", onKey);

  return (
    <TooltipProvider>
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 focus:rounded-lg focus:bg-primary focus:px-4 focus:py-2 focus:text-sm focus:font-medium focus:text-primary-foreground focus:shadow-raised"
      >
        Skip to content
      </a>
      <div
        className={cn(
          "grid min-h-svh",
          animate && "transition-[grid-template-columns] duration-200 ease-out",
          collapsed ? "grid-cols-[4.75rem_minmax(0,1fr)]" : "grid-cols-[16.5rem_minmax(0,1fr)]",
        )}
      >
        <ShellSidebar collapsed={collapsed} canToggle={!narrow} onToggle={toggle} />
        <div className="min-w-0">
          <ShellTopbar />
          <main
            id="main"
            tabIndex={-1}
            className="mx-auto focus-visible:outline-none grid w-full max-w-7xl gap-6 px-4 py-6 sm:px-8 sm:py-8 lg:gap-8"
          >
            {children}
          </main>
        </div>
      </div>
    </TooltipProvider>
  );
}
