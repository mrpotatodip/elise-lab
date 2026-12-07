import type { ComponentProps, ReactNode } from "react";
import { Tabs, TabsList, TabsTab } from "@ui-sdk/react/tabs";
import { FILE_TABS_LABEL } from "../constants";

function startFileAgentBridge(element: HTMLDivElement | null) {
  if (element && import.meta.env.DEV) void import("./file-agent-bridge");
}

type FileTabsProps = {
  value: string;
  onValueChange: (value: string | null) => void;
  children: ReactNode;
};

export function FileTabs({ value, onValueChange, children }: FileTabsProps) {
  return (
    <Tabs
      ref={startFileAgentBridge}
      value={value}
      onValueChange={onValueChange}
      activation="manual"
      className="flex flex-col"
    >
      <TabsList aria-label={FILE_TABS_LABEL} className="flex flex-wrap gap-1.5">
        {children}
      </TabsList>
    </Tabs>
  );
}

export function FileTab(props: Omit<ComponentProps<typeof TabsTab>, "className">) {
  return (
    <TabsTab
      className="inline-flex h-8 items-center gap-2 rounded-lg border border-transparent px-3 text-xs font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring data-[selected]:border-primary/30 data-[selected]:bg-primary/12 data-[selected]:text-primary-ink [&_svg]:size-3.5"
      {...props}
    />
  );
}
