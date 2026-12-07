import type { ReactNode } from "react";
import { Tabs, TabsList } from "@ui-sdk/react/tabs";
import { FILE_TABS_LABEL } from "../constants";

function startFileAgentBridge(element: HTMLDivElement | null) {
  if (element && import.meta.env.DEV) void import("../lib/file-agent-bridge");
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
